# Fursa Desk

Opportunity tracker for founders: find funding and competition opportunities on Instagram, triage them with Claude, and track every application from review to result.

**Stack (same as BRELA Desk):** Node.js + Express, PostgreSQL, the Dason (Bootstrap 5) template in `public/`. No build step.

## Status
UI prototype only (`public/`). It runs from sample data in the browser (localStorage). Backend, Instagram ingestion and Claude drafting come next.

## Run the prototype
```
npx serve public
```
or open `public/index.html` in a browser. Use **Reset sample data** in the profile menu to start over.

## Pages
Dashboard, Inbox (Claude finds, you approve), Pipeline (drag between stages), Opportunity (checklist, draft, notes, status), Calendar. Documents and Settings are placeholders.

## Roadmap
1. UI prototype (this)
2. Backend: Express + PostgreSQL on Railway, login, real data
3. Instagram ingestion (Apify or MCP) and Claude analysis into the Inbox
4. Claude drafts applications; you review and submit
