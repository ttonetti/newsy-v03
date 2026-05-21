// ─────────────────────────────────────────────────────────────────
// LabelManager.gs – Gestión de etiquetas y filtros de Gmail
// REQUIERE: Gmail API activada en Servicios (editor GAS → + Servicios → Gmail API)
// ─────────────────────────────────────────────────────────────────

// ── API dinámica (llamada desde el dashboard) ─────────────────────

function addNewsletter(name, senderEmail) {
  if (!name) throw new Error('El nombre es obligatorio');
  const labelName = getNewsletterPrefix_() + '/' + name.trim();

  // 1. Crear etiqueta en Gmail si no existe
  if (!GmailApp.getUserLabelByName(labelName)) {
    GmailApp.createLabel(labelName);
    Logger.log('✅ Etiqueta creada: ' + labelName);
  }

  // 2. Crear filtro si se aportó remitente (requiere Gmail API activada)
  let filterCreated = false;
  let filterError   = null;
  if (senderEmail && senderEmail.trim()) {
    try {
      const allLabels = Gmail.Users.Labels.list('me').labels || [];
      const labelObj  = allLabels.find(l => l.name === labelName);
      if (labelObj) {
        Gmail.Users.Settings.Filters.create({
          criteria: { from: senderEmail.trim() },
          action  : {
            addLabelIds   : [labelObj.id],
            removeLabelIds: ['INBOX'],   // archivar: salta la bandeja de entrada
          },
        }, 'me');
        filterCreated = true;
        Logger.log('✅ Filtro creado: ' + senderEmail + ' → ' + labelName);
      }
    } catch(e) {
      filterError = e.message;
      Logger.log('⚠️ Filtro no creado: ' + e.message);
    }
  }

  // 3. Persistir en Settings
  const custom = getCustomNewsletters_();
  if (!custom.find(c => c.label === labelName)) {
    custom.push({ label: labelName, sender: senderEmail || '' });
    setSetting('CUSTOM_NEWSLETTERS', JSON.stringify(custom));
  }

  return { ok: true, label: labelName, filterCreated, filterError };
}

function removeNewsletter(labelName) {
  // 1. Eliminar filtro(s) asociados a esa etiqueta
  try {
    const allLabels = Gmail.Users.Labels.list('me').labels || [];
    const labelObj  = allLabels.find(l => l.name === labelName);
    if (labelObj) {
      const filters = Gmail.Users.Settings.Filters.list('me').filter || [];
      filters.forEach(f => {
        if ((f.action.addLabelIds || []).includes(labelObj.id)) {
          Gmail.Users.Settings.Filters.remove('me', f.id);
          Logger.log('🗑 Filtro eliminado: ' + f.id);
        }
      });
    }
  } catch(e) {
    Logger.log('⚠️ Error eliminando filtro: ' + e.message);
  }

  // 2. Quitar de Settings
  const custom = getCustomNewsletters_().filter(c => c.label !== labelName);
  setSetting('CUSTOM_NEWSLETTERS', JSON.stringify(custom));

  Logger.log('🗑 Suscripción eliminada: ' + labelName);
  return { ok: true };
}

function listAllNewsletters() {
  const custom      = getCustomNewsletters_();
  const customMap   = {};
  custom.forEach(c => { customMap[c.label] = c.sender; });

  // Etiquetas fijas de Config.gs
  const fixed = NEWSLETTER_LABELS.map(l => ({
    label   : l,
    name    : l.replace('Newsletters/', ''),
    sender  : customMap[l] || '',
    isCustom: false,
  }));

  // Etiquetas añadidas dinámicamente que no están en Config
  const extra = custom
    .filter(c => !NEWSLETTER_LABELS.includes(c.label))
    .map(c => ({
      label   : c.label,
      name    : c.label.replace('Newsletters/', ''),
      sender  : c.sender,
      isCustom: true,
    }));

  return [...fixed, ...extra].sort((a, b) => a.name.localeCompare(b.name));
}

// ── Helper compartido (usado por GmailReader y Backfill) ──────────

