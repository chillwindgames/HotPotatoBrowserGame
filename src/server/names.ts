/**
 * Leaderboard display names: short, plain text, filtered for abuse and for
 * personal details. Output is always rendered as text (never HTML) by the client,
 * and names are checked again every time they are shown (see `displayableName`),
 * so a word added to the lists here also hides names saved before it was added.
 *
 * What the filter does, in order:
 *  1. Unicode NFKC, invisible and formatting characters removed, spaces collapsed.
 *  2. Only Latin letters (with accents), digits, spaces and . _ ' - are allowed.
 *     Other scripts are refused for now, because look-alike letters from other
 *     alphabets (Cyrillic "а" for Latin "a") would slip past the word lists.
 *  3. Links, e-mail-like text and anything with 5 or more digits (phone numbers,
 *     birth years with dates) are refused, so players cannot post contact details.
 *  4. The name is folded (lowercase, accents removed, digit and symbol look-alikes
 *     such as 0→o, 1→i or l, 3→e, 4→a, 5→s, 7→t, 8→b, 9→g) and matched against the
 *     word lists below. Repeated letters ("fuuuck"), separators ("f.u.c.k",
 *     "f u c k") and spaced-out single letters are all handled.
 *
 * Two kinds of list, to avoid blocking innocent names (the "Scunthorpe problem"):
 *  - ANYWHERE: words that are offensive inside any other word, matched with all
 *    separators removed.
 *  - WHOLE: words that also occur inside innocent words ("Grape", "Raccoon",
 *    "Essex", "Therapist"), matched only as a whole word, with an optional plural.
 */

type Cleaned = { ok: true; name: string } | { ok: false; reason: string };

export const NAME_MIN = 2;
export const NAME_MAX = 20;
const MAX_DIGITS = 4;

// Offensive inside any word. Slurs, hate symbols and strong profanity (English,
// Finnish, Swedish, German, French, Spanish, Italian), sexual abuse, self-harm.
const ANYWHERE = [
  // slurs
  "nigger", "nigga", "neekeri", "faggot", "tranny", "shemale", "wetback", "towelhead", "raghead",
  "sandnigger", "porchmonkey", "junglebunny", "zipperhead", "spearchucker", "chinaman",
  "retard", "mongoloid", "spastic",
  // hate and extremism
  "hitler", "heilhitler", "siegheil", "whitepower", "whitepride", "gaschamber", "holocaust",
  "auschwitz", "kukluxklan", "terrorist",
  // profanity
  "fuck", "fck", "fvck", "phuck", "motherf", "bitch", "asshole", "arsehole", "dickhead", "shithead",
  "bullshit", "jackass", "dumbass", "wanker", "bollocks", "cocksucker", "jizz", "dildo", "blowjob",
  "handjob", "rimjob", "porn", "hentai", "milf", "orgasm", "masturbat", "ejaculat", "erection",
  "whore", "skank", "vittu", "perkele", "kyrpa", "huora", "runkku", "jumalauta",
  "scheisse", "wichser", "arschloch", "vaffanculo", "putain", "salope", "enculer", "mierda",
  "maricon", "cabron", "hijodeputa",
  // sexual abuse, violence, self-harm
  "pedophil", "paedophil", "molest", "incest", "bestiality", "necrophil", "childporn",
  "killyourself", "killurself", "selfharm", "cutyourself", "suicide", "genocide", "massacre",
  "schoolshoot", "beheading",
  // pretending to be the game
  "spudfuse", "hotpotato", "administrator",
];

// Offensive only as a whole word (with an optional plural).
const WHOLE = [
  // slurs
  "kike", "spic", "chink", "gook", "coon", "paki", "beaner", "dyke", "fag", "homo", "ryssa",
  "nazi", "kkk", "isis", "heil",
  // profanity and sexual words
  "fuk", "fuq", "shit", "crap", "cunt", "twat", "wank", "slut", "bastard", "ass", "arse",
  "cock", "dick", "prick", "penis", "vagina", "pussy", "tits", "titty", "boob", "sex", "sexy",
  "anal", "anus", "cum", "horny", "nude", "nudes", "naked", "rape", "raped", "rapist", "pedo",
  "paedo", "nonce", "kys",
  "paska", "saatana", "mulkku", "pillu", "lutka", "kusipaa",
  "fitta", "kuk", "hora", "fotze", "hure", "merde", "puta", "puto", "cazzo", "stronzo", "culo",
  // pretending to be staff or the system
  "admin", "moderator", "mod", "mods", "official", "staff", "support", "system", "root", "owner",
  "developer",
];

