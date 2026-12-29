"use strict";

const MIN = 60 * 1000;
const SESSION_KEY = "ct_session_v1";
const PREFS_KEY = "ct_prefs_v1";
// During a session the tab shows the clock in front of BASE_TITLE ("12:34 · ConcenTraining").
// Once it's over, the page's own <title> from index.html comes back (PAGE_TITLE: the title search
// results show, "ConcenTraining – Focus timer with characters"). app.js runs at the end of <body>,
// before anything changes the title, so this is always the HTML's title.
const BASE_TITLE = "ConcenTraining";
const PAGE_TITLE = document.title || BASE_TITLE;

const GOOD_EVERY_MS = 5 * MIN; // show the "doing well" pose after this much undistracted time
// How long the "doing well" pose plays. It isn't started when less than this is left of the
// session, so it never lands on the end (e.g. at 5:00 of a 5 min session) or gets cut off by it.
const GOOD_REACTION_MS = 3000;
const PICKER_DELAY_MS = 1400; // let the reaction play before asking what caused the distraction
// After every distraction reaction, the "refocus" pose ("OK, back to work") shows for this
// long before the normal pose, so admitting a distraction ends with a push back to work.
const REFOCUS_MS = 2500;
// The category picker stays open until a category or Skip is tapped. If neither happens
// (e.g. the phone was put down), it closes silently after this long, so it doesn't stay up
// for the rest of the session or hold back the continue/restart question forever.
const PICKER_AUTO_CLOSE_MS = 60 * 1000;
const UNDO_WINDOW_MS = 5000; // after a distraction tap, Undo takes Motivate me's place for this long
// Screen reader announcements (see "screen reader announcements"): set this long after the live
// region is emptied, and emptied again this long after that.
const ANNOUNCE_DELAY_MS = 100;
const ANNOUNCE_CLEAR_MS = 5000;
// Their texts: announce.* in js/i18n/en.js.
// Page hidden (another app, another tab, locked screen) for at least this long during a session:
// on return the app asks whether it was a distraction. Shorter absences are ignored.
// AWAY_MIN_MS is in history-store.js, because imports check away distractions against it.
const AWAY_ASK_AFTER_MS = AWAY_MIN_MS;
const DURATION_PRESETS = [5, 10, 15, 25, 35, 45, 60, 90];
const MIN_MINUTES = 1;
const MAX_MINUTES = 240;
const DEFAULT_MINUTES = 25;
// The timer can run out while the page is closed or the phone is locked. If the app
// gets control back later than this after the end, it asks before saving the session.
const REOPEN_ASK_AFTER_MS = 30 * MIN;
// The chime plays only if the end is seen as it happens: within this long of the end time.
// A hidden tab gets longer, because browsers run its timers late (Chrome: up to 1 minute).
const END_SOUND_VISIBLE_MS = 5 * 1000;
const END_SOUND_HIDDEN_MS = 75 * 1000;
const CHIME_NOTES = [659.25, 783.99, 1046.5]; // E5, G5, C6, rising
const CHIME_GAP_S = 0.18; // between note starts
const CHIME_NOTE_S = 0.75; // each note fades out over this long
const CHIME_VOLUME = 0.25; // 1 = full scale
const END_VIBRATION = [150, 80, 150]; // ms on, off, on (Android; iOS ignores it)
// Red note on a new session's screen ("This session won't be saved…"): long enough to read it once
// the screen (or the dialog) has changed, then it turns invisible (keeping its space, so nothing moves).
const SAVE_ERROR_NOTE_MS = 10 * 1000;

// Summary screen pose for each session result (see sessionResult in history-store.js).
// early: neutral, never the proud "good" pose and never the "rough" one.
const SUMMARY_POSES = {
  kind: { great: "good", okay: "level2", rough: "level4", early: "initial", short: "initial" }, // proud / pleased / gently encouraging / calm
  firm: { great: "good", okay: "level1", rough: "level3", early: "level1", short: "initial" }, // approving / eyebrow raised / serious / eyebrow raised
  strict: { great: "good", okay: "initial", rough: "level2", early: "level1", short: "initial" }, // satisfied / neutral / disappointed / stern
  ragebait: { great: "good", okay: "level1", rough: "level4", early: "level1", short: "initial" }, // grudging / smirking / mocking / side-eye
};

// Simple mode: severity only, no time. Level = which reaction pose to show (1-5).
// key: the button's text (js/i18n/en.js: Barely, A little, Quite a bit, A lot, Completely).
const SIMPLE_OPTIONS = [
  { key: "distraction.simple.1", level: 1 },
  { key: "distraction.simple.2", level: 2 },
  { key: "distraction.simple.3", level: 3 },
  { key: "distraction.simple.4", level: 4 },
  { key: "distraction.simple.5", level: 5, askRestart: true },
];

// Advanced mode: distraction length. "10+ min" counts as 10 minutes in the focus %.
// A length longer than the free time so far is disabled (see updateLengthButtons),
// except "30 sec" (alwaysEnabled), so the row isn't all grey at the start.
// key: the button's text (30 sec, 1 min, 2 min, 3 min, 5 min, 10 min, 10+ min).
const ADVANCED_OPTIONS = [
  { key: "distraction.advanced.1", ms: 30 * 1000, level: 1, alwaysEnabled: true },
  { key: "distraction.advanced.2", ms: 1 * MIN, level: 2 },
  { key: "distraction.advanced.3", ms: 2 * MIN, level: 3 },
  { key: "distraction.advanced.4", ms: 3 * MIN, level: 3 },
  { key: "distraction.advanced.5", ms: 5 * MIN, level: 4 },
  { key: "distraction.advanced.6", ms: 10 * MIN, level: 4 },
  { key: "distraction.advanced.7", ms: 10 * MIN, level: 5, askRestart: true },
];

const $ = (selector) => document.querySelector(selector);

// ---------- storage (localStorage can throw in private mode, so wrap it) ----------

function load(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

// Returns false if the browser refused to store it (only keepFinishedCopy looks at that), or if
// the key holds unreadable text that couldn't be copied aside first (see mayReplace).
function save(key, value) {
  if (!mayReplace(key)) return false;
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // Not critical: the app still works, it just won't remember.
    return false;
  }
}

function remove(key) {
  if (!mayReplace(key)) return;
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

// ---------- careful loading of the running session and plan (js/saved-data.js) ----------

// The usable-shape check of a saved session in ct_session_v1 (running, or #91's finished copy with
// endedAt): a whole-number startedAt, a finite durationMs, a known mode, a distractions list of
// well-formed items, breaks missing or a list, pausedAt / leftAt / endedAt missing, null or numbers,
// and a character the app knows (built-in, or any custom id: a deleted one runs as its ghost). Every
// session an earlier version saved passes. A finished copy must also be possible: it doesn't end before
// it starts, and its breaks aren't longer than the whole session. (A missing or unknown personality is
// repaired when it's read, see savedFinishedCopy.) Never throws.
function isSavedSessionShape(s) {
  if (!isPlainObject(s) || !isTime(s.startedAt) || !Number.isFinite(s.durationMs)) return false;
  if (s.mode !== "simple" && s.mode !== "advanced") return false;
  if (!Array.isArray(s.distractions) || !s.distractions.every(isUsableDistraction)) return false;
  if (!isUsablePauses(s.pauses)) return false;
  const stamp = (value) => value === undefined || value === null || isLength(value);
  if (!stamp(s.pausedAt) || !stamp(s.leftAt) || !stamp(s.endedAt)) return false;
  if (s.endedAt && (!isTime(s.endedAt) || pausedTotal(s.pauses) > s.endedAt - s.startedAt)) return false;
  return typeof s.characterId === "string" && Boolean(sessionCharacter(s));
}

// The same for ct_plan_v1: cleanStoredPlan (js/plans.js) accepts it, and its character is known.
function isSavedPlanShape(raw) {
  const p = cleanStoredPlan(raw);
  return Boolean(p && sessionCharacter(p));
}

// ct_session_v1 and ct_plan_v1 are never written over or removed while they hold unreadable text
// that isn't safe in its copy (<key>_unreadable): mayWriteOver copies it first, and says no when it
// can't (storage full, or a different earlier copy is still kept). Other keys: always yes.
function mayReplace(key) {
  const check = key === SESSION_KEY ? isSavedSessionShape : key === PLAN_KEY ? isSavedPlanShape : null;
  return !check || mayWriteOver(key, readSaved(key, check));
}

// Moves the text raw of key aside: copied to <key>_unreadable, then removed, but only if the copy is
// safe and key still holds exactly that text. Otherwise it stays where it is (and is ignored).
function moveAside(key, raw) {
  if (!keepUnreadableCopy(key, raw)) return;
  try {
    if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
  } catch {
    // blocked meanwhile: it stays
  }
}

// Popularity stats: one count per session started with Start session, finished or not.
// Browsing the cards, a cancelled ragebait warning, Start over and a restored session don't count.
// Sent to the Netlify Function in netlify/functions/picks.mjs. Fire-and-forget: if it fails
// (offline, index.html opened as a local file, or the GitHub Pages test site, which has no
// backend) the app works the same. Relative address, so it stays inside the app's own folder.
// Every custom character counts as "custom": the user's own ids and names never leave the device.
function countCharacterPick(character) {
  fetch("api/picks", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ characterId: character.custom ? CUSTOM_PICK_ID : character.id }),
    keepalive: true,
  }).catch(() => {});
}

// ---------- state ----------

// endSound / keepScreenOn / leaveReminder: the setup checkboxes (leaveReminder: see "leave reminder").
// language: only set when a language was picked in the language sheet (js/i18n.js saves it; until
// then the app follows the browser's language). This file never writes it: savePrefs keeps it.
// theme: "light" or "dark", only set once the light/dark switch was tapped (js/theme.js saves it;
// until then the app follows the phone's setting). This file never writes it either: savePrefs keeps it.
// homeScreenTipDismissed: "Got it" was tapped on the iPhone Home Screen tip.
// persistRequested: persistent storage was asked for (or skipped, in Firefox).
// howItWorksDismissed: "Got it" was tapped on the How it works card.
// usePlan / plan: "Plan" picked in step 2 and the plan built there (see js/plans.js). Ignored while
// plans are off (PLANS_ON).
// ragebaitAccepted: the ids of the characters whose ragebait warning was accepted on Start
// (see confirmRagebait).
// moodQuestion: the setup checkbox "Ask how it felt at the end" (see "inner weather"). Prefs saved
// before it existed get true.
// awayQuestion: the setup checkbox "Ask if I was distracted when I come back" (see "time away").
// Prefs saved before it existed, or with a damaged value, get true.
// breathBeforeStart: the setup checkbox "One breath before the start" (see "one breath before the
// start"). Prefs saved before it existed get false. (An intentionOpen value saved by an earlier
// version is no longer read: "+ What are you working on?" is closed on every page load.)
// focusNoise / focusNoiseVolume / focusMix / focusVolume: the Focus sound setting (see "focus sound"
// and cleanFocusMix in js/focus-sound.js): the noise that's on ("off" or a noise) and its volume, the
// Ambient mixer ({ rain: { on, volume } }, a sound is in it once it has been on) and the master volume,
// in %. Unknown sounds and bad values are dropped here.
// Prefs saved before any of these existed get these defaults.
const PREFS_DEFAULTS = {
  characterId: null, mode: "simple", minutes: 25, endSound: true, keepScreenOn: true, leaveReminder: false,
  homeScreenTipDismissed: false, persistRequested: false, howItWorksDismissed: false, usePlan: false,
  ragebaitAccepted: [], focusNoise: "off", focusNoiseVolume: FOCUS_LAYER_DEFAULT, focusMix: {},
  focusVolume: FOCUS_VOLUME_DEFAULT, moodQuestion: true, awayQuestion: true,
  breathBeforeStart: false,
};
// The true/false settings: anything else saved under them gets the default.
const PREFS_FLAGS = [
  "endSound", "keepScreenOn", "leaveReminder", "homeScreenTipDismissed", "persistRequested",
  "howItWorksDismissed", "usePlan", "moodQuestion", "awayQuestion", "breathBeforeStart",
];

// The saved prefs, or {} if what's saved isn't an object (a damaged value is never spread in).
function savedPrefs() {
  const saved = load(PREFS_KEY, {});
  return isPlainObject(saved) ? saved : {};
}

// Checks each field this file owns (careful loading, audit C12): mode, minutes (a number, through
// clampMinutes), the true/false settings, characterId, ragebaitAccepted (a list of ids; other items are
// dropped) and the plan built in step 2 ({ rows: [...] }). A field with the wrong type or an unknown
// value is put back to its default, or, with drop, removed (savePrefs: then this page's clean value
// takes its place). The plan is always removed then, so it counts as never saved. Missing fields stay
// missing. Fields owned by other files (theme, language, and the focus sound fields, which have their
// own cleaning below) and unknown fields stay untouched. Changes the object it's given and returns it.
function cleanPrefs(p, drop = false) {
  const fix = (field, ok, value = PREFS_DEFAULTS[field]) => {
    if (!Object.hasOwn(p, field) || ok(p[field])) return;
    if (drop) delete p[field];
    else p[field] = value;
  };
  fix("mode", (v) => v === "simple" || v === "advanced");
  // A number outside 1–240 (or not whole) is moved to the nearest whole minute inside; anything else is 25.
  fix("minutes", (v) => typeof v === "number" && v === clampMinutes(v), typeof p.minutes === "number" ? clampMinutes(p.minutes) : DEFAULT_MINUTES);
  for (const field of PREFS_FLAGS) fix(field, (v) => typeof v === "boolean");
  fix("characterId", (v) => v === null || typeof v === "string");
  if (Array.isArray(p.ragebaitAccepted)) p.ragebaitAccepted = p.ragebaitAccepted.filter((id) => typeof id === "string");
  fix("ragebaitAccepted", Array.isArray, []);
  if (Object.hasOwn(p, "plan") && !(isPlainObject(p.plan) && Array.isArray(p.plan.rows))) delete p.plan;
  return p;
}

// A copy of the defaults, so their list and object (ragebaitAccepted, focusMix) are never shared.
const prefs = Object.assign(JSON.parse(JSON.stringify(PREFS_DEFAULTS)), savedPrefs());
delete prefs.style; // saved before personalities came from the character; dropped on the next save
// focusSound: the single choice of an early test version of Focus sound (only ever on Deploy
// Previews); dropped on the next save.
delete prefs.focusSound;
prefs.focusNoise = cleanFocusNoise(prefs.focusNoise);
cleanPrefs(prefs);
prefs.focusNoiseVolume = cleanFocusVolume(prefs.focusNoiseVolume, FOCUS_LAYER_DEFAULT);
prefs.focusMix = cleanFocusMix(prefs.focusMix);
prefs.focusVolume = cleanFocusVolume(prefs.focusVolume);
// style: the character's personality when the session ran ("kind", "firm", "strict" or "ragebait")
// restartPending: "Completely" / "10+ min" was tapped and the continue/restart question
// hasn't been answered yet. Saved, so a reload still asks it.
// leftAt: set while the page is hidden, cleared on return (see "time away"). Saved, so a page the
// browser discarded in the background still asks after the reload. Never goes into the history.
// characterName: only for custom characters, so a renamed or deleted one keeps its name in old sessions.
// pausedAt: when the current break started (Stop → Take a break), null while running. pauses: the
// breaks that are over, [{ at, ms }]. Sessions saved before breaks existed have neither: never paused.
// utcOffsetMin: the device's offset from UTC in minutes at startedAt, copied into the history: the
// session counts on the day it started by that clock (see history-store.js). A session started
// before the field existed doesn't have it; saveFinishedSession works it out then.
// intention: "What are you working on?" from the setup screen (see "intention and note"), only when
// one was typed. Never copied into the history entry: once the session is in the history it's written
// to ct_notes_v1 (rememberIntention). Older code ignores the field.
let session = null; // { characterId, characterName, style, mode, durationMs, startedAt, utcOffsetMin, intention, distractions: [], endedAt, restartPending, leftAt, pausedAt, pauses: [] }
// The running plan (ct_plan_v1, see cleanStoredPlan in js/plans.js), or null outside a plan. During
// a block, session is that block; during a planned break session is null and plan.phase is "break".
let plan = null;
let tickTimer = 0;
let nextGoodAt = 0;
let saveErrorNoteTimer = 0;
// distraction: the one the open (or about to open) picker belongs to.
// If session.restartPending is set, the continue/restart dialog opens as soon as
// the picker is closed and the Undo window is over. They never show at the same time.
// closesAt: when the open picker's safety close (PICKER_AUTO_CLOSE_MS) is due.
// returnFocus: the distraction button that was tapped; focus goes back there when the picker
// closes with focus inside it (a category or Skip was tapped), instead of being lost.
const picker = { distraction: null, showTimer: 0, hideTimer: 0, closesAt: 0, returnFocus: null };
// distraction: the latest one, while its Undo window is open. prevNextGoodAt: nextGoodAt
// before that tap. setRestart: that tap set session.restartPending (it wasn't set before).
// closesAt: when the window ends. countdownTimer: updates the seconds shown on the button.
const undo = { distraction: null, prevNextGoodAt: 0, setRestart: false, timer: 0, closesAt: 0, countdownTimer: 0 };
// phase: the session's current phase (motivationPhase). group: the group of the message on the card.
// positions: each group's current message (index in MOTIVATION[group]); a group that isn't in it
// hasn't been shown yet in this session (its first message is picked at random).
const motivation = { phase: null, group: null, positions: {} };
// from / ms: when the page was left and for how long (whole seconds) the card asks about, also
// while it waits for another dialog to close (ms 0: none). open: the card is on screen.
// yes: "Yes" was tapped, logged once the card has closed. hiddenAt: the latest time the page
// was hidden (in memory only).
const away = { from: 0, ms: 0, open: false, yes: false, hiddenAt: 0 };

// A built-in character, or one of the user's own (custom-characters.js) that exists right now.
// null for anything else, e.g. a custom character deleted here or in another tab, or any custom
// character while custom characters are off (CUSTOM_CHARACTERS_ON): a saved choice of one is then
// like no choice.
function characterById(id) {
  return CHARACTERS.find((c) => c.id === id) || (CUSTOM_CHARACTERS_ON ? customCharacterById(id) : null);
}

// The character a session runs with. A custom character that was deleted meanwhile (here or in
// another tab) is drawn with the default look and the name the session stored (ghostCharacter),
// so the session keeps running and its summary still shows it. A session that was already running
// with a custom character also keeps it while custom characters are off.
function sessionCharacter(s) {
  return (
    characterById(s.characterId) ||
    customCharacterById(s.characterId) ||
    (isCustomId(s.characterId) ? ghostCharacter(s.characterId, s.characterName, s.style) : null)
  );
}

function showScreen(id) {
  if (id === "setupScreen") {
    updateHowItWorks();
    updateHomeScreenTip();
    refreshProgressTab();
    if (planChosen()) setupPlan.refreshTime();
  }
  if (id !== "setupScreen") stopPreview();
  document.querySelectorAll(".screen").forEach((screen) => {
    screen.hidden = screen.id !== id;
  });
  if (id === "setupScreen") {
    lastNoteOpen = false; // closed on every visit
    renderLastNote(); // once the screen shows: it measures the text
  }
  window.scrollTo(0, 0);
  updateWakeLock();
  updateFocusSound();
}

// Opens a <dialog> and resolves with the value of the button that closed it ("" for Esc).
function ask(dialog) {
  return new Promise((resolve) => {
    dialog.returnValue = "";
    dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true });
    dialog.showModal();
  });
}

// ---------- character images ----------

function setPoseImage(img, character, pose) {
  const fallback = placeholderArt(character, pose);
  if (!character.artPath) {
    img.onerror = null;
    img.src = fallback;
    return;
  }
  img.onerror = () => {
    img.onerror = null;
    img.src = fallback;
  };
  img.src = `${character.artPath}/${pose}.${character.artExt || "png"}`;
}

function preloadArt(character) {
  if (!character.artPath) return;
  for (const pose of POSES) {
    new Image().src = `${character.artPath}/${pose}.${character.artExt || "png"}`;
  }
}

// ---------- reaction engine (shared by every character) ----------

const REACTION_CLASSES = ["react-1", "react-2", "react-3", "react-4", "react-5", "react-good", "react-refocus"];
const stage = { wrap: null, img: null, character: null, reacting: false, reactTimer: 0, blinkTimer: 0 };

function mountStage(character) {
  stopStage();
  const personality = personalityOf(character);
  stage.wrap = $("#sessionStage");
  stage.img = $("#sessionImg");
  stage.character = character;
  for (const name of ["kind", "firm", "strict", "ragebait"]) stage.wrap.classList.toggle(name, personality === name);
  preloadArt(character);
  setPose("initial"); // also sets the alt
  scheduleBlink();
}

// The alt follows the pose (describePose in characters.js), so a screen reader can check the
// character any time. A blink keeps the alt it had, so the alt doesn't change every few seconds.
function setPose(pose) {
  setPoseImage(stage.img, stage.character, pose);
  if (pose !== "blink") stage.img.alt = describePose(stage.character, pose);
}

// pose: "level1".."level5" or "good"; level: 1-5 for distraction reactions, 0 for "good".
// A distraction reaction has two steps: the reaction, then the refocus pose for REFOCUS_MS.
// Both run on stage.reactTimer, so a new reaction, Undo or the end of the session stops either.
function react(pose, level) {
  clearTimeout(stage.reactTimer);
  stage.reacting = true;
  setPose(pose);

  stage.wrap.classList.remove(...REACTION_CLASSES);
  void stage.wrap.offsetWidth; // restarts the CSS animation if the same class is added again
  stage.wrap.classList.add(level ? `react-${level}` : "react-good");

  stage.reactTimer = setTimeout(level ? refocus : endReaction, level ? 2500 + level * 500 : GOOD_REACTION_MS);
}

// Still counts as reacting: no blinks, and the "doing well" pose waits.
function refocus() {
  setPose("refocus");
  stage.wrap.classList.remove(...REACTION_CLASSES);
  stage.wrap.classList.add("react-refocus");
  stage.reactTimer = setTimeout(endReaction, REFOCUS_MS);
}

function endReaction() {
  stage.reacting = false;
  stage.wrap.classList.remove(...REACTION_CLASSES);
  setPose("initial");
}

function scheduleBlink() {
  stage.blinkTimer = setTimeout(() => {
    if (!stage.reacting) {
      setPose("blink");
      setTimeout(() => {
        if (!stage.reacting) setPose("initial");
      }, 160);
    }
    scheduleBlink();
  }, 2500 + Math.random() * 3500);
}

// Ends the reaction that's playing now (the pose is left as it is).
function stopReaction() {
  clearTimeout(stage.reactTimer);
  stage.reacting = false;
  if (stage.wrap) stage.wrap.classList.remove(...REACTION_CLASSES);
}

function stopStage() {
  stopReaction();
  clearTimeout(stage.blinkTimer);
  clearAnnouncement();
}

// ---------- screen reader announcements ----------

// One visually hidden live region (#announcer in index.html, polite). Only for what follows the
// user's own action: a distraction reaction, the category picker appearing, and Undo. The poses
// that come by themselves (doing well, blinks, refocus) and Undo's countdown are never read out,
// so they don't break the user's focus. Nothing is shown on screen, and it's never the character
// speaking: the reactions are described like alt text (describePose in characters.js).
const announcer = { text: "", timer: 0 };

// Emptied first and set a moment later, so the same text is read again on the next tap. Emptied
// again after ANNOUNCE_CLEAR_MS, so swiping through the page later doesn't find old text there.
// Emptying it never cuts off what's being read: only new text is read out.
function announce(text) {
  const region = $("#announcer");
  clearTimeout(announcer.timer);
  announcer.text = text;
  region.textContent = "";
  announcer.timer = setTimeout(() => {
    region.textContent = text;
    announcer.timer = setTimeout(clearAnnouncement, ANNOUNCE_CLEAR_MS);
  }, ANNOUNCE_DELAY_MS);
}

function clearAnnouncement() {
  clearTimeout(announcer.timer);
  announcer.text = "";
  $("#announcer").textContent = "";
}

// ---------- end-of-session chime ----------

let audioContext = null;

// Browsers only allow sound after a tap, so this runs on the Start tap and on every tap
// during a session. It only does something while the audio isn't running (first tap, or
// after a phone call or another app took the audio over). Returns the context, or null.
function unlockAudio() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    if (!audioContext || audioContext.state === "closed") audioContext = new AudioCtx();
    if (audioContext.state !== "running") {
      audioContext.resume().catch(() => {});
      // iOS also wants something played inside the tap: one silent sample.
      const source = audioContext.createBufferSource();
      source.buffer = audioContext.createBuffer(1, 1, 22050);
      source.connect(audioContext.destination);
      source.start(0);
    }
  } catch {
    return null; // no sound, the app works the same
  }
  return audioContext;
}

// Three soft rising notes, about 1 second. Generated, no audio file.
// If the audio was taken over since the last tap, it's resumed first. If that takes
// more than a moment (or never happens), the chime is skipped rather than played late.
function playChime() {
  const ctx = unlockAudio();
  if (!ctx) return;
  const askedAt = Date.now();
  const play = () => {
    if (Date.now() - askedAt > 3000) return;
    const master = ctx.createGain();
    master.gain.value = CHIME_VOLUME;
    master.connect(ctx.destination);
    const t0 = ctx.currentTime + 0.03;
    CHIME_NOTES.forEach((frequency, i) => {
      const start = t0 + i * CHIME_GAP_S;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = frequency;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(1, start + 0.012); // short fade-in, so no click
      gain.gain.exponentialRampToValueAtTime(0.0001, start + CHIME_NOTE_S);
      osc.connect(gain).connect(master);
      osc.start(start);
      osc.stop(start + CHIME_NOTE_S + 0.05);
    });
  };
  if (ctx.state === "running") play();
  else Promise.resolve(ctx.resume()).then(play, () => {}); // old Safari's resume() returns nothing
}

// Time's up, seen as it happens: chime and a short vibration, if the setting is on.
// Nothing here may stop the session from finishing, so errors are swallowed.
function announceEnd() {
  if (!prefs.endSound) return;
  try {
    playChime();
  } catch {
    // no sound: fine
  }
  try {
    if (navigator.vibrate) navigator.vibrate(END_VIBRATION);
  } catch {
    // not supported: fine
  }
}

// ---------- focus sound ----------

// A mix of background sounds during focus time (at most one noise and any number of Ambient sounds,
// each with its own volume), made in js/focus-sound.js and js/focus-sound-worklet.js: the noises, Fan
// and Vacuum are generated, the other Ambient sounds are recordings downloaded when needed. It plays only while a block is running on the session screen: never during a break (Take a
// break or a planned break), on the summary, after giving up, or once another tab has taken the
// session over. It fades in when focus starts or resumes and out when it stops. Nothing plays on page
// load: a tap must allow it first (allowed), and only these taps do: Start (and the
// ragebait warning's Bring it on), Resume, Start now / "Start: 60 min", Continue here and the mute
// button. After a reload during focus the mix waits for the mute button ("Turn sound on"), Resume or
// Start now; other taps on the session screen don't start it.
// muted: the mute button was tapped (the whole mix). Only for this session or plan (memory only): the
// saved choice stays, and the next Start begins unmuted.
// previewing: Preview on the setup screen is playing the mix, until Stop, Start, leaving the setup
// screen, or turning everything off. No time limit.
// loading: the recordings being downloaded (their tiles show it). loadFailed: one couldn't be loaded,
// so its tile was turned off and a line under the tiles says so, until the next tap on a tile.
const FOCUS_FADE_IN_S = 2;
const FOCUS_FADE_OUT_S = 1;
const PREVIEW_FADE_S = 0.3;
const focusSound = {
  player: null, supported: focusSoundSupported(), ambientSupported: focusAmbientSupported(),
  allowed: false, muted: false, previewing: false, loading: new Set(), loadFailed: false,
};

// The noise that's on ("off" without Web Audio).
function activeNoise() {
  return focusSound.supported ? prefs.focusNoise : "off";
}

// The Ambient sounds that are on, in tile order. Without AudioWorklet none play (they stay saved).
function activeAmbients() {
  if (!focusSound.ambientSupported) return [];
  return FOCUS_AMBIENTS.filter((id) => prefs.focusMix[id] && prefs.focusMix[id].on);
}

// At least one layer is on.
function focusSoundOn() {
  return activeNoise() !== "off" || activeAmbients().length > 0;
}

// The mix for the player (setMix in js/focus-sound.js).
function currentFocusMix() {
  const ambients = {};
  for (const id of activeAmbients()) ambients[id] = prefs.focusMix[id].volume;
  return { noise: activeNoise(), noiseVolume: prefs.focusNoiseVolume, ambients };
}

// A focus block is running on screen, so the mix belongs here (if it's on, allowed and unmuted).
function focusTimeShown() {
  return Boolean(!$("#sessionScreen").hidden && session && !session.endedAt && !session.pausedAt);
}

function focusSoundWanted() {
  return focusSoundOn() && focusSound.allowed && !focusSound.muted && focusTimeShown();
}

// Called inside one of the taps listed above: from now on the mix may play on this page.
function allowFocusSound() {
  if (!focusSoundOn()) return;
  focusSound.allowed = true;
  unlockAudio();
}

// Starts or stops the mix to match the state. Called on every screen change and wherever focus
// starts, pauses or ends without one (Take a break, Resume, a block's end, Start now, a question about
// a session that has just stopped: stopAtEnd, rescueFirstPart), so nothing is missed.
// Calling it again changes nothing: a fade that's under way goes on.
function updateFocusSound() {
  updateFocusSoundButton();
  if (!focusSound.player) return;
  focusSound.player.setMix(currentFocusMix());
  if (focusSound.previewing) return;
  if (focusSoundWanted()) focusSound.player.start(FOCUS_FADE_IN_S);
  else focusSound.player.stop(FOCUS_FADE_OUT_S);
}

// The session screen's button: there for the whole session (breaks too, so nothing moves) while at
// least one layer is on. Its label says what a tap does: "Mute sound" while the mix is on, "Turn
// sound on" while muted or not allowed yet (after a reload).
function updateFocusSoundButton() {
  const button = $("#focusSoundButton");
  const shown = focusSoundOn();
  button.hidden = !shown;
  $("#sessionScreen").classList.toggle("has-sound-toggle", shown);
  const on = focusSound.allowed && !focusSound.muted;
  button.classList.toggle("is-off", !on);
  button.setAttribute("aria-label", t(on ? "session.muteSound" : "session.unmuteSound"));
}

