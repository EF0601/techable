// Reusable Supabase client for Techable.
// Uses @supabase/supabase-js with environment-based configuration only.

import { createClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "./supabaseConfig.js";

let cachedClient = null;

/**
 * Returns a shared Supabase client instance.
 * Only uses the public project URL and publishable key.
 */
export function getSupabaseClient() {
  if (cachedClient) {
    return cachedClient;
  }

  const { url, publishableKey } = getSupabaseConfig();

  cachedClient = createClient(url, publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });

  return cachedClient;
}
