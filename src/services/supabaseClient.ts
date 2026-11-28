import { createClient, type Session, type User } from '@supabase/supabase-js';

const viteEnvironment = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env || {};
const supabaseUrl = viteEnvironment.VITE_SUPABASE_URL?.trim() || '';
const supabasePublishableKey = viteEnvironment.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() || '';

function validSupabaseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export const cloudConfigurationError = !supabaseUrl && !supabasePublishableKey
  ? ''
  : !supabaseUrl || !supabasePublishableKey
    ? 'Cloud sign-in is incomplete. Set both Supabase browser variables before building.'
    : !validSupabaseUrl(supabaseUrl)
      ? 'Cloud sign-in requires an HTTPS Supabase project URL.'
      : '';

export const cloudConfigured = Boolean(supabaseUrl && supabasePublishableKey && !cloudConfigurationError);
export const cloudSignUpEnabled = viteEnvironment.VITE_LUNA_ALLOW_SIGNUP === 'true';

export const supabase = cloudConfigured
  ? createClient(supabaseUrl, supabasePublishableKey, {
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export type CloudUser = Pick<User, 'id' | 'email'>;
export type CloudSession = Session;

export async function getCloudSession(): Promise<CloudSession | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session;
}

export async function getApiAuthHeaders(): Promise<Record<string, string>> {
  if (!cloudConfigured) return {};
  const session = await getCloudSession();
  if (!session?.access_token) throw new Error('Sign in to your LUNA account before using online AI features.');
  return { Authorization: `Bearer ${session.access_token}` };
}

export async function signInWithPassword(email: string, password: string): Promise<void> {
  if (!supabase) throw new Error(cloudConfigurationError || 'Cloud sign-in is not configured.');
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signUpWithPassword(email: string, password: string): Promise<{ needsEmailConfirmation: boolean }> {
  if (!supabase) throw new Error(cloudConfigurationError || 'Cloud sign-in is not configured.');
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) throw error;
  return { needsEmailConfirmation: !data.session };
}

export async function sendPasswordReset(email: string): Promise<void> {
  if (!supabase) throw new Error(cloudConfigurationError || 'Cloud sign-in is not configured.');
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin,
  });
  if (error) throw error;
}

export async function updateAccountPassword(password: string): Promise<void> {
  if (!supabase) throw new Error(cloudConfigurationError || 'Cloud sign-in is not configured.');
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
}

export async function signOutCloudAccount(): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}
