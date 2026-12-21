import AxeBuilder from "@axe-core/playwright";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { freshPlayer, SAMPLE, startRun, waitForRound, watchErrors } from "./helpers.ts";

test.beforeEach(async ({ page }) => freshPlayer(page));

test("home page loads with today's potato and no errors", async ({ page }) => {
  const check = watchErrors(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Hot Potato");
  await expect(page.getByRole("button", { name: "Light the fuse" })).toBeEnabled();
  await expect(page.getByRole("heading", { name: "How to play" })).toBeVisible();
  check();
});

test("pages are served with strict security headers", async ({ request }) => {
  for (const path of ["/", "/privacy", "/api/health"]) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(200);
    const h = res.headers();
    expect(h["content-security-policy"], path).toContain("default-src 'self'");
    expect(h["content-security-policy"], path).toContain("frame-ancestors 'none'");
    expect(h["content-security-policy"], path).not.toContain("unsafe-inline");
    expect(h["x-content-type-options"], path).toBe("nosniff");
    expect(h["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
    expect(h["cross-origin-opener-policy"], path).toBe("same-origin");
  }
});

test("security.txt is published", async ({ request }) => {
  const res = await request.get("/.well-known/security.txt");
  expect(res.status()).toBe(200);
  const body = await res.text();
  expect(body).toMatch(/^Contact: /m);
  expect(body).toMatch(/^Expires: \d{4}-/m);
});

test("no ladder content ships in the built site", () => {
  const dist = join(import.meta.dirname, "..", "..", "dist");
  const files = listFiles(dist).filter((f) => /\.(html|js|css|json|webmanifest|txt)$/.test(f));
  expect(files.length).toBeGreaterThan(3);
  const needles = SAMPLE.flatMap((c) => [c.title, ...c.answers.map((a) => a.canonical)]);
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const n of needles) expect(text.includes(n), `${n} in ${file}`).toBe(false);
  }
});

test("the privacy page explains the data and the rights", async ({ page }) => {
  const check = watchErrors(page);
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const text = await page.locator("main").innerText();
  for (const word of ["cookie", "delete", "export", "Vercel", "Neon"]) expect(text.toLowerCase()).toContain(word.toLowerCase());
  check();
});

test("the only cookie is the player id, set when a run starts, and nothing leaves for another site", async ({ page, context }) => {
  // This is the inventory on the privacy page: anything new here must be documented there first.
  const origins = new Set<string>();
  page.on("request", (r) => origins.add(new URL(r.url()).origin));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Light the fuse" })).toBeEnabled();
  await page.goto("/privacy");
  expect(await context.cookies()).toEqual([]);
  expect(await page.evaluate(() => Object.keys(localStorage).concat(Object.keys(sessionStorage)))).toEqual([]);

  await startRun(page);
  await waitForRound(page, 1);
  const cookies = await context.cookies();
  expect(cookies.map((c) => c.name.replace("__Host-", ""))).toEqual(["hp_pid"]);
  expect(cookies[0]).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/" });
  expect(cookies[0]!.expires).toBeLessThanOrEqual(Date.now() / 1000 + 400 * 86_400 + 60);
  expect(await page.evaluate(() => Object.keys(localStorage).concat(Object.keys(sessionStorage)))).toEqual([]);
  expect([...origins]).toEqual([new URL(page.url()).origin]);
});

test("unknown paths fall back to the app", async ({ page }) => {
  const res = await page.goto("/no-such-page");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("button", { name: "Light the fuse" })).toBeVisible();
});

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

for (const theme of ["dark", "light"] as const) {
  test(`the home page has no automatically detectable accessibility issues (${theme} theme)`, async ({ page }) => {
    if (theme === "light") await page.addInitScript(() => localStorage.setItem("hp_theme", "light"));
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Light the fuse" })).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });

  test(`the privacy page has no automatically detectable accessibility issues (${theme} theme)`, async ({ page }) => {
    if (theme === "light") await page.addInitScript(() => localStorage.setItem("hp_theme", "light"));
    await page.goto("/privacy");
    const results = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });
}

test("the page fits a phone screen without sideways scrolling", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Light the fuse" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("the home and privacy pages reflow at 320 px wide (WCAG 1.4.10)", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ["/", "/privacy"]) {
    await page.goto(path);
    await page.waitForLoadState("load");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(join(dir, e.name)) : [join(dir, e.name)],
  );
}
