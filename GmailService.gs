// services/GmailService.gs — Gmail access: detection, metadata extraction, body retrieval

const GmailService = (() => {
  const CATEGORY_TAB_QUERY = {
    promotions: 'category:promotions',
    updates:    'category:updates',
    forums:     'category:forums',
    social:     'category:social',
  };

  // ── Label discovery ────────────────────────────────────────────────────────

  function listLabels() {
    return CacheManager.getOrCompute('gmail_labels', () => {
      return GmailApp.getUserLabels().map((l) => ({
        id:   l.getId ? l.getId() : l.getName(),
        name: l.getName(),
      }));
    }, CONFIG.CACHE.LABEL_LIST);
  }

  // Gmail search: quote labels with spaces or special chars.
  function formatLabelForQuery(labelName) {
    const name = String(labelName || '').trim();
    if (!name) return '';
    if (/["\s()]/.test(name)) {
      const esc = name.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      return 'label:"' + esc + '"';
    }
    return 'label:' + name;
  }

  /**
   * Union of explicit newsletterLabels + all names under each newsletterLabelParents prefix.
   * Prefix "TETB - NEWSLETTERS" matches that label and "TETB - NEWSLETTERS/Anything".
   */
  function getExpandedNewsletterLabelNames(prefs) {
    prefs = prefs || {};
    const explicit = (prefs.newsletterLabels || []).map((s) => String(s || '').trim()).filter(Boolean);
    const parents = (prefs.newsletterLabelParents || []).map((s) => String(s || '').replace(/\/+$/, '').trim()).filter(Boolean);
    const set = {};
    explicit.forEach((n) => { set[n] = true; });
    if (parents.length > 0) {
      const allNames = GmailApp.getUserLabels().map((l) => l.getName());
      parents.forEach((prefix) => {
        allNames.forEach((n) => {
          if (n === prefix || n.indexOf(prefix + '/') === 0) set[n] = true;
        });
      });
    }
    return Object.keys(set);
  }

  /**
   * Builds the "where to look" part of a Gmail search from user prefs.
   * prefs.newsletterLabels — individual tags
   * prefs.newsletterLabelParents — include whole subtrees under these prefixes
   * prefs.gmailCategoryTabs — 'promotions' | 'updates' | 'forums' | 'social'
   * prefs.scanPrimaryMisc — also match heuristic signals in Primary / Inbox
   */
  function buildInboxScopeQuery(prefs) {
    prefs = prefs || {};
    const orParts = [];

    getExpandedNewsletterLabelNames(prefs).forEach((l) => {
      const q = formatLabelForQuery(l);
      if (q) orParts.push(q);
    });

    (prefs.gmailCategoryTabs || []).forEach((t) => {
      const q = CATEGORY_TAB_QUERY[t];
      if (q) orParts.push(q);
    });

    const bodySignals =
      '(unsubscribe OR "view in browser" OR "manage subscription" OR "list-unsubscribe" OR ' +
      '"email preferences" OR "update your preferences" OR newsletter OR digest OR boletín OR ' +
      '"darse de baja" OR "cancelar suscripción")';

    if (prefs.scanPrimaryMisc !== false) {
      orParts.push('((category:primary OR in:inbox) ' + bodySignals + ')');
    }

    if (orParts.length === 0) {
      return bodySignals;
    }
    return '(' + orParts.join(' OR ') + ')';
  }

  // ── Message retrieval ──────────────────────────────────────────────────────

  function searchMessages(query, maxResults) {
    const limit   = Math.min(maxResults || CONFIG.LIMITS.GMAIL_SEARCH_MAX, CONFIG.LIMITS.GMAIL_SEARCH_MAX);
    const threads = GmailApp.search(query, 0, Math.ceil(limit / 1));
    const messages = [];
    for (const thread of threads) {
      const msgs = thread.getMessages();
      for (const msg of msgs) {
        messages.push(msg);
        if (messages.length >= limit) return messages;
      }
    }
    return messages;
  }

  function estimateCount(query) {
    const threads = GmailApp.search(query, 0, 500);
    return threads.length;
  }

  // ── RFC header names for GmailMessage.getHeader ───────────────────────────

  function _headerNameFromLowerKey(lowerKey) {
    return lowerKey.split('-').map((s) => s.charAt(0).toUpperCase() + s.slice(1)).join('-');
  }

  // ── Newsletter detection ───────────────────────────────────────────────────

  // options.trustedLabelNames — if the thread has any of these user labels, treat as newsletter.
  function detectNewsletter(message, options) {
    options = options || {};
    const trusted = options.trustedLabelNames || [];
    const signals = [];
    let score = 0;

    if (trusted.length > 0) {
      const names = message.getThread().getLabels().map((l) => l.getName());
      for (let i = 0; i < trusted.length; i++) {
        if (names.indexOf(trusted[i]) !== -1) {
          return { isNewsletter: true, score: 10, signals: ['trusted-user-label'] };
        }
      }
    }

    CONFIG.DETECTION.HEADERS_POSITIVE.forEach((h) => {
      const val = message.getHeader(_headerNameFromLowerKey(h));
      if (val && String(val).trim()) {
        signals.push('header:' + h);
        score += 2;
      }
    });

    const precedence = message.getHeader('Precedence');
    if (precedence && CONFIG.DETECTION.PRECEDENCE_BULK.some((v) => precedence.toLowerCase().includes(v))) {
      signals.push('precedence:bulk');
      score += 1;
    }

    const subject = message.getSubject() || '';
    CONFIG.DETECTION.SUBJECT_PATTERNS.forEach((re) => {
      if (re.test(subject)) {
        signals.push('subject:' + re.source);
        score += 1;
      }
    });

    const from = message.getFrom() || '';
    CONFIG.DETECTION.SENDER_PATTERNS.forEach((re) => {
      if (re.test(from)) {
        signals.push('sender:' + re.source);
        score += 1;
      }
    });

    try {
      const plain = message.getPlainBody() || '';
      if (/unsubscribe|manage\s+preferences|email\s+preferences|darse\s+de\s+baja|cancelar\s+suscrip/i.test(plain)) {
        signals.push('body:subscription-footer');
        score += 1;
      }
    } catch (_) {}

    return {
      isNewsletter: score >= CONFIG.DETECTION.MIN_SCORE_THRESHOLD,
      score,
      signals,
    };
  }

  // ── Metadata extraction ───────────────────────────────────────────────────

  function extractMetadata(message) {
    const from        = message.getFrom() || '';
    const senderEmail = _parseEmail(from);
    const sourceName  = _parseDisplayName(from) || senderEmail.split('@')[1] || from;

    return {
      messageId:   message.getId(),
      threadId:    message.getThread().getId(),
      subject:     message.getSubject() || '(no subject)',
      sender:      from,
      senderEmail: senderEmail,
      sourceName:  sourceName,
      date:        message.getDate().toISOString(),
      labels:      message.getThread().getLabels().map((l) => l.getName()),
      listId:      message.getHeader('List-Id') || '',
    };
  }

  function getBody(message) {
    let body = '';
    try {
      body = message.getBody();
    } catch (_) {}

    if (!body) {
      const plain = message.getPlainBody() || '';
      body = '<pre style="white-space:pre-wrap">' + _escapeHtml(plain) + '</pre>';
    }
    return body;
  }

  function contentHash(message) {
    const text = (message.getSubject() || '') + (message.getFrom() || '') +
                 message.getDate().toISOString();
    return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, text)
      .map((b) => (b < 0 ? b + 256 : b).toString(16).padStart(2, '0'))
      .join('');
  }

  function extractLinks(htmlBody) {
    const links = [];
    const re = /<a[^>]+href=["']([^"']+)["']/gi;
    let match;
    while ((match = re.exec(htmlBody)) !== null && links.length < 50) {
      const url = match[1];
      if (url.startsWith('http')) links.push(url);
    }
    return links;
  }

  function _parseEmail(from) {
    const match = from.match(/<([^>]+)>/);
    return match ? match[1] : from.trim();
  }

  function _parseDisplayName(from) {
    const match = from.match(/^([^<]+)</);
    return match ? match[1].trim().replace(/^["']|["']$/g, '') : null;
  }

  // Scan inbox for subscription-like emails that aren't under any known newsletter label.
  // existingLabelNames: string[] of label names already managed — used to skip threads.
  // Returns up to 30 senders, sorted by email count descending.
  function scanInboxNewsletters(existingLabelNames) {
    const labeled = new Set(existingLabelNames || []);
    const threads = GmailApp.search(
      'in:inbox (unsubscribe OR "opt out" OR "manage preferences" OR "manage subscription")',
      0, 100
    );
    const senderMap = {};

    threads.forEach(thread => {
      const threadLabels = thread.getLabels().map(l => l.getName());
      if (threadLabels.some(l => labeled.has(l))) return;

      const msg = thread.getMessages().slice(-1)[0];
      if (!msg) return;

      const from       = msg.getFrom();
      const emailMatch = from.match(/<(.+?)>/);
      const senderEmail = emailMatch ? emailMatch[1].trim() : from.trim();
      const senderName  = (emailMatch
        ? from.replace(/<[^>]+>/, '').trim().replace(/^["']|["']$/g, '')
        : from.split('@')[0]
      ).trim() || senderEmail;

      if (!senderEmail.includes('@')) return;

      if (senderMap[senderEmail]) {
        senderMap[senderEmail].count++;
      } else {
        senderMap[senderEmail] = {
          email:   senderEmail,
          name:    senderName,
          count:   1,
          subject: msg.getSubject(),
          date:    msg.getDate().toISOString(),
        };
      }
    });

    return Object.values(senderMap)
      .sort((a, b) => b.count - a.count)
      .slice(0, 30);
  }

  function _escapeHtml(str) {
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  return {
    listLabels,
    scanInboxNewsletters,
    formatLabelForQuery,
    getExpandedNewsletterLabelNames,
    buildInboxScopeQuery,
    searchMessages,
    estimateCount,
    detectNewsletter,
    extractMetadata,
    getBody,
    contentHash,
    extractLinks,
  };
})();
