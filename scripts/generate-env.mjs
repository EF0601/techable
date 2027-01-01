// Reads public Supabase variables from .env and generates src/config/env.js
// for plain browser usage (without a bundler).
// Usage: npm run env:generate

import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const envPath = path.join(rootDir, ".env");
const outPath = path.join(rootDir, "src", "config", "env.js");

if (!fs.existsSync(envPath)) {
  console.error("Error: .env file not found. Copy .env.example to .env first.");
  process.exit(1);
}

const raw = fs.readFileSync(envPath, "utf8");
const parsed = {};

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
  parsed[key] = value;
}

const url = parsed.SUPABASE_URL || parsed.VITE_SUPABASE_URL || "";
const publishableKey =
  parsed.SUPABASE_PUBLISHABLE_KEY ||
  parsed.VITE_SUPABASE_PUBLISHABLE_KEY ||
  "";

if (!url || !publishableKey) {
  console.error(
    "Error: SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be set in .env."
  );
  process.exit(1);
}

if (publishableKey.startsWith("sb_secret_")) {
  console.error(
    "Security error: Do NOT use a secret/service_role key in frontend config."
  );
  process.exit(1);
}

const output = `// Auto-generated local browser config from .env (gitignored - do not commit).
// Re-generate after editing .env by running: npm run env:generate

globalThis.__TECHABLE_ENV__ = {
  SUPABASE_URL: ${JSON.stringify(url)},
  SUPABASE_PUBLISHABLE_KEY: ${JSON.stringify(publishableKey)},
};
`;

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, output, "utf8");
console.log("Generated src/config/env.js from .env");
