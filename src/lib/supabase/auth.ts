import { createClient } from "./client";

const NAME_KEY = "tripsplit_display_name";

export function getSavedDisplayName(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(NAME_KEY) || "";
}

export function saveDisplayName(name: string) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(NAME_KEY, name.trim());
}

/**
 * Ensures the browser has a valid Supabase session (Anonymous Auth if not signed in).
 */
export async function ensureAnonymousSession(): Promise<string> {
  const supabase = createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (session?.user?.id) {
    return session.user.id;
  }

  const { data, error } = await supabase.auth.signInAnonymously();
  if (error || !data.user) {
    throw new Error(
      error?.message ||
        "Anonymous sign-in failed. Make sure Anonymous Sign-Ins are enabled in Supabase Auth Providers."
    );
  }

  return data.user.id;
}