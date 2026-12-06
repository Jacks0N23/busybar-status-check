/**
 * Reads public status pages. Each answer is a few hundred bytes; incident details are read only while a service has
 * an incident.
 */
import type { Service } from "./services.ts";

/** How a service is doing, from best to worst. `unknown`: its status page did not answer. */
export type Level = "ok" | "maintenance" | "minor" | "major" | "critical" | "unknown";

export interface Incident {
  readonly title: string;
  /** Unix milliseconds, when known. */
  readonly since?: number;
}

export interface Reading {
  readonly level: Level;
  /** The page's own words, such as "Partial System Outage". */
  readonly description: string;
  readonly incident?: Incident;
}

/** Bigger is worse. */
export const SEVERITY: Record<Level, number> = {
  ok: 0,
  maintenance: 1,
  unknown: 2,
  minor: 3,
  major: 4,
  critical: 5,
};

/** Bodies bigger than this are not parsed: `res.json()` needs about twice the body in the 128 KiB heap. */
const MAX_BODY = 40_000;

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_BODY) throw new Error(`answer too big (${text.length} bytes)`);
  return JSON.parse(text);
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Keeps the text the fonts can draw: printable ASCII, with common typography swapped for ASCII. */
export function ascii(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function time(value: unknown): number | undefined {
  const ms = Date.parse(str(value));
  return Number.isFinite(ms) ? ms : undefined;
}

const INDICATOR: Record<string, Level> = {
  none: "ok",
  minor: "minor",
  major: "major",
  critical: "critical",
  maintenance: "maintenance",
};

/** The worst open incident of a Statuspage page, or its active maintenance. */
async function statuspageIncident(base: string, level: Level): Promise<Incident | undefined> {
  if (level === "ok" || level === "unknown") return undefined;
  const path = level === "maintenance" ? "scheduled-maintenances/active.json" : "incidents/unresolved.json";
  const data = (await getJson(`${base}/api/v2/${path}`)) as Record<string, unknown>;
  const list = (data.incidents ?? data.scheduled_maintenances) as unknown;
  if (!Array.isArray(list) || list.length === 0) return undefined;

  const rank: Record<string, number> = { none: 0, maintenance: 1, minor: 2, major: 3, critical: 4 };
  let worst = list[0] as Record<string, unknown>;
  for (const item of list as Record<string, unknown>[]) {
    if ((rank[str(item.impact)] ?? 0) > (rank[str(worst.impact)] ?? 0)) worst = item;
  }
  const title = ascii(str(worst.name));
  if (!title) return undefined;
  // A maintenance is announced long before it starts: its own start is `scheduled_for`.
  const since = level === "maintenance" ? time(worst.scheduled_for) : (time(worst.started_at) ?? time(worst.created_at));
  return { title, since };
}

async function statuspage(base: string): Promise<Reading> {
  const data = (await getJson(`${base}/api/v2/status.json`)) as { status?: Record<string, unknown> };
  const indicator = str(data.status?.indicator);
  const level = INDICATOR[indicator];
  if (!level) throw new Error(`unknown indicator "${indicator}"`);
  return { level, description: ascii(str(data.status?.description)) };
}

/** Slack's own status API: https://slack-status.com/api/v2.0.0/current */
async function slack(base: string): Promise<Reading> {
  const data = (await getJson(`${base}/api/v2.0.0/current`)) as Record<string, unknown>;
  const status = str(data.status);
  const incidents = Array.isArray(data.active_incidents) ? (data.active_incidents as Record<string, unknown>[]) : [];
  if (status === "ok" || incidents.length === 0) return { level: "ok", description: "All Systems Operational" };

  const types = incidents.map((i) => str(i.type));
  const level: Level = types.includes("outage") ? "major" : types.includes("incident") ? "minor" : "maintenance";
  const first = incidents[0];
  const title = ascii(str(first.title));
  return {
    level,
    description: level === "major" ? "Outage" : level === "minor" ? "Incident" : "Notice",
    incident: title ? { title, since: time(first.date_created) } : undefined,
  };
}

/** Reads how one service is doing. Slack's answer already carries its incident; a Statuspage page's does not. */
export function readStatus(service: Service): Promise<Reading> {
  return service.kind === "slack" ? slack(service.base) : statuspage(service.base);
}

/** Reads the title of the service's worst open incident or maintenance: one more request, made only when needed. */
export async function readIncident(service: Service, level: Level): Promise<Incident | undefined> {
  if (service.kind !== "statuspage") return undefined;
  return statuspageIncident(service.base, level);
}
