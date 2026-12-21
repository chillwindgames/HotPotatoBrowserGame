# Security policy

Hot Potato is a small open-source game, but it takes security seriously: it stores
player runs, keeps the day's answers secret, and is subject to the GDPR.

## Reporting a vulnerability

Please report privately. Do not open a public issue.

- Use GitHub's private vulnerability reporting:
  [Report a vulnerability](https://github.com/chillwindgames/HotPotatoBrowserGame/security/advisories/new), or
- email the contact address in the [README](README.md#17-contact) or in
  [`/.well-known/security.txt`](https://datatracker.ietf.org/doc/html/rfc9116) on the live site.

Reports are acknowledged within 3 working days. Please include steps to reproduce
and the impact you see. We will keep you updated and credit you in the fix if you wish.

## Scope

In scope:

- The game site and its API (`/api/*`).
- This repository's code, build and deployment configuration.
- Ways to read today's categories or answers before a run ends, to fake scores or
  times, to play more than one run per day, or to read or change another player's data.

Out of scope:

- Denial of service and load testing against the live site.
- Reports from automated scanners without a working proof of concept.
- Missing headers or settings that are already documented as intentional in the
  [README](README.md#12-security).
- Social engineering of the operator or of hosting providers.

## Safe harbour

Good-faith research that respects this policy, avoids privacy violations and service
disruption, and does not access other players' data beyond what is needed to show
the issue, is welcome. We will not take legal action against it.

## Supported versions

Only the version deployed from the `main` branch is supported.

## How the project protects itself

The design is in [README section 12](README.md#12-security). In short: strict
Content Security Policy with no inline code and Trusted Types, cross-origin
isolation headers, `__Host-` HttpOnly cookies, Origin and `Sec-Fetch-Site` checks on
every state-changing request, schema validation and size limits on all input,
parameterised SQL, server-side timing and scoring, rate limits that never switch off
(they fall back to in-memory counters if Redis is down), a production build that
refuses to start with missing or short secrets, a filtered display-name system,
redacted error logs, no secrets in the repository, and Dependabot, `npm audit` and
CodeQL on every pull request.