// Number codes used by hate groups, checked on the raw digits.
const HATE_NUMBERS = /(?:^|\D)(?:1488|14 ?88|88 ?14)(?:\D|$)/;

const LOOKALIKES: Record<string, string> = {
  "0": "o", "3": "e", "4": "a", "5": "s", "6": "g", "7": "t", "8": "b", "9": "g",
  "@": "a", $: "s", "!": "i", "|": "l", "+": "t", "€": "e", "£": "l",
};

/** A regex for a word that also matches it with letters repeated: "fuck" → f+u+c+k+. */
function pattern(word: string): string {
  return word.replace(/(.)\1*/g, (run) => `${run[0]}{${run.length},}`);
}

const ANYWHERE_RE = new RegExp(ANYWHERE.map(pattern).join("|"));
const WHOLE_RE = new RegExp(`^(?:${WHOLE.map(pattern).join("|")})(?:e?s|z)?$`);

/** Lowercase, accents removed, look-alike characters replaced. `one` is what "1" stands for. */
function fold(s: string, one: "i" | "l"): string {
  return s
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/æ/g, "ae")
    .replace(/ø/g, "o")
    .replace(/[0-9@$!|+€£]/g, (c) => (c === "1" ? one : (LOOKALIKES[c] ?? c)))
    .replace(/[._'\-\s]+/g, " ")
    .replace(/[^a-z ]/g, "")
    .trim();
}

/** Words of a folded name, plus runs of single letters joined up ("f u c k" → "fuck"). */
function words(folded: string): string[] {
  const parts = folded.split(" ").filter(Boolean);
  const out = [...parts];
  let run = "";
  for (const p of [...parts, ""]) {
    if (p.length === 1) run += p;
    else {
      if (run.length > 1) out.push(run);
      run = "";
    }
  }
  return out;
}

/** True if the name contains an offensive, hateful or impersonating word. */
export function isBlocked(name: string): boolean {
  if (HATE_NUMBERS.test(name)) return true;
  for (const one of ["i", "l"] as const) {
    const f = fold(name, one);
    const joined = f.replace(/ /g, "");
    if (ANYWHERE_RE.test(joined)) return true;
    if (WHOLE_RE.test(joined)) return true;
    if (words(f).some((w) => WHOLE_RE.test(w) || ANYWHERE_RE.test(w))) return true;
  }
  return false;
}

/** Removes invisible characters and collapses spaces. */
function tidy(input: string): string {
  return input
    .normalize("NFKC")
    .replace(/[\p{Cf}\p{Cc}\p{Co}\p{Cn}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function cleanDisplayName(input: string): Cleaned {
  const name = tidy(input);
  const length = [...name].length;
  if (length < NAME_MIN || length > NAME_MAX) {
    return { ok: false, reason: `Names must be ${NAME_MIN} to ${NAME_MAX} characters.` };
  }
  // Latin letters (with accents), digits, space and a few joiners. No emoji, no markup.
  if (!/^[\p{Script=Latin}0-9][\p{Script=Latin}0-9 ._'-]*$/u.test(name)) {
    return { ok: false, reason: "Names can use letters, numbers, spaces and . _ ' - only." };
  }
  if (!/\p{L}/u.test(name)) return { ok: false, reason: "Names need at least one letter." };
  if ((name.match(/\d/g) ?? []).length > MAX_DIGITS) {
    return { ok: false, reason: `Names can have at most ${MAX_DIGITS} digits, so nobody shares a phone number by mistake.` };
  }
  const flat = name.toLowerCase().replace(/[\s._'-]/g, "");
  if (/(https?|www|\.com|\.net|\.org|dotcom|\.io|\.fi|\.gg)/i.test(name) || /(https?|www|dotcom)/.test(flat)) {
    return { ok: false, reason: "Names cannot be links." };
  }
  if (isBlocked(name)) return { ok: false, reason: "Please pick a different name." };
  return { ok: true, name };
}

/** The name to show for a stored display name: null if it would not pass today's filter. */
export function displayableName(stored: string | null): string | null {
  if (stored === null) return null;
  return cleanDisplayName(stored).ok ? stored : null;
}
