function b64Url(bytes) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomState() {
  return b64Url(crypto.getRandomValues(new Uint8Array(32)));
}

function cookieValue(request, name) {
  const cookie = request.headers.get("Cookie") || "";
  for (const part of cookie.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

function corsHeaders(origin, allowedOrigin) {
  return {
    "Access-Control-Allow-Origin": origin === allowedOrigin ? origin : "null",
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
  };
}

function jsonResponse(body, status, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers }
  });
}

const photoAdminDiscordId = "1388554248144293919";
const photoBucket = "aircraft-photos";
const photoMaxBytes = 8 * 1024 * 1024;
const photoFields = "id,airline_iata,airline_icao,aircraft,caption,status,submitter_discord_id,submitter_name,submitted_at,reviewed_by_discord_id,reviewed_at";

function supabaseConfig(env) {
  const supabaseUrl = env?.SUPABASE_URL || "";
  const serviceRoleKey = env?.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(supabaseUrl) || !serviceRoleKey) {
    throw new Error("Supabase storage is not configured.");
  }
  return { supabaseUrl, serviceRoleKey };
}

async function supabaseRequest(env, path, init = {}) {
  const { supabaseUrl, serviceRoleKey } = supabaseConfig(env);
  const headers = new Headers(init.headers);
  headers.set("apikey", serviceRoleKey);
  headers.set("authorization", `Bearer ${serviceRoleKey}`);
  return fetch(`${supabaseUrl}${path}`, { ...init, headers });
}

async function readDiscordIdentity(request) {
  const accessToken = cookieValue(request, "discord_session");
  if (!accessToken) return null;
  const response = await fetch("https://discord.com/api/users/@me", {
    headers: { authorization: `Bearer ${accessToken}` }
  });
  if (!response.ok) throw new Error("Discord sign-in expired. Sign in again to continue.");
  const user = await response.json();
  if (!/^[0-9]{17,20}$/.test(String(user.id || ""))) {
    throw new Error("Discord did not return a valid account.");
  }
  return {
    id: String(user.id),
    name: String(user.global_name || user.username || "Discord user").slice(0, 100),
    username: String(user.username || "Discord user"),
    avatar: user.avatar
      ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png`
      : `https://cdn.discordapp.com/embed/avatars/${Number(user.discriminator || 0) % 5}.png`
  };
}

async function secretsMatch(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || !left || !right) return false;
  const encoder = new TextEncoder();
  const [leftDigest, rightDigest] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(left)),
    crypto.subtle.digest("SHA-256", encoder.encode(right))
  ]);
  const leftBytes = new Uint8Array(leftDigest);
  const rightBytes = new Uint8Array(rightDigest);
  let mismatch = 0;
  for (let index = 0; index < leftBytes.length; index++) {
    mismatch |= leftBytes[index] ^ rightBytes[index];
  }
  return mismatch === 0;
}

