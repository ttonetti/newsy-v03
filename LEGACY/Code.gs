// ─────────────────────────────────────────────────────────────────
// Code.gs – Punto de entrada de la Web App
// ─────────────────────────────────────────────────────────────────

function doGet(e) {
  const tmpl = HtmlService.createTemplateFromFile('index');
  return tmpl.evaluate()
    .setTitle('NEWSY BUDDY')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function doPost(e) {
  let data;
  try { data = JSON.parse(e.postData.contents); }
  catch (err) { return jsonResponse_({ error: 'Invalid JSON' }); }

  const handlers = {
    // Periódico
    getNewspaper   : () => getLatestNewspaper(data.edition || currentEdition_()),
    // Hot Topics
    getHotTopics   : () => getHotTopics(new Date().toISOString()),
    // Topics / preferencias
    getTopics      : () => getTopics(),
    updateTopics   : () => { updateTopics(data.topics); return { ok: true }; },
    // Newsletters del día
    getNewsletters : () => getNewsletters({ date: new Date().toDateString() }),
    // Archivo Drive
    getArchive     : () => listBackupsBySource(),
    // Ejecutar proceso manual
    runNow         : () => { processAll(currentEdition_()); return { ok: true }; },
    runEdicion     : () => { processAll(data.edition || currentEdition_()); return { ok: true }; },
    startBackfill       : () => { startBackfill(); return { ok: true }; },
    stopBackfill        : () => { stopBackfill();  return { ok: true }; },
    getBackfillProgress : () => getBackfillProgress(),
    rebuildDBFromDrive  : () => rebuildDBFromDrive(),
    // Setup inicial
    setupTriggers  : () => { setupTriggers(); return { ok: true }; },
    initDB         : () => { getOrCreateSpreadsheet_(); return { ok: true }; },
    getSetupStatus : () => apiGetSetupStatus(),
    saveSetupConfig: () => apiSaveSetupConfig(data),
    createFolder   : () => apiCreateBackupFolder(),
    // URL de la web app (para compartir)
    getWebAppUrl   : () => ({ url: ScriptApp.getService().getUrl() }),
    // Gmail
    getConnectedEmail:    () => ({ email: Session.getActiveUser().getEmail() }),
    importGmailLabels:    () => importGmailLabels(),
    scanInboxNewsletters: () => scanInboxNewsletters(),
    createLabelForSender: () => addNewsletter(data.name, data.sender),
    // Prefijo de etiquetas
    getNewsletterPrefix:  () => ({ prefix: getSetting('NEWSLETTER_PREFIX', 'Newsletters') }),
    setNewsletterPrefix:  () => { setSetting('NEWSLETTER_PREFIX', data.prefix); return { ok: true }; },
  };

  const handler = handlers[data.action];
  if (!handler) return jsonResponse_({ error: 'Unknown action: ' + data.action });

  try {
    return jsonResponse_(handler());
  } catch (err) {
    Logger.log('doPost error (' + data.action + '): ' + err.message);
    return jsonResponse_({ error: err.message });
  }
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function currentEdition_() {
  const h = new Date().getHours();
  return h < 10 ? 'morning' : h < 16 ? 'midday' : 'evening';
}

// Permite incluir archivos HTML parciales desde plantillas
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

// ── Funciones llamadas desde la UI via google.script.run ─────────

function apiGetNewspaper(edition) {
  return getLatestNewspaper(edition || currentEdition_());
}
function apiGetHotTopics() {
  return getHotTopics(new Date().toISOString());
}
function apiGetTopics() {
  return getTopics();
}
function apiUpdateTopics(topics) {
  updateTopics(topics); return { ok: true };
}
function apiGetNewsletters() {
  return getNewsletters({ date: new Date().toDateString() });
}
function apiGetArchive() {
  return listBackupsBySource();
}
function apiRunNow() {
  processAll(currentEdition_()); return { ok: true };
}
function apiSetupTriggers() {
  setupTriggers(); return { ok: true };
}
function apiInitDB() {
  getOrCreateSpreadsheet_(); return { ok: true };
}
function apiGetBackfillProgress() { return getBackfillProgress(); }
function apiStartBackfill()         { startBackfill();       return { ok: true }; }
function apiStopBackfill()          { stopBackfill();        return { ok: true }; }
function apiResetBackfill()         { resetBackfill();       return { ok: true }; }
function apiRebuildDBFromDrive()    { return rebuildDBFromDrive(); }
function apiListAllNewsletters()              { return listAllNewsletters(); }
function apiAddNewsletter(params)             { return addNewsletter(params.name, params.sender); }
function apiRemoveNewsletter(params)          { return removeNewsletter(params.label); }
function apiGetNewspaperArchive() {
  return getNewspaperArchive();
}
function apiGetSubscriptionStats()            { return getSubscriptionStats(); }
function apiGetUnsubscribeLink(labelName)     { return getUnsubscribeLink(labelName); }
function apiGetNewslettersBySource(source)    { return getNewsletters({ source }); }
function apiGetArchiveSources()               { return getArchiveSources(); }
function apiGetFilesForSource(source) { return getFilesForSource(source); }
function apiSearchNewsletters(params) { return searchNewsletters(params || {}); }
function apiGetConnectedEmail()        { return { email: Session.getActiveUser().getEmail() }; }
function apiImportGmailLabels()        { return importGmailLabels(); }
function apiScanInboxNewsletters()     { return scanInboxNewsletters(); }
function apiCreateLabelForSender(p)   { return addNewsletter(p.name, p.sender); }
function apiGetNewsletterPrefix()      { return { prefix: getSetting('NEWSLETTER_PREFIX', 'Newsletters') }; }
function apiSetNewsletterPrefix(p)     { setSetting('NEWSLETTER_PREFIX', p.prefix); return { ok: true }; }
function apiGetFileHtml(fileId) {
  try {
    return DriveApp.getFileById(fileId).getBlob().getDataAsString('UTF-8');
  } catch(e) {
    Logger.log('apiGetFileHtml error: ' + e.message);
    return null;
  }
}

function apiGetSetupStatus() {
  const props = PropertiesService.getScriptProperties();
  return {
    isFirstTime: !props.getProperty('CLAUDE_API_KEY'),
    email: Session.getActiveUser().getEmail(),
    prefix: getSetting('NEWSLETTER_PREFIX', 'Newsletters'),
  };
}

function apiSaveSetupConfig(data) {
  if (!data) data = {};
  const props = PropertiesService.getScriptProperties();
  if (data.claudeKey) props.setProperty('CLAUDE_API_KEY', data.claudeKey.trim());
  if (data.folderId)  props.setProperty('BACKUP_FOLDER_ID', data.folderId.trim());
  if (data.slackUrl)  props.setProperty('SLACK_WEBHOOK_URL', data.slackUrl.trim());
  if (data.prefix)    setSetting('NEWSLETTER_PREFIX', data.prefix.trim());
  getOrCreateSpreadsheet_();
  setupTriggers();
  const folder = getOrCreateBackupFolder_();
  return { ok: true, folderUrl: folder.getUrl(), folderName: folder.getName() };
}

function apiCreateBackupFolder() {
  const existing = PropertiesService.getScriptProperties().getProperty('BACKUP_FOLDER_ID');
  if (existing) {
    try {
      const f = DriveApp.getFolderById(existing);
      return { id: existing, url: f.getUrl(), name: f.getName() };
    } catch(e) {}
  }
  const folder = DriveApp.createFolder('NEWSY Archive');
  PropertiesService.getScriptProperties().setProperty('BACKUP_FOLDER_ID', folder.getId());
  return { id: folder.getId(), url: folder.getUrl(), name: folder.getName() };
}

// ── Funciones ejecutables directamente desde el editor ────────────

// PASO 1: Ejecuta esto primero — crea la hoja de cálculo de datos
function initDB() {
  getOrCreateSpreadsheet_();
  Logger.log('✅ Base de datos creada correctamente.');
}

// PASO 2: Ejecuta esto para activar los horarios automáticos
function activarHorarios() {
  setupTriggers();
}

// PASO 3: Ejecuta esto para hacer una prueba completa ahora mismo
function probarAhora() {
  processAll(currentEdition_());
}
