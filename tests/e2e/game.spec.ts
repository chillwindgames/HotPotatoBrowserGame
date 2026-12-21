import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { answerFor, clearRounds, freshPlayer, startRun, typeAnswer, waitForRound, watchErrors } from "./helpers.ts";

test.beforeEach(async ({ page }) => freshPlayer(page));

test("a perfect day: all 10 rounds, the result, the share text and the leaderboard", async ({ page }) => {
  test.setTimeout(120_000);
  const check = watchErrors(page);
  await startRun(page);
  await clearRounds(page, 1, 10);

  await expect(page.locator("h1.result-title")).toHaveText("You cooled the potato!", { timeout: 10_000 });
  const share = await page.locator(".share-preview").innerText();
  expect(share).toMatch(/^Hot Potato #\d+/);
  expect(share).toContain("Perfect day!");
  expect(share).toMatch(/Beat me: http:\/\/localhost:\d+\/\?c=[A-Za-z0-9]+/);
  // The share text never contains a category or an answer.
  expect(share).not.toContain("Sample");
  expect(share).not.toContain(answerFor(1));

  // The score parts add up to the score, whichever scoring the day uses.
  await expect(page.locator(".score-parts li")).toHaveCount(3);
  const num = (text: string) => Number(text.replace(/[^0-9]/g, ""));
  const parts = (await page.locator(".score-parts strong").allInnerTexts()).map(num);
  await expect
    .poll(async () => num(await page.locator(".final-score span").first().innerText()))
    .toBe(parts.reduce((x, y) => x + y, 0));

  // The reveal shows what the player said.
  await expect(page.locator(".reveal-list > li")).toHaveCount(10);
  await expect(page.locator(".reveal-list")).toContainText(answerFor(10));

  // The player was given a random name, and their run is on today's board under it, highlighted.
  const name = (await page.locator(".player-name strong").innerText()).trim();
  expect(name).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+ [1-9]\d{3}$/);
  await expect(page.locator(".board-list li.me")).toContainText(name);
  // There is no way to type a custom name.
  await expect(page.getByLabel("Name on the leaderboard")).toHaveCount(0);
  await expect(page.locator(".result input")).toHaveCount(0);

  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  check();
});

test("wrong answers bounce off and a near miss can be confirmed", async ({ page }) => {
  await startRun(page);
  await waitForRound(page, 1);
  await typeAnswer(page, "Definitely not a fruit");
  await expect(page.locator(".feedback.wrong")).toBeVisible();
  // Still round 1.
  await expect(page.locator("h1.category")).toContainText("Sample 1:");

  await typeAnswer(page, "Zorbelberry");
  await expect(page.locator(".feedback.near")).toContainText("Zorbleberry");
  await page.getByRole("button", { name: "Yes, that!" }).click();
  await waitForRound(page, 2);
});

test("a near miss can be rejected, and Enter confirms it", async ({ page }) => {
  // A slow network: the player types the next guess while the "No" is still on its way.
  await page.route("**/api/run/confirm", async (route) => {
    await new Promise((r) => setTimeout(r, 1000));
    await route.continue();
  });
  await startRun(page);
  await waitForRound(page, 1);
  await typeAnswer(page, "Plimet");
  await expect(page.locator(".feedback.near")).toContainText("Plimmet");
  await page.getByRole("button", { name: "No", exact: true }).click();
  await expect(page.locator(".near-actions")).toHaveCount(0);
  await expect(page.locator("h1.category")).toContainText("Sample 1:");

  await typeAnswer(page, "Plimet");
  await expect(page.locator(".feedback.near")).toBeVisible();
  await page.locator("#answer").press("Enter");
  await waitForRound(page, 2);
});

