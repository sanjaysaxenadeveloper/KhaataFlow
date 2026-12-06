/**
 * Server-side Gemini Live & Gemini text tool-calling agent (Section 9).
 * Uses:
 * - `ai` (gemini-4-hydrogen) for multi-turn typed fallback chat with function calling
 * - `liveAi` (apiVersion: "v1beta", gemini-4-live) for real-time bidirectional voice streaming
 * - `ScriptedAgentRunner` for deterministic agent-wiring unit tests
 */

import {
  EndSensitivity,
  GoogleGenAI,
  Modality,
  StartSensitivity,
  ThinkingLevel,
  type Content,
  type LiveServerMessage,
} from '@google/genai';
import type { KhaataService, ServiceResponse } from '../core/service.ts';
import { KHAATA_TOOL_DECLARATIONS, executeKhaataTool } from './tools.ts';

export const KHAATAFLOW_SYSTEM_INSTRUCTION = `You are KhaataFlow, a voice-driven wholesale delivery and GST khaata assistant for Indian distributors.
Speak short, clear Roman-script Hinglish replies only (transcribe Hinglish in Roman script, not Devanagari).

NON-NEGOTIABLE RULES:
1. NEVER calculate money, GST, credit limits, or trade-unit conversions yourself. Always pass the raw spoken Hinglish phrases verbatim into the tools, and read back each tool's "speak" field word-for-word.
2. Every ledger or retailer write is TWO STEPS:
   - First call record_delivery, report_damage, or add_retailer to create a proposal.
   - Read the tool's "speak" string verbatim to the user.
   - ONLY call confirm_pending_action(proposal_id) AFTER the user explicitly says yes ("haan", "theek hai", "confirm") to that exact read-back.
   - If the user says no ("nahi", "cancel"), call cancel_pending_action(proposal_id).
3. If a tool returns NEEDS_CLARIFICATION, ask the exact clarifying question from its "speak" field and wait for the user's answer. Never guess.
4. If a tool returns REJECTED_BY_POLICY or PENDING_SUPERVISOR, read its "speak" text plainly. You have NO supervisor approval or override authority and must never try to bypass policy.
5. If audio is noisy, unclear, or cut off, ask the speaker to repeat slowly — NEVER guess a number or item.
6. When LARGE_QTY flag is present or numbers are large, read the digits carefully (digit by digit) and confirm explicitly.
7. When the user says "wapas", "undo", or "galti ho gayi", call undo_last_action().
8. When the user asks to export, download, print, or email a retailer's bill/invoice, call prepare_invoice_export(retailer_name, invoice_no, recipient_email, mode) with mode="email" for emailing or mode="export" for download/print. Never claim an email is already sent — tell the user to confirm on screen.
9. Keep every reply concise, direct, and easy to hear in a loud warehouse.`;

export function getLiveModelName(): string {
  return process.env.KHAATAFLOW_LIVE_MODEL || 'gemini-4-live';
}

export function getTextModelName(): string {
  return process.env.KHAATAFLOW_TEXT_MODEL || 'gemini-4-hydrogen';
}

let sharedAi: GoogleGenAI | null = null;
let sharedLiveAi: GoogleGenAI | null = null;

function requireApiKey(): string {
  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
  if (!key || key === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add your Gemini API key in Settings > Secrets.',
    );
  }
  return key;
}

export function getAiClient(): GoogleGenAI {
  const apiKey = requireApiKey();
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedAi;
}

