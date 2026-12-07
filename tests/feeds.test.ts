/**
 * Checks the streaming readers of src/feeds.ts against answers recorded from the real feeds (see tests/fixtures).
 * Run with `npm test`: Node 24 and newer run TypeScript as it is, with no build step.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  AsciiDecoder,
  AWS_FIELDS,
  awsProblem,
  AZURE_FIELDS,
  azureProblem,
  GCP_FIELDS,
  gcpProblem,
  JsonRecords,
  parseRssDate,
  RssItems,
} from "../src/feeds.ts";
import type { Problem } from "../src/rules.ts";

const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

/** Cuts bytes into chunks of the given sizes, over and over: the BUSY Bar hands over 1–4 KB at a time. */
function chunks(bytes: Uint8Array, sizes: readonly number[]): Uint8Array[] {
  const out: Uint8Array[] = [];
  let at = 0;
  let k = 0;
  while (at < bytes.length) {
    const size = sizes[k++ % sizes.length];
    out.push(bytes.subarray(at, at + size));
    at += size;
  }
  return out;
}

/** Odd sizes split UTF-16 letters, escapes and tags between chunks. */
const SPLITS: readonly (readonly number[])[] = [[1_000_000], [1], [7, 1, 3], [1023, 2, 1], [1749]];

function readBytes(bytes: Uint8Array, fields: readonly string[], sizes: readonly number[]) {
  const records: Record<string, string>[] = [];
  const reader = new JsonRecords(fields, (r) => records.push(r));
  for (const c of chunks(bytes, sizes)) reader.feed(c);
  return { records, complete: reader.complete };
}

function readJson(name: string, fields: readonly string[], sizes: readonly number[]) {
  return readBytes(fixture(name), fields, sizes);
}

function readRss(name: string, sizes: readonly number[]) {
  const items: Record<string, string>[] = [];
  const reader = new RssItems(AZURE_FIELDS, (i) => items.push(i));
  const decoder = new AsciiDecoder();
  for (const c of chunks(fixture(name), sizes)) reader.feed(decoder.decode(c));
  return { items, complete: reader.complete };
}

test("AsciiDecoder: UTF-8 bytes come out one character each", () => {
  const decoder = new AsciiDecoder();
  assert.equal(decoder.decode(new TextEncoder().encode("<a>b</a>")), "<a>b</a>");
  assert.equal(decoder.decode(new TextEncoder().encode("\u2014")).length, 3);
});

/** Big-endian UTF-16 with a byte order mark, as AWS sends it. */
function utf16be(text: string): Uint8Array {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes[0] = 0xfe;
  bytes[1] = 0xff;
  for (let i = 0; i < text.length; i++) {
    bytes[2 + 2 * i] = text.charCodeAt(i) >> 8;
    bytes[3 + 2 * i] = text.charCodeAt(i) & 0xff;
  }
  return bytes;
}

const TRICKY = '[{"a":"x\\"y\\\\","n":12,"skip":{"a":"no"},"b":[1,2]},{"a":"\\u00e9t\\u00e9","n":-3.5e2},{"z":true}]';
const TRICKY_RECORDS = [{ a: 'x"y\\', n: "12" }, { a: "\u00e9t\u00e9", n: "-3.5e2" }, {}];

test("JsonRecords: keeps chosen direct fields, skips nested ones, survives escapes split anywhere (UTF-8)", () => {
  for (const sizes of [[1000], [1], [2, 3], [5, 1, 1]]) {
    const { records, complete } = readBytes(new TextEncoder().encode(TRICKY), ["a", "n"], sizes);
    assert.deepEqual(records, TRICKY_RECORDS, `chunks ${sizes}`);
    assert.equal(complete, true);
  }
});

test("JsonRecords: the same in UTF-16BE, split in the middle of letters", () => {
  for (const sizes of [[1000], [1], [3], [2, 3], [5, 1, 1]]) {
    const { records, complete } = readBytes(utf16be(TRICKY), ["a", "n"], sizes);
    assert.deepEqual(records, TRICKY_RECORDS, `chunks ${sizes}`);
    assert.equal(complete, true);
  }
});

test("JsonRecords: in UTF-16 a letter whose bytes hold 0x22 or a bracket is not syntax; a dash stays a dash", () => {
  // U+2214 holds 0x22 and 0x14, U+5B7B holds "[" and "{", U+2014 is an em dash.
  const { records, complete } = readBytes(utf16be('[{"t":"a\u2214b\u5B7Bc\u2014d","u":1}]'), ["t", "u"], [3]);
  assert.deepEqual(records, [{ t: "a b c-d", u: "1" }]);
  assert.equal(complete, true);
});

test("JsonRecords: a cut answer or an error object is not complete", () => {
  const cut = new JsonRecords(["a"], () => undefined);
  cut.feed(new TextEncoder().encode('[{"a":"1"},{"a":'));
  assert.equal(cut.complete, false);

  const error = new JsonRecords(["a"], () => undefined);
  error.feed(new TextEncoder().encode('{"message":"Throttled"}'));
  assert.equal(error.complete, false);
});

