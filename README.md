# Fursa Desk

Opportunity tracker for founders: find funding and competition opportunities on Instagram, triage them with AI (Claude or Gemini), and track every application from review to result.

**Stack (same as BRELA Desk):** Node.js + Express, PostgreSQL, the Dason (Bootstrap 5) template in `public/`. No build step.

## Status
All six phases are built. Fursa Desk collects public Instagram posts, has an AI model (Claude or Gemini) read them into your Inbox, reminds you of deadlines, and can ask the AI to draft an application. You edit the draft and submit it yourself. If one AI provider fails, you can set the other as a backup.

## Run it on your computer
You need Node 20.6 or newer and PostgreSQL (or Docker).
```
docker run -d --name fursa-db -e POSTGRES_PASSWORD=fursa -e POSTGRES_DB=fursa -p 5432:5432 postgres:16
cp .env.example .env    # then fill in JWT_SECRET, ADMIN_EMAIL and ADMIN_PASSWORD
npm install
npm run dev
```
For that Docker database use `DATABASE_URL=postgres://postgres:fursa@localhost:5432/fursa` and `PGSSL=false`. Open http://localhost:3000 and sign in with `ADMIN_EMAIL` and `ADMIN_PASSWORD`. The tables and the first owner are created on start.

The pages can no longer be opened as plain files. They need the server.

## Deploy on Railway
1. Create a project from this repository and add a PostgreSQL database.
2. Set these variables on the app service:

| Variable | Value |
|---|---|
| `DATABASE_URL` | reference to the Railway database |
| `JWT_SECRET` | a long random value (`openssl rand -hex 32`) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | the first owner; used only while there are no users |

Do not set `NODE_ENV=development` on Railway. Without it, cookies are sent over HTTPS only. `ENCRYPTION_KEY` (32 characters or more) is needed to save keys on the platform page (see **Keys and settings: who changes what**). The Apify, AI, email and WhatsApp keys can come from the platform page or from server variables. `INGEST_API_TOKEN` is optional (see below).

## Keys and settings: who changes what
**Odessa Lab (platform page).**
- **Keys and server settings**: Apify token, Anthropic key, Gemini key, Resend key and sender address, WhatsApp token and phone number ID. Typed once, saved **encrypted** with `ENCRYPTION_KEY`, never shown again (the page shows only "Set on this page", "Set on the server" or "Missing"). A key set as a server variable is the fallback; **Remove** deletes only the page value. Without `ENCRYPTION_KEY` the page cannot save keys and says so. If `ENCRYPTION_KEY` is changed later, saved values cannot be opened and the server variables are used until the keys are typed again. Keep `ENCRYPTION_KEY` in a password manager.
- **Settings** button of each workspace: models, backups, collect schedule, runs a day, posts per source, look-back days and daily AI limit. The platform admin never sees the profile.
- **Limits** button: the ceiling for the above, as before.

**Each workspace (Settings page).** *Watched on Instagram*, *About you and your ventures* (the profile), *Costs* (read only), *Collection* (Run now) and *My alerts* (including, for owners, the fit score for alerts).

## Instagram collection
Collection is off until you add the keys and something to watch.

