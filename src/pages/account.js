"use strict";

import { isSupabaseConfigured } from "../lib/supabaseConfig.js";
import {
  signUp,
  signIn,
  signOut,
  getCurrentProfile,
  updateCurrentProfile,
  onAuthStateChange,
} from "../lib/auth.js";
import { getUserProgress } from "../lib/database.js";

const statusMessage = document.getElementById("statusMessage");
const accountSubtitle = document.getElementById("accountSubtitle");
const topLogoutBtn = document.getElementById("topLogoutBtn");

const guestSection = document.getElementById("guestSection");
const learnerSection = document.getElementById("learnerSection");

const loginTabBtn = document.getElementById("loginTabBtn");
const registerTabBtn = document.getElementById("registerTabBtn");
const loginForm = document.getElementById("loginForm");
const registerForm = document.getElementById("registerForm");

const profileDisplayName = document.getElementById("profileDisplayName");
const profileEmail = document.getElementById("profileEmail");
const profileRoleBadge = document.getElementById("profileRoleBadge");
const profileXpBadge = document.getElementById("profileXpBadge");
const profileMemberSince = document.getElementById("profileMemberSince");
const profileForm = document.getElementById("profileForm");
const editDisplayName = document.getElementById("editDisplayName");
const editAvatarUrl = document.getElementById("editAvatarUrl");
const saveProfileBtn = document.getElementById("saveProfileBtn");
const logoutBtn = document.getElementById("logoutBtn");
const progressList = document.getElementById("progressList");

let renderVersion = 0;

function showMessage(text, type = "info") {
  if (!text) {
    statusMessage.textContent = "";
    statusMessage.className = "statusBanner hidden";
    return;
  }
  statusMessage.textContent = text;
  statusMessage.className = `statusBanner status-${type}`;
}

function setActiveTab(tab) {
  const isLogin = tab === "login";
  loginTabBtn.classList.toggle("active", isLogin);
  loginTabBtn.setAttribute("aria-selected", String(isLogin));
  registerTabBtn.classList.toggle("active", !isLogin);
  registerTabBtn.setAttribute("aria-selected", String(!isLogin));

  loginForm.classList.toggle("hidden", !isLogin);
  registerForm.classList.toggle("hidden", isLogin);
  showMessage("");
}

function renderGuestView() {
  guestSection.classList.remove("hidden");
  learnerSection.classList.add("hidden");
  topLogoutBtn.classList.add("hidden");
  accountSubtitle.textContent = "Sign in or create a learner account";
}

function renderProgressRows(rows, error) {
  progressList.innerHTML = "";

  if (error) {
    const p = document.createElement("p");
    p.className = "mutedText";
    p.textContent = `Could not load progress: ${error}`;
    progressList.appendChild(p);
    return;
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    const p = document.createElement("p");
    p.className = "mutedText";
    p.textContent = "No saved lesson progress yet. Open a published lesson to start tracking!";
    progressList.appendChild(p);
    return;
  }

  for (const row of rows) {
    const item = document.createElement("div");
    item.className = "progressItem";

    const link = document.createElement("a");
    link.href = `./lesson.html?lessonId=${encodeURIComponent(row.lesson_id)}`;
    link.textContent = `Lesson #${row.lesson_id}`;

    const meta = document.createElement("span");
    meta.className = "mutedText";
    const statusLabel = row.status === "completed" ? "Completed" : `Slide ${row.current_page + 1}`;
    meta.textContent = statusLabel;

    item.appendChild(link);
    item.appendChild(meta);
    progressList.appendChild(item);
  }
}

