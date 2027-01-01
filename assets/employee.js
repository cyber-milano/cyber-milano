/* سايبر ميلانو — صفحة الموظف */
(function () {
  'use strict';

  var App = window.CyberApp;
  var DB = window.CyberDB;
  var grid;

  document.addEventListener('DOMContentLoaded', function () {
    DB.init().then(function () {
      if (window.CyberSplash) window.CyberSplash.ready();
      grid = document.getElementById('grid');
      App.mountDevices(grid, {});
      paintChrome();

      setInterval(tick, 1000);

      DB.subscribe(function () {
        paintChrome();
        if (grid.__render) grid.__render();
      });

      DB.onStatus(function (st) {
        paintSync(st);
        if (window.CyberSplash && (st.lastSyncAt || !st.online)) window.CyberSplash.dataReady();
      });

      DB.onError(function (err) {
        App.toast('مشكلة في الحفظ: ' + (err && err.message ? err.message : 'غير معروف'), 'warn');
      });

      DB.startPolling(20000);

      var debtBtn = document.getElementById('debtBtn');
      if (debtBtn) debtBtn.addEventListener('click', openDebtScreen);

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

  /* شاشة المديونية للموظف: بحث بالاسم + تسجيل سداد (من غير أي إجماليات) */
  function openDebtScreen() {
    var back = App.openModal(
      '<div class="modal-head"><h3>مديونية</h3><button class="icon-btn" data-close aria-label="إغلاق">✕</button></div>' +
      '<p class="modal-sub">دوّر باسم الزبون، ولو دفع سجّل السداد.</p>' +
      '<label class="field"><span>بحث بالاسم</span>' +
      '<input id="debtSearch" type="search" placeholder="اكتب جزء من الاسم" autocomplete="off"></label>' +
      '<div class="debt-list" id="debtList"></div>'
    );

    var search = back.querySelector('#debtSearch');
    var list = back.querySelector('#debtList');
    var currency = DB.state.settings.currency;

    function render() {
      var q = (search.value || '').trim();
      var debts = App.Store.debtsList();
      var shown = q
        ? debts.filter(function (d) {
            return (d.key || '').indexOf(DB.normName(q)) >= 0 || App.similarity(q, d.name) >= 0.45;
          }).sort(function (a, b) { return App.similarity(q, b.name) - App.similarity(q, a.name); })
        : debts;

      if (!shown.length) {
        list.innerHTML = '<div class="empty">' + (debts.length ? 'مفيش اسم مطابق' : 'مفيش مديونيات') + '</div>';
        return;
      }
      list.innerHTML = shown.map(function (d) {
        return '<div class="debt-row">' +
          '<div class="debt-who"><b>' + App.escapeHtml(d.name) + '</b></div>' +
          '<div class="debt-amt">' + App.fmtMoney(d.amount) + ' <small>' + currency + '</small></div>' +
          '<button class="btn btn-primary btn-sm" data-pay-debt="' + d.id + '">سداد</button>' +
          '</div>';
      }).join('');
    }

    search.addEventListener('input', render);
    list.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-pay-debt]');
      if (!btn) return;
      var id = btn.getAttribute('data-pay-debt');
      var debt = (DB.state.debts || []).filter(function (d) { return d.id === id; })[0];
      if (!debt) return;
      App.openDebtPayModal(debt, render);
    });

    render();
    setTimeout(function () { search.focus(); }, 150);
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
