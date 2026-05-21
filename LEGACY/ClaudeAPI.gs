// ─────────────────────────────────────────────────────────────────
// ClaudeAPI.gs – Llamadas a la API de Claude (Anthropic)
// Script Property requerida: CLAUDE_API_KEY
// ─────────────────────────────────────────────────────────────────

const CLAUDE_ENDPOINT_    = 'https://api.anthropic.com/v1/messages';
const CLAUDE_FAST_MODEL_  = 'claude-haiku-4-5-20251001';  // resúmenes / hot topics
const CLAUDE_SMART_MODEL_ = 'claude-sonnet-4-6';           // periódico / análisis

/**
 * Llamada base a Claude. Devuelve texto generado o null si falla.
 * @param {string}  prompt
 * @param {number}  maxTokens
 * @param {boolean} smart – true → Sonnet, false → Haiku
 */
function callClaude_(prompt, maxTokens, smart) {
  const key = PropertiesService.getScriptProperties().getProperty('CLAUDE_API_KEY');
  if (!key) {
    Logger.log('⚠️ CLAUDE_API_KEY no configurada en Script Properties');
    return null;
  }

  const model = smart ? CLAUDE_SMART_MODEL_ : CLAUDE_FAST_MODEL_;

  try {
    const resp = UrlFetchApp.fetch(CLAUDE_ENDPOINT_, {
      method            : 'post',
      contentType       : 'application/json',
      headers           : {
        'x-api-key'         : key,
        'anthropic-version' : '2023-06-01',
      },
      payload           : JSON.stringify({
        model     : model,
        max_tokens: maxTokens || 512,
        messages  : [{ role: 'user', content: prompt }],
      }),
      muteHttpExceptions: true,
    });

    const code = resp.getResponseCode();
    const json = JSON.parse(resp.getContentText());

    if (code !== 200) {
      Logger.log('Claude HTTP ' + code + ': ' + (json?.error?.message || resp.getContentText().substring(0, 200)));
      return null;
    }

    return json?.content?.[0]?.text?.trim() || null;

  } catch (e) {
    Logger.log('Claude error: ' + e.message);
    return null;
  }
}
