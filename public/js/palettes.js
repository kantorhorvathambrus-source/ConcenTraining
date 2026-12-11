"use strict";

// Colour palettes: the 41 colour schemes the user can pick in Settings (js/palette-picker.js).
// Loaded in <head> of every page as an ordinary (blocking) script file, right before js/theme.js,
// which applies the saved palette before the first paint. See "Colour palettes" in the README.
//
// Only colours change. Every palette has a light and a dark version, so the light/dark switch
// works with each of them. A palette gives five colours per theme:
//   bg       the page
//   surface  cards, panels, dialogs, fields
//   control  secondary buttons, chips, inputs, segmented controls, quiet panels
//   accent   the main action and what's picked: Start, a picked chip, rings, links, focus, the
//            one-colour charts (the "When it goes easiest" map)
//   text     the main text
// Every other colour token of css/style.css is worked out from these five by paletteTokens(), the
// same way for every palette.
//
// Espresso (the default) is today's hand-tuned look: its five colours are exactly the ones in
// css/style.css, and paletteTokens() returns nothing for it, so the stylesheet applies unchanged
// (its muted text, link amber and ease map were tuned by hand and differ a little from what the
// formulas would give).
//
// Not affected by any palette (they carry meaning or are artwork): character art, the logo and
// favicon, the mood-weather sun, bolt and rain, the personality colours, the five distraction
// levels, the danger and success colours and the "Brain fact" blue.

// The switch for the whole feature. false: no "Colours" row in Settings, and every page shows
// Espresso whatever is saved (the saved choice is kept for when it's switched on again).
const PALETTES_ENABLED = true;

const PALETTE_DEFAULT = "espresso";

