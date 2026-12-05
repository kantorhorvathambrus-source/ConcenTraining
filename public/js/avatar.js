"use strict";

// The character editor (avatar.html). avatar.html creates a character; avatar.html?id=custom-…
// edits one. For CUSTOM_EDIT_WINDOW_MS (10 minutes) after its first Save everything can be changed
// (look, personality, name); after that it's final and the page only renames it (see "the 10
// minutes" below). Everything stays in memory until Save, or until the moment the 10 minutes run
// out: Cancel, Back or leaving the page discards it.

const $ = (selector) => document.querySelector(selector);

// The look sections (their titles: avatar.section.<field> in js/i18n/en.js). view: how the thumbnails are drawn (avatar-art.js AVATAR_VIEWS); swatch: a
// colour instead of a drawing; text: plain text buttons. perGender: the chosen gender's own list
// (built again when the gender changes); the others are shared by both genders, like every costume
// list (avatar-costumes.js). A section with no options for a gender (facial hair for women) isn't
// shown.
const SECTIONS = {
  gender: { field: "gender", kind: "text" },
  skin: { field: "skin", kind: "swatch" },
  hairColor: { field: "hairColor", kind: "swatch" },
  face: { field: "face", view: "head", perGender: true },
  hairStyle: { field: "hairStyle", view: "head", perGender: true },
  outfit: { field: "outfit", view: "full", perGender: true },
  costumeOutfit: { field: "costumeOutfit", view: "full" },
  back: { field: "back", view: "full" },
  headwear: { field: "headwear", view: "head" },
  mask: { field: "mask", view: "head" },
  earsHorns: { field: "earsHorns", view: "head" },
  eyewear: { field: "eyewear", view: "head", perGender: true },
  earrings: { field: "earrings", view: "head", perGender: true },
  necklace: { field: "necklace", view: "full", perGender: true },
  costumeBeard: { field: "costumeBeard", view: "head" },
  facialHair: { field: "facialHair", view: "head", perGender: true },
  held: { field: "held", view: "full" },
  pet: { field: "pet", view: "full" },
};

// The editor's collapsible groups (<details>), in order (titles: avatar.group.<id>). All four are open at the start; tapping a
// group's title closes it. A group's sections are only built the first time it's open, and only
// thumbnails on or near the screen are drawn (a closed group's thumbnails are never on screen).
const EDITOR_GROUPS = [
  { id: "base", open: true, sections: ["gender", "skin", "hairColor", "face", "hairStyle"] },
  { id: "costumes", open: true, presets: true, sections: [] },
  { id: "clothes", open: true, sections: ["outfit", "costumeOutfit", "back"] },
  {
    id: "accessories", open: true,
    sections: ["headwear", "mask", "earsHorns", "eyewear", "earrings", "necklace", "costumeBeard", "facialHair", "held", "pet"],
  },
];

const PERSONALITIES = ["kind", "firm", "strict", "ragebait"];

// What a thumbnail shows besides its own option: the base of the look (so every option is seen on
// this character), but no other accessories or costume items. So picking an outfit, eyewear,
// earrings, facial hair or a costume item only redraws the preview (and an outfit the necklace
// thumbnails, which show it). Costume presets show their costume on the same base.
// Each redrawn picture costs the browser several ms on a slow phone: see "Speed" in the README.
const THUMB_BASE = ["gender", "skin", "hairColor", "hairStyle", "face"];
const THUMB_EXTRA = { necklace: ["outfit"] };

// The plain parts a thumbnail shows for what it doesn't show: a T-shirt, no accessories and no
// costume.
function thumbPlain(gender) {
  const first = (field) => (lookOptions(field, gender)[0] || { id: DEFAULT_LOOKS[gender][field] }).id;
  const plain = {
    outfit: gender === "male" ? "m-tshirt" : "w-tshirt",
    eyewear: first("eyewear"), earrings: first("earrings"), necklace: first("necklace"), facialHair: first("facialHair"),
  };
  for (const field of COSTUME_FIELDS) plain[field] = first(field);
  return plain;
}
const PREVIEW_POSE_MS = 1200; // Preview reactions: how long each pose shows

