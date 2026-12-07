/**
 * Status Check: is it down, or is it me?
 *
 * Reads the public status pages of the services a person works with and shows on the BUSY Bar whether they are up.
 * Front display: all good, or the worst problem; the wheel goes through every service, OK opens the incident, Start
 * checks again. Back display: the whole list, for the people around you.
 */
import { APP, playStock, readSettings, Screen, stopAudio } from "./bar.ts";
import { CUSTOM_ID, DEFAULT_IDS, GROUPS, type Service } from "./services.ts";
import { readIncident, readStatus, SEVERITY, type Level } from "./status.ts";
import { frame, isOutage, issues, type Banner, type View, type Watch } from "./ui.ts";

/** Pause between two pages in a round, so the BUSY Bar's own requests get a turn. */
const GAP_MS = 300;
/** The overview shows the next open problem after this long. */
const TURN_MS = 6000;
/** The wheel and OK views go back to the overview after this long without a press. */
const IDLE_MS = 30_000;
/** How long a "went down" or "is back" banner stays. */
const BANNER_MS = 4000;
/** An incident title is read again after this long while the problem lasts. */
const INCIDENT_TTL_MS = 10 * 60_000;
/** "For 12m" on screen is kept fresh this often. */
const CLOCK_MS = 30_000;

/** Where the order the person put the services in is kept: their ids, comma separated. */
const ORDER_KEY = "order";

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
  private stopped = false;
  private playedSound = false;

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
    this.options = await loadOptions();
    this.watches = this.options.services.map((service) => ({ service }));
    this.draw();
    await this.round();
  }

  /** Reads every page once, one after another, and plans the next round. */
  private async round(): Promise<void> {
    if (this.checking || this.stopped || !this.options) return;
    this.checking = true;
    if (this.nextRound !== undefined) clearTimeout(this.nextRound);
    this.nextRound = undefined;
    this.progress = 0;
    this.draw();

    try {
      for (const watch of this.watches) {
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
        this.draw();
        this.nextRound = setTimeout(() => void this.round().catch(report), this.options.intervalMs);
      }
    }
  }

  private async check(watch: Watch): Promise<void> {
    const before: Level | undefined = watch.reading?.level;
    try {
      watch.reading = await readStatus(watch.service);
    } catch (err) {
      console.log(`${watch.service.name}: ${String((err as Error)?.message ?? err)}`);
      watch.reading = { level: "unknown", description: "" };
    }
    const level = watch.reading.level;

    if (level === "ok") {
      watch.incident = undefined;
      watch.incidentAt = undefined;
      watch.downSince = undefined;
    } else if (level !== "unknown") {
      if (before === undefined || before === "ok") watch.downSince = Date.now();
      if (watch.reading.incident) {
        watch.incident = watch.reading.incident;
      } else {
        const stale = watch.incidentAt === undefined || Date.now() - watch.incidentAt > INCIDENT_TTL_MS;
        if (before !== level || stale) {
          try {
            watch.incident = await readIncident(watch.service, level);
            watch.incidentAt = Date.now();
          } catch (err) {
            console.log(`${watch.service.name} incident: ${String((err as Error)?.message ?? err)}`);
          }
        }
      }
    }

    // Alerts only for changes seen while the app runs, never for what was already true when it started.
    if (this.firstRound || before === undefined || before === "unknown" || level === "unknown") return;
    if (isOutage(level) && SEVERITY[level] > SEVERITY[before] && !isOutage(before)) this.alert(watch, "down");
    else if (level === "ok" && SEVERITY[before] >= SEVERITY.minor) this.alert(watch, "back");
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
      firstRound: this.firstRound && this.options !== undefined,
      progress: this.manual && this.checking ? this.progress : undefined,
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
        this.manual = true;
        void this.round().catch(report);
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
