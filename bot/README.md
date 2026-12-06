# Scandinavian Virtual Airline Bot

A Discord bot for a Scandinavian-inspired virtual airline community. It adds `/about` and `/aboutsas` commands with a branded embed and **More About Us** / **Our Fleet** buttons. It also provides `/airport_online icao:<code>` and `/airport_offline icao:<code>` to manage shared airport control positions shown on the FlightRadar360 map. Button details and command replies are private to the person who invoked them. When the bot starts, it posts or updates a ten-rule embed in channel `1569900334069846180` and a PTFS / Project Flight fleet embed in channel `1571265309183053864`.

This is an independent fan community, not an official Scandinavian Airlines service. The bot does not change or add anything to either website.

## Run locally

Requires Node.js 20 or newer.

1. In this folder, install dependencies with `npm install`.
2. Copy `.env.example` to `.env` and set `DISCORD_BOT_TOKEN` to your Discord bot token. No other environment values are needed.
3. In the Discord Developer Portal, enable the bot and invite it to your server with the `bot` and `applications.commands` scopes. Give it permission to view both channels, read their message history, send messages, and embed links.
4. Run the airport-control SQL migration at [`../supabase/airport-control.sql`](../supabase/airport-control.sql) in the Supabase SQL Editor.
5. Add the same bot token as the `DISCORD_BOT_TOKEN` Cloudflare Worker secret. The Worker uses it to protect the bot API; it is not a second `.env` setting. Keep the existing `SUPABASE_SERVICE_ROLE_KEY` secret configured too.
6. Deploy the updated Worker and site, then run `npm start`.

The bot registers its slash commands when it starts. Global command updates can take a little time to appear in Discord. `/airport_online` verifies the ICAO code and airport coordinates with Aviation Weather Center data. The first controller is shown on CTR, TWR, and GND; new controllers take over a position as they join. A fourth controller waits in a FIFO queue. When a position opens, the next controller is assigned and notified by DM (or mentioned in the channel where they queued if DMs are closed). `/airport_offline` only removes positions assigned to the command user.

## Keep it online

The bot runs for as long as its Node.js process is running. For continuous availability, run it on an always-on host that supports persistent Node.js processes and configure that host to restart the process if it exits. Availability depends on the host; a local computer that sleeps or shuts down cannot keep the bot online.

Keep `.env` private and never share or commit your bot token. If the token is exposed, reset it in the Discord Developer Portal.
