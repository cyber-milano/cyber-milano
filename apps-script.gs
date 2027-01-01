/**
 * سايبر ميلانو — جسر Google Sheets (Apps Script)
 * ------------------------------------------------------------------
 * النسخة دي بتدعم «طابور العمليات» بتاع الموقع:
 *  • action=ops  → بيستقبل عمليات (تشغيل/إنهاء/إضافة جهاز…) ويطبقها
 *                  على الحالة المحفوظة، ومستحيل يطبق نفس العملية مرتين
 *                  (كل عملية ليها id والسيرفر بيسجل آخر 400 id).
 *  • action=put  → استبدال الحالة بالكامل (استرجاع نسخة / مسح شامل).
 *  • action=get  → قراءة الحالة.
 * وبيضيف كمان:
 *  • شيت «الجلسات» — سجل مقروء لكل جلسة (أبجريد فقط، مش بيعيد كتابة).
 *  • شيت «النسخ»   — نسخة احتياطية يومية كاملة، آخر 30 يوم.
 *
 * التركيب: Extensions ← Apps Script ← الصق الكود ← Deploy ← Manage
 * deployments ← تعديل النسخة الحالية ← Version: New version ← Deploy.
 */

var TOKEN = 'MILANO-2027';          // نفس الكلمة اللي في إعدادات الموقع
var SPREADSHEET_ID = '190plyk9I8BstjA3nubddUpPhwh7uH7QRDGF6DBldbXw'; // شيت «سايبر ميلانو — قاعدة البيانات»
var STATE_SHEET = 'state';
var DAYS_SHEET = 'الأيام';
var LEDGER_SHEET = 'الجلسات';
var BACKUP_SHEET = 'النسخ';
var DEBTS_SHEET = 'المديونية';
var CHUNK = 40000;
var MAX_ROWS = 60;
var APPLIED_KEEP = 400;
var BACKUP_DAYS = 30;

/* ================================ المداخل ================================ */

/** بيرجع ملف الشيت — سواء السكربت مربوط بالشيت أو مستقل */
function sheet() {
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || 'get';
  if (action === 'get') {
    return json({ ok: true, state: readState(), serverTime: Date.now() });
  }
  if (action === 'ping') {
    return json({ ok: true, pong: true, serverTime: Date.now() });
  }
  // التحقق من رقم المالك — الرقم محفوظ في الشيت بس، وكل الأجهزة بتسأل هنا
  if (action === 'auth') {
    var st = readState() || {};
    var want = String((st.settings && st.settings.pin) || '1234');
    var pin = String((e.parameter.pin || ''));
    var hash = String((e.parameter.p || '')).toLowerCase();
    var match = hash ? (hash === sha256hex(want)) : (pin !== '' && pin === want);
    return json({ ok: true, match: match, serverTime: Date.now() });
  }
  return json({ ok: false, error: 'unknown action' });
}

/** SHA-256 بصيغة hex — بتستخدم لمقارنة رقم الدخول من غير ما يتبعت صريح في اللينك */
function sha256hex(txt) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(txt), Utilities.Charset.UTF_8);
  var out = '';
  for (var i = 0; i < bytes.length; i++) {
    var b = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    out += (b < 16 ? '0' : '') + b.toString(16);
  }
  return out;
}

function doPost(e) {
  var body = {};
  try { body = JSON.parse(e.postData.contents); } catch (err) {}
  if (TOKEN && body.token !== TOKEN) {
    return json({ ok: false, error: 'bad token' });
  }

  var lock = LockService.getScriptLock();
  try { lock.waitLock(20000); } catch (err) { return json({ ok: false, error: 'busy' }); }

  try {
    if (body.action === 'put' && body.state) {
      writeState(body.state);
      return json({ ok: true, state: body.state });
    }

    if (body.action === 'ops') {
      var state = readState() || {};
      state = ensureShape(state);
      var applied = state.meta.appliedOps || [];
      var seen = {};
      for (var s = 0; s < applied.length; s++) seen[applied[s]] = true;

      var ops = body.ops || [];
      var done = [];
      for (var i = 0; i < ops.length; i++) {
        var op = ops[i];
        if (!op || !op.id || seen[op.id]) continue;
        state = applyOp(state, op);
        seen[op.id] = true;
        done.push(op.id);
      }

      if (done.length) {
        state.meta.appliedOps = (state.meta.appliedOps || []).concat(done);
        if (state.meta.appliedOps.length > APPLIED_KEEP) {
          state.meta.appliedOps = state.meta.appliedOps.slice(-APPLIED_KEEP);
        }
        writeState(state);
      }
      return json({ ok: true, applied: done, state: state, serverTime: Date.now() });
    }

    return json({ ok: false, error: 'unknown action' });
  } finally {
    try { lock.releaseLock(); } catch (err) {}
  }
}

/* ================================ الحالة ================================ */

function ensureShape(state) {
  if (!state || typeof state !== 'object') state = {};
  if (!state.settings) state.settings = {};
  if (!state.devices) state.devices = [];
  if (!state.sessions) state.sessions = {};
  if (!state.ledger) state.ledger = [];
  if (!state.debts) state.debts = [];
  if (!state.payments) state.payments = [];
  if (!state.days) state.days = [];
  if (!state.meta) state.meta = {};
  if (!state.meta.appliedOps) state.meta.appliedOps = [];
  return state;
}

