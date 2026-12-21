/**
 * Sends players from the first address (vercel.app) to the custom domain.
 * Off until SITE_URL is set to the custom domain. See docs/domain.md.
 */

/** The address the game launched on. Links shared before the move point here. */
export const OLD_HOST = "hot-potato-pearl.vercel.app";

/**
 * Opening the old address with ?stay=1 skips the redirect. The player cookie
 * cannot leave the old address, so this is how a player still reaches
 * "Download my data" and "Delete my data" for what was stored under it.
 */
export const STAY_PARAM = "stay";

export interface RedirectRoute {
  src: string;
  has: { type: "host"; value: string }[];
  missing: { type: "query"; key: string }[];
  status: number;
  headers: { Location: string };
}

/**
 * Redirects pages only, never /api or files. A run in progress on the old
 * address keeps talking to the API there, and Vercel's daily cron job does not
 * follow redirects, so a redirect of the whole host could break both.
 *
 * 307 (temporary) on purpose: browsers may keep a permanent redirect for good,
 * which would make the move impossible to undo.
 */
export function oldAddressRedirect(siteUrl: string | undefined): RedirectRoute[] {
  const value = siteUrl?.trim();
  if (!value) return [];
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || url.protocol !== "https:" || url.origin !== value.replace(/\/$/, "")) {
    throw new Error("SITE_URL must be an https address with no path, such as https://example.com");
  }
  if (url.host === OLD_HOST) return [];
  return [
    {
      src: "^/((?:index\\.html|privacy(?:\\.html|/)?)?)$",
      has: [{ type: "host", value: OLD_HOST.replaceAll(".", "\\.") }],
      missing: [{ type: "query", key: STAY_PARAM }],
      status: 307,
      headers: { Location: `${url.origin}/$1` },
    },
  ];
}
