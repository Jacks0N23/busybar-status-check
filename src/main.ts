/**
 * Status Check: is it down, or is it me?
 *
 * Reads the public status pages of the services a person works with and shows on the BUSY Bar whether they are up.
 * Front display: all good, or the worst problem; the wheel goes through every service, OK opens the incident, Start
 * checks again. Back display: the whole list, for the people around you.
 */
import { APP, playStock, readSettings, Screen, stopAudio } from "./bar.ts";
import { CLOCK_SET_MS, decodeSaved, encodeSaved, retryDelay, SEVERITY, type Level, type Saved } from "./rules.ts";
import { CUSTOM_ID, DEFAULT_IDS, GROUPS, intervalFor, type Service } from "./services.ts";
import { readStatus } from "./status.ts";
import { frame, isOutage, issues, type Banner, type View, type Watch } from "./ui.ts";

/** Pause between two pages in a round, so the BUSY Bar's own requests get a turn. */
const GAP_MS = 300;
/** The overview shows the next open problem after this long. */
const TURN_MS = 6000;
/** The wheel and OK views go back to the overview after this long without a press. */
const IDLE_MS = 30_000;
/** How long a "went down" or "is back" banner stays. */
const BANNER_MS = 4000;
/** "For 12m" on screen is kept fresh this often. */
const CLOCK_MS = 30_000;
/** A round never starts sooner than this after the last one: pages that failed together are retried together. */
const MIN_WAIT_MS = 5000;
/**
 * The last statuses are saved at once when one changes, otherwise at most this often: every save rewrites the app's
 * whole store in flash. A saved time is at most this old, well under the 15 minutes after which a status counts as old.
 */
const SAVE_EVERY_MS = 10 * 60_000;

/** Where the order the person put the services in is kept: their ids, comma separated. */
const ORDER_KEY = "order";
/** Where the last statuses are kept between launches: see `encodeSaved` in rules.ts. */
const LAST_KEY = "last";

const SOUND_DOWN = "shared/calendar_event_starts.snd";
const SOUND_BACK = "shared/calendar_reminder_ends.snd";

interface Options {
  readonly services: Service[];
  readonly intervalMs: number;
  readonly sound: boolean;
  readonly light: boolean;
}

