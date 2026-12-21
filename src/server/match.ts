/**
 * Forgiving answer matching (README section 7). Runs only on the server.
 *
 * Every accepted answer and alias is reduced to a comparison key. A typed
 * answer is reduced the same way, then looked up exactly; failing that, the
 * closest key within a length-scaled edit distance becomes a near miss.
 *
 * A category can also list rejects: common wrong guesses that sit close to a
 * right answer. A reject, or a typo that is at least as close to a reject as
 * to any answer, is simply wrong, so the game never offers "Did you mean ...?"
 * to someone who typed a different, wrong thing on purpose.
 */

export interface AnswerEntry {
  canonical: string;
  aliases: readonly string[];
}

export interface CompiledCategory {
  /** comparison key -> canonical answer */
  readonly exact: ReadonlyMap<string, string>;
  /** all keys, for typo search */
  readonly keys: readonly string[];
  readonly canonicals: readonly string[];
  /** comparison keys of known wrong guesses that must never become a near miss */
  readonly rejects: ReadonlySet<string>;
}

export type MatchResult =
  | { kind: "correct"; canonical: string }
  | { kind: "near_miss"; canonical: string }
  | { kind: "wrong" };

const ARTICLES = new Set(["the", "a", "an"]);

const ORDINALS: Record<string, string> = {
  first: "1",
  second: "2",
  third: "3",
  fourth: "4",
  fifth: "5",
  sixth: "6",
  seventh: "7",
  eighth: "8",
  ninth: "9",
  tenth: "10",
  eleventh: "11",
  twelfth: "12",
  thirteenth: "13",
  fourteenth: "14",
  fifteenth: "15",
  sixteenth: "16",
  seventeenth: "17",
  eighteenth: "18",
  nineteenth: "19",
  twentieth: "20",
};

/** Short forms expanded before comparison. */
const EXPANSIONS: Record<string, string> = {
  st: "saint",
  mt: "mount",
  ft: "fort",
  "&": "and",
};

/** Letters that NFKD does not split into a base letter and a mark. */
const FOLD: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  ł: "l",
  đ: "d",
  ð: "d",
  þ: "th",
  ı: "i",
};

const ROMAN_RE = /^m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/;

export function romanToInt(token: string): number | null {
  if (token.length === 0 || !ROMAN_RE.test(token)) return null;
  const values: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
  let total = 0;
  for (let i = 0; i < token.length; i++) {
    const cur = values[token[i]!]!;
    const next = i + 1 < token.length ? values[token[i + 1]!]! : 0;
    total += cur < next ? -cur : cur;
  }
  return total;
}

function isNumberWord(token: string): boolean {
  const t = stripOrdinalSuffix(token);
  return ORDINALS[t] !== undefined || /^\d+$/.test(t) || (romanToInt(t) ?? 99) <= 39;
}

/** Digits in a key. Numbers must match exactly: "Henry 7" is never a typo of "Henry VI". */
function digitsOf(key: string): string {
  return key.replace(/\D+/g, " ").trim();
}

/** Ordinal digits like "3rd" -> "3". */
function stripOrdinalSuffix(token: string): string {
  const m = /^(\d+)(st|nd|rd|th)$/.exec(token);
  return m ? m[1]! : token;
}

export function singular(token: string): string {
  if (token.length <= 3 || /\d/.test(token)) return token;
  if (token.endsWith("ies") && token.length > 4) return `${token.slice(0, -3)}y`;
  if (/(ss|us|is|os)$/.test(token)) return token;
  if (/(ches|shes|sses|xes|zes|oes)$/.test(token)) return token.slice(0, -2);
  if (token.endsWith("s")) return token.slice(0, -1);
  return token;
}

/** British and American spellings meet in the middle. */
function spelling(token: string): string {
  if (token.length > 4 && token.endsWith("our")) return `${token.slice(0, -3)}or`;
  if (token.length > 4 && token.endsWith("tre")) return `${token.slice(0, -3)}ter`;
  if (token.length > 5 && token.endsWith("ise")) return `${token.slice(0, -3)}ize`;
  return token;
}

