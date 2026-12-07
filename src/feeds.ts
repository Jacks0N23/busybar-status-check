/**
 * Streaming readers for the status feeds of AWS, Google Cloud and Azure. The first two answer with 200–300 KB, more
 * than the app's 128 KiB heap can parse at once, so the bytes are read chunk by chunk and only a few short fields of
 * each event are kept. Everything here is pure: no fetch, no BUSY Bar API, so it runs under Node in tests too.
 */
import type { Level, Problem } from "./rules.ts";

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

/** `String.fromCharCode` takes its codes as arguments: this many at a time stays well under any engine's limit. */
const SLICE = 256;

/** Bytes as Latin-1 text. Bytes above 0x7F of UTF-8 letters come out as Latin-1 letters, which `ascii()` drops. */
function latin1(bytes: Uint8Array, from = 0, to = bytes.length): string {
  let text = "";
  for (let i = from; i < to; i += SLICE) {
    text += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(to, i + SLICE)) as unknown as number[]);
  }
  return text;
}

/**
 * Turns the bytes of a small UTF-8 answer into text, one chunk at a time (the BUSY Bar has no `TextDecoder`). Bytes of
 * letters beyond ASCII never look like XML or JSON syntax, so they can be dropped later.
 */
export class AsciiDecoder {
  decode(bytes: Uint8Array): string {
    return latin1(bytes);
  }
}

/** Fields longer than this are cut: a title is all the app shows of them. */
const MAX_FIELD = 300;

const QUOTE = 0x22;
const BACKSLASH = 0x5c;

function decodeJsonString(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    // Cut in the middle of an escape: the raw text is close enough for a title.
    return raw;
  }
}

/**
 * Reads a JSON array of objects from its bytes as they stream in, and hands over each object's chosen fields as
 * strings: the direct members only, strings and numbers alike.
 *
 * It works on the bytes themselves: on the BUSY Bar a loop over every byte in JavaScript reads about 35 KB a second,
 * while `Uint8Array.indexOf` is native. Strings, the bulk of these feeds (incident reports, lists of services), are
 * skipped with `indexOf` from one quote to the next; only the few bytes between strings are looked at one by one.
 *
 * UTF-8 and big-endian UTF-16 with a byte order mark (AWS answers in it) are read. In UTF-16 a letter is two bytes, the
 * ASCII byte second; a letter beyond ASCII (a high byte that is not 0) never counts as syntax.
 */
export class JsonRecords {
  /** 1: UTF-8; 2: UTF-16BE. Known after the first two bytes. */
  private width: 1 | 2 | undefined;
  /** The first byte of the answer, while the second has not come yet. */
  private head: number | undefined;
  /** Where the chunk now read starts in the whole answer, and the last byte of the chunk before. */
  private offset = 0;
  private prev = 0;

  private depth = 0;
  private inString = false;
  /** The last chunk ended inside an escape: the next letter belongs to it. */
  private escape = false;
  /** The string being read is a member name of a record. */
  private isKey = false;
  /** The raw text of the string or number being kept, or undefined while skipping. */
  private buffer: string | undefined;
  private scalar: string | undefined;
  private key = "";
  private expectKey = false;
  private record: Record<string, string> = {};
  private finished = false;
  /** The answer starts with `[`: an error object from the server must not pass for an empty list. */
  private array: boolean | undefined;
  private readonly keys: readonly string[];
  private readonly onRecord: (record: Record<string, string>) => void;

  constructor(keys: readonly string[], onRecord: (record: Record<string, string>) => void) {
    this.keys = keys;
    this.onRecord = onRecord;
  }

  /** True once the closing bracket of the top-level array was read: the answer was a list and was not cut short. */
  get complete(): boolean {
    return this.finished && this.array === true;
  }

