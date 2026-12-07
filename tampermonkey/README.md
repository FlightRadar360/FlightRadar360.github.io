# FlightRadar360 GeoFS Tampermonkey script

## Set up live sharing

1. Create a dedicated Supabase project for FlightRadar360.
2. In the Supabase SQL Editor, run [`../supabase/flight-radar360-setup.sql`](../supabase/flight-radar360-setup.sql). If the project was already set up, run it again to add the shared aircraft heading, GeoFS aircraft type, and flight-plan waypoint columns and refresh the row-level security policies.
3. Enable **Anonymous Sign-Ins** in the project's Authentication settings. The map and userscript use Supabase anonymous accounts; row-level security limits each account to changing only its own aircraft row.
4. Put the project's URL and **publishable/anon key** in [`../flight-radar360-config.js`](../flight-radar360-config.js). This config is public by design and is loaded by both the map and userscript. Never use a service-role key in browser code.
5. Publish the site and install [`flightradar360-geofs.user.js`](https://flightradar360.github.io/tampermonkey/flightradar360-geofs.user.js) in Tampermonkey.

## Use

Open the GeoFS simulator. Installing the script opts you into live sharing; the Tampermonkey installation description explains that your live position, flight details, and route are public on Connected Users. Sharing begins when the required details are complete. Use **Stop sharing** in the panel whenever you want to remove your marker; **Start sharing** turns it back on. The sharing choice is saved across GeoFS reloads. Keyboard input in the panel is isolated from GeoFS simulator shortcuts, so entering flight details will not trigger aircraft controls. Minimize and reopen the compact panel with its button, or press **Alt+Shift+F** to toggle it. Departure and arrival are filled from GeoFS flight-plan waypoints marked as departure (`DPT`) and destination (`DST`) when their identifiers are four-character ICAO codes. Callsign is required; squawk is optional and must be a four-digit octal code.

While sharing is on, the script sends the aircraft's current position, heading, GeoFS type, entered flight details, and up to 100 valid GeoFS flight-plan waypoints to the public Connected Users map every five seconds. Clicking a connected aircraft displays its route as a purple line with green, white-outlined waypoint markers in both 2D and 3D. The anonymous Supabase session is saved in Tampermonkey storage so the script keeps updating its own aircraft row across GeoFS reloads. The map refreshes connected aircraft while that map mode is open. Turning sharing off removes that pilot's row; if a browser closes before it can remove the row, the map hides the row after 45 seconds without an update.

The Connected Users map displays each shared aircraft with its callsign, route, optional squawk, altitude, and last update time. Clicking an aircraft selects it and opens the same flight-details panel used by the GeoFS multiplayer map. If the Supabase project has not been configured or anonymous sign-ins are unavailable, the map shows a setup error instead of silently appearing empty.

If Supabase rejects an aircraft update under row-level security, the script refreshes its saved anonymous session and retries once. If the retry is also rejected, run the latest setup SQL in the Supabase SQL Editor; do not disable row-level security.
