"use strict";

// Ideas: suggested lengths for common study tasks (setup screen, step 2; see "Ideas" in the
// README). A small "Ideas" button on step 2's title row opens a bottom sheet. Tapping an idea sets
// it in step 2 (app.js: applyIdea); its arrow opens a short reason and a "Start session" button,
// which sets the idea and then runs the normal Start (onStartClick in app.js).
//
// The lengths are starting points, not rules: research gives no exact "ideal minutes" per subject,
// so the texts never call them recommended or scientific.
//
// Nothing is stored: the idea goes into step 2 like a tap on a chip or a change in the plan
// builder, and is saved in ct_prefs_v1 the same way (minutes, usePlan, plan). No new key, nothing
// in sessions, the history or the export.
//
// One <dialog>, built the first time it opens. Its content is built again on every open, so it
// follows the language, every row starts collapsed, and plan ideas are left out while plans are
// off (PLANS_ON). It uses the duration sheet's bottom-sheet styles (js/duration-sheet.js).

// The switch. true: the Ideas button shows in step 2 (production included). false: no button and
// no sheet; nothing else changes.
const IDEAS_ENABLED = true;

// The groups, in order. Heading: ideas.group.<id>.
const IDEA_GROUPS = ["start", "memory", "reading", "writing", "exam"];

// The ideas, in order. kind "single": minutes (one block). kind "plan": rows as in the plan builder
// (minutes, count, breakMinutes; breakPicked is worked out in ideaRows). Texts: ideas.<id>.name
// and ideas.<id>.reason (at most 10 words in English). Changing an idea is one edit here.
const IDEAS = [
  { id: "hardStart", group: "start", kind: "single", minutes: 10 },
  { id: "homework", group: "start", kind: "plan", rows: [{ minutes: 20, count: 3, breakMinutes: 5 }] },
  { id: "vocab", group: "memory", kind: "single", minutes: 15 },
  { id: "facts", group: "memory", kind: "single", minutes: 25 },
  { id: "reading", group: "reading", kind: "single", minutes: 35 },
  { id: "problems", group: "reading", kind: "single", minutes: 45 },
  { id: "essay", group: "writing", kind: "plan", rows: [{ minutes: 45, count: 2, breakMinutes: 15 }] },
  { id: "project", group: "writing", kind: "plan", rows: [{ minutes: 60, count: 2, breakMinutes: 20 }] },
  { id: "revision", group: "exam", kind: "plan", rows: [{ minutes: 25, count: 4, breakMinutes: 5 }] },
  { id: "practiceTest", group: "exam", kind: "single", minutes: 90 },
  { id: "oral", group: "exam", kind: "single", minutes: 15 },
];

const IDEA_CHEVRON_PATHS = ["M7 10l5 5 5-5"];

const ideasState = {
  dialog: null,
  els: null,
  options: null, // { trigger, onPick(idea), onStart(idea) }, set by initIdeas
};

// A plan idea's rows for the plan builder: a break that differs from the default for its length
// counts as picked by hand, so changing the length later doesn't reset it (as in the builder).
function ideaRows(idea) {
  return idea.rows.map((row) => ({
    minutes: row.minutes,
    count: row.count,
    breakMinutes: row.breakMinutes,
    breakPicked: row.breakMinutes !== defaultBreak(row.minutes),
  }));
}

function ideaName(idea) {
  return t(`ideas.${idea.id}.name`);
}

// "15 min", "2 × 45 min".
function ideaLengthText(idea) {
  if (idea.kind === "single") return t("duration.chip", { minutes: idea.minutes });
  const row = idea.rows[0];
  return t("ideas.planLength", { count: row.count, length: t("duration.chip", { minutes: row.minutes }) });
}

// The ideas shown in this page: plan ideas only while plans are on.
function shownIdeas() {
  return IDEAS.filter((idea) => idea.kind !== "plan" || PLANS_ON);
}

function ideasSheet() {
  const state = ideasState;
  if (state.dialog) return state.dialog;

  const dialog = document.createElement("dialog");
  dialog.id = "ideasSheet";
  dialog.className = "duration-sheet ideas-sheet"; // the duration sheet's bottom-sheet styles
  dialog.setAttribute("aria-labelledby", "ideasSheetTitle");
  dialog.setAttribute("aria-describedby", "ideasSheetIntro");

  // The content has the padding, so a click whose target is the dialog itself is on the backdrop.
  const body = document.createElement("div");
  body.className = "duration-sheet-body";
  const grab = document.createElement("div");
  grab.className = "sheet-grab";
  grab.setAttribute("aria-hidden", "true");
  const head = document.createElement("div");
  head.className = "duration-sheet-head";
  const title = document.createElement("h2");
  title.id = "ideasSheetTitle";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "icon-btn duration-sheet-close";
  close.textContent = "×";
  head.append(title, close);
  const intro = document.createElement("p");
  intro.id = "ideasSheetIntro";
  intro.className = "ideas-intro muted";
  const groups = document.createElement("div");
  groups.className = "ideas-groups";
  body.append(grab, head, intro, groups);
  dialog.append(body);
  document.body.append(dialog);

  state.dialog = dialog;
  state.els = { title, close, intro, groups };

  // A tap on the dimmed page around the sheet closes it, only when the press started there too.
  let pressedOutside = false;
  dialog.addEventListener("pointerdown", (event) => {
    pressedOutside = event.target === dialog;
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog && pressedOutside) dialog.close();
    pressedOutside = false;
  });
  close.addEventListener("click", () => dialog.close());
  // Closing in any way (a pick, ×, Esc, Android Back, a tap outside) puts focus back on the button.
  dialog.addEventListener("close", () => {
    const trigger = state.options && state.options.trigger;
    if (trigger && trigger.isConnected && !trigger.hidden) trigger.focus();
  });
  return dialog;
}

