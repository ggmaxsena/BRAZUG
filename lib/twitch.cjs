"use strict";

const db = require("./db.cjs");

const TAG = "<BRAZUG>";
const BLACKLIST_SETTING_KEY = "stream_blacklist";
const MONITORED_CHANNELS_SETTING_KEY = "stream_channels";
const RESERVED_TWITCH_PATHS = new Set([
  "videos", "directory", "search", "downloads", "subscriptions",
  "inventory", "wallet", "drops", "settings", "friends", "turbo"
]);
// IDs: 21703 (Retail), 18122 (Classic), 1122165802 (SoD/Era), 493057 (Classic HC/Era), 47893650 (World of Warcraft: Forever), 509577 (Dungeons & Dragons), 512923 (Baldur's Gate 3)
const WOW_GAME_IDS = ["21703", "18122", "1122165802", "493057", "47893650", "509577", "512923"];

let cachedToken = null;
let tokenExpiresAt = 0;

let streamsCache = null;
let streamsCacheExpiresAt = 0;
const CACHE_DURATION_MS = 120_000; // 2 minutos

const SNAPSHOT_INTERVAL_MINUTES = Math.max(
  2,
  Math.min(60, Number(process.env.TWITCH_SNAPSHOT_INTERVAL_MINUTES) || 10)
);
const SNAPSHOT_INTERVAL_MS = SNAPSHOT_INTERVAL_MINUTES * 60 * 1000;
let snapshotTimer = null;
let initialSnapshotTimer = null;
let snapshotInFlight = false;

function titleHasBrazugTag(title) {
  if (!title) return false;
  const upper = title.toUpperCase();
  return upper.includes(TAG) || upper.includes("BRAZUG");
}

function normalizeStreamEntry(value) {
  let entry = String(value || "").trim();
  if (!entry) return "";

  const looksLikeUrl = /^https?:\/\//i.test(entry) || /(^|\.)twitch\.tv(\/|$)/i.test(entry);
  if (!looksLikeUrl) {
    // Login ou nome de canal puro.
    return entry.replace(/^@/, "").toLowerCase();
  }

  // Aceita "twitch.tv/canal" sem protocolo.
  if (!/^https?:\/\//i.test(entry)) {
    entry = "https://" + entry.replace(/^\/+/, "");
  }

  try {
    const url = new URL(entry);
    if (/(^|\.)twitch\.tv$/i.test(url.hostname)) {
      const channelParam = url.searchParams.get("channel") || "";
      const segments = url.pathname.split("/").filter(Boolean);
      const login = (channelParam || segments[0] || "").trim().replace(/^@/, "").toLowerCase();
      // Links de VOD, diretório etc. não são canais.
      if (!channelParam && RESERVED_TWITCH_PATHS.has(login)) return "";
      return login;
    }
  } catch (e) {
    // URL inválida: ignora a entrada.
  }

  return "";
}

function parseStreamBlacklist(raw) {
  if (!raw) return new Set();
  const entries = String(raw)
    .split(/[\r\n,;]+/)
    .map(normalizeStreamEntry)
    .filter(Boolean);
  return new Set(entries);
}

async function getStreamBlacklist() {
  try {
    const raw = await db.getSetting(BLACKLIST_SETTING_KEY);
    return parseStreamBlacklist(raw);
  } catch (e) {
    console.error("[Twitch] Falha ao carregar blacklist:", e.message);
    return new Set();
  }
}

async function getMonitoredChannels() {
  const channels = new Set();

  // Canais cadastrados manualmente no admin.
  try {
    const raw = await db.getSetting(MONITORED_CHANNELS_SETTING_KEY);
    for (const login of parseStreamBlacklist(raw)) channels.add(login);
  } catch (e) {
    console.error("[Twitch] Falha ao carregar canais monitorados:", e.message);
  }

  // Canais vinculados aos personagens do site.
  try {
    const pool = await db.getPool();
    const res = await pool.query(
      "SELECT DISTINCT twitch_url FROM wow_characters WHERE twitch_url IS NOT NULL AND twitch_url <> ''"
    );
    for (const row of res.rows) {
      const login = normalizeStreamEntry(row.twitch_url);
      if (login) channels.add(login);
    }
  } catch (e) {
    console.error("[Twitch] Falha ao carregar canais dos personagens:", e.message);
  }

  return channels;
}

function isBlacklisted(stream, blacklist) {
  if (!blacklist || blacklist.size === 0) return false;
  if (blacklist.has(stream.login)) return true;
  const displayName = String(stream.displayName || "").toLowerCase();
  return Boolean(displayName) && blacklist.has(displayName);
}

function filterBlacklisted(streams, blacklist) {
  if (!blacklist || blacklist.size === 0) return streams;
  return streams.filter((stream) => !isBlacklisted(stream, blacklist));
}

