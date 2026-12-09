# Lynchshire

Landing page for the Lynch family of Columbus, Ohio — served at **https://lynchshire.com** by a Cloudflare Worker, with a built-in editor at **/admin**.

## Editing the site

Go to **https://lynchshire.com/admin** and sign in with the editor password. From there you can:

- **Family members** — add, edit, reorder and delete cards, each with an optional photo.
- **Photo gallery** — drag in photos (resized in the browser before upload), add captions, reorder, delete.
- **Site text** — tagline, welcome message, section subtitles and contact email.

Changes go live the moment you save. Set or change the editor password with:

```sh
npx wrangler secret put ADMIN_PASSWORD
```

Changing it signs everyone out.

## How it works

- **D1** database `lynchshire-db` — site text, family members, photo list (`migrations/`).
- **R2** bucket `lynchshire-media` — the image files, served at `/media/...`.
- **Worker** (`src/index.js`) — `/api/content` (public), `/api/admin/*` (password-protected), `/media/*`.
- Everything else in `public/` is served as static files.

## Structure

```
src/index.js     Worker: content API, admin API, media
migrations/      D1 schema
public/          Static site (served as-is)
  index.html     Landing page
  site.js        Loads CMS content + gallery viewer
  admin/         The /admin editor
  styles.css     Styles
  crest.svg      Family crest
  favicon.svg    Tab icon
  404.html       Not-found page
wrangler.jsonc   Worker config (assets + custom domains)
```

## Develop

```sh
npm install
echo ADMIN_PASSWORD=some-local-password > .dev.vars
npx wrangler d1 migrations apply lynchshire-db --local
npm run dev        # http://localhost:8787 and /admin
```

## Deploy

1. `npx wrangler login` (one time)
2. Make sure the `lynchshire.com` zone is active on your Cloudflare account.
3. `npx wrangler d1 migrations apply lynchshire-db --remote` (only when `migrations/` changes)
4. `npm run deploy` — publishes the Worker and attaches `lynchshire.com` and `www.lynchshire.com` as custom domains (DNS records and certificates are created automatically).

To auto-deploy on every push, connect this repo in the Cloudflare dashboard under **Workers & Pages → lynchshire → Settings → Builds**.