// [bg, surface, control, accent, text] per theme. Never change these values without running the
// contrast check again (see "Colour palettes" in the README). The names are English; the other
// languages have them as palette.name.<id> in js/i18n/<code>.js.
const PALETTE_GROUPS = [
  {
    id: "classic",
    name: "Classic",
    palettes: [
      { id: "espresso", name: "Espresso", light: ["#f5ede0", "#fffaf2", "#eadfce", "#b4541a", "#2b2118"], dark: ["#12172b", "#1b2240", "#283158", "#ffb454", "#f3e9d8"] },
      { id: "sage", name: "Sage", light: ["#eef1ea", "#fbfcf8", "#dfe5d6", "#3f6b4f", "#1f2a22"], dark: ["#141a16", "#1d2520", "#2a352d", "#9fd4ae", "#e9efe7"] },
      { id: "ink", name: "Ink", light: ["#f3f4f7", "#ffffff", "#e3e6ee", "#2d4bd8", "#151a2d"], dark: ["#0f1220", "#181c30", "#252a44", "#8ea2ff", "#eceefa"] },
      { id: "paper", name: "Paper", light: ["#ffffff", "#ffffff", "#f1f1ef", "#c8371e", "#111111"], dark: ["#141414", "#1c1c1c", "#2a2a2a", "#ff6a4d", "#f2f2f2"] },
      { id: "riso", name: "Riso", light: ["#f6f1e7", "#fffaf0", "#f3dce6", "#ff48b0", "#1b2d6b"], dark: ["#14183a", "#1d2250", "#2b2f63", "#ff6cc0", "#f4ecff"] },
      { id: "tomato", name: "Tomato", light: ["#fff4d6", "#ffffff", "#ffe3a3", "#ff5a36", "#1a1a1a"], dark: ["#1d1a14", "#29241b", "#3a3224", "#ff7a59", "#fff4d6"] },
      { id: "mono", name: "Black & white", light: ["#f4f4f2", "#ffffff", "#e6e6e3", "#1a1a1a", "#1a1a1a"], dark: ["#111111", "#1b1b1b", "#2a2a2a", "#f2f2f2", "#f2f2f2"] },
      { id: "grafit", name: "Graphite & blue pencil", light: ["#eef0f2", "#fbfcfd", "#dde1e6", "#2f5fa8", "#22262b"], dark: ["#14171b", "#1c2127", "#29303a", "#8fb6ee", "#e8ecf1"] },
      { id: "fuzet", name: "Notebook page", light: ["#f7f4ea", "#fffdf5", "#e9e4d2", "#2b49b8", "#232323"], dark: ["#17181c", "#212329", "#2f323b", "#8ea3f2", "#ecebe4"] },
      { id: "teal", name: "Sea green", light: ["#e9f3f2", "#f8fcfb", "#d3e6e4", "#0d7377", "#14292a"], dark: ["#0f1b1c", "#172829", "#223a3c", "#5fd1d0", "#e4f2f1"] },
      { id: "levendula", name: "Lavender", light: ["#f1eef8", "#fcfbff", "#e2dcf1", "#6a4fc1", "#241d3a"], dark: ["#17132a", "#201a38", "#2f2750", "#b7a4ff", "#eeeafc"] },
      { id: "barack", name: "Peach", light: ["#fdf0e6", "#fffaf5", "#f8dcc7", "#c4531a", "#35211a"], dark: ["#1f1511", "#2a1d17", "#3d2b22", "#ff9a63", "#fbe9dc"] },
      { id: "menta", name: "Mint", light: ["#eaf6ef", "#f9fdfb", "#d2ebdd", "#187a50", "#15281f"], dark: ["#0e1a14", "#15251d", "#203629", "#6fdca7", "#e3f3ea"] },
      { id: "malna", name: "Raspberry", light: ["#faeef1", "#fffafb", "#f3d8df", "#c2284f", "#2e1a20"], dark: ["#1e1216", "#2a1a20", "#3d252d", "#ff7a9b", "#fbe6ec"] },
      { id: "mustar", name: "Mustard", light: ["#f8f1d9", "#fffbea", "#eee0aa", "#8f6200", "#2d2610"], dark: ["#1c1808", "#272110", "#3a3219", "#f2c94c", "#f7efcf"] },
      { id: "kobalt", name: "Cobalt & lemon", light: ["#eef2fb", "#fbfcff", "#d9e1f5", "#1f3fbf", "#101a3d"], dark: ["#0c1230", "#141b42", "#212b5c", "#ffd84a", "#eef1fb"] },
      { id: "homok", name: "Sand", light: ["#f3ece1", "#fcf8f1", "#e6dac6", "#8a6a3d", "#2a231a"], dark: ["#1a1610", "#241e16", "#352c20", "#d9b77c", "#f3ebdc"] },
      { id: "szilva", name: "Plum", light: ["#f3ecf1", "#fdf9fc", "#e5d6e1", "#7a2f6b", "#2a1826"], dark: ["#1c1019", "#281623", "#3b2234", "#e59ad6", "#f6e8f3"] },
      { id: "erdo", name: "Forest", light: ["#e8eee6", "#f7faf5", "#d1dccd", "#2f5d34", "#17241a"], dark: ["#0f1711", "#17231a", "#233426", "#8fcf96", "#e4eee2"] },
      { id: "korall", name: "Coral & navy", light: ["#fff1ee", "#fffaf8", "#fbd9d2", "#d9442b", "#14263f"], dark: ["#0e1a2e", "#162640", "#223859", "#ff8a73", "#f6ece9"] },
      { id: "szurke", name: "Grey & one colour", light: ["#efefef", "#fafafa", "#dedede", "#d42a18", "#222222"], dark: ["#161616", "#202020", "#2d2d2d", "#ff5a47", "#ececec"] },
      { id: "lila_ceruza", name: "Coloured pencil", light: ["#fff8e7", "#fffdf6", "#f6e8c2", "#cc3560", "#2a2540"], dark: ["#191630", "#221e3e", "#312c58", "#ffa6bd", "#f6f1ff"] },
    ],
  },
  {
    id: "clean",
    name: "Clean",
    palettes: [
      { id: "svajci", name: "Swiss red", light: ["#f5f5f3", "#ffffff", "#e8e8e5", "#e3001b", "#0d0d0d"], dark: ["#0d0d0d", "#181818", "#262626", "#ff3b47", "#f5f5f3"] },
      { id: "keszulek", name: "Device grey", light: ["#e6e4de", "#f3f2ee", "#d6d3cb", "#ff6a13", "#232220"], dark: ["#1d1c1a", "#282725", "#363431", "#ff8a3d", "#ecebe6"] },
      { id: "peron", name: "Platform yellow", light: ["#f3f4f1", "#ffffff", "#e3e6e2", "#ffc20e", "#14202b"], dark: ["#121a22", "#1b2631", "#273543", "#ffc20e", "#f1f3f5"] },
      { id: "urlap", name: "Form blue", light: ["#f6f8fb", "#ffffff", "#e3ebf5", "#1d4e89", "#0f2038"], dark: ["#0e1726", "#16223a", "#22314f", "#8db6ea", "#e8eef7"] },
      { id: "manila", name: "Index card & stamp", light: ["#efe8d8", "#f8f3e6", "#e4dac0", "#a3262a", "#2a2620"], dark: ["#1e1b16", "#29251e", "#39332a", "#e8777a", "#efe8d8"] },
      { id: "kiemelo", name: "Highlighter", light: ["#fbfbf9", "#ffffff", "#efefea", "#f5e14a", "#161616"], dark: ["#161616", "#202020", "#2e2e2e", "#f5e14a", "#f2f2ef"] },
      { id: "patika", name: "Pharmacy green", light: ["#f6faf7", "#ffffff", "#e3efe7", "#00843d", "#10241a"], dark: ["#0e1a13", "#15261c", "#203628", "#4fd18b", "#e5f2ea"] },
      { id: "turista", name: "Trail marker", light: ["#f2f3ee", "#fcfcf9", "#e2e5dc", "#0b57b0", "#1d2620"], dark: ["#141a17", "#1c2420", "#29342e", "#7fb2f0", "#e9eee9"] },
      { id: "tervrajz", name: "Pencil & correction red", light: ["#f4f5f6", "#ffffff", "#e5e8eb", "#b8322a", "#1f2933"], dark: ["#131a22", "#1b242f", "#28333f", "#ff7a6e", "#e6ebf0"] },
      { id: "ujrapapir", name: "Recycled paper", light: ["#dedad0", "#ebe8e0", "#cfcabd", "#1f4e3d", "#26241f"], dark: ["#1c1c19", "#262622", "#34342e", "#8cc7a9", "#e6e2d7"] },
      { id: "beszallo", name: "Boarding pass", light: ["#eceef2", "#ffffff", "#e1e5ec", "#e07b00", "#1b1f27"], dark: ["#12151c", "#1b2029", "#272d39", "#ffa53d", "#eceef2"] },
      { id: "rizspapir", name: "Rice paper & burgundy", light: ["#f4f2ee", "#fbfaf7", "#e8e4dd", "#7f1d2d", "#3a3631"], dark: ["#1a1817", "#242120", "#33302d", "#e8a0aa", "#ece7df"] },
    ],
  },
  {
    id: "atmospheric",
    name: "Atmospheric",
    palettes: [
      { id: "konyvtar", name: "Banker's lamp", light: ["#eef1ea", "#f9faf6", "#dde3d6", "#1f5a43", "#1b241f"], dark: ["#0f1a15", "#16241d", "#213329", "#e2d3a4", "#ece8da"] },
      { id: "halokocsi", name: "Mahogany", light: ["#f5ece8", "#fbf6f3", "#ead9d2", "#6e2230", "#241417"], dark: ["#1e1012", "#2a1719", "#3a2125", "#e9c3ae", "#f3e4dc"] },
      { id: "fjord", name: "Morning mist", light: ["#eceff3", "#f8f9fb", "#dde2ea", "#3e6a86", "#1c2430"], dark: ["#12161d", "#1a2029", "#262e3a", "#a9c7dc", "#e7ebf1"] },
      { id: "kokert", name: "Stone garden", light: ["#ecebe6", "#f6f5f1", "#dcdad2", "#4d6b3c", "#2a2b26"], dark: ["#171815", "#20221e", "#2d302a", "#a9c59a", "#e6e6df"] },
      { id: "sotetkamra", name: "Darkroom", light: ["#ecebe8", "#ffffff", "#dcdad5", "#c4161c", "#161515"], dark: ["#120607", "#1d0a0c", "#2c1013", "#ff3b30", "#f2d6d3"] },
      { id: "muterem", name: "Afternoon studio", light: ["#f7f5f0", "#ffffff", "#e9e6de", "#1f4fa3", "#1a2333"], dark: ["#101624", "#182033", "#243049", "#8fb0ec", "#eef0f4"] },
      { id: "kunyho", name: "Wool & pine", light: ["#e9ebe4", "#f4f5f0", "#d6dacd", "#2f5d6b", "#22271f"], dark: ["#151a17", "#1e241f", "#2b332c", "#8fc0c9", "#e5e9df"] },
    ],
  },
];

