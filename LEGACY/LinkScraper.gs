// ─────────────────────────────────────────────────────────────────
// LinkScraper.gs – Extrae contenido y metadatos de artículos
// ─────────────────────────────────────────────────────────────────

function scrapeArticle(url) {
  if (!isSafeUrl_(url)) {
    Logger.log('URL bloqueada por seguridad: ' + url);
    return { url, title: '', content: '', full_html: '', image_url: '', description: '' };
  }
  try {
    const resp = UrlFetchApp.fetch(url, {
      muteHttpExceptions: true,
      followRedirects   : true,
      headers: {
        'User-Agent'     : 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept'         : 'text/html,application/xhtml+xml',
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
      },
    });

    if (resp.getResponseCode() !== 200) {
      return { url, title: '', content: '', image_url: '', description: '' };
    }

    const html = resp.getContentText();
    return {
      url        : url,
      title      : extractTitle_(html),
      description: extractMetaDesc_(html),
      content    : extractText_(html),   // completo, sin truncar
      full_html  : html,                 // HTML íntegro para archivar
      image_url  : extractOgImage_(html),
    };

  } catch (e) {
    Logger.log('Scrape error (' + url + '): ' + e.message);
    return { url, title: '', content: '', image_url: '', description: '' };
  }
}

// ── Metadata extractors ───────────────────────────────────────────

function extractTitle_(html) {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  if (og) return og[1].trim();
  const t  = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (t)  return t[1].trim();
  const h1 = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
  return h1 ? h1[1].trim() : '';
}

function extractMetaDesc_(html) {
  const og = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
  if (og) return og[1].trim();
  const m  = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
  return m ? m[1].trim() : '';
}

function extractOgImage_(html) {
  const og  = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["'](https?:\/\/[^"']+)["']/i);
  if (og) return og[1];
  const img = html.match(/<img[^>]+src=["'](https?:\/\/[^"'\s>]+\.(?:jpg|jpeg|png|webp))["']/i);
  return img ? img[1] : '';
}

// ── Validación de seguridad ───────────────────────────────────────

function isSafeUrl_(url) {
  try {
    // Solo http y https
    if (!/^https?:\/\//i.test(url)) return false;

    // Extraer hostname
    const host = url.replace(/^https?:\/\//i, '').split(/[/?#]/)[0].toLowerCase();

    // Bloquear localhost y rangos privados
    const blocked = [
      /^localhost$/,
      /^127\./,
      /^10\./,
      /^172\.(1[6-9]|2\d|3[01])\./,
      /^192\.168\./,
      /^169\.254\./,   // AWS metadata
      /^::1$/,         // IPv6 localhost
      /^0\./,
    ];
    if (blocked.some(re => re.test(host))) return false;

    return true;
  } catch (e) {
    return false;
  }
}

function extractText_(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi,   '')
    .replace(/<nav[\s\S]*?<\/nav>/gi,       '')
    .replace(/<footer[\s\S]*?<\/footer>/gi, '')
    .replace(/<header[\s\S]*?<\/header>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
