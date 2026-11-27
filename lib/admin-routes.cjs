"use strict";

const express = require("express");
const path = require("path");
const fs = require("fs");
const multer = require("multer");
const rateLimit = require("express-rate-limit");
const db = require("./db.cjs");
const auth = require("./auth.cjs");
const analytics = require("./admin-analytics.cjs");
const twitch = require("./twitch.cjs");
const { buildSponsorshipPdf } = require("./sponsorship-pdf.cjs");

const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 8,
  message: { error: "Muitas tentativas. Tente novamente em 15 minutos." },
  standardHeaders: true,
  legacyHeaders: false
});

const MIME_EXTENSIONS = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/pjpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif"
};

const FORMAT_EXTENSIONS = {
  jpeg: ".jpg",
  png: ".png",
  webp: ".webp",
  gif: ".gif"
};

function detectImageFormat(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, "r");
    const buffer = Buffer.alloc(12);
    const bytes = fs.readSync(fd, buffer, 0, 12, 0);
    const head = buffer.subarray(0, bytes);
    if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
    if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
    const ascii = head.toString("ascii");
    if (ascii.startsWith("GIF87a") || ascii.startsWith("GIF89a")) return "gif";
    if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return "webp";
  } catch (e) {
    // Arquivo ilegível: trata como formato inválido.
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch (e) {}
    }
  }
  return null;
}

