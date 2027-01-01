"use strict";

// XSS-safe DOM slide renderer for Techable.
// Uses ONLY document.createElement(), document.createTextNode(), replaceChildren(),
// and textContent — never innerHTML, outerHTML, or insertAdjacentHTML.
//
// Supports:
// 1. Plain text body content (all HTML/script tags rendered as harmless text).
// 2. Backwards-compatible inline `<code>...</code>` snippets (exact tag only, no attributes)
//    used in testFile.json, rendered via <code> + textContent.
// 3. Structured `code` property on slide objects, rendered via <pre><code> + textContent.

const INLINE_CODE_REGEX = /<code>([\s\S]*?)<\/code>/g;

/**
 * Safely populates a container element with plain text and optional literal
 * `<code>...</code>` segments using only DOM text nodes and <code> elements.
 */
export function renderSafeTextWithCode(container, rawText) {
  const text = typeof rawText === "string" ? rawText : String(rawText ?? "");
  const fragment = document.createDocumentFragment();

  let lastIndex = 0;
  INLINE_CODE_REGEX.lastIndex = 0;
  let match;

  while ((match = INLINE_CODE_REGEX.exec(text)) !== null) {
    if (match.index > lastIndex) {
      fragment.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }

    const codeEl = document.createElement("code");
    codeEl.textContent = match[1];
    fragment.appendChild(codeEl);

    lastIndex = INLINE_CODE_REGEX.lastIndex;
  }

  if (lastIndex < text.length) {
    fragment.appendChild(document.createTextNode(text.slice(lastIndex)));
  }

  container.replaceChildren(fragment);
}

/**
 * Safely renders a slide object into the lesson content container.
 * Expects `contentDOM` to contain an <h1> title element and a <p> body element.
 */
export function renderSlide(contentDOM, slide) {
  const heading = contentDOM.querySelector("h1");
  const body = contentDOM.querySelector("p");

  const title = typeof slide?.title === "string" ? slide.title : "Untitled page";
  const content = typeof slide?.content === "string" ? slide.content : "Empty content";
  const codeBlock = typeof slide?.code === "string" ? slide.code : "";

  if (heading) {
    heading.textContent = title;
  }

  if (body) {
    renderSafeTextWithCode(body, content);

    if (codeBlock.trim().length > 0) {
      const pre = document.createElement("pre");
      pre.className = "slideCodeBlock";
      const codeEl = document.createElement("code");
      codeEl.textContent = codeBlock;
      pre.appendChild(codeEl);
      body.appendChild(pre);
    }
  }
}
