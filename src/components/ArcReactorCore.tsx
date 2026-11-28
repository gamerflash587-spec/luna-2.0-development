import React, { useRef, useEffect, useMemo } from 'react';
import { Mic, Volume2, Cpu, Sparkles, WifiOff, KeyRound, Loader2 } from 'lucide-react';
import { audioService } from '../services/audioService';
import type { ConnectionInfo } from '../hooks/useConnectionStatus';

interface ArcReactorCoreProps {
  isListening: boolean;
  isSpeaking: boolean;
  isProcessing: boolean;
  onToggleMic: () => void;
  statusText?: string;
  connection?: ConnectionInfo;
  className?: string;
}

export const ArcReactorCore: React.FC<ArcReactorCoreProps> = ({
  isListening,
  isSpeaking,
  isProcessing,
  onToggleMic,
  statusText,
  connection,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Dedicated high-performance 60fps canvas renderer (decoupled from React state)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId: number;
    const barsCount = 28;

    const render = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const centerX = canvas.width / 2;
      const centerY = canvas.height / 2;
      const baseRadius = 78;

      const liveAudio = audioService.getLiveFrequencyData();
      const vol = liveAudio.volume;
      const freqs = liveAudio.frequencies;

      // Draw faint background circle
      ctx.beginPath();
      ctx.arc(centerX, centerY, baseRadius, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.12)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Draw radial frequency bars
      for (let i = 0; i < barsCount; i++) {
        const angle = (i / barsCount) * Math.PI * 2;
        let barHeight = 3;

        if (isListening && freqs) {
          const val = freqs[i % freqs.length] || 0;
          barHeight = 4 + (val / 255) * 22;
        } else if (isSpeaking) {
          barHeight = 5 + Math.sin(i * 0.8 + Date.now() / 150) * 10;
        } else if (isProcessing) {
          barHeight = 4 + Math.sin(i * 1.2 + Date.now() / 200) * 6;
        }

        const r1 = baseRadius + 3;
        const r2 = r1 + barHeight;

        const x1 = centerX + Math.cos(angle) * r1;
        const y1 = centerY + Math.sin(angle) * r1;
        const x2 = centerX + Math.cos(angle) * r2;
        const y2 = centerY + Math.sin(angle) * r2;

        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);

        if (isSpeaking) {
          ctx.strokeStyle = `rgba(168, 85, 247, ${0.4 + (barHeight / 25) * 0.6})`;
          ctx.lineWidth = 2.5;
        } else if (isListening) {
          ctx.strokeStyle = `rgba(0, 240, 255, ${0.5 + vol * 0.5})`;
          ctx.lineWidth = 2.5;
        } else {
          ctx.strokeStyle = 'rgba(0, 240, 255, 0.25)';
          ctx.lineWidth = 1.5;
        }
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(animId);
    };
  }, [isListening, isSpeaking, isProcessing]);

  const stateTheme = useMemo(() => {
    if (isListening) {
      return {
        border: 'border-cyan-400',
        text: 'text-cyan-300',
        label: 'LISTENING — SPEAK NOW',
        dot: 'bg-cyan-400 animate-ping',
      };
    }
    if (isSpeaking) {
      return {
        border: 'border-purple-400',
        text: 'text-purple-300',
        label: 'LUNA VOCALIZING',
        dot: 'bg-purple-400 animate-pulse',
      };
    }
    if (isProcessing) {
      return {
        border: 'border-blue-400',
        text: 'text-blue-300',
        label: 'COMPUTING RESPONSE...',
        dot: 'bg-blue-400 animate-spin',
      };
    }
    // Idle → honest connection state
    if (connection?.state === 'offline') {
      return {
        border: 'border-rose-500/60',
        text: 'text-rose-300',
        label: 'OFFLINE — SERVER UNREACHABLE',
        dot: 'bg-rose-500',
      };
    }
    if (connection?.state === 'nokey') {
      return {
        border: 'border-amber-400/70',
        text: 'text-amber-300',
        label: 'OFFLINE — API KEY MISSING',
        dot: 'bg-amber-400 animate-pulse',
      };
    }
    if (connection?.state === 'connecting') {
      return {
        border: 'border-amber-400/50',
        text: 'text-amber-200',
        label: 'CONNECTING…',
        dot: 'bg-amber-300 animate-pulse',
      };
    }
    return {
      border: 'border-cyan-500/30',
      text: 'text-cyan-400/80',
      label: 'LUNA 2.0 ONLINE',
      dot: 'bg-emerald-400',
    };
  }, [isListening, isSpeaking, isProcessing, connection]);

  return (
    <div className={`relative flex flex-col items-center justify-center select-none ${className}`}>
      {/* Outer Holographic Container */}
      <div className="relative w-52 h-52 sm:w-60 sm:h-60 flex items-center justify-center">
        {/* Hardware-accelerated Canvas for Frequency Bars */}
        <canvas
          ref={canvasRef}
          width={240}
          height={240}
          className="absolute inset-0 pointer-events-none w-full h-full"
        />

        {/* Outer Tech Ring 1 (Smooth slow rotation) */}
        <div className="absolute inset-1 rounded-full border border-cyan-500/20 border-dashed animate-spin-slow pointer-events-none" />

        {/* Outer Tech Ring 2 with Marker Ticks */}
        <div className="absolute inset-3 rounded-full border border-cyan-400/25 animate-spin-reverse-slow pointer-events-none">
          <div className="absolute -top-1 left-1/2 -translate-x-1/2 w-3 h-1 bg-cyan-400" />
          <div className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-3 h-1 bg-cyan-400" />
          <div className="absolute top-1/2 -left-1 -translate-y-1/2 h-3 w-1 bg-cyan-400" />
          <div className="absolute top-1/2 -right-1 -translate-y-1/2 h-3 w-1 bg-cyan-400" />
        </div>

        {/* Central Core Dial */}
        <div
          className={`w-32 h-32 sm:w-36 sm:h-36 rounded-full border-2 ${stateTheme.border} transition-colors duration-300 flex items-center justify-center p-2.5 shadow-lg`}
        >
          {/* Interactive Core Sphere */}
          <button
            onClick={onToggleMic}
            type="button"
            aria-label={isListening ? 'Stop listening' : 'Start listening'}
            className={`w-full h-full rounded-full cursor-pointer transition-all duration-300 flex flex-col items-center justify-center relative overflow-hidden focus:outline-none ${
              isListening
                ? 'bg-cyan-950 border border-cyan-400 shadow-[0_0_20px_#00f0ff]'
                : isSpeaking
                ? 'bg-purple-950 border border-purple-400 shadow-[0_0_20px_#a855f7]'
                : isProcessing
                ? 'bg-blue-950 border border-blue-400'
                : 'bg-slate-950 border border-cyan-500/30 hover:border-cyan-400'
            }`}
          >
            {isListening ? (
              <div className="flex flex-col items-center">
                <Mic className="w-8 h-8 text-cyan-200 animate-pulse" />
                <span className="text-[10px] tracking-widest text-cyan-300 mt-1 font-hud font-bold">LISTENING</span>
              </div>
            ) : isSpeaking ? (
              <div className="flex flex-col items-center">
                <Volume2 className="w-8 h-8 text-purple-200" />
                <span className="text-[10px] tracking-widest text-purple-300 mt-1 font-hud font-bold">SPEAKING</span>
              </div>
            ) : isProcessing ? (
              <div className="flex flex-col items-center animate-spin">
                <Cpu className="w-8 h-8 text-blue-300" />
              </div>
            ) : connection?.state === 'offline' ? (
              <div className="flex flex-col items-center">
                <WifiOff className="w-8 h-8 text-rose-300" />
                <span className="text-[9px] tracking-wider text-rose-300 mt-1 font-hud">OFFLINE</span>
              </div>
            ) : connection?.state === 'nokey' ? (
              <div className="flex flex-col items-center">
                <KeyRound className="w-8 h-8 text-amber-300" />
                <span className="text-[9px] tracking-wider text-amber-300 mt-1 font-hud">KEY NEEDED</span>
              </div>
            ) : connection?.state === 'connecting' ? (
              <div className="flex flex-col items-center">
                <Loader2 className="w-8 h-8 text-amber-200 animate-spin" />
                <span className="text-[9px] tracking-wider text-amber-200 mt-1 font-hud">CONNECTING</span>
              </div>
            ) : (
              <div className="flex flex-col items-center group">
                <Sparkles className="w-7 h-7 sm:w-8 sm:h-8 text-cyan-400 group-hover:scale-110 transition-transform" />
                <span className="text-[9px] tracking-wider text-cyan-400/80 mt-1 font-hud">TAP TO SPEAK</span>
              </div>
            )}
          </button>
        </div>
      </div>

      {/* Status Readout Pill */}
      <div className="mt-2 text-center">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-950/80 border border-cyan-500/20">
          <span className={`w-2 h-2 rounded-full ${stateTheme.dot}`} />
          <span className={`text-xs font-hud font-semibold uppercase tracking-wider ${stateTheme.text}`}>
            {statusText || stateTheme.label}
          </span>
        </div>
      </div>
    </div>
  );
};
