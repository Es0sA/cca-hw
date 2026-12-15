/**
 * Calvary Crown Holiday Assignment backend (Google Apps Script web app).
 * Runs as the owner. Data lives in the owner's Google Sheet and Drive folder.
 *
 * Script Properties used (set once, never in the repo):
 *   ADMIN_USERNAME   username for the admin dashboard
 *   ADMIN_PASSWORD   password for the admin dashboard
 *   SHEET_ID         id of the data spreadsheet
 *   FOLDER_ID        id of the Drive folder that receives uploaded files
 */

var MAX_FILE_BYTES = 8 * 1024 * 1024;
var MAX_TEXT = 60000;
var ALLOWED_EXT = { pdf: 1, doc: 1, docx: 1, txt: 1, png: 1, jpg: 1, jpeg: 1, webp: 1 };
var SESSION_SECONDS = 6 * 3600;

function props_() { return PropertiesService.getScriptProperties(); }
function ss_() { return SpreadsheetApp.openById(props_().getProperty('SHEET_ID')); }

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function clean_(s, max) {
  return String(s == null ? '' : s).replace(/\u0000/g, '').trim().substring(0, max);
}

function sha_(s) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  return raw.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function safeEq_(a, b) {
  var x = sha_(String(a)), y = sha_(String(b)), d = 0;
  for (var i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}

// ---------- sheet access ----------

function sheet_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) throw new Error('Missing sheet ' + name);
  return sh;
}

/** Subjects tab: A class | B subject | C class_sort | D subject_sort | E key (class||subject) */
function allSubjects_() {
  var rows = sheet_('Subjects').getDataRange().getValues();
  var list = [];
  for (var i = 1; i < rows.length; i++) {
    if (!rows[i][0]) continue;
    list.push({ cls: rows[i][0], subject: rows[i][1], cs: rows[i][2], ss: rows[i][3], key: rows[i][4] });
  }
  return list;
}

/** Submissions tab: A key | B class | C subject | D teacher | E contact | F questions | G file_id | H file_name | I time | J id */
function allSubs_() {
  var sh = sheet_('Submissions');
  var n = sh.getLastRow();
  if (n < 2) return [];
  var rows = sh.getRange(2, 1, n - 1, 10).getValues();
  return rows.map(function (r, i) {
    return { row: i + 2, key: r[0], cls: r[1], subject: r[2], teacher: r[3], contact: r[4],
             questions: r[5], fileId: r[6], fileName: r[7], time: r[8], id: r[9] };
  }).filter(function (r) { return r.key; });
}

function log_(action, key, teacher, extra) {
  sheet_('History').appendRow([new Date(), action, key, teacher || '', extra || '']);
}

// ---------- public ----------

function publicStatus_() {
  var taken = {};
  allSubs_().forEach(function (s) { taken[s.key] = true; });
  var classes = [], idx = {};
  allSubjects_().sort(function (a, b) { return a.cs - b.cs || a.ss - b.ss; }).forEach(function (s) {
    if (!idx[s.cls]) { idx[s.cls] = { name: s.cls, subjects: [] }; classes.push(idx[s.cls]); }
    idx[s.cls].subjects.push({ name: s.subject, taken: !!taken[s.key] });
  });
  classes.forEach(function (c) {
    c.total = c.subjects.length;
    c.done = c.subjects.filter(function (s) { return s.taken; }).length;
  });
  return { classes: classes };
}

function handleSubmit_(p) {
  if (clean_(p.website, 100)) return { ok: true };          // honeypot

  var cls = clean_(p.cls, 80), subject = clean_(p.subject, 120);
  var teacher = clean_(p.teacher, 120), contact = clean_(p.contact, 120);
  var questions = clean_(p.questions, MAX_TEXT);
  var key = cls + '||' + subject;

  if (teacher.length < 2) return { error: 'Enter your name.' };
  var known = allSubjects_().filter(function (s) { return s.key === key; })[0];
  if (!known) return { error: 'Unknown class or subject.' };

  var hasFile = p.fileData && p.fileName;
  if (!questions && !hasFile) return { error: 'Type or paste the questions, or upload a file.' };

  var fileBlob = null, fileName = '';
  if (hasFile) {
    fileName = clean_(p.fileName, 150).replace(/[^\w.\- ()]/g, '_');
    var ext = (fileName.split('.').pop() || '').toLowerCase();
    if (!ALLOWED_EXT[ext]) return { error: 'Allowed files: PDF, Word, text and images.' };
    var bytes = Utilities.base64Decode(String(p.fileData));
    if (bytes.length > MAX_FILE_BYTES) return { error: 'File is too large (8 MB limit).' };
    fileBlob = Utilities.newBlob(bytes, 'application/octet-stream', fileName);
  }

  // Global lock: the check and the write happen together, so two people
  // can never take the same subject at the same moment.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { error: 'Busy. Please try again in a moment.' };
  try {
    var already = allSubs_().filter(function (s) { return s.key === key; })[0];
    if (already) {
      return { error: 'This subject has already been submitted. If there is a mistake, message the admin to have it taken down.' };
    }
    var fileId = '';
    if (fileBlob) {
      var folder = DriveApp.getFolderById(props_().getProperty('FOLDER_ID'));
      var sub = getOrMakeFolder_(folder, cls);
      var f = sub.createFile(fileBlob);
      f.setName(subject + ' - ' + fileName);
      f.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
      fileId = f.getId();
    }
    var id = Utilities.getUuid();
    sheet_('Submissions').appendRow([key, cls, subject, teacher, contact, questions, fileId, fileName, new Date(), id]);
    log_('submit', key, teacher, fileName || (questions ? 'text' : ''));
  } finally {
    lock.releaseLock();
  }
  return { ok: true, subject: subject, cls: cls };
}

function getOrMakeFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

// ---------- admin ----------

function newSession_() {
  var token = sha_(Utilities.getUuid() + Utilities.getUuid() + new Date().getTime());
  CacheService.getScriptCache().put('sess_' + sha_(token), '1', SESSION_SECONDS);
  return token;
}

function validSession_(token) {
  if (!token || !/^[a-f0-9]{64}$/.test(String(token))) return false;
  return CacheService.getScriptCache().get('sess_' + sha_(String(token))) === '1';
}

function adminLogin_(p) {
  var cache = CacheService.getScriptCache();
  var fails = parseInt(cache.get('loginfails') || '0', 10);
  if (fails >= 10) return { error: 'Too many attempts. Wait 15 minutes.' };
  var pw = props_().getProperty('ADMIN_PASSWORD'), un = props_().getProperty('ADMIN_USERNAME');
  var okUser = un && safeEq_(String(p.username || '').trim().toLowerCase(), String(un).toLowerCase());
  var okPass = pw && safeEq_(p.password || '', pw);
  if (!(okUser && okPass)) {
    cache.put('loginfails', String(fails + 1), 900);
    return { error: 'Wrong username or password.' };
  }
  cache.remove('loginfails');
  return { ok: true, token: newSession_() };
}

function adminList_() {
  var subs = allSubs_().map(function (s) {
    return { id: s.id, cls: s.cls, subject: s.subject, teacher: s.teacher, contact: s.contact,
             questions: s.questions, fileName: s.fileName, hasFile: !!s.fileId, time: s.time };
  });
  var taken = {};
  subs.forEach(function (s) { taken[s.cls + '||' + s.subject] = true; });
  var missing = allSubjects_().filter(function (s) { return !taken[s.key]; })
    .map(function (s) { return { cls: s.cls, subject: s.subject }; });
  return { submissions: subs, missing: missing };
}

function adminTakedown_(p) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { error: 'Busy. Try again.' };
  try {
    var target = allSubs_().filter(function (s) { return s.id === p.id; })[0];
    if (!target) return { error: 'Not found.' };
    // Keep the removed text in History; move the file to a Taken-down folder, never delete it.
    log_('takedown', target.key, target.teacher, String(target.questions).substring(0, 2000) + (target.fileName ? ' [file: ' + target.fileName + ']' : ''));
    if (target.fileId) {
      var root = DriveApp.getFolderById(props_().getProperty('FOLDER_ID'));
      var td = getOrMakeFolder_(root, '_Taken down');
      DriveApp.getFileById(target.fileId).moveTo(td);
    }
    sheet_('Submissions').deleteRow(target.row);
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
}

function adminFile_(p) {
  var target = allSubs_().filter(function (s) { return s.id === p.id; })[0];
  if (!target || !target.fileId) return { error: 'No file.' };
  var f = DriveApp.getFileById(target.fileId);
  if (f.getSize() > 6 * 1024 * 1024) return { error: 'File is large. Open it from the Drive folder instead.', driveUrl: f.getUrl() };
  return { ok: true, name: target.fileName, data: Utilities.base64Encode(f.getBlob().getBytes()) };
}

// ---------- entry points ----------

function doGet(e) {
  try {
    var a = (e.parameter && e.parameter.action) || 'status';
    if (a === 'status') return out_(publicStatus_());
    return out_({ error: 'Not found.' });
  } catch (err) {
    return out_({ error: 'Server error.' });
  }
}

function doPost(e) {
  try {
    var p = JSON.parse(e.postData.contents);
    switch (p.action) {
      case 'submit': return out_(handleSubmit_(p));
      case 'login': return out_(adminLogin_(p));
      case 'list':
        if (!validSession_(p.token)) return out_({ error: 'auth' });
        return out_(adminList_());
      case 'takedown':
        if (!validSession_(p.token)) return out_({ error: 'auth' });
        return out_(adminTakedown_(p));
      case 'file':
        if (!validSession_(p.token)) return out_({ error: 'auth' });
        return out_(adminFile_(p));
      default: return out_({ error: 'Not found.' });
    }
  } catch (err) {
    return out_({ error: 'Server error.' });
  }
}

/** Run ONCE from the editor after pasting: builds the sheet tabs and the subject list. */
function setup_(subjectRows) {
  var ss = ss_();
  ['Subjects', 'Submissions', 'History'].forEach(function (n) {
    if (!ss.getSheetByName(n)) ss.insertSheet(n);
  });
  var sub = ss.getSheetByName('Subjects');
  sub.clear();
  sub.appendRow(['Class', 'Subject', 'ClassSort', 'SubjectSort', 'Key']);
  subjectRows.forEach(function (r) { sub.appendRow([r[0], r[1], r[2], r[3], r[0] + '||' + r[1]]); });
  var sb = ss.getSheetByName('Submissions');
  if (sb.getLastRow() === 0) sb.appendRow(['Key', 'Class', 'Subject', 'Teacher', 'Contact', 'Questions', 'FileId', 'FileName', 'Time', 'Id']);
  var h = ss.getSheetByName('History');
  if (h.getLastRow() === 0) h.appendRow(['Time', 'Action', 'Key', 'Teacher', 'Detail']);
}
