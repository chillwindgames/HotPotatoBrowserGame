import { expect, test } from "@playwright/test";
import { freshPlayer, waitForRound } from "./helpers.ts";

/**
 * CPU budget: the game must stay light on a mid-range phone. The phone's CPU is
 * simulated at a quarter of this machine's speed, and the main thread may be busy
 * at most 30% of the time while the fuse burns (it was 61% before the fuse and
 * clock were made cheaper; about 13% after).
 */
test("the main thread stays mostly idle while the fuse burns", async ({ page, context }, info) => {
  test.skip(info.project.name !== "phone", "measured once, on the phone profile");
  await freshPlayer(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const busy = async () =>
    (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration")!.value;

  await page.goto("/");
  await page.waitForTimeout(1000);
  const homeStart = await busy();
  await page.waitForTimeout(3000);
  const homeShare = ((await busy()) - homeStart) / 3;
  expect(homeShare, "home screen CPU share").toBeLessThan(0.05);

  await page.getByRole("button", { name: "Light the fuse" }).click();
  await waitForRound(page, 1);
  await page.waitForTimeout(500);
  const start = await busy();
  await page.waitForTimeout(4000);
  const share = ((await busy()) - start) / 4;
  expect(share, "live round CPU share").toBeLessThan(0.3);
});
