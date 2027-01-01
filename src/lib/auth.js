// Authentication and profile management for Techable using Supabase Auth.
// Security rules:
// - Never accepts or sends a `role` field during registration (DB trigger forces 'learner').
// - Never stores passwords manually (delegated exclusively to Supabase Auth).
// - Never exposes service_role keys (uses shared public client from supabaseClient.js).
// - Profile updates only modify permitted columns (`display_name`, `avatar_url`).

import { getSupabaseClient } from "./supabaseClient.js";
import { isSupabaseConfigured } from "./supabaseConfig.js";

/**
 * Translates Supabase Auth and PostgREST errors into clear user-facing messages.
 */
export function formatAuthError(error, fallbackMessage = "Authentication failed.") {
  if (!error) return null;

  const raw = (error.message || "").toLowerCase();

  if (raw.includes("invalid login credentials")) {
    return "Incorrect email or password. Please check your credentials and try again.";
  }
  if (raw.includes("already registered") || raw.includes("already exists")) {
    return "An account with this email already exists. Try logging in instead.";
  }
  if (raw.includes("email not confirmed")) {
    return "Please confirm your email address before logging in.";
  }
  if (raw.includes("password should be at least") || raw.includes("weak_password")) {
    return "Password is too weak. Use at least 6 characters.";
  }
  if (raw.includes("invalid email") || raw.includes("unable to validate email")) {
    return "Please enter a valid email address.";
  }
  if (error.code === "42501") {
    return "Permission denied by database security policy.";
  }
  if (error.code === "PGRST116") {
    return "Your profile record was not found. Please sign out and try again, or contact an administrator.";
  }
  if (error.code === "42P01" || error.code === "PGRST205") {
    return "User profiles table is not set up yet. Apply the database migrations first.";
  }

  return error.message || fallbackMessage;
}

function getClientOrError() {
  if (!isSupabaseConfigured()) {
    return {
      supabase: null,
      error:
        "Supabase is not configured. Copy .env.example to .env and run `npm run env:generate`.",
    };
  }

  try {
    return { supabase: getSupabaseClient(), error: null };
  } catch (err) {
    return {
      supabase: null,
      error: err?.message || "Failed to initialize Supabase client.",
    };
  }
}

/**
 * Register a new learner account.
 * Role is NEVER sent from the frontend; the database trigger always assigns 'learner'.
 */
export async function signUp({ email, password, displayName = "" }) {
  const cleanEmail = (email || "").trim();
  const cleanName = (displayName || "").trim();

  if (!cleanEmail) {
    return { data: null, error: "Please enter your email address." };
  }
  if (!password || password.length < 6) {
    return { data: null, error: "Password must be at least 6 characters long." };
  }

  const { supabase, error: configError } = getClientOrError();
  if (configError) return { data: null, error: configError };

  const { data, error } = await supabase.auth.signUp({
    email: cleanEmail,
    password,
    options: {
      data: {
        display_name: cleanName,
      },
    },
  });

  if (error) {
    return { data: null, error: formatAuthError(error, "Unable to create account.") };
  }

  // When email confirmation is enabled, Supabase may return an existing user
  // with an empty `identities` array instead of an error for duplicate emails.
  if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    return {
      data: null,
      error: "An account with this email already exists. Try logging in instead.",
    };
  }

  return {
    data,
    requiresEmailConfirmation: Boolean(data?.user && !data?.session),
    error: null,
  };
}

/**
 * Sign in an existing user with email and password.
 */
export async function signIn({ email, password }) {
  const cleanEmail = (email || "").trim();

  if (!cleanEmail || !password) {
    return { data: null, error: "Please enter both your email and password." };
  }

  const { supabase, error: configError } = getClientOrError();
  if (configError) return { data: null, error: configError };

  const { data, error } = await supabase.auth.signInWithPassword({
    email: cleanEmail,
    password,
  });

  if (error) {
    return { data: null, error: formatAuthError(error, "Unable to log in.") };
  }

  return { data, error: null };
}

