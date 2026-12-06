require("dotenv").config();

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  MessageFlags,
} = require("discord.js");

const token = process.env.DISCORD_BOT_TOKEN;

if (!token) {
  console.error("Missing DISCORD_BOT_TOKEN. Add your bot token to bot/.env.");
  process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const sasBlue = 0x0065a8;
const rulesChannelId = "1569900334069846180";
const fleetChannelId = "1571265309183053864";
const airportControlApiUrl =
  "https://flightradar360-discord-oauth.noxdev02.workers.dev/api/bot/airport-control";
const airportInfoApiUrl = "https://aviationweather.gov/api/data/stationinfo";

const aboutCommand = {
  name: "about",
  description: "Learn about our Scandinavian-inspired virtual airline community.",
};

const aboutSasCommand = {
  name: "aboutsas",
  description: "Learn about our Scandinavian-inspired virtual airline community.",
};

const airportOnlineCommand = {
  name: "airport_online",
  description: "Take an airport control position online.",
  options: [{
    type: 3,
    name: "icao",
    description: "Four-letter ICAO airport code.",
    required: true,
    min_length: 4,
    max_length: 4,
  }],
};

const airportOfflineCommand = {
  name: "airport_offline",
  description: "Take your airport control position offline.",
  options: [{
    type: 3,
    name: "icao",
    description: "Four-letter ICAO airport code.",
    required: true,
    min_length: 4,
    max_length: 4,
  }],
};

async function lookupAirport(icao) {
  const url = new URL(airportInfoApiUrl);
  url.searchParams.set("ids", icao);
  url.searchParams.set("format", "json");
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("Airport lookup is temporarily unavailable.");
  const airports = await response.json();
  const airport = Array.isArray(airports)
    ? airports.find(item => String(item.icaoId || item.id || "").toUpperCase() === icao)
    : null;
  if (
    !airport ||
    typeof airport.site !== "string" ||
    !Number.isFinite(airport.lat) ||
    !Number.isFinite(airport.lon) ||
    airport.lat < -90 ||
    airport.lat > 90 ||
    airport.lon < -180 ||
    airport.lon > 180
  ) {
    throw new Error(`No airport with ICAO code ${icao} was found.`);
  }
  return {
    name: airport.site.slice(0, 120),
    latitude: airport.lat,
    longitude: airport.lon,
  };
}

async function updateAirportControl(payload) {
  const response = await fetch(airportControlApiUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Airport control could not be updated.");
  return result.result;
}

function formatPositions(positions = []) {
  if (positions.length === 3) return "CTR, TWR, and GND";
  if (positions.length === 2) return `${positions[0]} and ${positions[1]}`;
  return positions[0] || "no positions";
}

async function handleAirportOnline(interaction) {
  const icao = interaction.options.getString("icao", true).trim().toUpperCase();
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (!/^[A-Z0-9]{4}$/.test(icao)) {
    await interaction.editReply("Enter a valid four-character ICAO airport code.");
    return;
  }
  if (!interaction.guildId || !interaction.channelId) {
    await interaction.editReply("Use this command in a Discord server so I can notify you if a position opens.");
    return;
  }

  try {
    const airport = await lookupAirport(icao);
    const result = await updateAirportControl({
      action: "online",
      icao,
      airport_name: airport.name,
      latitude: airport.latitude,
      longitude: airport.longitude,
      discord_user_id: interaction.user.id,
      discord_username: interaction.user.username.slice(0, 100),
      discord_guild_id: interaction.guildId,
      discord_channel_id: interaction.channelId,
    });

    if (result.status === "queued") {
      await interaction.editReply(
        `All three positions at **${icao} · ${airport.name}** are staffed. You’re #${result.queue_position} in the queue; I’ll notify you when a position opens.`
      );
      return;
    }

    await interaction.editReply(
      `**${icao} · ${airport.name} is online.** Your position${result.positions.length === 1 ? "" : "s"}: **${formatPositions(result.positions)}**. The radar will show your Discord name.`
    );
  } catch (error) {
    console.error(`Could not put ${icao} online.`, error);
    await interaction.editReply(error.message || "Could not put that airport online. Please try again.");
  }
}

async function notifyPromotedController(promoted, icao) {
  const positions = formatPositions(promoted.positions);
  const message = `A position opened at **${icao}**. You’re now online for **${positions}**. Your Discord name is shown on the FlightRadar360 radar.`;
  try {
    const user = await client.users.fetch(promoted.discord_user_id);
    await user.send(message);
    return true;
  } catch (error) {
    console.warn(`Could not DM the queued controller for ${icao}.`, error);
  }

  if (promoted.discord_channel_id) {
    try {
      const channel = await client.channels.fetch(promoted.discord_channel_id);
      if (channel?.isTextBased() && typeof channel.send === "function") {
        await channel.send({
          content: `<@${promoted.discord_user_id}> ${message}`,
          allowedMentions: { users: [promoted.discord_user_id] },
        });
        return true;
      }
    } catch (error) {
      console.warn(`Could not notify the queued controller in their original channel for ${icao}.`, error);
    }
  }
  return false;
}

async function handleAirportOffline(interaction) {
  const icao = interaction.options.getString("icao", true).trim().toUpperCase();
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (!/^[A-Z0-9]{4}$/.test(icao)) {
    await interaction.editReply("Enter a valid four-character ICAO airport code.");
    return;
  }

  try {
    const result = await updateAirportControl({
      action: "offline",
      icao,
      discord_user_id: interaction.user.id,
      discord_username: interaction.user.username.slice(0, 100),
    });
    if (result.status === "queue_cancelled") {
      await interaction.editReply(`You’ve been removed from the queue for **${icao}**.`);
      return;
    }
    if (result.status === "not_active") {
      await interaction.editReply(`You don’t have an online position or queued request at **${icao}**.`);
      return;
    }

    let notificationSent = true;
    if (result.promoted) {
      notificationSent = await notifyPromotedController(result.promoted, icao);
    }
    const remaining = result.controllers || [];
    const airportStatus = remaining.length
      ? `**${icao} remains online** with ${remaining.map(controller =>
          `${controller.position} (${controller.discord_username})`
        ).join(", ")}.`
      : `**${icao} is now offline.**`;
    const queueStatus = result.promoted
      ? notificationSent
        ? ` ${result.promoted.discord_username} has been notified and assigned ${result.promoted.position}.`
        : ` ${result.promoted.discord_username} was assigned ${result.promoted.position}, but I couldn’t deliver their notification.`
      : "";
    await interaction.editReply(
      `Your position${result.released_positions.length === 1 ? "" : "s"} (${formatPositions(result.released_positions)}) at ${icao} are offline. ${airportStatus}${queueStatus}`
    );
  } catch (error) {
    console.error(`Could not take positions at ${icao} offline.`, error);
    await interaction.editReply(error.message || "Could not update that airport. Please try again.");
  }
}

function createAboutEmbed() {
  return new EmbedBuilder()
    .setColor(sasBlue)
    .setAuthor({ name: "SCANDINAVIAN AIRLINES • VIRTUAL COMMUNITY" })
    .setTitle("Welcome aboard")
    .setDescription(
      "A Scandinavian-inspired virtual airline community bringing **PTFS** and **Project Flight** pilots together."
    )
    .addFields(
      {
        name: "✈️ Our journey",
        value: "Discover the skies, fly together, and enjoy the spirit of Scandinavian aviation.",
        inline: false,
      },
      {
        name: "🌍 Where we fly",
        value: "Pilot events and community flights in **PTFS** and **Project Flight**.",
        inline: true,
      },
      {
        name: "🤝 Everyone welcome",
        value: "Join in, meet fellow aviation fans, and make every flight count.",
        inline: true,
      }
    )
    .setFooter({
      text: "Independent virtual community • Not affiliated with Scandinavian Airlines",
    });
}

function createMoreAboutEmbed() {
  return new EmbedBuilder()
    .setColor(sasBlue)
    .setTitle("More About Us")
    .setDescription(
      "We’re a community of aviation enthusiasts bringing Scandinavian-inspired flights to life in PTFS and Project Flight."
    )
    .addFields(
      {
        name: "Our community",
        value: "A welcoming place to meet other pilots, share your interest in aviation, and take part in group flying.",
      },
      {
        name: "Our flights",
        value: "We aim for enjoyable, coordinated flights inspired by Scandinavian routes and airline operations.",
      },
      {
        name: "Our identity",
        value: "This is an independent fan-run virtual community and is not affiliated with or endorsed by Scandinavian Airlines.",
      }
    );
}

function createFleetEmbed() {
  return new EmbedBuilder()
    .setColor(sasBlue)
    .setAuthor({ name: "SCANDINAVIAN AIRLINES • VIRTUAL FLEET" })
    .setTitle("Our Fleet")
    .setDescription(
      "*Explore the aircraft our pilots fly in PTFS and Project Flight.*\n\nOur Scandinavian-inspired virtual fleet brings airline-style flying to both simulators."
    )
    .addFields(
      {
        name: "✈️ PTFS Fleet",
        value: [
          "Airbus A320",
          "Airbus A330",
          "Airbus A350",
          "Boeing 737",
        ].join("\n"),
        inline: false,
      },
      {
        name: "🌍 Project Flight Fleet",
        value: [
          "Airbus A320",
          "Airbus A330",
          "Airbus A350",
          "Boeing 737",
        ].join("\n"),
        inline: false,
      }
    )
    .setFooter({
      text: "Independent virtual community • Aircraft availability may vary by game",
    });
}

function createRulesEmbed() {
  return new EmbedBuilder()
    .setColor(sasBlue)
    .setTitle("✈️ Community Flight Rules")
    .setDescription(
      "Help keep our Scandinavian-inspired aviation community welcoming, safe, and fun for everyone."
    )
    .addFields(
      {
        name: "Community Rules",
        value: [
          "**1. Be respectful.** Treat members fairly; harassment, slurs, and bullying are not allowed.",
          "**2. Keep it appropriate.** No NSFW, hateful, or otherwise inappropriate content.",
          "**3. Don’t spam or advertise.** Avoid message flooding, disruptive pings, and unsolicited promotions.",
          "**4. Use the right channels.** Keep conversations relevant and follow each channel’s purpose.",
          "**5. Protect privacy.** Never share personal information or someone’s private messages without consent.",
        ].join("\n"),
      },
      {
        name: "Flight Operations",
        value: [
          "**6. Follow platform rules.** Follow Discord and Roblox terms of service and applicable laws.",
          "**7. Fly fairly.** No exploiting, cheating, or abusing glitches in PTFS or Project Flight.",
          "**8. Follow the flight host.** Respect event instructions, ATC, and reasonable roleplay procedures.",
          "**9. No disruptive flying.** Don’t grief, troll, or intentionally interfere with other pilots.",
          "**10. Respect staff decisions.** Follow moderator directions; raise concerns calmly through the appropriate channel.",
        ].join("\n"),
      }
    )
    .setFooter({
      text: "Independent virtual community • Not affiliated with Scandinavian Airlines",
    });
}

async function publishOrUpdateEmbed(channelId, embedTitle, embed) {
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isTextBased() || !channel.messages) {
    throw new Error(`Channel ${channelId} is not a text channel.`);
  }

  const recentMessages = await channel.messages.fetch({ limit: 100 });
  const existingPost = recentMessages.find(
    (message) =>
      message.author.id === client.user.id &&
      message.embeds.some((messageEmbed) => messageEmbed.title === embedTitle)
  );

  if (existingPost) {
    await existingPost.edit({ embeds: [embed] });
  } else {
    await channel.send({ embeds: [embed] });
  }
}

function createAboutButtons() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("sas:more-about")
      .setLabel("More About Us")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("sas:fleet")
      .setLabel("Our Fleet")
      .setStyle(ButtonStyle.Secondary)
  );
}

