// ─────────────────────────────────────────────────────────────────
// DataStore.gs – Persistencia en Google Sheets (base de datos)
// ─────────────────────────────────────────────────────────────────

const SHEETS = {
  NEWSLETTERS : 'Newsletters',
  ARTICLES    : 'Articles',
  TOPICS      : 'Topics',
  HOT_TOPICS  : 'HotTopics',
  NEWSPAPER   : 'Newspaper',
  SETTINGS    : 'Settings',
};

// ── Spreadsheet ──────────────────────────────────────────────────

function getOrCreateSpreadsheet_() {
  const props = PropertiesService.getScriptProperties();
  const ssId  = props.getProperty('DB_SPREADSHEET_ID');

  if (ssId) {
    try { return SpreadsheetApp.openById(ssId); } catch (e) {}
  }

  const ss     = SpreadsheetApp.create('NEWSY – Base de datos');
  const fileId = ss.getId();
  const file   = DriveApp.getFileById(fileId);

  // Mover a la carpeta de backup. Si no está configurada, crearla automáticamente.
  const folder = getOrCreateBackupFolder_();
  file.moveTo(folder);

  props.setProperty('DB_SPREADSHEET_ID', fileId);
  initializeSheets_(ss);
  return ss;
}

function getOrCreateBackupFolder_() {
  const props    = PropertiesService.getScriptProperties();
  let   folderId = props.getProperty('BACKUP_FOLDER_ID') || BACKUP_FOLDER_ID;

  if (folderId) {
    try { return DriveApp.getFolderById(folderId); } catch(e) {}
  }

  // Crear carpeta nueva en la raíz del Drive del usuario
  const folder = DriveApp.createFolder('NEWSY Backup');
  folderId     = folder.getId();
  props.setProperty('BACKUP_FOLDER_ID', folderId);
  Logger.log('📁 Carpeta NEWSY Backup creada: ' + folderId);
  return folder;
}

function initializeSheets_(ss) {
  const configs = [
    { name: SHEETS.NEWSLETTERS, headers: ['id','label','source','subject','sender','date','summary','links','html_path','priority','processed','gmail_id','image_url'] },
    { name: SHEETS.ARTICLES,    headers: ['id','newsletter_id','url','title','content_summary','image_url','date','topics'] },
    { name: SHEETS.TOPICS,      headers: ['id','name','active','priority','color'] },
    { name: SHEETS.HOT_TOPICS,  headers: ['id','topic','sources','comparison_html','date','count'] },
    { name: SHEETS.NEWSPAPER,   headers: ['id','edition','date','html_content','created_at'] },
    { name: SHEETS.SETTINGS,    headers: ['key','value'] },
  ];

  const defaultSheet = ss.getSheets()[0];

  configs.forEach(cfg => {
    let sheet = ss.getSheetByName(cfg.name);
    if (!sheet) sheet = ss.insertSheet(cfg.name);
    const headerRange = sheet.getRange(1, 1, 1, cfg.headers.length);
    headerRange.setValues([cfg.headers])
      .setBackground('#1a1a2e')
      .setFontColor('#ffffff')
      .setFontWeight('bold');
    sheet.setFrozenRows(1);
  });

  try { ss.deleteSheet(defaultSheet); } catch (e) {}

  // Default topics
  const topicsSheet = ss.getSheetByName(SHEETS.TOPICS);
  const defaults = [
    [uid_(), 'Inteligencia Artificial', true, 1, '#FF6B6B'],
    [uid_(), 'Marketing',               true, 2, '#4ECDC4'],
    [uid_(), 'Tecnología',              true, 3, '#45B7D1'],
    [uid_(), 'Negocios',                true, 4, '#FFA07A'],
    [uid_(), 'Ciencia',                 true, 5, '#98D8C8'],
    [uid_(), 'Diseño',                  true, 6, '#DDA0DD'],
    [uid_(), 'Educación',               true, 7, '#F0E68C'],
    [uid_(), 'SEO',                     true, 8, '#87CEEB'],
  ];
  topicsSheet.getRange(2, 1, defaults.length, 5).setValues(defaults);
}

