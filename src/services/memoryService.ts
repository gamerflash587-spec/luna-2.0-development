import { MemoryItem, MemoryCategory } from '../types';

const STORAGE_KEY = 'luna_personal_memories_v2';
const MEMORY_ENABLED_KEY = 'luna_memory_enabled_v2';

const DEFAULT_MEMORIES: MemoryItem[] = [
  {
    id: 'mem-2',
    category: 'directive',
    content: 'Speak like a warm, expressive, youthful Indian female companion. Use natural, simple modern Hindi and Hinglish with zero textbook robotic words.',
    createdAt: new Date().toISOString(),
    consentConfirmed: true,
  },
  {
    id: 'mem-3',
    category: 'project',
    content: 'Deliver profound, Claude and ChatGPT grade intelligence across coding, science, mathematics, creative writing, and life advice.',
    createdAt: new Date().toISOString(),
    consentConfirmed: true,
  },
];

export const memoryService = {
  isMemoryEnabled(): boolean {
    const stored = localStorage.getItem(MEMORY_ENABLED_KEY);
    return stored !== null ? stored === 'true' : true;
  },

  setMemoryEnabled(enabled: boolean): void {
    localStorage.setItem(MEMORY_ENABLED_KEY, String(enabled));
  },

  getMemories(): MemoryItem[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_MEMORIES));
        return DEFAULT_MEMORIES;
      }
      let items: MemoryItem[] = JSON.parse(raw);
      return items;
    } catch (e) {
      console.error('Failed to load memories:', e);
      return DEFAULT_MEMORIES;
    }
  },

  saveMemories(items: MemoryItem[]): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch (e) {
      console.error('Failed to save memories:', e);
    }
  },

  addMemory(category: MemoryCategory, content: string, consentConfirmed: boolean = true): MemoryItem {
    const memories = this.getMemories();
    const newItem: MemoryItem = {
      id: 'mem-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
      category,
      content: content.trim(),
      createdAt: new Date().toISOString(),
      consentConfirmed,
    };
    memories.unshift(newItem);
    this.saveMemories(memories);
    return newItem;
  },

  updateMemory(id: string, newContent: string, newCategory?: MemoryCategory): boolean {
    const memories = this.getMemories();
    const index = memories.findIndex((m) => m.id === id);
    if (index === -1) return false;

    memories[index].content = newContent.trim();
    if (newCategory) memories[index].category = newCategory;
    this.saveMemories(memories);
    return true;
  },

  deleteMemory(id: string): boolean {
    const memories = this.getMemories();
    const filtered = memories.filter((m) => m.id !== id);
    if (filtered.length === memories.length) return false;
    this.saveMemories(filtered);
    return true;
  },

  clearAllMemories(): void {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([]));
  },

  exportMemories(): string {
    return JSON.stringify(this.getMemories(), null, 2);
  },

  importMemories(jsonString: string): boolean {
    try {
      const parsed = JSON.parse(jsonString);
      if (Array.isArray(parsed)) {
        this.saveMemories(parsed);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  },

  // Inspect prompt for consent memory detection
  detectMemoryIntent(text: string): { detected: boolean; suggestedCategory?: MemoryCategory; suggestedContent?: string } {
    const lower = text.toLowerCase();
    const memoryTriggers = [
      'remember that',
      'remember my',
      'remember this',
      'note that',
      'save this preference',
      'yaad rakhna',
      'yaad rakho',
      'mera naam',
      'meri preference',
    ];

    const hasTrigger = memoryTriggers.some((tr) => lower.includes(tr));
    if (!hasTrigger) return { detected: false };

    // Extract content roughly after the trigger
    let cleanContent = text;
    for (const tr of memoryTriggers) {
      const idx = lower.indexOf(tr);
      if (idx !== -1) {
        cleanContent = text.substring(idx + tr.length).replace(/^[:\s,-]+/, '').trim();
        break;
      }
    }

    let category: MemoryCategory = 'preference';
    if (/project|app|code|work|kaam/i.test(text)) category = 'project';
    else if (/rule|hamesha|always|never|directive/i.test(text)) category = 'directive';

    return {
      detected: true,
      suggestedCategory: category,
      suggestedContent: cleanContent || text,
    };
  },
};
