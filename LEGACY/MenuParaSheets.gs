// ─────────────────────────────────────────────────────────────────
// MenuParaSheets.gs
//
// INSTRUCCIONES: Este archivo NO va en el proyecto principal.
// Pégalo en el editor de Scripts DEL PROPIO SHEETS:
//   1. Abre "NEWS BOT – Base de datos" en Google Sheets
//   2. Extensiones > Apps Script
//   3. Borra el código que haya y pega este archivo completo
//   4. Rellena WEB_APP_URL con la URL de tu web app
//   5. Guarda (Ctrl+S) y recarga el Sheets
// ─────────────────────────────────────────────────────────────────

const WEB_APP_URL = 'YOUR_WEB_APP_URL_HERE'; // → la URL que aparece al desplegar la web app

// Se ejecuta automáticamente al abrir el Sheets
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('📰 NEWS BOT')
    .addItem('▶ Ejecutar ahora',          'menuEjecutarAhora')
    .addSeparator()
    .addItem('☀️ Generar edición mañana',  'menuManana')
    .addItem('🌤️ Generar edición mediodía','menuMediodia')
    .addItem('🌙 Generar edición noche',   'menuNoche')
    .addSeparator()
    .addItem('📦 Iniciar backfill histórico', 'menuStartBackfill')
    .addItem('📊 Ver progreso backfill',      'menuBackfillProgress')
    .addItem('⛔ Parar backfill',             'menuStopBackfill')
    .addSeparator()
    .addItem('⚙️ Activar horarios automáticos', 'menuActivarHorarios')
    .addItem('🌐 Abrir dashboard',              'menuAbrirDashboard')
    .addToUi();
}

// ── Acciones ─────────────────────────────────────────────────────

function menuEjecutarAhora()   { llamar_('runNow');         }
function menuManana()          { llamar_('runEdicion', { edition: 'morning' }); }
function menuMediodia()        { llamar_('runEdicion', { edition: 'midday'  }); }
function menuNoche()           { llamar_('runEdicion', { edition: 'evening' }); }
function menuStartBackfill()   { llamar_('startBackfill');  }
function menuStopBackfill()    { llamar_('stopBackfill');   }
function menuActivarHorarios() { llamar_('setupTriggers');  }

function menuBackfillProgress() {
  llamar_('getBackfillProgress', {}, true);
}

function menuAbrirDashboard() {
  const ui  = SpreadsheetApp.getUi();
  const url = WEB_APP_URL;
  ui.showModelessDialog(
    HtmlService.createHtmlOutput(
      '<script>window.open("' + url + '","_blank");google.script.host.close();</script>'
    ),
    'Abriendo dashboard...'
  );
}

// ── Helper: llama a la web app y muestra el resultado ────────────

function llamar_(action, extra, showResult) {
  const ui = SpreadsheetApp.getUi();

  if (!WEB_APP_URL || WEB_APP_URL === 'YOUR_WEB_APP_URL_HERE') {
    ui.alert('⚠️ Falta configurar WEB_APP_URL en el código. Despliega la web app primero.');
    return;
  }

  try {
    const payload = Object.assign({ action: action }, extra || {});
    const resp    = UrlFetchApp.fetch(WEB_APP_URL, {
      method     : 'POST',
      contentType: 'application/json',
      payload    : JSON.stringify(payload),
      headers    : { 'Authorization': 'Bearer ' + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true,
    });

    const data = JSON.parse(resp.getContentText());

    if (data.error) {
      ui.alert('❌ Error: ' + data.error);
      return;
    }

    if (showResult) {
      // Para backfill progress mostramos detalle
      const msg = data.isDone
        ? '✅ Backfill completado.\n' + data.done + '/' + data.total + ' fuentes.'
        : '⏳ En curso: ' + data.done + '/' + data.total + ' fuentes completadas.\n\n'
          + 'Pendientes:\n' + (data.pending || []).slice(0, 10).join('\n');
      ui.alert('📊 Progreso del Backfill', msg, ui.ButtonSet.OK);
    } else {
      ui.alert('✅ Listo', action + ' ejecutado correctamente.', ui.ButtonSet.OK);
    }

  } catch (e) {
    ui.alert('❌ Error de conexión: ' + e.message);
  }
}
