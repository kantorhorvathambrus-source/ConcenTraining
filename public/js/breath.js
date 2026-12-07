"use strict";

// One breath before the start: an optional 10-second pause between tapping Start and the timer
// starting (see "One breath before the start" in the README). A soft circle grows for 4 seconds
// ("Breathe in…") and shrinks for 6 ("Breathe out…"), with a small countdown and Skip. Off by
// default: the setup checkbox "One breath before the start" (breathBeforeStart in ct_prefs_v1).
// Loaded by index.html before js/app.js, which decides when it runs (startChosen). This file only
// draws the view: it saves nothing and starts nothing, and it touches no DOM when it loads.
// Needs the i18n files (t) and the #breathDialog markup in index.html.

// The switch for the whole feature. It is true: on in production (https://concentraining.com) and on
// the GitHub Pages backup. Set to false: no setup checkbox, and the view never shows (a saved
// breathBeforeStart: true then does nothing, and is kept). The test sites below keep it on.
const BREATH_ENABLED = true;

// Netlify's test sites and a local copy always have it on, whatever the switch says (the same rule as
// NOTES_TEST_SITE in js/notes.js).
const BREATH_TEST_SITE = (() => {
  try {
    const host = location.hostname;
    return host.startsWith("deploy-preview-") || host.startsWith("main--") || host === "localhost" || host === "127.0.0.1";
  } catch {
    return false;
  }
})();

const BREATH_ON = BREATH_ENABLED || BREATH_TEST_SITE;

const BREATH_IN_MS = 4000;
const BREATH_OUT_MS = 6000;
// A screen reader hears "Breathe in…" a moment after the dialog's own name, not over it.
const BREATH_ANNOUNCE_DELAY_MS = 300;

// The breath that's showing: { finish(result), timers } or null.
let breathRun = null;

// Shows the view and resolves when it's over:
//   "done"   the 10 seconds are over (only while the page is visible)
//   "skip"   Skip was tapped
//   "cancel" Back or Esc, the page was hidden (another app, the screen locked, another tab), or
//            cancelBreath() (another tab took the session over)
// The countdown and the phases follow the clock (Date.now), so a slow timer never stretches them.
function runBreath() {
  if (breathRun) breathRun.finish("cancel");
  const dialog = document.getElementById("breathDialog");
  const circle = document.getElementById("breathCircle");
  const phase = document.getElementById("breathPhase");
  const count = document.getElementById("breathCount");
  const announcer = document.getElementById("breathAnnouncer");
  const skip = document.getElementById("breathSkip");

  return new Promise((resolve) => {
    const start = Date.now();
    const end = start + BREATH_IN_MS + BREATH_OUT_MS;
    const timers = [];
    let finished = false;

    const finish = (result) => {
      if (finished) return;
      finished = true;
      breathRun = null;
      timers.forEach(clearTimeout);
      clearInterval(countTimer);
      skip.removeEventListener("click", onSkip);
      dialog.removeEventListener("close", onClose);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onHide);
      if (dialog.open) dialog.close();
      circle.classList.remove("breath-in", "breath-out");
      announcer.textContent = "";
      resolve(result);
    };

    const onSkip = () => finish("skip");
    const onClose = () => finish("cancel"); // Esc or Android Back closes the modal dialog
    const onVisibility = () => {
      if (document.hidden) finish("cancel");
    };
    const onHide = () => finish("cancel");

    const showCount = () => {
      count.textContent = I18N.formatNumber(Math.max(1, Math.ceil((end - Date.now()) / 1000)));
    };
    const setPhase = (key) => {
      phase.textContent = t(key);
      // Once each, politely: the visible text changes, the announcer says it a moment later.
      announcer.textContent = "";
      timers.push(setTimeout(() => (announcer.textContent = t(key)), BREATH_ANNOUNCE_DELAY_MS));
    };

    circle.classList.remove("breath-in", "breath-out");
    setPhase("breath.in");
    showCount();
    const countTimer = setInterval(showCount, 200);
    dialog.returnValue = "";
    dialog.showModal();
    skip.focus();
    // The next frame, so the circle starts small and grows (a transition needs a starting point).
    requestAnimationFrame(() => {
      if (!finished) circle.classList.add("breath-in");
    });
    timers.push(setTimeout(() => {
      circle.classList.remove("breath-in");
      circle.classList.add("breath-out");
      setPhase("breath.out");
    }, BREATH_IN_MS));
    timers.push(setTimeout(() => finish(document.hidden ? "cancel" : "done"), end - start));

    skip.addEventListener("click", onSkip);
    dialog.addEventListener("close", onClose);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onHide);
    breathRun = { finish };
  });
}

// Whether the view is showing now.
function breathShowing() {
  return Boolean(breathRun);
}

// Ends a breath that's showing as "cancel" (nothing happens if none is).
function cancelBreath() {
  if (breathRun) breathRun.finish("cancel");
}