// One idea: the main button (name and length; tap = set it), the arrow (opens the panel) and the
// panel (the break for plan ideas, the reason, Start session).
function buildIdeaItem(idea) {
  const state = ideasState;
  const name = ideaName(idea);
  const li = document.createElement("li");
  li.className = "idea";

  const row = document.createElement("div");
  row.className = "idea-row";
  const main = document.createElement("button");
  main.type = "button";
  main.className = "idea-main";
  const nameEl = document.createElement("span");
  nameEl.className = "idea-name";
  nameEl.id = `ideaName-${idea.id}`;
  nameEl.textContent = name;
  const length = document.createElement("span");
  length.className = "idea-length";
  length.textContent = ideaLengthText(idea);
  main.append(nameEl, length);

  const more = document.createElement("button");
  more.type = "button";
  more.className = "idea-more";
  more.setAttribute("aria-expanded", "false");
  more.setAttribute("aria-controls", `ideaPanel-${idea.id}`);
  more.setAttribute("aria-label", t("ideas.more", { name }));
  more.append(svgIcon("idea-chevron", IDEA_CHEVRON_PATHS));
  row.append(main, more);

  const panel = document.createElement("div");
  panel.className = "idea-panel";
  panel.id = `ideaPanel-${idea.id}`;
  panel.hidden = true;
  if (idea.kind === "plan") {
    const breakLine = document.createElement("p");
    breakLine.className = "idea-break muted";
    breakLine.textContent = t("ideas.breakLine", { minutes: idea.rows[0].breakMinutes });
    panel.append(breakLine);
  }
  const reason = document.createElement("p");
  reason.className = "idea-reason";
  reason.textContent = t(`ideas.${idea.id}.reason`);
  const start = document.createElement("button");
  start.type = "button";
  start.className = "btn primary idea-start";
  start.id = `ideaStart-${idea.id}`;
  start.textContent = t("setup.start");
  start.setAttribute("aria-labelledby", `${start.id} ${nameEl.id}`); // "Start session Essay or report"
  panel.append(reason, start);

  li.append(row, panel);

  main.addEventListener("click", () => {
    state.dialog.close(); // its close handler puts focus back on the Ideas button
    state.options.onPick(idea);
  });
  more.addEventListener("click", () => toggleIdeaPanel(more, panel));
  start.addEventListener("click", () => {
    state.dialog.close();
    state.options.onStart(idea);
  });
  return li;
}

// Opens this idea's panel and closes any other one (one at a time), or closes it again.
function toggleIdeaPanel(button, panel) {
  const open = button.getAttribute("aria-expanded") !== "true";
  for (const other of ideasState.els.groups.querySelectorAll('.idea-more[aria-expanded="true"]')) {
    other.setAttribute("aria-expanded", "false");
    document.getElementById(other.getAttribute("aria-controls")).hidden = true;
  }
  button.setAttribute("aria-expanded", String(open));
  panel.hidden = !open;
  if (open) keepIdeaInView(panel.closest(".idea"));
}

// The opened idea (its row and panel) is scrolled into view inside the sheet. If it's taller than
// the sheet (a landscape phone with large text), its bottom wins, so Start session is visible.
function keepIdeaInView(item) {
  const dialog = ideasState.dialog;
  const sheet = dialog.getBoundingClientRect();
  const box = item.getBoundingClientRect();
  if (box.bottom > sheet.bottom || box.height > sheet.height) dialog.scrollTop += box.bottom - sheet.bottom;
  else if (box.top < sheet.top) dialog.scrollTop -= sheet.top - box.top;
}

// Fills the sheet in the current language (every row collapsed) and opens it.
function openIdeasSheet() {
  const state = ideasState;
  const dialog = ideasSheet();
  const { title, close, intro, groups } = state.els;
  title.textContent = t("ideas.title");
  close.setAttribute("aria-label", t("durationSheet.close"));
  intro.textContent = t("ideas.intro");

  groups.textContent = "";
  const ideas = shownIdeas();
  for (const group of IDEA_GROUPS) {
    const inGroup = ideas.filter((idea) => idea.group === group);
    if (!inGroup.length) continue; // a group with no ideas left has no heading either
    const section = document.createElement("section");
    section.className = "ideas-group";
    const heading = document.createElement("h3");
    heading.className = "ideas-group-title";
    heading.id = `ideasGroup-${group}`;
    heading.textContent = t(`ideas.group.${group}`);
    section.setAttribute("aria-labelledby", heading.id);
    const list = document.createElement("ul");
    list.className = "ideas-list";
    for (const idea of inGroup) list.append(buildIdeaItem(idea));
    section.append(heading, list);
    groups.append(section);
  }

  dialog.showModal();
  dialog.scrollTop = 0;
  const first = groups.querySelector(".idea-main");
  if (first) first.focus();
}

// options: { button: the Ideas button, onPick(idea): set the idea in step 2, onStart(idea): set it
// and start }. While the switch is off the button stays hidden and nothing is built.
function initIdeas(options) {
  if (!IDEAS_ENABLED || !options.button) return;
  ideasState.options = { trigger: options.button, onPick: options.onPick, onStart: options.onStart };
  options.button.hidden = false;
  options.button.addEventListener("click", openIdeasSheet);
}