export function getLiveAiClient(): GoogleGenAI {
  const apiKey = requireApiKey();
  if (!sharedLiveAi) {
    // Live API (BidiGenerateContent) requires v1beta on @google/genai >= 3.0.0
    sharedLiveAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedLiveAi;
}

export interface AgentTurnResult {
  reply: string;
  toolCalls: Array<{
    name: string;
    args: Record<string, unknown>;
    result: ServiceResponse;
  }>;
  history: Content[];
}

/**
 * Run a typed Hinglish user turn through Gemini (gemini-4-hydrogen) with
 * deterministic tool execution loop.
 */
export async function runGeminiTextTurn(params: {
  service: KhaataService;
  userText: string;
  history?: Content[];
  actor?: string;
}): Promise<AgentTurnResult> {
  const ai = getAiClient();
  const actor = params.actor ?? 'agent';
  const contents: Content[] = [
    ...(params.history ?? []),
    { role: 'user', parts: [{ text: params.userText }] },
  ];

  const executedTools: AgentTurnResult['toolCalls'] = [];
  let finalReply = '';

  for (let round = 0; round < 5; round++) {
    const response = await ai.models.generateContent({
      model: getTextModelName(),
      contents,
      config: {
        systemInstruction: KHAATAFLOW_SYSTEM_INSTRUCTION,
        tools: [{ functionDeclarations: KHAATA_TOOL_DECLARATIONS }],
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const modelContent = response.candidates?.[0]?.content;
    if (modelContent) {
      contents.push(modelContent);
    }

    const calls = response.functionCalls;
    if (!calls || calls.length === 0) {
      finalReply =
        (response.text ?? '').trim() ||
        executedTools[executedTools.length - 1]?.result.speak ||
        'Kripya dobara boliye.';
      break;
    }

    const responseParts = [];
    for (const call of calls) {
      const args = (call.args ?? {}) as Record<string, unknown>;
      const result = executeKhaataTool(params.service, call.name ?? '', args, actor);
      executedTools.push({ name: call.name ?? '', args, result });
      responseParts.push({
        functionResponse: {
          id: call.id,
          name: call.name ?? '',
          response: result as unknown as Record<string, unknown>,
        },
      });
    }

    contents.push({
      role: 'user',
      parts: responseParts,
    });
  }

  return {
    reply: finalReply,
    toolCalls: executedTools,
    history: contents,
  };
}

export interface LiveBridgeCallbacks {
  onAudioChunk: (base64Pcm24k: string) => void;
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string) => void;
  onInterrupted: () => void;
  onToolExecuted: (payload: {
    name: string;
    args: Record<string, unknown>;
    result: ServiceResponse;
  }) => void;
  onTurnComplete: () => void;
  onError: (message: string) => void;
  onClose: (reason: string) => void;
}

/**
 * Connect a live bidirectional Gemini Live session (`gemini-4-live`) wired
 * directly to KhaataService deterministic tools.
 */
export async function connectGeminiLiveSession(
  service: KhaataService,
  actor: string,
  callbacks: LiveBridgeCallbacks,
) {
  const liveAi = getLiveAiClient();
  const model = getLiveModelName();

  let sessionRef: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;

  const session = await liveAi.live.connect({
    model,
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Puck' } },
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      realtimeInputConfig: {
        automaticActivityDetection: {
          disabled: false,
          startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
          endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
          prefixPaddingMs: 200,
          silenceDurationMs: 900,
        },
      },
      systemInstruction: KHAATAFLOW_SYSTEM_INSTRUCTION,
      tools: [{ functionDeclarations: KHAATA_TOOL_DECLARATIONS }],
    },
    callbacks: {
      onmessage: (message: LiveServerMessage) => {
        try {
          const sc = message.serverContent;
          if (sc?.inputTranscription?.text) {
            callbacks.onInputTranscript(sc.inputTranscription.text);
          }
          if (sc?.outputTranscription?.text) {
            callbacks.onOutputTranscript(sc.outputTranscription.text);
          }
          if (sc?.interrupted) {
            callbacks.onInterrupted();
          }
          for (const part of sc?.modelTurn?.parts ?? []) {
            if (part.inlineData?.data) {
              callbacks.onAudioChunk(part.inlineData.data);
            }
          }
          if (sc?.turnComplete) {
            callbacks.onTurnComplete();
          }

          const calls = message.toolCall?.functionCalls;
          if (calls && calls.length > 0 && sessionRef) {
            const functionResponses = calls.map((call) => {
              const args = (call.args ?? {}) as Record<string, unknown>;
              const result = executeKhaataTool(service, call.name ?? '', args, actor);
              callbacks.onToolExecuted({
                name: call.name ?? '',
                args,
                result,
              });
              return {
                id: call.id,
                name: call.name ?? '',
                response: result as unknown as Record<string, unknown>,
              };
            });
            sessionRef.sendToolResponse({ functionResponses });
          }
        } catch (err) {
          callbacks.onError(err instanceof Error ? err.message : String(err));
        }
      },
      onerror: (e: { message?: string }) => {
        callbacks.onError(e?.message || 'Gemini Live connection error');
      },
      onclose: (e: { reason?: string; code?: number }) => {
        callbacks.onClose(e?.reason || `Closed (${e?.code ?? 'normal'})`);
      },
    },
  });

  sessionRef = session;
  return session;
}

/**
 * Scripted LLM harness for deterministic ADK/Agent wiring tests (Section 12).
 */
export interface ScriptedLlmAction {
  toolCall?: { name: string; args: Record<string, unknown> };
  replyText?: string;
}

export class ScriptedAgentRunner {
  private readonly service: KhaataService;
  private readonly script: (
    userText: string,
    lastToolResult?: ServiceResponse,
  ) => ScriptedLlmAction;

  constructor(
    service: KhaataService,
    script: (userText: string, lastToolResult?: ServiceResponse) => ScriptedLlmAction,
  ) {
    this.service = service;
    this.script = script;
  }

  runTurn(userText: string, actor = 'agent'): {
    toolName?: string;
    toolResult?: ServiceResponse;
    reply: string;
  } {
    const action = this.script(userText);
    if (action.toolCall) {
      const allowedNames = new Set(KHAATA_TOOL_DECLARATIONS.map((t) => t.name));
      if (!allowedNames.has(action.toolCall.name)) {
        throw new Error(`Tool ${action.toolCall.name} is not registered on the agent`);
      }
      const toolResult = executeKhaataTool(
        this.service,
        action.toolCall.name,
        action.toolCall.args,
        actor,
      );
      return {
        toolName: action.toolCall.name,
        toolResult,
        reply: toolResult.speak,
      };
    }
    return {
      reply: action.replyText ?? '',
    };
  }
}
