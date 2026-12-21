import { describe, expect, it } from "vitest";
import { OLD_HOST, oldAddressRedirect, STAY_PARAM } from "../../src/server/old-address.ts";

const NEW = "https://potato.example";

/** Where a path on the old address goes, or null when it is served as usual. */
function target(path: string): string | null {
  const route = oldAddressRedirect(NEW)[0]!;
  const m = new RegExp(route.src).exec(path);
  return m ? route.headers.Location.replace("$1", m[1] ?? "") : null;
}

describe("redirect from the old address", () => {
  it("is off without a custom domain", () => {
    expect(oldAddressRedirect(undefined)).toEqual([]);
    expect(oldAddressRedirect("")).toEqual([]);
    expect(oldAddressRedirect(`https://${OLD_HOST}`)).toEqual([]);
  });

  it("sends pages to the same page on the new address", () => {
    expect(target("/")).toBe(`${NEW}/`);
    expect(target("/privacy")).toBe(`${NEW}/privacy`);
    expect(target("/privacy/")).toBe(`${NEW}/privacy/`);
  });

  it.each(["/api/state", "/api/cron/daily", "/sw.js", "/assets/main.js", "/art/calm.webp", "/.well-known/security.txt"])(
    "leaves %s alone",
    (path) => expect(target(path)).toBeNull(),
  );

  it("lets players stay on the old address to download or delete their data", () => {
    expect(oldAddressRedirect(NEW)[0]!.missing).toEqual([{ type: "query", key: STAY_PARAM }]);
  });

  it("matches only the old host, and stays temporary so it can be undone", () => {
    const route = oldAddressRedirect(`${NEW}/`)[0]!;
    const host = new RegExp(`^${route.has[0]!.value}$`);
    expect(host.test(OLD_HOST)).toBe(true);
    expect(host.test("potato.example")).toBe(false);
    expect(route.status).toBe(307);
  });

  it.each(["potato.example", "http://potato.example", "https://potato.example/play"])("refuses SITE_URL %s", (value) => {
    expect(() => oldAddressRedirect(value)).toThrow(/SITE_URL/);
  });
});
