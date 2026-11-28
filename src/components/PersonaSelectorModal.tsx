import { useDialogAccessibility } from '../hooks/useDialogAccessibility';
import React from 'react';
import { X, Shield, Sparkles, GraduationCap, Terminal, Film, Check, Heart } from 'lucide-react';
import { PersonaId, PersonaConfig } from '../types';

export const PERSONA_CONFIGS: PersonaConfig[] = [
  {
    id: 'balanced',
    name: 'LUNA — Best Friend Vibe',
    subtitle: 'Sweet, Sassy, Warm & Deeply Intelligent',
    description: 'Speaks effortless modern Hindi & Hinglish, treats the user like her favorite person — playful, warm and genuinely interested, with world-class brainpower.',
    color: 'from-pink-500 to-purple-600',
    badge: 'FAVORITE COMPANION',
    systemPromptAddon: 'Warm, playful best-friend energy with elite intellect.',
  },
  {
    id: 'academic',
    name: 'Genius Study Partner',
    subtitle: 'Deep STEM Pedagogy & Problem Solving',
    description: 'Master Mathematics, Physics, Chemistry, and Computer Science. Deep pedagogical clarity inspired by Claude & ChatGPT, explained simply and cheerily.',
    color: 'from-amber-400 to-orange-600',
    badge: 'STUDY SPECIALIST',
    systemPromptAddon: 'Brilliant conceptual tutor with interactive analogies.',
  },
  {
    id: 'engineer',
    name: 'Hacker Girlfriend (Lead Architect)',
    subtitle: 'Full-Stack Software Architecture & Debugging',
    description: 'Writes optimized, production-grade TypeScript, Python, Kotlin, and React code with architectural reasoning and edge-case mitigation.',
    color: 'from-emerald-400 to-teal-600',
    badge: 'CODE ARCHITECT',
    systemPromptAddon: 'Elite full-stack software engineer with clean code.',
  },
  {
    id: 'creator',
    name: 'Viral Creative Director',
    subtitle: 'YouTube, Storytelling & Anime/Manhwa Scripts',
    description: 'Brainstorms high-retention video hooks, manhwa / anime recaps, storytelling arcs, viral titles, and SEO descriptions.',
    color: 'from-purple-400 to-pink-600',
    badge: 'VIRAL CREATOR',
    systemPromptAddon: 'High-energy creative storytelling producer.',
  },
  {
    id: 'jarvis',
    name: 'Tactical Genius Protocol',
    subtitle: 'Lightning-Fast Execution & Strategy',
    description: 'Ultra-concise, analytical, and razor-sharp solutions without filler, maintaining her baddie confidence.',
    color: 'from-sky-400 to-indigo-600',
    badge: 'HIGH SPEED',
    systemPromptAddon: 'Ultra-sharp, lightning-fast tactical execution.',
  },
];

interface PersonaSelectorModalProps {
  isOpen: boolean;
  currentPersona: PersonaId;
  onSelectPersona: (persona: PersonaId) => void;
  onClose: () => void;
}

export const PersonaSelectorModal: React.FC<PersonaSelectorModalProps> = ({
  isOpen,
  currentPersona,
  onSelectPersona,
  onClose,
}) => {
  const dialogRef = useDialogAccessibility(isOpen, onClose);
  if (!isOpen) return null;

  const getIcon = (id: PersonaId) => {
    switch (id) {
      case 'balanced':
        return <Heart className="w-5 h-5 text-pink-400" />;
      case 'jarvis':
        return <Shield className="w-5 h-5 text-sky-400" />;
      case 'academic':
        return <GraduationCap className="w-5 h-5 text-amber-400" />;
      case 'engineer':
        return <Terminal className="w-5 h-5 text-emerald-400" />;
      case 'creator':
        return <Film className="w-5 h-5 text-purple-400" />;
      default:
        return <Sparkles className="w-5 h-5 text-cyan-400" />;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Choose a persona" tabIndex={-1} className="luna-modal-panel relative w-full max-w-2xl hud-glass rounded-2xl border border-pink-500/40 p-5 sm:p-6 max-h-[90vh] flex flex-col shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-pink-500/20 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-pink-950/70 border border-pink-400/40 neon-glow-cyan">
              <Heart className="w-5 h-5 text-pink-300" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-hud font-bold text-white tracking-wider">
                Choose a persona
              </h3>
              <p className="text-xs text-pink-300/80 font-subhud">
                Select how your companion behaves and reasons with you
              </p>
            </div>
          </div>
          <button
            aria-label="Close Choose a persona" onClick={onClose}
            type="button"
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Persona Cards List */}
        <div className="flex-1 overflow-y-auto space-y-3 pr-1">
          {PERSONA_CONFIGS.map((persona) => {
            const isSelected = currentPersona === persona.id;
            return (
              <div
                key={persona.id}
                role="button" tabIndex={0} aria-pressed={isSelected}
                onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelectPersona(persona.id); onClose(); } }}
                onClick={() => {
                  onSelectPersona(persona.id);
                  onClose();
                }}
                className={`relative p-4 rounded-xl border transition-all duration-200 cursor-pointer ${
                  isSelected
                    ? 'bg-pink-950/30 border-pink-400 shadow-[0_0_15px_rgba(244,114,182,0.25)]'
                    : 'bg-slate-900/60 border-slate-800 hover:border-pink-500/40 hover:bg-slate-900/90'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="p-2 rounded-lg bg-slate-950 border border-slate-700/80 shrink-0 mt-0.5">
                      {getIcon(persona.id)}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-sm font-hud font-bold text-white tracking-wide">
                          {persona.name}
                        </h4>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-800 text-pink-300 border border-pink-500/20">
                          {persona.badge}
                        </span>
                      </div>
                      <p className="text-xs text-pink-300/90 font-subhud mt-0.5">{persona.subtitle}</p>
                      <p className="text-xs text-slate-300 mt-2 leading-relaxed">{persona.description}</p>
                    </div>
                  </div>
                  {isSelected && (
                    <div className="w-6 h-6 rounded-full bg-pink-500 flex items-center justify-center shrink-0 neon-glow-cyan">
                      <Check className="w-4 h-4 text-black stroke-[3]" />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