function createAdminRouter() {

  const router = express.Router();

  // Caminho da pasta de uploads: dinâmica baseada na existência da pasta de produção e estrutura da Hostinger
  function getPersistentUploadDir() {
    if (process.env.UPLOAD_DIR) return process.env.UPLOAD_DIR;

    const domainMatch = __dirname.match(/(.*\/domains\/[^\/]+)/);
    if (domainMatch) {
      const domainRoot = domainMatch[1];
      const publicHtmlUploads = path.join(domainRoot, "public_html", "uploads");
      const domainUploads = path.join(domainRoot, "uploads");

      if (fs.existsSync(publicHtmlUploads)) return publicHtmlUploads;
      if (fs.existsSync(domainUploads)) return domainUploads;

      try {
        fs.mkdirSync(publicHtmlUploads, { recursive: true });
        return publicHtmlUploads;
      } catch (e) {}
    }

    return path.resolve(__dirname, "..", "..", "uploads");
  }

  const uploadDir = getPersistentUploadDir();

  console.log(`[BRAZUG] AdminRouter inicializado. Pasta de uploads: ${uploadDir}`);

  if (!fs.existsSync(uploadDir)) {
    try {
      fs.mkdirSync(uploadDir, { recursive: true });
    } catch (e) {
      console.error(`[BRAZUG] Erro crítico ao criar pasta de uploads:`, e.message);
    }
  }

  const storage = multer.diskStorage({
    destination: function (req, file, cb) {
      const now = new Date();
      const year = String(now.getFullYear());
      const month = String(now.getMonth() + 1).padStart(2, "0");
      const shardedPath = path.join(uploadDir, year, month);

      if (!fs.existsSync(shardedPath)) {
        fs.mkdirSync(shardedPath, { recursive: true });
      }
      cb(null, shardedPath);
    },
    filename: function (req, file, cb) {
      const timestamp = Date.now();
      const randomHash = require("crypto").randomBytes(4).toString("hex");
      // Extensão derivada do MIME validado, nunca do nome enviado pelo cliente.
      const ext = MIME_EXTENSIONS[file.mimetype] || ".jpg";
      const finalName = `braimg-${timestamp}-${randomHash}${ext}`;
      cb(null, finalName);
    },
  });
  const upload = multer({
    storage: storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: function (req, file, cb) {
      const allowed = ["image/jpeg", "image/jpg", "image/pjpeg", "image/png", "image/webp", "image/gif"];
      if (allowed.includes(file.mimetype)) {
        cb(null, true);
      } else {
        cb(new Error("Apenas imagens são permitidas (jpg, png, webp, gif)"));
      }
    },
  });

  router.post("/login", adminLoginLimiter, async function (req, res) {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: "Usuário e senha são obrigatórios" });
    }
    try {
      const user = await db.getUserByUsername(username);
      if (!user || !auth.comparePassword(password, user.password)) {
        return res.status(401).json({ error: "Usuário ou senha incorretos" });
      }

      if (user.email && !user.is_verified) {
        return res.status(403).json({ error: "Sua conta ainda não foi ativada. Verifique seu e-mail." });
      }

      const raw = await auth.createSession(req, user);
      auth.setSessionCookie(res, req, raw);
      const body = { user: { username: user.username, role: user.role, id: user.id } };
      if (req.get("x-return-token") === "1") body.token = auth.createToken(user);
      res.json(body);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // ROTA PÚBLICA DE SETTINGS
  router.get("/settings/:key", async function (req, res) {
    try {
      const value = await db.getSetting(req.params.key);
      res.json({ value });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // MIDDLEWARE DE AUTENTICAÇÃO
  router.use(auth.authMiddleware);

  router.get("/me", (req, res) => res.json({ user: req.user }));

  // ── ANALYTICS / RELATÓRIOS ──────────────────────────────────────────────
  router.get("/analytics", auth.requireRole(["admin", "guildmaster", "officer"]), async function (req, res) {
    try {
      res.json(await analytics.getDashboard());
    } catch (e) {
      console.error("[ADMIN] analytics:", e.message);
      res.status(500).json({ error: "Não foi possível carregar as métricas." });
    }
  });

  // Relatório das guildas no Forever via Battle.net API (dados ao vivo/cacheados)
  router.get("/reports/forever", auth.requireRole(["admin", "guildmaster", "officer"]), async function (req, res) {
    try {
      res.json(await analytics.getForeverReport());
    } catch (e) {
      console.error("[ADMIN] forever report:", e.message);
      res.status(500).json({ error: "Não foi possível carregar os dados das guildas." });
    }
  });

  // Relatório consolidado para propostas de patrocínio
  router.get("/reports/sponsorship", auth.requireRole(["admin", "guildmaster", "officer"]), async function (req, res) {
    try {
      res.json(await analytics.getSponsorshipReport(req.query.days));
    } catch (e) {
      console.error("[ADMIN] sponsorship report:", e.message);
      res.status(500).json({ error: "Não foi possível carregar o relatório de patrocínio." });
    }
  });

  router.get("/reports/sponsorship.pdf", auth.requireRole(["admin", "guildmaster"]), async function (req, res) {
    try {
      const days = String(req.query.days || "30").toLowerCase();
      if (!["7", "30", "all"].includes(days)) {
        return res.status(400).json({ error: "Período inválido. Use 7, 30 ou all." });
      }

      const report = await analytics.getSponsorshipReport(days);
      const pdf = await buildSponsorshipPdf(report, { days });
      const period = days === "all" ? "sempre" : `${days}d`;
      const date = new Date().toISOString().slice(0, 10);

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="brazug-patrocinio-${period}-${date}.pdf"`);
      res.setHeader("Content-Length", pdf.length);
      res.send(pdf);
    } catch (e) {
      console.error("[ADMIN] sponsorship pdf:", e.message);
      res.status(500).json({ error: "Não foi possível gerar o PDF de patrocínio." });
    }
  });

  // Histórico periódico das lives da guilda
  router.get("/reports/twitch", auth.requireRole(["admin", "guildmaster", "officer"]), async function (req, res) {
    try {
      res.json(await analytics.getTwitchHistoryReport(req.query.days));
    } catch (e) {
      console.error("[ADMIN] twitch history:", e.message);
      res.status(500).json({ error: "Não foi possível carregar o histórico de lives." });
    }
  });

  router.post("/reports/twitch/collect", auth.requireRole(["admin", "guildmaster", "officer"]), async function (req, res) {
    try {
      res.json(await twitch.collectAndStoreSnapshot());
    } catch (e) {
      console.error("[ADMIN] twitch collect:", e.message);
      res.status(500).json({ error: "Não foi possível coletar o snapshot de lives agora." });
    }
  });

  router.get("/characters", auth.requireRole(["admin", "guildmaster", "officer"]), async function (req, res) {
    try {
      const characters = await analytics.listCharacters(req.query.search || "", req.query.limit || 500);
      res.json({ characters });
    } catch (e) {
      console.error("[ADMIN] characters:", e.message);
      res.status(500).json({ error: "Não foi possível carregar personagens." });
    }
  });

  function sendCsv(res, filename, csv) {
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(csv);
  }

  router.get("/reports/players.csv", auth.requireRole(["admin", "guildmaster"]), async function (req, res) {
    try {
      sendCsv(res, "brazug-jogadores.csv", await analytics.getPlayersCsv());
    } catch (e) {
      console.error("[ADMIN] players csv:", e.message);
      res.status(500).json({ error: "Não foi possível gerar o relatório." });
    }
  });

  router.get("/reports/characters.csv", auth.requireRole(["admin", "guildmaster"]), async function (req, res) {
    try {
      sendCsv(res, "brazug-personagens.csv", await analytics.getCharactersCsv());
    } catch (e) {
      console.error("[ADMIN] characters csv:", e.message);
      res.status(500).json({ error: "Não foi possível gerar o relatório." });
    }
  });

  router.get("/reports/classes.csv", auth.requireRole(["admin", "guildmaster"]), async function (req, res) {
    try {
      sendCsv(res, "brazug-classes.csv", await analytics.getClassesCsv());
    } catch (e) {
      console.error("[ADMIN] classes csv:", e.message);
      res.status(500).json({ error: "Não foi possível gerar o relatório." });
    }
  });

  router.get("/reports/adventures.csv", auth.requireRole(["admin", "guildmaster"]), async function (req, res) {
    try {
      sendCsv(res, "brazug-aventuras.csv", await analytics.getAdventuresCsv());
    } catch (e) {
      console.error("[ADMIN] adventures csv:", e.message);
      res.status(500).json({ error: "Não foi possível gerar o relatório." });
    }
  });

  router.get("/reports/cores.csv", auth.requireRole(["admin", "guildmaster"]), async function (req, res) {
    try {
      sendCsv(res, "brazug-inscricoes-core.csv", await analytics.getCoresCsv());
    } catch (e) {
      console.error("[ADMIN] cores csv:", e.message);
      res.status(500).json({ error: "Não foi possível gerar o relatório." });
    }
  });

  router.get("/reports/forever-members.csv", auth.requireRole(["admin", "guildmaster"]), async function (req, res) {
    try {
      sendCsv(res, "brazug-guildas-forever.csv", await analytics.getForeverMembersCsv());
    } catch (e) {
      console.error("[ADMIN] forever members csv:", e.message);
      res.status(500).json({ error: "Não foi possível gerar o relatório das guildas." });
    }
  });

  router.get("/reports/sponsorship.csv", auth.requireRole(["admin", "guildmaster"]), async function (req, res) {
    try {
      sendCsv(res, "brazug-patrocinio.csv", await analytics.getSponsorshipCsv(req.query.days));
    } catch (e) {
      console.error("[ADMIN] sponsorship csv:", e.message);
      res.status(500).json({ error: "Não foi possível gerar o relatório de patrocínio." });
    }
  });

  router.get("/reports/twitch.csv", auth.requireRole(["admin", "guildmaster"]), async function (req, res) {
    try {
      sendCsv(res, "brazug-lives.csv", await analytics.getTwitchHistoryCsv(req.query.days));
    } catch (e) {
      console.error("[ADMIN] twitch history csv:", e.message);
      res.status(500).json({ error: "Não foi possível gerar o relatório de lives." });
    }
  });

  router.post("/change-password", async function (req, res) {
    const { oldPassword, newPassword, confirmPassword } = req.body || {};
    if (newPassword !== confirmPassword) return res.status(400).json({ error: "Senhas não coincidem" });
    try {
      const user = await db.getUserByUsername(req.user.username);
      if (!user || !auth.comparePassword(oldPassword, user.password)) {
        return res.status(401).json({ error: "Senha atual incorreta" });
      }
      await db.updateUserPassword(user.id, auth.hashPassword(newPassword));
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // AVENTURAS
  router.get("/adventures", auth.requireRole(["admin", "guildmaster", "officer", "guildmember"]), async function (req, res) {
    try {
      const isStaff = ["admin", "guildmaster", "officer"].includes(req.user.role);
      const items = await db.listAdventures(false);

      // Se for membro comum, só vê as dele (mesmo não aprovadas) ou as aprovadas de outros
      if (!isStaff) {
          const user = await db.getUserByUsername(req.user.username);
          const filtered = items.filter(a => a.user_id === user.id || a.is_approved);
          return res.json({ adventures: filtered });
      }

      res.json({ adventures: items });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.get("/adventures/:id", auth.requireRole(["admin", "guildmaster", "officer", "guildmember"]), async function (req, res) {
    try {
      const item = await db.getAdventure(req.params.id);
      if (!item) return res.status(404).json({ error: "Aventura não encontrada" });

      const isStaff = ["admin", "guildmaster", "officer"].includes(req.user.role);
      const user = await db.getUserByUsername(req.user.username);

      // Verificação de permissão: staff vê tudo, membro vê a sua ou aprovadas
      if (!isStaff && item.user_id !== user.id && !item.is_approved) {
          return res.status(403).json({ error: "Acesso negado" });
      }

      res.json({ adventure: item });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.post("/adventures", auth.requireRole(["admin", "guildmaster", "officer", "guildmember"]), async function (req, res) {
    try {
      const user = await db.getUserByUsername(req.user.username);
      const isStaff = ["admin", "guildmaster", "officer"].includes(req.user.role);

      // Modo "sombras" foi removido; visibilidade antiga vira pública.
      if (req.body.visibility === 'shadow') {
          req.body.visibility = 'public';
      }

      const item = await db.createAdventure(req.body, user ? user.id : null, isStaff);
      res.status(201).json({ adventure: item });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.post("/adventures/:id/approve", auth.requireRole(["admin", "guildmaster", "officer"]), async function (req, res) {
    try {
      const user = await db.getUserByUsername(req.user.username);
      const item = await db.approveAdventure(req.params.id, user.id);
      res.json({ adventure: item });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.put("/adventures/:id", auth.requireRole(["admin", "guildmaster", "officer", "guildmember"]), async function (req, res) {
    try {
      // Modo "sombras" foi removido; visibilidade antiga vira pública.
      if (req.body.visibility === 'shadow') {
          req.body.visibility = 'public';
      }

      const item = await db.updateAdventure(req.params.id, req.body, req.user);
      if (!item) return res.status(404).json({ error: "Não encontrado ou sem permissão" });
      res.json({ adventure: item });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.delete("/adventures/:id", auth.requireRole(["admin", "guildmaster"]), async function (req, res) {
    try {
      const ok = await db.deleteAdventure(req.params.id, req.user);
      if (!ok) return res.status(404).json({ error: "Não encontrado ou sem permissão" });
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // UPLOAD
  const uploadSingleImage = function (req, res, next) {
    upload.single("image")(req, res, function (err) {
      if (!err) return next();
      if (err.code === "LIMIT_FILE_SIZE") {
        return res.status(400).json({ error: "Imagem muito grande. O limite é 5 MB." });
      }
      return res.status(400).json({ error: err.message || "Falha no upload da imagem." });
    });
  };

  router.post("/upload", auth.requireRole(["admin", "guildmaster", "officer", "guildmember"]), uploadSingleImage, async function (req, res) {
    console.log(`[UPLOAD DEBUG] User:`, req.user);
    if (!req.file) return res.status(400).json({ error: "Arquivo ausente" });

    console.log(`[UPLOAD] Recebido arquivo de ${req.user.username} (${req.user.role})`);

    // Valida pelo conteúdo real, não pela extensão/MIME enviados.
    const detectedFormat = detectImageFormat(req.file.path);
    if (!detectedFormat) {
      try { fs.unlinkSync(req.file.path); } catch (e) {}
      return res.status(400).json({ error: "Arquivo de imagem inválido." });
    }

    // Se o MIME dizia uma coisa e o conteúdo é outra, ajusta a extensão.
    const currentExt = path.extname(req.file.path).toLowerCase();
    const detectedExt = FORMAT_EXTENSIONS[detectedFormat];
    if (currentExt !== detectedExt) {
      const correctedPath = req.file.path.slice(0, -currentExt.length) + detectedExt;
      try {
        fs.renameSync(req.file.path, correctedPath);
        req.file.path = correctedPath;
        req.file.filename = path.basename(correctedPath);
      } catch (e) {
        try { fs.unlinkSync(req.file.path); } catch (err) {}
        return res.status(400).json({ error: "Arquivo de imagem inválido." });
      }
    }

    const relativeUrl = "/uploads/" + path
      .relative(uploadDir, req.file.path)
      .split(path.sep)
      .join("/");

    const tempPath = req.file.path + ".processed" + path.extname(req.file.path);

    try {
      const sharp = require("sharp");

      // Reprocessa a imagem: valida o conteúdo real, remove metadados e
      // elimina payloads embutidos (polyglots) antes de publicar o arquivo.
      await sharp(req.file.path).rotate().toFile(tempPath);

      fs.unlinkSync(req.file.path);
      fs.renameSync(tempPath, req.file.path);

      return res.json({ url: relativeUrl });
    } catch (err) {
      console.error("[Upload] Erro ao reprocessar imagem:", err.stack || err.message);
      try { if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath); } catch (e) {}

      // Fallback: se a assinatura do arquivo é de uma imagem válida, mantém o
      // original. Evita bloquear uploads quando o sharp falha no ambiente.
      if (detectImageFormat(req.file.path)) {
        console.warn("[Upload] Sharp falhou; mantendo imagem original validada por assinatura.");
        return res.json({ url: relativeUrl });
      }

      try { if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); } catch (e) {}
      res.status(400).json({
        error: "Não foi possível processar esta imagem. Envie um JPG, PNG, WEBP ou GIF de até 5 MB."
      });
    }
  });

  // SETTINGS (PROTECTED)
  router.post("/settings/:key", auth.requireRole(["admin", "guildmaster"]), async function (req, res) {
    try {
      await db.setSetting(req.params.key, req.body.value);
      if (["stream_channels", "stream_blacklist"].includes(req.params.key)) {
        twitch.clearCache();
      }
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // USUÁRIOS
  router.get("/users", auth.requireRole(["admin"]), async function (req, res) {
    try {
      res.json({ users: await analytics.listPlayers() });
    } catch (e) {
      console.error("[ADMIN] users:", e.message);
      res.status(500).json({ error: "Não foi possível carregar usuários." });
    }
  });

  router.post("/users", auth.requireRole(["admin"]), async function (req, res) {
    try {
      const { username, email, password, role } = req.body || {};
      const validUsername = auth.validateUsername(username);
      const validEmail = email ? auth.validateEmail(email) : null;
      const passwordError = auth.validatePassword(password);
      if (!validUsername || passwordError || (email && !validEmail)) {
        return res.status(400).json({
          error: passwordError || "Usuário ou e-mail inválido."
        });
      }
      const finalRole = ["guildmember", "officer", "guildmaster", "admin"].includes(role)
        ? role
        : "guildmember";
      const newUser = await db.createUser({
        username: validUsername,
        email: validEmail,
        password: auth.hashPassword(password),
        role: finalRole
      });
      res.status(201).json({ user: newUser });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.put("/users/:id", auth.requireRole(["admin"]), async function (req, res) {
    try {
      const updateData = { ...req.body };
      if (updateData.role && !["guildmember", "officer", "guildmaster", "admin", "banned"].includes(updateData.role)) {
        return res.status(400).json({ error: "Cargo inválido." });
      }
      if (updateData.password) {
        const passwordError = auth.validatePassword(updateData.password);
        if (passwordError) return res.status(400).json({ error: passwordError });
        updateData.password = auth.hashPassword(updateData.password);
      }
      await db.updateUser(req.params.id, updateData);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.delete("/users/:id", auth.requireRole(["admin"]), async function (req, res) {
    try {
      await db.deleteUser(req.params.id);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  return router;
}

module.exports = { createAdminRouter };
