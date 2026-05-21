// ─────────────────────────────────────────────────────────────────
// GeminiAI.gs – Análisis con Gemini 1.5 Flash + fallback local
// ─────────────────────────────────────────────────────────────────

const GEMINI_MODEL    = 'gemini-1.5-flash';
const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/'
                      + GEMINI_MODEL + ':generateContent';

// ── Llamada base a Gemini ─────────────────────────────────────────

function callGemini_(prompt, maxTokens) {
  if (!GEMINI_API_KEY || GEMINI_API_KEY.includes('PON_TU')) return null;
  try {
    const res = UrlFetchApp.fetch(GEMINI_ENDPOINT + '?key=' + GEMINI_API_KEY, {
      method     : 'post',
      contentType: 'application/json',
      payload    : JSON.stringify({
        contents         : [{ parts: [{ text: prompt }] }],
        generationConfig : { maxOutputTokens: maxTokens || 300, temperature: 0.4 },
      }),
      muteHttpExceptions: true,
    });
    const json = JSON.parse(res.getContentText());
    return json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
  } catch(e) {
    Logger.log('Gemini error: ' + e.message);
    return null;
  }
}

// ── Resumen de newsletter ─────────────────────────────────────────

function summarizeNewsletter(newsletter, articles) {
  const raw  = cleanText_(newsletter.plain_body || newsletter.html_body || '');
  const text = raw.substring(0, 3000);

  // Intentar con Gemini
  const prompt = `Eres el editor de un periódico digital. Resume esta newsletter en español en exactamente 3 puntos clave, cada uno de 1 frase directa y concisa. Sin frases de introducción.

Newsletter de: ${newsletter.source}
Asunto: ${newsletter.subject}
Contenido:
${text}

Responde SOLO con el JSON:
{"summary":"resumen de 2 frases","key_points":["punto 1","punto 2","punto 3"],"main_topic":"tema principal en 3 palabras","topics":["keyword1","keyword2","keyword3"]}`;

  const aiRaw = callClaude_(prompt, 600);
  if (aiRaw) {
    try {
      const match = aiRaw.match(/\{[\s\S]*\}/);
      if (match) {
        const ai = JSON.parse(match[0]);
        return { ...ai, source: newsletter.source };
      }
    } catch(e) {}
  }

  // Fallback local
  const summary  = extractSentences_(text, 3) || newsletter.subject;
  const keywords = extractKeywords_(text, 6);
  return {
    main_topic : newsletter.subject,
    summary    : summary.substring(0, 220),
    key_points : [
      summary.substring(0, 220),
      ...articles.slice(0, 2).map(a => a.title).filter(Boolean),
    ].filter(Boolean),
    why_it_matters: extractSentences_(text, 1) || newsletter.subject,
    topics        : keywords,
  };
}

// ── Hot topics ────────────────────────────────────────────────────

function detectHotTopics(summaries) {
  if (!summaries.length) return [];

  // Intentar con Gemini
  const snippets = summaries.slice(0, 12).map(s =>
    `[${s.source}]: ${s.summary || s.main_topic || ''}`
  ).join('\n');

  const prompt = `Analiza estos resúmenes de newsletters de hoy e identifica los 5 temas más mencionados o relacionados entre varias fuentes. Para cada tema indica qué fuentes lo mencionan.

${snippets}

Responde SOLO con JSON:
[{"topic":"Nombre del tema","sources":["Fuente1","Fuente2"],"consensus":"una frase sobre qué coinciden"},...]`;

  const aiRaw = callClaude_(prompt, 800);
  if (aiRaw) {
    try {
      const match = aiRaw.match(/\[[\s\S]*\]/);
      if (match) {
        const topics = JSON.parse(match[0]);
        return topics.filter(t => t.sources && t.sources.length >= 2).slice(0, 6);
      }
    } catch(e) {}
  }

  // Fallback local por frecuencia de keywords
  return detectHotTopicsLocal_(summaries);
}

function detectHotTopicsLocal_(summaries) {
  const kwSources = {};
  summaries.forEach(s => {
    const text     = cleanText_(s.summary || '');
    const keywords = extractKeywords_(text, 15);
    keywords.forEach(kw => {
      if (!kwSources[kw]) kwSources[kw] = [];
      if (!kwSources[kw].includes(s.source)) kwSources[kw].push(s.source);
    });
  });
  return Object.entries(kwSources)
    .filter(([, srcs]) => srcs.length >= 2)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 6)
    .map(([kw, srcs]) => ({
      topic    : capitalize_(kw),
      sources  : srcs,
      consensus: 'Mencionado por: ' + srcs.join(', '),
    }));
}

// ── Contenido del periódico ───────────────────────────────────────

