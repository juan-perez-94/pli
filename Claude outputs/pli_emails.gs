/**
 * pli pilot — emails from the Google Sheet, sent with Resend
 *
 * What it does
 *  • Welcome emails, automatically (every 5 minutes):
 *      - First person of a couple (Matching says "Waiting for partner") → "welcome" (invite your partner)
 *      - Second person (Matching says "Matched")                         → "welcome-partner" (you're both in)
 *      - The payer, once their partner joins                             → "partner-joined"
 *      - "Check: partner named someone else" → no email; fix it by hand in Yourform.
 *      - No Stripe couple ID yet → no invite until it arrives (the invite link needs it).
 *        IDs come from Youform's webhook, see CoupleWebhook.gs.
 *  • Reveals, with your approval:
 *      pli → Prepare reveals for a letter…   adds one row per person to the "Reveals" tab
 *      (export each PDF from Figma, named as the "File name must start with" column says,
 *       and drop it into your Drive reveals folder)
 *      pli → Check reveal files               finds each person's PDF in that folder
 *      tick "Approved" for BOTH people of a couple
 *      pli → Send approved reveals            sends both, logs it, ticks "Revealed" in Tracking
 *  • Every email sent is written to the "Emails" tab. That log is what stops double sends.
 *
 * Script properties (Project Settings → Script properties):
 *   RESEND_API_KEY      re_... (Full access)
 *   TEST_TO             your own email, for previews
 *   REVEALS_FOLDER_ID   Drive folder with the reveal PDFs (the part after /folders/ in its link)
 *   REVEAL_PDF_ID       (optional) a PDF for sendTestWelcomeWithReveal
 *
 * This sheet's formulas are never touched: the script only reads Matching / Couples
 * and writes to its own tabs (Emails, Reveals) plus the "L# · Revealed" boxes in Tracking.
 */

const CONFIG = {
  FROM: 'Laura from Pli <laura@from.lovepli.com>',
  REPLY_TO: 'feedback@from.lovepli.com',
  FIRST_LETTER_DATE: '20 January', // shown in the welcome emails; keep it the same as on the landing
  JOIN_URL: 'https://lovepli.com/join', // the partner's page; inviteUrl_ adds ?couple=<Stripe couple ID>
  WHATSAPP_TEXT: 'I signed us up for pli: letters we write to each other before the wedding. Fill this in so we can start, it takes about two minutes: {link}',

  TEMPLATES: {
    welcome: {
      alias: 'pli-welcome', name: 'pli — Welcome, first partner (pilot)', file: 'welcome',
      subject: 'Your first letter is waiting for {{{PARTNER_NAME}}}',
      vars: ['YOUR_NAME', 'PARTNER_NAME', 'INVITE_URL', 'WHATSAPP_URL'],
    },
    partner: {
      alias: 'pli-welcome-partner', name: 'pli — Welcome, second partner (pilot)', file: 'welcome-partner',
      subject: 'You’re both in. Letter 01 arrives {{{FIRST_LETTER_DATE}}}',
      vars: ['YOUR_NAME', 'PARTNER_NAME', 'FIRST_LETTER_DATE'],
    },
    joined: {
      alias: 'pli-partner-joined', name: 'pli — Partner joined, to the payer (pilot)', file: 'partner-joined',
      subject: '{{{PARTNER_NAME}}} just joined. You’re both in',
      vars: ['YOUR_NAME', 'PARTNER_NAME', 'FIRST_LETTER_DATE'],
    },
    reveal: {
      alias: 'pli-reveal', name: 'pli — Reveal (pilot)', file: 'reveal',
      subject: 'Letter {{{LETTER_NUMBER}}} is open',
      vars: ['YOUR_NAME', 'PARTNER_NAME', 'LETTER_NUMBER'],
    },
    letter: {
      alias: 'pli-letter', name: 'pli — Letter (pilot)', file: 'letter',
      subject: 'Letter {{{LETTER_NUMBER}}} is here: {{{LETTER_TITLE}}}',
      vars: ['YOUR_NAME', 'PARTNER_NAME', 'LETTER_NUMBER', 'LETTER_TITLE', 'LETTER_INTRO', 'LETTER_URL'],
    },
  },

  SHEETS: { matching: 'Matching', tracking: 'Tracking', log: 'Emails', reveals: 'Reveals' },
  // Matching tab headers the script reads (row 1). Rename here if you rename them there.
  M: {
    coupleId: 'Couple ID', status: 'Status', name: 'Name', email: 'Email', whatsapp: 'WhatsApp',
    partnerAsWritten: 'Partner (as written)', partnerWhatsapp: "Partner's WhatsApp",
    partnerName: "Partner's name (from their form)", key: 'Key (me)',
    stripeId: 'Stripe couple ID', role: 'Role',
  },
};

