const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, session, shell } = require('electron');

const PRODUCT_NAME = 'LUNA 2.0';
const PORT_FILE = 'server-port.json';
const SETUP_FILE = 'LUNA_DESKTOP_SETUP.txt';
const CREDENTIALS_FILE = 'credentials.vault';
const SOURCE_DEV = process.env.LUNA_SOURCE_DEV === '1';

let serverHandle = null;
let mainWindow = null;
let appOrigin = '';
let quitInProgress = false;
let credentialState = null;
let credentialPersistTimer = null;
let backendCredentialSyncQueue = Promise.resolve();
let kokoroChild = null;
let kokoroStartPromise = null;
let kokoroReadyResolve = null;
let kokoroReadyReject = null;
let kokoroStartupTimer = null;
let kokoroExpectedExit = false;
let kokoroRequestSequence = 0;
const kokoroPendingRequests = new Map();
let kokoroStatus = {
  available: false,
  state: 'not-configured',
  provider: 'kokoro-onnx',
  voice: 'hf_beta',
  language: 'hi-IN',
  runtime: 'local-only',
  lastGenerationMs: null,
};
let indusChild = null;
let indusStartPromise = null;
let indusReadyResolve = null;
let indusReadyReject = null;
let indusStartupTimer = null;
let indusExpectedExit = false;
const indusPendingRequests = new Map();
let indusCancellationGeneration = 0;
// 180 seconds of mono 24 kHz PCM16, plus WAV headers. Bound total allocation
// separately from packet count so ordinary long speech is not cut at packet 102.
const INDUS_MAX_PACKETS = 2400;
const INDUS_MAX_STREAM_BYTES = 180 * 24000 * 2 + INDUS_MAX_PACKETS * 44;
let indusStatus = {
  available: false,
  state: 'not-configured',
  provider: 'indus-pocket-tts',
  voice: 'Inaya',
  language: 'hi-IN / Hinglish',
  runtime: 'local-only',
  lastGenerationMs: null,
  firstAudioMs: null,
};

app.setName(PRODUCT_NAME);
app.setAppUserModelId('com.luna.companion');
const userDataPath = SOURCE_DEV
  ? resolveSourceDevProfile(process.env.LUNA_DEV_USER_DATA_DIR)
  : path.join(app.getPath('appData'), PRODUCT_NAME);
app.setPath('userData', userDataPath);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(startLuna).catch((error) => {
    if (SOURCE_DEV) {
      sourceDevLog('startup-failed', { errorType: error instanceof Error ? error.name : 'UnknownError' });
      dialog.showErrorBox(PRODUCT_NAME, `LUNA source mode could not start. Check the temporary development logs in:\n${userDataPath}`);
    } else {
      const message = error instanceof Error ? error.message : 'An unknown startup error occurred.';
      dialog.showErrorBox(PRODUCT_NAME, `LUNA could not start safely.\n\n${message}`);
    }
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && appOrigin) createMainWindow();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', (event) => {
    if (quitInProgress) return;
    const runningServerHandle = serverHandle;
    const hasLocalSpeechProcess = Boolean((kokoroChild && !kokoroChild.killed) || (indusChild && !indusChild.killed));
    if (!runningServerHandle && !hasLocalSpeechProcess) return;
    event.preventDefault();
    quitInProgress = true;
    serverHandle = null;
    const closeServer = new Promise((resolve) => {
      if (!runningServerHandle) return resolve();
      const runningServer = runningServerHandle.server;
      const forceClose = setTimeout(() => runningServer.closeAllConnections(), 2500);
      forceClose.unref();
      runningServer.close(() => {
        clearTimeout(forceClose);
        resolve();
      });
    });
    void Promise.all([closeServer, stopKokoroWorker(), stopIndusWorker()]).finally(() => app.quit());
  });
}

async function startLuna() {
  fs.mkdirSync(userDataPath, { recursive: true });

  credentialState = loadCredentialState(userDataPath);
  globalThis.__LUNA_CREDENTIALS__ = credentialState;
  globalThis.__LUNA_CREDENTIAL_HEALTH_UPDATED__ = (provider, id) => {
    if (id === 'environment' || !credentialState?.health?.[provider]?.[id]) return;
    if (credentialPersistTimer) clearTimeout(credentialPersistTimer);
    credentialPersistTimer = setTimeout(() => {
      credentialPersistTimer = null;
      try { persistCredentialState(userDataPath); } catch { /* Keep the in-memory result; never log credentials. */ }
    }, 300);
  };
  registerCredentialBridge(userDataPath);
  registerKokoroBridge();
  registerIndusBridge();

  process.env.LUNA_CONFIG_DIR = userDataPath;
  process.env.LUNA_DESKTOP_MODE = 'true';
  process.env.LUNA_SERVER_AUTOSTART = 'false';
  process.env.NODE_ENV = 'desktop';

  if (SOURCE_DEV) {
    appOrigin = resolveSourceDevOrigin(process.env.LUNA_DEV_SERVER_URL);
    installSourceDevCsp();
    await syncCredentialStateToSourceBackend();
    sourceDevLog('source-mode-ready', { origin: appOrigin, profileInTemp: true });
    buildApplicationMenu(userDataPath);
    installPermissionRules();
    createMainWindow();
    return;
  }

  writeSetupInstructions(userDataPath);
  const requestedPort = readSavedPort(userDataPath);
  const backendEntry = path.join(app.getAppPath(), 'desktop-build', 'backend', 'server.js');
  const { startLunaServer } = await import(pathToFileURL(backendEntry).href);
  serverHandle = await startLunaServer({
    host: '127.0.0.1',
    port: requestedPort || 0,
    staticDirectory: path.join(app.getAppPath(), 'desktop-build', 'frontend'),
  });
  appOrigin = `http://127.0.0.1:${serverHandle.port}`;

  if (!requestedPort) savePortOnce(userDataPath, serverHandle.port);
  buildApplicationMenu(userDataPath);
  installPermissionRules();
  createMainWindow();
}

function emptyCredentialState() {
  return {
    version: 1,
    geminiKeys: [],
    elevenLabsKeys: [],
    elevenLabsVoiceId: '',
    elevenLabsModel: 'eleven_v4_turbo',
    preferredTtsProvider: 'auto',
    fallbackTtsProvider: 'gemini',
    setupComplete: false,
    health: { gemini: {}, elevenlabs: {} },
  };
}

function loadCredentialState(directory) {
  const vaultPath = path.join(directory, CREDENTIALS_FILE);
  if (!fs.existsSync(vaultPath)) return emptyCredentialState();
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('LUNA could not unlock its encrypted credential vault. Your existing settings were preserved. Restart Windows and try again.');
  }
  try {
    const encrypted = fs.readFileSync(vaultPath);
    const parsed = JSON.parse(safeStorage.decryptString(encrypted));
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.geminiKeys) || !Array.isArray(parsed.elevenLabsKeys)) {
      throw new Error('unsupported vault format');
    }
    return {
      ...emptyCredentialState(),
      ...parsed,
      health: { gemini: {}, elevenlabs: {}, ...(parsed.health || {}) },
    };
  } catch {
    throw new Error('LUNA could not read its encrypted credential vault. The file was not changed. Preserve it and contact support before resetting anything.');
  }
}

function persistCredentialState(directory) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Windows secure storage is unavailable. Nothing was saved. Existing environment configuration is still preserved.');
  }
  const vaultPath = path.join(directory, CREDENTIALS_FILE);
  const temporaryPath = `${vaultPath}.${process.pid}.${Date.now()}.tmp`;
  const encrypted = safeStorage.encryptString(JSON.stringify(credentialState));
  try {
    fs.writeFileSync(temporaryPath, encrypted, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporaryPath, vaultPath);
  } catch {
    try { fs.rmSync(temporaryPath, { force: true }); } catch {}
    throw new Error('LUNA could not save the encrypted settings. The previous configuration was preserved.');
  }
}

