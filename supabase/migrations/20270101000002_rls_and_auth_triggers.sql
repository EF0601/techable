-- Migration: 20270101000002_rls_and_auth_triggers.sql
-- Purpose:
--   1. Link auth.users signups to public.profiles automatically.
--   2. Protect public.profiles.role and public.profiles.total_xp from learner self-modification.
--   3. Enable Row Level Security (RLS) on all public tables (and defense-in-depth on private.quiz_answer_keys).
--   4. Define consolidated, least-privilege RLS policies for guests, learners, and admins.

-- ============================================================================
-- 1. INTERNAL SECURITY HELPER FUNCTIONS (in non-exposed `private` schema)
-- ============================================================================

-- Checks whether the currently authenticated user has role = 'admin' in profiles.
-- Uses SECURITY DEFINER only to avoid RLS recursion when policies on `profiles`
-- or content tables check admin status. Always binds to auth.uid().
create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and role = 'admin'
  );
$$;

revoke all on function private.is_admin() from public;
grant execute on function private.is_admin() to authenticated;

-- Automatically creates a profile row whenever a new user signs up via Supabase Auth.
-- Role is ALWAYS forced to 'learner'; user_metadata is never trusted for permissions.
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name, role)
  values (
    new.id,
    nullif(
      trim(
        coalesce(
          new.raw_user_meta_data ->> 'display_name',
          new.raw_user_meta_data ->> 'full_name',
          new.raw_user_meta_data ->> 'name',
          ''
        )
      ),
      ''
    ),
    'learner'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function private.handle_new_user() from public;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Protects sensitive profile columns (`role` and `total_xp`) from modification
-- by ordinary learners.
--
-- IMPORTANT: This trigger intentionally runs as SECURITY INVOKER (the default),
-- NOT SECURITY DEFINER, so `current_user` reflects the actual executing role:
--   - Browser API calls with a user JWT run as `authenticated` (with auth.uid() set).
--   - Trusted backend / Edge Functions using the secret key run as `service_role`.
--   - Direct Supabase SQL Editor / migrations run as `postgres` or `supabase_admin`.
create or replace function private.protect_profile_sensitive_fields()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- Allow trusted server-side / SQL Editor operations (no user JWT, privileged DB role)
  if (select auth.uid()) is null
     and current_user in ('postgres', 'supabase_admin', 'service_role') then
    return new;
  end if;

  -- Allow authenticated administrators
  if (select private.is_admin()) then
    return new;
  end if;

  -- Block ordinary learners from escalating their role
  if new.role is distinct from old.role then
    raise exception 'Permission denied: only administrators can change user roles.';
  end if;

  -- Block ordinary learners from modifying their own XP directly
  if new.total_xp is distinct from old.total_xp then
    raise exception 'Permission denied: total_xp cannot be modified directly.';
  end if;

  return new;
end;
$$;

revoke all on function private.protect_profile_sensitive_fields() from public;
grant execute on function private.protect_profile_sensitive_fields() to authenticated, service_role;

drop trigger if exists prevent_profiles_role_escalation on public.profiles;
drop trigger if exists protect_profiles_sensitive_fields on public.profiles;
create trigger protect_profiles_sensitive_fields
  before update on public.profiles
  for each row execute function private.protect_profile_sensitive_fields();

-- Clean up old trigger function name if it ever existed in a prior local run
drop function if exists private.prevent_role_escalation();

-- ============================================================================
-- 2. ENABLE ROW LEVEL SECURITY ON ALL TABLES
-- ============================================================================
alter table public.profiles enable row level security;
alter table public.courses enable row level security;
alter table public.modules enable row level security;
alter table public.lessons enable row level security;
alter table public.quizzes enable row level security;
alter table public.user_lesson_progress enable row level security;
alter table public.quiz_attempts enable row level security;

-- Defense in depth on private answer keys (no policies for anon/authenticated;
-- service_role has BYPASSRLS + explicit SELECT grant for server-side grading)
alter table private.quiz_answer_keys enable row level security;

-- ============================================================================
-- 3. PROFILES POLICIES
-- ============================================================================

drop policy if exists "Users can view their own profile" on public.profiles;
drop policy if exists "Admins can view all profiles" on public.profiles;
drop policy if exists "Users can view own profile and admins can view all" on public.profiles;
create policy "Users can view own profile and admins can view all"
  on public.profiles
  for select
  to authenticated
  using ((select auth.uid()) = id or (select private.is_admin()));

drop policy if exists "Users can update their own profile" on public.profiles;
drop policy if exists "Admins can update any profile" on public.profiles;
drop policy if exists "Users can update own profile and admins can update any" on public.profiles;
create policy "Users can update own profile and admins can update any"
  on public.profiles
  for update
  to authenticated
  using ((select auth.uid()) = id or (select private.is_admin()))
  with check ((select auth.uid()) = id or (select private.is_admin()));

-- ============================================================================
-- 4. COURSES POLICIES
-- ============================================================================

drop policy if exists "Published courses are publicly readable" on public.courses;
drop policy if exists "Admins can view all courses" on public.courses;
drop policy if exists "Guests can view published courses" on public.courses;
drop policy if exists "Authenticated users can view published courses and admins can view all" on public.courses;

create policy "Guests can view published courses"
  on public.courses
  for select
  to anon
  using (is_published = true);

create policy "Authenticated users can view published courses and admins can view all"
  on public.courses
  for select
  to authenticated
  using (is_published = true or (select private.is_admin()));

drop policy if exists "Admins can insert courses" on public.courses;
create policy "Admins can insert courses"
  on public.courses
  for insert
  to authenticated
  with check ((select private.is_admin()));

drop policy if exists "Admins can update courses" on public.courses;
create policy "Admins can update courses"
  on public.courses
  for update
  to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

drop policy if exists "Admins can delete courses" on public.courses;
create policy "Admins can delete courses"
  on public.courses
  for delete
  to authenticated
  using ((select private.is_admin()));

-- ============================================================================
-- 5. MODULES POLICIES
-- ============================================================================

drop policy if exists "Published modules are publicly readable" on public.modules;
drop policy if exists "Admins can view all modules" on public.modules;
drop policy if exists "Guests can view published modules" on public.modules;
drop policy if exists "Authenticated users can view published modules and admins can view all" on public.modules;

create policy "Guests can view published modules"
  on public.modules
  for select
  to anon
  using (
    is_published = true
    and exists (
      select 1
      from public.courses c
      where c.id = modules.course_id
        and c.is_published = true
    )
  );

create policy "Authenticated users can view published modules and admins can view all"
  on public.modules
  for select
  to authenticated
  using (
    (select private.is_admin())
    or (
      is_published = true
      and exists (
        select 1
        from public.courses c
        where c.id = modules.course_id
          and c.is_published = true
      )
    )
  );

drop policy if exists "Admins can insert modules" on public.modules;
create policy "Admins can insert modules"
  on public.modules
  for insert
  to authenticated
  with check ((select private.is_admin()));

drop policy if exists "Admins can update modules" on public.modules;
create policy "Admins can update modules"
  on public.modules
  for update
  to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

drop policy if exists "Admins can delete modules" on public.modules;
create policy "Admins can delete modules"
  on public.modules
  for delete
  to authenticated
  using ((select private.is_admin()));

-- ============================================================================
-- 6. LESSONS POLICIES
-- ============================================================================

drop policy if exists "Published lessons are publicly readable" on public.lessons;
drop policy if exists "Admins can view all lessons" on public.lessons;
drop policy if exists "Guests can view published lessons" on public.lessons;
drop policy if exists "Authenticated users can view published lessons and admins can view all" on public.lessons;

create policy "Guests can view published lessons"
  on public.lessons
  for select
  to anon
  using (
    is_published = true
    and exists (
      select 1
      from public.modules m
      join public.courses c on c.id = m.course_id
      where m.id = lessons.module_id
        and m.is_published = true
        and c.is_published = true
    )
  );

create policy "Authenticated users can view published lessons and admins can view all"
  on public.lessons
  for select
  to authenticated
  using (
    (select private.is_admin())
    or (
      is_published = true
      and exists (
        select 1
        from public.modules m
        join public.courses c on c.id = m.course_id
        where m.id = lessons.module_id
          and m.is_published = true
          and c.is_published = true
      )
    )
  );

drop policy if exists "Admins can insert lessons" on public.lessons;
create policy "Admins can insert lessons"
  on public.lessons
  for insert
  to authenticated
  with check ((select private.is_admin()));

drop policy if exists "Admins can update lessons" on public.lessons;
create policy "Admins can update lessons"
  on public.lessons
  for update
  to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

drop policy if exists "Admins can delete lessons" on public.lessons;
create policy "Admins can delete lessons"
  on public.lessons
  for delete
  to authenticated
  using ((select private.is_admin()));

-- ============================================================================
-- 7. QUIZZES POLICIES
-- ============================================================================

drop policy if exists "Published quizzes are publicly readable" on public.quizzes;
drop policy if exists "Admins can view all quizzes" on public.quizzes;
drop policy if exists "Guests can view published quizzes" on public.quizzes;
drop policy if exists "Authenticated users can view published quizzes and admins can view all" on public.quizzes;

create policy "Guests can view published quizzes"
  on public.quizzes
  for select
  to anon
  using (
    is_published = true
    and exists (
      select 1
      from public.lessons l
      join public.modules m on m.id = l.module_id
      join public.courses c on c.id = m.course_id
      where l.id = quizzes.lesson_id
        and l.is_published = true
        and m.is_published = true
        and c.is_published = true
    )
  );

create policy "Authenticated users can view published quizzes and admins can view all"
  on public.quizzes
  for select
  to authenticated
  using (
    (select private.is_admin())
    or (
      is_published = true
      and exists (
        select 1
        from public.lessons l
        join public.modules m on m.id = l.module_id
        join public.courses c on c.id = m.course_id
        where l.id = quizzes.lesson_id
          and l.is_published = true
          and m.is_published = true
          and c.is_published = true
      )
    )
  );

drop policy if exists "Admins can insert quizzes" on public.quizzes;
create policy "Admins can insert quizzes"
  on public.quizzes
  for insert
  to authenticated
  with check ((select private.is_admin()));

drop policy if exists "Admins can update quizzes" on public.quizzes;
create policy "Admins can update quizzes"
  on public.quizzes
  for update
  to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

drop policy if exists "Admins can delete quizzes" on public.quizzes;
create policy "Admins can delete quizzes"
  on public.quizzes
  for delete
  to authenticated
  using ((select private.is_admin()));

-- ============================================================================
-- 8. USER LESSON PROGRESS POLICIES
-- ============================================================================

drop policy if exists "Users can view their own lesson progress" on public.user_lesson_progress;
drop policy if exists "Admins can view all lesson progress" on public.user_lesson_progress;
drop policy if exists "Users can view own lesson progress and admins can view all" on public.user_lesson_progress;
create policy "Users can view own lesson progress and admins can view all"
  on public.user_lesson_progress
  for select
  to authenticated
  using ((select auth.uid()) = user_id or (select private.is_admin()));

drop policy if exists "Users can insert their own lesson progress" on public.user_lesson_progress;
create policy "Users can insert their own lesson progress"
  on public.user_lesson_progress
  for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.lessons l
      join public.modules m on m.id = l.module_id
      join public.courses c on c.id = m.course_id
      where l.id = lesson_id
        and l.is_published = true
        and m.is_published = true
        and c.is_published = true
    )
  );