const RESEND = 'https://api.resend.com';
const LOG_HEADERS = ['Sent at', 'Type', 'Key', 'Name', 'Email', 'Couple ID', 'Letter', 'Resend ID', 'Note'];
const REVEAL_HEADERS = ['Letter', 'Couple ID', 'Name', 'Email', 'Partner', 'Key',
  'File name must start with', 'File found', 'Approved', 'Status', 'Resend ID'];

/* =========================================================
   Menu
   ========================================================= */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('pli')
    .addItem('Send welcome emails now', 'sendWelcomesNow')
    .addSeparator()
    .addItem('Send a letter…', 'sendLetter')
    .addItem('Preview a letter (sends to me)', 'previewLetter')
    .addSeparator()
    .addItem('Prepare reveals for a letter…', 'prepareReveals')
    .addItem('Check reveal files', 'checkRevealFiles')
    .addItem('Send approved reveals', 'sendApprovedReveals')
    .addItem('Preview selected reveal (sends to me)', 'previewSelectedReveal')
    .addSeparator()
    .addSubMenu(SpreadsheetApp.getUi().createMenu('Setup')
      .addItem('1. Create / update the templates in Resend', 'upsertTemplates')
      .addItem('2. Mark everyone already in the sheet as welcomed', 'markExistingAsWelcomed')
      .addItem('3. Turn ON automatic welcomes (every 5 min)', 'turnOnAutoWelcomes')
      .addItem('Turn OFF automatic welcomes', 'turnOffAutoWelcomes'))
    .addToUi();
}

/* =========================================================
   Templates
   ========================================================= */

function upsertTemplates() {
  Object.keys(CONFIG.TEMPLATES).forEach((k) => upsertTemplate_(CONFIG.TEMPLATES[k]));
  toast_('Templates ready in Resend ✔');
}

function upsertTemplate_(t) {
  const html = HtmlService.createHtmlOutputFromFile(t.file).getContent();
  const body = {
    name: t.name, alias: t.alias, from: CONFIG.FROM, reply_to: CONFIG.REPLY_TO,
    subject: t.subject, html: html, text: textVersion_(t.file),
    variables: t.vars.map((v) => ({ key: v, type: 'string', fallback_value: FALLBACKS_[v] })),
  };
  const existing = resend_('get', '/templates/' + t.alias);
  let id;
  if (existing.code === 200) {
    id = existing.json.id;
    expectOk_(resend_('patch', '/templates/' + id, body), 'Update ' + t.alias);
  } else {
    id = expectOk_(resend_('post', '/templates', body), 'Create ' + t.alias).id;
  }
  expectOk_(resend_('post', '/templates/' + id + '/publish'), 'Publish ' + t.alias);
  Logger.log('Template ready: %s (%s)', t.alias, id);
}

const FALLBACKS_ = {
  YOUR_NAME: 'there', PARTNER_NAME: 'your partner', LETTER_NUMBER: '01', FIRST_LETTER_DATE: CONFIG.FIRST_LETTER_DATE,
  INVITE_URL: CONFIG.JOIN_URL, WHATSAPP_URL: 'https://wa.me/',
  LETTER_TITLE: '', LETTER_INTRO: '', LETTER_URL: 'https://lovepli.com',
};

/* =========================================================
   Welcome emails (automatic)
   ========================================================= */

function sendWelcomesNow() {
  const r = processWelcomes_();
  const notes = [r.sent ? `Sent ${r.sent} email(s)` : 'Nobody new to welcome'];
  if (r.noId.length) notes.push(`Not invited yet, no couple ID: ${r.noId.join(', ')}`);
  if (r.errors.length) notes.push(`Failed: ${r.errors.join(', ')}`);
  toast_(notes.join('. '));
}

/** Runs every 5 minutes once turned on. */
function autoWelcomes() { processWelcomes_(); }

