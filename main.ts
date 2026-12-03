// The World Today — Thursday 3 December 2026.
// make.fun bounty entry: "Sum up 3 December's world news in one image".
// Draws a 1024x1024 front-page newspaper image and writes it to
// $MAKEFUN_OUTPUT_DIR/entry.png (or /output/entry.png).
// Node standard library only. No network, no npm packages, no external
// files, fonts or images. The bitmap font and the PNG encoder are
// implemented in this file. Output is fully deterministic: two runs
// produce byte-identical files.
import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";
import * as crypto from "node:crypto";

// ---------------------------------------------------------------- canvas
const W = 1024;
const H = 1024;
type RGB = [number, number, number];
const PAPER: RGB = [247, 242, 231];
const INK: RGB = [28, 26, 24];
const ACCENT: RGB = [139, 44, 44]; // calm brick red, the single accent
const MUTED: RGB = [96, 89, 78];
const FAINT: RGB = [178, 168, 152];
const FLAG_RED: RGB = [222, 41, 16];
const FLAG_YELLOW: RGB = [255, 222, 0];
const FLAG_BLUE: RGB = [36, 72, 160];
const GOLD: RGB = [176, 132, 52];

const pxBuf = new Uint8Array(W * H * 3);
for (let i = 0; i < W * H; i++) {
  pxBuf[i * 3] = PAPER[0];
  pxBuf[i * 3 + 1] = PAPER[1];
  pxBuf[i * 3 + 2] = PAPER[2];
}

function setPx(x: number, y: number, c: RGB): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  pxBuf[i] = c[0];
  pxBuf[i + 1] = c[1];
  pxBuf[i + 2] = c[2];
}

function fillRect(x: number, y: number, w: number, h: number, c: RGB): void {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(W, Math.round(x + w));
  const y1 = Math.min(H, Math.round(y + h));
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) setPx(xx, yy, c);
  }
}

function hline(x: number, y: number, w: number, c: RGB, t = 1): void {
  fillRect(x, y, w, t, c);
}
function vline(x: number, y: number, h: number, c: RGB, t = 1): void {
  fillRect(x, y, t, h, c);
}
function rectOutline(x: number, y: number, w: number, h: number, c: RGB, t = 1): void {
  hline(x, y, w, c, t);
  hline(x, y + h - t, w, c, t);
  vline(x, y, h, c, t);
  vline(x + w - t, y, h, c, t);
}

// Bresenham line.
function drawLine(x0: number, y0: number, x1: number, y1: number, c: RGB): void {
  let ax = Math.round(x0);
  let ay = Math.round(y0);
  const bx = Math.round(x1);
  const by = Math.round(y1);
  const dx = Math.abs(bx - ax);
  const dy = -Math.abs(by - ay);
  const sx = ax < bx ? 1 : -1;
  const sy = ay < by ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    setPx(ax, ay, c);
    if (ax === bx && ay === by) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      ax += sx;
    }
    if (e2 <= dx) {
      err += dx;
      ay += sy;
    }
  }
}

// Filled polygon (scanline fill). Points are [x, y] pairs.
function fillPolygon(pts: Array<[number, number]>, c: RGB): void {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of pts) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  for (let y = Math.ceil(minY); y <= Math.floor(maxY); y++) {
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[(i + 1) % pts.length];
      if (y0 === y1) continue;
      const lo = Math.min(y0, y1);
      const hi = Math.max(y0, y1);
      if (y >= lo && y < hi) xs.push(x0 + ((y - y0) * (x1 - x0)) / (y1 - y0));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let x = Math.ceil(xs[k]); x <= Math.floor(xs[k + 1]); x++) setPx(x, y, c);
    }
  }
}