/** نفس دالة applyOp اللي في assets/data.js — لازم يفضلوا متطابقين */
function applyOp(state, op) {
  state = ensureShape(state);
  var i, j, rec;

  switch (op.type) {
    case 'session.start':
      if (state.sessions[op.deviceId]) break;
      state.sessions[op.deviceId] = {
        deviceId: op.deviceId,
        mode: op.mode === 'timed' ? 'timed' : 'open',
        startedAt: Number(op.startedAt) || Date.now(),
        plannedMin: op.mode === 'timed' ? Math.max(1, Math.round(Number(op.plannedMin) || 0)) : null,
        rate: Number(op.rate) || 0,
        by: op.client || ''
      };
      break;

    case 'session.end':
      rec = op.entry;
      if (!rec || !rec.id) break;
      var exists = false;
      for (i = 0; i < state.ledger.length; i++) { if (state.ledger[i].id === rec.id) { exists = true; break; } }
      if (!exists) {
        state.ledger.unshift(rec);
        if (Number(rec.due) > 0 && rec.customerKey) {
          var debt = null;
          for (i = 0; i < state.debts.length; i++) {
            if (state.debts[i].key === rec.customerKey) { debt = state.debts[i]; break; }
          }
          if (debt) {
            debt.amount = Math.round((Number(debt.amount) + Number(rec.due)) * 100) / 100;
            debt.updatedAt = rec.endedAt || Date.now();
          } else {
            state.debts.push({
              id: 'debt-' + (rec.id || Date.now()),
              name: rec.customer,
              key: rec.customerKey,
              amount: Math.round(Number(rec.due) * 100) / 100,
              createdAt: rec.endedAt || Date.now(),
              updatedAt: rec.endedAt || Date.now()
            });
          }
        }
      }
      delete state.sessions[rec.deviceId];
      break;

    case 'debt.pay':
      var pay = op.payment;
      if (!pay || !pay.id) break;
      var dupPay = false;
      for (i = 0; i < state.payments.length; i++) { if (state.payments[i].id === pay.id) { dupPay = true; break; } }
      if (dupPay) break;
      state.payments.unshift(pay);
      var target = null;
      for (i = 0; i < state.debts.length; i++) {
        if (state.debts[i].id === pay.debtId || state.debts[i].key === pay.key) { target = state.debts[i]; break; }
      }
      if (target) {
        target.amount = Math.round((Number(target.amount) - Number(pay.amount)) * 100) / 100;
        target.updatedAt = pay.at;
        if (target.amount <= 0.004) {
          state.debts = state.debts.filter(function (d) { return d !== target; });
        }
      }
      break;

    case 'debt.remove':
      state.debts = state.debts.filter(function (d) { return d.id !== op.debtId; });
      break;

    case 'session.cancel':
      delete state.sessions[op.deviceId];
      break;

    case 'session.extend':
      var ses = state.sessions[op.deviceId];
      if (ses && ses.mode === 'timed') {
        ses.plannedMin = Math.max(1, (Number(ses.plannedMin) || 0) + (Number(op.minutes) || 0));
      }
      break;

    case 'device.add':
      if (op.device && op.device.id) {
        var has = false;
        for (i = 0; i < state.devices.length; i++) { if (state.devices[i].id === op.device.id) { has = true; break; } }
        if (!has) state.devices.push(op.device);
      }
      break;

    case 'device.remove':
      state.devices = state.devices.filter(function (d) { return d.id !== op.deviceId; });
      delete state.sessions[op.deviceId];
      break;

    case 'device.rename':
      state.devices.forEach(function (d) { if (d.id === op.deviceId) d.name = op.name; });
      break;

    case 'settings.set':
      var allow = ['cafeName', 'hourlyRate', 'currency', 'roundingStep', 'pin', 'minCharge'];
      var vals = op.values || {};
      Object.keys(vals).forEach(function (k) {
        if (allow.indexOf(k) >= 0) state.settings[k] = vals[k];
      });
      break;

    case 'day.close':
      rec = op.record;
      if (!rec || !rec.date) break;
      j = -1;
      for (i = 0; i < state.days.length; i++) { if (state.days[i].date === rec.date) { j = i; break; } }
      if (j >= 0) state.days[j] = rec; else state.days.push(rec);
      state.days.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
      break;

    case 'days.reset':
      state.days = [];
      break;
  }
  return state;
}

