/**
 * The app's rules, kept pure so that Node can test them: what a status page's open incidents add up to, when a
 * reading is too old to trust, how long to wait after a failed check, and how the last statuses are saved between
 * launches.
 */

/** How a service is doing, from best to worst. `unknown`: its status page never answered. */
export type Level = "ok" | "maintenance" | "minor" | "major" | "critical" | "unknown";

/** Bigger is worse. */
export const SEVERITY: Record<Level, number> = {
  ok: 0,
  maintenance: 1,
  unknown: 2,
  minor: 3,
  major: 4,
  critical: 5,
};

export interface Incident {
  readonly title: string;
  /** Unix milliseconds, when known. */
  readonly since?: number;
  /** The parts affected, such as "Workers, Queues" or a region, when the page names them. */
  readonly where?: string;
}

/** One open incident, maintenance or event, as a status page or feed lists it. */
export interface Problem extends Incident {
  readonly level: Level;
}

export interface Reading {
  readonly level: Level;
  /** The page's own words, such as "Partial System Outage". */
  readonly description: string;
  /** The incident that sets `level`. */
  readonly incident?: Incident;
  /**
   * A problem open for days that the app does not count as one: the service is shown as up, and the problem stays
   * visible in its detail.
   */
  readonly longRunning?: Incident;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/**
 * A problem open longer than this is long-running. Real incidents end in hours; Cloudflare kept a minor incident about
 * one Workers feature open for weeks, and AWS has listed two Middle East regions as disrupted since March 2026.
 */
export const LONG_RUNNING_MS = 3 * DAY;

export function isLongRunning(problem: Problem, now: number): boolean {
  return problem.since !== undefined && now - problem.since > LONG_RUNNING_MS;
}

/** The worst of the problems, the newest among equals. */
export function worst(problems: readonly Problem[]): Problem | undefined {
  let best: Problem | undefined;
  for (const p of problems) {
    if (
      !best ||
      SEVERITY[p.level] > SEVERITY[best.level] ||
      (SEVERITY[p.level] === SEVERITY[best.level] && (p.since ?? 0) > (best.since ?? 0))
    ) {
      best = p;
    }
  }
  return best;
}

function newest(problems: readonly Problem[]): Problem | undefined {
  let best: Problem | undefined;
  for (const p of problems) if (!best || (p.since ?? 0) > (best.since ?? 0)) best = p;
  return best;
}

function incidentOf(problem: Problem | undefined): Incident | undefined {
  return problem ? { title: problem.title, since: problem.since, where: problem.where } : undefined;
}

/** Keeps the `max` worst problems: a feed may list many, the app needs only a few. */
export function keepWorst(problems: Problem[], add: Problem, max: number): Problem[] {
  problems.push(add);
  if (problems.length <= max) return problems;
  const drop = problems.reduce((low, p, i) => {
    const q = problems[low];
    return SEVERITY[p.level] < SEVERITY[q.level] || (SEVERITY[p.level] === SEVERITY[q.level] && (p.since ?? 0) < (q.since ?? 0)) ? i : low;
  }, 0);
  problems.splice(drop, 1);
  return problems;
}

/**
 * A Statuspage-style page: its own level (`status.json`'s indicator) and its open incidents. A page whose only
 * incidents are minor ones open for days is shown as up, with the newest of them kept as `longRunning`. Major and
 * critical incidents always count, however old: on a page about one service they are rare and real.
 */
export function settlePage(
  level: Level,
  problems: readonly Problem[],
  now: number,
): Pick<Reading, "level" | "incident" | "longRunning"> {
  const incidents = problems.filter((p) => p.level !== "maintenance");
  const fresh = incidents.filter((p) => !(p.level === "minor" && isLongRunning(p, now)));
  if (level === "minor" && incidents.length > 0 && fresh.length === 0) {
    return { level: "ok", longRunning: incidentOf(newest(incidents)) };
  }
  if (level === "maintenance") return { level, incident: incidentOf(newest(problems)) };
  return { level, incident: incidentOf(worst(fresh) ?? worst(problems)) };
}

/**
 * A cloud feed (AWS, Google Cloud, Azure): a list of events, each about one product or region. An event open for days
 * is long-running at any level: a region that has been down for months says nothing about today. The level is that
 * of the worst recent event.
 */
export function settleFeed(problems: readonly Problem[], now: number): Pick<Reading, "level" | "incident" | "longRunning"> {
  const fresh = problems.filter((p) => !isLongRunning(p, now));
  const top = worst(fresh);
  if (top) return { level: top.level, incident: incidentOf(top) };
  if (problems.length > 0) return { level: "ok", longRunning: incidentOf(newest(problems)) };
  return { level: "ok" };
}

/** A reading is not trusted after missing about three checks, and never sooner than this. */
export const STALE_MIN_MS = 15 * MINUTE;

export function staleAfter(intervalMs: number): number {
  return Math.max(3 * intervalMs, STALE_MIN_MS);
}

/** Whether a reading taken at `checkedAt` is too old to show as current. A time in the future means the clock moved. */
export function isStale(checkedAt: number, now: number, intervalMs: number): boolean {
  return now - checkedAt > staleAfter(intervalMs) || checkedAt > now + MINUTE;
}

export const RETRY_FIRST_MS = 30_000;
export const RETRY_MAX_MS = 30 * MINUTE;

/** How long to wait after the `failures`-th failed check in a row: 30 s, doubling, at most 30 minutes. */
export function retryDelay(failures: number): number {
  if (failures < 1) return RETRY_FIRST_MS;
  return Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** Math.min(failures - 1, 16));
}

