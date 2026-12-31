/**
 * Phase 4: "Check rules". Plain code that compares what the AI read in a proof screenshot with the submitted handle and
 * the campaign's "Must include" list. Pure (no AWS imports), so it is unit-tested and used both on the server and in
 * the browser. The AI only reads; it never decides, and nothing here changes a proof's status.
 */

/** What the model returns through its one tool (src/server/ai-read.ts). Everything is data read from the image. */
export interface AiReading {
  /** The handle of the post's author as shown on the post, or null when it can't be read (cropped, hidden, blurry). */
  postAuthorHandle: string | null;
  /** Every @handle visible anywhere in the screenshot. */
  visibleHandles: string[];
  /** Every #hashtag visible anywhere in the screenshot. */
  hashtags: string[];
  /** Short notes on what the model could not read (for example "post author cut off at the top"). */
  cannotRead: string[];
}

export type RuleOutcome = "Matches" | "Doesn't match" | "Couldn't read" | "Check by eye";

export interface RuleLine {
  /** "Post author" or the Must include item ("@fakechain", "#testvault"). */
  label: string;
  expected: string;
  found: string | null;
  outcome: RuleOutcome;
}

export interface RulesResult {
  overall: RuleOutcome;
  lines: RuleLine[];
}

export const AI_LABEL = "AI reading, check before deciding";
export const SAVED_AI_LABEL = "saved AI result";

/** Limits (also enforced in Postgres, migration 20261231170000_phase4_rule_checks.sql). */
export const AI_CHECKS_PER_REVIEWER_PER_DAY = 50;
export const AI_CHECKS_PER_APP_PER_DAY = 200;
export const AI_CHECKS_PER_APP_TOTAL = 2000;
export const MAX_MUST_INCLUDE = 20;

const HANDLE_RE = /^@[A-Za-z0-9_]{1,30}$/;
const TAG_RE = /^#[\p{L}\p{N}_]{1,60}$/u;

