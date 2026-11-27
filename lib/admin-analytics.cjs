"use strict";

const db = require("./db.cjs");
const forever = require("./forever.cjs");
const twitch = require("./twitch.cjs");

const DISCORD_GUILD_ID = process.env.DISCORD_GUILD_ID || "1466121307036061899";
const TWITCH_REPORT_TIMEZONE = process.env.TWITCH_REPORT_TIMEZONE || "America/Sao_Paulo";
let discordCache = null;
let discordCacheExpiresAt = 0;

/* =========================================
   QUERY HELPERS
========================================= */

async function safeRows(sql, params = []) {
  try {
    const pool = await db.getPool();
    const res = await pool.query(sql, params);
    return res.rows;
  } catch (err) {
    console.error("[ANALYTICS]", err.message);
    return [];
  }
}

async function safeObject(sql, fallback = {}) {
  const rows = await safeRows(sql);
  return rows[0] || fallback;
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

const CLASS_ALIASES = {
  "caçador": "Hunter",
  "cacador": "Hunter",
  "hunter": "Hunter",
  "guerreiro": "Warrior",
  "warrior": "Warrior",
  "druida": "Druid",
  "druid": "Druid",
  "mago": "Mage",
  "mage": "Mage",
  "bruxo": "Warlock",
  "warlock": "Warlock",
  "sacerdote": "Priest",
  "priest": "Priest",
  "ladino": "Rogue",
  "rogue": "Rogue",
  "xamã": "Shaman",
  "xama": "Shaman",
  "shaman": "Shaman",
  "paladino": "Paladin",
  "paladin": "Paladin",
  "cavaleiro da morte": "Death Knight",
  "death knight": "Death Knight",
  "monje": "Monk",
  "monge": "Monk",
  "monk": "Monk",
  "caçador de demônios": "Demon Hunter",
  "demon hunter": "Demon Hunter"
};

const RACE_ALIASES = {
  "morto-vivo": "Undead",
  "morto vivo": "Undead",
  "undead": "Undead",
  "orc": "Orc",
  "tauren": "Tauren",
  "troll": "Troll",
  "elfo sangrento": "Blood Elf",
  "blood elf": "Blood Elf",
  "goblin": "Goblin",
  "humano": "Human",
  "human": "Human",
  "anão": "Dwarf",
  "anao": "Dwarf",
  "dwarf": "Dwarf",
  "gnomo": "Gnome",
  "gnome": "Gnome",
  "elfo noturno": "Night Elf",
  "night elf": "Night Elf",
  "draenei": "Draenei",
  "worgen": "Worgen",
  "pandaren": "Pandaren"
};

function normalizeClass(value) {
  const key = String(value || "").trim().toLowerCase();
  if (!key) return "Não informado";
  return CLASS_ALIASES[key] || String(value).trim();
}

function normalizeRace(value) {
  const key = String(value || "").trim().toLowerCase();
  if (!key) return "Não informado";
  return RACE_ALIASES[key] || String(value).trim();
}

function mergeClassRows(rows) {
  const grouped = new Map();
  for (const row of rows) {
    const key = normalizeClass(row.class_name);
    const count = num(row.count);
    const dead = num(row.dead);
    const avg = num(row.avg_level);
    const current = grouped.get(key) || { class_name: key, count: 0, dead: 0, levelSum: 0 };
    current.count += count;
    current.dead += dead;
    current.levelSum += avg * count;
    grouped.set(key, current);
  }
  return [...grouped.values()]
    .map((row) => ({
      class_name: row.class_name,
      count: row.count,
      dead: row.dead,
      avg_level: row.count ? Math.round((row.levelSum / row.count) * 10) / 10 : 0
    }))
    .sort((a, b) => b.count - a.count || a.class_name.localeCompare(b.class_name));
}

function mergeRaceRows(rows) {
  const grouped = new Map();
  for (const row of rows) {
    const key = normalizeRace(row.race);
    const current = grouped.get(key) || { race: key, count: 0 };
    current.count += num(row.count);
    grouped.set(key, current);
  }
  return [...grouped.values()].sort((a, b) => b.count - a.count || a.race.localeCompare(b.race));
}

/* =========================================
   OVERVIEW
========================================= */

async function getOverview() {
  const [users, characters, adventures, cores] = await Promise.all([
    safeObject(`
      SELECT
        COUNT(*)::int AS total_users,
        COUNT(*) FILTER (WHERE COALESCE(is_verified, FALSE))::int AS verified_users,
        COUNT(*) FILTER (WHERE NOT COALESCE(is_verified, FALSE))::int AS pending_users,
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::int AS new_users_7d,
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days')::int AS new_users_30d,
        COUNT(*) FILTER (WHERE role IN ('admin', 'guildmaster', 'officer'))::int AS staff_users
      FROM users
    `),
    safeObject(`
      SELECT
        COUNT(*)::int AS total_characters,
        COUNT(*) FILTER (WHERE COALESCE(is_dead, FALSE))::int AS dead_characters,
        COUNT(*) FILTER (WHERE NOT COALESCE(is_dead, FALSE))::int AS alive_characters,
        COALESCE(ROUND(AVG(level)::numeric, 1), 0)::float AS avg_level,
        COALESCE(MAX(level), 0)::int AS max_level
      FROM wow_characters
    `),
    safeObject(`
      SELECT
        COUNT(*)::int AS total_adventures,
        COUNT(*) FILTER (WHERE COALESCE(is_approved, FALSE))::int AS approved_adventures,
        COUNT(*) FILTER (WHERE NOT COALESCE(is_approved, FALSE))::int AS pending_adventures,
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days')::int AS adventures_30d
      FROM adventures
    `),
    safeObject(`
      SELECT
        COUNT(*)::int AS total_core_applications,
        COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_core_applications
      FROM core_applications
    `)
  ]);

  const totalUsers = num(users.total_users);
  const verifiedUsers = num(users.verified_users);

  return {
    totalUsers,
    verifiedUsers,
    pendingUsers: num(users.pending_users),
    newUsers7d: num(users.new_users_7d),
    newUsers30d: num(users.new_users_30d),
    staffUsers: num(users.staff_users),
    verificationRate: totalUsers ? Math.round((verifiedUsers / totalUsers) * 100) : 0,
    totalCharacters: num(characters.total_characters),
    deadCharacters: num(characters.dead_characters),
    aliveCharacters: num(characters.alive_characters),
    avgLevel: num(characters.avg_level),
    maxLevel: num(characters.max_level),
    totalAdventures: num(adventures.total_adventures),
    approvedAdventures: num(adventures.approved_adventures),
    pendingAdventures: num(adventures.pending_adventures),
    adventures30d: num(adventures.adventures_30d),
    totalCoreApplications: num(cores.total_core_applications),
    pendingCoreApplications: num(cores.pending_core_applications)
  };
}

/* =========================================
   USERS
========================================= */

async function getUsersByMonth() {
  return safeRows(`
    WITH months AS (
      SELECT generate_series(
        date_trunc('month', NOW()) - INTERVAL '11 months',
        date_trunc('month', NOW()),
        INTERVAL '1 month'
      ) AS month
    )
    SELECT
      to_char(m.month, 'YYYY-MM') AS month,
      COUNT(u.id)::int AS count
    FROM months m
    LEFT JOIN users u ON date_trunc('month', u.created_at) = m.month
    GROUP BY m.month
    ORDER BY m.month
  `);
}

async function getUsersByRole() {
  return safeRows(`
    SELECT COALESCE(NULLIF(TRIM(role), ''), 'guildmember') AS role, COUNT(*)::int AS count
    FROM users
    GROUP BY 1
    ORDER BY count DESC, role ASC
  `);
}

async function getRecentUsers(limit = 8) {
  return safeRows(`
    SELECT id, username, email, role, COALESCE(is_verified, FALSE) AS is_verified, created_at
    FROM users
    ORDER BY created_at DESC
    LIMIT $1::int
  `, [limit]);
}

/* =========================================
   CHARACTERS
========================================= */

async function getCharactersByMonth() {
  return safeRows(`
    WITH months AS (
      SELECT generate_series(
        date_trunc('month', NOW()) - INTERVAL '11 months',
        date_trunc('month', NOW()),
        INTERVAL '1 month'
      ) AS month
    )
    SELECT
      to_char(m.month, 'YYYY-MM') AS month,
      COUNT(c.id)::int AS count
    FROM months m
    LEFT JOIN wow_characters c ON date_trunc('month', c.created_at) = m.month
    GROUP BY m.month
    ORDER BY m.month
  `);
}

async function getCharactersByClass() {
  const rows = await safeRows(`
    SELECT
      COALESCE(NULLIF(TRIM(class), ''), 'Não informado') AS class_name,
      COUNT(*)::int AS count,
      COALESCE(ROUND(AVG(level)::numeric, 1), 0)::float AS avg_level,
      COUNT(*) FILTER (WHERE COALESCE(is_dead, FALSE))::int AS dead
    FROM wow_characters
    GROUP BY 1
    ORDER BY count DESC, class_name ASC
  `);
  return mergeClassRows(rows);
}

async function getCharactersByRace() {
  const rows = await safeRows(`
    SELECT
      COALESCE(NULLIF(TRIM(race), ''), 'Não informado') AS race,
      COUNT(*)::int AS count
    FROM wow_characters
    GROUP BY 1
    ORDER BY count DESC, race ASC
  `);
  return mergeRaceRows(rows);
}

async function getCharactersByLevel() {
  return safeRows(`
    SELECT bracket, count
    FROM (
      SELECT
        CASE
          WHEN level IS NULL OR level <= 0 THEN 'Sem nível'
          WHEN level < 10 THEN '1-9'
          WHEN level < 20 THEN '10-19'
          WHEN level < 30 THEN '20-29'
          WHEN level < 40 THEN '30-39'
          WHEN level < 50 THEN '40-49'
          WHEN level < 60 THEN '50-59'
          ELSE '60+'
        END AS bracket,
        MIN(level) AS sort_level,
        COUNT(*)::int AS count
      FROM wow_characters
      GROUP BY 1
    ) t
    ORDER BY sort_level
  `);
}

async function getCharactersByRealm() {
  return safeRows(`
    SELECT COALESCE(NULLIF(TRIM(realm), ''), 'Não informado') AS realm, COUNT(*)::int AS count
    FROM wow_characters
    GROUP BY 1
    ORDER BY count DESC, realm ASC
  `);
}

async function getRecentCharacters(limit = 8) {
  return safeRows(`
    SELECT
      c.id, c.name, c.class, c.race, c.level, c.guild, c.realm,
      COALESCE(c.is_dead, FALSE) AS is_dead, c.created_at, u.username
    FROM wow_characters c
    LEFT JOIN users u ON u.id = c.user_id
    ORDER BY c.created_at DESC
    LIMIT $1::int
  `, [limit]);
}

async function getTopCharacters(limit = 8) {
  return safeRows(`
    SELECT
      c.id, c.name, c.class, c.race, c.level, c.guild, c.realm,
      COALESCE(c.is_dead, FALSE) AS is_dead, c.created_at, u.username
    FROM wow_characters c
    LEFT JOIN users u ON u.id = c.user_id
    ORDER BY c.level DESC, c.created_at DESC
    LIMIT $1::int
  `, [limit]);
}

/* =========================================
   ADVENTURES / CORES
========================================= */

async function getAdventuresByMonth() {
  return safeRows(`
    WITH months AS (
      SELECT generate_series(
        date_trunc('month', NOW()) - INTERVAL '11 months',
        date_trunc('month', NOW()),
        INTERVAL '1 month'
      ) AS month
    )
    SELECT
      to_char(m.month, 'YYYY-MM') AS month,
      COUNT(a.id)::int AS count
    FROM months m
    LEFT JOIN adventures a ON date_trunc('month', a.created_at) = m.month
    GROUP BY m.month
    ORDER BY m.month
  `);
}

async function getAdventuresByStatus() {
  return safeRows(`
    SELECT status, COUNT(*)::int AS count
    FROM (
      SELECT CASE WHEN COALESCE(is_approved, FALSE) THEN 'approved' ELSE 'pending' END AS status
      FROM adventures
    ) t
    GROUP BY status
    ORDER BY count DESC
  `);
}

async function getRecentAdventures(limit = 5) {
  return safeRows(`
    SELECT id, title, author, COALESCE(is_approved, FALSE) AS is_approved, visibility, created_at
    FROM adventures
    ORDER BY created_at DESC
    LIMIT $1::int
  `, [limit]);
}

async function getCoresByStatus() {
  return safeRows(`
    SELECT COALESCE(NULLIF(TRIM(status), ''), 'pending') AS status, COUNT(*)::int AS count
    FROM core_applications
    GROUP BY 1
    ORDER BY count DESC, status ASC
  `);
}

async function getCoresByCore() {
  return safeRows(`
    SELECT COALESCE(NULLIF(TRIM(core_name), ''), 'Não informado') AS core_name, COUNT(*)::int AS count
    FROM core_applications
    GROUP BY 1
    ORDER BY count DESC, core_name ASC
  `);
}

/* =========================================
   GUILDAS NO FOREVER (BATTLE.NET API)
========================================= */

function levelBracket(level) {
  if (!level || level <= 0) return { bracket: "Sem nível", sort: 0 };
  if (level < 10) return { bracket: "1-9", sort: 1 };
  if (level < 20) return { bracket: "10-19", sort: 2 };
  if (level < 30) return { bracket: "20-29", sort: 3 };
  if (level < 40) return { bracket: "30-39", sort: 4 };
  if (level < 50) return { bracket: "40-49", sort: 5 };
  if (level < 60) return { bracket: "50-59", sort: 6 };
  return { bracket: "60+", sort: 7 };
}

function buildForeverAggregates(members) {
  const classMap = new Map();
  const raceMap = new Map();
  const levelMap = new Map();

  for (const member of members) {
    const className = normalizeClass(member.className);
    const raceName = normalizeRace(member.raceName);
    const level = num(member.level);
    const bracket = levelBracket(level);

    const classRow = classMap.get(className) || {
      class_name: className,
      count: 0,
      levelSum: 0,
      max_level: 0
    };
    classRow.count += 1;
    classRow.levelSum += level;
    classRow.max_level = Math.max(classRow.max_level, level);
    classMap.set(className, classRow);

    const raceRow = raceMap.get(raceName) || { race: raceName, count: 0 };
    raceRow.count += 1;
    raceMap.set(raceName, raceRow);

    const levelRow = levelMap.get(bracket.bracket) || {
      bracket: bracket.bracket,
      sort_level: bracket.sort,
      count: 0
    };
    levelRow.count += 1;
    levelMap.set(bracket.bracket, levelRow);
  }

  return {
    byClass: [...classMap.values()]
      .map((row) => ({
        class_name: row.class_name,
        count: row.count,
        avg_level: row.count ? Math.round((row.levelSum / row.count) * 10) / 10 : 0,
        max_level: row.max_level
      }))
      .sort((a, b) => b.count - a.count || a.class_name.localeCompare(b.class_name)),
    byRace: [...raceMap.values()].sort(
      (a, b) => b.count - a.count || a.race.localeCompare(b.race)
    ),
    byLevel: [...levelMap.values()].sort((a, b) => a.sort_level - b.sort_level)
  };
}

async function getForeverReport() {
  try {
    const data = await forever.getGuildMembers();
    const aggregates = buildForeverAggregates(data.members || []);

    return {
      available: true,
      updatedAt: data.updatedAt ? new Date(data.updatedAt).toISOString() : null,
      stale: !!data.stale,
      totals: data.totals || null,
      guilds: (data.guilds || []).map((guild) => ({
        name: guild.name,
        slug: guild.slug,
        faction: guild.faction,
        members: guild.members,
        avgLevel: guild.avgLevel,
        maxLevel: guild.maxLevel,
        createdAt: guild.createdAt
      })),
      ...aggregates,
      errors: data.errors || []
    };
  } catch (e) {
    console.error("[ANALYTICS] forever:", e.message);
    return {
      available: false,
      error: e.message,
      updatedAt: null,
      stale: false,
      totals: null,
      guilds: [],
      byClass: [],
      byRace: [],
      byLevel: [],
      errors: []
    };
  }
}

async function getForeverMembersCsv() {
  const data = await forever.getGuildMembers();
  const rows = (data.members || [])
    .map((member) => ({
      ...member,
      class_name: normalizeClass(member.className),
      race_name: normalizeRace(member.raceName)
    }))
    .sort(
      (a, b) =>
        a.guild.localeCompare(b.guild, "pt-BR") ||
        b.level - a.level ||
        a.name.localeCompare(b.name, "pt-BR")
    );

  return toCsv(rows, [
    { label: "guilda", key: "guild" },
    { label: "personagem", key: "name" },
    { label: "classe", key: "class_name" },
    { label: "raca", key: "race_name" },
    { label: "nivel", key: "level" },
    { label: "rank", key: "rank" },
    { label: "faccao", key: "faction" },
    { label: "slug_guilda", key: "guildSlug" }
  ]);
}

/* =========================================
   RELATÓRIO DE PATROCÍNIO
========================================= */

function round1(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function withTimeout(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message || "Tempo esgotado")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

async function getDiscordSnapshot() {
  const now = Date.now();
  if (discordCache && now < discordCacheExpiresAt) return discordCache;

  try {
    const res = await fetch(`https://discord.com/api/guilds/${DISCORD_GUILD_ID}/widget.json`, {
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) throw new Error(`Discord API ${res.status}`);

    const data = await res.json();
    const snapshot = {
      available: true,
      name: data.name || "Discord da BRAZUG",
      online: Number(data.presence_count) || 0,
      members: Array.isArray(data.members) ? data.members.length : null,
      updatedAt: new Date().toISOString()
    };
    discordCache = snapshot;
    discordCacheExpiresAt = now + 60 * 1000;
    return snapshot;
  } catch (e) {
    return { available: false, error: e.message, online: null };
  }
}

async function getTwitchSnapshot() {
  try {
    const streams = await withTimeout(
      twitch.collectBrazugStreams(),
      25000,
      "Tempo esgotado ao consultar a Twitch"
    );
    const list = Array.isArray(streams) ? streams : [];

    return {
      available: true,
      liveStreams: list.length,
      totalViewers: list.reduce((sum, stream) => sum + (Number(stream.viewers) || 0), 0),
      topStreams: list.slice(0, 10).map((stream) => ({
        login: stream.login,
        displayName: stream.displayName || stream.login,
        viewers: Number(stream.viewers) || 0,
        url: stream.url,
        title: stream.title || "",
        gameName: stream.gameName || ""
      })),
      updatedAt: new Date().toISOString()
    };
  } catch (e) {
    return {
      available: false,
      error: e.message,
      liveStreams: 0,
      totalViewers: 0,
      topStreams: []
    };
  }
}

function sponsorshipLevelBand(level) {
  if (!level || level <= 0) return { label: "Sem nível", sort: 0 };
  if (level <= 10) return { label: "1–10", sort: 1 };
  if (level <= 20) return { label: "11–20", sort: 2 };
  if (level <= 30) return { label: "21–30", sort: 3 };
  if (level <= 40) return { label: "31–40", sort: 4 };
  if (level <= 50) return { label: "41–50", sort: 5 };
  if (level <= 59) return { label: "51–59", sort: 6 };
  return { label: "60", sort: 7 };
}

function buildSponsorshipCommunity(members, aggregates) {
  const names = new Map();
  const guilds = new Map();
  const ranks = new Map();
  const levelsMap = new Map();
  const levels = [];
  let level60 = 0;
  let leadership = 0;

  for (const member of members) {
    const level = num(member.level);
    const nameKey = String(member.name || "").trim().toLowerCase();
    const guildKey = member.guild || "Não informado";
    const rank = member.rank == null ? null : num(member.rank);

    levels.push(level);
    if (level >= 60) level60 += 1;
    if (rank != null && rank <= 1) leadership += 1;

    const band = sponsorshipLevelBand(level);
    const levelRow = levelsMap.get(band.label) || { bracket: band.label, sort: band.sort, count: 0 };
    levelRow.count += 1;
    levelsMap.set(band.label, levelRow);

    const rankKey = rank == null ? "sem rank" : String(rank);
    ranks.set(rankKey, (ranks.get(rankKey) || 0) + 1);

    if (nameKey) {
      const entry = names.get(nameKey) || { name: member.name, count: 0, guilds: new Set() };
      entry.count += 1;
      if (member.guild) entry.guilds.add(member.guild);
      names.set(nameKey, entry);
    }

    const guildRow = guilds.get(guildKey) || {
      name: guildKey,
      characters: 0,
      levelSum: 0,
      level60: 0,
      names: new Set()
    };
    guildRow.characters += 1;
    guildRow.levelSum += level;
    if (level >= 60) guildRow.level60 += 1;
    if (nameKey) guildRow.names.add(nameKey);
    guilds.set(guildKey, guildRow);
  }

  const duplicates = [...names.values()]
    .filter((entry) => entry.count > 1)
    .map((entry) => ({
      name: entry.name,
      count: entry.count,
      guilds: [...entry.guilds].sort((a, b) => a.localeCompare(b, "pt-BR"))
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "pt-BR"));

  const byLevel = [...levelsMap.values()].sort((a, b) => a.sort - b.sort);
  const midLevelCount = byLevel
    .filter((row) => row.sort >= 3 && row.sort <= 5)
    .reduce((sum, row) => sum + row.count, 0);
  const highLevelCount = byLevel
    .filter((row) => row.sort >= 6)
    .reduce((sum, row) => sum + row.count, 0);

  return {
    totalCharacters: members.length,
    uniqueNames: names.size,
    duplicateCharacters: members.length - names.size,
    repeatedNames: duplicates.length,
    crossGuildNames: duplicates.filter((entry) => entry.guilds.length > 1).length,
    level60,
    leadership,
    avgLevel: members.length
      ? round1(levels.reduce((sum, level) => sum + level, 0) / members.length)
      : 0,
    medianLevel: round1(median(levels)),
    byLevel,
    midLevel: {
      count: midLevelCount,
      percent: members.length ? round1((midLevelCount / members.length) * 100) : 0
    },
    highLevel: {
      count: highLevelCount,
      percent: members.length ? round1((highLevelCount / members.length) * 100) : 0
    },
    guilds: [...guilds.values()]
      .map((guild) => ({
        name: guild.name,
        characters: guild.characters,
        uniqueNames: guild.names.size,
        level60: guild.level60,
        avgLevel: guild.characters ? round1(guild.levelSum / guild.characters) : 0
      }))
      .sort((a, b) => b.characters - a.characters || a.name.localeCompare(b.name, "pt-BR")),
    ranks: [...ranks.entries()]
      .map(([rank, count]) => ({ rank, count }))
      .sort((a, b) => {
        const aNum = a.rank === "sem rank" ? 999 : Number(a.rank);
        const bNum = b.rank === "sem rank" ? 999 : Number(b.rank);
        return aNum - bNum;
      }),
    byClass: aggregates.byClass,
    byRace: aggregates.byRace,
    duplicates
  };
}

async function getSponsorshipReport(days = 30) {
  const [overviewResult, membersResult, discordResult, twitchResult, twitchHistoryResult] = await Promise.allSettled([
    getOverview(),
    forever.getGuildMembers(),
    getDiscordSnapshot(),
    getTwitchSnapshot(),
    getTwitchHistoryReport(days)
  ]);

  const overview = overviewResult.status === "fulfilled" ? overviewResult.value : null;
  const memberData = membersResult.status === "fulfilled" ? membersResult.value : null;
  const members = memberData && Array.isArray(memberData.members) ? memberData.members : [];
  const aggregates = buildForeverAggregates(members);

  const community = {
    available: Boolean(memberData),
    error: membersResult.status === "rejected" ? membersResult.reason?.message || "Erro na API" : null,
    updatedAt: memberData?.updatedAt ? new Date(memberData.updatedAt).toISOString() : null,
    ...buildSponsorshipCommunity(members, aggregates),
    errors: memberData?.errors || []
  };

  const site = overview
    ? {
        available: true,
        totalUsers: overview.totalUsers,
        verifiedUsers: overview.verifiedUsers,
        newUsers30d: overview.newUsers30d,
        totalCharacters: overview.totalCharacters,
        avgLevel: overview.avgLevel,
        totalAdventures: overview.totalAdventures,
        totalCoreApplications: overview.totalCoreApplications
      }
    : { available: false, error: "Não foi possível carregar os dados do site." };

  const discord = discordResult.status === "fulfilled"
    ? discordResult.value
    : { available: false, error: discordResult.reason?.message || "Erro no Discord", online: null };

  const twitchSnapshot = twitchResult.status === "fulfilled"
    ? twitchResult.value
    : {
        available: false,
        error: twitchResult.reason?.message || "Erro na Twitch",
        liveStreams: 0,
        totalViewers: 0,
        topStreams: []
      };

  const twitchHistory = twitchHistoryResult.status === "fulfilled"
    ? twitchHistoryResult.value
    : {
        available: false,
        days: 30,
        totals: {},
        daily: [],
        byHour: []
      };

  return {
    generatedAt: new Date().toISOString(),
    community,
    site,
    discord,
    twitch: twitchSnapshot,
    twitchHistory,
    limitations: [
      "A API de roster da Blizzard não informa o último login de cada personagem; não é possível medir jogadores ativos apenas pelo roster.",
      "Nomes únicos não equivalem a jogadores únicos: uma mesma pessoa pode ter personagens com nomes diferentes e parte da lista pode estar inativa.",
      "O widget público do Discord informa apenas quantas pessoas estão online no momento; não expõe mensagens, calls ou membros ativos.",
      "O site ainda não rastreia pageviews, usuários únicos mensais nem tempo de sessão.",
      "O histórico de audiência das lives começou a ser coletado agora; a tendência fica mais confiável após alguns dias de amostras.",
      "Faixa etária, localização e interesse de compra dependem de uma enquete no Discord e ainda não foram coletados.",
      "Eventos e ativações da comunidade ainda não têm cadastro estruturado para virar prova social automática."
    ]
  };
}

async function getSponsorshipCsv(days = 30) {
  const report = await getSponsorshipReport(days);
  const community = report.community || {};
  const site = report.site || {};
  const discord = report.discord || {};
  const twitchData = report.twitch || {};
  const rows = [];
  const add = (categoria, metrica, valor, fonte) => rows.push({ categoria, metrica, valor, fonte });

  add("Relatório", "Gerado em", report.generatedAt, "Sistema");
  add(
    "Comunidade in-game",
    "Status",
    community.available ? "disponível" : `indisponível: ${community.error || "erro"}`,
    "Battle.net"
  );

  add("Comunidade in-game", "Guildas", (community.guilds || []).length, "Battle.net");
  add("Comunidade in-game", "Personagens nas guildas", community.totalCharacters || 0, "Battle.net");
  add("Comunidade in-game", "Nomes únicos", community.uniqueNames || 0, "Battle.net");
  add("Comunidade in-game", "Personagens além dos nomes únicos", community.duplicateCharacters || 0, "Battle.net");
  add("Comunidade in-game", "Nomes repetidos", community.repeatedNames || 0, "Battle.net");
  add("Comunidade in-game", "Nomes em mais de uma guilda", community.crossGuildNames || 0, "Battle.net");
  add("Comunidade in-game", "Nível médio", community.avgLevel || 0, "Battle.net");
  add("Comunidade in-game", "Nível mediano", community.medianLevel || 0, "Battle.net");
  add("Comunidade in-game", "Personagens nível 60", community.level60 || 0, "Battle.net");
  add("Comunidade in-game", "Liderança (rank 0–1)", community.leadership || 0, "Battle.net");

  for (const row of community.byLevel || []) {
    add("Faixa de nível", row.bracket, row.count, "Battle.net");
  }
  add(
    "Faixa de nível",
    "Nível 21–50",
    `${community.midLevel?.count || 0} (${community.midLevel?.percent || 0}%)`,
    "Battle.net"
  );
  add(
    "Faixa de nível",
    "Nível 51–60",
    `${community.highLevel?.count || 0} (${community.highLevel?.percent || 0}%)`,
    "Battle.net"
  );

  for (const guild of community.guilds || []) {
    add(`Guilda — ${guild.name}`, "Personagens", guild.characters, "Battle.net");
    add(`Guilda — ${guild.name}`, "Nomes únicos", guild.uniqueNames, "Battle.net");
    add(`Guilda — ${guild.name}`, "Nível médio", guild.avgLevel, "Battle.net");
    add(`Guilda — ${guild.name}`, "Personagens nível 60", guild.level60, "Battle.net");
  }

  for (const row of community.byClass || []) {
    add("Classe", row.class_name, row.count, "Battle.net");
  }
  for (const row of community.byRace || []) {
    add("Raça", row.race, row.count, "Battle.net");
  }

  add("Site", "Status", site.available ? "disponível" : "indisponível", "Site");
  add("Site", "Usuários cadastrados", site.totalUsers ?? 0, "Site");
  add("Site", "Contas verificadas", site.verifiedUsers ?? 0, "Site");
  add("Site", "Novos usuários em 30 dias", site.newUsers30d ?? 0, "Site");
  add("Site", "Personagens cadastrados", site.totalCharacters ?? 0, "Site");
  add("Site", "Aventuras publicadas", site.totalAdventures ?? 0, "Site");
  add("Site", "Inscrições CORE", site.totalCoreApplications ?? 0, "Site");

  add("Presença digital", "Status Discord", discord.available ? "disponível" : `indisponível: ${discord.error || "erro"}`, "Discord");
  add("Presença digital", "Status Twitch", twitchData.available ? "disponível" : `indisponível: ${twitchData.error || "erro"}`, "Twitch");
  add("Presença digital", "Online no Discord", discord.online ?? "indisponível", "Discord");
  add("Presença digital", "Streams ao vivo", twitchData.liveStreams ?? 0, "Twitch");
  add("Presença digital", "Espectadores simultâneos", twitchData.totalViewers ?? 0, "Twitch");

  const twitchHistory = report.twitchHistory || {};
  const twitchTotals = twitchHistory.totals || {};
  add("Histórico de lives", "Capturas (30 dias)", twitchTotals.captures ?? 0, "Twitch");
  add("Histórico de lives", "Pico de espectadores (30 dias)", twitchTotals.peakViewers ?? 0, "Twitch");
  add("Histórico de lives", "Média por captura (30 dias)", twitchTotals.avgViewers ?? 0, "Twitch");
  add("Histórico de lives", "Horas de live registradas", twitchTotals.hoursLive ?? 0, "Twitch");

  for (const stream of twitchData.topStreams || []) {
    add(
      "Presença digital — streamers",
      stream.displayName,
      `${stream.viewers} espectadores${stream.gameName ? ` • ${stream.gameName}` : ""}`,
      stream.url || "Twitch"
    );
  }

  for (const limitation of report.limitations || []) {
    add("Limitações", "Dados pendentes", limitation, "Sistema");
  }

  return toCsv(rows, [
    { label: "categoria", key: "categoria" },
    { label: "metrica", key: "metrica" },
    { label: "valor", key: "valor" },
    { label: "fonte", key: "fonte" }
  ]);
}

/* =========================================
   HISTÓRICO DE LIVES (TWITCH)
========================================= */

function resolveReportPeriod(value, fallback = 30) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (raw === "all" || raw === "sempre" || raw === "0") {
    return { allTime: true, days: "all", from: null };
  }

  const days = Number(value);
  const safeDays = Number.isFinite(days) && days > 0
    ? Math.min(Math.round(days), 3650)
    : fallback;

  return {
    allTime: false,
    days: safeDays,
    from: new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000)
  };
}

async function getTwitchHistoryReport(days = 30) {
  const period = resolveReportPeriod(days);
  const safeDays = period.days;
  const from = period.from;
  const interval = Number(twitch.SNAPSHOT_INTERVAL_MINUTES) || 10;

  const summaryRows = await safeRows(
    `WITH captures AS (
        SELECT captured_at, SUM(viewers)::int AS total_viewers, COUNT(*)::int AS live_channels
        FROM twitch_stream_snapshots
        WHERE ($1::timestamptz IS NULL OR captured_at >= $1)
        GROUP BY captured_at
     )
     SELECT
       COUNT(*)::int AS captures,
       COALESCE(MAX(total_viewers), 0)::int AS peak_viewers,
       COALESCE(ROUND(AVG(total_viewers)::numeric, 1), 0)::float AS avg_viewers,
       COALESCE(SUM(total_viewers), 0)::bigint AS viewer_samples,
       COALESCE(MAX(live_channels), 0)::int AS peak_channels
     FROM captures`,
    [from]
  );

  const countRows = await safeRows(
    `SELECT
       COUNT(*)::int AS samples,
       COUNT(DISTINCT channel_login)::int AS streamers,
       MIN(captured_at) AS first_capture,
       MAX(captured_at) AS last_capture
     FROM twitch_stream_snapshots
     WHERE ($1::timestamptz IS NULL OR captured_at >= $1)`,
    [from]
  );

  const streamerRows = await safeRows(
    `SELECT
       channel_login,
       COALESCE(MAX(channel_name), '') AS channel_name,
       COUNT(*)::int AS samples,
       MAX(viewers)::int AS peak_viewers,
       ROUND(AVG(viewers)::numeric, 1)::float AS avg_viewers,
       MAX(captured_at) AS last_seen
     FROM twitch_stream_snapshots
     WHERE ($1::timestamptz IS NULL OR captured_at >= $1)
     GROUP BY channel_login
     ORDER BY peak_viewers DESC, avg_viewers DESC, samples DESC
     LIMIT 50`,
    [from]
  );

  const dailyRows = await safeRows(
    `WITH captures AS (
        SELECT captured_at, SUM(viewers)::int AS total_viewers, COUNT(*)::int AS live_channels
        FROM twitch_stream_snapshots
        WHERE ($1::timestamptz IS NULL OR captured_at >= $1)
        GROUP BY captured_at
     )
     SELECT
       to_char(captured_at AT TIME ZONE $2, 'YYYY-MM-DD') AS day,
       MAX(total_viewers)::int AS peak_viewers,
       ROUND(AVG(total_viewers)::numeric, 1)::float AS avg_viewers,
       MAX(live_channels)::int AS peak_channels,
       COUNT(*)::int AS captures
     FROM captures
     GROUP BY 1
     ORDER BY 1`,
    [from, TWITCH_REPORT_TIMEZONE]
  );

  const dailyStreamerRows = await safeRows(
    `SELECT
       to_char(captured_at AT TIME ZONE $2, 'YYYY-MM-DD') AS day,
       COUNT(DISTINCT channel_login)::int AS streamers
     FROM twitch_stream_snapshots
     WHERE ($1::timestamptz IS NULL OR captured_at >= $1)
     GROUP BY 1
     ORDER BY 1`,
    [from, TWITCH_REPORT_TIMEZONE]
  );

  const hourlyRows = await safeRows(
    `WITH captures AS (
        SELECT captured_at, SUM(viewers)::int AS total_viewers
        FROM twitch_stream_snapshots
        WHERE ($1::timestamptz IS NULL OR captured_at >= $1)
        GROUP BY captured_at
     )
     SELECT
       EXTRACT(HOUR FROM captured_at AT TIME ZONE $2)::int AS hour,
       MAX(total_viewers)::int AS peak_viewers,
       ROUND(AVG(total_viewers)::numeric, 1)::float AS avg_viewers,
       COUNT(*)::int AS captures
     FROM captures
     GROUP BY 1
     ORDER BY 1`,
    [from, TWITCH_REPORT_TIMEZONE]
  );

  const summary = summaryRows[0] || {};
  const counts = countRows[0] || {};
  const samples = Number(counts.samples) || 0;
  const viewerSamples = Number(summary.viewer_samples) || 0;

  const dailyByDay = new Map();
  for (const row of dailyRows) {
    dailyByDay.set(row.day, {
      day: row.day,
      peakViewers: Number(row.peak_viewers) || 0,
      avgViewers: Number(row.avg_viewers) || 0,
      peakChannels: Number(row.peak_channels) || 0,
      captures: Number(row.captures) || 0,
      streamers: 0
    });
  }
  for (const row of dailyStreamerRows) {
    const entry = dailyByDay.get(row.day) || {
      day: row.day,
      peakViewers: 0,
      avgViewers: 0,
      peakChannels: 0,
      captures: 0,
      streamers: 0
    };
    entry.streamers = Number(row.streamers) || 0;
    dailyByDay.set(row.day, entry);
  }

  const streamers = streamerRows.map((row) => ({
    login: row.channel_login,
    name: row.channel_name || row.channel_login,
    samples: Number(row.samples) || 0,
    peakViewers: Number(row.peak_viewers) || 0,
    avgViewers: Number(row.avg_viewers) || 0,
    hoursLive: round1(((Number(row.samples) || 0) * interval) / 60),
    lastSeen: row.last_seen ? new Date(row.last_seen).toISOString() : null
  }));

  return {
    available: samples > 0,
    days: safeDays,
    intervalMinutes: interval,
    timezone: TWITCH_REPORT_TIMEZONE,
    generatedAt: new Date().toISOString(),
    totals: {
      streamers: Number(counts.streamers) || 0,
      samples,
      captures: Number(summary.captures) || 0,
      peakViewers: Number(summary.peak_viewers) || 0,
      avgViewers: Number(summary.avg_viewers) || 0,
      peakChannels: Number(summary.peak_channels) || 0,
      viewerHours: round1((viewerSamples * interval) / 60),
      hoursLive: round1((samples * interval) / 60),
      firstCapture: counts.first_capture ? new Date(counts.first_capture).toISOString() : null,
      lastCapture: counts.last_capture ? new Date(counts.last_capture).toISOString() : null
    },
    streamers,
    daily: [...dailyByDay.values()].sort((a, b) => String(a.day).localeCompare(String(b.day))),
    byHour: hourlyRows.map((row) => ({
      hour: Number(row.hour) || 0,
      peakViewers: Number(row.peak_viewers) || 0,
      avgViewers: Number(row.avg_viewers) || 0,
      captures: Number(row.captures) || 0
    }))
  };
}

async function getTwitchHistoryCsv(days = 30) {
  const report = await getTwitchHistoryReport(days);
  const rows = [];
  const add = (categoria, metrica, valor, detalhe) => rows.push({ categoria, metrica, valor, detalhe });

  add("Período", "Dias", report.days === "all" ? "todo o histórico" : report.days, "Twitch");
  add("Período", "Intervalo entre amostras (min)", report.intervalMinutes, "Coletor");
  add("Resumo", "Streamers únicos", report.totals.streamers, "Twitch");
  add("Resumo", "Capturas", report.totals.captures, "Twitch");
  add("Resumo", "Amostras de canais", report.totals.samples, "Twitch");
  add("Resumo", "Pico de espectadores simultâneos", report.totals.peakViewers, "Twitch");
  add("Resumo", "Média de espectadores simultâneos", report.totals.avgViewers, "Twitch");
  add("Resumo", "Pico de canais ao vivo", report.totals.peakChannels, "Twitch");
  add("Resumo", "Horas de live registradas", report.totals.hoursLive, "estimado pelas amostras");
  add("Resumo", "Horas de audiência", report.totals.viewerHours, "estimado pelas amostras");
  add("Resumo", "Primeira captura", report.totals.firstCapture || "—", "Twitch");
  add("Resumo", "Última captura", report.totals.lastCapture || "—", "Twitch");

  for (const streamer of report.streamers) {
    add(
      "Streamer",
      streamer.name,
      `pico ${streamer.peakViewers} • média ${streamer.avgViewers} • ${streamer.hoursLive} h`,
      `${streamer.samples} amostras • último ${streamer.lastSeen || "—"}`
    );
  }

  for (const day of report.daily) {
    add(
      "Dia",
      day.day,
      `pico ${day.peakViewers} • média ${day.avgViewers}`,
      `${day.streamers} streamers • ${day.captures} capturas`
    );
  }

  return toCsv(rows, [
    { label: "categoria", key: "categoria" },
    { label: "metrica", key: "metrica" },
    { label: "valor", key: "valor" },
    { label: "detalhe", key: "detalhe" }
  ]);
}

/* =========================================
   DASHBOARD
========================================= */

async function getDashboard() {
  await db.init();

  const [
    overview,
    usersByMonth,
    usersByRole,
    recentUsers,
    charactersByMonth,
    charactersByClass,
    charactersByRace,
    charactersByLevel,
    charactersByRealm,
    recentCharacters,
    topCharacters,
    adventuresByMonth,
    adventuresByStatus,
    recentAdventures,
    coresByStatus,
    coresByCore
  ] = await Promise.all([
    getOverview(),
    getUsersByMonth(),
    getUsersByRole(),
    getRecentUsers(),
    getCharactersByMonth(),
    getCharactersByClass(),
    getCharactersByRace(),
    getCharactersByLevel(),
    getCharactersByRealm(),
    getRecentCharacters(),
    getTopCharacters(),
    getAdventuresByMonth(),
    getAdventuresByStatus(),
    getRecentAdventures(),
    getCoresByStatus(),
    getCoresByCore()
  ]);

  return {
    generatedAt: new Date().toISOString(),
    overview,
    users: { byMonth: usersByMonth, byRole: usersByRole, recent: recentUsers },
    characters: {
      byMonth: charactersByMonth,
      byClass: charactersByClass,
      byRace: charactersByRace,
      byLevel: charactersByLevel,
      byRealm: charactersByRealm,
      recent: recentCharacters,
      top: topCharacters
    },
    adventures: { byMonth: adventuresByMonth, byStatus: adventuresByStatus, recent: recentAdventures },
    cores: { byStatus: coresByStatus, byCore: coresByCore }
  };
}

/* =========================================
   LISTS / REPORTS
========================================= */

async function listPlayers() {
  await db.init();
  return safeRows(`
    SELECT
      u.id,
      u.username,
      u.email,
      COALESCE(u.role, 'guildmember') AS role,
      COALESCE(u.is_verified, FALSE) AS is_verified,
      u.created_at,
      COUNT(c.id)::int AS characters,
      COALESCE(MAX(c.level), 0)::int AS max_level,
      (COUNT(c.id) FILTER (WHERE COALESCE(c.is_dead, FALSE)))::int AS dead_characters
    FROM users u
    LEFT JOIN wow_characters c ON c.user_id = u.id
    GROUP BY u.id
    ORDER BY u.created_at DESC
  `);
}

async function listCharacters(search = "", limit = 500) {
  await db.init();
  const safeLimit = Math.max(1, Math.min(Number(limit) || 500, 2000));
  const term = String(search || "").trim();
  const pattern = term ? `%${term}%` : "";
  const rows = await safeRows(`
    SELECT
      c.id, c.name, c.class, c.race, c.level, c.guild, c.realm,
      COALESCE(c.is_dead, FALSE) AS is_dead,
      c.death_cause, c.death_location, c.death_level,
      c.created_at, u.username
    FROM wow_characters c
    LEFT JOIN users u ON u.id = c.user_id
    WHERE (
      $1::text = ''
      OR LOWER(c.name) LIKE LOWER($1::text)
      OR LOWER(c.class) LIKE LOWER($1::text)
      OR LOWER(c.race) LIKE LOWER($1::text)
      OR LOWER(COALESCE(u.username, '')) LIKE LOWER($1::text)
    )
    ORDER BY c.level DESC, c.created_at DESC
    LIMIT $2::int
  `, [pattern, safeLimit]);

  return rows.map((row) => ({
    ...row,
    class: normalizeClass(row.class),
    race: normalizeRace(row.race)
  }));
}

/* =========================================
   CSV
========================================= */

function csvValue(value) {
  if (value == null) return "";
  const s = String(value);
  if (/[",\r\n;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function toCsv(rows, columns) {
  const header = columns.map(c => csvValue(c.label)).join(";");
  const lines = rows.map(row => columns.map(c => {
    const raw = typeof c.value === "function" ? c.value(row) : row[c.key];
    return csvValue(raw);
  }).join(";"));
  return "\uFEFF" + [header, ...lines].join("\r\n");
}

async function getPlayersCsv() {
  const rows = await listPlayers();
  return toCsv(rows, [
    { label: "usuario", key: "username" },
    { label: "email", key: "email" },
    { label: "cargo", key: "role" },
    { label: "verificado", key: "is_verified", value: r => r.is_verified ? "sim" : "não" },
    { label: "personagens", key: "characters" },
    { label: "maior_nivel", key: "max_level" },
    { label: "personagens_mortos", key: "dead_characters" },
    { label: "cadastrado_em", key: "created_at", value: r => r.created_at ? new Date(r.created_at).toISOString() : "" }
  ]);
}

async function getCharactersCsv() {
  const rows = await listCharacters("", 2000);
  return toCsv(rows, [
    { label: "personagem", key: "name" },
    { label: "classe", key: "class" },
    { label: "raca", key: "race" },
    { label: "nivel", key: "level" },
    { label: "guilda", key: "guild" },
    { label: "reino", key: "realm" },
    { label: "status", key: "is_dead", value: r => r.is_dead ? "morto" : "vivo" },
    { label: "causa_da_morte", key: "death_cause" },
    { label: "local_da_morte", key: "death_location" },
    { label: "nivel_da_morte", key: "death_level" },
    { label: "dono", key: "username" },
    { label: "criado_em", key: "created_at", value: r => r.created_at ? new Date(r.created_at).toISOString() : "" }
  ]);
}

async function getClassesCsv() {
  const rows = await getCharactersByClass();
  return toCsv(rows, [
    { label: "classe", key: "class_name" },
    { label: "personagens", key: "count" },
    { label: "nivel_medio", key: "avg_level" },
    { label: "mortos", key: "dead" }
  ]);
}

async function getAdventuresCsv() {
  const rows = await safeRows(`
    SELECT
      a.title, a.author, a.visibility,
      COALESCE(a.is_approved, FALSE) AS is_approved,
      a.event_date, a.created_at, u.username
    FROM adventures a
    LEFT JOIN users u ON u.id = a.user_id
    ORDER BY a.created_at DESC
  `);
  return toCsv(rows, [
    { label: "titulo", key: "title" },
    { label: "autor", key: "author" },
    { label: "autor_conta", key: "username" },
    { label: "status", key: "is_approved", value: r => r.is_approved ? "aprovada" : "pendente" },
    { label: "visibilidade", key: "visibility" },
    { label: "data_evento", key: "event_date", value: r => r.event_date ? new Date(r.event_date).toISOString().slice(0, 10) : "" },
    { label: "criado_em", key: "created_at", value: r => r.created_at ? new Date(r.created_at).toISOString() : "" }
  ]);
}

async function getCoresCsv() {
  const rows = await safeRows(`
    SELECT
      ca.core_name, ca.core_id, ca.status, ca.answers, ca.created_at, u.username
    FROM core_applications ca
    LEFT JOIN users u ON u.id = ca.user_id
    ORDER BY ca.created_at DESC
  `);
  return toCsv(rows, [
    { label: "core", key: "core_name" },
    { label: "core_id", key: "core_id" },
    { label: "jogador", key: "username" },
    { label: "status", key: "status" },
    { label: "respostas", key: "answers", value: r => r.answers ? JSON.stringify(r.answers) : "" },
    { label: "criado_em", key: "created_at", value: r => r.created_at ? new Date(r.created_at).toISOString() : "" }
  ]);
}

module.exports = {
  getDashboard,
  getOverview,
  listPlayers,
  listCharacters,
  getPlayersCsv,
  getCharactersCsv,
  getClassesCsv,
  getAdventuresCsv,
  getCoresCsv,
  getForeverReport,
  getForeverMembersCsv,
  getSponsorshipReport,
  getSponsorshipCsv,
  getTwitchHistoryReport,
  getTwitchHistoryCsv
};
