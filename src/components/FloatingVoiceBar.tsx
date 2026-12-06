import React, { useRef, useState } from 'react';
import { Keyboard, Loader2, Mic, Send, Square, X } from 'lucide-react';
import { useGeminiLive } from '../hooks/useGeminiLive.ts';
import type { Lang } from '../lib/i18n.ts';
import type { AppAlertKind } from './NotificationCenter.tsx';

export type VoiceUiAction =
  | {
      type: 'OPEN_INVOICE_EXPORT';
      retailerId: string;
      invoiceNo: string | null;
      mode: 'export' | 'email';
      recipientEmail?: string;
    }
  | {
      type: 'SELECT_RETAILER';
      retailerId: string;
    };

interface FloatingVoiceBarProps {
  lang: Lang;
  onDataMutated: () => void;
  onNotify?: (kind: AppAlertKind, title: string, message?: string) => void;
  onVoiceUiAction?: (action: VoiceUiAction) => void;
}

function extractVoiceUiAction(data?: Record<string, unknown>): VoiceUiAction | null {
  if (!data || typeof data.uiAction !== 'string') return null;
  if (data.uiAction === 'OPEN_INVOICE_EXPORT' && typeof data.retailerId === 'string') {
    return {
      type: 'OPEN_INVOICE_EXPORT',
      retailerId: data.retailerId,
      invoiceNo: typeof data.invoiceNo === 'string' ? data.invoiceNo : null,
      mode: data.mode === 'email' ? 'email' : 'export',
      recipientEmail: typeof data.recipientEmail === 'string' ? data.recipientEmail : undefined,
    };
  }
  if (data.uiAction === 'SELECT_RETAILER' && typeof data.retailerId === 'string') {
    return {
      type: 'SELECT_RETAILER',
      retailerId: data.retailerId,
    };
  }
  return null;
}