function maskCredential(value) {
  const clean = String(value || '');
  return clean ? `••••${clean.slice(-4)}` : '';
}

function keyCollection(provider) {
  return provider === 'gemini' ? 'geminiKeys' : 'elevenLabsKeys';
}

function commitCredentialState(directory, mutate) {
  const before = JSON.stringify(credentialState);
  try {
    mutate();
    globalThis.__LUNA_CREDENTIALS__ = credentialState;
    persistCredentialState(directory);
  } catch (error) {
    credentialState = JSON.parse(before);
    globalThis.__LUNA_CREDENTIALS__ = credentialState;
    throw error;
  }
}

function environmentCredential(provider) {
  if (provider === 'gemini') return process.env.GEMINI_API_KEY || process.env.API_KEY || '';
  return process.env.ELEVENLABS_API_KEY || '';
}

function summarizeCredentials() {
  if (!credentialState) throw new Error('LUNA credential storage is not ready.');
  const managedRows = (provider) => credentialState[keyCollection(provider)].map((item) => {
    const health = credentialState.health?.[provider]?.[item.id];
    const cooldownExpired = health?.cooldownUntil && health.cooldownUntil <= Date.now();
    return {
      id: item.id,
      masked: maskCredential(item.secret),
      status: cooldownExpired ? (item.status || 'unverified') : health?.status || item.status || 'unverified',
      source: 'secure-storage',
    };
  });
  const geminiKeys = managedRows('gemini');
  const elevenLabsKeys = managedRows('elevenlabs');
  const envGemini = environmentCredential('gemini');
  const envEleven = environmentCredential('elevenlabs');
  if (envGemini) geminiKeys.unshift({ id: 'environment', masked: maskCredential(envGemini), status: credentialState.health?.gemini?.environment?.status || 'environment-configured', source: 'environment' });
  if (envEleven) elevenLabsKeys.unshift({ id: 'environment', masked: maskCredential(envEleven), status: 'environment-configured', source: 'environment' });
  const envVoiceId = process.env.ELEVENLABS_VOICE_ID || '';
  return {
    desktop: true,
    secureStorageAvailable: safeStorage.isEncryptionAvailable(),
    geminiKeys,
    elevenLabsKeys,
    hasGeminiKey: geminiKeys.some((row) => row.status !== 'invalid' && row.status !== 'attention'),
    hasElevenLabsKey: elevenLabsKeys.length > 0,
    hasElevenLabsVoiceId: Boolean(credentialState.elevenLabsVoiceId || envVoiceId),
    elevenLabsModel: credentialState.elevenLabsModel || process.env.ELEVENLABS_MODEL || 'eleven_v4_turbo',
    preferredTtsProvider: credentialState.preferredTtsProvider || 'auto',
    fallbackTtsProvider: credentialState.fallbackTtsProvider || 'gemini',
    setupComplete: Boolean(credentialState.setupComplete),
  };
}

function registerCredentialBridge(directory) {
  const handle = (channel, listener) => ipcMain.handle(channel, (event, ...args) => {
    const senderUrl = event.senderFrame?.url || '';
    if (!mainWindow
      || event.sender.id !== mainWindow.webContents.id
      || event.senderFrame?.parent
      || !appOrigin
      || !(senderUrl === appOrigin || senderUrl.startsWith(`${appOrigin}/`) || senderUrl.startsWith(`${appOrigin}?`) || senderUrl.startsWith(`${appOrigin}#`))) {
      throw new Error('Credential changes are available only from LUNA’s trusted app window.');
    }
    return listener(event, ...args);
  });

  handle('luna:credentials:summary', () => summarizeCredentials());
  handle('luna:credentials:add', async (_event, provider, rawKey) => {
    if (!['gemini', 'elevenlabs'].includes(provider) || typeof rawKey !== 'string' || rawKey.trim().length < 12 || rawKey.trim().length > 512 || /\s/.test(rawKey.trim())) {
      throw new Error('Enter a valid API key without spaces.');
    }
    const collection = keyCollection(provider);
    const secret = rawKey.trim();
    if (credentialState[collection].some((item) => item.secret === secret)) {
      throw new Error('That key is already saved.');
    }
    const item = { id: require('node:crypto').randomUUID(), secret, status: 'unverified' };
    commitCredentialState(directory, () => credentialState[collection].push(item));
    await syncCredentialStateToSourceBackend();
    return summarizeCredentials();
  });
  handle('luna:credentials:replace', async (_event, provider, id, rawKey) => {
    if (!['gemini', 'elevenlabs'].includes(provider) || typeof id !== 'string' || id === 'environment' || typeof rawKey !== 'string' || rawKey.trim().length < 12 || rawKey.trim().length > 512 || /\s/.test(rawKey.trim())) {
      throw new Error('Enter a valid replacement key.');
    }
    const collection = keyCollection(provider);
    const item = credentialState[collection].find((entry) => entry.id === id);
    if (!item) throw new Error('That saved key could not be found.');
    commitCredentialState(directory, () => {
      item.secret = rawKey.trim();
      item.status = 'unverified';
      delete credentialState.health?.[provider]?.[id];
    });
    await syncCredentialStateToSourceBackend();
    return summarizeCredentials();
  });
  handle('luna:credentials:remove', async (_event, provider, id) => {
    if (!['gemini', 'elevenlabs'].includes(provider) || typeof id !== 'string' || id === 'environment') {
      throw new Error('Environment-managed keys cannot be removed here.');
    }
    const collection = keyCollection(provider);
    if (provider === 'gemini'
      && credentialState.geminiKeys.length === 1
      && !environmentCredential('gemini')) {
      throw new Error('Keep at least one Gemini key configured. Replace this key or add another before removing it.');
    }
    commitCredentialState(directory, () => {
      credentialState[collection] = credentialState[collection].filter((entry) => entry.id !== id);
      if (credentialState.health?.[provider]) delete credentialState.health[provider][id];
    });
    await syncCredentialStateToSourceBackend();
    return summarizeCredentials();
  });
  handle('luna:credentials:save-voice', async (_event, settings) => {
    if (!settings || typeof settings !== 'object') throw new Error('Voice settings are invalid.');
    if (typeof settings.voiceId === 'string' && settings.voiceId.trim() && !/^[A-Za-z0-9_-]{6,128}$/.test(settings.voiceId.trim())) {
      throw new Error('The ElevenLabs Voice ID format is invalid.');
    }
    commitCredentialState(directory, () => {
      if (typeof settings.voiceId === 'string' && settings.voiceId.trim()) credentialState.elevenLabsVoiceId = settings.voiceId.trim();
      if (settings.clearManagedVoiceId === true) credentialState.elevenLabsVoiceId = '';
      if (['eleven_v4', 'eleven_v4_turbo', 'eleven_flash_v2_5'].includes(settings.model)) credentialState.elevenLabsModel = settings.model;
      if (['auto', 'elevenlabs', 'gemini', 'offline', 'webspeech'].includes(settings.preferredTtsProvider)) credentialState.preferredTtsProvider = settings.preferredTtsProvider;
      if (['gemini', 'offline', 'webspeech'].includes(settings.fallbackTtsProvider)) credentialState.fallbackTtsProvider = settings.fallbackTtsProvider;
    });
    await syncCredentialStateToSourceBackend();
    return summarizeCredentials();
  });
  handle('luna:credentials:complete-setup', async () => {
    if (!summarizeCredentials().geminiKeys.some((row) => row.status === 'verified')) {
      throw new Error('Verify at least one Gemini key before finishing setup.');
    }
    commitCredentialState(directory, () => { credentialState.setupComplete = true; });
    await syncCredentialStateToSourceBackend();
    return summarizeCredentials();
  });
  handle('luna:credentials:test-gemini', async (_event, id) => {
    let secret = '';
    let statusTarget = null;
    if (id === 'environment') secret = environmentCredential('gemini');
    else {
      statusTarget = credentialState.geminiKeys.find((entry) => entry.id === id);
      secret = statusTarget?.secret || '';
    }
    if (!secret) throw new Error('That Gemini key is no longer available.');
    let result;
    try {
      const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
        headers: { 'x-goog-api-key': secret },
        signal: AbortSignal.timeout(10000),
      });
      const detail = response.ok ? '' : (await response.text().catch(() => '')).toLowerCase();
      result = response.ok
        ? { status: 'verified', message: 'Gemini accepted this key for model access. This does not guarantee generation quota.' }
        : response.status === 401 || /invalid api key|api key not valid|api_key_invalid/.test(detail)
          ? { status: 'invalid', message: 'Gemini rejected this API key. Replace it to use this key again.' }
          : response.status === 403
            ? { status: 'attention', message: 'Gemini denied access to model listing. Check API enablement and project permissions.' }
            : response.status === 429
              ? { status: 'temporarily-unavailable', message: /quota|resource_exhausted|daily|project/.test(detail)
                ? 'Gemini reports a project or account quota limit. LUNA will not rotate keys to bypass it.'
                : 'Gemini is rate limiting this check. Try again later.' }
              : response.status >= 500
                ? { status: 'temporarily-unavailable', message: 'Gemini is temporarily unavailable. Try the check later.' }
                : { status: 'attention', message: `Gemini returned HTTP ${response.status} for this key check.` };
    } catch {
      result = { status: 'temporarily-unavailable', message: 'LUNA could not reach Gemini for this key check.' };
    }
    if (statusTarget) {
      commitCredentialState(directory, () => {
        statusTarget.status = result.status;
        credentialState.health.gemini[id] = { status: result.status };
      });
    } else if (id === 'environment') {
      credentialState.health.gemini.environment = { status: result.status };
      globalThis.__LUNA_CREDENTIALS__ = credentialState;
    }
    await syncCredentialStateToSourceBackend();
    return { ...result, summary: summarizeCredentials() };
  });
}

