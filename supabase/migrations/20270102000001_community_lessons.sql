-- Migration: 20270102000001_community_lessons.sql
-- Purpose: Phase 2A — Add `public.community_lessons` with moderation state machine,
-- per-user concurrency-safe quotas, JSONB validation/size limits, and author display-name privacy.
-- (public.official_lesson_progress is intentionally deferred to Phase 2B.)

-- ============================================================================
-- 1. COMMUNITY LESSONS TABLE
-- ============================================================================
create table if not exists public.community_lessons (
  id bigint generated always as identity primary key,
  author_id uuid not null references public.profiles(id) on delete cascade,
  author_display_name text not null default 'Community Author',
  title text not null
    constraint community_lessons_title_length_check check (length(trim(title)) between 3 and 120),
  description text not null default ''
    constraint community_lessons_description_length_check check (length(description) <= 500),
  category text not null default 'general'
    constraint community_lessons_category_check check (
      category in ('digital-safety', 'media-literacy', 'coding-basics', 'privacy', 'general')
    ),
  difficulty text not null default 'easy'
    constraint community_lessons_difficulty_check check (difficulty in ('easy', 'medium', 'hard')),
  learning_objectives jsonb not null default '[]'::jsonb
    constraint community_lessons_objectives_check check (
      jsonb_typeof(learning_objectives) = 'array'
      and jsonb_array_length(learning_objectives) <= 10
      and octet_length(learning_objectives::text) <= 4096
    ),
  content_blocks jsonb not null default '[]'::jsonb
    constraint community_lessons_content_blocks_check check (
      jsonb_typeof(content_blocks) = 'array'
      and jsonb_array_length(content_blocks) <= 30
      and octet_length(content_blocks::text) <= 65536
    ),
  status text not null default 'draft'
    constraint community_lessons_status_check check (
      status in ('draft', 'pending_review', 'published', 'rejected', 'archived')
    ),
  review_notes text
    constraint community_lessons_review_notes_length_check check (
      review_notes is null or length(review_notes) <= 1000
    ),
  submitted_at timestamptz,
  published_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint community_lessons_published_at_check check (
    status <> 'published' or published_at is not null
  ),
  constraint community_lessons_submitted_at_check check (
    status <> 'pending_review' or submitted_at is not null
  )
);

create index if not exists community_lessons_status_published_idx
  on public.community_lessons (status, published_at desc);

create index if not exists community_lessons_author_updated_idx
  on public.community_lessons (author_id, updated_at desc);

create index if not exists community_lessons_category_status_idx
  on public.community_lessons (category, status);

create index if not exists community_lessons_reviewed_by_idx
  on public.community_lessons (reviewed_by)
  where reviewed_by is not null;

-- Default-deny RLS immediately on table creation
alter table public.community_lessons enable row level security;

-- ============================================================================
-- 2. TRIGGER FUNCTIONS (in non-exposed `private` schema)
-- ============================================================================

-- Populates `author_display_name` on INSERT from `public.profiles` without exposing
-- other users' profiles. Because this is a RETURNS trigger function with REVOKE ALL,
-- authenticated users cannot call it directly with arbitrary UUIDs.
create or replace function private.set_community_lesson_author_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  lookup_id uuid;
  found_name text;
begin
  if (select auth.uid()) is null
     and current_user in ('postgres', 'supabase_admin', 'service_role') then
    lookup_id := new.author_id;
  else
    lookup_id := (select auth.uid());
  end if;

  select p.display_name
    into found_name
  from public.profiles p
  where p.id = lookup_id;

  new.author_display_name := coalesce(nullif(trim(found_name), ''), 'Community Author');
  return new;
end;
$$;

revoke all on function private.set_community_lesson_author_name() from public, anon, authenticated;

-- Enforces slide structure, moderation state machine, column immutability,
-- and concurrency-safe per-user quotas (max 10 active editable, max 3 pending_review).
create or replace function private.guard_community_lesson_mutation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  is_privileged boolean;
  is_admin_user boolean;
  slide jsonb;
  active_editable_count integer;
  pending_count integer;
