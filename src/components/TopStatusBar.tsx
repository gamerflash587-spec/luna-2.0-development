import React, { useState, useEffect } from 'react';
import { Shield, Brain, Settings, Volume2, VolumeX, Sun, Sparkles, MessageCircle, Mic, Download, UserRound } from 'lucide-react';
import { PersonaId } from '../types';
import type { ConnectionInfo } from '../hooks/useConnectionStatus';

interface TopStatusBarProps {
  selectedVoiceLabel: string;
  currentPersona: PersonaId;
  personaName: string;
  memoryCount: number;
  autoSpeak: boolean;
  onToggleAutoSpeak: () => void;
  onOpenPersonaModal: () => void;
  onOpenMemoryModal: () => void;
  onOpenSettingsModal: () => void;
  isWakeLockActive: boolean;
  connection: ConnectionInfo;
  mode: 'chat' | 'talk';
  onModeChange: (mode: 'chat' | 'talk') => void;
  accountEnabled: boolean;
  accountLabel: string;
  onOpenAccount: () => void;
}

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

const CONNECTION_BADGE: Record<ConnectionInfo['state'], { label: string; cls: string }> = {
  connecting: { label: 'Connecting', cls: 'border-amber-400/40 text-amber-300 bg-amber-950/40 animate-pulse' },
  online: { label: 'AI connected', cls: 'border-emerald-400/40 text-emerald-300 bg-emerald-950/40' },
  degraded: { label: 'AI not verified', cls: 'border-amber-400/50 text-amber-300 bg-amber-950/40 animate-pulse' },
  nokey: { label: 'Setup needed', cls: 'border-amber-400/50 text-amber-300 bg-amber-950/40 animate-pulse' },
  offline: { label: 'Offline', cls: 'border-rose-400/50 text-rose-300 bg-rose-950/40' },
};

export const TopStatusBar: React.FC<TopStatusBarProps> = ({
  selectedVoiceLabel,
  currentPersona,
  personaName,
  memoryCount,
  autoSpeak,
  onToggleAutoSpeak,
  onOpenPersonaModal,
  onOpenMemoryModal,
  onOpenSettingsModal,
  isWakeLockActive,
  connection,
  mode,
  onModeChange,
  accountEnabled,
  accountLabel,
  onOpenAccount,
}) => {
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);

  useEffect(() => {
    const isStandalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;
    setIsInstalled(Boolean(isStandalone));

    const handleBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  return (
    <header className="luna-topbar">
      <div className="luna-brand"><span className="luna-brand-mark"><Sparkles size={21}/></span><div><h1>LUNA <span>2.0</span></h1><p>{selectedVoiceLabel}</p></div></div>
      <div className="luna-mode-switch" role="group" aria-label="Conversation mode">
        <button type="button" aria-pressed={mode==='chat'} aria-label="Chat mode" onClick={()=>onModeChange('chat')}><MessageCircle size={17}/>Chat</button>
        <button type="button" aria-pressed={mode==='talk'} aria-label="Talk mode" onClick={()=>onModeChange('talk')}><Mic size={17}/>Talk</button>
      </div>
      <div className="luna-top-actions"><span className={`luna-connection ${connection.state}`} title={connection.detail || 'AI connection status'}>{CONNECTION_BADGE[connection.state].label}</span>
        {isWakeLockActive && <span title="Screen keep-awake is active"><Sun size={15}/></span>}
        {installPrompt && !isInstalled && <button type="button" className="luna-icon-button" aria-label="Install LUNA" title="Install LUNA" onClick={()=>void handleInstall()}><Download size={18}/></button>}
        <button type="button" className="luna-icon-button" aria-label={`Memory Vault, ${memoryCount} memories`} title="Memory Vault" onClick={onOpenMemoryModal}><Brain size={18}/></button>
        {accountEnabled && <button type="button" className="luna-icon-button" aria-label="Account and cloud sync" title="Account and cloud sync" onClick={onOpenAccount}><UserRound size={18}/></button>}
        <button type="button" className="luna-icon-button" aria-label={autoSpeak?'Mute automatic spoken replies':'Enable automatic spoken replies'} aria-pressed={autoSpeak} title={autoSpeak?'Speaker on':'Speaker muted'} onClick={onToggleAutoSpeak}>{autoSpeak?<Volume2 size={18}/>:<VolumeX size={18}/>}</button>
        <button type="button" className="luna-icon-button" aria-label="Open settings" title="Settings & Audio Voices" onClick={onOpenSettingsModal}><Settings size={18}/></button>
      </div>
    </header>
  );
};
