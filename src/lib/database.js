// Data-access layer for Techable (separated from DOM/UI logic).
// All functions reuse the single shared Supabase client from supabaseClient.js
// and return consistent `{ data, error }` objects with clear error messages.

import { getSupabaseClient } from "./supabaseClient.js";
import { isSupabaseConfigured } from "./supabaseConfig.js";
import { getCurrentUser } from "./auth.js";

const DEFAULT_COURSES_LIMIT = 50;
const DEFAULT_MODULES_LIMIT = 100;
const DEFAULT_LESSONS_LIMIT = 100;
const DEFAULT_PROGRESS_LIMIT = 200;

/**
 * Converts Supabase/PostgreSQL errors into clear, safe messages for the UI.
 */
function formatDatabaseError(error, fallbackMessage) {
  if (!error) return null;

  // PostgREST "no rows returned" for .single()
  if (error.code === "PGRST116") {
    return "The requested item was not found or is not published.";
  }

  // Relation does not exist (e.g., migrations not applied yet)
  if (error.code === "42P01" || error.code === "PGRST205") {
    return "Database tables are not set up yet. Please apply the Supabase migrations first.";
  }

  // RLS / permission denied
  if (error.code === "42501") {
    return "You do not have permission to access or modify this data.";
  }

  return error.message || fallbackMessage;
}

function getClientOrError() {
  if (!isSupabaseConfigured()) {
    return {
      supabase: null,
      error:
        "Supabase is not configured. Copy .env.example to .env and run `npm run env:generate`.",
    };
  }

  try {
    return { supabase: getSupabaseClient(), error: null };
  } catch (err) {
    return {
      supabase: null,
      error: err?.message || "Failed to initialize the Supabase client.",
    };
  }
}

/**
 * Retrieve all published courses ordered by sort_order.
 */
export async function getPublishedCourses() {
  const { supabase, error: configError } = getClientOrError();
  if (configError) return { data: [], error: configError };

  const { data, error } = await supabase
    .from("courses")
    .select("id, slug, title, description, difficulty, sort_order")
    .eq("is_published", true)
    .order("sort_order", { ascending: true })
    .limit(DEFAULT_COURSES_LIMIT);

  if (error) {
    return {
      data: [],
      error: formatDatabaseError(error, "Unable to load courses."),
    };
  }

  return { data: data ?? [], error: null };
}

/**
 * Retrieve published modules for a given course ID, ordered by sort_order.
 */
export async function getModulesByCourse(courseId) {
  if (courseId == null || courseId === "") {
    return { data: [], error: "A valid course ID is required to load modules." };
  }

  const { supabase, error: configError } = getClientOrError();
  if (configError) return { data: [], error: configError };

  const { data, error } = await supabase
    .from("modules")
    .select("id, course_id, slug, title, description, sort_order")
    .eq("course_id", courseId)
    .eq("is_published", true)
    .order("sort_order", { ascending: true })
    .limit(DEFAULT_MODULES_LIMIT);

  if (error) {
    return {
      data: [],
      error: formatDatabaseError(error, "Unable to load modules."),
    };
  }

  return { data: data ?? [], error: null };
}

/**
 * Retrieve published lessons for a given module ID, ordered by sort_order.
 */
export async function getLessonsByModule(moduleId) {
  if (moduleId == null || moduleId === "") {
    return { data: [], error: "A valid module ID is required to load lessons." };
  }

  const { supabase, error: configError } = getClientOrError();
  if (configError) return { data: [], error: configError };

  const { data, error } = await supabase
    .from("lessons")
    .select(
      "id, module_id, slug, title, description, difficulty, experience, content_blocks, sort_order"
    )
    .eq("module_id", moduleId)
    .eq("is_published", true)
    .order("sort_order", { ascending: true })
    .limit(DEFAULT_LESSONS_LIMIT);

  if (error) {
    return {
      data: [],
      error: formatDatabaseError(error, "Unable to load lessons."),
    };
  }

  return { data: data ?? [], error: null };
}

/**
 * Retrieve a single published lesson by numeric ID or slug (optionally scoped by moduleId).
 * Because `slug` is unique per module (`unique (module_id, slug)`), slug-only lookups
 * limit to 1 deterministic row so multiple modules sharing a slug do not trigger PGRST116.
 * If neither is provided, returns the first published lesson available.
 */
