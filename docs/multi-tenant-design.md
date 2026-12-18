# Multi-tenant design (plan only, nothing built)

Status: **decisions answered in section 9. M1 (workspaces and isolation) is merged. M2 (Odessa Lab page, plan states, payments, draft legal pages) and M3 (limits and cost) are merged. M4 (guided setup) is merged. M5 (email alerts) is merged. M6 (WhatsApp alerts) is built in its own pull request.** This PR changes no code.

## 1. What multi-tenant means here
One Fursa Desk, many customers. Each customer has a **workspace** (an organisation). People in one workspace must never see, change or spend money on anything in another workspace. Odessa Lab runs all workspaces and holds the Apify, Anthropic and Gemini keys.

## 2. A cheaper first step: one copy per customer
For the first one to three customers, deploy a second copy of the app with its own Railway database. It needs **no code**. Cost: another Railway service and database, and updates must be applied to each copy by hand. Data is separated by design, so it is also the safest start.
Multi-tenant is worth building when copies become painful (about three or more customers) or when you want one admin panel.

## 3. What is global today (and breaks with a second customer)
| Item | Today | Problem |
|---|---|---|
| `users`, email unique | one list | A customer could see the other customer's staff |
| `sources`, `raw_posts` | one list; `url` and `content_hash` unique | Two customers watching the same account collide |
| `opportunities`, `documents`, `drafts`, notes, checklist | no owner column | Everything is visible to everyone |
| `settings` (profile, models, limits) | one row, key `ingest` | One profile for all customers |
| Daily limit (`budget.js`) and `ai_usage` | one counter | One customer can use up everyone's limit |
| `ingest_runs`, run lock, one scheduler | one of each | A run for one customer blocks the rest |
| Advisory locks 1, 2, 4 | one lock each | Customers wait for each other |
| `audit_log` | one log | Owners would read other customers' history |
| `INGEST_API_TOKEN` | one token | One token could add rows to any customer |
| Onboarding checklist | reads global counts | Would show other customers' data |
| Ids are small numbers (1, 2, 3) | guessable | Without checks, `/api/opportunities/5` could be another customer's |

## 4. Design
**Workspaces.** New table `organizations(id, name, status, created_at, limits…)`. Status is `active`, `suspended` or `closed`.

**People.** Each user belongs to exactly one workspace (`users.organization_id`). Email stays unique across the whole system. Roles stay owner, member, viewer, but now **inside** the workspace. A separate flag `is_platform_admin` marks Odessa Lab staff. Platform admins use their own admin pages, never the customer pages.

**The workspace comes from the session, never from the request.** `signedIn` loads the user and sets `req.org`. No route reads a workspace id from the URL, body or header.

**Every business table gets `organization_id NOT NULL`.** That is: `sources`, `raw_posts`, `opportunities`, `checklist_items`, `notes`, `documents`, `drafts`, `audit_log`, `ai_usage`, `ingest_runs`, and `settings` (key becomes `(organization_id, key)`). Child tables carry it too, so every query can filter directly.

**Rows that point at each other must be in the same workspace.** Use composite foreign keys, for example `(organization_id, opportunity_id)` on `notes`. The database then refuses a note in workspace A that points to an opportunity in workspace B, even if the code has a bug.

**Uniqueness becomes per workspace:** `(organization_id, kind, value)` for sources, `(organization_id, url)` and `(organization_id, content_hash)` for posts.

**One door for queries.** Replace direct `q()` and `one()` calls in routes with `oq(req.org, sql, params)` that **requires** the workspace and puts it in `$1`. A test fails if a route uses the old helpers. This is the main protection against a forgotten filter.

**Second line of defence (optional, phase M1b): PostgreSQL Row Level Security.** The database itself hides other workspaces' rows. It only works if the app connects as a normal role, not as the Railway superuser (superusers skip it). We must test this on Railway before promising it.

**Missing or other-workspace id returns 404, not 403.** Do not confirm that the row exists.

**Locks** become two-part (`pg_advisory_xact_lock(4, organization_id)`), so one workspace never waits for another. The global lock stays only for creating workspaces and users.

**Money.**
- Per-workspace daily limit and a monthly limit, both checked by `reserve()` in `budget.js` before any paid call.
- A **platform-wide** limit on top, so one bug cannot run up the whole bill.
- `ai_usage` records the workspace. Apify cost per run is also recorded (posts × the price you set), so the admin panel can show cost per customer.
- Plan limits per workspace: number of sources, runs per day, posts per source.

**Scheduler.** One timer walks active workspaces one at a time, each with its own lock, limits and run record. A suspended workspace is skipped. Apify calls stay one at a time at first.

**Automation intake.** `INGEST_API_TOKEN` becomes one token **per workspace** (stored hashed, shown once), and the route writes only into that workspace through `inbox.js`. Until then the route is switched off when more than one workspace exists.

**Suspended workspace (manual payments).** Platform admin switches it off. Decision needed (9.3): block sign-in, or allow read-only.

**Customer data.** Files and drafts stay in the workspace. Closing a workspace has two steps: export, then a delete of all its rows in one transaction, recorded in a platform audit log that holds no customer content.

## 5. Moving today's data
Today's data becomes workspace 1, "Odessa Lab Technologies".
1. Add the new columns as nullable (safe `IF NOT EXISTS`).
2. Fill them: `UPDATE … SET organization_id=1 WHERE organization_id IS NULL`. Safe to run again.
3. Make them `NOT NULL`, then replace the old unique rules.