function processWelcomes_() {
  const result = { sent: 0, noId: [], errors: [] };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return result; // another run is busy
  try {
    syncForm_();
    const people = readMatching_();
    const welcomed = loggedKeys_(['welcome', 'welcome-partner', 'skipped']);
    const invited = loggedKeys_(['welcome']);           // got "invite your partner"
    const toldJoined = loggedKeys_(['partner-joined']); // already know their partner is in

    people.forEach((p) => {
      if (!p.key || !p.email) return;
      // The couple is now matched, and this person was waiting for the other: tell them.
      // Only with a Stripe couple ID, so old test couples don't get it.
      const tellJoined = p.status === 'Matched' && p.stripeId && invited.has(p.key) && !toldJoined.has(p.key);
      if (welcomed.has(p.key) && !tellJoined) return;

      // One person's error must not stop the emails of everyone after them.
      try {
        if (tellJoined) {
          const res = send_('joined', p.email, {
            YOUR_NAME: p.name,
            PARTNER_NAME: p.partnerName || p.partnerAsWritten || 'your partner',
            FIRST_LETTER_DATE: CONFIG.FIRST_LETTER_DATE,
          }, { idempotencyKey: 'partner-joined-' + p.key });
          log_('partner-joined', p, '', res.id);
          toldJoined.add(p.key);
        } else if (p.status === 'Waiting for partner') {
          // Without the ID the partner's answers can't be linked to this couple, so wait for it.
          if (!p.stripeId) { result.noId.push(p.name); return; }
          // The partner answered before the payer: the invite link isn't for them. Wait for the match.
          if (p.role === 'partner') return;
          const link = inviteUrl_(p.stripeId);
          const res = send_('welcome', p.email, {
            YOUR_NAME: p.name,
            PARTNER_NAME: p.partnerAsWritten || 'your partner',
            INVITE_URL: link,
            WHATSAPP_URL: whatsappUrl_(p.partnerWhatsapp, link),
          }, { idempotencyKey: 'welcome-' + p.key });
          log_('welcome', Object.assign({}, p, { coupleId: p.stripeId }), '', res.id);
        } else if (p.status === 'Matched') {
          const res = send_('partner', p.email, {
            YOUR_NAME: p.name,
            PARTNER_NAME: p.partnerName || p.partnerAsWritten || 'your partner',
            FIRST_LETTER_DATE: CONFIG.FIRST_LETTER_DATE,
          }, { idempotencyKey: 'welcome-partner-' + p.key });
          log_('welcome-partner', p, '', res.id);
        } else {
          return; // "Check: partner named someone else" → handle by hand
        }
        welcomed.add(p.key);
        result.sent++;
      } catch (e) {
        result.errors.push(p.name);
        console.error(`Welcome to ${p.name} failed: ${e.message}`);
      }
      Utilities.sleep(600);
    });
    if (result.noId.length) console.warn('No couple ID yet: ' + result.noId.join(', '));
    return result;
  } finally {
    lock.releaseLock();
  }
}

/** Run once before turning automation on, so test rows don't get emails. */
function markExistingAsWelcomed() {
  const welcomed = loggedKeys_(['welcome', 'welcome-partner', 'skipped']);
  let n = 0;
  readMatching_().forEach((p) => {
    if (!p.key || welcomed.has(p.key)) return;
    log_('skipped', p, '', '', 'In the sheet before automation started');
    welcomed.add(p.key);
    n++;
  });
  toast_(`${n} people marked as already welcomed`);
}

function turnOnAutoWelcomes() {
  turnOffAutoWelcomes();
  ScriptApp.newTrigger('autoWelcomes').timeBased().everyMinutes(5).create();
  toast_('Automatic welcomes are ON (every 5 minutes)');
}

function turnOffAutoWelcomes() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'autoWelcomes')
    .forEach((t) => ScriptApp.deleteTrigger(t));
}

/* =========================================================
   Reveals (you approve, then send)
   ========================================================= */

