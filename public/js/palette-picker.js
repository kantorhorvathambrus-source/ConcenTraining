"use strict";

// The "Colours" row in Settings (setup screen, index.html) and its bottom sheet: the 41 colour
// palettes of js/palettes.js in one flat list. See "Colour palettes" in the README.
//
// The row shows the current palette (three dots: page, accent and text of the theme that's showing,
// and its name) and opens the sheet. The sheet is a <dialog>, built the first time it opens and
// filled in again on every open (so it follows the language and the theme) and whenever the theme
// changes while it's open. It covers only the bottom part of the screen and doesn't dim the page,
// so the app above recolours in front of the user's eyes on every tap. Each palette is a tile: a
// small picture of the app in that palette (page, title, card and Start button) with the name under
// it. The tiles are native radio buttons, so screen readers announce "radio button, checked, 5 of
// 41" and the arrow keys move between them. Picking one applies it at once (Theme.setPalette in
// js/theme.js, the only place it's saved) and the sheet stays open, so palettes can be compared;
// the picked one has an outline in the text colour, a check mark and a bold name (not colour
// alone). Done, a tap on the page above the sheet, Esc and Android Back close it, and focus goes
// back to the row. Focus starts on the title; the focus ring shows only for the keyboard.

const PALETTE_SVG_NS = "http://www.w3.org/2000/svg";

// The palette's name in the current language (palette.name.<id>), English if the text is missing.
function paletteName(palette) {
  const key = `palette.name.${palette.id}`;
  const text = t(key);
  return text && text !== key ? text : palette.name;
}

// Three dots in an <svg>: the page, the accent and the text colour of the palette in this theme.
// The colours are fill attributes (not style attributes, which the CSP forbids); the outline comes
// from the stylesheet, so a dot in the sheet's own colour still shows.
function fillPaletteDots(svg, id, theme) {
  const { bg, accent, text } = Palettes.colors(id, theme);
  svg.replaceChildren();
  [bg, accent, text].forEach((color, i) => {
    const dot = document.createElementNS(PALETTE_SVG_NS, "circle");
    dot.setAttribute("cx", String(8 + i * 18));
    dot.setAttribute("cy", "8");
    dot.setAttribute("r", "7");
    dot.setAttribute("fill", color);
    svg.append(dot);
  });
}