  feed(bytes: Uint8Array): void {
    if (this.width === undefined) {
      if (this.head !== undefined) {
        const joined = new Uint8Array(bytes.length + 1);
        joined[0] = this.head;
        joined.set(bytes, 1);
        bytes = joined;
        this.head = undefined;
      }
      if (bytes.length < 2) {
        if (bytes.length === 1) this.head = bytes[0];
        return;
      }
      if (bytes[0] === 0xff && bytes[1] === 0xfe) throw new Error("UTF-16LE is not read");
      this.width = bytes[0] === 0xfe && bytes[1] === 0xff ? 2 : 1;
    }
    const n = bytes.length;
    const step = this.width;
    // In UTF-16 the ASCII byte of a letter is at an odd place in the whole answer.
    let i = step === 2 && this.offset % 2 === 0 ? 1 : 0;
    while (i < n) {
      if (this.inString) {
        i = this.readString(bytes, i);
        continue;
      }
      let c = bytes[i];
      if (step === 2 && (i > 0 ? bytes[i - 1] : this.prev) !== 0) c = 0x20;
      if (c === QUOTE) {
        if (this.scalar !== undefined) this.endScalar();
        const isKey = this.depth === 2 && this.expectKey;
        const kept = isKey || (this.depth === 2 && this.keys.includes(this.key));
        if (!kept) {
          // The common case, the bulk of the answer: a string not kept and with no escaped quote, skipped at once.
          const q = bytes.indexOf(QUOTE, i + step);
          if (q > 0 && bytes[q - step] !== BACKSLASH && (step === 1 || ((this.offset + q) % 2 === 1 && bytes[q - 1] === 0))) {
            i = q + step;
            continue;
          }
        }
        this.inString = true;
        this.isKey = isKey;
        this.buffer = kept ? "" : undefined;
      } else if (c === 0x7b || c === 0x5b) {
        // { or [
        this.endScalar();
        if (this.depth === 0 && this.array === undefined) this.array = c === 0x5b;
        this.depth += 1;
        if (this.depth === 2) {
          this.record = {};
          this.expectKey = c === 0x7b;
          this.key = "";
        }
      } else if (c === 0x7d || c === 0x5d) {
        // } or ]
        this.endScalar();
        if (this.depth === 2) this.onRecord(this.record);
        this.depth -= 1;
        if (this.depth === 0) this.finished = true;
        if (this.depth === 2) this.expectKey = false;
      } else if (this.depth === 2) {
        if (c === 0x3a) {
          // :
          this.expectKey = false;
        } else if (c === 0x2c) {
          // ,
          this.endScalar();
          this.expectKey = true;
          this.key = "";
        } else if (c > 0x20) {
          if (!this.expectKey && this.keys.includes(this.key)) this.scalar = (this.scalar ?? "") + String.fromCharCode(c);
        } else {
          this.endScalar();
        }
      }
      i += step;
    }
    this.prev = bytes[n - 1];
    this.offset += n;
  }

  /** The ASCII code of the letter whose ASCII byte is at `i`, or 0x20 for a letter beyond ASCII. */
  private code(bytes: Uint8Array, i: number): number {
    if (this.width === 1) return bytes[i];
    return (i > 0 ? bytes[i - 1] : this.prev) === 0 ? bytes[i] : 0x20;
  }

  /** Reads a string from `i` up to its closing quote or the end of the chunk. Returns where to go on. */
  private readString(bytes: Uint8Array, i: number): number {
    const step = this.width ?? 1;
    const n = bytes.length;
    if (this.escape) {
      this.escape = false;
      this.keep(bytes, i, i + step);
      i += step;
      if (i >= n) return n;
    }
    const from = i;
    let at = i;
    for (;;) {
      const q = bytes.indexOf(QUOTE, at);
      if (q < 0) {
        this.keep(bytes, from, n);
        // An odd run of backslashes at the end escapes the first letter of the next chunk.
        let last = n - 1;
        if (step === 2 && (this.offset + last) % 2 === 0) last -= 1;
        let run = 0;
        for (let j = last; j >= from && this.code(bytes, j) === BACKSLASH; j -= step) run += 1;
        this.escape = run % 2 === 1;
        return n;
      }
      // In UTF-16 the byte 0x22 is a quote only as the ASCII byte of a letter.
      if (step === 2 && ((this.offset + q) % 2 === 0 || (q > 0 ? bytes[q - 1] : this.prev) !== 0)) {
        at = q + 1;
        continue;
      }
      let run = 0;
      for (let j = q - step; j >= from && this.code(bytes, j) === BACKSLASH; j -= step) run += 1;
      if (run % 2 === 1) {
        at = q + 1;
        continue;
      }
      this.keep(bytes, from, q);
      this.endString();
      return q + step;
    }
  }

