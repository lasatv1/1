# Ruster Ball: production-grade for $0

Checked in **November 2026**. Free tiers change, so confirm the limits on each provider's page.

## Already in place

| Area | What runs | Cost |
|---|---|---|
| Hosting | GitHub Pages (CDN, HTTPS), login-gated, data encrypted (AES-256-GCM) | free |
| Data pipeline | GitHub Actions every 15 min: sync → Neon Postgres → encrypted snapshot → live layers | free (public repo) |
| Database | Neon Postgres + PostGIS (history, provenance) | free, no card |
| CI | `ci.yml`: backend tests + dependency audit, frontend type-check, tests, build, `npm audit` | free |
| Security scanning | `codeql.yml`: CodeQL (JS/TS, Python, Actions), weekly + every push | free for public repos |
| Dependency updates | `dependabot.yml`: weekly npm/pip PRs, monthly Actions updates | free |
| Schedule safety | `keepalive.yml`: monthly marker commit, so GitHub never pauses the 15-minute job after 60 idle days | free |
| Outage alert | Optional heartbeat step: pings `CTA_HEALTHCHECK_URL` after each successful deploy | free (see 1 below) |

## Do next, in priority order (all free, no card)

1. **Get alerted when live data stops.** Create a free [Healthchecks.io](https://healthchecks.io/pricing) check (the Hobbyist plan has 20 checks). Use period 15 min and grace 30 min. Add its ping URL as the secret `CTA_HEALTHCHECK_URL`. If the job fails or GitHub stalls, you get an email.
2. **Get alerted when the site is down.** Add an HTTPS monitor for `https://lasatv1.github.io/1/` on [UptimeRobot](https://uptimerobot.com/pricing/) (free: 50 monitors, 5-minute checks, one status page).
3. **Harden the accounts.** These matter more than any code change:
   - Turn on 2FA for GitHub, Neon and Cloudflare.
   - Replace the site password with a long passphrase (5+ random words): `gh secret set CTA_SITE_PASSWORD -R lasatv1/1`. A short dictionary word can be guessed offline from the public encrypted file.
   - Regenerate the AISStream key (it was shared in chat) and update `CTA_AISSTREAM_API_KEY`.
4. **Enable the GitHub security toggles** (Settings → Code security, a few clicks):
   - Dependabot alerts and security updates;
   - secret scanning with push protection, which blocks commits that contain keys;
   - a branch ruleset on `main` that requires the CI checks to pass.
5. **Use a custom domain.** Point `atlas.apexred.tech` at GitHub Pages: add a CNAME record `atlas → lasatv1.github.io` in Cloudflare (DNS only, grey cloud), then set the domain under Settings → Pages. HTTPS is issued automatically. The workflow's `VITE_BASE` must become `/` at the same time.
6. **Track errors in the browser.** [Sentry's](https://sentry.io/pricing/) free Developer plan (1 user, about 5,000 errors a month) catches crashes from the live feeds and WebGL in real browsers. It's a small SDK addition with a DSN; never send personal data.
7. **Back up the database off Neon.** Add a nightly Actions job that runs `pg_dump` and uploads the dump, encrypted with a secret, as a 7-day workflow artifact. Neon's free plan also keeps a short point-in-time history.
8. **Better conflict data.** Request free researcher tokens from UCDP and/or ACLED. They add verified, curated conflict events beside GDELT's automatic news coding. Store them as secrets.
9. **Make it installable.** As a Progressive Web App, it installs to your phone and desktop and opens instantly from cache. No cost.
10. **Performance budget.** Add Lighthouse CI on pull requests to keep load time and accessibility from regressing.

## Things that would cost money (avoid unless needed)

- Private repository + Pages: needs a paid GitHub plan. The public repo is fine because there are no secrets in code and the data is encrypted.
- Real-time (second-by-second) global aircraft or ships: needs a paid data plan or your own server running continuously.
- Per-user accounts with server-side enforcement: needs a backend, for example Cloudflare Access (free for up to 50 users, but the signup may ask for a card).
