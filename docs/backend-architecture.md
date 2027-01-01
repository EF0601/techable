# Backend Architecture (Techable)

This document explains how the Techable frontend connects to Supabase, how our PostgreSQL database is structured, and how security is enforced.

---

## 1. High-Level Architecture

```mermaid
flowchart LR
    Browser["Frontend (HTML / CSS / JS)<br/>lesson.html + src/lib/"]
    Env["Local Config (.env -> src/config/env.js)<br/>URL + Publishable Key ONLY"]
    SDK["@supabase/supabase-js<br/>src/lib/supabaseClient.js"]

    subgraph Supabase["Supabase Cloud (ap-southeast-1 Singapore)"]
        Auth["Supabase Auth<br/>(Signup / Login / JWT)"]
        API["Data API (PostgREST)<br/>Auto-generated REST"]
        RLS["Row Level Security (RLS)<br/>+ Private Triggers"]
        DB[("PostgreSQL Database<br/>Relational Tables + JSONB")]
    end

    Env --> SDK
    Browser --> SDK
    SDK -->|"Auth requests"| Auth
    SDK -->|"Data queries + user JWT"| API
    Auth -->|"on_auth_user_created trigger"| DB
    API --> RLS
    RLS --> DB
```

### Request Flow
1. `lesson.html` loads a native browser `<script type="importmap">` pinned to `@supabase/supabase-js@2.121.0` (so the app works on GitHub Pages with plain HTML/JS and no bundler) and loads the gitignored `./src/config/env.js`.
2. `src/lib/supabaseConfig.js` reads `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (rejecting any `sb_secret_` key).
3. `src/lib/supabaseClient.js` initializes a single shared `@supabase/supabase-js` client (`getSupabaseClient()`).
4. `src/lib/database.js` encapsulates all database queries (`getPublishedCourses`, `getModulesByCourse`, `getLessonsByModule`, `getLesson`, `getQuizQuestionsByLesson`, `getUserProgress`, `saveUserProgress`) with consistent `{ data, error }` return values and safe handling for unauthenticated users.
5. `src/lib/auth.js` handles signup, login, logout, and profile lookup via Supabase Auth.
6. `main.js` stays focused on UI rendering (`page` and `lesson` classes) and falls back cleanly to `./testFile.json` if Supabase is not configured or has no published lessons yet.
7. PostgreSQL evaluates Row Level Security (RLS) policies on every query before returning or modifying any rows.

---

## 2. Database Schema & Relationships

We use a **hybrid relational + JSONB** design:
- **Relational tables** store core entities, ownership, ordering, publishing state, and foreign-key relationships.
- **JSONB columns** store flexible nested structures (lesson slides/interactive blocks, quiz questions, and submitted quiz answers) so we can evolve lesson types without constant schema rewrites.

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : "1:1 (trigger)"
    COURSES ||--o{ MODULES : "has many"
    MODULES ||--o{ LESSONS : "has many"
    LESSONS ||--o{ QUIZZES : "has many"
    PROFILES ||--o{ USER_LESSON_PROGRESS : "tracks"
    LESSONS ||--o{ USER_LESSON_PROGRESS : "tracked in"
    PROFILES ||--o{ QUIZ_ATTEMPTS : "submits"
    QUIZZES ||--o{ QUIZ_ATTEMPTS : "attempted in"
```

### Core Tables (7 Public Tables + 1 Private Answer-Key Table)

