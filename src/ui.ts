/**
 * What the two displays show. Every function here is pure: it turns the app's state into display elements, and
 * `Screen` in bar.ts sends only those that changed.
 */
import type { Element } from "./bar.ts";
import { backIcon, frontIcon, type IconKind } from "./icons.ts";
import type { Service } from "./services.ts";
import { SEVERITY, type Incident, type Level, type Reading } from "./status.ts";

/** One watched service and what is known about it. */
export interface Watch {
  readonly service: Service;
  /** Undefined until its page answered for the first time. */
  reading?: Reading;
  incident?: Incident;
  /** When the incident title was read, Unix ms. */
  incidentAt?: number;
  /** When the service last changed from up to anything else, Unix ms: the fallback for "for 12m". */
  downSince?: number;
}

export type View =
  | { readonly kind: "overview" }
  | { readonly kind: "browse"; readonly index: number }
  | { readonly kind: "detail"; readonly index: number; readonly from: "overview" | "browse" }
  /** The service at `index` is picked up: the wheel carries it up and down the list. */
  | { readonly kind: "move"; readonly index: number };

/** A one-time banner over the front display: a service went down or came back. */
export interface Banner {
  readonly watch: Watch;
  readonly kind: "down" | "back";
}

export interface State {
  readonly watches: readonly Watch[];
  readonly view: View;
  /** Which of the open problems the overview shows, when there is more than one. */
  readonly turn: number;
  /** True until every page answered once: the overview says "Checking" instead of a verdict it cannot give yet. */
  readonly firstRound: boolean;
  /** While a round of checks the person asked for runs: how many pages answered so far. */
  readonly progress?: number;
  readonly banner?: Banner;
  readonly now: number;
}

const WHITE = "#FFFFFFFF";
const DIM = "#FFFFFF99";

const TEXT_X = 16;
const LINE_1 = 0;
const LINE_2 = 8;

export function levelOf(watch: Watch): IconKind {
  return watch.reading?.level ?? "pending";
}

/** Everything that is not "up", worst first: maintenance and pages that did not answer included. */
export function problems(watches: readonly Watch[]): Watch[] {
  return watches
    .filter((w) => w.reading && w.reading.level !== "ok")
    .sort((a, b) => SEVERITY[b.reading!.level] - SEVERITY[a.reading!.level]);
}

/** What the overview calls an issue: a service that works worse than it should. Maintenance is planned, so it is not one. */
export function issues(watches: readonly Watch[]): Watch[] {
  return problems(watches).filter((w) => {
    const level = w.reading!.level;
    return level === "minor" || level === "major" || level === "critical";
  });
}

const LABEL: Record<IconKind, string> = {
  ok: "Up",
  maintenance: "Maintenance",
  minor: "Degraded",
  major: "Outage",
  critical: "Down",
  unknown: "No answer",
  pending: "Checking",
};

