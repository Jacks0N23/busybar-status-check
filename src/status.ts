/**
 * Reads public status pages. A Statuspage answer is a few hundred bytes, and its open incidents are read only while
 * the page reports a problem. The cloud feeds (AWS, Google Cloud, Azure) are read as streams: see feeds.ts.
 */
import {
  ascii,
  AsciiDecoder,
  AWS_FIELDS,
  awsProblem,
  AZURE_FIELDS,
  azureProblem,
  GCP_FIELDS,
  gcpProblem,
  JsonRecords,
  parseIsoDate,
  RssItems,
} from "./feeds.ts";
import { keepWorst, settleFeed, settlePage, worst, type Level, type Problem, type Reading } from "./rules.ts";
import type { Service } from "./services.ts";

export { ascii };
export type { Incident, Level, Problem, Reading } from "./rules.ts";
export { SEVERITY } from "./rules.ts";

/** Bodies bigger than this are not parsed whole: `res.json()` needs about twice the body in the 128 KiB heap. */
const MAX_BODY = 40_000;
/** A streamed feed bigger than this is refused: AWS and Google Cloud answer with about 300 KB today. */
const MAX_STREAM = 1_500_000;
/** The app keeps this many open problems of a service. */
const MAX_PROBLEMS = 5;

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_BODY) throw new Error(`answer too big (${text.length} bytes)`);
  return JSON.parse(text);
}

