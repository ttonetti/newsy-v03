// ============================================================
// Digest.gs — Daily newspaper generation (3x/day)
// Creates a Google Doc + sends HTML email
// ============================================================

const Digest = (() => {

  const DIGEST_TYPES = {
    MORNING: 'morning',
    AFTERNOON: 'afternoon',
    EVENING: 'evening',
  };

  function _getNewslettersSince(hoursAgo) {
    const since = new Date(Date.now() - hoursAgo * 60 * 60 * 1000).toISOString();
    const all = Database.getNewsletters({ limit: 100, orderByDate: true });
    return all.filter(nl => nl.receivedDate >= since);
  }

  function _getDigestPeriodNewsletters(digestType) {
    // Morning: newsletters from last 8 hours (overnight)
    // Afternoon: newsletters from last 5 hours
    // Evening: newsletters from last 7 hours (full day catch-up)
    const hours = { morning: 8, afternoon: 5, evening: 7 };
    return _getNewslettersSince(hours[digestType] || 8);
  }

  // ——————————— Email template ———————————

  function _buildEmailHtml(digest, digestType, newsletters, googleDocUrl) {
    const typeEmoji = { morning: '☀️', afternoon: '🌤️', evening: '🌙' };
    const typeLabel = { morning: 'Resumen de la Mañana', afternoon: 'Resumen de la Tarde', evening: 'Resumen de la Noche' };
    const today = new Date().toLocaleDateString('es-ES', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

    const nlList = newsletters.slice(0, 10).map(nl => `
      <tr>
        <td style="padding:12px 0; border-bottom:1px solid #2C2C2E;">
          <div style="font-size:13px; color:#8E8E93; margin-bottom:4px;">${nl.topicLabel} · ${new Date(nl.receivedDate).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</div>
          <div style="font-size:16px; font-weight:600; color:#FFFFFF; margin-bottom:4px;">${nl.subject}</div>
          <div style="font-size:13px; color:#EBEBF5; opacity:0.6;">${nl.fromName || nl.fromEmail}</div>
          ${nl.summary ? `<div style="font-size:14px; color:#EBEBF5; opacity:0.8; margin-top:8px; line-height:1.5;">${nl.summary}</div>` : ''}
        </td>
      </tr>`).join('');

    return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>NEWSY — ${typeLabel[digestType]}</title>
</head>
<body style="margin:0; padding:0; background:#000000; font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text',system-ui,sans-serif;">
  <div style="max-width:600px; margin:0 auto; padding:24px 16px;">

    <!-- Header -->
    <div style="text-align:center; padding:32px 0 24px;">
      <div style="font-size:11px; letter-spacing:0.12em; text-transform:uppercase; color:#8E8E93; margin-bottom:8px;">
        ${today}
      </div>
      <div style="font-size:40px; font-weight:700; letter-spacing:-0.02em; color:#FFFFFF;">
        NEWSY
      </div>
      <div style="font-size:16px; color:#8E8E93; margin-top:4px;">
        ${typeEmoji[digestType]} ${typeLabel[digestType]}
      </div>
    </div>

    <!-- Divider -->
    <div style="height:1px; background:linear-gradient(to right, transparent, #48484A, transparent); margin:0 0 32px;"></div>

    <!-- Digest Content -->
    <div style="background:#1C1C1E; border-radius:16px; padding:24px; margin-bottom:24px;">
      <div style="font-size:15px; line-height:1.6; color:#EBEBF5;">
        ${digest}
      </div>
    </div>

    <!-- Newsletter List -->
    ${newsletters.length > 0 ? `
    <div style="margin-bottom:24px;">
      <div style="font-size:11px; letter-spacing:0.08em; text-transform:uppercase; color:#636366; margin-bottom:16px;">
        ${newsletters.length} newsletter${newsletters.length > 1 ? 's' : ''} recibida${newsletters.length > 1 ? 's' : ''}
      </div>
      <table width="100%" cellpadding="0" cellspacing="0">
        ${nlList}
      </table>
    </div>` : ''}

    <!-- CTA Button -->
    ${googleDocUrl ? `
    <div style="text-align:center; margin:32px 0;">
      <a href="${googleDocUrl}"
         style="display:inline-block; background:#0A84FF; color:#FFFFFF; font-size:15px; font-weight:600;
                padding:14px 28px; border-radius:12px; text-decoration:none; letter-spacing:-0.01em;">
        Ver en Drive →
      </a>
    </div>` : ''}

    <!-- Footer -->
    <div style="text-align:center; padding:24px 0; border-top:1px solid #2C2C2E; margin-top:16px;">
      <div style="font-size:12px; color:#636366;">
        NEWSY · Tu hemeroteca personal de newsletters
      </div>
    </div>

  </div>
</body>
</html>`;
  }

  // ——————————— Main generate function ———————————

  function generate(digestType = DIGEST_TYPES.MORNING) {
    if (!ClaudeAPI.isAvailable()) {
      throw new Error('Claude API key not configured. Add CLAUDE_API_KEY in Script Properties.');
    }

    const newsletters = _getDigestPeriodNewsletters(digestType);
    if (newsletters.length === 0) {
      Database.log('DIGEST_SKIP', `No new newsletters for ${digestType} digest`);
      return { skipped: true, reason: 'No new newsletters' };
    }

    // Summarize any newsletters that don't have summaries yet
    newsletters.forEach(nl => {
      if (!nl.summary && nl.wordCount > 50) {
        try {
          const summary = ClaudeAPI.summarize(nl.subject, {
            subject: nl.subject, fromName: nl.fromName, topicLabel: nl.topicLabel
          });
          nl.summary = summary;
        } catch (e) {
          Database.log('SUMMARIZE_ERROR', `Failed to summarize ${nl.subject}: ${e.message}`);
        }
      }
    });

    // Generate the editorial digest
    const digestContent = ClaudeAPI.generateDigest(newsletters, digestType);

    // Create Google Doc
    const today = new Date().toISOString().split('T')[0];
    const typeLabel = { morning: 'Mañana', afternoon: 'Tarde', evening: 'Noche' };
    const docTitle = `NEWSY ${today} — ${typeLabel[digestType] || digestType}`;

    let docId = '', docUrl = '';
    try {
      const { docId: dId, docUrl: dUrl } = DriveManager.createDigestDoc(docTitle, digestContent);
      docId = dId;
      docUrl = dUrl;
    } catch (e) {
      Database.log('DIGEST_DOC_ERROR', `Failed to create Doc: ${e.message}`);
    }

    // Send email
    const emailTo = Config.get('EMAIL_TO');
    const topics = [...new Set(newsletters.map(nl => nl.topicLabel))];
    let emailSent = false;

    if (emailTo) {
      try {
        const htmlEmail = _buildEmailHtml(digestContent, digestType, newsletters, docUrl);
        MailApp.sendEmail({
          to: emailTo,
          subject: `📰 NEWSY ${docTitle}`,
          htmlBody: htmlEmail,
        });
        emailSent = true;
        Database.log('DIGEST_EMAIL_SENT', `Digest email sent to ${emailTo}`);
      } catch (e) {
        Database.log('DIGEST_EMAIL_ERROR', `Failed to send email: ${e.message}`);
      }
    }

    // Record in DB
    Database.insertDigest({
      date: today,
      type: digestType,
      googleDocId: docId,
      googleDocUrl: docUrl,
      emailSent,
      sentAt: emailSent ? new Date().toISOString() : '',
      newsletterCount: newsletters.length,
      topicsCovered: topics,
    });

    Database.log('DIGEST_DONE', `${digestType} digest generated: ${newsletters.length} newsletters, doc: ${docUrl}`);
    return { ok: true, newsletterCount: newsletters.length, docUrl, emailSent };
  }

  return { generate, DIGEST_TYPES };
})();