function backendCredentialSnapshot() {
  if (!credentialState) throw new Error('LUNA secure credential storage is not ready.');
  return {
    version: 1,
    geminiKeys: credentialState.geminiKeys.map(({ id, secret, status }) => ({ id, secret, status })),
    elevenLabsKeys: credentialState.elevenLabsKeys.map(({ id, secret, status }) => ({ id, secret, status })),
    elevenLabsVoiceId: credentialState.elevenLabsVoiceId || '',
    elevenLabsModel: credentialState.elevenLabsModel || 'eleven_v4_turbo',
    preferredTtsProvider: credentialState.preferredTtsProvider || 'auto',
    fallbackTtsProvider: credentialState.fallbackTtsProvider || 'gemini',
    setupComplete: Boolean(credentialState.setupComplete),
    health: credentialState.health || { gemini: {}, elevenlabs: {} },
  };
}

function syncCredentialStateToSourceBackend() {
  if (!SOURCE_DEV) return Promise.resolve();
  const handoffToken = process.env.LUNA_BACKEND_HANDOFF_TOKEN || '';
  const snapshot = backendCredentialSnapshot();
  backendCredentialSyncQueue = backendCredentialSyncQueue.catch(() => {}).then(async () => {
    if (!appOrigin || handoffToken.length < 40) {
      throw new Error('The secure local backend session is not configured. Restart LUNA with the source-development launcher.');
    }
    let response;
    try {
      response = await fetch(`${appOrigin}/api/internal/credentials`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${handoffToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ origin: appOrigin, credentials: snapshot }),
        signal: AbortSignal.timeout(6000),
      });
    } catch {
      sourceDevLog('backend-credential-sync-failed', { category: 'local-api-unreachable' });
      throw new Error('LUNA saved its credentials securely, but the local backend could not be reached. Restart LUNA with the source-development launcher.');
    }
    if (!response.ok) {
      sourceDevLog('backend-credential-sync-failed', { category: 'handoff-rejected', httpStatus: response.status });
      throw new Error('LUNA saved its credentials securely, but the local backend rejected the secure handoff. Restart the source-development app.');
    }
    try {
      await session.defaultSession.cookies.set({
        url: appOrigin,
        name: 'luna_desktop_session',
        value: handoffToken,
        path: '/',
        httpOnly: true,
        secure: false,
        sameSite: 'strict',
      });
    } catch {
      sourceDevLog('backend-credential-sync-failed', { category: 'session-cookie-failed' });
      throw new Error('LUNA securely linked the backend but could not authorize its app window. Restart the source-development app.');
    }
    sourceDevLog('backend-credential-sync-ready', { hasGeminiCredential: snapshot.geminiKeys.length > 0 });
  });
  return backendCredentialSyncQueue;
}

function isTrustedKokoroSender(event) {
  const senderUrl = event.senderFrame?.url || '';
  return Boolean(mainWindow
    && !mainWindow.isDestroyed()
    && event.sender.id === mainWindow.webContents.id
    && !event.senderFrame?.parent
    && appOrigin
    && (senderUrl === appOrigin
      || senderUrl.startsWith(`${appOrigin}/`)
      || senderUrl.startsWith(`${appOrigin}?`)
      || senderUrl.startsWith(`${appOrigin}#`)));
}

