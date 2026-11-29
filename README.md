# Binance ICT + SMC Futures

Testnet-first operations console for Binance USDT-M Futures with a React dashboard, Express REST/WebSocket server, encrypted API credentials, SQLite persistence, and multi-timeframe ICT/SMC signal scanning.

> Trading futures is high risk. Signals and risk controls do not guarantee profit. Start on Testnet. Use an API key with futures access only; never grant withdrawal permission.

## Requirements

- Node.js 22 or newer and npm
- A Binance Futures Testnet account for initial API testing
- Three private environment values: `ADMIN_PASSWORD` (12+ characters), `JWT_SECRET` (32+ characters), and `ENCRYPTION_KEY` (exactly 64 hex characters)

## Local setup

```sh
cp .env.example .env
```

Set strong unique values in `.env`. Generate an encryption key with `openssl rand -hex 32` and a JWT secret with `openssl rand -base64 48`. Keep `.env` private; it is ignored by Git. Do not paste secrets into source files, issues, or chat.

```sh
npm install
npm run build
npm start
```

Open `http://localhost:5000`. The first administrator is created at startup using `ADMIN_EMAIL` and `ADMIN_PASSWORD`. The default email is `turikumwenayofabrice3@gmail.com`. Change the initial password after login.

For frontend/backend hot reload, run `npm run dev`; the UI is served by Vite and proxies `/api` and `/ws` to port 5000. Start the API with `npm run dev:api` if you prefer separate terminals.

## Security and exchange setup

- The app defaults to Binance Futures Testnet. Live trading is disabled unless `ENABLE_LIVE_TRADING=true` and an admin confirms live mode in the control panel.
- Enter the key/secret in the authenticated admin panel. Credentials are validated against Binance before storage and encrypted with AES-256-GCM using `ENCRYPTION_KEY`.
- API keys are never returned to the browser. Disable withdrawals on the exchange key.
- Session cookies are HttpOnly, SameSite, and Secure in production. Login is rate limited; protected routes require a valid session.
- Never change `ENCRYPTION_KEY` after credentials have been saved unless you have securely re-encrypted those credentials; losing the key makes them unrecoverable.

## Strategy and risk

The scanner uses closed-candle 4H/1H/15M data to evaluate structure direction, swings, BOS/CHoCH/MSS, liquidity sweeps, FVG/OB zones, premium/discount, OTE, entry confirmation, confluence, and risk/reward. Accepted and rejected setup reasons are recorded. Automated entries require a connected Binance account, enabled auto-trading, an active bot, and all risk/live-mode gates. If protective stop placement cannot be verified, entries are halted.

Signal rules are configurable but remain analytical tools, not financial advice. Exchange connectivity, rate limits, precision filters, partial fills, and regional availability can affect execution.

## Database and persistent storage

SQLite is created automatically at `DATA_DIR/trading.db` (default `./data/trading.db`). Tables are initialized safely without erasing existing data. Back up the database and the matching encryption key together. Do not commit database files.

## Docker

```sh
docker build -t binance-ict-smc-bot .
docker run --rm -p 5000:5000 \
  -e ADMIN_EMAIL=turikumwenayofabrice3@gmail.com \
  -e ADMIN_PASSWORD='choose-a-long-unique-password' \
  -e JWT_SECRET='set-at-least-32-random-characters-here' \
  -e ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  -e DEFAULT_ENVIRONMENT=testnet \
  -e ENABLE_LIVE_TRADING=false \
  -v bot-data:/app/data \
  binance-ict-smc-bot
```

For production, inject secrets via the hosting platform's secret manager instead of shell history.

## Railway deployment

1. Create a private GitHub repository. Upload the extracted project files directly to its root (not inside another nested project folder). Keep `.env`, `node_modules`, and `data/*.db` out of Git.
2. In Railway, create a project from that GitHub repository. The included `railway.toml` selects the Dockerfile and health endpoint. Railway provides `PORT`; the app listens on it.
3. Add a persistent volume mounted at `/app/data`, then set `DATA_DIR=/app/data`.
4. Add `ADMIN_PASSWORD`, `JWT_SECRET`, and `ENCRYPTION_KEY` through Railway Variables. Ensure the encryption key is 64 hexadecimal characters. Set `NODE_ENV=production`, `DEFAULT_ENVIRONMENT=testnet`, and `ENABLE_LIVE_TRADING=false`.
5. Add a Railway public domain and wait for the `/api/healthz` health check to pass. Sign in, change the admin password, connect Testnet credentials, and validate before enabling automation.
6. Only consider live trading after independent testing and explicit confirmation in the app. Set `ENABLE_LIVE_TRADING=true` in the platform variables to permit the explicit admin control; production still defaults to Testnet until configured.

## Tests

```sh
npm test
```

The smoke test starts an isolated server with throwaway test-only secrets and a temporary database, checks health, verifies first-admin login and protected session, confirms HttpOnly/Secure/SameSite cookies, and checks SQLite persistence. It does not connect to Binance or test live trading. Binance account validation should be tested manually with a Testnet API key.

## Main routes

- `GET /api/healthz` — health check
- `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` — session
- `GET /api/dashboard`, `/api/markets`, `/api/signals`, `/api/trades`, `/api/positions` — authenticated app data
- `/ws` — authenticated market updates

The source of truth is the API route implementation; all private endpoints require authentication and admin-only controls enforce role checks.
