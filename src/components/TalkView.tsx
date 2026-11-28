import React from 'react';
import { Mic, MicOff, Square, Volume2, RefreshCw, Info } from 'lucide-react';
import { audioService } from '../services/audioService';
import type { ConnectionInfo } from '../hooks/useConnectionStatus';

interface TalkViewProps {
  selectedVoiceLabel: string;
  isListening: boolean;
  isTranscribing: boolean;
  isSpeaking: boolean;
  isProcessing: boolean;
  interimTranscript: string;
  statusText: string;
  lastResponse: string;
  voiceEngineNotice: string;
  micError: string;
  isInterrupted: boolean;
  responseError: boolean;
  onToggleMic: () => void;
  onStopSpeaking: () => void;
  onSendNow: () => void;
  pendingText: string;
  connection: ConnectionInfo;
  languageLabel: string;
}

/**
 * MODE B — TALK. Dedicated voice companion view: big mic orb, live transcript,
 * auto-submission on final recognition, speaking state, honest voice notices.
 */
export const TalkView: React.FC<TalkViewProps> = ({
  selectedVoiceLabel,
  isListening,
  isTranscribing,
  isSpeaking,
  isProcessing,
  interimTranscript,
  statusText,
  lastResponse,
  voiceEngineNotice,
  micError,
  isInterrupted,
  responseError,
  onToggleMic,
  onStopSpeaking,
  onSendNow,
  pendingText,
  connection,
  languageLabel,
}) => {
  const showPending = Boolean(pendingText.trim()) && !isProcessing && !isSpeaking;
  const recognitionSupported = audioService.isSpeechRecognitionSupported();

  return (
    <div className="luna-talk flex-1 flex flex-col items-center overflow-y-auto px-4 py-6 gap-5">
      <header className="luna-talk-heading"><p className="luna-eyebrow">A LITTLE SPACE TO CONNECT</p><h2>Let’s talk.</h2><p>{selectedVoiceLabel} · {languageLabel}</p></header>
      {/* Honest capability limitation */}
      {!recognitionSupported && (
        <div className="w-full max-w-2xl px-3 py-2 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs font-subhud flex items-start gap-1.5">
          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>
            Speech recognition isn't available in this browser. Voice input needs Chrome, Edge, or Android Chrome —
            or use <strong>Chat mode</strong> for typing. Voice output depends on your selected engine and device.
          </span>
        </div>
      )}
      {audioService.usesDirectAudioChat() && (
        <div className="w-full max-w-2xl px-3 py-2 rounded-xl bg-slate-950/70 border border-cyan-500/20 text-slate-300 text-xs font-subhud flex items-start gap-1.5">
          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-cyan-300" />
          <span>Your voice goes to Gemini for a reply. LUNA does not save the recording.</span>
        </div>
      )}

      {/* Mic orb + status */}
      <div className="w-full flex flex-col items-center gap-2 pt-2">
        <button
          onClick={onToggleMic}
          type="button"
          disabled={!recognitionSupported || isTranscribing}
          aria-label={isListening ? 'Stop listening' : isSpeaking ? 'Interrupt LUNA and start listening' : 'Start talking to LUNA'}
          className={`relative luna-mic-orb w-36 h-36 sm:w-44 sm:h-44 rounded-full border-2 flex items-center justify-center transition-all duration-300 focus-visible:outline ${
            isListening
              ? 'border-cyan-400 bg-cyan-950 shadow-[0_0_40px_#00f0ff]'
              : isSpeaking
              ? 'border-purple-400 bg-purple-950 shadow-[0_0_40px_#a855f7]'
              : isTranscribing || isProcessing
              ? 'border-blue-400 bg-blue-950 shadow-[0_0_30px_rgba(96,165,250,0.6)]'
              : connection.state === 'online'
              ? 'border-cyan-500/40 bg-slate-950 hover:border-cyan-400 shadow-[0_0_25px_rgba(0,240,255,0.15)]'
              : 'border-slate-600/60 bg-slate-950'
          }`}
        >
          {isListening ? (
            <Mic className="w-16 h-16 text-cyan-200 animate-pulse" />
          ) : isSpeaking ? (
            <Mic className="w-16 h-16 text-purple-200" />
          ) : isProcessing ? (
            <RefreshCw className="w-14 h-14 text-blue-300 animate-spin" />
          ) : (
            <Mic className={`w-16 h-16 ${connection.state === 'online' ? 'text-cyan-400' : 'text-slate-600'}`} />
          )}
          {isListening && <span className="absolute inset-4 rounded-full border border-cyan-400/40 animate-ping" />}
        </button>

        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-950/80 border border-cyan-500/20">
          <span
            className={`w-2 h-2 rounded-full ${
              isListening
                ? 'bg-cyan-400 animate-ping'
                : isSpeaking
                ? 'bg-purple-400 animate-pulse'
                : isTranscribing || isProcessing
                ? 'bg-blue-400 animate-spin'
                : connection.state === 'online'
                ? 'bg-emerald-400'
                : 'bg-rose-500'
            }`}
          />
          <span className="text-xs font-hud font-semibold uppercase tracking-wider text-cyan-300/90">
            {statusText ||
              (micError || responseError
                ? (micError ? 'MICROPHONE ERROR' : 'LUNA ERROR')
                : isInterrupted
                ? isListening ? 'INTERRUPTED · LISTENING' : 'INTERRUPTED'
                : isListening
                ? 'LISTENING — SPEAK NOW'
                : isSpeaking
                ? 'LUNA SPEAKING'
                : isTranscribing
                ? 'TRANSCRIBING VOICE…'
                : isProcessing
                ? 'THINKING…'
                : connection.state === 'online'
                ? `TAP MIC TO TALK · ${languageLabel}`
                : connection.state === 'degraded'
                ? 'AI NOT YET VERIFIED · TRY A MESSAGE'
                : connection.state === 'nokey'
                ? 'ADD AN AI KEY IN SETTINGS'
                : 'AI OFFLINE — CHECK CONNECTION')}
          </span>
        </div>
      </div>

      {micError && (
        <div role="alert" className="w-full max-w-2xl px-3 py-2 rounded-xl bg-rose-950/50 border border-rose-500/50 text-rose-200 text-xs font-subhud">
          {micError}
        </div>
      )}

      {responseError && lastResponse && (
        <div role="alert" className="w-full max-w-2xl px-3 py-2 rounded-xl bg-rose-950/50 border border-rose-500/50 text-rose-200 text-xs font-subhud">
          {lastResponse}
        </div>
      )}

      {/* Live transcript area */}
      <div className="w-full max-w-2xl flex flex-col gap-3">
        {isListening && (
          <div className="p-3.5 rounded-2xl hud-glass border border-cyan-400/50 text-cyan-100 min-h-[72px]">
            <div className="text-[10px] font-hud text-cyan-400 mb-1 flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping" />
              YOUR VOICE · LIVE
            </div>
            <p className="font-subhud text-sm sm:text-base italic">
              {interimTranscript || 'बोलना शुरू करो… (start speaking)'}
            </p>
            <p className="text-[10px] text-cyan-400/70 mt-1.5 font-subhud">
              Final speech auto-sends when you stop talking.
            </p>
          </div>
        )}

        {showPending && (
          <div className="p-3.5 rounded-2xl hud-glass border border-amber-400/50 text-amber-100">
            <div className="text-[10px] font-hud text-amber-300 mb-1">TRANSCRIPT READY</div>
            <p className="font-subhud text-sm">{pendingText}</p>
            <button
              onClick={onSendNow}
              type="button"
              className="mt-2 px-3 py-1.5 rounded-lg bg-gradient-to-r from-pink-600 to-purple-600 text-white text-xs font-hud font-bold hover:from-pink-500 hover:to-purple-500"
            >
              Send to LUNA
            </button>
          </div>
        )}

        {voiceEngineNotice && (
          <div className="px-3 py-2 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs font-subhud">
            {voiceEngineNotice}
          </div>
        )}

        {/* What LUNA is saying / just said */}
        {isSpeaking && lastResponse && (
          <div className="p-3.5 rounded-2xl hud-glass border border-purple-400/50 text-purple-100">
            <div className="text-[10px] font-hud text-purple-300 mb-1 flex items-center gap-1.5">
              <Volume2 className="w-3 h-3" />
              LUNA IS SAYING
            </div>
            <p className="font-subhud text-sm whitespace-pre-wrap max-h-56 overflow-y-auto">{lastResponse}</p>
          </div>
        )}

        {/* Stop control while speaking */}
        {isSpeaking && (
          <button
            onClick={onStopSpeaking}
            type="button"
            className="self-center flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 border border-pink-400 text-pink-300 text-sm font-hud font-bold hover:bg-slate-800 animate-pulse"
          >
            <Square className="w-4 h-4 fill-current" />
            STOP SPEAKING
          </button>
        )}
      </div>
    </div>
  );
};