function generateNewspaperContent(edition, newsletters, hotTopics, userTopics) {
  if (!newsletters.length) return { headline: 'Sin newsletters hoy', editorial: '', sections: [], recommendations: [] };

  const editionName = { morning: 'Mañana', midday: 'Mediodía', evening: 'Noche' }[edition] || edition;
  const summaries   = newsletters.slice(0, 8).map(nl =>
    `[${nl.source}]: ${nl.summary || nl.subject}`
  ).join('\n');

  const prompt = `Eres el redactor jefe de un periódico digital. Con estos resúmenes de newsletters de hoy (edición de ${editionName}), escribe el contenido editorial en español.

${summaries}

Responde SOLO con JSON (sin markdown, sin bloques de código):
{
  "headline": "Titular principal impactante, max 12 palabras",
  "editorial": "Párrafo editorial de 2-3 frases que conecte los temas del día con perspectiva",
  "sections": [
    {"title":"Título sección","content":"2 frases de contenido informativo","source":"Fuente","takeaway":"Una conclusión accionable"}
  ],
  "recommendations": [
    {"title":"Título del artículo recomendado","why":"Por qué leerlo en 1 frase","source":"Fuente"}
  ]
}

Incluye entre 3 y 5 secciones y 3 recomendaciones.`;

  const aiRaw = callClaude_(prompt, 1500, true);
  if (aiRaw) {
    try {
      const match = aiRaw.match(/\{[\s\S]*\}/);
      if (match) return JSON.parse(match[0]);
    } catch(e) {
      Logger.log('Gemini newspaper JSON parse error: ' + e.message);
    }
  }

  // Fallback local
  return generateNewspaperContentLocal_(edition, newsletters, hotTopics);
}

function generateNewspaperContentLocal_(edition, newsletters, hotTopics) {
  const topNl    = newsletters[0];
  const headline = topNl ? topNl.subject + ' — ' + topNl.source : 'Newsletters del día';
  const editorial = newsletters.slice(0, 3)
    .map(nl => '[' + nl.source + '] ' + extractSentences_(cleanText_(nl.summary || nl.subject), 1))
    .filter(Boolean).join(' · ');
  const sections = newsletters.slice(0, 4).map(nl => ({
    title   : nl.subject,
    content : extractSentences_(cleanText_(nl.summary || ''), 2) || 'Newsletter de ' + nl.source,
    source  : nl.source,
    takeaway: '',
  }));
  const recommendations = newsletters
    .filter(nl => nl.links && nl.links.length > 0).slice(0, 3)
    .map(nl => ({ title: nl.subject, why: nl.source, source: nl.source }));
  return { headline, editorial, sections, recommendations };
}

// ── Limpieza de texto ─────────────────────────────────────────────

function cleanText_(text) {
  return String(text || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/#{1,6}\s/g, '')
    .replace(/view\s+in\s+browser/gi, '')
    .replace(/view\s+online/gi, '')
    .replace(/unsubscribe/gi, '')
    .replace(/manage\s+preferences/gi, '')
    .replace(/click\s+here/gi, '')
    .replace(/read\s+more/gi, '')
    .replace(/\[.*?\]\(.*?\)/g, ' ')
    .replace(/!\[.*?\]\(.*?\)/g, ' ')
    .replace(/-{3,}/g, ' ')
    .replace(/_{3,}/g, ' ')
    .replace(/\|/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function extractSentences_(text, n) {
  const sentences = text.match(/[A-ZÁÉÍÓÚ][^.!?]{15,}[.!?]/g) || [];
  return sentences.slice(0, n).join(' ').trim();
}

function extractKeywords_(text, topN) {
  const STOP = new Set([
    'para','como','esto','este','esta','pero','más','con','por','que','una',
    'los','las','del','hay','son','ser','fue','han','tiene','cada','desde',
    'sobre','entre','también','puede','hace','todo','todos','nueva','nuevo',
    'solo','bien','aquí','cuando','donde','cómo','qué','muy','sus',
    'have','your','their','from','will','been','with','this','that','they',
    'were','also','when','what','which','about','there','into','than','then',
    'just','more','only','over','such','some','most','other','after','where',
    'those','these','could','would','should','might','here','while','still',
    'using','used','make','made','know','take','want','need','said','says',
    'year','time','week','days','today','new','get','got','let','via','per',
    'view','image','https','http','www','follow','link','click','read','open',
    'subscribe','browser','email','newsletter','issue','edition','share',
    'forward','manage','preferences','privacy','policy','terms','copyright',
    'rights','reserved','contact','reply','send','button','advertise',
    'sponsor','partner','hire','speak','join','sign','login','free','paid',
    'article','articles','post','posts','story','stories','news','update',
    'people','things','something','nothing','everything','anyone','everyone',
  ]);
  const words = text.toLowerCase()
    .replace(/[^a-záéíóúñü\s]/gi, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 5 && !STOP.has(w) && !/^\d+$/.test(w));
  const freq = {};
  words.forEach(w => { freq[w] = (freq[w] || 0) + 1; });
  return Object.entries(freq)
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([word]) => word);
}

function capitalize_(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : '';
}
