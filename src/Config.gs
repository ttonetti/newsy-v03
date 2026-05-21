// ============================================================
// Config.gs — Script Properties & Secrets Management
// All secrets (Claude API key, etc.) live in Script Properties,
// never in code. Set them via the Setup wizard or Script Editor:
// Extensions → Apps Script → Project Settings → Script Properties
// ============================================================

const Config = (() => {
  const PROPS = PropertiesService.getScriptProperties();
  const SETUP_KEY = '_SETUP_COMPLETE';

  const DEFAULTS = {
    DRIVE_ROOT_FOLDER_ID: '',
    CLAUDE_API_KEY: '',
    CLAUDE_MODEL: 'claude-sonnet-4-6',
    DIGEST_MORNING_HOUR: '7',
    DIGEST_AFTERNOON_HOUR: '14',
    DIGEST_EVENING_HOUR: '21',
    MONITOR_INTERVAL_MIN: '30',
    BATCH_SIZE: '50',
    EMAIL_TO: '',
    SHEET_ID: '',
    TIMEZONE: 'Europe/Madrid',
    LABEL_ROOT: '',
    LABEL_ROOT_ID: '',
    FAVORITE_TOPICS: '[]',
    BACKFILL_DAYS: '30',
    LAST_SYNC_TOKEN: '',
    SYNC_IN_PROGRESS: 'false',
    SYNC_PROCESSED: '0',
    SYNC_TOTAL: '0',
    SYNC_CURRENT_LABEL: '',
  };

  function getAll() {
    const stored = PROPS.getProperties();
    const merged = { ...DEFAULTS };
    Object.keys(stored).forEach(k => { merged[k] = stored[k]; });
    // Don't expose API keys to client — strip sensitive keys
    const safe = { ...merged };
    delete safe.CLAUDE_API_KEY;
    delete safe.LAST_SYNC_TOKEN;
    return safe;
  }

  function get(key) {
    return PROPS.getProperty(key) ?? DEFAULTS[key] ?? '';
  }

  function getSecret(key) {
    return PROPS.getProperty(key) ?? '';
  }

  function save(data) {
    const toSave = {};
    Object.entries(data).forEach(([k, v]) => {
      if (k === SETUP_KEY) return;
      toSave[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
    });
    PROPS.setProperties(toSave, false); // false = merge, don't delete existing
  }

  function set(key, value) {
    PROPS.setProperty(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
  }

  function getFavoriteTopics() {
    try { return JSON.parse(get('FAVORITE_TOPICS')); }
    catch { return []; }
  }

  function setFavoriteTopics(topics) {
    set('FAVORITE_TOPICS', topics);
  }

  function isSetupComplete() {
    return PROPS.getProperty(SETUP_KEY) === 'true';
  }

  function setSetupComplete() {
    PROPS.setProperty(SETUP_KEY, 'true');
  }

  function reset() {
    PROPS.deleteAllProperties();
  }

  return { getAll, get, getSecret, save, set, getFavoriteTopics, setFavoriteTopics, isSetupComplete, setSetupComplete, reset };
})();
