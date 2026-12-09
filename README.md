# Lynchshire

Landing page for the Lynch family of Columbus, Ohio — served at **https://lynchshire.com** by a Cloudflare Worker with static assets.

## Structure

```
public/          Static site (served as-is)
  index.html     Landing page
  styles.css     Styles
  crest.svg      Family crest
  favicon.svg    Tab icon
  404.html       Not-found page
wrangler.jsonc   Worker config (assets + custom domains)
```

## Develop

```sh
npm install
npm run dev        # http://localhost:8787
```

## Deploy

1. `npx wrangler login` (one time)
2. Make sure the `lynchshire.com` zone is active on your Cloudflare account.
3. `npm run deploy` — publishes the Worker and attaches `lynchshire.com` and `www.lynchshire.com` as custom domains (DNS records and certificates are created automatically).

To auto-deploy on every push, connect this repo in the Cloudflare dashboard under **Workers & Pages → lynchshire → Settings → Builds**.
