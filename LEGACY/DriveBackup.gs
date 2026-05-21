// ─────────────────────────────────────────────────────────────────
// DriveBackup.gs – Guarda newsletters en Google Drive como HTML
// ─────────────────────────────────────────────────────────────────

function getOrCreateSourceFolder(sourceName) {
  const root    = getOrCreateBackupFolder_();
  const folders = root.getFoldersByName(sourceName);
  return folders.hasNext() ? folders.next() : root.createFolder(sourceName);
}

function getOrCreateArticlesFolder(sourceFolder) {
  const it = sourceFolder.getFoldersByName('_articulos');
  return it.hasNext() ? it.next() : sourceFolder.createFolder('_articulos');
}

function getOrCreateNewspaperFolder() {
  const root = DriveApp.getFolderById(BACKUP_FOLDER_ID);
  const it   = root.getFoldersByName('📰 Periodicos');
  return it.hasNext() ? it.next() : root.createFolder('📰 Periodicos');
}

// Solo devuelve los nombres de las carpetas fuente (rápido)
function getArchiveSources() {
  const root    = getOrCreateBackupFolder_();
  const sources = [];
  const it      = root.getFolders();
  while (it.hasNext()) {
    const f    = it.next();
    const name = f.getName();
    if (/periodico/i.test(name)) continue; // excluir carpeta de periódicos
    sources.push(name);
  }
  return sources.sort();
}

// Devuelve los archivos de UNA carpeta (llamado al expandir)
function getFilesForSource(sourceName) {
  const root = DriveApp.getFolderById(BACKUP_FOLDER_ID);
  const it   = root.getFoldersByName(sourceName);
  if (!it.hasNext()) return [];
  const folder = it.next();
  const files  = [];
  const fit    = folder.getFiles();
  while (fit.hasNext()) {
    const f = fit.next();
    files.push({
      name   : f.getName().replace('.html',''),
      url    : f.getUrl(),
      fileId : f.getId(),
      date   : f.getDateCreated().toISOString(),
    });
  }
  return files.sort((a,b) => b.date.localeCompare(a.date));
}

// Lista todos los periódicos guardados en Drive, agrupados por fecha
function getNewspaperArchive() {
  const folder = getOrCreateNewspaperFolder();
  const files  = [];
  const it     = folder.getFiles();

  while (it.hasNext()) {
    const f    = it.next();
    const name = f.getName().replace('.html', '');
    const parts = name.split('_');
    const date  = parts[0] || '';
    const ed    = parts[1] || '';
    const editionLabel = { Manana: '☀️ Mañana', Mediodia: '🌤️ Mediodía', Noche: '🌙 Noche' }[ed] || ed;

    files.push({
      name        : f.getName(),
      date        : date,
      edition     : ed,
      editionLabel: editionLabel,
      url         : f.getUrl(),
      previewUrl  : f.getUrl().replace('/view', '/preview').replace('?usp=sharing', ''),
      created     : f.getDateCreated().toISOString(),
    });
  }

  // Agrupar por fecha, ordenar desc
  const byDate = {};
  files.sort((a, b) => b.date.localeCompare(a.date)).forEach(f => {
    if (!byDate[f.date]) byDate[f.date] = [];
    byDate[f.date].push(f);
  });

  return byDate;
}

// Guarda el periódico como archivo HTML en Drive y devuelve la URL
function saveNewspaperToFile(edition, htmlContent) {
  try {
    const folder   = getOrCreateNewspaperFolder();
    const dateStr  = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    const labels   = { morning: 'Manana', midday: 'Mediodia', evening: 'Noche' };
    const fileName = dateStr + '_' + (labels[edition] || edition) + '.html';

    // Sobrescribir si ya existe la edición de hoy
    const existing = folder.getFilesByName(fileName);
    if (existing.hasNext()) existing.next().setContent(htmlContent);
    else folder.createFile(fileName, htmlContent, MimeType.HTML);

    const it  = folder.getFilesByName(fileName);
    const url = it.hasNext() ? it.next().getUrl() : '';
    Logger.log('📰 Periódico guardado en Drive: ' + url);
    return url;
  } catch (e) {
    Logger.log('Error guardando periódico: ' + e.message);
    return '';
  }
}