// mode: "create" (a new character), "edit" (a saved one with time left: everything can change) or
// "locked" (its 10 minutes are up: only the name). editing: the saved character being edited, as
// it was last saved from here (null: creating). triedSave: the name is checked live after the first
// Save that failed on it. built: the groups whose sections exist (by id).
const editor = {
  mode: "create",
  editing: null,
  windowTimer: 0, // the next countdown tick (tickWindow)
  lastMinutes: null, // the whole minutes the screen reader text shows
  announceTimer: 0, // clears the 5 / 1 min announcement

  look: defaultLook(),
  personality: "kind",
  triedSave: false,
  previewTimer: 0,
  // key: what the thumbnail should show now (see thumbKey), drawn: what it shows.
  // { field, id (or preset), view, box, prefix, key, drawn, near (on or near the screen) }
  thumbs: [],
  observer: null,
  laterToken: null, // the latest batch of thumbnails just off screen (updateThumbs)
  waiting: new Set(), // thumbnails just off screen left for later (drawThumbs), drawn when idle or scrolled to
  themeToken: null, // the same for a theme switch (onTheme)
  built: new Set(),
  // The costume theme whose presets are shown (in memory only, Fantasy at the start), and per
  // theme: its preset grid and the dot marking the theme of the costume being worn.
  theme: COSTUME_THEMES[0].id,
  themes: new Map(),
};

// ---------- drawing ----------

function previewCharacter() {
  const name = $("#nameInput").value.trim() || t("avatar.defaultName");
  return { name, group: PERSONALITY_GROUPS[editor.personality] };
}

function showPose(pose) {
  const img = $("#previewImg");
  img.src = avatarArt(editor.look, editor.personality, pose);
  img.alt = describePose(previewCharacter(), pose);
}

function thumbLook(thumb) {
  const look = thumbPlain(editor.look.gender);
  for (const base of [...THUMB_BASE, ...(THUMB_EXTRA[thumb.field] || [])]) look[base] = editor.look[base];
  if (thumb.preset) return applyCostumePreset(look, thumb.preset);
  look[thumb.field] = thumb.id;
  return look;
}

// What a thumbnail shows, as text: everything thumbLook uses (the base fields it copies, except its
// own field, which it replaces with its option; its option or preset; the personality), without
// building the look (every tap does this for every thumbnail).
function thumbKey(thumb) {
  const fields = [...THUMB_BASE, ...(THUMB_EXTRA[thumb.field] || [])].filter((field) => field !== thumb.field);
  return `${fields.map((field) => editor.look[field]).join("|")}/${thumb.preset ? thumb.preset.id : thumb.id}/${editor.personality}`;
}

// Every thumbnail shows its option in the chosen personality's calm pose. Only thumbnails whose
// inputs changed are drawn again, and only those on (or near) the screen: the others are drawn
// when they scroll into view (showThumb), so a tap never waits for ~70 drawings at once. Those
// actually visible (below the preview, which stays at the top) are drawn at once; the ones just
// above or below the screen right after the next frame, so the tap's result shows sooner.
// lazy (Randomize, a gender switch: every thumbnail changes): see drawThumbs.
function updateThumbs(lazy = false) {
  const changed = [];
  for (const thumb of editor.thumbs) {
    thumb.key = thumbKey(thumb);
    if (thumb.drawn === thumb.key) continue;
    if (!editor.observer) showThumb(thumb);
    else if (thumb.near) changed.push(thumb);
  }
  drawThumbs(changed, "laterToken", lazy);
}

// Draws thumbnails: those visible on screen at once, the others right after the next frame
// (unless a newer batch of the same kind, tokenName, replaced them meanwhile). lazy: the others
// only while the browser is idle, a few at a time, or the moment one scrolls onto the screen
// (editor.waiting, drawWaitingOnScreen), so Randomize and a gender switch with every group open
// only draw what's on screen.
function drawThumbs(changed, tokenName, lazy = false) {
  if (changed.length === 0) return;
  // All positions first, then all drawings (reading a position after a drawing would make the
  // browser lay out the page again each time).
  const top = $(".avatar-preview").getBoundingClientRect().bottom;
  const visible = changed.map((thumb) => {
    const rect = thumb.box.getBoundingClientRect();
    return rect.bottom > top && rect.top < window.innerHeight;
  });
  const now = changed.filter((thumb, i) => visible[i]);
  const later = changed.filter((thumb, i) => !visible[i]);
  now.forEach(showThumb);
  if (later.length === 0) return;
  const token = (editor[tokenName] = {});
  if (!lazy) {
    requestAnimationFrame(() =>
      setTimeout(() => {
        if (editor[tokenName] === token) later.forEach(showThumb);
      }, 0)
    );
    return;
  }
  for (const thumb of later) editor.waiting.add(thumb);
  drawWaitingWhenIdle();
}

