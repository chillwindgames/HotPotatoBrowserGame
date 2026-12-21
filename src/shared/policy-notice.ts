/**
 * The in-game note about an important change to the privacy policy. The privacy
 * page promises one, so set POLICY_NOTICE in the same pull request as the change.
 *
 * Everyone sees it on the home and result screens for the first NOTICE_DAYS days.
 * Nothing is stored about who has seen it. An old notice hides itself, and stays
 * here until the next one replaces it.
 */
import { addDays } from "./dates.ts";

export interface PolicyNotice {
  /** First game day (UTC, YYYY-MM-DD) the note is shown. */
  from: string;
  /** What changes for the player, in one or two plain sentences. */
  summary: string;
}

export const NOTICE_DAYS = 30;

export const POLICY_NOTICE: PolicyNotice | null = null;

/** The note to show on the game day `today`, if any. */
export function activeNotice(today: string, notice: PolicyNotice | null = POLICY_NOTICE): PolicyNotice | null {
  if (!notice) return null;
  return today >= notice.from && today < addDays(notice.from, NOTICE_DAYS) ? notice : null;
}