function kokoroConfiguration() {
  if (!SOURCE_DEV) return null;
  const temporaryRoot = path.resolve(os.tmpdir());
  const runtimeRoot = path.resolve(process.env.LUNA_KOKORO_RUNTIME_DIR || '');
  const modelRoot = path.resolve(process.env.LUNA_KOKORO_MODEL_DIR || '');
  const isInsideTemporary = (target) => {
    const relative = path.relative(temporaryRoot, target);
    return Boolean(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  };
  if (!isInsideTemporary(runtimeRoot) || !isInsideTemporary(modelRoot)) return null;
  const pythonExe = path.join(runtimeRoot, 'Scripts', 'python.exe');
  const modelPath = path.join(modelRoot, 'kokoro-v1.0.onnx');
  const voicesPath = path.join(modelRoot, 'voices-v1.0.bin');
  const workerPath = path.join(__dirname, 'kokoro_worker.py');
  if (![pythonExe, modelPath, voicesPath, workerPath].every((target) => fs.existsSync(target) && fs.statSync(target).isFile())) return null;
  return { pythonExe, modelPath, voicesPath, workerPath, runtimeRoot };
}

function indusConfiguration() {
  if (!SOURCE_DEV) return null;
  const temporaryRoot = path.resolve(os.tmpdir());
  const runtimeRoot = path.resolve(process.env.LUNA_INDUS_RUNTIME_DIR || '');
  const modelRoot = path.resolve(process.env.LUNA_INDUS_MODEL_DIR || '');
  const isInsideTemporary = (target) => {
    const relative = path.relative(temporaryRoot, target);
    return Boolean(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  };
  if (!isInsideTemporary(runtimeRoot) || !isInsideTemporary(modelRoot) || path.basename(modelRoot) !== 'model-39899d3') return null;
  const pythonExe = path.join(runtimeRoot, 'Scripts', 'python.exe');
  const workerPath = path.join(__dirname, 'indus_worker.py');
  const workerTempRoot = path.join(userDataPath, 'indus-worker-temp');
  const required = [
    pythonExe,
    workerPath,
    path.join(modelRoot, 'speak.py'),
    path.join(modelRoot, 'config.yaml'),
    path.join(modelRoot, 'model.safetensors'),
    path.join(modelRoot, 'tokenizer.model'),
    path.join(modelRoot, 'voices', 'inaya.safetensors'),
  ];
  if (!required.every((target) => fs.existsSync(target) && fs.statSync(target).isFile())) return null;
  try { fs.mkdirSync(workerTempRoot, { recursive: true }); } catch { return null; }
  return { pythonExe, workerPath, runtimeRoot, modelRoot, workerTempRoot };
}

function publicKokoroStatus() {
  const configured = Boolean(kokoroConfiguration());
  if (!configured && kokoroStatus.state !== 'starting') {
    kokoroStatus = { ...kokoroStatus, available: false, state: 'not-configured' };
  } else if (configured && kokoroStatus.state === 'not-configured') {
    kokoroStatus = { ...kokoroStatus, available: true, state: 'stopped' };
  }
  return { ...kokoroStatus };
}

function registerKokoroBridge() {
  ipcMain.handle('luna:kokoro:status', (event) => {
    if (!isTrustedKokoroSender(event)) throw new Error('Local speech is available only from LUNA’s trusted window.');
    return publicKokoroStatus();
  });
  ipcMain.handle('luna:kokoro:synthesize', async (event, text, options = {}) => {
    if (!isTrustedKokoroSender(event)) throw new Error('Local speech is available only from LUNA’s trusted window.');
    if (typeof text !== 'string' || !text.trim() || text.length > 1200) throw new Error('This Hindi speech segment is too long for local synthesis.');
    const voice = options?.voice === 'hf_alpha' ? 'hf_alpha' : 'hf_beta';
    const speed = Number.isFinite(options?.speed) ? Math.max(0.82, Math.min(1.14, options.speed)) : 0.98;
    const blendAlpha = Number.isFinite(options?.blendAlpha) ? Math.max(0, Math.min(0.2, options.blendAlpha)) : 0;
    const sentencePause = Number.isFinite(options?.sentencePause) ? Math.max(0, Math.min(0.6, options.sentencePause)) : 0.25;
    const clausePause = Number.isFinite(options?.clausePause) ? Math.max(0, Math.min(0.3, options.clausePause)) : 0.10;
    return synthesizeKokoro(text, voice, speed, blendAlpha, sentencePause, clausePause);
  });
  ipcMain.handle('luna:kokoro:cancel-all', async (event) => {
    if (!isTrustedKokoroSender(event)) throw new Error('Local speech is available only from LUNA’s trusted window.');
    await cancelKokoroRequests();
  });
}

function publicIndusStatus() {
  const configured = Boolean(indusConfiguration());
  if (!configured && indusStatus.state !== 'starting') {
    indusStatus = { ...indusStatus, available: false, state: 'not-configured' };
  } else if (configured && indusStatus.state === 'not-configured') {
    indusStatus = { ...indusStatus, available: true, state: 'stopped' };
  }
  return { ...indusStatus };
}

function registerIndusBridge() {
  ipcMain.handle('luna:indus:status', (event) => {
    if (!isTrustedKokoroSender(event)) throw new Error('Local speech is available only from LUNA’s trusted window.');
    return publicIndusStatus();
  });
  ipcMain.handle('luna:indus:synthesize', async (event, requestId, text) => {
    if (!isTrustedKokoroSender(event)) throw new Error('Local speech is available only from LUNA’s trusted window.');
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(requestId)) throw new Error('The local speech request is invalid.');
    if (typeof text !== 'string' || !text.trim() || text.length > 1800) throw new Error('This local Hindi speech segment is too long.');
    return synthesizeIndus(event.sender, requestId, text);
  });
  ipcMain.handle('luna:indus:cancel-all', async (event) => {
    if (!isTrustedKokoroSender(event)) throw new Error('Local speech is available only from LUNA’s trusted window.');
    await cancelIndusRequests();
  });
  ipcMain.on('luna:indus:chunk-ack', (event, requestId, index) => {
    if (!isTrustedKokoroSender(event) || typeof requestId !== 'string' || !Number.isInteger(index)) return;
    const pending = indusPendingRequests.get(requestId);
    if (!pending || pending.sender !== event.sender || !pending.sentChunkIndexes.has(index)) return;
    pending.acknowledgedChunkIndexes.add(index);
    settleIndusRequest(requestId, pending);
  });
  ipcMain.on('luna:indus:chunk-error', (event, requestId, index) => {
    if (!isTrustedKokoroSender(event) || typeof requestId !== 'string' || !Number.isInteger(index)) return;
    const pending = indusPendingRequests.get(requestId);
    if (!pending || pending.sender !== event.sender || !pending.sentChunkIndexes.has(index)) return;
    clearTimeout(pending.timer);
    indusPendingRequests.delete(requestId);
    pending.reject(new Error('Local Inaya audio could not be delivered to the playback queue.'));
    try { indusChild?.stdin.write(`${JSON.stringify({ type: 'cancel', requestId })}\n`); } catch {}
  });
}

function settleIndusRequest(requestId, pending) {
  const result = pending.resultMessage;
  if (!result) return;
  if (result.ok !== true) {
    indusPendingRequests.delete(requestId);
    clearTimeout(pending.timer);
    const category = typeof result.category === 'string' ? result.category : 'synthesis-failed';
    if (category !== 'cancelled') indusStatus = { ...indusStatus, errorCategory: category };
    pending.reject(new Error(category === 'cancelled' ? 'Local Inaya speech was cancelled.' : `Local Inaya speech failed (${category}).`));
    return;
  }

  const expectedChunkCount = Number(result.chunkCount);
  if (!Number.isInteger(expectedChunkCount) || expectedChunkCount < 1 || expectedChunkCount > INDUS_MAX_PACKETS
    || expectedChunkCount !== pending.chunkCount || Number(result.sampleRate) !== 24000) {
    indusPendingRequests.delete(requestId);
    clearTimeout(pending.timer);
    pending.reject(new Error('The local Inaya worker returned an incomplete audio stream.'));
    return;
  }
  // Worker output and renderer IPC use separate queues. Keep the request listener
  // alive until the renderer has synchronously accepted every ordered chunk.
  if (pending.acknowledgedChunkIndexes.size !== expectedChunkCount) return;

  indusPendingRequests.delete(requestId);
  clearTimeout(pending.timer);
  const firstAudioMs = Math.max(0, Math.min(120_000, Number(result.firstAudioMs) || 0));
  const synthesisMs = Math.max(0, Math.min(180_000, Number(result.synthesisMs) || 0));
  const durationMs = Math.max(0, Math.min(180_000, Number(result.durationMs) || 0));
  indusStatus = { ...indusStatus, available: true, state: 'ready', errorCategory: undefined, lastGenerationMs: synthesisMs, firstAudioMs };
  pending.resolve({ mimeType: 'audio/wav', sampleRate: 24000, chunkCount: expectedChunkCount, firstAudioMs, synthesisMs, durationMs });
}

function settleKokoroStartup(error) {
  if (kokoroStartupTimer) clearTimeout(kokoroStartupTimer);
  kokoroStartupTimer = null;
  const resolve = kokoroReadyResolve;
  const reject = kokoroReadyReject;
  kokoroReadyResolve = null;
  kokoroReadyReject = null;
  if (error) reject?.(error);
  else resolve?.();
}

function failKokoroRequests(error) {
  for (const pending of kokoroPendingRequests.values()) {
    clearTimeout(pending.timer);
    pending.reject(error);
  }
  kokoroPendingRequests.clear();
}

function handleKokoroWorkerLine(line, child) {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (!message || typeof message !== 'object') return;
  if (message.type === 'ready' && child === kokoroChild) {
    kokoroStatus = { ...kokoroStatus, available: true, state: 'ready', errorCategory: undefined };
    settleKokoroStartup();
    kokoroStartPromise = null;
    return;
  }
  if (message.type === 'startup-error' && child === kokoroChild) {
    const category = typeof message.category === 'string' ? message.category : 'engine-initialization-failed';
    kokoroStatus = { ...kokoroStatus, available: false, state: 'error', errorCategory: category };
    settleKokoroStartup(new Error(`Local Hindi speech could not start (${category}).`));
    kokoroStartPromise = null;
    kokoroExpectedExit = true;
    child.kill();
    return;
  }
  if (message.type !== 'result' || typeof message.requestId !== 'string') return;
  const pending = kokoroPendingRequests.get(message.requestId);
  if (!pending) return;
  kokoroPendingRequests.delete(message.requestId);
  clearTimeout(pending.timer);
  if (message.ok === true && typeof message.audioBase64 === 'string' && message.audioBase64.length <= 12_000_000
    && Number(message.sampleRate) === 24000 && Number(message.durationMs) > 0) {
    const audio = new Uint8Array(Buffer.from(message.audioBase64, 'base64'));
    if (audio.length < 44) {
      pending.reject(new Error('Local Hindi speech returned an invalid audio file.'));
      return;
    }
    const generationMs = Math.max(0, Math.min(120_000, Number(message.generationMs) || 0));
    kokoroStatus = { ...kokoroStatus, lastGenerationMs: generationMs };
    pending.resolve({
      mimeType: 'audio/wav',
      audio,
      generationMs,
      durationMs: Math.max(0, Math.min(120_000, Number(message.durationMs) || 0)),
      sampleRate: 24000,
      phonemeLength: Math.max(0, Math.min(5000, Math.trunc(Number(message.phonemeLength) || 0))),
      peakAmplitude: Math.max(0, Math.min(4, Number(message.peakAmplitude) || 0)),
      rmsAmplitude: Math.max(0, Math.min(4, Number(message.rmsAmplitude) || 0)),
      clippedSamples: Math.max(0, Math.min(2_880_000, Math.trunc(Number(message.clippedSamples) || 0))),
      leadingSilenceMs: Math.max(0, Math.min(120_000, Math.trunc(Number(message.leadingSilenceMs) || 0))),
      trailingSilenceMs: Math.max(0, Math.min(120_000, Math.trunc(Number(message.trailingSilenceMs) || 0))),
    });
    return;
  }
  const category = typeof message.category === 'string' ? message.category : 'synthesis-failed';
  kokoroStatus = { ...kokoroStatus, errorCategory: category };
  pending.reject(new Error(`Local Hindi speech failed (${category}).`));
}

async function ensureKokoroWorker() {
  if (indusChild || indusStartPromise) await stopIndusWorker();
  if (kokoroChild && kokoroStatus.state === 'ready') return Promise.resolve();
  if (kokoroStartPromise) return kokoroStartPromise;
  const config = kokoroConfiguration();
  if (!config) {
    kokoroStatus = { ...kokoroStatus, available: false, state: 'not-configured', errorCategory: 'runtime-or-model-unavailable' };
    return Promise.reject(new Error('The isolated local Hindi speech runtime or model is unavailable.'));
  }

  kokoroStatus = { ...kokoroStatus, available: true, state: 'starting', errorCategory: undefined };
  kokoroExpectedExit = false;
  kokoroStartPromise = new Promise((resolve, reject) => {
    kokoroReadyResolve = resolve;
    kokoroReadyReject = reject;
    const windowsRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
    const safeEnvironment = {
      SYSTEMROOT: windowsRoot,
      WINDIR: windowsRoot,
      TEMP: os.tmpdir(),
      TMP: os.tmpdir(),
      PATH: [config.runtimeRoot + path.sep + 'Scripts', path.join(windowsRoot, 'System32'), windowsRoot].join(path.delimiter),
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      PYTHONNOUSERSITE: '1',
      ORT_NUM_THREADS: '2',
      OMP_NUM_THREADS: '2',
    };
    let child;
    try {
      child = spawn(config.pythonExe, ['-I', '-u', config.workerPath, config.modelPath, config.voicesPath], {
        cwd: config.runtimeRoot,
        env: safeEnvironment,
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      });
    } catch {
      kokoroStatus = { ...kokoroStatus, available: false, state: 'error', errorCategory: 'worker-start-failed' };
      settleKokoroStartup(new Error('The isolated local Hindi speech worker could not start.'));
      queueMicrotask(() => { kokoroStartPromise = null; });
      return;
    }
    kokoroChild = child;
    const lines = createInterface({ input: child.stdout });
    lines.on('line', (line) => handleKokoroWorkerLine(line, child));
    child.once('error', () => {
      if (child !== kokoroChild) return;
      kokoroStatus = { ...kokoroStatus, available: false, state: 'error', errorCategory: 'worker-start-failed' };
      settleKokoroStartup(new Error('The isolated local Hindi speech worker could not start.'));
      kokoroStartPromise = null;
      failKokoroRequests(new Error('The local Hindi speech worker stopped.'));
    });
    child.once('exit', (code) => {
      if (child !== kokoroChild) return;
      kokoroChild = null;
      lines.close();
      if (kokoroStartupTimer) clearTimeout(kokoroStartupTimer);
      kokoroStartupTimer = null;
      if (kokoroReadyReject) settleKokoroStartup(new Error('The local Hindi speech worker exited before it became ready.'));
      if (!kokoroExpectedExit && kokoroStatus.state !== 'error') {
        kokoroStatus = { ...kokoroStatus, available: false, state: 'stopped', errorCategory: code === 0 ? undefined : 'worker-exited' };
      }
      kokoroExpectedExit = false;
      kokoroStartPromise = null;
      failKokoroRequests(new Error('The local Hindi speech worker stopped.'));
    });
    kokoroStartupTimer = setTimeout(() => {
      if (child !== kokoroChild || kokoroStatus.state === 'ready') return;
      kokoroStatus = { ...kokoroStatus, available: false, state: 'error', errorCategory: 'startup-timeout' };
      settleKokoroStartup(new Error('Local Hindi speech initialization timed out.'));
      kokoroStartPromise = null;
      kokoroExpectedExit = true;
      child.kill();
    }, 45_000);
    kokoroStartupTimer.unref();
  });
  return kokoroStartPromise;
}

async function synthesizeKokoro(text, voice, speed, blendAlpha, sentencePause, clausePause) {
  await ensureKokoroWorker();
  if (!kokoroChild || kokoroStatus.state !== 'ready') throw new Error('The local Hindi speech worker is not ready.');
  if (kokoroPendingRequests.size >= 3) throw new Error('The local Hindi speech queue is full.');
  const requestId = randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!kokoroPendingRequests.has(requestId)) return;
      kokoroPendingRequests.delete(requestId);
      reject(new Error('Local Hindi speech timed out.'));
      void cancelKokoroRequests(true);
    }, 45_000);
    timer.unref();
    kokoroPendingRequests.set(requestId, { resolve, reject, timer });
    try {
      kokoroChild.stdin.write(`${JSON.stringify({ type: 'synthesize', requestId, text, voice, speed, blendAlpha, sentencePause, clausePause })}\n`);
    } catch {
      clearTimeout(timer);
      kokoroPendingRequests.delete(requestId);
      reject(new Error('The local Hindi speech request could not be sent.'));
    }
  });
}