// The waiting thumbnails, a few at a time while the browser has nothing else to do.
let idleQueued = false;
function drawWaitingWhenIdle() {
  if (idleQueued || editor.waiting.size === 0) return;
  idleQueued = true;
  const idle = window.requestIdleCallback || ((fn) => setTimeout(() => fn({ timeRemaining: () => 8 }), 150));
  idle((deadline) => {
    idleQueued = false;
    for (const thumb of editor.waiting) {
      editor.waiting.delete(thumb);
      // Not if its section was built again meanwhile (a gender switch).
      if (!thumb.box.isConnected) continue;
      showThumb(thumb);
      if (deadline.timeRemaining() < 4) break;
    }
    drawWaitingWhenIdle();
  });
}

// On scroll: the waiting thumbnails that are now on screen, at once (only those few are checked).
let scrollQueued = false;
function drawWaitingOnScreen() {
  if (scrollQueued || editor.waiting.size === 0) return;
  scrollQueued = true;
  requestAnimationFrame(() => {
    scrollQueued = false;
    const onScreen = [...editor.waiting].filter((thumb) => {
      const rect = thumb.box.getBoundingClientRect();
      return rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
    });
    for (const thumb of onScreen) {
      editor.waiting.delete(thumb);
      showThumb(thumb);
    }
  });
}

function showThumb(thumb) {
  if (thumb.drawn === thumb.key) return;
  thumb.drawn = thumb.key;
  // Our own drawing, with no user text in it. The spaces between its tags would only be extra
  // nodes for the browser to build.
  thumb.box.innerHTML = avatarInlineSvg(thumbLook(thumb), editor.personality, "initial", thumb.view, thumb.prefix).replace(/>\s+</g, "><");
}

// 100px above and below the screen count as near, so a normal scroll finds them ready.
function observeThumbs() {
  if (editor.observer) editor.observer.disconnect();
  if (!("IntersectionObserver" in window)) return;
  const byBox = new Map(editor.thumbs.map((thumb) => [thumb.box, thumb]));
  editor.observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const thumb = byBox.get(entry.target);
        thumb.near = entry.isIntersecting;
        if (thumb.near) showThumb(thumb);
      }
    },
    { rootMargin: "100px 0px" }
  );
  for (const thumb of editor.thumbs) editor.observer.observe(thumb.box);
}

function syncChecked() {
  for (const section of Object.values(SECTIONS)) {
    document.querySelectorAll(`input[name="${section.field}"]`).forEach((input) => {
      input.checked = input.value === editor.look[section.field];
    });
  }
}

// thumbsLater: the thumbnails are drawn right after the next frame, so the new preview shows at
// once (Randomize changes the base of every thumbnail on screen, which takes a slow phone ~100 ms).
// lazy: thumbnails just off screen are drawn when the browser is idle (drawThumbs); Randomize is.
function redraw(thumbsLater = false, lazy = thumbsLater) {
  stopPreview();
  showPose("initial");
  updateThemeDots();
  if (!thumbsLater) {
    updateThumbs(lazy);
    return;
  }
  const token = (editor.laterToken = {});
  requestAnimationFrame(() =>
    setTimeout(() => {
      if (editor.laterToken === token) updateThumbs(true);
    }, 0)
  );
}

// ---------- building the form ----------

function optionLabel(name, value, checked) {
  const label = document.createElement("label");
  label.className = "option";
  const input = document.createElement("input");
  input.type = "radio";
  input.name = name;
  input.value = value;
  input.checked = checked;
  input.className = "option-input";
  label.append(input);
  return { label, input };
}

// A new thumbnail (drawn later, see updateThumbs). Each has its own id prefix for its SVG's ids.
let thumbCount = 0;
function addThumb(box, props) {
  editor.thumbs.push({ ...props, box, prefix: `t${thumbCount++}-`, key: "", drawn: "", near: false });
}

function optionVisual(section, option, label) {
  const visual = document.createElement("span");
  visual.className = "option-visual";
  label.append(visual);
  if (section.kind === "text") {
    visual.textContent = option.label;
    return;
  }
  if (section.kind === "swatch") {
    const swatch = document.createElement("span");
    swatch.className = "option-swatch";
    swatch.style.background = option.color;
    visual.append(swatch);
  } else {
    const box = document.createElement("span");
    box.className = `option-img option-img-${section.view}`;
    visual.append(box);
    addThumb(box, { field: section.field, id: option.id, view: section.view });
  }
  const name = document.createElement("span");
  name.className = "visually-hidden";
  name.textContent = option.label;
  label.append(name);
}