async function renderAuthenticatedView() {
  const currentVersion = ++renderVersion;

  guestSection.classList.add("hidden");
  learnerSection.classList.remove("hidden");
  topLogoutBtn.classList.remove("hidden");
  accountSubtitle.textContent = "Manage your learner profile and progress";

  const { profile, user, error } = await getCurrentProfile();
  if (currentVersion !== renderVersion) return;

  if (!user) {
    renderGuestView();
    return;
  }

  if (error) {
    showMessage(error, "error");
    saveProfileBtn.disabled = true;
  } else if (!profile) {
    showMessage(
      "You are signed in, but your profile record was not found yet. Profile editing is temporarily disabled.",
      "error"
    );
    saveProfileBtn.disabled = true;
  } else {
    saveProfileBtn.disabled = false;
  }

  const displayName = profile?.display_name || user.email || "Learner";
  profileDisplayName.textContent = displayName;
  profileEmail.textContent = user.email || "";
  profileRoleBadge.textContent = `Role: ${profile?.role || "learner"}`;
  profileXpBadge.textContent = `${profile?.total_xp ?? 0} XP`;

  if (profile?.created_at) {
    const joined = new Date(profile.created_at).toLocaleDateString();
    profileMemberSince.textContent = `Member since ${joined}`;
  } else {
    profileMemberSince.textContent = "";
  }

  editDisplayName.value = profile?.display_name || "";
  editAvatarUrl.value = profile?.avatar_url || "";

  const { data: progressRows, error: progressError } = await getUserProgress();
  if (currentVersion !== renderVersion) return;
  renderProgressRows(progressRows, progressError);
}

async function handleLogout() {
  showMessage("Logging out...", "info");
  const { error } = await signOut();
  if (error) {
    showMessage(error, "error");
    return;
  }
  renderGuestView();
  showMessage("You have been logged out.", "success");
}

loginTabBtn.addEventListener("click", () => setActiveTab("login"));
registerTabBtn.addEventListener("click", () => setActiveTab("register"));
topLogoutBtn.addEventListener("click", handleLogout);
logoutBtn.addEventListener("click", handleLogout);

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  showMessage("");

  const email = document.getElementById("loginEmail").value;
  const password = document.getElementById("loginPassword").value;
  const submitBtn = document.getElementById("loginSubmitBtn");

  submitBtn.disabled = true;
  const { error } = await signIn({ email, password });
  submitBtn.disabled = false;

  if (error) {
    showMessage(error, "error");
    return;
  }

  loginForm.reset();
  showMessage("Logged in successfully.", "success");
});

registerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  showMessage("");

  const displayName = document.getElementById("registerName").value;
  const email = document.getElementById("registerEmail").value;
  const password = document.getElementById("registerPassword").value;
  const confirmPassword = document.getElementById("registerConfirmPassword").value;
  const submitBtn = document.getElementById("registerSubmitBtn");

  if (password !== confirmPassword) {
    showMessage("Passwords do not match.", "error");
    return;
  }

  submitBtn.disabled = true;
  const { requiresEmailConfirmation, error } = await signUp({
    email,
    password,
    displayName,
  });
  submitBtn.disabled = false;

  if (error) {
    showMessage(error, "error");
    return;
  }

  registerForm.reset();

  if (requiresEmailConfirmation) {
    setActiveTab("login");
    showMessage(
      "Account created! Check your email for a confirmation link before logging in.",
      "success"
    );
    return;
  }

  showMessage("Account created! You are now signed in as a learner.", "success");
});

profileForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  showMessage("");

  const saveBtn = document.getElementById("saveProfileBtn");
  saveBtn.disabled = true;

  const { profile, error } = await updateCurrentProfile({
    displayName: editDisplayName.value,
    avatarUrl: editAvatarUrl.value,
  });

  saveBtn.disabled = false;

  if (error) {
    showMessage(error, "error");
    return;
  }

  if (profile) {
    profileDisplayName.textContent = profile.display_name || profileEmail.textContent || "Learner";
  }
  showMessage("Profile updated.", "success");
});

async function initializeAccountPage() {
  if (!isSupabaseConfigured()) {
    renderGuestView();
    showMessage(
      "Supabase is not configured locally yet. Copy .env.example to .env and run `npm run env:generate`.",
      "error"
    );
    return;
  }

  // Defer async Supabase calls outside onAuthStateChange to avoid internal auth lock deadlocks.
  // INITIAL_SESSION fires once on subscribe, handling initial page load without duplicate fetches.
  onAuthStateChange((_event, session) => {
    setTimeout(() => {
      if (session?.user) {
        renderAuthenticatedView();
      } else {
        renderVersion++;
        renderGuestView();
      }
    }, 0);
  });
}

initializeAccountPage();
