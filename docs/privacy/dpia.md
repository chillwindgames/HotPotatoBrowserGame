# Data protection impact assessment

GDPR Article 35. A full DPIA is not legally required for Spudfuse: it does not
process special-category data, does not profile or monitor players systematically,
and does not make automated decisions with legal effect. This short assessment is
kept anyway and updated whenever a feature touches personal data.

Last reviewed: 22 December 2026, after practice mode was added.

## 1. What is processed

A random player id in a cookie, the player's daily runs and scores, streak counters,
and a random player name given by the game. IP addresses are used only as a
daily-changing keyed hash for rate limits. Details: [record of processing](ropa.md).

## 2. Necessity and proportionality

| Question | Answer |
| --- | --- |
| Is every item needed? | Yes. The id enforces one run per day and keeps streaks. Runs are the game itself. The random player name is needed to show a leaderboard; it is generated, not chosen, so it holds nothing about the person. Friend leagues were left out of the first version, so no league data is processed. |
| Could less be collected? | Wrong guesses, IP addresses, device data and analytics are deliberately not stored. The player id is created only when a run starts, not on a visit. |
| Are retention limits enforced? | Yes, automatically: the daily job deletes inactive players and all runs after 13 months; rate-limit keys expire within an hour. |
| Can players exercise their rights? | Export and deletion are self-service in Settings and take effect immediately. Other requests go to the contact address. |
| Is the processing transparent? | The in-game privacy page explains every item in plain language, including local storage keys and processors. |

## 3. Risks and measures

| Risk | Likelihood | Severity | Measures | Residual |
| --- | --- | --- | --- | --- |
| Someone links a player id to a real person | Low | Low | The id is random and holds nothing about the person. Names are optional and shown only with a score. | Low |
| Offensive, impersonating or identifying player names | Low | Low | Players cannot type a name: the server draws one from hand-picked friendly word lists, unique per player. Every generated name also passes the multilingual name filter, and stored names are re-checked when shown. | Very low |
| Database breach | Low | Low | Very little data, EU hosting, TLS, least-privilege secrets, tables closed to every role but the owner (row-level security), parameterised SQL, 2FA on all accounts, breach procedure (Art. 33/34). | Low |
| Cross-site request forgery or session theft | Low | Medium | `__Host-` HttpOnly SameSite cookies, Origin and `Sec-Fetch-Site` checks, strict CSP with no inline code and Trusted Types, cross-origin isolation headers. | Low |
| Tracking through third parties | — | — | None loaded: no third-party scripts, fonts, embeds or analytics. | None |
| Children's data | Medium | Low | Children are likely to play. See [section 4](#4-children). | Low |
| Data kept longer than needed | Low | Low | Automated retention in the daily job; deletion is immediate and cascades to runs. | Low |
| Personal data in logs | Low | Low | Only errors and the daily job are logged. Every text field is redacted (ids, IP and email addresses, URLs, tokens) and cut to 300 characters. Logs are not sent to any other service. | Low |

## 4. Children

**Will children play?** We assume so. The game is free, needs no account and has a cartoon mascot, and some
categories are easy. It is made for a general audience, not for children: most categories are general
knowledge that suits teenagers and adults. We don't ask for age, because that would mean collecting more data
than the game does now. Instead every player gets the settings a child should have.

| Concern | How the game handles it |
| --- | --- |
| Data collected | A random id and game results. No name, email, location, photos or contacts. |
| Contact with strangers | None. No chat, no free text shown to others, no friend lists. Names are random. |
| Ads, purchases, profiling | None. |
| Pressure to keep playing | One run a day. After losing, the rest of that day's rounds can be played for practice, with nothing to win. There is a streak, but no notifications and nothing is lost except the counter. |
| Sharing | Only when the player presses Share. The text holds the score and a link that shows the random name, score and round. |
| Understanding | The privacy page uses plain words. Data download and deletion are two taps away in Settings. |
| Parents | The privacy page says how to see or erase the data and how to have an emailed detail deleted. |

**Rules considered**

- **GDPR Article 8** covers consent from children. The game does not rely on consent, so it does not apply. It
  will if sign-in is added.
- **UK Children's Code** covers games that children in the UK are likely to use. The table above is our answer to
  its main points: collect little, high privacy for everyone, no sharing by default, plain language, easy tools.
- **US COPPA rule (16 CFR 312)** applies to services directed to children under 13. We consider the game
  general audience, although a cartoon mascot is one of the factors that count the other way. If it did apply, the
  game collects only a persistent identifier used for internal operations, which section 312.5(c)(7) allows without
  parental consent, provided the online notice says what the identifier is used for. The privacy page says so.

This is our own assessment, not legal advice.

## 5. Conclusion

The processing is low risk. No consultation with a supervisory authority is needed.

## 6. To revisit before

- adding optional sign-in (email or passkey),
- adding analytics or browser crash reports of any kind,
- adding ads or any other third party,
- bringing back friend leagues, adding weekly league history, or an answer archive tied to players.

## Change log

- 2026-12-22: practice mode reviewed. Practice answers are checked and not stored; the player's place is a signed token in the tab's session storage. The risk stays low.
- 2026-12-21: GDPR scan. Runs of people who still play used to be kept without limit; they now expire after 13 months. Tables locked to the owner role.
- 2026-12-21: children assessed in their own section; likelihood raised to medium because children are likely to play.
- 2026-12-21: monitoring and logging reviewed. No new personal data: error counts are plain numbers, and health checks send none. Browser crash reports and analytics were considered and left out.
- 2026-12-21: first assessment, written with the first playable version.
- 2026-12-21: player-chosen display names replaced by random generated names.
- 2026-12-21: friend leagues removed; name filter, log redaction and browser isolation measures added.