async function cancelKokoroRequests(force = false) {
  const child = kokoroChild;
  if (!child || (!force && kokoroPendingRequests.size === 0)) return;
  kokoroExpectedExit = true;
  kokoroStartPromise = null;
  if (kokoroStartupTimer) clearTimeout(kokoroStartupTimer);
  kokoroStartupTimer = null;
  settleKokoroStartup(new Error('Local Hindi speech was cancelled.'));
  failKokoroRequests(new Error('Local Hindi speech was cancelled.'));
  kokoroChild = null;
  kokoroStatus = { ...kokoroStatus, available: true, state: 'stopped', errorCategory: undefined };
  try { child.kill(); } catch { /* The worker may already have exited. */ }
}

async function stopKokoroWorker() {
  const child = kokoroChild;
  if (!child) return;
  kokoroExpectedExit = true;
  failKokoroRequests(new Error('LUNA is closing.'));
  kokoroStartPromise = null;
  if (kokoroStartupTimer) clearTimeout(kokoroStartupTimer);
  kokoroStartupTimer = null;
  settleKokoroStartup(new Error('LUNA is closing.'));
  const exited = new Promise((resolve) => child.once('exit', resolve));
  try { child.stdin.write('{"type":"shutdown"}\n'); } catch { /* Fall through to bounded shutdown. */ }
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 1500))]);
  if (kokoroChild === child) {
    kokoroChild = null;
    try { child.kill(); } catch { /* The worker may already have exited. */ }
  }
  kokoroStatus = { ...kokoroStatus, available: true, state: 'stopped' };
  kokoroExpectedExit = false;
}

