# Calvary Crown Academy: Holiday Assignment portal

A small static site where teachers send in holiday assignment questions by class and subject.

- `public/` is the site (plain HTML, CSS and JavaScript, no build step). Cloudflare Pages serves it, and every push to `main` redeploys it automatically (see `.github/workflows/cloudflare-pages.yml`).
- `apps-script/Code.gs` is the backend. It runs as a Google Apps Script web app attached to a Google Sheet and a Drive folder.
- Nothing private lives in this repository. The admin password, the sheet ID and the Drive folder ID are Script Properties inside Apps Script.
- `public/config.js` holds the web app URL once it is deployed.
