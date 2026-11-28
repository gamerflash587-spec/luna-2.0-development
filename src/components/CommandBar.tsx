import React, { useEffect, useRef } from 'react';
import { Send, Square, Globe, Sparkles, Trash2, Search, Info } from 'lucide-react';
import { LanguageMode } from '../types';

interface CommandBarProps {
  isListening: boolean;
  isSpeaking: boolean;
  isProcessing: boolean;
  inputText: string;
  onInputChange: (text: string) => void;
  onSend: () => void;
  languageMode: LanguageMode;
  onChangeLanguageMode: (mode: LanguageMode) => void;
  enableSearch: boolean;
  onToggleSearch: () => void;
  onStopSpeaking: () => void;
  onClearHistory: () => void;
  memorySuggestion: { content: string; category: string } | null;
  onConfirmMemorySuggestion: () => void;
  onDismissMemorySuggestion: () => void;
  voiceEngineNotice: string;
  onDismissVoiceNotice: () => void;
}

/**
 * MODE A — CHAT composer. Typed conversation only;
 * voice controls live in the dedicated Talk mode.
 */
export const CommandBar: React.FC<CommandBarProps> = ({
  isSpeaking,
  isProcessing,
  inputText,
  onInputChange,
  onSend,
  languageMode,
  onChangeLanguageMode,
  enableSearch,
  onToggleSearch,
  onStopSpeaking,
  onClearHistory,
  memorySuggestion,
  onConfirmMemorySuggestion,
  onDismissMemorySuggestion,
  voiceEngineNotice,
  onDismissVoiceNotice,
}) => {
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || isProcessing) return;
    onSend();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  const languageLabels: Record<LanguageMode, { short: string; full: string }> = {
    hindi: { short: 'हिन्दी', full: 'हिन्दी (Hindi - Default)' },
    hinglish: { short: 'HINGLISH', full: 'Hinglish (Hindi+Eng)' },
    auto: { short: 'AUTO', full: 'Auto-Detect' },
    english: { short: 'ENG', full: 'English' },
  };

  const canSend = Boolean(inputText.trim()) && !isProcessing;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const field = inputRef.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = Math.min(field.scrollHeight, 160) + 'px';
  }, [inputText]);

  return (
    <div className="w-full max-w-4xl mx-auto px-3 sm:px-6 pt-1 z-20 flex flex-col gap-2 safe-bottom">
      {/* Memory Consent Banner */}
      {memorySuggestion && (
        <div className="w-full p-2.5 rounded-xl hud-glass border border-pink-500/40 bg-pink-950/40 flex items-center justify-between gap-3 text-xs animate-in fade-in slide-in-from-bottom-2">
          <div className="flex items-center gap-2 text-pink-200">
            <Sparkles className="w-4 h-4 text-pink-400 shrink-0" />
            <span>
              Save to memory: <strong className="text-white">"{memorySuggestion.content}"</strong>?
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={onConfirmMemorySuggestion}
              type="button"
              className="px-2.5 py-1 rounded bg-pink-600 hover:bg-pink-500 text-white font-semibold transition-colors cursor-pointer"
            >
              Approve
            </button>
            <button
              onClick={onDismissMemorySuggestion}
              type="button"
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Voice engine honesty notices (e.g., quota → browser voice) */}
      {voiceEngineNotice && (
        <div className="w-full px-3 py-2 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs font-subhud flex items-start justify-between gap-2">
          <span className="flex items-start gap-1.5 min-w-0">
            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span className="break-words">{voiceEngineNotice}</span>
          </span>
          <button
            onClick={onDismissVoiceNotice}
            type="button"
            aria-label="Dismiss notice"
            className="text-slate-400 hover:text-white shrink-0 p-0.5"
          >
            ✕
          </button>
        </div>
      )}

      {/* PREMIUM CHAT COMPOSER */}
      <div className="hud-glass p-2 rounded-2xl border border-pink-500/30 shadow-[0_0_20px_rgba(236,72,153,0.15)] w-full">
        <div className="flex flex-wrap items-center gap-2">
          {/* Toolbar row: full-width on mobile, inline on sm+ */}
          <div className="flex items-center gap-2 w-full sm:w-auto order-first sm:order-none">
            {/* Language Protocol Selector */}
            <select aria-label="Conversation language" title="Conversation language" value={languageMode} onChange={e=>onChangeLanguageMode(e.target.value as LanguageMode)} className="luna-language-select">{(['hindi','hinglish','english','auto'] as LanguageMode[]).map(mode=><option key={mode} value={mode}>{languageLabels[mode].full}</option>)}</select>
            {/* Web Search Grounding Toggle */}
            <button
              onClick={onToggleSearch}
              type="button"
              aria-label={enableSearch ? 'Web search on' : 'Enable web search'}
              title={enableSearch ? 'Web Search ON — LUNA checks live sources' : 'Enable Web Search for current info'}
              className={`p-2 rounded-xl border transition-colors shrink-0 ${
                enableSearch
                  ? 'bg-cyan-950/70 border-cyan-400/60 text-cyan-300 shadow-[0_0_12px_rgba(34,211,238,0.35)]'
                  : 'bg-slate-900/60 border-slate-700/60 text-slate-400 hover:text-cyan-300 hover:border-cyan-500/40'
              }`}
            >
              <Search className="w-4 h-4" />
            </button>

            {/* Clear Conversation History */}
            <button
              onClick={onClearHistory}
              type="button"
              aria-label="Clear chat history"
              title="Start a new conversation"
              className="p-2 rounded-xl bg-slate-900/60 border border-slate-700/60 text-slate-400 hover:text-rose-400 hover:border-rose-500/40 transition-colors shrink-0"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>

          {/* Text Input */}
          <form onSubmit={handleSubmit} className="flex-1 flex items-center relative min-w-0">
            <textarea
              ref={inputRef} rows={1}
              value={inputText}
              onChange={(e) => onInputChange(e.target.value)}
              onKeyDown={handleKeyDown}
              aria-label="Message LUNA"
              placeholder="Message LUNA…"
              className="resize-none min-h-11 max-h-40 w-full bg-slate-950/70 border border-pink-500/20 focus:border-pink-400 rounded-xl py-2.5 pl-3.5 pr-3 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-pink-400/50 font-subhud transition-all"
            />
          </form>

          {/* Send */}
          <button
            type="button"
            onClick={() => canSend && onSend()}
            aria-label="Send message"
            title="Send to LUNA"
            disabled={!canSend}
            className={`p-2.5 rounded-xl font-hud transition-all shrink-0 ${
              canSend
                ? 'bg-gradient-to-r from-pink-600 to-purple-600 hover:from-pink-500 hover:to-purple-500 text-white shadow-[0_0_15px_rgba(236,72,153,0.35)] cursor-pointer'
                : 'bg-slate-900/70 border border-slate-700/60 text-slate-600 cursor-not-allowed'
            }`}
          >
            <Send className="w-4 h-4" />
          </button>

          {/* Stop speaking when active */}
          {isSpeaking && (
            <button
              onClick={onStopSpeaking}
              type="button"
              aria-label="Stop speaking"
              title="Interrupt & Stop Speaking"
              className="flex items-center gap-1 px-3 py-2.5 rounded-xl bg-slate-900 border border-pink-400 text-pink-300 text-xs font-hud font-semibold hover:bg-slate-800 transition-colors animate-pulse shrink-0"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span className="hidden sm:inline">STOP</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
