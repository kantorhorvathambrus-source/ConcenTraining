"use strict";

// Intention and note: before a session the user can say, optionally, what it's for ("What are you
// working on?"), and after it write a short note about how it went (see "Intention and note" in the
// README). Both are the user's own words: nothing is judged, counted or sent anywhere, and neither
// changes a result, a number, a message or a pose.
// Loaded by index.html (the last note and the field on the setup screen, the line under the timer and the summary, drawn by app.js)
// and history.html (the two lines in the session list, drawn by history.js), after js/history-store.js.
// It only relies on js/saved-data.js (readSaved, mayWriteOver, isPlainObject) and js/history-store.js
// (historyStartTimes), never on history.js or app.js, and it touches no DOM when it loads.
//
// Saved data:
//   ct_notes_v1 = { v: 1, notes: { "<startedAt>": { intention?: "…", note?: "…" } } }
//   The key is a history entry's startedAt (the session's id). Only sessions that are in the history
//   have an entry; an entry with neither text is removed. The running session keeps its intention in
//   ct_session_v1 (and a plan in ct_plan_v1) until it reaches the history.
// The same rules as Inner weather (js/mood.js): reading never throws (broken entries are skipped, not
// the whole list); every write reads the saved notes fresh first, so another tab's change is never
// lost, and drops the entries whose session is no longer in the history, never when the history
// couldn't be read; an entry that can't be used is written back exactly as it was, and text that
// can't be read at all is copied to ct_notes_v1_unreadable before anything is written over it.
// In the history export from version 10 ("notes": [{ startedAt, intention?, note? }], see importNotes).

const NOTES_KEY = "ct_notes_v1";

// The switch for the whole feature. It is true: on in production (https://concentraining.com) and on
// the GitHub Pages backup. Set to false: no last note and no "What are you working on?" on the setup
// screen, no line under the timer, nothing on the summary or the history page, and nothing goes into the export.
// Saved notes are ignored but kept (nothing reads or writes them). The test sites below keep it on.
const NOTES_ENABLED = true;

// Netlify's test sites and a local copy always have it on, whatever the switch says: Deploy Previews
// (deploy-preview-80--concentraining.netlify.app), the main branch deploy (main--concentraining.netlify.app),
// localhost and 127.0.0.1. Same rule as MOOD_TEST_SITE.
const NOTES_TEST_SITE = (() => {
  try {
    const host = location.hostname;
    return host.startsWith("deploy-preview-") || host.startsWith("main--") || host === "localhost" || host === "127.0.0.1";
  } catch {
    return false;
  }
})();

// Whether intentions and notes are on in this page: every check uses this.
const NOTES_ON = NOTES_ENABLED || NOTES_TEST_SITE;

// The longest texts, in UTF-16 code units: what a text field's maxlength counts.
const INTENTION_MAX = 80;
const NOTE_MAX = 280;

// ---------- the one cleaning rule ----------