function onFocusSoundButtonClick() {
  if (focusSound.allowed && !focusSound.muted) {
    focusSound.muted = true;
  } else {
    focusSound.muted = false;
    allowFocusSound();
  }
  updateFocusSound();
}

// ---------- focus sound: the setup screen ----------

// "Rain", "Brown": a sound's name in the current language (setup.focusSoundRain, …).
function focusSoundName(id) {
  return t(`setup.focusSound${id[0].toUpperCase()}${id.slice(1)}`);
}

// "40%" in the current language's way of writing it ("40 %" in German and French).
function formatPercent(percent) {
  try {
    return new Intl.NumberFormat(I18N.current(), { style: "percent" }).format(percent / 100);
  } catch {
    return `${percent}%`;
  }
}

// The Ambient tiles, built from FOCUS_AMBIENTS (so a new sound needs no HTML). Toggles: any number
// can be on.
function buildAmbientTiles() {
  const box = $("#focusAmbientTiles");
  box.innerHTML = "";
  for (const id of FOCUS_AMBIENTS) {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "chip";
    tile.dataset.sound = id;
    tile.addEventListener("click", () => onAmbientTileClick(id));
    box.append(tile);
  }
}

// Step 3's row ("Brown + Rain" or "Off"), the chips and tiles, a volume row for every layer that's on,
// then Volume (the master) and Preview, all only while at least one layer is on.
function syncFocusSoundSetting() {
  $("#focusSoundSummary").textContent = focusSoundSummary();
  const noise = activeNoise();
  document.querySelectorAll("#focusNoiseChips .chip").forEach((chip) => {
    chip.setAttribute("aria-pressed", String(chip.dataset.sound === noise));
  });
  const ambients = activeAmbients();
  document.querySelectorAll("#focusAmbientTiles .chip").forEach((tile) => {
    const id = tile.dataset.sound;
    const loading = focusSound.loading.has(id) && ambients.includes(id);
    tile.textContent = focusSoundName(id);
    tile.setAttribute("aria-pressed", String(ambients.includes(id)));
    tile.classList.toggle("is-loading", loading);
    if (loading) tile.setAttribute("aria-busy", "true");
    else tile.removeAttribute("aria-busy");
  });
  // Empty (and so not shown, :empty in the CSS) unless a recording couldn't be loaded. A live region:
  // screen readers announce the line when it appears.
  $("#focusLoadError").textContent = focusSound.loadFailed ? t("setup.focusSoundLoadError") : "";
  renderLayerRows();
  $("#focusSoundControls").hidden = !focusSoundOn();
  const slider = $("#focusVolume");
  slider.value = prefs.focusVolume;
  showSliderValue(slider, $("#focusVolumeValue"), prefs.focusVolume);
  $("#focusPreviewButton").textContent = t(focusSound.previewing ? "setup.previewStop" : "setup.preview");
}

function showSliderValue(slider, output, percent) {
  const text = formatPercent(percent);
  output.textContent = text;
  slider.setAttribute("aria-valuetext", text);
}

// One row per layer that's on: the noise first (key "noise", so changing the noise keeps its row and
// its volume), then the Ambient sounds in tile order. Rows are kept while they stay, so a slider being
// dragged is never replaced.
function renderLayerRows() {
  const box = $("#focusLayers");
  const layers = [];
  if (activeNoise() !== "off") layers.push({ key: "noise", id: activeNoise(), volume: prefs.focusNoiseVolume });
  for (const id of activeAmbients()) layers.push({ key: id, id, volume: prefs.focusMix[id].volume });
  const old = new Map([...box.children].map((row) => [row.dataset.key, row]));
  layers.forEach((layer, index) => {
    const row = old.get(layer.key) || createLayerRow(layer.key);
    old.delete(layer.key);
    const name = focusSoundName(layer.id);
    const slider = row.querySelector("input");
    row.querySelector(".layer-name").textContent = name;
    slider.setAttribute("aria-label", t("setup.layerVolume", { sound: name }));
    if (Number(slider.value) !== layer.volume) slider.value = layer.volume;
    showSliderValue(slider, row.querySelector("output"), layer.volume);
    if (box.children[index] !== row) box.insertBefore(row, box.children[index] || null);
  });
  old.forEach((row) => row.remove());
}

function createLayerRow(key) {
  const row = document.createElement("div");
  row.className = "layer-row";
  row.dataset.key = key;
  const id = `focusLayer-${key}`;
  const label = document.createElement("label");
  label.className = "volume-label";
  label.htmlFor = id;
  const name = document.createElement("span");
  name.className = "layer-name";
  const output = document.createElement("output");
  output.htmlFor = id;
  label.append(name, output);
  const slider = document.createElement("input");
  slider.type = "range";
  slider.id = id;
  slider.className = "volume-slider";
  slider.min = FOCUS_VOLUME_MIN;
  slider.max = FOCUS_VOLUME_MAX;
  slider.step = FOCUS_VOLUME_STEP;
  // While dragging: the number and the sound follow at once. Saved on release.
  slider.addEventListener("input", () => setLayerVolume(key, cleanFocusVolume(slider.value, FOCUS_LAYER_DEFAULT), false));
  slider.addEventListener("change", () => setLayerVolume(key, cleanFocusVolume(slider.value, FOCUS_LAYER_DEFAULT), true));
  row.append(label, slider);
  return row;
}

// One layer's volume. Only that layer changes: the others keep theirs.
function setLayerVolume(key, percent, saveNow) {
  if (key === "noise") {
    if (saveNow) savePrefs({ focusNoiseVolume: percent });
    else prefs.focusNoiseVolume = percent;
  } else {
    const focusMix = { ...prefs.focusMix, [key]: { on: true, volume: percent } };
    if (saveNow) savePrefs({ focusMix });
    else prefs.focusMix = focusMix;
  }
  const row = $("#focusLayers").querySelector(`.layer-row[data-key="${key}"]`);
  if (row) showSliderValue(row.querySelector("input"), row.querySelector("output"), percent);
  if (focusSound.player) focusSound.player.setMix(currentFocusMix());
}

// After the noise or a tile changed: heard at once while Preview plays; with everything off,
// Preview stops.
function afterFocusMixChange() {
  if (focusSound.previewing && !focusSoundOn()) stopPreview();
  focusSound.player.setMix(currentFocusMix());
  syncFocusSoundSetting();
}

function onNoiseChipClick(chip) {
  savePrefs({ focusNoise: cleanFocusNoise(chip.dataset.sound) });
  afterFocusMixChange();
}

// On or off. Turned off, a sound keeps its volume for next time; one that has never been on starts at
// FOCUS_LAYER_DEFAULT. A recording turned on starts downloading right away (the tap also makes the
// AudioContext, which decoding needs), so it's usually ready before it's heard; turned off, it's freed.
function onAmbientTileClick(id) {
  const entry = prefs.focusMix[id];
  const on = !(entry && entry.on);
  const focusMix = { ...prefs.focusMix, [id]: { on, volume: entry ? entry.volume : FOCUS_LAYER_DEFAULT } };
  savePrefs({ focusMix });
  focusSound.loadFailed = false;
  afterFocusMixChange();
  if (on && focusIsRecording(id) && unlockAudio()) focusSound.player.prepare(id);
}

// How a recording's download is going (onLoadState in js/focus-sound.js): its tile shows "loading"
// until it's ready. If it fails (no connection, say), its tile is turned off and the line under the
// tiles says so; everything else keeps playing.
function onFocusLoadState(id, state) {
  if (state === "loading") focusSound.loading.add(id);
  else focusSound.loading.delete(id);
  if (state === "failed") {
    const entry = prefs.focusMix[id];
    if (entry && entry.on) savePrefs({ focusMix: { ...prefs.focusMix, [id]: { ...entry, on: false } } });
    focusSound.loadFailed = true;
    afterFocusMixChange();
    updateFocusSound(); // e.g. the mute button goes if that was the only sound on
    return;
  }
  syncFocusSoundSetting();
}

// Preview: plays the whole mix until Stop (this button again), Start, leaving the setup screen or
// turning everything off. Also in the background.
function onPreviewClick() {
  if (focusSound.previewing) {
    stopPreview();
    return;
  }
  if (!focusSoundOn() || !unlockAudio()) return;
  focusSound.previewing = true;
  focusSound.player.setMix(currentFocusMix());
  focusSound.player.start(PREVIEW_FADE_S);
  syncFocusSoundSetting();
}

// Ends a preview (if one is playing): Stop, everything turned off, Start, or the setup screen goes.
function stopPreview() {
  if (!focusSound.previewing) return;
  focusSound.previewing = false;
  if (focusSound.player) focusSound.player.stop(PREVIEW_FADE_S);
  syncFocusSoundSetting();
}

function initFocusSound() {
  if (!focusSound.supported) return; // step 3 stays hidden, and the mute button too
  focusSound.player = createFocusSoundPlayer(() => audioContext, { onLoadState: onFocusLoadState });
  focusSound.player.setMaster(prefs.focusVolume); // from then on the slider keeps it up to date
  focusSound.player.setMix(currentFocusMix());
  $("#focusSoundStep").hidden = false; // step 3 (its panel opens with Change)
  $("#focusAmbientGroup").hidden = !focusSound.ambientSupported;
  buildAmbientTiles();
  document.querySelectorAll("#focusNoiseChips .chip").forEach((chip) => {
    chip.addEventListener("click", () => onNoiseChipClick(chip));
  });
  const slider = $("#focusVolume");
  // The master. While dragging: the number and the sound follow at once. Saved on release.
  slider.addEventListener("input", () => {
    const percent = cleanFocusVolume(slider.value);
    prefs.focusVolume = percent;
    showSliderValue(slider, $("#focusVolumeValue"), percent);
    focusSound.player.setMaster(percent);
  });
  slider.addEventListener("change", () => savePrefs({ focusVolume: cleanFocusVolume(slider.value) }));
  $("#focusPreviewButton").addEventListener("click", onPreviewClick);
  $("#focusSoundButton").addEventListener("click", onFocusSoundButtonClick);
  syncFocusSoundSetting();
}

// Back on the page during focus: if the browser suspended the sound while the page was hidden
// (iPhone does, when the screen locks), it's resumed here. If the browser refuses without a tap,
// the next tap on the session screen resumes it (onSessionInput). No tricks beyond that.
function resumeFocusSoundIfNeeded() {
  if (document.hidden || !audioContext || !focusSoundWanted()) return;
  if (audioContext.state !== "running") audioContext.resume().catch(() => {});
}

// ---------- keep the screen on (Screen Wake Lock API) ----------

// recheck: updateWakeLock was called again while a request was out (e.g. the page was hidden and
// shown again meanwhile), so the lock is checked once more when that request is done.
const wakeLock = { sentinel: null, pending: false, recheck: false };

// Also during a planned break that's still running, so its end sound can play (also while a question
// about the block before it waits, see breakWatch). Not once it's over.
function wakeLockWanted() {
  if (!prefs.keepScreenOn || document.visibilityState !== "visible") return false;
  if (breakWatch.end) return true;
  if ($("#sessionScreen").hidden) return false;
  return Boolean((session && !session.endedAt && !session.pausedAt) || planBreakRunning());
}

// Holds the lock while a session is on screen, releases it everywhere else and during a break
// (a screen that turns off then changes nothing; Resume takes it back). Called on every
// screen change, when the page becomes visible again (the browser drops the lock while it's
// hidden), when it comes back from the back/forward cache (onPageShow) and on taps during a
// session (a reload may be refused until the first tap).
// Unsupported or refused: the session carries on without it (and the note below shows).
async function updateWakeLock() {
  if (!("wakeLock" in navigator)) {
    updateScreenNote();
    return;
  }
  if (!wakeLockWanted()) {
    releaseWakeLock();
    updateScreenNote();
    return;
  }
  if (wakeLock.pending) {
    wakeLock.recheck = true; // checked again when the request that's out is done
    return;
  }
  if (wakeLock.sentinel) return;
  wakeLock.pending = true;
  wakeLock.recheck = false;
  let sentinel = await requestWakeLock();
  // Hidden and shown again while the request was out: the browser may hand over a lock it has
  // already released (its "release" event came before there was a listener). It isn't kept, and
  // if the lock is still wanted it's asked for once more (only once here, so this can't loop).
  if (sentinel && sentinel.released) sentinel = wakeLockWanted() ? await requestWakeLock() : null;
  if (sentinel && !sentinel.released) {
    sentinel.addEventListener("release", () => {
      if (wakeLock.sentinel === sentinel) wakeLock.sentinel = null;
      updateScreenNote();
    });
    wakeLock.sentinel = sentinel;
  }
  wakeLock.pending = false;
  if (!wakeLockWanted()) releaseWakeLock(); // the session ended while the request was out
  const recheck = wakeLock.recheck;
  wakeLock.recheck = false;
  // A call came while the request was out and there's still no lock: one more try. Its request
  // starts at once, so the note below stays as it is meanwhile (no blinking).
  if (recheck && !wakeLock.sentinel && wakeLockWanted()) return updateWakeLock();
  updateScreenNote();
}

// One request; null if refused (no tap yet, battery saver, ...): the session carries on without it.
async function requestWakeLock() {
  try {
    return await navigator.wakeLock.request("screen");
  } catch {
    return null;
  }
}

// "Your screen may turn off" note: a turned-off screen pauses the page, so the chime can't play.
// Shown while a session is on screen with the chime on and the screen lock not held (setting
// off, unsupported, refused, or released and not taken back). While a request is out, or the
// page is hidden (the browser drops the lock then), it stays as it is, so it doesn't blink
// (and move the page) on every tap or return to the page.
function updateScreenNote() {
  const note = $("#screenNote");
  // A planned break counts as running until it's over (its end sound needs the screen on).
  // So does a session that has stopped for a question (stopAtEnd), so nothing moves behind the card.
  const running = !$("#sessionScreen").hidden && Boolean(session || planBreakShown());
  // During a break it doesn't apply (the screen may turn off then): invisible, but it keeps its
  // space, so the screen doesn't move when the break starts or ends. Resume brings it back as it was.
  // The same once a planned break is over (the next block waits for a tap), and once a session has
  // ended, unless its planned break is being watched (breakWatch).
  const paused = running && Boolean(session ? session.pausedAt || (session.endedAt && !breakWatch.end) : !planBreakRunning());
  note.style.visibility = paused ? "hidden" : "";
  if (!running || !prefs.endSound) {
    note.hidden = true;
    return;
  }
  if (paused || wakeLock.pending || document.visibilityState !== "visible") return;
  note.hidden = Boolean(wakeLock.sentinel);
}

// Red note on the new session's screen: storage.sessionNote when the session starts while the
// browser doesn't let the site save anything (startSession). (A first part that Start over couldn't
// save gets its own dialog before the new session: rescueFirstPart.) After SAVE_ERROR_NOTE_MS it
// turns invisible but keeps its space, so nothing on the screen moves while a distraction button may
// be tapped. The next session (enterSession) removes it completely.
function showSaveErrorNote(text) {
  const note = $("#saveErrorNote");
  clearTimeout(saveErrorNoteTimer);
  note.style.visibility = "";
  note.textContent = text; // set when shown, so a screen reader reads it once
  note.hidden = false;
  saveErrorNoteTimer = setTimeout(() => {
    note.style.visibility = "hidden"; // also hides it from screen readers
  }, SAVE_ERROR_NOTE_MS);
}

function hideSaveErrorNote() {
  const note = $("#saveErrorNote");
  clearTimeout(saveErrorNoteTimer);
  note.hidden = true;
  note.textContent = "";
  note.style.visibility = "";
}

function releaseWakeLock() {
  const sentinel = wakeLock.sentinel;
  wakeLock.sentinel = null;
  if (sentinel) sentinel.release().catch(() => {});
}

// Every tap or key press while a session (or a planned break) is running, or while a planned break is
// watched behind a question (after a reload, the tap that answers it allows the break's end sound).
function onSessionInput() {
  const running = !$("#sessionScreen").hidden && ((session && !session.endedAt) || planBreakShown());
  if (!running && !breakWatch.end) return;
  // The focus sound too, once a tap allowed it: after a phone call or another app took the audio
  // over, any tap brings it back. Before that, other taps never start it (see "focus sound").
  if (prefs.endSound || (focusSoundOn() && focusSound.allowed)) unlockAudio();
  updateWakeLock();
}

// ---------- tap guard ----------

// Many taps remove or replace what's under the finger (a dialog closes, the picker hides, Undo
// turns back into Motivate me, the screen changes). The second tap of an accidental double tap
// would then press whatever appeared there, or log a distraction twice. So a click from a tap
// or mouse that comes less than TAP_GUARD_MS after the last accepted one is dropped, wherever it
// lands: no handler runs, no dialog closes, no checkbox toggles. 400 ms: Android's double-tap
// timeout (300 ms from lift to the next touch) plus the second press. A deliberate tap on
// something that just appeared takes longer than that. A dropped click doesn't restart the time.
// Always let through: keyboard and assistive-tech clicks (detail 0), Undo (it may follow a
// distraction tap at once), text fields (a click there does nothing) and the click a <label>
// passes on to its checkbox right after its own.
const TAP_GUARD_MS = 400;
const tapGuard = { lastAt: -Infinity, labelControl: null };

function onGuardedClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  const passes =
    event.detail === 0 ||
    (target && target.closest("#undoButton")) ||
    (target && target.matches("input:not([type=checkbox]):not([type=radio]), textarea, select")) ||
    (target && target === tapGuard.labelControl);
  if (!passes && event.timeStamp - tapGuard.lastAt < TAP_GUARD_MS) {
    event.stopImmediatePropagation();
    event.preventDefault();
    return;
  }
  tapGuard.labelControl = null;
  if (event.detail === 0) return; // a key press doesn't start the time
  tapGuard.lastAt = event.timeStamp;
  const label = target && target.closest("label");
  if (label && label.control) {
    tapGuard.labelControl = label.control;
    setTimeout(() => (tapGuard.labelControl = null)); // the passed-on click comes before this
  }
}

// ---------- duration picker (used on setup and in the restart dialog) ----------

// Empty becomes 25, anything under 1 becomes 1, anything over 240 becomes 240.
function clampMinutes(value) {
  if (String(value).trim() === "") return DEFAULT_MINUTES;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return DEFAULT_MINUTES;
  return Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, n));
}

// The line under the custom field when clampMinutes changes what was typed, "" when it doesn't.
// A number field reports text it can't read as "", so that gets the empty message too.
// The limits are checked on what was typed, before rounding: 0.5 says "Min.", 240.4 says "Max.".
function minutesNote(value) {
  const n = Number(value);
  if (String(value).trim() === "" || !Number.isFinite(n)) return t("duration.setTo", { minutes: DEFAULT_MINUTES });
  if (n > MAX_MINUTES) return t("duration.max", { minutes: MAX_MINUTES });
  if (n < MIN_MINUTES) return t("duration.min", { minutes: MIN_MINUTES });
  const rounded = Math.round(n);
  if (rounded !== n) return t("duration.rounded", { minutes: rounded });
  return "";
}

// Every press (finger, mouse or key) counts up, so a picker can tell whether its last correction
// came from the press going on now: tapping Start leaves the field first, which corrects it.
let pressCount = 0;

// Builds preset chips + a custom number field + the line that says when the field was corrected.
// read() returns the minutes, or null when the tap on Start just corrected the field: then nothing
// starts, so the message can be seen, and the next tap starts with the corrected value. It blocks
// only once per correction, so a click without a press (TalkBack, Voice Access, Switch Access)
// can't get stuck. value() returns the minutes without blocking. clearNote() hides the line.
// relabel() puts its texts in the current language, keeping the typed value (language switch).
// set(minutes) puts a value in the field (an idea, js/ideas.js): its chip shows as picked, and any
// correction message goes away, so the next read() isn't blocked by an earlier correction.
function durationPicker(container, initialMinutes) {
  container.innerHTML = "";

  const chips = document.createElement("div");
  chips.className = "chips";

  // "Custom: [25] min": the words around the field are their own text nodes, so they can be
  // translated without touching the field.
  const custom = document.createElement("label");
  custom.className = "custom-minutes";
  const before = document.createTextNode("");
  const after = document.createTextNode("");
  const input = document.createElement("input");
  input.type = "number";
  input.min = MIN_MINUTES;
  input.max = MAX_MINUTES;
  input.inputMode = "numeric";
  custom.append(before, input, after);
  const relabel = () => {
    before.textContent = `${t("duration.customBefore")} `;
    after.textContent = ` ${t("duration.customAfter")}`;
    chips.querySelectorAll("button").forEach((chip) => {
      chip.textContent = t("duration.chip", { minutes: chip.dataset.minutes });
    });
  };

  // Always in the page (a status line must exist before its text changes to be read out),
  // empty and without height until the field is corrected.
  const note = document.createElement("p");
  note.className = "custom-note muted";
  note.setAttribute("role", "status");
  let correctedAtPress = -1;

  const clearNote = () => {
    note.textContent = "";
  };

  const sync = () => {
    chips.querySelectorAll("button").forEach((chip) => {
      chip.setAttribute("aria-pressed", String(Number(chip.dataset.minutes) === Number(input.value)));
    });
  };

  // Shows the value that will really be used. Returns true if it differs from what was typed.
  const correct = () => {
    const text = minutesNote(input.value);
    input.value = clampMinutes(input.value);
    sync();
    if (!text) return false;
    note.textContent = "";
    note.textContent = text; // re-set so screen readers announce it again
    correctedAtPress = pressCount;
    return true;
  };

  for (const minutes of DURATION_PRESETS) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.dataset.minutes = minutes;
    chip.addEventListener("click", () => {
      input.value = minutes;
      sync();
      clearNote();
    });
    chips.append(chip);
  }

  relabel();
  input.value = initialMinutes;
  // While typing the line only goes away (once the value is valid), it never appears.
  input.addEventListener("input", () => {
    sync();
    if (!minutesNote(input.value)) clearNote();
  });
  input.addEventListener("change", correct);
  // Inside a dialog form, Enter would press the first button ("Continue") by accident.
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") event.preventDefault();
  });
  sync();

  container.append(chips, custom, note);
  return {
    // correct() here too: some browsers don't take focus from the field when a button is tapped.
    read: () => {
      if (correct() || correctedAtPress === pressCount) {
        correctedAtPress = -1; // blocked once: the next read starts, even without a new press
        return null;
      }
      return clampMinutes(input.value);
    },
    value: () => clampMinutes(input.value),
    set: (minutes) => {
      input.value = clampMinutes(minutes);
      sync();
      clearNote();
      correctedAtPress = -1;
    },
    clearNote,
    relabel,
  };
}

// ---------- can this browser save? ----------

// Runs the test write (storageWorks in history-store.js) and shows or hides the setup screen note.
// Called at start-up, when a session starts, and when the page is shown again. Returns the result.
function checkStorage() {
  const ok = storageWorks();
  updateSetupStorageNote(ok);
  return ok;
}

// Only changes something when the result changed, and the text is set when the note appears, so a
// screen reader reads it once, not on every check. The note sits at the top of the setup screen:
// if the page is scrolled down, it's scrolled by the note's height, so what's on screen stays put.
// (Browsers with scroll anchoring already keep it in place: the difference is 0 there.)
function updateSetupStorageNote(ok) {
  const note = $("#setupStorageNote");
  if (note.hidden === ok) return;
  const anchor = $("#characterStep");
  const before = anchor.getBoundingClientRect().top;
  note.textContent = ok ? "" : t("storage.setupNote");
  note.hidden = ok;
  if ($("#setupScreen").hidden || window.scrollY === 0) return;
  const moved = anchor.getBoundingClientRect().top - before;
  if (moved) window.scrollBy(0, moved);
}

// ---------- setup screen ----------

let setupPicker = { read: () => prefs.minutes, value: () => prefs.minutes, set() {}, clearNote() {}, relabel() {} };
// The plan builder (planBuilder in js/plans.js), only while plans are on.
let setupPlan = null;

// "Plan" is picked in step 2 (and plans are on): Start starts the plan.
function planChosen() {
  return Boolean(PLANS_ON && prefs.usePlan && setupPlan);
}

// Step 2's "Single block | Plan" toggle. While plans are off it stays hidden and the duration
// picker shows, whatever the prefs say.
function bindDurationKind() {
  if (!PLANS_ON) return;
  setupPlan = planBuilder($("#planBuilder"), cleanPlanRows(prefs.plan), (rows) => {
    savePrefs({ plan: { rows } });
  });
  const toggle = $("#durationKind");
  toggle.hidden = false;
  toggle.querySelectorAll(".segmented-option").forEach((button) => {
    button.addEventListener("click", () => {
      const usePlan = button.dataset.kind === "plan";
      // The first time Plan is picked, the first-time plan is saved too, so it comes back next time.
      savePrefs(usePlan && !prefs.plan ? { usePlan, plan: { rows: setupPlan.rows() } } : { usePlan });
      syncDurationKind();
    });
  });
  syncDurationKind();
  // "ends around 17:13" follows the clock while the setup screen shows.
  setInterval(() => {
    if (planChosen() && !$("#setupScreen").hidden && !document.hidden) setupPlan.refreshTime();
  }, 15 * 1000);
}

function syncDurationKind() {
  const usePlan = planChosen();
  $("#durationKind").querySelectorAll(".segmented-option").forEach((button) => {
    button.setAttribute("aria-pressed", String((button.dataset.kind === "plan") === usePlan));
  });
  $("#setupDuration").hidden = usePlan;
  $("#planBuilder").hidden = !usePlan;
  if (usePlan) setupPlan.refreshTime();
}

// Ideas (js/ideas.js): the button on step 2's title row and its sheet. Tapping an idea sets it in
// step 2; its panel's "Start session" sets it and then runs the same Start as the main button, so
// every check there still applies (no character, an older or unsaved session, the ragebait
// warning, storage). If that Start stops, step 2 keeps the idea.
function bindIdeas() {
  initIdeas({
    button: $("#ideasButton"),
    onPick: (idea) => {
      applyIdea(idea);
      announce(t("ideas.applied", { name: t(`ideas.${idea.id}.name`) }));
    },
    // No announcement here: a session that starts moves focus and is read out at once, and a Start
    // that stops has its own message (e.g. "Pick a character first.").
    onStart: (idea) => {
      applyIdea(idea);
      onStartClick();
    },
  });
}

// Puts an idea into step 2 and saves it like a change made there by hand. A single block: the
// toggle on "Single block", the picker on its minutes (its chip picked, any correction message
// gone). A plan: the toggle on "Plan" and the builder's rows replaced (timeline and "ends around"
// follow). While plans are off only the minutes are saved: the saved usePlan stays as it was.
function applyIdea(idea) {
  if (idea.kind === "plan") {
    if (!setupPlan) return; // plan ideas aren't listed while plans are off
    setupPlan.setRows(ideaRows(idea));
    savePrefs({ usePlan: true, plan: { rows: setupPlan.rows() } });
  } else {
    setupPicker.set(idea.minutes);
    savePrefs(PLANS_ON ? { usePlan: false, minutes: idea.minutes } : { minutes: idea.minutes });
  }
  if (PLANS_ON) syncDurationKind();
}

// Saves only the given fields on top of what's saved now, so a field another tab changed since
// this page loaded isn't undone. This page's copy fills in fields that were never saved, so the
// saved prefs stay complete. Only the given fields change in this page's copy: the others stay
// as this page shows them.
function savePrefs(changes) {
  Object.assign(prefs, changes);
  // A damaged saved field (cleanPrefs) isn't written back: this page's clean copy takes its place.
  const next = Object.assign({}, prefs, cleanPrefs(savedPrefs(), true), changes);
  delete next.style; // see prefs above
  delete next.focusSound; // see prefs above
  save(PREFS_KEY, next);
}

// Shown on the setup screen until "Got it" is tapped. The header button brings it back without
// changing the pref, so after that it only shows again when asked for.
function updateHowItWorks() {
  $("#howItWorks").hidden = prefs.howItWorksDismissed;
}

// Header button: show the card and move focus to its heading, so a screen reader reads it out.
function openHowItWorks() {
  $("#howItWorks").hidden = false;
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  $("#howItWorks").scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  $("#howItWorksTitle").focus({ preventScroll: true });
}

// Focus goes to the header button: the "Got it" button disappears, and that's where the card comes back from.
function dismissHowItWorks() {
  savePrefs({ howItWorksDismissed: true });
  $("#howItWorks").hidden = true;
  $("#howItWorksLink").focus();
}

// iPhone/iPad Safari only (see iosSafariNotInstalled in history-store.js), and only once
// there's at least one finished session to lose. "Got it" hides it for good.
function updateHomeScreenTip() {
  $("#homeScreenTip").hidden =
    prefs.homeScreenTipDismissed || !iosSafariNotInstalled() || loadHistory().length === 0;
}

function dismissHomeScreenTip() {
  savePrefs({ homeScreenTipDismissed: true });
  $("#homeScreenTip").hidden = true;
}

// ---------- setup: the Progress tab's streak ----------

// The pill on the Progress tab: the current streak, from the same calculation as the Progress page
// (calcStreaks and renderStreakPill in history-store.js). Drawn when the setup screen shows, when the
// page is shown again, after a history change in another tab, on a language switch, and just after
// local midnight while the page stays open (a streak can end, or yesterday's can stop counting).
let streakMidnightTimer = 0;

function refreshProgressTab() {
  renderStreakPill(calcStreaks(loadHistory(), Date.now()).current);
  scheduleStreakMidnight();
}

// Like scheduleMidnightRedraw in history.js: one second after the next local midnight. A sleeping
// phone or a timezone change can make it late or early: showing the page again checks anyway.
function scheduleStreakMidnight() {
  clearTimeout(streakMidnightTimer);
  const nextMidnight = addDays(startOfDay(Date.now()), 1);
  streakMidnightTimer = setTimeout(() => {
    if ($("#setupScreen").hidden) scheduleStreakMidnight(); // drawn again when the setup screen shows
    else refreshProgressTab();
  }, nextMidnight.getTime() - Date.now() + 1000);
}

// ---------- setup: the picked character, the focus sound row and Settings ----------

// artKey: the character (and, for a custom one, its look) whose image the row shows, so the image is
// only set again when that changes.
const pickedRow = { artKey: null };

// Step 1's row: art, name and personality badge of the picked character. No valid character (a first
// visit, a deleted custom character, custom characters off): no row, and the grid is open.
function updatePickedCharacter() {
  const character = characterById(prefs.characterId);
  $("#pickedCharacter").hidden = !character;
  if (!character) {
    pickedRow.artKey = null;
    setCharacterGridOpen(true);
    return;
  }
  const artKey = character.custom ? `${character.id}/${LOOK_FIELDS.map((f) => character.look[f]).join("|")}` : character.id;
  if (pickedRow.artKey !== artKey) {
    setPoseImage($("#pickedCharacterImg"), character, "initial");
    pickedRow.artKey = artKey;
  }
  $("#pickedCharacterName").textContent = character.name;
  const badge = $("#pickedCharacterBadge");
  badge.className = `badge badge-${character.group}`;
  badge.textContent = GROUPS[character.group].label;
}

