const { contextBridge, ipcRenderer } = require('electron');
let indusRequestSequence = 0;

contextBridge.exposeInMainWorld('lunaDesktop', Object.freeze({
  isDesktop: true,
  credentials: Object.freeze({
    getSummary: () => ipcRenderer.invoke('luna:credentials:summary'),
    addKey: (provider, key) => ipcRenderer.invoke('luna:credentials:add', provider, key),
    replaceKey: (provider, id, key) => ipcRenderer.invoke('luna:credentials:replace', provider, id, key),
    removeKey: (provider, id) => ipcRenderer.invoke('luna:credentials:remove', provider, id),
    saveVoiceSettings: (settings) => ipcRenderer.invoke('luna:credentials:save-voice', settings),
    completeSetup: () => ipcRenderer.invoke('luna:credentials:complete-setup'),
    testGeminiKey: (id) => ipcRenderer.invoke('luna:credentials:test-gemini', id),
  }),
  kokoro: Object.freeze({
    getStatus: () => ipcRenderer.invoke('luna:kokoro:status'),
    synthesize: (text, options) => ipcRenderer.invoke('luna:kokoro:synthesize', text, options),
    cancelAll: () => ipcRenderer.invoke('luna:kokoro:cancel-all'),
  }),
  indus: Object.freeze({
    getStatus: () => ipcRenderer.invoke('luna:indus:status'),
    synthesize: (text, onChunk) => {
      const requestId = `inaya_${Date.now()}_${++indusRequestSequence}`;
      const receiveChunk = (_event, message) => {
        if (!message || message.requestId !== requestId || !(message.audio instanceof Uint8Array)) return;
        try {
          onChunk?.({
            index: message.index,
            audio: new Uint8Array(message.audio),
            durationMs: message.durationMs,
            mimeType: 'audio/wav',
          });
        } catch {
          ipcRenderer.send('luna:indus:chunk-error', requestId, message.index);
          return;
        }
        ipcRenderer.send('luna:indus:chunk-ack', requestId, message.index);
      };
      ipcRenderer.on('luna:indus:chunk', receiveChunk);
      return ipcRenderer.invoke('luna:indus:synthesize', requestId, text)
        .finally(() => ipcRenderer.removeListener('luna:indus:chunk', receiveChunk));
    },
    cancelAll: () => ipcRenderer.invoke('luna:indus:cancel-all'),
  }),
}));
