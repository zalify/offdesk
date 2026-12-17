// The Offdesk brand, drawn: Direction C2 (Off the Desk · Floating O) with
// Precision Glass Bevel specular rim.
//
//   node site/scripts/brand.mjs
//
// Every vector the repo ships is written here, from the single mark below:
// docs/media/{mark,mark-light,logo,logo-dark,favicon}.svg, their copies for
// the site and the web app, and the app icon sources in
// packages/desktop/icon/. Run scripts/app-icons.sh afterwards for every PNG,
// ICO and ICNS, and site/scripts/brand/render.mjs for the banner, the share
// card, the avatar and the DMG background.
import { writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

// Single source of truth in 160x160 coordinates (kept in sync with
// packages/app/lib/brandMark.ts and packages/app/lib/brandMark.test.ts).
const MARK_DESK_BAR =
  "M32 119H96A11 11 0 0 1 96 141H32A11 11 0 0 1 32 119Z";
const MARK_FLOATING_O =
  "M96 17A43 43 0 1 1 96 103A43 43 0 1 1 96 17ZM96 41A19 19 0 1 0 96 79A19 19 0 1 0 96 41Z";

const r = (v) => Math.round(v * 1000) / 1000;

const svg = (w, h, body, label) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" fill="none"` +
  (label ? ` role="img" aria-label="${label}"><title>${label}</title>` : ">") +
  body +
  `</svg>\n`;

/**
 * C2 Precision Glass Bevel tile in any square size.
 * - `detail: "full"` (64px+): glass gradient, O spotlight, dual rim bevel,
 *   metallic silver desk bar with specular top rim, subtle floating O drop shadow.
 * - `detail: "compact"` (16–32px): crisp dark gradient, bright specular rim,
 *   flat high-contrast foreground for zero small-size blur.
 */
function tile(
  size,
  {
    inset = 0,
    radius = 0,
    detail = "full",
    markScale = 0.725,
    round = false,
  } = {},
) {
  const id = `c2_${size}_${detail}`;
  const box = size * (1 - inset * 2);
  const o = size * inset;
  const rx = size * radius;
  const full = detail === "full";
  const rimWidth = full ? Math.max(1.5, box * (2.2 / 156)) : Math.max(1, box * (3 / 156));
  const innerInset = rimWidth + box * (1.4 / 156);
  const innerWidth = Math.max(0.75, box * (1 / 156));

  // Scale mark (160x160 coordinate space) inside box
  const mSize = box * markScale;
  const mScale = mSize / 160;
  const mOffset = o + (box - mSize) / 2;

  const defs = [
    `<linearGradient id="${id}-bg" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0%" stop-color="#27272E"/>` +
      `<stop offset="45%" stop-color="#151518"/>` +
      `<stop offset="100%" stop-color="#0B0B0D"/>` +
      `</linearGradient>`,
    full
      ? `<radialGradient id="${id}-spot" cx="62%" cy="38%" r="54%">` +
        `<stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.14"/>` +
        `<stop offset="55%" stop-color="#FFFFFF" stop-opacity="0.03"/>` +
        `<stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>` +
        `</radialGradient>`
      : "",
    radius > 0 || round
      ? `<linearGradient id="${id}-rim" x1="0.2" y1="0" x2="0.8" y2="1">` +
        `<stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.46"/>` +
        `<stop offset="28%" stop-color="#FFFFFF" stop-opacity="0.16"/>` +
        `<stop offset="72%" stop-color="#FFFFFF" stop-opacity="0.04"/>` +
        `<stop offset="100%" stop-color="#FFFFFF" stop-opacity="0.12"/>` +
        `</linearGradient>`
      : "",
    full && radius > 0
      ? `<linearGradient id="${id}-inner" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0%" stop-color="#000000" stop-opacity="0.45"/>` +
        `<stop offset="100%" stop-color="#000000" stop-opacity="0.1"/>` +
        `</linearGradient>`
      : "",
    full
      ? `<linearGradient id="${id}-bar" x1="0" y1="0" x2="1" y2="1">` +
        `<stop offset="0%" stop-color="#A8A8B4"/>` +
        `<stop offset="100%" stop-color="#767682"/>` +
        `</linearGradient>` +
        `<linearGradient id="${id}-bar-rim" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.58"/>` +
        `<stop offset="50%" stop-color="#FFFFFF" stop-opacity="0.14"/>` +
        `<stop offset="100%" stop-color="#FFFFFF" stop-opacity="0.04"/>` +
        `</linearGradient>` +
        `<filter id="${id}-sh" x="-25%" y="-25%" width="150%" height="160%">` +
        `<feDropShadow dx="-2" dy="9" stdDeviation="8" flood-color="#000000" flood-opacity="0.65"/>` +
        `</filter>`
      : "",
  ].join("");

  let ground = "";
  if (round) {
    const cx = size / 2;
    const rad = size / 2;
    ground =
      `<circle cx="${r(cx)}" cy="${r(cx)}" r="${r(rad)}" fill="url(#${id}-bg)"/>` +
      (full ? `<circle cx="${r(cx)}" cy="${r(cx)}" r="${r(rad)}" fill="url(#${id}-spot)"/>` : "") +
      `<circle cx="${r(cx)}" cy="${r(cx)}" r="${r(rad - rimWidth / 2)}" stroke="url(#${id}-rim)" stroke-width="${r(rimWidth)}"/>`;
  } else {
    ground =
      `<rect x="${r(o)}" y="${r(o)}" width="${r(box)}" height="${r(box)}"${rx ? ` rx="${r(rx)}"` : ""} fill="url(#${id}-bg)"/>` +
      (full
        ? `<rect x="${r(o)}" y="${r(o)}" width="${r(box)}" height="${r(box)}"${rx ? ` rx="${r(rx)}"` : ""} fill="url(#${id}-spot)"/>`
        : "") +
      (rx
        ? `<rect x="${r(o + rimWidth / 2)}" y="${r(o + rimWidth / 2)}" width="${r(box - rimWidth)}" height="${r(box - rimWidth)}" rx="${r(rx - rimWidth / 2)}" stroke="url(#${id}-rim)" stroke-width="${r(rimWidth)}"/>`
        : "") +
      (full && rx
        ? `<rect x="${r(o + innerInset)}" y="${r(o + innerInset)}" width="${r(box - innerInset * 2)}" height="${r(box - innerInset * 2)}" rx="${r(Math.max(1, rx - innerInset))}" stroke="url(#${id}-inner)" stroke-width="${r(innerWidth)}"/>`
        : "");
  }

  const foreground = full
    ? `<g transform="translate(${r(mOffset)} ${r(mOffset)}) scale(${r(mScale)})">` +
      `<path d="${MARK_DESK_BAR}" fill="url(#${id}-bar)"/>` +
      `<rect x="21.9" y="119.9" width="84.2" height="20.2" rx="10.1" stroke="url(#${id}-bar-rim)" stroke-width="1.8"/>` +
      `<path filter="url(#${id}-sh)" d="${MARK_FLOATING_O}" fill="#FFFFFF" fill-rule="evenodd"/>` +
      `</g>`
    : `<g transform="translate(${r(mOffset)} ${r(mOffset)}) scale(${r(mScale)})">` +
      `<path d="${MARK_DESK_BAR}" fill="#A4A4AE"/>` +
      `<path d="${MARK_FLOATING_O}" fill="#FFFFFF" fill-rule="evenodd"/>` +
      `</g>`;

  return svg(size, size, `<defs>${defs}</defs>${ground}${foreground}`, "Offdesk");
}

function lockup({ light }) {
  const id = light ? "lockup-light" : "lockup-dark";
  const textFill = light ? "#111318" : "#FAFAFA";
  const rimStroke = light ? "rgba(255,255,255,0.22)" : "url(#" + id + "-rim)";
  return svg(
    144,
    32,
    `<defs>` +
      `<linearGradient id="${id}-bg" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0%" stop-color="#27272E"/>` +
      `<stop offset="50%" stop-color="#151518"/>` +
      `<stop offset="100%" stop-color="#0B0B0D"/>` +
      `</linearGradient>` +
      `<linearGradient id="${id}-rim" x1="0.2" y1="0" x2="0.8" y2="1">` +
      `<stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.46"/>` +
      `<stop offset="30%" stop-color="#FFFFFF" stop-opacity="0.16"/>` +
      `<stop offset="100%" stop-color="#FFFFFF" stop-opacity="0.10"/>` +
      `</linearGradient>` +
      `</defs>` +
      `<g transform="translate(0 0) scale(0.2)">` +
      `<rect x="2" y="2" width="156" height="156" rx="38" fill="url(#${id}-bg)"/>` +
      `<rect x="3" y="3" width="154" height="154" rx="37" stroke="${rimStroke}" stroke-width="3"/>` +
      `<g transform="translate(22 22) scale(0.725)">` +
      `<path d="${MARK_DESK_BAR}" fill="#A4A4AE"/>` +
      `<path d="${MARK_FLOATING_O}" fill="#FFFFFF" fill-rule="evenodd"/>` +
      `</g></g>` +
      `<text x="42" y="23" fill="${textFill}" font-family="Geist, Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" font-size="21" font-weight="700" letter-spacing="-0.03em">Offdesk</text>`,
    "Offdesk",
  );
}

const write = (path, body) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), body);
};