function characterGridOpen() {
  return !$("#characterGrid").hidden;
}

// Opens or closes the grid under the row; Change says "Done" while it's open. Without a row (no
// character picked) the grid is always open.
function setCharacterGridOpen(open) {
  const show = open || $("#pickedCharacter").hidden;
  $("#characterGrid").hidden = !show;
  const button = $("#characterChange");
  button.setAttribute("aria-expanded", String(show));
  button.textContent = t(show ? "common.done" : "setup.change");
}

// Step 3's row: the names of what's on, noise first, then the Ambient sounds in tile order, joined
// with " + ": at most 3 names, then "+N" for the rest ("Brown + Rain + Birds +2"). "Off" when nothing is on.
const FOCUS_SUMMARY_NAMES = 3;

function focusSoundSummary() {
  const names = [];
  if (activeNoise() !== "off") names.push(focusSoundName(activeNoise()));
  for (const id of activeAmbients()) names.push(focusSoundName(id));
  if (names.length === 0) return t("setup.focusSoundOff");
  const shown = names.slice(0, FOCUS_SUMMARY_NAMES).join(" + ");
  return names.length > FOCUS_SUMMARY_NAMES ? `${shown} +${names.length - FOCUS_SUMMARY_NAMES}` : shown;
}

function focusSoundOpen() {
  return !$("#focusSoundSetting").hidden;
}

// Opens or closes the Focus sound panel; Change says "Done" while it's open. Closing it stops a
// Preview that's playing.
function setFocusSoundOpen(open) {
  $("#focusSoundSetting").hidden = !open;
  const button = $("#focusSoundChange");
  button.setAttribute("aria-expanded", String(open));
  button.textContent = t(open ? "common.done" : "setup.change");
  if (!open) stopPreview();
}

// The mode on the right of the Settings summary ("Simple" / "Advanced").
function updateSettingsMode() {
  $("#settingsMode").textContent = modeName(prefs.mode);
}

// At start-up: the grid is closed if a character is picked, the Focus sound panel and Settings are
// closed (Settings is closed by the HTML: <details> without open).
function bindSetupToggles() {
  updatePickedCharacter();
  setCharacterGridOpen(false);
  setFocusSoundOpen(false);
  updateSettingsMode();
  $("#characterChange").addEventListener("click", () => setCharacterGridOpen(!characterGridOpen()));
  $("#focusSoundChange").addEventListener("click", () => setFocusSoundOpen(!focusSoundOpen()));
}

// Scrolls an element into view only if it isn't fully on screen already (above the sticky Start: the
// page's scroll-padding-bottom keeps that space free).
function bringIntoView(element) {
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  element.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "nearest" });
}

// A restore from the browser's back/forward cache (e.g. Back from history.html after deleting
// sessions there) shows the page without showScreen, so the streak on the Progress tab is checked
// again here.
// It also checks whether another tab started a session meanwhile (see checkSessionElsewhere), and
// takes the screen lock back if a session is on screen (see updateWakeLock).
// Every pageshow ends the "unloading" state set by pagehide (see "leave reminder").
function onPageShow(event) {
  leaveReminder.unloading = false;
  if (!event.persisted) return;
  if (heldCopyRemoved()) {
    location.reload(); // like onPrefsRemoved: this page still has it in memory
    return;
  }
  checkStorage(); // site data may have been allowed or blocked meanwhile
  syncAwayQuestion(); // may have been changed in another tab meanwhile
  if (!$("#setupScreen").hidden) {
    renderCustomList(); // characters made, edited or deleted on another page meanwhile
    updatePickedCharacter();
    refreshProgressTab();
    renderLastNote(); // e.g. its session was deleted on the Progress page
  }
  checkSessionElsewhere();
  updateWakeLock(); // the browser dropped the screen lock while the page was away
}

// Delete all data (Backup on the history page, deleteAllData in history-store.js) removes every ct_
// key, ct_prefs_v1 last. This tab still holds the old prefs in memory (and maybe a summary or a held
// "Couldn't save" session), and savePrefs would write the old settings back on the next tap. So once
// ct_prefs_v1 is removed in another tab (only Delete all data does that) or all storage is cleared, a
// tab without a running session or plan reloads and starts like a first visit, like the tab that
// deleted. A tab whose session or plan runs (only in a race: Delete all data is disabled while one
// runs) keeps going.
function onPrefsRemoved(event) {
  if (event.key !== null && (event.key !== PREFS_KEY || event.newValue !== null)) return;
  if ((session && !session.endedAt) || plan) return;
  location.reload();
}

// The history changed in another tab (a session saved or deleted there): the streak on the
// Progress tab and the last note follow, the note also when only the notes changed. null: all
// storage was cleared.
function onHistoryStorage(event) {
  if ($("#setupScreen").hidden) return;
  const history = event.key === HISTORY_KEY || event.key === null;
  if (history) refreshProgressTab();
  if (history || (notesOn() && event.key === NOTES_KEY)) renderLastNote();
}

function renderCharacterList() {
  const list = $("#characterList");
  list.innerHTML = "";
  for (const character of CHARACTERS) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "char-card";
    card.dataset.id = character.id;
    card.setAttribute("aria-pressed", String(prefs.characterId === character.id));
    card.innerHTML = `
      <img alt="">
      <span class="char-name">${character.name}</span>
      <span class="badge badge-${character.group}">${GROUPS[character.group].label}</span>
      <span class="char-tagline">${character.tagline}</span>`;
    setPoseImage(card.querySelector("img"), character, "initial");
    card.addEventListener("click", () => onCharacterTap(character));
    list.append(card);
  }
  if (CUSTOM_CHARACTERS_ON) list.append(createCard());
  renderCustomList();
}

// ---------- your own characters ----------

// "Create your own": always the last card of the main grid. It opens the editor, unless the
// user already has CUSTOM_LIMIT characters: then it says so and does nothing.
// (While CUSTOM_PAID is false it's free for everyone and says "Free during launch".)
function createCard() {
  const card = document.createElement("button");
  card.type = "button";
  card.id = "createCard";
  card.className = "char-card create-card";
  const img = document.createElement("img");
  img.alt = "";
  img.src = createCardArt();
  const name = document.createElement("span");
  name.className = "char-name";
  name.textContent = CUSTOM_TEXTS.createTitle;
  const tagline = document.createElement("span");
  tagline.className = "char-tagline";
  card.append(img, name);
  if (!CUSTOM_PAID) {
    const badge = document.createElement("span");
    badge.className = "badge badge-free";
    badge.textContent = CUSTOM_TEXTS.freeBadge;
    card.append(badge);
  }
  card.append(tagline);
  updateCreateCard(card);
  card.addEventListener("click", () => {
    if (card.getAttribute("aria-disabled") !== "true") location.href = "avatar.html";
  });
  return card;
}

function updateCreateCard(card = $("#createCard")) {
  if (!card) return;
  const full = loadCustomCharacters().length >= CUSTOM_LIMIT;
  card.querySelector(".char-tagline").textContent = full ? CUSTOM_TEXTS.limit : CUSTOM_TEXTS.createTagline;
  if (full) card.setAttribute("aria-disabled", "true");
  else card.removeAttribute("aria-disabled");
}

// "Your characters": the same cards as the main grid (picture, name, personality badge), each
// with Edit and Delete under it. A character still in its 10 minutes (customEditMsLeft) shows the
// time left under its card; a final one has Rename instead of Edit (the same editor link, which
// then only renames). Every name is set as plain text, never as HTML. If focus was in the list, it
// goes back to the same button of the same character after the rebuild.
// Never shown while custom characters are off (CUSTOM_CHARACTERS_ON).
function renderCustomList() {
  const list = $("#customList");
  if (!CUSTOM_CHARACTERS_ON) {
    list.innerHTML = "";
    $("#customSection").hidden = true;
    return;
  }
  const focused = document.activeElement;
  const refocus = list.contains(focused)
    ? { id: focused.closest("[data-id]").dataset.id, role: focused.dataset.role }
    : null;
  list.innerHTML = "";
  customCountdowns.length = 0;
  const characters = loadCustomCharacters();
  const now = Date.now();
  $("#customSection").hidden = characters.length === 0;
  for (const character of characters) {
    const editable = customEditMsLeft(character, now) > 0;
    const item = document.createElement("div");
    item.className = "custom-item";
    item.dataset.id = character.id;
    item.classList.toggle("selected", prefs.characterId === character.id);

    const card = document.createElement("button");
    card.type = "button";
    card.className = "char-card";
    card.dataset.id = character.id;
    card.dataset.role = "select";
    card.setAttribute("aria-pressed", String(prefs.characterId === character.id));
    const img = document.createElement("img");
    img.alt = "";
    const name = document.createElement("span");
    name.className = "char-name";
    name.textContent = character.name;
    const badge = document.createElement("span");
    badge.className = `badge badge-${character.group}`;
    badge.textContent = GROUPS[character.group].label;
    card.append(img, name, badge);
    setPoseImage(img, character, "initial");
    card.addEventListener("click", () => onCharacterTap(character));

    const actions = document.createElement("div");
    actions.className = "custom-actions";
    const edit = document.createElement("a");
    edit.className = "btn compact";
    edit.href = `avatar.html?id=${encodeURIComponent(character.id)}`;
    edit.textContent = editable ? t("common.edit") : t("character.rename");
    edit.dataset.role = "edit";
    edit.setAttribute("aria-label", t(editable ? "character.editLabel" : "character.renameLabel", { name: character.name }));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn compact";
    remove.textContent = t("common.delete");
    remove.dataset.role = "delete";
    remove.setAttribute("aria-label", t("character.deleteLabel", { name: character.name }));
    remove.addEventListener("click", () => confirmDeleteCustom(character));
    actions.append(edit, remove);

    item.append(card);
    if (editable) item.append(customCountdown(character));
    item.append(actions);
    list.append(item);
  }
  updateCreateCard();
  tickCustomCountdowns();
  if (refocus) {
    const item = list.querySelector(`.custom-item[data-id="${CSS.escape(refocus.id)}"]`);
    const target = item && item.querySelector(`[data-role="${refocus.role}"]`);
    if (target) target.focus({ preventScroll: true });
    else focusAfterRemoval(refocus.id, characters);
  }
}

// The time left under a card: "Time left to make changes: 9:41" every second (hidden from screen
// readers), and the same in whole minutes for them ("… 10 min"), which changes once a minute and
// is never announced by itself.
const customCountdowns = []; // { character, time, minutes } of the cards on screen
let customCountdownTimer = 0;

function customCountdown(character) {
  const line = document.createElement("p");
  line.className = "custom-countdown";
  const time = document.createElement("span");
  time.setAttribute("aria-hidden", "true");
  const minutes = document.createElement("span");
  minutes.className = "visually-hidden";
  line.append(time, minutes);
  customCountdowns.push({ character, time, minutes });
  return line;
}

// One timer for all the cards, only while one of them has time left, timed to the next whole
// second. When a character's time runs out (also in a tab that was asleep: it runs again as soon
// as the page is shown), the list is built again: that card gets Rename.
function tickCustomCountdowns() {
  clearTimeout(customCountdownTimer);
  if (customCountdowns.length === 0) return;
  const now = Date.now();
  let next = 1000;
  for (const countdown of customCountdowns) {
    const left = customEditMsLeft(countdown.character, now);
    if (left <= 0) {
      renderCustomList();
      return;
    }
    countdown.time.textContent = CUSTOM_TEXTS.timeLeft(formatEditTime(left));
    const text = CUSTOM_TEXTS.timeLeft(t("time.min", { minutes: editMinutesLeft(left) }));
    if (countdown.minutes.textContent !== text) countdown.minutes.textContent = text;
    next = Math.min(next, left % 1000 || 1000);
  }
  customCountdownTimer = setTimeout(tickCustomCountdowns, next);
}

// Focus goes to the next character's card (or the one before), or to "Create your own" if none is left.
function focusAfterRemoval(removedId, before) {
  const index = before.findIndex((c) => c.id === removedId);
  const cards = $("#customList").querySelectorAll(".char-card");
  const next = cards[Math.min(Math.max(index, 0), cards.length - 1)];
  (next || $("#createCard")).focus({ preventScroll: true });
}

// Delete on a card: asks first. Past sessions stay in the history (with the name they stored).
// The saved list is read again right here, so a character saved or edited in another tab meanwhile
// is kept. If it was the chosen character, nothing is chosen any more (like a first visit).
async function confirmDeleteCustom(character) {
  $("#deleteCharacterTitle").textContent = t("character.deleteTitle", { name: character.name });
  if ((await ask($("#deleteCharacterDialog"))) !== "delete") return;
  const before = loadCustomCharacters();
  const kept = before.filter((c) => c.id !== character.id);
  if (kept.length !== before.length && !saveCustomCharacters(kept)) return; // storage refused: nothing changed
  if (prefs.characterId === character.id) savePrefs({ characterId: null });
  renderCustomList();
  focusAfterRemoval(character.id, before);
  updatePickedCharacter(); // no row any more if it was the picked one (the grid stays open)
}

// The custom characters changed in another tab (or the editor): the cards and the picked row follow
// (a picked character deleted there: no row, the grid opens).
// A session running here keeps the character it started with. null: all storage was cleared.
function onCustomStorage(event) {
  if (event.key !== CUSTOM_KEY && event.key !== null) return;
  if ($("#setupScreen").hidden) return;
  renderCustomList();
  updatePickedCharacter();
}

// Back from the editor after creating a character (./?picked=custom-…): it's picked like a tap on
// its card (no warning: a ragebait one asks on Start): the row shows it, the grid closes and focus
// goes to Change, which is scrolled into view. The address is then cleaned up, so a reload doesn't
// pick it again.
function pickNewCharacter() {
  const params = new URLSearchParams(location.search);
  const id = params.get("picked");
  if (id === null) return;
  history.replaceState(null, "", location.pathname + location.hash);
  if (!CUSTOM_CHARACTERS_ON) return;
  const character = customCharacterById(id);
  if (!character) return;
  onCharacterTap(character);
  $("#characterChange").scrollIntoView({ block: "center" });
}

// Updates the selection in place: rebuilding the cards would move keyboard and screen reader
// focus away from the card that was just tapped.
function updateCharacterCards() {
  $("#characterStep").querySelectorAll(".char-card[data-id]").forEach((card) => {
    card.setAttribute("aria-pressed", String(card.dataset.id === prefs.characterId));
  });
  $("#customList").querySelectorAll(".custom-item").forEach((item) => {
    item.classList.toggle("selected", item.dataset.id === prefs.characterId);
  });
}

// A tap on a card just selects it, ragebait ones too: their warning shows on Start (confirmRagebait).
// The row shows it, the grid closes and focus moves to Change (preventScroll: the row is just above
// the grid, so the page doesn't jump), so keyboard and screen reader users aren't left on a card that
// is gone.
function onCharacterTap(character) {
  savePrefs({ characterId: character.id });
  $("#characterError").hidden = true;
  updateCharacterCards();
  updatePickedCharacter();
  setCharacterGridOpen(false);
  $("#characterChange").focus({ preventScroll: true });
}

function bindChoiceGroups() {
  document.querySelectorAll(".choice-group").forEach((group) => {
    const key = group.dataset.pref;
    const buttons = group.querySelectorAll(".choice");
    const sync = () => buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === prefs[key])));

    buttons.forEach((button) => {
      button.addEventListener("click", () => {
        savePrefs({ [key]: button.dataset.value });
        sync();
        updateSettingsMode();
      });
    });
    sync();
  });
}

function bindSettingChecks() {
  document.querySelectorAll(".session-settings input[data-pref]").forEach((check) => {
    const key = check.dataset.pref;
    check.checked = Boolean(prefs[key]);
    check.addEventListener("change", () => {
      savePrefs({ [key]: check.checked });
      if (key === "awayQuestion") syncAwayQuestion();
    });
  });
  syncAwayQuestion(); // its hint
  $("#testSoundButton").addEventListener("click", playChime);
}

function scrollToStep(step) {
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  step.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
}

// Start session.
async function onStartClick() {
  const character = characterById(prefs.characterId);
  if (!character) {
    setCharacterGridOpen(true); // always open without a character; kept here in case
    const error = $("#characterError");
    error.hidden = false;
    error.textContent = "";
    error.textContent = t("setup.pickFirst"); // re-set so screen readers announce it again on every tap
    scrollToStep($("#characterStep"));
    return;
  }
  const usePlan = planChosen();
  if (!usePlan) {
    const minutes = setupPicker.read();
    if (minutes === null) {
      // This tap corrected the custom field: its message shows first. The sticky Start can be
      // tapped from anywhere on the page, so step 2's field and message are brought into view if
      // they aren't on screen. Focus stays on the button.
      bringIntoView($("#setupDuration"));
      return;
    }
    // The setup picker is kept, so the message would still be there after the session.
    setupPicker.clearNote();
    savePrefs({ minutes });
  }
  if (prefs.endSound) unlockAudio(); // this tap is what allows the chime later
  stopPreview();
  focusSound.muted = false; // a new start is unmuted, whatever the last session did
  allowFocusSound(); // and the focus sound, which fades in once the session is on screen
  // A finished session whose save failed is still held here, or its copy is still in ct_session_v1:
  // never dropped without a choice.
  if (!(await confirmDropAllUnsaved())) return;
  // The intention is read now, at the tap, and travels with the choice (also through the question
  // about an older session and pendingStart). The field is cleared once the session has started.
  const choice = {
    character, usePlan, mode: prefs.mode, minutes: prefs.minutes, blocks: usePlan ? expandPlan(setupPlan.rows()) : null,
    intention: readIntention(),
  };
  // An older session or plan is still saved: asked about first (the ragebait warning only comes if
  // the new one is chosen).
  if (olderSaved()) {
    askAboutOlder(choice);
    return;
  }
  // After every check that can stop the start, so nobody accepts and then gets an error. While the
  // warning is open nothing else can be tapped (a modal dialog), and another tab may start a
  // session meanwhile: that's checked again after it (an accepted warning isn't asked again).
  if (needsRagebaitWarning(character)) {
    if (!(await confirmRagebait(character))) return;
    if (olderSaved()) {
      askAboutOlder(choice);
      return;
    }
  }
  if (!(await takeControl(false))) {
    showElsewhere();
    return;
  }
  if (session || plan) return; // a quick second tap: already started
  // Another tab's session ended while a question was open here, and its save failed: asked about too.
  // From here on the lock keeps other tabs from ending one.
  if (stillUnsaved()) {
    releaseControl();
    onStartClick();
    return;
  }
  startChosen(choice);
}

// The start chosen on the setup screen: { character, usePlan, mode, minutes, blocks, intention }.
// Every new start comes here (Start, Start from the Ideas sheet, and a start that waited for an older
// session to end, startPending), always with every check passed and the lock held.
// With "One breath before the start" on (breathWanted), the breath view shows first (js/breath.js).
// Nothing that must run inside the user's tap is moved after it: unlockAudio and allowFocusSound
// already ran in the tap (onStartClick, or "Bring it on" in the ragebait warning), and the focus sound
// only fades in once the session is on screen. Back / Esc, hiding the page, or another tab's Continue
// here cancel it: the lock is freed and the setup screen stays, nothing is saved or counted, and the
// typed intention is still in its field. Skip starts at once. So startedAt is when the timer really
// starts, after the breath. Start over and a plan's next block never come here: no breath for them.
async function startChosen(choice) {
  if (breathWanted()) {
    const takeovers = control.takeovers;
    const result = await runBreath();
    if (control.takeovers !== takeovers) return; // another tab took it over: loseControl showed the notice
    if (result === "cancel") {
      releaseControl();
      if ($("#setupScreen").hidden) {
        renderCharacterList();
        showScreen("setupScreen");
      }
      return;
    }
    if (session || plan) return;
  }
  beginChosen(choice);
}

// Whether the breath shows before a new start. typeof: js/breath.js can be missing from a
// mixed-version cache; the session then simply starts.
function breathWanted() {
  return typeof BREATH_ON === "boolean" && BREATH_ON && prefs.breathBeforeStart && typeof runBreath === "function";
}

// The start itself. The character pick is counted here, not in startSession(): Start over and a plan's
// next block are not a new choice, and neither is Continue it in the question about an older session
// (and a cancelled breath isn't a start). A plan counts once, however many blocks it has.
function beginChosen(choice) {
  countCharacterPick(choice.character);
  clearIntentionField();
  if (choice.usePlan) startPlan(choice.character, choice.mode, choice.blocks, choice.intention);
  else startSession(choice.character, choice.mode, choice.minutes, choice.intention);
}

// ---------- an unfinished session at Start (see "One tab at a time" in the README) ----------

// A session (or plan) saved by another tab is never replaced without asking. If its tab still runs
// it (that tab holds the lock), the notice shows. If its tab was closed, a small question comes
// first: "You have an unfinished session" (Continue it / End it and start the new one), or for a
// single session that ran out meanwhile "Your last session ended while you were away" (Show it /
// Start the new one). Esc / Back is always the first button: nothing ends, nothing starts. Without
// Web Locks the tabs can't tell, so Start works as it always has (the new session replaces it).
function olderSaved() {
  return Boolean(locks && (savedRunningSession() || savedActivePlan()));
}

// A start chosen while an older session or plan was ended for it: { character, usePlan, mode,
// minutes, blocks }. Set by "End it and start the new one" (or "Start the new one") while the older
// one ends the normal way; whatever ends it (finishSession, finishPlan, Discard in "Welcome back")
// then starts this instead of showing a summary (startPending). In memory only: a reload drops it.
let pendingStart = null;

// The lock is taken first, so the older one can't be taken over or ended elsewhere while the question
// is open; a reload frees it again, with nothing ended and nothing started.
async function askAboutOlder(choice) {
  const dialog = $("#olderDialog");
  if (dialog.open) return;
  if (!(await takeControl(false))) {
    showElsewhere();
    return;
  }
  if (session || plan || dialog.open) return; // a quick second tap
  const takeovers = control.takeovers;
  const savedPlan = savedActivePlan(); // first: it also clears a block that was already finished
  const saved = savedRunningSession();
  let answer = "new"; // it ended meanwhile: nothing to ask
  if (saved || savedPlan) {
    fillOlderDialog(saved, savedPlan);
    answer = await ask(dialog);
    if (control.takeovers !== takeovers) return; // another tab's Continue here took it (loseControl)
  }
  if (answer !== "new") {
    if (resumeSavedSession()) return; // exactly as a reload would, time away card and all
    releaseControl();
    renderCharacterList();
    showScreen("setupScreen");
    return;
  }
  if (needsRagebaitWarning(choice.character)) {
    const accepted = await confirmRagebait(choice.character);
    if (control.takeovers !== takeovers) return;
    if (!accepted) {
      releaseControl(); // nothing was ended: the older one is still saved
      return;
    }
  }
  endOlderThenStart(choice);
}

// The question's texts. "12 min left" is the session time still to go, rounded up to whole minutes
// (the clock went on after its tab was closed, unless it's paused); a custom character shows the
// name the session stored, also when it was deleted (sessionCharacter).
function fillOlderDialog(saved, savedPlan) {
  const now = Date.now();
  const min = (ms) => t("time.min", { minutes: Math.max(1, Math.ceil(ms / MIN)) });
  const ranOut = saved && !saved.pausedAt && now >= effectiveEnd(saved);
  const ended = ranOut && !savedPlan; // a plan whose block ran out goes on: it's still unfinished
  let text;
  if (savedPlan) {
    const name = sessionCharacter(savedPlan).name;
    const total = savedPlan.blocks.length;
    const n = savedPlan.index + 1;
    if (!saved) {
      const breakLeft = planBreakEnd(savedPlan) - now;
      text = breakLeft > 0
        ? t("older.textBreak", { name, n: savedPlan.index, total, left: min(breakLeft) })
        : t("older.textNext", { name, n, total });
    } else if (ranOut) {
      text = t("older.textBlockEnded", { name, n, total, ago: formatTimeAgo(now - effectiveEnd(saved)) });
    } else {
      const left = min(savedDurationMs(saved) - activeElapsed(saved, now));
      text = t(saved.pausedAt ? "older.textBlockPaused" : "older.textBlock", { name, n, total, left });
    }
  } else {
    const name = sessionCharacter(saved).name;
    const length = t("time.min", { minutes: Math.round(savedDurationMs(saved) / MIN) });
    if (ended) {
      text = t("older.textEnded", { name, length, ago: formatTimeAgo(now - effectiveEnd(saved)) });
    } else {
      const left = min(savedDurationMs(saved) - activeElapsed(saved, now));
      text = t(saved.pausedAt ? "older.textPaused" : "older.text", { name, length, left });
    }
  }
  $("#olderTitle").textContent = t(ended ? "older.endedTitle" : savedPlan ? "older.planTitle" : "older.title");
  $("#olderText").textContent = text;
  $("#olderContinueButton").textContent = t(ended ? "older.show" : "older.continue");
  $("#olderNewButton").textContent = t(ended ? "older.startNew" : "older.endAndStart");
}

// "End it and start the new one" (or "Start the new one"), with the lock held: the older one ends the
// normal way, then the chosen start follows (startPending).
// - A running session ends when its tab went away (leftAt), or now if that isn't known; a paused one
//   where its break started. It's saved if it counts (1 minute or more), as with End session.
//   leftAt can be older than a break (a card waited when the break started): breaks after the end
//   are dropped first (pausesUntil), or they'd be taken off the work done before them.
// - One that ran out meanwhile gets the questions it gets today first ("Welcome back" after 30
//   minutes, the time away card), then it's saved (or discarded) once, as always.
// - A plan ends like End plan: its running block as above, then the plan is over (afterPlanBlock).
function endOlderThenStart(choice) {
  pendingStart = choice;
  if (!loadSavedSession()) {
    startPending(false);
    return;
  }
  if (!session) {
    finishPlan(); // a plan in its break, or with its break over
    return;
  }
  if (!session.pausedAt && Date.now() >= effectiveEnd(session)) {
    onTimerRanOut(false);
    return;
  }
  const now = Date.now();
  const left = session.leftAt;
  const endedAt = session.pausedAt || (Number.isFinite(left) && left >= session.startedAt && left < now ? left : now);
  session.pauses = pausesUntil(session.pauses, endedAt);
  finishSession(endedAt, true, true);
}

// The breaks of a session that ends at moment: those that began later are dropped, and one that was
// running then is cut there.
function pausesUntil(pauses, moment) {
  if (!Array.isArray(pauses)) return [];
  return pauses.filter((p) => p.at < moment).map((p) => ({ ...p, ms: Math.min(p.ms, moment - p.at) }));
}

// The older one is over (saved, discarded, or its save failed), and this tab still holds the lock:
// the new start takes it over, so no other tab can start in between. failed: it (or a block of the
// plan) couldn't be saved: "Your last session isn't saved yet" comes first (confirmDropAllUnsaved),
// with the lock freed, as on any setup screen; "Back to it" shows its summary with Try again and
// Download instead of starting the new one. Also when the older one ended in another tab meanwhile and
// its save failed there (stillUnsaved finds its copy).
async function startPending(failed) {
  const choice = pendingStart;
  pendingStart = null;
  session = null; // a failed one is held in unsaved (or unsavedBlocks)
  plan = null;
  if (failed || !choice || stillUnsaved()) {
    releaseControl();
    if (!choice) return;
    renderCharacterList();
    showScreen("setupScreen");
    if (!(await confirmDropAllUnsaved())) return;
  }
  if (!(await takeControl(false))) {
    showElsewhere();
    return;
  }
  if (session || plan) return;
  if (stillUnsaved()) { // as in onStartClick
    pendingStart = choice;
    startPending(true);
    return;
  }
  startChosen(choice);
}

// The ragebait warning shows on Start until it's accepted for that character:
// ragebaitAccepted in ct_prefs_v1, a list of character ids (built-in and custom). Read from the
// saved prefs, so an acceptance from another tab counts, and a custom character whose personality
// was changed in the editor (forgetRagebaitAcceptance) asks again. Ids of deleted characters stay
// in the list and do nothing. Start over and a plan's next block never ask: they continue a start.
function acceptedRagebait() {
  const saved = load(PREFS_KEY, {});
  const list = saved && Array.isArray(saved.ragebaitAccepted) ? saved.ragebaitAccepted : prefs.ragebaitAccepted;
  return Array.isArray(list) ? list.filter((id) => typeof id === "string") : [];
}

function needsRagebaitWarning(character) {
  return personalityOf(character) === "ragebait" && !acceptedRagebait().includes(character.id);
}

// The warning. "Bring it on": remembered for this character, and the start goes on (its tap also
// allows the chime, see bindRagebaitDialog). "Pick someone else" (or Esc): nothing starts, the grid
// opens and the page goes to step 1 with its heading focused, and the selection stays. Resolves true
// to start.
async function confirmRagebait(character) {
  const dialog = $("#ragebaitDialog");
  if (dialog.open) return false;
  $("#ragebaitText").textContent = t("character.ragebaitText", { name: character.name, warning: GROUPS.ragebait.warning });
  if ((await ask(dialog)) !== "ok") {
    setCharacterGridOpen(true);
    scrollToStep($("#characterStep"));
    $("#characterStepTitle").focus({ preventScroll: true });
    return false;
  }
  savePrefs({ ragebaitAccepted: [...new Set([...acceptedRagebait(), character.id])] });
  return true;
}

// Browsers only allow sound after a tap, and the warning's "Bring it on" is the tap that starts
// the session: the chime is allowed right inside it (the close event comes a moment later).
function bindRagebaitDialog() {
  $("#ragebaitDialog").querySelector('button[value="ok"]').addEventListener("click", () => {
    if (prefs.endSound) unlockAudio();
    allowFocusSound();
  });
}

// Prefs saved before the warning moved to Start: a ragebait character chosen then was already
// accepted (the old warning showed when it was picked), so it doesn't ask again. Runs once, at
// start-up, only while ragebaitAccepted isn't saved yet.
function migrateRagebaitAccepted() {
  const saved = load(PREFS_KEY, null);
  if (!saved || Array.isArray(saved.ragebaitAccepted)) return;
  const character = characterById(saved.characterId);
  savePrefs({ ragebaitAccepted: character && personalityOf(character) === "ragebait" ? [character.id] : [] });
}

