# Fursa Desk

Opportunity tracker for founders: find funding and competition opportunities on Instagram, triage them with Claude, and track every application from review to result.

**Stack (same as BRELA Desk):** Node.js + Express, PostgreSQL, the Dason (Bootstrap 5) template in `public/`. No build step.

## Status
Phase 3 is in place: the pages read and save real data in PostgreSQL, behind sign-in. There is no Instagram ingestion or Claude drafting yet, so you add opportunities yourself with **New opportunity**. A new installation starts empty.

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

Do not set `NODE_ENV=development` on Railway. Without it, cookies are sent over HTTPS only. `ENCRYPTION_KEY`, `APIFY_TOKEN` and `ANTHROPIC_API_KEY` are not used yet.

## Test
```
npm install
npx playwright install chromium   # first time only
TEST_DATABASE_URL=postgres://postgres:fursa@localhost:5432/fursa_test npm test
```
**The tests erase everything in `TEST_DATABASE_URL`.** Create a separate database for them first (`docker exec fursa-db createdb -U postgres fursa_test`).

## Security
- Passwords are hashed with bcrypt. New people must replace their temporary password.
- Sessions are kept on the server and end after 15 idle minutes. Locking or signing out closes all open tabs.
- Repeated wrong passwords are blocked for 10 minutes.
- Every change is written to the audit log.
- Documents (up to 15 MB) are stored in the database and are always downloaded, never opened in the page.

## Roles
| Role | Can do |
|---|---|
| owner | everything, including people, sources, deleting opportunities and the audit log |
| member | read, add and change opportunities, checklists, notes and documents |
| viewer | read only |

## API
All routes need a signed-in session, except `/api/login` and `/health`.

| Area | Routes |
|---|---|
| Sign-in | `POST /api/login`, `/api/logout`, `GET /api/me`, `POST /api/me/password`, `/api/session/lock`, `/api/session/activity` |
| Opportunities | `GET, POST /api/opportunities`, `GET, PATCH, DELETE /api/opportunities/:id` |
| Checklist and notes | `POST /api/opportunities/:id/checklist` or `/notes`, `PATCH, DELETE /api/checklist/:id` or `/api/notes/:id` |
| Documents | `GET, POST /api/documents`, `GET` (download), `DELETE /api/documents/:id` |
| Owner only | `/api/sources`, `/api/users`, `GET /api/audit` |

## Pages
| Page | What it does | Dason reference |
|---|---|---|
| Dashboard | Stat cards, pipeline bar, Needs attention, Inbox preview, New opportunity | BRELA Desk dashboard |
| Inbox | Add to pipeline (eligibility points become the checklist), dismiss, restore | |
| Pipeline | Drag a card, or use its menu, to change stage; filter by text and deadline | BRELA Desk case board |
| Opportunity | Checklist, stage, deadline, notes, document upload | flatpickr, Dropzone |
| Calendar | Month and list views of deadlines | apps-calendar, FullCalendar |
| Documents | Reusable files: upload, download, delete | Dropzone |
| Search | Large centred top bar with suggestions (arrows, Enter), and a results page | BRELA Desk universal search |
| Settings | Placeholder until Phase 4 | |

## Roadmap
1. UI fidelity
2. Backend: Express + PostgreSQL on Railway, login, roles, audit log, API
3. Connect the UI to the API (this)
4. Instagram ingestion (Apify) and Claude analysis into the Inbox
5. Claude drafts applications; you review and submit
6. Hardening: reminders, backups, security checks
