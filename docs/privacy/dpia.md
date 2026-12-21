# Data protection impact assessment

GDPR Article 35. A full DPIA is not legally required for Hot Potato: it does not
process special-category data, does not profile or monitor players systematically,
and does not make automated decisions with legal effect. This short assessment is
kept anyway and updated whenever a feature touches personal data.

Last reviewed: 21 December 2026, for the first playable version.

## 1. What is processed

A random player id in a cookie, the player's daily runs and scores, streak counters,
an optional display name and league memberships. IP addresses are used only as a
daily-changing keyed hash for rate limits. Details: [record of processing](ropa.md).

## 2. Necessity and proportionality

| Question | Answer |
| --- | --- |
| Is every item needed? | Yes. The id enforces one run per day and keeps streaks. Runs are the game itself. Names and leagues are optional and off by default. |
| Could less be collected? | Wrong guesses, IP addresses, device data and analytics are deliberately not stored. The player id is created only when a run starts, not on a visit. |
| Are retention limits enforced? | Yes, automatically: inactive players are deleted after 13 months by the daily job; rate-limit keys expire within an hour. |
| Can players exercise their rights? | Export and deletion are self-service in Settings and take effect immediately. Other requests go to the contact address. |
| Is the processing transparent? | The in-game privacy page explains every item in plain language, including local storage keys and processors. |

## 3. Risks and measures

| Risk | Likelihood | Severity | Measures | Residual |
| --- | --- | --- | --- | --- |
| Someone links a player id to a real person | Low | Low | The id is random and holds nothing about the person. Names are optional and shown only with a score. | Low |
| Offensive or identifying display names | Medium | Low | Length limits, word filter, names can be cleared; abuse reports to the contact address. | Low |
| Database breach | Low | Low | Very little data, EU hosting, TLS, least-privilege secrets, parameterised SQL, 2FA on all accounts, breach procedure (Art. 33/34). | Low |
| Cross-site request forgery or session theft | Low | Medium | `__Host-` HttpOnly SameSite cookies, origin checks, strict CSP with no inline code. | Low |
| Tracking through third parties | — | — | None loaded: no third-party scripts, fonts, embeds or analytics. | None |
| Children's data | Low | Low | No age, contact details or messaging. Optional sign-in, if added, will include an age confirmation (Art. 8). | Low |
| Data kept longer than needed | Low | Low | Automated retention in the daily job; deletion is immediate and cascades to runs and memberships. | Low |

## 4. Conclusion

The processing is low risk. No consultation with a supervisory authority is needed.

## 5. To revisit before

- adding optional sign-in (email or passkey),
- adding analytics of any kind,
- adding ads or any other third party,
- adding weekly league history or an answer archive tied to players.

## Change log

- 2026-12-21: first assessment, written with the first playable version.
