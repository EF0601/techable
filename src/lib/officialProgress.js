"use strict";

// Isolated progress storage abstraction for official GitHub-hosted lessons.
//
// IMPORTANT: Official GitHub lessons do NOT have rows in `public.lessons`, so they
// must NEVER write to `public.user_lesson_progress` (which has an FK to `public.lessons(id)`).
// This temporary localStorage adapter keeps official progress cleanly separated so it can
// later be swapped for a dedicated Supabase `public.official_lesson_progress` table
// without changing lesson UI code.

const STORAGE_KEY = "techable_official_progress_v1";

function readStore() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(store) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

export function getOfficialProgress(slug) {
  if (typeof slug !== "string" || !slug.trim()) return null;
  const store = readStore();
  return store[slug.trim()] ?? null;
}

export function saveOfficialProgress({
  slug,
  currentPage = 0,
  status = "in_progress",
  completedAt = null,
}) {
  if (typeof slug !== "string" || !slug.trim()) {
    return { saved: false, data: null };
  }

  const cleanSlug = slug.trim();
  const store = readStore();
  const normalizedPage = Math.max(0, Number.parseInt(currentPage, 10) || 0);
  const resolvedCompletedAt =
    status === "completed" ? completedAt || new Date().toISOString() : null;

  const record = {
    lesson_slug: cleanSlug,
    current_page: normalizedPage,
    status,
    completed_at: resolvedCompletedAt,
    updated_at: new Date().toISOString(),
  };

  store[cleanSlug] = record;
  const saved = writeStore(store);
  return { saved, data: record };
}