function settleIndusStartup(error) {
  if (indusStartupTimer) clearTimeout(indusStartupTimer);
  indusStartupTimer = null;
  const resolve = indusReadyResolve;
  const reject = indusReadyReject;
  indusReadyResolve = null;
  indusReadyReject = null;
  if (error) reject?.(error);
  else resolve?.();
}

function failIndusRequests(error) {
  for (const pending of indusPendingRequests.values()) {
    clearTimeout(pending.timer);
    pending.reject(error);
  }
  indusPendingRequests.clear();
}

function handleIndusWorkerLine(line, child) {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (!message || typeof message !== 'object') return;
  if (message.type === 'ready' && child === indusChild) {
    indusStatus = { ...indusStatus, available: true, state: 'ready', errorCategory: undefined, startupMs: Math.max(0, Math.min(120_000, Number(message.startupMs) || 0)) };
    settleIndusStartup();
    indusStartPromise = null;
    return;
  }
  if (message.type === 'startup-error' && child === indusChild) {
    const category = typeof message.category === 'string' ? message.category : 'engine-initialization-failed';
    indusStatus = { ...indusStatus, available: false, state: 'error', errorCategory: category };
    settleIndusStartup(new Error(`The local Inaya speech engine could not start (${category}).`));
    indusStartPromise = null;
    indusExpectedExit = true;
    child.kill();
    return;
  }
  if (typeof message.requestId !== 'string') return;
  const pending = indusPendingRequests.get(message.requestId);
  if (!pending) return;
  if (message.type === 'chunk') {
    if (typeof message.audioBase64 !== 'string' || message.audioBase64.length > 2_000_000 || !Number.isInteger(message.index)
      || message.index !== pending.chunkCount || message.index < 0 || message.index >= INDUS_MAX_PACKETS || pending.sender.isDestroyed()) return;
    const audio = Buffer.from(message.audioBase64, 'base64');
    if (audio.length < 44 || audio.length > 1_500_000 || pending.totalBytes + audio.length > INDUS_MAX_STREAM_BYTES) return;
    try {
      pending.sender.send('luna:indus:chunk', {
        requestId: message.requestId,
        index: message.index,
        audio: new Uint8Array(audio),
        durationMs: Math.max(0, Math.min(30_000, Number(message.durationMs) || 0)),
      });
      pending.sentChunkIndexes.add(message.index);
      pending.totalBytes += audio.length;
      pending.chunkCount++;
    } catch {
      void cancelIndusRequests();
    }
    return;
  }
  if (message.type !== 'result') return;
  pending.resultMessage = message;
  settleIndusRequest(message.requestId, pending);
}

async function ensureIndusWorker() {
  if (kokoroChild || kokoroStartPromise) await stopKokoroWorker();
  if (indusChild && indusStatus.state === 'ready') return;
  if (indusStartPromise) return indusStartPromise;
  const config = indusConfiguration();
  if (!config) {
    indusStatus = { ...indusStatus, available: false, state: 'not-configured', errorCategory: 'runtime-or-model-unavailable' };
    throw new Error('The isolated Inaya runtime or model is unavailable.');
  }

  indusStatus = { ...indusStatus, available: true, state: 'starting', errorCategory: undefined };
  indusExpectedExit = false;
  indusStartPromise = new Promise((resolve, reject) => {
    indusReadyResolve = resolve;
    indusReadyReject = reject;
    const windowsRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
    const safeEnvironment = {
      SYSTEMROOT: windowsRoot,
      WINDIR: windowsRoot,
      TEMP: config.workerTempRoot,
      TMP: config.workerTempRoot,
      PATH: [path.join(config.runtimeRoot, 'Scripts'), path.join(windowsRoot, 'System32'), windowsRoot].join(path.delimiter),
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      PYTHONNOUSERSITE: '1',
      OMP_NUM_THREADS: '2',
      HF_HUB_OFFLINE: '1',
      TRANSFORMERS_OFFLINE: '1',
      TOKENIZERS_PARALLELISM: 'false',
    };
    let child;
    try {
      child = spawn(config.pythonExe, ['-I', '-u', config.workerPath, config.modelRoot, config.workerTempRoot], {
        cwd: config.runtimeRoot,
        env: safeEnvironment,
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      });
    } catch {
      indusStatus = { ...indusStatus, available: false, state: 'error', errorCategory: 'worker-start-failed' };
      settleIndusStartup(new Error('The isolated Inaya worker could not start.'));
      queueMicrotask(() => { indusStartPromise = null; });
      return;
    }
    indusChild = child;
    const lines = createInterface({ input: child.stdout });
    lines.on('line', (line) => handleIndusWorkerLine(line, child));
    child.once('error', () => {
      if (child !== indusChild) return;
      indusStatus = { ...indusStatus, available: false, state: 'error', errorCategory: 'worker-start-failed' };
      settleIndusStartup(new Error('The isolated Inaya worker could not start.'));
      indusStartPromise = null;
      failIndusRequests(new Error('The local Inaya worker stopped.'));
    });
    child.once('exit', (code) => {
      if (child !== indusChild) return;
      indusChild = null;
      lines.close();
      if (indusStartupTimer) clearTimeout(indusStartupTimer);
      indusStartupTimer = null;
      if (indusReadyReject) settleIndusStartup(new Error('The local Inaya worker exited before it became ready.'));
      if (!indusExpectedExit && indusStatus.state !== 'error') {
        indusStatus = { ...indusStatus, available: false, state: 'stopped', errorCategory: code === 0 ? undefined : 'worker-exited' };
      }
      indusExpectedExit = false;
      indusStartPromise = null;
      failIndusRequests(new Error('The local Inaya worker stopped.'));
    });
    indusStartupTimer = setTimeout(() => {
      if (child !== indusChild || indusStatus.state === 'ready') return;
      indusStatus = { ...indusStatus, available: false, state: 'error', errorCategory: 'startup-timeout' };
      settleIndusStartup(new Error('Local Inaya initialization timed out.'));
      indusStartPromise = null;
      indusExpectedExit = true;
      child.kill();
    }, 60_000);
    indusStartupTimer.unref();
  });
  return indusStartPromise;
}

