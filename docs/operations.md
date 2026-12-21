# Operations: monitoring, logs and incidents

How we notice that something is wrong with the live game, and what to do then. The design is in [README section 13.3](../README.md#133-monitoring-and-logs).

## What watches the site

| Check | How often | What it covers | Who hears about it |
| --- | --- | --- | --- |
| **Monitor** workflow, quick | Every 30 minutes | Home page, security headers, no cookie on a plain visit, Redis, recent server errors | A GitHub issue titled "Live site check failed", assigned to the owner, which GitHub emails |
| **Monitor** workflow, full | Every 6 hours (02:23, 08:23, 14:23 and 20:23 UTC) | All of the above, plus the database, today's ladder, the daily job, days of ladders left, the privacy page and `security.txt` | Same issue |
| Outside uptime monitor (optional, not set up) | Every 5 minutes | `/api/health` | Email |
| Vercel notifications | As it happens | Failed deployments and usage limits, on by default | Email |

GitHub can start scheduled runs late, sometimes skips one when it is busy, and pauses schedules in a public repository after 60 days without activity. The workflow is therefore a safety net, not a minute-by-minute alarm.

Alert issues are public, like the repository. They hold only check names, never logs or player data. Do not paste logs into them.

### Adding a faster uptime monitor (owner)

UptimeRobot's free plan checks every 5 minutes and allows any use. It only requests a public address, so it receives no player data and is not a processor.

1. Create an account at <https://uptimerobot.com> with two-factor authentication.
2. Add an HTTP(S) monitor for `https://hot-potato-pearl.vercel.app/api/health`, every 5 minutes, with email alerts.

Point it only at `/api/health`, never at `/api/health/full`. The full check reads the database. Every 5 minutes, that would keep Neon awake all month (about 180 compute-hours, over the free plan's 100) and the game would be suspended.

### Checking by hand

```sh
npm run check:site -- https://hot-potato-pearl.vercel.app --full
```

Or run the **Monitor** workflow from the Actions tab, which always does the full check. When the game moves to its own domain, set the repository variable `SITE_URL` to the new address and update the outside monitor.

## What an alert means

| Alert | Meaning | What to do |
| --- | --- | --- |
| Could not be reached, or answered 5xx | The site or the API is down | Look at [Vercel's status](https://www.vercel-status.com) and the latest deployment. If a release caused it, use Instant Rollback. An API that answers "being set up" is missing a setting: the `config_error` log line names it. |
| `redis: down` | Upstash is unreachable. People can still play, on weaker in-memory rate limits | Check the Upstash console, including its monthly command limit. |
| `errors: high` | At least 3 server errors within 10 to 20 minutes | Open the Vercel logs **within the hour**, filter on `level:error`, and read the `event`, `path` and `error` fields. |
| `database: down` | Neon is unreachable. Nobody can play | Check the Neon console. A used-up free quota suspends it until next month; moving to the Launch plan brings it back. |
| `ladder: missing` | Today has no ladder. Nobody can play | Merge or reload ladders in the content repository. |
| `ladderStock: low` | Fewer than 3 days of ladders are left | Approve the next ladder pull request. |
| `dailyJob: late` | The daily job had not run by 02:00 UTC | Play is not affected, but inactive players are not being deleted. Look at Vercel, Observability, Schedules, Cron Jobs. Vercel does not retry a missed run. The next run catches up. |
| Missing header, or an early cookie | A release changed something the privacy page or README promises | Roll back, then fix. |
| `security.txt` expires | No production deployment for about 10 months | Redeploy `main`. |

A passing full check closes the issue by itself.

## Logs

- The game logs only server errors and one line per daily job, as JSON: `level`, `event`, and for errors `method`, `path` and `error`. Ordinary requests, wrong answers and rate-limit refusals are not logged.
- Every text field is redacted before it is written: player ids, IP and email addresses, web and database addresses, and tokens. Challenge codes are removed from paths.
- Vercel separately records each request (time, path and search parameters, status, browser user agent). On Hobby it shows logs for **1 hour**, on Pro for 1 day. Logs are not copied anywhere else, on purpose.
- Events: `api_error`, `no_ladder`, `database_unreachable`, `redis_unreachable`, `config_error`, `daily_job`.

If an incident needs evidence for longer than an hour, save only the lines that matter, privately, and delete them when it is closed.

## Personal data breach

A breach is any loss, leak or unauthorised change of player data, for example a leaked database address.

1. **Contain it.** Rotate the affected secret (Neon password, Upstash token, `CRON_SECRET`, `IP_HASH_SECRET`) and redeploy. Roll back if a release caused it.
2. **Write down** what happened, when it was noticed, which data and about how many players. Do this for every breach, even small ones (GDPR Article 33(5)), in a private place.
3. **Within 72 hours of noticing,** report it to the data protection authority (in Finland, the [Office of the Data Protection Ombudsman](https://tietosuoja.fi/en)), unless it is unlikely to put anyone at risk.
4. **If the risk to players is high,** tell them. The game holds no contact details, so that means a notice on the site.

## Regular checks

| When | What |
| --- | --- |
| Weekly on free plans | Usage in Vercel, Neon and Upstash against the limits in README section 13.1 |
| Every quarter | Restore the database to a test branch, and review who has access to each account |
| On any change to data, cookies or providers | README section 11, `privacy.html`, and both files in `docs/privacy/` |
