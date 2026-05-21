// ============================================================
// Utils.gs — Shared utilities, progress tracking, logging
// ============================================================

const Utils = (() => {

  function getProgress() {
    const syncStatus = GmailScanner.getSyncStatus();
    const stats = Database.getStats();
    const triggerStatus = Triggers.getStatus();
    return {
      sync: syncStatus,
      stats,
      triggers: triggerStatus,
      claudeAvailable: ClaudeAPI.isAvailable(),
      driveFolder: DriveManager.getNewsyFolderUrl(),
      dbSheet: Database.getSpreadsheetUrl(),
    };
  }

  function formatDate(date, locale = 'es-ES') {
    if (!date) return '';
    const d = date instanceof Date ? date : new Date(date);
    if (isNaN(d)) return '';
    return d.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function formatDateTime(date, locale = 'es-ES') {
    if (!date) return '';
    const d = date instanceof Date ? date : new Date(date);
    if (isNaN(d)) return '';
    return d.toLocaleString(locale, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function chunkArray(arr, size) {
    const chunks = [];
    for (let i = 0; i < arr.length; i += size) {
      chunks.push(arr.slice(i, i + size));
    }
    return chunks;
  }

  function sleep(ms) {
    Utilities.sleep(ms);
  }

  // Safe JSON response for doPost
  function jsonResponse(data) {
    return ContentService
      .createTextOutput(JSON.stringify(data))
      .setMimeType(ContentService.MimeType.JSON);
  }

  return { getProgress, formatDate, formatDateTime, chunkArray, sleep, jsonResponse };
})();
