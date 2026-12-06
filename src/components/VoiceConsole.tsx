import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  RotateCcw,
  Send,
  Trash2,
} from 'lucide-react';
import { useGeminiLive } from '../hooks/useGeminiLive.ts';
import { formatTimeShort } from '../lib/format.ts';
import { t, type Lang } from '../lib/i18n.ts';

interface VoiceConsoleProps {
  lang: Lang;
  onDataMutated: () => void;
}

const DEMO_UTTERANCES: Array<{ label: string; phrase: string }> = [
  {
    label: 'Self-correction delivery',
    phrase: 'Sharma ji ko teen peti maggi nahi char peti aur ek bori chini likh do',
  },
  {
    label: 'Confirm proposal',
    phrase: 'Haan bilkul sahi hai, confirm kar do',
  },
  {
    label: 'Partitive damage (auto-approve)',
    phrase: 'Sharma ji ka ek peti mein se paanch packet phate hue maggi damage likh do',
  },
  {
    label: 'Over-claim (policy reject)',
    phrase: 'Sharma ji ka das peti maggi damage claim daal do',
  },
  {
    label: 'Credit breach (Gupta -> Supervisor)',
    phrase: 'Gupta ji ko das peti tel bhej do',
  },
  {
    label: 'Ambiguous "tel" (clarify)',
    phrase: 'Raj traders ko do tel likh do',
  },
];