  /** Adds the letters from `from` (an ASCII byte) up to `to` to the string being kept, if one is. */
  private keep(bytes: Uint8Array, from: number, to: number): void {
    if (this.buffer === undefined || this.buffer.length >= MAX_FIELD || from >= to) return;
    to = Math.min(to, from + (MAX_FIELD - this.buffer.length) * (this.width ?? 1));
    if (this.width === 1) {
      this.buffer += latin1(bytes, from, to);
      return;
    }
    let text = "";
    for (let i = from; i < to; i += 2) {
      const high = i > 0 ? bytes[i - 1] : this.prev;
      const low = bytes[i];
      // U+2010 to U+2015, hyphens and dashes, become "-"; other letters beyond ASCII a space.
      text += String.fromCharCode(high === 0 ? low : high === 0x20 && low >= 0x10 && low <= 0x15 ? 0x2d : 0x20);
    }
    this.buffer += text;
  }

  private endString(): void {
    this.inString = false;
    const raw = this.buffer;
    this.buffer = undefined;
    if (raw === undefined) return;
    const value = decodeJsonString(raw.slice(0, MAX_FIELD));
    if (this.isKey) {
      this.isKey = false;
      this.key = value;
    } else {
      this.record[this.key] = value;
    }
  }

  private endScalar(): void {
    if (this.scalar === undefined) return;
    this.record[this.key] = this.scalar;
    this.scalar = undefined;
  }
}

function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

/** A tag split between two chunks is kept for the next one, unless it is absurdly long. */
const MAX_CARRY = 4096;

/**
 * Reads the `<item>`s of an RSS feed as it streams in and hands over each item's chosen child elements as text.
 * Everything else, descriptions included, is skipped.
 */
export class RssItems {
  private carry = "";
  private inItem = false;
  private field: string | undefined;
  private text = "";
  private item: Record<string, string> = {};
  /** Inside a CDATA section that is not kept: skip up to its end. */
  private inCdata = false;
  private finished = false;
  private readonly fields: readonly string[];
  private readonly onItem: (item: Record<string, string>) => void;

  constructor(fields: readonly string[], onItem: (item: Record<string, string>) => void) {
    this.fields = fields;
    this.onItem = onItem;
  }

  /** True once `</rss>` was read. */
  get complete(): boolean {
    return this.finished;
  }

  feed(chunk: string): void {
    const s = this.carry + chunk;
    this.carry = "";
    let i = 0;
    for (;;) {
      if (this.inCdata) {
        const end = s.indexOf("]]>", i);
        if (end < 0) {
          this.keepText(s.slice(i, Math.max(i, s.length - 2)));
          this.carry = s.slice(Math.max(i, s.length - 2));
          return;
        }
        this.keepText(s.slice(i, end));
        this.inCdata = false;
        i = end + 3;
        continue;
      }
      const lt = s.indexOf("<", i);
      if (lt < 0) {
        this.keepText(s.slice(i));
        return;
      }
      this.keepText(s.slice(i, lt));
      if (s.startsWith("<![CDATA[", lt)) {
        this.inCdata = true;
        i = lt + 9;
        continue;
      }
      if (s.length - lt < 9 && "<![CDATA[".startsWith(s.slice(lt))) {
        this.carry = s.slice(lt);
        return;
      }
      const gt = s.indexOf(">", lt);
      if (gt < 0) {
        const rest = s.slice(lt);
        this.carry = rest.length <= MAX_CARRY ? rest : "";
        return;
      }
      this.tag(s.slice(lt + 1, gt));
      i = gt + 1;
    }
  }

  private keepText(part: string): void {
    if (this.field !== undefined && this.text.length < MAX_FIELD) this.text += part;
  }

