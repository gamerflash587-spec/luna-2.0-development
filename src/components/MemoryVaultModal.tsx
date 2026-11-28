import { useDialogAccessibility } from '../hooks/useDialogAccessibility';
import React, { useState } from 'react';
import { X, Brain, Trash2, Plus, Edit2, Check, Download, Upload, ShieldCheck, ToggleLeft, ToggleRight } from 'lucide-react';
import { MemoryItem, MemoryCategory } from '../types';

interface MemoryVaultModalProps {
  isOpen: boolean;
  memories: MemoryItem[];
  isMemoryEnabled: boolean;
  onToggleMemoryEnabled: (enabled: boolean) => void;
  onAddMemory: (category: MemoryCategory, content: string) => void;
  onUpdateMemory: (id: string, content: string, category?: MemoryCategory) => void;
  onDeleteMemory: (id: string) => void;
  onClearAll: () => void;
  onExport: () => void;
  onImport: (jsonString: string) => void;
  onClose: () => void;
}

export const MemoryVaultModal: React.FC<MemoryVaultModalProps> = ({
  isOpen,
  memories,
  isMemoryEnabled,
  onToggleMemoryEnabled,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
  onClearAll,
  onExport,
  onImport,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'all' | MemoryCategory>('all');
  const [newContent, setNewContent] = useState('');
  const [newCategory, setNewCategory] = useState<MemoryCategory>('preference');
  const [isAdding, setIsAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  const dialogRef = useDialogAccessibility(isOpen, onClose);
  if (!isOpen) return null;

  const filteredMemories =
    activeTab === 'all' ? memories : memories.filter((m) => m.category === activeTab);

  const handleStartEdit = (item: MemoryItem) => {
    setEditingId(item.id);
    setEditingText(item.content);
  };

  const handleSaveEdit = (id: string) => {
    if (editingText.trim()) {
      onUpdateMemory(id, editingText.trim());
    }
    setEditingId(null);
  };

  const handleCreateMemory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContent.trim()) return;
    onAddMemory(newCategory, newContent.trim());
    setNewContent('');
    setIsAdding(false);
  };

  const categoryBadges: Record<MemoryCategory, { label: string; color: string }> = {
    preference: { label: 'PREFERENCE', color: 'text-cyan-300 border-cyan-500/40 bg-cyan-950/40' },
    project: { label: 'PROJECT', color: 'text-amber-300 border-amber-500/40 bg-amber-950/40' },
    directive: { label: 'DIRECTIVE', color: 'text-purple-300 border-purple-500/40 bg-purple-950/40' },
    personal: { label: 'PERSONAL', color: 'text-emerald-300 border-emerald-500/40 bg-emerald-950/40' },
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Memory Vault" tabIndex={-1} className="luna-modal-panel relative w-full max-w-2xl hud-glass rounded-2xl border border-purple-500/40 p-5 sm:p-6 max-h-[90vh] flex flex-col shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-purple-500/20 mb-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-purple-950/70 border border-purple-400/40">
              <Brain className="w-5 h-5 text-purple-300" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-hud font-bold text-white tracking-wider flex items-center gap-2">
                Memory Vault
                <span className="text-xs font-code px-2 py-0.5 rounded-full border border-purple-500/40 bg-purple-950/50 text-purple-200">
                  {memories.length} RECORDS
                </span>
              </h3>
              <p className="text-xs text-purple-300/80 font-subhud">
                The things you’ve chosen to remember.
              </p>
            </div>
          </div>
          <button
            aria-label="Close Memory Vault" onClick={onClose}
            type="button"
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Global Memory Active Toggle & Consent Notice */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl bg-purple-950/30 border border-purple-500/30 mb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <p className="text-xs text-slate-300 font-subhud leading-snug">
              Memories stay on this device unless you enable account sync. Pause memory to stop using saved memories in replies.
            </p>
          </div>
          <button
            aria-pressed={isMemoryEnabled} aria-label="Use saved memories" onClick={() => onToggleMemoryEnabled(!isMemoryEnabled)}
            type="button"
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg border font-hud text-xs transition-colors shrink-0"
            style={{
              borderColor: isMemoryEnabled ? '#a855f7' : '#64748b',
              backgroundColor: isMemoryEnabled ? 'rgba(168,85,247,0.15)' : 'rgba(15,23,42,0.6)',
              color: isMemoryEnabled ? '#e9d5ff' : '#94a3b8',
            }}
          >
            {isMemoryEnabled ? <ToggleRight className="w-4 h-4 text-purple-400" /> : <ToggleLeft className="w-4 h-4" />}
            {isMemoryEnabled ? 'MEMORY: ACTIVE' : 'MEMORY: PAUSED'}
          </button>
        </div>

        {/* Category Filter Tabs & Add Button */}
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex flex-wrap items-center gap-1 pb-1 text-xs font-subhud">
            {(['all', 'preference', 'project', 'directive', 'personal'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                type="button"
                className={`px-2.5 py-1 rounded-lg transition-colors capitalize ${
                  activeTab === tab
                    ? 'bg-purple-600 text-white font-semibold'
                    : 'text-slate-400 hover:text-white hover:bg-slate-900'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <button
            onClick={() => setIsAdding(!isAdding)}
            type="button"
            className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-purple-950/80 border border-purple-400 text-purple-200 text-xs font-hud hover:bg-purple-900 transition-colors shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Memory
          </button>
        </div>

        {/* Add Memory Form */}
        {isAdding && (
          <form onSubmit={handleCreateMemory} className="p-3 rounded-xl bg-slate-900/90 border border-purple-500/40 mb-3 space-y-2">
            <div className="flex items-center gap-2">
              <label className="text-xs font-hud text-purple-300">Category:</label>
              <select
                aria-label="Memory category" value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
                className="bg-slate-950 text-xs text-white border border-purple-500/30 rounded px-2 py-1 focus:outline-none"
              >
                <option value="preference">Preference (Tone, Language)</option>
                <option value="project">Project (Apps, Goals)</option>
                <option value="directive">Directive (Rules, Titles)</option>
                <option value="personal">Personal (Identity, Bio)</option>
              </select>
            </div>
            <textarea
              rows={2}
              aria-label="Memory content" value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="e.g. Always provide code in TypeScript and focus on mobile performance..."
              className="w-full bg-slate-950 text-xs text-white border border-purple-500/30 rounded-lg p-2 focus:outline-none focus:border-purple-400"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsAdding(false)}
                className="px-2.5 py-1 text-xs text-slate-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3 py-1 bg-purple-600 hover:bg-purple-500 text-white rounded text-xs font-hud font-semibold"
              >
                Save Record
              </button>
            </div>
          </form>
        )}

        {/* Memory Items List */}
        <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
          {filteredMemories.length === 0 ? (
            <div className="py-8 text-center text-slate-500 text-xs font-subhud">
              {memories.length === 0 ? "Nothing saved yet. Add something you’d like LUNA to remember." : "No memories in this category. Try another filter."}
            </div>
          ) : (
            filteredMemories.map((item) => (
              <div
                key={item.id}
                className="p-3 rounded-xl bg-slate-900/60 border border-slate-800 hover:border-purple-500/30 transition-all flex flex-col gap-1.5"
              >
                <div className="flex items-center justify-between text-[10px] font-code">
                  <span className={`px-2 py-0.5 rounded border ${categoryBadges[item.category].color}`}>
                    {categoryBadges[item.category].label}
                  </span>
                  <span className="text-slate-500">{new Date(item.createdAt).toLocaleDateString()}</span>
                </div>

                {editingId === item.id ? (
                  <div className="flex items-center gap-2 mt-1">
                    <input
                      type="text"
                      aria-label="Edit memory content" value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                      className="flex-1 bg-slate-950 border border-purple-400 rounded px-2 py-1 text-xs text-white"
                      autoFocus
                    />
                    <button
                      onClick={() => handleSaveEdit(item.id)}
                      type="button"
                      className="p-1 rounded bg-purple-600 text-white"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-slate-200 font-subhud leading-relaxed">{item.content}</p>
                )}

                <div className="flex items-center justify-end gap-2 pt-1 border-t border-white/5 text-slate-400">
                  <button
                    onClick={() => handleStartEdit(item)}
                    type="button"
                    title="Edit Memory"
                    className="p-1 hover:text-purple-300 transition-colors"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => onDeleteMemory(item.id)}
                    type="button"
                    title="Delete Memory"
                    className="p-1 hover:text-red-400 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer Actions (Export, Import, Clear All) */}
        <div className="pt-3 border-t border-purple-500/20 mt-3 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <button
              onClick={onExport}
              type="button"
              className="flex items-center gap-1 text-slate-400 hover:text-purple-300 font-code transition-colors"
            >
              <Download className="w-3.5 h-3.5" /> Export JSON
            </button>
            <label className="flex items-center gap-1 text-slate-400 hover:text-purple-300 font-code cursor-pointer transition-colors">
              <Upload className="w-3.5 h-3.5" /> Import
              <input
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    const reader = new FileReader();
                    reader.onload = (event) => {
                      const text = event.target?.result as string;
                      if (text) onImport(text);
                    };
                    reader.readAsText(file);
                  }
                }}
              />
            </label>
          </div>

          <button
            onClick={onClearAll}
            type="button"
            className="text-red-400 hover:text-red-300 font-code transition-colors"
          >
            Clear All
          </button>
        </div>
      </div>
    </div>
  );
};
