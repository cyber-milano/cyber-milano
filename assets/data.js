/* =====================================================================
   سايبر ميلانو — طبقة البيانات (Data Layer) — إصدار أوفلاين-فرست
   ---------------------------------------------------------------------
   الفكرة:
   • كل عملية (تشغيل وقت، إنهاء، إضافة جهاز…) بتتطبق فورًا على الشاشة
     وبتتخزن في طابور محلي دائم (localStorage).
   • الطابور بيتزامن مع Google Sheets أول ما النت يرجع، مع إعادة محاولة
     تلقائية، ومفيش عملية بتضيع: كل عملية ليها id، والسيرفر بيرفض تكرارها.
   • القراءة بتبدأ من الكاش المحلي فورًا، وبعدين تتحدث من الشيت في الخلفية.
   ===================================================================== */
(function (global) {
  'use strict';

  var CONFIG_KEY = 'cyber-milano-config';
  var STATE_KEY  = 'cyber-milano-state-v1';
  var QUEUE_KEY  = 'cyber-milano-queue-v1';
  var CLIENT_KEY = 'cyber-milano-client-v1';
  var META_KEY   = 'cyber-milano-sync-v1';
  var SYNCED_KEY = 'cyber-milano-synced-v1';   // هل الجهاز ده زامن الشيت قبل كده؟

  /* ------------------------------------------------------------------
     إعدادات الاتصال — البيانات دايمًا على Google Sheets
     ------------------------------------------------------------------ */
  var DEFAULTS = {
    sheetsEndpoint: 'https://script.google.com/macros/s/AKfycbx7ilu26UWG4Gix8uIzNPaNSGmOZXN1NWrk_my-R_de0GsHnhLJjOF4vTQ7CvsdFFPWGA/exec',
    sheetsToken: 'MILANO-2027'
  };

  var config = {
    mode: 'sheets',
    sheetsEndpoint: DEFAULTS.sheetsEndpoint,
    sheetsToken: DEFAULTS.sheetsToken
  };

  function readConfig() {
    try {
      var raw = localStorage.getItem(CONFIG_KEY);
      if (raw) {
        var o = JSON.parse(raw);
        if (o && typeof o === 'object') {
          if (o.sheetsEndpoint) config.sheetsEndpoint = o.sheetsEndpoint;
          if (o.sheetsToken) config.sheetsToken = o.sheetsToken;
        }
      }
    } catch (e) { /* ignore */ }
    return config;
  }

  function writeConfig() {
    try { localStorage.setItem(CONFIG_KEY, JSON.stringify(config)); } catch (e) {}
  }

  /* ------------------------- الحالة الافتراضية ------------------------- */

  function defaultState() {
    var devices = [];
    for (var i = 1; i <= 6; i++) {
      devices.push({ id: 'd' + i, name: 'جهاز ' + i, note: '', createdAt: Date.now() });
    }
    return {
      v: 2,
      settings: {
        cafeName: 'سايبر ميلانو',
        hourlyRate: 20,
        currency: 'ج.م',
        roundingStep: 0.25,
        pin: '1234',
        minCharge: 0.25
      },
      devices: devices,
      sessions: {},
      ledger: [],
      debts: [],                 // مديونيات: { id, name, key, amount, createdAt, updatedAt }
      payments: [],              // سداد مديونيات: { id, debtId, name, amount, at, day, by }
      days: [],
      meta: { createdAt: Date.now(), appliedOps: [], lastBackup: null, ledgerWritten: 0 }
    };
  }

  function migrate(state) {
    var def = defaultState();
    if (!state || typeof state !== 'object') return def;
    state.v = 2;
    state.settings = Object.assign({}, def.settings, state.settings || {});
    state.devices = Array.isArray(state.devices) ? state.devices : def.devices;
    state.sessions = state.sessions && typeof state.sessions === 'object' ? state.sessions : {};
    state.ledger = Array.isArray(state.ledger) ? state.ledger : [];
    state.debts = Array.isArray(state.debts) ? state.debts : [];
    state.payments = Array.isArray(state.payments) ? state.payments : [];
    state.days = Array.isArray(state.days) ? state.days : [];
    state.meta = Object.assign({}, def.meta, state.meta || {});
    if (!Array.isArray(state.meta.appliedOps)) state.meta.appliedOps = [];
    return state;
  }

  /* =========================== تطبيق العمليات ===========================
     نفس الدالة دي موجودة حرفيًا في apps-script.gs — أي تعديل هنا لازم
     يتنقل هناك كمان، عشان الشاشة والسيرفر يحسبوا نفس الحاجة.
     ==================================================================== */
  function applyOp(state, op) {
    if (!state || typeof state !== 'object') state = defaultState();
    if (!state.settings || typeof state.settings !== 'object') state.settings = {};
    if (!Array.isArray(state.devices)) state.devices = [];
    if (!state.sessions || typeof state.sessions !== 'object') state.sessions = {};
    if (!Array.isArray(state.ledger)) state.ledger = [];
    if (!Array.isArray(state.days)) state.days = [];
    if (!state.meta || typeof state.meta !== 'object') state.meta = {};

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
          // الباقي على الزبون → مديونية باسمه (نفس الاسم = نفس الصف)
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

  /** توحيد الاسم للمطابقة: تشكيل/تطويل/همزات/ة/ى */
  function normName(name) {
    return String(name == null ? '' : name)
      .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
      .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      .replace(/\u0629/g, '\u0647')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  /* ------------------------------ تخزين محلي ------------------------------ */

  var memoryState = null, memoryQueue = null;

  function lsGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function lsSet(key, val) {
    try { localStorage.setItem(key, val); } catch (e) {}
  }

  function readQueue() {
    try {
      var raw = lsGet(QUEUE_KEY);
      if (!raw) return [];
      var arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function writeQueue(q) { lsSet(QUEUE_KEY, JSON.stringify(q)); }

  function clientId() {
    var id = lsGet(CLIENT_KEY);
    if (!id) {
      id = 'c-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      lsSet(CLIENT_KEY, id);
    }
    return id;
  }

  /* ------------------------------ شبكة ------------------------------ */

  function endpoint() { return config.sheetsEndpoint; }

  function netGet() {
    var url = endpoint();
    if (!url) return Promise.reject(new Error('مفيش رابط Apps Script محفوظ'));
    var full = url + (url.indexOf('?') === -1 ? '?' : '&') +
      'action=get&token=' + encodeURIComponent(config.sheetsToken || '') + '&t=' + Date.now();
    return fetch(full, { method: 'GET', cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('السيرفر رجّع ' + r.status);
      return r.json();
    });
  }

  /* POST بدون قراءة الرد (no-cors) — أسرع وأبسط مع تحويلات Apps Script */
  function netPost(payload) {
    var url = endpoint();
    if (!url) return Promise.reject(new Error('مفيش رابط'));
    return fetch(url, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
  }

  /* ------------------------------ الحالة الداخلية ------------------------------ */

  var db = {
    config: config,
    state: null,
    queue: [],
    status: { online: true, syncing: false, pending: 0, lastSyncAt: 0, lastError: null, lastBackup: null }
  };

  var listeners = [];
  var statusListeners = [];
  var retryTimer = null;
  var pollTimer = null;
  var syncing = false;
  var backoff = 1500;
  var lastSaveAt = 0;

  function notify() {
    listeners.forEach(function (fn) { try { fn(db.state); } catch (e) { console.error(e); } });
  }

  function paintStatus() {
    db.status.pending = db.queue.length;
    db.status.online = (typeof navigator === 'undefined' || navigator.onLine !== false);
    db.status.lastBackup = db.state && db.state.meta ? db.state.meta.lastBackup : null;
    statusListeners.forEach(function (fn) { try { fn(db.status); } catch (e) {} });
  }

  function persist() {
    try { lsSet(STATE_KEY, JSON.stringify(db.state)); } catch (e) { memoryState = db.state; }
    writeQueue(db.queue);
  }

  /* ------------------------------ المزامنة ------------------------------ */

  function scheduleRetry() {
    if (retryTimer) return;
    var wait = Math.min(backoff, 60000);
    backoff = Math.min(backoff * 1.8, 60000);
    retryTimer = setTimeout(function () {
      retryTimer = null;
      sync();
    }, wait);
  }

  /**
   * المزامنة:
   * 1) لو فيه عمليات مستنية → ابعتها للسيرفر.
   * 2) اقرا الحالة من الشيت دايمًا عشان نتأكد إن العمليات وصلت ونشوف
   *    اللي حصل على أجهزة تانية.
   * 3) شيل من الطابور اللي السيرفر أكده، وأعد تطبيق اللي لسه مستني.
   */
  function sync() {
    if (syncing) return Promise.resolve();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      paintStatus();
      scheduleRetry();
      return Promise.resolve();
    }

    syncing = true;
    db.status.syncing = true;
    paintStatus();

    var batch = db.queue.slice(0, 30);
    var post = batch.length
      ? netPost({ action: 'ops', token: config.sheetsToken || '', ops: batch, client: clientId() }).catch(function () { return null; })
      : Promise.resolve(null);

    return post
      .then(function () { return netGet(); })
      .then(function (json) {
        var serverState = json && json.state ? migrate(json.state) : null;
        if (serverState) {
          var applied = (serverState.meta && serverState.meta.appliedOps) || [];
          var appliedMap = {};
          applied.forEach(function (id) { appliedMap[id] = 1; });
          // لو السيرفر مفيهوش أثر العملية، نسيبها في الطابور (هتتبعت تاني)
          var stillPending = db.queue.filter(function (op) { return !appliedMap[op.id]; });
          db.queue = stillPending;
          var merged = serverState;
          stillPending.forEach(function (op) { merged = applyOp(merged, op); });
          db.state = merged;
        }
        lastSaveAt = Date.now();
        lsSet(SYNCED_KEY, String(Date.now()));
        db.status.lastSyncAt = Date.now();
        db.status.lastError = null;
        backoff = 1500;
        persist();
        if (db.queue.length) {
          db.status.syncing = false;
          paintStatus();
          notify();
          scheduleRetry();
        } else {
          db.status.syncing = false;
          paintStatus();
          notify();
        }
        return true;
      })
      .catch(function (err) {
        db.status.lastError = err && err.message ? err.message : 'تعذر الاتصال';
        db.status.syncing = false;
        paintStatus();
        scheduleRetry();
        return false;
      })
      .then(function (ok) {
        syncing = false;
        return ok;
      });
  }

  /* =============================== الواجهة العامة =============================== */

  db.init = function () {
    readConfig();
    clientId();

    var cached = null;
    try { var raw = lsGet(STATE_KEY); if (raw) cached = JSON.parse(raw); } catch (e) {}
    db.state = migrate(cached || defaultState());
    db.queue = readQueue();
    paintStatus();

    window.addEventListener('online', function () { backoff = 800; paintStatus(); sync(); });
    window.addEventListener('offline', function () { paintStatus(); });

    // مزامنة أولى في الخلفية (الشاشة ظاهرة بالفعل من الكاش)
    setTimeout(sync, 60);
    return Promise.resolve(db.state);
  };

  db.get = function () { return db.state; };

  /** إرسال عملية: تتطبق فورًا محليًا وتدخل الطابور */
  db.dispatch = function (op) {
    op.id = op.id || ('op-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8));
    op.ts = op.ts || Date.now();
    op.client = op.client || clientId();

    db.state = applyOp(db.state, op);
    db.queue.push(op);
    lastSaveAt = Date.now();
    persist();
    notify();
    paintStatus();
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    sync();
    return op;
  };

  /** متوافق مع الكود القديم: يحفظ ويطلق مزامنة */
  db.commit = function () {
    lastSaveAt = Date.now();
    persist();
    notify();
    sync();
  };

  db.subscribe = function (fn) {
    listeners.push(fn);
    return function () { listeners = listeners.filter(function (f) { return f !== fn; }); };
  };

  db.onStatus = function (fn) {
    statusListeners.push(fn);
    try { fn(db.status); } catch (e) {}
    return function () { statusListeners = statusListeners.filter(function (f) { return f !== fn; }); };
  };

  db.onError = function (fn) { db._onError = fn; };

  db.syncNow = function () { backoff = 800; return sync(); };

  db.queueSize = function () { return db.queue.length; };

  /* تحديث دوري — بس لما مفيش عمليات مستنية (عشان ما نضربش مزامنة شغالة) */
  db.startPolling = function (ms) {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(function () {
      if (db.queue.length || syncing) return;
      if (Date.now() - lastSaveAt < 4000) return;
      sync();
    }, ms || 20000);
  };

  db.stopPolling = function () { if (pollTimer) clearInterval(pollTimer); pollTimer = null; };

  /* ------------------------------ الإعدادات ------------------------------ */

  db.setMode = function (mode, endpointUrl, token) {
    config.mode = 'sheets';
    if (typeof endpointUrl === 'string') config.sheetsEndpoint = endpointUrl.trim();
    if (typeof token === 'string') config.sheetsToken = token.trim();
    writeConfig();
  };

  db.testSheets = function () {
    return netGet().then(function (json) {
      return { ok: true, hasData: !!(json && json.state) };
    });
  };

  /* ------------------------------ نسخ واسترجاع ------------------------------ */

  db.exportState = function () { return JSON.stringify(db.state, null, 2); };

  db.importState = function (json) {
    var parsed = migrate(JSON.parse(json));
    db.state = parsed;
    db.queue = [];
    persist();
    notify();
    paintStatus();
    return netPost({ action: 'put', token: config.sheetsToken || '', state: parsed }).then(function () {
      return sync();
    });
  };

  db.resetAll = function () {
    db.state = defaultState();
    db.queue = [];
    persist();
    notify();
    paintStatus();
    return netPost({ action: 'put', token: config.sheetsToken || '', state: db.state }).then(function () {
      return sync();
    });
  };

  /* ------------------------------ أدوات ------------------------------ */

  db.uid = function (prefix) {
    return (prefix || 'id') + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  };

  /* --------------------------- التحقق من رقم المالك ---------------------------
     الرقم الأصلي محفوظ في الشيت بس. الجهاز بيسأل السيرفر (action=auth) كل مرة
     وهو متصل، فالرقم القديم بيبوظ على طول على كل الأجهزة. لو النت مقطوع،
     بنقبل آخر رقم معروف على الجهاز — بشرط إن الجهاز زامن الشيت قبل كده.
     ========================================================================== */

  function toHex(buf) {
    var b = new Uint8Array(buf), out = '';
    for (var i = 0; i < b.length; i++) out += (b[i] < 16 ? '0' : '') + b[i].toString(16);
    return out;
  }

  db.pinHash = function (pin) {
    try {
      if (global.crypto && global.crypto.subtle && global.TextEncoder) {
        return global.crypto.subtle
          .digest('SHA-256', new TextEncoder().encode(String(pin)))
          .then(toHex)
          .catch(function () { return null; });
      }
    } catch (e) {}
    return Promise.resolve(null);
  };

  db.hasSynced = function () { return !!lsGet(SYNCED_KEY); };

  db.verifyPin = function (pin) {
    var localOk = String(pin) === String((db.state.settings || {}).pin);
    var offline = (typeof navigator !== 'undefined' && navigator.onLine === false);
    var base = endpoint();

    if (offline || !base) {
      return Promise.resolve({ ok: localOk && db.hasSynced(), source: 'cache', offline: true });
    }

    return db.pinHash(String(pin)).then(function (hash) {
      var qs = 'action=auth&token=' + encodeURIComponent(config.sheetsToken || '') +
        (hash ? '&p=' + hash : '&pin=' + encodeURIComponent(String(pin))) +
        '&t=' + Date.now();
      var full = base + (base.indexOf('?') === -1 ? '?' : '&') + qs;
      return fetch(full, { method: 'GET', cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
        .then(function (j) {
          if (j && typeof j.match === 'boolean') return { ok: !!j.match, source: 'server' };
          // السيرفر القديم لسه مش متحدث → نرجع للنسخة المحفوظة
          return { ok: localOk && db.hasSynced(), source: 'cache' };
        });
    }).catch(function () {
      return { ok: localOk && db.hasSynced(), source: 'cache', offline: true };
    });
  };

  db.applyOp = applyOp;
  db.normName = normName;
  db.defaultState = defaultState;
  db.clientId = clientId;

  global.CyberDB = db;
})(window);
