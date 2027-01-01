/* سايبر ميلانو — صفحة الموظف */
(function () {
  'use strict';

  var App = window.CyberApp;
  var DB = window.CyberDB;
  var grid;

  document.addEventListener('DOMContentLoaded', function () {
    DB.init().then(function () {
      grid = document.getElementById('grid');
      App.mountDevices(grid, {});
      paintChrome();

      setInterval(tick, 1000);

      DB.subscribe(function () {
        paintChrome();
        if (grid.__render) grid.__render();
      });

      DB.onStatus(paintSync);

      DB.onError(function (err) {
        App.toast('مشكلة في الحفظ: ' + (err && err.message ? err.message : 'غير معروف'), 'warn');
      });

      DB.startPolling(20000);

      // لما نرجع للصفحة بعد ما كانت في الخلفية، نحدّث فورًا
      document.addEventListener('visibilitychange', function () {
        if (!document.hidden) { App.paintAll(); DB.syncNow(); }
      });
    });
  });

  function paintChrome() {
    var s = DB.state;
    var settings = s.settings;
    var busy = Object.keys(s.sessions).length;

    document.title = settings.cafeName + ' — لوحة الموظف';

    document.querySelectorAll('[data-cafe]').forEach(function (el) {
      el.textContent = settings.cafeName;
    });

    var rate = document.querySelector('[data-rate]');
    if (rate) rate.textContent = App.fmtMoney(settings.hourlyRate);

    setText('[data-stat="free"]', String(Math.max(0, s.devices.length - busy)));
    setText('[data-stat="busy"]', String(busy));
  }

  /* مؤشر الحالة: متصل / بيزامن / فيه عمليات مستنية / من غير نت */
  function paintSync(st) {
    var pill = document.getElementById('syncPill');
    if (!pill) return;
    var txt = pill.querySelector('[data-sync-text]');
    var label, cls;

    if (!st.online) {
      label = st.pending ? 'من غير نت · ' + st.pending + ' مستنية' : 'من غير نت';
      cls = 'is-offline';
    } else if (st.syncing) {
      label = 'بيزامن…';
      cls = 'is-syncing';
    } else if (st.pending) {
      label = st.pending + ' عملية مستنية';
      cls = 'is-pending';
    } else {
      label = 'متصل';
      cls = 'is-online';
    }

    pill.className = 'pill sync-pill ' + cls;
    if (txt) txt.textContent = label;
    pill.title = st.lastSyncAt
      ? 'آخر مزامنة: ' + new Date(st.lastSyncAt).toLocaleTimeString('ar-EG')
      : 'لسه ما اتزامنتش';
  }

  function setText(sel, val) {
    var el = document.querySelector(sel);
    if (el) el.textContent = val;
  }

  function tick() {
    var clock = document.querySelector('[data-clock]');
    if (clock) clock.textContent = App.clockNow();
    App.paintAll();
  }
})();
