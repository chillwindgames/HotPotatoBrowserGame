# Record of processing activities

GDPR Article 30(1). Kept up to date with every change that touches personal data.
Last reviewed: 22 December 2026, after practice mode was added.

## Controller

- **Controller:** Lauri Törmä, a private person who runs Spudfuse under the name chillwindgames.
- **Contact:** the privacy address in [README section 17](../../README.md#17-contact).
- **Representative / DPO:** none required (no large-scale or special-category processing).

## Processing activities

### 1. Playing the daily game

| Item | Record |
| --- | --- |
| Purpose | Run the daily game: one run per player per day, server-side scoring, resuming a run, streaks. |
| Legal basis | Art. 6(1)(b), the service the player asks for. The cookie is strictly necessary (ePrivacy Art. 5(3)). |
| Data subjects | Players. |
| Personal data | Random player id (UUID v4, in the `__Host-hp_pid` cookie); runs (date, status, rounds cleared, accepted answers, server times, score, a share code, the guess count and any open near-miss suggestion for the current round, the result of the last answer for safe retries (runs from before 22 December 2026 may hold the whole last reply)); streak and perfect-day counters; first-played, last-played and last-seen dates; a mark on runs faster than a person can type (kept off the leaderboard, Art. 6(1)(f)). |
| Practice rounds | Played after a run has ended. Checked by the server and not stored. The state (day, round, fuse start, guess count, accepted answers) is a signed token in the browser tab's session storage (`hp_practice`), sent with each practice request and gone when the tab closes. It holds no player id. Strictly necessary for the practice the player asks for (ePrivacy Art. 5(3)). |
| Not collected | Name, email, age, location, device ids, wrong guesses, IP addresses in the database. |
| Recipients | Vercel (hosting), Neon (database). |
| Transfers | Stored in the EU (Frankfurt). Providers are US companies: EU-US Data Privacy Framework or Standard Contractual Clauses. |
| Retention | Player: until the player deletes it, or 13 months after the last run was started. Runs: 13 months after the run, also for people who still play. Both are enforced by the daily job. |
| Security | See [README section 12](../../README.md#12-security). |

### 2. Leaderboards and challenge links

| Item | Record |
| --- | --- |
| Purpose | Show daily rankings and let players challenge friends. |
| Legal basis | Art. 6(1)(b). |
| Data subjects | Players who finish a run. |
| Personal data | A random, unique player name given by the game (for example "Crispy Tater 4821"; players cannot choose or type one); score and round reached. |
| Recipients | Other players see player names, scores and rounds. Player ids are never shown. A challenge link shows only the name, score and round of that one run. A saved name that fails the current filter is shown as "Anonymous potato". |
| Retention | Same as the player id. |

### 3. Security and abuse prevention

| Item | Record |
| --- | --- |
| Purpose | Rate limiting, preventing scraping of answers and automated play. |
| Legal basis | Art. 6(1)(f), legitimate interest in a secure and fair game. |
| Personal data | IP address, used in memory only to compute a keyed hash that changes daily. The hash is a rate-limit counter key in Upstash Redis (or, if Redis cannot be reached, in the function's memory). The player id is part of the counter key for answers, data exports and deletions. Hosting request logs (Vercel): time, path, status, user agent. Error logs written by the game have player ids, IP addresses, email addresses, URLs and tokens removed; server errors are also counted per 10 minutes, as a number only. |
| Recipients | Upstash (rate-limit counters), Vercel (logs). |
| Retention | Rate-limit keys and error counts expire within one hour. Vercel logs: no more than 30 days (the dashboard shows 1 day). Logs are not copied elsewhere. |

### 4. Player rights requests and contact

| Item | Record |
| --- | --- |
| Purpose | Answer privacy and security emails. |
| Legal basis | Art. 6(1)(c) legal obligation for rights requests; Art. 6(1)(f) otherwise. |
| Personal data | Email address and message content. |
| Recipients | Proton AG (mail, Switzerland, adequacy decision). |
| Retention | Deleted 12 months after the request is closed. |

### 5. Settings on the device

The sound, calm-motion and theme preferences (`hp_muted`, `hp_calm_motion`, `hp_theme`) are kept in the
browser's local storage and are never sent to the server. No personal data is processed.

## Processors

| Processor | Service | Location | Safeguards |
| --- | --- | --- | --- |
| Vercel Inc. | Hosting, CDN, functions (`fra1`), logs | EU for functions; global CDN for static files | DPA, DPF / SCCs |
| Neon (Databricks, Inc.) | Postgres | EU (Frankfurt, `aws-eu-central-1`) | DPA, SCCs |
| Upstash Inc. | Redis rate limits | EU (Frankfurt, `eu-central-1`) | DPA, SCCs |
| Proton AG | Email | Switzerland | Adequacy decision |

**Processor agreements (21 December 2026):** Vercel's data processing agreement covers customers on its Pro
and Enterprise plans; the project has been on Pro since this date. Upstash's agreement is part of its terms
of service. Neon's is the Databricks agreement, which is part of the terms every Neon plan accepts by using it, Free
included; Neon does not say whether buying through the Vercel Marketplace changes that. Open: save a dated copy of all three.

## Change log

- 2026-12-22: practice mode added. Nothing new is stored on the server; one session storage item on the device.
- 2026-12-21: GDPR scan of the code, database and live site. Runs now expire after 13 months for everyone; tables locked to the owner role; the download covers every column, checked by a test; steps for email requests written down.
- 2026-12-21: streak dates and the too-fast mark written down; Neon's contracting company updated to Databricks, Inc.
- 2026-12-21: controller named (Lauri Törmä, private person) here and on the privacy page, as GDPR Article 13(1)(a) requires.
- 2026-12-21: monitoring added (error counts, redacted JSON logs, outside checks that send no player data); rate-limit counters keyed by player id, guess counts and stored replies written down; hosting moved to Vercel Pro so its data processing agreement applies.

- 2026-12-21: first record, written with the first playable version.
- 2026-12-21: player-chosen display names replaced by random names given by the game; no free text from players is processed.
- 2026-12-21: friend leagues removed (no league names, invite codes or memberships are processed); the theme setting added to activity 5; log redaction added to activity 3.