// ---------- session ----------

// Start and Start new session (Start over). Returns whether this browser can save
// (checkStorage): if it can't, the new session's screen says so (after enterSession, which clears
// that line). It's the only place that creates a session, so every new startedAt gets its
// utcOffsetMin (the day it counts on, see history-store.js). intention: "What are you working on?"
// (cleaned already, "" for none): Start over and a plan's next block pass the one it had.
function startSession(character, mode, minutes, intention = "") {
  const startedAt = Date.now();
  session = {
    characterId: character.id,
    ...(character.custom && { characterName: character.name }),
    style: personalityOf(character), // kept in the history
    mode,
    durationMs: minutes * MIN,
    startedAt,
    utcOffsetMin: utcOffsetAt(startedAt),
    ...(typeof intention === "string" && intention && { intention }),
    distractions: [],
    endedAt: null,
    pausedAt: null,
    pauses: [],
  };
  save(SESSION_KEY, session);
  // A plan's block: the plan points at this session (blockStartedAt), written right after it.
  if (plan) {
    Object.assign(plan, { phase: "block", blockStartedAt: startedAt, breakStartedAt: null });
    savePlan();
  }
  enterSession();
  const ok = checkStorage();
  if (!ok) showSaveErrorNote(t("storage.sessionNote"));
  return ok;
}

// The prompt and the distraction buttons of a mode. Also built for a planned break (where they're
// invisible under the break card), so the block keeps its height after a reload during a break.
function buildDistractionButtons(mode) {
  const options = mode === "advanced" ? ADVANCED_OPTIONS : SIMPLE_OPTIONS;
  $("#distractionPrompt").textContent = t(mode === "advanced" ? "session.promptAdvanced" : "session.promptSimple");
  const buttons = $("#distractionButtons");
  buttons.innerHTML = "";
  buttons.classList.toggle("advanced", mode === "advanced");
  buttons.classList.toggle("simple", mode !== "advanced");
  for (const option of options) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `btn level level-${option.level}`;
    button.textContent = t(option.key);
    button.addEventListener("click", () => logDistraction(option, button));
    // A held-down Enter repeats its key press many times a second, and each would click the button
    // (keyboard clicks pass the tap guard on purpose). Only the first press counts.
    button.addEventListener("keydown", (event) => {
      if (event.repeat) event.preventDefault();
    });
    buttons.append(button);
  }
}

function enterSession() {
  const character = sessionCharacter(session);

  // In a plan: "… · Plan" instead of the minutes (the block line under the timeline has them).
  $("#sessionInfo").textContent = plan
    ? t("session.infoPlan", { name: character.name, style: styleLabel(session.style), mode: modeName(session.mode) })
    : t("session.info", {
      name: character.name, style: styleLabel(session.style), mode: modeName(session.mode),
      minutes: Math.round(session.durationMs / MIN),
    });
  buildDistractionButtons(session.mode);
  if (plan) planView.segments = buildTimeline($("#planTimeline"), plan.blocks);

  closePicker(false);
  closeUndo(false);
  hideSaveErrorNote();
  Object.assign(away, { from: 0, ms: 0, open: false, yes: false, hiddenAt: 0 });
  resetMotivation();
  $("#motivationCard").hidden = true;
  nextGoodAt = Date.now() + GOOD_EVERY_MS;
  updatePlanView();
  updatePausedView(); // a session reloaded or taken over during a break comes back paused

  showScreen("sessionScreen");
  measureSessionIntention(); // now that the screen shows
  mountStage(character);
  // The button that started it is gone now: without this, focus would be lost and a screen reader
  // would say nothing. Without scrolling, so nothing moves on screen.
  $("#sessionInfo").focus({ preventScroll: true });

  clearInterval(tickTimer);
  tick();
  tickTimer = setInterval(tick, 500);
}

function tick() {
  if (planBreakShown()) {
    breakTick();
    return;
  }
  if (!session || session.endedAt) return;
  const now = Date.now();
  const elapsed = activeElapsed(session, now);
  const remaining = session.durationMs - elapsed;

  const clock = formatClock(remaining);
  $("#timer").textContent = clock;
  $("#endClock").textContent = clock; // Stop's dialog covers #timer, so it shows the same clock
  $("#progressBar").style.width = `${(elapsed / session.durationMs) * 100}%`;
  if (plan) updatePlanTimeline(elapsed / session.durationMs);

  // During a break the clock stands still and only the break counter moves: no motivation phase,
  // no "doing well" pose, and the session can't run out.
  if (session.pausedAt) {
    $("#breakClock").textContent = formatBreak(now - session.pausedAt);
    document.title = t("session.pausedTitle");
    return;
  }
  document.title = `${clock} · ${BASE_TITLE}`;

  updateMotivationPhase(elapsed);
  updateLengthButtons();

  if (now >= nextGoodAt) {
    if (!stage.reacting && remaining >= GOOD_REACTION_MS) react("good", 0);
    nextGoodAt = now + GOOD_EVERY_MS;
  }

  if (remaining <= 0) onTimerRanOut(true);
}

function logDistraction(option, button) {
  if (!session || session.endedAt) return;
  const distraction = { at: Date.now(), level: option.level, ms: option.ms || 0, category: null };
  if (addDistraction(distraction, Boolean(option.askRestart))) schedulePicker(distraction, button);
}

// Saves a distraction and plays its reaction, with Undo. askRestart: level 5, which asks
// continue or restart once the picker (if any) and the Undo window are over.
// A distraction beyond distractionLimit() (history-store.js: 5 per second of session time so far,
// at least 100) is ignored, so the app never saves a session its own import would reject.
// Session time only grows, so a session within the limit now is within it at the end too.
// Returns false when it was ignored.
function addDistraction(distraction, askRestart) {
  if (session.distractions.length >= distractionLimit(activeElapsed(session))) return false;
  const setRestart = askRestart && !session.restartPending;
  session.distractions.push(distraction);
  loggedAt.set(distraction, Date.now()); // for Motivate me's state (distractionActiveAt)
  if (askRestart) session.restartPending = true;
  save(SESSION_KEY, session);

  openUndo(distraction, nextGoodAt, setRestart);
  nextGoodAt = Date.now() + GOOD_EVERY_MS;
  react(`level${distraction.level}`, distraction.level);
  announce(describePose(stage.character, `level${distraction.level}`));
  updateLengthButtons();
  return true;
}

// Advanced mode: a length longer than the free time (time so far minus the distraction
// time already logged) can't have happened, so its button is disabled. Simple mode has
// no lengths, so nothing changes there.
function updateLengthButtons() {
  if (!session || session.mode !== "advanced") return;
  const elapsed = activeElapsed(session);
  const logged = session.distractions.reduce((sum, d) => sum + (d.ms || 0), 0);
  const free = elapsed - logged;
  $("#distractionButtons").querySelectorAll("button").forEach((button, i) => {
    const option = ADVANCED_OPTIONS[i];
    button.disabled = !option.alwaysEnabled && option.ms > free;
  });
}

// ---------- undo ----------

// Undo sits in Motivate me's cell, so Stop stays where it is the whole time. The seconds
// left are shown on the button itself ("Undo · 4"), not as a bar, so they can't be mistaken
// for a time limit on the category picker right above it.
// Undo only applies to the latest distraction: a newer tap moves it there and restarts the window.
function openUndo(distraction, prevNextGoodAt, setRestart) {
  closeUndo(false);
  Object.assign(undo, { distraction, prevNextGoodAt, setRestart, closesAt: Date.now() + UNDO_WINDOW_MS });
  const button = $("#undoButton");
  const motivate = $("#motivateButton");
  const hadFocus = document.activeElement === motivate;
  updateUndoCountdown();
  motivate.hidden = true;
  button.hidden = false;
  if (hadFocus) button.focus(); // keyboard focus stays in the same spot
  undo.timer = setTimeout(() => closeUndo(true), UNDO_WINDOW_MS);
  undo.countdownTimer = setInterval(updateUndoCountdown, 250);
}

function updateUndoCountdown() {
  const seconds = Math.max(1, Math.ceil((undo.closesAt - Date.now()) / 1000));
  $("#undoSeconds").textContent = String(seconds);
}

// thenAsk: open the continue/restart dialog now if one is waiting for the Undo window.
function closeUndo(thenAsk) {
  clearTimeout(undo.timer);
  clearInterval(undo.countdownTimer);
  undo.distraction = null;
  const button = $("#undoButton");
  const hadFocus = document.activeElement === button;
  button.hidden = true;
  $("#motivateButton").hidden = Boolean(session && session.pausedAt); // Resume has the cell during a break
  if (hadFocus) $("#motivateButton").focus(); // keyboard focus stays in the same spot
  if (thenAsk) askPendingRestart();
}

// Takes the latest distraction back as if it had never been tapped.
function onUndoClick() {
  const distraction = undo.distraction;
  if (!distraction || !session || session.endedAt) return;
  const index = session.distractions.indexOf(distraction);
  if (index !== -1) session.distractions.splice(index, 1);
  if (undo.setRestart) session.restartPending = false;
  save(SESSION_KEY, session);

  nextGoodAt = undo.prevNextGoodAt;
  stopReaction();
  setPose("initial");
  closePicker(false);
  announce(t("announce.undo")); // replaces the reaction's line if it hasn't been read yet
  updateLengthButtons();
  // An earlier "10+ min" / "Completely" that wasn't undone still asks, now.
  closeUndo(true);
}

// ---------- distraction category picker ----------

function buildCategoryButtons() {
  const buttons = $("#categoryButtons");
  buttons.innerHTML = ""; // built again after a language switch
  for (const category of DISTRACTION_CATEGORIES) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    button.textContent = category.label;
    button.addEventListener("click", () => pickCategory(category.id));
    buttons.append(button);
  }
}

// A newer distraction replaces the picker of the previous one (which keeps category: null).
function schedulePicker(distraction, button) {
  closePicker(false);
  picker.distraction = distraction;
  picker.returnFocus = button;
  picker.showTimer = setTimeout(() => showPicker(PICKER_AUTO_CLOSE_MS), PICKER_DELAY_MS);
}

// Announced only when it appears, not when it was already open (after Keep going). Polite, like
// the reaction's line, so it's read after that one, not over it. Focus stays where it is.
// On landscape phones the picker takes the distraction buttons' place and wins over the motivation
// card (they'd share that place): the card closes when the picker opens. If focus was on what the
// picker now covers (the distraction button just pressed, or the card), it moves to Skip, the
// picker's first control, so it isn't lost; closing the picker brings it back to that button.
function showPicker(closeInMs) {
  const box = $("#categoryPicker");
  const card = $("#motivationCard");
  const compact = box.hidden && isCompactLandscape();
  const coveredFocus =
    compact && ($(".distraction").contains(document.activeElement) || card.contains(document.activeElement));
  if (compact) card.hidden = true;
  if (box.hidden) announce(t("announce.picker"));
  box.hidden = false;
  if (coveredFocus) $("#skipCategoryButton").focus({ preventScroll: true });
  picker.closesAt = Date.now() + closeInMs;
  picker.hideTimer = setTimeout(() => closePicker(true), closeInMs);
}

// While Stop's question is open, the picker's timers are stopped: its safety close
// would ask a waiting continue/restart question, which must not open on top of that dialog.
// The picker stays (behind the dialog, where it can't be tapped) and keeps its distraction,
// so a waiting continue/restart question keeps waiting for it, as before.
function pausePicker() {
  clearTimeout(picker.showTimer);
  clearTimeout(picker.hideTimer);
}

// After Keep going: the picker is back as it was, with the time it had left. If its safety
// close would have happened in the meantime, it closes now instead (category stays null).
// (Take a break closes it as Skip instead: see takeBreak.)
function resumePicker() {
  if (!picker.distraction || !session || session.endedAt) return;
  if ($("#categoryPicker").hidden) showPicker(PICKER_AUTO_CLOSE_MS); // End was tapped before it appeared
  else if (Date.now() >= picker.closesAt) closePicker(false);
  else showPicker(picker.closesAt - Date.now());
}

function pickCategory(id) {
  if (picker.distraction && session && !session.endedAt) {
    picker.distraction.category = id;
    save(SESSION_KEY, session);
  }
  closePicker(true);
}

// Skip, and the silent auto-close, also end up here: the category stays null (never guessed).
// thenAsk: open the continue/restart dialog now if one is waiting for the picker.
// Focus inside it (a category or Skip was tapped) goes back to the distraction button that was
// tapped, or to the heading above the buttons if that one is disabled now (Advanced mode), so
// it isn't lost. Before the restart question, so focus comes back there when that closes.
// On landscape phones, if the motivation card is open (it waited under the picker), the buttons
// stay covered by it, so focus goes to the card's × instead.
function closePicker(thenAsk) {
  clearTimeout(picker.showTimer);
  clearTimeout(picker.hideTimer);
  const box = $("#categoryPicker");
  const hadFocus = box.contains(document.activeElement);
  box.hidden = true;
  if (announcer.text === t("announce.picker")) clearAnnouncement();
  if (hadFocus) {
    const button = picker.returnFocus;
    const covered = isCompactLandscape() && !$("#motivationCard").hidden;
    const target = covered
      ? $("#motivationClose")
      : button && button.isConnected && !button.disabled
        ? button
        : $("#distractionPrompt");
    target.focus({ preventScroll: true });
  }
  picker.distraction = null;
  picker.returnFocus = null;
  if (thenAsk) askPendingRestart();
}

// Waits while the category picker is open (or about to open), the Undo window is open, the time
// away card is open or waiting, or during a break: closing any of them (or Resume) calls this again.
function askPendingRestart() {
  if (
    session && session.restartPending && !session.pausedAt &&
    !picker.distraction && !undo.distraction && !away.ms
  ) {
    askContinueOrRestart();
  }
}

let restartPicker = null; // built again every time the dialog opens

// Step 1 of the continue/restart dialog (its texts' keys). Simple mode has no times, so it doesn't
// say "long distraction".
const RESTART_TEXTS = {
  simple: { title: "restart.simpleTitle", text: "restart.simpleText" },
  advanced: { title: "restart.advancedTitle", text: "restart.advancedText" },
};

// Step 1 asks only "continue or start over"; step 2 (after Start over) asks for the new length,
// so the preselected chip can't be read as "how long was the distraction?". One dialog, so
// everything that closes it (answer, loseControl, timer end) works the same in both steps.
// The dialog is labelled by the visible step's title, so it's read out with the step. Step 2:
// focus goes to its title, so a screen reader reads the question. Back to step 1: focus goes to
// Start over, the button that left it.
function showRestartStep(step) {
  const dialog = $("#restartDialog");
  $("#restartStep1").hidden = step !== 1;
  $("#restartStep2").hidden = step !== 2;
  if (step === 1) {
    dialog.setAttribute("aria-labelledby", "restartTitle");
    dialog.setAttribute("aria-describedby", "restartText");
  } else {
    dialog.setAttribute("aria-labelledby", "restartStep2Title");
    dialog.removeAttribute("aria-describedby");
  }
  if (!dialog.open) return;
  if (step === 2) {
    $("#restartStep2Title").focus();
  } else {
    $("#restartOverButton").focus();
    // After the focus move: leaving the custom field can correct it and show the note.
    // The chosen length stays for the next Start over in this opening, the note doesn't.
    if (restartPicker) restartPicker.clearNote();
  }
}

// Esc / Android Back: in step 1 the dialog closes ("" = continue), as before. In step 2 it goes
// back to step 1 instead. If the browser won't let that be stopped (Chrome allows one per tap),
// the dialog closes and it counts as continue.
function onRestartCancel(event) {
  if ($("#restartStep2").hidden || !event.cancelable) return;
  event.preventDefault();
  showRestartStep(1);
}

// "Start new session" keeps the dialog open when this tap corrected the custom field (see durationPicker).
function onStartNewSessionClick(event) {
  if (restartPicker && restartPicker.read() === null) event.preventDefault();
}

async function askContinueOrRestart() {
  if (!session || session.endedAt) return;
  const dialog = $("#restartDialog");
  if (dialog.open) return;

  // Every opening starts at step 1 with fresh chips, even after a reload or a takeover.
  const texts = RESTART_TEXTS[session.mode] || RESTART_TEXTS.simple;
  $("#restartTitle").textContent = t(texts.title);
  $("#restartText").textContent = t(texts.text);
  showRestartStep(1);
  restartPicker = durationPicker($("#restartDuration"), Math.round(session.durationMs / MIN));

  // "Save the first X to history": X is the time so far, and if it's kept, the
  // session is saved as ending right now, so what's shown is what's saved. Only
  // offered when it could be saved at all (same 1-minute rule as finishing).
  const cutAt = Date.now();
  const sessionTime = activeElapsed(session, cutAt); // without the breaks
  const canSave = sessionTime >= HISTORY_MIN_MS;
  $("#restartSaveRow").hidden = !canSave;
  $("#restartSave").checked = true;
  $("#restartSaveText").textContent = t("restart.save", { duration: formatDuration(sessionTime) });

  const asked = session;
  const answer = await ask(dialog);
  if (!session || session.endedAt) return; // the timer ran out while the question was open
  if (session !== asked) return; // another tab took the session over meanwhile (loseControl)

  // Answered (Esc in step 1 counts as "continue"), so a reload won't ask again.
  session.restartPending = false;
  save(SESSION_KEY, session);
  if (answer === "restart") {
    const { mode } = session;
    const character = sessionCharacter(session); // also if it was deleted in another tab meanwhile
    // The checkbox only matters here: "Continue" keeps the session running.
    let saved = canSave && $("#restartSave").checked ? saveFinishedSession({ ...session, endedAt: cutAt }, "startOver") : "";
    // The browser refused to store the first part: Try again / Download / Start new session first.
    if (saved === "failed") {
      saved = await rescueFirstPart({ ...session, endedAt: cutAt });
      if (session !== asked) return; // another tab took the session over meanwhile (loseControl)
    }
    if (saved === "saved" || saved === "exists") requestPersistentStorage();
    rememberIntention(session.startedAt, session.intention, saved); // the first part's
    // In a plan, Start over restarts this block with the new length; the rest of the plan stays.
    // A first part that went into the history counts in the plan's summary ("started over").
    // A first part dropped with Start new session (rescueFirstPart: "it isn't kept") is listed as
    // "Not saved" and doesn't count, like an unticked Save.
    if (plan) {
      if (saved === "failed") recordPart({ ...session, endedAt: cutAt }, "unsaved", true);
      else if (COUNTED_PARTS.includes(saved)) recordPart({ ...session, endedAt: cutAt }, saved, true);
      plan.blocks[plan.index].minutes = restartPicker.value();
    }
    // value(), not read(): Start new session's click already let it through, so it must never block here.
    // a waiting time away card is dropped with the old session. The new session keeps the intention.
    startSession(character, mode, restartPicker.value(), session.intention);
  } else {
    askPendingAway();
  }
}

// The bar's Stop button (labelled End session during a break). Running, its dialog asks "Stop for
// now?" and offers Take a break above the divider; the save checkbox below it belongs to ending.
// During a break pausing is no longer an option: the old "End this session now?" without that part.
async function onEndClick() {
  if (!session) {
    if (planBreakShown()) endPlanFromBreak();
    return;
  }
  const paused = Boolean(session.pausedAt);
  // In a plan: "End this block", and "End plan" too unless this is the last block.
  $("#endConfirmButton").textContent = t(plan ? "session.endBlock" : "session.endSession");
  $("#endPlanButton").hidden = !plan || plan.index >= plan.blocks.length - 1;
  // Tapped during the Undo window: the distraction stays logged and Undo is over for good (it
  // doesn't come back after Keep going). false: a waiting restart question doesn't open now.
  closeUndo(false);
  // The picker waits behind this dialog, and a waiting restart question waits until it's answered.
  pausePicker();
  $("#endTitle").textContent = t(paused ? (plan ? "end.titlePausedBlock" : "end.titlePaused") : "end.titleRunning");
  $("#endBreak").hidden = paused;
  // Running: "Timer still running · 16:41" under the title, ticked by tick(). It's the dialog's
  // description, read once when it opens; no live region, so the ticking time isn't announced.
  // The attribute goes during a break: screen readers read a description even when it's hidden.
  const endDialog = $("#endDialog");
  $("#endRunning").hidden = paused;
  if (paused) {
    endDialog.removeAttribute("aria-describedby");
  } else {
    $("#endClock").textContent = formatClock(session.durationMs - activeElapsed(session));
    endDialog.setAttribute("aria-describedby", "endRunning");
  }
  // "Save this session to your history": only offered when it could be saved at all
  // (same 1-minute rule as saving, on session time without breaks). Ticked every time the dialog
  // opens, never remembered.
  const canSave = activeElapsed(session) >= HISTORY_MIN_MS;
  $("#endSaveRow").hidden = !canSave;
  $("#endSave").checked = true;
  const asked = session;
  const answer = await ask(endDialog);
  if (session !== asked) return; // another tab took the session over meanwhile (loseControl)
  if ((answer === "end" || answer === "endPlan") && session && !session.endedAt) {
    // During a break the session ends where the break started: the break isn't session time.
    // In a plan, End plan ends this block the same way and goes straight to the plan's summary.
    finishSession(session.pausedAt || Date.now(), !canSave || $("#endSave").checked, answer === "endPlan");
  } else if (answer === "break" && session && !session.endedAt && !session.pausedAt && Date.now() < effectiveEnd(session)) {
    takeBreak();
  } else {
    resumePicker();
    askPendingAway();
    askPendingRestart();
  }
}

// ---------- break (Stop → Take a break) ----------

// A break is a chosen pause, not a distraction: the clock stops, and the planned end moves later by
// the length of every break. The break is never session time (pausedTotal in history-store.js).
// Saved in ct_session_v1 (pausedAt, pauses), so a reload, reopen or another tab's Continue here
// comes back paused, however long the break has been. While paused: the character stays in its
// initial pose (blinks and breathing go on, no reactions), the distraction block is replaced by
// the paused card, Resume takes Motivate me's cell, no leave reminder or time away card, and the
// screen may turn off. A waiting continue/restart or time away question is asked after Resume.

// The planned end, moved later by the breaks that are over. A running session's clock reaches 0 here.
function effectiveEnd(s) {
  return s.startedAt + s.durationMs + pausedTotal(s.pauses);
}

// Session time so far, without breaks. During a break it stands still at the moment it started.
function activeElapsed(s, now = Date.now()) {
  const until = s.pausedAt || now;
  return Math.min(Math.max(0, until - s.startedAt - pausedTotal(s.pauses)), s.durationMs);
}

// The paused look (dimmed timer, grey progress bar, paused card, Resume, "End session"), or the
// running one. Only ever shows or hides elements, so nothing on the screen moves.
function updatePausedView() {
  const paused = Boolean(session && session.pausedAt);
  $("#sessionScreen").classList.toggle("paused", paused);
  $("#pausedCard").hidden = !paused;
  $("#resumeButton").hidden = !paused;
  $("#motivateButton").hidden = paused || Boolean(undo.distraction);
  $("#endButton").textContent = t(paused ? (plan ? "session.endBlock" : "session.endSession") : "session.stop");
  if (paused) {
    $("#motivationCard").hidden = true;
    $("#categoryPicker").hidden = true;
  }
  renderBreakIdea();
}

// "Take a break" in Stop's dialog. The break starts now. A picker that was open closes as Skip
// (its category stays null); the Undo window was already closed by Stop.
function takeBreak() {
  closePicker(false);
  closeUndo(false);
  session.pausedAt = Date.now();
  if (!Array.isArray(session.pauses)) session.pauses = [];
  save(SESSION_KEY, session);
  cancelLeaveReminder();
  stopReaction();
  setPose("initial");
  updatePausedView();
  tick();
  $("#resumeButton").focus({ preventScroll: true });
  announce(t("announce.paused"));
  updateWakeLock(); // released: the screen may turn off now
  updateFocusSound(); // fades out
}

// Resume: the break is saved, the clock runs again from where it stopped and the character shows
// its refocus pose, as after a distraction. Then what waited for the break is asked.
function resumeFromBreak() {
  if (!session || session.endedAt || !session.pausedAt) return;
  const now = Date.now();
  const ms = now - session.pausedAt;
  if (!Array.isArray(session.pauses)) session.pauses = [];
  if (ms > 0) session.pauses.push({ at: session.pausedAt, ms });
  session.pausedAt = null;
  save(SESSION_KEY, session);
  nextGoodAt = now + GOOD_EVERY_MS;
  updatePausedView();
  clearTimeout(stage.reactTimer);
  stage.reacting = true; // the refocus pose counts as reacting: no blink over it
  refocus();
  tick();
  // The prompt above the distraction buttons, where the session goes on.
  $("#distractionPrompt").focus({ preventScroll: true });
  announce(t("announce.resumed"));
  updateWakeLock(); // this tap lets the browser keep the screen on again
  allowFocusSound(); // also after a reload during the break: this tap allows the sound
  updateFocusSound(); // fades back in
  askPendingAway();
  askPendingRestart();
}

// The break counter: "2:14", "1:05:09" from an hour on, counting up with no limit.
function formatBreak(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const ss = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

// ---------- break ideas ----------

// One short, optional idea on the break card ("Idea: …" and "Another idea"): on the paused card for
// the whole Stop → Take a break pause, on the planned break's card while the break runs (not once
// it's over, not before a "No break" block, not while the "couldn't be saved" line needs the space).
// key: which break the ideas belong to; a new break picks a new random start. ids: the ideas that
// fit (a planned break under 5 minutes: only the short ones). Only the id is kept: the text is read
// each time it's drawn, so it's always in the current language. Nothing is saved: a reload during
// the break may pick another one.
const breakIdea = { key: "", ids: [], index: 0 };
const BREAK_IDEA_SHORT_MS = 5 * MIN;

// The card that shows an idea now and the break it belongs to, or null.
function breakIdeaTarget() {
  if (!BREAK_IDEAS_ENABLED) return null;
  if (session && !session.endedAt && session.pausedAt) {
    return { card: $("#pausedCard"), key: `pause:${session.startedAt}:${session.pausedAt}`, shortOnly: false };
  }
  if (planBreakRunning() && !breakRescueOn) {
    return { card: $("#planBreakCard"), key: `plan:${plan.startedAt}:${plan.index}`, shortOnly: planBreakMs(plan) < BREAK_IDEA_SHORT_MS };
  }
  return null;
}

function currentBreakIdea() {
  return BREAK_IDEAS.find((idea) => idea.id === breakIdea.ids[breakIdea.index]);
}

// Shows the idea on the card that needs one and hides it on the other. Called whenever a break card
// changes (updatePausedView, updatePlanView), so a new break, its end and a reload all come here.
function renderBreakIdea() {
  const target = breakIdeaTarget();
  if (target && target.key !== breakIdea.key) {
    breakIdea.key = target.key;
    breakIdea.ids = BREAK_IDEAS.filter((idea) => !target.shortOnly || idea.short).map((idea) => idea.id);
    breakIdea.index = Math.floor(Math.random() * breakIdea.ids.length);
  }
  for (const card of [$("#pausedCard"), $("#planBreakCard")]) {
    const on = Boolean(target && target.card === card);
    card.classList.toggle("has-idea", on);
    card.querySelector(".break-idea-row").hidden = !on;
    if (on) card.querySelector(".break-idea").textContent = t("session.breakIdea", { text: currentBreakIdea().text });
  }
  fitBreakCards();
}

// "Another idea": the next one in order. Focus stays on the button; screen readers hear the idea.
function onAnotherIdea() {
  if (!breakIdeaTarget() || !breakIdea.ids.length) return;
  breakIdea.index = (breakIdea.index + 1) % breakIdea.ids.length;
  renderBreakIdea();
  announce(t("session.breakIdea", { text: currentBreakIdea().text }));
}

// The break cards sit over the distraction block and are exactly its size (absolute, so they can't
// make it taller and Resume / Start now never move). If a card with an idea doesn't fit, the idea
// and "Another idea" go side by side (fit-1; not with large text), then the text gets smaller too
// (fit-2), then the card's title goes (fit-3, in style.css); only if even that doesn't fit does the
// card scroll inside itself. Again whenever a card's size changes (initBreakIdeaFit: rotating the phone).
const BREAK_CARD_FIT_STEPS = ["fit-1", "fit-2", "fit-3"];

function fitBreakCards() {
  for (const card of [$("#pausedCard"), $("#planBreakCard")]) {
    card.classList.remove(...BREAK_CARD_FIT_STEPS);
    if (card.hidden || !card.classList.contains("has-idea")) continue;
    for (const step of BREAK_CARD_FIT_STEPS) {
      if (card.scrollHeight <= card.clientHeight) break;
      card.classList.remove(...BREAK_CARD_FIT_STEPS);
      card.classList.add(step);
    }
  }
}

function initBreakIdeaFit() {
  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(fitBreakCards);
    observer.observe($("#pausedCard"));
    observer.observe($("#planBreakCard"));
  }
  for (const button of document.querySelectorAll(".break-idea-next")) button.addEventListener("click", onAnotherIdea);
}

// ---------- plans (several blocks with planned breaks, see "Plans" in the README) ----------

// A plan runs its blocks one after the other. Each block is a normal session (ct_session_v1, saved
// to the history on its own as always); the plan's progress is in ct_plan_v1 (savePlan). After a
// block comes its planned break: no session then, plan.phase is "break". The next block never
// starts by itself, however long it waits: only a tap on Start now / "Start: 60 min" starts it, so
// no focus is measured while the user isn't back. One tab runs the whole plan: the lock is held
// from the first block until the plan's summary.

// What a block's status means for the plan's summary: these went into the history (or were meant
// to, and the browser refused), so they count in its totals. "short" (under 1 minute), "unsaved"
// (Save unticked) and "discarded" ("Welcome back" → Discard) are listed, but don't count.
const COUNTED_PARTS = ["saved", "exists", "failed"];
// segments: the timeline's segments on the session screen (buildTimeline in js/plans.js).
// watched: this page saw the break running, so its end may chime (not when opened after it ended).
const planView = { segments: [], watched: false };

// Returns false if the browser refused to store it (only afterPlanBlock looks at that).
function savePlan() {
  return save(PLAN_KEY, plan);
}

// A planned break (or its "Break over") is on: there's a plan and no block running.
function planBreakShown() {
  return Boolean(plan && !session && plan.phase === "break");
}

// …and it isn't over yet.
function planBreakRunning() {
  return planBreakShown() && Date.now() < planBreakEnd(plan);
}

