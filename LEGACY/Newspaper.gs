// ─────────────────────────────────────────────────────────────────
// Newspaper.gs – Genera el periódico HTML a medida
// ─────────────────────────────────────────────────────────────────

function generateNewspaper(edition) {
  const today       = new Date().toDateString();
  const newsletters = getNewsletters({ date: today });
  const hotTopics   = getHotTopics(today);
  const userTopics  = getTopics();

  const content = generateNewspaperContent(edition, newsletters, hotTopics, userTopics);
  if (!content) { Logger.log('No content from Gemini for ' + edition); return null; }

  const html     = buildNewspaperHtml_(edition, content, newsletters, hotTopics);
  const driveUrl = saveNewspaperToFile(edition, html);
  const id       = saveNewspaper({ edition, date: new Date().toISOString(), html_content: html });
  return { id, html, driveUrl };
}

// ── HTML builder ──────────────────────────────────────────────────

function buildNewspaperHtml_(edition, content, newsletters, hotTopics) {
  const EDITION = {
    morning: { label: 'EDICIÓN MAÑANA',    icon: '☀️', accent: '#FF8C42', bg: 'linear-gradient(135deg,#1a1a2e 0%,#16213e 50%,#0f3460 100%)' },
    midday : { label: 'EDICIÓN MEDIODÍA',  icon: '🌤️', accent: '#4ECDC4', bg: 'linear-gradient(135deg,#1a1a2e 0%,#162e26 50%,#0f4030 100%)' },
    evening: { label: 'EDICIÓN NOCHE',     icon: '🌙', accent: '#9B59B6', bg: 'linear-gradient(135deg,#1a1a2e 0%,#1e162e 50%,#2e1060 100%)' },
  };
  const cfg = EDITION[edition] || EDITION.morning;

  const dateStr = new Date().toLocaleDateString('es-ES', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });

  // Sections
  const sectionsHtml = (content.sections || []).map(s =>
    '<div class="section-card glass">'
    + '<div class="section-source">' + esc_(s.source || '') + '</div>'
    + '<h3 class="section-title">' + esc_(s.title || '') + '</h3>'
    + '<p>' + esc_(s.content || '') + '</p>'
    + (s.url ? '<a href="' + esc_(s.url) + '" target="_blank" class="btn-read">Leer más →</a>' : '')
    + '</div>'
  ).join('');

  // Recommendations
  const recsHtml = (content.recommendations || []).map(r =>
    '<div class="rec-card glass">'
    + '<div class="rec-why">⭐ ' + esc_(r.why || '') + '</div>'
    + '<h4>' + esc_(r.title || '') + '</h4>'
    + '<div class="rec-source">' + esc_(r.source || '') + '</div>'
    + (r.url ? '<a href="' + esc_(r.url) + '" target="_blank" class="btn-read">Abrir →</a>' : '')
    + '</div>'
  ).join('');

  // Hot topics bar
  const hotBarHtml = hotTopics.slice(0, 4).map(ht =>
    '<div class="ht-pill">🔥 <strong>' + esc_(ht.topic) + '</strong>'
    + '<span class="ht-count">' + (ht.sources || []).length + ' fuentes</span></div>'
  ).join('');

  // Sidebar newsletter list
  const nlListHtml = newsletters.slice(0, 10).map(nl =>
    '<div class="nl-item">'
    + '<div class="nl-src">' + esc_(nl.source) + '</div>'
    + '<div class="nl-sub">' + esc_(nl.subject) + '</div>'
    + '</div>'
  ).join('');

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>NEWS BOT · ${cfg.label}</title>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700;900&family=Inter:wght@300;400;600&display=swap" rel="stylesheet">
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Inter',sans-serif;background:${cfg.bg};color:#e0e0e0;min-height:100vh}
.glass{background:rgba(255,255,255,.06);backdrop-filter:blur(20px);border:1px solid rgba(255,255,255,.1);border-radius:16px;padding:24px}