// The heading before a group of options inside a section (the same radio group): "Funny" before
// the funny faces, "Fantasy" before the fantasy skin colours.
function optionGroupTitle(option) {
  if (option.funny) return t("avatar.optionGroup.funny");
  if (option.fantasy) return t("avatar.optionGroup.fantasy");
  return "";
}

// One section: a fieldset with a radio button per option, inside its box (which stays in place, so
// a gender change can rebuild it there).
function buildSection(section) {
  section.box.innerHTML = "";
  // Built again (a gender switch): its new thumbnails are near the screen if the old ones were, so
  // the ones on screen are drawn at once instead of after the observer's next report.
  const wasNear = editor.thumbs.some((thumb) => thumb.field === section.field && thumb.near);
  editor.thumbs = editor.thumbs.filter((thumb) => thumb.field !== section.field);
  const options = lookOptions(section.field, editor.look.gender);
  if (options.length === 0) return;
  const fieldset = document.createElement("fieldset");
  fieldset.className = "editor-section";
  const legend = document.createElement("legend");
  const heading = document.createElement("h3");
  heading.textContent = t(`avatar.section.${section.field}`);
  legend.append(heading);
  const grid = document.createElement("div");
  grid.className = `option-grid option-grid-${section.kind || section.view}`;
  let groupTitle = "";
  for (const option of options) {
    const title = optionGroupTitle(option);
    if (title && title !== groupTitle) {
      const h = document.createElement("h4");
      h.className = "option-group-title";
      h.textContent = title;
      grid.append(h);
    }
    groupTitle = title;
    const { label, input } = optionLabel(section.field, option.id, editor.look[section.field] === option.id);
    optionVisual(section, option, label);
    // A click too: tapping the option that's already chosen fires no change event, but still
    // takes off a costume item that hides it (onLookChange). Space on the chosen one fires no
    // click either, so it's handled here for keyboard users.
    input.addEventListener("change", () => onLookChange(section.field, option.id));
    input.addEventListener("click", () => onLookChange(section.field, option.id));
    input.addEventListener("keydown", (event) => {
      if (event.key === " " && input.checked) onLookChange(section.field, option.id);
    });
    grid.append(label);
  }
  fieldset.append(legend, grid);
  section.box.append(fieldset);
  if (wasNear) for (const thumb of editor.thumbs) if (thumb.field === section.field) thumb.near = true;
  // Its height before the browser has drawn it (off screen, see .editor-section-box): about 4
  // thumbnails per row. Once drawn, the browser remembers the real height.
  const perRow = section.kind === "swatch" ? 5 : section.kind === "text" ? 2 : 4;
  const rowHeight = section.kind === "swatch" ? 56 : section.kind === "text" ? 52 : section.view === "full" ? 112 : 92;
  section.box.style.containIntrinsicSize = `auto ${56 + Math.ceil(options.length / perRow) * rowHeight}px`;
}

// One costume button: a picture of the costume on this character, and its name. Buttons, not
// options: after a preset, every item can still be changed on its own.
function presetButton(preset) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "preset";
  const box = document.createElement("span");
  box.className = "option-img option-img-full";
  const label = document.createElement("span");
  label.className = "preset-label";
  label.textContent = preset.label;
  button.append(box, label);
  // Read out as "Put on the costume: Pirate" ("No costume" as it is).
  if (preset !== NO_COSTUME_PRESET) {
    button.setAttribute(
      "aria-label",
      preset.description
        ? t("avatar.putOnDescribed", { name: preset.label, description: preset.description })
        : t("avatar.putOn", { name: preset.label })
    );
  }
  button.addEventListener("click", () => onPreset(preset));
  addThumb(box, { field: "preset", preset, view: "full" });
  return button;
}