// Start with Plan picked. The character pick was counted once, for the whole plan. intention: one for
// the whole plan, kept in ct_plan_v1 too, so the next block finds it after a break (also after a reload).
function startPlan(character, mode, blocks, intention = "") {
  unsavedBlocks = null; // Start already asked about blocks of an earlier plan (confirmDropUnsaved)
  plan = {
    v: 1,
    startedAt: Date.now(),
    characterId: character.id,
    ...(character.custom && { characterName: character.name }),
    style: personalityOf(character),
    mode,
    blocks,
    index: 0,
    phase: "block",
    blockStartedAt: null,
    breakStartedAt: null,
    parts: [],
    ...(intention && { intention }),
  };
  startSession(character, mode, blocks[0].minutes, intention); // saves the plan with its first block
  announceBlockStart();
}

// Screen readers: which block this is ("Block 2 of 4, 30 min."). Focus is on the info line.
function announceBlockStart() {
  if (!plan || !session) return;
  announce(t("announce.blockStart", { n: plan.index + 1, total: plan.blocks.length, minutes: plan.blocks[plan.index].minutes }));
}

// "Block 2/4 · 10 min break after", "Block 4/4 · last block", or just "Block 2/4" before no break.
function blockLineText() {
  const total = plan.blocks.length;
  const head = t("session.blockOf", { n: plan.index + 1, total });
  if (plan.index === total - 1) return `${head} · ${t("session.lastBlock")}`;
  const minutes = plan.blocks[plan.index].breakMinutes;
  return minutes ? `${head} · ${t("session.breakAfter", { minutes })}` : head;
}

// What a finished block measured, for the plan's summary. Keyed by startedAt like the history, so a
// block is never counted twice. startedOver: the first part of a block that was started over.
function recordPart(s, status, startedOver = false) {
  const { elapsedMs, distractedMs, focusPercent } = sessionFocus(s);
  plan.parts = plan.parts.filter((part) => part.startedAt !== s.startedAt);
  plan.parts.push({
    block: plan.index,
    startedAt: s.startedAt,
    plannedMs: s.durationMs,
    elapsedMs,
    distractedMs,
    focusPercent,
    distractions: s.distractions.map((d) => ({ level: d.level, category: isCategory(d.category) ? d.category : null })),
    pauses: cleanPauses(s.pauses),
    status,
    ...(startedOver && { startedOver: true }),
  });
}

// A block has ended (saved or not; finishSession, or Discard in "Welcome back"). The last block, or
// End plan: the plan's summary. Otherwise its planned break starts: when the block ended if its
// timer ran out (so a phone unlocked later finds the break partly or fully over), now if it was
// ended by hand. Written in this order: the history (already done), the plan, then the session is
// removed, so a reload at any moment comes back to the same place. A block the browser refused to
// store ("failed") is held in memory for Try again / Download (holdUnsavedBlock); the plan goes on.
function afterPlanBlock(status, endPlan) {
  const ended = session;
  const ranOut = ended.endedAt >= effectiveEnd(ended);
  recordPart(ended, status);
  if (status === "failed") holdUnsavedBlock(ended);
  session = null;
  updateFocusSound(); // the planned break (or the plan's summary): fades out
  document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
  document.title = PAGE_TITLE;
  // A new start waits for this plan to end (endOlderThenStart): it ends like End plan.
  if (endPlan || pendingStart || plan.index >= plan.blocks.length - 1) {
    finishPlan();
    return;
  }
  Object.assign(plan, {
    index: plan.index + 1, phase: "break", blockStartedAt: null, breakStartedAt: ranOut ? ended.endedAt : Date.now(),
  });
  // Storage full (the plan grows by a part): the block's copy goes first, which frees its space, and
  // the plan is saved again. Otherwise ct_plan_v1 would still say this block runs, and with its copy
  // gone a reload would find no plan at all. (A reload between the two writes finds no plan either,
  // as before; the blocks that were saved stay in the history.)
  if (!savePlan()) {
    remove(SESSION_KEY);
    savePlan();
  }
  remove(SESSION_KEY);
  enterBreak(true);
}

// The planned break's screen, in the session's layout so nothing jumps. fresh: it starts right now
// (the block just ended here), not after a reload, reopen or Continue here. A break that ended more
// than PLAN_STALE_MS ago (the app opened again much later) closes the plan instead: its summary.
function enterBreak(fresh) {
  if (Date.now() - planBreakEnd(plan) > PLAN_STALE_MS) {
    finishPlan();
    return;
  }
  clearInterval(tickTimer);
  const character = sessionCharacter(plan);
  $("#sessionInfo").textContent = t("session.infoPlan", {
    name: character.name, style: styleLabel(plan.style), mode: modeName(plan.mode),
  });
  buildDistractionButtons(plan.mode); // invisible under the break card, keeping the block's height
  closePicker(false);
  closeUndo(false);
  hideSaveErrorNote();
  breakRescueOn = false; // a new break: its own line (showBreakRescue), if blocks are held
  Object.assign(away, { from: 0, ms: 0, open: false, yes: false, hiddenAt: 0 });
  resetMotivation();
  planView.segments = buildTimeline($("#planTimeline"), plan.blocks);
  planView.watched = planBreakRunning();
  // Still running: breakTick plays its end sound from here on. Over: the watch's last look, for an
  // answer that came before its timer. Never both, so the sound can't play twice.
  if (!planView.watched) checkBreakWatch();
  stopBreakWatch();
  updatePausedView();
  updatePlanView();
  // Straight from the block, the screen stays where it is (nothing jumps, no scroll to the top).
  if ($("#sessionScreen").hidden) showScreen("sessionScreen");
  else updateWakeLock();
  mountStage(character);
  fitBreakRescue(); // the character is in place: the rescue line's room is measured with it
  const running = planBreakRunning();
  // The "doing well" pose once as the break starts, then the initial pose (blinks go on).
  if (fresh && running) react("good", 0);
  $("#startNextButton").focus({ preventScroll: true });
  tick();
  tickTimer = setInterval(tick, 500);
  if (!fresh) return;
  const done = plan.index;
  const total = plan.blocks.length;
  if (running) announce(t("announce.breakStart", { done, total, minutes: plan.blocks[done - 1].breakMinutes }));
  else announce(planBreakMs(plan) ? t("announce.breakOver") : t("session.blocksDone", { done, total }));
}

// The plan's parts of the session screen: the timeline and the block line instead of the progress
// bar, and during a planned break its label, card and Start button. Outside a plan: as before.
// Only shows, hides and sets text, so nothing on the screen moves.
function updatePlanView() {
  renderSessionIntention();
  showBreakRescue();
  const screen = $("#sessionScreen");
  const inPlan = Boolean(plan);
  const onBreak = planBreakShown();
  const ready = onBreak && !planBreakRunning();
  screen.classList.toggle("in-plan", inPlan);
  screen.classList.toggle("plan-break", onBreak);
  screen.classList.toggle("plan-ready", ready);
  $("#progress").hidden = inPlan;
  $("#planTimeline").hidden = !inPlan;
  $("#blockLine").hidden = !inPlan;
  $("#timerLabel").hidden = !inPlan;
  $("#planBreakCard").hidden = !onBreak;
  $("#startNextButton").hidden = !onBreak;
  renderBreakIdea();
  if (!inPlan) return;
  if (!onBreak) {
    $("#timerLabel").textContent = "";
    $("#blockLine").textContent = blockLineText();
    return;
  }
  // The bar: Start now / "Start: 60 min" in Motivate me's cell, and Stop.
  $("#motivateButton").hidden = true;
  $("#undoButton").hidden = true;
  $("#resumeButton").hidden = true;
  $("#motivationCard").hidden = true;
  $("#categoryPicker").hidden = true;
  $("#endButton").textContent = t("session.stop");
  const next = plan.blocks[plan.index];
  const total = plan.blocks.length;
  const noBreak = planBreakMs(plan) === 0; // "No break" before this block: ready at once
  $("#timerLabel").textContent = t(!ready ? "session.break" : noBreak ? "session.nextUp" : "session.breakOver");
  $("#blockLine").textContent = !ready ? (prefs.endSound ? t("session.breakSound") : "") : blockLineText();
  $("#planBreakHeading").textContent = ready && !noBreak
    ? t("session.breakOverTitle")
    : t("session.blocksDone", { done: plan.index, total });
  $("#planBreakText").textContent = !ready
    ? t("session.nextBlock", { n: plan.index + 1, total })
    : t(noBreak ? "session.readyText" : "session.breakOverText");
  $("#planBreakChip").textContent = t("session.focusChip", { minutes: next.minutes });
  $("#startNextButton").textContent = ready ? t("session.startBlock", { minutes: next.minutes }) : t("session.startNow");
  fitStartButton();
  fitBreakCards(); // the card's texts are set now
}

// "Start now" / "Start: 120 min" on one line (see style.css): the smallest step it fits at, from
// none to bar-fit-3. Again whenever its text or its size changes (initPlanFit: rotating the phone).
const START_FIT_STEPS = ["bar-fit-1", "bar-fit-2", "bar-fit-3"];

// The text's own width (a Range around it) against the button's inner width: a button's scrollWidth
// doesn't report text that overflows it.
function startButtonFits(button) {
  const range = document.createRange();
  range.selectNodeContents(button);
  const style = getComputedStyle(button);
  const inner = button.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  return range.getBoundingClientRect().width <= inner + 0.5;
}

function fitStartButton() {
  const button = $("#startNextButton");
  button.classList.remove(...START_FIT_STEPS);
  if (button.hidden || !button.clientWidth) return;
  for (const step of START_FIT_STEPS) {
    if (startButtonFits(button)) return;
    button.classList.remove(...START_FIT_STEPS);
    button.classList.add(step);
  }
}

function initPlanFit() {
  if (typeof ResizeObserver === "function") new ResizeObserver(fitStartButton).observe($("#startNextButton"));
}

// The timeline on the session screen: what's done is full, the current segment fills as time
// passes. During a break its segment fills; once it's over (or with no break) the next block's
// segment waits empty.
function updatePlanTimeline(fraction) {
  const segments = planView.segments;
  const blockSegment = (block) => segments.findIndex((s) => s.kind === "block" && s.block === block);
  let current;
  let amount = fraction;
  if (session) {
    current = blockSegment(plan.index);
  } else {
    current = segments.findIndex((s) => s.kind === "break" && s.block === plan.index - 1);
    if (current === -1) {
      current = blockSegment(plan.index);
      amount = 0;
    }
  }
  updateTimeline($("#planTimeline"), current, amount);
}

// Every tick during a planned break: the countdown, then "Break over" once. The chime and the
// vibration follow the session's rule: only if the end is seen as it happens, never when the app
// is opened or shown again later. Then the screen lock is released: the next block waits for a tap.
function breakTick() {
  const now = Date.now();
  const end = planBreakEnd(plan);
  if (now < end) {
    const clock = formatClock(end - now);
    $("#timer").textContent = clock;
    document.title = `${clock} · ${t("session.break")} · ${BASE_TITLE}`;
    updatePlanTimeline(1 - (end - now) / planBreakMs(plan));
    return;
  }
  // watched too: the break can end between enterBreak's check and its first tick.
  if (planView.watched || !$("#sessionScreen").classList.contains("plan-ready")) {
    const watched = planView.watched;
    planView.watched = false;
    updatePlanView();
    if (watched && now - end <= (document.hidden ? END_SOUND_HIDDEN_MS : END_SOUND_VISIBLE_MS)) announceEnd();
    if (watched) announce(t("announce.breakOver"));
    updateWakeLock();
  }
  $("#timer").textContent = formatClock(plan.blocks[plan.index].minutes * MIN); // dimmed (CSS)
  document.title = `${$("#timerLabel").textContent} · ${BASE_TITLE}`;
  updatePlanTimeline(1);
}

// A block ran out and a question about it waits (the time away card, "Welcome back"): its planned
// break already counts from the block's end, but its screen only comes after the answer (enterBreak).
// Until then this watches the break's end, for its sound only: nothing is shown or saved. In memory:
// after a reload the question comes back, and stopAtEnd starts it again if the break isn't over.
// end: when the break ends, or 0 when nothing is watched.
const breakWatch = { end: 0, timer: 0 };

// No break to watch: not in a plan, the last block, "No break", a plan that ends for a new start
// (endOlderThenStart), or a break that's over already (seen late: no sound, as in enterBreak).
function startBreakWatch(endedAt) {
  stopBreakWatch();
  if (!plan || pendingStart || plan.index >= plan.blocks.length - 1) return;
  const breakMs = plan.blocks[plan.index].breakMinutes * MIN;
  if (!breakMs || Date.now() >= endedAt + breakMs) return;
  breakWatch.end = endedAt + breakMs;
  breakWatch.timer = setInterval(checkBreakWatch, 500);
}

// The break is over: its sound once, under the same rule as in breakTick, and the screen may turn off.
function checkBreakWatch() {
  if (!breakWatch.end || Date.now() < breakWatch.end) return;
  const late = Date.now() - breakWatch.end;
  stopBreakWatch();
  if (late <= (document.hidden ? END_SOUND_HIDDEN_MS : END_SOUND_VISIBLE_MS)) announceEnd();
  updateWakeLock();
}

function stopBreakWatch() {
  clearInterval(breakWatch.timer);
  breakWatch.end = 0;
}

// Start now (during the break) or "Start: 60 min" (after it): the next block starts now.
function startNextBlock() {
  if (!planBreakShown()) return;
  if (prefs.endSound) unlockAudio(); // this tap allows the chime at the block's end
  allowFocusSound(); // and the focus sound, which fades in with the block
  clearInterval(tickTimer);
  startSession(sessionCharacter(plan), plan.mode, plan.blocks[plan.index].minutes, plan.intention);
  announceBlockStart();
}

// Stop during a planned break: "End the plan now?" (Keep going / End plan), in Stop's dialog
// without its session parts.
async function endPlanFromBreak() {
  const dialog = $("#endDialog");
  $("#endTitle").textContent = t("end.planTitle");
  $("#endRunning").hidden = true;
  $("#endBreak").hidden = true;
  $("#endSaveRow").hidden = true;
  $("#endPlanButton").hidden = true;
  dialog.removeAttribute("aria-describedby");
  $("#endConfirmButton").textContent = t("end.endPlan");
  const asked = plan;
  const answer = await ask(dialog);
  if (plan !== asked || session) return; // another tab took it over meanwhile
  if (answer === "end") finishPlan();
}

// The plan is over: the last block ended, End plan, or a break that ended long ago (enterBreak).
// Blocks that didn't run simply aren't in its summary. ct_plan_v1 (and a session still saved for a
// block that's already in it) is removed, and the lock is freed. If no block counts and none was
// under 1 minute (all unticked or discarded), there's nothing to sum up: back to the setup screen,
// as after an unticked single session.
function finishPlan() {
  const done = plan;
  clearInterval(tickTimer);
  stopBreakWatch();
  cancelLeaveReminder();
  stopStage();
  closePicker(false);
  closeUndo(false);
  plan = null;
  session = null;
  remove(PLAN_KEY);
  remove(SESSION_KEY);
  if (!pendingStart) releaseControl(); // a new start keeps it (startPending)
  document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
  document.title = PAGE_TITLE;
  // Ended for a new start (endOlderThenStart): that starts instead of the summary, unless a block
  // couldn't be saved ("Your last plan isn't fully saved yet" first).
  if (pendingStart) {
    startPending(heldBlocks(done).length > 0);
    return;
  }
  const counted = done.parts.filter((part) => COUNTED_PARTS.includes(part.status));
  if (!counted.length && !done.parts.some((part) => part.status === "short")) {
    renderCharacterList();
    showScreen("setupScreen");
    return;
  }
  renderPlanSummary(done);
  showScreen("summaryScreen");
  $("#summaryTitle").focus({ preventScroll: true });
}

// "2 h 30 min" from an hour on (whole minutes, like the history page), otherwise "24 min 30 sec".
function formatTotal(ms) {
  if (ms < 60 * MIN) return formatDuration(ms);
  const minutes = Math.floor(ms / MIN);
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? t("time.hMin", { hours, minutes: minutes % 60 }) : t("time.h", { hours });
}

// One summary for the whole plan, on the summary screen. The totals are only what the counted
// blocks measured (COUNTED_PARTS), never estimated. The result follows the session rules on those
// totals (resultOf in history-store.js): "early" only by the times, against the whole plan's
// planned focus time, whatever ended it. "3 of 4 blocks" shows when blocks didn't run.
function renderPlanSummary(p) {
  const character = sessionCharacter(p);
  const counted = p.parts.filter((part) => COUNTED_PARTS.includes(part.status));
  const elapsed = counted.reduce((sum, part) => sum + part.elapsedMs, 0);
  const distracted = counted.reduce((sum, part) => sum + part.distractedMs, 0);
  const plannedMs = p.blocks.reduce((sum, block) => sum + block.minutes * MIN, 0);
  const distractions = counted.flatMap((part) => part.distractions);
  const percent = focusPercentOf(elapsed, distracted);
  const result = resultOf({ mode: p.mode, plannedMs, elapsedMs: elapsed, focusPercent: percent, distractions });
  const short = result === "short";

  const img = $("#summaryImg");
  const pose = (SUMMARY_POSES[personalityOf(character)] || SUMMARY_POSES.kind)[result];
  img.alt = describePose(character, pose);
  setPoseImage(img, character, pose);
  $("#summaryTitle").textContent = t(`summary.title.${result}`);

  const noteEl = $("#summaryNote");
  noteEl.textContent = t("summary.shortNote");
  noteEl.hidden = !short;
  summaryPlan = p;

  const logged = t("summary.logged", { count: distractions.length });
  const planned = elapsed < plannedMs ? t("summary.planned", { duration: formatTotal(plannedMs) }) : "";
  const percentEl = $("#summaryPercent");
  const messageEl = $("#summaryMessage");
  const textEl = $("#summaryText");
  textEl.hidden = short;
  if (p.mode === "advanced") {
    messageEl.hidden = true;
    percentEl.textContent = t("summary.percent", { percent });
    percentEl.hidden = short;
    textEl.textContent = t("summary.advancedLine", {
      focused: formatTotal(elapsed - distracted), elapsed: formatTotal(elapsed), planned, logged,
    });
  } else {
    percentEl.hidden = true;
    const messages = SIMPLE_SUMMARY_MESSAGES[result];
    messageEl.hidden = !messages;
    if (messages) messageEl.textContent = messages[Math.floor(Math.random() * messages.length)];
    textEl.textContent = t("summary.planSimpleLine", { elapsed: formatTotal(elapsed), planned, logged });
  }

  // "4 blocks" / "3 of 4 blocks", then one line per block that ran.
  const ran = new Set(p.parts.map((part) => part.block)).size;
  const total = p.blocks.length;
  const blocksEl = $("#summaryBlocks");
  blocksEl.textContent = ran >= total ? t("summary.blocks", { count: total }) : t("summary.blocksOf", { done: ran, total });
  blocksEl.hidden = false;
  const list = $("#summaryBlockList");
  list.textContent = "";
  for (const part of p.parts) {
    const n = part.block + 1;
    let text;
    if (COUNTED_PARTS.includes(part.status)) {
      const blockLogged = t("summary.blockDistractions", { count: part.distractions.length });
      text = p.mode === "advanced"
        ? t("summary.blockItemAdvanced", { n, duration: formatDuration(part.elapsedMs), percent: part.focusPercent, logged: blockLogged })
        : t("summary.blockItem", { n, duration: formatDuration(part.elapsedMs), logged: blockLogged });
      if (part.startedOver) text += t("summary.blockStartedOver");
    } else {
      text = t(part.status === "short" ? "summary.blockShort" : "summary.blockUnsaved", { n });
    }
    const li = document.createElement("li");
    li.textContent = text;
    list.append(li);
  }
  list.hidden = !p.parts.length;

  // Breaks taken with Stop → Take a break inside the blocks (planned breaks aren't session time).
  const pauses = counted.flatMap((part) => part.pauses);
  const pausesEl = $("#summaryPauses");
  pausesEl.hidden = short || pauses.length === 0;
  pausesEl.textContent = pauses.length ? formatPauses(pauses, formatDuration) : "";

  const top = countCategories(distractions).slice(0, 3);
  const categoriesEl = $("#summaryCategories");
  categoriesEl.hidden = short || top.length === 0;
  categoriesEl.textContent = t("summary.categories", {
    count: top.length,
    list: top.map((category) => t("summary.categoryCount", { label: category.label, count: category.count })).join(t("common.listSeparator")),
  });

  // The time capsule line. Never allowed to break the summary (a capsule bug, or capsules.js
  // missing from a mixed-version cache).
  try {
    renderCapsuleNote();
  } catch (error) {
    console.error(error);
    $("#summaryCapsule").hidden = true;
  }
  safeRenderHistoryBadges(); // after the note, which may have saved readyAt
  showPlanSaveState(p);
}

// The amber circle on the Progress tab (setup) and "See your progress" (summary): how many time
// capsules are ready and not opened yet (readyUnopenedCount in js/capsules.js, read-only). The circle
// is aria-hidden. On the tab, screen readers get "1 message ready to open" from a hidden text next to
// it, so the tab's name keeps its streak ("Progress 3 days 1 message ready to open"); on the summary
// link it's in the link's name ("See your progress, 1 message ready to open"). Drawn on load, when
// the page is shown again, on storage changes, with every summary and on a language switch. A
// capsule problem only hides the circles: the screens keep working.
function renderHistoryBadges() {
  let count = 0;
  try {
    count = CAPSULES_ON ? readyUnopenedCount() : 0;
  } catch (error) {
    console.error(error);
    count = 0;
  }
  for (const link of [$("#progressTab"), $("#summaryHistoryLink")]) {
    const badge = link.querySelector(".capsule-badge");
    badge.textContent = count > 0 ? String(count) : "";
    badge.hidden = count === 0;
  }
  $("#progressTab .capsule-badge-text").textContent = count > 0 ? t("capsule.badgeTabLabel", { count }) : "";
  const summaryLink = $("#summaryHistoryLink");
  if (count > 0) summaryLink.setAttribute("aria-label", t("capsule.badgeSummaryLabel", { count }));
  else summaryLink.removeAttribute("aria-label");
}

// The storage event for the badge: a capsule sealed, opened or deleted in another tab, a session
// saved there (it can make a time capsule ready), or all site data cleared (key null).
function onCapsuleStorage(event) {
  if (event.key === null || event.key === HISTORY_KEY || (typeof CAPSULES_KEY === "string" && event.key === CAPSULES_KEY)) {
    safeRenderHistoryBadges();
  }
}

// Never lets a badge problem reach the caller (setup screen, summary, events).
function safeRenderHistoryBadges() {
  try {
    renderHistoryBadges();
  } catch (error) {
    console.error(error);
  }
}

// "A time capsule is ready to open in your history." when a capsule is ready, unopened and not yet
// announced. announceReadyCapsules (js/capsules.js) marks those announced (a failed write is
// silent), so it shows once per capsule. On a single session's summary and on a plan's, both
// times inside try/catch.
function renderCapsuleNote() {
  const note = $("#summaryCapsule");
  const show = announceReadyCapsules();
  note.textContent = show ? t("capsule.summaryReady") : "";
  note.hidden = !show;
}

// ---------- one tab at a time (Web Locks API) ----------

// With the app open in several tabs (or a tab and the installed app), only the tab holding the
// browser lock SESSION_LOCK runs the running session: timers, reactions, sounds, the time away
// card and every save. The others show "This session is open in another tab." (elsewhereScreen).
// The browser frees the lock by itself when its tab is closed, reloaded or crashes. "Continue
// here" takes it from the other tab, which then stops at once without saving anything more.
// The lock is held from the start (or resume) of a session until it's finished or discarded.
// The setup screen, the summary, history.html and stats.html need no lock.
// Without Web Locks (old browsers, or index.html opened as a file: locks need HTTPS) every tab
// runs the session on its own, as before this existed.
const SESSION_LOCK = "ct_session"; // a lock name, not a storage key: nothing is saved under it
const locks = (() => {
  try {
    return navigator.locks && typeof navigator.locks.request === "function" ? navigator.locks : null;
  } catch {
    return null;
  }
})();
// hold: { release } while this tab holds the lock. pending: an unanswered request (see takeControl).
// takeovers: how often another tab took the session over from this one (loseControl), so a question
// that was open then can tell its answer no longer counts.
const control = { hold: null, pending: null, takeovers: 0 };

// The session saved in ct_session_v1, if one is running (or ran out without being saved yet). A saved
// session that fails isSavedSessionShape (careful loading, audit C11) is moved aside to
// ct_session_v1_unreadable (moveAside): it's never resumed, and the setup screen shows.
function savedRunningSession() {
  const saved = readSaved(SESSION_KEY, isSavedSessionShape);
  if (saved.state === "unreadable") {
    moveAside(SESSION_KEY, saved.raw);
    return null;
  }
  return saved.state === "ok" && !saved.data.endedAt ? saved.data : null;
}

// The finished copy in ct_session_v1 of a session whose save failed (keepFinishedCopy), or null. As in
// loadSavedSession, a length outside the limits is corrected, and a missing or unknown personality
// becomes the character's own; a known one stays, because it's the one the session ran with. Only the
// returned object is corrected: nothing is written.
function savedFinishedCopy() {
  const saved = readSaved(SESSION_KEY, isSavedSessionShape);
  if (saved.state !== "ok" || !saved.data.endedAt) return null;
  const copy = saved.data;
  copy.durationMs = savedDurationMs(copy);
  if (typeof copy.style !== "string" || !Object.hasOwn(PERSONALITY_GROUPS, copy.style)) {
    copy.style = personalityOf(sessionCharacter(copy));
  }
  return copy;
}

// The plan saved in ct_plan_v1, if it's running: its block is the saved session (same startedAt),
// or it's in a break and no session is saved. Anything else (plans off, a block that isn't the
// saved session) is no plan: the saved session then runs as a single block. A session left saved
// after its block was already finished (a reload between the two writes) is removed here.
// A saved plan that fails isSavedPlanShape is moved aside to ct_plan_v1_unreadable, like a session.
function savedActivePlan(saved = savedRunningSession()) {
  if (!PLANS_ON) return null;
  const stored = readSaved(PLAN_KEY, isSavedPlanShape);
  if (stored.state === "unreadable") moveAside(PLAN_KEY, stored.raw);
  if (stored.state !== "ok") return null;
  const p = cleanStoredPlan(stored.data);
  if (p.phase === "block") return saved && saved.startedAt === p.blockStartedAt ? p : null;
  if (!saved) return p;
  if (p.parts.some((part) => part.startedAt === saved.startedAt)) {
    remove(SESSION_KEY);
    return p;
  }
  return null;
}

// Resolves true once this tab holds the lock, false if another tab holds it. steal: take it from
// that tab ("Continue here"). Without Web Locks, or if the browser refuses the request, always true.
function takeControl(steal) {
  if (!locks || control.hold) return Promise.resolve(true);
  if (control.pending) return control.pending; // e.g. a quick second tap on Start
  const mine = { release: null };
  control.pending = new Promise((resolve) => {
    locks
      .request(SESSION_LOCK, steal ? { steal: true } : { ifAvailable: true }, (lock) => {
        control.pending = null;
        if (!lock) {
          resolve(false);
          return undefined;
        }
        control.hold = mine;
        resolve(true);
        return new Promise((release) => (mine.release = release)); // held until releaseControl()
      })
      .catch(() => {
        control.pending = null;
        if (control.hold === mine) {
          control.hold = null;
          loseControl(); // another tab took it ("Continue here" there)
        } else {
          resolve(true); // refused before it was granted: carry on as without Web Locks
        }
      });
  });
  return control.pending;
}

function releaseControl() {
  const hold = control.hold;
  control.hold = null;
  if (hold) hold.release();
}

// Another tab took the session over. Everything here stops, and session is dropped before the
// dialogs close, so nothing that waits on them (or on a timer) saves anything more.
function loseControl() {
  control.takeovers++;
  pendingStart = null; // a start that waited for an older session to end: the other tab has it now
  clearInterval(tickTimer);
  stopBreakWatch(); // the other tab watches it
  cancelLeaveReminder();
  stopStage();
  closePicker(false);
  closeUndo(false);
  Object.assign(away, { from: 0, ms: 0, open: false, yes: false, hiddenAt: 0 });
  session = null;
  plan = null; // a plan (also in its break) is taken over as a whole
  if (typeof cancelBreath === "function") cancelBreath(); // a breath before a start: that start won't come
  document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
  document.title = PAGE_TITLE;
  showElsewhere();
}

// Picks up the session saved in ct_session_v1: after a reload, or when this tab takes it over.
// It's read only now, after the lock, so whatever the other tab logged is in it. Taking over
// works exactly like a reload: a leftAt the other tab saved when it was hidden (the switch to
// this tab) counts like a normal return, so 15 s or more away asks the time away card, here only.
// Returns false if there's no running session any more (it ended in the meantime).
function resumeSavedSession() {
  if (!loadSavedSession()) return false;
  if (!session) {
    enterBreak(false); // a plan in its break, or with its break over (no sound now)
    return true;
  }
  // A paused session never runs out: it always comes back paused, however long the break.
  if (!session.pausedAt && Date.now() >= effectiveEnd(session)) {
    onTimerRanOut(false);
  } else {
    enterSession();
    onVisibilityChange(); // a leave time saved before the reload counts like a normal return
    askPendingRestart(); // the page was reloaded before the continue/restart question was answered
  }
  return true;
}

// A saved session's length, as it's picked up: a length outside MIN_MINUTES–MAX_MINUTES (or not in
// whole minutes) becomes the nearest whole minute inside the limits.
function savedDurationMs(s) {
  const minutes = Number.isFinite(s.durationMs) ? Math.round(s.durationMs / MIN) : DEFAULT_MINUTES;
  return Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, minutes)) * MIN;
}

// Puts the saved plan and session into plan and session (this tab holds the lock), without showing
// anything: for a resume, and for ending an older one at Start (endOlderThenStart). false: there's
// no running session or plan any more.
function loadSavedSession() {
  const savedPlan = savedActivePlan(); // first: it also clears a block that was already finished
  const saved = savedRunningSession();
  if (!saved && !savedPlan) return false;
  plan = savedPlan;
  if (!saved) return true; // a plan in its break: no session
  session = saved;
  // Corrected once (it's saved right below), so the session goes on as usual.
  session.durationMs = savedDurationMs(session);
  // A session saved before personalities came from the character can hold any
  // style: it continues (and goes into the history) with the character's own.
  // A custom character that still exists keeps its current name.
  const character = sessionCharacter(saved);
  session.style = personalityOf(character);
  if (character.custom && !character.ghost) session.characterName = character.name;
  if (session.pausedAt) delete session.leftAt; // nothing is measured while paused
  save(SESSION_KEY, session);
  return true;
}

