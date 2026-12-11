"use strict";

// The "Colours" row in Settings (setup screen, index.html) and its bottom sheet: the 41 colour
// palettes of js/palettes.js in three groups. See "Colour palettes" in the README.
//
// The row shows the current palette (three dots: page, accent and text of the theme that's showing,
// and its name) and opens the sheet. The sheet is a <dialog>, built the first time it opens and
// filled in again on every open (so it follows the language and the theme). Each palette is a
// native radio button (one group across the three headed lists), so screen readers announce
// "radio button, checked, 5 of 41" and the arrow keys move between them. Picking one applies it at
// once (Theme.setPalette in js/theme.js, the only place it's saved) and the sheet stays open, so
// palettes can be compared; the picked one has a check mark and a tint (not colour alone). Done,
// a tap outside, Esc and Android Back close it, and focus goes back to the row.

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

function paletteCheckIcon() {
  const svg = document.createElementNS(PALETTE_SVG_NS, "svg");
  svg.setAttribute("class", "palette-check");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS(PALETTE_SVG_NS, "path");
  path.setAttribute("d", "M5 12.5l4.5 4.5L19 7.5");
  svg.append(path);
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
  const done = document.createElement("button");
  done.type = "button";
  done.className = "btn palette-sheet-done";
  done.addEventListener("click", () => dialog.close());
  titleRow.append(title, done);
  head.append(grab, titleRow);

  const groups = document.createElement("div");
  groups.className = "palette-groups";
  groups.addEventListener("change", (event) => {
    const input = event.target;
    if (input.name !== "palette") return;
    Theme.setPalette(input.value); // the row follows (ct:colourschange)
  });
  dialog.append(head, groups);

  // A tap on the dimmed page around the sheet closes it, like Esc.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => document.getElementById("paletteButton").focus());
  document.body.append(dialog);
  return dialog;
}

// One fieldset per group (its legend is the heading), one radio row per palette.
function renderPaletteSheet(dialog) {
  const current = Theme.palette();
  const theme = Theme.current();
  dialog.querySelector("#paletteSheetTitle").textContent = t("palette.label");
  dialog.querySelector(".palette-sheet-done").textContent = t("common.done");
  const groups = dialog.querySelector(".palette-groups");
  groups.replaceChildren();
  for (const group of Palettes.groups) {
    const fieldset = document.createElement("fieldset");
    fieldset.className = "palette-group";
    const legend = document.createElement("legend");
    legend.className = "palette-group-title";
    legend.textContent = t(`palette.group.${group.id}`);
    const list = document.createElement("ul");
    list.className = "palette-list";
    for (const palette of group.palettes) {
      const item = document.createElement("li");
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
      body.append(paletteDots(palette.id, theme), name, paletteCheckIcon());
      label.append(input, body);
      item.append(label);
      list.append(item);
    }
    fieldset.append(legend, list);
    groups.append(fieldset);
  }
}

function openPaletteSheet() {
  const dialog = paletteSheet();
  renderPaletteSheet(dialog);
  dialog.showModal();
  const checked = dialog.querySelector(".palette-input:checked");
  if (checked) {
    checked.focus({ preventScroll: true });
    checked.closest(".palette-option").scrollIntoView({ block: "center" });
  }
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
}
