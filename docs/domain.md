# Domain, DNS and Cloudflare

How Hot Potato moves from `hot-potato-pearl.vercel.app` to its own address. Checked against the providers' documentation on 21 December 2026.

Status: **planned**. No domain has been bought. The redirect from the old address is built, and stays off until `SITE_URL` is set (step 4).

## Recommendation

1. Buy the domain at **Cloudflare Registrar**, and use **Cloudflare DNS**, which comes with it for free.
2. Keep Cloudflare's proxy **off**: every record is set to **DNS only** (grey cloud). Players connect straight to Vercel, as they do today.
3. Use the bare domain as the address (`https://example.com`), with `www` redirecting to it. Vercel slightly prefers `www` as the main address because it can steer a CNAME faster than a fixed A record, but supports both. The shorter address suits share cards better.
4. Move **before promoting the game**, because the move resets streaks (see below).

### Why Cloudflare for the domain and DNS

| | Cloudflare Registrar and DNS | Vercel Domains and DNS |
| --- | --- | --- |
| Price | The registry's price, no markup | Slightly higher on the names compared |
| DNSSEC (protects against forged DNS answers) | Yes, one click | [Not supported](https://community.vercel.com/t/enabling-dnssec-for-domains-purchased-through-vercel/32427) |
| Owner's details in WHOIS | Hidden by default | Not checked |
| If the hosting account is lost or locked | The domain can still be pointed elsewhere | Domain and hosting are lost together |

The catch: a domain at Cloudflare Registrar [must use Cloudflare's nameservers](https://developers.cloudflare.com/registrar/faq/). Leaving Cloudflare DNS means moving the domain to another registrar.

### The free domain with Vercel Pro

A paid Pro team can claim [one domain free for its first year](https://vercel.com/docs/domains/free-domain-with-pro). It covers 16 endings, including `.app`, `.dev`, `.live` and `.co`, but not `.day` or `.com`. Of the names below, `playhotpotato.app` and `hot-potato.app` have an eligible ending; Vercel's domain search shows **Free With Pro** if the offer applies. The choice is final, trials do not count, and renewal is at the normal price.

It saves about $10 once, and the domain would then have no DNSSEC and share an account with the hosting. So the recommendation stays Cloudflare. If an `.app` name is preferred anyway, claiming it free is reasonable: use Vercel's DNS instead of step 3's Cloudflare DNS, adding the same CAA, MX and TXT records there. It can be moved to another registrar after 60 days.

### Why not Cloudflare's proxy

- **It would break rate limiting.** Limits use the player's IP address from Vercel's `x-vercel-forwarded-for`. Behind a proxy, Vercel [overwrites it and does not pass on the original address](https://vercel.com/docs/headers/request-headers), so many players would share one Cloudflare address and one limit. Reading Cloudflare's `CF-Connecting-IP` instead would be unsafe on its own, because anyone could call the `vercel.app` address directly and fake it.
- **Vercel [advises against it](https://vercel.com/docs/security/reverse-proxy).** It adds a network hop, weakens Vercel's bot protection, and can serve old pages after a release.
- **It adds a company that sees player data.** The proxy decrypts all traffic, including the player cookie and typed answers. Cloudflare would become a processor in the privacy page, README section 11.4, the [record of processing](privacy/ropa.md) and the [DPIA](privacy/dpia.md). Keeping decryption inside the EU is [an Enterprise add-on](https://developers.cloudflare.com/data-localization/regional-services/).
- **It could add cookies.** Cloudflare's bot features [set their own](https://developers.cloudflare.com/fundamentals/reference/policies-compliances/cloudflare-cookies/), and the privacy page promises exactly one.
- **It protects little that is not covered.** Vercel includes DDoS mitigation, attack mode, 3 custom firewall rules and 10 IP blocks [on the Hobby plan](https://vercel.com/docs/vercel-firewall/vercel-waf/usage-and-pricing).

With DNS only, Cloudflare answers "where is this site?" and never receives the players' requests, cookies or answers. No change to the privacy page is needed for it.

Reconsider the proxy only if an attack gets past Vercel's own protection. Rate limiting and the privacy documents must be changed first.

## Steps

### 1. Buy the domain (Lauri)

1. Create a Cloudflare account on the free plan, and turn on two-factor authentication.
2. Under **Domain Registration**, register the domain. Check the renewal price, not only the first year. Keep auto-renew on.
3. Click the link in the registrant verification email. If it is ignored, the domain is put on hold and the site goes offline.
4. Under **DNS**, then **Settings**, turn on **DNSSEC**.

### 2. Add the domain to Vercel (Claude, after Lauri names the domain)

1. In the `hot-potato` project, add the domain and its `www` form, with `www` redirecting to the bare domain.
2. Read the two DNS values Vercel asks for. They are specific to the project, so never copy them from a guide.

Do **not** use Vercel's own domain redirect on the `vercel.app` address. It would also redirect the API, which cuts off runs in progress, and [cron jobs do not follow redirects](https://vercel.com/docs/cron-jobs/manage-cron-jobs), so it could stop the daily job.

### 3. Add the DNS records in Cloudflare (Lauri)

| Type | Name | Value | Why |
| --- | --- | --- | --- |
| A | `@` | From Vercel, step 2 | The site. **DNS only.** |
| CNAME | `www` | From Vercel, step 2 | The `www` form. **DNS only.** |
| CAA | `@` | `0 issue "letsencrypt.org"` | Only Vercel's certificate authorities may issue certificates |
| CAA | `@` | `0 issue "pki.goog"` | Vercel's first backup |
| CAA | `@` | `0 issue "sectigo.com"` | Vercel's second backup |
| MX | `@` | `.` with priority 0 | The domain receives no email |
| TXT | `@` | `v=spf1 -all` | Nobody may send email as this domain |
| TXT | `_dmarc` | `v=DMARC1; p=reject; adkim=s; aspf=s` | Receivers should reject such email |

Add no AAAA record: Vercel does not support IPv6. Privacy and security email stays at the current address. If it ever moves to this domain, the last three records must change first.

### 4. Switch over (Claude, after Lauri says go)

1. Check that the new address works over HTTPS: `/`, `/privacy`, `/api/health`, and one full run on a phone.
2. In Vercel, set `SITE_URL` to the new address for **Production** only, with no path, such as `https://example.com`. Redeploy.
3. Check that the old address now redirects, and that an old challenge link (`/?c=...`) keeps its code.
4. Check that link previews and `security.txt` show the new address.
5. Check that `https://hot-potato-pearl.vercel.app/?stay=1` still opens the game, then add that link to the "Your rights" part of the privacy page for players who started before the move.
6. The next day, check in Vercel's logs that the daily job ran.
7. If the **Monitor** workflow is in use, set the GitHub repository variable `SITE_URL` to the new address, so it checks the right site.
8. Update the address in this file, [`launch.md`](launch.md) and the repository's website field.

**To undo:** remove `SITE_URL` and redeploy. The redirect is temporary (307) so that browsers do not remember it. After a month without problems it can become permanent (308) in `src/server/old-address.ts`.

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

The site already sends an HSTS header that covers subdomains, so every future subdomain must use HTTPS. The `.day` and `.app` endings are HTTPS-only in browsers anyway.

## Names

Available on 21 December 2026. Prices are US dollars before tax, for the first year and then each renewal. Cloudflare prices come from a [third-party list](https://cfdomainpricing.com/) dated 20 December, so check the price at checkout.

| Name | Cloudflare | Vercel | Notes |
| --- | --- | --- | --- |
| **`hotpotato.day`** | 10.20, then 10.20 | 14.99, then 11.24 | First choice: the exact name, short, and says "daily" |
| `hotpotatodaily.com` | 11.17, then 11.17 | 11.90, then 11.90 | Best `.com` |
| `playhotpotato.app` | 8.20, then 14.20 | 9.99, then 15.00 | Easy to say aloud |
| `hot-potato.app` | 8.20, then 14.20 | 9.99, then 15.00 | The hyphen gets lost when spoken |
| `potatofuse.com` | 11.17, then 11.17 | 11.90, then 11.90 | If the game ever changes its name |
| `hotpotato.game` | Not checked for this name | 1,430 a year | Premium price, not worth it |

Taken: `hotpotato.app`, `.io`, `.gg`, `.fun`, `.games`, `.live`, `.xyz`, `.eu`, and `playhotpotato.com`, `hotpotatogame.com`.

**Trademarks:** check these before spending money on the brand. This is a search result, not legal advice.

- Thunderkick AB, a Swedish casino game maker with a slot game called "Hot Potato", has a US filing for HOT POTATO (serial 98251843) that covers downloadable computer games and online games. [One database](https://markinton.com/trademark/hot-potato-98251843) lists it as registered in October 2024. [Another](https://trademarks.justia.com/982/51/hot-98251843.html) shows an older, pending state, and says it is based on an EU filing from May 2023.
- Poof-Slinky has an [EU registration](https://www.trademarkelite.com/europe/trademark/trademark-detail/018152797/HOT-POTATO) for HOT POTATO covering games and toys (class 28).

The official registers to check are EUIPO's eSearch and the USPTO's TSDR.
