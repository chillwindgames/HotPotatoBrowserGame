# Spudfuse

*Launched as "Hot Potato" and renamed in December 2026. The repositories, the Vercel project and the old address still use the old name.*

A daily browser word game: answer a ladder of 10 categories, from easy to very hard, before the fuse burns out. One miss and the potato explodes.

Phone first, sound on. One run per day, shareable results.

This README is the technical design. It covers how the game is built, how answers are kept secret, how player data is handled under the EU General Data Protection Regulation (GDPR), and how the service stays secure, reliable and cheap to run.

**Status:** the first playable version is built (see [section 16](#16-build-order) for what is in it and [section 18](#18-development) to run it). Where the code differs from the original design, the section says so in a note marked *As built*.

**Privacy and data questions:** chillwindgames@proton.me

---

## Contents

1. [Goals and quality bar](#1-goals-and-quality-bar)
2. [Game rules (summary)](#2-game-rules-summary)
3. [Architecture](#3-architecture)
4. [Frontend](#4-frontend)
5. [Backend API](#5-backend-api)
6. [Keeping questions and answers secret](#6-keeping-questions-and-answers-secret)
7. [Answer matching](#7-answer-matching)
8. [Scoring and anti-cheat](#8-scoring-and-anti-cheat)
9. [Data model](#9-data-model)
10. [Player identity](#10-player-identity)
11. [Privacy and GDPR](#11-privacy-and-gdpr)
12. [Security](#12-security)
13. [Reliability, scaling and operations](#13-reliability-scaling-and-operations)
14. [Content pipeline](#14-content-pipeline)
15. [Cost](#15-cost)
16. [Build order](#16-build-order)
17. [Contact](#17-contact)
18. [Development](#18-development)

---

## 1. Goals and quality bar

Spudfuse has its own gameplay, theme and wording. Everything around the gameplay should match the best daily web games (krillion.io is the reference point):

| Area | Bar |
| --- | --- |
| Frontend | Loads fast on a mid-range phone over 4G, feels native, works offline once loaded, accessible. |
| Backend | A day's ladder is always available at midnight UTC. A run is never lost because of a network blip. |
| Security | Answers cannot be read from the site, scores cannot be faked through the API, no known vulnerable dependencies. |
| Data transparency | Players can see, in plain language, exactly what is stored about them, and can export or delete it themselves. |
| Cost | Runs on free tiers at launch, and costs grow only with real traffic. |

Measurable targets:

- Largest Contentful Paint under 2.0 s and Interaction to Next Paint under 200 ms at the 75th percentile on mobile.
- Initial JavaScript under 70 kB gzipped.
- Lighthouse 95+ for Performance, Accessibility, Best Practices and SEO.
- WCAG 2.2 level AA.
- API availability of 99.9% per month; p95 answer check under 150 ms in Europe.

## 2. Game rules (summary)

- Every player gets the same ladder of 10 categories each day, from easy to very hard.
- Each round has a fuse of about 15 seconds. The player types one valid answer before it burns out.
- *As built:* the fuse gets shorter as the day goes on: 15 s for rounds 1 to 3, 12 s for rounds 4 to 6, 10 s for rounds 7 and 8, and 8 s for rounds 9 and 10 (`FUSE_TIERS` in `src/shared/rules.ts`). The server sets each round's deadline, the round label shows the fuse length, and screen readers hear "Shorter fuse" when it drops.
- Wrong answers are rejected and the player can retry while the fuse burns. If time runs out, the potato explodes and the run ends.
- No suggestions while typing. Matching on submit is forgiving, and near misses ask the player to confirm a correction.
- One run per day.
- *As built:* a player who blows up before round 10 can **keep playing for practice**: the remaining rounds, with the same fuses, where a miss just moves on to the next round. At the end every question of the day is listed. Practice never changes the score, streak, leaderboard, share text or daily stats ([section 8](#8-scoring-and-anti-cheat)).
- *As built:* friend leagues are left out of the first version (Lauri's decision, December 2026). The design below still mentions them where they may come back later; the API, database and app have no league code.
- Points per round = (base + speed bonus) × round number, plus a bonus for clearing all 10 rounds. Getting further always beats being faster ([section 8](#8-scoring-and-anti-cheat)).

## 3. Architecture

```
 Phone / browser (PWA)
   │  HTTPS only, same origin
   ▼
 Vercel edge (CDN, TLS, firewall, static assets)
   │
   ├── Static app: HTML, JS, CSS, SVG, audio   (no game content inside)
   │
   └── Serverless API routes (Node.js, EU region)
          │
          ├── Postgres  (Neon, EU region)    ladders, answers, runs, players, stats
          └── Redis     (Upstash, EU region) leaderboards, rate limits, round timers
```

- One origin serves both the app and the API, so no cross-origin requests and no third-party scripts are needed.
- All compute and storage run in EU regions (Vercel `fra1`, Neon `aws-eu-central-1`, Upstash `eu-central-1`), so player data stays in the EU at rest.
- The code is open in this public repository. Game content (categories and answers) is never stored here; see [section 6](#6-keeping-questions-and-answers-secret).

*As built:* the whole API is one Node.js function (`src/server/http.ts`, a single Web-standard `Request → Response` handler) deployed through Vercel's [Build Output API](https://vercel.com/docs/build-output-api) in `fra1`. One function keeps cold starts rare and stays far below the plan's function limits. Redis is used only for rate limits; leaderboards and round timers live in Postgres (see sections 8 and 9).

## 4. Frontend

- **Stack:** TypeScript, Vite and Preact. Preact keeps the bundle small while allowing a component model.
- **Rendering:** a static single-page app. The landing page is pre-rendered HTML so it appears before any JavaScript runs.
- **Animation:** the fuse, potato and explosion are SVG and CSS animations driven by `requestAnimationFrame`. No canvas or game engine is needed. The potato's face and sweat get more panicked as the round number rises.
- **Performance before graphics.** *As built:* low CPU use comes first. The round clock ticks 10 times a second (not every frame), the burning fuse is redrawn at most about 12 times a second from points worked out once, and there are no endless CSS animations, SVG filters or large blurs during a round. On a phone profile with the CPU slowed 4×, a live round keeps the main thread about 13% busy and the home screen under 1% (was about 62% during a round before this work). A browser test (`tests/e2e/performance.spec.ts`) fails if a round goes over 30% or the home screen over 5%. The fuse's sizzle loop ends when a round does, and the audio engine sleeps once a run is over, so the result screen uses no processor time for sound.
- **Loading.** *As built:* the page downloads only what it shows. The home screen needs one potato drawing; the nervous and panicked faces and the explosion load when a run starts, and the sunglasses from round 8. Text uses one variable font file (30 kB) for all weights. The app takes over the pre-rendered title and potato in place instead of redrawing them, and the line for the puzzle number is held open, so nothing blinks or moves while the server answers. Measured in December 2026 on a simulated phone (slow 4G, CPU slowed 4×, median of 5 visits), before and after this work: first visit 234 kB and 115 kB, 15 and 10 requests, Largest Contentful Paint 0.81 s and 0.63 s, load finished at 1.57 s and 0.95 s, layout shift 0.007 and 0. Fonts are deliberately not preloaded: it delayed the first paint by about 0.1 s in the same test. Browser tests check that the home page fetches only its own drawing and that the title stays put.
- **Sound:** Web Audio API, unlocked on the first tap as mobile browsers require. A mute toggle is always visible and remembered on the device. *As built:* every sound (tick, sizzle, correct, wrong, near miss, boom, perfect day) is synthesised in code, so there are no audio files to download.
- **Input:** one large text field that keeps focus between rounds, with autocomplete, autocorrect and spellcheck turned off so the keyboard does not suggest answers. Enter or a large button submits.
- **PWA:** a web app manifest and a service worker cache the app shell, so it loads instantly and can be added to the home screen. The service worker never caches API responses that contain game content. *As built:* the build (`vite.config.ts`) writes `sw.js` from `src/client/sw.js` with the list of files it made and a version that is a hash of them. Each version caches one complete, matching set of files, so the app opens offline after a single visit, old files are removed, and a deploy that does not change the app costs returning players no downloads.
- **Share card:** plain emoji text (for example `🥔🥔🥔🥔🥔💥 Round 6`) copied through the Web Share API or the clipboard. It contains no answers. An optional image or short clip of the explosion is generated on the device for short-video sharing. *As built:* the text card is done, with a speed row (🟢🟡🟠) and a challenge link; the image and clip export are not built yet.
- **Showing the score.** *As built:* the home screen explains the points in one line. During a round, a small sticker on the category card shows what the round is worth and the speed bonus still available, refreshed once a second (hidden on very short screens, and from screen readers, which would otherwise be interrupted). The result screen splits the score into rounds, speed and the perfect-day bonus, and says whether the player beat the challenge link they came from. It also has a chart of the round where finished runs ended, shown from 5 finished runs, and a leaderboard that always includes the player's own row, even when they are outside the top 10 or the cached board does not have them yet (`src/client/board.ts`).
- **Art:** a hand-inked cartoon style. The potato in four moods (calm, nervous, panicked, cooled) and the explosion were drawn with Canva's AI image tools, then cut out and exported as small WebP files in `src/client/art/`. The build puts a hash in each file name, so browsers can keep them for a year (a missing asset is never remembered). Until this work, a later Vercel route overrode the year-long caching and browsers rechecked every file on each visit. *As built:* the images are then roughened with `scripts/art/roughen.py` (fewer flat colour tones, a slightly wobbly hand-traced outline in dark ink, hard cut-out edges and a little speckle) so they look less polished and more hand-made. The rest of the look (a tiny paper-grain tile, wobbly torn-paper borders, offset shadows, the fuse) is CSS and inline SVG. Headings and the logo use Permanent Marker for a rough hand-lettered feel; body text and the timed category title use Fredoka, which is easier to read at speed. Both fonts are self-hosted.
- **Background:** *As built:* the page background is the same in every round. An earlier coloured glow that grew behind the potato in the late rounds was removed; the rising heat now shows only in the potato's face, the fuse and the sound.
- **Theme:** *As built:* dark ("night kitchen") by default, with a light theme in Settings. The choice is stored on the device (`hp_theme` in local storage) and applied by a tiny same-origin script, `public/theme.js`, before the page paints, so there is no flash of the wrong theme and no inline script.
- **Accessibility:** full keyboard play, visible focus, screen reader announcements for round start, time warnings and results, a reduced-motion mode that calms the shaking, and colour contrast that meets AA.

  *As built* (reviewed against WCAG 2.2 AA in December 2026):
  - Keyboard: every action works from the keyboard. Enter submits and also confirms a near-miss suggestion. Dialogs are native `<dialog>` elements, so focus moves in and is trapped, and Escape closes them.
  - Focus: a 3 px dashed focus ring on every control, at least 3:1 against both themes.
  - Contrast: all text pairs are at least 4.5:1 in both themes (most are over 7:1). The light theme uses darker red and orange for text and focus rings for this reason.
  - Screen readers: one polite live region announces the round and category, the 5-seconds-left warning, correct, wrong and near-miss results. The score and decorative art are hidden from it, and each screen has one `h1`.
  - Target size: buttons are at least 40 px tall and icon buttons 44 px, above the 24 px minimum of WCAG 2.5.8.
  - Motion and flashing: calm motion follows the system "reduce motion" setting by default and can be changed in Settings. Nothing flashes: the explosion has no screen flash, and the page background never changes colour.
  - Sound: never plays before the first tap, and a mute button is always visible.
  - Zoom, reflow and orientation: the page can be zoomed and works in portrait and landscape. On short screens (a phone turned sideways, an open keyboard, or 200 to 400% zoom) the potato drawing shrinks, and below 340 px of height it is hidden, so the category, the fuse and the answer box stay on screen together. These sizes follow the height the player can actually see, measured by `src/client/viewport.ts` from the browser's visual viewport, because an iPhone keyboard covers the bottom of the page without resizing it and Safari scrolls the page up under the top of the screen. While such a keyboard is open, the game is pinned to the visible part of the screen, so the category stays in view while the player types. The answer bar has a solid background so a near-miss prompt is never drawn over the potato, and the round dots shrink so the score never runs under the sound and settings buttons. `tests/e2e/layout.spec.ts` checks phones sideways, 280 to 768 px wide screens, 200% zoom and 400% zoom (320 × 256, WCAG 1.4.10) for sideways scrolling, controls pushed off screen and overlapping controls, checks that turning the phone mid-round keeps the round playable, and checks, with a stand-in for Safari's visual viewport, that with an iPhone keyboard open the score, fuse, category, near-miss prompt and answer box all stay in the visible part of the screen.
  - Timing: the fuse is the game, so it falls under the real-time exception of WCAG 2.2.1 (Timing Adjustable). Wrong answers do not end the run, and the 5-seconds-left warning is spoken.
  - Automated checks: axe (WCAG 2.0 to 2.2 A and AA rules) runs in the browser tests on the home page, the privacy page, a live round and the result screen, in both themes. It finds no issues.
- **Localisation-ready:** all text in one strings file. English at launch.
- **Testing:** unit tests with Vitest, end-to-end tests with Playwright on phone-sized viewports, and Lighthouse checks in continuous integration. *As built:* Vitest and Playwright (phone and desktop, with automated axe accessibility checks) run in GitHub Actions; Lighthouse is not in CI yet.

## 5. Backend API

Serverless routes under `/api`. All responses are JSON and carry `Cache-Control: no-store` unless marked cacheable.

*As built*, the routes are:

| Method and route | Purpose |
| --- | --- |
| `GET /api/health` | Quick health check for uptime monitoring: Redis and recent server errors. Answers 503 when something is wrong. Never touches the database. |
| `GET /api/health/full` | Full health check: also the database, today's ladder, the daily job and the days of ladders left (section 13.3). |
| `GET /api/run/state` | Today's date and puzzle number, the server clock, and the player's run if they have one (to resume after a reload). |
| `POST /api/run/start` | Starts today's run, or returns the existing one: one run per player per day. Returns only round 1's category title, with the server time the fuse lights. |
| `POST /api/run/answer` | Checks one typed answer for the current round. Returns `correct`, `wrong`, `near_miss` with a suggested correction, or `too_late`. A correct answer also returns the next round's category and when its fuse lights, so there is no separate "start round" call. |
| `POST /api/run/confirm` | Accepts or rejects a suggested correction. |
| `POST /api/run/timeout` | The client reports that the fuse ran out. The server ends the round only if its own clock agrees. |
| `POST /api/practice/start` | After an exploded run: starts practice at the round after the one it ended on, or picks it up again from the browser's token. Reads the run once; writes nothing. |
| `POST /api/practice/answer`, `/confirm`, `/timeout` | The same as the `run` routes, for practice. They take the latest token and return a new one, and use no database query. |
| `GET /api/stats/today` | Daily stats: players, the killer round and how far players got. Cacheable for 60 s. |
| `GET /api/leaderboard` | Today's global top 50. No player ids. Cacheable for 30 s. |
| `GET /api/challenge/:code` | Resolves a challenge link to the challenger's player name and score for that day. |
| `GET /api/me` | Everything stored about the player (data export, downloaded as JSON). |
| `DELETE /api/me` | Deletes the player and all their data, and clears the cookie. |
| `GET /api/cron/daily` | Daily maintenance job (publishing and data retention). Needs the `CRON_SECRET` bearer token. |

The run's result (score, round breakdown, rank, streak and a sample of valid answers) is part of the run object once the run ends, so there is no separate result route.

All input is validated with a schema (Zod), and requests over 2 KB are rejected. State-changing routes accept only `application/json` from the game's own origin.

## 6. Keeping questions and answers secret

The website source code, bundles, network traffic before a round, and this repository contain no categories or answers.

- **Content is stored outside this repository.** Ladders live in a separate private content repository and in Postgres. This repository is public, so it only holds code and a few fake test ladders.
- **The browser gets one category at a time.** A round's category title is sent only when that round starts. Future categories are never sent.
- **Answer lists never reach the browser during play.** Every answer is checked on the server. The client only learns whether an answer was right, wrong or a near miss, and the near-miss suggestion.
- **Limited reveal after the run.** After a run ends, the player sees a sample of valid answers for the rounds they reached, not the full lists. *As built:* practice follows the same rules: one question at a time, checked on the server, and samples only once every practice round is over. This does mean that anyone who loses can see all 10 of the day's questions, so someone could look ahead in a second browser and then play for real. A second browser could always see the rounds it reached; practice removes the need to answer them. Full answer lists for a day are published in the archive only after that day ends at midnight UTC.
- **Throttled checking.** Answer checks are rate limited per player and per IP address, so the answer lists cannot be scraped by guessing. *As built:* 60 checks per minute per player, at most 25 guesses per round, and at most 20 new players per hour per IP address.
- **Nothing in caches.** Content responses are `no-store` and are excluded from the service worker and CDN caches.
- **Least-privilege access.** The API's database role can read only the current day's content. Future ladders sit in a table only the publishing job can read. *As built:* the API selects only the requested day's ladder, but separate database roles are not set up yet; they are a manual step before launch (section 12.3).
- **Tested.** A browser test builds the site and checks that no category title or answer from the development ladder appears in any HTML, JavaScript, CSS or other shipped file.

## 7. Answer matching

Matching runs on the server, in this order:

1. **Normalise:** Unicode NFKD, strip accents, lowercase, trim, collapse spaces, remove punctuation and leading articles (`the`, `a`, `an`).
2. **Canonical forms:** singular and plural, `&` and `and`, digits and Roman numerals (`George 3` = `George III`), and common spelling variants (`colour` and `color`).
3. **Aliases:** each answer has a list of accepted aliases written by the content editor.
4. **Exact match** against the normalised answers and aliases gives `correct`.
5. **Typo tolerance:** Damerau-Levenshtein distance, scaled by length (0 edits up to 3 letters, 1 edit up to 7, 2 edits beyond). A single close match gives `near_miss` with the correct spelling, which the player confirms.
6. **Category rule:** each category has a written edge-case rule (for example, whether a co-monarch counts) that the editor applies when building the list. It is an editor's note: players see only the title, and the API never sends the rule, so any condition a player needs belongs in the title.

Normalised answer sets are loaded into memory per serverless instance for the current day, so checks do not hit the database on every keystroke.

*As built* (`src/server/match.ts`): besides the steps above, matching expands `St` and `Mt`, ignores apostrophes and spaces inside names, and treats ordinals and Roman numerals as numbers only after the first word (so `Bartholomew 3` matches `Bartholomew III`, but the band `III` is not a number). Digits must match exactly, so `1990` is never a typo of `1991`. A near miss needs a single closest answer; a tie gives `wrong`. The content validator rejects a ladder where two answers in one category normalise to the same key. The ladder cache holds a day for 5 minutes per instance.

*As built:* each category can also list **rejects**, common wrong guesses that sit a letter or two from a right answer (in the fake sample's terms: `Plimmed` is a different, wrong thing that is one letter from the answer `Plimmet`). A reject, or a typo at least as close to a reject as to the nearest answer, is simply `wrong`, so the game never asks "Did you mean Plimmet?" and waves a wrong guess through. The validator refuses a reject that is also an accepted answer.

## 8. Scoring and anti-cheat

The server is the only source of truth for time and score.

- The server stores the start time of each round and the time each answer arrives. The speed bonus is computed from server times, with a small allowance for network delay.
- The fuse length is enforced on the server. An answer after the fuse plus the allowance is rejected, whatever the client shows.
- The client animates the score for feel, but the saved score is the one the server computes.
- A player can have only one run per day, enforced by a unique database key on player and date.
- Rate limits per player, IP address and route are kept in Redis.
- Scores that are statistically impossible (for example, every answer under 300 ms) are flagged and kept off the leaderboard until reviewed.

*As built*, scoring is **survival first**. The numbers live in `src/shared/rules.ts` and are used by both the server (which decides) and the app (which explains them):

| | Puzzles from 23 December 2026 (`SCORING_V2`) | Launch puzzles, 21 and 22 December (`SCORING_V1`) |
| --- | --- | --- |
| Points for clearing a round | 200 × round number | 100 × round number |
| Speed bonus | Up to 40 × round number (20% more) | Up to 100 × round number (100% more) |
| Time that costs no speed bonus | The first 2 s of each fuse, for reading the category | The first 250 ms |
| Speed bonus reaches zero | When the fuse burns out | 250 ms after the fuse burns out |
| Confirmed near miss is timed from | When it was typed | When it was confirmed |
| Clearing all 10 rounds | 1,800 | 500 |
| Best possible day | 15,000 | 11,500 |

- **Getting further always beats being faster.** The bonus is small enough that n + 1 slow rounds always outscore n instant ones, so the leaderboard agrees with the round on the share card. Speed decides between players who cleared the same number of rounds. At launch a player who blew up on round 10 could score up to 9,000 while a slow player who cleared all 10 rounds got about 6,000. A unit test checks this rule for every round.
- **Typos cost no points.** The player knew the answer when they typed it, so the time spent on "Did you mean…?" does not lower the bonus. The fuse still burns meanwhile. The typing time is kept in the run's `pending` field until the suggestion is answered.
- **A day never mixes two scorings.** The scoring is chosen by the run's puzzle date (`SCORING_V2_FROM`), not by when the code was deployed. To change scoring again, add a new version with a future start date; never edit a version that has been played. Once `SCORING_V1` days no longer matter, it can be removed.
- The speed bonus is a share of each round's own fuse, so a short fuse does not earn less.

Answers are accepted up to 1.5 s after the fuse to cover network delay. Each round's fuse lights at a server time sent with the category (2 s after the start, 1.8 s after each correct answer), so the countdown animation and the server agree. A run is flagged when 3 or more rounds are answered in under 400 ms. Every write is a compare-and-set on a version number, so two tabs cannot race each other.
- Leaderboard writes happen only on the server after a run is finished.

**Practice cannot touch a score.** *As built* (`src/server/practice.ts`): practice never writes to the database, and an API test compares everything stored, the leaderboard, the stats and the challenge link before and after. The state of a practice session (date, first round, fuse start, guess count, and which answers were accepted) is a small token that the browser keeps and sends back. It is signed with `IP_HASH_SECRET` over the player id and the state, so it cannot be edited, used by another player or used to skip to a later question. Guesses share the real run's limit of 60 a minute. An old token can be sent again to retry a practice round, which gains nothing. Coming back after a reload gives the current round a fresh fuse. Practice under way at midnight UTC may be finished.

## 9. Data model

Postgres tables (simplified):

| Table | Main fields |
| --- | --- |
| `ladder` | `date`, `status` (draft, approved, published), `published_at` |
| `category` | `ladder_date`, `round`, `title`, `rule`, `difficulty` |
| `answer` | `category_id`, `canonical`, `aliases[]` |
| `player` | `id` (random UUID), `display_name` (*as built:* a random, unique name given by the game, see section 10), `created_at`, `last_seen_date` |
| `run` | `player_id`, `date`, `rounds_cleared`, `score`, `finished_at` |
| `run_round` | `run_id`, `round`, `started_at`, `answered_at`, `accepted_answer`, `points` |
| `league`, `league_member` | `league_id`, `name`, `invite_code`, `player_id` (*not built*: friend leagues are left out for now) |
| `daily_stats` | `date`, counts per round reached (aggregated, no player ids) |

Redis keys: `lb:global:{date}` and `lb:league:{id}:{date}` (sorted sets), `rl:{scope}:{key}` (rate limits). Every Redis key has an expiry.

Database migrations are versioned in this repository and run in continuous integration.

Only the owner role can use the tables: row-level security is on with no policies, so any other role sees nothing (`db/migrations/004_lock_tables.sql`). This keeps Neon's Data API out even if it is switched on.

*As built* (`db/migrations/001_initial.sql`):

- `category.rejects` holds the known wrong guesses (section 7), and `answer.position` keeps each category's answers in the order the editor wrote them (`db/migrations/003_ladder_content.sql`).
- Round details are a small JSON array on the `run` row instead of a `run_round` table, so each API call is one read and at most one write. The row also holds the pending near-miss suggestion, the attempt count, the last request id and its outcome (for safe retries; the rest of the response is rebuilt from the row, which keeps up to about 3 kB per run out of the database), a share code for challenge links, and an `expires_at` time after which an abandoned run counts as exploded.
- Streaks, best streak and perfect days are counters on `player`.
- There is no `daily_stats` table yet. Stats are computed from `run` with an index on date and score and cached at the CDN for 60 s.
- Redis holds only rate-limit counters (`rl:{scope}:{key}`) and server error counts (`mon:err:{window}`), each with an expiry. Leaderboards are read from Postgres and cached at the CDN for 30 s, which is cheaper at launch scale than keeping sorted sets in step. If Redis is unreachable, each function instance falls back to its own in-memory limits, so limits never switch off and play continues. Production refuses to start without Upstash configured.

## 10. Player identity

- **No sign-up to play.** On first visit the server creates a random player id (UUID v4). It contains nothing about the person.
- The id is kept in one first-party cookie (`hp_pid`) with `Secure`, `HttpOnly`, `SameSite=Lax` and `__Host-` prefix, valid for 400 days from the last run started. A copy in local storage helps restore it if the cookie is cleared. *As built:* there is no local storage copy. The cookie is `HttpOnly`, so scripts cannot read it, and a copy readable by scripts would undo that protection. The id is created only when the player starts their first run, not on a plain visit.
- This lets the game enforce one run per day and keep streaks. It is strictly necessary for the service the player asked for, so it needs no consent banner (ePrivacy Directive, Article 5(3)). A browser test (`tests/e2e/site.spec.ts`) fails if any other cookie or stored value appears on a visit or in a run, if the cookie is set before a run starts, or if a page contacts another site.
- **Optional sign-in (later):** email magic link or passkey, only to keep streaks across devices. It will be opt-in and will only store the email address needed to sign in.
- **Player names:** *as built*, players cannot choose or type a name. When a player starts their first run, the server gives them a random name such as "Crispy Tater 4821": an adjective, a kitchen or potato word, and a 4-digit number (`src/server/player-names.ts`, about 13 million combinations, drawn with the platform's secure random source). A unique database index (`db/migrations/002_player_names.sql`) makes sure no two players share a name; on the rare clash the server draws again, up to five times. The word lists are hand-picked to be friendly, and every generated name is also passed through the display-name filter (section 12.2). The name is shown to the player on the result screen, highlighted on the leaderboard, and used on challenge links. It is never chosen by a person, so it cannot be offensive, impersonate anyone, or identify the player. This replaces the earlier optional, player-chosen display name (removed in December 2026 at Lauri's request; `POST /api/me/name` no longer exists).

## 11. Privacy and GDPR

Spudfuse is designed to collect as little as possible. Privacy by design and by default (GDPR Article 25) is a hard requirement for every feature.

### 11.1 Controller and contact

The controller is Lauri Törmä, a private person who runs Spudfuse under the name chillwindgames. For any question about personal data, or to use any of the rights below, email **chillwindgames@proton.me**. Requests are answered within one month (GDPR Article 12(3)).

### 11.2 What we store, why, and for how long

| Data | Purpose | Legal basis | Retention |
| --- | --- | --- | --- |
| Random player id (cookie) | One run per day, streaks, leaderboard entry | Performance of the service the player requests (Art. 6(1)(b)) | Until deleted by the player, or 13 months after the last run is started |
| Guess count and any open "did you mean" suggestion in the current round, and the result of the last answer (runs from before 22 December 2026 may hold the whole last reply) | Guess limit, resuming a run, safe retries | Art. 6(1)(b) | Part of the run, same as the player id |
| Rate-limit counters that use the player id | Preventing automated guessing | Legitimate interest in a fair and secure game (Art. 6(1)(f)) | In Redis, at most one hour |
| Runs, round times and scores | Scoring, leaderboards, streaks, stats | Art. 6(1)(b) | 13 months after the run (also for people who still play), or until deleted by the player |
| Random player name, given by the game | Leaderboards and challenge links | Art. 6(1)(b) | Same as the player id |
| Typed wrong answers | Not stored. Only the accepted answer is saved. | None needed | Not stored |
| IP address | Security, rate limiting, abuse prevention | Legitimate interest in keeping the service secure (Art. 6(1)(f)) | Never stored by the game. Rate-limit keys use a keyed hash of the address that changes every day and expire within an hour. Hosting logs keep it for no more than 30 days. The hosting dashboard shows them for one day (section 13.3). |
| Settings on the device (sound on or off, calm motion, light or dark theme) | Remembering the player's choices | Strictly necessary for the requested service | In the browser's local storage until the player clears it. Never sent to the server. |
| Optional sign-in email (later) | Restoring a player across devices | Art. 6(1)(b) | Until the account is deleted |
| Emails sent to the contact address | Answering the request | Art. 6(1)(c) legal obligation, or Art. 6(1)(f) | Deleted 12 months after the request is closed |

Daily stats are aggregated counts with no player ids, so they are not personal data.

We do **not**:

- use advertising, tracking or social media cookies or pixels,
- load third-party scripts, fonts or embeds (all assets are self-hosted),
- sell or share data with anyone for marketing,
- profile players or make automated decisions with legal effect,
- ask for name, age, location or any special category of data.

*As built:* there is no product analytics. The daily stats, counted from runs on the server, answer how many people play and where they fail. Browser crash reports are left out too: reading them from a player's device is not strictly necessary for the game, so it would need consent.

Product analytics, if added, will be cookieless and aggregated (for example Vercel Web Analytics), and will be listed here before it goes live.

### 11.3 Player rights

Players can use all GDPR rights: access (Art. 15), rectification (Art. 16), erasure (Art. 17), restriction (Art. 18), portability (Art. 20) and objection (Art. 21). Most of these are self-service in the game's **Settings → Your data** screen:

- **Download my data:** a JSON file of everything stored about the player (`GET /api/me`).
- **Delete my data:** removes the player, runs and leaderboard entries from the database immediately (`DELETE /api/me`). Cached copies of the leaderboard or a challenge link can last about six minutes. Backups age out within 7 days.
- **Rectification:** the player name is random and holds nothing about the person; a player who wants a new one can delete their data and play again.

Requests by email, including from people who have lost their cookie (Article 11), follow [`docs/operations.md`](docs/operations.md#data-requests-by-email).

Anything else can be requested at chillwindgames@proton.me. Players can also complain to their national data protection authority.

### 11.4 Processors and transfers

| Processor | Role | Data location |
| --- | --- | --- |
| Vercel Inc. | Hosting, CDN, serverless functions, logs | EU region for functions; global edge network for static files |
| Neon (Databricks, Inc.) | Postgres database | EU (Frankfurt) |
| Upstash Inc. | Redis for rate limits and error counts (*as built*; leaderboards are in Postgres) | EU (Frankfurt) |
| Proton AG | Contact email | Switzerland (EU adequacy decision) |

Each processor must be bound by a data processing agreement under GDPR Article 28. [Vercel's agreement](https://vercel.com/legal/dpa) covers customers on its Pro and Enterprise plans; the game is on Pro. Vercel, Neon and Upstash are US companies. Transfers are covered by the EU-US Data Privacy Framework where the company is certified, and by Standard Contractual Clauses otherwise. Any new processor is added to this table before it receives data.

### 11.5 Children

The game does not ask for age, so every player gets the protection a child needs: no name, email or location is asked for, players cannot type a name (the game gives each one a random name), there is no chat or messaging, and there are no ads or purchases. The privacy page tells parents how to see or erase what is stored and how to reach us. The reasoning, including the UK Children's Code and the US COPPA rule, is in the [impact assessment](docs/privacy/dpia.md#4-children). If optional sign-in is added, it will require users to confirm they are old enough to consent in their country (GDPR Article 8, 13 to 16 depending on the member state).

### 11.6 Accountability

- **Important policy changes** (a new kind of data, purpose or company) are announced in the game for 30 days, as the privacy page promises: set `POLICY_NOTICE` in `src/shared/policy-notice.ts` in the same pull request. The note goes to everyone and stores nothing about who has seen it.
- A record of processing activities (Art. 30) is kept in [`docs/privacy/ropa.md`](docs/privacy/ropa.md).
- A short data protection impact assessment is kept in [`docs/privacy/dpia.md`](docs/privacy/dpia.md). Processing is low risk, but the assessment is updated whenever a feature touches personal data.
- Personal data breaches are reported to the supervisory authority within 72 hours where required (Art. 33), and to affected players where the risk is high (Art. 34).
- A plain-language privacy policy page and a cookie page in the game are generated from this section, and every change to them is tracked in this repository's history. *As built:* one page, [`privacy.html`](privacy.html) (served at `/privacy`), covers both. It is written by hand from this section; the contact address is filled in at build time from the `CONTACT_EMAIL` setting.

## 12. Security

The security baseline follows the OWASP Application Security Verification Standard (ASVS) 4.0 level 2 and the OWASP Top 10, with practices aligned to ISO/IEC 27001 controls. Spudfuse is not certified against these standards. They are the checklist each release is reviewed against.

### 12.1 Transport and browser

- HTTPS only, with HSTS (`max-age=63072000; includeSubDomains; preload`) and TLS 1.2 or higher.
- Strict Content Security Policy: `default-src 'self'`, no inline scripts, no `eval`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'none'`.
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a restrictive `Permissions-Policy`, and `Cross-Origin-Opener-Policy: same-origin`.
- Cookies are `__Host-`, `Secure`, `HttpOnly` and `SameSite=Lax`. State-changing routes check the `Origin` header to block cross-site request forgery.

*As built:* on top of the list above, the CSP also sets `img-src 'self'` (no `data:` images), `form-action 'self'`, and `require-trusted-types-for 'script'` with one Trusted Types policy (`hp-sw`) that may only produce the URL `/sw.js` for the service worker. Every response also sends `Cross-Origin-Embedder-Policy: require-corp`, `Cross-Origin-Resource-Policy: same-origin`, `Origin-Agent-Cluster: ?1`, `X-Frame-Options: DENY`, `X-Permitted-Cross-Domain-Policies: none` and `X-DNS-Prefetch-Control: off`. The `Permissions-Policy` turns off every powerful feature (camera, microphone, location, sensors, USB, payment and others) and allows only autoplay, fullscreen and web share for the game itself. State-changing routes also reject requests whose `Sec-Fetch-Site` is cross-site.

### 12.2 Application

- Every input is validated against a schema and limited in size. *As built:* no free text from a player is ever shown to other players; names are generated by the server.
- Database access uses parameterised queries only.
- Errors returned to the client are generic. Details go to server logs without personal data.
- Rate limits on every route, stricter on answer checking.
- Vercel firewall rules and bot protection on the API.

*As built:*

- The headers are defined once in `src/server/headers.ts` and applied to every response by the Vercel routing config. The Content Security Policy has no `unsafe-inline` for scripts or styles, and the browser tests fail on any CSP violation.
- Rate limits cover starting runs, answers, data export (20 an hour) and data deletion (10 an hour); other read-only routes rely on CDN caching and Vercel's firewall. Limits are keyed by player and by a daily-rotating keyed hash of the IP address. If Redis cannot be reached the limits fall back to in-memory counters instead of letting everything through.
- **Name filter** (`src/server/names.ts`): players no longer type names (section 10), but the filter is kept as a second safety net. Every generated name must pass it, and stored names are checked again whenever they are shown. A name must be 2 to 20 characters of Latin letters, digits, spaces and `. _ ' -`, contain a letter, and have at most 4 digits. Before checking, the name is normalised (Unicode NFKC, invisible and control characters removed, accents removed, look-alike digits and symbols such as `0`, `3`, `@` and `$` turned into letters, repeated letters collapsed, and letters spaced out like `f u c k` joined up). The result is checked against lists of slurs, sexual and violent terms in English, Finnish, Swedish, German, French, Spanish and Italian, hate-symbol numbers and links (the 4-digit cap also keeps out phone numbers), and names that impersonate staff (such as "admin", "moderator" or "official"). Short words are matched as whole words only, so place names such as Scunthorpe or Penistone pass. A stored name that fails the current filter shows as "Anonymous potato" (or "A friend" on a challenge link).
- Errors in logs carry no player ids, IP addresses, email addresses, URLs or tokens: messages are passed through a redaction step and cut to 300 characters.
- The cron route compares its bearer token in constant time.

### 12.3 Secrets and access

- Secrets live only in Vercel environment variables, never in the repository. *As built:* the one exception is the production database's direct connection string, kept as an environment secret in the private content repository so its workflows can migrate the database and load ladders (section 14). Secret scanning and push protection are on in GitHub. The variables are listed, without values, in [`.env.example`](.env.example).
- The database has separate roles: the API role can read today's content and write runs. The publishing role can read future ladders. Neither can drop tables.
- Two-factor authentication is required on GitHub, Vercel, Neon, Upstash and the contact mailbox.
- Production data is never copied to development. Development uses fake ladders and fake players.
- *As built:* a production deployment refuses to start unless `DATABASE_URL`, Upstash, and an `IP_HASH_SECRET` and `CRON_SECRET` of at least 32 characters are all set, so a missing secret cannot silently weaken it. Preview deployments must never be given the production `DATABASE_URL`; they use the in-memory store or their own Neon branch.

### 12.4 Supply chain

- Dependencies are kept few and pinned with a lockfile. Dependabot and `npm audit` run on every pull request, and high-severity issues block merging.
- GitHub CodeQL scans the code on every pull request.
- *As built:* the workflows are in `.github/workflows/` (CI and CodeQL) and `.github/dependabot.yml`. The app has three runtime dependencies: Preact, Zod and Neon's serverless driver.
- The `main` branch is protected: changes go through pull requests with passing checks.

### 12.5 Vulnerability disclosure

A `/.well-known/security.txt` file points security researchers to chillwindgames@proton.me. Reports are acknowledged within 3 working days. The policy is in [`SECURITY.md`](SECURITY.md). *As built:* the file is generated at build time with a fresh expiry date, and also lists GitHub's private vulnerability reporting.

## 13. Reliability, scaling and operations

- **Ladders are published ahead of time.** Each day's ladder is approved and loaded into the database at least 7 days in advance. The midnight UTC job only flips its status to published, so a failed job cannot leave players without a game, and a second scheduled check retries it.
- **Idempotent writes.** Each answer and run submission carries a client-generated request id, so a retried request after a network blip is never counted twice.
- **Resilient runs.** If the connection drops mid-round, the client retries with backoff. The server's round clock keeps running, so a dropped connection cannot be used to pause the fuse, but a reload resumes the run where it stands.
- **Graceful degradation.** If Redis is unavailable, leaderboards show the last cached version while play continues on Postgres. *As built:* leaderboards do not use Redis at all, and if Redis is unreachable the rate limits fall back to per-instance in-memory counters, so play and boards carry on and the limits never switch off.
- **Backups.** Neon point-in-time restore covers 6 hours on the free plan and up to 7 days on the paid Launch plan, which the game moves to before the public launch (section 13.1). Restores are tested once per quarter.
- **Monitoring.** See [section 13.3](#133-monitoring-and-logs).
- **Environments.** Every pull request gets a Vercel preview deployment with its own test database branch. Production deploys only from `main`.

### 13.1 Scaling

Vercel, Neon and Upstash all scale automatically, so there are no servers to resize by hand. What limits growth is the free-tier quotas and a few hot spots. The figures below were checked against each provider's documentation in December 2026 and should be re-checked before relying on them.

**Free-tier quotas and what happens when they run out**

| Service | Free quota per month | If it runs out |
| --- | --- | --- |
| Vercel Hobby (used until 21 December 2026, now Pro) | 1,000,000 function invocations, 4 hours of active CPU, 100 GB data transfer, 1,000,000 CDN requests | The feature is paused, usually for 30 days. For a daily game this means downtime. |
| Neon Free | 100 compute-hours (about 400 hours of the smallest 0.25-unit compute), 1 GB storage, 6 hours of point-in-time restore | The database is suspended until the next month. No data is lost, but the game cannot run. |
| Upstash Free | 500,000 commands, 250 MB data, 10 GB bandwidth | Pay-as-you-go must be enabled to continue, at $0.20 per 100,000 commands. |

**Request budget per run.** A typical run reaches about round 6 with one or two guesses per round. With the API in section 5, that is roughly 20 function calls: start, about 3 per round (start round, guesses, the odd confirmation), then result, stats and leaderboard. Targets:

- At most 20 function calls per run. Merging "start next round" into the response to a correct answer would bring this down to about 14.
- At most 15 Redis commands per run. Only the answer route is rate limited in Redis, with one command per request, and leaderboard updates happen once per run. Other routes rely on Vercel's firewall rules and on database constraints.

*As built:* a correct answer already returns the next round, and the result comes with the final answer, so a typical run is about 12 to 16 calls: state, start, one to two answers per round, then stats and the leaderboard. Each rate-limit check is one Redis command (an `EVAL` of `INCR` and `EXPIRE`). Besides answers, starting a run, setting a name and creating or joining a league are limited, which adds one or two commands per run. Leaderboards make no Redis calls.
- At most 2 database queries per function call (3 when a run ends, for the rank), and no database query for the answer lists (see below).

**Which quota binds first.** At those budgets the free tiers cover roughly:

| Quota | Runs per month | Daily players (about) |
| --- | --- | --- |
| Vercel 1,000,000 invocations at 20 per run | 50,000 | 1,600 |
| Upstash 500,000 commands at 15 per run | 33,000 | 1,100 |
| Neon 100 compute-hours | The database scales to zero after 5 idle minutes, but players around the world keep it awake most of the day, so the quota lasts about 2 to 3 weeks of steady play | — |

So the first upgrades are:

1. **Neon Launch (pay per use, no monthly minimum) before the public launch.** It removes the risk of the database being suspended mid-month and extends point-in-time restore from 6 hours to up to 7 days. A small compute running all month costs about $19 (180 compute-hours at $0.106).
2. **Upstash pay-as-you-go** at the same time. It costs nothing until the free 500,000 commands are used up.
3. **Vercel Pro ($20 per month).** *Done on 21 December 2026*, for its data processing agreement (section 11.4). Usage beyond what the plan includes is billed, so set a spend limit in Vercel's Spend Management; it replaces watching the Hobby quotas.

**The daily rush.** A new ladder appears for everyone at midnight UTC, and shares on social media cause sudden spikes. To absorb them:

- The app shell (HTML, JavaScript, CSS, art and sounds) is static, served from Vercel's CDN with long cache lifetimes and file-name hashing, and cached on the device by the service worker. A spike of new visitors costs CDN requests, not function calls.
- Non-secret responses are cached at the CDN for a short time: daily stats for 60 seconds and the global leaderboard for 30 seconds.
- Game content is never cached at the CDN, because it is secret (section 6).

**Answer checking in memory.** The first answer check on a new serverless instance loads that day's normalised answer sets from Postgres into memory, keyed by date. Later checks on the same instance need no database query. Vercel reuses warm instances across many requests, so most checks hit memory. The cache is dropped when the date changes.

*As built:* each answer still reads and saves the player's run (two queries), but never the answer lists. On a new instance the ladder and the run are read side by side, and requests that arrive together share one ladder query. A request that changes nothing (an early timeout report, or an answer after the run is over) is not written to the database. Each instance re-reads the ladder every 5 minutes, so corrections to today's text show up.

**Database connections.** Serverless functions open many short-lived connections, which can exhaust a normal Postgres server. The API always connects through Neon's pooled connection string (the `-pooler` host name), which accepts up to 10,000 client connections and shares a small number of real database connections between them. Each function keeps one pooled client per instance and reuses it. *As built:* the API uses Neon's serverless driver over HTTP (`@neondatabase/serverless`), which opens no long-lived connection at all; each query is one HTTPS request to the pooled endpoint.

**Leaderboards at scale.** Redis sorted sets give rank lookups in logarithmic time, so a board with a million players is as quick as one with a hundred. Only the top 100 and the player's own position are ever returned.

*As built:* boards are read from Postgres through an index on date and score, and the global board is cached at the CDN for 30 seconds, so the database sees at most a couple of board queries a minute however many players look. A player's own rank is one counting query, made only when their result is shown. Moving boards to Redis sorted sets is worth it only if those queries become slow, likely well past 100,000 daily players. Measured in December 2026 on a local Postgres 16 with 50,000 runs that day (300,000 in all): about 1 ms for the board, 10 ms for a player's rank and 10 ms for the daily stats, so no extra index is needed. Neon's smallest compute will be slower.

**Rough monthly cost as the game grows** (order of magnitude only):

| Daily players | Vercel | Neon | Upstash | Total |
| --- | --- | --- | --- | --- |
| Up to 1,000 | Free | About $19 | Free | About $20 |
| 10,000 | Pro, about $20 to $40 | About $20 to $40 | About $10 | About $50 to $90 |
| 100,000 | Pro, about $100 to $300 | About $60 to $150 | About $90 | About $250 to $550 |

### 13.2 Load testing

Load tests check that the game behaves correctly under a spike, not only that it is fast. They use [k6](https://k6.io), an open-source load-testing tool whose scripts are written in JavaScript and kept in `loadtest/` in this repository.

**Where tests run**

- **Locally, for capacity and correctness.** The API runs on a laptop or in GitHub Actions against Postgres and Redis in Docker. This costs nothing, does not touch any quota, and can be run as often as needed.
- **Against a Vercel preview deployment, for real-world latency.** The preview uses its own Neon branch database, its own Upstash database and a fake ladder, so production data and quotas are never touched. These runs are kept small, because every simulated request counts against the same monthly quotas as real players (a 10,000-run test uses about 200,000 function calls, a fifth of the Hobby quota).
- Production is never load tested.

**Simulated players.** Each virtual player follows a realistic run: start, then for each round think for 2 to 10 seconds, sometimes send a wrong guess or a typo that triggers a near miss, confirm it, and either answer correctly or let the fuse run out. Then it fetches the result, stats and leaderboard.

**Scenarios**

| Scenario | Shape | What it proves |
| --- | --- | --- |
| Baseline | Steady expected daily traffic for 10 minutes | Latency targets hold under normal use. |
| Midnight spike | From 0 to 10 times the baseline in 60 seconds, held for 5 minutes | Cold starts, pooled connections and the answer cache cope with the rush. |
| Viral surge | Doubling every 2 minutes until errors appear (local only) | Where the system first breaks, and which part breaks first. |
| Soak | Baseline for 1 hour (local only) | No memory leaks, connection leaks or slowdowns over time. |
| Abuse | One player sending answers as fast as possible, plus repeated run starts | Rate limits and the one-run-per-day rule hold. |

**Pass criteria**

- 95% of answer checks complete in under 150 ms from Europe, and 99% in under 400 ms.
- Fewer than 0.1% of requests fail, not counting deliberate rate-limit rejections.
- No player ever gets two runs on the same day, and no retried request is counted twice. This is checked against the database after each test.
- Every leaderboard total matches the scores stored in Postgres.
- Function calls and Redis commands per run stay within the budget in section 13.1.

**When to run them:** before the public launch, before any feature that adds API routes or database queries, and after changes to answer checking. Results are summarised in the pull request that triggered them.

### 13.3 Monitoring and logs

The rule is to learn that something broke without learning anything about players. The runbook, with what each alert means and what to do about a data breach, is [`docs/operations.md`](docs/operations.md).

- **Two health checks.** `/api/health` is cheap and can be called every few minutes. It covers Redis and recent server errors, and deliberately leaves the database alone: a call every 5 minutes would never let Neon go to sleep, and would use about 180 compute-hours a month against the free plan's 100. `/api/health/full` also checks the database and the ladder schedule, and runs four times a day. Both are public, say only which part failed, and reuse results in memory (30 seconds, or 5 minutes for a good full result).
- **Error counting.** Every server error adds one to a counter in Redis, one per 10 minutes, kept for an hour (`mon:err:{window}`). It is only a number. Three or more within 10 to 20 minutes fail the health check, so real problems for players raise an alert, including database errors, without a check that wakes the database.
- **Alerts.** The **Monitor** workflow (`.github/workflows/monitor.yml`) runs `scripts/check-site.ts` against the live site every 30 minutes, and in full every 6 hours. After three failed tries it opens a GitHub issue assigned to the owner, and closes it once a full check passes. It also checks the security headers and that a plain visit sets no cookie.
- **Logs.** The server writes one JSON line per error and per daily job (`src/server/log.ts`), and nothing for ordinary requests. Player ids, IP and email addresses, URLs and tokens are redacted from every line, and challenge codes from paths. Vercel shows logs for one day on the Pro plan. They are not sent to a log service, which would be one more company holding data about players.

### 13.4 Domain and DNS

The game moved from Vercel's `hot-potato-pearl.vercel.app` to `spudfuse.io` on 21 December 2026. The domain is at Cloudflare Registrar with Cloudflare DNS and DNSSEC, and Cloudflare's proxy switched **off**, so players connect straight to Vercel. The proxy would hide players' IP addresses from the rate limits, decrypt all traffic at one more company, and is advised against by Vercel.

*As built:* `SITE_URL` is `https://spudfuse.io` in Production, which makes the build redirect pages on the old address to the new one (`src/server/old-address.ts`). The API and files on the old address are never redirected, so runs in progress and the daily job keep working. The reasons, the DNS records, the steps and what players will notice are in [`docs/domain.md`](docs/domain.md).

## 14. Content pipeline

1. AI drafts ladders: 10 categories per day, each with a title, an edge-case rule, a complete answer list with aliases, and a difficulty rating.
2. Drafts are saved as JSON files in the **private** content repository.
3. An editor (Lauri) approves each ladder through a pull request in that repository, or asks for it to be merged without a separate review.
4. On merge, a job validates the files (schema, duplicate answers, alias clashes, difficulty order, titles or rules that give an answer away) and loads them into Postgres as approved.
5. At midnight UTC the day's ladder is published.

**What a day should feel like.** Not everyone is meant to finish: rounds 8 to 10 should end most runs. One answer is enough, so a round is as hard as its best-known answer. Each day mixes subjects such as video games, music, film and TV, anime, sport, food, memes, words and science, with at most two geography rounds and at most one from ancient history or mythology. The full authoring rules are in the content repository's README.

*As built:* the content repository is `chillwindgames/HotPotatoContent` (private). Its **Validate ladders** workflow runs this repository's validator on every pull request and also checks that each file is named after its date. The validator also refuses a real ladder whose category title or rule names one of that category's own answers or aliases (compared the way answers are matched: case, accents, plurals), because the title is shown when the round starts and would hand players a free pass (the rule is never shown, but is held to the same standard); the fake sample ladder is exempt, since its rules list its answers on purpose. Merging is the approval: **Load ladders** then runs `npm run content:load`, which loads every future ladder as approved in one transaction and leaves past days untouched. Today's ladder, once live, keeps its answers, aliases, rejects and difficulty, but if only titles or rules changed (say, to fix a rule that gave an answer away), those are updated in place; servers pick up the new text within five minutes, when their ladder cache expires. The workflow passes `--prune`, so the files are the whole schedule: when files are renamed to new dates or removed, approved future days without a file are deleted in the same transaction. It refuses sample ladders and two files for one day, and warns when fewer than 7 days are ready ahead. Migrations are applied by a separate, manual **Set up database** workflow. Both use the `DATABASE_URL` secret of the repository's `production` environment. Approved ladders are playable on their day even before the daily job marks them published. The launch steps are in [`docs/launch.md`](docs/launch.md).

## 15. Cost

Everything runs on free tiers except Vercel:

| Service | Plan at launch | When to upgrade |
| --- | --- | --- |
| Vercel | Pro since 21 December 2026, $20 per month with $20 of usage included | Moved from Hobby so that Vercel's data processing agreement covers the game (section 11.4). Pro also allows commercial use, and extra usage is billed instead of pausing the site, so keep a spend limit set. |
| Neon Postgres | Free during development | Move to Launch (pay per use) before the public launch, so the database is never suspended mid-month. See section 13.1. |
| Upstash Redis | Free | Turn on pay-as-you-go before the public launch. It costs nothing until the 500,000 free commands per month are used. |
| Domain (`spudfuse.io`) | About $32 for the first year, then about $50 per year | See section 13.4. |
| Proton Mail | Free | — |

Costs are kept down by serving the app statically from the CDN, caching stats and leaderboards for short periods, and keeping the day's answer sets in memory instead of querying the database for every check.

## 16. Build order

1. **Playable run:** the app shell, the fuse and potato animations, server-side round timing and answer checking, with test ladders. **Done.**
2. **Scoring and sharing:** live score animation, end-of-run screen, share card, daily stats and the killer round. **Done.**
3. **Privacy and security baseline:** cookie, security headers, rate limits, data export and deletion, privacy page. This ships before any public launch. **Done**, apart from the separate database roles (section 12.3).
4. **Leaderboard, streaks and leagues:** global and friend leaderboards, streaks, challenge links. **Done** for daily boards, streaks and challenge links. Friend leagues are left out of the first version for now.
5. **Content pipeline:** private content repository, validation and scheduled publishing. **Done:** the ladder format with known wrong guesses, the validator, the loader (`npm run content:load`), the private content repository with its validation and loading workflows, and daily publishing. The first 14 ladders are in review there.
6. **Polish:** PWA install, sound design, accessibility review, the explosion clip export. **Partly done:** PWA, synthesised sound, calm-motion mode and automated accessibility checks are built. The accessibility review against WCAG 2.2 AA was done in December 2026 (section 4). The clip export is still to do.

Not built yet: friend leagues, the answer archive (section 6), the share image and clip export (section 4), optional sign-in (section 10), streamer mode, a Lighthouse check in CI, and the k6 load tests (section 13).

## 17. Contact

- Privacy and data requests: **chillwindgames@proton.me**
- Security reports: **chillwindgames@proton.me** (see `/.well-known/security.txt`)

## 18. Development

Requirements: Node.js 22 or newer. Postgres 16 is needed only for the database tests.

```sh
npm ci
npm run dev            # app and API with hot reload on http://localhost:5173
```

Without `DATABASE_URL` the API keeps everything in memory and serves the **fake** development ladder in `content/sample/`, so no accounts are needed to play locally. Each sample category's rule lists its accepted answers, so open `content/sample/sample-ladder.json` next to the game when testing by hand.

| Command | What it does |
| --- | --- |
| `npm run typecheck` | TypeScript, strict mode |
| `npm test` | Unit and API tests (Vitest). Set `TEST_DATABASE_URL` to also run the API suite against a real Postgres; that database is wiped. |
| `npm run test:e2e` | Builds the site and runs the browser tests (Playwright) on a phone and a desktop viewport |
| `npm run build` | Typecheck and build the static app into `dist/` |
| `npm run build:vercel` | Also bundle the API and write `.vercel/output` (what Vercel deploys) |
| `npm run preview` | Serve the production build with the production security headers on http://localhost:4173 |
| `npm run content:validate -- <file>` | Validate a ladder file (schema, round order, difficulty, duplicate and clashing answers, rejects that are also answers, titles or rules that name an answer) |
| `npm run content:load -- [--dry-run] [--prune] <files>` | Load ladder files into `DATABASE_URL` as approved (section 14). The content repository's workflow runs it. `--dry-run` only prints the plan; `--prune` also deletes approved future ladders that no longer have a file. Today's live ladder only takes title and rule changes. |
| `npm run check:site -- <url> [--full]` | Check a deployed site from the outside (section 13.3) |
| `npm run db:migrate` | Apply database migrations to `DATABASE_URL` |
| `npm run db:seed-sample` | Load the fake ladder as approved for the next days. Refuses to run against production. |

**Layout**

```
src/client/     Preact app: screens, components, sound, strings, styles, art, service worker
src/server/     API: routes (http.ts), game rules, practice, matching, stores, rate limits, headers
src/shared/     Types and rules used by both sides (scoring, dates, share text)
db/migrations/  SQL migrations
content/sample/ The fake development ladder (real ladders never go in this repository)
public/         Icons, social preview image, manifest, theme script
scripts/        Dev server, Vercel build, migrations, seeding, ladder validation, art roughening
tests/unit/     Vitest: matching, scoring, game logic, content, the whole API
tests/e2e/      Playwright: full runs in a real browser, security headers, accessibility
```

**Deploying.** Vercel builds with `npm run build:vercel` and deploys `.vercel/output`. The environment variables are listed in [`.env.example`](.env.example). Production refuses to start without `DATABASE_URL`, Upstash (`UPSTASH_REDIS_REST_URL` and `_TOKEN`), and an `IP_HASH_SECRET` and `CRON_SECRET` of at least 32 characters each. The Vercel project is `hot-potato` (region `fra1`, linked to this repository): every pull request gets a preview deployment. Production has been live since 21 December 2026, now at <https://spudfuse.io> (puzzle #1 is that day, `EPOCH_DATE` in `src/shared/rules.ts`). Every merge to `main` deploys to production; to undo a bad release, use Instant Rollback in Vercel. A preview deployment without `DATABASE_URL` runs on the in-memory store with the fake ladder, which is fine for a look around but forgets runs whenever the function restarts.

The steps to go live, including which settings only the owner can change, are in [`docs/launch.md`](docs/launch.md). See [`CONTRIBUTING.md`](CONTRIBUTING.md) for the rules on content, privacy and pull requests.
