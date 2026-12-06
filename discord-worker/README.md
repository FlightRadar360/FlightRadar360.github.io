# FlightRadar360 Discord and photo moderation Worker

The Worker provides Discord sign-in, verified Discord identities, and the secure API for the moderated aircraft-photo gallery. The photo moderation endpoints require a private Supabase service-role key stored only as a Cloudflare Worker secret.

## Configure the Worker

1. In Supabase, run [`../supabase/flight-photo-gallery.sql`](../supabase/flight-photo-gallery.sql) and [`../supabase/airport-control.sql`](../supabase/airport-control.sql) in the SQL Editor. The airport migration creates private controller and queue tables plus atomic position-management functions.
2. In Cloudflare, open the `flightradar360-discord-oauth` Worker settings and add `SUPABASE_SERVICE_ROLE_KEY` as a secret using the service-role key from the Supabase API settings. Never put this key in site files, browser code, or a public repository.
3. Deploy the Worker from this directory. The Supabase project URL is in `wrangler.toml`; its service-role key must remain a Cloudflare secret.
4. Keep `discordAuthUrl` in `flight-radar360-config.js` set to the deployed Worker origin. The public photo gallery and submission form use this Worker API.

For airport control, also add `DISCORD_BOT_TOKEN` as a Cloudflare Worker secret with the same value as `bot/.env`. The bot's `.env` only needs that bot token. The Worker uses the secret to authenticate bot-only position updates; the map reads the public active-position list without exposing the token or Discord user IDs.

For Discord sign-in, add this redirect URI in the Discord application:

```text
https://flightradar360-discord-oauth.noxdev02.workers.dev/auth/discord/callback
```

The Discord application client secret is also stored only as the `DISCORD_CLIENT_SECRET` Cloudflare Worker secret.

## Photo moderation and access

- Visitors can submit JPEG, PNG, or WebP images up to 8 MB, along with airline IATA/ICAO codes and an aircraft name. A signed-in Discord account is recorded as the submitter; otherwise the submission is anonymous.
- New images stay in the private `aircraft-photos` bucket and remain `pending` until approved. Only approved images are listed publicly.
- The moderation API validates the Discord session against Discord on every request and permits photo review only for Discord user ID `1388554248144293919`. The browser's cached profile is never used for authorization.
- The Supabase service-role key never reaches the browser. The browser cannot read pending records or private images directly.

## Airport controller status

- `/airport_online icao:<code>` and `/airport_offline icao:<code>` use the bot's Discord identity directly; no Discord account linking is needed.
- The first controller occupies CTR, TWR, and GND. As more users join, positions are handed over one at a time; a fourth user enters the FIFO queue. Going offline releases only positions held by that user. The next queued user is notified by DM, with a channel mention fallback if DMs are closed.
- The radar displays each active position as a green outline around the airport, with the position and Discord username available on hover (2D) or click (3D).
- Airport names and coordinates are looked up from the Aviation Weather Center station information API.
