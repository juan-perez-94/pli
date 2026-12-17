/* =========================================================
   pli content workbook → lovepli.com
   Lives in the Google Sheet "pli content workbook" (Extensions → Apps Script).
   The copy in the site's repo (scripts/ContentWorkbook.gs) is the reference.

   pli → Check texts           nothing leaves the Sheet
   pli → Preview               "Ready for review" + "Approved" texts → content-preview branch
   pli → Publish to lovepli…   "Approved" texts only → main, which Cloudflare puts live

   Script property (Project Settings → Script properties):
   GITHUB_TOKEN   fine-grained token for the pli repo only, Contents: Read and write
   PREVIEW_URL    optional: the Cloudflare address of the content-preview branch
   ========================================================= */

const CONTENT = {
  repo: 'juan-perez-94/pli',
  file: 'src/content/site.json',
  liveBranch: 'main',
  previewBranch: 'content-preview',
  tab: 'Landing',
  history: 'History',
  facts: ['price', 'price_note', 'letter_1_date', 'letter_2_date', 'letter_3_date'],
  // Things to change elsewhere too.
  reminders: {
    'fact.price': 'Price: also change it in Stripe. This only changes the words.',
    'fact.letter_1_date': 'First letter date: also change "First letter" above it, and the emails script.',
    'fact.letter_2_date': 'Second letter date: also check the emails script.',
    'fact.letter_3_date': 'Third letter date: also check the emails script.',
  },
};

function onOpen() {
  SpreadsheetApp.getUi().createMenu('pli')
    .addItem('Check texts', 'checkTexts')
    .addItem('Preview', 'previewTexts')
    .addSeparator()
    .addItem('Publish to lovepli.com…', 'publishTexts')
    .addToUi();
}

function checkTexts() {
  run_(() => {
    const live = readFile_(branchSha_(CONTENT.liveBranch));
    const rows = readRows_();
    const changes = rows.filter((r) => r.status === 'Ready for review' || r.status === 'Approved');
    const problems = findProblems_(rows, changes, live);
    if (problems.length) return say_('Fix these first', problems.join('\n'));
    const drift = rows.filter((r) => live[r.key] !== undefined && live[r.key] !== r.live).map((r) => `• ${label_(r)}`);
    say_('Texts checked', [
      `${changes.filter((r) => r.status === 'Approved').length} approved, ${changes.filter((r) => r.status === 'Ready for review').length} ready for review.`,
      warnings_(changes),
      drift.length ? `"Live now" doesn't match the website for:\n${drift.join('\n')}` : '',
    ].filter(Boolean).join('\n\n'));
  });
}

function previewTexts() {
  run_(() => {
    const base = branchSha_(CONTENT.liveBranch);
    const live = readFile_(base);
    const rows = readRows_();
    const changes = rows.filter((r) => r.status === 'Ready for review' || r.status === 'Approved');
    if (!changes.length) return say_('Nothing to preview', 'Set a text to "Ready for review" and choose Option A or Option B first.');
    const problems = findProblems_(rows, changes, live);
    if (problems.length) return say_('Fix these first', problems.join('\n'));
    const commit = commit_(base, merge_(live, changes), `Preview ${changes.length} text${changes.length > 1 ? 's' : ''} from the content workbook`);
    setBranch_(CONTENT.previewBranch, commit, true); // this branch only ever holds the latest preview
    const url = prop_('PREVIEW_URL');
    say_('Preview on its way', [
      list_(changes), warnings_(changes),
      url ? `Ready in about two minutes:\n${url}` : `Ready in about two minutes. Open it from Cloudflare → pli → Deployments (${CONTENT.previewBranch}).`,
    ].filter(Boolean).join('\n\n'));
  });
}

