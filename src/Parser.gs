// ============================================================
// Parser.gs — Email HTML parsing, link extraction, safety checks
// ============================================================

const Parser = (() => {

  // Known malicious/tracking domains to flag (not block — just flag)
  const SUSPICIOUS_PATTERNS = [
    /^javascript:/i,
    /data:text\/html/i,
    /vbscript:/i,
  ];

  // Known safe newsletter platforms (links from these are whitelisted)
  const SAFE_DOMAINS = new Set([
    'substack.com', 'mailchimp.com', 'convertkit.com', 'beehiiv.com',
    'ghost.org', 'revue.co', 'buttondown.email', 'tinyletter.com',
    'google.com', 'github.com', 'twitter.com', 'x.com', 'linkedin.com',
    'youtube.com', 'medium.com', 'notion.so',
  ]);

  function _decodeBase64(str) {
    try {
      return Utilities.newBlob(Utilities.base64DecodeWebSafe(str)).getDataAsString();
    } catch {
      try { return Utilities.newBlob(Utilities.base64Decode(str)).getDataAsString(); }
      catch { return ''; }
    }
  }

  function _extractHeader(headers, name) {
    const h = headers.find(h => h.name.toLowerCase() === name.toLowerCase());
    return h ? h.value : '';
  }

  function _parseFromHeader(fromHeader) {
    // "Name <email>" or just "email"
    const match = fromHeader.match(/^(.*?)\s*<([^>]+)>$/);
    if (match) return { name: match[1].replace(/"/g, '').trim(), email: match[2].trim() };
    return { name: '', email: fromHeader.trim() };
  }

  function _getMessageHtml(payload) {
    if (!payload) return '';

    // Direct HTML part
    if (payload.mimeType === 'text/html' && payload.body?.data) {
      return _decodeBase64(payload.body.data);
    }

    // Multipart — find HTML recursively
    if (payload.parts) {
      for (const part of payload.parts) {
        const html = _getMessageHtml(part);
        if (html) return html;
      }
    }

    return '';
  }

  function _getMessageText(payload) {
    if (!payload) return '';
    if (payload.mimeType === 'text/plain' && payload.body?.data) {
      return _decodeBase64(payload.body.data);
    }
    if (payload.parts) {
      for (const part of payload.parts) {
        const text = _getMessageText(part);
        if (text) return text;
      }
    }
    return '';
  }

  // Extracts all href links from HTML using regex (no DOM in GAS)
  function extractLinks(html) {
    if (!html) return [];
    const linkRegex = /href\s*=\s*["']([^"']+)["']/gi;
    const links = [];
    let match;
    while ((match = linkRegex.exec(html)) !== null) {
      const url = match[1].trim();
      if (url && !url.startsWith('#') && !url.startsWith('mailto:')) {
        links.push(url);
      }
    }
    // Deduplicate
    return [...new Set(links)];
  }

  // Extracts image src URLs
  function extractImages(html) {
    if (!html) return [];
    const imgRegex = /src\s*=\s*["']([^"']+)["']/gi;
    const imgs = [];
    let match;
    while ((match = imgRegex.exec(html)) !== null) {
      const src = match[1].trim();
      if (src && src.startsWith('http')) imgs.push(src);
    }
    return [...new Set(imgs)];
  }

  // Basic safety check: flags URLs that look malicious
  function checkLinkSafety(url) {
    if (!url) return { safe: false, reason: 'empty' };
    for (const pattern of SUSPICIOUS_PATTERNS) {
      if (pattern.test(url)) return { safe: false, reason: 'suspicious_protocol' };
    }
    try {
      const domain = url.replace(/^https?:\/\//, '').split('/')[0].split('?')[0].toLowerCase();
      return { safe: true, domain, trusted: SAFE_DOMAINS.has(domain) };
    } catch {
      return { safe: true, domain: 'unknown', trusted: false };
    }
  }

  // Returns only safe links (filters out javascript:, data:, vbscript:)
  function getSafeLinks(html) {
    return extractLinks(html).filter(url => checkLinkSafety(url).safe);
  }

  // Strip HTML tags for word counting and plain text
  function stripHtml(html) {
    if (!html) return '';
    return html
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function countWords(text) {
    if (!text) return 0;
    return text.split(/\s+/).filter(w => w.length > 0).length;
  }

  // ——————————— Main parsing function ———————————

  // Parses a full Gmail message object (from Gmail Advanced Service)
  // and returns a structured newsletter record ready for DB + Drive
  function parseGmailMessage(msg, topic) {
    try {
      const headers = msg.payload?.headers || [];
      const subject = _extractHeader(headers, 'Subject') || '(sin asunto)';
      const fromRaw = _extractHeader(headers, 'From') || '';
      const { name: fromName, email: fromEmail } = _parseFromHeader(fromRaw);
      const dateHeader = _extractHeader(headers, 'Date') || '';
      const receivedDate = dateHeader ? new Date(dateHeader).toISOString() : new Date().toISOString();
      const messageId = _extractHeader(headers, 'Message-ID') || '';

      const rawHtml = _getMessageHtml(msg.payload);
      const rawText = rawHtml ? stripHtml(rawHtml) : _getMessageText(msg.payload);

      const links = getSafeLinks(rawHtml);
      const images = extractImages(rawHtml);
      const wordCount = countWords(rawText);

      return {
        gmailId: msg.id,
        threadId: msg.threadId,
        subject,
        fromEmail,
        fromName,
        receivedDate,
        messageId,
        topicId: topic.id,
        topicLabel: topic.labelName,
        topicPath: topic.fullPath || topic.labelName,
        rawHtml,
        wordCount,
        linkCount: links.length,
        hasImages: images.length > 0,
        links,
        summary: '',
        isProcessed: false,
      };
    } catch (e) {
      Database.log('PARSE_ERROR', `parseGmailMessage failed for msg ${msg?.id}: ${e.message}`);
      return null;
    }
  }

  return {
    parseGmailMessage,
    extractLinks,
    extractImages,
    checkLinkSafety,
    getSafeLinks,
    stripHtml,
    countWords,
  };
})();
