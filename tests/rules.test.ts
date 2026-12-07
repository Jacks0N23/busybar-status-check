/**
 * Checks the rules of src/rules.ts and the Statuspage and Slack readers of src/status.ts against recorded answers:
 * long-running incidents, old readings, retries, and what is saved between launches.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { AWS_FIELDS, awsProblem, JsonRecords } from "../src/feeds.ts";
import {
  CLOCK_SET_MS,
  decodeSaved,
  encodeSaved,
  isStale,
  keepWorst,
  LONG_RUNNING_MS,
  retryDelay,
  settleFeed,
  settlePage,
  staleAfter,
  type Problem,
  type Saved,
} from "../src/rules.ts";
import { feedReading, needProblems, slackReading, statuspageProblem } from "../src/status.ts";

const json = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** Cloudflare's open incidents on 7 Dec 2026: one minor incident about Workers, open since 10 Nov. */
function cloudflare(): Problem[] {
  const data = json("cloudflare-unresolved.json") as { incidents: Record<string, unknown>[] };
  return data.incidents.map((i) => statuspageProblem(i, false)).filter((p): p is Problem => p !== undefined);
}

test("Statuspage: incidents carry their impact, start and affected components", () => {
  assert.deepEqual(cloudflare(), [
    {
      level: "minor",
      title: "Changes to Cloudflare Workers are not producing Event Subscription events",
      since: Date.parse("2026-11-10T01:53:58.905Z"),
      where: "Workers, Queues",
    },
  ]);
  const status = json("cloudflare-status.json") as { status: { indicator: string } };
  assert.equal(status.status.indicator, "minor");
});

test("Chronic minor incident: Cloudflare on 7 Dec 2026 is up, with the incident kept as long-running", () => {
  const now = Date.parse("2026-12-07T22:00:00Z");
  const settled = settlePage("minor", cloudflare(), now);
  assert.equal(settled.level, "ok");
  assert.equal(settled.incident, undefined);
  assert.equal(settled.longRunning?.where, "Workers, Queues");
});

test("Chronic minor incident: the same incident counts while it is fresh", () => {
  const start = Date.parse("2026-11-10T01:53:58.905Z");
  const early = settlePage("minor", cloudflare(), start + 2 * 60 * MIN);
  assert.equal(early.level, "minor");
  assert.equal(early.incident?.title, "Changes to Cloudflare Workers are not producing Event Subscription events");
  // Just under and just over the limit.
  assert.equal(settlePage("minor", cloudflare(), start + LONG_RUNNING_MS - MIN).level, "minor");
  assert.equal(settlePage("minor", cloudflare(), start + LONG_RUNNING_MS + MIN).level, "ok");
});

test("Chronic minor incident: a fresh incident next to it counts, and is the one shown", () => {
  const now = Date.parse("2026-12-07T22:00:00Z");
  const fresh: Problem = { level: "minor", title: "Dashboard slow", since: now - 20 * MIN };
  const settled = settlePage("minor", [...cloudflare(), fresh], now);
  assert.equal(settled.level, "minor");
  assert.equal(settled.incident?.title, "Dashboard slow");
});

test("Chronic minor incident: major and critical incidents count however old; no list keeps the level", () => {
  const now = Date.parse("2026-12-07T22:00:00Z");
  const old: Problem = { level: "major", title: "Region down", since: now - 10 * DAY };
  assert.equal(settlePage("major", [old], now).level, "major");
  assert.equal(settlePage("minor", [], now).level, "minor");
  // A page whose indicator is major while its only incident is a chronic minor one stays major.
  assert.equal(settlePage("major", cloudflare(), now).level, "major");
  // Maintenance: the newest one is shown.
  const m = settlePage("maintenance", [{ level: "maintenance", title: "DB upgrade", since: now }], now);
  assert.deepEqual(m, { level: "maintenance", incident: { title: "DB upgrade", since: now, where: undefined } });
});

test("Cloud feeds: AWS on 7 Dec 2026 is up, its two regions down since March are long-running", () => {
  const problems: Problem[] = [];
  const reader = new JsonRecords(AWS_FIELDS, (r) => {
    const p = awsProblem(r);
    if (p) problems.push(p);
  });
  reader.feed(new Uint8Array(readFileSync(new URL("./fixtures/aws-currentevents.json", import.meta.url))));
  const now = Date.parse("2026-12-07T22:00:00Z");
  const reading = feedReading(problems, now);
  assert.equal(reading.level, "ok");
  assert.equal(reading.description, "All Systems Operational");
  assert.equal(reading.longRunning?.where, "Bahrain");

  // On 2 March 2026 the same events were news: an outage.
  const then = feedReading(problems, Date.parse("2026-03-02T12:00:00Z"));
  assert.equal(then.level, "major");
  assert.equal(then.incident?.where, "Bahrain");
  assert.equal(settleFeed([], now).level, "ok");
});