// Start-up with a running session saved, Start while one is saved, and "Continue here".
// Another tab holds the lock (and steal isn't set): the notice. The session ended meanwhile: setup.
async function continueSavedSession(steal) {
  if (!(await takeControl(steal))) {
    showElsewhere();
    return;
  }
  if (session || plan) return; // a quick second tap: it's already running here
  if (resumeSavedSession()) return;
  releaseControl();
  renderCharacterList();
  showScreen("setupScreen");
}

function onContinueHereClick() {
  setupView.saved = null; // the setup screen comes back after this session, as after any other
  if (prefs.endSound) unlockAudio(); // this tap is what allows the chime later, as on Start
  allowFocusSound(); // and the focus sound, as on Start
  continueSavedSession(true);
}

// Every way to the notice comes here: Start while another tab runs the session,
// start-up with the session running elsewhere, another tab's Continue here (loseControl), and the
// switch by itself below. The screen before it is hidden now, so focus would be lost: it goes to
// the heading, which a screen reader then reads. Without scrolling and with no focus outline.
function showElsewhere() {
  showScreen("elsewhereScreen");
  $("#elsewhereTitle").focus({ preventScroll: true });
}

// A tab showing the setup screen switches to the notice by itself when another tab runs a
// session, so Start doesn't have to be tapped to find out. Only from the plain setup screen:
// never from the summary, the "Welcome back" question (session is set then), the ragebait
// warning or any other open dialog, and never while this tab is starting a session itself.
// Without Web Locks the tabs can't tell, so nothing changes there.
function canShowElsewhere() {
  return Boolean(
    locks && !$("#setupScreen").hidden && !session && !plan && !control.hold && !control.pending &&
    !document.querySelector("dialog[open]") && (savedRunningSession() || savedActivePlan())
  );
}

// saved: where the setup screen was when the notice replaced it by itself (scroll position, the
// focused element and, for a character card, its id: the cards are rebuilt on the way back), so it
// looks the same when it comes back. In memory only. Cleared by Continue here.
const setupView = { saved: null };

function showElsewhereByItself() {
  const focused = document.activeElement;
  setupView.saved = {
    scrollY: window.scrollY,
    focused: focused && focused !== document.body ? focused : null,
    cardId: focused && focused.classList.contains("char-card") ? focused.dataset.id : null,
  };
  showElsewhere();
}

// Back on the setup screen after the notice (the session ended in the other tab, or no tab runs it
// any more): the scroll position and focus it had before the notice replaced it by itself. Nothing
// else needs restoring: the choices live in this tab's prefs and the setup screen's fields, which the
// notice leaves alone.
function restoreSetupView() {
  const saved = setupView.saved;
  setupView.saved = null;
  if (!saved) return;
  window.scrollTo(0, saved.scrollY);
  let target = saved.cardId
    ? $("#characterStep").querySelector(`.char-card[data-id="${CSS.escape(saved.cardId)}"]`)
    : saved.focused;
  // A card in a grid that is closed now (or anything else no longer shown): Change instead.
  if (target && target.isConnected && target.getClientRects().length === 0) target = saved.cardId ? $("#characterChange") : null;
  if (target && target.isConnected && target.getClientRects().length > 0) target.focus({ preventScroll: true });
}

// The notice is shown (by itself, after Start, at start-up or after another tab's Continue here),
// with no answer pending here.
function elsewhereShown() {
  return !$("#elsewhereScreen").hidden && !control.hold && !control.pending;
}

// The setup screen comes back as it was before the notice.
function backToSetup() {
  renderCharacterList();
  showScreen("setupScreen");
  restoreSetupView();
}

// Asks the browser whether another tab holds the lock (this one never does here) and follows it: the
// setup screen switches to the notice if one does, and the notice goes back to the setup screen if
// none does any more. The saved session alone isn't enough: its tab may have been closed, and then
// Start asks about it (askAboutOlder). visibleOnly: nothing changes if the page was hidden meanwhile.
async function followSessionLock(visibleOnly) {
  if (!locks || (!canShowElsewhere() && !elsewhereShown())) return;
  let held = [];
  try {
    ({ held } = await locks.query());
  } catch {
    return;
  }
  if (visibleOnly && document.hidden) return;
  const heldElsewhere = held.some((lock) => lock.name === SESSION_LOCK);
  // Checked again: something may have changed while the browser answered.
  if (heldElsewhere && canShowElsewhere()) showElsewhereByItself();
  else if (!heldElsewhere && elsewhereShown()) backToSetup();
}

// The page is shown again (another tab or app, or the back/forward cache). Android can freeze a
// tab in the background, so it may have missed the storage event of a session started elsewhere,
// or of a tab that was closed.
function checkSessionElsewhere() {
  if (!document.hidden) followSessionLock(true);
}

// How long after a storage event the lock is asked about (again): closing a tab saves its session
// one last time (the leave time), and the lock is freed only a moment after that save.
const LOCK_RECHECK_MS = 1000;
let lockRecheckTimer = 0;

// A storage event while the notice could come or go: the notice shows only if a tab still holds the
// lock a second later, so a tab that's closing doesn't bring it up (not even for a moment). A notice
// that's shown goes as soon as no tab holds the lock, asked now and again a second later.
function followSessionLockSoon() {
  clearTimeout(lockRecheckTimer);
  if (elsewhereShown()) followSessionLock(false);
  lockRecheckTimer = setTimeout(() => followSessionLock(false), LOCK_RECHECK_MS);
}

// "storage" only fires in the other tabs of the site, never in the one that saved. Every save of
// the running session fires it (each distraction, each leave), so both cases only act once:
// a session started in another tab replaces the setup screen with the notice (once that tab holds
// the lock, see followSessionLockSoon), and the notice goes when the session ends there (finished or
// discarded) or no tab runs it any more, bringing the setup screen back as it was.
// A plan's progress (ct_plan_v1) counts the same: during its breaks no session is saved.
// Without Web Locks the notice never shows, so nothing happens here.
function onStorage(event) {
  if (event.key !== SESSION_KEY && event.key !== PLAN_KEY && event.key !== null) return; // null: all storage was cleared
  const running = savedRunningSession() || savedActivePlan();
  if (locks && (canShowElsewhere() || (elsewhereShown() && running))) {
    followSessionLockSoon();
    return;
  }
  if ($("#elsewhereScreen").hidden || running) return;
  backToSetup();
}

// ---------- time away ----------

// The setup checkbox "Ask if I was distracted when I come back" (prefs.awayQuestion, on by default).
// Off: no card, neither on return nor at a session's end, and nothing is logged. leftAt is saved and
// cleared all the same (endOlderThenStart uses it). Read from the saved prefs at the moment the card
// would open, so a change made in another tab during the session counts. Anything but false is on.
function awayQuestionOn() {
  const saved = savedPrefs();
  return (Object.hasOwn(saved, "awayQuestion") ? saved.awayQuestion : prefs.awayQuestion) !== false;
}

// The checkbox as saved, and its hint, only while it's off. The text is set after showing it, so
// screen readers announce it.
function syncAwayQuestion() {
  prefs.awayQuestion = awayQuestionOn();
  $("#awayQuestionCheck").checked = prefs.awayQuestion;
  const hint = $("#awayQuestionHint");
  hint.hidden = prefs.awayQuestion;
  hint.textContent = prefs.awayQuestion ? "" : t("setup.awayQuestionHint");
}

// Changed in another tab: this tab's checkbox follows.
function onAwayQuestionStorage(event) {
  if (event.key === PREFS_KEY && event.newValue !== null) syncAwayQuestion();
}

// The page was hidden or shown again. The browser can't tell another app or tab from a locked
// screen, so the card only says "away". Nothing is ever logged without a tap. During a break
// leaving is fine: no leave time is saved and there's no reminder or card.
function onVisibilityChange() {
  if (!document.hidden) cancelLeaveReminder(); // any way back, also after the session ended meanwhile
  if (!session || session.endedAt || session.pausedAt) return;
  if (document.hidden) noteLeave();
  else noteReturn();
}

// Saved at once: on Android a background tab is often discarded and reloaded on return.
// If a card is already open or waiting, leftAt keeps its start: the time away then runs from
// the first leave to the last return, so after such a reload the card still covers all of it.
// A break can come in between (Stop → Take a break while the card waits): timeAwayMs leaves it out.
function noteLeave() {
  away.hiddenAt = Date.now();
  showLeaveReminder();
  if (session.leftAt) return;
  session.leftAt = away.ms ? away.from : away.hiddenAt;
  save(SESSION_KEY, session);
}

// The time away between leaving (from) and to, in whole seconds, without the breaks in between: a
// break is never time away. The one calculation for the card on return (noteReturn) and the one at
// the end (awayAtEndMs). Never longer than the session time until to, so a saved length always fits
// its session, as imports check. 0 if from makes no sense: missing, not a number, before the session
// started, or not before to (activeAt alone would count a from before the start as the whole session).
function timeAwayMs(s, from, to) {
  if (!Number.isFinite(from) || from < s.startedAt || from >= to) return 0;
  return Math.floor((activeAt(s, to) - activeAt(s, from)) / 1000) * 1000;
}

// Also runs right after a reload, with the leftAt saved before it.
function noteReturn() {
  if (!session.leftAt) return;
  // The timer check comes first: if the session ran out while away, the end logic wins (and
  // askAwayAtEnd asks about the time away before saving).
  tick();
  if (!session || session.endedAt) return;
  const now = Date.now();
  const from = session.leftAt;
  const total = timeAwayMs(session, from, now); // without the breaks since then
  // With a card open or waiting, only this latest absence decides whether anything changes.
  const absence = away.ms ? now - away.hiddenAt : total;
  delete session.leftAt;
  save(SESSION_KEY, session);
  if (absence < AWAY_ASK_AFTER_MS || !total) return; // short (or leftAt makes no sense): nothing happens
  away.from = from;
  away.ms = total; // whole seconds, as shown and saved
  closeUndo(false); // its 5 s are long over, but timers in a hidden page can run late
  if (away.open) showAwayQuestion(); // left again while the card was open: the new total
  else askPendingAway();
  // No card (the question is off): a continue/restart question that waited for the Undo window closed
  // above comes now. With a dialog open, closing that one asks it.
  if (!document.querySelector("dialog[open]")) askPendingRestart();
}

// An open question (Stop, continue/restart) comes first: closing it calls this again. During a
// break it waits for Resume. With the question off, the time away is dropped instead.
function askPendingAway() {
  if (!away.ms || away.open || !session || session.endedAt || session.pausedAt) return;
  if (document.querySelector("dialog[open]")) return;
  if (!awayQuestionOn()) {
    Object.assign(away, { from: 0, ms: 0 });
    return;
  }
  away.open = true;
  away.yes = false;
  // The level1 pose, held still: no blinking and no "doing well" pose while the card is open.
  stopReaction();
  stage.reacting = true;
  setPose("level1");
  showAwayQuestion();
  $("#awayDialog").showModal();
}

function showAwayQuestion() {
  $("#awayTitle").textContent = t("away.title", { duration: formatDuration(away.ms) });
}

// Every way the card closes ends up here: "Yes", "No", Esc, the session ending.
function onAwayClosed() {
  const { yes, from, ms } = away;
  Object.assign(away, { from: 0, ms: 0, open: false, yes: false });
  if (!session || session.endedAt) return; // the timer ran out while it was open: nothing is logged
  if (yes) logAwayDistraction(from, ms); // its reaction takes over the pose
  else endReaction();
  askPendingRestart();
}

// "Yes" logs the measured time away: at is the moment the page was left, the level comes
// from the length (awayLevel in history-store.js), and Advanced mode saves the length itself
// (Simple mode has no lengths: ms 0). The category is "phone" (shown as "Screen") and there's no
// picker. Reaction, Undo and the level 5 continue/restart question work as for a tap. If only
// part of it was a distraction, Undo it and log that part by hand.
function logAwayDistraction(from, ms) {
  const level = awayLevel(ms);
  const distraction = {
    at: from, level, ms: session.mode === "advanced" ? ms : 0, category: "phone", source: "away",
  };
  addDistraction(distraction, level === 5);
}

// ---------- leave reminder (system notification) ----------

// Optional: the setup checkbox "Remind me if I leave the app" (prefs.leaveReminder, off by default).
// Page hidden during a running session: one system notification at once, shown through the
// service worker, because new Notification() doesn't work on Android Chrome. Tapping it brings the
// app back (notificationclick in sw.js). Coming back any way closes it. It never logs anything: the
// time away card handles the return as always. It's the app speaking, never a character.
// No timer: Android throttles hidden pages hard, so a delayed one came late or not at all. And no
// waiting either: showNotification is called inside the visibilitychange handler itself, with the
// registration fetched beforehand, because iOS freezes a Home Screen app very soon after it's left.
// No push, no backend.
const LEAVE_REMINDER_TAG = "ct-leave-reminder"; // a new notification with this tag replaces the old one
// The one switch for iPhones and iPads. Untested on a real device: false turns it off there again.
const LEAVE_REMINDER_ON_IOS = true;
// registration: the service worker registration, kept ready for the synchronous call (see above).
// unloading: set by pagehide. It comes before the visibilitychange of a reload, a closed tab or a
// link to another page, and these never get a reminder: the session carries on as before and is
// picked up on the next open. Cleared by pageshow (back from the back/forward cache).
// clientId: this tab's id as the service worker knows it (see askClientId), or null. In memory only.
const leaveReminder = { registration: null, unloading: false, clientId: null };

// iPhones and iPads: only in the Home Screen app. Safari tabs have no web notifications at all
// (there the checks below are false anyway: iOS only turns these APIs on for Home Screen apps).
function leaveReminderSupported() {
  try {
    return (
      (!isIOS() || (LEAVE_REMINDER_ON_IOS && inHomeScreenApp())) &&
      "Notification" in window && "serviceWorker" in navigator &&
      "ServiceWorkerRegistration" in window && "showNotification" in ServiceWorkerRegistration.prototype
    );
  } catch {
    return false;
  }
}

function notificationsAllowed() {
  return leaveReminderSupported() && Notification.permission === "granted";
}

// Unsupported: the row stays hidden. Permission taken back (or reset) since the box was ticked:
// it shows unticked, and permission is never asked for again without a tap.
function initLeaveReminder() {
  if (!leaveReminderSupported()) return;
  if (prefs.leaveReminder && !notificationsAllowed()) savePrefs({ leaveReminder: false });
  const check = $("#leaveReminderCheck");
  check.checked = prefs.leaveReminder;
  check.addEventListener("change", onLeaveReminderChange);
  $("#leaveReminderRow").hidden = false;
  keepLeaveReminderRegistration();
}

// Keeps the registration for showLeaveReminder. getRegistration answers at once if the service
// worker is already set up. On a first visit it isn't yet (sw-register.js registers it after this
// load), so ready fills it in as soon as the worker is active. The object stays the same after an
// update (its active worker changes), so this is only needed once per page.
// Each time, this tab also asks the worker for its client id (askClientId), and once more when a
// new worker takes over (controllerchange): an old worker from before this feature never answers.
function keepLeaveReminderRegistration() {
  const keep = (registration) => {
    if (!registration) return;
    leaveReminder.registration = registration;
    askClientId(registration);
  };
  try {
    navigator.serviceWorker.getRegistration().then(keep, () => {});
    navigator.serviceWorker.ready.then(keep, () => {});
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (leaveReminder.registration) askClientId(leaveReminder.registration);
    });
  } catch {
    // not supported: no reminder
  }
}

// Asks the active service worker "who am I?" ("ct-whoami" in sw.js) and keeps the answer: this tab's
// client id, which showLeaveReminder puts in the notification so a tap brings back this window and
// not just any app window (audit C5, known bug F8). The id belongs to the tab, not to the worker,
// so once known it isn't asked again. No answer (no active worker yet, or an old one without the
// question): it stays null, and a tap uses the service worker's fallback (the first app window).
function askClientId(registration) {
  if (leaveReminder.clientId || !registration.active) return;
  try {
    const channel = new MessageChannel();
    channel.port1.onmessage = (event) => {
      const answer = event.data;
      const id = answer && answer.type === "ct-whoami" ? answer.clientId : null;
      if (typeof id === "string" && id && id.length <= 200) leaveReminder.clientId = id;
      channel.port1.close();
    };
    registration.active.postMessage({ type: "ct-whoami" }, [channel.port2]);
  } catch {
    // not supported: no id, the fallback applies
  }
}

// Browsers only show the permission prompt inside a tap, so it's asked right here.
// Denied (now or earlier): unticked, with the hint. Prompt closed without an answer: just unticked.
async function onLeaveReminderChange() {
  const check = $("#leaveReminderCheck");
  const hint = $("#leaveReminderHint");
  hint.hidden = true;
  if (!check.checked) {
    savePrefs({ leaveReminder: false });
    return;
  }
  let permission = Notification.permission;
  if (permission === "default") {
    try {
      permission = await new Promise((resolve) => {
        const asked = Notification.requestPermission(resolve); // older browsers: the callback only
        if (asked) asked.then(resolve, () => resolve("default"));
      });
    } catch {
      permission = "default";
    }
  }
  const allowed = permission === "granted";
  check.checked = allowed;
  savePrefs({ leaveReminder: allowed });
  if (permission === "denied") {
    hint.hidden = false;
    hint.textContent = t("setup.leaveReminderBlocked"); // set after showing it, so screen readers announce it
  }
}

// More than AWAY_ASK_AFTER_MS of the session must be left: a session ending sooner gets its chime
// and summary instead. Only the tab running the session (see "one tab at a time"), never during a break.
function leaveReminderWanted() {
  return Boolean(
    prefs.leaveReminder && notificationsAllowed() && document.hidden && !leaveReminder.unloading &&
    session && !session.endedAt && !session.pausedAt && (!locks || control.hold) &&
    effectiveEnd(session) - Date.now() > AWAY_ASK_AFTER_MS,
  );
}

// From noteLeave, i.e. inside the visibilitychange handler. Every leave shows it again; the same
// tag means there's never more than one. Sound and vibration: the phone's defaults for the site.
// renotify: a notification that replaces one with the same tag (e.g. an older reminder still in the
// notification shade) is silent without it. Browsers that don't support it (Safari, Firefox) skip
// it; it only throws with an empty tag, and the tag here is never empty.
// Its text is in this page's language (t): the service worker only handles the tap, so it never
// needs to know the language (it can't read the saved prefs anyway).
// data.clientId: this tab's id (see askClientId), or null; the tap brings back this window.
function showLeaveReminder() {
  if (!leaveReminderWanted()) return;
  const registration = leaveReminder.registration;
  if (!registration || !registration.active) return; // no service worker yet: no reminder
  let shown;
  try {
    shown = registration.showNotification(t("notification.title"), {
      body: t("notification.body"),
      icon: "icons/icon-192.png",
      tag: LEAVE_REMINDER_TAG,
      renotify: true,
      data: { clientId: leaveReminder.clientId },
    });
  } catch {
    return; // unsupported: the session carries on without it
  }
  Promise.resolve(shown).then(
    // Came back, or the session ended, while it was being shown.
    () => {
      if (!document.hidden || !session || session.endedAt) cancelLeaveReminder();
    },
    () => {}, // refused: the session carries on without it
  );
}

// Closes it if it's showing: on every return to the page, every end of the session in this tab,
// and at start-up.
function cancelLeaveReminder() {
  if (!notificationsAllowed()) return; // nothing can be showing
  try {
    navigator.serviceWorker
      .getRegistration()
      .then((registration) => (registration ? registration.getNotifications({ tag: LEAVE_REMINDER_TAG }) : []))
      .then((notifications) => notifications.forEach((notification) => notification.close()))
      .catch(() => {});
  } catch {
    // not supported: fine
  }
}

// Once per device, after a session is saved: asks the browser to mark this site's storage as
// persistent, so it isn't cleared on its own (e.g. when the device runs low on space). The
// browser decides; nothing is shown either way. Skipped in Firefox, which would show a
// permission bar right after the session (persistRequested is still set, so it's not tried again).
function requestPersistentStorage() {
  if (prefs.persistRequested) return;
  savePrefs({ persistRequested: true });
  if (/Firefox\/|FxiOS/.test(navigator.userAgent)) return;
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch {
    // not supported: fine
  }
}

// keep: false when "Save this session to your history" was unticked: the session
// doesn't count, so nothing is saved and there's no summary to judge it. Straight back
// to the setup screen instead, like Discard in the "Welcome back" dialog.
// endPlan: End plan in a plan's Stop dialog: this block ends the same way, then the plan's summary.
// In a plan the block's end leads to its planned break (afterPlanBlock), not to a summary.
function finishSession(endedAt, keep = true, endPlan = false) {
  clearInterval(tickTimer);
  cancelLeaveReminder();
  stopStage();
  closePicker(false);
  closeUndo(false);
  // Ended during a break: endedAt is when it started, and that open break isn't kept.
  session.endedAt = Math.min(endedAt, effectiveEnd(session));
  session.pausedAt = null;
  // saveFinishedSession never throws: an unexpected error is "failed", so the summary still shows,
  // with Try again and Download (careful loading, audit C10).
  const saved = keep ? saveFinishedSession(session) : "";
  if (saved === "saved" || saved === "exists") requestPersistentStorage();
  rememberIntention(session.startedAt, session.intention, saved);
  if (plan) {
    afterPlanBlock(keep ? saved : "unsaved", endPlan);
    return;
  }
  remove(PLAN_KEY); // a leftover plan this session wasn't part of (e.g. while plans were off)
  // The browser refused to store it: it stays here (Try again / Download on the summary) and its copy
  // in ct_session_v1 is kept, marked finished (see "a finished session whose save failed").
  unsaved = saved === "failed" ? { session, endedBy: undefined } : null;
  if (unsaved) keepFinishedCopy(session);
  else remove(SESSION_KEY);
  if (!pendingStart) releaseControl(); // a new start keeps it (startPending)
  document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
  document.title = PAGE_TITLE;
  // Ended for a new start (endOlderThenStart): that starts instead of the summary, unless the save
  // failed ("Your last session isn't saved yet" first).
  if (pendingStart) {
    startPending(Boolean(unsaved));
    return;
  }
  if (!keep) {
    session = null;
    renderCharacterList();
    showScreen("setupScreen");
    return;
  }
  // A problem drawing the summary never leaves the page on the stopped session screen.
  try {
    renderSummary(saved);
  } catch (error) {
    console.error(error);
  }
  showScreen("summaryScreen");
  // Focus was on the session (now hidden): the title gets it, so a screen reader reads the result.
  $("#summaryTitle").focus({ preventScroll: true });
}

// Back soon after the end (or watching it end): saved as a full session, as always.
// Back much later: the app can't tell whether the user kept focusing, so it asks.
// Either way, if the page was left 15 s or more before the end, the time away card asks about that
// part first (askAwayAtEnd; after "Welcome back" only once Save is tapped).
// running: called by the running timer (not on start-up after a reload or reopen).
// The chime only plays if the end is happening right now, not when someone comes back later. It
// comes before the card, so it's never delayed.
function onTimerRanOut(running) {
  const endedAt = effectiveEnd(session);
  const late = Date.now() - endedAt;
  if (late > REOPEN_ASK_AFTER_MS) {
    askSaveLateSession(endedAt);
    return;
  }
  if (running && late <= (document.hidden ? END_SOUND_HIDDEN_MS : END_SOUND_VISIBLE_MS)) announceEnd();
  askAwayAtEnd(endedAt, false);
}

// The session stops before a question about its end ("Welcome back", the time away card at the end).
// Only in memory: session.endedAt stops it, and a dialog closed below (continue/restart, End
// session, a time away card that was open) sees it as ended. ct_session_v1 stays as it was until
// the answer, so closing or reloading the page now asks again next time. The focus sound fades out now
// (the chime, if any, has just started and plays over it), not when the question is answered. In a plan
// the block's break is watched for its end sound (startBreakWatch); without one the screen may turn off.
function stopAtEnd(endedAt) {
  clearInterval(tickTimer);
  cancelLeaveReminder();
  stopStage();
  closePicker(false);
  closeUndo(false);
  session.endedAt = endedAt;
  updateFocusSound();
  startBreakWatch(endedAt);
  updateWakeLock();
  document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
  document.title = PAGE_TITLE;
}

async function askSaveLateSession(endedAt) {
  stopAtEnd(endedAt);
  showScreen("setupScreen");

  const character = sessionCharacter(session);
  $("#lateText").textContent = t("late.text", {
    minutes: Math.round(session.durationMs / MIN), mode: modeName(session.mode), name: character.name,
    ago: formatTimeAgo(Date.now() - endedAt),
  });

  // Discard deletes the session, so only a tap on a button answers (Esc asks again).
  // Another tab taking the session over closes the dialog: then this one stops asking.
  const late = session;
  let answer = "";
  while (answer !== "save" && answer !== "discard") {
    answer = await ask($("#lateDialog"));
    if (session !== late) return;
  }

  if (answer === "save") {
    askAwayAtEnd(endedAt, true);
  } else if (plan) {
    afterPlanBlock("discarded", false); // the plan goes on: its break started when the block ended
  } else {
    remove(SESSION_KEY);
    session = null;
    renderCharacterList();
    if (pendingStart) startPending(false); // discarded for a new start (endOlderThenStart)
    else releaseControl();
  }
}

// ---------- time away at the end ----------

// The session ran out while the page was hidden: leftAt is still set (the return is handled after
// the timer check, see noteReturn), or the page was closed and opened again. The session time
// between leaving and the end (timeAwayMs: without the breaks after leaving), or 0 if it's under
// AWAY_MIN_MS or leftAt makes no sense.
function awayAtEndMs(s, endedAt) {
  const ms = timeAwayMs(s, s.leftAt, endedAt);
  return ms >= AWAY_MIN_MS ? ms : 0;
}

// Before the session that ran out is saved: if the page was left 15 s or more before the end, the
// time away card asks about that part ("You were away for the last 24 min of the session."). "Yes"
// adds the usual away distraction (as logAwayDistraction: at the moment the page was left, level
// from awayLevel, ms only in Advanced mode, "phone", source "away"), but straight into the session:
// no reaction, no Undo and no continue/restart question (also at level 5: the session is over).
// "No" or Esc saves it as it was. Then finishSession saves it and shows the summary (in a plan:
// the block's break, the answer belongs to this block only). No card (also while the question is
// off, see awayQuestionOn): saved at once.
// afterLate: Save in "Welcome back", which already stopped the session and shows the setup screen:
// the card comes right over it. Otherwise the card is shown over the session screen at its end
// (0:00, full bar, the character's level1 pose held still, as for the card during a session),
// also when the app was opened again after the end.
async function askAwayAtEnd(endedAt, afterLate) {
  const ms = awayQuestionOn() ? awayAtEndMs(session, endedAt) : 0;
  if (!ms) {
    finishSession(endedAt);
    return;
  }
  const ended = session;
  const from = session.leftAt;
  const card = $("#awayDialog");
  if (!afterLate) {
    const cardOpen = card.open; // the card of an earlier return, left open when the page was left again
    stopAtEnd(endedAt);
    showEndedSession();
    // Its close event comes later: it must not answer the new card.
    if (cardOpen) await new Promise((resolve) => card.addEventListener("close", resolve, { once: true }));
    if (session !== ended) return; // another tab took it over meanwhile: it asks there
  }
  $("#awayTitle").textContent = t("away.titleEnded", { duration: formatDuration(ms) });
  const answer = await ask(card);
  if (session !== ended) return; // another tab took it over: this one stops asking
  if (answer === "yes") {
    session.distractions.push({
      at: from, level: awayLevel(ms), ms: session.mode === "advanced" ? ms : 0, category: "phone", source: "away",
    });
  }
  finishSession(endedAt);
}

// The session screen at the end of a session that ran out (stopAtEnd has already stopped it). Built
// by enterSession if the app was just opened (its tick does nothing: the session counts as ended).
function showEndedSession() {
  if ($("#sessionScreen").hidden) {
    enterSession();
    clearInterval(tickTimer);
    stopStage();
  }
  $("#timer").textContent = formatClock(0);
  $("#endClock").textContent = formatClock(0);
  $("#progressBar").style.width = "100%";
  if (plan) updatePlanTimeline(1);
  document.title = PAGE_TITLE;
  stage.reacting = true; // held still: no blinking while the card is open
  setPose("level1");
}

// ---------- motivation ----------

function motivationPhase(elapsed, duration) {
  const progress = elapsed / duration;
  if (duration >= 35 * MIN) {
    if (elapsed < 10 * MIN) return "general";
    if (elapsed < 20 * MIN) return "hardest";
    return progress < 0.85 ? "middle" : "final";
  }
  return progress < 0.85 ? "short" : "final";
}

// ---------- motivation: how the session is going (Rough patch / Steady) ----------

// Motivate me picks its group at every tap (motivationGroup): the final phase keeps its own
// messages; otherwise "rough" after several distractions, "steady" after a long calm stretch,
// else the phase. The rules are in the header of js/data/messages.js. Worked out from
// session.distractions each time, so an Undo is left out at once. Nothing is saved for it.

// When the app saw each distraction logged, in this page only (a WeakMap: forgotten with the
// distraction). For time away that's the return, not the moment the page was left.
const loggedAt = new WeakMap();

// When a distraction counts, in session time: when it was logged. After a reload (or from another
// tab) that isn't known: a tap's own moment (at), and time away's return where its length is saved
// (Advanced: the session time at at, plus ms. ms has no breaks in it, so at + ms as a clock time would
// be too early if a break came in between). Simple mode doesn't save the length, so there it counts
// from the moment the page was left.
function distractionActiveAt(s, d) {
  if (loggedAt.has(d)) return activeAt(s, loggedAt.get(d));
  return activeAt(s, d.at) + (d.source === "away" ? d.ms || 0 : 0);
}

// Session time at a moment, without the breaks before it (a moment inside a break: where it started).
function activeAt(s, time) {
  const pauses = Array.isArray(s.pauses) ? s.pauses : [];
  const paused = pauses.reduce((sum, p) => (p.at < time ? sum + Math.min(p.ms, time - p.at) : sum), 0);
  return Math.max(0, time - s.startedAt - paused);
}

// A big one: level 4-5 in Simple mode ("A lot", "Completely"), 5 min or longer in Advanced mode.
function isBigDistraction(s, d) {
  return s.mode === "advanced" ? (d.ms || 0) >= 5 * MIN : d.level >= 4;
}

