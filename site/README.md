# Photon landing page

The page at **photon.quarks.stream**: what Photon is, a button to the browser version at
[chat.quarks.stream](https://chat.quarks.stream/), and a link to the latest download.

It's plain HTML and CSS in `public/`, served by a Cloudflare Worker with static assets
(`quarks-photon`, see `wrangler.jsonc`). It's separate from the app: nothing here is built into
the desktop app or the Docker image.

## Try it locally

```bash
cd site
npx wrangler dev
```

## Put it live

```bash
cd site
npx wrangler deploy
```

The first deploy creates the `quarks-photon` Worker and attaches `photon.quarks.stream` to it as a
custom domain, which also creates the DNS record in the quarks.stream zone. Later deploys only
update the files. `chat.quarks.stream` (the `quarks-chat` Worker) isn't touched.
