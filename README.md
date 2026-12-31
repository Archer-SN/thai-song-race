# จังหวะนี้เพลงอะไร 🍪 • Thai Song Race

Self-hosted multiplayer song-guessing race game featuring **Tattoo Colour**, **COCKTAIL**, **POLYCAT**, and **Thai Popular Hits 30M+** (498 playable YouTube-streamed tracks pre-bundled in [`server/catalog-seed.json`](server/catalog-seed.json), plus local audio upload support). Clips start at **0.5 seconds** and grow longer (`0.5s → 1s → 2s → 4s → 7s → 12s`) while you race your friends in real time.

## Features

- **White Pastel Christmas & Cookies UI**: Mobile-first responsive bilingual interface (**TH / EN**), spinning chocolate-chip cookie vinyl disc, gentle snowflakes, and toggleable game SFX.
- **Hybrid Audio Engine (YouTube IFrame Streaming + Local Audio)**:
  - Official YouTube IFrame Player streaming (veiled during guessing, video revealed on Reveal) with instant stage transitions (`0.5s → 1s → 2s → 4s → 7s → 12s`).
  - Local audio files sliced & cached server-side via `ffmpeg` (`-map_metadata -1`, auto-trimmed leading silence, opaque tokenized clip URLs).
- **Real-Time Multiplayer Race**:
  - Shareable 5-letter room code & invite link (zero login), plus **Solo Practice**.
  - 5-second grace countdown after first solver (or **Sudden Death** toggle), unanimous skip fast-forward, stage + ms speed + streak scoring, optional **Random segment** mode, optional late-stage Album/Year hints, auto-reconnect, mid-game join, and 15s host failover.
- **Password-Protected Admin UI (`/admin`)**: Add Thai bands, search/import YouTube album playlists via official YouTube Data API v3 or paste YouTube links (oEmbed), upload local audio files, preview 0.5s slices, and edit aliases or custom start offsets.

---

## Deploy on a CloudStack VM (Recommended)

### 1. SSH into your CloudStack VM
```bash
chmod 600 ~/.ssh/<your-key>
ssh -i ~/.ssh/<your-key> <user>@<vm-public-ip>
```

### 2. Clone and run the one-command CloudStack deploy script
```bash
git clone <your-github-repo-url>
cd thai-song-race
chmod +x scripts/deploy-cloudstack.sh
./scripts/deploy-cloudstack.sh
```

By default this installs Docker (if needed), generates `.env`, builds the app with all **4 bands / 498 songs** pre-seeded, and serves on **port `80`** (`http://<vm-public-ip>`).

- To run on port `3000` instead:
  ```bash
  HOST_PORT=3000 ./scripts/deploy-cloudstack.sh
  ```
- To enable **automatic HTTPS** with a domain pointed at your CloudStack public IP:
  ```bash
  DOMAIN=songs.yourdomain.com ./scripts/deploy-cloudstack.sh
  ```

### 3. Open ports in CloudStack Console
In your **Apache CloudStack UI**:
- **Isolated Network**: go to **Network → Public IP Addresses → your IP**:
  1. **Firewall**: allow Source CIDR `0.0.0.0/0`, Protocol `TCP`, Start/End Port `80` (or `3000`, plus `443` if using `DOMAIN`).
  2. **Port Forwarding**: forward Public Port `80` → Private Port `80` (or `3000 → 3000`) to your VM instance.
- **Shared Network (Security Groups)**: add an **Ingress Rule** for `TCP` port `80` (or `3000`) from `0.0.0.0/0`.

### 4. Updating later on CloudStack
```bash
cd thai-song-race
git pull
docker compose up -d --build
```

---

## Local Development

Requirements: Node.js 22+ and `ffmpeg`.

```bash
cp .env.example .env
npm install
npm run build
npm start
```

Open `http://localhost:3000` (Admin UI: `http://localhost:3000/admin`).

For hot-reload development:
```bash
npm run dev
```