// "rough", "steady" or null, at elapsed (session time so far, without breaks).
function motivationState(s, elapsed) {
  const ago = s.distractions.map((d) => ({ d, ms: elapsed - distractionActiveAt(s, d) }));
  const within = (item, ms) => item.ms <= ms;
  if (ago.filter((item) => within(item, 10 * MIN)).length >= 3) return "rough";
  if (ago.some((item) => within(item, 5 * MIN) && isBigDistraction(s, item.d))) return "rough";
  if (elapsed >= 15 * MIN && !ago.some((item) => within(item, 15 * MIN))) return "steady";
  return null;
}

function motivationGroup(elapsed) {
  const phase = motivationPhase(elapsed, session.durationMs);
  if (phase === "final" || !MOTIVATION_STATES_ENABLED) return phase;
  return motivationState(session, elapsed) || phase;
}

// A new session (or plan block): every group starts again at a random message.
function resetMotivation() {
  Object.assign(motivation, { phase: null, group: null, positions: {} });
}

// A new phase while the card shows a phase message: the card quietly shows what a tap would show
// now (no separate notification). A Rough patch or Steady message on the card stays.
function updateMotivationPhase(elapsed) {
  const phase = motivationPhase(elapsed, session.durationMs);
  if (phase === motivation.phase) return;
  motivation.phase = phase;
  const stateShown = motivation.group === "rough" || motivation.group === "steady";
  if (!$("#motivationCard").hidden && !stateShown) showMotivation(motivationGroup(elapsed));
}

function onMotivateClick() {
  if (!session || session.endedAt) return;
  showMotivation(motivationGroup(activeElapsed(session)));
  scrollMotivationIntoView();
}

// On short screens the card opens under the sticky bottom bar, so scroll it up
// just far enough to sit 12px above the bar (which is taller while the picker is open).
// Not on landscape phones: there the card takes the distraction buttons' place, above the bar.
function scrollMotivationIntoView() {
  if (isCompactLandscape()) return;
  const overlap = $("#motivationCard").getBoundingClientRect().bottom - ($(".session-bar").getBoundingClientRect().top - 12);
  if (overlap > 0) window.scrollBy({ top: overlap, behavior: "smooth" });
}

// ---------- landscape phones ----------

// The compact layout in style.css ("Layout (screen sizes)" in the README): the category picker
// and the motivation card take the distraction buttons' place in the right column, so only one
// of them can be seen at a time. The layout itself is CSS; these only cover what CSS can't:
// which one wins (showPicker), where focus goes (closePicker) and the card's text size.
const COMPACT_LANDSCAPE = matchMedia("(orientation: landscape) and (max-height: 500px)");

function isCompactLandscape() {
  return COMPACT_LANDSCAPE.matches;
}

// The card is exactly the size of the distraction buttons' block there. If its message doesn't
// fit, the text gets a step smaller (fit-1, then fit-2 in style.css); if even that doesn't
// fit, the card scrolls inside itself. Never the other way round: it can't push the bar down.
const CARD_FIT_STEPS = ["fit-1", "fit-2"];

function fitMotivationCard() {
  const card = $("#motivationCard");
  card.classList.remove(...CARD_FIT_STEPS);
  if (card.hidden || !isCompactLandscape()) return;
  for (const step of CARD_FIT_STEPS) {
    if (card.scrollHeight <= card.clientHeight) return;
    card.classList.remove(...CARD_FIT_STEPS);
    card.classList.add(step);
  }
}

// Again whenever the card's size changes: rotating the phone, or a new message (showMotivation).
function initMotivationFit() {
  if (typeof ResizeObserver === "function") new ResizeObserver(fitMotivationCard).observe($("#motivationCard"));
  if (typeof COMPACT_LANDSCAPE.addEventListener === "function") COMPACT_LANDSCAPE.addEventListener("change", fitMotivationCard);
}

// The group's next message: the first time in this session a random one, then the next in order.
function showMotivation(group) {
  const messages = MOTIVATION[group];
  const positions = motivation.positions;
  positions[group] = group in positions ? (positions[group] + 1) % messages.length : Math.floor(Math.random() * messages.length);
  motivation.group = group;
  const message = messages[positions[group]];
  $("#motivationBadge").textContent = t(message.type === "fact" ? "motivation.fact" : "motivation.boost");
  $("#motivationBadge").dataset.type = message.type;
  $("#motivationText").textContent = message.text;
  $("#motivationCard").hidden = false;
  fitMotivationCard();
}

// ---------- a finished session whose save failed ----------

// saveFinishedSession said "failed" (storage full, or site data blocked during the session). Nothing
// is dropped without a choice: a single session's summary offers Try again and Download this session
// (onSummaryRetry, onSummaryDownload), Start over's first part gets the same choice in a dialog before
// the new session starts (rescueFirstPart). No new stored state and no new key: the held session is in
// memory, and ct_session_v1 keeps a copy marked finished (keepFinishedCopy). The next start-up tries to
// save that copy once and shows its summary (restoreFinishedCopy), and Start in any tab asks before it
// replaces it (stillUnsaved). A plan's blocks that
// couldn't be saved are held the same way (unsavedBlocks, "a plan's blocks whose save failed" below).

// The finished single session the browser refused to store, while this tab shows its summary, or the
// setup screen after it: { session, endedBy }. In memory only: after a reload it comes back from its
// finished copy in ct_session_v1. Cleared once it's saved (Try again, or at start-up) or dropped on
// purpose ("Start anyway").
let unsaved = null;

// A finished session's copy without the fields that only mean something while it runs.
function compactFinished(s, endedAt) {
  const { pausedAt, leftAt, restartPending, ...rest } = s;
  return { ...rest, endedAt };
}

// Keeps the session's copy in ct_session_v1, marked finished with endedAt (the field that already
// exists): savedRunningSession ignores a finished copy, so the start-up restore, another tab's Start,
// onStorage and canShowElsewhere all see no running session, and a reload never starts it again
// (savedFinishedCopy is what reads it).
// First the copy from memory. If that doesn't fit (storage full: endedAt makes it a few characters
// longer), the copy already stored, marked finished: without pausedAt it's always shorter than what's
// there, so it fits even at the limit (distractions logged after storage filled up are then only in
// memory and in the download). Site data blocked: nothing can be written, it stays as it was.
function keepFinishedCopy(s) {
  if (save(SESSION_KEY, compactFinished(s, s.endedAt))) return;
  const stored = load(SESSION_KEY, null);
  if (stored && stored.startedAt === s.startedAt) save(SESSION_KEY, compactFinished(stored, s.endedAt));
}

// Once the session is in the history, its copy goes, but only if ct_session_v1 still holds this
// session: another tab may have started a new one meanwhile.
function removeSessionCopy(s) {
  const stored = load(SESSION_KEY, null);
  if (stored && stored.startedAt === s.startedAt) remove(SESSION_KEY);
}

// "concentraining-session-2026-12-04-1432.json" (kind "session": the session's start) or
// "concentraining-plan-2026-12-04-1432.json" (kind "plan": the plan's start), by this device's clock.
function exportFileName(kind, startedAt) {
  const date = new Date(startedAt);
  const pad = (n) => String(n).padStart(2, "0");
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `concentraining-${kind}-${day}-${pad(date.getHours())}${pad(date.getMinutes())}.json`;
}

// A normal export file (same format and version as History's Export, built by buildHistoryExport)
// with exactly this one session, built from memory, so it also works while site data is blocked.
// Import on the History page adds it (its own check skips it if it's already there).
// Its intention and the note typed on its summary (heldNotes) go into the file's "notes" list.
function downloadSession(s, endedBy) {
  const entry = historyEntry(s, endedBy);
  if (entry) downloadJson(buildHistoryExport(new Map(), [], [entry], heldNotes([entry], s.intention)), exportFileName("session", s.startedAt));
}

// A status line's text set again even when it's the same, so a screen reader reads it again.
function setStatus(el, text) {
  el.textContent = "";
  el.textContent = text;
}

// A "Couldn't save" line (summary, plan's break and summary, Start over's first part): text, or, in
// the strict case where an earlier copy of unreadable history is in the way (historyCopyInTheWay in
// history-store.js), why it keeps failing and what to do, with a link that opens the History page in
// a new tab (so what's held here isn't lost). Read out again like setStatus.
function setSaveLine(el, text) {
  if (historyCopyInTheWay()) showWithHistoryLink(el, t("save.copyInTheWay"), t("save.openHistory"));
  else setStatus(el, text);
}

// The held session is in the history now ("saved" or "exists"): it's no longer held, and its copy goes.
function settleUnsaved(saved) {
  const done = unsaved.session;
  unsaved = null;
  removeSessionCopy(done);
  requestPersistentStorage();
  rememberIntention(done.startedAt, done.intention, saved);
}

// Start-up with a finished copy in ct_session_v1 and nothing running: it's held again (unsaved), and
// one save is tried. "saved": its summary, as after a Try again that worked. "failed": its summary with
// Try again and Download, as before the reload (nothing was written, so the copy stays as it was).
// "exists" (e.g. its file was imported, or another tab saved it) or "short": the copy goes, and the
// setup screen shows. The lock is held during the save, so two tabs opened at once never save together,
// and freed before anything shows. Another tab holds it: the setup screen (or the notice, if a session
// runs there); Start still asks about the copy.
async function restoreFinishedCopy() {
  if (!(await takeControl(false))) {
    showScreen("setupScreen");
    pickNewCharacter();
    followSessionLockSoon();
    return;
  }
  if (session || plan) return;
  const copy = savedFinishedCopy(); // read again, now with the lock
  if (!copy && resumeSavedSession()) return; // another tab started one meanwhile, and was closed
  let saved = "";
  if (copy) {
    unsaved = { session: copy, endedBy: undefined };
    saved = saveFinishedSession(copy);
    if (saved === "short") {
      unsaved = null;
      removeSessionCopy(copy);
    } else if (saved !== "failed") {
      settleUnsaved(saved);
    }
  }
  releaseControl();
  if (saved !== "saved" && saved !== "failed") {
    showScreen("setupScreen");
    pickNewCharacter();
    return;
  }
  pickNewCharacter(); // first: it moves focus
  session = copy;
  // A problem drawing the summary never leaves a blank page (as in finishSession).
  try {
    renderSummary(saved);
  } catch (error) {
    console.error(error);
  }
  showScreen("summaryScreen");
  if (saved === "saved") setStatus($("#summaryRescueStatus"), t("summary.retrySaved"));
  $("#summaryTitle").focus({ preventScroll: true });
}

// Try again on the summary: "saved" or "exists" (it's in the history now, e.g. imported meanwhile:
// never twice) turns the summary into the normal saved one. "failed": it stays as it is, the line is
// read out again.
function onSummaryRetry() {
  if (summaryPlan) {
    onPlanSummaryRetry();
    return;
  }
  if (!unsaved || unsaved.session !== session) return;
  const saved = saveFinishedSession(session, unsaved.endedBy);
  if (saved === "failed") {
    setSaveLine($("#summarySaveError"), t("summary.saveError"));
    return;
  }
  settleUnsaved(saved);
  showSummarySaveState(saved); // the note typed meanwhile is written now (renderSummaryNote)
  setStatus($("#summaryRescueStatus"), t("summary.retrySaved"));
  // The tapped button is gone: focus goes to the next thing to do, without scrolling.
  $("#newSessionButton").focus({ preventScroll: true });
}

function onSummaryDownload() {
  if (summaryPlan) {
    const count = heldBlocks(summaryPlan).length;
    if (!count) return;
    downloadUnsavedBlocks();
    setStatus($("#summaryRescueStatus"), t("summary.blocksDownloaded", { count }));
    return;
  }
  if (!unsaved) return;
  downloadSession(unsaved.session, unsaved.endedBy);
  setStatus($("#summaryRescueStatus"), t("summary.downloaded"));
}

// Whether a session, or blocks of a plan, are still held unsaved. What got into the history meanwhile
// (its downloaded file imported in another tab) no longer is. With nothing held here, a finished copy in
// ct_session_v1 (its save failed in another tab, or before this page was loaded) is held from now on.
function stillUnsaved() {
  dropUnsavedInHistory();
  refreshUnsavedBlocks();
  if (!unsaved && !unsavedBlocks) {
    const copy = savedFinishedCopy();
    if (copy && sessionFocus(copy).elapsedMs < HISTORY_MIN_MS) removeSessionCopy(copy); // "short": never saved
    else if (copy) unsaved = { session: copy, endedBy: undefined };
    dropUnsavedInHistory();
  }
  return Boolean(unsaved || unsavedBlocks);
}

function dropUnsavedInHistory() {
  if (!unsaved || !loadHistory().some((entry) => entry.startedAt === unsaved.session.startedAt)) return;
  removeSessionCopy(unsaved.session);
  rememberIntention(unsaved.session.startedAt, unsaved.session.intention, "exists");
  writeHeldNote(unsaved.session.startedAt);
  unsaved = null;
}

// The back/forward cache brings a page back with its memory, and it got no storage events meanwhile. If
// it left with a held session whose copy was in ct_session_v1, and that copy is gone without being in the
// history, it was deleted on purpose ("Delete all data", or "Start anyway" in another tab): it must not
// come back from memory. Storage blocked: unknown, so the session stays held.
let heldCopyOnLeave = null; // the held session's startedAt when the page was left, if its copy was there

function noteHeldCopy() {
  const copy = unsaved && savedFinishedCopy();
  heldCopyOnLeave = copy && copy.startedAt === unsaved.session.startedAt ? copy.startedAt : null;
}

function heldCopyRemoved() {
  if (!unsaved || unsaved.session.startedAt !== heldCopyOnLeave) return false;
  const saved = readSaved(SESSION_KEY, isSavedSessionShape);
  if (saved.state === "blocked" || (saved.data && saved.data.startedAt === heldCopyOnLeave)) return false;
  return !loadHistory().some((entry) => entry.startedAt === heldCopyOnLeave);
}

// Before a new start: asks about everything that isn't saved yet, one question each (this tab can hold
// one session while ct_session_v1 has the copy of another). Resolves true once nothing is left.
async function confirmDropAllUnsaved() {
  while (stillUnsaved()) {
    if (!(await confirmDropUnsaved())) return false;
  }
  return true;
}

// Start (or a plan's Start) while a session is held unsaved: "Your last session isn't
// saved yet" (or, for blocks of a plan, "Your last plan isn't fully saved yet"). "Start anyway" drops
// what the question was about, a session with its copy in ct_session_v1, and resolves true. "Back to
// it" (or Esc): its summary again (the plan's summary for blocks), with Try again and Download.
async function confirmDropUnsaved() {
  const dialog = $("#unsavedDialog");
  if (dialog.open) return false;
  const blocks = !unsaved && Boolean(unsavedBlocks);
  $("#unsavedTitle").textContent = t(blocks ? "unsaved.planTitle" : "unsaved.title");
  $("#unsavedText").textContent = t(blocks ? "unsaved.planText" : "unsaved.text");
  if ((await ask(dialog)) === "start") {
    if (blocks) {
      unsavedBlocks = null;
    } else if (unsaved) {
      removeSessionCopy(unsaved.session);
      unsaved = null;
    }
    summaryNote.startedAt = null; // its note goes with it: a choice, not a silent loss
    return true;
  }
  if (session || plan) return false; // e.g. another tab's session took this one over meanwhile
  if (unsaved) {
    session = unsaved.session;
    renderSummary("failed");
  } else if (unsavedBlocks) {
    renderPlanSummary(unsavedBlocks.plan);
  } else {
    return false;
  }
  showScreen("summaryScreen");
  $("#summaryTitle").focus({ preventScroll: true });
  return false;
}

// ---------- a plan's blocks whose save failed ----------

// A block's save said "failed" (afterPlanBlock). The plan goes on as usual (its break, the next
// block); the block is held here as its history entry (historyEntry: the custom character's name,
// categories, breaks and UTC offset are kept). While any are held, the break screen and the plan's
// summary say so, with Try again (retryUnsavedBlocks) and Download these blocks (downloadUnsavedBlocks),
// both for all of them. No new stored state: in memory only, so a reload or leaving the page drops
// them (their parts in ct_plan_v1 still say "failed", so the summary says "Couldn't save every
// block"). The block's copy in ct_session_v1 is removed as before: the next block overwrites it
// anyway, and with storage full its space is what the plan's progress needs (afterPlanBlock).

// { plan, entries }: plan is the plan object they belong to (the running plan, then the finished one
// its summary shows), entries their history entries. null while none are held.
let unsavedBlocks = null;
// The plan the summary screen shows right now (renderPlanSummary), null for a single session's summary.
let summaryPlan = null;

function holdUnsavedBlock(s) {
  const entry = historyEntry(s);
  if (!entry) return; // under 1 minute: never "failed"
  if (!unsavedBlocks || unsavedBlocks.plan !== plan) unsavedBlocks = { plan, entries: [] };
  unsavedBlocks.entries = unsavedBlocks.entries.filter((held) => held.startedAt !== entry.startedAt);
  unsavedBlocks.entries.push(entry);
}

// The plan's block went into the history after all: its part says so ("saved" or "exists"), so the
// mood question includes it. A plan that still runs is saved again (this tab holds the lock).
// Its intention (the plan's) goes into ct_notes_v1 now, and so does a note typed on the plan's summary
// for it (writeHeldNote).
function markBlockSaved(p, startedAt, status) {
  const part = p.parts.find((item) => item.startedAt === startedAt);
  if (part) part.status = status;
  if (p === plan) savePlan();
  rememberIntention(startedAt, p.intention, status);
  writeHeldNote(startedAt);
}

// Blocks that got into the history meanwhile (their file imported in another tab) are no longer held.
function refreshUnsavedBlocks() {
  if (!unsavedBlocks) return;
  const inHistory = new Set(loadHistory().map((entry) => entry.startedAt));
  const held = unsavedBlocks;
  for (const entry of held.entries) {
    if (inHistory.has(entry.startedAt)) markBlockSaved(held.plan, entry.startedAt, "exists");
  }
  held.entries = held.entries.filter((entry) => !inHistory.has(entry.startedAt));
  if (!held.entries.length) unsavedBlocks = null;
}

// The entries held for this plan, [] if none.
function heldBlocks(p) {
  refreshUnsavedBlocks();
  return unsavedBlocks && unsavedBlocks.plan === p ? unsavedBlocks.entries : [];
}

// "Block 2 isn't saved: …" / "2 blocks aren't saved: …", on the break screen and the plan's summary.
function blocksLineText(p, entries) {
  const part = p.parts.find((item) => item.startedAt === entries[0].startedAt);
  return t("summary.blocksSaveError", { count: entries.length, n: part ? part.block + 1 : 1 });
}

// Try again: every held block is saved once more. "saved" or "exists" (never twice: same start time)
// leave the list; "failed" ones stay. Writes only the history (and a running plan's ct_plan_v1),
// never ct_session_v1: another tab may run a session there by the time the summary shows.
function retryUnsavedBlocks() {
  const held = unsavedBlocks;
  if (!held) return;
  const still = [];
  for (const entry of held.entries) {
    const saved = saveHistoryEntry(entry);
    if (saved === "failed") still.push(entry);
    else markBlockSaved(held.plan, entry.startedAt, saved);
  }
  if (still.length < held.entries.length) requestPersistentStorage();
  held.entries = still;
  if (!still.length) unsavedBlocks = null;
}

// One normal export file (as History's Export, version and all) with every held block, built from
// memory, so it also works while site data is blocked. Import on the History page adds them.
function downloadUnsavedBlocks() {
  if (!unsavedBlocks) return;
  const entries = [...unsavedBlocks.entries].sort((a, b) => b.startedAt - a.startedAt); // newest first, like the history
  downloadJson(buildHistoryExport(new Map(), [], entries, heldNotes(entries, unsavedBlocks.plan.intention)), exportFileName("plan", unsavedBlocks.plan.startedAt));
}

// The line and buttons under the planned break's card: shown when a break starts with blocks of this
// plan held, and kept (with their place) until that break ends, so nothing jumps when they go (Try
// again worked: the line says "Saved to your history." and the buttons turn invisible). Hidden in a
// block and outside plans (updatePlanView runs on every change between them). The summary has the
// long line and labels; the break screen a short line and "Download", so it fits above the bar.
let breakRescueOn = false;

function showBreakRescue() {
  const onBreak = planBreakShown();
  const held = onBreak ? heldBlocks(plan) : [];
  const wasOn = breakRescueOn;
  if (!onBreak) breakRescueOn = false;
  else if (held.length) breakRescueOn = true;
  $("#breakRescue").hidden = !breakRescueOn;
  $("#sessionScreen").classList.toggle("plan-rescue", breakRescueOn);
  if (breakRescueOn && !wasOn) $("#breakDownloadButton").textContent = t("session.rescueDownload");
  if (held.length) {
    const textEl = $("#breakRescueText");
    textEl.classList.add("error");
    setSaveLine(textEl, rescueLineText(held));
    $("#breakRescueActions").classList.remove("is-done");
  }
  if (breakRescueOn !== wasOn) fitBreakRescue();
}

// "Block 1 couldn't be saved." / "2 blocks couldn't be saved.": the break screen's short line.
function rescueLineText(entries) {
  const part = plan.parts.find((item) => item.startedAt === entries[0].startedAt);
  return t("session.rescueLine", { count: entries.length, n: part ? part.block + 1 : 1 });
}

// Portrait (one column, the bar sticking at the bottom), measured once when the line appears and
// again only when the width changes (the phone turned), never when the browser's address bar shows
// or hides, so nothing moves while the break runs. The break card appears at the same moment, so it
// can be laid out for the line: top-aligned and compact ("rescue-compact": "Next: block 2/2" and the
// chip on one row). Then:
// 1. The line and buttons move up into the distraction block's free space, RESCUE_GAP under the
//    card's text (the block keeps the hidden distraction buttons' height, so the timer above and
//    everything else stay where they were during the block).
// 2. The page above the bar keeps exactly its height, so the bar never moves: space the line doesn't
//    need is added to the bar's margin; height it still needs comes out of it (down to
//    RESCUE_BAR_MARGIN_MIN).
// 3. Only if the buttons would still be under the bar (very short screens, long texts), the
//    character gives up that height, if that's enough (never under RESCUE_IMG_MIN); otherwise the
//    page scrolls, as with very large text, and its end shows both buttons above the bar.
// The line's place is kept (min-height) until the break ends. The two-column layouts (landscape,
// wide) are left alone: the line sits under the bar there. Everything is reset when it goes.
const RESCUE_GAP = 6; // between the card's text and the line
const RESCUE_BAR_GAP = 4; // between the buttons and the bar
const RESCUE_BAR_MARGIN_MIN = 4;
const RESCUE_IMG_MIN = 64;
const rescueFit = { width: 0 };

function fitBreakRescue() {
  const screen = $("#sessionScreen");
  const rescue = $("#breakRescue");
  const bar = $(".session-bar");
  const img = $("#sessionImg");
  Object.assign(rescue.style, { marginTop: "", minHeight: "" });
  bar.style.marginTop = "";
  img.style.height = "";
  rescueFit.width = window.innerWidth;
  const portrait = breakRescueOn && !screen.hidden && getComputedStyle($(".session-side")).display === "contents";
  screen.classList.toggle("rescue-compact", portrait);
  if (!portrait) return;
  const docBottom = (el) => el.getBoundingClientRect().bottom + window.scrollY;
  const textBottom = Math.max(...["#planBreakHeading", "#planBreakText", "#planBreakChip"].map((id) => docBottom($(id))));
  const box = rescue.getBoundingClientRect();
  const margin = parseFloat(getComputedStyle(rescue).marginTop) || 0;
  const lift = box.top + window.scrollY - (textBottom + RESCUE_GAP);
  const added = box.height + margin - lift; // what the line adds to the page above the bar
  rescue.style.marginTop = `${margin - lift}px`;
  rescue.style.minHeight = `${box.height}px`;
  // Always through the bar's margin: a bottom margin on the line would collapse into it.
  const barMargin = parseFloat(getComputedStyle(bar).marginTop) || 0;
  const cut = added > 0 ? Math.min(added, Math.max(0, barMargin - RESCUE_BAR_MARGIN_MIN)) : added;
  if (cut) bar.style.marginTop = `${barMargin - cut}px`;
  const missing = Math.ceil(docBottom($("#breakRescueActions")) + RESCUE_BAR_GAP - (window.innerHeight - bar.offsetHeight));
  if (missing <= 0) return;
  if (img.offsetHeight - missing >= RESCUE_IMG_MIN) {
    img.style.height = `${img.offsetHeight - missing}px`;
    return;
  }
  // It can't fit without scrolling (very large text or zoom): the line goes back to its own place
  // right before the bar, so the end of the page shows it (and both buttons) above the bar.
  rescue.style.marginTop = "";
  bar.style.marginTop = "";
}

function onRescueResize() {
  if (breakRescueOn && window.innerWidth !== rescueFit.width) fitBreakRescue();
}

function onBreakRetry() {
  const count = planBreakShown() ? heldBlocks(plan).length : 0;
  if (!count) return;
  retryUnsavedBlocks();
  showBreakRescue();
  const textEl = $("#breakRescueText");
  if (heldBlocks(plan).length) {
    setSaveLine(textEl, rescueLineText(heldBlocks(plan))); // read out again
    return;
  }
  textEl.classList.remove("error");
  setStatus(textEl, t("summary.blocksSaved", { count }));
  $("#breakRescueActions").classList.add("is-done");
  // The tapped button is gone: focus goes to the next thing to do, without scrolling.
  $("#startNextButton").focus({ preventScroll: true });
}

// The file is saved; the button says "Downloaded" (same height, so nothing moves) and screen readers
// hear how to add it ("Downloaded. To add it to your history, use Import history…").
function onBreakDownload() {
  const count = planBreakShown() ? heldBlocks(plan).length : 0;
  if (!count) return;
  downloadUnsavedBlocks();
  $("#breakDownloadButton").textContent = t("session.rescueDownloaded");
  announce(t("summary.blocksDownloaded", { count }));
}

// Try again on the plan's summary. Once none are held it turns into the normal saved summary (the
// mood question then includes those blocks); otherwise the line is read out again.
function onPlanSummaryRetry() {
  const p = summaryPlan;
  const count = heldBlocks(p).length;
  if (!count) return;
  retryUnsavedBlocks();
  showPlanSaveState(p);
  if (heldBlocks(p).length) {
    setSaveLine($("#summarySaveError"), blocksLineText(p, heldBlocks(p)));
    return;
  }
  setStatus($("#summaryRescueStatus"), t("summary.blocksSaved", { count }));
  $("#newSessionButton").focus({ preventScroll: true });
}

// The parts of a plan's summary that follow the saves: the held blocks' line with Try again and
// Download these blocks; or, for a block that couldn't be saved and isn't held any more (the page
// was reloaded during the plan), "Couldn't save every block" alone; and the mood question for every
// block that's in the history. Reset every time, like showSummarySaveState.
function showPlanSaveState(p) {
  const held = heldBlocks(p);
  const lost = p.parts.some((part) => part.status === "failed" && !held.some((entry) => entry.startedAt === part.startedAt));
  const saveErrorEl = $("#summarySaveError");
  if (held.length) setSaveLine(saveErrorEl, blocksLineText(p, held));
  else saveErrorEl.textContent = lost ? t("summary.planSaveError") : "";
  saveErrorEl.hidden = !held.length && !lost;
  $("#summaryRescue").hidden = !held.length;
  $("#summaryDownloadButton").textContent = t("summary.downloadBlocks", { count: Math.max(1, held.length) });
  $("#summaryRescueStatus").textContent = "";
  // How it felt: one question for the whole plan, saved for every block that's in the history.
  safeRenderMoodRow(p.parts.filter((part) => part.status === "saved" || part.status === "exists").map((part) => part.startedAt));
  // The note: one for the whole plan, kept with its last block that's in the history (or held).
  const target = planNoteTarget(p, held);
  safeRenderSummaryNote(target ? target.startedAt : null, p.intention, Boolean(target && target.inHistory));
}

// The block a plan's note belongs to: the latest block (by its start) that is in the history
// ("saved" / "exists") or held unsaved (then its note waits for Try again). null: none (every block
// was under 1 minute, unticked or discarded). held: heldBlocks(p).
function planNoteTarget(p, held) {
  const heldTimes = new Set(held.map((entry) => entry.startedAt));
  const inHistory = (part) => part.status === "saved" || part.status === "exists";
  const candidates = p.parts.filter((part) => inHistory(part) || heldTimes.has(part.startedAt));
  if (!candidates.length) return null;
  const last = candidates.reduce((a, b) => (b.startedAt > a.startedAt ? b : a));
  return { startedAt: last.startedAt, inHistory: inHistory(last) };
}

// Start over's first part couldn't be saved: a dialog before the new session starts, "Couldn't save
// the first part", with Try again, Download the first part and Start new session. Only a button
// answers: Esc / Android Back would drop the part by accident, so the dialog's cancel is prevented
// (bound once in init), and if the browser closes it anyway (Chrome lets only one cancel per tap be
// stopped) it opens again. The old session stops now, so its timer can't run out behind the dialog;
// ct_session_v1 keeps it as it was until the new session starts (a reload brings the old session
// back, as during the continue/restart question). Resolves with "saved" or "exists" (Try again
// worked) or "failed" (Start new session without it). If another tab takes the session over
// (loseControl closes the dialog) it resolves "failed" and the caller stops.
function rescueFirstPart(part) {
  const owner = session;
  clearInterval(tickTimer);
  cancelLeaveReminder();
  stopStage();
  closePicker(false);
  closeUndo(false);
  owner.endedAt = part.endedAt; // in memory only: tick and the time away handling leave it alone
  updateFocusSound(); // fades out; the new session starts it again

  const dialog = $("#firstPartDialog");
  const textEl = $("#firstPartText");
  const statusEl = $("#firstPartStatus");
  setSaveLine(textEl, t("firstPart.text"));
  statusEl.textContent = "";
  return new Promise((resolve) => {
    let done = false;
    const finish = (result) => {
      done = true;
      dialog.removeEventListener("click", onClick);
      dialog.removeEventListener("close", onClose);
      if (dialog.open) dialog.close();
      resolve(result);
    };
    const onClick = (event) => {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.value === "retry") {
        const saved = saveFinishedSession(part, "startOver");
        if (saved === "failed") setSaveLine(textEl, t("firstPart.text"));
        else {
          rememberIntention(part.startedAt, part.intention, saved);
          finish(saved);
        }
      } else if (button.value === "download") {
        downloadSession(part, "startOver");
        setStatus(statusEl, t("summary.downloaded"));
      } else if (button.value === "start") {
        finish("failed");
      }
    };
    const onClose = () => {
      if (done) return;
      if (session === owner) dialog.showModal();
      else finish("failed");
    };
    dialog.addEventListener("click", onClick);
    dialog.addEventListener("close", onClose);
    dialog.showModal();
  });
}

