// ─────────────────────────────────────────────────────────────────
// SlackNotifier.gs – Notificaciones a Slack via Incoming Webhook
// Script Property requerida: SLACK_WEBHOOK_URL
// Cómo obtener la URL: api.slack.com → Your Apps → Incoming Webhooks
// ─────────────────────────────────────────────────────────────────

function sendToSlack_(payload) {
  const url = PropertiesService.getScriptProperties().getProperty('SLACK_WEBHOOK_URL');
  if (!url) {
    Logger.log('⚠️ SLACK_WEBHOOK_URL no configurada – notificación Slack omitida');
    return false;
  }
  try {
    const resp = UrlFetchApp.fetch(url, {
      method            : 'post',
      contentType       : 'application/json',
      payload           : JSON.stringify(payload),
      muteHttpExceptions: true,
    });
    if (resp.getResponseCode() !== 200) {
      Logger.log('Slack error ' + resp.getResponseCode() + ': ' + resp.getContentText());
      return false;
    }
    return true;
  } catch (e) {
    Logger.log('Slack fetch error: ' + e.message);
    return false;
  }
}

// ── Newsletters nuevas (trigger de 30 min) ────────────────────────

function notifyNewNewsletters(count, sources) {
  if (!count) return;
  const srcLines = (sources || []).slice(0, 10).map(s => '• ' + s).join('\n');
  const plural   = count === 1;
  sendToSlack_({
    text: '📬 ' + count + ' newsletter' + (plural ? '' : 's') + ' nueva' + (plural ? '' : 's'),
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: '*📬 ' + count + ' newsletter' + (plural ? '' : 's') + ' nueva' + (plural ? '' : 's') + ' recibida' + (plural ? '' : 's') + '*\n' + srcLines,
        },
      },
      {
        type: 'context',
        elements: [{ type: 'plain_text', text: '⏰ ' + new Date().toLocaleString('es-ES') }],
      },
    ],
  });
}

// ── Periódico generado ────────────────────────────────────────────

function notifyNewspaper(edition, driveUrl, headline) {
  const icons  = { morning: '🌅', midday: '☀️', evening: '🌙' };
  const labels = { morning: 'Mañana', midday: 'Mediodía', evening: 'Noche' };
  const icon   = icons[edition]  || '📰';
  const label  = labels[edition] || edition;

  const blocks = [
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: icon + ' *Periódico de ' + label + ' listo*'
            + (headline ? '\n_' + headline + '_' : ''),
      },
    },
  ];

  if (driveUrl) {
    blocks.push({
      type    : 'actions',
      elements: [{
        type : 'button',
        text : { type: 'plain_text', text: '📰 Abrir periódico en Drive' },
        url  : driveUrl,
        style: 'primary',
      }],
    });
  }

  blocks.push({
    type    : 'context',
    elements: [{ type: 'plain_text', text: '⏰ ' + new Date().toLocaleString('es-ES') }],
  });

  sendToSlack_({ text: icon + ' Periódico de ' + label + ' listo', blocks });
}