// docs/media: standalone marks, wordmark lockups, favicon.
write(
  "docs/media/mark.svg",
  svg(
    160,
    160,
    `<path d="${MARK_DESK_BAR}" fill="#A4A4AE"/><path d="${MARK_FLOATING_O}" fill="#FFFFFF" fill-rule="evenodd"/>`,
    "Offdesk",
  ),
);
write(
  "docs/media/mark-light.svg",
  svg(
    160,
    160,
    `<path d="${MARK_DESK_BAR}" fill="#71717A"/><path d="${MARK_FLOATING_O}" fill="#111318" fill-rule="evenodd"/>`,
    "Offdesk",
  ),
);
write("docs/media/logo.svg", lockup({ light: true }));
write("docs/media/logo-dark.svg", lockup({ light: false }));
write("docs/media/favicon.svg", tile(32, { radius: 0.2375, detail: "compact", markScale: 0.76 }));

const icon = "packages/desktop/icon";
// Master full-bleed square for iOS and Android (OS masks corners).
write(`${icon}/icon.svg`, tile(1024, { radius: 0, detail: "full", markScale: 0.68 }));
// Android legacy round icon + adaptive foreground inside central safe zone.
write(`${icon}/icon-round.svg`, tile(108, { round: true, detail: "full", markScale: 0.64 }));
write(
  `${icon}/icon-foreground.svg`,
  svg(
    108,
    108,
    `<g transform="translate(23 23) scale(0.3875)">` +
      `<path d="${MARK_DESK_BAR}" fill="#A4A4AE"/>` +
      `<path d="${MARK_FLOATING_O}" fill="#FFFFFF" fill-rule="evenodd"/>` +
      `</g>`,
    "Offdesk",
  ),
);

