# Pointing Offdesk at a private Offdesk Cloud

Nothing in the Hub, the CLI or the app needs a code change to use an Offdesk Cloud
other than `app.offdesk.so`. Set these:

| Where | Variable | Default | What it is |
| --- | --- | --- | --- |
| Hub | `OFFDESK_CLOUD_URL` | `https://app.offdesk.so` | The Cloud the Hub signs in to and syncs with |
| Hub | `OFFDESK_RELAY_DOMAIN` | `relay.offdesk.cloud` | The domain the Cloud's relay hosts live under |
| CLI | `OFFDESK_CLOUD_URL` (or `url` under `[cloud]` in config.toml) | `https://app.offdesk.so` | `offdesk cloud …` |
| App build | `VITE_OFFDESK_CLOUD_URL` | `https://app.offdesk.so` | The Cloud a new sign-in uses; shown in org and Space links |
| App build | `VITE_OFFDESK_SITE_URL` | `https://offdesk.so` | The website: home, privacy, terms |
| Web page | `window.__OFFDESK_RUNTIME__ = { cloudUrl, siteUrl, apiOrigin, mode }` | | The same, injected by the server without rebuilding |

An app that is signed in keeps using the address it signed in to. Org and Space links
(`<host>/<org>/<space>`) show that address's host. The app code reads all of these
in `packages/app/lib/cloudEndpoints.ts`; no other file names a domain.
