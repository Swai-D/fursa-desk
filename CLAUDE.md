# Fursa Desk: working rules

- English only in the app UI.
- Same structure as brela-desk: static pages in `public/`, one script per app (`fursa.js`) that renders by `data-page`, shared topbar in `topbar.js`. No build step.
- Reference assets with relative paths and exact file-name capitals (Railway runs on Linux).
- Never commit `.env`, API keys or documents. Keep Apify and Anthropic keys server-side.
