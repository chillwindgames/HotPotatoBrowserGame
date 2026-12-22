/**
 * Ladder content format and validation (README section 14).
 * Real ladders live in the private content repository and in Postgres, never here.
 */
import { z } from "zod";
import { ROUNDS } from "../shared/rules.ts";
import { isIsoDate } from "../shared/dates.ts";
import { AnswerClashError, compileCategory, tokens, type CompiledCategory } from "./match.ts";

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[\u0000-\u001f\u007f]/.test(s), "control characters are not allowed");

export const answerSchema = z.object({
  canonical: text(80),
  aliases: z.array(text(80)).max(30).default([]),
});

export const categorySchema = z.object({
  round: z.number().int().min(1).max(ROUNDS),
  title: text(120),
  rule: text(300),
  difficulty: z.number().int().min(1).max(10),
  answers: z.array(answerSchema).min(1).max(2000),
  /** Common wrong guesses close to a right answer. They are refused instead of offered as a near miss. */
  rejects: z.array(text(80)).max(50).default([]),
});

export const ladderSchema = z.object({
  date: z.string().refine(isIsoDate, "date must be YYYY-MM-DD"),
  categories: z.array(categorySchema).length(ROUNDS),
});

export type LadderInput = z.input<typeof ladderSchema>;
export type Ladder = z.output<typeof ladderSchema>;
export type Category = Ladder["categories"][number];

export interface CompiledLadder {
  date: string;
  categories: ReadonlyArray<Category & { compiled: CompiledCategory }>;
}

/** Sample ladders are fake development content. The loader refuses them. */
export function isSampleLadder(ladder: { categories: ReadonlyArray<{ title: string }> }): boolean {
  return ladder.categories.some((c) => /^sample\b/i.test(c.title));
}

function containsRun(haystack: readonly string[], needle: readonly string[]): boolean {
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

/**
 * Answers that a category's own title or rule names, as a whole word or
 * phrase. The title is shown when the round starts, so a named answer is a free
 * pass. The rule is an editor's note players never see; it is held to the same
 * standard so it stays safe to show. Words are compared the way answers are (case, accents, plurals,
 * spelling variants), so "Plimmets" in a rule names the answer "Plimmet".
 */
export function answerGiveaways(
  category: Pick<Category, "title" | "rule" | "answers">,
): { field: "title" | "rule"; answer: string }[] {
  const found: { field: "title" | "rule"; answer: string }[] = [];
  for (const field of ["title", "rule"] as const) {
    const words = tokens(category[field]);
    for (const a of category.answers) {
      for (const form of [a.canonical, ...a.aliases]) {
        const needle = tokens(form);
        if (needle.length > 0 && containsRun(words, needle)) found.push({ field, answer: form });
      }
    }
  }
  return found;
}

/**
 * Validates a ladder: schema, round order, difficulty climb, duplicates,
 * alias clashes, and (for real ladders) titles or rules that give away an answer.
 */
export function validateLadder(input: unknown): { ok: true; ladder: Ladder } | { ok: false; errors: string[] } {
  const parsed = ladderSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    };
  }
  const ladder = parsed.data;
  const errors: string[] = [];
  ladder.categories.forEach((c, i) => {
    if (c.round !== i + 1) errors.push(`categories.${i}: round is ${c.round}, expected ${i + 1}`);
    if (i > 0 && c.difficulty < ladder.categories[i - 1]!.difficulty) {
      errors.push(`categories.${i}: difficulty ${c.difficulty} is lower than round ${i}'s`);
    }
    const seen = new Set<string>();
    for (const a of c.answers) {
      if (seen.has(a.canonical)) errors.push(`round ${c.round}: duplicate answer "${a.canonical}"`);
      seen.add(a.canonical);
    }
    try {
      compileCategory(c.answers, c.rejects);
    } catch (e) {
      if (e instanceof AnswerClashError) errors.push(`round ${c.round}: ${e.message}`);
      else throw e;
    }
    // The fake sample ladder lists its answers in its rules on purpose, so testers can play it.
    if (!isSampleLadder(ladder)) {
      for (const g of answerGiveaways(c)) errors.push(`round ${c.round}: the ${g.field} gives away the answer "${g.answer}"`);
    }
  });
  return errors.length ? { ok: false, errors } : { ok: true, ladder };
}

export function compileLadder(ladder: Ladder): CompiledLadder {
  return {
    date: ladder.date,
    categories: ladder.categories.map((c) => ({ ...c, compiled: compileCategory(c.answers, c.rejects) })),
  };
}