function report(err: unknown): void {
  console.error(`${APP}: ${String((err as Error)?.message ?? err)}`);
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function group(values: Record<string, unknown> | null, id: string): Record<string, unknown> | null {
  const g = values?.[id];
  return g !== null && typeof g === "object" ? (g as Record<string, unknown>) : null;
}

/** The person's own status page, when both its fields are filled in with something usable. */
function customService(values: Record<string, unknown> | null): Service | undefined {
  const custom = group(values, CUSTOM_ID);
  const name = typeof custom?.name === "string" ? custom.name.trim() : "";
  let url = typeof custom?.url === "string" ? custom.url.trim() : "";
  if (!name || !url) return undefined;
  if (!/^https?:\/\//.test(url)) url = `https://${url}`;
  url = url.replace(/\/+$/, "");
  return { id: CUSTOM_ID, name: name.slice(0, 12), color: "#FFFFFFFF", base: url, kind: "statuspage" };
}

async function loadOptions(): Promise<Options> {
  const values = await readSettings();
  const services: Service[] = [];
  for (const id of Object.keys(GROUPS)) {
    const chosen = group(values, id);
    for (const service of GROUPS[id]) {
      if (bool(chosen?.[service.id], DEFAULT_IDS.includes(service.id))) services.push(service);
    }
  }
  const custom = customService(values);
  if (custom) services.unshift(custom);

  const minutes = Number(values?.interval ?? "2");
  return {
    services: arrange(services),
    intervalMs: (Number.isFinite(minutes) && minutes > 0 ? minutes : 2) * 60_000,
    sound: bool(values?.sound, true),
    light: bool(values?.light, false),
  };
}

/** The ids in the order the person last left them, or none while they never moved one. */
function savedOrder(): string[] {
  try {
    const text = localStorage.getItem(ORDER_KEY);
    return text ? text.split(",").filter(Boolean) : [];
  } catch {
    return [];
  }
}

/** The services in the person's order; one they never placed (newly chosen in Setup) goes last, in the default order. */
function arrange(services: Service[]): Service[] {
  const order = savedOrder();
  if (order.length === 0) return services;
  const rank = (service: Service, i: number): number => {
    const at = order.indexOf(service.id);
    return at >= 0 ? at : order.length + i;
  };
  return services
    .map((service, i) => ({ service, key: rank(service, i) }))
    .sort((a, b) => a.key - b.key)
    .map((entry) => entry.service);
}

/** Keeps the new order. Services switched off in Setup keep their place after the shown ones, for when they come back. */
function saveOrder(services: readonly Service[]): void {
  const ids = services.map((s) => s.id);
  const text = [...ids, ...savedOrder().filter((id) => !ids.includes(id))].join(",");
  try {
    if (localStorage.getItem(ORDER_KEY) !== text) localStorage.setItem(ORDER_KEY, text);
  } catch (err) {
    report(err);
  }
}

/** The key a service's saved status is kept under: the own page's address too, so that a new address starts afresh. */
function savedId(service: Service): string {
  return service.id === CUSTOM_ID ? `${CUSTOM_ID}|${service.base}` : service.id;
}

/** The statuses saved by the last launch, by `savedId`. None while the clock is not set: their age is unknown then. */
function loadSaved(): Map<string, Saved> {
  const saved = new Map<string, Saved>();
  if (Date.now() < CLOCK_SET_MS) return saved;
  try {
    for (const s of decodeSaved(localStorage.getItem(LAST_KEY))) saved.set(s.id, s);
  } catch (err) {
    report(err);
  }
  return saved;
}

/** A watch for a service, with its status from the last launch when there is one. */
function watchFor(service: Service, intervalMs: number, saved: Saved | undefined): Watch {
  const watch: Watch = { service, intervalMs: intervalFor(service, intervalMs), failures: 0, live: false, memo: {} };
  if (!saved) return watch;
  const incident = saved.longRunning ? undefined : saved.incident;
  watch.reading = {
    level: saved.level,
    description: "",
    incident,
    longRunning: saved.longRunning ? saved.incident : undefined,
  };
  watch.checkedAt = saved.checkedAt;
  if (saved.level !== "ok") watch.downSince = incident?.since;
  return watch;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class App {
  private readonly screen = new Screen(report);
  private watches: Watch[] = [];
  private options: Options | undefined;
  private view: View = { kind: "overview" };
  private turn = 0;
  private progress: number | undefined;
  private banner: Banner | undefined;
  private led: string | undefined;
  /** While a service is picked up: the order before, to put back if the person cancels with Back. */
  private beforeMove: Watch[] | undefined;

  private checking = false;
  private firstRound = true;
  /** True when the last launch left statuses to show while the first round runs. */
  private restored = false;
  private stopped = false;
  private playedSound = false;
  /** How many pages the round running now reads. */
  private roundSize = 0;
  /** What was saved last, and when: see SAVE_EVERY_MS. */
  private savedText: string | undefined;
  private savedAt = 0;
  /** The levels and titles saved last: a change among them is saved at once. */
  private savedLook: string | undefined;

  private nextRound: ReturnType<typeof setTimeout> | undefined;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private bannerTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly turner = setInterval(() => this.rotate(), TURN_MS);
  private readonly clock = setInterval(() => this.draw(), CLOCK_MS);
  private readonly unbind = listen("input", (event) => this.onInput(event));

  start(): void {
    this.draw();
    void this.begin().catch(report);
  }

  private async begin(): Promise<void> {
    const options = await loadOptions();
    this.options = options;
    const saved = loadSaved();
    this.watches = options.services.map((service) => watchFor(service, options.intervalMs, saved.get(savedId(service))));
    this.restored = this.watches.some((w) => w.reading !== undefined);
    this.draw();
    await this.round(true);
  }

  /**
   * Reads the pages that are due, one after another, and plans the next round. `all`: every page, now (the first
   * round, and Start).
   */
  private async round(all = false): Promise<void> {
    if (this.checking || this.stopped || !this.options) return;
    this.checking = true;
    if (this.nextRound !== undefined) clearTimeout(this.nextRound);
    this.nextRound = undefined;
    const now = Date.now();
    const due = this.watches.filter((w) => all || w.dueAt === undefined || w.dueAt <= now + MIN_WAIT_MS);
    this.roundSize = due.length;
    this.progress = 0;
    this.draw();

    try {
      for (const watch of due) {
        if (this.stopped) return;
        await this.check(watch);
        this.progress = (this.progress ?? 0) + 1;
        this.draw();
        await wait(GAP_MS);
      }
    } finally {
      this.checking = false;
      this.firstRound = false;
      this.manual = false;
      this.progress = undefined;
      if (!this.stopped) {
        this.save(false);
        this.draw();
        this.plan();
      }
    }
  }

  /** Sets the timer for the next round: when the first page is due, a regular check or a retry. */
  private plan(): void {
    const now = Date.now();
    let next = Infinity;
    for (const w of this.watches) next = Math.min(next, w.dueAt ?? now);
    if (!Number.isFinite(next)) next = now + (this.options?.intervalMs ?? 120_000);
    const delay = Math.max(MIN_WAIT_MS, next - now);
    this.nextRound = setTimeout(() => void this.round().catch(report), delay);
  }

  private async check(watch: Watch): Promise<void> {
    const before: Level | undefined = watch.reading?.level;
    const wasLive = watch.live;
    try {
      watch.reading = await readStatus(watch.service, watch.memo);
    } catch (err) {
      // Keep the last answer: one failed request says little about the service. It is shown as old once it is.
      watch.failures += 1;
      watch.dueAt = Date.now() + retryDelay(watch.failures);
      console.log(`${watch.service.name}: ${String((err as Error)?.message ?? err)} (try ${watch.failures})`);
      if (!watch.reading) watch.reading = { level: "unknown", description: "" };
      return;
    }
    const now = Date.now();
    watch.checkedAt = now;
    watch.failures = 0;
    watch.dueAt = now + watch.intervalMs;
    watch.live = true;
    const level = watch.reading.level;

    if (level === "ok") watch.downSince = undefined;
    else if (before === undefined || before === "ok" || before === "unknown") watch.downSince = now;

    // Alerts only for changes seen while the app runs, never for what was already true when it started or saved.
    if (!wasLive || before === undefined || before === "unknown") return;
    if (isOutage(level) && SEVERITY[level] > SEVERITY[before] && !isOutage(before)) this.alert(watch, "down");
    else if (level === "ok" && SEVERITY[before] >= SEVERITY.minor) this.alert(watch, "back");
  }

  /**
   * Keeps the last statuses for the next launch. A change in what the screens show is saved at once; otherwise the
   * times are refreshed at most every SAVE_EVERY_MS, or on the way out (`force`).
   */
  private save(force: boolean): void {
    const list: Saved[] = [];
    let look = "";
    for (const w of this.watches) {
      const r = w.reading;
      if (!r || r.level === "unknown" || w.checkedAt === undefined) continue;
      const incident = r.longRunning ?? r.incident;
      list.push({ id: savedId(w.service), level: r.level, checkedAt: w.checkedAt, incident, longRunning: !!r.longRunning });
      look += `${w.service.id}:${r.level}:${incident?.title ?? ""};`;
    }
    if (list.length === 0) return;
    const now = Date.now();
    if (!force && look === this.savedLook && now - this.savedAt < SAVE_EVERY_MS) return;
    const text = encodeSaved(list);
    if (text === this.savedText) return;
    try {
      localStorage.setItem(LAST_KEY, text);
      this.savedText = text;
      this.savedAt = now;
      this.savedLook = look;
    } catch (err) {
      report(err);
    }
  }

  private alert(watch: Watch, kind: Banner["kind"]): void {
    const options = this.options;
    this.banner = { watch, kind };
    if (options?.light) this.led = kind === "down" ? "#FF0000FF" : "#00FF00FF";
    if (options?.sound) {
      this.playedSound = true;
      void playStock(kind === "down" ? SOUND_DOWN : SOUND_BACK).catch(report);
    }
    if (this.bannerTimer !== undefined) clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => {
      this.bannerTimer = undefined;
      this.banner = undefined;
      this.draw();
    }, BANNER_MS);
    this.draw();
  }

  private rotate(): void {
    if (this.view.kind !== "overview" || this.banner) return;
    if (issues(this.watches).length < 2) return;
    this.turn += 1;
    this.draw();
  }

  private draw(): void {
    if (this.stopped) return;
    const elements = frame({
      watches: this.watches,
      view: this.view,
      turn: this.turn,
      firstRound: this.firstRound && this.options !== undefined && !this.restored,
      // The hairline shows a round the person asked for, and the first one while it refreshes saved statuses.
      progress: this.checking && (this.manual || (this.firstRound && this.restored)) ? this.progress : undefined,
      progressTotal: this.roundSize,
      banner: this.banner,
      now: Date.now(),
    });
    const led = this.led;
    this.led = undefined;
    this.screen.show(elements, led);
  }

  /** True while the round running now was asked for with Start: only then does the overview show its progress. */
  private manual = false;

  private setView(view: View): void {
    this.view = view;
    if (this.idle !== undefined) clearTimeout(this.idle);
    this.idle = undefined;
    if (view.kind !== "overview") {
      this.idle = setTimeout(() => {
        this.idle = undefined;
        if (this.view.kind === "move") this.endMove(true);
        this.view = { kind: "overview" };
        this.draw();
      }, IDLE_MS);
    }
    this.draw();
  }

  /** The service the overview shows now, to open with OK or to start the wheel from. */
  private shownIndex(): number {
    const shown = issues(this.watches);
    if (shown.length === 0) return 0;
    return Math.max(0, this.watches.indexOf(shown[this.turn % shown.length]));
  }

  private onInput(event: BusyInputEvent): void {
    if (this.stopped) return;
    if (event.key === "back" && event.action === "short") this.screen.reset();
    if (this.banner) {
      // Any press just dismisses the banner.
      if (event.key === "encoder" || event.action === "short") {
        if (this.bannerTimer !== undefined) clearTimeout(this.bannerTimer);
        this.bannerTimer = undefined;
        this.banner = undefined;
        this.draw();
      }
      return;
    }

    if (this.view.kind === "move") {
      this.onMoveInput(event, this.view.index);
      return;
    }

    const count = this.watches.length;
    // Holding OK picks the shown service up, to carry it to another place in the list with the wheel.
    if (event.key === "ok" && event.action === "long" && count > 1) {
      const index = this.view.kind === "overview" ? this.shownIndex() : this.view.index;
      this.beforeMove = this.watches;
      this.setView({ kind: "move", index });
      return;
    }

    if (event.key === "encoder") {
      if (count === 0) return;
      const from = this.view.kind === "overview" ? this.shownIndex() - event.delta : this.view.index;
      const index = (((from + event.delta) % count) + count) % count;
      this.setView({ kind: "browse", index });
      return;
    }
    if (event.action !== "short") return;

    switch (event.key) {
      case "start":
        // During a round already running, Start only shows its progress.
        this.manual = true;
        if (!this.checking) void this.round(true).catch(report);
        this.draw();
        break;
      case "ok":
        if (count === 0) return;
        if (this.view.kind === "overview") this.setView({ kind: "detail", index: this.shownIndex(), from: "overview" });
        else if (this.view.kind === "browse") this.setView({ kind: "detail", index: this.view.index, from: "browse" });
        else this.setView(this.view.from === "browse" ? { kind: "browse", index: this.view.index } : { kind: "overview" });
        break;
      case "back":
        if (this.view.kind === "detail" && this.view.from === "browse") this.setView({ kind: "browse", index: this.view.index });
        else if (this.view.kind !== "overview") this.setView({ kind: "overview" });
        else this.stop();
        break;
    }
  }

  /** While a service is picked up: the wheel moves it, OK or Start puts it down, Back puts everything back. */
  private onMoveInput(event: BusyInputEvent, index: number): void {
    if (event.key === "encoder") {
      const to = index + event.delta;
      if (to < 0 || to >= this.watches.length) return;
      // A new array, not a change in place: a round of checks may be going through the old one.
      const next = [...this.watches];
      [next[index], next[to]] = [next[to], next[index]];
      this.watches = next;
      this.setView({ kind: "move", index: to });
      return;
    }
    // The release of the long press that picked the service up comes here too: only a new press counts.
    if (event.action !== "short") return;
    if (event.key === "back") {
      const watch = this.watches[index];
      this.endMove(false);
      this.setView({ kind: "browse", index: Math.max(0, this.watches.indexOf(watch)) });
    } else {
      this.endMove(true);
      this.setView({ kind: "browse", index });
    }
  }

  /** Puts the picked-up service down: keeps the new order, or brings the old one back. */
  private endMove(keep: boolean): void {
    const before = this.beforeMove;
    this.beforeMove = undefined;
    if (!keep && before) this.watches = before;
    else if (keep && !(before && before.every((w, i) => this.watches[i] === w))) saveOrder(this.watches.map((w) => w.service));
  }

  /** Releases every timer and the input handler: with nothing left, the app ends and the BUSY Bar takes the screen. */
  private stop(): void {
    this.save(true);
    this.stopped = true;
    for (const t of [this.nextRound, this.idle, this.bannerTimer]) if (t !== undefined) clearTimeout(t);
    clearInterval(this.turner);
    clearInterval(this.clock);
    this.screen.close();
    if (this.playedSound) void stopAudio().catch(() => undefined);
    // Not from inside the handler that is running now: the app would end while it still runs.
    setTimeout(this.unbind, 0);
  }
}

new App().start();
