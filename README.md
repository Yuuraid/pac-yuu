# Pacyuu

Endless 4-map rotating `28x31` web Pac-Man (alternating **Yozakura Ryokan** and **Yozakura Kouboou** themes starring Yuura) with custom pixel-art assets, Born4Yuu SFX, a toggleable global leaderboard (best score per username, Top 5 highlighted), and full server-side deterministic replay verification on Netlify Functions + Turso (libSQL).

## Local Development

```bash
npm install
npm run dev
```

`npm run dev` runs both the Vite frontend and a local middleware bridge for `/api/*` backed by a local SQLite file (`local.db`), so you can play, submit scores, and test admin replay auditing without any cloud setup.

- Play: `http://localhost:5173/`
- Admin audit, replay viewer & moderation (`DEL RUN` / `DEL USER`): `http://localhost:5173/?admin=1` (default dev admin key: `dev-admin-key`, or set `ADMIN_KEY` in `.env`)

## Replacing Placeholder Pixel Art

See [ASSETS.md](./ASSETS.md) for exact filenames and pixel dimensions (`16x16` tiles, `32x32` character sprites, `96x32` 3-frame player sheet, or optional `448x496` full `map.png`).

To regenerate the default placeholder PNGs at any time:

```bash
npm run gen:assets
```

## Deploying to Netlify + Turso

1. Create a free database on [Turso](https://turso.tech/) and copy its `libsql://...` URL and auth token.
2. Push this repository to GitHub and import it into Netlify (build command `npm run build`, publish directory `dist`, functions directory `netlify/functions` are pre-configured in `netlify.toml`).
3. Set these environment variables in Netlify Site Configuration:
   - `TURSO_DATABASE_URL`: your `libsql://...` database URL
   - `TURSO_AUTH_TOKEN`: your Turso auth token
   - `SESSION_SECRET`: a random 32+ character string for HMAC-signing session tokens
   - `ADMIN_KEY`: a strong secret key for accessing `/?admin=1` audit logs & replays
   - `IP_HASH_SALT`: a random string used to hash submitter IPs for alt-account auditing

Tables (`runs` and `leaderboard`) are created automatically on the first request.

## Testing

```bash
npm test
npm run build
```