function fillCircle(cx: number, cy: number, r: number, c: RGB): void {
  for (let y = -r; y <= r; y++) {
    const half = Math.floor(Math.sqrt(r * r - y * y));
    for (let x = -half; x <= half; x++) setPx(cx + x, cy + y, c);
  }
}
function circleOutline(cx: number, cy: number, r: number, c: RGB, t = 2): void {
  for (let a = 0; a < 360; a += 1) {
    const rad = (a * Math.PI) / 180;
    for (let k = 0; k < t; k++) {
      setPx(Math.round(cx + (r - k) * Math.cos(rad)), Math.round(cy + (r - k) * Math.sin(rad)), c);
    }
  }
}

// Small asterisk star (reads as a star at small sizes).
function drawStar(cx: number, cy: number, r: number, c: RGB): void {
  drawLine(cx, cy - r, cx, cy + r, c);
  drawLine(cx - r, cy, cx + r, cy, c);
  const d = Math.round(r * 0.7);
  drawLine(cx - d, cy - d, cx + d, cy + d, c);
  drawLine(cx - d, cy + d, cx + d, cy - d, c);
}

// ---------------------------------------------------------------- font
// Hand-drawn 5x7 bitmap font. '#' = ink, '.' = empty. Uppercase only;
// all copy is uppercased before drawing.
const GLYPHS: Record<string, string[]> = {
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  C: [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  G: [".###.", "#...#", "#....", "#.###", "#...#", "#...#", ".####"],
  H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  I: [".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
  J: ["..###", "...#.", "...#.", "...#.", "...#.", "#..#.", ".##.."],
  K: ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
  L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
  M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  N: ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  Q: [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  U: ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  V: ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
  W: ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"],
  X: ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
  Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
  Z: ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
  "0": [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  "2": [".###.", "#...#", "....#", "..##.", ".#...", "#....", "#####"],
  "3": ["#####", "...#.", "..#..", "...#.", "....#", "#...#", ".###."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  "5": ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  "6": ["..##.", ".#...", "#....", "####.", "#...#", "#...#", ".###."],
  "7": ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
  "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  "9": [".###.", "#...#", "#...#", ".####", "....#", "...#.", ".##.."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
  ".": [".....", ".....", ".....", ".....", ".....", ".##..", ".##.."],
  ",": [".....", ".....", ".....", ".....", ".##..", "..#..", ".#..."],
  ":": [".....", ".##..", ".##..", ".....", ".##..", ".##..", "....."],
  ";": [".....", ".##..", ".##..", ".....", ".##..", "..#..", ".#..."],
  "'": ["..#..", "..#..", ".#...", ".....", ".....", ".....", "....."],
  "!": ["..#..", "..#..", "..#..", "..#..", "..#..", ".....", "..#.."],
  "?": [".###.", "#...#", "....#", "...#.", "..#..", ".....", "..#.."],
  "-": [".....", ".....", ".....", ".###.", ".....", ".....", "....."],
  "(": ["...#.", "..#..", ".#...", ".#...", ".#...", "..#..", "...#."],
  ")": [".#...", "..#..", "...#.", "...#.", "...#.", "..#..", ".#..."],
  "%": ["##...", "#.#..", "...#.", "..#..", ".#...", "..#.#", "...##"],
  $: ["..#..", ".####", "#.#..", ".###.", "..#.#", "####.", "..#.."],
  "/": ["....#", "...#.", "...#.", "..#..", ".#...", ".#...", "#...."],
  "&": [".##..", "#..#.", "#.#..", ".#...", "#.#.#", "#..#.", ".##.#"],
  "+": [".....", "..#..", "..#..", "#####", "..#..", "..#..", "....."],
  "=": [".....", ".....", "#####", ".....", "#####", ".....", "....."],
  '"': [".#.#.", ".#.#.", ".....", ".....", ".....", ".....", "....."],
  "*": [".....", "..#..", "#.#.#", ".###.", "#.#.#", "..#..", "....."],
};

function glyph(ch: string): string[] {
  return GLYPHS[ch] ?? GLYPHS["?"];
}

// Advance of one character at a scale (5 px glyph + 1 px gap).
function charAdvance(scale: number): number {
  return 6 * scale;
}
function textWidth(text: string, scale: number): number {
  if (text.length === 0) return 0;
  return text.length * charAdvance(scale) - scale;
}

function drawText(x: number, y: number, text: string, scale: number, c: RGB): number {
  let cx = Math.round(x);
  const cy = Math.round(y);
  for (const ch of text) {
    const g = glyph(ch);
    for (let r = 0; r < 7; r++) {
      const row = g[r];
      for (let col = 0; col < 5; col++) {
        if (row[col] === "#") fillRect(cx + col * scale, cy + r * scale, scale, scale, c);
      }
    }
    cx += charAdvance(scale);
  }
  return cx - scale - Math.round(x); // width actually drawn
}

function drawTextCentered(cx: number, y: number, text: string, scale: number, c: RGB): void {
  drawText(cx - textWidth(text, scale) / 2, y, text, scale, c);
}

// Greedy word wrap. Returns lines that fit maxWidth px.
function wrapText(text: string, maxWidth: number, scale: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const trial = cur === "" ? w : cur + " " + w;
    if (textWidth(trial, scale) <= maxWidth || cur === "") {
      cur = trial;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur !== "") lines.push(cur);
  return lines;
}

function drawBlock(
  x: number,
  y: number,
  text: string,
  maxWidth: number,
  scale: number,
  c: RGB,
  lineHeight: number,
): number {
  const lines = wrapText(text, maxWidth, scale);
  for (let i = 0; i < lines.length; i++) {
    drawText(x, y + i * lineHeight, lines[i], scale, c);
  }
  return lines.length;
}

// ---------------------------------------------------------------- icons
// Every icon is drawn inside a (x, y, w, h) box with plain shapes.

function iconCoin(x: number, y: number, w: number, h: number): void {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const r = Math.min(w, h) / 2 - 2;
  fillCircle(cx, cy, r, GOLD);
  circleOutline(cx, cy, r, INK, 2);
  circleOutline(cx, cy, r - 5, INK, 1);
  drawText(cx - textWidth("$", 2) / 2, cy - 7, "$", 2, INK);
}

function iconParliament(x: number, y: number, w: number, h: number): void {
  const baseY = y + h - 6;
  // Pediment.
  fillPolygon(
    [
      [x + 2, y + 14],
      [x + w / 2, y + 2],
      [x + w - 2, y + 14],
    ],
    ACCENT,
  );
  // Columns.
  const colW = 5;
  const n = 4;
  const span = w - 8;
  for (let i = 0; i < n; i++) {
    const cx = x + 4 + (i * (span - colW)) / (n - 1);
    fillRect(cx, y + 16, colW, baseY - (y + 16), INK);
  }
  // Base + steps.
  fillRect(x + 2, baseY, w - 4, 3, INK);
  fillRect(x, baseY + 3, w, 3, MUTED);
}

function iconBarrel(x: number, y: number, w: number, h: number): void {
  const bx = x + 6;
  const bw = w - 12;
  const by = y + 4;
  const bh = h - 8;
  fillRect(bx, by, bw, bh, INK);
  fillRect(bx + 2, by + 2, bw - 4, bh - 4, PAPER);
  fillRect(bx, by + Math.round(bh * 0.28), bw, 3, INK);
  fillRect(bx, by + Math.round(bh * 0.68), bw, 3, INK);
  drawText(bx + (bw - textWidth("OIL", 2)) / 2, by + Math.round(bh * 0.42), "OIL", 2, ACCENT);
}

function iconBoat(x: number, y: number, w: number, h: number): void {
  const midY = y + Math.round(h * 0.55);
  // Sail.
  fillPolygon(
    [
      [x + w / 2, y + 4],
      [x + w / 2, midY - 4],
      [x + w - 6, midY - 4],
    ],
    ACCENT,
  );
  // Mast.
  vline(x + w / 2, y + 4, midY - y - 8, INK, 2);
  // Hull.
  fillPolygon(
    [
      [x + 4, midY],
      [x + w - 4, midY],
      [x + w - 10, midY + 12],
      [x + 10, midY + 12],
    ],
    INK,
  );
  // Waves.
  drawLine(x + 2, y + h - 6, x + Math.round(w * 0.35), y + h - 6, MUTED);
  drawLine(x + Math.round(w * 0.45), y + h - 6, x + w - 2, y + h - 6, MUTED);
  drawLine(x + 8, y + h - 2, x + Math.round(w * 0.5), y + h - 2, MUTED);
}

function iconBuildingCrack(x: number, y: number, w: number, h: number): void {
  const bx = x + 8;
  const bw = w - 16;
  const by = y + 4;
  const bh = h - 8;
  fillRect(bx, by, bw, bh, PAPER);
  rectOutline(bx, by, bw, bh, INK, 2);
  // Windows.
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      fillRect(bx + 6 + c * 10, by + 6 + r * 10, 5, 5, MUTED);
    }
  }
  // Crack (accent zigzag from roof to base).
  const cx0 = bx + Math.round(bw * 0.55);
  drawLine(cx0, by, cx0 - 5, by + 10, ACCENT);
  drawLine(cx0 - 5, by + 10, cx0 + 4, by + 20, ACCENT);
  drawLine(cx0 + 4, by + 20, cx0 - 4, by + 30, ACCENT);
  drawLine(cx0 - 4, by + 30, cx0 + 2, by + bh, ACCENT);
}

function iconScales(x: number, y: number, w: number, h: number): void {
  const cx = x + w / 2;
  const topY = y + 4;
  const beamY = y + 10;
  const panY = y + h - 10;
  vline(cx, topY, panY - topY, INK, 2);
  hline(x + 6, beamY, w - 12, INK, 2);
  // Left pan.
  drawLine(x + 6, beamY, x + 12, panY - 8, INK);
  drawLine(x + 6, beamY, x + 2, panY - 8, INK);
  fillPolygon(
    [
      [x + 1, panY - 8],
      [x + 13, panY - 8],
      [x + 7, panY],
    ],
    ACCENT,
  );
  // Right pan.
  drawLine(x + w - 6, beamY, x + w - 12, panY - 8, INK);
  drawLine(x + w - 6, beamY, x + w - 2, panY - 8, INK);
  fillPolygon(
    [
      [x + w - 13, panY - 8],
      [x + w - 1, panY - 8],
      [x + w - 7, panY],
    ],
    ACCENT,
  );
  fillCircle(cx, topY, 3, ACCENT);
}

// Small flags for the lead story.
function flagChina(x: number, y: number, w: number, h: number): void {
  fillRect(x, y, w, h, FLAG_RED);
  rectOutline(x, y, w, h, INK, 1);
  drawStar(x + 14, y + 13, 7, FLAG_YELLOW);
  drawStar(x + 30, y + 7, 3, FLAG_YELLOW);
  drawStar(x + 38, y + 13, 3, FLAG_YELLOW);
  drawStar(x + 38, y + 22, 3, FLAG_YELLOW);
  drawStar(x + 30, y + 27, 3, FLAG_YELLOW);
}
function flagNorthKorea(x: number, y: number, w: number, h: number): void {
  const band = Math.round(h * 0.14);
  fillRect(x, y, w, band, FLAG_BLUE);
  fillRect(x, y + band, w, 3, PAPER);
  fillRect(x, y + band + 3, w, h - 2 * band - 6, FLAG_RED);
  fillRect(x, y + h - band - 3, w, 3, PAPER);
  fillRect(x, y + h - band, w, band, FLAG_BLUE);
  rectOutline(x, y, w, h, INK, 1);
  fillCircle(x + Math.round(w * 0.32), y + h / 2, 9, PAPER);
  drawStar(x + Math.round(w * 0.32), y + h / 2, 6, FLAG_RED);
}

// ---------------------------------------------------------------- layout
const MX = 36; // content margin
const CW = W - 2 * MX; // content width = 952

function drawPage(): void {
  // Double outer border.
  rectOutline(14, 14, W - 28, H - 28, INK, 2);
  rectOutline(20, 20, W - 40, H - 40, INK, 1);

  // ---- masthead ----
  drawTextCentered(W / 2, 40, "THE WORLD TODAY", 6, INK);
  hline(MX, 100, CW, INK, 1);
  drawText(MX, 110, "VOL. 1 - NO. 337", 2, MUTED);
  drawTextCentered(W / 2, 110, "THURSDAY 3 DECEMBER 2026", 2, INK);
  const price = "PRICE: FREE";
  drawText(W - MX - textWidth(price, 2), 110, price, 2, MUTED);
  hline(MX, 134, CW, INK, 3);
  hline(MX, 140, CW, INK, 1);

  // ---- lead story ----
  let y = 156;
  drawText(MX, y, "LEAD STORY", 2, ACCENT);
  const beijing = "BEIJING";
  drawText(W - MX - textWidth(beijing, 2), y, beijing, 2, MUTED);
  y += 22;
  const headlineLines = wrapText(
    "KIM JONG UN ARRIVES IN BEIJING FOR FIRST STATE VISIT IN 15 YEARS",
    CW,
    3,
  );
  for (const line of headlineLines) {
    drawText(MX, y, line, 3, INK);
    y += 27;
  }
  y += 6;
  const leadBody =
    "NORTH KOREAN LEADER KIM JONG UN ARRIVED IN BEIJING ON THURSDAY FOR HIS FIRST " +
    "STATE VISIT TO CHINA IN FIFTEEN YEARS. PRESIDENT XI JINPING WELCOMED HIM AND " +
    "PLEDGED TO DEEPEN ECONOMIC AND DIPLOMATIC TIES BETWEEN THE TWO COUNTRIES.";
  const bodyW = 660;
  const bodyLines = drawBlock(MX, y, leadBody, bodyW, 2, INK, 17);
  // Flags side by side at the right of the lead body (one row, so the
  // lead stays short and the ticker + footer still fit on the page).
  const flagW = 132;
  const flagH = 76;
  const flagGap = 10;
  const flagsW = 2 * flagW + flagGap;
  const flagX = W - MX - flagsW;
  const flagY = y;
  flagChina(flagX, flagY, flagW, flagH);
  flagNorthKorea(flagX + flagW + flagGap, flagY, flagW, flagH);
  drawTextCentered(flagX + flagsW / 2, flagY + flagH + 8, "CHINA - N. KOREA", 2, MUTED);
  y += Math.max(bodyLines * 17, flagH + 8 + 14);
  y += 10;
  hline(MX, y, CW, INK, 1);
  y += 10;
  drawTextCentered(
    W / 2,
    y,
    "XI PLEDGED DEEPER ECONOMIC AND DIPLOMATIC TIES - THE FIRST SUCH VISIT SINCE 2011.",
    2,
    ACCENT,
  );
  y += 16;
  hline(MX, y + 8, CW, INK, 3);
  hline(MX, y + 13, CW, INK, 1);

  // ---- grid of six small stories ----
  const gridY = y + 26;
  const cols = 3;
  const rows = 2;
  const gap = 12;
  const panelW = Math.floor((CW - gap * (cols - 1)) / cols);
  const panelH = 196;
  const panels: Array<{
    kicker: string;
    headline: string;
    body: string;
    icon: (x: number, y: number, w: number, h: number) => void;
  }> = [
    {
      kicker: "OBITUARY",
      headline: "BUFFETT DIES AT 96",
      body: "THE BERKSHIRE HATHAWAY LEGEND, 96. TRIBUTES POUR IN FROM FINANCE LEADERS WORLDWIDE.",
      icon: iconCoin,
    },
    {
      kicker: "INDIA",
      headline: "LOK SABHA PASSES DELIMITATION BILL",
      body: "PARLIAMENT GROWS FROM 790 TO 850 SEATS, WITH A 33% WOMEN'S QUOTA. PASSED WITH 363 VOTES.",
      icon: iconParliament,
    },
    {
      kicker: "ENERGY",
      headline: "BRENT ABOVE $96 A BARREL",
      body: "CRUDE CLIMBS AMID FEARS OF SHIPPING DISRUPTION IN THE STRAIT OF HORMUZ.",
      icon: iconBarrel,
    },
    {
      kicker: "MIGRATION",
      headline: "50 MIGRANTS DIE OFF MAURITANIA",
      body: "BOAT CAPSIZES OFF THE COAST. DOZENS MORE ARE MISSING.",
      icon: iconBoat,
    },
    {
      kicker: "UKRAINE",
      headline: "KYIV STRIKE HITS UK ENVOY'S HOME",
      body: "RUSSIAN MISSILE AND DRONE STRIKES DAMAGE THE BRITISH AMBASSADOR'S RESIDENCE.",
      icon: iconBuildingCrack,
    },
    {
      kicker: "LEBANON",
      headline: "UN: SIGNS OF WAR CRIMES IN LEBANON",
      body: "UN INVESTIGATORS FIND REASONABLE GROUNDS ISRAEL MAY HAVE COMMITTED WAR CRIMES.",
      icon: iconScales,
    },
  ];

  for (let i = 0; i < panels.length; i++) {
    const p = panels[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const px = MX + col * (panelW + gap);
    const py = gridY + row * (panelH + gap);
    rectOutline(px, py, panelW, panelH, FAINT, 1);
    const ix = px + 12;
    const iy = py + 10;
    const iw = 48;
    const ih = 44;
    p.icon(ix, iy, iw, ih);
    drawText(ix + iw + 10, iy + 6, p.kicker, 2, ACCENT);
    hline(ix + iw + 10, iy + 24, panelW - (iw + 10) - 24, FAINT, 1);
    const hx = px + 12;
    let hy = py + 64;
    const hl = wrapText(p.headline, panelW - 24, 2);
    for (const line of hl) {
      drawText(hx, hy, line, 2, INK);
      hy += 17;
    }
    hy += 4;
    drawBlock(hx, hy, p.body, panelW - 24, 2, MUTED, 17);
  }

  // ---- ticker ----
  let ty = gridY + rows * panelH + (rows - 1) * gap + 18;
  hline(MX, ty, CW, INK, 3);
  ty += 12;
  drawText(MX, ty, "ALSO TODAY", 2, ACCENT);
  ty += 22;
  const tickerItems = [
    "STORM THREATENS SOUTHERN CALIFORNIA WITH LIFE-THREATENING FLASH FLOODS",
    "TRUMP SEEKS $1.5 TRILLION MILITARY BUDGET",
    "US HOUSE VOTES TO FORCE RELEASE OF MORE EPSTEIN FILES",
    "GERMANY PLANS EUR 6.7 BILLION SPACE DEFENCE PACKAGE",
    "OXFORD WORD OF THE YEAR: 'SLOPGANDA'",
    "MICHAEL CAINE DIES AT 93",
    "INTERNATIONAL DAY OF PERSONS WITH DISABILITIES",
  ];
  const tickerText = tickerItems.join("   *   ");
  const tLines = drawBlock(MX, ty, tickerText, CW, 2, INK, 17);
  ty += tLines * 17 + 10;
  hline(MX, ty, CW, INK, 1);
  ty += 10;

  // ---- footer ----
  drawTextCentered(
    W / 2,
    ty,
    "SOURCES: REUTERS - AP - BBC - AL JAZEERA - THE GUARDIAN",
    2,
    MUTED,
  );
  ty += 17;
  drawTextCentered(W / 2, ty, "PAGE 1 OF 1 - THURSDAY 3 DECEMBER 2026", 2, MUTED);
}

// ---------------------------------------------------------------- PNG
const CRC_TABLE: number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0; // filter: none
    raw.set(pxBuf.subarray(y * W * 3, (y + 1) * W * 3), y * (1 + W * 3) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------- main
function main(): void {
  drawPage();
  const png = encodePng();
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, "entry.png");
  fs.writeFileSync(outPath, png);
  const sha = crypto.createHash("sha256").update(png).digest("hex");
  console.log(`wrote ${outPath} (${png.length} bytes, sha256 ${sha})`);
}

main();