test("AWS: the recorded feed of 7 Dec 2026 (UTF-16) lists two disrupted Middle East regions", () => {
  for (const sizes of SPLITS) {
    const { records, complete } = readJson("aws-currentevents.json", AWS_FIELDS, sizes);
    assert.equal(complete, true);
    const problems = records.map(awsProblem).filter((p): p is Problem => p !== undefined);
    assert.deepEqual(problems, [
      { level: "major", title: "Multiple services: Region Availability", where: "UAE", since: 1772369485000 },
      { level: "major", title: "Multiple services: Region Availability", where: "Bahrain", since: 1772430987000 },
    ]);
  }
});

test("AWS: an empty list is complete and has no problems", () => {
  const { records, complete } = readJson("aws-currentevents-empty.json", AWS_FIELDS, [1]);
  assert.equal(complete, true);
  assert.equal(records.length, 0);
});

test("AWS: status 1 and 2 are minor, 3 major, 0 resolved", () => {
  assert.equal(awsProblem({ status: "1", date: "1" })?.level, "minor");
  assert.equal(awsProblem({ status: "2", date: "1" })?.level, "minor");
  assert.equal(awsProblem({ status: "3", date: "1" })?.level, "major");
  assert.equal(awsProblem({ status: "0", date: "1" }), undefined);
});

test("Google Cloud: the recorded incidents of 7 Dec 2026 have all ended", () => {
  const now = Date.parse("2026-12-07T22:00:00Z");
  for (const sizes of SPLITS) {
    const { records, complete } = readJson("gcp-incidents.json", GCP_FIELDS, sizes);
    assert.equal(complete, true);
    assert.equal(records.length, 8);
    assert.equal(records[0].begin, "2026-10-20T06:00:00+00:00");
    assert.equal(records.map((r) => gcpProblem(r, now)).filter(Boolean).length, 0);
  }
});

test("Google Cloud: an incident without an end is open; SERVICE_OUTAGE or high severity is major", () => {
  const { records } = readJson("gcp-incidents.json", GCP_FIELDS, [4096]);
  const first = { ...records[0] };
  delete first.end;
  const now = Date.parse("2026-10-20T09:00:00Z");
  assert.deepEqual(gcpProblem(first, now), {
    level: "minor",
    title: "Multiple services were experiencing issues in the europe-west2 region.",
    where: undefined,
    since: Date.parse("2026-10-20T06:00:00Z"),
  });
  // Before its end, an ended incident was open too.
  assert.ok(gcpProblem(records[0], now));
  const outage = records.find((r) => r.status_impact === "SERVICE_OUTAGE" || r.severity === "high");
  assert.ok(outage);
  assert.equal(gcpProblem({ ...outage, end: "" }, now)?.level, "major");
});

test("Azure: the feed with no incident is empty; recorded incidents are read with their start", () => {
  for (const sizes of SPLITS) {
    const empty = readRss("azure-feed-empty.xml", sizes);
    assert.equal(empty.complete, true);
    assert.equal(empty.items.length, 0);

    const crowdstrike = readRss("azure-feed-2024-07-19.xml", sizes);
    assert.equal(crowdstrike.complete, true);
    assert.deepEqual(crowdstrike.items.map(azureProblem), [
      { level: "major", title: "Awareness - Virtual Machines", since: Date.UTC(2024, 6, 18, 4, 9) },
    ]);

    const frontDoor = readRss("azure-feed-2024-07-30.xml", sizes);
    assert.deepEqual(frontDoor.items.map(azureProblem), [
      {
        level: "major",
        title: "Network Infrastructure - Issues accessing a subset of Microsoft services",
        since: Date.UTC(2024, 6, 30, 12, 0),
      },
    ]);
  }
});

test("RssItems: CDATA titles and entities", () => {
  const items: Record<string, string>[] = [];
  const reader = new RssItems(["title", "pubDate"], (i) => items.push(i));
  const xml =
    "<rss><channel><title>Feed</title><item><title><![CDATA[Service disruption: A > B]]></title>" +
    "<description><![CDATA[<p>long</p>]]></description><pubDate>Tue, 15 Sep 2026 03:27:10 PDT</pubDate></item>" +
    "<item><title>Tom &amp; Jerry &lt;3</title></item></channel></rss>";
  for (let i = 0; i < xml.length; i += 5) reader.feed(xml.slice(i, i + 5));
  assert.deepEqual(items, [
    { title: "Service disruption: A > B", pubDate: "Tue, 15 Sep 2026 03:27:10 PDT" },
    { title: "Tom & Jerry <3" },
  ]);
  assert.equal(reader.complete, true);
});

test("parseRssDate: Z, GMT and numeric zones", () => {
  assert.equal(parseRssDate("Thu, 18 Jul 2024 04:09:00 Z"), Date.UTC(2024, 6, 18, 4, 9));
  assert.equal(parseRssDate("Mon, 07 Dec 2026 21:46:00 GMT"), Date.UTC(2026, 11, 7, 21, 46));
  assert.equal(parseRssDate("Mon, 07 Dec 2026 13:45:27 -0800"), Date.UTC(2026, 11, 7, 21, 45, 27));
  assert.equal(parseRssDate("soon"), undefined);
});
