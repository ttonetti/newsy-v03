// ─────────────────────────────────────────────────────────────────
// HotTopics.gs – Detección y almacenamiento de temas candentes
// ─────────────────────────────────────────────────────────────────

function processHotTopics(newsletters) {
  if (newsletters.length < 2) return [];

  const summaries = newsletters.map(nl => ({
    source : nl.source,
    summary: nl.summary || nl.subject,
  }));

  const hotTopics = detectHotTopics(summaries);

  hotTopics.forEach(ht => {
    saveHotTopic({
      topic          : ht.topic,
      sources        : ht.sources,
      comparison_html: buildComparisonCard_(ht),
      date           : new Date().toISOString(),
      count          : ht.sources.length,
    });
  });

  Logger.log('Hot topics detected: ' + hotTopics.length);
  return hotTopics;
}

function buildComparisonCard_(ht) {
  const sourceTags = (ht.sources || [])
    .map(s => '<span class="source-tag">' + esc_(s) + '</span>').join('');

  return '<div class="hot-topic-card">'
    + '<div class="ht-header"><span>🔥</span><h3>' + esc_(ht.topic) + '</h3>'
    + '<span class="count">' + (ht.sources || []).length + ' fuentes</span></div>'
    + '<div class="source-tags">' + sourceTags + '</div>'
    + (ht.consensus    ? '<p><strong>Consenso:</strong> '             + esc_(ht.consensus)    + '</p>' : '')
    + (ht.differences  ? '<p><strong>Perspectivas distintas:</strong> ' + esc_(ht.differences) + '</p>' : '')
    + (ht.importance   ? '<p><strong>Por qué importa:</strong> '      + esc_(ht.importance)   + '</p>' : '')
    + '</div>';
}