// Guarda el HTML completo de un artículo enlazado en Drive
function saveArticleToFile(article, sourceName) {
  if (!article.full_html || !article.title) return '';
  try {
    const sourceFolder   = getOrCreateSourceFolder(sourceName);
    const articlesFolder = getOrCreateArticlesFolder(sourceFolder);
    const dateStr        = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    const fileName       = dateStr + '_' + sanitizeFileName_(article.title) + '.html';

    // No duplicar si ya existe
    const existing = articlesFolder.getFilesByName(fileName);
    if (existing.hasNext()) return existing.next().getUrl();

    // Inyectar cabecera de metadatos al HTML original
    const archivedHtml = injectArchiveBanner_(article);
    const file = articlesFolder.createFile(fileName, archivedHtml, MimeType.HTML);
    return file.getUrl();
  } catch (e) {
    Logger.log('Error guardando artículo (' + article.url + '): ' + e.message);
    return '';
  }
}

function injectArchiveBanner_(article) {
  const banner = `<div style="background:#1a1a2e;color:#fff;padding:12px 20px;font-family:sans-serif;font-size:13px;border-bottom:3px solid #FF8C42">
  <strong>📦 Archivo NEWS BOT</strong> · Guardado el ${new Date().toLocaleDateString('es-ES')}
  · Fuente original: <a href="${esc_(article.url)}" style="color:#FF8C42">${esc_(article.url)}</a>
  · Título: ${esc_(article.title)}
</div>`;

  // Insertar el banner justo después del <body>
  if (article.full_html.includes('<body')) {
    return article.full_html.replace(/(<body[^>]*>)/i, '$1' + banner);
  }
  return banner + article.full_html;
}

function saveNewsletterToFile(newsletter) {
  try {
    const folder  = getOrCreateSourceFolder(newsletter.source);
    const dateStr = Utilities.formatDate(
      new Date(newsletter.date),
      Session.getScriptTimeZone(),
      'yyyy-MM-dd'
    );
    const fileName = dateStr + '_' + sanitizeFileName_(newsletter.subject) + '.html';

    // Skip if already backed up
    const existing = folder.getFilesByName(fileName);
    if (existing.hasNext()) return existing.next().getUrl();

    const html = buildBackupHtml_(newsletter);
    const file = folder.createFile(fileName, html, MimeType.HTML);
    return file.getUrl();

  } catch (e) {
    Logger.log('Drive backup error (' + newsletter.source + '): ' + e.message);
    return '';
  }
}

// ── HTML template ─────────────────────────────────────────────────

