// ─────────────────────────────────────────────────────────────────
// GmailReader.gs – Lectura de newsletters via GmailApp (sin IMAP)
// ─────────────────────────────────────────────────────────────────

function fetchNewsletters() {
  const results = [];
  const since   = new Date();
  since.setDate(since.getDate() - FETCH_DAYS_BACK);

  getAllNewsletterLabels_().forEach(labelName => {
    const label = GmailApp.getUserLabelByName(labelName);
    if (!label) {
      Logger.log('Label not found: ' + labelName);
      return;
    }

    const prefix_ = getNewsletterPrefix_();
    const source  = labelName.replace(prefix_ + '/', '').replace(prefix_, 'General') || 'General';
    const threads = label.getThreads(0, 20);

    threads.forEach(thread => {
      thread.getMessages().forEach(message => {
        if (message.getDate() < since) return;

        const gmailId = message.getId();
        if (isNewsletterProcessed(gmailId)) return;

        const htmlBody  = message.getBody();
        const plainBody = message.getPlainBody();

        results.push({
          gmail_id  : gmailId,
          label     : labelName,
          source    : source,
          subject   : message.getSubject(),
          sender    : message.getFrom(),
          date      : message.getDate().toISOString(),
          html_body : htmlBody,
          plain_body: plainBody.substring(0, MAX_CONTENT_LENGTH),
          links     : extractLinks_(htmlBody).slice(0, MAX_LINKS_PER_NEWSLETTER),
          images    : extractImages_(htmlBody),
        });
      });
    });
  });

  Logger.log('Newsletters fetched: ' + results.length);
  return results;
}

// Obtiene el link de unsubscribe del email más reciente de una etiqueta
function getUnsubscribeLink(labelName) {
  try {
    const label = GmailApp.getUserLabelByName(labelName);
    if (!label) return '';
    const threads = label.getThreads(0, 1);
    if (!threads.length) return '';
    const messages = threads[0].getMessages();
    const html = messages[messages.length - 1].getBody();
    return extractUnsubscribeLink_(html);
  } catch(e) {
    Logger.log('getUnsubscribeLink error: ' + e.message);
    return '';
  }
}

function extractUnsubscribeLink_(html) {
  const patterns = [
    /href=["'](https?:\/\/[^"'<>\s]*unsubscribe[^"'<>\s]*)["']/gi,
    /href=["'](https?:\/\/[^"'<>\s]*opt[-_]?out[^"'<>\s]*)["']/gi,
    /href=["'](https?:\/\/[^"'<>\s]*optout[^"'<>\s]*)["']/gi,
    /href=["'](https?:\/\/[^"'<>\s]*remove[^"'<>\s]*)["']/gi,
  ];
  for (const re of patterns) {
    re.lastIndex = 0;
    const m = re.exec(html);
    if (m && m[1].length < 500) return m[1];
  }
  return '';
}

// ── Helpers ───────────────────────────────────────────────────────

function extractLinks_(html) {
  const links    = [];
  const urlRegex = /href=["'](https?:\/\/[^"'\s>]+)["']/gi;
  let match;
  while ((match = urlRegex.exec(html)) !== null) {
    const url = match[1];
    if (!shouldSkipUrl_(url) && !links.includes(url)) links.push(url);
  }
  return links;
}

function extractImages_(html) {
  const imgs   = [];
  const re     = /<img[^>]+src=["'](https?:\/\/[^"'\s>]+)["'][^>]*>/gi;
  let match;
  while ((match = re.exec(html)) !== null) {
    const src = match[1];
    if (!/track|pixel|open\.php|beacon/i.test(src)) imgs.push(src);
    if (imgs.length >= 3) break;
  }
  return imgs;
}

function shouldSkipUrl_(url) {
  const skip = [
    'unsubscribe','optout','opt-out','manage-preferences',
    'click.','track.','email.','list-manage',
    'mailchimp','sendgrid','mailgun','constantcontact',
    'beehiiv','substack.com/r/','view-in-browser',
    'twitter.com','facebook.com','linkedin.com','instagram.com',
    '.jpg','.png','.gif','.jpeg','.webp',
  ];
  return skip.some(p => url.toLowerCase().includes(p));
}
