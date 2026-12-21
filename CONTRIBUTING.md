# Contributing

Thanks for helping with Hot Potato. The technical design is in the [README](README.md);
read the sections on secrecy (6), privacy (11) and security (12) before changing anything
that touches answers, player data or the API.

## Ground rules

1. **No real game content in this repository, ever.** This repository is public. Real
   categories and answers live only in the private content repository and the database.
   Development and tests use the clearly fake ladder in `content/sample/`. If you need
   another test ladder, invent obviously fictional answers and start every title with
   `Sample`. The `content/private/` folder is git-ignored as a safety net.
2. **Nothing secret in the browser before a run ends.** The client only ever receives the
   current round's category. Answer lists are only sent in the result, as a sample.
   A browser test checks the built site for the sample ladder's titles and answers.
3. **Privacy by default.** Do not add new personal data, cookies, local storage keys,
   third-party scripts, fonts, analytics or processors without first updating README
   section 11, the privacy page (`privacy.html`), and the records in `docs/privacy/`.
4. **No secrets in the repository.** Configuration goes in environment variables, listed
   without values in `.env.example`. Personal contact details are filled in at build time.
5. **Keep it light.** Initial JavaScript must stay under 70 kB gzipped. Think twice before
   adding a dependency. Performance comes before graphics: no endless animations, SVG
   filters or per-frame work during a round. `tests/e2e/performance.spec.ts` sets the CPU
   budget.
6. **Safety first.** Security and player safety come before features. Anything players can
   type that others see (today, only display names) goes through `src/server/names.ts`;
   add a test for each word or trick you block, and for an innocent word it must still allow.
7. **Accessible in both themes.** The game is dark by default with a light theme. New
   colours go in the theme tokens at the top of `src/client/styles.css` and must meet
   WCAG 2.2 AA in both themes; the axe checks in the browser tests run in both.
8. **Own style.** Hot Potato has its own theme and wording. Do not copy other games'
   names, art, wording or scoring tiers.

## Workflow

- Branch from `main` and open a pull request. `main` is protected and deploys to production.
- CI must pass: typecheck, unit and API tests (also against Postgres), the ladder validator,
  the Vercel build, browser tests, `npm audit` (no high-severity issues) and CodeQL.
- Each pull request gets a Vercel preview deployment.
- Update every Markdown file your change affects, including the README's *As built* notes.

## Running and testing

See [README section 18](README.md#18-development). Before pushing:

```sh
npm run typecheck
npm test                 # add TEST_DATABASE_URL=postgres://... to include Postgres
npm run test:e2e
```

## Ladder files

A ladder is a JSON file with a `date` and exactly 10 `categories`. Each category has a
`round` (1 to 10, in order), a `title`, an edge-case `rule` (at most 300 characters), a
`difficulty` (1 to 10, never lower than the round before), and `answers`, each with a
`canonical` spelling and optional `aliases`. Run `npm run content:validate -- path/to/file.json`
to check the schema, duplicates and answers that would match each other after normalising.
