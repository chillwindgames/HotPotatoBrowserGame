import { activeNotice } from "../../shared/policy-notice.ts";
import { t } from "../strings.ts";

/** Tells players about an important privacy policy change; renders nothing otherwise. */
export function PolicyNote(props: { today: string }) {
  const notice = activeNotice(props.today);
  if (!notice) return null;
  return (
    <p class="banner policy-note" role="note">
      {notice.summary} <a href="/privacy">{t.policyNoteLink}</a>
    </p>
  );
}