/** "45s", "12m", "3h", "2d". */
export function ago(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

function since(watch: Watch, now: number): number | undefined {
  const start = watch.incident?.since ?? watch.downSince;
  return start !== undefined && start <= now ? now - start : undefined;
}

/** "Outage 12m": the label, and for how long when known. */
function statusLine(watch: Watch, now: number): string {
  const kind = levelOf(watch);
  const label = LABEL[kind];
  const lasting = kind === "ok" || kind === "pending" ? undefined : since(watch, now);
  return lasting === undefined ? label : `${label} ${ago(lasting)}`;
}

function text(
  id: string,
  value: string,
  x: number,
  y: number,
  font: string,
  color: string,
  extra: Record<string, unknown> = {},
): Element {
  return { id, type: "text", text: value, x, y, font, color, align: "top_left", ...extra };
}

function icon(id: string, kind: IconKind, display: "front" | "back", x: number, y: number): Element {
  const data = display === "front" ? frontIcon(kind) : backIcon(kind);
  return { id, type: "xpmbitmap", data, x, y, display, align: "top_left" };
}

/** Two lines next to a status icon: the layout of every front screen. */
function card(kind: IconKind, first: string, firstColor: string, second: string, secondColor: string): Element[] {
  return [
    icon("f_icon", kind, "front", 1, 2),
    text("f_line1", first, TEXT_X, LINE_1, "small", firstColor),
    text("f_line2", second, TEXT_X, LINE_2, "small", secondColor),
  ];
}

/** A bar that fills as the pages answer. `y` and `height` place it: on the second line, or as a hairline on top. */
function progressBar(done: number, total: number, y: number, height: number): Element[] {
  const width = 72 - TEXT_X - 1;
  const filled = total > 0 ? Math.max(1, Math.round((width * done) / total)) : 0;
  return [
    { id: "f_track", type: "rectangle", x: TEXT_X, y, width, height, fill: "solid", fill_colors: ["#FFFFFF26"], border_width: 0 },
    { id: "f_fill", type: "rectangle", x: TEXT_X, y, width: filled, height, fill: "solid", fill_colors: [DIM], border_width: 0 },
  ];
}

/** Where the shown item is in a list: a 1 px track on the right edge with a thumb, like a scroll bar. */
function scrollbar(position: number, total: number): Element[] {
  const thumb = Math.max(2, Math.floor(16 / total));
  const y = total > 1 ? Math.round(((16 - thumb) * position) / (total - 1)) : 0;
  return [
    { id: "f_sbtrack", type: "rectangle", x: 71, y: 0, width: 1, height: 16, fill: "solid", fill_colors: ["#FFFFFF1F"], border_width: 0 },
    { id: "f_sbthumb", type: "rectangle", x: 71, y, width: 1, height: thumb, fill: "solid", fill_colors: [DIM], border_width: 0, z_index: 1 },
  ];
}

/** About how wide `small` text is: its letters average 4 px with the gap. */
function smallWidth(value: string): number {
  return value.length * 4;
}

function overview(state: State): Element[] {
  const { watches, now } = state;
  if (watches.length === 0) return card("unknown", "Nothing to", WHITE, "watch: Setup", DIM);

  const answered = watches.filter((w) => w.reading).length;
  if (state.firstRound) {
    return [
      icon("f_icon", "pending", "front", 1, 2),
      text("f_line1", "Checking...", TEXT_X, LINE_1, "small", WHITE),
      ...progressBar(answered, watches.length, 11, 2),
    ];
  }

  const silent = watches.filter((w) => w.reading?.level === "unknown").length;
  if (silent === watches.length) return card("unknown", "No internet?", WHITE, "Check Wi-Fi", DIM);

  // While a round the person asked for runs, a hairline on top fills; the content stays as it was.
  const refreshing = state.progress !== undefined ? progressBar(state.progress, watches.length, 0, 1) : [];

  const open = issues(watches);
  if (open.length === 0) {
    const planned = watches.filter((w) => w.reading?.level === "maintenance");
    let second: string;
    // About 14 characters fit next to the icon.
    if (planned.length === 1 && planned[0].service.name.length <= 7) second = `${planned[0].service.name} maint.`;
    else if (planned.length > 0) second = `${planned.length} maintenance`;
    else if (silent > 0) second = `${watches.length - silent} up, ${silent} silent`;
    else second = `${watches.length} services up`;
    return [...card("ok", "All good", WHITE, second, DIM), ...refreshing];
  }

  const watch = open[state.turn % open.length];
  const elements = card(levelOf(watch), watch.service.name, watch.service.color, statusLine(watch, now), WHITE);
  if (open.length > 1) elements.push(...scrollbar(state.turn % open.length, open.length));
  return [...elements, ...refreshing];
}

function browse(state: State, index: number): Element[] {
  const watch = state.watches[index];
  const kind = levelOf(watch);
  const second = kind === "ok" ? "Operational" : kind === "pending" ? "Checking..." : statusLine(watch, state.now);
  return [...card(kind, watch.service.name, watch.service.color, second, WHITE), ...scrollbar(index, state.watches.length)];
}

/** A picked-up service: lit from behind, its place in the list on the second line, as the wheel moves it. */
function move(state: State, index: number): Element[] {
  const watch = state.watches[index];
  const total = state.watches.length;
  const arrows = index === 0 ? "v" : index === total - 1 ? "^" : "^v";
  return [
    { id: "f_lift", type: "rectangle", x: 0, y: 0, width: 71, height: 16, fill: "solid", fill_colors: ["#FFFFFF26"], border_width: 0 },
    { ...icon("f_icon", levelOf(watch), "front", 1, 2), z_index: 1 },
    { ...text("f_line1", watch.service.name, TEXT_X, LINE_1, "small", watch.service.color), z_index: 1 },
    { ...text("f_line2", `${arrows} ${index + 1} of ${total}`, TEXT_X, LINE_2, "small", WHITE), z_index: 1 },
    ...scrollbar(index, total),
  ];
}

/** The incident title, scrolled when it does not fit, under the service's name. */
function detail(state: State, index: number): Element[] {
  const watch = state.watches[index];
  const kind = levelOf(watch);
  const reading = watch.reading;
  let about: string;
  if (!reading) about = "Waiting for its status page";
  else if (kind === "ok") about = reading.description || "All Systems Operational";
  else if (kind === "unknown") about = "Its status page did not answer";
  else about = watch.incident?.title || reading.description || LABEL[kind];

  const lasting = kind === "ok" || kind === "pending" || kind === "unknown" ? undefined : since(watch, state.now);
  const elements = [
    icon("f_icon", kind, "front", 1, 2),
    text("f_line1", watch.service.name, TEXT_X, LINE_1, "small", watch.service.color),
    text("f_line2", about, TEXT_X, LINE_2, "small", WHITE, {
      width: 72 - TEXT_X - 1,
      scroll_rate: 900,
      scroll_start_delay: 2000,
      scroll_repeat_delay: 3000,
    }),
  ];
  // How long it lasts, on the first line's right, when the name leaves room for it.
  if (lasting !== undefined) {
    const label = ago(lasting);
    if (TEXT_X + smallWidth(watch.service.name) + 4 + smallWidth(label) <= 71) {
      elements.push(text("f_since", label, 71, LINE_1, "small", DIM, { align: "top_right" }));
    }
  }
  return elements;
}

/** A service went down or came back: a short, bold banner over the dimmed content. */
function banner(b: Banner): Element[] {
  const down = b.kind === "down";
  const kind: IconKind = down ? levelOf(b.watch) : "ok";
  return [
    { id: "f_veil", type: "rectangle", x: 0, y: 0, width: 72, height: 16, fill: "solid", fill_colors: [down ? "#5A0E10FF" : "#0B3A1AFF"], border_width: 0, z_index: 1 },
    { ...icon("f_bicon", kind, "front", 1, 2), z_index: 2 },
    { ...text("f_bline1", b.watch.service.name, TEXT_X, LINE_1, "small", b.watch.service.color), z_index: 2 },
    { ...text("f_bline2", !down ? "is back up" : kind === "critical" ? "is down" : "has an outage", TEXT_X, LINE_2, "small", WHITE), z_index: 2 },
  ];
}

/** Back display: 160×80 in grays, the right 12 px belong to the firmware's status bar. */
const BACK_W = 148;
const ROW_H = 11;
const ROWS = 6;

function back(state: State): Element[] {
  const { watches, now } = state;
  const listedFirst = problems(watches);
  const loud = issues(watches).length;
  const summary = state.firstRound ? "CHECKING" : loud === 0 ? "ALL GOOD" : loud === 1 ? "1 ISSUE" : `${loud} ISSUES`;

  const elements: Element[] = [
    { ...text("b_title", "STATUS CHECK", 2, 1, "small", "#888888FF"), display: "back" },
    { ...text("b_summary", summary, BACK_W - 2, 1, "small", loud > 0 ? "#FFFFFFFF" : "#888888FF"), display: "back", align: "top_right" },
    { id: "b_rule", type: "rectangle", display: "back", x: 2, y: 11, width: BACK_W - 4, height: 1, fill: "solid", fill_colors: ["#444444FF"], border_width: 0 },
  ];

  // Problems first, worst on top, then the rest in the order of the settings.
  const order = [...listedFirst, ...watches.filter((w) => !listedFirst.includes(w))];
  const overflow = order.length > ROWS;
  const listed = overflow ? order.slice(0, ROWS - 1) : order;

  listed.forEach((watch, i) => {
    const y = 15 + i * ROW_H;
    const kind = levelOf(watch);
    const attention = kind === "minor" || kind === "major" || kind === "critical" || kind === "unknown";
    elements.push(
      icon(`b_icon${i}`, kind, "back", 3, y + 1),
      { ...text(`b_name${i}`, watch.service.name, 14, y, "small", attention ? "#FFFFFFFF" : "#AAAAAAFF"), display: "back" },
      { ...text(`b_state${i}`, kind === "ok" ? "Up" : statusLine(watch, now), BACK_W - 2, y, "small", attention ? "#FFFFFFFF" : "#777777FF"), display: "back", align: "top_right" },
    );
  });
  if (overflow) {
    const rest = order.slice(ROWS - 1);
    const restIssues = rest.filter((w) => w.reading && w.reading.level !== "ok").length;
    const line = restIssues > 0 ? `+${rest.length} more, ${restIssues} with issues` : `+${rest.length} more, all up`;
    elements.push({ ...text("b_more", line, 14, 15 + (ROWS - 1) * ROW_H, "small", "#777777FF"), display: "back" });
  }
  return elements;
}

/** Every element of both displays for this state. */
export function frame(state: State): Element[] {
  let front: Element[];
  if (state.banner) front = banner(state.banner);
  else if (state.view.kind === "browse") front = browse(state, state.view.index);
  else if (state.view.kind === "detail") front = detail(state, state.view.index);
  else if (state.view.kind === "move") front = move(state, state.view.index);
  else front = overview(state);
  return [...front, ...back(state)];
}

/** Severity of a level, for the alerts: is this a step down worth a sound? */
export function isOutage(level: Level | undefined): boolean {
  return level === "major" || level === "critical";
}
