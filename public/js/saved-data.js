"use strict";

// Careful loading of saved data (see "Saved data that can't be read" in the README). Loaded first on
// index.html, history.html and avatar.html, before every file that reads or writes the app's lists.
// It touches no DOM when it loads and needs no other file.
//
// Every stored list the app writes back (the history, custom characters, Inner weather marks, time
// capsules, intentions and notes, the running plan and the running session) is read in one of four states (readSaved):
//   "none"        nothing is saved under the key
//   "blocked"     the browser refused to read it (site data blocked): NEVER write then
//   "unreadable"  saved text that doesn't parse, or has the wrong top-level shape
//   "ok"          the data can be used
// Unreadable text is never written over: before anything replaces it, its raw text is copied once to
// <key>_unreadable (keepUnreadableCopy). Only one copy per key: a later, different unreadable text
// never replaces it, so the write that would replace that text is skipped instead (strict), until
// the user removed the old copy on the History page (removeUnreadableCopies). A copy that can't be
// written (storage full) skips the write as well. Nothing here is ever sent anywhere.

const UNREADABLE_SUFFIX = "_unreadable";

// The keys that can get a rescue copy, in the order the History page's download lists them.
const SAVED_DATA_KEYS = [
  "ct_history_v1",
  "ct_custom_characters_v1",
  "ct_moods_v1",
  "ct_capsules_v1",
  "ct_notes_v1",
  "ct_plan_v1",
  "ct_session_v1",
];

function unreadableKey(key) {
  return key + UNREADABLE_SUFFIX;
}

// A plain object (not null, not a list).
function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

// { state, raw, data }: state as above, raw the saved text (null for "none" and "blocked"), data the
// parsed value (only for "ok"). hasShape(data) checks the top-level shape; it must not throw.
function readSaved(key, hasShape) {
  let raw;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return { state: "blocked", raw: null, data: null };
  }
  if (raw === null) return { state: "none", raw: null, data: null };
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return { state: "unreadable", raw, data: null };
  }
  let ok = false;
  try {
    ok = Boolean(hasShape(data));
  } catch {
    ok = false;
  }
  return ok ? { state: "ok", raw, data } : { state: "unreadable", raw, data: null };
}

// The rescue copy of key, or null (none, or storage blocked).
function readUnreadableCopy(key) {
  try {
    return localStorage.getItem(unreadableKey(key));
  } catch {
    return null;
  }
}

// Copies raw (the unreadable text of key) to its rescue key, once. true: the text is safe in the copy
// now (written just now, or already there exactly like this). false: it isn't (storage full or
// blocked, or the rescue key holds a different, earlier copy): then the caller must not write over
// the original.
function keepUnreadableCopy(key, raw) {
  try {
    const copy = localStorage.getItem(unreadableKey(key));
    if (copy === raw) return true;
    if (copy !== null) return false;
    localStorage.setItem(unreadableKey(key), raw);
    return true;
  } catch {
    return false;
  }
}

// Whether key may be written over now: yes for "ok" and "none", never for "blocked", and for
// "unreadable" only once its text is safe in the rescue copy.
function mayWriteOver(key, saved) {
  if (saved.state === "blocked") return false;
  if (saved.state === "unreadable") return keepUnreadableCopy(key, saved.raw);
  return true;
}

// The strict case of decision 4: key holds unreadable text and its rescue key already holds a
// different, earlier copy, so every write over key is skipped until that copy is removed on the
// History page. The "Couldn't save" lines use this to say why and what to do.
function unreadableCopyInTheWay(key, hasShape) {
  const saved = readSaved(key, hasShape);
  if (saved.state !== "unreadable") return false;
  const copy = readUnreadableCopy(key);
  return copy !== null && copy !== saved.raw;
}

// Writes a changed list back while keeping its damaged entries where they are. saved: the list as it
// is stored (with its damaged entries). usable: the new list of usable entries, in the order they
// are to be written. Each damaged entry (isUsable false) stays at its position; the usable positions
// are filled from usable in order; usable entries left over go at the end, and usable positions left
// over are dropped (an entry was removed).
function mergeKeepingDamaged(saved, isUsable, usable) {
  const merged = [];
  let next = 0;
  for (const entry of saved) {
    if (!isUsable(entry)) merged.push(entry);
    else if (next < usable.length) merged.push(usable[next++]);
  }
  while (next < usable.length) merged.push(usable[next++]);
  return merged;
}

// The damaged entries of a stored list: [{ position, entry }] (position: the index in the list).
function damagedEntries(list, isUsable) {
  const damaged = [];
  list.forEach((entry, position) => {
    if (!isUsable(entry)) damaged.push({ position, entry });
  });
  return damaged;
}

// Every rescue copy there is now: [{ key, text }] (key: the original key).
function unreadableCopies() {
  const copies = [];
  for (const key of SAVED_DATA_KEYS) {
    const text = readUnreadableCopy(key);
    if (text !== null) copies.push({ key, text });
  }
  return copies;
}

// The rescue copies as one text, for the History page's "did anything change?" check.
function unreadableCopiesRaw() {
  return SAVED_DATA_KEYS.map((key) => readUnreadableCopy(key)).join("|");
}

// "Remove it" on the History page (after its dialog): deletes every rescue copy. The data itself
// (and an unreadable original that has no copy yet) is left as it is. Returns false if the browser
// refused.
function removeUnreadableCopies() {
  try {
    for (const key of SAVED_DATA_KEYS) localStorage.removeItem(unreadableKey(key));
    return true;
  } catch {
    return false;
  }
}

// The file "Download the unreadable data" saves (built by the History page): the raw texts exactly as
// they were saved, and the damaged entries of lists that are otherwise readable, each with its key and
// position. It is not an export file: Import refuses it ("not an export").
//   texts: [{ key, storedAs, text }]: key is the data's own key, storedAs where the text is now
//     (key + "_unreadable" for a rescue copy, the key itself for unreadable text not copied yet).
//   damagedEntries: [{ key, position, entry }]: position is the index in the list (for the moods: the
//     entry's name in the "moods" object), entry the saved value as it is.
function buildUnreadableExport(texts, damaged) {
  return {
    app: "ConcenTraining",
    type: "unreadable-data",
    exportedAt: new Date().toISOString(),
    texts,
    damagedEntries: damaged,
  };
}

// A "Couldn't save" line for the strict case: text, then a link to the History page that opens in a
// new tab, so the held session (or the typed character) stays here while the old copy is removed
// there. Set from empty, so a screen reader reads it again.
function showWithHistoryLink(element, text, linkText) {
  element.textContent = "";
  const link = document.createElement("a");
  link.href = "history.html";
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = linkText;
  element.append(text, " ", link);
}