async function handleAirportApi(request, env, url, cors) {
  if (url.pathname === "/api/airports/online") {
    if (request.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405, cors);
    try {
      const params = new URLSearchParams({
        select: "icao,position,airport_name,latitude,longitude,discord_username,started_at",
        order: "icao.asc,position.asc",
        limit: "1000"
      });
      const response = await supabaseRequest(env, `/rest/v1/airport_controllers?${params}`);
      if (!response.ok) throw new Error("Could not load online airport controllers.");
      return jsonResponse({ controllers: await response.json() }, 200, {
        ...cors,
        "Cache-Control": "no-store"
      });
    } catch (error) {
      console.error("Could not load airport controller positions.", error);
      return jsonResponse({ error: "Airport controller positions are temporarily unavailable." }, 503, cors);
    }
  }

  if (url.pathname === "/api/bot/airport-control") {
    if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405, cors);
    const botToken = env?.DISCORD_BOT_TOKEN;
    const authorization = request.headers.get("Authorization") || "";
    const suppliedToken = authorization.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : "";
    if (!botToken) return jsonResponse({ error: "Discord bot API is not configured." }, 503, cors);
    if (!await secretsMatch(suppliedToken, botToken)) {
      return jsonResponse({ error: "Bot authorization failed." }, 401, cors);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "Invalid airport control request." }, 400, cors);
    }

    const icao = String(body?.icao || "").trim().toUpperCase();
    const discordUserId = String(body?.discord_user_id || "");
    const discordUsername = String(body?.discord_username || "").trim();
    const discordGuildId = body?.discord_guild_id == null ? null : String(body.discord_guild_id);
    const discordChannelId = body?.discord_channel_id == null ? null : String(body.discord_channel_id);
    if (!/^[A-Z0-9]{4}$/.test(icao) || !/^[0-9]{17,20}$/.test(discordUserId) ||
      discordUsername.length < 1 || discordUsername.length > 100 ||
      (discordGuildId !== null && !/^[0-9]{17,20}$/.test(discordGuildId)) ||
      (discordChannelId !== null && !/^[0-9]{17,20}$/.test(discordChannelId))) {
      return jsonResponse({ error: "Enter a valid ICAO code and Discord user." }, 400, cors);
    }

    let functionName;
    let rpcBody;
    if (body.action === "online") {
      const airportName = String(body.airport_name || "").trim();
      const latitude = body.latitude;
      const longitude = body.longitude;
      if (!airportName || airportName.length > 120 ||
        typeof latitude !== "number" || !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
        typeof longitude !== "number" || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        return jsonResponse({ error: "Airport information could not be verified." }, 400, cors);
      }
      functionName = "airport_control_online";
      rpcBody = {
        p_icao: icao,
        p_discord_user_id: discordUserId,
        p_discord_username: discordUsername,
        p_airport_name: airportName,
        p_latitude: latitude,
        p_longitude: longitude,
        p_discord_guild_id: discordGuildId,
        p_discord_channel_id: discordChannelId
      };
    } else if (body.action === "offline") {
      functionName = "airport_control_offline";
      rpcBody = {
        p_icao: icao,
        p_discord_user_id: discordUserId
      };
    } else {
      return jsonResponse({ error: "Choose online or offline." }, 400, cors);
    }

    try {
      const response = await supabaseRequest(env, `/rest/v1/rpc/${functionName}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(rpcBody)
      });
      if (!response.ok) {
        console.error("Airport control database request failed.", response.status);
        return jsonResponse({ error: "Could not update airport controller positions." }, 503, cors);
      }
      return jsonResponse({ result: await response.json() }, 200, cors);
    } catch (error) {
      console.error("Airport control request failed.", error);
      return jsonResponse({ error: "Could not update airport controller positions." }, 503, cors);
    }
  }

  return null;
}

async function getPhotoById(env, id, status) {
  const params = new URLSearchParams({
    select: "id,storage_path,status",
    id: `eq.${id}`,
    limit: "1"
  });
  if (status) params.set("status", `eq.${status}`);
  const response = await supabaseRequest(env, `/rest/v1/flight_photos?${params}`);
  if (!response.ok) throw new Error("Could not read the aircraft photo record.");
  const rows = await response.json();
  return rows[0] ?? null;
}

async function sendStoredPhoto(env, photo, cors, cacheControl) {
  const response = await supabaseRequest(
    env,
    `/storage/v1/object/${photoBucket}/${encodeURIComponent(photo.storage_path)}`
  );
  if (!response.ok) {
    console.error("Could not read aircraft photo from private storage.", response.status);
    return jsonResponse({ error: "This aircraft photo is temporarily unavailable." }, 502, cors);
  }
  return new Response(response.body, {
    status: 200,
    headers: {
      ...cors,
      "Cache-Control": cacheControl,
      "Content-Type": response.headers.get("content-type") || "application/octet-stream",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

async function handlePhotoApi(request, env, url, cors, siteOrigin) {
  if (url.pathname === "/api/admin/access") {
    if (request.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405, cors);
    try {
      const user = await readDiscordIdentity(request);
      if (!user) return jsonResponse({ error: "Sign in with Discord to continue." }, 401, cors);
      if (user.id !== photoAdminDiscordId) {
        return jsonResponse({ error: "This page is only available to its designated admin." }, 403, cors);
      }
      return jsonResponse({ user: { id: user.id, name: user.name } }, 200, cors);
    } catch (error) {
      return jsonResponse({ error: error.message }, 401, cors);
    }
  }

  if (url.pathname === "/api/photos") {
    if (request.method === "GET") {
      try {
        const params = new URLSearchParams({
          select: "id,airline_iata,airline_icao,aircraft,caption,submitter_name,submitted_at",
          status: "eq.approved",
          order: "reviewed_at.desc",
          limit: "60"
        });
        const response = await supabaseRequest(env, `/rest/v1/flight_photos?${params}`);
        if (!response.ok) throw new Error("Could not load approved aircraft photos.");
        const photos = await response.json();
        return jsonResponse({
          photos: photos.map(photo => ({
            ...photo,
            image_url: `${url.origin}/api/photos/${photo.id}/image`
          }))
        }, 200, cors);
      } catch (error) {
        console.error("Could not load the public aircraft photo gallery.", error);
        return jsonResponse({ error: error.message }, 503, cors);
      }
    }

    if (request.method === "POST") {
      if (request.headers.get("Origin") !== siteOrigin) {
        return jsonResponse({ error: "Origin denied." }, 403, cors);
      }
      const contentLength = Number(request.headers.get("Content-Length"));
      if (Number.isFinite(contentLength) && contentLength > photoMaxBytes + 64 * 1024) {
        return jsonResponse({ error: "Choose an image smaller than 8 MB." }, 413, cors);
      }

      let form;
      try {
        form = await request.formData();
      } catch {
        return jsonResponse({ error: "The photo submission could not be read." }, 400, cors);
      }
      const file = form.get("photo");
      const airlineIata = String(form.get("airline_iata") || "").trim().toUpperCase();
      const airlineIcao = String(form.get("airline_icao") || "").trim().toUpperCase();
      const aircraft = String(form.get("aircraft") || "").trim();
      const caption = String(form.get("caption") || "").trim();
      if (!/^[A-Z0-9]{2,3}$/.test(airlineIata)) {
        return jsonResponse({ error: "Enter a valid 2–3 character airline IATA code." }, 400, cors);
      }
      if (!/^[A-Z0-9]{3}$/.test(airlineIcao)) {
        return jsonResponse({ error: "Enter a valid 3-character airline ICAO code." }, 400, cors);
      }
      if (!aircraft || aircraft.length > 100) {
        return jsonResponse({ error: "Enter an aircraft name up to 100 characters." }, 400, cors);
      }
      if (caption.length > 500) {
        return jsonResponse({ error: "Keep the caption under 500 characters." }, 400, cors);
      }
      if (!(file instanceof File) || file.size === 0 || file.size > photoMaxBytes) {
        return jsonResponse({ error: "Choose a photo smaller than 8 MB." }, 400, cors);
      }
      const extensions = {
        "image/jpeg": { extension: "jpg", signature: bytes => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
        "image/png": { extension: "png", signature: bytes =>
          bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
          bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a },
        "image/webp": { extension: "webp", signature: bytes =>
          String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
          String.fromCharCode(...bytes.slice(8, 12)) === "WEBP" }
      };
      const imageType = extensions[file.type];
      if (!imageType) {
        return jsonResponse({ error: "Use a JPEG, PNG, or WebP image." }, 415, cors);
      }
      const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
      if (!imageType.signature(header)) {
        return jsonResponse({ error: "The uploaded file does not match its image format." }, 415, cors);
      }

      let submitter;
      try {
        submitter = await readDiscordIdentity(request);
      } catch (error) {
        return jsonResponse({ error: error.message }, 401, cors);
      }
      const id = crypto.randomUUID();
      const storagePath = `${id}.${imageType.extension}`;
      let uploaded = false;
      try {
        const upload = await supabaseRequest(
          env,
          `/storage/v1/object/${photoBucket}/${storagePath}`,
          {
            method: "POST",
            headers: {
              "Content-Type": file.type,
              "x-upsert": "false"
            },
            body: await file.arrayBuffer()
          }
        );
        if (!upload.ok) throw new Error("Could not store the aircraft photo.");
        uploaded = true;

        const insertParams = new URLSearchParams({ select: "id,status" });
        const insert = await supabaseRequest(
          env,
          `/rest/v1/flight_photos?${insertParams}`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Prefer: "return=representation"
            },
            body: JSON.stringify({
              id,
              storage_path: storagePath,
              airline_iata: airlineIata,
              airline_icao: airlineIcao,
              aircraft,
              caption: caption || null,
              submitter_discord_id: submitter?.id ?? null,
              submitter_name: submitter?.name ?? null
            })
          }
        );
        if (!insert.ok) throw new Error("Could not save the aircraft photo submission.");
        const [photo] = await insert.json();
        return jsonResponse({
          photo,
          message: "Photo submitted for admin review. It will appear in the gallery only if approved."
        }, 201, cors);
      } catch (error) {
        if (uploaded) {
          try {
            const cleanup = await supabaseRequest(env, `/storage/v1/object/${photoBucket}`, {
              method: "DELETE",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ prefixes: [storagePath] })
            });
            if (!cleanup.ok) console.error("Could not clean up an unlisted aircraft photo.", cleanup.status);
          } catch (cleanupError) {
            console.error("Could not clean up an unlisted aircraft photo.", cleanupError);
          }
        }
        console.error("Could not accept an aircraft photo submission.", error);
        return jsonResponse({ error: "Photo submission failed. Please try again later." }, 503, cors);
      }
    }

    return jsonResponse({ error: "Method not allowed." }, 405, cors);
  }

  const publicImageMatch = url.pathname.match(/^\/api\/photos\/([0-9a-f-]{36})\/image$/i);
  if (publicImageMatch) {
    if (request.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405, cors);
    try {
      const photo = await getPhotoById(env, publicImageMatch[1], "approved");
      if (!photo) return jsonResponse({ error: "Photo not found." }, 404, cors);
      return sendStoredPhoto(env, photo, cors, "public, max-age=300");
    } catch (error) {
      console.error("Could not load an approved aircraft photo.", error);
      return jsonResponse({ error: "This aircraft photo is temporarily unavailable." }, 503, cors);
    }
  }

  if (url.pathname === "/api/admin/photos" || url.pathname.startsWith("/api/admin/photos/")) {
    if (originDenied(request, siteOrigin)) return jsonResponse({ error: "Origin denied." }, 403, cors);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    let user;
    try {
      user = await readDiscordIdentity(request);
    } catch (error) {
      return jsonResponse({ error: error.message }, 401, cors);
    }
    if (!user) return jsonResponse({ error: "Sign in with Discord to continue." }, 401, cors);
    if (user.id !== photoAdminDiscordId) {
      return jsonResponse({ error: "This page is only available to its designated admin." }, 403, cors);
    }

    if (url.pathname === "/api/admin/photos") {
      if (request.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405, cors);
      const status = url.searchParams.get("status") || "pending";
      if (!["pending", "approved", "rejected", "all"].includes(status)) {
        return jsonResponse({ error: "Invalid photo status." }, 400, cors);
      }
      try {
        const params = new URLSearchParams({
          select: photoFields + ",storage_path",
          order: "submitted_at.asc",
          limit: "100"
        });
        if (status !== "all") params.set("status", `eq.${status}`);
        const response = await supabaseRequest(env, `/rest/v1/flight_photos?${params}`);
        if (!response.ok) throw new Error("Could not load the moderation queue.");
        const photos = await response.json();
        return jsonResponse({
          photos: photos.map(({ storage_path, ...photo }) => ({
            ...photo,
            image_url: `${url.origin}/api/admin/photos/${photo.id}/image`
          }))
        }, 200, cors);
      } catch (error) {
        console.error("Could not load aircraft photo moderation records.", error);
        return jsonResponse({ error: "Could not load the moderation queue." }, 503, cors);
      }
    }

    const adminImageMatch = url.pathname.match(/^\/api\/admin\/photos\/([0-9a-f-]{36})\/image$/i);
    if (adminImageMatch) {
      if (request.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405, cors);
      try {
        const photo = await getPhotoById(env, adminImageMatch[1]);
        if (!photo) return jsonResponse({ error: "Photo not found." }, 404, cors);
        return sendStoredPhoto(env, photo, cors, "private, no-store");
      } catch (error) {
        console.error("Could not load a moderated aircraft photo.", error);
        return jsonResponse({ error: "This aircraft photo is temporarily unavailable." }, 503, cors);
      }
    }

    const reviewMatch = url.pathname.match(/^\/api\/admin\/photos\/([0-9a-f-]{36})\/review$/i);
    if (reviewMatch) {
      if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405, cors);
      if (request.headers.get("Origin") !== siteOrigin) {
        return jsonResponse({ error: "Origin denied." }, 403, cors);
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "Invalid review request." }, 400, cors);
      }
      if (!["approved", "rejected"].includes(body?.status)) {
        return jsonResponse({ error: "Choose approve or reject." }, 400, cors);
      }
      try {
        const params = new URLSearchParams({
          id: `eq.${reviewMatch[1]}`,
          status: "eq.pending",
          select: "id,status,reviewed_at,reviewed_by_discord_id"
        });
        const update = await supabaseRequest(env, `/rest/v1/flight_photos?${params}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Prefer: "return=representation"
          },
          body: JSON.stringify({
            status: body.status,
            reviewed_by_discord_id: user.id,
            reviewed_at: new Date().toISOString()
          })
        });
        if (!update.ok) throw new Error("Could not save the photo review.");
        const [photo] = await update.json();
        if (!photo) return jsonResponse({ error: "This submission was already reviewed or no longer exists." }, 409, cors);
        return jsonResponse({ photo }, 200, cors);
      } catch (error) {
        console.error("Could not review an aircraft photo.", error);
        return jsonResponse({ error: error.message }, 503, cors);
      }
    }

    return jsonResponse({ error: "Not found." }, 404, cors);
  }

  return null;
}