/** Reads a response chunk by chunk and hands each chunk over as it comes. */
async function stream(url: string, sink: (bytes: Uint8Array) => void): Promise<void> {
  const res = await fetch(url);
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  if (!res.body) throw new Error("no body");
  const reader = res.body.getReader();
  let total = 0;
  for (;;) {
    const chunk = await reader.read();
    // On the BUSY Bar a stream that stalls ends with `done` and the reason as its value, such as "Inactivity timeout".
    const value = chunk.value as unknown;
    if (chunk.done) {
      if (typeof value === "string" && value) throw new Error(value);
      return;
    }
    if (!(value instanceof Uint8Array)) continue;
    total += value.length;
    if (total > MAX_STREAM) throw new Error(`answer too big (over ${MAX_STREAM} bytes)`);
    sink(value);
  }
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

const INDICATOR: Record<string, Level> = {
  none: "ok",
  minor: "minor",
  major: "major",
  critical: "critical",
  maintenance: "maintenance",
};

/** An incident's impact; "none" is an incident all the same, a notice the page put up. */
const IMPACT: Record<string, Level> = {
  none: "minor",
  minor: "minor",
  major: "major",
  critical: "critical",
  maintenance: "maintenance",
};

/** What a Statuspage page's own `status.json` says. */
export interface PageStatus {
  readonly level: Level;
  readonly description: string;
  /** `page.updated_at`: when anything on the page last changed. The open incidents are read again only after it. */
  readonly updatedAt?: string;
}

export async function readPage(base: string): Promise<PageStatus> {
  const data = (await getJson(`${base}/api/v2/status.json`)) as {
    status?: Record<string, unknown>;
    page?: Record<string, unknown>;
  };
  const indicator = str(data.status?.indicator);
  const level = INDICATOR[indicator];
  if (!level) throw new Error(`unknown indicator "${indicator}"`);
  return { level, description: ascii(str(data.status?.description)), updatedAt: str(data.page?.updated_at) || undefined };
}

/** One entry of a Statuspage incidents or maintenances list. */
export function statuspageProblem(item: Record<string, unknown>, maintenance: boolean): Problem | undefined {
  const title = ascii(str(item.name));
  if (!title) return undefined;
  const components = Array.isArray(item.components) ? (item.components as Record<string, unknown>[]) : [];
  const names = components.map((c) => ascii(str(c.name))).filter(Boolean);
  let where = names.slice(0, 3).join(", ");
  if (names.length > 3) where += ` +${names.length - 3}`;
  // A maintenance is announced long before it starts: its own start is `scheduled_for`.
  const since = maintenance
    ? parseIsoDate(str(item.scheduled_for))
    : (parseIsoDate(str(item.started_at)) ?? parseIsoDate(str(item.created_at)));
  return {
    level: maintenance ? "maintenance" : (IMPACT[str(item.impact)] ?? "minor"),
    title,
    since,
    where: where || undefined,
  };
}

/** The open incidents of a Statuspage page, or its active maintenances while it reports one. */
export async function readProblems(base: string, level: Level): Promise<Problem[]> {
  if (level === "ok" || level === "unknown") return [];
  const maintenance = level === "maintenance";
  const path = maintenance ? "scheduled-maintenances/active.json" : "incidents/unresolved.json";
  const data = (await getJson(`${base}/api/v2/${path}`)) as Record<string, unknown>;
  const list = (data.incidents ?? data.scheduled_maintenances) as unknown;
  const problems: Problem[] = [];
  if (!Array.isArray(list)) return problems;
  for (const item of list as Record<string, unknown>[]) {
    const problem = statuspageProblem(item, maintenance);
    if (problem) keepWorst(problems, problem, MAX_PROBLEMS);
  }
  return problems;
}

/** Slack's own status API: https://slack-status.com/api/v2.0.0/current */
export function slackReading(data: Record<string, unknown>, now: number): Reading {
  const status = str(data.status);
  const incidents = Array.isArray(data.active_incidents) ? (data.active_incidents as Record<string, unknown>[]) : [];
  if (status === "ok" || incidents.length === 0) return { level: "ok", description: "All Systems Operational" };

  const problems: Problem[] = [];
  for (const item of incidents) {
    const type = str(item.type);
    keepWorst(
      problems,
      {
        level: type === "outage" ? "major" : type === "incident" ? "minor" : "maintenance",
        title: ascii(str(item.title)) || "Incident",
        since: parseIsoDate(str(item.date_created)),
      },
      MAX_PROBLEMS,
    );
  }
  const level = worst(problems)?.level ?? "minor";
  const settled = settlePage(level, problems, now);
  const description = level === "major" ? "Outage" : level === "minor" ? "Incident" : "Notice";
  return { ...settled, description };
}

async function slack(base: string): Promise<Reading> {
  const data = (await getJson(`${base}/api/v2.0.0/current`)) as Record<string, unknown>;
  return slackReading(data, Date.now());
}

const FEED_WORDS: Record<string, string> = {
  ok: "All Systems Operational",
  minor: "Service issues",
  major: "Service disruption",
};

/** Turns a cloud feed's problems into a reading. */
export function feedReading(problems: readonly Problem[], now: number): Reading {
  const settled = settleFeed(problems, now);
  return { ...settled, description: FEED_WORDS[settled.level] ?? "" };
}

async function cloud(service: Service): Promise<Reading> {
  const problems: Problem[] = [];
  const now = Date.now();
  const add = (p: Problem | undefined): void => {
    if (p) keepWorst(problems, p, MAX_PROBLEMS);
  };
  let complete: () => boolean;
  if (service.kind === "azure") {
    const rss = new RssItems(AZURE_FIELDS, (item) => add(azureProblem(item)));
    const decoder = new AsciiDecoder();
    await stream(service.base, (bytes) => rss.feed(decoder.decode(bytes)));
    complete = () => rss.complete;
  } else {
    const records =
      service.kind === "aws"
        ? new JsonRecords(AWS_FIELDS, (r) => add(awsProblem(r)))
        : new JsonRecords(GCP_FIELDS, (r) => add(gcpProblem(r, now)));
    await stream(service.base, (bytes) => records.feed(bytes));
    complete = () => records.complete;
  }
  // A list cut short could hide the one event that matters: better no answer than a wrong "up".
  if (!complete()) throw new Error("answer cut short");
  return feedReading(problems, now);
}

/** Open incidents are read again after this long even when the page does not say when it last changed. */
const PROBLEMS_TTL_MS = 10 * 60_000;

/** What the app remembers of a Statuspage page between two checks, to read its incidents only when they changed. */
export interface PageMemo {
  level?: Level;
  updatedAt?: string;
  readAt?: number;
  problems?: Problem[];
}

/** Whether the open incidents must be read again: the page's level or its last change moved, or they are old. */
export function needProblems(page: PageStatus, memo: PageMemo, now: number): boolean {
  if (page.level === "ok" || page.level === "unknown") return false;
  if (memo.problems === undefined || memo.level !== page.level) return true;
  if (page.updatedAt) return page.updatedAt !== memo.updatedAt;
  return memo.readAt === undefined || now - memo.readAt > PROBLEMS_TTL_MS;
}

async function statuspage(service: Service, memo: PageMemo): Promise<Reading> {
  const page = await readPage(service.base);
  const now = Date.now();
  if (page.level === "ok") {
    memo.problems = undefined;
    memo.level = undefined;
    return { level: "ok", description: page.description };
  }
  if (needProblems(page, memo, now)) {
    try {
      memo.problems = await readProblems(service.base, page.level);
      memo.level = page.level;
      memo.updatedAt = page.updatedAt;
      memo.readAt = now;
    } catch (err) {
      console.log(`${service.name} incidents: ${String((err as Error)?.message ?? err)}`);
      // Maintenances and incidents are different lists: one cannot stand in for the other.
      if ((memo.level === "maintenance") !== (page.level === "maintenance")) memo.problems = undefined;
    }
  }
  return { ...settlePage(page.level, memo.problems ?? [], now), description: page.description };
}

/** Reads how one service is doing. `memo` keeps a Statuspage page's open incidents from one check to the next. */
export function readStatus(service: Service, memo: PageMemo): Promise<Reading> {
  if (service.kind === "slack") return slack(service.base);
  if (service.kind === "statuspage") return statuspage(service, memo);
  return cloud(service);
}