Step 3 drops old unique rules, which CLAUDE.md does not allow in `schema.sql` today. **Proposal:** add a numbered `migrations/` folder and a `schema_migrations` table, run once each, inside a transaction. This is a rule change, so it needs your yes (9.4). I would test the migration on a copy of a real backup before it touches production.

## 6. Security checklist (every item gets a test)
1. A user in workspace B gets 404 on every id route for rows in workspace A: read, change, delete, files, drafts, comments. The test is generated from the route list in `tests/permissions.test.js`, so a new route cannot be forgotten.
2. List, search, calendar, `.ics`, bell, dashboard, onboarding and audit show only the caller's workspace.
3. Create a row in B that points to a parent in A: refused (composite key).
4. Two workspaces watch the same Instagram account: both work, neither sees the other's analysis or drafts.
5. Workspace A at its limit does not stop B. Platform limit stops both.
6. A drafting call sends only the caller's profile and ticked files. Test with a stand-in provider that records what it receives.
7. Platform admin pages: not reachable by any customer role, including owners.
8. Suspended workspace: sign-in and API behave as decided in 9.3; scheduler skips it.
9. Per-workspace intake token: workspace A's token cannot write to B. Wrong token returns 401.
10. Passwords, sessions, lock screen and login limits work as before.
11. Run the full suite twice: once with one workspace, once with two.
12. An **independent security review** by a separate reviewer before merging the phases that change queries (M1 and M3).

## 7. Phases (one pull request each; you merge before I start the next)
| Phase | What | Visible change |
|---|---|---|
| M1 | Workspaces table, `organization_id` everywhere, `oq()`, composite keys, migration, cross-workspace test matrix. Still one workspace. | None |
| M2 | Platform admin pages: create a workspace, create its first owner, suspend and switch on, list. | New admin pages for Odessa Lab |
| M3 | Per-workspace limits, cost per workspace, platform-wide limit, scheduler across workspaces, per-workspace intake token. | Limits and cost in admin |
| M4 | Onboarding wizard for a new workspace: profile questions, fit criteria, documents. Builds on the checklist already merged. | Better first scores |
| M5 | Email alerts for high-fit opportunities and deadlines (7 days, 1 day). | Emails |
| Later | Invoices and payments (manual M-Pesa/Selcom), weekly summary, WhatsApp (needs Meta Business API approval), per-workspace pipeline stages and extraction prompt. | |

M1 is the largest and the riskiest, because it touches every query (about 1,300 lines of server code). M2 to M5 are smaller.

## 8. Not in this plan, on purpose
- **Per-workspace extraction prompt, schema and stages.** This turns the app into a configurable platform and rewrites analysis, board and drafts. Start with one shared prompt and per-workspace profile and criteria. Revisit with real customer requests.
- **Sharing Instagram fetches between customers** to save Apify cost. Posts are public, but sharing adds risk. Revisit when cost hurts.
- **One person in several workspaces.** Not needed for a pilot.

## 9. Decisions
The founder asked me to answer these. Each one can be changed.
1. **Go straight to M1.** Several people from the developer group will start together, so one copy per customer (section 2) would not scale. Nobody outside Odessa Lab should be invited before M3 is merged, because M3 is what caps cost.
2. **Limits for a new workspace** (platform admin can change any of them per workspace): free trial 30 days; 5 sources; 2 runs a day; 10 posts per source (so at most 100 posts a day); AI daily limit US$ 0.50 and monthly limit US$ 8; platform-wide limit US$ 5 a day to start. Please check these against your real Apify and AI bills from your own test and tell me the real cost of one run.
3. **States, copied from Odessa POS and Maziwa Connect.** Active, then a 7-day grace period, then read-only for another 7 days, then locked. Suspended also means locked. Read-only means people can read, search, print and download, but nothing changes and no collection or draft runs. Nothing is ever deleted by a state change. A trial uses its end date, a paid workspace uses its paid-until date.
4. **Yes to a `migrations/` folder** with a `schema_migrations` table. This replaces the "only IF NOT EXISTS" rule in CLAUDE.md for changes to existing tables. The rule change is made in M1's PR so you can see it.
5. **Legal.** I will add draft `/privacy` and `/terms` pages (English), shown with a "draft awaiting legal review" notice until `LEGAL_REVIEWED=true`, like Maziwa Connect. They must name Apify, Anthropic and Google. A Tanzanian advocate must review them, and confirm whether Odessa Lab must register with the Personal Data Protection Commission. I cannot give legal advice.
6. **No self-signup.** Every call to Apify and the AI costs real money, so a platform admin creates each workspace. A "request access" form can come later.

## 10. Lessons taken from Odessa POS and Maziwa Connect
- **A test that reads the source and fails the build** when a query on workspace data has no workspace filter (Maziwa `isolation.test.ts`). This is stronger than my `oq()` idea alone. Exceptions go in an allowlist, each with a written reason, and the test also fails if an allowlist entry no longer matches anything. I will build the same for SQL strings.
- **Re-check the session against the database on every request:** user active, same workspace, workspace allowed. Fursa already re-reads the user on each request, so I add the workspace state to that read.
- **Platform admins live in one reserved workspace that holds no customer data**, and a customer can never create or assign the platform role. The platform sees counts and last activity, never opportunity titles, profiles or drafts. There is no "sign in as the customer" button.
- **Every platform action is written to the platform log and to the workspace's own log**, so the customer can see what Odessa Lab did.
- **Billing records** (payment, period, reference, idempotency key) and a "payment notice" the customer sends and the platform admin confirms, as in Odessa POS.
- **Plans live in the database**, with per-workspace overrides, not in code.