function getAllNewsletterLabels_() {
  const prefix = getNewsletterPrefix_();
  const custom = getCustomNewsletters_().map(c => c.label);
  const fixed  = prefix === 'Newsletters'
    ? NEWSLETTER_LABELS
    : NEWSLETTER_LABELS.map(l => l.replace(/^Newsletters\//, prefix + '/'));
  return [...new Set([...fixed, ...custom])];
}

function getCustomNewsletters_() {
  try { return JSON.parse(getSetting('CUSTOM_NEWSLETTERS', '[]')); }
  catch(e) { return []; }
}

// ── Setup masivo inicial (ejecutar una sola vez desde el editor) ───

function createNewslettersLabels() {
  getAllNewsletterLabels_().forEach(labelName => {
    if (!GmailApp.getUserLabelByName(labelName)) {
      GmailApp.createLabel(labelName);
      Logger.log('✅ Creada: ' + labelName);
    } else {
      Logger.log('ℹ️ Ya existe: ' + labelName);
    }
  });
  Logger.log('🚀 Etiquetas listas.');
}

// ── Importar etiquetas Newsletters/* ya existentes en Gmail ──────
function importGmailLabels() {
  // GmailApp.getUserLabels() no requiere el servicio avanzado Gmail API
  const prefix         = getNewsletterPrefix_();
  const allGmailLabels = GmailApp.getUserLabels();
  const existing       = new Set(getAllNewsletterLabels_());
  const custom         = getCustomNewsletters_();
  const imported       = [];

  allGmailLabels.forEach(l => {
    const name = l.getName();
    if (!name.startsWith(prefix + '/')) return;
    if (existing.has(name)) return;
    custom.push({ label: name, sender: '' });
    existing.add(name);
    imported.push(name.replace(prefix + '/', ''));
  });

  if (imported.length) setSetting('CUSTOM_NEWSLETTERS', JSON.stringify(custom));
  return { imported, count: imported.length };
}

// ── Escanear inbox en busca de newsletters sin etiquetar ──────────
function scanInboxNewsletters() {
  const labeled = new Set(getAllNewsletterLabels_());
  const threads = GmailApp.search(
    'in:inbox (unsubscribe OR "opt out" OR "manage preferences")', 0, 100
  );
  const senderMap = {};

  threads.forEach(thread => {
    const threadLabels = thread.getLabels().map(l => l.getName());
    if (threadLabels.some(l => labeled.has(l))) return;

    const msg = thread.getMessages().slice(-1)[0];
    if (!msg) return;

    const from = msg.getFrom();
    const emailMatch = from.match(/<(.+?)>/);
    const senderEmail = emailMatch ? emailMatch[1].trim() : from.trim();
    const senderName = (emailMatch
      ? from.replace(/<[^>]+>/, '').trim().replace(/^["']|["']$/g, '')
      : from.split('@')[0]
    ).trim() || senderEmail;

    if (!senderEmail.includes('@')) return;

    if (senderMap[senderEmail]) {
      senderMap[senderEmail].count++;
    } else {
      senderMap[senderEmail] = {
        email  : senderEmail,
        name   : senderName,
        count  : 1,
        subject: msg.getSubject(),
        date   : msg.getDate().toISOString(),
      };
    }
  });

  return Object.values(senderMap)
    .sort((a, b) => b.count - a.count)
    .slice(0, 30);
}

function createNewslettersFilters() {
  const senderMap = {
    'Newsletters/WSJ'                 : 'access@interactive.wsj.com',
    'Newsletters/HeyGen'              : 'webinar@learn.heygen.com',
    'Newsletters/Live Science'        : 'livescience@smartbrief.com',
    'Newsletters/Better Business World': 'betterbusinessbetterworld@substack.com',
    'Newsletters/Creator Spotlight'   : 'creator-spotlight@mail.beehiiv.com',
    'Newsletters/AI Varios'           : 'thebatch@deeplearning.ai',
    'Newsletters/Superhuman'          : 'superhuman@mail.joinsuperhuman.ai',
    'Newsletters/Futurism'            : 'futurism@mail.beehiiv.com',
    'Newsletters/Storytelling Edge'   : 'storytellingedge@substack.com',
    'Newsletters/Mentes Artificiales' : 'juan@useo.es',
    'Newsletters/Sketchplanations'    : 'sketchplanations@substack.com',
    'Newsletters/Coursera'            : 'no-reply@t.mail.coursera.org',
    'Newsletters/Why We Buy'          : 'kbo@customercamp.co',
    'Newsletters/AI Tool Report'      : 'robotic@substack.com',
    'Newsletters/Searchengine Land'   : 'robotic@substack.com',
    'Newsletters/TechRadar'           : 'techradar@smartbrief.com',
    'Newsletters/Google'              : 'thekeyword-noreply@google.com',
    'Newsletters/Everyday AI'         : 'info@youreverydayai.com',
    'Newsletters/GenAI'               : 'newsletter@genai.works',
    'Newsletters/Medium Daily'        : 'noreply@medium.com',
    'Newsletters/Big Desk'            : 'tyler@mail.bigdeskenergy.com',
    'Newsletters/The Rundown'         : 'bytebytego@substack.com',
    'Newsletters/Exploding Topics'    : 'info@explodingtopics.com',
    'Newsletters/Evolving AI'         : 'evolvingai@mail.beehiiv.com',
    'Newsletters/eLearning Brothers'  : 'info@thegameagency.com',
    'Newsletters/Big Machines'        : 'bigmachines@mail.beehiiv.com',
    'Newsletters/The Edge'            : 'hi@the-edge.xyz',
    'Newsletters/Backlinko'           : 'academy@backlinko.com',
    'Newsletters/The Neuron'          : 'theneuron@newsletter.theneurondaily.com',
    'Newsletters/Bloomberg'           : 'noreply@news.bloomberg.com',
    'Newsletters/TLDR'                : 'dan@tldrnewsletter.com',
    'Newsletters/Adobe'               : 'newsletter@mail.aitoolreport.com',
    'Newsletters/Future Blueprint'    : 'futurism@mail.beehiiv.com',
    'Newsletters/Fei Fei Li'          : 'drfeifei@substack.com',
    'Newsletters/Figma'               : 'announcements@figma.com',
    'Newsletters/Codeacademy'         : 'no-reply@t.mail.coursera.org',
    'Newsletters/Dwarkesh Patel'      : 'dwarkesh+blog@substack.com',
    'Newsletters/Techcrunch'          : 'newsletters@techcrunch.com',
  };

  const allLabels = Gmail.Users.Labels.list('me').labels || [];
  const labelMap  = {};
  allLabels.forEach(l => { labelMap[l.name] = l.id; });

  for (const [labelName, senderEmail] of Object.entries(senderMap)) {
    const labelId = labelMap[labelName];
    if (!labelId) { Logger.log('⚠️ Sin ID para: ' + labelName); continue; }
    try {
      Gmail.Users.Settings.Filters.create({
        criteria: { from: senderEmail },
        action  : { addLabelIds: [labelId], removeLabelIds: ['INBOX'] },
      }, 'me');
      Logger.log('✅ Filtro: ' + senderEmail + ' → ' + labelName);
    } catch(e) {
      Logger.log('❌ Error (' + senderEmail + '): ' + e.message);
    }
  }
  Logger.log('🚀 Filtros listos.');
}
