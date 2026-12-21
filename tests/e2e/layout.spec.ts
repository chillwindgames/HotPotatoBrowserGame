import { expect, test, type Page } from "@playwright/test";
import { clearRounds, freshPlayer, startRun, waitForRound } from "./helpers.ts";

/**
 * The layout must hold on every screen the game is played on: phones turned
 * sideways, small and folding phones, and pages zoomed to 200% and 400%
 * (browser zoom shrinks the CSS viewport, so it is tested as a smaller viewport).
 */
const SCREENS = [
  { name: "phone sideways", width: 915, height: 412 },
  { name: "small phone sideways", width: 667, height: 375 },
  { name: "200% zoom", width: 640, height: 400 },
  { name: "400% zoom (WCAG 1.4.10)", width: 320, height: 256 },
  { name: "narrow phone", width: 360, height: 640 },
  { name: "folded phone", width: 280, height: 653 },
  { name: "tablet", width: 768, height: 1024 },
];

test.beforeEach(async ({ page }) => freshPlayer(page));

/** Fails on sideways scrolling, on controls pushed off screen, and on HUD items drawn over each other. */
async function expectTidyLayout(page: Page, label: string): Promise<void> {
  const problems = await page.evaluate(() => {
    const out: string[] = [];
    const W = document.documentElement.clientWidth;
    const overflow = document.documentElement.scrollWidth - W;
    if (overflow > 0) out.push(`page scrolls sideways by ${overflow}px`);
    for (const el of document.querySelectorAll("button, input, a, h1, .category-card, .answer-bar, .hud")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0) continue;
      if (r.right > W + 1 || r.left < -1) out.push(`${el.tagName}.${el.getAttribute("class")} is off screen`);
    }
    const boxes = [".score", ".ladder", ".icon-btn"].flatMap((sel) =>
      [...document.querySelectorAll(sel)].map((e) => ({ sel, r: e.getBoundingClientRect() })).filter((b) => b.r.width > 0),
    );
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        if (a.sel === b.sel && a.sel === ".icon-btn") continue;
        const hit = a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1;
        if (hit) out.push(`${a.sel} overlaps ${b.sel}`);
      }
    }
    return out;
  });
  expect(problems, label).toEqual([]);
}

for (const s of SCREENS) {
  test(`layout holds on a ${s.name} (${s.width}×${s.height})`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: s.width, height: s.height });

    await page.goto("/");
    await expect(page.getByRole("button", { name: "Light the fuse" })).toBeVisible();
    await expectTidyLayout(page, "home");

    await page.getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await expectTidyLayout(page, "settings");
    await page.keyboard.press("Escape");

    await startRun(page);
    await waitForRound(page, 1);
    await expectTidyLayout(page, "live round");
    // The category and the answer box are on screen together, so nobody has to scroll mid-round.
    await expect(page.locator("h1.category")).toBeInViewport();
    await expect(page.locator("#answer")).toBeInViewport();

    await page.locator("#answer").fill("zorbelberry");
    await page.locator("#answer").press("Enter");
    await expect(page.getByRole("button", { name: "Yes, that!" })).toBeInViewport();
    await expect(page.locator("#answer")).toBeInViewport();
    await expectTidyLayout(page, "near miss");
  });
}

test("turning the phone mid-round keeps the round playable", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await startRun(page);
  await waitForRound(page, 1);
  for (const [width, height] of [[915, 412], [412, 915], [915, 412]] as const) {
    await page.setViewportSize({ width, height });
    await expectTidyLayout(page, `${width}×${height}`);
    await expect(page.locator("h1.category")).toBeInViewport();
    await expect(page.locator("#answer")).toBeInViewport();
    await expect(page.locator("#answer")).toBeFocused();
  }
});

/**
 * An iPhone does not resize the page for its keyboard: the keyboard covers the
 * bottom of the screen and Safari scrolls the page up, which used to push the
 * category off the top. Chromium cannot open an iPhone keyboard, so the test
 * stands in for Safari's visual viewport: the visible band of the page.
 */
test("with an iPhone keyboard open, the category and the answer box stay in the visible part of the screen", async ({ page }) => {
  await page.addInitScript(() => {
    const vv = new EventTarget();
    const state = { height: window.innerHeight, offsetTop: 0 };
    const props: Record<string, () => number> = {
      height: () => state.height,
      width: () => window.innerWidth,
      offsetTop: () => state.offsetTop,
      offsetLeft: () => 0,
      pageTop: () => state.offsetTop,
      pageLeft: () => 0,
      scale: () => 1,
    };
    for (const [key, get] of Object.entries(props)) Object.defineProperty(vv, key, { get });
    Object.defineProperty(window, "visualViewport", { get: () => vv, configurable: true });
    (window as unknown as { keyboard: (h: number, top: number) => void }).keyboard = (h, top) => {
      state.height = h;
      state.offsetTop = top;
      vv.dispatchEvent(new Event("resize"));
      vv.dispatchEvent(new Event("scroll"));
    };
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await startRun(page);
  await waitForRound(page, 1);

  const keyboard = async (h: number, top: number) => {
    await page.evaluate(([h, top]) => (window as unknown as { keyboard: (h: number, top: number) => void }).keyboard(h!, top!), [h, top]);
    // The layout follows on the next animation frame: wait for it before measuring.
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--vis-h")))
      .toBe(`${h}px`);
  };
  const expectInBand = async (top: number, height: number, selectors: string[]) => {
    for (const sel of selectors) {
      const box = (await page.locator(sel).first().boundingBox())!;
      expect(box, sel).not.toBeNull();
      expect(box.y, `${sel} top`).toBeGreaterThanOrEqual(top - 1);
      expect(box.y + box.height, `${sel} bottom`).toBeLessThanOrEqual(top + height + 1);
    }
  };

  // A big phone (about 430px left above the keyboard) and a small one (about 330px).
  for (const [height, top] of [[430, 300], [330, 360]] as const) {
    await keyboard(height, top);
    await expect(page.locator("html")).toHaveClass(/keyboard-open/);
    await expectInBand(top, height, [".score", ".icon-btn", ".fuse", "h1.category", ".rule", "#answer"]);
  }

  await keyboard(430, 300);
  await page.locator("#answer").fill("zorbelberry");
  await page.locator("#answer").press("Enter");
  await expect(page.getByRole("button", { name: "Yes, that!" })).toBeVisible();
  await expectInBand(300, 430, ["h1.category", ".feedback", ".near-actions", "#answer"]);

  // Keyboard closed: back to the normal layout (the whole 844px is visible again).
  await keyboard(844, 0);
  await expect(page.locator("html")).not.toHaveClass(/keyboard-open/);
  await expect(page.locator("h1.category")).toBeInViewport();
  await expect(page.locator("#answer")).toBeInViewport();
});

test("the fuse gets shorter after round 3 and the background stays plain", async ({ page }) => {
  test.setTimeout(60_000);
  await startRun(page);
  await waitForRound(page, 1);
  await expect(page.locator(".round-label")).toContainText("15 s fuse");
  await expect(page.locator(".fuse-length")).not.toHaveClass(/shorter/);
  await clearRounds(page, 1, 3);
  await waitForRound(page, 4);
  await expect(page.locator(".round-label")).toContainText("12 s fuse");
  await expect(page.locator(".fuse-length")).toHaveClass(/shorter/);
  // No coloured glow behind the potato in later rounds.
  const bg = await page.locator("main.game").evaluate((el) => getComputedStyle(el).backgroundImage);
  expect(bg).toBe("none");
});