begin
  -- Validate slide structure on every INSERT/UPDATE
  for slide in select value from pg_catalog.jsonb_array_elements(new.content_blocks)
  loop
    if pg_catalog.jsonb_typeof(slide) is distinct from 'object' then
      raise exception 'Each slide in content_blocks must be a JSON object.';
    end if;
    if pg_catalog.jsonb_typeof(slide -> 'title') is distinct from 'string'
       or length(trim(slide ->> 'title')) = 0 then
      raise exception 'Each slide in content_blocks must include a non-empty string "title".';
    end if;
    if pg_catalog.jsonb_typeof(slide -> 'content') is distinct from 'string' then
      raise exception 'Each slide in content_blocks must include a string "content".';
    end if;
  end loop;

  is_privileged := (
    (select auth.uid()) is null
    and current_user in ('postgres', 'supabase_admin', 'service_role')
  );

  if is_privileged then
    if new.status = 'pending_review' then
      if pg_catalog.jsonb_array_length(new.content_blocks) < 1 then
        raise exception 'Cannot submit an empty lesson for review.';
      end if;
      new.submitted_at := coalesce(new.submitted_at, now());
    elsif new.status = 'published' then
      if pg_catalog.jsonb_array_length(new.content_blocks) < 1 then
        raise exception 'Cannot publish a lesson with no slides.';
      end if;
      new.published_at := coalesce(new.published_at, now());
    elsif new.status = 'draft' and tg_op = 'UPDATE' then
      new.published_at := null;
      new.submitted_at := null;
    end if;
    return new;
  end if;

  is_admin_user := (select private.is_admin());

  -- ==========================================================================
  -- ADMIN RULES (authenticated with role = 'admin')
  -- ==========================================================================
  if is_admin_user then
    if tg_op = 'UPDATE' then
      if new.author_id is distinct from old.author_id then
        raise exception 'Permission denied: author_id cannot be changed.';
      end if;
      if new.author_display_name is distinct from old.author_display_name then
        raise exception 'Permission denied: author_display_name cannot be modified directly.';
      end if;
      if new.created_at is distinct from old.created_at then
        raise exception 'Permission denied: created_at is immutable.';
      end if;

      if new.status is distinct from old.status then
        -- Enforce explicit admin moderation transitions (cannot bypass pending_review)
        if old.status = 'pending_review' and new.status = 'published' then
          if new.content_blocks is distinct from old.content_blocks
             or new.title is distinct from old.title
             or new.description is distinct from old.description then
            raise exception 'Moderation rule: approve the submitted content without modifying it during approval.';
          end if;
          if pg_catalog.jsonb_array_length(new.content_blocks) < 1 then
            raise exception 'Cannot publish a lesson with no slides.';
          end if;
          new.published_at := now();
          new.reviewed_by := (select auth.uid());

        elsif old.status = 'pending_review' and new.status = 'rejected' then
          if new.review_notes is null or length(trim(new.review_notes)) = 0 then
            raise exception 'Moderation rule: review_notes is required when rejecting a submission.';
          end if;
          new.published_at := null;
          new.reviewed_by := (select auth.uid());

        elsif old.status = 'published' and new.status = 'archived' then
          new.published_at := old.published_at;
          new.reviewed_by := (select auth.uid());

        elsif old.status = 'published' and new.status = 'draft' then
          new.published_at := null;
          new.submitted_at := null;
          new.reviewed_by := (select auth.uid());

        elsif old.status = 'archived' and new.status = 'published' then
          if pg_catalog.jsonb_array_length(new.content_blocks) < 1 then
            raise exception 'Cannot publish a lesson with no slides.';
          end if;
          new.published_at := coalesce(old.published_at, now());
          new.reviewed_by := (select auth.uid());

        elsif old.status = 'archived' and new.status = 'draft' then
          new.published_at := null;
          new.submitted_at := null;
          new.reviewed_by := (select auth.uid());

        elsif old.status in ('draft', 'rejected') and new.status = 'pending_review'
              and old.author_id = (select auth.uid()) then
          if pg_catalog.jsonb_array_length(new.content_blocks) < 1 then
            raise exception 'Cannot submit an empty lesson for review.';
          end if;
          new.submitted_at := now();

        elsif old.status = 'pending_review' and new.status = 'draft'
              and old.author_id = (select auth.uid()) then
          new.submitted_at := null;

        else
          raise exception 'Invalid moderation state transition from "%" to "%".', old.status, new.status;
        end if;
      end if;
    else
      -- Admin INSERT (still starts cleanly as draft unless submitting own draft later)
      if new.status <> 'draft' then
        raise exception 'New community lessons must start in "draft" status.';
      end if;
      new.published_at := null;
      new.submitted_at := null;
      new.reviewed_by := null;
      new.review_notes := null;
    end if;

    return new;
  end if;

  -- ==========================================================================
  -- LEARNER / AUTHOR RULES (authenticated non-admin)
  -- ==========================================================================
  -- Serialize concurrent quota checks for this author only
  perform pg_catalog.pg_advisory_xact_lock(2001, pg_catalog.hashtext(new.author_id::text));

  if tg_op = 'INSERT' then
    if new.status <> 'draft' then
      raise exception 'Permission denied: new community lessons must start as draft.';
    end if;
    if new.published_at is not null or new.submitted_at is not null
       or new.reviewed_by is not null or new.review_notes is not null then
      raise exception 'Permission denied: moderation fields cannot be set on draft creation.';
    end if;

    select count(*)
      into active_editable_count
    from public.community_lessons
    where author_id = new.author_id
      and status in ('draft', 'rejected');

    if active_editable_count >= 10 then
      raise exception 'Quota exceeded: you may have at most 10 active draft/rejected lessons.';
    end if;

    return new;
  end if;

  -- TG_OP = 'UPDATE' for non-admin author
  if new.author_id is distinct from old.author_id then
    raise exception 'Permission denied: author_id cannot be changed.';
  end if;
  if new.author_display_name is distinct from old.author_display_name then
    raise exception 'Permission denied: author_display_name cannot be changed.';
  end if;
  if new.published_at is distinct from old.published_at
     or new.reviewed_by is distinct from old.reviewed_by
     or new.review_notes is distinct from old.review_notes
     or new.created_at is distinct from old.created_at then
    raise exception 'Permission denied: moderation and audit fields are read-only.';
  end if;

  if old.status in ('published', 'archived') then
    raise exception 'Permission denied: published or archived lessons cannot be edited by authors.';
  end if;

  if new.status not in ('draft', 'pending_review') then
    raise exception 'Permission denied: only administrators can set status to "%".', new.status;
  end if;

  -- While pending_review, authors can ONLY withdraw back to draft (no content edits while under review)
  if old.status = 'pending_review' then
    if new.status <> 'draft' then
      raise exception 'Permission denied: lessons under review cannot be edited. Withdraw to draft first.';
    end if;
    if new.title is distinct from old.title
       or new.description is distinct from old.description
       or new.category is distinct from old.category
       or new.difficulty is distinct from old.difficulty
       or new.learning_objectives is distinct from old.learning_objectives
       or new.content_blocks is distinct from old.content_blocks then
      raise exception 'Permission denied: withdraw to draft before editing lesson content.';
    end if;

    -- Withdrawing into draft counts toward the 10 active editable quota
    select count(*)
      into active_editable_count
    from public.community_lessons
    where author_id = new.author_id
      and status in ('draft', 'rejected')
      and id <> new.id;

    if active_editable_count >= 10 then
      raise exception 'Quota exceeded: you may have at most 10 active draft/rejected lessons.';
    end if;

    new.submitted_at := null;
    return new;
  end if;

  -- old.status is 'draft' or 'rejected'
  if new.status = 'pending_review' then
    if pg_catalog.jsonb_array_length(new.content_blocks) < 1 then
      raise exception 'Cannot submit a lesson for review without at least 1 slide.';
    end if;

    select count(*)
      into pending_count
    from public.community_lessons
    where author_id = new.author_id
      and status = 'pending_review'
      and id <> new.id;

    if pending_count >= 3 then
      raise exception 'Quota exceeded: you may have at most 3 lessons pending review at once.';
    end if;

    new.submitted_at := now();
  else
    -- Staying in or returning to draft from rejected (does not double-count self)
    new.submitted_at := null;
  end if;

  return new;
