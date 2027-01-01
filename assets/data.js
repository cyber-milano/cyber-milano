/* =====================================================================
   سايبر ميلانو — طبقة البيانات (Data Layer)
   ---------------------------------------------------------------------
   كل التخزين بيعدي من هنا وبس. الواجهة ما تعرفش إذا البيانات في
   localStorage ولا في Google Sheets، فالسويتش بيحصل من مكان واحد.
   ===================================================================== */
(function (global) {
  'use strict';

  var CONFIG_KEY = 'cyber-milano-config';
  var STATE_KEY = 'cyber-milano-state-v1';

  /* ------------------------------------------------------------------
     إعدادات الاتصال — الافتراضي إن كل البيانات على Google Sheets
     (شيت «سايبر ميلانو — قاعدة البيانات» على حساب milanoc043@gmail.com).
     لو المالك غيّر الرابط من لوحة المالك، القيمة المحفوظة هي اللي بتشتغل.
     ------------------------------------------------------------------ */
  var DEFAULTS = {
    mode: 'sheets',   // 'sheets' = جوجل شيت  |  'local' = تخزين المتصفح
    sheetsEndpoint: 'https://script.google.com/macros/s/AKfycbx7ilu26UWG4Gix8uIzNPaNSGmOZXN1NWrk_my-R_de0GsHnhLJjOF4vTQ7CvsdFFPWGA/exec',
    sheetsToken: 'MILANO-2027'
  };

  var config = {
    mode: DEFAULTS.mode,
    sheetsEndpoint: DEFAULTS.sheetsEndpoint,
    sheetsToken: DEFAULTS.sheetsToken
  };

  function readConfig() {
    try {
      var raw = localStorage.getItem(CONFIG_KEY);
      if (raw) {
        var o = JSON.parse(raw);
        if (o && typeof o === 'object') {
          if (o.mode === 'sheets' || o.mode === 'local') config.mode = o.mode;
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
      v: 1,
      settings: {
        cafeName: 'سايبر ميلانو',
        hourlyRate: 20,          // جنيه / ساعة
        currency: 'ج.م',
        roundingStep: 0.25,      // التقريب لأقرب ربع جنيه
        pin: '1234',             // PIN المالك
        minCharge: 0.25          // أقل مبلغ لأي جلسة
      },
      devices: devices,
      sessions: {},              // deviceId -> { mode, startedAt, plannedMin, rate }
      ledger: [],                // جلسات منتهية
      days: [],                  // أيام مقفولة: { date, revenue, employees, electricity, other, net, closedAt }
      meta: { createdAt: Date.now() }
    };
  }

  /* ترقية الحالة القديمة لما نضيف حقول جديدة */
  function migrate(state) {
    var def = defaultState();
    if (!state || typeof state !== 'object') return def;
    state.v = 1;
    state.settings = Object.assign({}, def.settings, state.settings || {});
    state.devices = Array.isArray(state.devices) ? state.devices : def.devices;
    state.sessions = state.sessions && typeof state.sessions === 'object' ? state.sessions : {};
    state.ledger = Array.isArray(state.ledger) ? state.ledger : [];
    state.days = Array.isArray(state.days) ? state.days : [];
    state.meta = state.meta || { createdAt: Date.now() };
    return state;
  }

  /* --------------------------- المحوّلات (Adapters) --------------------------- */

  var memoryFallback = null; // لو المتصفح مانع localStorage

  var localAdapter = {
    name: 'local',
    load: function () {
      try {
        var raw = localStorage.getItem(STATE_KEY);
        if (raw) return JSON.parse(raw);
      } catch (e) {
        return memoryFallback;
      }
      return memoryFallback;
    },
    save: function (state) {
      var raw = JSON.stringify(state);
      try {
        localStorage.setItem(STATE_KEY, raw);
      } catch (e) {
        memoryFallback = state;
      }
    }
  };

  var sheetsAdapter = {
    name: 'sheets',
    load: function () {
      var url = config.sheetsEndpoint;
      if (!url) return Promise.reject(new Error('مفيش رابط Apps Script محفوظ'));
      var full = url + (url.indexOf('?') === -1 ? '?' : '&') +
        'action=get&token=' + encodeURIComponent(config.sheetsToken || '');
      return fetch(full, { method: 'GET', cache: 'no-store' })
        .then(function (r) {
          if (!r.ok) throw new Error('السيرفر رجّع ' + r.status);
          return r.json();
        })
        .then(function (json) {
          return json && json.state ? json.state : null;
        });
    },
    save: function (state) {
      var url = config.sheetsEndpoint;
      if (!url) return Promise.resolve();
      // text/plain + no-cors: Apps Script بيحوّل الطلب (302) لرابط تاني،
      // والوضع ده بيخلي المتصفح يبعته ويستقبل التحويل من غير ما يرفضه CORS.
      return fetch(url, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'put',
          token: config.sheetsToken || '',
          state: state
        })
      }).then(function (r) {
        return r;
      });
    }
  };

  function activeAdapter() {
    return config.mode === 'sheets' && config.sheetsEndpoint ? sheetsAdapter : localAdapter;
  }

  /* ------------------------------ المتجر ------------------------------ */

  var listeners = [];
  var lastSaveAt = 0;
  var pollTimer = null;
  var onError = null;

  function notify() {
    listeners.forEach(function (fn) {
      try { fn(db.state); } catch (e) { console.error(e); }
    });
  }

  function reportError(err) {
    console.warn('[CyberDB]', err);
    if (typeof onError === 'function') onError(err);
  }

  var db = {
    config: config,
    state: null,

    init: function () {
      readConfig();
      var adapter = activeAdapter();
      var loaded = adapter.load();

      return Promise.resolve(loaded)
        .catch(function (err) {
          reportError(err);
          return localAdapter.load();          // لو السيرفر وقع، نكمل بالنسخة المحلية
        })
        .then(function (state) {
          db.state = migrate(state || localAdapter.load() || null);
          localAdapter.save(db.state);
          window.addEventListener('storage', function (ev) {
            if (ev.key === STATE_KEY && config.mode === 'local' && ev.newValue) {
              try { db.state = migrate(JSON.parse(ev.newValue)); notify(); } catch (e) {}
            }
          });
          return db.state;
        });
    },

    get: function () { return db.state; },

    /* أي تغيير في البيانات لازم يعدي من هنا */
    commit: function () {
      var adapter = activeAdapter();
      lastSaveAt = Date.now();
      localAdapter.save(db.state);             // نسخة محلية دايماً (كاش + أوفلاين)
      if (adapter === sheetsAdapter) {
        adapter.save(db.state).catch(reportError);
      }
      notify();
    },

    subscribe: function (fn) {
      listeners.push(fn);
      return function () {
        listeners = listeners.filter(function (f) { return f !== fn; });
      };
    },

    onError: function (fn) { onError = fn; },

    /* تحديث دوري لما البيانات على Google Sheets (جهازين مختلفين) */
    startPolling: function (ms) {
      if (pollTimer) clearInterval(pollTimer);
      if (config.mode !== 'sheets' || !config.sheetsEndpoint) return;
      pollTimer = setInterval(function () {
        if (Date.now() - lastSaveAt < 4000) return;   // ما نضربش تعديل لسه محصل
        sheetsAdapter.load().then(function (fresh) {
          if (!fresh) return;
          var a = JSON.stringify(migrate(fresh));
          var b = JSON.stringify(db.state);
          if (a !== b) { db.state = migrate(fresh); localAdapter.save(db.state); notify(); }
        }).catch(function () {});
      }, ms || 15000);
    },

    stopPolling: function () {
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = null;
    },

    /* ---------- إعدادات الاتصال ---------- */
    setMode: function (mode, endpoint, token) {
      config.mode = mode === 'sheets' ? 'sheets' : 'local';
      if (typeof endpoint === 'string') config.sheetsEndpoint = endpoint.trim();
      if (typeof token === 'string') config.sheetsToken = token.trim();
      writeConfig();
    },

    testSheets: function () {
      return sheetsAdapter.load().then(function (s) {
        return { ok: true, hasData: !!s };
      });
    },

    /* ---------- نسخ احتياطي ---------- */
    exportState: function () { return JSON.stringify(db.state, null, 2); },

    importState: function (json) {
      var parsed = JSON.parse(json);
      db.state = migrate(parsed);
      db.commit();
      return db.state;
    },

    resetAll: function () {
      db.state = defaultState();
      db.commit();
    },

    /* ---------- أدوات ---------- */
    uid: function (prefix) {
      return (prefix || 'id') + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    },

    defaultState: defaultState
  };

  global.CyberDB = db;
})(window);
