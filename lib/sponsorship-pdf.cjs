"use strict";

const PDFDocument = require("pdfkit");

const PAGE_MARGIN = 50;
const CONTENT_WIDTH = 495; // A4 (595pt) - margens
const COLORS = {
  red: "#8f1d2c",
  redSoft: "#f4e4e6",
  gold: "#9a6b00",
  goldSoft: "#fbf3dd",
  dark: "#1f1f1f",
  muted: "#666666",
  line: "#d9d9d9",
  light: "#faf7f2",
  green: "#2e7d32",
  white: "#ffffff"
};

function formatNumber(value, decimals = 0) {
  const number = Number(value);
  if (!Number.isFinite(number)) return decimals ? "0,0" : "0";
  return number.toLocaleString("pt-BR", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

function formatDateTime(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

function periodLabel(days) {
  if (String(days).toLowerCase() === "all") return "Histórico completo";
  return `Últimos ${days} dias`;
}

function createDoc() {
  return new PDFDocument({
    size: "A4",
    margins: { top: PAGE_MARGIN, bottom: 42, left: PAGE_MARGIN, right: PAGE_MARGIN },
    bufferPages: true,
    info: {
      Title: "BRAZUG - Relatório de Patrocínio",
      Author: "BRAZUG",
      Subject: "Comunidade, alcance e presença digital"
    }
  });
}

function buildSponsorshipPdf(report, options = {}) {
  const days = options.days ?? report?.twitchHistory?.days ?? 30;
  const label = periodLabel(days);
  const doc = createDoc();
  const chunks = [];
  const finished = new Promise((resolve, reject) => {
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const community = report.community || {};
  const site = report.site || {};
  const discord = report.discord || {};
  const twitch = report.twitch || {};
  const history = report.twitchHistory || {};
  const totals = history.totals || {};
  const levels = community.byLevel || [];
  const guilds = community.guilds || [];
  const daily = history.daily || [];
  const hourly = history.byHour || [];
  const streamers = history.streamers || [];

  const contentBottom = () => doc.page.height - 62;

  function ensureSpace(needed) {
    if (doc.y + needed > contentBottom()) {
      doc.addPage();
    }
  }

  function sectionTitle(title, subtitle) {
    ensureSpace(52);
    doc.fillColor(COLORS.red).font("Helvetica-Bold").fontSize(16).text(title, PAGE_MARGIN, doc.y);
    if (subtitle) {
      doc.moveDown(0.2);
      doc.fillColor(COLORS.muted).font("Helvetica").fontSize(9).text(subtitle);
    }
    doc.moveDown(0.6);
  }

  function paragraph(text, opts = {}) {
    ensureSpace(24);
    doc.fillColor(opts.color || COLORS.dark).font(opts.bold ? "Helvetica-Bold" : "Helvetica")
      .fontSize(opts.size || 10)
      .text(text, PAGE_MARGIN, doc.y, {
        width: CONTENT_WIDTH,
        align: opts.align || "left",
        lineGap: 2
      });
    doc.moveDown(opts.after ?? 0.6);
  }

  function cardRow(cards, cardHeight = 60) {
    ensureSpace(cardHeight + 14);
    const gap = 8;
    const cardWidth = (CONTENT_WIDTH - gap * (cards.length - 1)) / cards.length;
    const top = doc.y;
    cards.forEach((card, index) => {
      const x = PAGE_MARGIN + index * (cardWidth + gap);
      doc.rect(x, top, cardWidth, cardHeight).fill(COLORS.light);
      doc.fillColor(COLORS.muted).font("Helvetica").fontSize(7).text(card.label, x + 9, top + 8, {
        width: cardWidth - 18,
        lineBreak: false,
        ellipsis: true
      });
      doc.fillColor(card.color || COLORS.dark).font("Helvetica-Bold").fontSize(17)
        .text(card.value, x + 9, top + 23, { width: cardWidth - 18, lineBreak: false });
      if (card.sub) {
        doc.fillColor(COLORS.muted).font("Helvetica").fontSize(7).text(card.sub, x + 9, top + 45, {
          width: cardWidth - 18,
          lineBreak: false,
          ellipsis: true
        });
      }
    });
    doc.y = top + cardHeight + 14;
  }

  function drawTable(headers, rows, widths, options = {}) {
    const rowHeight = options.rowHeight || 21;
    const headerHeight = 22;

    function drawHeader() {
      const y = doc.y;
      doc.rect(PAGE_MARGIN, y, CONTENT_WIDTH, headerHeight).fill(COLORS.red);
      let x = PAGE_MARGIN;
      headers.forEach((header, index) => {
        doc.fillColor(COLORS.white).font("Helvetica-Bold").fontSize(8).text(header, x + 5, y + 7, {
          width: widths[index] - 10,
          lineBreak: false,
          ellipsis: true
        });
        x += widths[index];
      });
      doc.y = y + headerHeight;
    }

    ensureSpace(headerHeight + rowHeight * Math.min(rows.length, 3) + 10);
    drawHeader();

    rows.forEach((row, rowIndex) => {
      if (doc.y + rowHeight > contentBottom()) {
        doc.addPage();
        drawHeader();
      }
      const y = doc.y;
      if (rowIndex % 2 === 0) {
        doc.rect(PAGE_MARGIN, y, CONTENT_WIDTH, rowHeight).fill(COLORS.light);
      }
      let x = PAGE_MARGIN;
      row.forEach((cell, index) => {
        const align = index === 0 ? "left" : "right";
        doc.fillColor(index === 0 ? COLORS.dark : COLORS.muted)
          .font(index === 0 ? "Helvetica-Bold" : "Helvetica")
          .fontSize(8)
          .text(String(cell ?? ""), x + 5, y + 6, {
            width: widths[index] - 10,
            align,
            lineBreak: false,
            ellipsis: true
          });
        x += widths[index];
      });
      doc.y = y + rowHeight;
    });

    doc.y += 8;
  }

  function drawBarChart({ x, y, width, height, labels, values, color, everyLabel = 1, showValues = true }) {
    const chartTop = y;
    const chartBottom = y + height - 24;
    const max = Math.max(1, ...values.map((value) => Number(value) || 0));
    const gap = width / Math.max(1, values.length);
    const barWidth = Math.min(42, gap * 0.58);

    doc.strokeColor(COLORS.line).lineWidth(1);
    doc.moveTo(x, chartTop).lineTo(x, chartBottom).lineTo(x + width, chartBottom).stroke();

    values.forEach((raw, index) => {
      const value = Number(raw) || 0;
      const barHeight = (value / max) * (height - 36);
      const bx = x + gap * index + (gap - barWidth) / 2;
      doc.rect(bx, chartBottom - barHeight, barWidth, barHeight).fill(color);
      if (showValues && values.length <= 14) {
        doc.fillColor(COLORS.dark).font("Helvetica-Bold").fontSize(7)
          .text(formatNumber(value), bx - 8, chartBottom - barHeight - 11, {
            width: barWidth + 16,
            align: "center",
            lineBreak: false
          });
      }
      if (index % everyLabel === 0) {
        doc.fillColor(COLORS.muted).font("Helvetica").fontSize(7)
          .text(labels[index], x + gap * index, chartBottom + 6, {
            width: gap,
            align: "center",
            lineBreak: false,
            ellipsis: true
          });
      }
    });
  }

  function drawLineChart({ x, y, width, height, labels, series }) {
    const chartTop = y;
    const chartBottom = y + height - 26;
    const max = Math.max(1, ...series.flatMap((item) => item.values.map((value) => Number(value) || 0)));
    const left = x + 28;
    const chartWidth = width - 36;

    doc.strokeColor(COLORS.line).lineWidth(1);
    for (let step = 0; step <= 2; step += 1) {
      const gy = chartBottom - (step / 2) * (chartBottom - chartTop);
      doc.moveTo(left, gy).lineTo(left + chartWidth, gy).stroke();
      doc.fillColor(COLORS.muted).font("Helvetica").fontSize(7)
        .text(formatNumber(Math.round((max * step) / 2)), x, gy - 4, {
          width: 24,
          align: "right",
          lineBreak: false
        });
    }

    const count = Math.max(1, labels.length);
    const pointGap = count > 1 ? chartWidth / (count - 1) : 0;

    series.forEach((item) => {
      doc.strokeColor(item.color).lineWidth(2);
      item.values.forEach((raw, index) => {
        const value = Number(raw) || 0;
        const px = count > 1 ? left + pointGap * index : left + chartWidth / 2;
        const py = chartBottom - (value / max) * (chartBottom - chartTop);
        if (index === 0) doc.moveTo(px, py);
        else doc.lineTo(px, py);
      });
      doc.stroke();

      item.values.forEach((raw, index) => {
        const value = Number(raw) || 0;
        const px = count > 1 ? left + pointGap * index : left + chartWidth / 2;
        const py = chartBottom - (value / max) * (chartBottom - chartTop);
        doc.circle(px, py, 2.2).fill(item.color);
      });
    });

    const everyLabel = Math.max(1, Math.ceil(count / 8));
    labels.forEach((label, index) => {
      if (index % everyLabel !== 0 && index !== labels.length - 1) return;
      const px = count > 1 ? left + pointGap * index : left + chartWidth / 2;
      doc.fillColor(COLORS.muted).font("Helvetica").fontSize(7)
        .text(label, px - 20, chartBottom + 7, {
          width: 40,
          align: "center",
          lineBreak: false,
          ellipsis: true
        });
    });

    let legendX = left;
    series.forEach((item) => {
      doc.rect(legendX, y - 12, 9, 3).fill(item.color);
      doc.fillColor(COLORS.muted).font("Helvetica").fontSize(7)
        .text(item.label, legendX + 13, y - 15, { lineBreak: false });
      legendX += 80;
    });
  }

  function bulletList(items) {
    items.forEach((item) => {
      ensureSpace(20);
      const y = doc.y;
      doc.fillColor(COLORS.red).font("Helvetica-Bold").fontSize(9).text("•", PAGE_MARGIN, y, {
        lineBreak: false
      });
      doc.fillColor(COLORS.dark).font("Helvetica").fontSize(8.5)
        .text(item, PAGE_MARGIN + 12, y, { width: CONTENT_WIDTH - 12, lineGap: 1 });
      doc.moveDown(0.2);
    });
  }

  // ── Capa ────────────────────────────────────────────────────────────────
  doc.rect(0, 0, doc.page.width, 10).fill(COLORS.red);
  doc.y = 70;
  doc.fillColor(COLORS.red).font("Helvetica-Bold").fontSize(13).text("BRAZUG", PAGE_MARGIN, doc.y);
  doc.moveDown(0.2);
  doc.fillColor(COLORS.dark).font("Helvetica-Bold").fontSize(27).text("Relatório de Patrocínio");
  doc.moveDown(0.2);
  doc.fillColor(COLORS.muted).font("Helvetica").fontSize(11)
    .text(`Comunidade, alcance e presença digital — ${label}`);
  doc.moveDown(0.2);
  doc.fillColor(COLORS.muted).fontSize(9)
    .text(`Gerado em ${formatDateTime(report.generatedAt)} • fuso America/Sao_Paulo`);
  doc.moveDown(1);

  doc.rect(PAGE_MARGIN, doc.y, CONTENT_WIDTH, 44).fill(COLORS.goldSoft);
  doc.fillColor(COLORS.gold).font("Helvetica-Bold").fontSize(9)
    .text("LEIA COM ATENÇÃO", PAGE_MARGIN + 12, doc.y + 9);
  doc.fillColor(COLORS.dark).font("Helvetica").fontSize(8)
    .text(
      "Os dados do roster e do site são um retrato atual. As métricas de lives e audiência respeitam o período selecionado.",
      PAGE_MARGIN + 12,
      doc.y + 23,
      { width: CONTENT_WIDTH - 24, lineGap: 1.5 }
    );
  doc.y += 58;

  cardRow(
    [
      { label: "Personagens nas guildas", value: formatNumber(community.totalCharacters), sub: `${formatNumber(guilds.length)} divisões` },
      { label: "Nomes únicos", value: formatNumber(community.uniqueNames), sub: community.duplicateCharacters ? `${formatNumber(community.duplicateCharacters)} personagens além dos únicos` : "todos os nomes são únicos" },
      { label: "Nível 60", value: formatNumber(community.level60), sub: `média ${formatNumber(community.avgLevel, 1)}` }
    ],
    62
  );
  cardRow(
    [
      { label: "Níveis 21–50", value: `${formatNumber(community.midLevel?.count)}`, sub: `${formatNumber(community.midLevel?.percent, 1)}% da base` },
      { label: "Níveis 51–60", value: `${formatNumber(community.highLevel?.count)}`, sub: `${formatNumber(community.highLevel?.percent, 1)}% da base` },
      { label: "Online no Discord", value: discord.available ? formatNumber(discord.online) : "—", sub: discord.available ? "agora" : "indisponível" }
    ],
    62
  );

  const periodPhrase = String(days).toLowerCase() === "all"
    ? "No histórico completo"
    : `Nos últimos ${days} dias`;
  doc.fillColor(COLORS.red).font("Helvetica-Bold").fontSize(11).text("Resumo executivo", PAGE_MARGIN, doc.y);
  doc.moveDown(0.3);
  paragraph(
    `A comunidade reúne ${formatNumber(community.totalCharacters)} personagens em ${formatNumber(guilds.length)} divisões. ` +
      `${formatNumber(community.midLevel?.count)} (${formatNumber(community.midLevel?.percent, 1)}%) estão entre os níveis 21 e 50, ` +
      `e ${formatNumber(community.highLevel?.count)} (${formatNumber(community.highLevel?.percent, 1)}%) entre 51 e 60.`,
    { size: 10, after: 0.8 }
  );
  paragraph(
    `${periodPhrase}, as lives registraram ${formatNumber(totals.captures)} capturas, ` +
      `pico de ${formatNumber(totals.peakViewers)} espectadores simultâneos e média de ${formatNumber(totals.avgViewers, 1)} por captura.`,
    { size: 10, color: COLORS.muted, after: 0.4 }
  );

  doc.fillColor(COLORS.red).font("Helvetica-Bold").fontSize(11).text("Conteúdo", PAGE_MARGIN, doc.y);
  doc.moveDown(0.3);
  [
    "Retenção e progressão da comunidade",
    "Escala da comunidade",
    "Funil da comunidade",
    "Audiência das lives",
    "Streamers no período",
    "Presença digital e site",
    "Dados pendentes"
  ].forEach((item, index) => {
    doc.fillColor(COLORS.dark).font("Helvetica").fontSize(9)
      .text(`${index + 1}. ${item}`, PAGE_MARGIN, doc.y, { width: CONTENT_WIDTH });
    doc.moveDown(0.15);
  });
  doc.moveDown(0.4);

  // ── Retenção e progressão ────────────────────────────────────────────────
  doc.addPage();
  doc.y = PAGE_MARGIN;
  sectionTitle("1. Retenção e progressão da comunidade", "Personagens por faixa de nível — retrato atual do roster");

  ensureSpace(190);
  let chartY = doc.y;
  drawBarChart({
    x: PAGE_MARGIN,
    y: chartY,
    width: CONTENT_WIDTH,
    height: 160,
    labels: levels.map((row) => row.bracket),
    values: levels.map((row) => row.count),
    color: COLORS.gold
  });
  doc.y = chartY + 185;

  drawTable(
    ["Faixa", "Personagens", "Participação"],
    levels.map((row) => [
      row.bracket,
      formatNumber(row.count),
      `${formatNumber(community.totalCharacters ? (row.count / community.totalCharacters) * 100 : 0, 1)}%`
    ]),
    [250, 120, 125]
  );

  paragraph(
    `Destaque: ${formatNumber(community.midLevel?.count)} personagens (${formatNumber(community.midLevel?.percent, 1)}%) estão nos níveis 21–50, ` +
      `faixa que exige dezenas de horas de dedicação. Outros ${formatNumber(community.highLevel?.count)} (${formatNumber(community.highLevel?.percent, 1)}%) já estão entre 51–60.`,
    { size: 9.5, color: COLORS.dark, after: 1 }
  );

  sectionTitle("2. Escala da comunidade", "Personagens por divisão");
  ensureSpace(155);
  chartY = doc.y;
  drawBarChart({
    x: PAGE_MARGIN,
    y: chartY,
    width: CONTENT_WIDTH,
    height: 130,
    labels: guilds.map((guild) => guild.name || guild.slug),
    values: guilds.map((guild) => guild.characters),
    color: COLORS.red
  });
  doc.y = chartY + 155;

  drawTable(
    ["Divisão", "Personagens", "Nomes únicos", "Nível médio"],
    guilds.map((guild) => [
      guild.name || guild.slug,
      formatNumber(guild.characters),
      formatNumber(guild.uniqueNames),
      formatNumber(guild.avgLevel, 1)
    ]),
    [210, 95, 95, 95]
  );

  // ── Funil ────────────────────────────────────────────────────────────────
  sectionTitle("3. Funil da comunidade", "Personagens -> nomes únicos -> ativos");
  const funnelTop = doc.y;
  const funnelRows = [
    { label: "Personagens registrados", value: formatNumber(community.totalCharacters), width: 1, note: "Battle.net" },
    {
      label: "Nomes únicos",
      value: formatNumber(community.uniqueNames),
      width: community.totalCharacters ? community.uniqueNames / community.totalCharacters : 0,
      note: community.totalCharacters
        ? `${formatNumber((community.uniqueNames / community.totalCharacters) * 100, 1)}% do total`
        : "0%"
    },
    { label: "Ativos nos últimos 30 dias", value: "a medir", width: 0.2, note: "Discord / jogo" }
  ];

  funnelRows.forEach((row, index) => {
    const y = funnelTop + index * 42;
    const width = Math.max(80, CONTENT_WIDTH * row.width);
    doc.rect(PAGE_MARGIN, y, width, 34).fill(index === 2 ? COLORS.light : COLORS.redSoft);
    doc.strokeColor(COLORS.line).lineWidth(0.5).rect(PAGE_MARGIN, y, CONTENT_WIDTH, 34).stroke();
    doc.fillColor(COLORS.dark).font("Helvetica").fontSize(9).text(row.label, PAGE_MARGIN + 10, y + 7);
    doc.fillColor(index === 2 ? COLORS.muted : COLORS.red).font("Helvetica-Bold").fontSize(12)
      .text(String(row.value), PAGE_MARGIN + CONTENT_WIDTH - 120, y + 7, { width: 110, align: "right" });
    doc.fillColor(COLORS.muted).font("Helvetica").fontSize(7).text(row.note, PAGE_MARGIN + 10, y + 22);
  });
  doc.y = funnelTop + funnelRows.length * 42;
  paragraph(
    "Nomes únicos não equivalem a pessoas únicas: uma mesma pessoa pode ter personagens com nomes diferentes. " +
      "A etapa de ativos depende de integração com Discord/jogo e ainda não é coletada.",
    { size: 8, color: COLORS.muted, after: 0.4 }
  );

  // ── Audiência das lives ──────────────────────────────────────────────────
  doc.addPage();
  doc.y = PAGE_MARGIN;
  sectionTitle(`4. Audiência das lives — ${label}`, "Pico e média de espectadores simultâneos");
  cardRow(
    [
      { label: "Streamers únicos", value: formatNumber(totals.streamers), sub: "no período" },
      { label: "Capturas", value: formatNumber(totals.captures), sub: `${formatNumber(history.intervalMinutes || 10)} min por amostra` },
      { label: "Pico simultâneo", value: formatNumber(totals.peakViewers), sub: "espectadores" }
    ],
    58
  );
  cardRow(
    [
      { label: "Média por captura", value: formatNumber(totals.avgViewers, 1), sub: "espectadores" },
      { label: "Horas de live", value: formatNumber(totals.hoursLive, 1), sub: "estimadas pelas amostras" },
      { label: "Horas de audiência", value: formatNumber(totals.viewerHours, 1), sub: "espectador x hora" }
    ],
    58
  );

  if (daily.length) {
    ensureSpace(190);
    chartY = doc.y;
    drawLineChart({
      x: PAGE_MARGIN,
      y: chartY,
      width: CONTENT_WIDTH,
      height: 155,
      labels: daily.map((day) => {
        const date = new Date(`${day.day}T12:00:00`);
        return Number.isNaN(date.getTime())
          ? day.day
          : date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
      }),
      series: [
        { label: "Pico", color: COLORS.gold, values: daily.map((day) => day.peakViewers) },
        { label: "Média", color: COLORS.red, values: daily.map((day) => day.avgViewers) }
      ]
    });
    doc.y = chartY + 178;
  } else {
    paragraph("Ainda não há histórico de lives no período. O coletor registra amostras a cada 10 minutos.", {
      size: 9,
      color: COLORS.muted
    });
  }

  if (hourly.length) {
    sectionTitle("Horário nobre", "Média de espectadores por hora — fuso America/Sao_Paulo");
    ensureSpace(165);
    chartY = doc.y;
    drawBarChart({
      x: PAGE_MARGIN,
      y: chartY,
      width: CONTENT_WIDTH,
      height: 140,
      labels: hourly.map((row) => `${row.hour}h`),
      values: hourly.map((row) => row.avgViewers),
      color: COLORS.red,
      everyLabel: Math.max(1, Math.ceil(hourly.length / 10)),
      showValues: hourly.length <= 12
    });
    doc.y = chartY + 162;
  }

  sectionTitle("5. Streamers no período", "Ordenados por pico de espectadores");
  if (streamers.length) {
    drawTable(
      ["Streamer", "Amostras", "Pico", "Média", "Horas", "Último registro"],
      streamers.slice(0, 12).map((streamer) => [
        streamer.name || streamer.login,
        formatNumber(streamer.samples),
        formatNumber(streamer.peakViewers),
        formatNumber(streamer.avgViewers, 1),
        formatNumber(streamer.hoursLive, 1),
        formatDateTime(streamer.lastSeen)
      ]),
      [155, 55, 50, 55, 50, 130]
    );
  } else {
    paragraph("Nenhum streamer registrado no período.", { size: 9, color: COLORS.muted });
  }

  // ── Presença digital e site ──────────────────────────────────────────────
  sectionTitle("6. Presença digital e site", "Discord, Twitch e base cadastrada no site");
  drawTable(
    ["Métrica", "Valor", "Fonte"],
    [
      ["Online no Discord (agora)", discord.available ? formatNumber(discord.online) : "indisponível", "Discord"],
      ["Lives ao vivo (agora)", twitch.available ? formatNumber(twitch.liveStreams) : "indisponível", "Twitch"],
      ["Espectadores agora", twitch.available ? formatNumber(twitch.totalViewers) : "indisponível", "Twitch"],
      ["Usuários cadastrados no site", site.available ? formatNumber(site.totalUsers) : "indisponível", "Site"],
      ["Contas verificadas", site.available ? formatNumber(site.verifiedUsers) : "indisponível", "Site"],
      ["Novos usuários em 30 dias", site.available ? formatNumber(site.newUsers30d) : "indisponível", "Site"],
      ["Personagens cadastrados no site", site.available ? formatNumber(site.totalCharacters) : "indisponível", "Site"],
      ["Inscrições CORE", site.available ? formatNumber(site.totalCoreApplications) : "indisponível", "Site"],
      ["Aventuras publicadas", site.available ? formatNumber(site.totalAdventures) : "indisponível", "Site"]
    ],
    [300, 100, 95]
  );

  sectionTitle("7. Dados pendentes", "O que ainda precisa ser integrado para uma proposta completa");
  bulletList(report.limitations || []);

  doc.moveDown(0.4);
  doc.fillColor(COLORS.muted).font("Helvetica").fontSize(7).text(
    "Fontes: roster das guildas via Battle.net API, histórico de lives via Twitch, widget público do Discord e banco de dados do site BRAZUG.",
    PAGE_MARGIN,
    doc.y,
    { width: CONTENT_WIDTH, lineGap: 1 }
  );
  doc.moveDown(0.2);

  // ── Rodapé / numeração ───────────────────────────────────────────────────
  const range = doc.bufferedPageRange();
  const totalPages = range.count;
  for (let index = 0; index < totalPages; index += 1) {
    doc.switchToPage(range.start + index);
    const oldBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.fillColor(COLORS.muted).font("Helvetica").fontSize(7).text(
      `BRAZUG • Relatório de Patrocínio • ${label} • página ${index + 1} de ${totalPages}`,
      PAGE_MARGIN,
      doc.page.height - 28,
      { width: CONTENT_WIDTH, align: "center", lineBreak: false }
    );
    doc.page.margins.bottom = oldBottom;
  }

  doc.end();
  return finished;
}

module.exports = { buildSponsorshipPdf, periodLabel };
