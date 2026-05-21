// ─────────────────────────────────────────────────────────────────
// Backfill.gs – Procesamiento histórico completo por lotes
//
// Cómo funciona:
//   • Cada lote procesa BATCH_SIZE emails y guarda el progreso.
//   • Un disparador automático llama a backfillBatch() cada minuto.
//   • Cuando termina, elimina el disparador solo.
//   • Es seguro interrumpir y reiniciar: nunca duplica archivos en Drive.
//
// Uso:
//   1. Ejecuta startBackfill()  → arranca el proceso
//   2. Ejecuta getBackfillProgress() en cualquier momento → ver estado
//   3. Ejecuta stopBackfill()   → parar si hace falta
// ─────────────────────────────────────────────────────────────────

const BATCH_SIZE    = 25;   // emails por minuto (ajustar si hay timeouts)
const TRIGGER_EVERY = 1;    // minutos entre lotes

// ── Arrancar ──────────────────────────────────────────────────────

function startBackfill() {
  const props = PropertiesService.getScriptProperties();

  // Inicializar progreso solo si no hay uno en curso
  if (!props.getProperty('BF_PROGRESS')) {
    const initial = {};
    getAllNewsletterLabels_().forEach(l => { initial[labelToSource_(l)] = 0; });
    props.setProperty('BF_PROGRESS', JSON.stringify(initial));
    props.deleteProperty('BF_DONE');
    Logger.log('Backfill inicializado. ' + getAllNewsletterLabels_().length + ' fuentes encontradas.');
  } else {
    Logger.log('Reanudando backfill existente...');
  }

  // Eliminar disparador previo si existe
  clearBackfillTrigger_();

  // Crear disparador que se ejecuta cada minuto
  ScriptApp.newTrigger('backfillBatch')
    .timeBased()
    .everyMinutes(TRIGGER_EVERY)
    .create();

  // Ejecutar primer lote ahora mismo
  backfillBatch();
}

// ── Lote ──────────────────────────────────────────────────────────

function backfillBatch() {
  const props   = PropertiesService.getScriptProperties();
  const t0      = Date.now();
  const MAX_MS  = 5.2 * 60 * 1000; // parar a los 5:12 min para no llegar al límite de 6 min

  let progress;
  try { progress = JSON.parse(props.getProperty('BF_PROGRESS') || '{}'); }
  catch (e) { progress = {}; }

  let totalThisBatch = 0;
  let pendingLabels  = 0;

  for (const labelName of getAllNewsletterLabels_()) {
    if (Date.now() - t0 > MAX_MS) {
      Logger.log('⏱ Límite de tiempo alcanzado. Continuando en el siguiente lote...');
      break;
    }

    const source = labelToSource_(labelName);
    const offset = progress[source];

    if (offset === 'done') continue;
    pendingLabels++;

    const label = GmailApp.getUserLabelByName(labelName);
    if (!label) {
      progress[source] = 'done';
      Logger.log('⚠️ Etiqueta no encontrada: ' + labelName);
      continue;
    }

    const threads = label.getThreads(offset || 0, BATCH_SIZE);

    if (!threads.length) {
      progress[source] = 'done';
      Logger.log('✅ ' + source + ' completada.');
      props.setProperty('BF_PROGRESS', JSON.stringify(progress)); // guardar progreso parcial
      continue;
    }

    let saved = 0;
    threads.forEach(thread => {
      thread.getMessages().forEach(message => {
        if (Date.now() - t0 > MAX_MS) return; // salir si sin tiempo
        try {
          saveNewsletterToFile({
            gmail_id  : message.getId(),
            label     : labelName,
            source    : source,
            subject   : message.getSubject(),
            sender    : message.getFrom(),
            date      : message.getDate().toISOString(),
            html_body : message.getBody(),
            plain_body: message.getPlainBody().substring(0, MAX_CONTENT_LENGTH),
            links     : extractLinks_(message.getBody()).slice(0, MAX_LINKS_PER_NEWSLETTER),
          });
          saved++;
          totalThisBatch++;
        } catch (e) {
          Logger.log('Error guardando email de ' + source + ': ' + e.message);
        }
      });
    });

    // Avanzar offset o marcar como done si fue el último lote
    const newOffset = (offset || 0) + threads.length;
    progress[source] = (threads.length < BATCH_SIZE) ? 'done' : newOffset;

    Logger.log(source + ': ' + newOffset + ' procesados (+' + saved + ' este lote)');

    // Guardar progreso tras cada fuente (seguro ante cortes)
    props.setProperty('BF_PROGRESS', JSON.stringify(progress));

    // Continúa con la siguiente fuente si queda tiempo (el check MAX_MS al inicio del for lo controla)
  }

  // Comprobar si todo está listo
  const allDone = Object.values(progress).every(v => v === 'done');
  if (allDone) {
    props.setProperty('BF_DONE', 'true');
    clearBackfillTrigger_();
    Logger.log('🎉 Backfill completado. Todos los emails históricos guardados en Drive.');
  } else {
    const done    = Object.values(progress).filter(v => v === 'done').length;
    const total   = getAllNewsletterLabels_().length;
    Logger.log('Progreso: ' + done + '/' + total + ' fuentes · ' + totalThisBatch + ' emails este lote.');
  }
}

// ── Ver progreso ──────────────────────────────────────────────────

function getBackfillProgress() {
  const props    = PropertiesService.getScriptProperties();
  const rawProg  = props.getProperty('BF_PROGRESS');
  const progress = rawProg ? JSON.parse(rawProg) : null;
  const isDone   = props.getProperty('BF_DONE') === 'true';
  const isActive = !!ScriptApp.getProjectTriggers().find(t => t.getHandlerFunction() === 'backfillBatch');

  if (!progress) return { started: false, done: 0, total: getAllNewsletterLabels_().length, isDone: false, isActive: false, sources: [] };

  const total = getAllNewsletterLabels_().length;
  const done  = Object.values(progress).filter(v => v === 'done').length;

  const sources = getAllNewsletterLabels_().map(l => {
    const src = labelToSource_(l);
    const val = progress[src];
    let status, emails;
    if (val === 'done')                     { status = 'done';       emails = null; }
    else if (val === undefined || val === 0) { status = 'pending';    emails = 0; }
    else                                     { status = 'processing'; emails = val; }
    return { name: src, status, emails };
  });

  // The active source is the first non-done one
  const active = sources.find(s => s.status !== 'done');

  return { started: true, done, total, isDone, isActive, sources, currentSource: active ? active.name : null };
}

// ── Parar ─────────────────────────────────────────────────────────

function stopBackfill() {
  clearBackfillTrigger_();
  Logger.log('⛔ Backfill detenido. El progreso se ha guardado. Ejecuta startBackfill() para continuar.');
}

function resetBackfill() {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty('BF_PROGRESS');
  props.deleteProperty('BF_DONE');
  clearBackfillTrigger_();
  Logger.log('🔄 Progreso borrado. Ejecuta startBackfill() para empezar de cero.');
}

// ── Helpers ───────────────────────────────────────────────────────

function clearBackfillTrigger_() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'backfillBatch')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

function labelToSource_(labelName) {
  return labelName
    .replace(/^(TETB\/TT - Newsletters\/|Newsletters\/)/, '')
    .replace(/^(TETB\/TT - Newsletters|Newsletters)$/, 'General')
    || 'General';
}
