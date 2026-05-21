// config.gs — Central configuration constants for Newsy
// All tuneable values live here; never scatter magic strings across services.

const CONFIG = {
  APP_NAME: 'Newsy',
  VERSION: '1.0.0',

  // ── Google Sheets sheet names ──────────────────────────────────────────────
  SHEETS: {
    INDEX:        'Index',
    SOURCES:      'Sources',
    TOPICS:       'Topics',
    STATS:        'Stats',
    QUEUE:        'Queue',
    CHECKPOINTS:  'Checkpoints',
    ERROR_LOG:    'Errors',
  },

  // ── Google Drive folder names ──────────────────────────────────────────────
  DRIVE: {
    ROOT:       'Newsy Archive',
    BY_SOURCE:  'By Source',
    BY_YEAR:    'By Year',
    NEWSPAPERS: 'Daily Newspapers',
    SUMMARIES:  'Summaries',
    TRENDS:     'Trend Reports',
  },

  // ── PropertiesService keys ─────────────────────────────────────────────────
  PROPS: {
    SETUP_COMPLETE:        'setup_complete',
    SETUP_DATA:            'setup_data',
    SPREADSHEET_ID:        'spreadsheet_id',
    ARCHIVE_FOLDER_ID:     'archive_folder_id',
    LAST_SCAN_TIME:        'last_scan_time',
    BACKFILL_STATE:        'backfill_state',
    API_KEY_PREFIX:        'ak_',
    SCAN_TRIGGER_ID:       'scan_trigger_id',
    BACKFILL_TRIGGER_ID:   'backfill_trigger_id',
    USER_PREFS:            'user_prefs',
  },

  // ── CacheService TTLs (seconds) ────────────────────────────────────────────
  CACHE: {
    DASHBOARD_STATS:  300,   // 5 min
    SEARCH_RESULTS:    60,   // 1 min
    LABEL_LIST:      3600,   // 1 hr
    SOURCE_LIST:     3600,
    PROVIDER_STATUS:   60,
    RECENT_NEWS:      120,   // 2 min
  },

  // ── Processing & quota limits ──────────────────────────────────────────────
  LIMITS: {
    BATCH_SIZE:              50,   // newsletters per batch execution
    MAX_EXEC_SECONDS:       320,   // 320s gives a 40s safety buffer vs 6-min limit
    SCAN_INTERVAL_MINUTES:   30,
    GMAIL_SEARCH_MAX:       500,   // max GmailApp.search results
    INDEX_SEARCH_MAX:      5000,   // max rows to scan in Sheets for search
    CACHE_VALUE_MAX_BYTES: 90000,  // stay under 100KB CacheService limit
  },

  // ── Newsletter auto-detection signals ─────────────────────────────────────
  DETECTION: {
    HEADERS_POSITIVE: ['list-unsubscribe', 'list-id', 'list-post', 'list-help'],
    PRECEDENCE_BULK:  ['bulk', 'list'],
    SUBJECT_PATTERNS: [
      /newsletter/i, /digest/i, /weekly/i, /daily/i,
      /issue\s*#\d/i, /edition/i, /briefing/i, /roundup/i,
      /bolet[ií]n/i, /news\s*letter/i, /the\s+roundup/i,
    ],
    SENDER_PATTERNS: [
      /newsletter@/i, /noreply@/i, /no-reply@/i,
      /hello@/i, /hi@/i, /news@/i, /updates@/i,
    ],
    MIN_SCORE_THRESHOLD: 2,   // minimum signal score (List-Unsubscribe alone = 2)
  },

  // ── AI provider identifiers ────────────────────────────────────────────────
  PROVIDERS: {
    CLAUDE: 'claude',
    OPENAI: 'openai',
    GEMINI: 'gemini',
  },

  // ── Index sheet column positions (0-based) ────────────────────────────────
  // Keep in sync with IndexService.ensureIndexSheet()
  COL: {
    MESSAGE_ID:         0,
    THREAD_ID:          1,
    SUBJECT:            2,
    SENDER:             3,
    SENDER_EMAIL:       4,
    DATE:               5,
    LABELS:             6,
    SOURCE_NAME:        7,
    TOPICS:             8,
    ENTITIES:           9,
    SUMMARY_STATUS:    10,
    IMPORTED_AT:       11,
    FROM_BACKFILL:     12,
    DRIVE_FILE_URL:    13,
    EXTRACTED_LINKS:   14,
    CONTENT_HASH:      15,
    NEWSPAPER_IDS:     16,
    PROCESSING_STATUS: 17,
    LAST_SEEN_AT:      18,
    _COUNT:            19,   // total number of columns
  },

  // ── Default topic seed list (user can expand in onboarding) ───────────────
  DEFAULT_TOPICS: [
    'AI agents', 'OpenAI', 'Claude', 'Gemini', 'robotics', 'local LLMs',
    'coding agents', 'product design', 'AI workplace', 'automation',
    'startups', 'transmedia', 'machine learning', 'GPT', 'multimodal',
    'RAG', 'fine-tuning', 'AI safety', 'open source AI', 'AI regulation',
  ],
};

// ── CacheManager (was services/CacheManager.gs) ─────────────────────────────
// Kept in this file so manual GAS uploads never omit it; other services expect
// a global CacheManager.

var CacheManager = (function () {
  const NAMESPACE = 'newsy_';

  function _cache() {
    return CacheService.getScriptCache();
  }

  function _key(k) {
    return NAMESPACE + k;
  }

  function get(key) {
    try {
      const raw = _cache().get(_key(key));
      if (raw === null) return null;
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  function set(key, value, ttlSeconds) {
    try {
      const raw = JSON.stringify(value);
      if (raw.length > CONFIG.LIMITS.CACHE_VALUE_MAX_BYTES) return;
      _cache().put(_key(key), raw, ttlSeconds || 300);
    } catch (_) {
      // Cache failures are non-fatal
    }
  }

  function remove(key) {
    try { _cache().remove(_key(key)); } catch (_) {}
  }

  function removePrefix(prefix) {
    const knownSuffixes = ['list', 'data', 'stats', 'search'];
    const fullPrefix = _key(prefix);
    knownSuffixes.forEach((s) => {
      try { _cache().remove(fullPrefix + '_' + s); } catch (_) {}
    });
  }

  function getOrCompute(key, fn, ttlSeconds) {
    const cached = get(key);
    if (cached !== null) return cached;
    const result = fn();
    set(key, result, ttlSeconds);
    return result;
  }

  return { get: get, set: set, remove: remove, removePrefix: removePrefix, getOrCompute: getOrCompute };
})();