end;
$$;

revoke all on function private.guard_community_lesson_mutation() from public;
grant execute on function private.guard_community_lesson_mutation() to authenticated, service_role;

-- ============================================================================
-- 3. ATTACH TRIGGERS (ordered deterministically via 01_/02_/03_ prefixes)
-- ============================================================================
drop trigger if exists "01_set_community_lesson_author_name" on public.community_lessons;
create trigger "01_set_community_lesson_author_name"
  before insert on public.community_lessons
  for each row execute function private.set_community_lesson_author_name();

drop trigger if exists "02_guard_community_lesson_mutation" on public.community_lessons;
create trigger "02_guard_community_lesson_mutation"
  before insert or update on public.community_lessons
  for each row execute function private.guard_community_lesson_mutation();

drop trigger if exists "03_set_community_lessons_updated_at" on public.community_lessons;
create trigger "03_set_community_lessons_updated_at"
  before update on public.community_lessons
  for each row execute function private.set_updated_at();

-- ============================================================================
-- 4. RLS POLICIES — PUBLIC.COMMUNITY_LESSONS (consolidated, zero duplicates)
-- ============================================================================
drop policy if exists "Guests can view published community lessons" on public.community_lessons;
create policy "Guests can view published community lessons"
  on public.community_lessons
  for select
  to anon
  using (status = 'published');

drop policy if exists "Authenticated can view published, own, or admin lessons" on public.community_lessons;
create policy "Authenticated can view published, own, or admin lessons"
  on public.community_lessons
  for select
  to authenticated
  using (
    status = 'published'
    or (select auth.uid()) = author_id
    or (select private.is_admin())
  );

drop policy if exists "Authenticated users can create own community lesson drafts" on public.community_lessons;
create policy "Authenticated users can create own community lesson drafts"
  on public.community_lessons
  for insert
  to authenticated
  with check (
    (select auth.uid()) = author_id
    and status = 'draft'
    and published_at is null
    and submitted_at is null
    and reviewed_by is null
    and review_notes is null
  );

drop policy if exists "Authors update editable lessons and admins moderate" on public.community_lessons;
create policy "Authors update editable lessons and admins moderate"
  on public.community_lessons
  for update
  to authenticated
  using (
    (select private.is_admin())
    or (
      (select auth.uid()) = author_id
      and status in ('draft', 'rejected', 'pending_review')
    )
  )
  with check (
    (select private.is_admin())
    or (
      (select auth.uid()) = author_id
      and status in ('draft', 'pending_review')
    )
  );

drop policy if exists "Authors delete draft or rejected lessons and admins delete any" on public.community_lessons;
create policy "Authors delete draft or rejected lessons and admins delete any"
  on public.community_lessons
  for delete
  to authenticated
  using (
    (select private.is_admin())
    or (
      (select auth.uid()) = author_id
      and status in ('draft', 'rejected')
    )
  );