// Costumes: "No costume" (always shown), the theme chips (one radio group: Fantasy, Horror,
// History, Jobs, Fun) and the chosen theme's presets. Every theme's grid is built at once but only
// the chosen one is shown, so its thumbnails stay drawn when switching back. A dot marks the theme
// of the costume being worn (updateThemeDots).
function buildPresets(container) {
  editor.thumbs = editor.thumbs.filter((thumb) => !thumb.preset);
  editor.themes.clear();
  const intro = document.createElement("p");
  intro.className = "muted small";
  intro.textContent = t("avatar.costumeIntro");
  const none = document.createElement("div");
  none.className = "preset-grid preset-grid-none";
  none.append(presetButton(NO_COSTUME_PRESET));

  const picker = document.createElement("fieldset");
  picker.className = "theme-picker";
  const legend = document.createElement("legend");
  legend.className = "visually-hidden";
  legend.textContent = t("avatar.costumeTheme");
  const chips = document.createElement("div");
  chips.className = "theme-chips";
  picker.append(legend, chips);
  const grids = [];
  for (const theme of COSTUME_THEMES) {
    const { label, input } = optionLabel("costumeTheme", theme.id, theme.id === editor.theme);
    label.className = "theme-chip";
    input.className = "theme-input";
    const text = document.createElement("span");
    text.className = "theme-chip-text";
    text.textContent = theme.label;
    const dot = document.createElement("span");
    dot.className = "theme-dot";
    dot.setAttribute("aria-hidden", "true");
    text.append(dot);
    label.append(text);
    input.addEventListener("change", () => onTheme(theme.id));
    chips.append(label);

    const grid = document.createElement("div");
    grid.className = "preset-grid";
    grid.hidden = theme.id !== editor.theme;
    for (const preset of COSTUME_PRESETS) if (preset.theme === theme.id) grid.append(presetButton(preset));
    grids.push(grid);
    editor.themes.set(theme.id, { grid, dot, input, label: theme.label });
  }
  container.append(intro, none, picker, ...grids);
  updateThemeDots();
}

// The dot on the theme of the costume being worn, if it's one of the presets. Screen readers
// hear it as "Horror, current costume".
function updateThemeDots() {
  if (editor.themes.size === 0) return;
  const worn = wornPreset(editor.look);
  for (const [id, { dot, input, label }] of editor.themes) {
    const on = Boolean(worn && worn.theme === id);
    dot.hidden = !on;
    input.setAttribute("aria-label", on ? t("avatar.currentCostume", { theme: label }) : label);
  }
}

// A group's sections, the first time it's opened.
function buildGroup(group) {
  if (editor.built.has(group.id)) return;
  editor.built.add(group.id);
  if (group.presets) buildPresets(group.body);
  for (const field of group.sections) {
    const section = SECTIONS[field];
    section.box = document.createElement("div");
    section.box.className = "editor-section-box";
    group.body.append(section.box);
    buildSection(section);
  }
  observeThumbs();
  updateThumbs();
}

function buildLookSections() {
  const container = $("#lookSections");
  for (const group of EDITOR_GROUPS) {
    const details = document.createElement("details");
    details.className = "editor-group";
    details.open = Boolean(group.open);
    const summary = document.createElement("summary");
    const heading = document.createElement("h2");
    heading.textContent = t(`avatar.group.${group.id}`);
    summary.append(heading);
    group.body = document.createElement("div");
    group.body.className = "editor-group-body";
    details.append(summary, group.body);
    details.addEventListener("toggle", () => {
      if (details.open) buildGroup(group);
    });
    container.append(details);
    if (details.open) buildGroup(group);
  }
}

// The chosen gender's sections again (after a gender change), in the groups built so far.
function buildGenderSections() {
  for (const group of EDITOR_GROUPS) {
    if (!editor.built.has(group.id)) continue;
    for (const field of group.sections) if (SECTIONS[field].perGender) buildSection(SECTIONS[field]);
  }
  observeThumbs();
}

function buildPersonalityOptions() {
  const container = $("#personalityOptions");
  for (const personality of PERSONALITIES) {
    const group = PERSONALITY_GROUPS[personality];
    const { label, input } = optionLabel("personality", personality, editor.personality === personality);
    label.classList.add("personality-option");
    const visual = document.createElement("span");
    visual.className = `option-visual badge badge-${group}`;
    visual.textContent = GROUPS[group].label;
    label.append(visual);
    input.addEventListener("change", () => {
      if (windowClosed()) return;
      editor.personality = personality;
      redraw();
    });
    container.append(label);
  }
}

// ---------- changes ----------

// A gender change (also when editing) starts again from that gender's starting look: the two
// genders have different lists. The name, personality and costume items (shared by both) stay,
// except a costume beard when switching to Female. Any other pick takes off the costume items
// that would hide it (uncoverFor: e.g. an outfit takes off the costume outfit), silently, so the
// pick shows. A pick that changes nothing (the change event after the click) does nothing.
function onLookChange(field, id) {
  if (windowClosed()) return;
  if (field === "gender") {
    if (id === editor.look.gender) return;
    editor.look = { ...defaultLook(id), ...costumeOf(editor.look, id) };
    buildGenderSections();
    syncChecked();
    // The rebuilt sections' thumbnails on screen at once (no empty boxes), the rest when idle.
    redraw(false, true);
    return;
  }
  const next = uncoverFor(editor.look, field, id);
  if (LOOK_FIELDS.every((name) => next[name] === editor.look[name])) return;
  const tookOff = COSTUME_FIELDS.some((name) => next[name] !== editor.look[name]);
  editor.look = next;
  if (tookOff) syncChecked();
  redraw();
}