function prepareReveals() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Prepare reveals', 'Which letter number? (1, 2, 3 or 4)', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const letter = parseInt(r.getResponseText(), 10);
  if (!(letter >= 1 && letter <= 9)) return ui.alert('Please type a number like 1');

  const sheet = revealsSheet_();
  const existing = new Set(readReveals_(sheet).map((x) => x.letter + '|' + x.key));
  const people = readMatching_().filter((p) => p.status === 'Matched' && p.key && p.coupleId);
  const rows = [];
  people.forEach((p) => {
    if (existing.has(letter + '|' + p.key)) return;
    rows.push([letter, p.coupleId, p.name, p.email, p.partnerName || p.partnerAsWritten, p.key,
      filePrefix_(letter, p.key), '', false, '', '']);
  });
  if (rows.length) {
    const start = sheet.getLastRow() + 1;
    sheet.getRange(start, 1, rows.length, REVEAL_HEADERS.length).setValues(rows);
    sheet.getRange(start, 9, rows.length, 1).insertCheckboxes();
  }
  toast_(`Added ${rows.length} row(s) for Letter ${pad_(letter)}`);
  checkRevealFiles();
}

function checkRevealFiles() {
  const folder = revealsFolder_();
  const files = [];
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (!f.isTrashed()) files.push(f);
  }
  const sheet = revealsSheet_();
  readReveals_(sheet).forEach((x) => {
    if (x.status.startsWith('sent')) return;
    const matches = files.filter((f) => f.getName().startsWith(x.prefix));
    let found;
    if (matches.length === 1) found = '✔ ' + matches[0].getName();
    else if (matches.length === 0) found = '✖ missing';
    else found = '✖ ' + matches.length + ' files match, keep only one';
    sheet.getRange(x.row, 8).setValue(found);
  });
  toast_('Reveal files checked');
}

function sendApprovedReveals() {
  checkRevealFiles();
  const sheet = revealsSheet_();
  const rows = readReveals_(sheet).filter((x) => !x.status.startsWith('sent'));

  // Group by couple + letter: both partners must be approved and have their file.
  const groups = {};
  rows.forEach((x) => { (groups[x.coupleId + '|' + x.letter] = groups[x.coupleId + '|' + x.letter] || []).push(x); });

  const folder = revealsFolder_();
  let sent = 0, waiting = 0;
  Object.keys(groups).forEach((g) => {
    const pair = groups[g];
    const ready = pair.length === 2 && pair.every((x) => x.approved && x.found.startsWith('✔'));
    if (!ready) {
      if (pair.some((x) => x.approved)) {
        pair.forEach((x) => sheet.getRange(x.row, 10).setValue('waiting: both need ✔ file + Approved'));
        waiting++;
      }
      return;
    }
    pair.forEach((x) => {
      const file = uniqueFile_(folder, x.prefix);
      try {
        const res = send_('reveal', x.email, {
          YOUR_NAME: x.name, PARTNER_NAME: x.partner, LETTER_NUMBER: pad_(x.letter),
        }, {
          attachments: [pdfAttachment_(file, x.letter)],
          idempotencyKey: 'reveal-L' + x.letter + '-' + x.key,
        });
        sheet.getRange(x.row, 10, 1, 2).setValues([['sent ' + stamp_(), res.id]]);
        log_('reveal', { key: x.key, name: x.name, email: x.email, coupleId: x.coupleId }, x.letter, res.id, file.getName());
        sent++;
      } catch (e) {
        sheet.getRange(x.row, 10).setValue('error: ' + e.message);
      }
      Utilities.sleep(600);
    });
    if (pair.every((x) => sheet.getRange(x.row, 10).getValue().toString().startsWith('sent'))) {
      tickTracking_(pair[0].coupleId, pair[0].letter);
    }
  });
  SpreadsheetApp.getUi().alert('pli', `Reveals sent: ${sent}` +
    (waiting ? `\nCouples waiting (only one partner approved or a file missing): ${waiting}` : ''),
    SpreadsheetApp.getUi().ButtonSet.OK);
}

/** Select a row in Reveals, then run this: sends that person's reveal to TEST_TO only. */
function previewSelectedReveal() {
  const sheet = SpreadsheetApp.getActiveSheet();
  if (sheet.getName() !== CONFIG.SHEETS.reveals) return SpreadsheetApp.getUi().alert('Select a row in the Reveals tab first');
  const row = sheet.getActiveRange().getRow();
  const x = readReveals_(sheet).find((r) => r.row === row);
  if (!x) return SpreadsheetApp.getUi().alert('Select a row with a person in it');
  const file = uniqueFile_(revealsFolder_(), x.prefix);
  const to = prop_('TEST_TO');
  send_('reveal', to, { YOUR_NAME: x.name, PARTNER_NAME: x.partner, LETTER_NUMBER: pad_(x.letter) },
    { attachments: [pdfAttachment_(file, x.letter)], tags: [{ name: 'type', value: 'preview' }] });
  toast_(`Preview of ${x.name}’s reveal sent to ${to}`);
}

