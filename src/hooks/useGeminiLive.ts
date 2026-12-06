/**
 * Real-time Gemini Live voice hook for KhaataFlow.
 * - Captures microphone audio via AudioWorklet (/audio-worklet.js) at 16 kHz PCM16 mono
 * - Streams binary PCM frames over WebSocket (/ws/live)
 * - Plays back 24 kHz PCM16 model audio with gapless nextStartTime scheduling
 * - Supports instant barge-in / interrupt on user speech or server interrupted event
 */

import { useCallback, useEffect, useRef, useState } from 'react';

export type LiveConnectionState = 'disconnected' | 'connecting' | 'connected';

export interface TranscriptItem {
  id: string;
  role: 'user' | 'agent' | 'system';
  text: string;
  timestamp: string;
  flags?: string[];
  status?: string;
}

export interface LiveToolExecutionEvent {
  name?: string;
  result?: {
    speak?: string;
    status?: string;
    flags?: string[];
    data?: Record<string, unknown>;
  };
}

interface UseGeminiLiveOptions {
  onToolExecuted?: (event: LiveToolExecutionEvent) => void;
}

export function useGeminiLive(options?: UseGeminiLiveOptions) {
  const [connectionState, setConnectionState] = useState<LiveConnectionState>('disconnected');
  const [isMicStreaming, setIsMicStreaming] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<TranscriptItem[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const micStreamingRef = useRef<boolean>(false);
  const handsFreeRef = useRef<boolean>(false);
  const onToolExecutedRef = useRef(options?.onToolExecuted);

  useEffect(() => {
    onToolExecutedRef.current = options?.onToolExecuted;
  }, [options?.onToolExecuted]);

  const appendTranscript = useCallback(
    (role: TranscriptItem['role'], text: string, extra?: { flags?: string[]; status?: string }) => {
      const clean = text.trim();
      if (!clean) return;
      setTranscripts((prev) => {
        // Merge consecutive streaming chunks of same role within the current turn if short
        const last = prev[prev.length - 1];
        if (last && last.role === role && !extra?.status && !last.status) {
          const updated = [...prev];
          updated[updated.length - 1] = {
            ...last,
            text: `${last.text} ${clean}`.replace(/\s+/g, ' ').trim(),
          };
          return updated;
        }
        return [
          ...prev,
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            role,
            text: clean,
            timestamp: new Date().toISOString(),
            flags: extra?.flags,
            status: extra?.status,
          },
        ];
      });
    },
    [],
  );

  const stopPlaybackImmediately = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    activeSourcesRef.current = [];
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
  }, []);

  const playPcm24kBase64 = useCallback((base64: string) => {
    if (!outputCtxRef.current || outputCtxRef.current.state === 'closed') {
      outputCtxRef.current = new AudioContext({ sampleRate: 24000 });
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    }
    const ctx = outputCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const binStr = atob(base64);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    const int16 = new Int16Array(bytes.buffer);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }

    const audioBuffer = ctx.createBuffer(1, float32.length, 24000);
    audioBuffer.copyToChannel(float32, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const startAt = Math.max(ctx.currentTime + 0.015, nextStartTimeRef.current);
    source.start(startAt);
    nextStartTimeRef.current = startAt + audioBuffer.duration;
    activeSourcesRef.current.push(source);
    source.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
    };
  }, []);

  const ensureAudioPipeline = useCallback(async () => {
    if (workletNodeRef.current && inputCtxRef.current && inputCtxRef.current.state !== 'closed') {
      if (inputCtxRef.current.state === 'suspended') {
        await inputCtxRef.current.resume();
      }
      return;
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    mediaStreamRef.current = stream;

    const audioCtx = new AudioContext();
    inputCtxRef.current = audioCtx;
    await audioCtx.audioWorklet.addModule('/audio-worklet.js');

    const source = audioCtx.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(audioCtx, 'pcm16-capture-processor', {
      processorOptions: { targetSampleRate: 16000 },
    });

    worklet.port.onmessage = (ev: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
      setMicLevel(Math.min(1, ev.data.rms * 5));
      const ws = wsRef.current;
      if (
        (micStreamingRef.current || handsFreeRef.current) &&
        ws &&
        ws.readyState === WebSocket.OPEN
      ) {
        ws.send(ev.data.pcm);
      }
    };

    source.connect(worklet);
    // Keep graph alive without echoing mic to speakers
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;
    worklet.connect(silentGain);
    silentGain.connect(audioCtx.destination);
    workletNodeRef.current = worklet;
  }, []);

  const connect = useCallback(async (): Promise<boolean> => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      return true;
    }
    setLiveError(null);
    setConnectionState('connecting');

    try {
      await ensureAudioPipeline();
    } catch (err) {
      const msg =
        err instanceof Error
          ? `Microphone error: ${err.message}`
          : 'Microphone access denied or unavailable.';
      setLiveError(msg);
      setConnectionState('disconnected');
      return false;
    }

    return new Promise<boolean>((resolve) => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live`);
      wsRef.current = ws;
      let resolved = false;

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as {
            type: string;
            state?: LiveConnectionState;
            data?: string;
            text?: string;
            message?: string;
            reason?: string;
            name?: string;
            result?: {
              speak?: string;
              status?: string;
              flags?: string[];
              data?: Record<string, unknown>;
            };
          };

          if (msg.type === 'status') {
            if (msg.state === 'connected') {
              setConnectionState('connected');
              setLiveError(null);
              if (!resolved) {
                resolved = true;
                resolve(true);
              }
            } else if (msg.state === 'disconnected') {
              setConnectionState('disconnected');
              if (msg.reason && !msg.reason.includes('normal')) {
                setLiveError(msg.reason);
              }
              if (!resolved) {
                resolved = true;
                resolve(false);
              }
            }
          } else if (msg.type === 'audio' && msg.data) {
            playPcm24kBase64(msg.data);
          } else if (msg.type === 'interrupted') {
            stopPlaybackImmediately();
          } else if (msg.type === 'input_transcript' && msg.text) {
            appendTranscript('user', msg.text);
          } else if (msg.type === 'output_transcript' && msg.text) {
            appendTranscript('agent', msg.text);
          } else if (msg.type === 'tool' && msg.result) {
            onToolExecutedRef.current?.({ name: msg.name, result: msg.result });
            if (msg.result.speak) {
              appendTranscript('system', `[${msg.name}] ${msg.result.speak}`, {
                flags: msg.result.flags,
                status: msg.result.status,
              });
            }
          } else if (msg.type === 'error' && msg.message) {
            setLiveError(msg.message);
            if (!resolved) {
              resolved = true;
              resolve(false);
            }
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        setLiveError('Unable to connect to Gemini Live WebSocket.');
        setConnectionState('disconnected');
        if (!resolved) {
          resolved = true;
          resolve(false);
        }
      };

      ws.onclose = () => {
        setConnectionState('disconnected');
        setIsMicStreaming(false);
        micStreamingRef.current = false;
        handsFreeRef.current = false;
        setHandsFree(false);
        if (!resolved) {
          resolved = true;
          resolve(false);
        }
      };
    });
  }, [appendTranscript, ensureAudioPipeline, playPcm24kBase64, stopPlaybackImmediately]);

  const disconnect = useCallback(() => {
    stopPlaybackImmediately();
    micStreamingRef.current = false;
    handsFreeRef.current = false;
    setIsMicStreaming(false);
    setHandsFree(false);
    setMicLevel(0);

    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    if (workletNodeRef.current) {
      workletNodeRef.current.disconnect();
      workletNodeRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) track.stop();
      mediaStreamRef.current = null;
    }
    if (inputCtxRef.current) {
      void inputCtxRef.current.close();
      inputCtxRef.current = null;
    }
    setConnectionState('disconnected');
  }, [stopPlaybackImmediately]);

  const startPushToTalk = useCallback(async () => {
    // Instant barge-in: silence current model playback when user presses PTT
    stopPlaybackImmediately();
    const ok = await connect();
    if (!ok) return;
    micStreamingRef.current = true;
    setIsMicStreaming(true);
  }, [connect, stopPlaybackImmediately]);

  const stopPushToTalk = useCallback(() => {
    micStreamingRef.current = false;
    setIsMicStreaming(false);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && !handsFreeRef.current) {
      wsRef.current.send(JSON.stringify({ type: 'audio_stream_end' }));
    }
  }, []);

  const toggleHandsFree = useCallback(async () => {
    if (handsFreeRef.current) {
      handsFreeRef.current = false;
      setHandsFree(false);
      setIsMicStreaming(false);
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'audio_stream_end' }));
      }
      return;
    }
    stopPlaybackImmediately();
    const ok = await connect();
    if (!ok) return;
    handsFreeRef.current = true;
    setHandsFree(true);
    setIsMicStreaming(true);
  }, [connect, stopPlaybackImmediately]);

  const clearTranscripts = useCallback(() => {
    setTranscripts([]);
  }, []);

  useEffect(() => {
    return () => {
      disconnect();
      if (outputCtxRef.current) {
        void outputCtxRef.current.close();
      }
    };
  }, [disconnect]);

  return {
    connectionState,
    isMicStreaming,
    handsFree,
    micLevel,
    liveError,
    transcripts,
    appendTranscript,
    clearTranscripts,
    connect,
    disconnect,
    startPushToTalk,
    stopPushToTalk,
    toggleHandsFree,
  };
}