// A costume preset: its items (None for the other costume fields), and its skin or hair colour if
// it has one.
function onPreset(preset) {
  if (windowClosed()) return;
  editor.look = applyCostumePreset(editor.look, preset);
  syncChecked();
  redraw();
}

// Another costume theme: only its presets are shown. Their keys are current (updateThumbs keeps
// every thumbnail's key up to date), so only the ones not drawn yet for this look are drawn: those
// on screen in this tap, the others right after it. They count as near the screen at once (the
// observer only reports them after the next frame).
function onTheme(id) {
  editor.theme = id;
  for (const [themeId, { grid }] of editor.themes) grid.hidden = themeId !== id;
  const shown = editor.thumbs.filter((thumb) => thumb.preset && thumb.preset.theme === id);
  for (const thumb of shown) thumb.near = true;
  drawThumbs(shown.filter((thumb) => thumb.drawn !== thumb.key), "themeToken");
}

// Randomize keeps the gender; costume items come rarely and never clash (randomCostume).
function onRandomize() {
  if (windowClosed()) return;
  editor.look = randomCostume(randomLook(editor.look.gender));
  syncChecked();
  redraw(true);
}

// Preview reactions: every pose of the chosen personality once, then back to the calm one.
// Tapping it again starts over.
function startPreview() {
  stopPreview();
  let index = 0;
  const step = () => {
    showPose(POSES[index]);
    index++;
    editor.previewTimer = setTimeout(index < POSES.length ? step : () => showPose("initial"), PREVIEW_POSE_MS);
  };
  step();
}

function stopPreview() {
  clearTimeout(editor.previewTimer);
  editor.previewTimer = 0;
}

// ---------- name ----------

function showNameError(message) {
  const error = $("#nameError");
  error.textContent = message;
  error.hidden = !message;
  $("#nameInput").setAttribute("aria-invalid", String(Boolean(message)));
}

function checkName() {
  const message = nameError($("#nameInput").value, loadCustomCharacters(), editor.editing && editor.editing.id);
  showNameError(message);
  return !message;
}

function onNameInput() {
  if (editor.triedSave) checkName();
  // The alt of the preview uses the name.
  if (!editor.previewTimer) showPose("initial");
}

// ---------- save / cancel ----------

function showSaveError(message) {
  const error = $("#saveError");
  error.textContent = "";
  // Set again, so a screen reader reads it on every failed Save. The strict case (older unreadable
  // data in the way, see customSaveFailedText) gets a link to the History page, in a new tab so
  // nothing typed here is lost.
  if (message && message === CUSTOM_TEXTS.copyInTheWay) showWithHistoryLink(error, message, t("save.openHistory"));
  else error.textContent = message;
  error.hidden = !message;
}

// Writes the character being edited, into the saved list read again right here (so a character
// saved, edited or deleted in another tab meanwhile is taken into account). withLook: its look and
// personality too, only while its 10 minutes last; without it only the name changes, so a look
// saved in another tab stays. The name: the one typed if it's valid, otherwise the saved one (only
// when the time runs out: Save checks the name first). createdAt never changes, so an edit doesn't
// restart the 10 minutes. A changed personality asks the ragebait warning again on the next Start
// (forgetRagebaitAcceptance). Returns "" or the error to show.
function writeEdit(withLook) {
  if (!storageWorks()) return customSaveFailedText();
  const list = loadCustomCharacters().slice();
  const id = editor.editing.id;
  const index = list.findIndex((c) => c.id === id);
  if (index < 0) return CUSTOM_TEXTS.deletedElsewhere;
  const stored = list[index];
  const typed = $("#nameInput").value;
  const name = nameError(typed, list, id) ? stored.name : typed.trim();
  list[index] = withLook
    ? { ...stored, name, personality: editor.personality, look: { ...editor.look } }
    : { ...stored, name };
  if (!saveCustomCharacters(list)) return customSaveFailedText();
  if (withLook && editor.personality !== stored.personality) forgetRagebaitAcceptance(id);
  editor.editing = customCharacterById(id) || editor.editing;
  return "";
}