async function getAppAccessToken() {
  const clientId = process.env.TWITCH_CLIENT_ID;
  const clientSecret = process.env.TWITCH_CLIENT_SECRET;
  
  if (!clientId || !clientSecret) {
    throw new Error("Configure TWITCH_CLIENT_ID e TWITCH_CLIENT_SECRET");
  }

  if (cachedToken && Date.now() < tokenExpiresAt - 60000) {
    return { token: cachedToken, clientId };
  }

  const res = await fetch("https://id.twitch.tv/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "client_credentials",
    }),
  });

  if (!res.ok) throw new Error("Falha ao obter token Twitch");

  const data = await res.json();
  cachedToken = data.access_token;
  tokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000;
  return { token: cachedToken, clientId };
}

async function fetchStreamsPage(gameId, cursor, token, clientId) {
  const params = new URLSearchParams({ first: "100", game_id: gameId });
  if (cursor) params.set("after", cursor);
  
  const res = await fetch(`https://api.twitch.tv/helix/streams?${params}`, {
    headers: {
      "Client-Id": clientId,
      "Authorization": `Bearer ${token}`,
    },
  });

  if (!res.ok) throw new Error(`Twitch API error: ${res.status}`);
  return res.json();
}

async function scanMonitoredChannels(channels, token, clientId, addStream) {
  const logins = [...channels].filter(Boolean);
  if (!logins.length) return;

  for (let i = 0; i < logins.length; i += 100) {
    const batch = logins.slice(i, i + 100);
    const params = new URLSearchParams({ first: "100" });
    batch.forEach((login) => params.append("user_login", login));

    try {
      const res = await fetch(`https://api.twitch.tv/helix/streams?${params}`, {
        headers: {
          "Client-Id": clientId,
          "Authorization": `Bearer ${token}`,
        },
      });
      if (!res.ok) continue;

      const body = await res.json();
      for (const stream of body.data || []) {
        addStream(stream);
      }
    } catch (e) {
      console.error("[Twitch] Erro no scan de canais monitorados:", e.message);
    }
  }
}

async function collectBrazugStreams() {
  // A blacklist é aplicada na saída (inclusive no cache), então mudanças
  // feitas no admin valem imediatamente.
  const [blacklist, monitoredChannels] = await Promise.all([
    getStreamBlacklist(),
    getMonitoredChannels(),
  ]);

  // Retorna cache se válido
  if (streamsCache && Date.now() < streamsCacheExpiresAt) {
    return filterBlacklisted(streamsCache, blacklist);
  }

  const { token, clientId } = await getAppAccessToken();
  const byLogin = new Map();

  const addStream = (s) => {
    if (!titleHasBrazugTag(s.title)) return;
    const login = (s.user_login || s.broadcaster_login || s.user_name || "").toLowerCase();
    if (!login || byLogin.has(login)) return;

    byLogin.set(login, {
      login,
      displayName: s.user_name || s.display_name,
      title: s.title,
      viewers: s.viewer_count || 0,
      url: `https://www.twitch.tv/${login}`,
      thumbnailUrl: (s.thumbnail_url || "")
        .replace("{width}", "440")
        .replace("{height}", "248"),
      gameName: s.game_name || "",
    });
  };

  // 0. Canais monitorados (admin + twitch_url dos personagens). Garante que
  // membros com poucos espectadores ou fora das categorias apareçam.
  await scanMonitoredChannels(monitoredChannels, token, clientId, addStream);

  // 1. Scan prioritário e dedicado na categoria "World of Warcraft: Forever" (47893650)
  try {
    let cursor = null;
    for (let page = 0; page < 3; page++) {
      const params = new URLSearchParams({ first: "100", game_id: "47893650" });
      if (cursor) params.set("after", cursor);

      const res = await fetch(`https://api.twitch.tv/helix/streams?${params}`, {
        headers: {
          "Client-Id": clientId,
          "Authorization": `Bearer ${token}`,
        },
      });

      if (!res.ok) break;
      const body = await res.json();
      if (!body.data || body.data.length === 0) break;

      for (const s of body.data) {
        addStream(s);
      }

      cursor = body.pagination?.cursor;
      if (!cursor) break;
    }
  } catch (e) {
    console.error("[Twitch] Erro no scan de WoW Forever:", e.message);
  }

  // 2. Scan nas categorias de WoW (PT e Global)
  const scanConfigurations = [
    { language: "pt", pages: 10 }, // Scaneia até 1000 streams em PT
    { language: null, pages: 10 }  // Scaneia as top 1000 globais
  ];

  for (const config of scanConfigurations) {
    let cursor = null;
    for (let page = 0; page < config.pages; page++) {
      try {
        const params = new URLSearchParams({ first: "100" });
        if (cursor) params.set("after", cursor);
        if (config.language) params.set("language", config.language);
        
        // Passamos múltiplos IDs de uma vez para maior eficiência
        WOW_GAME_IDS.forEach(id => params.append("game_id", id));

        const res = await fetch(`https://api.twitch.tv/helix/streams?${params}`, {
          headers: {
            "Client-Id": clientId,
            "Authorization": `Bearer ${token}`,
          },
        });

        if (!res.ok) break;
        const body = await res.json();
        if (!body.data || body.data.length === 0) break;

        for (const s of body.data) {
          addStream(s);
        }

        cursor = body.pagination?.cursor;
        if (!cursor) break;
      } catch (e) {
        console.error(`[Twitch] Erro no scan (lang: ${config.language}):`, e.message);
        break; 
      }
    }
  }

  // 3. Busca Global por Palavra-Chave (Captura quem esqueceu o jogo ou está sem categoria)
  try {
    // query "brazug" com live_only=true vasculha a Twitch inteira por esse texto
    const searchParams = new URLSearchParams({ query: "brazug", live_only: "true", first: "100" });
    const searchRes = await fetch(`https://api.twitch.tv/helix/search/channels?${searchParams}`, {
      headers: {
        "Client-Id": clientId,
        "Authorization": `Bearer ${token}`,
      },
    });

    if (searchRes.ok) {
      const searchBody = await searchRes.json();
      for (const s of (searchBody.data || [])) {
        if (!titleHasBrazugTag(s.title)) continue;
        
        const login = (s.broadcaster_login || s.display_name || "").toLowerCase();
        if (!login || byLogin.has(login)) continue;

        byLogin.set(login, {
          login,
          displayName: s.display_name,
          title: s.title,
          viewers: 0,
          url: `https://www.twitch.tv/${login}`,
          thumbnailUrl: (s.thumbnail_url || "")
            .replace("{width}", "440")
            .replace("{height}", "248"),
          gameName: s.game_name || "Nenhum jogo declarado",
        });
      }
    }
  } catch (e) {
    console.error("[Twitch] Erro na Busca Global:", e.message);
  }

  const result = [...byLogin.values()].sort((a, b) => b.viewers - a.viewers);
  
  // Atualiza cache com a lista completa; a blacklist é aplicada na leitura.
  streamsCache = result;
  streamsCacheExpiresAt = Date.now() + CACHE_DURATION_MS;

  return filterBlacklisted(result, blacklist);
}