  private tag(body: string): void {
    const closing = body.startsWith("/");
    const name = (closing ? body.slice(1) : body).split(/[\s/]/)[0];
    if (!closing) {
      if (name === "item") {
        this.inItem = true;
        this.item = {};
      } else if (this.inItem && this.fields.includes(name) && !body.endsWith("/")) {
        this.field = name;
        this.text = "";
      }
      return;
    }
    if (name === this.field) {
      this.item[name] = decodeXml(this.text.slice(0, MAX_FIELD)).trim();
      this.field = undefined;
    } else if (name === "item" && this.inItem) {
      this.inItem = false;
      this.field = undefined;
      this.onItem(this.item);
    } else if (name === "rss") {
      this.finished = true;
    }
  }
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** RSS dates such as "Tue, 30 Jul 2024 12:00:00 Z" or "... +0000", without relying on the engine's `Date.parse`. */
export function parseRssDate(text: string): number | undefined {
  const m = /(\d{1,2})\s+([A-Za-z]{3})\w*\s+(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(Z|GMT|UT|UTC|[+-]\d{4})?/.exec(text);
  if (!m) return undefined;
  const month = MONTHS.indexOf(m[2].toLowerCase());
  if (month < 0) return undefined;
  let ms = Date.UTC(Number(m[3]), month, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6] ?? "0"));
  const zone = m[7];
  if (zone && /^[+-]\d{4}$/.test(zone)) {
    const minutes = Number(zone.slice(1, 3)) * 60 + Number(zone.slice(3, 5));
    ms -= (zone[0] === "+" ? 1 : -1) * minutes * 60_000;
  }
  return ms;
}

/** ISO 8601 dates, as the JSON feeds give them. */
export function parseIsoDate(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms : undefined;
}

/** The fields the app keeps of an AWS Health Dashboard event (https://health.aws.amazon.com/public/currentevents). */
export const AWS_FIELDS = ["date", "status", "service_name", "region_name", "summary"] as const;

/**
 * One AWS event. Its `status` is 1 (informational), 2 (degraded) or 3 (disruption); 0 means it is resolved. `date` is
 * when it began, in Unix seconds.
 */
export function awsProblem(record: Record<string, string>): Problem | undefined {
  const status = Number(record.status);
  if (!(status >= 1)) return undefined;
  const level: Level = status >= 3 ? "major" : "minor";
  const service = ascii(record.service_name ?? "");
  const region = ascii(record.region_name ?? "");
  const summary = ascii(record.summary ?? "");
  const seconds = Number(record.date);
  return {
    level,
    title: [service, summary].filter(Boolean).join(": ") || "AWS event",
    where: region || undefined,
    since: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined,
  };
}

/** The fields the app keeps of a Google Cloud incident (https://status.cloud.google.com/incidents.json). */
export const GCP_FIELDS = ["begin", "end", "severity", "status_impact", "service_name", "external_desc"] as const;

/** One Google Cloud incident, or undefined once it has ended. */
export function gcpProblem(record: Record<string, string>, now: number): Problem | undefined {
  if (!record.begin && !record.external_desc) return undefined;
  const end = parseIsoDate(record.end);
  if (end !== undefined && end <= now) return undefined;
  const outage = record.status_impact === "SERVICE_OUTAGE" || record.severity === "high";
  const product = ascii(record.service_name ?? "");
  return {
    level: outage ? "major" : "minor",
    title: ascii(record.external_desc ?? "") || "Google Cloud incident",
    where: product && product !== "Multiple Products" ? product : undefined,
    since: parseIsoDate(record.begin),
  };
}

/** The fields the app keeps of an Azure status item (https://azure.status.microsoft/en-us/status/feed/). */
export const AZURE_FIELDS = ["title", "pubDate"] as const;

/**
 * One Azure item. The Azure status page lists only active issues that are wide, across many services or regions, so
 * every item counts as an outage.
 */
export function azureProblem(item: Record<string, string>): Problem {
  return {
    level: "major",
    title: ascii(item.title ?? "") || "Azure incident",
    since: parseRssDate(item.pubDate ?? ""),
  };
}