function buildBackupHtml_(nl) {
  const dateStr = new Date(nl.date).toLocaleDateString('es-ES', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });

  const linksHtml = (nl.links && nl.links.length)
    ? '<div class="links"><h3>🔗 Links extraídos</h3>'
      + nl.links.map(u => '<a href="' + esc_(u) + '" target="_blank">' + esc_(u) + '</a>').join('')
      + '</div>'
    : '';

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${esc_(nl.subject)} · ${esc_(nl.source)}</title>
  <style>
    body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:820px;margin:0 auto;padding:24px;background:#f5f5f5;color:#222}
    .header{background:linear-gradient(135deg,#1a1a2e,#16213e);color:#fff;padding:32px;border-radius:14px;margin-bottom:20px}
    .tag{display:inline-block;background:rgba(255,255,255,.15);padding:3px 12px;border-radius:20px;font-size:.78em;margin-bottom:12px}
    .header h1{margin:0 0 12px;font-size:1.4em;line-height:1.3}
    .meta{opacity:.65;font-size:.85em;line-height:1.7}
    .content{background:#fff;padding:32px;border-radius:14px;box-shadow:0 2px 12px rgba(0,0,0,.08)}
    .links{background:#f0f4ff;padding:20px;border-radius:10px;margin-top:24px}
    .links h3{margin:0 0 12px;color:#4a4a8a;font-size:1em}
    .links a{display:block;color:#4a4a8a;margin:4px 0;font-size:.85em;word-break:break-all}
    footer{text-align:center;color:#aaa;margin-top:32px;font-size:.78em}
  </style>
</head>
<body>
  <div class="header">
    <div class="tag">📧 ${esc_(nl.source)}</div>
    <h1>${esc_(nl.subject)}</h1>
    <div class="meta">
      <div>De: ${esc_(nl.sender)}</div>
      <div>Fecha: ${dateStr}</div>
      <div>Etiqueta: ${esc_(nl.label)}</div>
    </div>
  </div>
  <div class="content">
    ${nl.html_body || (nl.plain_body || '').replace(/\n/g, '<br>') || '<p>Sin contenido</p>'}
  </div>
  ${linksHtml}
  <footer>Backup generado por NEWS BOT · ${new Date().toLocaleDateString('es-ES')}</footer>
</body>
</html>`;
}

// ── Reconstruir DB desde archivos existentes en Drive ────────────
// Lee las carpetas de fuentes y crea entradas en la BD sin tocar Gmail.
// Mucho más rápido que el backfill cuando los HTMLs ya están en Drive.
function rebuildDBFromDrive() {
  const startTime = Date.now();
  const MAX_MS    = 5 * 60 * 1000; // 5 min, margen antes del límite de 6 min
  const root      = getOrCreateBackupFolder_();
  const prefix    = getNewsletterPrefix_();
  const folders   = root.getFolders();
  let   count     = 0;
  let   skipped   = 0;
  let   timedOut  = false;

  while (folders.hasNext()) {
    if (Date.now() - startTime > MAX_MS) { timedOut = true; break; }

    const folder = folders.next();
    const source = folder.getName();
    if (/periodico/i.test(source)) continue; // ignorar carpeta de periódicos

    const label = prefix + '/' + source;
    const files = folder.getFiles();

    while (files.hasNext()) {
      if (Date.now() - startTime > MAX_MS) { timedOut = true; break; }

      const file      = files.next();
      const name      = file.getName().replace(/\.html$/i, '');
      const dateMatch = name.match(/^(\d{4}-\d{2}-\d{2})_(.*)/);
      const dateStr   = dateMatch ? dateMatch[1] : '';
      const subject   = dateMatch
        ? dateMatch[2].replace(/_/g, ' ')
        : name;
      const date      = dateStr
        ? new Date(dateStr + 'T12:00:00').toISOString()
        : file.getDateCreated().toISOString();

      // ID sintético para evitar duplicados en futuras ejecuciones
      const gmailId = 'drive_' + file.getId();
      if (isNewsletterProcessed(gmailId)) { skipped++; continue; }

      saveNewsletter({
        gmail_id : gmailId,
        label,
        source,
        subject,
        sender   : '',
        date,
        summary  : '',
        links    : [],
        html_path: file.getUrl(),
        priority : 5,
        image_url: '',
      });
      count++;
    }
    if (timedOut) break;
  }

  Logger.log('rebuildDBFromDrive: ' + count + ' importados, ' + skipped + ' ya existían. Timeout: ' + timedOut);
  return { count, skipped, timedOut };
}

// ── Archive listing ───────────────────────────────────────────────

function listBackupsBySource() {
  const root   = DriveApp.getFolderById(BACKUP_FOLDER_ID);
  const result = {};
  const folders = root.getFolders();
  while (folders.hasNext()) {
    const folder = folders.next();
    const name   = folder.getName();
    const files  = [];
    const it     = folder.getFiles();
    while (it.hasNext()) {
      const f = it.next();
      files.push({ name: f.getName(), url: f.getUrl(), date: f.getDateCreated().toISOString() });
    }
    result[name] = files.sort((a, b) => new Date(b.date) - new Date(a.date));
  }
  return result;
}

// ── Utils ─────────────────────────────────────────────────────────

function sanitizeFileName_(name) {
  return String(name).replace(/[^\w\sáéíóúÁÉÍÓÚñÑüÜ\-]/g, '_').substring(0, 80);
}

function esc_(str) {
  return String(str || '')
    .replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
