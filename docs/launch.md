# Launch runbook

How Spudfuse goes from preview to a public production site. The steps marked **Lauri** need the owner's accounts; nobody else should hold these credentials. Secret values are entered only in the Vercel and GitHub settings pages, never in a file, an issue, a pull request or a chat.

Status: live since 21 December 2026 at <https://hot-potato-pearl.vercel.app>, and at <https://spudfuse.io> since that evening ([`domain.md`](domain.md)). All six steps below are done. The page stays as the record of how production was set up, and as the checklist for rebuilding it.

## 1. Database: Neon Postgres in Frankfurt (Lauri)

1. In Vercel, open the `hot-potato` project, then **Storage**, then **Create Database**, and choose **Neon**.
2. Pick the region **Europe (Frankfurt)**, `aws-eu-central-1`.
3. When it asks which environments to connect, tick **Production only**. Preview deployments must never get the production database (README section 12.3).
4. Vercel adds `DATABASE_URL` (pooled; the API uses it) and `DATABASE_URL_UNPOOLED` (direct; migrations and ladder loading use it) to Production.

## 2. Rate limits: Upstash Redis in Frankfurt (Lauri)

1. In the same **Storage** tab, create an **Upstash for Redis** database in **Frankfurt**, `eu-central-1`.
2. Connect it to **Production only**. Vercel adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`, which the API reads.

## 3. Secrets in Vercel (Lauri)

In **Settings**, then **Environment Variables**, add these for **Production** only and mark them **Sensitive**:

| Name | Value |
| --- | --- |
| `IP_HASH_SECRET` | A fresh random value: run `openssl rand -hex 32` and paste the output. |
| `CRON_SECRET` | Another fresh value from `openssl rand -hex 32`. Vercel sends it to the daily job. |
| `CONTACT_EMAIL` | The address for privacy and security requests. It appears on the privacy page and in `security.txt`. |

Production refuses to start if the database, Upstash or either secret (at least 32 characters) is missing.

## 4. Database secret for the content repository (Lauri)

1. In GitHub, open `HotPotatoContent`, then **Settings**, then **Environments**, and create an environment named `production`.
2. Optional but recommended: under **Deployment protection rules**, add yourself as a required reviewer, so every database change waits for your click.
3. Add an environment secret named `DATABASE_URL` whose value is the Neon **direct** connection string: the value of `DATABASE_URL_UNPOOLED` in Vercel (or, in the Neon console, the connection string with pooling turned off).

## 5. Set up the database and load ladders (Lauri or Claude, with Lauri's go-ahead)

1. In `HotPotatoContent`, open **Actions**, then **Set up database**, then **Run workflow**. It applies every migration from the game repository's `main`.
2. Merge the ladder pull request, or, if it is already merged, run **Load ladders** by hand. Tick *dry run* first to see the plan.
3. The log ends with how many days are ready after today. Keep at least 7.

To move ladders to other days, rename the files and change the `date` inside them. The load job runs with `--prune`, so approved future days whose file is gone are removed from the database; today and published days are never removed. Today's live ladder can only take title and rule fixes. That is how the first 14 ladders were moved from 28 December to launch day, 21 December 2026.

## 6. Switch production on (Claude, only after Lauri says go)

1. Clear the ignored build step: **Settings**, then **Git**, then **Ignored Build Step**, set to automatic. This is the only change to Vercel settings.
2. Redeploy `main` to production.
3. Check that `https://spudfuse.io/api/health` answers, the security headers are present, a full run works on a phone and on a desktop, the leaderboard shows the random name, and the privacy page shows the contact address.
4. If anything is wrong, use Instant Rollback in Vercel to go back to the previous production deployment. Do not roll back to a version from before the survival-first scoring (README section 8) on or after 23 December 2026: it would score the rest of that day by the old rules. Fix forward instead. Before the first launch there was none, so the fix then was to set the ignored build step again.

## Before launch, also check

- Two-factor authentication is on for GitHub, Vercel, Neon, Upstash and the contact mailbox (README section 12.3).
- In the game repository: secret scanning and push protection are on, and `main` requires a pull request with passing checks.
- `HotPotatoContent` is private, and nobody else has access.
- The free plans' limits (README section 13.1): Neon Free suspends the database if it runs out of compute hours, and Vercel Hobby (used at launch; the project moved to Pro the same day) pauses the site if it runs out of invocations. Moving to Neon Launch and Upstash pay-as-you-go before a public launch is recommended there, but is Lauri's decision.

## After launch

- **Monitoring and incidents:** see [`operations.md`](operations.md).
- **New ladders:** open a pull request in `HotPotatoContent`; merging it loads the ladders.
- **Game releases with a database migration:** run **Set up database** before merging the game pull request, so the schema is ready before the new code deploys. Migrations only add things, so the running version keeps working.
- **Custom domain:** planned, see [`domain.md`](domain.md).
- **Daily job:** Vercel runs `/api/cron/daily` once a day. It marks the day's ladder as published and deletes players inactive for 13 months and runs older than that. Approved ladders are playable even before it runs.
