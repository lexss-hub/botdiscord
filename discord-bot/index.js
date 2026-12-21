const {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  SlashCommandBuilder,
  SlashCommandSubcommandBuilder,
  Routes,
  REST,
  ActivityType
} = require("discord.js");

require("dotenv").config();

const googleTranslate = require("google-translate-api-x");

// ================= CONFIG =================
const TOKEN = process.env.TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID = process.env.GUILD_ID;

const OWNER_ROLE_ID = "1475684442889781299";
const ROLE_ID = "1421127844821602426";

const BUG_CHANNEL_ID = "1464605214815293483";
const SUGGEST_CHANNEL_ID = "1452261696117936170";
const PREMIUM_CHANNEL_ID = "1441359362529431553";
const UGPHONE_CHANNEL_LINK = "https://www.ugphone.com/toc-page/promotion/#/r?partner_id=736fd469-d540-6362-0d2a-92312ff216ad&invitation_code=lexsdc";

// ================= CLIENT =================
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers]
});

// ================= REGISTER SLASH =================
async function registerCommands() {
  const commands = [
    new SlashCommandBuilder()
      .setName("update")
      .setDescription("Send update logs with Components V2")
      .addStringOption(o => o.setName("tier").setDescription("Tier update").setRequired(true).addChoices({ name: "Free", value: "Free" }, { name: "Premium", value: "Premium" }, { name: "All Version", value: "All Version" }))
      .addStringOption(o => o.setName("map_name").setDescription("Nama map / fitur").setRequired(true))
      .addStringOption(o => o.setName("version").setDescription("Versi (contoh: v1.0 / Premium)").setRequired(true))
      .addStringOption(o => o.setName("status").setDescription("Set Status Undetected/Detected").setRequired(true).addChoices({ name: "Undetected", value: "Undetected <a:lexsonline:1459463844777824298> " }, { name: "Detected", value: "Detected <a:red_mark:1490264103418069032>" }))
      .addStringOption(o => o.setName("changelogs").setDescription("Daftar perubahan pisah dengan | (contoh: +Added fitur | -Removed bug)").setRequired(true)),

    new SlashCommandSubcommandBuilder()
      .setName("translate")
      .setDescription("Translate text")
      .addStringOption(o =>
        o.setName("text")
          .setDescription("Text to translate")
          .setRequired(true)
      )
      .addStringOption(o =>
        o.setName("visibility")
          .setDescription("private or public")
          .addChoices(
            { name: "Private", value: "private" },
            { name: "Public", value: "public" }
          )
      .setRequired(true)
      )
      .addStringOption(o =>
        o.setName("lang")
          .setDescription("Target language")
          .setRequired(true)
          .addChoices(
            { name: "Indonesia", value: "id" },
            { name: "English", value: "en" }
          )
      ),

    new SlashCommandBuilder()
      .setName("sendpanel")
      .setDescription("Send Free Panel")
  ].map(cmd => cmd.toJSON());

  const rest = new REST({ version: "10" }).setToken(TOKEN);

  await rest.put(
    Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
    { body: commands }
  );

  console.log("Slash commands registered");
}

// ================= READY =================
client.once("ready", async () => {
  console.log(`${client.user.tag} Online`);

  // ===== STATUS BOT =====
const guild = client.guilds.cache.get(GUILD_ID)
if(!guild) return

await guild.members.fetch() // fetch SEKALI

setInterval(() => {

const total = guild.memberCount
const online = guild.members.cache.filter(m =>
m.presence && m.presence.status !== "offline"
).size

const status = [
"discord.gg/lexshub",
"Lexs Hub Bot",
`Total Member : ${total}`,
`Lexs`
]

if(!client._statusIndex) client._statusIndex = 0

client.user.setActivity(
status[client._statusIndex++ % status.length],
{ type: 0 }
)

},5000)

  await registerCommands();
});

