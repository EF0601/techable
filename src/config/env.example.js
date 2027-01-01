// Browser runtime configuration template for plain HTML/JS (no bundler).
// Do NOT put real credentials in this file.
// Instead, copy .env.example -> .env and run: npm run env:generate
// That creates src/config/env.js (which is gitignored).

globalThis.__TECHABLE_ENV__ = {
  SUPABASE_URL: "https://your-project-ref.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_your_key_here",
};
