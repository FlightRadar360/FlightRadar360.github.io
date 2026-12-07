// ==UserScript==
// @name         FlightRadar360 GeoFS Flight Details
// @namespace    https://flightradar360.github.io/
// @version      2.0.0
// @description  Installing opts you into publicly sharing your live GeoFS position, flight details, and flight-plan route on the FlightRadar360 Connected Users map. You can stop sharing at any time.
// @homepageURL  https://flightradar360.github.io/
// @downloadURL  https://flightradar360.github.io/tampermonkey/flightradar360-geofs.user.js
// @updateURL    https://flightradar360.github.io/tampermonkey/flightradar360-geofs.user.js
// @match        https://www.geo-fs.com/geofs.php*
// @match        https://beta.geo-fs.com/geofs.php*
// @run-at       document-idle
// @require      https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/dist/umd/supabase.min.js
// @resource     FlightRadar360Config https://flightradar360.github.io/flight-radar360-config.js
// @grant        GM_getValue
// @grant        GM_getResourceText
// @grant        GM_deleteValue
// @grant        GM_setValue
// @grant        unsafeWindow
// ==/UserScript==

(() => {
  "use strict";

  const rootId = "flightradar360-flight-details";
  const storageKey = "flightradar360-flight-details-v1";
  if (document.getElementById(rootId)) return;

  const styles = document.createElement("style");
  styles.textContent = `
    #${rootId} {
      all: initial;
      position: fixed;
      z-index: 999999;
      top: 50%;
      right: 16px;
      width: min(310px, calc(100vw - 32px));
      max-height: min(430px, calc(100dvh - 32px));
      color: #eaf3fb;
      font: 14px/1.4 Arial, sans-serif;
      transform: translateY(-50%);
      color-scheme: dark;
    }

    #${rootId} *,
    #${rootId} *::before,
    #${rootId} *::after {
      box-sizing: border-box;
    }

    #${rootId} [hidden] {
      display: none !important;
    }

    #${rootId} .fdr-panel {
      max-height: inherit;
      overflow: auto;
      border: 1px solid rgba(67, 217, 237, .42);
      border-radius: 14px;
      background: rgba(7, 17, 29, .97);
      box-shadow: 0 16px 48px rgba(0, 0, 0, .48), 0 0 24px rgba(35, 205, 230, .11);
      backdrop-filter: blur(12px);
    }

    #${rootId} .fdr-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 12px 8px;
      border-bottom: 1px solid rgba(255, 255, 255, .09);
    }

    #${rootId} .fdr-brand {
      margin: 0 0 4px;
      color: #43d9ed;
      font-size: 10px;
      font-weight: 800;
      letter-spacing: .14em;
      text-transform: uppercase;
    }

    #${rootId} h2 {
      margin: 0;
      color: #f5f9ff;
      font-size: 18px;
      line-height: 1.2;
    }

    #${rootId} .fdr-close,
    #${rootId} .fdr-launcher {
      display: grid;
      flex: 0 0 auto;
      place-items: center;
      border: 1px solid rgba(255, 255, 255, .16);
      color: #dce8f2;
      background: rgba(255, 255, 255, .06);
      cursor: pointer;
    }

    #${rootId} .fdr-close {
      width: 30px;
      height: 30px;
      border-radius: 8px;
      font: 20px/1 Arial, sans-serif;
    }

    #${rootId} .fdr-intro {
      margin: 0;
      padding: 8px 12px 2px;
      color: #a7b9ca;
      font-size: 12px;
    }

    #${rootId} .fdr-form {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
      padding: 8px 12px 10px;
    }

    #${rootId} .fdr-field {
      display: grid;
      gap: 3px;
      color: #d9e7f2;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: .02em;
    }

    #${rootId} .fdr-field input {
      display: block;
      width: 100%;
      height: 32px;
      padding: 0 8px;
      border: 1px solid rgba(157, 181, 202, .28);
      border-radius: 7px;
      outline: none;
      color: #f8fbff;
      background: rgba(255, 255, 255, .055);
      font: 13px Arial, sans-serif;
      letter-spacing: .04em;
    }

    #${rootId} .fdr-field input::placeholder {
      color: #71879b;
      letter-spacing: 0;
    }

    #${rootId} .fdr-field input:focus {
      border-color: #43d9ed;
      box-shadow: 0 0 0 2px rgba(67, 217, 237, .15);
    }

    #${rootId} .fdr-field-wide,
    #${rootId} .fdr-share-controls,
    #${rootId} .fdr-submit {
      grid-column: 1 / -1;
    }

    #${rootId} .fdr-share-controls {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-height: 32px;
      padding: 5px 8px;
      border: 1px solid rgba(67, 217, 237, .24);
      border-radius: 8px;
      background: rgba(67, 217, 237, .06);
    }

    #${rootId} .fdr-share-state {
      color: #a9bdcc;
      font-size: 10px;
      line-height: 1.3;
    }

    #${rootId} .fdr-share-toggle {
      flex: 0 0 auto;
      min-height: 27px;
      padding: 0 9px;
      border: 1px solid rgba(157, 181, 202, .32);
      border-radius: 6px;
      color: #dce8f2;
      background: rgba(255, 255, 255, .06);
      font: 700 10px Arial, sans-serif;
      cursor: pointer;
    }

    #${rootId} .fdr-share-toggle[aria-pressed="true"] {
      border-color: rgba(255, 154, 154, .48);
      color: #ffc0c0;
    }

    #${rootId} .fdr-field input[name="squawk"] {
      letter-spacing: .12em;
    }

    #${rootId} .fdr-route-status,
    #${rootId} .fdr-save-status,
    #${rootId} .fdr-note {
      margin: 0;
      font-size: 11px;
      line-height: 1.45;
    }

    #${rootId} .fdr-route-status {
      padding: 0 12px;
      color: #73dce9;
    }

    #${rootId} .fdr-save-status {
      min-height: 16px;
      color: #a9bdcc;
    }

    #${rootId} .fdr-save-status[data-state="error"] {
      color: #ff9a9a;
    }

    #${rootId} .fdr-save-status[data-state="success"] {
      color: #86e3b2;
    }

    #${rootId} .fdr-submit {
      min-height: 32px;
      border: 1px solid rgba(67, 217, 237, .56);
      border-radius: 8px;
      color: #e9fcff;
      background: linear-gradient(135deg, #117c91, #12556e);
      font: 700 12px Arial, sans-serif;
      cursor: pointer;
    }

    #${rootId} .fdr-submit:hover,
    #${rootId} .fdr-share-toggle:hover,
    #${rootId} .fdr-close:hover,
    #${rootId} .fdr-launcher:hover {
      border-color: #43d9ed;
      filter: brightness(1.12);
    }

    #${rootId} .fdr-footer {
      display: grid;
      gap: 3px;
      padding: 7px 12px 9px;
      border-top: 1px solid rgba(255, 255, 255, .08);
    }

    #${rootId} .fdr-note {
      color: #8398aa;
    }

    #${rootId} .fdr-launcher {
      width: 58px;
      min-height: 42px;
      margin-left: auto;
      border-color: rgba(67, 217, 237, .55);
      border-radius: 10px;
      color: #43d9ed;
      background: rgba(7, 17, 29, .96);
      box-shadow: 0 6px 20px rgba(0, 0, 0, .4);
      font: 800 10px Arial, sans-serif;
      letter-spacing: .08em;
    }

    @media (max-width: 480px) {
      #${rootId} {
        right: 12px;
        width: calc(100vw - 24px);
        max-height: min(430px, calc(100dvh - 24px));
      }
    }
  `;
  document.head.append(styles);

  const root = document.createElement("div");
  root.id = rootId;
  root.innerHTML = `
    <button class="fdr-launcher" type="button" aria-expanded="false" aria-controls="${rootId}-panel" hidden>
      FDR360
    </button>
    <section class="fdr-panel" id="${rootId}-panel" aria-labelledby="${rootId}-title">
      <header class="fdr-header">
        <div>
          <p class="fdr-brand">GeoFS · FlightRadar360</p>
          <h2 id="${rootId}-title">Flight details</h2>
        </div>
        <button class="fdr-close" type="button" aria-label="Minimize flight details">−</button>
      </header>
      <p class="fdr-intro">Installing opts you into public live sharing. Fill in your flight details; stop sharing any time.</p>
      <p class="fdr-route-status" role="status" aria-live="polite">Checking the GeoFS flight plan…</p>
      <form class="fdr-form">
        <label class="fdr-field" for="${rootId}-departure">
          Departure ICAO
          <input id="${rootId}-departure" name="departure" type="text" maxlength="4" pattern="[A-Za-z0-9]{4}" autocomplete="off" autocapitalize="characters" placeholder="e.g. KJFK" required>
        </label>
        <label class="fdr-field" for="${rootId}-arrival">
          Arrival ICAO
          <input id="${rootId}-arrival" name="arrival" type="text" maxlength="4" pattern="[A-Za-z0-9]{4}" autocomplete="off" autocapitalize="characters" placeholder="e.g. EGLL" required>
        </label>
        <label class="fdr-field fdr-field-wide" for="${rootId}-callsign">
          Callsign
          <input id="${rootId}-callsign" name="callsign" type="text" maxlength="24" autocomplete="off" placeholder="Your GeoFS callsign" required>
        </label>
        <label class="fdr-field" for="${rootId}-squawk">
          Squawk code <span>(optional)</span>
          <input id="${rootId}-squawk" name="squawk" type="text" inputmode="numeric" maxlength="4" pattern="[0-7]{4}" autocomplete="off" placeholder="0000–7777">
        </label>
        <div class="fdr-share-controls">
          <span class="fdr-share-state" role="status" aria-live="polite">Sharing starts automatically after details are complete.</span>
          <button class="fdr-share-toggle" type="button" aria-pressed="true" data-sharing-toggle>Stop sharing</button>
        </div>
        <button class="fdr-submit" type="submit">Save flight details</button>
      </form>
      <footer class="fdr-footer">
        <p class="fdr-save-status" role="status" aria-live="polite">Live sharing starts after required details are complete.</p>
        <p class="fdr-note">Your live position, callsign, route, and squawk are visible to Connected Users visitors while sharing.</p>
      </footer>
    </section>
  `;
  document.body.append(root);

  const panel = root.querySelector(".fdr-panel");
  const launcher = root.querySelector(".fdr-launcher");
  const closeButton = root.querySelector(".fdr-close");
  const form = root.querySelector(".fdr-form");
  const departureInput = root.querySelector('[name="departure"]');
  const arrivalInput = root.querySelector('[name="arrival"]');
  const callsignInput = root.querySelector('[name="callsign"]');
  const squawkInput = root.querySelector('[name="squawk"]');
  const sharingToggle = root.querySelector("[data-sharing-toggle]");
  const sharingState = root.querySelector(".fdr-share-state");
  const routeStatus = root.querySelector(".fdr-route-status");
  const saveStatus = root.querySelector(".fdr-save-status");
  let sharingClient = null;
  let sharingUserId = null;
  let sharingEnabled = true;
  let sharingInterval = null;
  let sharingRequestInFlight = false;
  let pendingShareRemoval = false;

  function setSaveStatus(message, state = "info") {
    saveStatus.textContent = message;
    saveStatus.dataset.state = state;
  }

  function normalizeIcao(value) {
    const airport = String(value ?? "").trim().toUpperCase();
    return /^[A-Z0-9]{4}$/.test(airport) ? airport : "";
  }

  function readFormData() {
    return {
      departure: departureInput.value.trim().toUpperCase(),
      arrival: arrivalInput.value.trim().toUpperCase(),
      callsign: callsignInput.value.trim(),
      squawk: squawkInput.value.trim()
    };
  }

  function storeFormData() {
    try {
      GM_setValue(storageKey, readFormData());
      setSaveStatus(
        sharingEnabled ? "Saved locally. Updating the Connected Users map…" : "Saved only in this browser.",
        sharingEnabled ? "info" : "success"
      );
      if (sharingEnabled) void startSharing({ automatic: true });
    } catch (error) {
      console.error("FlightRadar360 could not save flight details in Tampermonkey storage.", error);
      setSaveStatus("Could not save details. Check Tampermonkey storage permissions.", "error");
    }
  }

  function restoreFormData() {
    try {
      const saved = GM_getValue(storageKey, {});
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) return;
      departureInput.value = normalizeIcao(saved.departure);
      arrivalInput.value = normalizeIcao(saved.arrival);
      callsignInput.value = typeof saved.callsign === "string" ? saved.callsign.slice(0, 24) : "";
      squawkInput.value = typeof saved.squawk === "string" && /^[0-7]{4}$/.test(saved.squawk)
        ? saved.squawk
        : "";
    } catch (error) {
      console.error("FlightRadar360 could not read saved flight details from Tampermonkey storage.", error);
      setSaveStatus("Could not load saved details from Tampermonkey.", "error");
    }
  }

  async function getSharingSession() {
    const configSource = GM_getResourceText("FlightRadar360Config");
    if (typeof configSource !== "string" || !configSource) {
      throw new Error("Tampermonkey did not load the FlightRadar360 config resource. Re-save the script and try again.");
    }
    const readConfigValue = name =>
      configSource.match(new RegExp(`\\b${name}\\s*:\\s*["']([^"']*)["']`))?.[1] ?? "";
    const config = {
      supabaseUrl: readConfigValue("supabaseUrl"),
      supabaseAnonKey: readConfigValue("supabaseAnonKey")
    };
    if (
      typeof config.supabaseUrl !== "string" ||
      !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(config.supabaseUrl) ||
      config.supabaseUrl.includes("YOUR_PROJECT_ID") ||
      typeof config.supabaseAnonKey !== "string" ||
      config.supabaseAnonKey.length < 20 ||
      config.supabaseAnonKey.includes("YOUR_SUPABASE")
    ) {
      throw new Error("FlightRadar360 Supabase settings are not configured.");
    }

    const requiredSupabase = typeof supabase === "undefined" ? null : supabase;
    const supabaseApi = [
      globalThis.supabase,
      requiredSupabase,
      unsafeWindow.supabase
    ].find(api => typeof api?.createClient === "function");
    if (!supabaseApi || typeof supabaseApi.createClient !== "function") {
      throw new Error("The Supabase client could not be loaded. Check that Tampermonkey loaded the @require script.");
    }
    if (!sharingClient) {
      const authStoragePrefix = `flightradar360-supabase-auth:${new URL(config.supabaseUrl).hostname}:`;
      const authStorage = {
        getItem: async key => {
          const value = await GM_getValue(`${authStoragePrefix}${key}`, null);
          return typeof value === "string" ? value : null;
        },
        setItem: async (key, value) => {
          await GM_setValue(`${authStoragePrefix}${key}`, value);
        },
        removeItem: async key => {
          await GM_deleteValue(`${authStoragePrefix}${key}`);
        }
      };
      sharingClient = supabaseApi.createClient(config.supabaseUrl, config.supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
          storageKey: "flightradar360-supabase-auth-v1",
          storage: authStorage
        }
      });
    }

    const currentSession = await sharingClient.auth.getSession();
    if (currentSession.error) throw currentSession.error;
    let session = currentSession.data.session;
    if (!session) {
      const anonymousSignIn = await sharingClient.auth.signInAnonymously();
      if (anonymousSignIn.error) throw anonymousSignIn.error;
      session = anonymousSignIn.data.session;
    }
    if (!session?.user?.id) throw new Error("Supabase did not return an anonymous user session.");
    sharingUserId = session.user.id;
    return session;
  }

  async function resetSharingSession() {
    if (!sharingClient) throw new Error("The live sharing client is not initialized.");
    const signOut = await sharingClient.auth.signOut({ scope: "local" });
    if (signOut.error) throw signOut.error;
    sharingUserId = null;

    const anonymousSignIn = await sharingClient.auth.signInAnonymously();
    if (anonymousSignIn.error) throw anonymousSignIn.error;
    const session = anonymousSignIn.data.session;
    if (!session?.user?.id) throw new Error("Supabase did not return a refreshed anonymous session.");
    sharingUserId = session.user.id;
    return session;
  }

  async function removeSharedAircraft() {
    if (!sharingClient || !sharingUserId) await getSharingSession();
    const result = await sharingClient
      .from("connected_aircraft")
      .delete()
      .eq("user_id", sharingUserId);
    if (result.error) throw result.error;
  }

  function isRowSecurityError(error) {
    return /row-level security/i.test(error?.message ?? "");
  }

  async function upsertFlightData(flightData, canRefreshSession = true) {
    let result = await sharingClient
      .from("connected_aircraft")
      .upsert(flightData, { onConflict: "user_id" });
    for (const column of ["route_waypoints", "aircraft_type_id"]) {
      const missingColumn = result.error &&
        new RegExp(
          `${column}.*(?:does not exist|not found|schema cache)|(?:could not find|unknown).*${column}`,
          "i"
        ).test(result.error.message);
      if (!missingColumn) continue;

      const feature = column === "route_waypoints"
        ? "GeoFS flight-plan routes"
        : "matching 3D models";
      console.warn(
        `Connected aircraft ${column} is not in the Supabase table yet. ` +
        `Run the latest FlightRadar360 setup SQL to enable ${feature}.`
      );
      const compatibleFlightData = { ...flightData };
      delete compatibleFlightData[column];
      result = await sharingClient
        .from("connected_aircraft")
        .upsert(compatibleFlightData, { onConflict: "user_id" });
    }

    if (result.error && isRowSecurityError(result.error)) {
      if (canRefreshSession && sharingEnabled) {
        console.warn("Connected aircraft update was rejected by row-level security; refreshing the anonymous session once.");
        const session = await resetSharingSession();
        if (!sharingEnabled) return;
        flightData.user_id = session.user.id;
        await upsertFlightData(flightData, false);
        return;
      }
      throw new Error(
        "Supabase still rejects the aircraft update. Run the latest supabase/flight-radar360-setup.sql in the Supabase SQL Editor."
      );
    }
    if (result.error) throw result.error;
  }

  async function publishFlightData() {
    if (!sharingEnabled || sharingRequestInFlight) return;
    sharingRequestInFlight = true;
    try {
      const data = readFormData();
      const coordinates = unsafeWindow.geofs?.aircraft?.instance?.llaLocation;
      if (
        !/^[A-Z0-9]{4}$/.test(data.departure) ||
        !/^[A-Z0-9]{4}$/.test(data.arrival) ||
        !data.callsign ||
        (data.squawk && !/^[0-7]{4}$/.test(data.squawk))
      ) {
        setSaveStatus("Complete the required flight fields before sharing.", "error");
        return;
      }
      if (!coordinates || coordinates.length < 2) {
        setSaveStatus("Waiting for the GeoFS aircraft position…", "info");
        return;
      }

      const latitude = Number(coordinates[0]);
      const longitude = Number(coordinates[1]);
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
        !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        setSaveStatus("Waiting for a valid GeoFS aircraft position…", "info");
        return;
      }

      const session = await getSharingSession();
      if (!sharingEnabled) return;
      const altitude = Number(coordinates[2]);
      const geofs = unsafeWindow.geofs;
      const rawHeading = typeof geofs?.api?.getHeading === "function"
        ? Number(geofs.api.getHeading(geofs.aircraft?.instance))
        : NaN;
      const heading = Number.isFinite(rawHeading)
        ? ((rawHeading % 360) + 360) % 360
        : null;
      const aircraftTypeId = geofs.aircraft?.instance?.aircraftRecord?.id ??
        geofs.aircraft?.instance?.id;
      const flightData = {
        user_id: session.user.id,
        callsign: data.callsign,
        departure_icao: data.departure,
        arrival_icao: data.arrival,
        squawk: data.squawk || null,
        latitude,
        longitude,
        heading,
        aircraft_type_id: aircraftTypeId == null ? null : String(aircraftTypeId),
        route_waypoints: readFlightPlanWaypoints(),
        altitude_m: Number.isFinite(altitude) ? altitude : null,
        updated_at: new Date().toISOString()
      };
      await upsertFlightData(flightData);
      setSaveStatus("Sharing live position and flight details.", "success");
    } catch (error) {
      console.error("FlightRadar360 could not share this GeoFS flight.", error);
      setSaveStatus(`Live sharing failed: ${error.message || "check the connection and Supabase setup."}`, "error");
    } finally {
      sharingRequestInFlight = false;
      if (pendingShareRemoval) {
        pendingShareRemoval = false;
        try {
          await removeSharedAircraft();
          setSaveStatus("Sharing stopped and your map marker was removed.", "success");
        } catch (error) {
          console.error("FlightRadar360 could not remove the shared aircraft row.", error);
          setSaveStatus("Sharing stopped; your marker will expire if it cannot be removed.", "error");
        }
      }
    }
  }

  function persistSharingPreference(enabled) {
    try {
      GM_setValue(`${storageKey}-sharing-enabled`, enabled);
    } catch (error) {
      console.error("FlightRadar360 could not save the sharing preference.", error);
      setSaveStatus("Could not save your sharing preference in Tampermonkey.", "error");
    }
  }

  function updateSharingControls() {
    sharingToggle.textContent = sharingEnabled ? "Stop sharing" : "Start sharing";
    sharingToggle.setAttribute("aria-pressed", String(sharingEnabled));
    sharingState.textContent = sharingEnabled
      ? "Live sharing is on when your flight details are complete."
      : "Live sharing is off. Your marker is removed.";
  }

  async function stopSharing() {
    sharingEnabled = false;
    persistSharingPreference(false);
    updateSharingControls();
    if (sharingInterval !== null) {
      window.clearInterval(sharingInterval);
      sharingInterval = null;
    }
    if (sharingRequestInFlight) {
      pendingShareRemoval = true;
      return;
    }
    try {
      await removeSharedAircraft();
      setSaveStatus("Sharing stopped and your map marker was removed.", "success");
    } catch (error) {
      console.error("FlightRadar360 could not remove the shared aircraft row.", error);
      setSaveStatus("Sharing stopped; your marker will expire if it cannot be removed.", "error");
    }
  }

  function startSharing({ automatic = false } = {}) {
    if (!form.checkValidity()) {
      if (!automatic) form.reportValidity();
      if (automatic) {
        sharingEnabled = true;
        updateSharingControls();
        setSaveStatus("Complete and save your flight details to appear on Connected Users.", "info");
      }
      return;
    }
    sharingEnabled = true;
    pendingShareRemoval = false;
    persistSharingPreference(true);
    updateSharingControls();
    if (sharingInterval === null) {
      sharingInterval = window.setInterval(publishFlightData, 5000);
    }
    void publishFlightData();
  }

  async function toggleSharing() {
    if (sharingEnabled) {
      await stopSharing();
      return;
    }
    try {
      await startSharing();
    } catch (error) {
      console.error("FlightRadar360 could not update live sharing.", error);
      setSaveStatus(`Live sharing is unavailable: ${error.message || "check the Supabase setup."}`, "error");
    }
  }

  let lastRouteSignature = null;
  const lastAutoFilled = { departure: "", arrival: "" };

  function getWaypointIcao(waypoint) {
    if (!waypoint || typeof waypoint !== "object") return "";
    for (const candidate of [
      waypoint.ident,
      waypoint.icao,
      waypoint.navaid?.icao,
      waypoint.navaid?.ident
    ]) {
      const airport = normalizeIcao(candidate);
      if (airport) return airport;
    }
    return "";
  }

  function readFlightPlanAirports() {
    const flightPlan = unsafeWindow.geofs?.flightPlan;
    if (!Array.isArray(flightPlan?.waypointArray)) return null;

    const waypoints = flightPlan.waypointArray;
    const departure = waypoints.find(waypoint => waypoint?.type?.toUpperCase() === "DPT");
    const arrival = [...waypoints].reverse().find(waypoint => waypoint?.type?.toUpperCase() === "DST");
    return {
      departure: getWaypointIcao(departure),
      arrival: getWaypointIcao(arrival)
    };
  }

  function readFlightPlanWaypoints() {
    const waypoints = unsafeWindow.geofs?.flightPlan?.waypointArray;
    if (!Array.isArray(waypoints)) return [];
    return waypoints.slice(0, 100).flatMap((waypoint, index) => {
      const latitude = Number(waypoint?.lat);
      const longitude = Number(waypoint?.lon);
      if (
        !waypoint ||
        typeof waypoint !== "object" ||
        waypoint.valid === false ||
        !Number.isFinite(latitude) ||
        latitude < -90 ||
        latitude > 90 ||
        !Number.isFinite(longitude) ||
        longitude < -180 ||
        longitude > 180
      ) return [];
      const rawName = getWaypointIcao(waypoint) ||
        (typeof waypoint.ident === "string" ? waypoint.ident.trim() : "");
      return [{
        name: (rawName || `Waypoint ${index + 1}`).slice(0, 32),
        latitude,
        longitude
      }];
    });
  }

  function syncAirportsFromFlightPlan() {
    let airports;
    try {
      airports = readFlightPlanAirports();
    } catch (error) {
      console.error("FlightRadar360 could not read the GeoFS flight plan.", error);
      routeStatus.textContent = "Could not read the GeoFS flight plan. You can enter airports manually.";
      return;
    }

    if (!airports) {
      routeStatus.textContent = "Waiting for the GeoFS flight plan…";
      return;
    }

    const signature = JSON.stringify(airports);
    if (signature === lastRouteSignature) return;
    lastRouteSignature = signature;

    const updatedFields = [];
    let fieldsCleared = false;
    for (const [field, input] of [
      ["departure", departureInput],
      ["arrival", arrivalInput]
    ]) {
      const airport = airports[field];
      if (airport) {
        input.value = airport;
        lastAutoFilled[field] = airport;
        updatedFields.push(field);
      } else if (lastAutoFilled[field] && input.value === lastAutoFilled[field]) {
        input.value = "";
        lastAutoFilled[field] = "";
        fieldsCleared = true;
      }
    }

    if (updatedFields.length) {
      storeFormData();
      routeStatus.textContent = `Auto-filled ${updatedFields.join(" and ")} from the GeoFS flight plan.`;
    } else if (fieldsCleared) {
      storeFormData();
      routeStatus.textContent = "Removed airports that are no longer in the GeoFS flight plan.";
    } else {
      routeStatus.textContent = "No departure or arrival airports found in the GeoFS flight plan.";
    }
  }

  for (const input of [departureInput, arrivalInput]) {
    input.addEventListener("input", () => {
      input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
    });
  }
  squawkInput.addEventListener("input", () => {
    squawkInput.value = squawkInput.value.replace(/[^0-7]/g, "").slice(0, 4);
  });

  form.addEventListener("submit", event => {
    event.preventDefault();
    departureInput.value = departureInput.value.trim().toUpperCase();
    arrivalInput.value = arrivalInput.value.trim().toUpperCase();
    callsignInput.value = callsignInput.value.trim();
    squawkInput.value = squawkInput.value.trim();
    if (!form.reportValidity()) return;
    storeFormData();
  });

  sharingToggle.addEventListener("click", () => void toggleSharing());

  closeButton.addEventListener("click", () => {
    panel.hidden = true;
    launcher.hidden = false;
    launcher.setAttribute("aria-expanded", "false");
    launcher.focus();
  });
  launcher.addEventListener("click", () => {
    panel.hidden = false;
    launcher.hidden = true;
    launcher.setAttribute("aria-expanded", "true");
    departureInput.focus();
  });
  const isolatePanelKeyboard = event => {
    if (!root.contains(event.target)) return;
    if (
      event.type === "keydown" &&
      !event.repeat &&
      !event.isComposing &&
      event.altKey &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      event.key.toLowerCase() === "f"
    ) return;
    event.stopPropagation();
    event.stopImmediatePropagation();
  };
  for (const eventType of ["keydown", "keypress", "keyup"]) {
    document.addEventListener(eventType, isolatePanelKeyboard, true);
  }
  document.addEventListener("keydown", event => {
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.isComposing ||
      !event.altKey ||
      !event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.key.toLowerCase() !== "f"
    ) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    const open = panel.hidden;
    panel.hidden = !open;
    launcher.hidden = open;
    launcher.setAttribute("aria-expanded", String(open));
    if (open) departureInput.focus();
    else if (root.contains(document.activeElement)) launcher.focus();
  }, true);

  restoreFormData();
  try {
    sharingEnabled = GM_getValue(`${storageKey}-sharing-enabled`, true) !== false;
  } catch (error) {
    sharingEnabled = true;
    console.error("FlightRadar360 could not read the sharing preference.", error);
    setSaveStatus("Sharing is enabled by installation, but its saved preference could not be read.", "error");
  }
  updateSharingControls();
  syncAirportsFromFlightPlan();
  if (sharingEnabled) void startSharing({ automatic: true });
  const flightPlanPoll = window.setInterval(syncAirportsFromFlightPlan, 1000);
  window.addEventListener("pagehide", () => window.clearInterval(flightPlanPoll), { once: true });
})();