/** Normalise free text into lowercase tokens (README section 7, steps 1 and 2). */
export function tokens(input: string): string[] {
  let s = input.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
  s = s.replace(/[ßæœøłđðþı]/g, (c) => FOLD[c] ?? c);
  s = s.replace(/&/g, " and ");
  // Apostrophes join words ("O'Neill" -> "oneill"), other punctuation splits them.
  s = s.replace(/['’‘`´]/g, "");
  s = s.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (s === "") return [];
  let parts = s.split(" ");

  // Drop leading articles, but never the whole answer ("The" alone stays).
  while (parts.length > 1 && ARTICLES.has(parts[0]!)) parts = parts.slice(1);

  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    let t = parts[i]!;
    t = EXPANSIONS[t] ?? t;
    t = stripOrdinalSuffix(t);
    if (i > 0) {
      // "George the Third" -> "george 3"; "Henry 8th" -> "henry 8"
      if (t === "the" && i + 1 < parts.length && isNumberWord(parts[i + 1]!)) continue;
      if (ORDINALS[t]) t = ORDINALS[t]!;
      // Regnal numbers: "George III" -> "george 3". Only after a name, so "I, Robot" is safe.
      const roman = romanToInt(t);
      if (roman !== null && roman <= 39) t = String(roman);
    }
    t = singular(spelling(t));
    out.push(t);
  }
  return out;
}

/** The comparison key: tokens joined without spaces, so "ice cream" = "icecream". */
export function answerKey(input: string): string {
  return tokens(input).join("");
}

/**
 * Optimal string alignment distance (Damerau-Levenshtein with adjacent
 * transpositions). Stops early once the distance must exceed `max`.
 */
export function editDistance(a: string, b: string, max = Number.POSITIVE_INFINITY): number {
  if (a === b) return 0;
  const al = a.length;
  const bl = b.length;
  if (Math.abs(al - bl) > max) return max + 1;
  if (al === 0) return bl;
  if (bl === 0) return al;
  let prevPrev = new Array<number>(bl + 1).fill(0);
  let prev = Array.from({ length: bl + 1 }, (_, j) => j);
  let cur = new Array<number>(bl + 1).fill(0);
  for (let i = 1; i <= al; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= bl; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, prevPrev[j - 2]! + 1);
      }
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    [prevPrev, prev, cur] = [prev, cur, prevPrev];
  }
  return prev[bl]!;
}

/** Typos allowed for a key of this length: 0 up to 3 letters, 1 up to 7, 2 beyond. */
export function allowedTypos(keyLength: number): number {
  if (keyLength <= 3) return 0;
  if (keyLength <= 7) return 1;
  return 2;
}

export class AnswerClashError extends Error {}

export function compileCategory(answers: readonly AnswerEntry[], rejects: readonly string[] = []): CompiledCategory {
  const exact = new Map<string, string>();
  const canonicals: string[] = [];
  for (const a of answers) {
    canonicals.push(a.canonical);
    for (const form of [a.canonical, ...a.aliases]) {
      const key = answerKey(form);
      if (key === "") throw new AnswerClashError(`"${form}" normalises to nothing`);
      const existing = exact.get(key);
      if (existing !== undefined && existing !== a.canonical) {
        throw new AnswerClashError(`"${form}" (${a.canonical}) clashes with ${existing}`);
      }
      exact.set(key, a.canonical);
    }
  }
  const rejectKeys = new Set<string>();
  for (const r of rejects) {
    const key = answerKey(r);
    if (key === "") throw new AnswerClashError(`reject "${r}" normalises to nothing`);
    const accepted = exact.get(key);
    if (accepted !== undefined) throw new AnswerClashError(`reject "${r}" is also accepted as ${accepted}`);
    rejectKeys.add(key);
  }
  return { exact, keys: [...exact.keys()], canonicals, rejects: rejectKeys };
}

export function matchAnswer(category: CompiledCategory, input: string): MatchResult {
  const key = answerKey(input);
  if (key === "") return { kind: "wrong" };
  const hit = category.exact.get(key);
  if (hit !== undefined) return { kind: "correct", canonical: hit };
  if (category.rejects.has(key)) return { kind: "wrong" };

  // Typo tolerance: the single closest answer within its allowance.
  let best = Number.POSITIVE_INFINITY;
  let bestCanonical: string | null = null;
  let tied = false;
  const digits = digitsOf(key);
  for (const k of category.keys) {
    if (digitsOf(k) !== digits) continue;
    const allowance = allowedTypos(Math.min(k.length, key.length));
    if (allowance === 0) continue;
    const d = editDistance(key, k, allowance);
    if (d > allowance) continue;
    const canonical = category.exact.get(k)!;
    if (d < best) {
      best = d;
      bestCanonical = canonical;
      tied = false;
    } else if (d === best && canonical !== bestCanonical) {
      tied = true;
    }
  }
  if (bestCanonical === null || tied) return { kind: "wrong" };
  // A typo that is at least as close to a known wrong guess is not a near miss.
  for (const r of category.rejects) {
    if (digitsOf(r) === digits && editDistance(key, r, best) <= best) return { kind: "wrong" };
  }
  return { kind: "near_miss", canonical: bestCanonical };
}
