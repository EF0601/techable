"use strict";

import { isSupabaseConfigured } from "./src/lib/supabaseConfig.js";
import { renderSlide } from "./src/lib/slideRenderer.js";
import {
    loadOfficialManifest,
    loadOfficialLessonBySlug,
} from "./src/lib/officialLessons.js";
import {
    getOfficialProgress,
    saveOfficialProgress,
} from "./src/lib/officialProgress.js";

// Lazy-load Supabase auth & database modules so official GitHub lessons work
// immediately even if the external @supabase/supabase-js CDN is slow or offline.
let authModulePromise = null;
let dbModulePromise = null;

function loadAuthModule() {
    if (!authModulePromise) {
        authModulePromise = import("./src/lib/auth.js");
    }
    return authModulePromise;
}

function loadDatabaseModule() {
    if (!dbModulePromise) {
        dbModulePromise = import("./src/lib/database.js");
    }
    return dbModulePromise;
}

let lessonFile;

async function loadTestFile() {
    const response = await fetch("./testFile.json");
    if (!response.ok) {
        throw new Error(`Failed to load fallback testFile.json (HTTP ${response.status}).`);
    }
    lessonFile = await response.json();
    return lessonFile;
}

// document
const contentContainer = document.getElementById("content");

class page {
    title = "Untitled page";
    content = "Empty content";
    code = "";
    type = "Page";
    interactionRequired = false;

    get pageTitle() {
        return this.title;
    }
    get pageContent() {
        return this.content;
    }
    get pageCode() {
        return this.code;
    }
    get pageType() {
        return this.type;
    }
    get pageSpecs() {
        return this.interactionRequired;
    }
    get rewards() {
        return this.exp;
    }

    display(contentDOM) {
        renderSlide(contentDOM, this);
    }

    constructor(object) {
        this.title = object.title ?? "Untitled page";
        this.content = object.content ?? "Empty content";
        this.code = object.code ?? "";
        this.type = object.type ?? "Page";
        this.interactionRequired = Boolean(object.interactionRequired);

        return this;
    }
}

/*
Precondition: .json file, official GitHub lesson, or Supabase lesson object input
Postcondition: return a lesson object
Error handling: return false on invalid JSON string
*/
class lesson {
    id = null;
    slug = null;
    title = "Untitled";
    description = "";
    pageCount = 0;
    pages = [];
    exp = 0;
    currentPage = 0;
    source = "fallback"; // "official" | "supabase" | "fallback"
    isCompleted = false;
    completedAt = null;

    constructor(jsonString, { source = "fallback" } = {}) {
        let object;

        if (typeof jsonString === "string") {
            try {
                object = JSON.parse(jsonString);
            } catch (error) {
                return false;
            }
        } else {
            object = jsonString;
        }

        const rawPages = Array.isArray(object.pages)
            ? object.pages
            : Array.isArray(object.content_blocks)
                ? object.content_blocks
                : [];

        this.id = object.id ?? null;
        this.slug = object.slug ?? null;
        this.title = object.title ?? "Untitled";
        this.description = object.description ?? "";
        this.pageCount = rawPages.length;
        this.exp = object.experience ?? 0;
        this.source = source;

        for (let i = 0; i < rawPages.length; i++) {
            if (rawPages[i]) {
                this.pages.push(new page(rawPages[i]));
            }
        }
    }

    renderCurrentPage() {
        if (this.pageCount === 0) {
            contentContainer.querySelector("h1").textContent = this.title;
            contentContainer.querySelector("p").textContent =
                "This lesson does not have any slides yet.";
            document.getElementById("pageCount").textContent = "0/0";
            return;
        }

        this.pages[this.currentPage].display(contentContainer);
        document.getElementById("pageCount").textContent = `${this.currentPage + 1}/${this.pageCount}`;
    }

    syncProgress() {
        if (this.pageCount === 0) {
            return;
        }

        const reachedEnd = this.currentPage + 1 >= this.pageCount;
        if (reachedEnd) {
            this.isCompleted = true;
            if (!this.completedAt) {
                this.completedAt = new Date().toISOString();
            }
        }

        // Official GitHub lessons NEVER write to public.user_lesson_progress (FK to public.lessons).
        if (this.source === "official" && this.slug) {
            saveOfficialProgress({
                slug: this.slug,
                currentPage: this.currentPage,
                status: this.isCompleted ? "completed" : "in_progress",
                completedAt: this.isCompleted ? this.completedAt : null,
            });
            return;
        }

        if (this.source === "supabase" && this.id != null) {
            loadDatabaseModule()
                .then(({ saveUserProgress }) =>
                    saveUserProgress({
                        lessonId: this.id,
                        currentPage: this.currentPage,
                        status: this.isCompleted ? "completed" : "in_progress",
                        completedAt: this.isCompleted ? this.completedAt : null,
                    })
                )
                .then(({ data, error }) => {
                    if (error) {
                        console.warn("Could not save lesson progress:", error);
                    } else if (data?.completed_at) {
                        this.completedAt = data.completed_at;
                    }
                })
                .catch((err) => {
                    console.warn("Supabase progress sync unavailable:", err);
                });
        }
    }

    advancePage() {
        if (this.currentPage + 1 < this.pageCount) {
            this.currentPage++;
            this.renderCurrentPage();
            this.syncProgress();
        }
    }

    backPage() {
        if (this.currentPage > 0) {
            this.currentPage--;
            this.renderCurrentPage();
            this.syncProgress();
        }
    }
}

let lessonObject;

