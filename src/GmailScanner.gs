// ============================================================
// GmailScanner.gs — Gmail label detection + batch email sync
// Uses GAS execution-limit-safe batch processing with
// continuation tokens stored in Script Properties.
// ============================================================

const GmailScanner = (() => {

  // ——————————— Label scanning ———————————

  // Returns the full Gmail label tree as a flat list with parent info
  function getLabels() {
    const labels = Gmail.Users.Labels.list('me').labels || [];
    return labels
      .filter(l => l.type === 'user') // only user-created labels, not system ones
      .map(l => ({
        id: l.id,
        name: l.name,
        // Gmail uses "/" as separator for nested labels
        parentName: l.name.includes('/') ? l.name.substring(0, l.name.lastIndexOf('/')) : null,
        displayName: l.name.includes('/') ? l.name.substring(l.name.lastIndexOf('/') + 1) : l.name,
        depth: (l.name.match(/\//g) || []).length,
        messageCount: l.messagesTotal || 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  // Given a root label, returns it + all descendants
  function getLabelSubtree(rootLabelName) {
    const all = getLabels();
    const root = rootLabelName.toLowerCase();
    return all.filter(l =>
      l.name.toLowerCase() === root ||
      l.name.toLowerCase().startsWith(root + '/')
    );
  }

  // ——————————— Sync state management ———————————

  function _getSyncState() {
    return {
      inProgress: Config.get('SYNC_IN_PROGRESS') === 'true',
      processed: parseInt(Config.get('SYNC_PROCESSED') || '0'),
      total: parseInt(Config.get('SYNC_TOTAL') || '0'),
      currentLabel: Config.get('SYNC_CURRENT_LABEL') || '',
      labelQueue: _parseLabelQueue(),
      pageToken: Config.get('SYNC_PAGE_TOKEN') || '',
      startedAt: Config.get('SYNC_STARTED_AT') || '',
      backfillDays: parseInt(Config.get('SYNC_BACKFILL_DAYS') || '0'),
    };
  }

  function _parseLabelQueue() {
    try { return JSON.parse(Config.get('SYNC_LABEL_QUEUE') || '[]'); }
    catch { return []; }
  }

  function _saveSyncState(state) {
    Config.save({
      SYNC_IN_PROGRESS: String(state.inProgress),
      SYNC_PROCESSED: String(state.processed),
      SYNC_TOTAL: String(state.total),
      SYNC_CURRENT_LABEL: state.currentLabel || '',
      SYNC_LABEL_QUEUE: JSON.stringify(state.labelQueue || []),
      SYNC_PAGE_TOKEN: state.pageToken || '',
      SYNC_STARTED_AT: state.startedAt || new Date().toISOString(),
      SYNC_BACKFILL_DAYS: String(state.backfillDays || 0),
    });
  }

  function _clearSyncState() {
    Config.save({
      SYNC_IN_PROGRESS: 'false',
      SYNC_PROCESSED: '0',
      SYNC_TOTAL: '0',
      SYNC_CURRENT_LABEL: '',
      SYNC_LABEL_QUEUE: '[]',
      SYNC_PAGE_TOKEN: '',
      SYNC_BACKFILL_DAYS: '0',
    });
  }

  // ——————————— Counting total emails across labels ———————————

  function _countEmailsInLabels(labelIds, backfillDays) {
    let total = 0;
    const query = backfillDays > 0
      ? `after:${_daysAgoQuery(backfillDays)}`
      : '';
    labelIds.forEach(labelId => {
      try {
        const result = Gmail.Users.Messages.list('me', {
          labelIds: [labelId],
          q: query,
          maxResults: 1,
        });
        total += result.resultSizeEstimate || 0;
      } catch (e) { /* label might be empty */ }
    });
    return total;
  }

  function _daysAgoQuery(days) {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return `${d.getFullYear()}/${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}`;
  }

  // ——————————— Main sync entry point ———————————

  // options: { labelIds: string[], backfillDays: number }
  function startSync(options = {}) {
    const state = _getSyncState();
    if (state.inProgress) {
      return { alreadyRunning: true, ...state };
    }

    const topics = Database.getTopics();
    const labelIds = options.labelIds || topics.map(t => t.labelId).filter(Boolean);

    if (labelIds.length === 0) {
      return { error: 'No labels to sync. Complete setup first.' };
    }

    const total = _countEmailsInLabels(labelIds, options.backfillDays || 0);
    const newState = {
      inProgress: true,
      processed: 0,
      total,
      currentLabel: labelIds[0],
      labelQueue: labelIds.slice(1),
      pageToken: '',
      startedAt: new Date().toISOString(),
      backfillDays: options.backfillDays || 0,
    };
    _saveSyncState(newState);
    Database.log('SYNC_START', `Starting sync of ${labelIds.length} labels, estimated ${total} emails`);

    // Run the first batch immediately
    return processBatch();
  }

  // Called by trigger every few minutes until complete
  function processBatch() {
    const state = _getSyncState();
    if (!state.inProgress) return { done: true, processed: state.processed };

    const BATCH_SIZE = parseInt(Config.get('BATCH_SIZE') || '50');
    const batchSizeMs = 5 * 60 * 1000; // 5 min safety limit
    const startTime = Date.now();

    const existingIds = Database.getExistingGmailIds();
    let { processed, currentLabel, labelQueue, pageToken, backfillDays } = state;
    let labelDone = false;
    const query = backfillDays > 0 ? `after:${_daysAgoQuery(backfillDays)}` : '';

    while (currentLabel && (Date.now() - startTime) < batchSizeMs) {
      const params = {
        labelIds: [currentLabel],
        maxResults: BATCH_SIZE,
        q: query,
      };
      if (pageToken) params.pageToken = pageToken;

      let listResult;
      try {
        listResult = Gmail.Users.Messages.list('me', params);
      } catch (e) {
        Database.log('SYNC_ERROR', `Error listing label ${currentLabel}: ${e.message}`);
        // Move to next label
        currentLabel = labelQueue.shift() || '';
        pageToken = '';
        continue;
      }

      const messages = listResult.messages || [];
      const newMessages = messages.filter(m => !existingIds.has(m.id));

      if (newMessages.length > 0) {
        const batch = _fetchAndParseMessages(newMessages, currentLabel, existingIds);
        if (batch.length > 0) {
          Database.insertNewslettersBatch(batch);
          DriveManager.saveNewslettersBatch(batch);
          batch.forEach(nl => {
            existingIds.add(nl.gmailId);
            Database.incrementTopicCount(nl.topicId);
          });
        }
      }

      processed += messages.length;
      pageToken = listResult.nextPageToken || '';

      if (!pageToken) {
        // Done with this label, move to next
        const topic = Database.getTopics().find(t => t.labelId === currentLabel);
        if (topic) {
          Database.upsertTopic({ ...topic, lastSyncDate: new Date().toISOString() });
        }
        currentLabel = labelQueue.shift() || '';
        pageToken = '';
        if (!currentLabel) { labelDone = true; break; }
      }
    }

    if (labelDone || !currentLabel) {
      _clearSyncState();
      Database.log('SYNC_COMPLETE', `Sync complete. ${processed} emails processed.`);
      return { done: true, processed };
    }

    // Save state for next batch
    _saveSyncState({
      ...state,
      processed,
      currentLabel,
      labelQueue,
      pageToken,
    });

    return { done: false, processed, total: state.total, currentLabel };
  }

  function _fetchAndParseMessages(messageStubs, labelId, existingIds) {
    const topic = Database.getTopics().find(t => t.labelId === labelId);
    if (!topic) return [];

    const results = [];
    messageStubs.forEach(stub => {
      if (existingIds.has(stub.id)) return;
      try {
        const msg = Gmail.Users.Messages.get('me', stub.id, { format: 'full' });
        const parsed = Parser.parseGmailMessage(msg, topic);
        if (parsed) results.push(parsed);
      } catch (e) {
        Database.log('PARSE_ERROR', `Failed to parse message ${stub.id}: ${e.message}`);
      }
    });
    return results;
  }

  // ——————————— Monitor: check for new newsletters every 30 min ———————————

  function checkForNew() {
    const topics = Database.getTopics();
    if (topics.length === 0) return;

    const existingIds = Database.getExistingGmailIds();
    const newItems = [];

    topics.forEach(topic => {
      if (!topic.labelId) return;
      try {
        // Only look at last 2 hours to catch recent arrivals
        const since = _daysAgoQuery(0.085); // ~2 hours ago
        const result = Gmail.Users.Messages.list('me', {
          labelIds: [topic.labelId],
          q: `after:${since}`,
          maxResults: 20,
        });
        const messages = (result.messages || []).filter(m => !existingIds.has(m.id));
        if (messages.length > 0) {
          const batch = _fetchAndParseMessages(messages, topic.labelId, existingIds);
          if (batch.length > 0) {
            Database.insertNewslettersBatch(batch);
            DriveManager.saveNewslettersBatch(batch);
            batch.forEach(nl => { existingIds.add(nl.gmailId); newItems.push(nl); });
          }
        }
      } catch (e) {
        Database.log('MONITOR_ERROR', `Monitor error on ${topic.labelName}: ${e.message}`);
      }
    });

    if (newItems.length > 0) {
      Database.log('MONITOR_NEW', `Found ${newItems.length} new newsletters: ${newItems.map(n => n.subject).join(', ')}`);
    }

    return newItems;
  }

  function getSyncStatus() {
    const state = _getSyncState();
    const pct = state.total > 0 ? Math.round((state.processed / state.total) * 100) : 0;
    return {
      inProgress: state.inProgress,
      processed: state.processed,
      total: state.total,
      percentage: pct,
      currentLabel: state.currentLabel,
      startedAt: state.startedAt,
    };
  }

  function cancelSync() {
    _clearSyncState();
    Database.log('SYNC_CANCEL', 'Sync cancelled by user');
  }

  return { getLabels, getLabelSubtree, startSync, processBatch, checkForNew, getSyncStatus, cancelSync };
})();
