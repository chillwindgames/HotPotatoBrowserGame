# Domain, DNS and Cloudflare

How the game moves from `hot-potato-pearl.vercel.app` to `spudfuse.io`, under its new name, Spudfuse. Checked against the providers' documentation on 21 December 2026.

Status: **in progress**. Lauri chose `spudfuse.io` and the new name on 21 December 2026. The domain is added to Vercel (step 2) and its DNS records are in Cloudflare with the proxy off (steps 1 and 3). The .io registry still has to point the domain to Cloudflare before it works. `SITE_URL` is set to the old address until step 4, which keeps link previews and the redirect as they are.

## Recommendation

1. Buy the domain at **Cloudflare Registrar**, and use **Cloudflare DNS**, which comes with it for free.
2. Keep Cloudflare's proxy **off**: every record is set to **DNS only** (grey cloud). Players connect straight to Vercel, as they do today.
3. Use the bare domain as the address (`https://spudfuse.io`), with `www` redirecting to it. Vercel slightly prefers `www` as the main address because it can steer a CNAME faster than a fixed A record, but supports both. The shorter address suits share cards better.
4. Move **before promoting the game**, because the move resets streaks (see below).

### Why Cloudflare for the domain and DNS

| | Cloudflare Registrar and DNS | Vercel Domains and DNS |
| --- | --- | --- |
| Price | The registry's price, no markup | A cheaper first year for `spudfuse.io`, but dearer renewals |
| DNSSEC (protects against forged DNS answers) | Yes, one click | [Not supported](https://community.vercel.com/t/enabling-dnssec-for-domains-purchased-through-vercel/32427) |
| Owner's details in WHOIS | Hidden by default | Not checked |
| If the hosting account is lost or locked | The domain can still be pointed elsewhere | Domain and hosting are lost together |

The catch: a domain at Cloudflare Registrar [must use Cloudflare's nameservers](https://developers.cloudflare.com/registrar/faq/). Leaving Cloudflare DNS means moving the domain to another registrar.

Vercel Pro includes [one domain free for its first year](https://vercel.com/docs/domains/free-domain-with-pro), but not on `.io`.

### Why not Cloudflare's proxy

- **It would break rate limiting.** Limits use the player's IP address from Vercel's `x-vercel-forwarded-for`. Behind a proxy, Vercel [overwrites it and does not pass on the original address](https://vercel.com/docs/headers/request-headers), so many players would share one Cloudflare address and one limit. Reading Cloudflare's `CF-Connecting-IP` instead would be unsafe on its own, because anyone could call the `vercel.app` address directly and fake it.
- **Vercel [advises against it](https://vercel.com/docs/security/reverse-proxy).** It adds a network hop, weakens Vercel's bot protection, and can serve old pages after a release.
- **It adds a company that sees player data.** The proxy decrypts all traffic, including the player cookie and typed answers. Cloudflare would become a processor in the privacy page, README section 11.4, the [record of processing](privacy/ropa.md) and the [DPIA](privacy/dpia.md). Keeping decryption inside the EU is [an Enterprise add-on](https://developers.cloudflare.com/data-localization/regional-services/).
- **It could add cookies.** Cloudflare's bot features [set their own](https://developers.cloudflare.com/fundamentals/reference/policies-compliances/cloudflare-cookies/), and the privacy page promises exactly one.
- **It protects little that is not covered.** Vercel includes DDoS mitigation, attack mode, 3 custom firewall rules and 10 IP blocks even [on the Hobby plan](https://vercel.com/docs/vercel-firewall/vercel-waf/usage-and-pricing).

With DNS only, Cloudflare answers "where is this site?" and never receives the players' requests, cookies or answers. No change to the privacy page is needed for it.

Reconsider the proxy only if an attack gets past Vercel's own protection. Rate limiting and the privacy documents must be changed first.

## Steps

### 1. Buy the domain (Lauri)

1. Create a Cloudflare account on the free plan, and turn on two-factor authentication.
2. Under **Domain Registration**, register `spudfuse.io`. Check the renewal price, not only the first year. Keep auto-renew on.
3. Click the link in the registrant verification email. If it is ignored, the domain is put on hold and the site goes offline.
4. Under **DNS**, then **Settings**, turn on **DNSSEC**.

### 2. Add the domain to Vercel (Claude, done on 21 December 2026)

1. In the `hot-potato` project, add the domain and its `www` form, with `www` redirecting to the bare domain.
2. Read the DNS values Vercel asks for. They are specific to the project, so never copy them from a guide.
3. Set `SITE_URL` to the old address for Production. Without it, Vercel would put the new domain in link previews and `security.txt` as soon as it is added, before it works.

Do **not** use Vercel's own domain redirect on the `vercel.app` address. It would also redirect the API, which cuts off runs in progress, and [cron jobs do not follow redirects](https://vercel.com/docs/cron-jobs/manage-cron-jobs), so it could stop the daily job.

### 3. Add the DNS records in Cloudflare (Lauri)

| Type | Name | Value | Why |
| --- | --- | --- | --- |
| A | `@` | `216.150.1.1` | The site. **DNS only.** |
| A | `@` | `216.150.16.1` | The site. **DNS only.** |
| CNAME | `www` | `c6b3e34727c996c6.vercel-dns-017.com` | The `www` form. **DNS only.** |
| CAA | `@` | `0 issue "letsencrypt.org"` | Limits who may issue certificates to Vercel's authorities. Cloudflare [adds a few of its own](https://developers.cloudflare.com/ssl/edge-certificates/caa-records/) and shows a warning triangle about it, which is harmless |
| CAA | `@` | `0 issue "pki.goog"` | Vercel's first backup |
| CAA | `@` | `0 issue "sectigo.com"` | Vercel's second backup |
| MX | `@` | `.` with priority 0 | The domain receives no email |
| TXT | `@` | `v=spf1 -all` | Nobody may send email as this domain |
| TXT | `_dmarc` | `v=DMARC1; p=reject; adkim=s; aspf=s` | Receivers should reject such email |

Add no AAAA record: Vercel does not support IPv6. Privacy and security email stays at the current address. If it ever moves to this domain, the last three records must change first.

### 4. Switch over (Claude, after Lauri says go)

1. Check that the new address works over HTTPS: `/`, `/privacy`, `/api/health`, and one full run on a phone.
2. In Vercel, change `SITE_URL` for **Production** to `https://spudfuse.io`, with no path. Redeploy.
3. Check that the old address now redirects, and that an old challenge link (`/?c=...`) keeps its code.
4. Check that link previews and `security.txt` show the new address.
5. Check that `https://hot-potato-pearl.vercel.app/?stay=1` still opens the game, then add that link to the "Your rights" part of the privacy page for players who started before the move.
6. The next day, check in Vercel's logs that the daily job ran.
7. If the **Monitor** workflow is in use, set the GitHub repository variable `SITE_URL` to the new address, so it checks the right site. If an outside uptime monitor is set up (docs/operations.md), change its address too.
8. Update the address in this file, [`launch.md`](launch.md) and the repository's website field.

**To undo:** set `SITE_URL` back to `https://hot-potato-pearl.vercel.app` and redeploy. The redirect is temporary (307) so that browsers do not remember it. After a month without problems it can become permanent (308) in `src/server/old-address.ts`.

Keep the `vercel.app` address in the project for good, so that old links keep working.

## What the move means for players

| | After the move |
| --- | --- |
| Shared and challenge links | Keep working. Pages on the old address redirect and keep the link's code. |
| Runs in progress | Can be finished in the open tab. Reloading it leads to the new address and a new run. |
| Streaks, player name and today's run | **Start again.** Browsers tie the cookie to the exact address, so the new address sees a new player. |
| "Download" and "Delete my data" | Data from before the move stays under the old cookie. Opening the old address with `?stay=1` skips the redirect, so players can still download or delete it there. Otherwise it is deleted after 13 months as usual. |
| Sound, motion and theme settings | Return to the defaults |
| The game installed on a home screen | Opens the new address. Installing it again is cleaner. |

A one-time handover that carries the player id to the new address is possible, but it means passing an identifier between two sites. It is not worth that risk while there are few players. If the move happens after the game has grown, build and review the handover first.

The site already sends an HSTS header that covers subdomains, so every future subdomain must use HTTPS.

## The name

The game launched as "Hot Potato". It was renamed before being promoted because others already hold rights in that name. These are web search results, not legal advice:

- Thunderkick AB, a Swedish casino game maker with a slot game called "Hot Potato", has a US filing for HOT POTATO (serial 98251843) that covers downloadable computer games and online games. [One database](https://markinton.com/trademark/hot-potato-98251843) lists it as registered in October 2024. [Another](https://trademarks.justia.com/982/51/hot-98251843.html) shows an older, pending state, and says it is based on an EU filing from May 2023.
- Poof-Slinky has an [EU registration](https://www.trademarkelite.com/europe/trademark/trademark-detail/018152797/HOT-POTATO) for HOT POTATO covering games and toys (class 28).

A web search for "Spudfuse" on 21 December 2026 found no game, company or trademark with that name. The official registers, [EUIPO's eSearch](https://euipo.europa.eu/eSearch/) and the [USPTO's search](https://tmsearch.uspto.gov/), still need checking.

**Price:** about $32 for the first year and $50 a year after that at Cloudflare, according to a [third-party list](https://cfdomainpricing.com/) dated 20 December 2026. Vercel asks $14.99, then $66.70.

**The future of `.io`:** the ending belongs to the British Indian Ocean Territory, which the UK has agreed to hand to Mauritius. [It could be retired](https://en.wikipedia.org/wiki/.io) as a result, over at least five years. Check the news at each renewal.