// macOS system grid (824 of 1024 box, 184 corner radius).
const mac = { inset: 100 / 1024, radius: 184 / 1024 };
write(`${icon}/icon-macos.svg`, tile(1024, { ...mac, detail: "full", markScale: 0.725 }));
write(`${icon}/icon-macos-32.svg`, tile(32, { ...mac, detail: "compact", markScale: 0.76 }));
write(`${icon}/icon-macos-16.svg`, tile(16, { ...mac, detail: "compact", markScale: 0.8 }));

// Rounded tile for Windows, Linux, Store logos, and favicons.
write(`${icon}/icon-tile.svg`, tile(1024, { radius: 0.2375, detail: "full", markScale: 0.725 }));
write(`${icon}/icon-tile-32.svg`, tile(32, { radius: 0.2375, detail: "compact", markScale: 0.76 }));
write(`${icon}/icon-tile-16.svg`, tile(16, { radius: 0.2375, detail: "compact", markScale: 0.8 }));

// macOS menu bar template (monochrome black + alpha, tinted by OS).
write(
  `${icon}/tray.svg`,
  svg(
    22,
    22,
    `<g transform="translate(1.5 1.5) scale(0.11875)">` +
      `<path d="${MARK_DESK_BAR}" fill="#000000" fill-opacity="0.58"/>` +
      `<path d="${MARK_FLOATING_O}" fill="#000000" fill-rule="evenodd"/>` +
      `</g>`,
    "Offdesk",
  ),
);

// Windows / Linux color tray icon (rimmed dark squircle reads on light & dark bars).
write(`${icon}/tray-color.svg`, tile(32, { radius: 0.2375, detail: "compact", markScale: 0.78 }));

// Web app public brand assets (light-ground vector mark + wordmark).
write(
  "packages/app/public/brand/mark.svg",
  svg(
    160,
    160,
    `<path d="${MARK_DESK_BAR}" fill="#71717A"/><path d="${MARK_FLOATING_O}" fill="#111318" fill-rule="evenodd"/>`,
    "Offdesk",
  ),
);
write(
  "packages/app/public/brand/wordmark.svg",
  svg(
    180,
    32,
    `<g transform="translate(2 3) scale(0.1625)">` +
      `<path d="${MARK_DESK_BAR}" fill="#71717A"/>` +
      `<path d="${MARK_FLOATING_O}" fill="#111318" fill-rule="evenodd"/>` +
      `</g>` +
      `<text x="38" y="22.5" fill="#111318" font-family="Geist, Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" font-size="20" font-weight="600" letter-spacing="-0.03em">Offdesk</text>`,
    "Offdesk",
  ),
);

for (const [from, to] of [
  ["docs/media/logo.svg", "site/public/brand/logo.svg"],
  ["docs/media/logo-dark.svg", "site/public/brand/logo-dark.svg"],
  ["docs/media/mark.svg", "site/public/brand/mark.svg"],
  ["docs/media/favicon.svg", "site/public/favicon.svg"],
]) {
  mkdirSync(dirname(join(root, to)), { recursive: true });
  copyFileSync(join(root, from), join(root, to));
}
console.log("wrote Offdesk C2 brand SVGs across docs/media, packages/desktop/icon, site, and packages/app");
