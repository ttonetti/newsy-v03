// ============================================================
// Database.gs — Google Sheets as the metadata database
// Designed for 500k+ newsletters: batch reads/writes,
// no row-by-row loops, index columns for fast lookups.
// ============================================================

const Database = (() => {
  const SHEET_NAMES = {
    NEWSLETTERS: 'newsletters',
    TOPICS: 'topics',
    DIGESTS: 'digests',
    LOG: 'monitor_log',
  };

  const NL_COLS = {
    ID: 0, GMAIL_ID: 1, THREAD_ID: 2, SUBJECT: 3,
    FROM_EMAIL: 4, FROM_NAME: 5, RECEIVED_DATE: 6,
    TOPIC_ID: 7, TOPIC_LABEL: 8, TOPIC_PATH: 9,
    DRIVE_FILE_ID: 10, DRIVE_FOLDER_PATH: 11,
    WORD_COUNT: 12, LINK_COUNT: 13, HAS_IMAGES: 14,
    SUMMARY: 15, IS_PROCESSED: 16, CREATED_AT: 17,
  };

  const TOPIC_COLS = {
    ID: 0, LABEL_ID: 1, LABEL_NAME: 2, PARENT_LABEL_ID: 3,
    PARENT_LABEL_NAME: 4, FULL_PATH: 5, DISPLAY_NAME: 6,
    DRIVE_FOLDER_ID: 7, DRIVE_FOLDER_URL: 8,
    IS_FAVORITE: 9, NEWSLETTER_COUNT: 10, LAST_SYNC_DATE: 11,
  };

  const DIGEST_COLS = {
    ID: 0, DATE: 1, TYPE: 2, GOOGLE_DOC_ID: 3,
    GOOGLE_DOC_URL: 4, EMAIL_SENT: 5, SENT_AT: 6,
    NEWSLETTER_COUNT: 7, TOPICS_COVERED: 8,
  };

  // ——————————— Internal helpers ———————————

  function _getOrCreateSpreadsheet() {
    const sheetId = Config.get('SHEET_ID');
    if (sheetId) {
      try { return SpreadsheetApp.openById(sheetId); }
      catch (e) { /* fall through to create */ }
    }
    const ss = SpreadsheetApp.create('NEWSY — Database');
    Config.set('SHEET_ID', ss.getId());
    return ss;
  }

  function _getSheet(name) {
    const ss = _getOrCreateSpreadsheet();
    return ss.getSheetByName(name);
  }

  function _getOrCreateSheet(name, headers) {
    const ss = _getOrCreateSpreadsheet();
    let sheet = ss.getSheetByName(name);
    if (!sheet) {
      sheet = ss.insertSheet(name);
      if (headers) {
        sheet.appendRow(headers);
        sheet.setFrozenRows(1);
        sheet.getRange(1, 1, 1, headers.length)
          .setBackground('#1C1C1E')
          .setFontColor('#FFFFFF')
          .setFontWeight('bold');
      }
    }
    return sheet;
  }

  function _uuid() {
    return Utilities.getUuid();
  }

  function _rowToNewsletter(row) {
    return {
      id: row[NL_COLS.ID],
      gmailId: row[NL_COLS.GMAIL_ID],
      threadId: row[NL_COLS.THREAD_ID],
      subject: row[NL_COLS.SUBJECT],
      fromEmail: row[NL_COLS.FROM_EMAIL],
      fromName: row[NL_COLS.FROM_NAME],
      receivedDate: row[NL_COLS.RECEIVED_DATE],
      topicId: row[NL_COLS.TOPIC_ID],
      topicLabel: row[NL_COLS.TOPIC_LABEL],
      topicPath: row[NL_COLS.TOPIC_PATH],
      driveFileId: row[NL_COLS.DRIVE_FILE_ID],
      driveFolderPath: row[NL_COLS.DRIVE_FOLDER_PATH],
      wordCount: row[NL_COLS.WORD_COUNT],
      linkCount: row[NL_COLS.LINK_COUNT],
      hasImages: row[NL_COLS.HAS_IMAGES] === 'true',
      summary: row[NL_COLS.SUMMARY],
      isProcessed: row[NL_COLS.IS_PROCESSED] === 'true',
      createdAt: row[NL_COLS.CREATED_AT],
    };
  }

  function _rowToTopic(row) {
    return {
      id: row[TOPIC_COLS.ID],
      labelId: row[TOPIC_COLS.LABEL_ID],
      labelName: row[TOPIC_COLS.LABEL_NAME],
      parentLabelId: row[TOPIC_COLS.PARENT_LABEL_ID],
      parentLabelName: row[TOPIC_COLS.PARENT_LABEL_NAME],
      fullPath: row[TOPIC_COLS.FULL_PATH],
      displayName: row[TOPIC_COLS.DISPLAY_NAME],
      driveFolderId: row[TOPIC_COLS.DRIVE_FOLDER_ID],
      driveFolderUrl: row[TOPIC_COLS.DRIVE_FOLDER_URL],
      isFavorite: row[TOPIC_COLS.IS_FAVORITE] === 'true',
      newsletterCount: Number(row[TOPIC_COLS.NEWSLETTER_COUNT] || 0),
      lastSyncDate: row[TOPIC_COLS.LAST_SYNC_DATE],
    };
  }

  // ——————————— Public API ———————————

  function initialize() {
    _getOrCreateSheet(SHEET_NAMES.NEWSLETTERS, [
      'id', 'gmailId', 'threadId', 'subject', 'fromEmail', 'fromName',
      'receivedDate', 'topicId', 'topicLabel', 'topicPath',
      'driveFileId', 'driveFolderPath', 'wordCount', 'linkCount',
      'hasImages', 'summary', 'isProcessed', 'createdAt',
    ]);
    _getOrCreateSheet(SHEET_NAMES.TOPICS, [
      'id', 'labelId', 'labelName', 'parentLabelId', 'parentLabelName',
      'fullPath', 'displayName', 'driveFolderId', 'driveFolderUrl',
      'isFavorite', 'newsletterCount', 'lastSyncDate',
    ]);
    _getOrCreateSheet(SHEET_NAMES.DIGESTS, [
      'id', 'date', 'type', 'googleDocId', 'googleDocUrl',
      'emailSent', 'sentAt', 'newsletterCount', 'topicsCovered',
    ]);
    _getOrCreateSheet(SHEET_NAMES.LOG, [
      'timestamp', 'eventType', 'message',
    ]);

    // Delete the default "Sheet1" if it exists
    const ss = _getOrCreateSpreadsheet();
    const defaultSheet = ss.getSheetByName('Sheet1');
    if (defaultSheet && ss.getSheets().length > 1) {
      ss.deleteSheet(defaultSheet);
    }
  }

  // Insert a newsletter. Skips if gmailId already exists.
  function insertNewsletter(data) {
    const sheet = _getSheet(SHEET_NAMES.NEWSLETTERS);
    if (!sheet) throw new Error('DB not initialized. Run setup first.');

    // Quick duplicate check on gmailId using last 500 rows
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      const checkRange = Math.min(lastRow - 1, 500);
      const ids = sheet.getRange(lastRow - checkRange + 1, NL_COLS.GMAIL_ID + 1, checkRange, 1).getValues().flat();
      if (ids.includes(data.gmailId)) return null; // already exists
    }

    const now = new Date().toISOString();
    const id = _uuid();
    const row = new Array(Object.keys(NL_COLS).length).fill('');
    row[NL_COLS.ID] = id;
    row[NL_COLS.GMAIL_ID] = data.gmailId || '';
    row[NL_COLS.THREAD_ID] = data.threadId || '';
    row[NL_COLS.SUBJECT] = data.subject || '';
    row[NL_COLS.FROM_EMAIL] = data.fromEmail || '';
    row[NL_COLS.FROM_NAME] = data.fromName || '';
    row[NL_COLS.RECEIVED_DATE] = data.receivedDate || '';
    row[NL_COLS.TOPIC_ID] = data.topicId || '';
    row[NL_COLS.TOPIC_LABEL] = data.topicLabel || '';
    row[NL_COLS.TOPIC_PATH] = data.topicPath || '';
    row[NL_COLS.DRIVE_FILE_ID] = data.driveFileId || '';
    row[NL_COLS.DRIVE_FOLDER_PATH] = data.driveFolderPath || '';
    row[NL_COLS.WORD_COUNT] = data.wordCount || 0;
    row[NL_COLS.LINK_COUNT] = data.linkCount || 0;
    row[NL_COLS.HAS_IMAGES] = String(data.hasImages || false);
    row[NL_COLS.SUMMARY] = data.summary || '';
    row[NL_COLS.IS_PROCESSED] = String(data.isProcessed || false);
    row[NL_COLS.CREATED_AT] = now;
    sheet.appendRow(row);
    return id;
  }

  // Batch insert newsletters for performance
  function insertNewslettersBatch(dataArray) {
    if (!dataArray || dataArray.length === 0) return;
    const sheet = _getSheet(SHEET_NAMES.NEWSLETTERS);
    const now = new Date().toISOString();
    const rows = dataArray.map(data => {
      const row = new Array(Object.keys(NL_COLS).length).fill('');
      row[NL_COLS.ID] = _uuid();
      row[NL_COLS.GMAIL_ID] = data.gmailId || '';
      row[NL_COLS.THREAD_ID] = data.threadId || '';
      row[NL_COLS.SUBJECT] = data.subject || '';
      row[NL_COLS.FROM_EMAIL] = data.fromEmail || '';
      row[NL_COLS.FROM_NAME] = data.fromName || '';
      row[NL_COLS.RECEIVED_DATE] = data.receivedDate || '';
      row[NL_COLS.TOPIC_ID] = data.topicId || '';
      row[NL_COLS.TOPIC_LABEL] = data.topicLabel || '';
      row[NL_COLS.TOPIC_PATH] = data.topicPath || '';
      row[NL_COLS.DRIVE_FILE_ID] = data.driveFileId || '';
      row[NL_COLS.DRIVE_FOLDER_PATH] = data.driveFolderPath || '';
      row[NL_COLS.WORD_COUNT] = data.wordCount || 0;
      row[NL_COLS.LINK_COUNT] = data.linkCount || 0;
      row[NL_COLS.HAS_IMAGES] = String(data.hasImages || false);
      row[NL_COLS.SUMMARY] = data.summary || '';
      row[NL_COLS.IS_PROCESSED] = String(data.isProcessed || false);
      row[NL_COLS.CREATED_AT] = now;
      return row;
    });
    const lastRow = sheet.getLastRow();
    sheet.getRange(lastRow + 1, 1, rows.length, rows[0].length).setValues(rows);
  }

  // Returns Set of existing gmailIds for duplicate detection
  function getExistingGmailIds() {
    const sheet = _getSheet(SHEET_NAMES.NEWSLETTERS);
    if (!sheet || sheet.getLastRow() <= 1) return new Set();
    const vals = sheet.getRange(2, NL_COLS.GMAIL_ID + 1, sheet.getLastRow() - 1, 1).getValues().flat();
    return new Set(vals.filter(Boolean));
  }

  function getNewsletters({ limit = 50, offset = 0, topicId, orderByDate = true } = {}) {
    const sheet = _getSheet(SHEET_NAMES.NEWSLETTERS);
    if (!sheet || sheet.getLastRow() <= 1) return [];
    const lastRow = sheet.getLastRow();
    const dataRows = lastRow - 1;
    if (dataRows === 0) return [];
    const allData = sheet.getRange(2, 1, dataRows, Object.keys(NL_COLS).length).getValues();
    let rows = allData.filter(r => r[NL_COLS.ID]); // skip empty rows
    if (topicId) rows = rows.filter(r => r[NL_COLS.TOPIC_ID] === topicId);
    if (orderByDate) rows.sort((a, b) => new Date(b[NL_COLS.RECEIVED_DATE]) - new Date(a[NL_COLS.RECEIVED_DATE]));
    return rows.slice(offset, offset + limit).map(_rowToNewsletter);
  }

  function upsertTopic(data) {
    const sheet = _getSheet(SHEET_NAMES.TOPICS);
    if (!sheet) return;
    const lastRow = sheet.getLastRow();
    let foundRow = -1;
    if (lastRow > 1) {
      const ids = sheet.getRange(2, TOPIC_COLS.LABEL_ID + 1, lastRow - 1, 1).getValues().flat();
      const idx = ids.indexOf(data.labelId);
      if (idx >= 0) foundRow = idx + 2; // 1-indexed, +1 for header
    }
    const row = [
      data.id || _uuid(),
      data.labelId || '',
      data.labelName || '',
      data.parentLabelId || '',
      data.parentLabelName || '',
      data.fullPath || data.labelName || '',
      data.displayName || data.labelName || '',
      data.driveFolderId || '',
      data.driveFolderUrl || '',
      String(data.isFavorite || false),
      String(data.newsletterCount || 0),
      data.lastSyncDate || '',
    ];
    if (foundRow > 0) {
      sheet.getRange(foundRow, 1, 1, row.length).setValues([row]);
    } else {
      sheet.appendRow(row);
    }
  }

  function getTopics() {
    const sheet = _getSheet(SHEET_NAMES.TOPICS);
    if (!sheet || sheet.getLastRow() <= 1) return [];
    const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, Object.keys(TOPIC_COLS).length).getValues();
    return data.filter(r => r[TOPIC_COLS.ID]).map(_rowToTopic);
  }

  function updateTopicFavorite(labelId, isFavorite) {
    const sheet = _getSheet(SHEET_NAMES.TOPICS);
    if (!sheet || sheet.getLastRow() <= 1) return;
    const ids = sheet.getRange(2, TOPIC_COLS.LABEL_ID + 1, sheet.getLastRow() - 1, 1).getValues().flat();
    const idx = ids.indexOf(labelId);
    if (idx >= 0) {
      sheet.getRange(idx + 2, TOPIC_COLS.IS_FAVORITE + 1).setValue(String(isFavorite));
    }
  }

  function updateTopicDriveInfo(labelId, folderId, folderUrl) {
    const sheet = _getSheet(SHEET_NAMES.TOPICS);
    if (!sheet || sheet.getLastRow() <= 1) return;
    const ids = sheet.getRange(2, TOPIC_COLS.LABEL_ID + 1, sheet.getLastRow() - 1, 1).getValues().flat();
    const idx = ids.indexOf(labelId);
    if (idx >= 0) {
      const row = idx + 2;
      sheet.getRange(row, TOPIC_COLS.DRIVE_FOLDER_ID + 1).setValue(folderId);
      sheet.getRange(row, TOPIC_COLS.DRIVE_FOLDER_URL + 1).setValue(folderUrl);
    }
  }

  function incrementTopicCount(labelId) {
    const sheet = _getSheet(SHEET_NAMES.TOPICS);
    if (!sheet || sheet.getLastRow() <= 1) return;
    const ids = sheet.getRange(2, TOPIC_COLS.LABEL_ID + 1, sheet.getLastRow() - 1, 1).getValues().flat();
    const idx = ids.indexOf(labelId);
    if (idx >= 0) {
      const cell = sheet.getRange(idx + 2, TOPIC_COLS.NEWSLETTER_COUNT + 1);
      cell.setValue(Number(cell.getValue() || 0) + 1);
    }
  }

  function insertDigest(data) {
    const sheet = _getSheet(SHEET_NAMES.DIGESTS);
    if (!sheet) return;
    sheet.appendRow([
      _uuid(),
      data.date || new Date().toISOString().split('T')[0],
      data.type || 'manual',
      data.googleDocId || '',
      data.googleDocUrl || '',
      String(data.emailSent || false),
      data.sentAt || '',
      String(data.newsletterCount || 0),
      Array.isArray(data.topicsCovered) ? data.topicsCovered.join(', ') : (data.topicsCovered || ''),
    ]);
  }

  function getRecentDigests(limit = 10) {
    const sheet = _getSheet(SHEET_NAMES.DIGESTS);
    if (!sheet || sheet.getLastRow() <= 1) return [];
    const lastRow = sheet.getLastRow();
    const count = Math.min(lastRow - 1, limit);
    const start = lastRow - count + 1;
    return sheet.getRange(start, 1, count, Object.keys(DIGEST_COLS).length).getValues()
      .reverse()
      .map(r => ({
        id: r[DIGEST_COLS.ID],
        date: r[DIGEST_COLS.DATE],
        type: r[DIGEST_COLS.TYPE],
        googleDocId: r[DIGEST_COLS.GOOGLE_DOC_ID],
        googleDocUrl: r[DIGEST_COLS.GOOGLE_DOC_URL],
        emailSent: r[DIGEST_COLS.EMAIL_SENT] === 'true',
        newsletterCount: Number(r[DIGEST_COLS.NEWSLETTER_COUNT] || 0),
        topicsCovered: r[DIGEST_COLS.TOPICS_COVERED],
      }));
  }

  function log(eventType, message) {
    const sheet = _getSheet(SHEET_NAMES.LOG);
    if (!sheet) return;
    sheet.appendRow([new Date().toISOString(), eventType, message]);
    // Keep log at max 5000 rows
    const lastRow = sheet.getLastRow();
    if (lastRow > 5001) {
      sheet.deleteRows(2, lastRow - 5001);
    }
  }

  function getStats() {
    const nlSheet = _getSheet(SHEET_NAMES.NEWSLETTERS);
    const topicSheet = _getSheet(SHEET_NAMES.TOPICS);
    const digestSheet = _getSheet(SHEET_NAMES.DIGESTS);

    const totalNewsletters = nlSheet ? Math.max(0, nlSheet.getLastRow() - 1) : 0;
    const totalTopics = topicSheet ? Math.max(0, topicSheet.getLastRow() - 1) : 0;
    const totalDigests = digestSheet ? Math.max(0, digestSheet.getLastRow() - 1) : 0;

    let latestDate = null;
    if (nlSheet && nlSheet.getLastRow() > 1) {
      const lastDateVal = nlSheet.getRange(nlSheet.getLastRow(), NL_COLS.RECEIVED_DATE + 1).getValue();
      if (lastDateVal) latestDate = lastDateVal;
    }

    return {
      totalNewsletters,
      totalTopics,
      totalDigests,
      latestDate,
      sheetUrl: `https://docs.google.com/spreadsheets/d/${Config.get('SHEET_ID')}`,
    };
  }

  function getSpreadsheetUrl() {
    const id = Config.get('SHEET_ID');
    return id ? `https://docs.google.com/spreadsheets/d/${id}` : null;
  }

  return {
    initialize,
    insertNewsletter,
    insertNewslettersBatch,
    getExistingGmailIds,
    getNewsletters,
    upsertTopic,
    getTopics,
    updateTopicFavorite,
    updateTopicDriveInfo,
    incrementTopicCount,
    insertDigest,
    getRecentDigests,
    log,
    getStats,
    getSpreadsheetUrl,
  };
})();
