// ============================================================
// ClaudeAPI.gs — Anthropic Claude API integration
// API key stored in Script Properties (CLAUDE_API_KEY).
// Uses prompt caching headers for efficiency.
// ============================================================

const ClaudeAPI = (() => {
  const ENDPOINT = 'https://api.anthropic.com/v1/messages';
  const API_VERSION = '2023-06-01';

  function _headers() {
    const key = Config.getSecret('CLAUDE_API_KEY');
    if (!key) throw new Error('CLAUDE_API_KEY not set in Script Properties.');
    return {
      'x-api-key': key,
      'anthropic-version': API_VERSION,
      'anthropic-beta': 'prompt-caching-2024-07-31',
      'Content-Type': 'application/json',
    };
  }

  function _call(messages, systemPrompt, options = {}) {
    const model = Config.get('CLAUDE_MODEL') || 'claude-sonnet-4-6';
    const maxTokens = options.maxTokens || 1024;

    const body = {
      model,
      max_tokens: maxTokens,
      messages,
    };

    if (systemPrompt) {
      body.system = [
        {
          type: 'text',
          text: systemPrompt,
          cache_control: { type: 'ephemeral' }, // prompt caching
        }
      ];
    }

    const response = UrlFetchApp.fetch(ENDPOINT, {
      method: 'POST',
      headers: _headers(),
      payload: JSON.stringify(body),
      muteHttpExceptions: true,
    });

    const code = response.getResponseCode();
    const text = response.getContentText();

    if (code !== 200) {
      throw new Error(`Claude API error ${code}: ${text.substring(0, 300)}`);
    }

    const json = JSON.parse(text);
    return json.content?.[0]?.text || '';
  }

  // ——————————— Public methods ———————————

  function summarize(newsletterText, { subject, fromName, topicLabel } = {}) {
    const system = `Eres un asistente que resume newsletters de tecnología e IA en español de forma precisa y concisa.
Extrae los puntos más importantes: noticias clave, análisis relevantes, y tendencias.
Responde SOLO con el resumen, sin preámbulos.`;

    const prompt = `Newsletter: "${subject}" de ${fromName} (Tema: ${topicLabel})

${newsletterText.substring(0, 8000)}

Resume los puntos más importantes en 3-5 frases concisas en español.`;

    return _call([{ role: 'user', content: prompt }], system, { maxTokens: 512 });
  }

  function generateDigest(newsletters, digestType = 'morning') {
    const typeLabels = { morning: 'Resumen de la Mañana', afternoon: 'Resumen de la Tarde', evening: 'Resumen de la Noche' };
    const label = typeLabels[digestType] || 'Resumen Diario';
    const today = new Date().toLocaleDateString('es-ES', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

    const system = `Eres el editor de NEWSY, un periódico digital de tecnología e IA.
Tu misión: crear un resumen editorial brillante, informativo y bien estructurado de las newsletters recibidas.
Escribe en español. Usa formato HTML limpio con headings, párrafos y listas cuando sea apropiado.
Estilo: periodístico pero accesible. Destaca lo más importante. Sin relleno.`;

    const nlSummaries = newsletters.slice(0, 20).map((nl, i) =>
      `[${i+1}] ${nl.subject} — de ${nl.fromName} (${nl.topicLabel})\n${(nl.summary || '').substring(0, 500)}`
    ).join('\n\n');

    const prompt = `Fecha: ${today}
Tipo: ${label}
Newsletters recibidas (${newsletters.length}):

${nlSummaries}

Crea el ${label} de NEWSY: una edición editorial que capture lo más importante del día en tecnología e IA.
Estructura HTML con:
1. Un titular principal del día
2. 3-5 historias destacadas con análisis
3. Otros puntos de interés
4. Una reflexión o dato curioso para cerrar

Máximo 800 palabras. HTML limpio, sin <html>/<body> wrapper.`;

    return _call([{ role: 'user', content: prompt }], system, { maxTokens: 2048 });
  }

  function analyzeNewsletterSource(url, description) {
    const system = `Eres un experto en newsletters de tecnología e IA.
Evalúa si una newsletter merece ser seguida basándote en su reputación, autor, y calidad de contenido.
Responde en JSON: { score: 1-10, recommendation: "sí"/"no"/"quizás", summary: "2-3 frases", author: "nombre si conocido" }`;

    const prompt = `Newsletter/fuente: ${url}
Descripción adicional: ${description || 'No disponible'}

Evalúa esta newsletter y devuelve el JSON de evaluación.`;

    try {
      const result = _call([{ role: 'user', content: prompt }], system, { maxTokens: 256 });
      return JSON.parse(result.replace(/```json\n?|\n?```/g, ''));
    } catch {
      return { score: 0, recommendation: 'desconocido', summary: 'No se pudo analizar', author: '' };
    }
  }

  function isAvailable() {
    return Boolean(Config.getSecret('CLAUDE_API_KEY'));
  }

  return { summarize, generateDigest, analyzeNewsletterSource, isAvailable };
})();
