# Record of processing activities

GDPR Article 30(1). Kept up to date with every change that touches personal data.
Last reviewed: 21 December 2026, for the first playable version.

## Controller

- **Controller:** the operator of Hot Potato (chillwindgames).
- **Contact:** the privacy address in [README section 17](../../README.md#17-contact).
- **Representative / DPO:** none required (no large-scale or special-category processing).

## Processing activities

### 1. Playing the daily game

| Item | Record |
| --- | --- |
| Purpose | Run the daily game: one run per player per day, server-side scoring, resuming a run, streaks. |
| Legal basis | Art. 6(1)(b), the service the player asks for. The cookie is strictly necessary (ePrivacy Art. 5(3)). |
| Data subjects | Players. |
| Personal data | Random player id (UUID v4, in the `__Host-hp_pid` cookie); runs (date, status, rounds cleared, accepted answers, server times, score, a share code); streak counters; last-seen date. |
| Not collected | Name, email, age, location, device ids, wrong guesses, IP addresses in the database. |
| Recipients | Vercel (hosting), Neon (database). |
| Transfers | Stored in the EU (Frankfurt). Providers are US companies: EU-US Data Privacy Framework or Standard Contractual Clauses. |
| Retention | Until the player deletes it, or 13 months after the last visit (deleted by the daily job). |
| Security | See [README section 12](../../README.md#12-security). |

### 2. Leaderboards, challenge links and friend leagues

| Item | Record |
| --- | --- |
| Purpose | Show daily rankings, let players challenge friends and run private leagues. |
| Legal basis | Art. 6(1)(b). |
| Data subjects | Players who finish a run; players who set a name or join a league. |
| Personal data | Optional display name (2 to 20 characters, filtered); score and round reached; league name, invite code and membership. |
| Recipients | Other players see display names, scores and rounds. Player ids are never shown. A challenge link shows only the name, score and round of that one run. League boards are visible to members only. |
| Retention | Name: until changed or deleted. Membership: until the player leaves or is deleted. Leagues left with no members are deleted by the daily job. |

### 3. Security and abuse prevention

| Item | Record |
| --- | --- |
| Purpose | Rate limiting, preventing scraping of answers and automated play. |
| Legal basis | Art. 6(1)(f), legitimate interest in a secure and fair game. |
| Personal data | IP address, used in memory only to compute a keyed hash that changes daily. The hash is a rate-limit counter key in Upstash Redis. Hosting request logs (Vercel). |
| Recipients | Upstash (rate-limit counters), Vercel (logs). |
| Retention | Rate-limit keys expire within one hour. Vercel logs: no more than 30 days. |

### 4. Player rights requests and contact

| Item | Record |
| --- | --- |
| Purpose | Answer privacy and security emails. |
| Legal basis | Art. 6(1)(c) legal obligation for rights requests; Art. 6(1)(f) otherwise. |
| Personal data | Email address and message content. |
| Recipients | Proton AG (mail, Switzerland, adequacy decision). |
| Retention | Deleted 12 months after the request is closed. |

### 5. Settings on the device

The sound and calm-motion preferences (`hp_muted`, `hp_calm_motion`) are kept in the
browser's local storage and are never sent to the server. No personal data is processed.

## Processors

| Processor | Service | Location | Safeguards |
| --- | --- | --- | --- |
| Vercel Inc. | Hosting, CDN, functions (`fra1`), logs | EU for functions; global CDN for static files | DPA, DPF / SCCs |
| Neon Inc. | Postgres | EU (Frankfurt, `aws-eu-central-1`) | DPA, SCCs |
| Upstash Inc. | Redis rate limits | EU (Frankfurt, `eu-central-1`) | DPA, SCCs |
| Proton AG | Email | Switzerland | Adequacy decision |

## Change log

- 2026-12-21: first record, written with the first playable version.