// Every text, typed or imported, goes through this before it's saved or shown: only a string counts;
// line breaks and tabs become a space, other control characters are removed; spaces at the ends are
// trimmed; cut to max without splitting an emoji (a surrogate pair). "" means no text. The text is
// always shown with textContent, never as HTML.
function cleanNoteText(value, max) {
  if (typeof value !== "string") return "";
  let text = value
    .replace(/[\t\n\v\f\r\u0085\u2028\u2029]/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
    .trim();
  if (text.length > max) {
    text = text.slice(0, max);
    if (/[\ud800-\udbff]$/.test(text)) text = text.slice(0, -1);
    text = text.trim();
  }
  return text;
}

// { intention?, note? } with only the fields that have text after cleaning, or null if neither has.
function cleanNoteFields(raw) {
  const intention = cleanNoteText(raw.intention, INTENTION_MAX);
  const note = cleanNoteText(raw.note, NOTE_MAX);
  if (!intention && !note) return null;
  return { ...(intention && { intention }), ...(note && { note }) };
}

// ---------- reading ----------

// A history entry's startedAt as it's written in the key: a whole, positive number (as in js/mood.js).
const isNoteKey = (key) => /^[1-9]\d{0,15}$/.test(key);

// A saved entry the app can use: an object whose intention and note are each missing or a string.
const isNoteEntry = (entry) =>
  isPlainObject(entry) &&
  (entry.intention === undefined || typeof entry.intention === "string") &&
  (entry.note === undefined || typeof entry.note === "string");

// The saved text (null if nothing is saved or storage is blocked): history.js compares it to know
// whether the page must be drawn again.
function readNotesRaw() {
  try {
    return localStorage.getItem(NOTES_KEY);
  } catch {
    return null;
  }
}

// The saved data's top-level shape: { notes: { … } }.
const isNotesShape = (data) => isPlainObject(data) && isPlainObject(data.notes);

// The saved entries that aren't used: [{ position, entry }] (position: the entry's name in "notes").
function damagedNotes(data) {
  return Object.entries(data.notes)
    .filter(([key, entry]) => !(isNoteKey(key) && isNoteEntry(entry)))
    .map(([key, entry]) => ({ position: key, entry }));
}

// The saved notes as they're stored: { state, raw, damaged } (for the History page's notice and its
// "Download the unreadable data").
function readSavedNotes() {
  const saved = readSaved(NOTES_KEY, isNotesShape);
  return { ...saved, damaged: saved.state === "ok" ? damagedNotes(saved.data) : [] };
}

// The saved notes as a Map of startedAt (a number) → { intention?, note? }, cleaned. Never throws:
// anything broken is skipped, and so is an entry with no text left.
function loadNotes() {
  const notes = new Map();
  let parsed = null;
  try {
    parsed = JSON.parse(readNotesRaw());
  } catch {
    return notes;
  }
  if (!isNotesShape(parsed)) return notes;
  for (const [key, entry] of Object.entries(parsed.notes)) {
    if (!isNoteKey(key) || !isNoteEntry(entry)) continue;
    const fields = cleanNoteFields(entry);
    if (fields) notes.set(Number(key), fields);
  }
  return notes;
}

// The note of the newest session that has one, for the setup screen: { entry, note } (entry: its
// history entry), or null. history: the usable sessions (loadHistory). An intention alone doesn't
// count, and a note whose session isn't in the history (deleted, damaged) is never shown.
function latestNote(history) {
  const notes = loadNotes();
  let latest = null;
  for (const entry of history) {
    const { note } = notes.get(entry.startedAt) || {};
    if (note && (!latest || entry.startedAt > latest.entry.startedAt)) latest = { entry, note };
  }
  return latest;
}

// ---------- writing ----------

// The one place notes are written (setNotes, removeNote and importNotes all end here). notes: the Map
// to save. inHistory: historyStartTimes(), read by the caller. Entries whose session isn't in it are
// dropped first, so the key can't grow forever; when inHistory is null (the history couldn't be read)
// nothing is dropped. Returns false when the browser refused to store it (storage blocked or full):
// then nothing changed. Damaged entries are written back exactly as they were; text that can't be
// read at all is copied to ct_notes_v1_unreadable first, and if that isn't possible nothing is
// written (false).
function writeNotes(notes, inHistory) {
  const stored = readSaved(NOTES_KEY, isNotesShape);
  if (!mayWriteOver(NOTES_KEY, stored)) return false;
  if (inHistory) {
    for (const startedAt of [...notes.keys()]) {
      if (!inHistory.has(startedAt)) notes.delete(startedAt);
    }
  }
  const saved = {};
  if (stored.state === "ok") {
    for (const { position, entry } of damagedNotes(stored.data)) saved[position] = entry;
  }
  for (const [startedAt, fields] of notes) saved[String(startedAt)] = fields;
  try {
    localStorage.setItem(NOTES_KEY, JSON.stringify({ v: 1, notes: saved }));
    return true;
  } catch {
    return false;
  }
}

// Reads the saved notes fresh and changes the given fields of each startedAt in startedAts: a string
// sets the field (cleaned; "" removes it), a field that's left out stays as it is. An entry left with
// neither text is removed. Returns false when the write failed (storage blocked or full), or when none
// of the sessions is in the history any more (deleted in another tab): the caller then keeps what it
// shows.
// fields: { intention?, note? }.
function setNotes(startedAts, fields) {
  const notes = loadNotes();
  for (const startedAt of startedAts) {
    const next = { ...(notes.get(startedAt) || {}) };
    if (typeof fields.intention === "string") next.intention = fields.intention;
    if (typeof fields.note === "string") next.note = fields.note;
    const clean = cleanNoteFields(next);
    if (clean) notes.set(startedAt, clean);
    else notes.delete(startedAt);
  }
  const inHistory = historyStartTimes();
  if (inHistory && !startedAts.some((startedAt) => inHistory.has(startedAt))) return false;
  return writeNotes(notes, inHistory);
}

// A session deleted on the history page: its intention and note go too. Returns false if the write
// failed (nothing is shown then: the next write drops the entry anyway, see writeNotes).
function removeNote(startedAt) {
  const notes = loadNotes();
  notes.delete(startedAt);
  return writeNotes(notes, historyStartTimes());
}

// ---------- export and import (version 10 files, see "Export and import" in the README) ----------

// One entry of an export file's "notes" list as { startedAt, intention?, note? }, cleaned, or null if
// it's broken: not an object, a startedAt that isn't a whole positive number, or no text left (a text
// that isn't a string counts as none). Used by the import and by the export's self-test, so both check
// the same way.
function cleanFileNote(raw) {
  if (!isPlainObject(raw)) return null;
  const { startedAt } = raw;
  if (!Number.isSafeInteger(startedAt) || !isNoteKey(String(startedAt))) return null;
  const fields = cleanNoteFields(raw);
  return fields ? { startedAt, ...fields } : null;
}

// Adds the notes of an import file (its "notes" list, as it is in the file), after its sessions were
// merged into the history. A text is added only when its session is in the history now and this
// device has no text of that kind for it yet: an intention or a note you have is never overwritten
// (the other field can still be added). Broken entries are skipped (not counted); a startedAt that
// appears twice keeps the first. If the history can't be read, nothing is added. Returns
// { added, saved }: added counts the sessions that got a text; saved is false if the browser refused
// to store them (then nothing changed and added is 0).
function importNotes(list) {
  const inHistory = historyStartTimes();
  if (!inHistory || !Array.isArray(list) || list.length === 0) return { added: 0, saved: true };
  const notes = loadNotes();
  const seen = new Set();
  let added = 0;
  for (const raw of list) {
    const entry = cleanFileNote(raw);
    if (!entry || seen.has(entry.startedAt) || !inHistory.has(entry.startedAt)) continue;
    seen.add(entry.startedAt);
    const have = notes.get(entry.startedAt) || {};
    const next = { ...have };
    if (entry.intention && !have.intention) next.intention = entry.intention;
    if (entry.note && !have.note) next.note = entry.note;
    if (next.intention === have.intention && next.note === have.note) continue;
    notes.set(entry.startedAt, next);
    added++;
  }
  if (added === 0) return { added: 0, saved: true };
  const saved = writeNotes(notes, inHistory);
  return { added: saved ? added : 0, saved };
}
