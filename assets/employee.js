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

      DB.onError(function (err) {
        App.toast('مشكلة في الحفظ: ' + (err && err.message ? err.message : 'غير معروف'), 'warn');
      });

      DB.startPolling(15000);
    });
  });

  function paintChrome() {
    var s = DB.state;
    var settings = s.settings;
    var key = App.dayKey(Date.now());
    var today = s.ledger.filter(function (e) { return e.day === key; });
    var busy = Object.keys(s.sessions).length;

    document.title = settings.cafeName + ' — لوحة الموظف';

    document.querySelectorAll('[data-cafe]').forEach(function (el) {
      el.textContent = settings.cafeName;
    });

    var rate = document.querySelector('[data-rate]');
    if (rate) rate.textContent = App.fmtMoney(settings.hourlyRate);

    setText('[data-stat="free"]', String(Math.max(0, s.devices.length - busy)));
    setText('[data-stat="busy"]', String(busy));
    setText('[data-stat="revenue"]', App.fmtMoney(today.reduce(function (a, e) { return a + e.amount; }, 0)));
    setText('[data-stat="sessions"]', String(today.length));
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
