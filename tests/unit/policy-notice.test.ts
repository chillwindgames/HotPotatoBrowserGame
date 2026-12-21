import { describe, expect, it } from "vitest";
import { addDays, isIsoDate } from "../../src/shared/dates.ts";
import { activeNotice, NOTICE_DAYS, POLICY_NOTICE } from "../../src/shared/policy-notice.ts";

const notice = { from: "2027-03-01", summary: "Something important changed." };

describe("privacy policy notice", () => {
  it("shows from its first day for NOTICE_DAYS days, then hides itself", () => {
    expect(activeNotice("2027-02-28", notice)).toBeNull();
    expect(activeNotice("2027-03-01", notice)).toBe(notice);
    expect(activeNotice(addDays(notice.from, NOTICE_DAYS - 1), notice)).toBe(notice);
    expect(activeNotice(addDays(notice.from, NOTICE_DAYS), notice)).toBeNull();
  });

  it("shows nothing when no notice is set", () => {
    expect(activeNotice("2027-03-01", null)).toBeNull();
  });

  it("the notice in the code, if any, has a real date and a text", () => {
    if (POLICY_NOTICE === null) return;
    const { from, summary } = POLICY_NOTICE as typeof notice;
    expect(isIsoDate(from)).toBe(true);
    expect(summary.trim().length).toBeGreaterThan(10);
  });
});