export async function getLesson({ lessonId = null, slug = null, moduleId = null } = {}) {
  const { supabase, error: configError } = getClientOrError();
  if (configError) return { data: null, error: configError };

  let query = supabase
    .from("lessons")
    .select(
      "id, module_id, slug, title, description, difficulty, experience, content_blocks, sort_order"
    )
    .eq("is_published", true);

  if (lessonId != null && lessonId !== "") {
    query = query.eq("id", lessonId).maybeSingle();
  } else if (slug) {
    if (moduleId != null && moduleId !== "") {
      query = query.eq("module_id", moduleId);
    }
    query = query
      .eq("slug", slug)
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle();
  } else {
    query = query.order("sort_order", { ascending: true }).limit(1).maybeSingle();
  }

  const { data, error } = await query;

  if (error) {
    return {
      data: null,
      error: formatDatabaseError(error, "Unable to load the requested lesson."),
    };
  }

  if (!data) {
    return {
      data: null,
      error: "No matching published lesson was found.",
    };
  }

  return { data, error: null };
}

/**
 * Retrieve public quiz questions for a given lesson ID.
 * Only reads public display fields from `public.quizzes` (never answer keys).
 */
export async function getQuizQuestionsByLesson(lessonId) {
  if (lessonId == null || lessonId === "") {
    return { data: [], error: "A valid lesson ID is required to load quizzes." };
  }

  const { supabase, error: configError } = getClientOrError();
  if (configError) return { data: [], error: configError };

  const { data, error } = await supabase
    .from("quizzes")
    .select("id, lesson_id, title, description, questions, passing_score")
    .eq("lesson_id", lessonId)
    .eq("is_published", true);

  if (error) {
    return {
      data: [],
      error: formatDatabaseError(error, "Unable to load quiz questions."),
    };
  }

  return { data: data ?? [], error: null };
}

/**
 * Retrieve the signed-in user's lesson progress.
 * Handles unauthenticated users gracefully without throwing errors.
 * Pass `lessonId` to fetch progress for one lesson, or omit to fetch all.
 */
export async function getUserProgress(lessonId = null) {
  const { supabase, error: configError } = getClientOrError();
  if (configError) {
    return { data: null, error: configError, authenticated: false };
  }

  const { user, error: authError } = await getCurrentUser();
  if (authError || !user) {
    return {
      data: lessonId != null ? null : [],
      error: null,
      authenticated: false,
    };
  }

  let query = supabase
    .from("user_lesson_progress")
    .select("id, lesson_id, status, current_page, completed_at, updated_at")
    .eq("user_id", user.id);

  if (lessonId != null && lessonId !== "") {
    query = query.eq("lesson_id", lessonId).maybeSingle();
  } else {
    query = query
      .order("updated_at", { ascending: false })
      .limit(DEFAULT_PROGRESS_LIMIT);
  }

  const { data, error } = await query;

  if (error) {
    return {
      data: lessonId != null ? null : [],
      error: formatDatabaseError(error, "Unable to load your learning progress."),
      authenticated: true,
    };
  }

  return {
    data: data ?? (lessonId != null ? null : []),
    error: null,
    authenticated: true,
  };
}

/**
 * Save or update the signed-in user's progress for a published lesson.
 * Silently no-ops with `{ saved: false, authenticated: false }` for guests.
 */
export async function saveUserProgress({
  lessonId,
  currentPage = 0,
  status = "in_progress",
  completedAt = null,
}) {
  if (lessonId == null || lessonId === "") {
    return {
      saved: false,
      authenticated: false,
      error: "A valid lesson ID is required to save progress.",
    };
  }

  const { supabase, error: configError } = getClientOrError();
  if (configError) {
    return { saved: false, authenticated: false, error: configError };
  }

  const { user, error: authError } = await getCurrentUser();
  if (authError || !user) {
    return { saved: false, authenticated: false, error: null };
  }

  const normalizedPage = Math.max(0, Number.parseInt(currentPage, 10) || 0);
  const resolvedCompletedAt =
    status === "completed" ? completedAt || new Date().toISOString() : null;

  const { data, error } = await supabase
    .from("user_lesson_progress")
    .upsert(
      {
        user_id: user.id,
        lesson_id: lessonId,
        current_page: normalizedPage,
        status,
        completed_at: resolvedCompletedAt,
      },
      { onConflict: "user_id,lesson_id" }
    )
    .select("id, lesson_id, status, current_page, completed_at, updated_at")
    .single();

  if (error) {
    return {
      saved: false,
      authenticated: true,
      error: formatDatabaseError(error, "Unable to save your learning progress."),
    };
  }

  return { saved: true, authenticated: true, data, error: null };
}
