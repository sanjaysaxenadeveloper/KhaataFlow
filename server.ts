/**
 * KhaataFlow full-stack entry point (Express + WebSocket Gemini Live bridge + Vite).
 * Runs on port 3000 in both dev (`tsx server.ts`) and production (`node server.ts`).
 */

import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { createKhaataApp } from './src/server/app.ts';
import { connectGeminiLiveSession } from './src/server/agent.ts';

const PORT = Number(process.env.PORT ?? 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const { app, service } = createKhaataApp();
  const server = http.createServer(app);

  // WebSocket server bridging browser AudioWorklet (16kHz PCM16) <-> Gemini Live (24kHz PCM)
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const urlPath = (request.url ?? '').split('?')[0];
    if (urlPath === '/ws/live' || urlPath.startsWith('/ws/')) {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', async (clientWs: WebSocket, req) => {
    const actor = `live-agent:${(req.url ?? '/ws/live').replace(/[^a-zA-Z0-9_-]/g, '')}`;
    let liveSession: Awaited<ReturnType<typeof connectGeminiLiveSession>> | null = null;
    let isClosing = false;

    const sendJson = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    try {
      sendJson({ type: 'status', state: 'connecting' });
      liveSession = await connectGeminiLiveSession(service, actor, {
        onAudioChunk: (base64Pcm24k) => {
          sendJson({ type: 'audio', data: base64Pcm24k });
        },
        onInputTranscript: (text) => {
          sendJson({ type: 'input_transcript', text });
        },
        onOutputTranscript: (text) => {
          sendJson({ type: 'output_transcript', text });
        },
        onInterrupted: () => {
          sendJson({ type: 'interrupted' });
        },
        onToolExecuted: (payload) => {
          sendJson({ type: 'tool', ...payload });
        },
        onTurnComplete: () => {
          sendJson({ type: 'turn_complete' });
        },
        onError: (message) => {
          sendJson({ type: 'error', message });
        },
        onClose: (reason) => {
          if (!isClosing) {
            sendJson({ type: 'status', state: 'disconnected', reason });
          }
        },
      });
      sendJson({ type: 'status', state: 'connected' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendJson({ type: 'error', message: msg });
      sendJson({ type: 'status', state: 'disconnected', reason: msg });
      clientWs.close();
      return;
    }

    clientWs.on('message', (raw, isBinary) => {
      if (!liveSession) return;
      try {
        if (isBinary) {
          const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
          liveSession.sendRealtimeInput({
            audio: {
              data: buf.toString('base64'),
              mimeType: 'audio/pcm;rate=16000',
            },
          });
          return;
        }
        const msg = JSON.parse(raw.toString('utf8')) as {
          type?: string;
          audio?: string;
          text?: string;
        };
        if (msg.type === 'audio' && msg.audio) {
          liveSession.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.type === 'text' && msg.text) {
          liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text }] }],
            turnComplete: true,
          });
        } else if (msg.type === 'audio_stream_end') {
          liveSession.sendRealtimeInput({ audioStreamEnd: true });
        }
      } catch (err) {
        sendJson({
          type: 'error',
          message: err instanceof Error ? err.message : String(err),
        });
      }
    });

    clientWs.on('close', () => {
      isClosing = true;
      try {
        liveSession?.close();
      } catch {
        // ignore close errors
      }
      liveSession = null;
    });
  });

  // Mount Vite middleware in development, or serve built dist/ in production
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: { server },
        ws: { server },
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`KhaataFlow server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start KhaataFlow server:', err);
  process.exit(1);
});