/** "@Name" / "name" / "x.com/name" -> "name" (lower case, no @). Empty when nothing is left. */
export function handleKey(h: string | null | undefined): string {
  return (h ?? "")
    .trim()
    .replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, "")
    .replace(/^@+/, "")
    .replace(/[/?#].*$/, "")
    .toLowerCase();
}

/** "#Tag" / "tag" -> "tag" (lower case, no #). */
export function tagKey(t: string | null | undefined): string {
  return (t ?? "").trim().replace(/^#+/, "").toLowerCase();
}

/**
 * Lower case with the look-alike characters folded: 0 and o -> o; 1, l and i -> l. Two strings with the same folded
 * form that are not equal differ only in those characters, which an AI reading (or a person) can confuse.
 */
export function foldLookalikes(s: string): string {
  return s.toLowerCase().replace(/0/g, "o").replace(/[1i]/g, "l");
}

/** Exact (case-insensitive) -> Matches; only 0/O or 1/l/I differ -> Check by eye; otherwise Doesn't match. */
export function compareText(expected: string, found: string): "Matches" | "Check by eye" | "Doesn't match" {
  if (expected === found) return "Matches";
  if (foldLookalikes(expected) === foldLookalikes(found)) return "Check by eye";
  return "Doesn't match";
}

/**
 * Parse a campaign's "Must include" text (one per line, or separated by commas/spaces) into "@handle" / "#tag" items.
 * Returns the cleaned list, or an error message for the reviewer.
 */
export function parseMustInclude(text: string): { ok: true; items: string[] } | { ok: false; error: string } {
  const raw = text.split(/[\s,]+/).map((t) => t.trim()).filter(Boolean);
  const items: string[] = [];
  for (const t of raw) {
    if (!HANDLE_RE.test(t) && !TAG_RE.test(t)) return { ok: false, error: `"${t.slice(0, 40)}" is not an @handle or a #hashtag` };
    const key = t[0] === "@" ? `@${handleKey(t)}` : `#${tagKey(t)}`;
    if (!items.includes(key)) items.push(key);
  }
  if (items.length > MAX_MUST_INCLUDE) return { ok: false, error: `At most ${MAX_MUST_INCLUDE} items` };
  return { ok: true, items };
}

/** Clean a reading the model sent (it may send odd types or text); never trusts its shape. */
export function cleanReading(x: unknown): AiReading {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const list = (v: unknown, max: number) =>
    (Array.isArray(v) ? v : []).filter((s): s is string => typeof s === "string").map((s) => s.trim().slice(0, 100)).filter(Boolean).slice(0, max);
  const a = typeof o.postAuthorHandle === "string" ? o.postAuthorHandle.trim().slice(0, 100) : "";
  return {
    postAuthorHandle: handleKey(a) && !/^(null|none|unknown|n\/a)$/i.test(a) ? `@${handleKey(a)}` : null,
    visibleHandles: [...new Set(list(o.visibleHandles, 50).map(handleKey).filter(Boolean).map((h) => `@${h}`))],
    hashtags: [...new Set(list(o.hashtags, 50).map(tagKey).filter(Boolean).map((t) => `#${t}`))],
    cannotRead: list(o.cannotRead, 10),
  };
}

function bestMatch(expected: string, candidates: string[]): { found: string | null; outcome: "Matches" | "Check by eye" | "Doesn't match" } {
  let eye: string | null = null;
  for (const c of candidates) {
    const r = compareText(expected, c);
    if (r === "Matches") return { found: c, outcome: "Matches" };
    if (r === "Check by eye" && !eye) eye = c;
  }
  return eye ? { found: eye, outcome: "Check by eye" } : { found: null, outcome: "Doesn't match" };
}

/**
 * Compare a reading with the submitted handle and the Must include list.
 *  - Post author: not read (cropped or hidden) -> Couldn't read; exact -> Matches; only 0/O or 1/l/I differ -> Check by
 *    eye; anything else -> Doesn't match.
 *  - Each Must include item: found -> Matches; found with only look-alike differences -> Check by eye; not found while
 *    the model reports something it could not read -> Couldn't read (it may be cropped or hidden); not found -> Doesn't match.
 *  - Overall: Doesn't match if any line doesn't match, else Couldn't read, else Check by eye, else Matches.
 */
export function compareRules(reading: AiReading, submittedHandle: string, mustInclude: string[]): RulesResult {
  const lines: RuleLine[] = [];
  const want = handleKey(submittedHandle);
  const author = reading.postAuthorHandle ? handleKey(reading.postAuthorHandle) : "";
  lines.push({
    label: "Post author",
    expected: want ? `@${want}` : "(no handle submitted)",
    found: author ? `@${author}` : null,
    outcome: !author ? "Couldn't read" : !want ? "Doesn't match" : compareText(want, author),
  });
  const handles = [...new Set([...(author ? [author] : []), ...reading.visibleHandles.map(handleKey)])];
  const tags = reading.hashtags.map(tagKey);
  const partial = reading.cannotRead.length > 0;
  for (const item of mustInclude) {
    const isHandle = item.startsWith("@");
    const key = isHandle ? handleKey(item) : tagKey(item);
    if (!key) continue;
    const m = bestMatch(key, isHandle ? handles : tags);
    const outcome: RuleOutcome = m.outcome === "Doesn't match" && partial ? "Couldn't read" : m.outcome;
    lines.push({ label: item, expected: item, found: m.found ? `${isHandle ? "@" : "#"}${m.found}` : null, outcome });
  }
  const has = (o: RuleOutcome) => lines.some((l) => l.outcome === o);
  const overall: RuleOutcome = has("Doesn't match") ? "Doesn't match" : has("Couldn't read") ? "Couldn't read" : has("Check by eye") ? "Check by eye" : "Matches";
  return { overall, lines };
}