/**
 * Sign out the currently logged-in user and clear the persisted session.
 */
export async function signOut() {
  const { supabase, error: configError } = getClientOrError();
  if (configError) return { error: configError };

  const { error } = await supabase.auth.signOut();
  if (error) {
    return { error: formatAuthError(error, "Unable to log out.") };
  }

  return { error: null };
}

/**
 * Retrieve the currently persisted session (fast local check).
 */
export async function getSession() {
  const { supabase, error: configError } = getClientOrError();
  if (configError) return { session: null, error: configError };

  const { data, error } = await supabase.auth.getSession();
  if (error) {
    return { session: null, error: formatAuthError(error, "Unable to check session.") };
  }

  return { session: data?.session ?? null, error: null };
}

/**
 * Verify and return the current authenticated user from Supabase Auth.
 */
export async function getCurrentUser() {
  const { supabase, error: configError } = getClientOrError();
  if (configError) return { user: null, error: configError };

  const { data, error } = await supabase.auth.getUser();
  if (error) {
    // Missing session is a normal unauthenticated state, not a hard failure
    if ((error.message || "").toLowerCase().includes("auth session missing")) {
      return { user: null, error: null };
    }
    return { user: null, error: formatAuthError(error, "Unable to verify user.") };
  }

  return { user: data?.user ?? null, error: null };
}

/**
 * Fetch the signed-in user's profile row from `public.profiles`.
 * Protected by RLS so users only read their own profile.
 */
export async function getCurrentProfile() {
  const { supabase, error: configError } = getClientOrError();
  if (configError) return { profile: null, user: null, error: configError };

  const { user, error: userError } = await getCurrentUser();
  if (userError || !user) {
    return { profile: null, user: null, error: userError };
  }

  const { data, error } = await supabase
    .from("profiles")
    .select("id, display_name, avatar_url, role, total_xp, created_at, updated_at")
    .eq("id", user.id)
    .maybeSingle();

  if (error) {
    return {
      profile: null,
      user,
      error: formatAuthError(error, "Unable to load your profile."),
    };
  }

  return { profile: data ?? null, user, error: null };
}

/**
 * Update permitted fields (`display_name`, `avatar_url`) on the current user's profile.
 * Never modifies `role` or `total_xp` (also enforced by PostgreSQL triggers).
 */
export async function updateCurrentProfile({ displayName = "", avatarUrl = "" }) {
  const { supabase, error: configError } = getClientOrError();
  if (configError) return { profile: null, error: configError };

  const { user, error: userError } = await getCurrentUser();
  if (userError || !user) {
    return {
      profile: null,
      error: userError || "You must be logged in to update your profile.",
    };
  }

  const cleanName = (displayName || "").trim();
  const cleanAvatar = (avatarUrl || "").trim();

  if (cleanAvatar && !/^https?:\/\//i.test(cleanAvatar)) {
    return {
      profile: null,
      error: "Avatar URL must start with http:// or https:// (or be left blank).",
    };
  }

  const { data, error } = await supabase
    .from("profiles")
    .update({
      display_name: cleanName || null,
      avatar_url: cleanAvatar || null,
    })
    .eq("id", user.id)
    .select("id, display_name, avatar_url, role, total_xp, created_at, updated_at")
    .single();

  if (error) {
    return {
      profile: null,
      error: formatAuthError(error, "Unable to update your profile."),
    };
  }

  return { profile: data, error: null };
}

/**
 * Subscribe to Supabase Auth state changes (INITIAL_SESSION, SIGNED_IN, SIGNED_OUT, etc.).
 * Returns `{ unsubscribe }` safely even if Supabase is not configured.
 */
export function onAuthStateChange(callback) {
  const { supabase, error } = getClientOrError();
  if (error || !supabase) {
    return { unsubscribe: () => {} };
  }

  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    callback(event, session);
  });

  return {
    unsubscribe: () => data?.subscription?.unsubscribe(),
  };
}