async function synthesizeIndus(sender, requestId, text) {
  const generation = indusCancellationGeneration;
  await ensureIndusWorker();
  if (generation !== indusCancellationGeneration) throw new Error('Local Inaya speech was cancelled.');
  if (!indusChild || indusStatus.state !== 'ready') throw new Error('The local Inaya worker is not ready.');
  if (indusPendingRequests.size > 0) throw new Error('The local Inaya speech queue is busy.');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const pending = indusPendingRequests.get(requestId);
      if (!pending) return;
      indusPendingRequests.delete(requestId);
      reject(new Error('Local Inaya speech timed out.'));
      try { indusChild?.stdin.write(`${JSON.stringify({ type: 'cancel', requestId })}\n`); } catch {}
    }, 90_000);
    timer.unref();
    indusPendingRequests.set(requestId, {
      resolve,
      reject,
      sender,
      timer,
      chunkCount: 0,
      sentChunkIndexes: new Set(),
      acknowledgedChunkIndexes: new Set(),
      totalBytes: 0,
      resultMessage: null,
    });
    try {
      indusChild.stdin.write(`${JSON.stringify({ type: 'synthesize', requestId, text })}\n`);
    } catch {
      clearTimeout(timer);
      indusPendingRequests.delete(requestId);
      reject(new Error('The local Inaya speech request could not be sent.'));
    }
  });
}

async function cancelIndusRequests() {
  indusCancellationGeneration++;
  const child = indusChild;
  const activeIds = [...indusPendingRequests.keys()];
  failIndusRequests(new Error('Local Inaya speech was cancelled.'));
  if (!child || child.killed || activeIds.length === 0) return;
  try { child.stdin.write(`${JSON.stringify({ type: 'cancel', requestId: activeIds[0] })}\n`); } catch {}
}

async function stopIndusWorker() {
  const child = indusChild;
  if (!child) return;
  indusExpectedExit = true;
  failIndusRequests(new Error('LUNA is closing or switching local speech engines.'));
  indusStartPromise = null;
  if (indusStartupTimer) clearTimeout(indusStartupTimer);
  indusStartupTimer = null;
  settleIndusStartup(new Error('The local Inaya worker is stopping.'));
  indusChild = null;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  try { child.stdin.write('{"type":"shutdown"}\n'); } catch {}
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 1500))]);
  if (!child.killed) {
    try { child.kill(); } catch {}
  }
  indusStatus = { ...indusStatus, available: Boolean(indusConfiguration()), state: indusConfiguration() ? 'stopped' : 'not-configured' };
  indusExpectedExit = false;
}

function readSavedPort(userDataPath) {
  const portPath = path.join(userDataPath, PORT_FILE);
  if (!fs.existsSync(portPath)) return 0;
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(portPath, 'utf8'));
  } catch {
    throw new Error(`The saved local server settings could not be read. Preserve the file, then review ${portPath}.`);
  }
  if (!Number.isInteger(saved.port) || saved.port < 1024 || saved.port > 65535) {
    throw new Error(`The saved local server port is invalid. Preserve the file, then review ${portPath}.`);
  }
  return saved.port;
}

function savePortOnce(userDataPath, port) {
  const portPath = path.join(userDataPath, PORT_FILE);
  try {
    fs.writeFileSync(portPath, `${JSON.stringify({ port }, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error && error.code === 'EEXIST') throw new Error(`A local server settings file appeared during startup. Preserve it and restart LUNA.`);
    throw new Error(`LUNA could not save its local server settings in ${userDataPath}.`);
  }
}

function writeSetupInstructions(userDataPath) {
  const setupPath = path.join(userDataPath, SETUP_FILE);
  if (fs.existsSync(setupPath)) return;
  const instructions = [
    'LUNA 2.0 — Windows desktop setup',
    '',
    'To enable Gemini chat and LUNA server-generated speech:',
    '1. Close LUNA.',
    '2. Create a text file named .env.local in this folder.',
    '3. Add this line, replacing the example with your own Gemini API key:',
    '   GEMINI_API_KEY=your_key_here',
    '4. Save the file and start LUNA again.',
    '',
    'Keep this file on this computer. Do not send it to anyone or add it to a project upload.',
    'The key is read by the local Express backend and is not part of the application installer.',
    '',
    'Optional ElevenLabs speech uses the backend only. Add these lines to the same .env.local file:',
    '   ELEVENLABS_API_KEY=your_elevenlabs_api_key',
    '   ELEVENLABS_VOICE_ID=your_elevenlabs_voice_id',
    '   ELEVENLABS_MODEL=eleven_v4_turbo',
    'The alternative model is eleven_flash_v2_5. Restart LUNA after changing this file.',
    'Never use a VITE_ prefix for the ElevenLabs key. Keep the key private and do not add billing unless you choose to.',
    '',
    'Optional cloud sign-in must be enabled when the desktop build is created using the',
    'VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY build settings. Never put a',
    'Supabase service-role key or database password in a desktop build.',
    '',
    'A replicated voice is optional and is not included in this installer. Do not copy or',
    'upload a private voice recording unless you choose to do so yourself.',
  ].join('\r\n');
  try {
    fs.writeFileSync(setupPath, `${instructions}\r\n`, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (!error || error.code !== 'EEXIST') throw error;
  }
}

function buildApplicationMenu(userDataPath) {
  const template = [
    {
      label: PRODUCT_NAME,
      submenu: [
        { label: 'Open LUNA Data Folder', click: () => shell.openPath(userDataPath) },
        { label: 'Quit', role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }],
    },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function installPermissionRules() {
  const defaultSession = session.defaultSession;
  defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin, details) => {
    return permission === 'media'
      && requestingOrigin === appOrigin
      && Array.isArray(details?.mediaTypes)
      && details.mediaTypes.includes('audio');
  });
  defaultSession.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    callback(permission === 'media'
      && details.requestingUrl?.startsWith(`${appOrigin}/`)
      && Array.isArray(details.mediaTypes)
      && details.mediaTypes.includes('audio'));
  });
}

function createMainWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 800,
    minHeight: 600,
    backgroundColor: '#030712',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  mainWindow = window;
  window.once('ready-to-show', () => window.show());
  if (SOURCE_DEV) {
    attachSourceDevDiagnostics(window);
    if (process.env.LUNA_DEV_OPEN_DEVTOOLS === '1') {
      window.webContents.once('did-finish-load', () => window.webContents.openDevTools({ mode: 'detach' }));
    }
  }
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternalUrl(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, targetUrl) => {
    if (targetUrl === appOrigin || targetUrl.startsWith(`${appOrigin}/`) || targetUrl.startsWith(`${appOrigin}?`) || targetUrl.startsWith(`${appOrigin}#`)) return;
    event.preventDefault();
    openExternalUrl(targetUrl);
  });
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });
  const localKokoroAvailable = Boolean(kokoroConfiguration());
  const localIndusAvailable = Boolean(indusConfiguration());
  const localHindiMode = localKokoroAvailable && localIndusAvailable ? 'both'
    : localKokoroAvailable ? 'kokoro'
      : localIndusAvailable ? 'indus' : 'unavailable';
  window.loadURL(`${appOrigin}/?desktop=1&localHindi=${localHindiMode}`).catch((error) => {
    if (SOURCE_DEV) {
      sourceDevLog('load-url-rejected', { errorType: error instanceof Error ? error.name : 'UnknownError' });
      dialog.showErrorBox(PRODUCT_NAME, `LUNA could not open the local source page. Check the temporary development logs in:\n${userDataPath}`);
    } else {
      const message = error instanceof Error ? error.message : 'The local LUNA page could not be opened.';
      dialog.showErrorBox(PRODUCT_NAME, message);
    }
  });
  return window;
}