function liveStreamsPayload(streams) {
  return { streams, tag: TAG, updatedAt: Date.now() };
}

async function collectAndStoreSnapshot() {
  if (snapshotInFlight) {
    return { skipped: true, reason: "coleta em andamento" };
  }

  snapshotInFlight = true;
  try {
    const streams = await collectBrazugStreams();
    const capturedAt = new Date();
    const rows = (streams || []).map((stream) => ({
      login: stream.login,
      displayName: stream.displayName,
      gameName: stream.gameName,
      title: stream.title,
      viewers: Number(stream.viewers) || 0
    }));

    const inserted = await db.saveTwitchStreamSnapshots(rows, capturedAt);
    const summary = {
      capturedAt: capturedAt.toISOString(),
      streams: rows.length,
      viewers: rows.reduce((sum, row) => sum + row.viewers, 0),
      inserted
    };

    console.log(
      `[Twitch] Snapshot de lives: ${summary.streams} ao vivo, ${summary.viewers} espectadores, ${inserted} registros.`
    );
    return summary;
  } catch (e) {
    console.error("[Twitch] Falha ao gravar snapshot de lives:", e.message);
    throw e;
  } finally {
    snapshotInFlight = false;
  }
}

function startSnapshotCollector() {
  if (snapshotTimer || initialSnapshotTimer) return;

  const run = () => {
    collectAndStoreSnapshot().catch(() => {
      // O erro já é registrado em collectAndStoreSnapshot; o coletor tenta de novo no próximo ciclo.
    });
  };

  // Primeira coleta logo após o servidor subir; depois segue o intervalo configurado.
  initialSnapshotTimer = setTimeout(run, 20 * 1000);
  if (initialSnapshotTimer.unref) initialSnapshotTimer.unref();

  snapshotTimer = setInterval(run, SNAPSHOT_INTERVAL_MS);
  if (snapshotTimer.unref) snapshotTimer.unref();

  console.log(
    `[Twitch] Coletor de histórico ativo: snapshot a cada ${SNAPSHOT_INTERVAL_MINUTES} minutos.`
  );
}

function stopSnapshotCollector() {
  if (initialSnapshotTimer) clearTimeout(initialSnapshotTimer);
  if (snapshotTimer) clearInterval(snapshotTimer);
  initialSnapshotTimer = null;
  snapshotTimer = null;
}

function clearCache() {
  streamsCache = null;
  streamsCacheExpiresAt = 0;
}

module.exports = {
  TAG,
  SNAPSHOT_INTERVAL_MINUTES,
  collectBrazugStreams,
  collectAndStoreSnapshot,
  startSnapshotCollector,
  stopSnapshotCollector,
  liveStreamsPayload,
  parseStreamBlacklist,
  clearCache,
};
