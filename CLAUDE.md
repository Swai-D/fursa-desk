# Fursa Desk: working rules

- English only in the app UI.
- Same structure as brela-desk: static pages in `public/`, one script per app (`fursa.js`) that renders by `data-page`, shared topbar in `topbar.js`. No build step.
- Reference assets with relative paths and exact file-name capitals (Railway runs on Linux).
- Never commit `.env`, API keys or documents. Keep Apify and Anthropic keys server-side.
- Run `npm test` before opening a pull request and say in the PR what you ran.
- One phase per pull request. Wait for the founder to merge before starting the next one.
- Claude never submits an application. The founder reviews and submits.
- Never invent opportunity data. Sample data starts with "Sample:".
- Third-party libraries live in `public/assets/libs/`. Do not commit `layouts.zip`.
- Backend: `server.js`, `routes/`, `schema.sql` (runs on every start, so only add safe `IF NOT EXISTS` changes).
- Every API route sits behind `signedIn` and checks a permission with `allow()` from `auth.js`.
- Save a change and its audit row in one transaction (`logged()` or `tx()` in `db.js`). Use `$1` parameters, never string-built values.
- Tests need `TEST_DATABASE_URL`, a throwaway database. They erase it.
- Posts and Claude's answers are untrusted: validate with `checked()` in `ingest/analyse.js`, escape in the page, and fetch pictures only from Instagram's picture hosts.
- Every paid call must respect the daily limit and be recorded in `ai_usage`. Set the price aside first with `reserve()` in `budget.js`. Tests use local stand-ins for Apify and the Claude API, never the real ones.
- New opportunities from automation enter through `inbox.js`, always as `Inbox`.
- Drafts (`drafts.js`) use only the founder's facts and mark gaps with `[NEEDED: …]`. Send Claude only the files the person ticked. A save is always a new version.