// The look or personality on screen differs from what was saved.
function lookChanged() {
  const saved = editor.editing;
  return editor.personality !== saved.personality || LOOK_FIELDS.some((field) => editor.look[field] !== saved.look[field]);
}

// The 10 minutes are checked once more right before writing. A look or personality change is only
// written with time left; if the time just ran out, Save does what the end of the 10 minutes does
// (expire: what's on screen is saved, the page stays, locked, with the message). A name-only Save
// always goes through. A new character gets picked on the setup screen (./?picked=<id>).
function onSave(event) {
  event.preventDefault();
  showSaveError("");
  editor.triedSave = true;
  if (editor.mode === "edit" && customEditMsLeft(editor.editing) <= 0) {
    if (lookChanged()) {
      expire();
      return;
    }
    lockEditor();
  }
  if (!checkName()) {
    $("#nameInput").focus();
    return;
  }
  if (editor.editing) {
    const error = writeEdit(editor.mode === "edit");
    if (error) {
      showSaveError(error);
      return;
    }
    // replace: the editor isn't left in the back history.
    location.replace("./");
    return;
  }
  if (!storageWorks()) {
    showSaveError(customSaveFailedText());
    return;
  }
  const list = loadCustomCharacters().slice();
  if (list.length >= CUSTOM_LIMIT) {
    showSaveError(CUSTOM_TEXTS.limit);
    return;
  }
  const taken = new Set([...list.map((c) => c.id), ...loadHistory().map((entry) => entry.characterId)]);
  const id = newCustomId(taken);
  const name = $("#nameInput").value.trim();
  list.push({ id, name, personality: editor.personality, createdAt: Date.now(), look: { ...editor.look } });
  if (!saveCustomCharacters(list)) {
    showSaveError(customSaveFailedText());
    return;
  }
  location.replace(`./?picked=${encodeURIComponent(id)}`);
}

function onCancel() {
  location.replace("./");
}

// ---------- the 10 minutes ----------

// The screen reader text is read out when it reaches these whole minutes (also if a sleeping tab
// skipped past one). The rest of the time it's there to read, but not announced.
const ANNOUNCE_AT_MINUTES = [5, 1];
const ANNOUNCE_CLEAR_MS = 10000;

// Edit mode: the countdown, once a second, timed to the deadline's whole seconds so it locks on
// time. A tab in the background may run it late; it runs again as soon as the page is shown.
function tickWindow() {
  clearTimeout(editor.windowTimer);
  if (editor.mode !== "edit") return;
  const left = customEditMsLeft(editor.editing);
  if (left <= 0) {
    expire();
    return;
  }
  showCountdown(left);
  editor.windowTimer = setTimeout(tickWindow, left % 1000 || 1000);
}

function showCountdown(left) {
  $("#editCountdownTime").textContent = CUSTOM_TEXTS.timeLeft(formatEditTime(left));
  const minutes = editMinutesLeft(left);
  if (minutes === editor.lastMinutes) return;
  const text = CUSTOM_TEXTS.timeLeft(t("time.min", { minutes }));
  $("#editCountdownMinutes").textContent = text;
  const before = editor.lastMinutes;
  editor.lastMinutes = minutes;
  // Not when the page opens: only when the time reaches 5 or 1 min while it's open.
  if (before !== null && ANNOUNCE_AT_MINUTES.some((mark) => minutes <= mark && mark < before)) announce(text);
}

// Read out once (a polite live region), then emptied, so it isn't found again as old text.
function announce(text) {
  const region = $("#editAnnounce");
  clearTimeout(editor.announceTimer);
  region.textContent = text;
  editor.announceTimer = setTimeout(() => (region.textContent = ""), ANNOUNCE_CLEAR_MS);
}

// Every change (look option, costume, Randomize, gender, personality) asks this first. true: the
// change is dropped, because the character is final, or its 10 minutes just ran out (then expire
// has saved what was on screen before this tap). So nothing done after the 10 minutes is stored,
// even in a tab that was asleep when they ran out.
function windowClosed() {
  if (editor.mode === "locked") return true;
  if (editor.mode !== "edit" || customEditMsLeft(editor.editing) > 0) return false;
  expire();
  return true;
}

