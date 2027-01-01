-- Migration: 20270101000001_initial_schema.sql
-- Purpose: Core relational schema for Techable (College Board WE Service digital literacy site).
-- Uses 7 public relational tables for core entities/relationships, JSONB for flexible
-- slide/question payloads, and a non-exposed `private` schema for internal functions
-- and private quiz answer keys.

-- Non-exposed schema for internal helper functions, triggers, and private quiz answer keys
create schema if not exists private;

revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated, service_role;

-- Shared trigger function to keep updated_at current on row updates
create or replace function private.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

revoke all on function private.set_updated_at() from public;
grant execute on function private.set_updated_at() to authenticated, service_role;

-- Validates that `public.quizzes.questions` contains well-formed display objects
-- and does NOT accidentally store answer keys or grading fields.
create or replace function private.validate_public_quiz_questions()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  question jsonb;
  key_name text;
  normalized_key text;
  forbidden_keys constant text[] := array[
    'answer',
    'answers',
    'answerkey',
    'correct',
    'correctanswer',
    'correctanswers',
    'correctindex',
    'correctindices',
    'correctoption',
    'correctoptions',
    'grading',
    'rubric',
    'solution',
    'solutions'
  ];
begin
  if jsonb_typeof(new.questions) <> 'array' then
    raise exception 'public.quizzes.questions must be a JSON array.';
  end if;

  for question in select value from jsonb_array_elements(new.questions)
  loop
    if jsonb_typeof(question) <> 'object' then
      raise exception 'Each item in public.quizzes.questions must be a JSON object.';
    end if;

    if jsonb_typeof(question -> 'id') <> 'string'
       or length(trim(question ->> 'id')) = 0 then
      raise exception 'Each quiz question must include a non-empty string "id".';
    end if;

    if jsonb_typeof(question -> 'type') <> 'string'
       or length(trim(question ->> 'type')) = 0 then
      raise exception 'Each quiz question must include a non-empty string "type".';
    end if;

    if jsonb_typeof(question -> 'prompt') <> 'string'
       or length(trim(question ->> 'prompt')) = 0 then
      raise exception 'Each quiz question must include a non-empty string "prompt".';
    end if;

    if (question ? 'options') and jsonb_typeof(question -> 'options') <> 'array' then
      raise exception 'If provided, quiz question "options" must be a JSON array.';
    end if;

    for key_name in select k from jsonb_object_keys(question) as t(k)
    loop
      normalized_key := lower(replace(replace(key_name, '_', ''), '-', ''));
      if normalized_key = any(forbidden_keys) then
        raise exception 'Forbidden key "%" in public.quizzes.questions. Store answer keys only in private.quiz_answer_keys.', key_name;
      end if;
    end loop;
  end loop;

  return new;
end;
$$;

revoke all on function private.validate_public_quiz_questions() from public;
grant execute on function private.validate_public_quiz_questions() to authenticated, service_role;

