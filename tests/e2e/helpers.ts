import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";

/** The FAKE development ladder. Real ladders never exist in this repository. */
const ladder = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "content", "sample", "sample-ladder.json"), "utf8")) as {
  categories: { round: number; title: string; answers: { canonical: string }[] }[];
};

export const SAMPLE = ladder.categories;

export function answerFor(round: number): string {
  return SAMPLE[round - 1]!.answers[0]!.canonical;
}

/**
 * Every test plays as a new player from a different address, so the
 * new-player rate limit (20 per hour per address) never trips across the suite.
 */
export async function freshPlayer(page: Page): Promise<void> {
  const ip = `10.${rand()}.${rand()}.${rand()}`;
  await page.setExtraHTTPHeaders({ "x-forwarded-for": ip });
}

function rand(): number {
  return Math.floor(Math.random() * 254) + 1;
}

/** Collects console errors and CSP violations, which fail the test at the end. */
export function watchErrors(page: Page): () => void {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return () => expect(errors, "console errors").toEqual([]);
}

export async function startRun(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "Light the fuse" }).click();
}

/** Waits for the given round's fuse to be lit. */
export async function waitForRound(page: Page, round: number): Promise<void> {
  await expect(page.locator("h1.category")).toHaveText(SAMPLE[round - 1]!.title, { timeout: 10_000 });
  await expect(page.locator("#answer")).toBeEnabled();
}

export async function typeAnswer(page: Page, text: string): Promise<void> {
  const input = page.locator("#answer");
  await input.fill(text);
  await input.press("Enter");
}

/** Plays rounds from..to correctly, pausing like a human so the run is not flagged as too fast. */
export async function clearRounds(page: Page, from: number, to: number): Promise<void> {
  for (let r = from; r <= to; r++) {
    await waitForRound(page, r);
    await page.waitForTimeout(500);
    await typeAnswer(page, answerFor(r));
  }
}
