# Fursa Desk

Opportunity tracker for founders: find funding and competition opportunities on Instagram, triage them with Claude, and track every application from review to result.

**Stack (same as BRELA Desk):** Node.js + Express, PostgreSQL, the Dason (Bootstrap 5) template in `public/`. No build step.

## Status
Static UI prototype (`public/`), with the look of BRELA Desk. It runs from sample data in your browser (localStorage). There is no backend, login, Instagram ingestion or Claude drafting yet.

## Run the prototype
```
npm start
```
This runs `npx serve public` (it downloads `serve` the first time). You can also open `public/index.html` in a browser. Use **Reset sample data** in the profile menu to start over.

## Test
Needs Node 20 or newer.
```
npm install
npx playwright install chromium   # first time only
npm test
```
The tests open every page at desktop and phone width and fail on console errors, missing files or sideways scrolling. They also check stage changes, the deadline picker, the file list and empty states.

## Pages
| Page | What it does now | Dason reference |
|---|---|---|
| Dashboard | Stat cards, pipeline bar, Needs attention, Inbox preview, New opportunity | BRELA Desk dashboard |
| Inbox | Add to pipeline, or dismiss after a confirmation | |
| Pipeline | Drag a card, or use its menu, to change stage; search and filter by deadline | BRELA Desk case board |
| Opportunity | Checklist, stage, deadline, notes, file drop area (files are listed, not saved) | flatpickr, Dropzone |
| Calendar | Month and list views of deadlines | apps-calendar, FullCalendar |
| Documents, Settings | Placeholders | |

Search and "Ask Claude to draft" are switched off until later phases.

## Roadmap
1. UI fidelity (this)
2. Backend: Express + PostgreSQL on Railway, login, roles, audit log, API
3. Connect the UI to the API
4. Instagram ingestion (Apify) and Claude analysis into the Inbox
5. Claude drafts applications; you review and submit
6. Hardening: reminders, backups, security checks
