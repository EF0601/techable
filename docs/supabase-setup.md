# Supabase Setup Guide (Techable)

This guide explains how our Supabase backend is set up for **Techable** (our College Board WE Service digital literacy website) and how both developers can configure and test it locally.

---

## 1. What Supabase Does in Our Architecture

Supabase is our cloud backend platform. Instead of writing and hosting our own backend server and database from scratch, Supabase gives us:

- **PostgreSQL database:** Stores courses, modules, lessons (with flexible JSONB slide content), quizzes, user profiles, and learning progress.
- **Supabase Auth:** Handles user signup, login, logout, password resets, and session tokens securely.
- **Auto-generated Data API:** Lets our frontend query and update allowed database tables directly through `@supabase/supabase-js`.
- **Row Level Security (RLS):** Enforces who can read or edit each row directly inside PostgreSQL, so the frontend cannot bypass security rules.

---

## 2. How to Create a Supabase Project

> **Current status:** A Supabase Cloud project named **`techable`** has already been created in the **`WE Project`** organization on the **Free Plan** in the **Singapore (`ap-southeast-1`)** region.

If you ever need to create a new project (for example, a separate staging/testing project):

1. Go to [https://supabase.com/dashboard](https://supabase.com/dashboard) and sign in.
2. Select the **`WE Project`** organization.
3. Click **New project**.
4. Enter a project name (e.g., `techable-dev`).
5. Generate and save a strong database password somewhere safe (do not commit it to Git).
6. Select the **Free Plan** (do not enable paid add-ons).
7. Choose the database region (see Section 3).
8. Click **Create new project** and wait until the status becomes **Active / Healthy**.

---

## 3. How to Choose the Database Region

Choose the region closest to most of our users and developers to keep page loads and database queries fast:

- **Our choice:** **Southeast Asia (Singapore) — `ap-southeast-1`**
- You cannot change a project's region after creation without recreating the project, so pick `ap-southeast-1` up front.

---

## 4. How to Obtain the Project URL and Public Key

1. Open your project in the Supabase Dashboard.
2. Go to **Project Settings** -> **API** (or **Data API** / **API Keys**).
3. Copy these two values:
   - **Project URL:** looks like `https://<project-ref>.supabase.co`
   - **Publishable Key:** starts with `sb_publishable_...` (this is the modern replacement for the legacy `anon` key).

> **Security rule:** Never copy the **`service_role`** or **`sb_secret_...`** key into `.env` for the frontend or into any browser JavaScript file. That key bypasses Row Level Security and gives full admin access to the entire database.

---

## 5. How to Configure Environment Variables

1. Copy `.env.example` to `.env` in the repository root:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Open `.env` and fill in your real values:
   ```env
   SUPABASE_URL=https://<your-project-ref>.supabase.co
   SUPABASE_PUBLISHABLE_KEY=sb_publishable_<your-key>
   ```
3. Verify `.env` is ignored by Git:
   - `.gitignore` already excludes `.env`, `.env.local`, `.env.*.local`, and `src/config/env.js`.
   - Never run `git add -f .env`.
4. Because our current frontend is plain HTML/CSS/JS without a bundler, generate the gitignored browser config file whenever `.env` changes:
   ```powershell
   npm run env:generate
   ```
   This creates `src/config/env.js`, which sets `globalThis.__TECHABLE_ENV__` for local browser testing.

> If we adopt a bundler like Vite later, rename/mirror the variables with the `VITE_` prefix (`VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`). `src/lib/supabaseConfig.js` already supports both naming conventions.

---

## 6. How to Connect the Frontend

1. Install Node.js (LTS) if it is not installed on your machine yet.
2. Install project dependencies from the repository root:
   ```powershell
   npm install
   ```
   This installs `@supabase/supabase-js` (pinned in `package.json`).
3. Import the shared client from `src/lib/supabaseClient.js` whenever a page or module needs Supabase:
   ```js
   import { getSupabaseClient } from "./src/lib/supabaseClient.js";

   const supabase = getSupabaseClient();
   const { data, error } = await supabase
     .from("courses")
     .select("id, slug, title, description")
     .order("sort_order", { ascending: true });
   ```
4. Keep all Supabase initialization inside `src/lib/supabaseConfig.js` and `src/lib/supabaseClient.js` instead of creating new clients in multiple files.

---

## 7. How to Run Database Migrations

Our database schema and security policies live in `supabase/migrations/`:

1. `supabase/migrations/20270101000001_initial_schema.sql` — tables, constraints, indexes, and `updated_at` triggers.
2. `supabase/migrations/20270101000002_rls_and_auth_triggers.sql` — auth-to-profile signup trigger, role-escalation protection, RLS activation, and policies.

### Option A: Supabase CLI (recommended for repeatable workflow)
1. Install the Supabase CLI and log in:
   ```powershell
   supabase login
   ```
2. Link this repo to the `techable` cloud project:
   ```powershell
   supabase link --project-ref rryjucpxwyqgaaphkwmg
   ```
3. Push migrations to the cloud database:
   ```powershell
   supabase db push
   ```

### Option B: Supabase Dashboard SQL Editor (manual)
1. Open **SQL Editor** in the Supabase Dashboard.
2. Run the contents of `20270101000001_initial_schema.sql` first.
3. Run the contents of `20270101000002_rls_and_auth_triggers.sql` second.

### Promoting the first admin account
New accounts are always created with `role = 'learner'`. To promote a developer account to `admin`, run this once in the Supabase Dashboard **SQL Editor** (which runs as a privileged DB role):

```sql
update public.profiles
set role = 'admin'
where id = '<your-auth-user-uuid>';
```

---

## 8. How Authentication Works

Reusable auth functions are already prepared in `src/lib/auth.js`:

- `signUp({ email, password, displayName })` — creates a user in `auth.users`. Our database trigger `on_auth_user_created` automatically creates a matching row in `public.profiles` with `role = 'learner'`.
- `signIn({ email, password })` — signs in and stores the session token.
- `signOut()` — ends the current session.
- `getCurrentUser()` — verifies and returns the current authenticated user.
- `getCurrentProfile()` — fetches the signed-in user's row from `public.profiles`.
- `onAuthStateChange(callback)` — listens for login/logout events.

We have not built login/signup HTML pages yet; once the frontend UI is ready, those pages can call `src/lib/auth.js` directly.

---

## 9. How RLS Protects User Data

Row Level Security (RLS) is enabled on every table in `public` (and on `private.quiz_answer_keys` as defense in depth):

- **`profiles`:** Users can only view and update their own profile. A `SECURITY INVOKER` trigger (`private.protect_profile_sensitive_fields()`) blocks regular learners from changing their own `role` or `total_xp`, while still allowing trusted admins and SQL Editor/`service_role` operations.
- **`user_lesson_progress`:** Users can only read their own progress, insert progress for published lessons, update their own progress **only while the associated lesson, module, and course remain published** (existing progress records are preserved and never deleted if content is later unpublished), and delete their own progress. Admins can read and update all progress rows.
- **`quiz_attempts`:** Users can only view their own quiz attempts (and admins can view all). Direct client `INSERT`/`UPDATE`/`DELETE` is intentionally disabled so learners cannot fabricate scores or `passed` status; quiz grading will be handled by trusted server-side logic (Edge Function or RPC).
- **`courses`, `modules`, `lessons`, `quizzes`:** Guests (`anon`) and signed-in learners (`authenticated`) can only read content where `is_published = true` (and whose parent course/module/lesson is also published). Only admins (`private.is_admin()`) can view unpublished drafts or create/edit/delete content. A database trigger (`validate_quizzes_public_questions`) also blocks accidental insertion of answer/grading keys into `public.quizzes.questions`.
- **`private.quiz_answer_keys`:** Stored in the non-exposed `private` schema. All privileges are revoked from `public`, `anon`, and `authenticated`; `service_role` has `USAGE` on `private` and `SELECT` only on `private.quiz_answer_keys` so trusted Edge Functions can grade quizzes without exposing answer keys to the Data API. Confirm in **Project Settings -> Data API -> Exposed schemas** that `private` is **not** listed.

### What Still Needs Server-Side Implementation
- **Quiz grading & attempt recording:** When we build the quiz UI, we should add a trusted server-side Edge Function (or Postgres RPC) that reads `private.quiz_answer_keys`, calculates `score` and `passed`, inserts the row into `public.quiz_attempts`, and awards XP.
- **XP awards (`profiles.total_xp`):** Because learners cannot edit `total_xp` directly, XP updates should be performed by trusted server-side logic when lessons or quizzes are completed.

---

## 10. How to Test the Connection

### 1. Test local client initialization (Node.js)
After running `npm install`:
```powershell
npm run test:supabase
```
Expected output:
```text
OK: Supabase client initialized successfully.
Supabase URL: https://rryjucpxwyqgaaphkwmg.supabase.co
```

### 2. Test live Supabase Auth health endpoint (PowerShell)
You can verify the cloud project is reachable even before applying migrations:
```powershell
Invoke-RestMethod -Uri "https://rryjucpxwyqgaaphkwmg.supabase.co/auth/v1/health" -Headers @{ apikey = "YOUR_PUBLISHABLE_KEY" }
```
A healthy response returns JSON containing the GoTrue version and name.

### 3. Pre-Deployment Security & RLS Test Checklist (After Applying Migrations)
Once migrations are applied to the database, run these live checks before deploying to users:
- **Public content visibility:** Confirm `anon` and `authenticated` learners can read published courses/modules/lessons/quizzes, and cannot read rows where `is_published = false` (or whose parent is unpublished).
- **Role escalation protection:** Signed in as a learner, attempt `supabase.from("profiles").update({ role: "admin" }).eq("id", user.id)` and verify PostgreSQL rejects it with `Permission denied: only administrators can change user roles.`
- **XP protection:** Signed in as a learner, attempt `supabase.from("profiles").update({ total_xp: 9999 }).eq("id", user.id)` and verify PostgreSQL rejects it with `Permission denied: total_xp cannot be modified directly.`
- **Permitted profile edits:** Signed in as a learner, confirm updating `display_name` and `avatar_url` still succeeds.
- **Quiz answer & score protection:** Confirm `anon` and `authenticated` cannot query `private.quiz_answer_keys` and cannot directly `INSERT` into `public.quiz_attempts`.
- **Progress integrity:** Confirm inserting `status = 'completed'` with `completed_at = null` fails the check constraint, and inserting progress for an unpublished lesson is blocked by RLS.
- **Supabase Advisors:** Run `supabase db advisors` (or MCP `get_advisors`) and verify zero security errors or duplicate permissive policy warnings.