export const VoiceConsole: React.FC<VoiceConsoleProps> = ({ lang, onDataMutated }) => {
  const sessionIdRef = useRef(`sess-${Math.random().toString(36).slice(2, 8)}`);
  const [typedInput, setTypedInput] = useState('');
  const [sendingText, setSendingText] = useState(false);
  const [textError, setTextError] = useState<string | null>(null);

  const live = useGeminiLive({
    onToolExecuted: onDataMutated,
  });

  const submitTypedTurn = async (textToSend: string) => {
    const clean = textToSend.trim();
    if (!clean || sendingText) return;
    setSendingText(true);
    setTextError(null);
    live.appendTranscript('user', clean);
    setTypedInput('');

    try {
      const res = await fetch('/api/agent/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean, sessionId: sessionIdRef.current }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTextError(data.error || 'Agent request failed.');
      } else {
        if (Array.isArray(data.toolCalls)) {
          for (const tc of data.toolCalls) {
            if (tc.result?.speak) {
              live.appendTranscript('system', `[${tc.name}] ${tc.result.speak}`, {
                flags: tc.result.flags,
                status: tc.result.status,
              });
            }
          }
        }
        if (data.reply) {
          live.appendTranscript('agent', data.reply);
        }
        onDataMutated();
      }
    } catch (err) {
      setTextError(err instanceof Error ? err.message : 'Network error sending turn.');
    } finally {
      setSendingText(false);
    }
  };

  const handleUndo = async () => {
    setTextError(null);
    try {
      const res = await fetch('/api/actions/undo', { method: 'POST' });
      const data = await res.json();
      live.appendTranscript('system', `[undo_last_action] ${data.speak}`, {
        status: data.status,
      });
      onDataMutated();
    } catch {
      setTextError('Undo request failed.');
    }
  };

  const combinedError = live.liveError || textError;

  return (
    <section className="flex flex-col h-full bg-white border border-slate-200 rounded-xl overflow-hidden">
      {/* Voice Header */}
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">Hinglish Voice Desk</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Gemini Live 16kHz PCM audio · Two-step spoken confirmation before any ledger write
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
            <span
              className={`w-2 h-2 rounded-full ${
                live.connectionState === 'connected'
                  ? 'bg-emerald-600'
                  : live.connectionState === 'connecting'
                    ? 'bg-amber-500'
                    : 'bg-slate-300'
              }`}
            />
            {live.connectionState === 'connected'
              ? 'Live Connected'
              : live.connectionState === 'connecting'
                ? 'Connecting'
                : 'Standby'}
          </span>

          {live.connectionState === 'connected' && (
            <button
              type="button"
              onClick={live.disconnect}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
            >
              <PhoneOff className="w-3.5 h-3.5" />
              {t(lang, 'disconnectLive')}
            </button>
          )}
        </div>
      </div>

      {/* Tactile Voice Capture Controls */}
      <div className="p-5 bg-slate-50/70 border-b border-slate-200">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Push-to-Talk primary CTA */}
          <button
            type="button"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              void live.startPushToTalk();
            }}
            onPointerUp={() => live.stopPushToTalk()}
            onPointerCancel={() => live.stopPushToTalk()}
            className={`min-h-[64px] px-5 py-4 rounded-xl font-display text-sm font-bold flex items-center justify-center gap-3 transition-transform active:scale-[0.98] select-none touch-none cursor-pointer ${
              live.isMicStreaming && !live.handsFree
                ? 'bg-red-700 text-white'
                : 'bg-[#1D4ED8] text-white hover:bg-blue-800'
            }`}
          >
            {live.isMicStreaming && !live.handsFree ? (
              <Mic className="w-5 h-5 shrink-0" />
            ) : (
              <MicOff className="w-5 h-5 shrink-0" />
            )}
            <span>
              {live.isMicStreaming && !live.handsFree
                ? t(lang, 'pttRelease')
                : t(lang, 'pttHold')}
            </span>
          </button>

          {/* Hands-free toggle */}
          <button
            type="button"
            onClick={() => void live.toggleHandsFree()}
            className={`min-h-[64px] px-5 py-4 rounded-xl font-display text-sm font-bold flex items-center justify-center gap-3 border transition-colors cursor-pointer ${
              live.handsFree
                ? 'bg-emerald-700 text-white border-emerald-800 hover:bg-emerald-800'
                : 'bg-white text-slate-900 border-slate-300 hover:bg-slate-100'
            }`}
          >
            <Radio className="w-5 h-5 shrink-0" />
            <span>{live.handsFree ? t(lang, 'handsFreeOn') : t(lang, 'handsFreeOff')}</span>
          </button>
        </div>

        {/* Real-time Mic RMS level bar + Quick Undo */}
        <div className="mt-3 flex items-center justify-between gap-4">
          <div className="flex-1 flex items-center gap-2.5">
            <span className="text-xs font-medium text-slate-600 whitespace-nowrap">Mic Level</span>
            <div className="flex-1 h-2 bg-slate-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#1D4ED8] transition-[width] duration-75"
                style={{ width: `${Math.round(live.micLevel * 100)}%` }}
              />
            </div>
          </div>
          <button
            type="button"
            onClick={handleUndo}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {t(lang, 'undoLast')}
          </button>
        </div>

        {combinedError && (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2.5 rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-900"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
            <span>{combinedError}</span>
          </div>
        )}
      </div>

      {/* Live Input / Output Transcripts */}
      <div className="flex-1 min-h-[240px] max-h-[340px] overflow-y-auto px-5 py-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-500">Live Transcript</span>
          {live.transcripts.length > 0 && (
            <button
              type="button"
              onClick={live.clearTranscripts}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear
            </button>
          )}
        </div>

        {live.transcripts.length === 0 ? (
          <div className="py-6 text-center text-sm text-slate-500">
            Hold the mic button to speak Hinglish live, or click a sample utterance below.
          </div>
        ) : (
          live.transcripts.map((item) => (
            <div
              key={item.id}
              className={`rounded-lg px-3.5 py-2.5 text-sm leading-relaxed border ${
                item.role === 'user'
                  ? 'bg-blue-50/70 border-blue-200 text-slate-900 ml-6'
                  : item.role === 'system'
                    ? 'bg-slate-50 border-slate-200 text-slate-800 font-mono text-xs'
                    : 'bg-white border-slate-200 text-slate-900 mr-6'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 mb-1">
                <span className="font-semibold">
                  {item.role === 'user'
                    ? 'Driver / Agent'
                    : item.role === 'system'
                      ? 'Deterministic Tool'
                      : 'KhaataFlow'}
                </span>
                <span className="font-mono tabular-nums">{formatTimeShort(item.timestamp)}</span>
              </div>
              <p>{item.text}</p>
            </div>
          ))
        )}
      </div>

      {/* Sample Noisy Hinglish Prompts for Instant Keyboard/Tablet Testing */}
      <div className="px-5 py-3 border-t border-slate-200 bg-slate-50/50">
        <p className="text-xs font-medium text-slate-600 mb-2">
          Quick Demo Phrases (runs live Gemini tool-calling loop):
        </p>
        <div className="flex flex-wrap gap-1.5">
          {DEMO_UTTERANCES.map((preset) => (
            <button
              key={preset.label}
              type="button"
              disabled={sendingText}
              onClick={() => void submitTypedTurn(preset.phrase)}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Typed Hinglish Fallback Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitTypedTurn(typedInput);
        }}
        className="p-4 border-t border-slate-200 flex items-center gap-2 bg-white"
      >
        <input
          type="text"
          value={typedInput}
          onChange={(e) => setTypedInput(e.target.value)}
          placeholder={t(lang, 'typedPlaceholder')}
          disabled={sendingText}
          className="flex-1 min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
        />
        <button
          type="submit"
          disabled={sendingText || !typedInput.trim()}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-[#0F172A] text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {sendingText ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Send className="w-4 h-4" />
          )}
          <span>{t(lang, 'sendBtn')}</span>
        </button>
      </form>
    </section>
  );
};
