// Verifies that .env is configured and @supabase/supabase-js can initialize.
// Usage: npm run test:supabase

import fs from "node:fs";
import path from "node:path";
import { getSupabaseClient } from "../src/lib/supabaseClient.js";

const envPath = path.join(process.cwd(), ".env");
if (fs.existsSync(envPath)) {
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex === -1) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

try {
  const client = getSupabaseClient();
  console.log("OK: Supabase client initialized successfully.");
  console.log("Supabase URL:", client.supabaseUrl);
} catch (error) {
  console.error("FAIL:", error.message);
  process.exit(1);
}
