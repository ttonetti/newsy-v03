// ─────────────────────────────────────────────────────────────────
// Scheduler.gs – Disparadores automáticos (07:00, 13:00, 20:00)
// ─────────────────────────────────────────────────────────────────

// Llama a esta función UNA VEZ desde el editor de Apps Script para activar los disparadores.
function setupTriggers() {
  const MANAGED = ['morningRun', 'middayRun', 'eveningRun', 'checkNewEmails'];

  // Eliminar disparadores existentes para evitar duplicados
  ScriptApp.getProjectTriggers()
    .filter(t => MANAGED.includes(t.getHandlerFunction()))
    .forEach(t => ScriptApp.deleteTrigger(t));

  ScriptApp.newTrigger('morningRun'   ).timeBased().everyDays(1).atHour(7).nearMinute(0).create();
  ScriptApp.newTrigger('middayRun'    ).timeBased().everyDays(1).atHour(13).nearMinute(0).create();
  ScriptApp.newTrigger('eveningRun'   ).timeBased().everyDays(1).atHour(20).nearMinute(0).create();
  ScriptApp.newTrigger('checkNewEmails').timeBased().everyMinutes(30).create();

  Logger.log('✅ Disparadores configurados: 07:00, 13:00, 20:00 + cada 30 min');
}

// ── Entry points para los triggers ───────────────────────────────

function morningRun() { processAll('morning'); }
function middayRun()  { processAll('midday');  }
function eveningRun() { processAll('evening'); }

// ── Comprobación de newsletters nuevas (cada 30 min) ─────────────

function checkNewEmails() {
  const props     = PropertiesService.getScriptProperties();
  const lastStr   = props.getProperty('LAST_NL_CHECK');
  const lastCheck = lastStr ? new Date(lastStr) : new Date(Date.now() - 31 * 60 * 1000);
  const prefix    = getNewsletterPrefix_();

  const newNls = [];
  getAllNewsletterLabels_().forEach(labelName => {
    try {
      const label = GmailApp.getUserLabelByName(labelName);
      if (!label) return;
      label.getThreads(0, 10).forEach(thread => {
        thread.getMessages().forEach(msg => {
          if (msg.getDate() > lastCheck && !isNewsletterProcessed(msg.getId())) {
            newNls.push(labelName.replace(prefix + '/', '').replace(prefix, 'General'));
          }
        });
      });
    } catch (e) {
      Logger.log('checkNewEmails (' + labelName + '): ' + e.message);
    }
  });

  props.setProperty('LAST_NL_CHECK', new Date().toISOString());

  if (newNls.length) {
    const unique = [...new Set(newNls)];
    Logger.log('📬 Newsletters nuevas: ' + unique.join(', '));
    notifyNewNewsletters(newNls.length, unique);
  } else {
    Logger.log('checkNewEmails: sin novedades');
  }
}

// ── Proceso completo de una edición ──────────────────────────────

function processAll(edition) {
  Logger.log('▶ Iniciando edición: ' + edition);

  // 1. Leer newsletters nuevas de Gmail
  const rawNewsletters = fetchNewsletters();
  Logger.log('   Newsletters nuevas: ' + rawNewsletters.length);
  if (!rawNewsletters.length) {
    Logger.log('   Sin newsletters nuevas. Fin.');
    return;
  }

  // 2. Procesar cada newsletter
  const processed = [];
  rawNewsletters.forEach(nl => {

    // Scraping de artículos vinculados
    const articles = nl.links
      .map(url => scrapeArticle(url))
      .filter(a => a.title || a.content);

    // Resumen con IA
    const summaryObj  = summarizeNewsletter(nl, articles);
    const summaryText = summaryObj
      ? summaryObj.main_topic + '. ' + (summaryObj.key_points || []).join('. ')
      : '';

    // Guardar artículos: metadata en Sheets + HTML completo en Drive
    articles.forEach(a => {
      const articlePath = saveArticleToFile(a, nl.source);
      saveArticle({
        newsletter_id  : nl.gmail_id,
        url            : a.url,
        title          : a.title,
        content_summary: (a.content || a.description || '').substring(0, 500),
        image_url      : a.image_url,
        date           : nl.date,
        topics         : summaryObj?.topics || [],
        html_path      : articlePath,
      });
    });

    // Backup en Google Drive
    const htmlPath = saveNewsletterToFile(nl);

    // Guardar en la base de datos
    saveNewsletter({ ...nl, summary: summaryText, html_path: htmlPath });

    processed.push({ ...nl, summary: summaryText, summary_obj: summaryObj });
  });

  // 3. Detectar hot topics entre todas las newsletters del día
  if (processed.length >= 2) processHotTopics(processed);

  // 4. Generar el periódico de esta edición
  const newspaper = generateNewspaper(edition);
  Logger.log('✅ Edición ' + edition + ' completada. Periódico id: ' + (newspaper?.id || 'n/a'));

  // Enviar por email y notificar a Slack
  if (newspaper && newspaper.html) {
    sendNewspaperEmail_(edition, newspaper.html);
    notifyNewspaper(edition, newspaper.driveUrl || '', '');
  }
}