const Palettes = (() => {
  const byId = new Map();
  for (const group of PALETTE_GROUPS) {
    for (const palette of group.palettes) byId.set(palette.id, palette);
  }

  // A known id, or the default.
  const clean = (id) => (typeof id === "string" && byId.has(id) ? id : PALETTE_DEFAULT);

  // ---------- colour maths (sRGB, WCAG 2 contrast) ----------

  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const toHex = (channels) => "#" + channels.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

  // a moved the given share (0–1) of the way toward b: mix(text, bg, 0.38) = text mixed 38% toward bg.
  function mix(a, b, share) {
    const from = rgb(a);
    const to = rgb(b);
    return toHex(from.map((v, i) => v + (to[i] - v) * share));
  }

  function luminance(hex) {
    const [r, g, b] = rgb(hex).map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function contrast(a, b) {
    const la = luminance(a);
    const lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  // Of the given colours, the one that stands out most on the background.
  const bestOn = (background, choices) =>
    choices.reduce((best, choice) => (contrast(choice, background) > contrast(best, background) ? choice : best));

  // ---------- the derived colours ----------

  const MUTED_SHARE = 0.38; // muted text: the text colour moved 38% toward the page…
  const MUTED_MIN_CONTRAST = 4.5; // …or less, until it reaches 4.5:1 on the page
  const LINE_SHARE = 0.8; // lines and borders: the text colour moved 80% toward the page
  const LINK_MIN_CONTRAST = 3; // below this on the page, the accent isn't used as text
  const ON_ACCENT_CHOICES = ["#ffffff", "#1a1a1a"];

  // The muted text colour and how far it was moved toward the page (0.38 unless it had to be less).
  function mutedText(text, bg) {
    let share = MUTED_SHARE;
    let muted = mix(text, bg, share);
    while (share > 0 && contrast(muted, bg) < MUTED_MIN_CONTRAST) {
      share = Math.max(0, Math.round((share - 0.01) * 100) / 100);
      muted = mix(text, bg, share);
    }
    return { muted, share };
  }

  // The ease map's five fills, from hardest (1) to easiest (5): one hue, stronger = easier. Level 3
  // is the accent; 1-2 fade toward the page, 4-5 move toward the text colour (darker in the light
  // theme, brighter in the dark one). When the accent is about the text colour (Black & white), 4-5
  // would look like 3, so all five go from the page to the accent instead.
  function easeFills(accent, text, bg) {
    if (contrast(accent, text) < 2) return [0.85, 0.66, 0.46, 0.24, 0].map((share) => mix(accent, bg, share));
    return [mix(accent, bg, 0.7), mix(accent, bg, 0.4), accent, mix(accent, text, 0.35), mix(accent, text, 0.65)];
  }

  // The check mark of a picked option as an image (css/style.css: --img-check-on-*), in one colour.
  const checkImage = (color) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3E%3Cpath d='M5 10.5 L8.5 14 L15 6.5' fill='none' stroke='%23${color.slice(1)}' stroke-width='2.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`;

  // The five colours of a palette in a theme, by role.
  function colors(id, theme) {
    const [bg, surface, control, accent, text] = byId.get(clean(id))[theme === "dark" ? "dark" : "light"];
    return { bg, surface, control, accent, text };
  }

  // The colours shown for a palette: its five, the derived ones the README and the contrast check
  // talk about, and how far muted text was moved toward the page.
  function derived(id, theme) {
    const { bg, surface, control, accent, text } = colors(id, theme);
    const { muted, share } = mutedText(text, bg);
    const onAccent = bestOn(accent, ON_ACCENT_CHOICES);
    const accentText = contrast(accent, bg) >= LINK_MIN_CONTRAST ? accent : text;
    return { bg, surface, control, accent, text, muted, mutedShare: share, line: mix(text, bg, LINE_SHARE), onAccent, accentText };
  }

  // Every CSS custom property a palette sets on <html> (property → value). Empty for Espresso: the
  // stylesheet's own values are its colours. What isn't set here keeps the stylesheet's value
  // (the dark theme's overlay and shadow colours, which are near black anyway).
  function tokens(id, theme) {
    if (clean(id) === PALETTE_DEFAULT) return {};
    const dark = theme === "dark";
    const c = derived(id, theme);
    const ease = easeFills(c.accent, c.text, c.bg);
    const out = {
      "--color-bg": c.bg,
      "--color-surface": c.surface,
      "--color-surface-sunken": c.control,
      "--color-text": c.text,
      "--color-text-muted": c.muted,
      "--color-divider": c.line,
      "--color-field-border": c.muted, // a field's edge: 3:1 on the card (muted text is 4.5:1)
      "--color-accent": c.accent,
      "--color-accent-hover": mix(c.accent, c.text, 0.15),
      "--color-on-accent": c.onAccent,
      "--color-accent-text": c.accentText, // links, labels, the active tab's text
      "--color-accent-soft": mix(c.accent, c.surface, 0.88), // the tint of what's picked
      "--color-focus": c.accentText,
      "--color-control": c.control,
      "--color-control-hover": mix(c.control, c.text, 0.08),
      "--color-track": c.control,
      "--color-lamp": c.accent, // the dark theme's glow behind the character and around the timer
      "--color-paused": mix(c.text, c.bg, 0.6),
      "--img-check-on-accent": checkImage(c.onAccent),
      "--img-check-on-text": checkImage(c.bg),
    };
    ease.forEach((fill, i) => {
      out[`--color-ease-${i + 1}`] = fill;
      out[`--color-ease-on-${i + 1}`] = bestOn(fill, [c.text, c.bg]); // the hour inside a square
    });
    if (!dark) {
      // The light theme tints its shadows and dims the page behind a dialog with the text colour.
      out["--color-shadow"] = c.text;
      out["--color-overlay"] = `color-mix(in srgb, ${c.text} 50%, transparent)`;
      out["--color-overlay-soft"] = `color-mix(in srgb, ${c.text} 28%, transparent)`;
      out["--shadow-dialog"] = `0 20px 50px color-mix(in srgb, ${c.text} 30%, transparent)`;
    }
    return out;
  }

  // Every property any palette may set, so going back to Espresso can remove them all.
  const TOKEN_NAMES = Object.keys(tokens("sage", "light"));

  return { groups: PALETTE_GROUPS, byId, clean, colors, derived, tokens, TOKEN_NAMES, contrast, mix };
})();