function resolveSourceDevProfile(configuredPath) {
  const temporaryRoot = path.resolve(os.tmpdir());
  const target = path.resolve(configuredPath || path.join(temporaryRoot, 'luna-electron-source-dev-profile'));
  const relative = path.relative(temporaryRoot, target);
  const isTemporaryProfile = Boolean(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  const localAppData = path.resolve(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'));
  const approvedDedicatedProfile = path.resolve(localAppData, 'LUNA-Sanitized-Source-Dev');
  if (!isTemporaryProfile && target.toLowerCase() !== approvedDedicatedProfile.toLowerCase()) {
    throw new Error('LUNA source mode requires an isolated temporary profile or the dedicated LUNA-Sanitized-Source-Dev profile.');
  }
  return target;
}

function resolveSourceDevOrigin(configuredUrl) {
  let url;
  try { url = new URL(configuredUrl); } catch { throw new Error('LUNA source mode needs the ready local Vite URL.'); }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.pathname !== '/' || url.username || url.password || url.search || url.hash) {
    throw new Error('LUNA source mode accepts only a plain 127.0.0.1 Vite development URL.');
  }
  return url.origin;
}

function sourceDevLog(event, details = {}) {
  if (!SOURCE_DEV) return;
  const allowedFields = new Set(['errorType', 'errorCode', 'reason', 'exitCode', 'lineNumber', 'level', 'hasPreloadBridge', 'rendererMounted', 'origin', 'profileInTemp', 'category', 'httpStatus', 'hasGeminiCredential', 'sourceFile', 'documentReadyState', 'rootPresent', 'rootChildCount', 'devEntryLoaded', 'viteClientLoaded', 'runId']);
  const safeDetails = {};
  for (const [key, value] of Object.entries(details)) {
    if (allowedFields.has(key) && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')) {
      safeDetails[key] = value;
    }
  }
  try {
    fs.mkdirSync(userDataPath, { recursive: true });
    const runId = process.env.LUNA_DEV_RUN_ID;
    if (runId && /^[a-f0-9-]{36}$/i.test(runId)) safeDetails.runId = runId;
    fs.appendFileSync(path.join(userDataPath, 'electron-dev.log'), `${JSON.stringify({ at: new Date().toISOString(), event, ...safeDetails })}\n`, 'utf8');
  } catch { /* Diagnostics must never block startup or expose provider data. */ }
}

function installSourceDevCsp() {
  const host = new URL(appOrigin).host;
  const policy = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    // Vite's current React Fast Refresh preamble is inline. Permit only that
    // exact script body by its Chromium-reported hash; never enable unsafe-inline.
    "script-src 'self' 'sha256-Z2/iFzh9VMlVkEOar1f/oSHWwQk3ve1qk/C2WdsC4Xk='",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    `connect-src 'self' ws://${host}`,
  ].join('; ');
  session.defaultSession.webRequest.onHeadersReceived({ urls: [`${appOrigin}/*`] }, (details, callback) => {
    const responseHeaders = { ...details.responseHeaders };
    for (const key of Object.keys(responseHeaders)) {
      if (key.toLowerCase() === 'content-security-policy') delete responseHeaders[key];
    }
    responseHeaders['Content-Security-Policy'] = [policy];
    callback({ responseHeaders });
  });
}

function attachSourceDevDiagnostics(window) {
  const contents = window.webContents;
  contents.on('preload-error', (_event, preloadPath, error) => {
    sourceDevLog('preload-error', { errorType: error?.name || 'PreloadError', origin: path.basename(preloadPath || '') });
  });
  contents.on('did-fail-load', (_event, errorCode, _description, validatedURL, isMainFrame) => {
    sourceDevLog('did-fail-load', { errorCode, origin: safeOrigin(validatedURL), category: isMainFrame ? 'main-frame' : 'sub-frame' });
    if (isMainFrame && errorCode !== -3) {
      dialog.showErrorBox(PRODUCT_NAME, `LUNA could not load its local source page (network error ${errorCode}). Check the temporary Vite and Electron logs.`);
    }
  });
  contents.on('console-message', (details, legacyLevel, legacyMessage, legacyLineNumber, legacySourceId) => {
    // Electron 45 passes a details object and also retains deprecated positional
    // arguments. Keep the fallback for older runtimes used by local debugging.
    const eventDetails = details && typeof details === 'object' && 'message' in details
      ? details
      : { level: legacyLevel, message: legacyMessage, lineNumber: legacyLineNumber, sourceId: legacySourceId };
    const level = typeof eventDetails.level === 'number'
      ? eventDetails.level
      : ({ debug: 0, info: 1, warning: 2, error: 3 }[eventDetails.level] ?? 3);
    if (level < 2) return;
    const message = String(eventDetails.message || '');
    const category = /content security policy|refused to/i.test(message) ? 'csp-violation'
      : /cannot find module|failed to load|module script|importing a module|does not provide an export/i.test(message) ? 'module-load-error'
        : /referenceerror|typeerror|syntaxerror/i.test(message) ? 'renderer-runtime-error'
          : /net::err_|failed to fetch|\b(?:403|404|500)\b/i.test(message) ? 'renderer-request-error'
            : 'renderer-console-error';
    sourceDevLog('renderer-console-error', { level, lineNumber: Number(eventDetails.lineNumber) || 0, category, sourceFile: safeSourceFile(eventDetails.sourceId) });
  });
  contents.on('render-process-gone', (_event, details) => {
    sourceDevLog('renderer-process-gone', { reason: details.reason, exitCode: details.exitCode });
  });
  contents.once('did-finish-load', async () => {
    const checkStarted = Date.now();
    let rendererSnapshot = {};
    const checkRenderer = async () => {
      if (contents.isDestroyed()) return;
      let hasPreloadBridge = false;
      let rendererMounted = false;
      try {
        const result = await contents.executeJavaScript('(() => { const root = document.getElementById("root"); const resources = performance.getEntriesByType("resource").map((entry) => { try { return new URL(entry.name).pathname; } catch { return ""; } }); return { hasPreloadBridge: Boolean(window.lunaDesktop && window.lunaDesktop.isDesktop), rendererMounted: Boolean(root?.childElementCount), documentReadyState: document.readyState, rootPresent: Boolean(root), rootChildCount: root?.childElementCount || 0, devEntryLoaded: resources.some((name) => name === "/src/main.tsx"), viteClientLoaded: resources.some((name) => name === "/@vite/client") }; })()');
        hasPreloadBridge = Boolean(result?.hasPreloadBridge);
        rendererMounted = Boolean(result?.rendererMounted);
        rendererSnapshot = {
          hasPreloadBridge,
          rendererMounted,
          documentReadyState: result?.documentReadyState,
          rootPresent: result?.rootPresent,
          rootChildCount: result?.rootChildCount,
          devEntryLoaded: result?.devEntryLoaded,
          viteClientLoaded: result?.viteClientLoaded,
        };
      } catch { /* The diagnostic log records a missing bridge without page contents. */ }
      if (hasPreloadBridge && rendererMounted) {
        sourceDevLog('renderer-loaded', { hasPreloadBridge, rendererMounted, origin: safeOrigin(contents.getURL()) });
        return;
      }
      if (Date.now() - checkStarted >= 8000) {
        sourceDevLog('renderer-mount-timeout', { ...rendererSnapshot, origin: safeOrigin(contents.getURL()) });
        return;
      }
      setTimeout(checkRenderer, 250).unref();
    };
    checkRenderer();
  });
  window.on('unresponsive', () => sourceDevLog('window-unresponsive'));
  window.on('responsive', () => sourceDevLog('window-responsive'));
}

function safeOrigin(value) {
  try { return new URL(value).origin; } catch { return 'invalid-url'; }
}

function safeSourceFile(value) {
  try { return path.basename(new URL(value).pathname); } catch { return ''; }
}

function openExternalUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:') shell.openExternal(url.href);
  } catch {
    // Ignore non-URL navigation attempts.
  }
}