async function loadLessonSource() {
    const params = new URLSearchParams(window.location.search);
    const officialSlug = params.get("official");
    const lessonId = params.get("lessonId");
    const slug = params.get("slug");

    // 1. Explicit official GitHub lesson route: lesson.html?official=<slug>
    if (officialSlug !== null) {
        const { data, error } = await loadOfficialLessonBySlug(officialSlug);
        if (error || !data) {
            throw new Error(error || "Unable to load the requested official lesson.");
        }
        return { rawLesson: data, source: "official" };
    }

    // 2. Explicit Supabase lesson route: lesson.html?lessonId=<id> or ?slug=<slug>
    if ((lessonId || slug) && isSupabaseConfigured()) {
        const { getLesson } = await loadDatabaseModule();
        const { data, error } = await getLesson({ lessonId, slug });
        if (!error && data && Array.isArray(data.content_blocks) && data.content_blocks.length > 0) {
            return { rawLesson: data, source: "supabase" };
        }
        throw new Error(error || "The requested lesson could not be found.");
    }

    // 3. Default route (no query params): try first official lesson from manifest
    const { data: officialEntries, error: manifestError } = await loadOfficialManifest();
    if (!manifestError && officialEntries.length > 0) {
        const { data: firstOfficial, error: firstError } = await loadOfficialLessonBySlug(
            officialEntries[0].slug
        );
        if (!firstError && firstOfficial) {
            return { rawLesson: firstOfficial, source: "official" };
        }
    }

    // 4. Final fallback: local testFile.json
    const fallbackData = await loadTestFile();
    return { rawLesson: fallbackData, source: "fallback" };
}

async function updateAuthUI(lessonSource = null) {
    const accountBtn = document.getElementById("accountBtn");
    const authStatusNotice = document.getElementById("authStatusNotice");
    if (!accountBtn || !authStatusNotice) return;

    if (!isSupabaseConfigured()) {
        accountBtn.textContent = "Account";
        authStatusNotice.textContent =
            lessonSource === "official"
                ? "Official lesson • Progress saved locally in this browser"
                : "Local preview mode (Supabase not configured)";
        return;
    }

    try {
        const { getCurrentProfile } = await loadAuthModule();
        const { profile, user } = await getCurrentProfile();
        if (user) {
            const name = profile?.display_name || user.email || "Learner";
            accountBtn.textContent = name;
            authStatusNotice.textContent =
                lessonSource === "official"
                    ? "Signed in • Official lesson progress saved locally"
                    : "Signed in • Progress syncing enabled";
        } else {
            accountBtn.textContent = "Sign In";
            authStatusNotice.textContent =
                lessonSource === "official"
                    ? "Official lesson • Progress saved locally in this browser"
                    : "Guest mode • Sign in to save your lesson progress";
        }
    } catch {
        accountBtn.textContent = "Account";
        authStatusNotice.textContent =
            lessonSource === "official"
                ? "Official lesson • Progress saved locally in this browser"
                : "Offline / Guest mode";
    }
}

async function initialize() {
    document.getElementById("lessonTitle").textContent = "Loading lesson...";
    document.getElementById("lessonDescription").textContent = "";
    contentContainer.querySelector("h1").textContent = "Loading...";
    contentContainer.querySelector("p").textContent = "Fetching lesson content...";

    try {
        const { rawLesson, source } = await loadLessonSource();
        lessonObject = new lesson(rawLesson, { source });

        // Restore saved progress from the matching source (never mixing official & Supabase FKs)
        if (source === "official" && lessonObject.slug && lessonObject.pageCount > 0) {
            const progress = getOfficialProgress(lessonObject.slug);
            if (progress) {
                if (typeof progress.current_page === "number") {
                    lessonObject.currentPage = Math.min(
                        Math.max(0, progress.current_page),
                        lessonObject.pageCount - 1
                    );
                }
                if (progress.status === "completed") {
                    lessonObject.isCompleted = true;
                    lessonObject.completedAt = progress.completed_at || null;
                }
            }
        } else if (source === "supabase" && lessonObject.id != null && lessonObject.pageCount > 0) {
            const { getUserProgress } = await loadDatabaseModule();
            const { data: progress, error: progressError } = await getUserProgress(
                lessonObject.id
            );
            if (progressError) {
                console.warn("Unable to restore saved progress:", progressError);
            } else if (progress) {
                if (typeof progress.current_page === "number") {
                    lessonObject.currentPage = Math.min(
                        Math.max(0, progress.current_page),
                        lessonObject.pageCount - 1
                    );
                }
                if (progress.status === "completed") {
                    lessonObject.isCompleted = true;
                    lessonObject.completedAt = progress.completed_at || null;
                }
            }
        }

        document.getElementById("lessonTitle").textContent = lessonObject.title;
        document.getElementById("lessonDescription").textContent = lessonObject.description;
        lessonObject.renderCurrentPage();

        document.getElementById("forwardBtn").addEventListener("click", function () {
            lessonObject.advancePage();
        });
        document.getElementById("backwardBtn").addEventListener("click", function () {
            lessonObject.backPage();
        });

        // Non-blocking auth status update so official lessons render immediately
        updateAuthUI(source).then(async () => {
            if (!isSupabaseConfigured()) return;
            try {
                const { onAuthStateChange } = await loadAuthModule();
                onAuthStateChange((event) => {
                    if (event === "INITIAL_SESSION") return;
                    setTimeout(() => {
                        updateAuthUI(source);
                    }, 0);
                });
            } catch {
                // Auth CDN unavailable; official lessons remain usable
            }
        });
    } catch (error) {
        console.error("Failed to initialize lesson:", error);
        document.getElementById("lessonTitle").textContent = "Unable to load lesson";
        document.getElementById("lessonDescription").textContent = "";
        contentContainer.querySelector("h1").textContent = "Error";
        contentContainer.querySelector("p").textContent =
            error?.message || "Something went wrong while loading this lesson.";
        document.getElementById("pageCount").textContent = "0/0";
    }
}

initialize();
