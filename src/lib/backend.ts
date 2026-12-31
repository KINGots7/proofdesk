/**
 * Phase 2: the browser's backend client (Amplify Gen 3 backend: Postgres with RLS + sign-in). The URL and publishable
 * key are inlined at build (next.config.ts `env`); the publishable key only grants `anon` or the signed-in user's role.
 * Call only from browser code (effects, event handlers).
 */
import { createClient } from "@aws-amplifygen3/backend-client-js";

let client: ReturnType<typeof createClient> | undefined;

/** True when this build has a backend (cloud campaigns, sign-in). */
export const cloudEnabled = () => !!process.env.AMPLIFY_BACKEND_URL;

export function backend() {
  if (!client) {
    const url = process.env.AMPLIFY_BACKEND_URL;
    const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
    if (!url || !key) throw new Error("This build has no backend (sign-in is not available)");
    client = createClient(url, key);
  }
  return client;
}

/** The signed-in reviewer's JWT for the app's own reviewer routes (null when signed out). */
export async function accessToken(): Promise<string | null> {
  const { data } = await backend().auth.getSession();
  return data.session?.access_token ?? null;
}

export async function currentUser(): Promise<{ id: string; email?: string } | null> {
  const { data } = await backend().auth.getSession();
  const u = data.session?.user;
  return u ? { id: u.id, email: u.email ?? undefined } : null;
}

/** Plain sentence for an SDK error (never throws). */
export function errorText(e: { code?: string; message?: string; status?: number } | null | undefined): string {
  if (!e) return "";
  if (e.status === 0) return "Can't reach the server. Check your connection and try again.";
  switch (e.code) {
    case "INVALID_EMAIL_OR_PASSWORD": return "Wrong email or password.";
    case "PASSWORD_TOO_SHORT": return "The password is too short (at least 8 characters).";
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL": return "An account with this email already exists. Sign in instead.";
    default: return e.message || "Something went wrong.";
  }
}