function originDenied(request, siteOrigin) {
  const origin = request.headers.get("Origin");
  return Boolean(origin && origin !== siteOrigin);
}

export default {
  async fetch(request, env) {
    const config = {
      clientId: env?.DISCORD_CLIENT_ID || "1572743636515295344",
      clientSecret: env?.DISCORD_CLIENT_SECRET || "",
      redirectUri: env?.DISCORD_REDIRECT_URI || "https://flightradar360-discord-oauth.noxdev02.workers.dev/auth/discord/callback",
      siteOrigin: env?.SITE_ORIGIN || "https://flightradar360.github.io"
    };
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const cors = corsHeaders(origin, config.siteOrigin);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    if (url.pathname === "/api/airports/online" || url.pathname === "/api/bot/airport-control") {
      const airportResponse = await handleAirportApi(request, env, url, cors);
      if (airportResponse) return airportResponse;
    }

    if (
      url.pathname === "/api/admin/access" ||
      url.pathname === "/api/photos" ||
      url.pathname.startsWith("/api/photos/") ||
      url.pathname === "/api/admin/photos" ||
      url.pathname.startsWith("/api/admin/photos/")
    ) {
      const photoResponse = await handlePhotoApi(request, env, url, cors, config.siteOrigin);
      if (photoResponse) return photoResponse;
    }

    if (url.pathname === "/auth/discord") {
      const state = randomState();
      const authorize = new URL("https://discord.com/oauth2/authorize");
      authorize.searchParams.set("client_id", config.clientId);
      authorize.searchParams.set("redirect_uri", config.redirectUri);
      authorize.searchParams.set("response_type", "code");
      authorize.searchParams.set("scope", "identify email guilds");
      authorize.searchParams.set("state", state);

      const headers = new Headers({ Location: authorize.toString() });
      headers.append("Set-Cookie", `discord_oauth_state=${encodeURIComponent(state)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`);
      return new Response(null, { status: 302, headers });
    }

    if (url.pathname === "/auth/discord/callback") {
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      const savedState = cookieValue(request, "discord_oauth_state");
      if (!code || !state || !savedState || state !== savedState) {
        return Response.redirect(`${config.siteOrigin}/?discord_error=authorization_failed`, 302);
      }

      const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          grant_type: "authorization_code",
          code,
          redirect_uri: config.redirectUri
        })
      });
      if (!tokenResponse.ok) {
        return Response.redirect(`${config.siteOrigin}/?discord_error=token_exchange_failed`, 302);
      }

      const token = await tokenResponse.json();
      const discordResponse = await fetch("https://discord.com/api/users/@me", {
        headers: { authorization: `Bearer ${token.access_token}` }
      });

      let returnUrl = `${config.siteOrigin}/?discord=1`;
      if (discordResponse.ok) {
        const user = await discordResponse.json();
        const avatar = user.avatar
          ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png`
          : `https://cdn.discordapp.com/embed/avatars/${Number(user.discriminator || 0) % 5}.png`;
        const profile = new URLSearchParams({
          discord: "1",
          discord_id: user.id,
          discord_name: user.global_name || user.username || "Discord user",
          discord_avatar: avatar
        });
        returnUrl = `${config.siteOrigin}/?${profile.toString()}`;
      }

      const headers = new Headers({ Location: returnUrl });
      headers.append("Set-Cookie", `discord_session=${encodeURIComponent(token.access_token)}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=${Math.min(token.expires_in || 604800, 604800)}`);
      headers.append("Set-Cookie", "discord_oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0");
      return new Response(null, { status: 302, headers });
    }

    if (url.pathname === "/api/discord/me") {
      if (originDenied(request, config.siteOrigin)) {
        return jsonResponse({ error: "Origin denied" }, 403, cors);
      }
      try {
        const user = await readDiscordIdentity(request);
        if (!user) return jsonResponse({ user: null }, 200, cors);
        return jsonResponse({
          user: {
            id: user.id,
            username: user.username,
            globalName: user.name,
            avatar: user.avatar
          }
        }, 200, cors);
      } catch {
        return jsonResponse({ user: null }, 401, cors);
      }
    }

    if (url.pathname === "/auth/discord/logout") {
      const headers = new Headers({ Location: `${config.siteOrigin}/` });
      headers.append("Set-Cookie", "discord_session=; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=0");
      return new Response(null, { status: 302, headers });
    }

    return jsonResponse({ error: "Not found" }, 404, cors);
  }
};
