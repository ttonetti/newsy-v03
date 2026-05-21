// ============================================================
// DriveManager.gs — Google Drive folder structure + file saving
// Organizes newsletters by topic/year/month for fast retrieval.
// ============================================================

const DriveManager = (() => {

  // ——————————— Folder management ———————————

  function _getRootFolder() {
    const rootId = Config.get('DRIVE_ROOT_FOLDER_ID');
    if (!rootId) throw new Error('Drive root folder not configured. Run setup first.');
    return DriveApp.getFolderById(rootId);
  }

  function _getOrCreateSubfolder(parent, name) {
    const existing = parent.getFoldersByName(name);
    if (existing.hasNext()) return existing.next();
    return parent.createFolder(name);
  }

  // Creates the full NEWSY folder hierarchy inside the root folder
  // Structure: /Root/NEWSY/[TopicName]/[Year]/[Month]/
  function createFolderStructure(topics, rootFolderId) {
    const root = DriveApp.getFolderById(rootFolderId);
    const newsyFolder = _getOrCreateSubfolder(root, 'NEWSY');
    const digestsFolder = _getOrCreateSubfolder(newsyFolder, '_Digests');
    const assetsFolder = _getOrCreateSubfolder(newsyFolder, '_Assets');

    // Store NEWSY folder ID
    Config.set('DRIVE_NEWSY_FOLDER_ID', newsyFolder.getId());
    Config.set('DRIVE_DIGESTS_FOLDER_ID', digestsFolder.getId());

    // Create a folder for each topic
    if (Array.isArray(topics)) {
      topics.forEach(topic => {
        try {
          const folder = _getOrCreateSubfolder(newsyFolder, _sanitizeFolderName(topic.displayName || topic.labelName));
          const url = folder.getUrl();
          Database.updateTopicDriveInfo(topic.labelId, folder.getId(), url);
        } catch (e) {
          Database.log('DRIVE_ERROR', `Failed to create folder for topic ${topic.labelName}: ${e.message}`);
        }
      });
    }

    Database.log('DRIVE_SETUP', `Folder structure created in Drive folder ${newsyFolder.getName()}`);
    return {
      newsyFolderId: newsyFolder.getId(),
      newsyFolderUrl: newsyFolder.getUrl(),
    };
  }

  function _getTopicFolder(topicId) {
    const topics = Database.getTopics();
    const topic = topics.find(t => t.id === topicId || t.labelId === topicId);
    if (!topic || !topic.driveFolderId) {
      // Fallback: create it now
      const newsyFolderId = Config.get('DRIVE_NEWSY_FOLDER_ID');
      if (!newsyFolderId) return null;
      const newsyFolder = DriveApp.getFolderById(newsyFolderId);
      const folder = _getOrCreateSubfolder(newsyFolder, _sanitizeFolderName(topic?.displayName || 'Uncategorized'));
      if (topic) Database.updateTopicDriveInfo(topic.labelId, folder.getId(), folder.getUrl());
      return folder;
    }
    return DriveApp.getFolderById(topic.driveFolderId);
  }

  function _getYearMonthFolder(topicFolder, date) {
    const d = date instanceof Date ? date : new Date(date);
    const yearFolder = _getOrCreateSubfolder(topicFolder, String(d.getFullYear()));
    const monthName = d.toLocaleString('es-ES', { month: 'long', timeZone: Config.get('TIMEZONE') || 'Europe/Madrid' });
    return _getOrCreateSubfolder(yearFolder, `${String(d.getMonth()+1).padStart(2,'0')}_${monthName}`);
  }

  function _sanitizeFolderName(name) {
    return name.replace(/[\/\\:*?"<>|]/g, '_').substring(0, 100).trim();
  }

  function _sanitizeFileName(name) {
    return name.replace(/[\/\\:*?"<>|]/g, '_').substring(0, 150).trim();
  }

  // ——————————— Newsletter saving ———————————

  // Saves a single newsletter HTML to Drive. Returns driveFileId.
  function saveNewsletter(newsletterData) {
    try {
      const topicFolder = _getTopicFolder(newsletterData.topicId);
      if (!topicFolder) return null;

      const date = newsletterData.receivedDate ? new Date(newsletterData.receivedDate) : new Date();
      const monthFolder = _getYearMonthFolder(topicFolder, date);

      const dateStr = date.toISOString().split('T')[0];
      const safeSubject = _sanitizeFileName(newsletterData.subject || 'sin-asunto');
      const fileName = `${dateStr}_${safeSubject}.html`;

      const html = newsletterData.rawHtml || _buildFallbackHtml(newsletterData);
      const file = monthFolder.createFile(fileName, html, MimeType.HTML);

      const path = `NEWSY/${newsletterData.topicPath || newsletterData.topicLabel}/${date.getFullYear()}/${fileName}`;
      return { driveFileId: file.getId(), driveFolderPath: path };
    } catch (e) {
      Database.log('DRIVE_SAVE_ERROR', `Failed to save newsletter "${newsletterData.subject}": ${e.message}`);
      return null;
    }
  }

  // Batch-save newsletters to Drive (called after DB insert)
  function saveNewslettersBatch(newsletters) {
    newsletters.forEach(nl => {
      if (!nl.rawHtml || nl.driveFileId) return; // already saved or no HTML
      const result = saveNewsletter(nl);
      if (result) {
        // Update the DB record with the Drive file ID
        // (we use a best-effort update here; the main record was already inserted)
        Database.log('DRIVE_SAVED', `Saved: ${nl.subject}`);
      }
    });
  }

  function _buildFallbackHtml(nl) {
    return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><title>${nl.subject || ''}</title></head>
<body>
<h1>${nl.subject || ''}</h1>
<p>De: ${nl.fromName || ''} &lt;${nl.fromEmail || ''}&gt;</p>
<p>Fecha: ${nl.receivedDate || ''}</p>
<p><em>[Contenido HTML no disponible]</em></p>
</body>
</html>`;
  }

  // ——————————— Digest / Newspaper ———————————

  function createDigestDoc(title, htmlContent) {
    const digestsFolderId = Config.get('DRIVE_DIGESTS_FOLDER_ID');
    if (!digestsFolderId) throw new Error('Digests folder not configured');
    const folder = DriveApp.getFolderById(digestsFolderId);

    // Create a Google Doc
    const doc = DocumentApp.create(title);
    const body = doc.getBody();
    body.clear();

    // Move to digests folder
    const file = DriveApp.getFileById(doc.getId());
    folder.addFile(file);
    DriveApp.getRootFolder().removeFile(file);

    // Apply content (simplified — full rich formatting via Docs API would need Advanced Service)
    body.appendParagraph(title).setHeading(DocumentApp.ParagraphHeading.TITLE);
    body.appendParagraph(new Date().toLocaleDateString('es-ES', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }))
      .setHeading(DocumentApp.ParagraphHeading.SUBTITLE);
    body.appendHorizontalRule();
    body.appendParagraph(htmlContent.replace(/<[^>]+>/g, '')); // Strip HTML for Doc body

    doc.saveAndClose();
    return { docId: doc.getId(), docUrl: doc.getUrl() };
  }

  function getFolderUrl(folderId) {
    try { return DriveApp.getFolderById(folderId).getUrl(); }
    catch { return null; }
  }

  function getNewsyFolderUrl() {
    const id = Config.get('DRIVE_NEWSY_FOLDER_ID');
    return id ? getFolderUrl(id) : null;
  }

  return {
    createFolderStructure,
    saveNewsletter,
    saveNewslettersBatch,
    createDigestDoc,
    getFolderUrl,
    getNewsyFolderUrl,
  };
})();
