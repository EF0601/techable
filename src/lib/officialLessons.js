"use strict";

// Official GitHub-hosted lesson loader for Techable.
// Uses relative URL resolution so paths work both at domain root (/) and
// under GitHub Pages project subpaths (e.g., https://ef0601.github.io/techable/).

const MANIFEST_RELATIVE_PATH = "./content/official/manifest.json";
const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isSafeLessonFilePath(filePath) {
  if (typeof filePath !== "string" || filePath.trim().length === 0) {
    return false;
  }
  const trimmed = filePath.trim();
  if (
    trimmed.startsWith("/") ||
    trimmed.includes("..") ||
    /^[a-z]+:/i.test(trimmed) ||
    !trimmed.endsWith(".json")
  ) {
    return false;
  }
  return true;
}

/**
 * Resolves the official manifest URL relative to the current page URL.
 */
export function getManifestUrl(baseHref = window.location.href) {
  return new URL(MANIFEST_RELATIVE_PATH, baseHref).href;
}

/**
 * Validates the basic structure of content/official/manifest.json.
 */
export function validateManifest(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, error: "Official lesson manifest must be a JSON object." };
  }

  if (!Array.isArray(raw.lessons)) {
    return { valid: false, error: "Official lesson manifest is missing a 'lessons' array." };
  }

  const validLessons = [];
  for (let i = 0; i < raw.lessons.length; i++) {
    const entry = raw.lessons[i];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return { valid: false, error: `Manifest entry #${i + 1} is not a valid object.` };
    }
    if (typeof entry.slug !== "string" || !SLUG_REGEX.test(entry.slug)) {
      return { valid: false, error: `Manifest entry #${i + 1} has an invalid slug.` };
    }
    if (typeof entry.title !== "string" || entry.title.trim().length === 0) {
      return { valid: false, error: `Manifest entry "${entry.slug}" is missing a title.` };
    }
    if (!isSafeLessonFilePath(entry.file)) {
      return {
        valid: false,
        error: `Manifest entry "${entry.slug}" has an invalid relative file path.`,
      };
    }

    validLessons.push({
      slug: entry.slug,
      title: entry.title.trim(),
      description: typeof entry.description === "string" ? entry.description : "",
      category: typeof entry.category === "string" ? entry.category : "general",
      difficulty: typeof entry.difficulty === "string" ? entry.difficulty : "easy",
      experience: typeof entry.experience === "number" && entry.experience >= 0 ? entry.experience : 0,
      slideCount: typeof entry.slideCount === "number" && entry.slideCount >= 0 ? entry.slideCount : null,
      file: entry.file.trim(),
    });
  }

  return { valid: true, lessons: validLessons, error: null };
}

/**
 * Validates the structure of an individual official lesson JSON file.
 */
export function validateOfficialLesson(raw, expectedSlug = null) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, error: "Lesson file must contain a JSON object." };
  }

  if (typeof raw.title !== "string" || raw.title.trim().length === 0) {
    return { valid: false, error: "Lesson file is missing a valid 'title'." };
  }

  const rawPages = Array.isArray(raw.pages)
    ? raw.pages
    : Array.isArray(raw.content_blocks)
      ? raw.content_blocks
      : null;

  if (!rawPages || rawPages.length === 0) {
    return { valid: false, error: "Lesson file must contain a non-empty 'pages' array." };
  }

  for (let i = 0; i < rawPages.length; i++) {
    const slide = rawPages[i];
    if (!slide || typeof slide !== "object" || Array.isArray(slide)) {
      return { valid: false, error: `Slide #${i + 1} is not a valid object.` };
    }
    if (typeof slide.title !== "string" || typeof slide.content !== "string") {
      return {
        valid: false,
        error: `Slide #${i + 1} must include string 'title' and 'content' fields.`,
      };
    }
  }

  return {
    valid: true,
    lesson: {
      slug: typeof raw.slug === "string" && raw.slug.trim() ? raw.slug.trim() : expectedSlug,
      title: raw.title.trim(),
      description: typeof raw.description === "string" ? raw.description : "",
      category: typeof raw.category === "string" ? raw.category : "general",
      difficulty: typeof raw.difficulty === "string" ? raw.difficulty : "easy",
      experience: typeof raw.experience === "number" && raw.experience >= 0 ? raw.experience : 0,
      pages: rawPages,
    },
    error: null,
  };
}

/**
 * Fetches and validates the official lesson manifest.
 */
export async function loadOfficialManifest({ baseHref = window.location.href } = {}) {
  const manifestUrl = getManifestUrl(baseHref);

  let response;
  try {
    response = await fetch(manifestUrl);
  } catch (err) {
    return {
      data: [],
      manifestUrl,
      error: "Unable to fetch the official lesson catalog. Check your network connection.",
    };
  }

  if (!response.ok) {
    return {
      data: [],
      manifestUrl,
      error: `Failed to load the official lesson catalog (HTTP ${response.status}).`,
    };
  }

  let parsed;
  try {
    parsed = await response.json();
  } catch (err) {
    return {
      data: [],
      manifestUrl,
      error: "Official lesson catalog contains malformed JSON.",
    };
  }

  const check = validateManifest(parsed);
  if (!check.valid) {
    return { data: [], manifestUrl, error: check.error };
  }

  return { data: check.lessons, manifestUrl, error: null };
}

/**
 * Loads a single official GitHub lesson by slug via manifest lookup.
 */
export async function loadOfficialLessonBySlug(slug, { baseHref = window.location.href } = {}) {
  const cleanSlug = typeof slug === "string" ? slug.trim() : "";
  if (!cleanSlug || !SLUG_REGEX.test(cleanSlug)) {
    return {
      data: null,
      error: "Invalid official lesson slug.",
    };
  }

  const { data: entries, manifestUrl, error: manifestError } = await loadOfficialManifest({
    baseHref,
  });
  if (manifestError) {
    return { data: null, error: manifestError };
  }

  const entry = entries.find((item) => item.slug === cleanSlug);
  if (!entry) {
    return {
      data: null,
      error: `Official lesson "${cleanSlug}" was not found.`,
    };
  }

  const lessonUrl = new URL(entry.file, manifestUrl).href;

  let response;
  try {
    response = await fetch(lessonUrl);
  } catch (err) {
    return {
      data: null,
      error: `Unable to fetch lesson "${cleanSlug}". Check your network connection.`,
    };
  }

  if (!response.ok) {
    return {
      data: null,
      error: `Failed to load official lesson "${cleanSlug}" (HTTP ${response.status}).`,
    };
  }

  let parsed;
  try {
    parsed = await response.json();
  } catch (err) {
    return {
      data: null,
      error: `Official lesson "${cleanSlug}" contains malformed JSON.`,
    };
  }

  const check = validateOfficialLesson(parsed, cleanSlug);
  if (!check.valid) {
    return {
      data: null,
      error: `Official lesson "${cleanSlug}" has invalid data: ${check.error}`,
    };
  }

  return { data: check.lesson, error: null };
}