function getSpreadsheet() { return getOrCreateSpreadsheet_(); }
function getSheet(name)   { return getSpreadsheet().getSheetByName(name); }
function uid_()           { return Utilities.getUuid(); }

// ── Newsletters ──────────────────────────────────────────────────

function saveNewsletter(data) {
  const sheet = getSheet(SHEETS.NEWSLETTERS);
  const id = uid_();
  sheet.appendRow([
    id, data.label, data.source, data.subject, data.sender,
    data.date, data.summary || '', JSON.stringify(data.links || []),
    data.html_path || '', data.priority || 5, false, data.gmail_id || '',
    data.image_url || '',
  ]);
  return id;
}

function getNewsletters(filters = {}) {
  const sheet = getSheet(SHEETS.NEWSLETTERS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const [headers, ...rows] = sheet.getDataRange().getValues();
  return rows.map(row => {
    const o = {};
    headers.forEach((h, i) => o[h] = row[i]);
    try { o.links = JSON.parse(o.links); } catch (e) { o.links = []; }
    return o;
  }).filter(nl => {
    if (filters.date && new Date(nl.date).toDateString() !== new Date(filters.date).toDateString()) return false;
    if (filters.source && nl.source !== filters.source) return false;
    return true;
  });
}

function isNewsletterProcessed(gmailId) {
  const sheet = getSheet(SHEETS.NEWSLETTERS);
  if (!sheet || sheet.getLastRow() < 2) return false;
  return sheet.getDataRange().getValues().slice(1).some(r => r[11] === gmailId);
}

// ── Articles ─────────────────────────────────────────────────────

function saveArticle(data) {
  getSheet(SHEETS.ARTICLES).appendRow([
    uid_(), data.newsletter_id, data.url, data.title || '',
    data.content_summary || '', data.image_url || '',
    data.date || new Date().toISOString(), JSON.stringify(data.topics || []),
  ]);
}

// ── Topics ───────────────────────────────────────────────────────

function getTopics() {
  const sheet = getSheet(SHEETS.TOPICS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const [headers, ...rows] = sheet.getDataRange().getValues();
  return rows.map(row => { const o = {}; headers.forEach((h, i) => o[h] = row[i]); return o; });
}

function updateTopics(topics) {
  const sheet = getSheet(SHEETS.TOPICS);
  const last = sheet.getLastRow();
  if (last > 1) sheet.getRange(2, 1, last - 1, sheet.getLastColumn()).clearContent();
  if (topics.length > 0) {
    sheet.getRange(2, 1, topics.length, 5).setValues(
      topics.map(t => [t.id || uid_(), t.name, t.active, t.priority, t.color || '#87CEEB'])
    );
  }
}

// ── Hot Topics ───────────────────────────────────────────────────

function saveHotTopic(data) {
  const id = uid_();
  getSheet(SHEETS.HOT_TOPICS).appendRow([
    id, data.topic, JSON.stringify(data.sources || []),
    data.comparison_html || '', data.date || new Date().toISOString(), data.count || 0,
  ]);
  return id;
}

function getHotTopics(date) {
  const sheet = getSheet(SHEETS.HOT_TOPICS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const [headers, ...rows] = sheet.getDataRange().getValues();
  return rows.map(row => {
    const o = {};
    headers.forEach((h, i) => o[h] = row[i]);
    try { o.sources = JSON.parse(o.sources); } catch (e) { o.sources = []; }
    return o;
  }).filter(ht => {
    if (!date) return true;
    return new Date(ht.date).toDateString() === new Date(date).toDateString();
  });
}

// ── Newspaper ────────────────────────────────────────────────────

function saveNewspaper(data) {
  const id = uid_();
  getSheet(SHEETS.NEWSPAPER).appendRow([
    id, data.edition, data.date, data.html_content, new Date().toISOString(),
  ]);
  return id;
}

function getLatestNewspaper(edition) {
  const sheet = getSheet(SHEETS.NEWSPAPER);
  if (!sheet || sheet.getLastRow() < 2) return null;
  const [headers, ...rows] = sheet.getDataRange().getValues();
  const today = new Date().toDateString();
  const matches = rows
    .map(r => { const o = {}; headers.forEach((h, i) => o[h] = r[i]); return o; })
    .filter(r => new Date(r.date).toDateString() === today && (!edition || r.edition === edition));
  return matches.length ? matches[matches.length - 1] : null;
}

// ── Subscription stats ────────────────────────────────────────────

function getSubscriptionStats() {
  const sheet = getSheet(SHEETS.NEWSLETTERS);
  const stats = {};

  // Inicializar todas las fuentes aunque no tengan emails en la DB aún
  const nlPrefix_ = getNewsletterPrefix_();
  getAllNewsletterLabels_().forEach(label => {
    const source = label
      .replace(nlPrefix_ + '/', '')
      .replace(nlPrefix_, 'General') || 'General';
    stats[source] = { source, label, count: 0, firstDate: null, lastDate: null };
  });

  if (sheet.getLastRow() < 2) return Object.values(stats);

  const [headers, ...rows] = sheet.getDataRange().getValues();
  rows.forEach(row => {
    const o = {};
    headers.forEach((h, i) => o[h] = row[i]);
    if (!o.source || !stats[o.source]) return;
    const s = stats[o.source];
    s.count++;
    const d = o.date ? new Date(o.date).toISOString() : null;
    if (d) {
      if (!s.firstDate || d < s.firstDate) s.firstDate = d;
      if (!s.lastDate  || d > s.lastDate)  s.lastDate  = d;
    }
  });

  return Object.values(stats).sort((a, b) => {
    // Activas primero, luego por nombre
    if (a.lastDate && !b.lastDate) return -1;
    if (!a.lastDate && b.lastDate) return 1;
    return a.source.localeCompare(b.source);
  });
}

// ── Search ───────────────────────────────────────────────────────

function searchNewsletters(params) {
  const sheet = getSheet(SHEETS.NEWSLETTERS);
  if (sheet.getLastRow() < 2) return [];
  const [headers, ...rows] = sheet.getDataRange().getValues();

  const query     = (params.query || '').toLowerCase().trim();
  const source    = (params.source || '').toLowerCase();
  const dateFrom  = params.dateFrom ? new Date(params.dateFrom) : null;
  const dateTo    = params.dateTo   ? new Date(params.dateTo + 'T23:59:59') : null;

  return rows.map(row => {
    const o = {};
    headers.forEach((h, i) => o[h] = row[i]);
    try { o.links = JSON.parse(o.links); } catch(e) { o.links = []; }
    return o;
  }).filter(nl => {
    if (!nl.subject && !nl.source) return false;
    if (query  && !((nl.subject||'').toLowerCase().includes(query) ||
                    (nl.summary||'').toLowerCase().includes(query) ||
                    (nl.source ||'').toLowerCase().includes(query))) return false;
    if (source && !(nl.source||'').toLowerCase().includes(source)) return false;
    const d = new Date(nl.date);
    if (dateFrom && d < dateFrom) return false;
    if (dateTo   && d > dateTo)   return false;
    return true;
  }).slice(0, 50); // máx 50 resultados
}

// ── Settings ─────────────────────────────────────────────────────

function getSetting(key, fallback = '') {
  const data = getSheet(SHEETS.SETTINGS).getDataRange().getValues();
  const row  = data.find(r => r[0] === key);
  return row ? row[1] : fallback;
}

function setSetting(key, value) {
  const sheet = getSheet(SHEETS.SETTINGS);
  const data  = sheet.getDataRange().getValues();
  const idx   = data.findIndex(r => r[0] === key);
  if (idx > 0) sheet.getRange(idx + 1, 2).setValue(value);
  else sheet.appendRow([key, value]);
}

// Prefijo configurable de las etiquetas de newsletters en Gmail
// Por defecto "Newsletters", pero puede ser "TETB/TT - Newsletters" u otro
function getNewsletterPrefix_() {
  try { return getSetting('NEWSLETTER_PREFIX', 'Newsletters') || 'Newsletters'; }
  catch(e) { return 'Newsletters'; }
}