// ================= INTERACTION =================
client.on("interactionCreate", async interaction => {

  // ===== BUTTON =====
  if (interaction.isButton()) {

    if (interaction.customId === "free_script") {

      const scriptEmbed = new EmbedBuilder()
        .setColor("#0f6b73")
        .setTitle("<:LexsHub67:1473653791667523715> Lexs Hub Free Script")
        .setDescription(`
**MOBILE COPY 📱:**
\`\`
loadstring(game:HttpGet("https://cdn.azguard.my.id/SC-sIfpNnaUlQA.lua"))()
\`\`

**PC/LAPTOP COPY 💻:**
\`\`\`
loadstring(game:HttpGet("https://cdn.azguard.my.id/SC-sIfpNnaUlQA.lua"))()
\`\`\`
        `)
        .setFooter({ text: "Lexs Hub Loader" })
        .setTimestamp();

      return interaction.reply({
        embeds: [scriptEmbed],
        ephemeral: true
      });
    }
  }

if (interaction.commandName === "translate") {

  const text = interaction.options.getString("text");
  const lang = interaction.options.getString("lang");
  const vis = interaction.options.getString("visibility");

  try {
    await interaction.deferReply({ ephemeral: vis === "private" });

    const result = await googleTranslate(text, { to: lang });
    const res = result.text;

    const embed = new EmbedBuilder()
      .setColor("#0f6b73")
      .setTitle("🌍 Translation Result")
      .addFields(
        { name: "📝 Original", value: " " + text },
        { name: "✅ Result", value: " " + res }
      )
      .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("copy_pc")
        .setLabel("Copy PC")
        .setStyle(ButtonStyle.Secondary),

      new ButtonBuilder()
        .setCustomId("copy_mobile")
        .setLabel("Copy Mobile")
        .setStyle(ButtonStyle.Primary)
    );

    return interaction.editReply({
      embeds: [embed],
      components: [row]
    });

  } catch (err) {
    console.log(err);
    return interaction.editReply({
      content: " Failed to translate"
    });
  }
}

  if (interaction.commandName === "update") {
    const channelId = interaction.channelId;
    const tier = interaction.options.getString("tier", true);
    const mapName = interaction.options.getString("map_name", true);
    const version = interaction.options.getString("version", true);
    const changelogsInput = interaction.options.getString("changelogs", true);
    const status = interaction.options.getString("status", true);
    const guildIconUrl = "https://cdn.discordapp.com/icons/1421113462339272847/69678e4789851fd8e70b240b504c80d6.webp?size=1024";

    const lines = changelogsInput.split(/\||\n/).map(s => s.trim()).filter(Boolean);
    const added = [];
    const remove = [];
    const improve = [];
    const fix = [];
    const norm = (s) => (s || "").replace(/\n+/g, " ").trim();
    for (const line of lines) {
      const cleaned = line.trim();
      const lower = cleaned.toLowerCase();
      let rest = cleaned;
      if (cleaned.startsWith("+")) {
        rest = norm(cleaned.slice(1));
        added.push(rest);
      } else if (cleaned.startsWith("-")) {
        rest = norm(cleaned.slice(1));
        remove.push(rest);
      } else if (cleaned.startsWith("/") || cleaned.startsWith("=")) {
        rest = norm(cleaned.slice(1));
        improve.push(rest);
      } else if (cleaned.startsWith("!")) {
        rest = norm(cleaned.slice(1));
        fix.push(rest);
      } else if (lower.startsWith("fix ") || lower === "fix" || lower.startsWith("fixed ")) {
        rest = norm(cleaned.replace(/^fix(ed)?\s*/i, ""));
        fix.push(rest);
      } else if (lower.startsWith("improve")) {
        rest = norm(cleaned.replace(/^improved?\s*/i, ""));
        improve.push(rest);
      } else if (lower.startsWith("remove")) {
        rest = norm(cleaned.replace(/^removed?\s*/i, ""));
        remove.push(rest);
      } else if (lower.startsWith("added ") || lower.startsWith("add ") || lower === "add" || lower === "added") {
        rest = norm(cleaned.replace(/^added?\s*/i, ""));
        added.push(rest);
      } else {
        added.push(norm(cleaned));
      }
    }
    const sections = [];
    if (added.length) sections.push("**Added**\n" + added.map(x => "[+] " + x).join("\n"));
    if (remove.length) sections.push("**Remove**\n" + remove.map(x => "[-] " + x).join("\n"));
    if (improve.length) sections.push("**Improve/Change**\n" + improve.map(x => "[/] " + x).join("\n"));
    if (fix.length) sections.push("**Fix**\n" + fix.map(x => "[!] " + x).join("\n"));
    const changelogText = sections.length ? sections.join("\n\n") : "**Added**\n[+]\n\n**Remove**\n[-]\n\n**Improve/Change**\n[/]\n\n**Fix**\n[!]";

    const payload = {
      flags: 32768,
      components: [
        {
          type: 17,
          components: [
            {
              type: 9,
              components: [
                {
                  type: 10,
                  content: `# LexsHub ${tier} Update Logs\n- **Map** : ${mapName}\n- **Version** : ${version}\n- **Status**: ${status}\n- <@&${ROLE_ID}>`
                }
              ],
              accessory: {
                type: 11,
                media: { url: guildIconUrl }
              }
            }
          ]
        },
        {
          type: 17,
          components: [
            {
              type: 10,
              content: `# Changelogs : \n\n${changelogText}`
            }
          ],
          spoiler: false
        },
        {
          type: 17,
          components: [
            {
              type: 10,
              content: `If you have any feature suggestions, please post them. https://discord.com/channels/1421113462339272847/1492100014023901297\n If you find a bug, you can create a post. https://discord.com/channels/1421113462339272847/1492100184413573202\n Get a free script at. https://discord.com/channels/1421113462339272847/1421120810613084232\n Panel Premium https://discord.com/channels/1421113462339272847/1454069091265413150\n Buy Premium https://discord.com/channels/1421113462339272847/1441359362529431553`
            }
          ],
          spoiler: false
        },
        {
          type: 17,
          components: [
            {
              type: 10,
              content: `Dapatkan 576 Diamond Ugphone gratis dengan cara\n register menggunakan link yang ada disini\n https://discord.com/channels/1421113462339272847/1487721219452309705 atau klik button register Ugphone di bawah `
            },
            {
              type: 14,
              divider: true,
              spacing: 2
            },
            {
              type: 10,
              content: `Get 576 Ugphone Diamonds for free by\n registering using the link here\n https://discord.com/channels/1421113462339272847/1487721219452309705 or click the register Ugphone button below`
            }
          ],
          spoiler: false
        },
        {
          type: 17,
          components: [
            {
              type: 1,
              components: [
                { type: 2, style: 5, label: "Report Bugs", url: `https://discord.com/channels/${GUILD_ID}/${BUG_CHANNEL_ID}` },
                { type: 2, style: 5, label: "Suggestions", url: `https://discord.com/channels/${GUILD_ID}/${SUGGEST_CHANNEL_ID}` },
                { type: 2, style: 5, label: "Buy Premium", url: `https://discord.com/channels/${GUILD_ID}/${PREMIUM_CHANNEL_ID}` },
                { type: 2, style: 5, label: "Register Ugphone", url: `${UGPHONE_CHANNEL_LINK}` }
              ]
            }
          ],
          spoiler: false
        }
      ]
    };

    await interaction.deferReply({ ephemeral: true });

    const resp = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bot ${TOKEN}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    if (resp.ok) {
      return interaction.editReply({ content: `✅ Update logs **${tier}** — **${mapName}** v**${version}** berhasil dikirim.` });
    }
    const errText = await resp.text();
    return interaction.editReply({
      content: `❌ Gagal mengirim update logs. Status: ${resp.status}\n\`\`\`${errText}\`\`\``
    });
  }

  // ================= PANEL =================
  if (interaction.commandName === "sendpanel") {

    const embed = new EmbedBuilder()
      .setColor("#0f6b73")
      .setTitle("Lexs Hub Script Loader")
      .setDescription(`
**Real Script Loader**

Free script no key until whenever

**Supported Game**
• Fish It <a:lexsoffline:1459463768244490342>  
• Escape A Tsunami For Brainrot <a:lexsonline:1459463844777824298>
• Abyss <a:lexsonline:1459463844777824298>
• Reborn As Swordsman <a:lexsonline:1459463844777824298> 
• Survive Lava For Brainrot <a:lexsonline:1459463844777824298>
• Garden Horizons <a:lexsonline:1459463844777824298>

━━━━━━━━━━━━━━━━━━

**Status Info:**
<a:lexsonline:1459463844777824298> = Working
<a:lexsoffline:1459463768244490342> = Not Working
<a:loading:1472862700181786656> = Need Update
<:blacklist:1472869580350427312> = Discontinued

**Free**  
Press Free Button To Get Free Script
      `)
      .setFooter({ text: "Lexs" })
      .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("free_script")
        .setLabel("Free")
        .setEmoji("<:LexsHub67:1473653791667523715>")
        .setStyle(ButtonStyle.Primary)
    );

    return interaction.reply({
      embeds: [embed],
      components: [row]
    });
  }

  //  OWNER ROLE Check
if (!interaction.inGuild() || !interaction.member.roles.cache.has(OWNER_ROLE_ID)) {
  return interaction.reply({
    content: "❌ Command ini hanya bisa digunakan oleh Owner.",
    ephemeral: true
  });
}

});

// ================= LOGIN =================
client.login(TOKEN);