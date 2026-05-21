// ============================================================
// Code.gs — Web App entry point + all server-callable functions
// ============================================================

function doGet(e) {
  const isSetup = Config.isSetupComplete();
  const page = isSetup ? (e?.parameter?.page || 'dashboard') : 'setup';

  const tpl = HtmlService.createTemplateFromFile('Index');
  tpl.page = page;
  tpl.isSetup = isSetup;

  return tpl.evaluate()
    .setTitle('NEWSY')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// Used in HTML templates: <?= include('Styles') ?>
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

// ——————————— Setup ———————————

function serverGetUserEmail() {
  return Session.getEffectiveUser().getEmail();
}

function serverScanLabels() {
  return GmailScanner.getLabels();
}

function serverCompleteSetup(data) {
  // data: { claudeApiKey, driveFolderId, emailTo, rootLabel, topics: [{labelId, labelName, ...}], timezone, ... }
  if (data.claudeApiKey) {
    Config.set('CLAUDE_API_KEY', data.claudeApiKey);
  }
  const saveData = { ...data };
  delete saveData.claudeApiKey; // already saved separately
  Config.save(saveData);

  Database.initialize();
  DriveManager.createFolderStructure(data.topics || [], data.driveFolderId);

  // Persist topics to DB
  (data.topics || []).forEach(t => Database.upsertTopic(t));

  Triggers.setup();
  Config.setSetupComplete();
  Database.log('SETUP', `Setup complete by ${Session.getEffectiveUser().getEmail()}`);
  return { ok: true };
}

// ——————————— Dashboard / Stats ———————————

function serverGetProgress() {
  return Utils.getProgress();
}

function serverGetStats() {
  return Database.getStats();
}

function serverGetRecentNewsletters(limit) {
  return Database.getNewsletters({ limit: limit || 20, orderByDate: true });
}

function serverGetTopics() {
  return Database.getTopics();
}

function serverGetRecentDigests(limit) {
  return Database.getRecentDigests(limit || 5);
}

// ——————————— Sync ———————————

function serverStartSync(options) {
  const result = GmailScanner.startSync(options || {});
  if (!result.done && !result.error) {
    Triggers.setupSyncContinuation();
  }
  return result;
}

function serverCancelSync() {
  GmailScanner.cancelSync();
  return { ok: true };
}

function serverGetSyncStatus() {
  return GmailScanner.getSyncStatus();
}

// ——————————— Topics / Favorites ———————————

function serverToggleFavorite(labelId, isFavorite) {
  Database.updateTopicFavorite(labelId, isFavorite);
  const favs = Database.getTopics().filter(t => t.isFavorite).map(t => t.labelId);
  Config.setFavoriteTopics(favs);
  return { ok: true };
}

// ——————————— Digest ———————————

function serverGenerateDigest(type) {
  return Digest.generate(type || 'morning');
}

// ——————————— Config ———————————

function serverGetConfig() {
  return Config.getAll(); // strips API key
}

function serverSaveConfig(data) {
  if (data.claudeApiKey) {
    Config.set('CLAUDE_API_KEY', data.claudeApiKey);
    delete data.claudeApiKey;
  }
  Config.save(data);
  if (data.DIGEST_MORNING_HOUR || data.DIGEST_AFTERNOON_HOUR || data.DIGEST_EVENING_HOUR || data.MONITOR_INTERVAL_MIN) {
    Triggers.setup(); // re-schedule if timing changed
  }
  return { ok: true };
}

function serverResetSetup() {
  Triggers.cleanup();
  Config.reset();
  return { ok: true };
}

// ——————————— Backfill ———————————

function serverStartBackfill(days) {
  const topics = Database.getTopics();
  const labelIds = topics.map(t => t.labelId).filter(Boolean);
  return GmailScanner.startSync({ labelIds, backfillDays: parseInt(days) || 30 });
}
