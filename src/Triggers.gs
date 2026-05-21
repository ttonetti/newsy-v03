// ============================================================
// Triggers.gs — Time-based trigger management
// 3x daily digest + 30-min newsletter monitor
// ============================================================

const Triggers = (() => {
  const TRIGGER_IDS_KEY = 'TRIGGER_IDS';

  function _saveTriggerIds(ids) {
    Config.set(TRIGGER_IDS_KEY, ids);
  }

  function _getTriggerIds() {
    try { return JSON.parse(Config.get(TRIGGER_IDS_KEY) || '[]'); }
    catch { return []; }
  }

  function cleanup() {
    const existing = ScriptApp.getProjectTriggers();
    existing.forEach(t => {
      const fn = t.getHandlerFunction();
      if (['triggerMonitor', 'triggerMorningDigest', 'triggerAfternoonDigest', 'triggerEveningDigest', 'triggerContinueSync'].includes(fn)) {
        ScriptApp.deleteTrigger(t);
      }
    });
    _saveTriggerIds([]);
  }

  function setup() {
    cleanup(); // remove old ones first

    const tz = Config.get('TIMEZONE') || 'Europe/Madrid';
    const morningHour = parseInt(Config.get('DIGEST_MORNING_HOUR') || '7');
    const afternoonHour = parseInt(Config.get('DIGEST_AFTERNOON_HOUR') || '14');
    const eveningHour = parseInt(Config.get('DIGEST_EVENING_HOUR') || '21');
    const monitorMin = parseInt(Config.get('MONITOR_INTERVAL_MIN') || '30');

    const ids = [];

    // Monitor trigger (every N minutes)
    const monitorTrigger = ScriptApp.newTrigger('triggerMonitor')
      .timeBased()
      .everyMinutes(monitorMin)
      .create();
    ids.push(monitorTrigger.getUniqueId());

    // Morning digest
    const morningTrigger = ScriptApp.newTrigger('triggerMorningDigest')
      .timeBased()
      .everyDays(1)
      .atHour(morningHour)
      .inTimezone(tz)
      .create();
    ids.push(morningTrigger.getUniqueId());

    // Afternoon digest
    const afternoonTrigger = ScriptApp.newTrigger('triggerAfternoonDigest')
      .timeBased()
      .everyDays(1)
      .atHour(afternoonHour)
      .inTimezone(tz)
      .create();
    ids.push(afternoonTrigger.getUniqueId());

    // Evening digest
    const eveningTrigger = ScriptApp.newTrigger('triggerEveningDigest')
      .timeBased()
      .everyDays(1)
      .atHour(eveningHour)
      .inTimezone(tz)
      .create();
    ids.push(eveningTrigger.getUniqueId());

    _saveTriggerIds(ids);
    Database.log('TRIGGERS_SETUP', `Configured: monitor every ${monitorMin}min, digests at ${morningHour}h/${afternoonHour}h/${eveningHour}h`);
    return { count: ids.length };
  }

  function setupSyncContinuation() {
    // Create a short-lived trigger to continue a running sync batch
    const existing = ScriptApp.getProjectTriggers();
    const alreadyExists = existing.some(t => t.getHandlerFunction() === 'triggerContinueSync');
    if (alreadyExists) return;

    ScriptApp.newTrigger('triggerContinueSync')
      .timeBased()
      .after(60 * 1000) // 1 minute
      .create();
  }

  function getStatus() {
    const triggers = ScriptApp.getProjectTriggers();
    return triggers
      .filter(t => ['triggerMonitor', 'triggerMorningDigest', 'triggerAfternoonDigest', 'triggerEveningDigest'].includes(t.getHandlerFunction()))
      .map(t => ({
        fn: t.getHandlerFunction(),
        type: t.getEventType().toString(),
      }));
  }

  return { setup, cleanup, setupSyncContinuation, getStatus };
})();

// ——————————— Global trigger handlers (must be top-level) ———————————

function triggerMonitor() {
  try {
    const newItems = GmailScanner.checkForNew();
    if (newItems && newItems.length > 0) {
      Database.log('MONITOR', `${newItems.length} newsletters nuevas encontradas`);
    }
  } catch (e) {
    Database.log('MONITOR_ERROR', e.message);
  }
}

function triggerMorningDigest() {
  try { Digest.generate('morning'); }
  catch (e) { Database.log('DIGEST_ERROR', `Morning digest failed: ${e.message}`); }
}

function triggerAfternoonDigest() {
  try { Digest.generate('afternoon'); }
  catch (e) { Database.log('DIGEST_ERROR', `Afternoon digest failed: ${e.message}`); }
}

function triggerEveningDigest() {
  try { Digest.generate('evening'); }
  catch (e) { Database.log('DIGEST_ERROR', `Evening digest failed: ${e.message}`); }
}

function triggerContinueSync() {
  try {
    const result = GmailScanner.processBatch();
    // Delete this one-shot trigger
    ScriptApp.getProjectTriggers()
      .filter(t => t.getHandlerFunction() === 'triggerContinueSync')
      .forEach(t => ScriptApp.deleteTrigger(t));
    // If not done, schedule next batch
    if (!result.done) {
      Triggers.setupSyncContinuation();
    }
  } catch (e) {
    Database.log('SYNC_TRIGGER_ERROR', e.message);
  }
}