/* =========================================================
   Test from the first setup (still handy)
   ========================================================= */

function sendTestWelcomeWithReveal() {
  const pdf = DriveApp.getFileById(prop_('REVEAL_PDF_ID'));
  const res = send_('welcome', prop_('TEST_TO'), {
    YOUR_NAME: 'Emma', PARTNER_NAME: 'Alex',
    INVITE_URL: inviteUrl_('cs_test_preview'), WHATSAPP_URL: whatsappUrl_('+34600000000', inviteUrl_('cs_test_preview')),
  }, { attachments: [pdfAttachment_(pdf, 1)], tags: [{ name: 'type', value: 'test' }] });
  Logger.log('Sent ✔ id=%s', res.id);
}

/* =========================================================
   Sheet helpers
   ========================================================= */

function readMatching_() {
  const sh = ss_().getSheetByName(CONFIG.SHEETS.matching);
  const values = sh.getDataRange().getDisplayValues();
  const head = values[0].map((h) => h.trim());
  const idx = {};
  Object.keys(CONFIG.M).forEach((k) => {
    idx[k] = head.indexOf(CONFIG.M[k]);
    if (idx[k] === -1) throw new Error(`Matching tab: column "${CONFIG.M[k]}" not found`);
  });
  return values.slice(1).map((r) => {
    const o = {};
    Object.keys(idx).forEach((k) => { o[k] = String(r[idx[k]] || '').trim(); });
    return o;
  }).filter((p) => p.name || p.key);
}