client.once(Events.ClientReady, async (readyClient) => {
  try {
    const commands = await readyClient.application.commands.fetch();

    for (const command of [
      aboutCommand,
      aboutSasCommand,
      airportOnlineCommand,
      airportOfflineCommand,
    ]) {
      const existing = commands.find((registered) => registered.name === command.name);
      if (existing) {
        await readyClient.application.commands.edit(existing.id, command);
      } else {
        await readyClient.application.commands.create(command);
      }
    }

    console.log(`Logged in as ${readyClient.user.tag}; slash commands are registered.`);
  } catch (error) {
    console.error("Could not register slash commands:", error);
    process.exitCode = 1;
    await readyClient.destroy();
    return;
  }

  for (const [channelId, title, embed] of [
    [rulesChannelId, "✈️ Community Flight Rules", createRulesEmbed()],
    [fleetChannelId, "Our Fleet", createFleetEmbed()],
  ]) {
    try {
      await publishOrUpdateEmbed(channelId, title, embed);
      console.log(`"${title}" embed posted or updated in channel ${channelId}.`);
    } catch (error) {
      console.error(`Could not post "${title}" in channel ${channelId}:`, error);
    }
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isChatInputCommand()) {
    if (interaction.commandName === "about" || interaction.commandName === "aboutsas") {
      await interaction.reply({
        embeds: [createAboutEmbed()],
        components: [createAboutButtons()],
      });
    } else if (interaction.commandName === "airport_online") {
      await handleAirportOnline(interaction);
    } else if (interaction.commandName === "airport_offline") {
      await handleAirportOffline(interaction);
    }
    return;
  }

  if (!interaction.isButton()) return;

  if (interaction.customId === "sas:more-about") {
    await interaction.reply({
      embeds: [createMoreAboutEmbed()],
      flags: MessageFlags.Ephemeral,
    });
  } else if (interaction.customId === "sas:fleet") {
    await interaction.reply({
      embeds: [createFleetEmbed()],
      flags: MessageFlags.Ephemeral,
    });
  }
});

client.login(token).catch((error) => {
  console.error("Could not log in to Discord. Check that DISCORD_BOT_TOKEN is valid:", error);
  process.exitCode = 1;
});
