/**
 * Display names and league names: short, plain text, filtered for abuse.
 * Output is always rendered as text (never HTML) by the client.
 */

type Cleaned = { ok: true; name: string } | { ok: false; reason: string };

// A short list of slurs and obvious abuse, matched after folding look-alike
// characters. It catches the common cases; reports go to the contact address.
// Long, unambiguous words match anywhere in the name; short ones only as a whole
// word, so "Grapefruit" or "Spice Girl" are not caught.
const BLOCKED_ANYWHERE = ["nigger", "nigga", "faggot", "retard", "tranny", "wetback", "hitler", "hotpotato"];
const BLOCKED_WORDS = [
  "kike", "spic", "chink", "nazi", "rape", "rapist", "cunt", "whore", "slut", "fuck", "fucker",
  "shit", "porn", "admin", "moderator", "official",
];

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "!": "i" };

function fold(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[013457@$!]/g, (c) => LEET[c] ?? c)
    .replace(/[^a-z ]/g, "")
    .replace(/(.)\1+/g, "$1");
}

const squash = (w: string) => w.replace(/(.)\1+/g, "$1");
const ANYWHERE = BLOCKED_ANYWHERE.map(squash);
const WORDS = new Set(BLOCKED_WORDS.map(squash));

export function isBlocked(name: string): boolean {
  const f = fold(name.replace(/[._'-]/g, " "));
  const joined = f.replace(/ /g, "");
  if (ANYWHERE.some((w) => joined.includes(w))) return true;
  return f.split(" ").some((w) => WORDS.has(w)) || WORDS.has(joined);
}

function clean(input: string, min: number, max: number, what: string): Cleaned {
  const name = input.normalize("NFKC").replace(/\s+/g, " ").trim();
  if ([...name].length < min || [...name].length > max) {
    return { ok: false, reason: `${what} must be ${min} to ${max} characters.` };
  }
  // Letters (any script), digits, space and a few joiners. No emoji, no markup, no URLs.
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._'-]*$/u.test(name)) {
    return { ok: false, reason: `${what} can use letters, numbers, spaces and . _ ' - only.` };
  }
  if (/(https?|www\.|\.com|\.net|\.org)/i.test(name)) return { ok: false, reason: `${what} cannot be a link.` };
  if (isBlocked(name)) return { ok: false, reason: `Please pick a different ${what.toLowerCase()}.` };
  return { ok: true, name };
}

export const cleanDisplayName = (input: string) => clean(input, 2, 20, "Name");
export const cleanLeagueName = (input: string) => clean(input, 2, 30, "League name");