function publishTexts() {
  run_(() => {
    const ui = SpreadsheetApp.getUi();
    const base = branchSha_(CONTENT.liveBranch);
    const live = readFile_(base);
    const rows = readRows_();
    const changes = rows.filter((r) => r.status === 'Approved');
    if (!changes.length) return say_('Nothing to publish', 'Only texts with the status "Approved" are published.');
    const problems = findProblems_(rows, changes, live);
    if (problems.length) return say_('Fix these first', problems.join('\n'));
    const reminders = changes.map((r) => CONTENT.reminders[r.key]).filter(Boolean).map((x) => `• ${x}`).join('\n');
    const ok = ui.alert('Publish to lovepli.com?',
      [list_(changes), warnings_(changes), reminders, 'Visitors will see this in about two minutes.'].filter(Boolean).join('\n\n'),
      ui.ButtonSet.YES_NO);
    if (ok !== ui.Button.YES) return;
    const commit = commit_(base, merge_(live, changes), `Publish ${changes.length} text${changes.length > 1 ? 's' : ''} from the content workbook`);
    setBranch_(CONTENT.liveBranch, commit, false); // refused if main moved since we read it
    recordPublished_(changes, live);
    say_('Published', `${changes.length} text${changes.length > 1 ? 's are' : ' is'} going live. The previous wording is in the ${CONTENT.history} tab.`);
  });
}

/* ---------- the Sheet ---------- */

function readRows_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONTENT.tab);
  if (!sh) throw new Error(`The "${CONTENT.tab}" tab is missing.`);
  const values = sh.getDataRange().getDisplayValues();
  const col = {};
  ['Section', 'Text', 'Live now', 'Option A', 'Option B', 'Version to use', 'Status', 'Length check', 'Content ID'].forEach((name) => {
    col[name] = values[0].indexOf(name);
    if (col[name] < 0) throw new Error(`The "${name}" column is missing in ${CONTENT.tab}.`);
  });
  const limit = values[0].indexOf('Character limit');
  return values.slice(1).map((v, i) => {
    const version = v[col['Version to use']];
    return {
      row: i + 2, col, key: v[col['Content ID']].trim(), section: v[col.Section], name: v[col.Text],
      live: clean_(v[col['Live now']]), version, status: v[col.Status],
      next: col[version] === undefined ? '' : clean_(v[col[version]]),
      limit: limit < 0 ? 0 : Number(v[limit]) || 0,
    };
  }).filter((r) => r.key);
}

function findProblems_(rows, changes, live) {
  const out = [];
  const seen = {};
  rows.forEach((r) => { if (seen[r.key]) out.push(`• Content ID "${r.key}" appears twice.`); seen[r.key] = true; });
  changes.forEach((r) => {
    const bad = (why) => out.push(`• ${label_(r)}: ${why}`);
    if (live[r.key] === undefined) return bad(`the website has no text called "${r.key}".`);
    if (r.version !== 'Option A' && r.version !== 'Option B') return bad('choose Option A or Option B in "Version to use".');
    if (!r.next) return bad(`${r.version} is empty.`);
    if (/^[=#]/.test(r.next)) bad('it starts with = or #, so it may be a broken formula.');
    const left = r.next.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1');
    if (left.indexOf('*') >= 0) bad('an asterisk is missing its pair.');
    const names = (r.next.match(/\{[^{}]*\}/g) || []).map((x) => x.slice(1, -1));
    names.filter((n) => CONTENT.facts.indexOf(n) < 0).forEach((n) => bad(`{${n}} is not a shared fact.`));
    if (/[{}]/.test(r.next.replace(/\{[^{}]*\}/g, ''))) bad('a brace is missing its pair.');
    if (r.key.indexOf('fact.') === 0 && /[*{}]/.test(r.next)) bad('shared facts are plain text: no asterisks or braces.');
    // Links: [text](https://…), same rule as rich() in src/lib/content.ts.
    (r.next.match(/\[[^\[\]]*\]\([^)]*\)/g) || []).forEach((l) => {
      if (!/^\[[^\[\]]+\]\(https:\/\/[^\s()]+\)$/.test(l)) bad(`the link ${l} needs text in [ ] and an address starting with https:// (no spaces).`);
    });
    if (/[[\]]/.test(r.next.replace(/\[[^\[\]]*\]\([^)]*\)/g, ''))) bad('a link is written wrong: use [text](https://…).');
  });
  return out;
}