// ---------- summary ----------

// The pose, title and message all follow the session result (great / okay / rough / early / short).
// Both modes show a factual line (time and distractions); Simple mode also shows a sentence above it.
// A short session only shows the title and the "not saved" note, in both modes.
// saved: what saveFinishedSession returned ("saved", "exists", "short" or "failed"). "failed": the
// browser refused to store the session, so the summary says so.
function renderSummary(saved) {
  summaryPlan = null;
  $("#summaryBlocks").hidden = true; // a plan's lines (renderPlanSummary)
  $("#summaryBlockList").hidden = true;
  const character = sessionCharacter(session);
  const result = sessionResult(session);
  const short = result === "short";
  const img = $("#summaryImg");
  const pose = (SUMMARY_POSES[personalityOf(character)] || SUMMARY_POSES.kind)[result];
  img.alt = describePose(character, pose);
  setPoseImage(img, character, pose);

  $("#summaryTitle").textContent = t(`summary.title.${result}`);
  const percentEl = $("#summaryPercent");
  const messageEl = $("#summaryMessage");
  const textEl = $("#summaryText");
  const noteEl = $("#summaryNote");
  noteEl.textContent = t("summary.shortNote");
  noteEl.hidden = !short;

  const { elapsedMs: elapsed, distractedMs: distracted, focusPercent: percent } = sessionFocus(session);
  const count = session.distractions.length;
  const logged = t("summary.logged", { count });
  // Ended before the timer ran out: also say how long it was meant to be.
  const planned = elapsed < session.durationMs ? t("summary.planned", { duration: formatDuration(session.durationMs) }) : "";
  textEl.hidden = short; // means nothing after a few seconds

  if (session.mode === "advanced") {
    messageEl.hidden = true;
    percentEl.textContent = t("summary.percent", { percent });
    percentEl.hidden = short;
    textEl.textContent = t("summary.advancedLine", {
      focused: formatDuration(elapsed - distracted), elapsed: formatDuration(elapsed), planned, logged,
    });
  } else {
    // Simple mode has no lengths, so the elapsed time includes the distractions:
    // it's the session's length, not focused time. The character's sentence comes first.
    percentEl.hidden = true;
    const messages = SIMPLE_SUMMARY_MESSAGES[result];
    messageEl.hidden = !messages; // a short session only shows the note
    if (messages) messageEl.textContent = messages[Math.floor(Math.random() * messages.length)];
    textEl.textContent = t("summary.simpleLine", { elapsed: formatDuration(elapsed), planned, logged });
  }

  // Breaks: one factual line, only when there were any (and not for a short session).
  const pauses = cleanPauses(session.pauses);
  const pausesEl = $("#summaryPauses");
  pausesEl.hidden = short || pauses.length === 0;
  pausesEl.textContent = pauses.length ? formatPauses(pauses, formatDuration) : "";

  // Top 3 picked categories. Hidden if none was picked this session, or if it was short.
  const top = countCategories(session.distractions).slice(0, 3);
  const categoriesEl = $("#summaryCategories");
  categoriesEl.hidden = short || top.length === 0;
  categoriesEl.textContent = t("summary.categories", {
    count: top.length,
    list: top.map((category) => t("summary.categoryCount", { label: category.label, count: category.count })).join(t("common.listSeparator")),
  });

  // The time capsule line. Never allowed to break the summary (a capsule bug, or capsules.js
  // missing from a mixed-version cache).
  try {
    renderCapsuleNote();
  } catch (error) {
    console.error(error);
    $("#summaryCapsule").hidden = true;
  }
  safeRenderHistoryBadges(); // after the note, which may have saved readyAt
  showSummarySaveState(saved);
}

// The parts of a single session's summary that follow the save: the "Couldn't save" line with Try
// again and Download this session (only after "failed"), and the mood question (only for a session
// that is in the history: not a short one, not a failed save). Reset every time, so the next summary
// never shows an old error. The texts are only set when they're shown, so a screen reader reads them
// once. Also after a Try again that worked: the summary turns into the normal saved one.
function showSummarySaveState(saved) {
  const failed = saved === "failed";
  const saveErrorEl = $("#summarySaveError");
  if (failed) setSaveLine(saveErrorEl, t("summary.saveError"));
  else saveErrorEl.textContent = "";
  saveErrorEl.hidden = !failed;
  $("#summaryRescue").hidden = !failed;
  $("#summaryDownloadButton").textContent = t("summary.download"); // a plan's summary has its own label
  $("#summaryRescueStatus").textContent = "";
  const inHistory = saved === "saved" || saved === "exists";
  safeRenderMoodRow(inHistory ? [session.startedAt] : []);
  // The note: for a session that's in the history or held unsaved (Try again writes it), never for one
  // under 1 minute (it isn't saved).
  safeRenderSummaryNote(inHistory || failed ? session.startedAt : null, session.intention, inHistory);
}

// ---------- inner weather (js/mood.js; "Inner weather" in the README) ----------

// The summary's optional question "What was the weather like inside?": six weather icon buttons in
// one row, six steps of one scale from sunny (easy) to stormy (hard), at most one picked. Each
// button's name is "Rainy: it was hard going" (moodText in js/mood.js); the line under the row shows
// the picked one the same way. It records a feeling, not performance: nothing else on any screen
// changes with the pick (no pose, no message). Shown only for sessions that are in the history, while MOOD_ON
// and the setup checkbox (prefs.moodQuestion) are on. A tap saves at once; tapping the picked one
// again removes it; picking another replaces it. A plan asks once and saves the mood for each of
// its saved blocks (startedAts). The mood is keyed by startedAt in ct_moods_v1, never in the
// history entry.
// startedAts: the sessions the question is about. picked: the mood shown as picked (only changed
// after a write worked, so a failed one keeps the previous state).
const moodRow = { startedAts: [], picked: null, errorTimer: null };

// Whether Inner weather is on in this page. typeof: js/mood.js can be missing from a mixed-version
// cache; the summary then simply has no question.
function moodOn() {
  return typeof MOOD_ON === "boolean" && MOOD_ON;
}

// The saved mood of the question's sessions: the first one that has one (a plan's blocks normally
// all have the same).
function savedMoodOfRow() {
  const moods = loadMoods();
  for (const startedAt of moodRow.startedAts) {
    if (moods.has(startedAt)) return moods.get(startedAt);
  }
  return null;
}

function renderMoodRow(startedAts) {
  const row = $("#summaryMood");
  clearMoodError();
  moodRow.startedAts = moodOn() && prefs.moodQuestion ? startedAts : [];
  row.hidden = moodRow.startedAts.length === 0;
  if (row.hidden) return;
  moodRow.picked = savedMoodOfRow();
  const options = $("#summaryMoodOptions");
  options.textContent = "";
  for (const id of MOOD_IDS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mood-option";
    button.dataset.mood = id;
    button.setAttribute("aria-label", moodText(id));
    button.innerHTML = moodArt(id);
    options.append(button);
  }
  syncMoodButtons();
}

// Never lets a mood problem break the summary: the question is then just not there.
function safeRenderMoodRow(startedAts) {
  try {
    renderMoodRow(startedAts);
  } catch (error) {
    console.error(error);
    $("#summaryMood").hidden = true;
    moodRow.startedAts = [];
  }
}

// The buttons' pressed state and the line under them ("Rainy: it was hard going", empty when none
// is picked; the line keeps its height either way, so nothing jumps).
function syncMoodButtons() {
  for (const button of $("#summaryMoodOptions").children) {
    button.setAttribute("aria-pressed", String(button.dataset.mood === moodRow.picked));
  }
  $("#summaryMoodPicked").textContent = moodRow.picked ? moodText(moodRow.picked) : "";
}

function clearMoodError() {
  clearTimeout(moodRow.errorTimer);
  const error = $("#summaryMoodError");
  error.textContent = "";
  error.hidden = true;
}

// The text is set a moment after the line appears, so a screen reader reads it out again on a
// second failure in a row.
function showMoodError() {
  clearMoodError();
  $("#summaryMoodError").hidden = false;
  moodRow.errorTimer = setTimeout(() => {
    $("#summaryMoodError").textContent = t("mood.error");
  }, 100);
}

function onMoodClick(event) {
  const button = event.target.closest(".mood-option");
  if (!button || !moodRow.startedAts.length) return;
  const id = button.dataset.mood;
  const next = moodRow.picked === id ? null : id;
  let ok = false;
  try {
    ok = setMood(moodRow.startedAts, next);
  } catch (error) {
    console.error(error);
  }
  if (!ok) {
    showMoodError();
    return;
  }
  clearMoodError();
  moodRow.picked = next;
  syncMoodButtons();
}

// A mood changed in another tab (a session deleted on the history page removes its mood), or all
// site data was cleared: the open question shows what is saved now.
function onMoodStorage(event) {
  if (!moodOn() || !moodRow.startedAts.length || $("#summaryMood").hidden) return;
  if (event.key !== null && event.key !== MOOD_KEY) return;
  try {
    moodRow.picked = savedMoodOfRow();
    syncMoodButtons();
  } catch (error) {
    console.error(error);
  }
}

// ---------- intention and note (js/notes.js; "Intention and note" in the README) ----------

// Whether intentions and notes are on in this page. typeof: js/notes.js can be missing from a
// mixed-version cache; the page then simply has none of their parts.
function notesOn() {
  return typeof NOTES_ON === "boolean" && NOTES_ON && typeof cleanNoteText === "function";
}

// The setup screen's last note: the note of the newest session that has one (latestNote in
// js/notes.js), with that session's day. Read fresh every time the setup screen shows, when the page
// is shown again, and when the history or the notes change in another tab. Two lines at most until
// "Show more" (lastNoteOpen, never saved). Plain text (textContent). A problem only leaves it out.
let lastNoteOpen = false;

function renderLastNote() {
  const box = $("#lastNote");
  let latest = null;
  try {
    if (notesOn() && typeof latestNote === "function") latest = latestNote(loadHistory());
    if (latest) $("#lastNoteLabel").textContent = t("notes.lastNote", { date: formatDay(latest.entry) });
  } catch (error) {
    console.error(error);
    latest = null;
  }
  const text = latest ? latest.note : "";
  if ($("#lastNoteText").textContent !== text) {
    $("#lastNoteText").textContent = text;
    lastNoteOpen = false; // another note
  }
  box.hidden = !text;
  fitLastNote();
}

// Whether the note is longer than two lines decides if the button shows. Measured closed, on every
// draw and whenever the text's size changes (rotation, larger text, the font arriving).
function fitLastNote() {
  const text = $("#lastNoteText");
  if (text.offsetParent === null) return; // not on screen: measured when it shows
  text.classList.remove("open");
  const long = text.scrollHeight > text.clientHeight + 1;
  text.classList.toggle("open", long && lastNoteOpen);
  const toggle = $("#lastNoteToggle");
  toggle.hidden = !long;
  toggle.textContent = t(lastNoteOpen ? "notes.showLess" : "common.showMore");
  toggle.setAttribute("aria-expanded", String(lastNoteOpen));
}

function initLastNote() {
  $("#lastNoteToggle").addEventListener("click", () => {
    lastNoteOpen = !lastNoteOpen;
    fitLastNote();
  });
  if (typeof ResizeObserver === "function") new ResizeObserver(fitLastNote).observe($("#lastNoteText"));
  if (document.fonts) document.fonts.ready.then(fitLastNote);
}

// The setup screen's "+ What are you working on?": a link-style button that turns into the labelled
// field, with focus in it. It is closed on every page load, so nothing is focused until it is tapped.
// Enter only closes the keyboard: Start is a separate tap.
function initIntention() {
  const box = $("#intentionBox");
  box.hidden = !notesOn();
  if (box.hidden) return;
  $("#intentionOpenButton").addEventListener("click", () => showIntentionField(true, true));
  $("#intentionInput").addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    event.target.blur();
  });
}

function showIntentionField(open, focus) {
  $("#intentionOpenButton").hidden = open;
  $("#intentionField").hidden = !open;
  if (open && focus) $("#intentionInput").focus();
}

// The intention typed for the next session, cleaned ("" for none: empty, only spaces, or the field
// isn't shown).
function readIntention() {
  if (!notesOn() || $("#intentionField").hidden) return "";
  return cleanNoteText($("#intentionInput").value, INTENTION_MAX);
}

// Intentions are per session: the field is emptied once a session has started (beginChosen).
function clearIntentionField() {
  $("#intentionInput").value = "";
}

// "Working on: …" under the timer (and its block line in a plan), in every block and during a plan's
// breaks, from the running session's intention (or the plan's during a break). Long text wraps. No
// line without an intention. has-intention on the screen: the character gives up the line's height
// on short screens (css/style.css).
function renderSessionIntention() {
  const line = $("#sessionIntention");
  const source = session || plan;
  const text = notesOn() && source ? cleanNoteText(source.intention, INTENTION_MAX) : "";
  line.hidden = !text;
  line.textContent = text ? t("notes.workingOn", { intention: text }) : "";
  $("#sessionScreen").classList.toggle("has-intention", Boolean(text));
  measureSessionIntention();
}

// The line's height with its margin, as --intention-h on the session screen: on short screens the
// character gives up exactly that much (css/style.css), so the line never pushes the distraction
// buttons under the bottom bar. Measured while the screen shows (enterSession, every draw of the
// line) and again when the width changes (rotating the phone: the line may wrap differently).
let intentionWidth = 0;

function measureSessionIntention() {
  const screen = $("#sessionScreen");
  const line = $("#sessionIntention");
  intentionWidth = window.innerWidth;
  if (screen.hidden || line.hidden) {
    screen.style.removeProperty("--intention-h");
    return;
  }
  const margin = parseFloat(getComputedStyle(line).marginTop) || 0;
  screen.style.setProperty("--intention-h", `${Math.ceil(line.getBoundingClientRect().height + margin)}px`);
}

function onIntentionResize() {
  if (window.innerWidth !== intentionWidth) measureSessionIntention();
}

// A session (or a plan's block) that's in the history now (saved: "saved" or "exists"): its intention
// goes into ct_notes_v1, the only place it's kept after the session. A write that fails needs no
// message of its own (storage full or blocked: the history save itself reports that).
function rememberIntention(startedAt, intention, saved) {
  if ((saved !== "saved" && saved !== "exists") || !notesOn()) return;
  const text = cleanNoteText(intention, INTENTION_MAX);
  if (!text) return;
  try {
    setNotes([startedAt], { intention: text });
  } catch (error) {
    console.error(error);
  }
}

// The summary's note. startedAt: the session (or a plan's block) it belongs to, null while none is
// shown. inHistory: that session is in the history, so the note can be written; otherwise it's held
// here with the unsaved session (Try again writes it, Download puts it in the file, Start anyway drops
// it). text: what's typed, as typed. savedText: the cleaned note as last written (or as found saved).
// failed: the last write failed (the error line shows, the text stays in the field). warned: leaving
// was held back once after a failed write. In memory only.
const NOTE_SAVE_DELAY_MS = 600;
const summaryNote = { startedAt: null, inHistory: false, text: "", savedText: "", failed: false, warned: false, timer: 0, errorTimer: 0 };

function initSummaryNote() {
  $("#summaryNoteOpen").addEventListener("click", () => {
    $("#summaryNoteOpen").hidden = true;
    $("#summaryNoteField").hidden = false;
    $("#summaryNoteInput").focus();
  });
  $("#summaryNoteInput").addEventListener("input", () => {
    const input = $("#summaryNoteInput");
    // A line break is saved as a space (cleanNoteText), so it shows as one at once (typed or pasted),
    // with the cursor where it was: what's in the field is what's saved.
    if (/[\r\n]/.test(input.value)) {
      const caret = input.selectionStart;
      input.value = input.value.replace(/\r\n|[\r\n]/g, " ");
      input.setSelectionRange(caret, caret);
    }
    summaryNote.text = input.value;
    clearTimeout(summaryNote.timer);
    summaryNote.timer = setTimeout(saveSummaryNote, NOTE_SAVE_DELAY_MS);
  });
  // Leaving the page or the summary: the note is written right away.
  $("#summaryNoteInput").addEventListener("blur", saveSummaryNote);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) saveSummaryNote();
  });
  window.addEventListener("pagehide", saveSummaryNote);
  $("#summaryHistoryLink").addEventListener("click", (event) => {
    if (!leaveSummaryNote()) event.preventDefault();
  });
}

// "You planned: …" under the title and the note under the details. With an intention the field is
// open at once; without one "+ Add a note" opens it (a note already typed or saved keeps it open).
// Drawn again (same startedAt) after Try again or "Back to it": the typed text stays, and once the
// session is in the history the held text is written.
function renderSummaryNote(startedAt, intention, inHistory) {
  clearTimeout(summaryNote.timer);
  const on = notesOn() && startedAt !== null;
  const shown = on ? cleanNoteText(intention, INTENTION_MAX) : "";
  const intentionEl = $("#summaryIntention");
  intentionEl.hidden = !shown;
  intentionEl.textContent = shown ? t("notes.planned", { intention: shown }) : "";
  $("#summaryNoteBox").hidden = !on;
  if (!on) {
    summaryNote.startedAt = null;
    showNoteError(false);
    return;
  }
  if (summaryNote.startedAt !== startedAt) {
    const saved = inHistory ? (loadNotes().get(startedAt) || {}).note || "" : "";
    Object.assign(summaryNote, { startedAt, text: saved, savedText: saved, failed: false, warned: false });
  }
  summaryNote.inHistory = inHistory;
  $("#summaryNoteInput").value = summaryNote.text;
  const open = Boolean(shown || summaryNote.text);
  $("#summaryNoteOpen").hidden = open;
  $("#summaryNoteField").hidden = !open;
  showNoteError(summaryNote.failed);
  if (inHistory) saveSummaryNote();
}

// Never lets a note problem break the summary: the note is then just not there.
function safeRenderSummaryNote(startedAt, intention, inHistory) {
  try {
    renderSummaryNote(startedAt, intention, inHistory);
  } catch (error) {
    console.error(error);
    $("#summaryIntention").hidden = true;
    $("#summaryNoteBox").hidden = true;
    summaryNote.startedAt = null;
  }
}

// Writes the note if it changed since the last write (or the last write failed). Returns false only
// when a write failed: the error line shows (read out again each time) and the text stays in the
// field. A note held with an unsaved session isn't written (true): Try again does that.
function saveSummaryNote() {
  clearTimeout(summaryNote.timer);
  if (summaryNote.startedAt === null || !summaryNote.inHistory || !notesOn()) return true;
  const text = cleanNoteText(summaryNote.text, NOTE_MAX);
  if (text === summaryNote.savedText && !summaryNote.failed) return true;
  let ok = false;
  try {
    ok = setNotes([summaryNote.startedAt], { note: text });
  } catch (error) {
    console.error(error);
  }
  summaryNote.failed = !ok;
  if (ok) {
    summaryNote.savedText = text;
    summaryNote.warned = false;
  }
  showNoteError(!ok);
  return ok;
}

// The session a held note belongs to got into the history (Try again, or its file imported in another
// tab): the note is written now.
function writeHeldNote(startedAt) {
  if (summaryNote.startedAt !== startedAt || summaryNote.inHistory) return;
  summaryNote.inHistory = true;
  saveSummaryNote();
}

// Start another session and See your progress: the note is written first. If that fails, the first
// tap stays on the summary and the error line is read out again; a second tap leaves (the text is
// then dropped knowingly, never silently). Returns whether to leave.
function leaveSummaryNote() {
  if ($("#summaryScreen").hidden || $("#summaryNoteBox").hidden) return true;
  if (saveSummaryNote() || summaryNote.warned) return true;
  summaryNote.warned = true;
  return false;
}

// The text is set a moment after the line appears, so a screen reader reads it again on a second
// failure in a row (as showMoodError).
function showNoteError(show) {
  clearTimeout(summaryNote.errorTimer);
  const error = $("#summaryNoteError");
  error.textContent = "";
  error.hidden = !show;
  if (show) summaryNote.errorTimer = setTimeout(() => (error.textContent = t("notes.saveError")), 100);
}

// The "notes" of a rescue file (Download this session / these blocks): the intention for each entry,
// and the note typed on the summary for the one it belongs to. Empty while notes are off.
function heldNotes(entries, intention) {
  const notes = new Map();
  if (!notesOn()) return notes;
  for (const entry of entries) {
    const note = summaryNote.startedAt === entry.startedAt ? summaryNote.text : "";
    const fields = cleanNoteFields({ intention, note });
    if (fields) notes.set(entry.startedAt, fields);
  }
  return notes;
}

// ---------- formatting ----------

// "simple" / "advanced" as shown: "Simple" / "Advanced" in English.
function modeName(mode) {
  return t(`mode.${mode}`);
}

function formatClock(ms) {
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mmss = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return h > 0 ? `${h}:${mmss}` : mmss;
}

// "45 sec", "25 min" or "24 min 30 sec": seconds are shown whenever there are any,
// so focused time and session time never round to the same number by accident.
function formatDuration(ms) {
  const total = Math.round(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes === 0) return t("time.sec", { seconds });
  return seconds ? t("time.minSec", { minutes, seconds }) : t("time.min", { minutes });
}

// "45 min ago", "3 hours ago", "2 days ago" (English) / "45 perce", "3 órája" (Hungarian): Intl's
// relative time in the language's relativeTimeStyle (js/i18n/languages.js).
function formatTimeAgo(ms) {
  const minutes = Math.floor(ms / MIN);
  if (minutes < 60) return I18N.formatAgo(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return I18N.formatAgo(hours, "hour");
  return I18N.formatAgo(Math.floor(hours / 24), "day");
}

// ---------- language switch ----------

// A row tapped in the language sheet (js/language-picker.js) while the setup screen shows (the only
// screen with the language button). js/i18n.js has already put the page's own text (data-i18n) in
// the new language; this builds the parts made here again, in place, keeping every choice and the
// typed minutes. Everything else (session, summary, dialogs) is built in the current language
// whenever it's next shown. A session that's running in this tab can't be on screen now; one in
// another tab keeps its language until that tab is loaded again.
function onLanguageChange() {
  renderCharacterList();
  buildCategoryButtons();
  setupPicker.relabel();
  setupPicker.clearNote(); // a correction message in the old language: it comes back on the next Start
  if (setupPlan) setupPlan.relabel(); // the rows in the new language, the plan kept
  updatePickedCharacter(); // the personality badge's text
  setCharacterGridOpen(characterGridOpen()); // "Change" / "Done"
  setFocusSoundOpen(focusSoundOpen());
  updateSettingsMode();
  refreshProgressTab(); // "3 days" in the new language
  if (!$("#setupScreen").hidden) renderLastNote(); // the label with its date, and the button
  // Notes that are showing get their text again (they're only set when they appear).
  const storageNote = $("#setupStorageNote");
  if (!storageNote.hidden) storageNote.textContent = t("storage.setupNote");
  const characterError = $("#characterError");
  if (!characterError.hidden) characterError.textContent = t("setup.pickFirst");
  const hint = $("#leaveReminderHint");
  if (!hint.hidden) hint.textContent = t("setup.leaveReminderBlocked");
  syncAwayQuestion(); // its hint
  if (focusSound.supported) syncFocusSoundSetting(); // tiles, rows, "Preview" / "Stop", "40 %"; the sound plays on
  updateFocusSoundButton();
  safeRenderHistoryBadges(); // the links' names for screen readers
}

// ---------- start-up ----------

function init() {
  // On window, capture phase: runs before every other click listener (see "tap guard").
  window.addEventListener("click", onGuardedClick, true);
  renderCharacterList();
  bindChoiceGroups();
  bindSettingChecks();
  initFocusSound();
  initLeaveReminder();
  cancelLeaveReminder(); // e.g. its tap reopened the app after the browser discarded the page
  buildCategoryButtons();
  initMotivationFit();
  initBreakIdeaFit();
  initPlanFit();
  setupPicker = durationPicker($("#setupDuration"), prefs.minutes);
  bindDurationKind();
  bindIdeas();
  // Capture phase, so the count goes up before the press moves focus (see pressCount).
  for (const type of ["pointerdown", "keydown"]) document.addEventListener(type, () => pressCount++, true);

  $("#startButton").addEventListener("click", () => onStartClick());
  bindSetupToggles();
  $('#restartDialog button[value="restart"]').addEventListener("click", onStartNewSessionClick);
  $("#restartOverButton").addEventListener("click", () => showRestartStep(2));
  $("#restartBackButton").addEventListener("click", () => showRestartStep(1));
  $("#restartDialog").addEventListener("cancel", onRestartCancel);
  $("#howItWorksLink").addEventListener("click", openHowItWorks);
  $("#howItWorksButton").addEventListener("click", dismissHowItWorks);
  $("#homeScreenTipButton").addEventListener("click", dismissHomeScreenTip);
  $("#motivateButton").addEventListener("click", onMotivateClick);
  $("#motivationClose").addEventListener("click", () => ($("#motivationCard").hidden = true));
  $("#endButton").addEventListener("click", onEndClick);
  $("#undoButton").addEventListener("click", onUndoClick);
  $("#resumeButton").addEventListener("click", resumeFromBreak);
  $("#startNextButton").addEventListener("click", startNextBlock);
  $("#skipCategoryButton").addEventListener("click", () => closePicker(true));
  // A finished session whose save failed stays held (unsaved): Start asks about it.
  $("#newSessionButton").addEventListener("click", () => {
    if (!leaveSummaryNote()) return; // the note couldn't be saved: said once more before leaving
    session = null;
    plan = null;
    renderCharacterList();
    showScreen("setupScreen");
  });
  // Capture phase, so every tap counts, wherever it lands (dialogs too).
  // touchend for iPhones, which don't always send click for taps on plain areas.
  for (const type of ["touchend", "click", "keydown"]) document.addEventListener(type, onSessionInput, true);
  document.addEventListener("visibilitychange", updateWakeLock);
  document.addEventListener("visibilitychange", onVisibilityChange);
  document.addEventListener("visibilitychange", checkSessionElsewhere);
  document.addEventListener("visibilitychange", resumeFocusSoundIfNeeded);
  // Back from the browser's site settings: the setup note follows what's allowed now.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) checkStorage();
  });
  $("#awayNoButton").addEventListener("click", () => $("#awayDialog").close());
  $("#awayYesButton").addEventListener("click", () => {
    away.yes = true;
    $("#awayDialog").close("yes"); // the value answers the card at a session's end (askAwayAtEnd)
  });
  $("#awayDialog").addEventListener("close", onAwayClosed);
  $("#continueHereButton").addEventListener("click", onContinueHereClick);
  window.addEventListener("storage", onStorage);
  window.addEventListener("storage", onHistoryStorage);
  window.addEventListener("storage", onCustomStorage);
  window.addEventListener("storage", onCapsuleStorage);
  window.addEventListener("storage", onMoodStorage);
  window.addEventListener("storage", onPrefsRemoved);
  window.addEventListener("storage", onAwayQuestionStorage);
  $("#summaryMoodOptions").addEventListener("click", onMoodClick);
  initLastNote();
  initIntention();
  initSummaryNote();
  $("#breathRow").hidden = !(typeof BREATH_ON === "boolean" && BREATH_ON); // the setup checkbox
  $("#summaryRetryButton").addEventListener("click", onSummaryRetry);
  $("#summaryDownloadButton").addEventListener("click", onSummaryDownload);
  $("#breakRetryButton").addEventListener("click", onBreakRetry);
  $("#breakDownloadButton").addEventListener("click", onBreakDownload);
  window.addEventListener("resize", onRescueResize);
  window.addEventListener("resize", onIntentionResize);
  $("#firstPartDialog").addEventListener("cancel", (event) => event.preventDefault()); // see rescueFirstPart
  $("#moodQuestionRow").hidden = !moodOn(); // the setup checkbox, only while Inner weather is on
  // The time capsule badge: shown again (a capsule may have become ready meanwhile). The streak on
  // the Progress tab too (the day may have changed while the page was hidden).
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    safeRenderHistoryBadges();
    if ($("#setupScreen").hidden) return;
    refreshProgressTab();
    renderLastNote();
  });
  window.addEventListener("pageshow", safeRenderHistoryBadges);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) tickCustomCountdowns(); // a sleeping tab's countdowns catch up at once
  });
  bindRagebaitDialog();
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("pagehide", () => (leaveReminder.unloading = true)); // see "leave reminder"
  window.addEventListener("pagehide", noteHeldCopy);
  document.addEventListener("ct:languagechange", onLanguageChange);
  initLanguagePicker();
  initPalettePicker(); // the "Colours" row in Settings (js/palette-picker.js)

  checkStorage();
  migrateRagebaitAccepted();
  safeRenderHistoryBadges();
  // Real images for custom characters' layers (AVATAR_PNG_FILES), once they're loaded.
  loadAvatarPngs(() => {
    renderCustomList();
    pickedRow.artKey = null;
    updatePickedCharacter();
  });

  // Resume a session (or a plan, also in its break) that was running when the page was closed or
  // reloaded, unless another tab runs it (see "one tab at a time"). A plan that isn't running any
  // more (see savedActivePlan) is cleared.
  // Any error during the resume (careful loading, audit C11) still ends on the setup screen: never a
  // blank page (onResumeError).
  try {
    if (savedRunningSession() || savedActivePlan()) {
      continueSavedSession(false).catch(onResumeError);
      return;
    }
  } catch (error) {
    onResumeError(error);
    return;
  }
  remove(PLAN_KEY);
  // A finished session whose save failed before this page was loaded: saved now, or offered again.
  if (savedFinishedCopy()) {
    restoreFinishedCopy().catch(onResumeError);
    return;
  }
  showScreen("setupScreen");
  pickNewCharacter();
}

// The resume at start-up failed with an error. Whatever is saved in ct_session_v1 and ct_plan_v1 is
// moved aside to their copies (<key>_unreadable, offered on the History page), so the next load doesn't
// fail again and nothing is lost, and the setup screen shows. A copy that can't be written leaves the
// key as it was.
function onResumeError(error) {
  console.error(error);
  clearInterval(tickTimer);
  stopBreakWatch();
  session = null;
  plan = null;
  document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
  document.title = PAGE_TITLE;
  for (const key of [SESSION_KEY, PLAN_KEY]) {
    const saved = readSaved(key, () => true);
    if (saved.raw !== null) moveAside(key, saved.raw);
  }
  releaseControl();
  try {
    renderCharacterList();
    showScreen("setupScreen");
    pickNewCharacter();
  } catch (drawError) {
    console.error(drawError);
    showScreen("setupScreen");
  }
}

init();
