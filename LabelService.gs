// services/LabelService.gs — Gmail label and filter management
// Requires Gmail API advanced service for filter creation (appsscript.json dependencies).

const LabelService = (() => {

  // Create a Gmail label under a prefix if it doesn't already exist.
  // Returns the full label name (e.g. "Newsletters/The Batch").
  function createLabel(newsletterName, prefix) {
    const p = (prefix || 'Newsletters').replace(/\/+$/, '');
    const labelName = p + '/' + newsletterName.trim();
    if (!GmailApp.getUserLabelByName(labelName)) {
      GmailApp.createLabel(labelName);
    }
    return labelName;
  }

  // Try to create a Gmail filter that routes senderEmail → labelName and archives it.
  // Requires the Gmail API advanced service. Returns { created, error }.
  function createFilter(senderEmail, labelName) {
    try {
      const allLabels = Gmail.Users.Labels.list('me').labels || [];
      const labelObj  = allLabels.find(l => l.name === labelName);
      if (!labelObj) return { created: false, error: 'Label not found after creation' };

      Gmail.Users.Settings.Filters.create({
        criteria: { from: senderEmail.trim() },
        action: {
          addLabelIds:    [labelObj.id],
          removeLabelIds: ['INBOX'],
        },
      }, 'me');
      return { created: true, error: null };
    } catch (e) {
      return { created: false, error: e.message };
    }
  }

  // Create labels (and optionally Gmail filters) for a batch of sender selections.
  // selections: [{ name, email }]
  // Returns: [{ name, email, labelName, labelCreated, filterCreated, filterError, error }]
  function createBatch(selections, labelPrefix) {
    const prefix  = (labelPrefix || 'Newsletters').replace(/\/+$/, '');
    const results = [];

    (selections || []).forEach(sel => {
      const result = { name: sel.name, email: sel.email };
      try {
        result.labelName    = createLabel(sel.name, prefix);
        result.labelCreated = true;

        if (sel.email) {
          const fr = createFilter(sel.email, result.labelName);
          result.filterCreated = fr.created;
          result.filterError   = fr.error;
        } else {
          result.filterCreated = false;
          result.filterError   = null;
        }
      } catch (e) {
        result.labelCreated  = false;
        result.filterCreated = false;
        result.error         = e.message;
      }
      results.push(result);
    });

    return results;
  }

  // Return all Gmail labels whose name equals prefix or starts with "prefix/".
  // Used to preview what "import existing folder" would include.
  function listLabelsUnderPrefix(prefix) {
    const p = (prefix || 'Newsletters').replace(/\/+$/, '');
    return GmailApp.getUserLabels()
      .map(l => l.getName())
      .filter(n => n === p || n.indexOf(p + '/') === 0)
      .map(n => ({
        name:      n,
        shortName: n === p ? n : n.slice(p.length + 1),
      }));
  }

  return { createLabel, createFilter, createBatch, listLabelsUnderPrefix };
})();