1. Odessa Lab adds the keys on the platform page (**Keys and server settings**): the Apify token, and an AI key. `ANTHROPIC_API_KEY` (Claude Console) for Claude, `GEMINI_API_KEY` ([Google AI Studio](https://aistudio.google.com)) for Gemini. Add both to use one as the backup of the other. Server variables with the same names still work as a fallback.
2. Sign in as an owner and open **Settings**. Add public accounts or hashtags, and describe yourself and your ventures. Claude judges fit from that text.
3. Press **Run now** to try it. After that it runs by itself (once a day unless you change it).

For each new post: it is stored once (same address or same words counts once), the AI reads the text and the first picture, and if it is an open opportunity it appears in the Inbox. A post that cannot be read is tried three times.

**Cost.** Apify charges per post it returns, so the plan limits the runs in a day (Odessa Lab sets it per workspace) and the **Costs** card on Settings shows the most posts that can mean. The AI charges per token; there is one daily limit for both providers and the Costs card shows today's and this month's spend, the last 14 days and the cost per model. The prices used for the limit are in `ingest/llm.js`. Check them against the providers' price pages now and whenever a price changes: if a price there is too low, the real bill can pass the limit.

**Instagram's rules.** The collection reads public pages without signing in to Instagram. Instagram's terms restrict automated collection without permission, so this carries a risk you accept by turning it on. Keep the number of accounts and runs small.

To use another collection service, write a module like `ingest/apify.js` with `ready()` and `fetchPosts()`.

## Application drafts
Open an opportunity and find **Application draft**. It needs the key of the model that Odessa Lab chose for your workspace.

1. Paste the application questions, if there are any. Without them the AI writes an application letter.
2. Tick the files the AI may use, such as your company profile or pitch deck. PDF, text and pictures work. Save Word and PowerPoint files as PDF first. Up to 10 files and 15 MB (12 MB with Gemini).
3. Press **Ask Claude to draft** (or Gemini, whichever writes first). Where it lacks a fact it writes `[NEEDED: …]`.
4. Edit, **Save changes** (each save is a new version), then **Copy** or **Download**. Fursa Desk never submits anything.

**What is sent:** your profile from Settings, the opportunity, its checklist and notes, your questions and instructions, and only the files you tick. They go to Anthropic (Claude) or Google (Gemini), whichever model is chosen, and to the backup's company only if the first model fails. The draft form says which.

**Cost.** Drafts and post reading share one daily limit. Before a draft starts, its highest possible price is set aside, so a draft is refused when too little of the limit is left. Odessa Lab chooses the drafting model per workspace (Claude Sonnet 5.5 to start).

## Claude and Gemini
Each workspace has four model choices, set by Odessa Lab on the platform page (**Settings** button of a workspace): which model **reads posts**, which **writes drafts**, and a **backup** for each. Backups start off.

- A backup is used only when the first model has no key or no credit, hits a limit, or is not answering. It is not used when the problem is your request (for example a Word file).
- A model that fails twice in a run is left alone for the rest of that run, so one slow day costs little.
- The run result and the draft message say when a backup was used.
- Calls that failed without an answer are not charged to the daily limit, except tries that timed out, which may still be billed by the provider.
- Gemini: use a key whose Google project has **billing turned on**. For free keys Google says it may use what you send to improve its products. Your documents and profile would be part of that. Prices and model names change often; they are in `ingest/llm.js`.
- Gemini models marked *preview* can be changed or withdrawn by Google. If one stops working, pick another on the platform page, or edit the list in `ingest/llm.js`.

## Let Claude add opportunities
Set `INGEST_API_TOKEN` (32 characters or more). With that key, and only to add to the Inbox of **one workspace** (`INGEST_API_ORG_ID`, 1 if not set):

- MCP server: `https://<your-app>/mcp`, one tool, `add_opportunity`. In Claude Code:
  `claude mcp add --transport http fursa-desk https://<your-app>/mcp --header "Authorization: Bearer <token>"`
- Plain API: `POST /api/external/opportunities` with the same header and JSON such as `{"title":"…","organisation":"…","deadline":"2027-01-31"}`.

## Deadline reminders
The **bell** in the top bar lists work not yet submitted that closes within 14 days or has passed, and Inbox items closing within 7 days.

The bell only shows while Fursa Desk is open. For a reminder on your phone, open an opportunity and press **Add to my calendar**: the file has reminders a week and a day before. Some calendar apps replace them with their own reminder times. If the deadline changes, add it again and delete the old event. No email or SMS is sent.

## Backups
Everything, documents included, is in the PostgreSQL database. Back up that one thing.

**On Railway:** open the Postgres service, then **Backups**, and turn on the daily and weekly schedules. Check this yourself: depending on your plan, none may be on. Restore from the same tab, then press **Deploy**. Wiping a volume deletes its backups too, so also keep a copy of your own. ([Railway docs](https://docs.railway.com/volumes/backups))

**Your own copy**, once a month or before a big change (use the database's public URL from Railway, and PostgreSQL tools of the same version as the server or newer):
```
pg_dump "<database URL>" -Fc -f fursa-YYYY-MM-DD.dump
pg_restore --no-owner -d "<URL of a new, empty database>" fursa-YYYY-MM-DD.dump
```
A dump holds your documents and password hashes. Keep it private and never commit it. Try a restore now and then: an untested backup may not work.

Keep a copy of the server variables in a password manager. They are not in the database.

## Before you use it for real
- Make the repository **private** (GitHub, Settings, General, Danger zone). It contains a paid template.
- Use a long owner password that you use nowhere else.
- Turn on backups.

## Test
```
npm install
npx playwright install chromium   # first time only
TEST_DATABASE_URL=postgres://postgres:fursa@localhost:5432/fursa_test npm test
```
`tests/isolation.test.js` reads the source and fails when a query on workspace data does not name the workspace. `tests/workspaces.test.js` signs in to two workspaces and checks that one cannot see or change the other.

**The tests erase everything in `TEST_DATABASE_URL`.** Create a separate database for them first (`docker exec fursa-db createdb -U postgres fursa_test`).

## Security
- Passwords are hashed with bcrypt. New people must replace their temporary password.
- Sessions are kept on the server and end after 15 idle minutes. Locking or signing out closes all open tabs.
- Repeated wrong passwords are blocked for 10 minutes, at sign-in and when changing a password.
- Pages run only scripts from this site.
- Who may call each route is listed and tested in `tests/permissions.test.js`.
- Every change is written to the audit log.
- Documents (up to 15 MB) are stored in the database and are always downloaded, never opened in the page.

**Known limits.**
- Someone who knows your email can block your sign-in for 10 minutes at a time by guessing wrongly from several networks.
- A post written to mislead the AI can affect what it says about it. Check the original post and link before you act.
- There is no two-step sign-in.

## Getting started
The first time a person opens the dashboard, a short welcome says what their role can do. It shows once.

Owners also see a **Getting started** checklist: write your profile, add a source, upload documents, collect once, move one opportunity into the pipeline. Nothing is ticked by hand. Each step turns done when the data exists. A profile counts only when it is at least 150 characters, is not the default text and has no `[brackets]` left. Press **Hide** to close it. A link to bring it back stays on the dashboard until every step is done.

The profile matters most: a short profile gives vague fit scores. Settings has a **Use a template** button that adds the lines to fill in below what you already wrote.

## Workspaces
Each customer is a **workspace**. Everything (people, sources, posts, opportunities, files, drafts, settings, limits, spending, audit log) belongs to one workspace, and nobody can see or change another one.

- The workspace comes from your sign-in. It is never read from the address or the request.
- The first workspace, "Odessa Lab Technologies", holds all data from before workspaces existed. The move is `migrations/001_workspaces.sql`. It runs once at the next start.
- The database refuses rows that point into another workspace.
- A workspace that is switched off ends its sessions and cannot sign in. Nothing is deleted.
- An email address belongs to one person in one workspace.
- Daily AI limit, runs per day and spending are counted per workspace. Collection runs go through the workspaces one after another.
- Odessa Lab creates workspaces on the **Workspaces** page (below). There is no self-signup, because every collection and draft costs real money.

### Plans and what people can do
A workspace has a trial end date or a paid-until date. A payment replaces the trial date. The state follows the dates:

| State | When | What works |
|---|---|---|
| Active / Trial | before the end date | everything. A banner appears in the last 7 days |
| Grace | up to 7 days after | everything, with a warning |
| Read-only | the next 7 days | read, search, print, download. Nothing changes, no collection, no drafts |
| Locked | after that | nobody can sign in. **Nothing is deleted** |
| Switched off | by Odessa Lab | same as locked. Sessions are deleted at once |

The first workspace has no end date, so it is never limited this way. Collection runs and the intake key skip workspaces that are read-only, locked or switched off.

### The Workspaces page (Odessa Lab only)
Set `PLATFORM_ADMIN_EMAIL` and `PLATFORM_ADMIN_PASSWORD` before the first start after this update. They create the platform workspace and its admin once. That admin sees only the Workspaces page:
- **New workspace:** name, owner and email. The app makes a temporary password and shows it once. The owner must change it at first sign-in. A new workspace starts with a 30 day trial and an **empty profile** (it never inherits Odessa Lab's).
- **Payment:** amount, method (M-Pesa, Selcom, bank), receipt, paid-until date. The same receipt cannot be recorded twice.
- **Reset owner password:** if the temporary password is lost, make a new one (shown once). The old password and sessions stop working.
- **Extend trial**, **Switch off**, **Switch on**.
- A payment can only move the end date later, never earlier. A date more than 3 years away is refused.
- It shows counts and dates for each workspace: people, number of opportunities, last active. **It never shows titles, files, notes, profiles or drafts.** There is no "sign in as the customer".
- Every action is written to the customer's own audit log ("Odessa Lab") and to the platform log.
- The database makes sure a platform admin can only exist in the platform workspace, and a customer workspace can never hold one.

### Email alerts
Every 15 minutes the server looks at each workspace that may work and emails its people about three things, once each:
- **A new opportunity in the Inbox** with a fit score at or above the workspace's limit (Settings > My alerts, owners only, default 70).
- **A deadline in 7 days** and **a deadline in 1 day**, for opportunities in Reviewing or Applying.

One email per person per round, with a link to each item. Each person switches their own alerts off under **Settings > My alerts**. Workspaces that are read-only, locked or switched off get nothing. A workspace causes at most 100 alerts in 24 hours. Opportunities already in the Inbox when alerts were first added are not announced.
Emails go through [Resend](https://resend.com). Set `RESEND_API_KEY`, `EMAIL_FROM` (an address on a domain you verified in Resend) and `APP_URL` (the public address, for links). **Without the key and the sender address nothing is sent.** If the email service is down the alert is tried again next round. If a deadline date is edited after its alert, that alert is not sent again.

### WhatsApp alerts (first choice) and email (second)
Most people in Tanzania already use WhatsApp, so alerts go there first. Each person chooses under **Settings > My alerts**:
- **WhatsApp first, email if WhatsApp is not possible** (the default),
- **WhatsApp and email**, or
- **Email only**.

To use WhatsApp a person types their number with the country code, gets a 6-digit code on WhatsApp, and types it back. Only then is the number saved (so nobody can make the app message someone else). A code works for 10 minutes and 5 tries. At most 3 codes an hour and 10 a day per person. At most 2 codes a day to the same number (across all workspaces), and codes may use only 75% of the daily limit so they cannot eat the alert budget. The page only ever shows the number masked, and **Remove** deletes it.

WhatsApp messages are charged **per message** by Meta (about US$ 0.004 for a utility message in Tanzania, according to a third-party price list; check Meta's rate card). So every message is counted in `message_log` and limited: **each workspace** has "WhatsApp messages per day" on the Limits button (starting plan: 20), and **the whole app** has `PLATFORM_WHATSAPP_DAILY_MAX` (default 300). Over a limit, the alert goes by email. Every message is counted *before* it is sent, so a crash cannot make it go twice. If WhatsApp does not answer in time, it counts as sent (it may have arrived). If WhatsApp refuses, WhatsApp is left alone for 30 minutes; if nobody could be reached, the alert is tried again in the next round.

**Set up (Odessa Lab, once):**
1. In Meta Business Suite, make a WhatsApp Business account and add a phone number. Business verification is needed for real volume.
2. Make a permanent access token (a system user with `whatsapp_business_messaging`). Set `WHATSAPP_TOKEN` and `WHATSAPP_PHONE_ID` (the phone number id) on Railway.
3. Create and get approved two message templates, language `en`:
   - **`fursa_alert`**, category *Utility*, body: `Hello {{1}}, here is your Fursa Desk update: {{2}}. Open the app: {{3}}. You can switch these alerts off in Settings > My alerts.`
   - **`fursa_code`**, category *Authentication*, with the *Copy code* button, body: `{{1}} is your Fursa Desk verification code.`
   Other names can be set with `WHATSAPP_TEMPLATE_ALERT` and `WHATSAPP_TEMPLATE_CODE`.
4. Without the token and the phone number id nothing is sent and the page says WhatsApp is not set up. Alerts then come by email.

Known limits: Meta may judge "new matches" as *Marketing* (about 5 times the price) instead of *Utility*. There is no reply handling (a person removes their number in Settings). If many people block the number, Meta lowers its quality rating.

### Guided setup (profile questions)
A new workspace's owner sees a box on the dashboard: **Tell Fursa Desk about you**. About 13 questions: who is applying, what the project does, where, registration, stage, traction, which kinds of opportunity (grants, competitions, accelerators, fellowships, awards, loans), sectors, useful size of funding, where they can apply, and what to leave out. The **server** writes the profile from the answers (no AI call, no cost), so the AI judges fit from a clear profile. The answers are kept and can be changed from **Settings > Answer questions**. **Not now** puts the box away. The profile text can still be edited by hand. Each workspace has its own answers.

### Limits and cost
Odessa Lab sets what each workspace may use on the **Limits** button of the Workspaces page. The technical settings (models, schedule, runs, posts, look-back, daily AI limit) are also set there, per workspace, and may never be above these limits. An owner cannot change them. A new customer workspace starts with: 5 sources, 2 runs a day, 10 posts per source, US$ 0.50 of AI a day, US$ 8 of AI a month, 1 draft at a time. The first workspace has no platform limits.
- **Day and month:** every paid AI call sets its worst price aside first. If the workspace's day or month is used up, the call is not made and the person is told which limit stopped it.
- **Total:** `PLATFORM_DAILY_CAP_USD` (default 5) is the most all workspaces together may spend on AI in one day. The Workspaces page shows today's total against it, and each workspace's cost today and this month.
- **Sources and drafts:** a workspace cannot add more sources than its limit, and writes only its own number of drafts at once (the whole app: 6).
- **The first workspace** (Odessa Lab's own) has no plan limits and is not stopped by the total. An empty field in the Limits dialog removes that limit.
- **Runs:** at most 4 collections run at the same time in the whole app. More wait for the next try.
- **Check these numbers against real Apify and AI bills** before inviting many people. Apify's cost is limited by runs × sources × posts, but it is not measured in dollars.

### Privacy and terms
`privacy.html` and `terms.html` are open to everyone and linked from sign-in. They are **drafts** and show a notice until `LEGAL_REVIEWED=true`. Have a Tanzanian lawyer read them and fill the `[...]` gaps first. Set `SUPPORT_CONTACT` to what customers should see in the plan warnings.

**Before you deploy:** the database must be PostgreSQL 15 or newer. Make a backup first (Railway, Postgres, Backups) and keep a copy. If you roll back the app after the migration, the old version will not work, so restore the backup too.

## Roles
| Role | Can do |
|---|---|
| owner | everything, including people, sources, deleting opportunities and the audit log |
| member | read, add and change opportunities, checklists, notes, documents and drafts |
| viewer | read only |

## API
All routes need a signed-in session, except `/api/login` and `/health`.

| Area | Routes |
|---|---|
| Sign-in | `POST /api/login`, `/api/logout`, `GET /api/me`, `POST /api/me/password`, `/api/session/lock`, `/api/session/activity` |
| Odessa Lab | `GET/POST /api/platform/workspaces`, `POST .../:id/suspend`, `/reactivate`, `/trial`, `GET/PUT /api/me/alerts`, `POST /api/me/whatsapp`, `POST /api/me/whatsapp/verify`, `DELETE /api/me/whatsapp`, `GET/PUT /api/setup`, `POST /api/setup/dismiss`, `/reset-owner`, `/limits`, `GET /api/platform/usage`, `GET/POST .../:id/payments` (platform admins only) |
| Getting started | `GET /api/onboarding` (the five steps, read from real data), `POST /api/me/guide` (`welcomeSeen`, `hidden`; each person's own) |
| Opportunities | `GET, POST /api/opportunities`, `GET, PATCH, DELETE /api/opportunities/:id` |
| Checklist and notes | `POST /api/opportunities/:id/checklist` or `/notes`, `PATCH, DELETE /api/checklist/:id` or `/api/notes/:id` |
| Documents | `GET, POST /api/documents`, `GET` (download), `DELETE /api/documents/:id` |
| Drafts | `GET, POST /api/opportunities/:id/drafts`, `POST /api/opportunities/:id/drafts/generate` |
| Collection | `GET, PUT /api/settings`, `GET /api/ingest`, `POST /api/ingest/run` |
| Sources | `GET /api/sources`; owners add, change and remove |
| Owner only | `/api/users`, `GET /api/audit` |

## Welcome page, sign-up and Help
- **Welcome** (`welcome.html`): what Fursa Desk does, how it works, a free-trial and packages section, and a short FAQ. Someone who opens the bare address and is not signed in lands here. The example item on it starts with "Sample:". It is not a real announcement.
- **Register** (`register.html`): anyone can open a workspace. Company or project name, name, email, password, and a tick for the terms and privacy notice. The new person becomes the **owner** of a new private workspace with a **14-day trial** (same plan limits as any customer), is signed in, and lands on the dashboard to follow the Getting started list. The time the terms were accepted is saved.
- **Help** (`help.html`): public, searchable, with a **?** link in the top bar of the app. If you change how the app works, change the Help text in the same pull request.
- Odessa Lab marks these workspaces **Self sign-up** on the Workspaces page. Payment, extending a trial and switching off work as before.
- **What protects it from abuse:** a hidden field for scripts, at most 5 workspaces an hour from one connection, and at most 30 a day for the whole app. All limits count only valid forms. There is **no email check yet**: anyone can sign up with an address that is not theirs. The plan limits and the app-wide daily ceiling cap the cost.
- Variables (all optional): `SIGNUP_ENABLED=false` closes sign-up (the page says so, the route answers 403), `SIGNUP_TRIAL_DAYS` (default 14), `SIGNUP_PER_IP_PER_HOUR` (default 5), `SIGNUP_MAX_PER_DAY` (default 30).
- **Packages and prices** are not set yet. The welcome page says they will be shown before the first trials end. Edit the *Packages* box in `public/welcome.html` when they are decided, and the *Trial* topic in `public/help.html`.

## Pages
| Page | What it does | Dason reference |
|---|---|---|
| Dashboard | Welcome pop-up (once per person), Getting started checklist (owners; can be hidden), stat cards, pipeline bar, Needs attention, Inbox preview, New opportunity | BRELA Desk dashboard |
| Inbox | Add to pipeline (eligibility points become the checklist), dismiss, restore | |
| Pipeline | Drag a card, or use its menu, to change stage; filter by text and deadline | BRELA Desk case board |
| Opportunity | Edit details, delete (owner), checklist, stage, deadline, notes, document upload, application draft | flatpickr, Dropzone |
| Calendar | Month and list views of deadlines | apps-calendar, FullCalendar |
| Documents | Reusable files: upload, download, delete | Dropzone |
| Search | Large centred top bar with suggestions (arrows, Enter), and a results page | BRELA Desk universal search |
| Bell (every page) | Deadline reminders |
| Settings | Watched accounts and hashtags, your profile (with a template and a list of what to include), Costs (AI today and this month, by day, by model, posts collected), Collection (Run now), My alerts | |
| Welcome, Register, Help | Public pages: what the app does and the trial, opening a workspace, searchable help | |

## Roadmap
1. UI fidelity
2. Backend: Express + PostgreSQL on Railway, login, roles, audit log, API
3. Connect the UI to the API
4. Instagram ingestion (Apify) and Claude analysis into the Inbox
5. Claude drafts applications; you review and submit
6. Hardening: reminders, backups, security checks (this)