test("Slack: the recorded answer is up; an outage is major", () => {
  const now = Date.parse("2026-12-07T22:00:00Z");
  assert.equal(slackReading(json("slack-current.json") as Record<string, unknown>, now).level, "ok");
  const outage = slackReading(
    { status: "active", active_incidents: [{ type: "outage", title: "Messages fail", date_created: "2026-12-07T21:00:00-08:00" }] },
    now,
  );
  assert.equal(outage.level, "major");
  assert.equal(outage.incident?.title, "Messages fail");
});

test("keepWorst keeps the worst and newest problems", () => {
  const list: Problem[] = [];
  for (let i = 0; i < 8; i++) keepWorst(list, { level: i === 3 ? "major" : "minor", title: `p${i}`, since: i }, 3);
  assert.deepEqual(
    list.map((p) => p.title),
    ["p3", "p6", "p7"],
  );
});

test("needProblems: read the incidents again when the level or the page's last change moved", () => {
  const now = Date.parse("2026-12-07T22:00:00Z");
  const memo = { level: "minor" as const, updatedAt: "A", readAt: now, problems: [] };
  assert.equal(needProblems({ level: "ok", description: "" }, memo, now), false);
  assert.equal(needProblems({ level: "minor", description: "", updatedAt: "A" }, memo, now), false);
  assert.equal(needProblems({ level: "minor", description: "", updatedAt: "B" }, memo, now), true);
  assert.equal(needProblems({ level: "major", description: "", updatedAt: "A" }, memo, now), true);
  assert.equal(needProblems({ level: "minor", description: "" }, memo, now + 11 * MIN), true);
  assert.equal(needProblems({ level: "minor", description: "" }, {}, now), true);
});

test("Old readings: three missed checks, never sooner than 15 minutes", () => {
  assert.equal(staleAfter(1 * MIN), 15 * MIN);
  assert.equal(staleAfter(2 * MIN), 15 * MIN);
  assert.equal(staleAfter(5 * MIN), 15 * MIN);
  assert.equal(staleAfter(10 * MIN), 30 * MIN);
  const now = Date.parse("2026-12-07T22:00:00Z");
  assert.equal(isStale(now - 14 * MIN, now, 2 * MIN), false);
  assert.equal(isStale(now - 16 * MIN, now, 2 * MIN), true);
  assert.equal(isStale(now - 25 * MIN, now, 10 * MIN), false);
  // A reading from the future: the clock moved back, its age is unknown.
  assert.equal(isStale(now + 5 * MIN, now, 2 * MIN), true);
});

test("Retries: 30 s, doubling, at most 30 minutes", () => {
  const delays = [1, 2, 3, 4, 5, 6, 7, 8, 50].map(retryDelay);
  assert.deepEqual(delays, [30_000, 60_000, 120_000, 240_000, 480_000, 960_000, 1_800_000, 1_800_000, 1_800_000]);
  assert.equal(retryDelay(0), 30_000);
});

test("Saved statuses: round trip, compact, garbage left out", () => {
  const now = Date.parse("2026-12-07T22:00:00Z");
  const list: Saved[] = [
    { id: "github", level: "ok", checkedAt: now },
    {
      id: "cloudflare",
      level: "ok",
      checkedAt: now - 3000,
      incident: { title: "Changes to Cloudflare Workers", since: now - 27 * DAY, where: "Workers, Queues" },
      longRunning: true,
    },
    { id: "openai", level: "major", checkedAt: now, incident: { title: "Elevated errors", since: now - 5 * MIN } },
    { id: "custom|https://status.example.com", level: "maintenance", checkedAt: now },
    { id: "slack", level: "unknown", checkedAt: now },
  ];
  const text = encodeSaved(list);
  const back = decodeSaved(text);
  assert.equal(back.length, 4, "unknown is not saved");
  assert.deepEqual(back[0], { id: "github", level: "ok", checkedAt: now, incident: undefined, longRunning: false });
  assert.deepEqual(back[1].incident, list[1].incident);
  assert.equal(back[1].longRunning, true);
  assert.equal(back[2].level, "major");
  assert.equal(back[2].incident?.since, now - 5 * MIN);
  assert.equal(back[3].id, "custom|https://status.example.com");

  // 41 services with long titles stay small: every setItem rewrites the app's store in flash.
  const many: Saved[] = Array.from({ length: 41 }, (_, i) => ({
    id: `service${i}`,
    level: "minor",
    checkedAt: now,
    incident: { title: "x".repeat(200), since: now, where: "Somewhere, Elsewhere" },
  }));
  assert.ok(encodeSaved(many).length < 6000, `${encodeSaved(many).length} bytes`);

  assert.deepEqual(decodeSaved(null), []);
  assert.deepEqual(decodeSaved("not json"), []);
  assert.deepEqual(decodeSaved('{"a":1}'), []);
  assert.deepEqual(decodeSaved('[["x",9,1],["y",0,"z"],[1,0,1],"q",["ok",0,1700000000]]'), [
    { id: "ok", level: "ok", checkedAt: 1_700_000_000_000, incident: undefined, longRunning: false },
  ]);
  assert.ok(CLOCK_SET_MS < now);
});