export const FloatingVoiceBar: React.FC<FloatingVoiceBarProps> = ({
  lang,
  onDataMutated,
  onNotify,
  onVoiceUiAction,
}) => {
  const sessionIdRef = useRef(`sess-${Math.random().toString(36).slice(2, 8)}`);
  const [showTypeBox, setShowTypeBox] = useState(false);
  const [typedInput, setTypedInput] = useState('');
  const [sendingText, setSendingText] = useState(false);
  const [textError, setTextError] = useState<string | null>(null);
  const [dismissedBubble, setDismissedBubble] = useState(false);

  const live = useGeminiLive({
    onToolExecuted: (ev) => {
      onDataMutated();
      const uiAction = extractVoiceUiAction(ev.result?.data);
      if (uiAction) {
        onVoiceUiAction?.(uiAction);
      }
      onNotify?.(
        'success',
        lang === 'hi' ? 'Voice Entry Update Ho Gayi' : 'Voice Action Recorded',
        ev.result?.speak ||
          (lang === 'hi'
            ? 'Khaata aur Aaj ka hisaab update kar diya gaya.'
            : 'Your ledger and daily summary have been updated.'),
      );
    },
  });
  const isListening = live.handsFree || live.isMicStreaming;
  const isConnecting = live.connectionState === 'connecting';

  const latestReply = [...live.transcripts]
    .reverse()
    .find((m) => m.role === 'agent' || m.role === 'user');

  const combinedError = live.liveError || textError;

  const handleToggleVoice = () => {
    setTextError(null);
    setDismissedBubble(false);
    if (isListening) {
      live.disconnect();
    } else {
      void live.toggleHandsFree();
    }
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = typedInput.trim();
    if (!clean || sendingText) return;
    setSendingText(true);
    setTextError(null);
    setDismissedBubble(false);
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
        const errMsg = data.error || 'Could not reach voice assistant.';
        setTextError(errMsg);
        onNotify?.('error', lang === 'hi' ? 'Command Fail Hui' : 'Action Failed', errMsg);
      } else {
        let speakMsg: string | undefined;
        if (data.reply) {
          speakMsg = data.reply;
          live.appendTranscript('agent', data.reply);
        } else if (Array.isArray(data.toolCalls) && data.toolCalls.length > 0) {
          const last = data.toolCalls[data.toolCalls.length - 1];
          if (last.result?.speak) {
            speakMsg = last.result.speak;
            live.appendTranscript('agent', last.result.speak);
          }
        }
        onDataMutated();
        if (Array.isArray(data.toolCalls) && data.toolCalls.length > 0) {
          for (const tc of data.toolCalls) {
            const uiAction = extractVoiceUiAction(tc?.result?.data);
            if (uiAction) {
              onVoiceUiAction?.(uiAction);
            }
          }
          onNotify?.(
            'success',
            lang === 'hi' ? 'Entry Update Ho Gayi' : 'Khaata Updated',
            speakMsg,
          );
        }
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Network error.';
      setTextError(errMsg);
      onNotify?.('error', lang === 'hi' ? 'Network Error' : 'Connection Issue', errMsg);
    } finally {
      setSendingText(false);
    }
  };

  const showBubble =
    !dismissedBubble && (Boolean(combinedError) || isListening || Boolean(latestReply));

  return (
    <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center gap-2.5 w-[calc(100%-2rem)] max-w-md pointer-events-none print:hidden">
      {/* Compact reply / status card above the floating voice button */}
      {showBubble && (
        <div className="pointer-events-auto w-full rounded-2xl bg-white border border-slate-300 px-4 py-3 text-sm text-slate-900 shadow-lg flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            {combinedError ? (
              <p className="text-red-700 font-medium">{combinedError}</p>
            ) : isListening && !latestReply ? (
              <p className="text-slate-700 font-medium">
                {lang === 'hi'
                  ? 'Sun raha hai... delivery ya khaata bolein'
                  : 'Listening... speak delivery, damage, or balance'}
              </p>
            ) : latestReply ? (
              <div>
                <div className="text-[11px] font-semibold text-slate-500">
                  {latestReply.role === 'user'
                    ? lang === 'hi'
                      ? 'Aap'
                      : 'You'
                    : 'KhaataFlow'}
                </div>
                <p className="text-slate-900 leading-snug">{latestReply.text}</p>
              </div>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => setDismissedBubble(true)}
            aria-label="Close message"
            className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Optional compact Hinglish typed input drawer */}
      {showTypeBox && (
        <form
          onSubmit={(e) => void handleSendText(e)}
          className="pointer-events-auto w-full flex items-center gap-2 rounded-2xl bg-white border border-slate-300 p-2 shadow-lg"
        >
          <input
            type="text"
            value={typedInput}
            onChange={(e) => setTypedInput(e.target.value)}
            placeholder={
              lang === 'hi'
                ? 'Hinglish mein likhein...'
                : 'Type Hinglish here...'
            }
            disabled={sendingText}
            className="flex-1 min-h-[44px] px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={sendingText || !typedInput.trim()}
            aria-label="Send"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40 shrink-0 cursor-pointer"
          >
            {sendingText ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
          </button>
        </form>
      )}

      {/* Clearly visible Gray-Background Voice Control Pill */}
      <div
        data-tour="voice-bar"
        className="pointer-events-auto flex items-center gap-2 rounded-full bg-slate-200 border border-slate-400 p-1.5 shadow-lg"
      >
        <button
          type="button"
          onClick={handleToggleVoice}
          disabled={isConnecting}
          aria-label={isListening ? 'Stop voice' : 'Speak'}
          title={
            isListening
              ? lang === 'hi'
                ? 'Band karein'
                : 'Tap to stop'
              : lang === 'hi'
                ? 'Bolkar entry karein'
                : 'Tap to speak'
          }
          className={`min-h-[48px] px-4 rounded-full flex items-center justify-center gap-2 font-semibold text-sm transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-slate-500/40 cursor-pointer ${
            isListening
              ? 'bg-red-700 text-white'
              : 'bg-slate-300 text-slate-950 hover:bg-slate-400/70'
          }`}
        >
          {isConnecting ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : isListening ? (
            <Square className="w-4 h-4 fill-current" />
          ) : (
            <Mic className="w-5 h-5" />
          )}
          <span className="whitespace-nowrap">
            {isConnecting
              ? lang === 'hi'
                ? 'Jod raha hai...'
                : 'Connecting...'
              : isListening
                ? lang === 'hi'
                  ? 'Rokein'
                  : 'Stop'
                : lang === 'hi'
                  ? 'Bolein'
                  : 'Speak'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setShowTypeBox((v) => !v)}
          aria-label={showTypeBox ? 'Hide keyboard' : 'Type instead'}
          title={lang === 'hi' ? 'Likh kar bhejein' : 'Type Hinglish'}
          className={`min-h-[44px] min-w-[44px] rounded-full flex items-center justify-center transition-colors cursor-pointer ${
            showTypeBox
              ? 'bg-slate-800 text-white'
              : 'bg-slate-200 text-slate-800 hover:bg-slate-300'
          }`}
        >
          <Keyboard className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
};
