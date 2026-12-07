/**
 * Status icons drawn as XPM bitmaps.
 *
 * Front (color, 12×12): a disc in three tones of one hue, lit from the top right as the BUSY design guidelines ask,
 * with a white symbol on it. Back (16 grays, 7×7): one shape per status, white for a problem, gray when all is well.
 */
import type { Level } from "./rules.ts";

export type IconKind = Level | "pending";

/** A 12-pixel disc drawn with the midpoint circle algorithm: the same in all four quadrants. */
const DISC = [
  "....####....",
  "..########..",
  ".##########.",
  ".##########.",
  "############",
  "############",
  "############",
  "############",
  ".##########.",
  ".##########.",
  "..########..",
  "....####....",
];

const GLYPHS: Record<string, readonly string[]> = {
  check: [
    "............",
    "............",
    "............",
    "............",
    "........##..",
    ".......##...",
    "..##..##....",
    "...####.....",
    "....##......",
    "............",
    "............",
    "............",
  ],
  bang: [
    "............",
    "............",
    ".....##.....",
    ".....##.....",
    ".....##.....",
    ".....##.....",
    ".....##.....",
    ".....##.....",
    "............",
    ".....##.....",
    "............",
    "............",
  ],
  cross: [
    "............",
    "............",
    "............",
    "...##..##...",
    "....####....",
    ".....##.....",
    ".....##.....",
    "....####....",
    "...##..##...",
    "............",
    "............",
    "............",
  ],
  clock: [
    "............",
    "............",
    ".....##.....",
    ".....##.....",
    ".....##.....",
    ".....#####..",
    ".....#####..",
    "............",
    "............",
    "............",
    "............",
    "............",
  ],
  question: [
    "............",
    "............",
    "....####....",
    "...##..##...",
    ".......##...",
    "......##....",
    ".....##.....",
    ".....##.....",
    "............",
    ".....##.....",
    "............",
    "............",
  ],
  dots: [
    "............",
    "............",
    "............",
    "............",
    "............",
    "..##.##.##..",
    "..##.##.##..",
    "............",
    "............",
    "............",
    "............",
    "............",
  ],
};

interface Palette {
  readonly light: string;
  readonly base: string;
  readonly dark: string;
  readonly glyph: string;
  readonly shape: keyof typeof GLYPHS;
}

const FRONT: Record<IconKind, Palette> = {
  ok: { light: "#8CF2A9", base: "#2FBF5A", dark: "#137A34", glyph: "#FFFFFF", shape: "check" },
  minor: { light: "#FFE98A", base: "#F5C518", dark: "#A87F00", glyph: "#3A2A00", shape: "bang" },
  major: { light: "#FFBA80", base: "#FF7A1A", dark: "#A84A00", glyph: "#FFFFFF", shape: "bang" },
  critical: { light: "#FF9496", base: "#E5383B", dark: "#8F1619", glyph: "#FFFFFF", shape: "cross" },
  maintenance: { light: "#A6CAFF", base: "#3D8BFF", dark: "#1A4FA8", glyph: "#FFFFFF", shape: "clock" },
  unknown: { light: "#CDD1D7", base: "#8A8F98", dark: "#50555C", glyph: "#FFFFFF", shape: "question" },
  pending: { light: "#7E838A", base: "#5A5F66", dark: "#3A3E44", glyph: "#D0D3D8", shape: "dots" },
};

/** Builds an XPM2 image: `rows` use one character per pixel, `colors` maps those characters to hex colors. */
function xpm(rows: readonly string[], colors: Record<string, string>): string {
  const keys = Object.keys(colors);
  const header = `${rows[0].length} ${rows.length} ${keys.length + 1} 1`;
  const lines = ["! XPM2", header, ". c none", ...keys.map((k) => `${k} c ${colors[k]}`), ...rows];
  return lines.join("\n");
}

const cache = new Map<string, string>();

/** The color at 40 % of its brightness: a dimmed icon stands for a status that is no longer current. */
function darken(hex: string): string {
  const n = parseInt(hex.slice(1, 7), 16);
  const part = (shift: number): string => Math.round(((n >> shift) & 0xff) * 0.4).toString(16).padStart(2, "0");
  return `#${part(16)}${part(8)}${part(0)}`;
}

/** The 12×12 front icon for a status; `dim` for a status that is no longer current. */
export function frontIcon(kind: IconKind, dim = false): string {
  const key = `f:${kind}:${dim ? 1 : 0}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const base = FRONT[kind];
  const p = dim
    ? { ...base, light: darken(base.light), base: darken(base.base), dark: darken(base.dark), glyph: darken(base.glyph) }
    : base;
  const glyph = GLYPHS[p.shape];
  const rows: string[] = [];
  for (let y = 0; y < 12; y++) {
    let row = "";
    for (let x = 0; x < 12; x++) {
      if (DISC[y][x] !== "#") row += ".";
      else if (glyph[y][x] === "#") row += "g";
      // Light from the top right: the corner towards it is lighter, the opposite one darker.
      else if (x - y >= 6) row += "l";
      else if (x - y <= -6) row += "d";
      else row += "b";
    }
    rows.push(row);
  }
  const data = xpm(rows, { l: p.light, b: p.base, d: p.dark, g: p.glyph });
  cache.set(key, data);
  return data;
}

const BACK: Record<IconKind, readonly string[]> = {
  ok: [".......", "......#", ".....#.", "#...#..", ".#.#...", "..#....", "......."],
  minor: ["..###..", ".##.##.", "###.###", "###.###", "#######", ".##.##.", "..###.."],
  major: ["..###..", ".##.##.", "###.###", "###.###", "#######", ".##.##.", "..###.."],
  critical: ["..###..", ".#####.", "##.#.##", "###.###", "##.#.##", ".#####.", "..###.."],
  maintenance: ["..###..", ".#...#.", "#..#..#", "#..##.#", "#.....#", ".#...#.", "..###.."],
  unknown: ["..###..", ".#...#.", ".....#.", "....#..", "...#...", ".......", "...#..."],
  pending: [".......", ".......", ".......", "#.#.#..", ".......", ".......", "......."],
};

/** The 7×7 back icon for a status: white when it needs attention, gray otherwise. */
export function backIcon(kind: IconKind): string {
  const key = `b:${kind}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const tone = kind === "ok" || kind === "pending" ? "#888888" : kind === "maintenance" ? "#BBBBBB" : "#FFFFFF";
  const rows = BACK[kind].map((r) => r.replace(/#/g, "w"));
  const data = xpm(rows, { w: tone });
  cache.set(key, data);
  return data;
}