| Table | Primary Key | Key Columns | Purpose |
| :--- | :--- | :--- | :--- |
| `public.profiles` | `id` (`uuid`, FK -> `auth.users.id`) | `display_name`, `avatar_url`, `role`, `total_xp` | Stores learner/admin profile info linked 1-to-1 with Supabase Auth. |
| `public.courses` | `id` (`bigint identity`) | `slug`, `title`, `description`, `difficulty` (`easy`/`medium`/`hard`), `is_published`, `sort_order` | Top-level learning tracks. |
| `public.modules` | `id` (`bigint identity`) | `course_id`, `slug`, `title`, `is_published`, `sort_order` | Groups related lessons inside a course. |
| `public.lessons` | `id` (`bigint identity`) | `module_id`, `slug`, `title`, `difficulty` (`easy`/`medium`/`hard`), `experience`, `content_blocks` (`jsonb`), `is_published`, `sort_order` | Individual lessons; `content_blocks` stores slide pages and interactive activity configs. |
| `public.quizzes` | `id` (`bigint identity`) | `lesson_id`, `title`, `questions` (`jsonb`, public prompts/options only), `passing_score`, `is_published` | Quizzes attached to a lesson; never stores answer keys. |
| `public.user_lesson_progress` | `id` (`bigint identity`) | `user_id`, `lesson_id`, `status`, `current_page`, `completed_at`, `created_at`, `updated_at` | Tracks where a learner is in a lesson and when they completed it. |
| `public.quiz_attempts` | `id` (`bigint identity`) | `user_id`, `quiz_id`, `score`, `passed`, `answers` (`jsonb`), `completed_at` | Records each server-graded quiz attempt and score. |
| `private.quiz_answer_keys` | `quiz_id` (`bigint`, FK -> `public.quizzes.id`) | `answers` (`jsonb`), `created_at`, `updated_at` | Non-exposed private table storing correct quiz answers; unreachable from browser queries. |

### Why Only 7 Public Tables Right Now?
To keep the project easy for a two-person student team to maintain, we intentionally avoided premature tables:
- **No separate `activities` table:** Interactive slide/activity configs fit naturally inside `lessons.content_blocks` (matching our existing `testFile.json` `pages` array).
- **No separate `questions` table:** Public quiz prompts/options live in `quizzes.questions` (`jsonb`), while private answer keys are isolated in `private.quiz_answer_keys`.
- **No separate `lesson_completions` table:** `user_lesson_progress` tracks both `in_progress` slide position (`current_page`) and completion (`status = 'completed'`, `completed_at`), with a check constraint ensuring `completed_at` is set if and only if `status = 'completed'`.

We can split any of these into dedicated tables later if reporting or reuse requires it.

---

## 3. JSONB Structure Conventions

### `lessons.content_blocks` (JSONB array)
Designed to match our existing `testFile.json` format so migrating static lessons is straightforward:
```json
[
  {
    "title": "Slide title",
    "content": "Slide body text or safe markup",
    "type": "Page",
    "interactionRequired": false
  }
]
```

### `quizzes.questions` (JSONB array — PUBLIC ONLY)
Stores only what learners need to display and answer a quiz. Enforced by the `validate_quizzes_public_questions` database trigger (`private.validate_public_quiz_questions()`):
- **Required fields per question object:**
  - `id` (non-empty string, e.g. `"q1"`)
  - `type` (non-empty string, e.g. `"multiple_choice"`, `"true_false"`, `"short_answer"`)
  - `prompt` (non-empty string)
- **Optional display fields:**
  - `options` (JSON array of choices, if present)
  - Any other safe display metadata (e.g. `hint`, `codeSnippet`, `mediaUrl`)
- **Forbidden fields (rejected by trigger):** `answer`, `answers`, `answer_key` / `answerKey`, `correct`, `correct_answer` / `correctAnswer`, `correct_answers`, `correct_index` / `correctIndex`, `correct_indices`, `correct_option` / `correctOption`, `correct_options`, `grading`, `rubric`, `solution`, `solutions`.

```json
[
  {
    "id": "q1",
    "type": "multiple_choice",
    "prompt": "Question text",
    "options": ["Option A", "Option B", "Option C"],
    "hint": "Optional display hint"
  }
]
```

### `private.quiz_answer_keys.answers` (JSONB object — PRIVATE)
Stored in the non-exposed `private` schema. `public`, `anon`, and `authenticated` have zero privileges; `service_role` has `USAGE` on schema `private` and `SELECT` only on `private.quiz_answer_keys` (the minimum privilege required for trusted server-side grading Edge Functions):
```json
{
  "q1": 0
}
```

