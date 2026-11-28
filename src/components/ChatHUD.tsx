import React, { useRef, useEffect } from 'react';
import { Volume2, VolumeX, Copy, Check, BookmarkPlus, Sparkles, User, Bot, CornerDownRight } from 'lucide-react';
import { Message } from '../types';

interface ChatHUDProps {
  messages: Message[];
  interimTranscript: string;
  isListening: boolean;
  isSpeaking: boolean;
  onSpeakMessage: (text: string) => void;
  onStopSpeaking: () => void;
  onSaveToMemory: (content: string) => void;
  onSelectQuickPrompt: (prompt: string) => void;
}

export const ChatHUD: React.FC<ChatHUDProps> = ({
  messages,
  interimTranscript,
  isListening,
  isSpeaking,
  onSpeakMessage,
  onStopSpeaking,
  onSaveToMemory,
  onSelectQuickPrompt,
}) => {
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [copyError, setCopyError] = React.useState('');
  const [copiedId, setCopiedId] = React.useState<string | null>(null);

  useEffect(() => {
    if (followLatest.current && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, interimTranscript]);

  useEffect(() => () => { if (copyTimer.current) clearTimeout(copyTimer.current); }, []);
  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id); setCopyError('');
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopiedId(null), 2000);
    } catch { setCopyError('Could not copy. Select the text and use your device’s copy command.'); }
  };

  const quickPrompts = [
    { label: '🌸 हेलो लूना', prompt: 'हेलो लूना! 😄 आज क्या चल रहा है?' },
    { label: '💡 क्या-क्या कर सकती हो?', prompt: 'मुझे बताओ कि तुम क्या-क्या कर सकती हो।' },
    { label: '❤️ आज मन उदास है', prompt: 'आज मेरा मन थोड़ा उदास है, क्या तुम मेरी बात सुनोगी?' },
    { label: '🚀 New Business Idea', prompt: 'Luna, aaj mujhe ek new business idea chahiye.' },
  ];

  return (
    <div
      ref={scrollRef}
      onScroll={e => { const el=e.currentTarget; followLatest.current=el.scrollHeight-el.scrollTop-el.clientHeight<90; }}
      className="luna-chat flex-1 min-h-0 w-full max-w-4xl mx-auto flex flex-col overflow-y-auto px-3 sm:px-6 py-4 space-y-6"
      aria-live="polite"
      aria-label="Conversation with LUNA"
    >
      {/* Empty State / Welcome HUD */}
      {messages.length === 0 && !interimTranscript && (
        <div className="my-auto py-8 flex flex-col items-center justify-center text-center">
          <div className="w-16 h-16 rounded-2xl bg-cyan-950/40 border border-cyan-400/30 flex items-center justify-center mb-4 neon-glow-cyan">
            <Sparkles className="w-8 h-8 text-cyan-300" />
          </div>
          <h2 className="text-xl sm:text-2xl font-hud font-bold text-white tracking-wider mb-2">
            A little space, just for us.
          </h2>
          <p className="text-sm sm:text-base text-pink-200/90 max-w-md font-subhud mb-6">
            तुम्हारी अपनी साथी जो सिर्फ जवाब नहीं देती, बल्कि तुम्हें समझती भी है। बोलो या चैट करो, हर मुश्किल मिलकर हल करेंगे!
          </p>

          {/* Quick Start Protocols */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-lg">
            {quickPrompts.map((item, idx) => (
              <button
                key={idx}
                onClick={() => onSelectQuickPrompt(item.prompt)}
                type="button"
                className="text-left p-3 rounded-xl hud-glass border border-cyan-500/20 hover:border-cyan-400/50 hover:bg-cyan-950/30 transition-all group"
              >
                <div className="flex items-center gap-2 text-cyan-400 text-xs font-hud font-semibold mb-1 group-hover:text-cyan-300">
                  <CornerDownRight className="w-3.5 h-3.5 text-cyan-400" />
                  {item.label}
                </div>
                <div className="text-xs text-slate-400 line-clamp-1">{item.prompt}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Messages Stream */}
      {messages.map((msg) => {
        const isUser = msg.role === 'user';
        const isTyping = msg.isStreaming && !msg.content.trim();
        return (
          <div
            key={msg.id}
            className={`flex items-start gap-2.5 sm:gap-3.5 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}
          >
            {/* Avatar Badge */}
            <div
              className={`w-8 h-8 rounded-lg shrink-0 flex items-center justify-center border ${
                isUser
                  ? 'bg-purple-950/70 border-purple-400/50 text-purple-300'
                  : 'bg-cyan-950/70 border-cyan-400/50 text-cyan-300 neon-glow-cyan'
              }`}
            >
              {isUser ? <User className="w-4 h-4" /> : <Bot className="w-4 h-4" />}
            </div>

            {/* Bubble Content */}
            <div
              className={`message-bubble relative max-w-[85%] sm:max-w-[78%] rounded-2xl p-3.5 sm:p-4 text-sm leading-relaxed ${
                isUser
                  ? 'bg-purple-950/40 border border-purple-500/30 text-purple-100 rounded-tr-none'
                  : msg.isError
                  ? 'bg-rose-950/30 border border-rose-500/40 text-rose-100 rounded-tl-none'
                  : msg.isOfflineNotice
                  ? 'bg-amber-950/30 border border-amber-500/40 text-amber-100 rounded-tl-none'
                  : 'hud-glass border border-cyan-500/25 text-slate-100 rounded-tl-none'
              }`}
            >
              {/* Header inside bubble */}
              <div className="flex items-center justify-between gap-4 mb-1 text-[11px] font-code opacity-75 border-b border-white/5 pb-1">
                <span className={isUser ? 'text-purple-300' : msg.isError ? 'text-rose-300' : msg.isOfflineNotice ? 'text-amber-300' : 'text-cyan-300'}>
                  {isUser ? 'You' : msg.isError ? 'Couldn’t complete response' : msg.isOfflineNotice ? 'Offline' : msg.isProactive ? 'LUNA · POPPED IN' : 'LUNA 2.0'}
                </span>
                <span className="text-slate-400">{msg.timestamp}</span>
              </div>

              {/* Message Body with Code & Text formatting */}
              <div className="whitespace-pre-wrap break-words font-subhud text-sm sm:text-base leading-relaxed">
                {isTyping ? (
                  <span className="inline-flex items-center gap-1.5 py-1" aria-label="LUNA is typing">
                    <span className="typing-dot" />
                    <span className="typing-dot typing-dot-delay-1" />
                    <span className="typing-dot typing-dot-delay-2" />
                  </span>
                ) : (
                  formatMessageContent(msg.content)
                )}
              </div>

              {/* Bottom Action Toolbar */}
              {!isTyping && (
                <div className="mt-2.5 pt-2 border-t border-white/5 flex items-center justify-end gap-1.5 text-xs text-slate-400">
                  {!isUser && (
                    <button
                      onClick={() => isSpeaking ? onStopSpeaking() : onSpeakMessage(msg.content)}
                      type="button"
                      aria-label={isSpeaking ? 'Stop speaking' : 'Read aloud'}
                      aria-pressed={isSpeaking}
                      title={isSpeaking ? 'Stop speaking' : 'Read aloud'}
                      className="p-1 rounded hover:text-cyan-300 hover:bg-cyan-950/40 transition-colors"
                    >
                      {isSpeaking ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                    </button>
                  )}
                  <button
                    onClick={() => handleCopy(msg.id, msg.content)}
                    type="button"
                    aria-label="Copy text"
                    title="Copy Text"
                    className="p-1 rounded hover:text-cyan-300 hover:bg-cyan-950/40 transition-colors"
                  >
                    {copiedId === msg.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    onClick={() => onSaveToMemory(msg.content)}
                    type="button"
                    aria-label="Save to memory"
                    title="Save snippet to Long-Term Memory"
                    className="p-1 rounded hover:text-purple-300 hover:bg-purple-950/40 transition-colors"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      })}

      {/* Live Interim Speech Preview (Real-time Speech Recognition) */}
      {isListening && interimTranscript && (
        <div className="flex items-start gap-2.5 sm:gap-3.5 flex-row-reverse animate-pulse">
          <div className="w-8 h-8 rounded-lg shrink-0 flex items-center justify-center bg-cyan-900/60 border border-cyan-400 text-cyan-200">
            <User className="w-4 h-4" />
          </div>
          <div className="max-w-[85%] rounded-2xl rounded-tr-none p-3 bg-cyan-950/50 border border-cyan-400/50 text-cyan-200 text-sm">
            <div className="text-[10px] font-hud text-cyan-400 mb-1 flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping" />
              VOICE TRANSCRIBING...
            </div>
            <p className="font-subhud italic text-sm">{interimTranscript}</p>
          </div>
        </div>
      )}

      {copyError && <p role="status" className="text-xs text-amber-200">{copyError}</p>}
      <div ref={bottomRef} />
    </div>
  );
};

// Formatter for code blocks and text
function formatMessageContent(content: string) {
  // If text contains markdown code block ```lang ... ```
  if (content.includes('```')) {
    const parts = content.split(/(```[\s\S]*?```)/g);
    return parts.map((part, index) => {
      if (part.startsWith('```') && part.endsWith('```')) {
        const lines = part.slice(3, -3).trim().split('\n');
        const lang = lines[0].match(/^[a-zA-Z0-9_-]+$/) ? lines[0] : '';
        const code = lang ? lines.slice(1).join('\n') : lines.join('\n');

        return (
          <div key={index} className="my-2.5 rounded-lg overflow-hidden border border-cyan-500/30 bg-slate-950/80">
            <div className="flex items-center justify-between px-3 py-1 bg-slate-900/90 border-b border-cyan-500/20 text-[11px] font-code text-cyan-400">
              <span>{lang || 'CODE'}</span>
              <button
                type="button"
                onClick={() => navigator.clipboard.writeText(code)}
                className="hover:text-cyan-200 text-slate-400 text-[10px]"
              >
                Copy Code
              </button>
            </div>
            <pre className="p-3 text-xs sm:text-sm font-code text-emerald-300 overflow-x-auto leading-relaxed">
              <code>{code}</code>
            </pre>
          </div>
        );
      }
      return <span key={index}>{part}</span>;
    });
  }

  return content;
}
