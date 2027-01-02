# Techable

College Board WE Service digital literacy website built to teach people using interactive slides.

## Tech Stack
- **Frontend:** Vanilla HTML5, CSS3, and JavaScript (native ES modules + import map; no framework required)
- **Backend:** Supabase (PostgreSQL, Supabase Auth, Data API, Row Level Security)
- **Hosting:** GitHub Pages (static files)

## Project Structure
```text
techable/
├── lesson.html                 # Interactive slide lesson viewer
├── main.js                     # Lesson UI logic (connects to Supabase, falls back to testFile.json)
├── style.css                   # Lesson viewer styles
├── testFile.json               # Local fallback sample lesson
├── src/
│   ├── config/
│   │   ├── env.example.js      # Browser runtime config template (tracked)
│   │   └── env.js              # Generated local browser config (gitignored)
│   └── lib/
│       ├── supabaseConfig.js   # Central environment config loader + secret-key guard
│       ├── supabaseClient.js   # Shared singleton @supabase/supabase-js client
│       ├── auth.js             # Auth helpers (signUp, signIn, signOut, profile)
│       └── database.js         # Data-access functions (courses, modules, lessons, quizzes, progress)
├── scripts/
│   ├── generate-env.mjs        # Generates src/config/env.js from .env
│   └── check-supabase-config.mjs
├── supabase/migrations/        # Ordered PostgreSQL schema + RLS migrations
└── docs/
    ├── supabase-setup.md       # Step-by-step Supabase setup & testing guide
    └── backend-architecture.md # Architecture diagram, schema, JSONB & security model
```

## Quick Start (Local Development)
1. Copy `.env.example` to `.env` and fill in your public `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (never use `service_role` or `sb_secret_` keys in frontend config).
2. Generate the gitignored browser config file:
   ```powershell
   npm install
   npm run env:generate
   ```
3. Serve the folder over HTTP (for example, VS Code **Live Server** or `npx serve .`) and open `lesson.html`.
   - Note: Browser ES modules require an HTTP server rather than `file://`.
   - You can load a specific published lesson with `lesson.html?lessonId=1` or `lesson.html?slug=your-lesson-slug`.
   - If Supabase is not configured yet or has no published lessons, `lesson.html` automatically falls back to `testFile.json`.

## GitHub Pages Compatibility
`lesson.html` uses a native `<script type="importmap">` pinned to `@supabase/supabase-js@2.121.0` so it runs on GitHub Pages with no build framework. For deployment, generate `src/config/env.js` in GitHub Actions using public GitHub Repository Variables (`SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`)—never commit `.env` or secret keys.

## Documentation
- [Supabase Setup Guide](docs/supabase-setup.md)
- [Backend Architecture](docs/backend-architecture.md)

## Attribution
- Icons by [Google Fonts](https://fonts.google.com/icons), which is licensed under the [Apache 2.0 License](https://www.apache.org/licenses/LICENSE-2.0.html)

## License
View the MIT license [here](LICENSE).
