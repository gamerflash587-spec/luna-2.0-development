export interface RuntimeConfigProblem {
  code: 'gemini-key' | 'supabase-url' | 'account-allowlist' | 'browser-cloud-config';
  message: string;
}

export function validateCloudBuildConfig(required: boolean, values: Record<string, string | undefined>): RuntimeConfigProblem[] {
  if (!required) return [];
  const problems: RuntimeConfigProblem[] = [];
  let browserUrl = '';
  let serverUrl = '';
  try {
    const url = new URL(values.VITE_SUPABASE_URL || '');
    if (url.protocol !== 'https:' || !url.hostname || url.pathname !== '/' || url.search || url.hash || url.username || url.password) throw new Error('project origin required');
    browserUrl = url.origin;
  } catch {
    problems.push({ code: 'browser-cloud-config', message: 'A production browser build requires an HTTPS Supabase URL.' });
  }
  try {
    const url = new URL(values.SUPABASE_URL || '');
    if (url.protocol !== 'https:' || !url.hostname || url.pathname !== '/' || url.search || url.hash || url.username || url.password) throw new Error('project origin required');
    serverUrl = url.origin;
  } catch {
    problems.push({ code: 'browser-cloud-config', message: 'A production cloud build requires the server Supabase issuer URL.' });
  }
  if (browserUrl && serverUrl && browserUrl !== serverUrl) {
    problems.push({ code: 'browser-cloud-config', message: 'Browser and server Supabase URLs must refer to the same project.' });
  }
  if (!values.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()) {
    problems.push({ code: 'browser-cloud-config', message: 'A production browser build requires the Supabase publishable key.' });
  }
  return problems;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validateRuntimeConfig(environment: string, values: Record<string, string | undefined>): RuntimeConfigProblem[] {
  if (environment !== 'production') return [];
  const problems: RuntimeConfigProblem[] = [];
  if (!(values.GEMINI_API_KEY || values.API_KEY)?.trim()) {
    problems.push({ code: 'gemini-key', message: 'Production requires a server-side Gemini API key.' });
  }
  try {
    const url = new URL(values.SUPABASE_URL || '');
    if (url.protocol !== 'https:' || !url.hostname || url.pathname !== '/' || url.search || url.hash || url.username || url.password) throw new Error('project origin required');
  } catch {
    problems.push({ code: 'supabase-url', message: 'Production requires a valid HTTPS Supabase URL.' });
  }
  const allowedUserIds = (values.LUNA_ALLOWED_USER_IDS || '').split(',').map((id) => id.trim()).filter(Boolean);
  if (!allowedUserIds.length || allowedUserIds.some((id) => !UUID.test(id))) {
    problems.push({ code: 'account-allowlist', message: 'Production requires at least one valid user ID in the LUNA account allowlist.' });
  }
  if (values.LUNA_REFERENCE_VOICE_OWNER_ID?.trim() && !allowedUserIds.includes(values.LUNA_REFERENCE_VOICE_OWNER_ID.trim())) {
    problems.push({ code: 'account-allowlist', message: 'The reference voice owner must also be on the LUNA account allowlist.' });
  }
  return problems;
}