function paletteDots(id, theme) {
  const svg = document.createElementNS(PALETTE_SVG_NS, "svg");
  svg.setAttribute("class", "palette-dots");
  svg.setAttribute("viewBox", "0 0 52 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  fillPaletteDots(svg, id, theme);
  return svg;
}

// One palette as a small picture of the app in this theme: the page colour as the background, a
// short bar in the text colour (a title), a rectangle in the card colour (a card) and a bar in the
// accent colour (the Start button), and, in the corner, the check mark of the picked one (shown by
// the stylesheet). Like the dots, the colours are fill and stroke attributes (style attributes are
// forbidden by the CSP); the border and the rounded corners come from the stylesheet. A card in the
// page's own colour (light Poppy: white on white) gets a hairline, so it still shows.
function paletteTile(id, theme) {
  const { bg, surface, accent, text } = Palettes.colors(id, theme);
  const svg = document.createElementNS(PALETTE_SVG_NS, "svg");
  svg.setAttribute("class", "palette-tile");
  svg.setAttribute("viewBox", "0 0 64 56");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const rect = (x, y, width, height, fill) => {
    const node = document.createElementNS(PALETTE_SVG_NS, "rect");
    node.setAttribute("x", String(x));
    node.setAttribute("y", String(y));
    node.setAttribute("width", String(width));
    node.setAttribute("height", String(height));
    node.setAttribute("rx", "2");
    node.setAttribute("fill", fill);
    svg.append(node);
    return node;
  };
  const page = rect(0, 0, 64, 56, bg);
  page.setAttribute("rx", "0");
  rect(8, 8, 28, 5, text); // the title
  const card = rect(8, 19, 48, 20, surface);
  if (surface === bg) {
    card.setAttribute("stroke", Palettes.derived(id, theme).line);
    card.setAttribute("stroke-width", "1");
  }
  rect(8, 44, 48, 6, accent); // the Start button
  const check = document.createElementNS(PALETTE_SVG_NS, "path");
  check.setAttribute("class", "palette-tile-check");
  check.setAttribute("d", "M49.5 10.5l3 3 6-7");
  check.setAttribute("fill", "none");
  check.setAttribute("stroke", text);
  check.setAttribute("stroke-width", "2");
  check.setAttribute("stroke-linecap", "round");
  check.setAttribute("stroke-linejoin", "round");
  svg.append(check);
  return svg;
}

// The row in Settings: the current palette's dots and name.
function updatePaletteButton() {
  const button = document.getElementById("paletteButton");
  if (!button || button.hidden) return;
  const id = Theme.palette();
  fillPaletteDots(document.getElementById("paletteButtonDots"), id, Theme.current());
  document.getElementById("paletteButtonName").textContent = paletteName(Palettes.byId.get(id));
}

function paletteSheet() {
  let dialog = document.getElementById("paletteSheet");
  if (dialog) return dialog;
  dialog = document.createElement("dialog");
  dialog.id = "paletteSheet";
  dialog.className = "language-sheet palette-sheet";
  dialog.setAttribute("aria-labelledby", "paletteSheetTitle");

  // The top stays in place while the list scrolls under it, so Done is always there.
  const head = document.createElement("div");
  head.className = "palette-sheet-head";
  const grab = document.createElement("div");
  grab.className = "sheet-grab";
  grab.setAttribute("aria-hidden", "true");
  const titleRow = document.createElement("div");
  titleRow.className = "palette-sheet-title-row";
  const title = document.createElement("h2");
  title.id = "paletteSheetTitle";
  title.tabIndex = -1; // focus lands here when the sheet opens (see openPaletteSheet)
  const done = document.createElement("button");
  done.type = "button";
  done.className = "btn primary palette-sheet-done"; // the accent colour: it previews it too
  done.addEventListener("click", () => dialog.close());
  titleRow.append(title, done);
  head.append(grab, titleRow);

  // One radio group (the tiles are its direct children), named by the sheet's title.
  const list = document.createElement("div");
  list.className = "palette-grid";
  list.setAttribute("role", "radiogroup");
  list.setAttribute("aria-labelledby", "paletteSheetTitle");
  list.addEventListener("change", (event) => {
    const input = event.target;
    if (input.name !== "palette") return;
    Theme.setPalette(input.value); // the row follows (ct:colourschange)
  });
  dialog.append(head, list);

  // A tap on the page above the sheet (its backdrop, see the stylesheet) closes it, like Esc.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => document.getElementById("paletteButton").focus());
  document.body.append(dialog);
  return dialog;
}

// One tile per palette, in the order of js/palettes.js (the theme they were drawn for is on the
// dialog as data-theme).
function renderPaletteSheet(dialog) {
  const current = Theme.palette();
  const theme = Theme.current();
  dialog.querySelector("#paletteSheetTitle").textContent = t("palette.label");
  dialog.querySelector(".palette-sheet-done").textContent = t("common.done");
  const list = dialog.querySelector(".palette-grid");
  list.replaceChildren();
  dialog.dataset.theme = theme;
  for (const palette of Palettes.list) {
    const label = document.createElement("label");
    label.className = "palette-option";
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "palette";
    input.value = palette.id;
    input.className = "palette-input";
    input.checked = palette.id === current;
    const body = document.createElement("span");
    body.className = "palette-option-body";
    const name = document.createElement("span");
    name.className = "palette-name";
    name.textContent = paletteName(palette);
    body.append(paletteTile(palette.id, theme), name);
    label.append(input, body);
    list.append(label);
  }
}

// The picked tile in the middle of the visible part of the sheet. The sheet itself is what
// scrolls (not scrollIntoView, which would also scroll the page behind it, now in plain sight).
function scrollPickedIntoView(dialog) {
  const picked = dialog.querySelector(".palette-input:checked");
  if (!picked) return;
  const option = picked.closest(".palette-option").getBoundingClientRect();
  const sheet = dialog.getBoundingClientRect();
  const headHeight = dialog.querySelector(".palette-sheet-head").offsetHeight;
  const visible = dialog.clientHeight - headHeight;
  dialog.scrollTop += option.top - sheet.top - headHeight - (visible - option.height) / 2;
}

function openPaletteSheet() {
  const dialog = paletteSheet();
  renderPaletteSheet(dialog);
  dialog.showModal();
  // Focus goes to the title, not to the picked tile: the browser would show the keyboard focus ring
  // on a tile focused by the script, next to its picked outline, even after a tap. A keyboard user
  // presses Tab to reach the tiles (Done first, then the picked one) and the arrow keys from there.
  dialog.querySelector("#paletteSheetTitle").focus({ preventScroll: true });
  scrollPickedIntoView(dialog);
}

// The theme changed with the sheet open (the phone's setting): the tiles show the new theme.
function redrawOpenPaletteSheet() {
  const dialog = document.getElementById("paletteSheet");
  if (!dialog || !dialog.open) return;
  // A tap on a tile also fires ct:colourschange; the tiles only need drawing again for another
  // theme, or for a palette picked somewhere else (another tab).
  const picked = dialog.querySelector(".palette-input:checked");
  if (dialog.dataset.theme === Theme.current() && picked && picked.value === Theme.palette()) return;
  const scrolled = dialog.scrollTop;
  // The focused tile is rebuilt: a keyboard user keeps focus on it (and its ring); after a tap, focus
  // goes to the title, so no ring shows.
  const active = document.activeElement;
  const onTile = active && active.classList.contains("palette-input");
  const focused = onTile ? active.value : null;
  const byKeyboard = onTile && active.matches(":focus-visible");
  renderPaletteSheet(dialog);
  dialog.scrollTop = scrolled;
  const input = byKeyboard ? dialog.querySelector(`.palette-input[value="${CSS.escape(focused)}"]`) : null;
  (input || dialog.querySelector("#paletteSheetTitle")).focus({ preventScroll: true });
}

function initPalettePicker() {
  const button = document.getElementById("paletteButton");
  if (!button || typeof Theme === "undefined" || !Theme.palettesOn()) return; // the row stays hidden
  button.hidden = false;
  button.addEventListener("click", openPaletteSheet);
  updatePaletteButton();
  // The name in the new language; the dots and name after the theme switch (it's on the same
  // screen), the phone's setting or a pick in another tab changed the colours (js/theme.js).
  document.addEventListener("ct:languagechange", updatePaletteButton);
  document.addEventListener("ct:colourschange", updatePaletteButton);
  document.addEventListener("ct:colourschange", redrawOpenPaletteSheet);
}