// The moment the 10 minutes run out with the editor open (or as soon as the page runs again):
// what's on screen is saved (look and personality; the name too if it's valid), the page switches
// to renaming, and "The 10 minutes are up…" shows above it. If it can't be saved, the save error
// shows instead, and the preview goes back to the saved look (that's what stays).
function expire() {
  if (editor.mode !== "edit") return;
  const error = writeEdit(true);
  if (error && error !== CUSTOM_TEXTS.deletedElsewhere) {
    const saved = customCharacterById(editor.editing.id) || editor.editing;
    editor.editing = saved;
    editor.look = { ...saved.look };
    editor.personality = saved.personality;
    stopPreview();
    showPose("initial");
  }
  lockEditor();
  if (error) showSaveError(error);
  else $("#editEnded").textContent = t("avatar.editWindowEnded");
}

// Edit mode -> locked, in place. Focus in a part that goes (an option, Randomize) moves to the
// heading, so it isn't lost.
function lockEditor() {
  const focused = document.activeElement;
  const hidden = [$("#lookSections"), $("#personalityPicker"), $("#randomizeButton")];
  const focusLost = !focused || focused === document.body || hidden.some((el) => el.contains(focused));
  editor.mode = "locked";
  clearTimeout(editor.windowTimer);
  showLockedPage();
  if (focusLost) $("#editorTitle").focus();
}

// A final character: the preview and Preview reactions stay; Randomize, the look options and the
// personality picker go; the personality shows as a badge; the note says why; Name, Save, Cancel.
function showLockedPage() {
  setTitles("avatar.titleRename", "avatar.pageTitleRename");
  $("#editNote").textContent = t("avatar.lockedNote");
  $("#editNote").hidden = false;
  $("#editCountdown").hidden = true;
  $("#randomizeButton").hidden = true;
  $("#lookSections").hidden = true;
  $("#personalityPicker").hidden = true;
  $("#personalityFixed").hidden = false;
  const group = PERSONALITY_GROUPS[editor.personality];
  const badge = $("#personalityBadge");
  badge.className = `badge badge-${group}`;
  badge.textContent = GROUPS[group].label;
}

// The heading and the page title. Their data-i18n goes, so the page's own translation pass keeps these.
function setTitles(headingKey, pageKey) {
  $("#editorTitle").removeAttribute("data-i18n");
  $("#editorTitle").textContent = t(headingKey);
  document.querySelector("title").removeAttribute("data-i18n");
  document.title = t(pageKey);
}

// ---------- start-up ----------

function init() {
  // Custom characters are off (CUSTOM_CHARACTERS_ON in custom-characters.js): back to the app.
  if (!CUSTOM_CHARACTERS_ON) {
    document.querySelector("main").hidden = true;
    location.replace("./");
    return;
  }
  const id = new URLSearchParams(location.search).get("id");
  if (id) {
    const character = customCharacterById(id);
    if (!character) {
      // Deleted meanwhile, or a broken link: back to the picker.
      location.replace("./");
      return;
    }
    editor.editing = character;
    editor.look = { ...character.look };
    editor.personality = character.personality;
    $("#nameInput").value = character.name;
    if (customEditMsLeft(character) > 0) {
      // Everything can still change, the personality too; the countdown says for how long.
      editor.mode = "edit";
      setTitles("avatar.titleEdit", "avatar.pageTitleEdit");
      buildPersonalityOptions();
      $("#personalityNote").hidden = true;
      $("#editCountdown").hidden = false;
    } else {
      editor.mode = "locked";
      showLockedPage();
    }
  } else {
    // The rule, before the first Save. No time limit while creating.
    $("#editNote").textContent = t("avatar.editWindowIntro");
    $("#editNote").hidden = false;
    buildPersonalityOptions();
  }

  if (!storageWorks()) {
    $("#storageNote").textContent = t("storage.setupNote");
    $("#storageNote").hidden = false;
  }

  // A final character's look options are never shown, so they aren't built.
  if (editor.mode !== "locked") buildLookSections();
  redraw();
  loadAvatarPngs(() => {
    for (const thumb of editor.thumbs) thumb.drawn = "";
    redraw();
  });

  $("#nameInput").addEventListener("input", onNameInput);
  $("#previewButton").addEventListener("click", startPreview);
  $("#randomizeButton").addEventListener("click", onRandomize);
  window.addEventListener("scroll", drawWaitingOnScreen, { passive: true });
  $("#editorForm").addEventListener("submit", onSave);
  $("#cancelButton").addEventListener("click", onCancel);
  // The countdown catches up (and locks, if the time ran out) as soon as the page runs again.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) tickWindow();
  });
  window.addEventListener("pageshow", tickWindow);
  window.addEventListener("focus", tickWindow);
  tickWindow();
}

init();
