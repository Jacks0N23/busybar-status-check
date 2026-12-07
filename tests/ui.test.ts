/**
 * Checks what src/ui.ts draws for old readings and long-running problems: the elements' texts and colors, without a
 * BUSY Bar.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Service } from "../src/services.ts";
import { ago, frame, isOld, type State, type Watch } from "../src/ui.ts";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = Date.parse("2026-12-07T22:00:00Z");

const service = (id: string, name: string, color = "#FFFFFFFF"): Service => ({ id, name, color, base: "https://x", kind: "statuspage" });

function watch(s: Service, extra: Partial<Watch>): Watch {
  return { service: s, intervalMs: 2 * MIN, failures: 0, live: true, memo: {}, ...extra };
}

function state(watches: Watch[], extra: Partial<State> = {}): State {
  return { watches, view: { kind: "overview" }, turn: 0, firstRound: false, now: NOW, ...extra };
}

function textOf(elements: ReturnType<typeof frame>, id: string): string | undefined {
  return elements.find((e) => e.id === id)?.text as string | undefined;
}

const up = { level: "ok" as const, description: "All Systems Operational" };

test("A reading is old after 15 minutes without an answer at a 2-minute interval", () => {
  const w = watch(service("github", "GitHub"), { reading: up, checkedAt: NOW - 16 * MIN });
  assert.equal(isOld(w, NOW), true);
  assert.equal(isOld({ ...w, checkedAt: NOW - 10 * MIN }, NOW), false);
  // No reading at all is unknown, not old.
  assert.equal(isOld(watch(service("a", "A"), {}), NOW), false);
});

test("Old readings: dimmed on the front, marked old with their age on the back", () => {
  const github = watch(service("github", "GitHub"), { reading: up, checkedAt: NOW - 25 * MIN });
  const outage = watch(service("openai", "OpenAI", "#FFFFFFFF"), {
    reading: { level: "major", description: "", incident: { title: "Errors", since: NOW - 40 * MIN } },
    checkedAt: NOW - 25 * MIN,
  });
  const elements = frame(state([github, outage]));
  // The open problem is still shown, its name dimmed.
  assert.equal(textOf(elements, "f_line1"), "OpenAI");
  assert.equal(elements.find((e) => e.id === "f_line1")?.color, "#FFFFFF59");
  assert.equal(textOf(elements, "f_line2"), "Outage 40m");
  assert.equal(textOf(elements, "b_summary"), "OLD DATA");
  assert.equal(textOf(elements, "b_state0"), "old, 25m");
  assert.equal(textOf(elements, "b_state1"), "old, 25m");
});

test("Everything old and up: the overview says how old", () => {
  const github = watch(service("github", "GitHub"), { reading: up, checkedAt: NOW - 25 * MIN });
  const npm = watch(service("npm", "npm"), { reading: up, checkedAt: NOW - 40 * MIN });
  const elements = frame(state([github, npm]));
  assert.equal(textOf(elements, "f_line1"), "All good");
  assert.equal(textOf(elements, "f_line2"), "As of 25m ago");
});

test("Some old: they count as silent", () => {
  const github = watch(service("github", "GitHub"), { reading: up, checkedAt: NOW - 25 * MIN });
  const npm = watch(service("npm", "npm"), { reading: up, checkedAt: NOW - MIN });
  assert.equal(textOf(frame(state([github, npm])), "f_line2"), "1 up, 1 silent");
});

test("Long-running problem: counted as up, shown as known", () => {
  const cf = watch(service("cloudflare", "Cloudflare", "#F6821FFF"), {
    reading: {
      level: "ok",
      description: "Partially Degraded Service",
      longRunning: { title: "Changes to Workers", since: NOW - 27 * DAY, where: "Workers, Queues" },
    },
    checkedAt: NOW,
  });
  const overview = frame(state([cf]));
  assert.equal(textOf(overview, "f_line1"), "All good");
  assert.equal(textOf(overview, "b_summary"), "ALL GOOD");
  assert.equal(textOf(overview, "b_state0"), "Up, known 27d");

  const browse = frame(state([cf], { view: { kind: "browse", index: 0 } }));
  assert.equal(textOf(browse, "f_line2"), "Up, known 27d");

  const detail = frame(state([cf], { view: { kind: "detail", index: 0, from: "overview" } }));
  assert.equal(textOf(detail, "f_line2"), "Up. Known issue, open for 27d: Workers, Queues: Changes to Workers");
});

test("A saved status shows at once: no Checking while the first round refreshes it", () => {
  const github = watch(service("github", "GitHub"), { reading: up, checkedAt: NOW - 3 * MIN, live: false });
  const elements = frame(state([github], { progress: 0, progressTotal: 1 }));
  assert.equal(textOf(elements, "f_line1"), "All good");
  assert.ok(elements.some((e) => e.id === "f_track"));
});

test("ago: short enough for the front display", () => {
  assert.deepEqual(
    [45_000, 12 * MIN, 3 * 60 * MIN, 26 * DAY, 59 * DAY, 280 * DAY, 800 * DAY].map(ago),
    ["45s", "12m", "3h", "26d", "59d", "9mo", "2y"],
  );
});