function readState() {
  var ss = sheet();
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

function writeState(state) {
  state = ensureShape(state);
  appendLedger(state);      // بيحدّث meta.ledgerWritten
  writeDebts(state);        // شيت المديونية
  maybeBackup(state);       // بيحدّث meta.lastBackup
  writeStateSheet(state);
  writeDaysIfChanged(state);
}

function writeStateSheet(state) {
  var ss = sheet();
  var sh = ss.getSheetByName(STATE_SHEET) || ss.insertSheet(STATE_SHEET);

  var raw = JSON.stringify(state);
  var chunks = [];
  for (var i = 0; i < raw.length; i += CHUNK) chunks.push([raw.substr(i, CHUNK)]);
  if (!chunks.length) chunks = [['']];

  sh.clear();
  sh.getRange(1, 1, chunks.length, 1).setValues(chunks);
  sh.getRange(chunks.length + 1, 1, Math.max(1, MAX_ROWS - chunks.length), 1).clearContent();
}

/* ------------------------------ الأيام ------------------------------ */

function writeDaysIfChanged(state) {
  var days = state.days || [];
  var sig = JSON.stringify(days);
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('daysSig') === sig) return;

  var ss = sheet();
  var sh = ss.getSheetByName(DAYS_SHEET) || ss.insertSheet(DAYS_SHEET);

  sh.clear();
  sh.getRange(1, 1, 1, 6).setValues([['التاريخ', 'التحصيل', 'قبض الموظفين', 'الكهربا', 'مصاريف تانية', 'صافي الربح']]);

  if (days.length) {
    var rows = days.map(function (d) {
      return [d.date, d.revenue || 0, d.employees || 0, d.electricity || 0, d.other || 0, d.net || 0];
    });
    sh.getRange(2, 1, rows.length, 6).setValues(rows);
  }
  props.setProperty('daysSig', sig);
}

/* ------------------------------ سجل الجلسات ------------------------------ */

function appendLedger(state) {
  var ledger = state.ledger || [];
  var written = Number(state.meta.ledgerWritten || 0);
  if (ledger.length <= written) { state.meta.ledgerWritten = Math.min(written, ledger.length); return; }

  var ss = sheet();
  var sh = ss.getSheetByName(LEDGER_SHEET) || ss.insertSheet(LEDGER_SHEET);

  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, 9).setValues([['التاريخ', 'اليوم', 'الجهاز', 'النوع', 'البداية', 'النهاية', 'الدقايق', 'سعر الساعة', 'المبلغ']]);
    sh.setFrozenRows(1);
  }

  // الجلسات الجديدة بتتضاف في أول المصفوفة، فبنكتب من الأقدم للأحدث
  var fresh = ledger.slice(0, ledger.length - written).slice().reverse();
  var rows = fresh.map(function (e) {
    return [
      e.day || '',
      e.day || '',
      e.deviceName || e.deviceId || '',
      e.mode === 'timed' ? 'محدد ' + (e.plannedMin || '') + ' د' : 'مفتوح',
      timeOf(e.startedAt),
      timeOf(e.endedAt),
      Math.round(Number(e.minutes) || 0),
      Number(e.rate) || 0,
      Number(e.amount) || 0
    ];
  });
  if (rows.length) {
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, 9).setValues(rows);
  }
  state.meta.ledgerWritten = ledger.length;
}

function timeOf(ts) {
  if (!ts) return '';
  try {
    return Utilities.formatDate(new Date(ts), Session.getScriptTimeZone(), 'HH:mm');
  } catch (err) { return ''; }
}

/* ------------------------------ المديونية ------------------------------ */

function writeDebts(state) {
  var debts = state.debts || [];
  var sig = JSON.stringify(debts.map(function (d) { return [d.name, d.amount]; }));
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('debtsSig') === sig) return;

  var ss = sheet();
  var sh = ss.getSheetByName(DEBTS_SHEET) || ss.insertSheet(DEBTS_SHEET);

  sh.clear();
  sh.getRange(1, 1, 1, 3).setValues([['الاسم', 'المبلغ المتبقي', 'آخر تحديث']]);

  if (debts.length) {
    var rows = debts.map(function (d) {
      return [d.name || '', Number(d.amount) || 0, timeOf(d.updatedAt)];
    });
    sh.getRange(2, 1, rows.length, 3).setValues(rows);
  }
  props.setProperty('debtsSig', sig);
}

/* ------------------------------ النسخة الاحتياطية ------------------------------ */

function maybeBackup(state) {
  var today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  if (state.meta.lastBackup === today) return;

  var ss = sheet();
  var sh = ss.getSheetByName(BACKUP_SHEET) || ss.insertSheet(BACKUP_SHEET);

  var existing = [];
  var lastRow = sh.getLastRow();
  if (lastRow > 0) {
    existing = sh.getRange(1, 1, lastRow, 3).getValues();
  }

  var cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - BACKUP_DAYS);
  var cutoffKey = Utilities.formatDate(cutoff, Session.getScriptTimeZone(), 'yyyy-MM-dd');

  var kept = existing.filter(function (r) { return r[0] && String(r[0]) >= cutoffKey; });

  var raw = JSON.stringify(state);
  var chunks = [];
  for (var i = 0; i < raw.length; i += CHUNK) chunks.push([today, chunks.length, raw.substr(i, CHUNK)]);

  var rows = kept.concat(chunks);
  sh.clear();
  if (rows.length) sh.getRange(1, 1, rows.length, 3).setValues(rows);

  state.meta.lastBackup = today;
}

/* ------------------------------ أدوات ------------------------------ */

function json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
