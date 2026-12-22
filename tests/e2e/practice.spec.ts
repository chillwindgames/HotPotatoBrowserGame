import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { answerFor, clearRounds, freshPlayer, SAMPLE, startRun, typeAnswer, waitForRound, watchErrors } from "./helpers.ts";

const WCAG = ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"];
const practiceButton = (page: Page) => page.getByRole("button", { name: "Keep playing for practice" });

test.beforeEach(async ({ page }) => freshPlayer(page));

/** Clears rounds 1 to `cleared`, then lets the fuse burn out. */
async function lose(page: Page, cleared: number): Promise<void> {
  await startRun(page);
  await clearRounds(page, 1, cleared);
  await waitForRound(page, cleared + 1);
  await expect(page.locator("h1.result-title")).toHaveText(`Round ${cleared + 1}`, { timeout: 30_000 });
}

test("after losing, practice goes to round 10, shows every question and leaves the score alone", async ({ page }) => {
  test.setTimeout(150_000);
  const check = watchErrors(page);
  await lose(page, 6);
  const share = await page.locator(".share-preview").innerText();
  const stored = async () => (await (await page.request.get("/api/me")).json()).data;
  const before = await stored();
  await expect(page.locator(".reveal-list > li")).toHaveCount(7);

  await practiceButton(page).click();
  await waitForRound(page, 8);
  await expect(page.locator(".round-label")).toContainText("Practice");
  // No points anywhere: practice cannot be mistaken for the real run.
  await expect(page.locator(".score, .worth")).toHaveCount(0);
  await expect(page.locator(".ladder li.boom")).toHaveCount(1);
  const live = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(live.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);

  // Round 8 burns out: no explosion, just the next round.
  await expect(page.locator(".feedback.missed")).toHaveText("Time's up! On to the next.", { timeout: 20_000 });
  await expect(page.locator(".boom-text")).toHaveCount(0);
  await waitForRound(page, 9);
  await expect(page.locator(".feedback")).toHaveCount(0);

  // A wrong guess can be tried again, and a near miss confirmed.
  await typeAnswer(page, "Certainly not this");
  await expect(page.locator(".feedback.wrong")).toBeVisible();
  await typeAnswer(page, `${answerFor(9)}x`);
  await expect(page.locator(".feedback.near")).toContainText(answerFor(9));
  await page.locator("#answer").press("Enter");
  await expect(page.locator(".feedback.correct")).toHaveText("Got it!");

  // The last round is missed too.
  await waitForRound(page, 10);
  await expect(page.locator(".practice")).toContainText("Practice done: 1 of 3 right.", { timeout: 20_000 });
  await expect(page.locator(".practice")).toBeInViewport();
  await expect(practiceButton(page)).toHaveCount(0);

  const expectAllQuestions = async () => {
    await expect(page.locator(".reveal-list > li")).toHaveCount(10);
    expect(await page.locator(".reveal-title").allInnerTexts()).toEqual(SAMPLE.map((c) => c.title));
    await expect(page.locator(".reveal-list > li").nth(7)).toContainText("No answer");
    await expect(page.locator(".reveal-list > li").nth(8)).toContainText(answerFor(9));
  };
  await expectAllQuestions();
  await page.getByRole("button", { name: "See all 10 questions" }).click();
  await expect(page.getByRole("heading", { name: "The ladder" })).toBeInViewport();
  const axe = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);

  // The run is untouched, in the share text and on the server.
  expect(await page.locator(".share-preview").innerText()).toBe(share);
  await expect(page.locator("h1.result-title")).toHaveText("Round 7");
  expect(await stored()).toEqual(before);

  // The list survives a reload.
  await page.reload();
  await expectAllQuestions();
  expect(await page.locator(".share-preview").innerText()).toBe(share);
  check();
});

test("practice can be stopped and picked up again, also after a reload, and is forgotten with the data", async ({ page }) => {
  test.setTimeout(90_000);
  await lose(page, 1);
  await expect(page.locator(".practice")).toContainText("Play rounds 3 to 10");
  await practiceButton(page).click();
  await waitForRound(page, 3);
  await typeAnswer(page, answerFor(3));
  await waitForRound(page, 4);
  await page.getByRole("button", { name: "Stop practice" }).click();
  await expect(page.locator("h1.result-title")).toHaveText("Round 2");
  await expect(page.locator(".practice")).toContainText("Play rounds 4 to 10");
  await practiceButton(page).click();
  await waitForRound(page, 4);

  await page.reload();
  await expect(page.locator(".practice")).toContainText("Play rounds 4 to 10");
  await practiceButton(page).click();
  await waitForRound(page, 4);
  await expect(page.locator(".ladder li.done")).toHaveCount(2);
  expect(await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)])).toEqual([[], ["hp_practice"]]);

  await page.getByRole("button", { name: "Stop practice" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("button", { name: "Delete my data" }).click();
  await dialog.getByRole("button", { name: "Yes, delete it all" }).click();
  await expect(dialog).toContainText("All your data has been deleted.");
  expect(await page.evaluate(() => Object.keys(sessionStorage))).toEqual([]);
});

test("an answer that crosses the end of the fuse is not undone by the timeout report", async ({ page }) => {
  test.setTimeout(90_000);
  await lose(page, 0);
  await page.route("**/api/practice/answer", async (route) => {
    await new Promise((r) => setTimeout(r, 1000));
    await route.continue();
  });
  await practiceButton(page).click();
  await waitForRound(page, 2);
  const input = page.locator("#answer");
  await input.fill(answerFor(2));
  // Sent just before the 15 s fuse ends, so it is still on its way when the fuse is out.
  await page.waitForTimeout(14_200);
  await input.press("Enter");
  await waitForRound(page, 3);
  await expect(page.locator(".ladder li.done")).toHaveCount(1);
  await expect(page.locator(".ladder li.boom")).toHaveCount(1);
});

test("practice fits small, folded, zoomed and sideways screens", async ({ page }) => {
  test.setTimeout(60_000);
  const SCREENS = [[360, 640], [280, 653], [320, 256], [915, 412]] as const;
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await lose(page, 0);
  for (const [width, height] of SCREENS) {
    await page.setViewportSize({ width, height });
    expect(await overflow(), `result ${width}×${height}`).toBeLessThanOrEqual(0);
  }
  await practiceButton(page).click();
  await waitForRound(page, 2);
  for (const [width, height] of SCREENS) {
    const label = `round ${width}×${height}`;
    await page.setViewportSize({ width, height });
    expect(await overflow(), label).toBeLessThanOrEqual(0);
    await expect(page.locator("h1.category")).toBeInViewport();
    await expect(page.locator("#answer")).toBeInViewport();
    const stop = (await page.getByRole("button", { name: "Stop practice" }).boundingBox())!;
    const dots = (await page.locator(".ladder").boundingBox())!;
    const sound = (await page.locator(".topbar").boundingBox())!;
    expect(stop.x, label).toBeGreaterThanOrEqual(dots.x + dots.width - 1);
    expect(stop.x + stop.width, label).toBeLessThanOrEqual(sound.x + 1);
  }
});