/** Before this the BUSY Bar's clock was never set (its year is below 2025): saved times cannot be compared with it. */
export const CLOCK_SET_MS = Date.UTC(2025, 0, 1);

/** What is kept of one service between launches. */
export interface Saved {
  readonly id: string;
  readonly level: Level;
  /** When its page last answered, Unix ms. */
  readonly checkedAt: number;
  /** The incident shown, or the long-running one. */
  readonly incident?: Incident;
  readonly longRunning?: boolean;
}

const LEVELS: readonly Level[] = ["ok", "maintenance", "minor", "major", "critical"];
/** Saved titles are cut to this: the front display scrolls them, the back one does not show them. */
const SAVED_TITLE = 80;

/**
 * A compact text for `localStorage`: one array per service, times in Unix seconds. About 40 services fit in 4 KB.
 * Services with no answer yet are not kept.
 */
export function encodeSaved(list: readonly Saved[]): string {
  const rows: unknown[] = [];
  for (const s of list) {
    const level = LEVELS.indexOf(s.level);
    if (level < 0) continue;
    const row: unknown[] = [s.id, level, Math.round(s.checkedAt / 1000)];
    if (s.incident) {
      row.push(s.incident.title.slice(0, SAVED_TITLE), s.incident.since ? Math.round(s.incident.since / 1000) : 0);
      row.push(s.incident.where ?? "", s.longRunning ? 1 : 0);
    }
    rows.push(row);
  }
  return JSON.stringify(rows);
}

/** Reads what `encodeSaved` wrote; anything it does not recognize is left out. */
export function decodeSaved(text: string | null): Saved[] {
  if (!text) return [];
  let rows: unknown;
  try {
    rows = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  const list: Saved[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || typeof row[0] !== "string") continue;
    const level = LEVELS[row[1] as number];
    const checkedAt = Number(row[2]) * 1000;
    if (!level || !Number.isFinite(checkedAt) || checkedAt <= 0) continue;
    let incident: Incident | undefined;
    if (typeof row[3] === "string" && row[3]) {
      const since = Number(row[4]) * 1000;
      incident = {
        title: row[3],
        since: Number.isFinite(since) && since > 0 ? since : undefined,
        where: typeof row[5] === "string" && row[5] ? row[5] : undefined,
      };
    }
    list.push({ id: row[0], level, checkedAt, incident, longRunning: row[6] === 1 });
  }
  return list;
}
