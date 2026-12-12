// Builds the Roman design's SVG files in public/img/roman/: the marble backgrounds and the gold
// ornaments. Run it with Node (no packages needed) from the repository's root folder:
//
//   node tools/make-roman-svgs.mjs
//
// It overwrites the files, so run it after changing a shape or a colour here, and commit the files
// it writes. The geometry comes from the approved mock-ups. See "Design system" in the README.
//
// Two kinds of file:
//   - marble-light.svg, marble-dark.svg: real pictures with their colours baked in (the marble vein
//     token of each theme). css/style.css shows them as the fixed background layer.
//   - every ornament: a stencil (a "mask"). The shapes are drawn in black; only their shape and
//     opacity count. css/style.css paints them with a colour token (gold or accent) through
//     mask-image, so one file works in both themes. An ornament in two colours is split into a
//     "-gold" and an "-accent" file that are laid on top of each other.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "img", "roman");

// The marble veins of each theme (css/style.css: --vein-light, --vein-dark).
const VEIN = { light: "#6f6a66", dark: "#ffffff" };

// Stencil colour: any opaque colour works, black keeps the files readable.
const INK = "#000";

const f1 = (n) => n.toFixed(1);
const svg = (w, h, body, extra = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"${extra}>${body}</svg>\n`;
const svgBox = (viewBox, w, h, body, extra = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${viewBox}"${extra}>${body}</svg>\n`;

// One laurel leaf: an ellipse along the given angle.
const leaf = (x, y, rot, len, op = 1) =>
  `<ellipse cx="${f1(x)}" cy="${f1(y)}" rx="${len}" ry="${f1(len * 0.38)}" transform="rotate(${rot.toFixed(0)} ${f1(x)} ${f1(y)})" fill="${INK}"${op < 1 ? ` fill-opacity="${op}"` : ""}/>`;

// A fixed-seed random number generator, so the marble is the same on every run.
function rng(seed) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

// ---------- 1. marble ----------

function marble(dark) {
  const R = rng(4242);
  let v = "";
  for (let k = 0; k < 9; k++) {
    let x = R() * 460 - 40;
    let y = R() * 1290;
    let a = 0.5 + R() * 0.5;
    const w = 0.5 + R() * 1.1;
    let p = `M${x.toFixed(0)} ${y.toFixed(0)}`;
    for (let j = 0; j < 40; j++) {
      a += (R() - 0.5) * 0.5;
      x += Math.cos(a) * 14;
      y += Math.sin(a) * 14;
      p += ` L${f1(x)} ${f1(y)}`;
      if (R() < 0.08) {
        let bx = x;
        let by = y;
        let ba = a + (R() - 0.5) * 1.6;
        let bp = `M${f1(bx)} ${f1(by)}`;
        for (let q = 0; q < 8; q++) {
          ba += (R() - 0.5) * 0.6;
          bx += Math.cos(ba) * 10;
          by += Math.sin(ba) * 10;
          bp += ` L${f1(bx)} ${f1(by)}`;
        }
        v += `<path d="${bp}" stroke-width="${(w * 0.5).toFixed(2)}"/>`;
      }
    }
    v += `<path d="${p}" stroke-width="${w.toFixed(2)}"/>`;
  }
  // The cloudy texture (feTurbulence) and the veins. preserveAspectRatio="xMidYMid slice": the
  // picture always covers the layer it's shown on. vector-effect keeps the veins thin when the
  // picture is shown larger (wide screens).
  return svg(
    390,
    1290,
    `<filter id="c" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".008" numOctaves="4" seed="21"/><feColorMatrix values="0 0 0 0 ${dark ? 1 : 0.44} 0 0 0 0 ${dark ? 1 : 0.42} 0 0 0 0 ${dark ? 1 : 0.4} 0 0 1.2 0 -.5"/></filter><filter id="b"><feGaussianBlur stdDeviation=".6"/></filter><rect width="390" height="1290" filter="url(#c)" opacity="${dark ? 0.07 : 0.12}"/><g fill="none" stroke="${dark ? VEIN.dark : VEIN.light}" stroke-opacity="${dark ? 0.28 : 0.32}" stroke-linecap="round" stroke-linejoin="round" filter="url(#b)">${v.replaceAll("<path ", '<path vector-effect="non-scaling-stroke" ')}</g>`,
    ' preserveAspectRatio="xMidYMid slice"'
  );
}

// ---------- 2. egg-and-dart frieze (one 18px tile, repeated sideways) ----------

function friezeTile() {
  const x = 0;
  return svg(
    18,
    24,
    `<path d="M0 2H18M0 21.5H18" stroke="${INK}" stroke-width="1.2"/>` +
      `<path d="M${x + 9} 4c5 0 6.5 4 6.5 8c0 4-2 7-6.5 7c-4.5 0-6.5-3-6.5-7c0-4 1.5-8 6.5-8z" fill="none" stroke="${INK}"/>` +
      `<path d="M${x + 9} 7c3 0 3.8 2.5 3.8 5c0 2.5-1.3 4.3-3.8 4.3c-2.5 0-3.8-1.8-3.8-4.3c0-2.5.8-5 3.8-5z" fill="${INK}" fill-opacity=".35"/>` +
      `<path d="M0 5l1.6 7-1.6 7z" fill="${INK}"/><path d="M18 5l-1.6 7 1.6 7z" fill="${INK}"/>`
  );
}

// ---------- 3. temple front: pediment and entablature, rosette, column pieces ----------

// Stretched sideways to the header's width (preserveAspectRatio="none"); the lines keep their width.
function pediment() {
  const ns = ' vector-effect="non-scaling-stroke"';
  return svgBox(
    "0 0 390 86",
    390,
    86,
    `<g fill="none" stroke="${INK}" stroke-width="1.2"><path d="M18 60L195 10 372 60Z"${ns}/><path d="M44 55L195 18 346 55" stroke-opacity=".6"${ns}/><path d="M12 60H378M12 66H378M16 76H374M16 84H374"${ns}/></g>`,
    ' preserveAspectRatio="none"'
  );
}

function rosette() {
  return svgBox("186 31 18 18", 18, 18, `<circle cx="195" cy="40" r="7" fill="none" stroke="${INK}"/><circle cx="195" cy="40" r="2.2" fill="${INK}"/>`);
}

const columnCapital = () =>
  svgBox(
    "-17 83 34 20",
    34,
    20,
    `<g fill="none" stroke="${INK}"><path d="M-15 96h30M-13 99h26"/><path d="M-14 92q0-8 6-8 3 0 3 3M14 92q0-8-6-8-3 0-3 3"/><path d="M-9 92q3-7 9-7t9 7"/><path d="M-10 99V103M-5 99V103M0 99V103M5 99V103M10 99V103" stroke-width=".9"/></g>`
  );
// Stretched to the column's height (preserveAspectRatio="none"): only vertical lines, so they
// keep their width.
const columnShaft = () =>
  svgBox("-17 0 34 10", 34, 10, `<path d="M-10 0V10M-5 0V10M0 0V10M5 0V10M10 0V10" fill="none" stroke="${INK}" stroke-width=".9"/>`, ' preserveAspectRatio="none"');
const columnBase = () =>
  svgBox("-17 246 34 14", 34, 14, `<g fill="none" stroke="${INK}"><path d="M-10 246V250M-5 246V250M0 246V250M5 246V250M10 246V250" stroke-width=".9"/><path d="M-13 250h26M-15 254h30M-17 259h34"/></g>`);

// ---------- 4. laurel sprig pair (gold part, accent dot) ----------

function sprig(len = 64, n = 7) {
  let l = "";
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const x = 8 + t * len;
    const y = 14 - Math.sin(t * 3.1) * 9;
    l += leaf(x, y - 4, -35, 5) + leaf(x + 3, y + 4, 30, 5);
  }
  return `<path d="M4 16C30 2 60 4 ${len + 20} 14" fill="none" stroke="${INK}"/>${l}`;
}

const laurelGold = () =>
  svg(200, 28, `<g>${sprig()}</g><g transform="translate(200 0) scale(-1 1)">${sprig()}</g><circle cx="100" cy="16" r="3" fill="none" stroke="${INK}"/>`);
const laurelAccent = () => svg(200, 28, `<circle cx="100" cy="16" r="3" fill="${INK}"/>`);
// The two sprigs without the dot (inside the streak medallions).
const laurelSmall = () => svg(200, 28, `<g>${sprig()}</g><g transform="translate(200 0) scale(-1 1)">${sprig()}</g>`);

// ---------- 5. laurel wreath (gold part, accent ribbon) ----------

function wreathGold() {
  const side = (a0, a1, s) => {
    let o = "";
    for (let i = 0; i < 9; i++) {
      const a = ((a0 + ((a1 - a0) * i) / 8) * Math.PI) / 180;
      const x = Math.cos(a) * 32;
      const y = Math.sin(a) * 32;
      o += leaf(x, y, a * 57.3 + (s > 0 ? -60 : 60), 6.5);
    }
    return o;
  };
  return svgBox(
    "-45 -45 90 90",
    90,
    90,
    `<path d="M-8 31A32 32 0 0 1-26-19M8 31A32 32 0 0 0 26-19" fill="none" stroke="${INK}" stroke-width="1.1"/>${side(105, 228, -1)}${side(75, -48, 1)}`
  );
}
const wreathAccent = () =>
  svgBox(
    "-45 -45 90 90",
    90,
    90,
    `<path d="M-9 33Q0 26 9 33M-4 31l-6 10M4 31l6 10" stroke="${INK}" stroke-width="2" fill="none" stroke-linecap="round"/><circle r="3.2" fill="${INK}"/>`
  );

// ---------- 6. Greek key (meander): one 24x14 tile, repeated sideways ----------

const meander = () => svg(24, 14, `<path d="M0 13H4V1H16V9H8V5H12M16 9V13H24" fill="none" stroke="${INK}" stroke-width="1.2"/>`);

// ---------- 7. session festoon (gold part, accent ribbons and rosette centres) ----------

function festoonGold() {
  const swag = (x0, x1, dip) => {
    let o = "";
    const cx = (x0 + x1) / 2;
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      const x = (1 - t) ** 2 * x0 + 2 * (1 - t) * t * cx + t * t * x1;
      const y = 14 + 4 * (1 - t) * t * dip;
      const dx = 2 * (1 - t) * (cx - x0) + 2 * t * (x1 - cx);
      const dy = 2 * dip * (1 - 2 * t) * 2;
      const a = Math.atan2(dy, dx) * 57.3;
      const w = Math.sin(t * Math.PI);
      o += leaf(x, y - 3 * w, a - 35, 5 + 3 * w, 0.95) + leaf(x, y + 3 * w, a + 35, 5 + 3 * w, 0.75);
    }
    return o;
  };
  const ros = (x) =>
    `<g transform="translate(${x} 14)">${[0, 60, 120, 180, 240, 300].map((a) => leaf(Math.cos(a / 57.3) * 4, Math.sin(a / 57.3) * 4, a, 4.5)).join("")}</g>`;
  return svg(360, 64, `${swag(16, 180, 24)}${swag(180, 344, 24)}${ros(16)}${ros(180)}${ros(344)}`);
}