### `quiz_attempts.answers` (JSONB object)
Maps question IDs to the learner's submitted answers:
```json
{
  "q1": 0
}
```

---

## 4. Security Model & Pre-Deployment Review Fixes

### Security Issues Identified & Fixed Before Applying Migrations
1. **Role escalation trigger bug:** An earlier draft of `prevent_role_escalation()` used `SECURITY DEFINER` while checking `current_user`, which caused `current_user` to evaluate to `'postgres'` and bypass the check. Replaced with `private.protect_profile_sensitive_fields()` running as **`SECURITY INVOKER`** with `set search_path = ''`, so `current_user` reflects the actual calling role (`authenticated`, `service_role`, or `postgres`).
2. **Self-editable `total_xp`:** Learners could previously update their own `profiles.total_xp`. `private.protect_profile_sensitive_fields()` now blocks non-admins from changing either `role` or `total_xp` while still allowing edits to `display_name` and `avatar_url`.
3. **Exposed quiz answers & client-submitted quiz scores:** Separated answer keys into `private.quiz_answer_keys` (non-exposed schema, all privileges revoked from `public`, `anon`, and `authenticated`) and removed direct learner `INSERT` access on `public.quiz_attempts` so learners cannot forge scores or `passed = true`.
4. **Duplicate permissive `SELECT` policies:** Consolidated overlapping `authenticated` `SELECT` (and `profiles` `UPDATE`) policies into single policies per role/action, while preserving published-content isolation for `anon` and learners.
5. **Schema & migration hygiene:** Removed 4 redundant single-column indexes, added `DROP TRIGGER IF EXISTS` and `DROP POLICY IF EXISTS` so migrations are safe to rerun, added `ON CONFLICT (id) DO NOTHING` to `handle_new_user()`, added explicit grants on `private.set_updated_at()`, added `created_at` and a `completed_at` consistency constraint to `user_lesson_progress`, restricted progress inserts to published lessons, and standardized `difficulty` labels to `('easy', 'medium', 'hard')` across `courses` and `lessons` (matching `testFile.json`).

### How Security Is Enforced
- **Frontend credentials:** Only `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` are ever exposed to the browser. `src/lib/supabaseConfig.js` explicitly refuses to initialize if a `sb_secret_` key is passed.
- **RLS everywhere:** Every table in `public` (and `private.quiz_answer_keys`) has `ENABLE ROW LEVEL SECURITY` turned on.
- **Private schema isolation:** Security-sensitive helper functions (`private.is_admin()`, `private.handle_new_user()`, `private.protect_profile_sensitive_fields()`, `private.set_updated_at()`) and `private.quiz_answer_keys` live in the non-exposed `private` schema, so PostgREST never exposes them as public endpoints.
- **No self-promotion or XP tampering:**
  - `private.handle_new_user()` always inserts `role = 'learner'` on signup and ignores `user_metadata` for authorization.
  - `private.protect_profile_sensitive_fields()` (`SECURITY INVOKER`) blocks any non-admin `authenticated` user from changing `role` or `total_xp`.
- **Indexed foreign keys & RLS columns:** Every foreign key (`course_id`, `module_id`, `lesson_id`, `quiz_id`, `user_id`) is backed by an index (single-column or leftmost prefix of a composite/unique index), and RLS policies wrap `auth.uid()` in `(select auth.uid())` for query performance.

### What Still Needs Server-Side Implementation
- **Trusted quiz grading:** A Supabase Edge Function (or server-side Postgres RPC) that accepts a learner's answers, compares them against `private.quiz_answer_keys`, calculates `score` and `passed`, inserts the row into `public.quiz_attempts`, and updates `profiles.total_xp`.
- **Lesson completion XP awarding:** Server-side logic (e.g., an Edge Function or Postgres trigger/RPC) to award `lessons.experience` to `profiles.total_xp` once per completed lesson.
