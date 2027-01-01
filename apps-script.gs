/**
 * سايبر ميلانو — جسر Google Sheets (Apps Script)
 * ------------------------------------------------------------------
 * طريقة التركيب:
 *  1) اعمل Google Sheet جديد باسم «سايبر ميلانو».
 *  2) من القايمة: Extensions ← Apps Script.
 *  3) امسح اللي موجود والصق الكود ده كله.
 *  4) غيّر TOKEN تحت لأي كلمة سر تختارها (ونفس الكلمة تكتبها في الإعدادات).
 *  5) Deploy ← New deployment ← Web app
 *       Execute as: Me
 *       Who has access: Anyone
 *  6) انسخ رابط الـ /exec وحطه في تاب «الإعدادات» في الموقع.
 *
 * ملاحظة: البيانات بتتخزن كنص JSON مقسّم على خلايا عمود A (كل خلية 40,000 حرف)
 * عشان نتجنب حد الـ 50,000 حرف في الخلية الواحدة.
 */

var TOKEN = 'MILANO-2027';          // غيّرها
var STATE_SHEET = 'state';
var DAYS_SHEET = 'الأيام';
var CHUNK = 40000;
var MAX_ROWS = 60;

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || 'get';
  if (action === 'get') {
    return json({ ok: true, state: readState() });
  }
  if (action === 'ping') {
    return json({ ok: true, pong: true });
  }
  return json({ ok: false, error: 'unknown action' });
}

function doPost(e) {
  var body = {};
  try { body = JSON.parse(e.postData.contents); } catch (err) {}
  if (TOKEN && body.token !== TOKEN) {
    return json({ ok: false, error: 'bad token' });
  }
  if (body.action === 'put' && body.state) {
    writeState(body.state);
    return json({ ok: true });
  }
  return json({ ok: false, error: 'unknown action' });
}

/* ------------------------------ قراءة ------------------------------ */

function readState() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(STATE_SHEET);
  if (!sh) return null;

  var last = sh.getLastRow();
  if (last < 1) return null;

  var values = sh.getRange(1, 1, last, 1).getValues();
  var raw = '';
  for (var i = 0; i < values.length; i++) {
    if (values[i][0]) raw += values[i][0];
  }
  if (!raw) return null;

  try { return JSON.parse(raw); } catch (err) { return null; }
}

/* ------------------------------ كتابة ------------------------------ */

function writeState(state) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(STATE_SHEET) || ss.insertSheet(STATE_SHEET);

  var raw = JSON.stringify(state);
  var chunks = [];
  for (var i = 0; i < raw.length; i += CHUNK) {
    chunks.push([raw.substr(i, CHUNK)]);
  }
  if (!chunks.length) chunks = [['']];

  sh.clear();
  sh.getRange(1, 1, chunks.length, 1).setValues(chunks);
  sh.getRange(chunks.length + 1, 1, Math.max(1, MAX_ROWS - chunks.length), 1).clearContent();

  writeDays(state.days || []);
}

/** نسخة مقروءة من الأيام لصاحب المحل */
function writeDays(days) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(DAYS_SHEET) || ss.insertSheet(DAYS_SHEET);

  sh.clear();
  sh.getRange(1, 1, 1, 6).setValues([['التاريخ', 'التحصيل', 'قبض الموظفين', 'الكهربا', 'مصاريف تانية', 'صافي الربح']]);

  if (days.length) {
    var rows = days.map(function (d) {
      return [d.date, d.revenue || 0, d.employees || 0, d.electricity || 0, d.other || 0, d.net || 0];
    });
    sh.getRange(2, 1, rows.length, 6).setValues(rows);
  }
}

function json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