function festoonAccent() {
  const rib = (x) =>
    `<path d="M${x} 18c-4 8 4 14 0 22-3 6 2 10 0 16" fill="none" stroke="${INK}" stroke-width="1.6"/><path d="M${x + 3} 18c4 7-3 13 1 20" fill="none" stroke="${INK}" stroke-width="1.2" stroke-opacity=".7"/>`;
  const dot = (x) => `<circle cx="${x}" cy="14" r="2.6" fill="${INK}"/>`;
  return svg(360, 64, `${rib(16)}${rib(344)}${dot(16)}${dot(180)}${dot(344)}`);
}

// ---------- 8. session bottom corners ----------

// The mock-up's corner is drawn for the top left; the session's two are its mirror images at the
// bottom (flip = the transform that turns it).
const corner = (flip) =>
  svg(
    70,
    70,
    `<g transform="${flip}"><g fill="none" stroke="${INK}" stroke-width="1.1"><path d="M4 66V30C4 14 14 4 30 4H66"/><path d="M10 66V34C10 20 20 10 34 10H66" stroke-opacity=".55"/><path d="M15 22a7 7 0 1 1 7 7 4 4 0 1 1-3-5"/></g>${leaf(40, 10, -10, 7, 0.9)}${leaf(10, 40, -80, 7, 0.9)}${leaf(50, 8, -170, 5, 0.7)}${leaf(8, 50, 100, 5, 0.7)}</g>`
  );

// ---------- write ----------

const files = {
  "marble-light.svg": marble(false),
  "marble-dark.svg": marble(true),
  "frieze.svg": friezeTile(),
  "pediment.svg": pediment(),
  "rosette.svg": rosette(),
  "column-capital.svg": columnCapital(),
  "column-shaft.svg": columnShaft(),
  "column-base.svg": columnBase(),
  "laurel-gold.svg": laurelGold(),
  "laurel-accent.svg": laurelAccent(),
  "laurel-small.svg": laurelSmall(),
  "wreath-gold.svg": wreathGold(),
  "wreath-accent.svg": wreathAccent(),
  "meander.svg": meander(),
  "festoon-gold.svg": festoonGold(),
  "festoon-accent.svg": festoonAccent(),
  "corner-left.svg": corner("translate(0 70) scale(1 -1)"),
  "corner-right.svg": corner("translate(70 70) scale(-1 -1)"),
};

mkdirSync(OUT, { recursive: true });
for (const [name, content] of Object.entries(files)) {
  writeFileSync(join(OUT, name), content);
  console.log(`${name}  ${content.length} bytes`);
}