/* Masthead */
.masthead{text-align:center;padding:48px 20px 24px;border-bottom:1px solid rgba(255,255,255,.08)}
.edition-label{color:${cfg.accent};font-size:.72em;letter-spacing:4px;text-transform:uppercase;margin-bottom:8px}
.logo{font-family:'Playfair Display',serif;font-size:3.6em;font-weight:900;background:linear-gradient(135deg,#fff,${cfg.accent});-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text}
.logo-sub{color:rgba(255,255,255,.4);font-size:.8em;letter-spacing:6px;text-transform:uppercase;margin-top:4px}
.date-line{color:rgba(255,255,255,.45);font-size:.85em;margin-top:10px}

/* Hot bar */
.hot-bar{display:flex;gap:12px;padding:14px 24px;overflow-x:auto;background:rgba(255,100,100,.08);border-bottom:1px solid rgba(255,100,100,.15);flex-wrap:wrap}
.ht-pill{display:flex;align-items:center;gap:8px;padding:6px 14px;background:rgba(255,255,255,.05);border-radius:20px;font-size:.83em;white-space:nowrap}
.ht-count{background:rgba(255,100,100,.35);padding:2px 8px;border-radius:10px;font-size:.78em}

/* Headline */
.headline-wrap{padding:48px 32px 32px;max-width:1100px;margin:0 auto}
.headline{font-family:'Playfair Display',serif;font-size:2.8em;line-height:1.2;color:#fff;margin-bottom:18px}
.editorial{font-size:1.05em;line-height:1.75;color:rgba(255,255,255,.72);max-width:680px}

/* Grid */
.grid{display:grid;grid-template-columns:2fr 1fr;gap:24px;padding:0 32px 48px;max-width:1100px;margin:0 auto}
.section-card{margin-bottom:20px}
.section-source{color:${cfg.accent};font-size:.72em;text-transform:uppercase;letter-spacing:2px;font-weight:600;margin-bottom:8px}
.section-title{font-family:'Playfair Display',serif;font-size:1.25em;color:#fff;margin-bottom:12px}
.section-card p{line-height:1.65;color:rgba(255,255,255,.68);font-size:.95em}
.btn-read{display:inline-block;margin-top:12px;color:${cfg.accent};text-decoration:none;font-size:.88em;font-weight:600}

/* Sidebar */
.sidebar-title{font-family:'Playfair Display',serif;font-size:1.05em;color:${cfg.accent};margin-bottom:16px;padding-bottom:8px;border-bottom:1px solid rgba(255,255,255,.08)}
.rec-card{margin-bottom:16px}
.rec-why{color:${cfg.accent};font-size:.78em;margin-bottom:6px}
.rec-card h4{color:#fff;font-size:.93em;margin-bottom:4px}
.rec-source{color:rgba(255,255,255,.38);font-size:.78em}
.nl-item{padding:10px 0;border-bottom:1px solid rgba(255,255,255,.05)}
.nl-src{color:${cfg.accent};font-size:.72em;font-weight:600;text-transform:uppercase;letter-spacing:1px}
.nl-sub{font-size:.83em;color:rgba(255,255,255,.55);margin-top:2px}

/* Footer */
footer{text-align:center;padding:30px;color:rgba(255,255,255,.25);font-size:.78em}

@media(max-width:768px){
  .grid{grid-template-columns:1fr}
  .headline{font-size:1.9em}
  .logo{font-size:2.6em}
  .grid,.headline-wrap{padding-left:16px;padding-right:16px}
}
</style>
</head>
<body>

<div class="masthead">
  <div class="edition-label">${cfg.icon} ${cfg.label}</div>
  <div class="logo">NEWS BOT</div>
  <div class="logo-sub">Tu periódico a medida</div>
  <div class="date-line">${dateStr}</div>
</div>

${hotTopics.length ? '<div class="hot-bar">🔥 <strong style="margin-right:8px">TEMAS DEL DÍA:</strong>' + hotBarHtml + '</div>' : ''}

<div class="headline-wrap">
  <div class="headline">${esc_(content.headline || 'Resumen del día')}</div>
  <div class="editorial">${esc_(content.editorial || '')}</div>
</div>

<div class="grid">
  <div>
    ${sectionsHtml || '<div class="glass"><p>No hay secciones para esta edición.</p></div>'}
  </div>
  <div class="sidebar">
    ${recsHtml ? '<div class="glass" style="margin-bottom:24px"><div class="sidebar-title">⭐ No te pierdas</div>' + recsHtml + '</div>' : ''}
    ${nlListHtml ? '<div class="glass"><div class="sidebar-title">📧 Recibidas hoy (' + newsletters.length + ')</div>' + nlListHtml + '</div>' : ''}
  </div>
</div>

<footer>NEWS BOT · Generado con IA · ${new Date().toLocaleTimeString('es-ES')}</footer>
</body>
</html>`;
}

// ── Envío por email ───────────────────────────────────────────────

function sendNewspaperEmail_(edition, htmlContent) {
  try {
    const userEmail = Session.getActiveUser().getEmail();
    if (!userEmail) return;
    const icons   = { morning: '🌅', midday: '☀️', evening: '🌙' };
    const labels  = { morning: 'Mañana', midday: 'Mediodía', evening: 'Noche' };
    const subject = (icons[edition] || '📰') + ' NEWS BOT · ' + (labels[edition] || edition)
                  + ' · ' + new Date().toLocaleDateString('es-ES', {
                      weekday: 'long', day: 'numeric', month: 'long',
                    });
    GmailApp.sendEmail(userEmail, subject, 'Abre con un cliente que soporte HTML.', {
      htmlBody: htmlContent,
      name    : 'NEWS BOT',
    });
    Logger.log('📧 Periódico enviado a ' + userEmail);
  } catch (e) {
    Logger.log('sendNewspaperEmail_ error: ' + e.message);
  }
}