function logSheet_() {
  let sh = ss_().getSheetByName(CONFIG.SHEETS.log);
  if (!sh) {
    sh = ss_().insertSheet(CONFIG.SHEETS.log);
    sh.getRange(1, 1, 1, LOG_HEADERS.length).setValues([LOG_HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function log_(type, p, letter, resendId, note) {
  logSheet_().appendRow([new Date(), type, p.key, p.name, p.email, p.coupleId || '', letter || '', resendId || '', note || '']);
}

function loggedKeys_(types) {
  const sh = logSheet_();
  const set = new Set();
  if (sh.getLastRow() < 2) return set;
  sh.getRange(2, 1, sh.getLastRow() - 1, 3).getDisplayValues().forEach((r) => {
    if (types.indexOf(r[1]) !== -1 && r[2]) set.add(r[2]);
  });
  return set;
}

function revealsSheet_() {
  let sh = ss_().getSheetByName(CONFIG.SHEETS.reveals);
  if (!sh) {
    sh = ss_().insertSheet(CONFIG.SHEETS.reveals);
    sh.getRange(1, 1, 1, REVEAL_HEADERS.length).setValues([REVEAL_HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function readReveals_(sheet) {
  if (sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, REVEAL_HEADERS.length).getValues()
    .map((r, i) => ({
      row: i + 2, letter: Number(r[0]), coupleId: String(r[1]), name: String(r[2]), email: String(r[3]).trim(),
      partner: String(r[4]), key: String(r[5]), prefix: String(r[6]), found: String(r[7]),
      approved: r[8] === true, status: String(r[9]),
    }))
    .filter((x) => x.key && x.letter);
}

function tickTracking_(coupleId, letter) {
  const sh = ss_().getSheetByName(CONFIG.SHEETS.tracking);
  if (!sh) return;
  const values = sh.getDataRange().getDisplayValues();
  const col = values[0].indexOf(`L${letter} · Revealed`);
  if (col === -1) return;
  for (let i = 1; i < values.length; i++) {
    if (values[i][0] === coupleId) { sh.getRange(i + 1, col + 1).setValue(true); return; }
  }
}

/* =========================================================
   Drive + Resend helpers
   ========================================================= */

function revealsFolder_() { return DriveApp.getFolderById(prop_('REVEALS_FOLDER_ID')); }

function filePrefix_(letter, key) { return `L${letter}_${key}`; }

function uniqueFile_(folder, prefix) {
  const out = [];
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (!f.isTrashed() && f.getName().startsWith(prefix)) out.push(f);
  }
  if (out.length !== 1) throw new Error(`Expected exactly 1 file starting with ${prefix}, found ${out.length}`);
  return out[0];
}

function pdfAttachment_(file, letter) {
  return { filename: `pli-letter-${pad_(letter)}.pdf`, content: Utilities.base64Encode(file.getBlob().getBytes()) };
}

function send_(templateKey, to, vars, opts) {
  opts = opts || {};
  const t = CONFIG.TEMPLATES[templateKey];
  const body = {
    from: CONFIG.FROM,
    to: [to],
    reply_to: CONFIG.REPLY_TO,
    subject: t.subject.replace(/{{{(\w+)}}}/g, (m, v) => vars[v] || FALLBACKS_[v] || ''),
    template: { id: t.alias, variables: vars },
    attachments: inlineImages_().concat(opts.attachments || []),
    tags: opts.tags || [{ name: 'type', value: templateKey }],
  };
  const headers = opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : {};
  return expectOk_(resend_('post', '/emails', body, headers), `Send ${templateKey} to ${to}`);
}

function resend_(method, path, body, extraHeaders) {
  const opts = {
    method: method,
    headers: Object.assign({ Authorization: 'Bearer ' + prop_('RESEND_API_KEY') }, extraHeaders || {}),
    contentType: 'application/json',
    muteHttpExceptions: true,
  };
  if (body) opts.payload = JSON.stringify(body);
  const r = UrlFetchApp.fetch(RESEND + path, opts);
  let json = {};
  try { json = JSON.parse(r.getContentText() || '{}'); } catch (e) { json = { raw: r.getContentText() }; }
  return { code: r.getResponseCode(), json: json };
}

function expectOk_(res, what) {
  if (res.code >= 200 && res.code < 300) return res.json;
  throw new Error(`${what} failed (${res.code}): ${JSON.stringify(res.json)}`);
}

/* =========================================================
   Small helpers
   ========================================================= */

/** The link the payer shares with their partner. */
function inviteUrl_(stripeId) { return CONFIG.JOIN_URL + '?couple=' + encodeURIComponent(stripeId); }

function whatsappUrl_(phone, link) {
  const digits = String(phone || '').replace(/[^0-9]/g, '');
  const text = encodeURIComponent(CONFIG.WHATSAPP_TEXT.replace('{link}', link));
  return 'https://wa.me/' + digits + '?text=' + text; // with a number: opens the chat with the partner
}

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function pad_(n) { return ('0' + n).slice(-2); }
function stamp_() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm'); }
function toast_(msg) { try { ss_().toast(msg, 'pli', 6); } catch (e) {} Logger.log(msg); }
function prop_(k) {
  const v = PropertiesService.getScriptProperties().getProperty(k);
  if (!v) throw new Error(`Set "${k}" in Project Settings → Script properties`);
  return v;
}

function textVersion_(file) {
  const T = {
    'welcome': [
      'Hi {{{YOUR_NAME}}},', '',
      'Thank you for saying yes to pli. We’re really glad you’re here.', '',
      'pli only works with two, so your first letter waits until {{{PARTNER_NAME}}} joins. Send them your link. It takes them about two minutes.', '',
      'Invite {{{PARTNER_NAME}}} on WhatsApp: {{{WHATSAPP_URL}}}',
      'Your invite link: {{{INVITE_URL}}}', '',
      'What happens next: once you’re both in, Letter 01 arrives by email. You each write alone, seal it, and then we send you both letters together.', '',
      'Your answers stay sealed. Only our small team reads them, to put your letters together.',
    ],
    'welcome-partner': [
      'Hi {{{YOUR_NAME}}},', '',
      'Thank you for saying yes to pli. We’re really glad you’re here.', '',
      '{{{PARTNER_NAME}}} is already in, so you’re both ready. Your first letter arrives on {{{FIRST_LETTER_DATE}}}.', '',
      'What happens next: Letter 01 arrives by email on {{{FIRST_LETTER_DATE}}}. You each write alone, seal it, and then we send you both letters together.', '',
      'Your answers stay sealed. Only our small team reads them, to put your letters together.',
    ],
    'partner-joined': [
      'Hi {{{YOUR_NAME}}},', '',
      '{{{PARTNER_NAME}}} just joined, so you’re both in. Thank you for inviting them.', '',
      'Your first letter arrives on {{{FIRST_LETTER_DATE}}}. Until then, there’s nothing you need to do.', '',
      'What happens next: Letter 01 arrives by email on {{{FIRST_LETTER_DATE}}}. You each write alone, seal it, and then we send you both letters together.', '',
      'Your answers stay sealed. Only our small team reads them, to put your letters together.',
    ],
    'reveal': [
      'Hi {{{YOUR_NAME}}},', '',
      'You and {{{PARTNER_NAME}}} both sealed Letter {{{LETTER_NUMBER}}}. Here it is, opened.', '',
      'Your letter is attached as a PDF. Find a quiet moment, open it on your phone, and if you can, read it next to {{{PARTNER_NAME}}}.', '',
      'Each of you gets your own letter, written from the other’s answers.', '',
      'Your answers stay sealed. Only our small team reads them, to put your letters together.',
    ],
    'letter': [
      'Hi {{{YOUR_NAME}}},', '',
      'Letter {{{LETTER_NUMBER}}} is here.', '',
      'Letter {{{LETTER_NUMBER}}} · {{{LETTER_TITLE}}}',
      '{{{LETTER_INTRO}}}', '',
      'Write Letter {{{LETTER_NUMBER}}}: {{{LETTER_URL}}}', '',
      'How it works: write it alone, {{{PARTNER_NAME}}} is writing theirs at the same time. It takes 7–10 minutes. When you’ve both sealed it, we put your letters together and send them back to you.', '',
      'Your answers stay sealed. Only our small team reads them, to put your letters together.',
    ],
  }[file];
  return T.concat(['', 'Sealed with care,', 'Laura from pli', '',
    'Privacy Note: https://lovepli.com/privacy', 'Reply to this email anytime.']).join('\n');
}

/* =========================================================
   Inline images (logo + footer mark), sent inside every email
   ========================================================= */

function inlineImages_() {
  return [
    { filename: 'pli-logo.png', content: INLINE_IMAGES.logo, content_id: 'pli-logo' },
    { filename: 'pli-mark.png', content: INLINE_IMAGES.mark, content_id: 'pli-mark' },
  ];
}

const INLINE_IMAGES = {
  logo: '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',
  mark: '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',
};

const SOURCE = {
  id: '1P6hUDLYuJB5XyDA8ax119v7LOto_zqW5VrA3jxmGdpA', // the "Onboarding" sheet Youform writes to
  tab: 'Hoja 1',
  skipIds: ['19283637', '19321494', '19321510'],     // old rows you had already removed
};

/** Copies Youform's answers into the Form tab so Matching is always up to date. */
function syncForm_() {
  const src = SpreadsheetApp.openById(SOURCE.id).getSheetByName(SOURCE.tab).getDataRange().getDisplayValues();
  const head = src[0];
  const idCol = head.indexOf('Youform Submission ID');
  const rows = src.slice(1).filter((r) => r[0] && SOURCE.skipIds.indexOf(r[idCol]) === -1);
  const sh = ss_().getSheetByName('Form');
  sh.clearContents();
  sh.getRange(1, 1, rows.length + 1, head.length).setValues([head].concat(rows));
  SpreadsheetApp.flush(); // let Matching recalculate before we read it
}

/* =========================================================
   Letters (sent on demand, from the pli menu)
   Paste this whole block at the bottom of the script.
   ========================================================= */

/** One entry per letter. Fill in url (and title) when each form is ready. */
const LETTERS = {
  1: {
    title: 'Through Your Eyes',
    url: 'https://app.youform.com/forms/tkvyk0ap',
    // {partner} becomes the partner's first name
    intro: 'There’s the person you think you are, and the person they see. This letter is about what you notice in {partner}: what you admire, what draws you in, and what you’ve never quite said out loud.',
  },
  2: { title: 'When Life Gets Busy', url: '', intro: '' },
  3: { title: 'The Life We Want', url: '', intro: '' },
};

/** pli → Send a letter…  Sends Letter N to every matched person who hasn't had it yet. */
function sendLetter() {
  const ui = SpreadsheetApp.getUi();
  const letter = askLetterNumber_('Send a letter');
  if (!letter) return;

  syncForm_();
  const already = loggedLetterKeys_(letter);
  const people = readMatching_().filter((p) =>
    p.status === 'Matched' && p.key && p.email && p.coupleId && !already.has(p.key));

  if (!people.length) {
    return ui.alert('pli', `Every matched couple already has Letter ${pad_(letter)}.`, ui.ButtonSet.OK);
  }

  const list = people.map((p) => `• ${p.name} (${p.email})`).join('\n');
  const ok = ui.alert(`Send Letter ${pad_(letter)}?`,
    `This emails Letter ${pad_(letter)} · ${LETTERS[letter].title} to ${people.length} people:\n\n${list}`,
    ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;

  let sent = 0;
  const errors = [];
  const couplesDone = new Set();
  people.forEach((p) => {
    try {
      const res = send_('letter', p.email, letterVars_(p, letter),
        { idempotencyKey: `letter-L${letter}-${p.key}` });
      log_('letter', p, letter, res.id);
      couplesDone.add(p.coupleId);
      sent++;
    } catch (e) {
      errors.push(`${p.name}: ${e.message}`);
    }
    Utilities.sleep(600);
  });
  couplesDone.forEach((id) => stampLetterSent_(id, letter));

  ui.alert('pli', `Letter ${pad_(letter)} sent to ${sent} people.` +
    (errors.length ? `\n\nNot sent:\n${errors.join('\n')}` : ''), ui.ButtonSet.OK);
}

/** pli → Preview a letter (sends to me). Uses the first matched person as sample data. */
function previewLetter() {
  const letter = askLetterNumber_('Preview a letter');
  if (!letter) return;
  syncForm_();
  const p = readMatching_().find((x) => x.status === 'Matched' && x.key) ||
    { name: 'Emma', partnerName: 'Alex', key: '000000000' };
  const to = prop_('TEST_TO');
  send_('letter', to, letterVars_(p, letter), { tags: [{ name: 'type', value: 'preview' }] });
  toast_(`Preview of Letter ${pad_(letter)} (as ${p.name}) sent to ${to}`);
}

function askLetterNumber_(title) {
  const ui = SpreadsheetApp.getUi();
  const nums = Object.keys(LETTERS).join(', ');
  const r = ui.prompt(title, `Which letter number? (${nums})`, ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return 0;
  const letter = parseInt(r.getResponseText(), 10);
  if (!LETTERS[letter]) { ui.alert(`There is no Letter ${letter}. Options: ${nums}`); return 0; }
  if (!LETTERS[letter].url) { ui.alert(`Letter ${letter} has no form link yet. Add it to LETTERS in the script.`); return 0; }
  return letter;
}

function letterVars_(p, letter) {
  const L = LETTERS[letter];
  const partner = p.partnerName || p.partnerAsWritten || 'your partner';
  return {
    YOUR_NAME: p.name,
    PARTNER_NAME: partner,
    LETTER_INTRO: (L.intro || '').replace('{partner}', partner),
    LETTER_NUMBER: pad_(letter),
    LETTER_TITLE: L.title,
    // "key" must exist as a hidden field in the Youform letter form (Settings → Hidden fields)
    LETTER_URL: `${L.url}?key=${encodeURIComponent(p.key)}`,
  };
}

/** Keys of people who already got Letter N (from the Emails log). */
function loggedLetterKeys_(letter) {
  const sh = logSheet_();
  const set = new Set();
  if (sh.getLastRow() < 2) return set;
  sh.getRange(2, 1, sh.getLastRow() - 1, 7).getDisplayValues().forEach((r) => {
    if (r[1] === 'letter' && Number(r[6]) === letter && r[2]) set.add(r[2]);
  });
  return set;
}

/** Writes today's date in "L# · Sent" for that couple in Tracking (if the couple has a row). */
function stampLetterSent_(coupleId, letter) {
  const sh = ss_().getSheetByName(CONFIG.SHEETS.tracking);
  if (!sh) return;
  const values = sh.getDataRange().getDisplayValues();
  const col = values[0].indexOf(`L${letter} · Sent`);
  if (col === -1) return;
  for (let i = 1; i < values.length; i++) {
    if (values[i][0] === coupleId) {
      const cell = sh.getRange(i + 1, col + 1);
      if (!cell.getValue()) cell.setValue(new Date());
      return;
    }
  }
}