function recordPublished_(changes, live) {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(CONTENT.tab);
  let log = ss.getSheetByName(CONTENT.history);
  if (!log) {
    log = ss.insertSheet(CONTENT.history, ss.getNumSheets());
    log.getRange(1, 1, 1, 5).setValues([['Published', 'By', 'Content ID', 'Before', 'After']]);
    log.setFrozenRows(1);
    ss.setActiveSheet(sh);
  }
  const when = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd HH:mm');
  const who = Session.getActiveUser().getEmail();
  log.getRange(log.getLastRow() + 1, 1, changes.length, 5).setNumberFormat('@')
    .setValues(changes.map((r) => [when, who, r.key, live[r.key], r.next])).setWrap(true).setVerticalAlignment('top');
  // Plain-text format first: otherwise Sheets turns "20 January" into a date.
  changes.forEach((r) => {
    const cell = (name) => sh.getRange(r.row, r.col[name] + 1);
    cell('Live now').setNumberFormat('@').setValue(r.next);
    cell(r.version).clearContent();
    cell('Version to use').setValue('Live now');
    cell('Status').setValue('Live');
  });
}

/* ---------- GitHub ---------- */

function merge_(live, changes) {
  const out = Object.assign({}, live);
  changes.forEach((r) => { out[r.key] = r.next; });
  return out;
}

function branchSha_(branch) {
  return github_('get', `/git/ref/heads/${branch}`).object.sha;
}

function readFile_(sha) {
  const file = github_('get', `/contents/${CONTENT.file}?ref=${sha}`, null, true);
  if (!file) throw new Error('The website isn\'t connected yet: the connected version has to be on the main branch first.');
  return JSON.parse(Utilities.newBlob(Utilities.base64Decode(file.content.replace(/\s/g, ''))).getDataAsString('UTF-8'));
}

function commit_(base, texts, message) {
  const tree = github_('post', '/git/trees', {
    base_tree: github_('get', `/git/commits/${base}`).tree.sha,
    tree: [{ path: CONTENT.file, mode: '100644', type: 'blob', content: JSON.stringify(texts, null, 2) + '\n' }],
  });
  return github_('post', '/git/commits', { message, tree: tree.sha, parents: [base] }).sha;
}

function setBranch_(branch, sha, force) {
  const exists = github_('get', `/git/ref/heads/${branch}`, null, true);
  if (exists) github_('patch', `/git/refs/heads/${branch}`, { sha, force });
  else github_('post', '/git/refs', { ref: `refs/heads/${branch}`, sha });
}

function github_(method, path, body, allowMissing) {
  const token = prop_('GITHUB_TOKEN');
  if (!token) throw new Error('Add GITHUB_TOKEN in Extensions → Apps Script → Project Settings → Script properties.');
  const res = UrlFetchApp.fetch(`https://api.github.com/repos/${CONTENT.repo}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    contentType: 'application/json',
    payload: body ? JSON.stringify(body) : undefined,
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  if (code === 404 && allowMissing) return null;
  if (code === 401) throw new Error('GitHub didn\'t accept the token. It may have expired: create a new one and replace GITHUB_TOKEN.');
  if (code === 403 || code === 404) throw new Error('The GitHub token can\'t reach the pli repo. It needs Contents: Read and write.');
  if (code === 409 || code === 422) throw new Error('GitHub refused the change, probably because the site changed a moment ago. Nothing was published. Try again.');
  if (code >= 300) throw new Error(`GitHub answered ${code}. Nothing was changed in the Sheet.`);
  return JSON.parse(res.getContentText());
}

/* ---------- helpers ---------- */

/** One publish or preview at a time, with errors shown in plain words. */
function run_(job) {
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(2000)) return say_('One moment', 'Someone else is previewing or publishing. Try again in a minute.');
  try { job(); } catch (e) { say_('That didn\'t work', e.message); } finally { lock.releaseLock(); }
}

const prop_ = (name) => PropertiesService.getScriptProperties().getProperty(name) || '';
const clean_ = (s) => String(s).replace(/\r\n?/g, '\n').trim();
const label_ = (r) => `${r.section} · ${r.name}`;
const list_ = (changes) => changes.map((r) => `• ${label_(r)}: ${r.next.replace(/[*]/g, '').replace(/\n/g, ' ').slice(0, 70)}`).join('\n');
function warnings_(changes) {
  const long = changes.filter((r) => r.limit && r.next.replace(/\*/g, '').length > r.limit);
  return long.length ? `Longer than the limit, so check the design:\n${long.map((r) => `• ${label_(r)}`).join('\n')}` : '';
}
function say_(title, message) {
  const ui = SpreadsheetApp.getUi();
  ui.alert(title, message, ui.ButtonSet.OK);
}
