/**
 * Youform onboarding webhook -> "Couple IDs" tab.
 *
 * Youform's Google Sheets integration drops hidden fields, so this receives them by webhook.
 * It only stores who has which couple_id and role. The answers still arrive through the
 * Onboarding sheet, and the Matching tab joins both by email + last 9 digits of the phone.
 * It sends no emails.
 *
 * Setup: run setupCoupleWebhook once, deploy as a web app, then add the URL to Youform.
 */
const COUPLE_WEBHOOK = {
  spreadsheetId: '1z-7LCYOcOrcqL-5X5Xq8Csph54cbrgLSEBJsJSgqSLE',
  tab: 'Couple IDs',
  tokenProperty: 'COUPLE_WEBHOOK_TOKEN',
};

/** Run once from the editor. Creates the secret and logs what to add to the end of the web app URL. */
function setupCoupleWebhook() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty(COUPLE_WEBHOOK.tokenProperty);
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '');
    props.setProperty(COUPLE_WEBHOOK.tokenProperty, token);
  }
  SpreadsheetApp.openById(COUPLE_WEBHOOK.spreadsheetId).getSheetByName(COUPLE_WEBHOOK.tab).getName();
  console.log('Add this to the end of the web app URL: ?token=' + token);
}

function doPost(e) {
  const token = PropertiesService.getScriptProperties().getProperty(COUPLE_WEBHOOK.tokenProperty);
  if (!token || !e || !e.parameter || e.parameter.token !== token) return coupleWebhookReply_('ignored');

  const person = coupleWebhookPerson_(JSON.parse(e.postData.contents));
  if (!person) return coupleWebhookReply_('no couple_id');

  // Always adds a row, never edits one: no lock is needed, so the email job can't block it.
  // If someone submits twice (or Youform retries), Matching uses their latest row.
  SpreadsheetApp.openById(COUPLE_WEBHOOK.spreadsheetId).getSheetByName(COUPLE_WEBHOOK.tab).appendRow(person);
  return coupleWebhookReply_('ok');
}

/** Youform payload -> the row for the tab, or null if it has no usable couple_id. */
function coupleWebhookPerson_(body) {
  const answers = {};
  (body.fields || []).forEach((f) => {
    const name = String(f.question || f.id || '').trim().toLowerCase();
    answers[name] = String(f.answer == null ? '' : f.answer).trim();
  });

  const coupleId = answers['couple_id'] || '';
  const role = (answers['role'] || '').toLowerCase();
  const email = (answers['your email'] || '').toLowerCase();
  const phone = answers['your whatsapp number'] || '';
  const phoneKey = phone.replace(/[^0-9]/g, '').slice(-9); // same key as the Matching tab

  if (!/^cs_[A-Za-z0-9_]+$/.test(coupleId) || (role !== 'payer' && role !== 'partner')) return null;
  if (!email || !phoneKey) {
    console.error('Couple webhook: email or phone missing in submission ' + body.submission_id);
    return null;
  }

  return [
    email + '|' + phoneKey,
    coupleId,
    role,
    answers['environment'] || '',
    answers['your first name'] || '',
    email,
    phone,
    String(body.submission_id || ''),
    String(body.completed_at || new Date().toISOString()),
  ];
}

/** HtmlService answers directly; ContentService would answer with a redirect, which Youform may count as a failure. */
function coupleWebhookReply_(text) {
  return HtmlService.createHtmlOutput(text);
}