-- Users can only update their own progress while the associated lesson, module,
-- and course remain published. Existing progress rows are preserved (never
-- deleted automatically) if content is unpublished. Admins retain full update access.
drop policy if exists "Users can update their own lesson progress" on public.user_lesson_progress;
drop policy if exists "Users can update own published lesson progress and admins can update any" on public.user_lesson_progress;
create policy "Users can update own published lesson progress and admins can update any"
  on public.user_lesson_progress
  for update
  to authenticated
  using (
    (select private.is_admin())
    or (
      (select auth.uid()) = user_id
      and exists (
        select 1
        from public.lessons l
        join public.modules m on m.id = l.module_id
        join public.courses c on c.id = m.course_id
        where l.id = user_lesson_progress.lesson_id
          and l.is_published = true
          and m.is_published = true
          and c.is_published = true
      )
    )
  )
  with check (
    (select private.is_admin())
    or (
      (select auth.uid()) = user_id
      and exists (
        select 1
        from public.lessons l
        join public.modules m on m.id = l.module_id
        join public.courses c on c.id = m.course_id
        where l.id = user_lesson_progress.lesson_id
          and l.is_published = true
          and m.is_published = true
          and c.is_published = true
      )
    )
  );

drop policy if exists "Users can delete their own lesson progress" on public.user_lesson_progress;
create policy "Users can delete their own lesson progress"
  on public.user_lesson_progress
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- ============================================================================
-- 9. QUIZ ATTEMPTS POLICIES
-- ============================================================================
-- NOTE: Learners intentionally have NO direct INSERT, UPDATE, or DELETE policy
-- on `public.quiz_attempts`. Quiz grading and attempt creation must be handled
-- by trusted server-side logic (e.g., a future Postgres RPC or Edge Function)
-- that compares submitted answers against `private.quiz_answer_keys`.

drop policy if exists "Users can view their own quiz attempts" on public.quiz_attempts;
drop policy if exists "Admins can view all quiz attempts" on public.quiz_attempts;
drop policy if exists "Users can view own quiz attempts and admins can view all" on public.quiz_attempts;
create policy "Users can view own quiz attempts and admins can view all"
  on public.quiz_attempts
  for select
  to authenticated
  using ((select auth.uid()) = user_id or (select private.is_admin()));
