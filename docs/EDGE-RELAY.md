# Sub-15s Edge Telemetry Relay (Cloudflare Worker + Durable Object)

GitHub Pages runs static scheduled jobs every 15 minutes. To stream EW GPS jamming (`adsb.lol` NIC/NACp) and emergency squawk updates every **15 seconds** at `\$0` on Cloudflare's free tier:

```powershell
cd relay
npm install
npx wrangler deploy
```

Then add the deployed worker URL (`wss://<your-worker>.workers.dev/ws`) as a repository variable or secret `VITE_LIVE_RELAY_URL` in GitHub Actions (`.github/workflows/pages.yml`). When running locally with the FastAPI backend, the frontend automatically falls back to polling `/api/live/frame`.