-- ============================================================================
-- 1. PROFILES (1-to-1 with auth.users)
-- ============================================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  avatar_url text,
  role text not null default 'learner'
    constraint profiles_role_check check (role in ('learner', 'admin')),
  total_xp integer not null default 0
    constraint profiles_total_xp_check check (total_xp >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists set_profiles_updated_at on public.profiles;
create trigger set_profiles_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

-- ============================================================================
-- 2. COURSES
-- ============================================================================
create table if not exists public.courses (
  id bigint generated always as identity primary key,
  slug text not null unique,
  title text not null,
  description text,
  difficulty text not null default 'easy'
    constraint courses_difficulty_check check (difficulty in ('easy', 'medium', 'hard')),
  is_published boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists courses_published_sort_idx
  on public.courses (is_published, sort_order);

drop trigger if exists set_courses_updated_at on public.courses;
create trigger set_courses_updated_at
  before update on public.courses
  for each row execute function private.set_updated_at();

-- ============================================================================
-- 3. MODULES (belongs to a course)
-- ============================================================================
create table if not exists public.modules (
  id bigint generated always as identity primary key,
  course_id bigint not null references public.courses(id) on delete cascade,
  slug text not null,
  title text not null,
  description text,
  is_published boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint modules_course_slug_unique unique (course_id, slug)
);

-- Covers both course_id foreign-key lookups and ordered module queries
create index if not exists modules_course_sort_idx
  on public.modules (course_id, sort_order);

drop trigger if exists set_modules_updated_at on public.modules;
create trigger set_modules_updated_at
  before update on public.modules
  for each row execute function private.set_updated_at();

-- ============================================================================
-- 4. LESSONS (belongs to a module; stores slides/interactive blocks in JSONB)
-- ============================================================================
create table if not exists public.lessons (
  id bigint generated always as identity primary key,
  module_id bigint not null references public.modules(id) on delete cascade,
  slug text not null,
  title text not null,
  description text,
  difficulty text not null default 'easy'
    constraint lessons_difficulty_check check (difficulty in ('easy', 'medium', 'hard')),
  experience integer not null default 0
    constraint lessons_experience_check check (experience >= 0),
  content_blocks jsonb not null default '[]'::jsonb
    constraint lessons_content_blocks_array_check check (jsonb_typeof(content_blocks) = 'array'),
  is_published boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lessons_module_slug_unique unique (module_id, slug)
);

-- Covers both module_id foreign-key lookups and ordered lesson queries
create index if not exists lessons_module_sort_idx
  on public.lessons (module_id, sort_order);

drop trigger if exists set_lessons_updated_at on public.lessons;
create trigger set_lessons_updated_at
  before update on public.lessons
  for each row execute function private.set_updated_at();

-- ============================================================================
-- 5. QUIZZES (belongs to a lesson; public prompts/options ONLY in `questions`)
-- ============================================================================
-- IMPORTANT: Never store correct answers inside `public.quizzes.questions`.
-- Enforced by `validate_public_quiz_questions` trigger; private answer keys
-- belong exclusively in `private.quiz_answer_keys`.
create table if not exists public.quizzes (
  id bigint generated always as identity primary key,
  lesson_id bigint not null references public.lessons(id) on delete cascade,
  title text not null,
  description text,
  questions jsonb not null default '[]'::jsonb
    constraint quizzes_questions_array_check check (jsonb_typeof(questions) = 'array'),
  passing_score integer not null default 70
    constraint quizzes_passing_score_check check (passing_score between 0 and 100),
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists quizzes_lesson_id_idx
  on public.quizzes (lesson_id);

drop trigger if exists set_quizzes_updated_at on public.quizzes;
create trigger set_quizzes_updated_at
  before update on public.quizzes
  for each row execute function private.set_updated_at();

drop trigger if exists validate_quizzes_public_questions on public.quizzes;
create trigger validate_quizzes_public_questions
  before insert or update on public.quizzes
  for each row execute function private.validate_public_quiz_questions();

-- Private answer keys stored in the non-exposed `private` schema.
-- `anon` and `authenticated` have zero privileges; `service_role` gets SELECT
-- only (minimum privilege needed for trusted server-side grading Edge Functions).
create table if not exists private.quiz_answer_keys (
  quiz_id bigint primary key references public.quizzes(id) on delete cascade,
  answers jsonb not null default '{}'::jsonb
    constraint quiz_answer_keys_answers_object_check check (jsonb_typeof(answers) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

revoke all on table private.quiz_answer_keys from public, anon, authenticated, service_role;
grant select on table private.quiz_answer_keys to service_role;

drop trigger if exists set_quiz_answer_keys_updated_at on private.quiz_answer_keys;
create trigger set_quiz_answer_keys_updated_at
  before update on private.quiz_answer_keys
  for each row execute function private.set_updated_at();

-- ============================================================================
-- 6. USER LESSON PROGRESS (tracks current slide + completion per user/lesson)
-- ============================================================================
create table if not exists public.user_lesson_progress (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  lesson_id bigint not null references public.lessons(id) on delete cascade,
  status text not null default 'in_progress'
    constraint user_lesson_progress_status_check check (status in ('not_started', 'in_progress', 'completed')),
  current_page integer not null default 0
    constraint user_lesson_progress_page_check check (current_page >= 0),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_lesson_progress_user_lesson_unique unique (user_id, lesson_id),
  constraint user_lesson_progress_completed_at_check check (
    (status = 'completed' and completed_at is not null)
    or (status <> 'completed' and completed_at is null)
  )
);

-- Note: unique (user_id, lesson_id) already indexes user_id lookups.
create index if not exists user_lesson_progress_lesson_id_idx
  on public.user_lesson_progress (lesson_id);

drop trigger if exists set_user_lesson_progress_updated_at on public.user_lesson_progress;
create trigger set_user_lesson_progress_updated_at
  before update on public.user_lesson_progress
  for each row execute function private.set_updated_at();

-- ============================================================================
-- 7. QUIZ ATTEMPTS (tracks each learner's graded quiz attempts)
-- ============================================================================
create table if not exists public.quiz_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  quiz_id bigint not null references public.quizzes(id) on delete cascade,
  score integer not null
    constraint quiz_attempts_score_check check (score between 0 and 100),
  passed boolean not null default false,
  answers jsonb not null default '{}'::jsonb
    constraint quiz_attempts_answers_object_check check (jsonb_typeof(answers) = 'object'),
  completed_at timestamptz not null default now()
);

create index if not exists quiz_attempts_quiz_id_idx
  on public.quiz_attempts (quiz_id);

-- Covers both user_id foreign-key lookups and per-user quiz attempt history
create index if not exists quiz_attempts_user_quiz_completed_idx
  on public.quiz_attempts (user_id, quiz_id, completed_at desc);

-- ============================================================================
-- 8. DEFAULT-DENY RLS ACTIVATION (prevents unprotected tables if Migration 2 fails)
-- ============================================================================
alter table public.profiles enable row level security;
alter table public.courses enable row level security;
alter table public.modules enable row level security;
alter table public.lessons enable row level security;
alter table public.quizzes enable row level security;
alter table public.user_lesson_progress enable row level security;
alter table public.quiz_attempts enable row level security;
alter table private.quiz_answer_keys enable row level security;