test("the potato explodes when the fuse runs out", async ({ page }) => {
  test.setTimeout(90_000);
  const check = watchErrors(page);
  await startRun(page);
  await clearRounds(page, 1, 1);
  await waitForRound(page, 2);
  await expect(page.locator(".boom-text")).toHaveText("BOOM!", { timeout: 25_000 });
  // No colour flash over the screen: the background stays as it is when the potato explodes.
  const animations = await page.evaluate(() => document.getAnimations().map((a) => (a as CSSAnimation).animationName));
  expect(animations).not.toContain("flash");
  expect(await page.locator("main.game").evaluate((el) => getComputedStyle(el, "::after").content)).toBe("none");
  await expect(page.locator("h1.result-title")).toHaveText("Round 2", { timeout: 15_000 });
  const share = await page.locator(".share-preview").innerText();
  expect(share).toContain("💥");
  expect(share).toContain("Round 2");
  // After the run ends, the reveal may show today's answers.
  await expect(page.locator(".reveal-list > li")).toHaveCount(2);
  check();
});

test("a reload resumes the run where it stands, and the day cannot be replayed", async ({ page }) => {
  test.setTimeout(90_000);
  await startRun(page);
  await clearRounds(page, 1, 2);
  await waitForRound(page, 3);
  await page.reload();
  await page.getByRole("button", { name: "Back to the potato" }).click();
  await waitForRound(page, 3);
  await expect(page.locator(".ladder li.done")).toHaveCount(2);

  // Let it explode, then reload: the result stays, no second run.
  await expect(page.locator(".boom-text")).toBeVisible({ timeout: 25_000 });
  await expect(page.locator("h1.result-title")).toHaveText("Round 3", { timeout: 15_000 });
  await page.reload();
  await expect(page.locator("h1.result-title")).toHaveText("Round 3");
  await expect(page.getByRole("button", { name: "Light the fuse" })).toHaveCount(0);
});

test("settings: download and delete my data", async ({ page }) => {
  await startRun(page);
  await waitForRound(page, 1);
  await typeAnswer(page, answerFor(1));
  await waitForRound(page, 2);
  await page.reload();

  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await dialog.getByRole("link", { name: "Download my data" }).click();
  const download = await downloadPromise;
  const data = JSON.parse(await (await download.createReadStream()).toArray().then((b) => Buffer.concat(b).toString("utf8")));
  expect(data.data.player.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(data.data.runs).toHaveLength(1);

  await dialog.getByRole("button", { name: "Delete my data" }).click();
  await dialog.getByRole("button", { name: "Yes, delete it all" }).click();
  await expect(dialog).toContainText("All your data has been deleted.");

  const after = await page.request.get("/api/me");
  expect((await after.json()).data).toBeNull();
});

test("calm motion and sound settings are remembered", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByLabel("Calm motion (less shaking and flashing)").check();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(page.locator("html")).toHaveClass(/calm-motion/);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/calm-motion/);
});

test("the game is dark by default and the light theme is remembered", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.+/);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#16100c");
  const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(darkBg).toBe("rgb(22, 16, 12)");

  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByLabel("Light theme").check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await dialog.getByRole("button", { name: "Close" }).click();

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#fff4e0");

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("dialog", { name: "Settings" }).getByLabel("Light theme").uncheck();
  await page.reload();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.+/);
});

for (const theme of ["dark", "light"] as const) {
  test(`a live round has no automatically detectable accessibility issues (${theme} theme)`, async ({ page }) => {
    if (theme === "light") await page.addInitScript(() => localStorage.setItem("hp_theme", "light"));
    await startRun(page);
    await waitForRound(page, 1);
    await expect(page.locator(".worth")).toContainText("speed");
    const live = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(live.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });
}

test("a challenge link shows who to beat, and the result says who won", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await startRun(page);
  await clearRounds(page, 1, 1);
  await waitForRound(page, 2);
  await expect(page.locator(".boom-text")).toBeVisible({ timeout: 25_000 });
  const share = await page.locator(".share-preview").innerText({ timeout: 15_000 });
  const url = share.match(/Beat me: (\S+)/)![1]!;

  const friend = await (await browser.newContext()).newPage();
  await freshPlayer(friend);
  await friend.goto(url);
  await expect(friend.locator("main")).toContainText("reached round 2");
  // Beating the challenger is called out on the result.
  await friend.getByRole("button", { name: "Light the fuse" }).click();
  await clearRounds(friend, 1, 2);
  await expect(friend.locator(".challenge-banner")).toContainText("You beat", { timeout: 40_000 });
  await friend.context().close();
});
