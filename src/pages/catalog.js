"use strict";

import { loadOfficialManifest } from "../lib/officialLessons.js";
import { getOfficialProgress } from "../lib/officialProgress.js";

const catalogStatus = document.getElementById("catalogStatus");
const catalogList = document.getElementById("catalogList");

function setStatus(text, type = "info") {
  if (!text) {
    catalogStatus.textContent = "";
    catalogStatus.className = "statusBanner hidden";
    return;
  }
  catalogStatus.textContent = text;
  catalogStatus.className = `statusBanner status-${type}`;
}

function createLessonCard(entry) {
  const card = document.createElement("article");
  card.className = "catalogCard";

  const header = document.createElement("div");
  header.className = "profileHeader";

  const title = document.createElement("h2");
  title.textContent = entry.title;

  const badges = document.createElement("div");
  badges.className = "profileBadges";

  const sourceBadge = document.createElement("span");
  sourceBadge.className = "badge";
  sourceBadge.textContent = "Official";

  const diffBadge = document.createElement("span");
  diffBadge.className = "badge";
  diffBadge.textContent = entry.difficulty;

  badges.appendChild(sourceBadge);
  badges.appendChild(diffBadge);

  if (entry.category) {
    const catBadge = document.createElement("span");
    catBadge.className = "badge";
    catBadge.textContent = entry.category;
    badges.appendChild(catBadge);
  }

  header.appendChild(title);
  header.appendChild(badges);

  const desc = document.createElement("p");
  desc.className = "mutedText";
  desc.textContent = entry.description || "No description provided.";

  const footer = document.createElement("div");
  footer.className = "catalogCardFooter";

  const meta = document.createElement("span");
  meta.className = "mutedText";
  const progress = getOfficialProgress(entry.slug);
  const progressText =
    progress?.status === "completed"
      ? "Completed (local)"
      : progress
        ? `In progress: slide ${progress.current_page + 1}`
        : entry.slideCount != null
          ? `${entry.slideCount} slides`
          : "";
  meta.textContent = progressText;

  const link = document.createElement("a");
  link.className = "primaryBtn catalogLink";
  link.href = `./lesson.html?official=${encodeURIComponent(entry.slug)}`;
  link.textContent = progress ? "Continue Lesson" : "Start Lesson";

  footer.appendChild(meta);
  footer.appendChild(link);

  card.appendChild(header);
  card.appendChild(desc);
  card.appendChild(footer);
  return card;
}

async function initializeCatalog() {
  setStatus("Loading official lessons...", "info");
  catalogList.replaceChildren();

  const { data: lessons, error } = await loadOfficialManifest();
  if (error) {
    setStatus(error, "error");
    return;
  }

  if (lessons.length === 0) {
    setStatus("No official lessons are available yet.", "info");
    return;
  }

  setStatus("");
  const fragment = document.createDocumentFragment();
  for (const entry of lessons) {
    fragment.appendChild(createLessonCard(entry));
  }
  catalogList.replaceChildren(fragment);
}

initializeCatalog();
