/* سايبر ميلانو — لوحة المالك */
(function () {
  'use strict';

  var App = window.CyberApp;
  var DB = window.CyberDB;
  var Store = App.Store;

  var grid;
  var dayInputsTouched = false;

  document.addEventListener('DOMContentLoaded', function () {
    DB.init().then(function () {
      if (window.CyberSplash) window.CyberSplash.ready();
      grid = document.getElementById('grid');
      App.mountDevices(grid, { compact: true });

      bindGate();
      bindTabs();
      bindDevices();
      bindPrice();
      bindDay();
      bindProfits();
      bindSettings();
      bindLog();
      bindDebts();

      renderAll();
      setInterval(tick, 1000);

      DB.subscribe(function () {
        checkPinChange();
        renderAll();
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

      document.addEventListener('visibilitychange', function () {
        if (!document.hidden) { App.paintAll(); DB.syncNow(); }
      });
    });
  });

  /* ============================ القفل ============================ */

  function isUnlocked() {
    try { return sessionStorage.getItem('cm-owner-ok') === '1'; } catch (e) { return false; }
  }

  function unlock() {
    try { sessionStorage.setItem('cm-owner-ok', '1'); } catch (e) {}
    document.getElementById('gate').classList.add('hidden');
  }

  var PIN_SEEN_KEY = 'cm-pin-seen';

  function pinSeen() {
    try { return localStorage.getItem(PIN_SEEN_KEY); } catch (e) { return null; }
  }
  function markPinSeen() {
    try { localStorage.setItem(PIN_SEEN_KEY, String((DB.state.settings || {}).pin)); } catch (e) {}
  }

  /** يقفل اللوحة تاني (لما الرقم يتغير من جهاز تاني) */
  function lockNow(msg) {
    try { sessionStorage.removeItem('cm-owner-ok'); } catch (e) {}
    var gate = document.getElementById('gate');
    if (gate) gate.classList.remove('hidden');
    var err = document.getElementById('pinErr');
    if (err) err.textContent = msg || '';
    var input = document.getElementById('pin');
    if (input) { input.value = ''; input.focus(); }
  }

  var pinChanging = false;   // الجهاز ده هو اللي بيغيّر الرقم دلوقتي → مايقفلش نفسه

  /** الرقم اتغير على الشيت؟ نقفل الجهاز ده ويطلب الجديد */
  function checkPinChange() {
    if (pinChanging) { markPinSeen(); return; }
    var seen = pinSeen();
    var cur = String((DB.state.settings || {}).pin || '');
    if (seen === null) { markPinSeen(); return; }
    if (seen === cur) return;
    markPinSeen();
    if (isUnlocked()) {
      lockNow('اتغير رقم الدخول — ادخل بالرقم الجديد.');
      App.toast('اتغير رقم الدخول', 'warn');
    } else {
      var err = document.getElementById('pinErr');
      if (err) err.textContent = 'اتغير رقم الدخول — استخدم الرقم الجديد.';
    }
  }

  function bindGate() {
    var gate = document.getElementById('gate');
    var input = document.getElementById('pin');
    var err = document.getElementById('pinErr');
    var hint = document.getElementById('pinHint');
    var btn = document.getElementById('pinBtn');

    if (isUnlocked()) gate.classList.add('hidden');
    if (pinSeen() === null) markPinSeen();
    if (!DB.hasSynced()) {
      hint.textContent = 'أول مرة على الجهاز ده محتاجة نت عشان نتأكد من الرقم.';
    } else if (DB.state.settings.pin === '1234') {
      hint.textContent = 'الرقم الافتراضي: 1234 — غيّره من الإعدادات بعد ما تدخل.';
    } else {
      hint.textContent = 'الرقم بيتأكد من الشيت — أي تغيير بيسري على كل الأجهزة.';
    }

    var busy = false;
    function attempt() {
      if (busy) return;
      var val = (input.value || '').trim();
      if (!val) { err.textContent = 'اكتب الرقم الأول.'; input.focus(); return; }
      busy = true;
      btn.disabled = true;
      err.textContent = 'بنراجع الرقم…';
      DB.verifyPin(val).then(function (r) {
        busy = false;
        btn.disabled = false;
        if (r.ok) {
          markPinSeen();
          err.textContent = '';
          unlock();
          App.toast('أهلاً يا باشا 👋');
          DB.syncNow();
          return;
        }
        if (r.source === 'cache' && !DB.hasSynced()) {
          err.textContent = 'محتاج نت أول مرة عشان نتأكد من الرقم.';
        } else if (r.source === 'server') {
          err.textContent = 'الرقم غلط، جرّب تاني.';
          DB.syncNow();                 // يمكن الرقم اتغير على جهاز تاني
        } else {
          err.textContent = 'الرقم غلط (بنراجع النسخة المحفوظة — النت مقطوع).';
        }
        input.value = '';
        input.focus();
      });
    }

    btn.addEventListener('click', attempt);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') attempt(); });
    setTimeout(function () { input.focus(); }, 200);

    document.getElementById('lockBtn').addEventListener('click', function () {
      try { sessionStorage.removeItem('cm-owner-ok'); } catch (e) {}
      location.reload();
    });
  }

  /* ============================ التابات ============================ */

  function bindTabs() {
    document.querySelectorAll('.tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        var name = tab.getAttribute('data-tab');
        document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('on', t === tab); });
        document.querySelectorAll('.panel').forEach(function (p) {
          p.classList.toggle('on', p.id === 'panel-' + name);
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
  }

  /* ============================ الرسم ============================ */

  function renderAll() {
    var s = DB.state;
    var settings = s.settings;
    var today = App.dayKey(Date.now());
    var entries = s.ledger.filter(function (e) { return e.day === today; });
    var revenue = entries.reduce(function (a, e) { return a + e.amount; }, 0);
    var busy = Object.keys(s.sessions).length;

    document.title = settings.cafeName + ' — لوحة المالك';
    document.querySelectorAll('[data-cafe]').forEach(function (el) { el.textContent = settings.cafeName; });
    setText('[data-rate]', App.fmtMoney(settings.hourlyRate));

    setText('[data-stat="revenue"]', App.fmtMoney(revenue));
    setText('[data-stat="busy"]', String(busy));
    setText('[data-stat="sessions"]', String(entries.length));
    setText('[data-stat="total"]', App.fmtMoney(Store.totalProfit()));
    setText('[data-stat="total2"]', App.fmtMoney(Store.totalProfit()));
    setText('[data-stat="daysCount"]', String(s.days.length));
    setText('[data-stat="debt"]', App.fmtMoney(Store.totalDebt()));
    setText('[data-stat="debtPaid"]', App.fmtMoney(Store.debtPaidToday()));
    setText('[data-today-note]', entries.length ? 'إجمالي النهارده ' + App.fmtMoney(revenue) + ' ' + settings.currency : 'لسه مفيش جلسات خلصت النهارده');

    renderToday(entries, settings);
    renderSummary();
    renderDebts();
    renderLog();
    renderBackupInfo();
    renderDevList();
    renderDays(settings);
    renderDayPanel(revenue, settings);
    renderSettings();
  }

  function renderToday(entries, settings) {
    var body = document.getElementById('todayRows');
    if (!entries.length) {
      body.innerHTML = '<tr><td colspan="6"><div class="empty">مفيش جلسات خلصت النهارده لسه</div></td></tr>';
      return;
    }
    body.innerHTML = entries.map(function (e) {
      var paid = (e.paid != null) ? Number(e.paid) : Number(e.amount) || 0;
      var due = (e.due != null) ? Number(e.due) : 0;
      return '<tr>' +
        '<td>' + App.escapeHtml(e.deviceName) + (e.customer ? '<br><small class="who">' + App.escapeHtml(e.customer) + '</small>' : '') + '</td>' +
        '<td>' + (e.mode === 'timed' ? 'محدد ' + e.plannedMin + 'د' : 'مفتوح') + '</td>' +
        '<td class="num">' + hm(e.startedAt) + '</td>' +
        '<td class="num">' + hm(e.endedAt) + '</td>' +
        '<td class="num">' + Math.round(e.minutes) + ' د</td>' +
        '<td class="num">' + App.fmtMoney(e.amount) + '</td>' +
        '<td class="num">' + App.fmtMoney(paid) + '</td>' +
        '<td class="num">' + (due > 0 ? '<span class="tag badge-warn">' + App.fmtMoney(due) + '</span>' : '—') + '</td>' +
        '</tr>';
    }).join('');
  }

  function renderDevList() {
    var s = DB.state;
    var wrap = document.getElementById('devList');
    if (!s.devices.length) {
      wrap.innerHTML = '<div class="empty">مفيش أجهزة — ضيف جهاز من فوق</div>';
      return;
    }
    wrap.innerHTML = s.devices.map(function (d) {
      var session = s.sessions[d.id];
      var badge = session
        ? '<span class="tag ' + (session.mode === 'timed' ? 'badge-warn' : 'badge-live') + '">' +
          (session.mode === 'timed' ? 'شغال — محدد ' + session.plannedMin + ' د' : 'شغال — مفتوح') + '</span>'
        : '<span class="tag badge-ok">متاح</span>';
      return '<div class="dev-row" data-row="' + d.id + '">' +
        '<span class="nm">' + App.escapeHtml(d.name) + '</span>' +
        badge +
        (d.note ? '<span class="tag">' + App.escapeHtml(d.note) + '</span>' : '') +
        '<span class="spacer"></span>' +
        '<button class="btn btn-ghost btn-sm" data-rename="' + d.id + '">تعديل الاسم</button>' +
        '<button class="btn btn-danger btn-sm" data-del="' + d.id + '">حذف</button>' +
        '</div>';
    }).join('');
  }

  function renderDays(settings) {
    var s = DB.state;
    var list = document.getElementById('daysList');
    if (list) {
      list.innerHTML = s.days.length
        ? s.days.map(function (d) {
            return '<div class="day-item">' +
              '<div class="d-top"><span class="d-date">' + App.dayLabel(d.date) + '</span>' +
              '<span class="d-net">' + App.fmtMoney(d.net) + ' <small>' + settings.currency + '</small></span></div>' +
              '<div class="d-rows">' +
              '<span>تحصيل <b>' + App.fmtMoney(d.revenue) + '</b></span>' +
              '<span>موظفين <b>' + App.fmtMoney(d.employees) + '</b></span>' +
              '<span>كهربا <b>' + App.fmtMoney(d.electricity) + '</b></span>' +
              '<span>تانية <b>' + App.fmtMoney(d.other || 0) + '</b></span>' +
              '</div></div>';
          }).join('')
        : '<div class="empty">لسه مفيش أيام متسجلة</div>';
    }
    var body = document.getElementById('dayRows');
    if (!s.days.length) {
      body.innerHTML = '<tr><td colspan="6"><div class="empty">لسه مفيش أيام متسجلة — اقفل اليوم من تاب «نهاية اليوم»</div></td></tr>';
      return;
    }
    body.innerHTML = s.days.map(function (d) {
      return '<tr>' +
        '<td>' + App.dayLabel(d.date) + '</td>' +
        '<td class="num">' + App.fmtMoney(d.revenue) + '</td>' +
        '<td class="num">' + App.fmtMoney(d.employees) + '</td>' +
        '<td class="num">' + App.fmtMoney(d.electricity) + '</td>' +
        '<td class="num">' + App.fmtMoney(d.other || 0) + '</td>' +
        '<td class="num" style="color:var(--lime);font-weight:800">' + App.fmtMoney(d.net) + '</td>' +
        '</tr>';
    }).join('');
  }

  function renderDayPanel(revenue, settings) {
    var today = App.dayKey(Date.now());
    var rec = Store.dayRecord(today);

    setText('[data-day-date]', App.dayLabel(today));
    setText('[data-day-revenue]', App.fmtMoney(revenue) + ' ' + settings.currency);

    if (!dayInputsTouched && rec) {
      document.getElementById('empPay').value = rec.employees || 0;
      document.getElementById('elecPay').value = rec.electricity || 0;
      document.getElementById('otherPay').value = rec.other || 0;
    }

    var emp = numVal('empPay');
    var elec = numVal('elecPay');
    var other = numVal('otherPay');
    var net = Math.round((revenue - emp - elec - other) * 100) / 100;

    setText('[data-day-emp]', '− ' + App.fmtMoney(emp) + ' ' + settings.currency);
    setText('[data-day-elec]', '− ' + App.fmtMoney(elec) + ' ' + settings.currency);
    setText('[data-day-other]', '− ' + App.fmtMoney(other) + ' ' + settings.currency);
    setText('[data-day-net]', App.fmtMoney(net) + ' ' + settings.currency);
    setText('[data-day-debtpaid]', App.fmtMoney(Store.debtPaidToday()) + ' ' + settings.currency);
    setText('[data-day-debt]', App.fmtMoney(Store.totalDebt()) + ' ' + settings.currency);

    var note = document.getElementById('dayNote');
    note.textContent = rec
      ? 'اليوم ده متسجل قبل كده — الحفظ هيحدّث الرقم بنفس التاريخ.'
      : 'لما تحفظ، صافي اليوم هيتسجل بتاريخ ' + today + ' ويتضاف على الإجمالي.';
  }

  function renderSettings() {
    var s = DB.state.settings;
    document.getElementById('cafeInput').value = s.cafeName;
    document.getElementById('rateInput').value = s.hourlyRate;
    document.getElementById('sheetUrl').value = DB.config.sheetsEndpoint || '';
    document.getElementById('sheetToken').value = DB.config.sheetsToken || '';
  }

  /* ============================ الأجهزة ============================ */

  function bindDevices() {
    document.getElementById('addDevBtn').addEventListener('click', function () {
      var name = document.getElementById('devName').value.trim();
      var note = document.getElementById('devNote').value.trim();
      if (!name) { App.toast('اكتب اسم الجهاز الأول', 'warn'); return; }
      Store.addDevice(name, note);
      document.getElementById('devName').value = '';
      document.getElementById('devNote').value = '';
      App.toast('تمت إضافة ' + name);
    });

    document.getElementById('devName').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') document.getElementById('addDevBtn').click();
    });

    document.getElementById('devList').addEventListener('click', function (e) {
      var del = e.target.closest('[data-del]');
      var ren = e.target.closest('[data-rename]');

      if (del) {
        var id = del.getAttribute('data-del');
        var dev = DB.state.devices.filter(function (d) { return d.id === id; })[0];
        if (!dev) return;
        var busy = !!DB.state.sessions[id];
        confirmDialog({
          title: 'حذف ' + dev.name,
          body: busy
            ? 'الجهاز عليه جلسة شغالة دلوقتي — الحذف هيقفل الجلسة من غير تحصيل. متأكد؟'
            : 'الجهاز هيتشال من القايمة نهائي. متأكد؟',
          confirmText: 'احذف',
          danger: true,
          onConfirm: function () {
            Store.removeDevice(id);
            App.toast('تم حذف ' + dev.name);
          }
        });
      }

      if (ren) {
        var rid = ren.getAttribute('data-rename');
        var d2 = DB.state.devices.filter(function (d) { return d.id === rid; })[0];
        if (!d2) return;
        var back = App.openModal(
          '<div class="modal-head"><h3>تعديل اسم الجهاز</h3><button class="icon-btn" data-close>✕</button></div>' +
          '<label class="field"><span>الاسم</span><input id="renInput" type="text" maxlength="30"></label>' +
          '<div class="modal-actions"><button class="btn btn-ghost" data-close>إلغاء</button>' +
          '<button class="btn btn-primary" data-save>حفظ</button></div>'
        );
        var inp = back.querySelector('#renInput');
        inp.value = d2.name;
        setTimeout(function () { inp.focus(); inp.select(); }, 100);
        back.addEventListener('click', function (ev) {
          if (ev.target.closest('[data-close]')) { App.closeModal(); return; }
          if (ev.target.closest('[data-save]')) {
            var v = inp.value.trim();
            if (!v) { App.toast('الاسم ما ينفعش فاضي', 'warn'); return; }
            Store.renameDevice(rid, v);
            App.closeModal();
            App.toast('تم التعديل');
          }
        });
      }
    });
  }

  /* ============================ السعر ============================ */

  function bindPrice() {
    document.getElementById('saveRateBtn').addEventListener('click', function () {
      var v = Number(document.getElementById('rateInput').value);
      if (!v || v <= 0) { App.toast('اكتب سعر صحيح', 'warn'); return; }
      Store.setRate(v);
      App.toast('سعر الساعة بقى ' + App.fmtMoney(v) + ' ج.م');
    });
  }

  /* ============================ نهاية اليوم ============================ */

  function bindDay() {
    ['empPay', 'elecPay', 'otherPay'].forEach(function (id) {
      document.getElementById(id).addEventListener('input', function () {
        dayInputsTouched = true;
        renderDayPanel(Store.todayRevenue(), DB.state.settings);
      });
    });

    document.getElementById('closeDayBtn').addEventListener('click', function () {
      var rec = Store.closeDay({
        employees: numVal('empPay'),
        electricity: numVal('elecPay'),
        other: numVal('otherPay')
      });
      dayInputsTouched = false;
      App.toast('تم تسجيل نهاية اليوم — الصافي ' + App.fmtMoney(rec.net) + ' ج.م');
      App.beep(1);
    });
  }

  /* ============================ الأرباح ============================ */

  function bindProfits() {
    document.getElementById('resetDaysBtn').addEventListener('click', function () {
      confirmDialog({
        title: 'تصفير الأرباح',
        body: 'هيمسح جدول صافي الأرباح والإجمالي التراكمي. سجل الجلسات مش هيتأثر. اكتب «تصفير» للتأكيد.',
        confirmText: 'صفّر',
        danger: true,
        requireText: 'تصفير',
        onConfirm: function () {
          Store.resetDays();
          App.toast('تم تصفير الأرباح');
        }
      });
    });
  }

  /* ============================ الإعدادات ============================ */

  function bindSettings() {
    document.getElementById('saveCafeBtn').addEventListener('click', function () {
      var v = document.getElementById('cafeInput').value.trim();
      if (!v) { App.toast('اكتب اسم المكان', 'warn'); return; }
      Store.setSetting('cafeName', v);
      App.toast('تم حفظ الاسم');
    });

    document.getElementById('savePinBtn').addEventListener('click', function () {
      var a = document.getElementById('pinNew').value.trim();
      var b = document.getElementById('pinNew2').value.trim();
      if (a.length < 4) { App.toast('PIN لازم 4 أرقام على الأقل', 'warn'); return; }
      if (a !== b) { App.toast('الرقمين مش زي بعض', 'warn'); return; }
      pinChanging = true;
      Store.setSetting('pin', a);
      markPinSeen();
      setTimeout(function () { pinChanging = false; }, 2000);
      document.getElementById('pinNew').value = '';
      document.getElementById('pinNew2').value = '';
      App.toast('تم تغيير PIN — بيسري على كل الأجهزة');
      DB.syncNow().then(function (ok) {
        if (!ok) App.toast('الرقم محفوظ على الجهاز — هيشتغل على باقي الأجهزة أول ما النت يرجع', 'warn');
      });
    });

    document.getElementById('saveSheetsBtn').addEventListener('click', function () {
      var url = document.getElementById('sheetUrl').value.trim();
      var token = document.getElementById('sheetToken').value.trim();
      if (!url) { App.toast('حط رابط الـ Web App الأول', 'warn'); return; }
      DB.setMode('sheets', url, token);
      DB.syncNow();                // يرفع الحالة الحالية على الشيت
      DB.startPolling(20000);
      App.toast('تم الحفظ — البيانات على جوجل شيت');
    });

    document.getElementById('testSheetsBtn').addEventListener('click', function () {
      var url = document.getElementById('sheetUrl').value.trim();
      if (!url) { App.toast('حط الرابط الأول', 'warn'); return; }
      DB.setMode('sheets', url, document.getElementById('sheetToken').value.trim());
      DB.testSheets().then(function (r) {
        App.toast(r.hasData ? 'الاتصال تمام — فيه بيانات محفوظة' : 'الاتصال تمام — الشيت فاضي');
      }).catch(function (e) {
        App.toast('الاتصال فشل: ' + (e.message || e), 'warn');
      });
    });

    document.getElementById('exportBtn').addEventListener('click', function () {
      var blob = new Blob([DB.exportState()], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'cyber-milano-' + App.dayKey(Date.now()) + '.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      App.toast('تم تنزيل النسخة');
    });

    document.getElementById('importBtn').addEventListener('click', function () {
      document.getElementById('importFile').click();
    });

    document.getElementById('importFile').addEventListener('change', function (e) {
      var file = e.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var parsed = JSON.parse(reader.result);
          confirmDialog({
            title: 'استرجاع نسخة',
            body: 'البيانات الحالية هتتبدل بالنسخة اللي في الملف. متأكد؟',
            confirmText: 'استرجع',
            danger: true,
            onConfirm: function () {
              DB.importState(JSON.stringify(parsed));
              App.toast('تم استرجاع النسخة');
            }
          });
        } catch (err) {
          App.toast('الملف مش صالح', 'warn');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    document.getElementById('wipeBtn').addEventListener('click', function () {
      confirmDialog({
        title: 'مسح شامل',
        body: 'كل الأجهزة والجلسات والأرباح هتتمسح وترجع زي أول مرة. اكتب «مسح» للتأكيد.',
        confirmText: 'امسح',
        danger: true,
        requireText: 'مسح',
        onConfirm: function () {
          DB.resetAll();
          App.toast('تم مسح كل البيانات');
        }
      });
    });
  }

  /* ============================ السجل ============================ */

  var logFilter = { date: App.dayKey(Date.now()), device: '', q: '' };

  function bindLog() {
    var dateEl = document.getElementById('logDate');
    var devEl = document.getElementById('logDevice');
    var qEl = document.getElementById('logSearch');

    if (dateEl) {
      dateEl.value = logFilter.date;
      dateEl.addEventListener('change', function () { logFilter.date = dateEl.value; renderLog(); });
    }
    if (devEl) {
      devEl.addEventListener('change', function () { logFilter.device = devEl.value; renderLog(); });
    }
    if (qEl) {
      qEl.addEventListener('input', function () { logFilter.q = qEl.value.trim(); renderLog(); });
    }

    var allBtn = document.getElementById('logAllBtn');
    if (allBtn) {
      allBtn.addEventListener('click', function () {
        logFilter.date = '';
        if (dateEl) dateEl.value = '';
        renderLog();
      });
    }

    var csvBtn = document.getElementById('logCsvBtn');
    if (csvBtn) csvBtn.addEventListener('click', exportLogCsv);
  }

  function filteredEntries() {
    var list = DB.state.ledger.slice();
    if (logFilter.date) list = list.filter(function (e) { return e.day === logFilter.date; });
    if (logFilter.device) list = list.filter(function (e) { return e.deviceId === logFilter.device; });
    if (logFilter.q) {
      var q = logFilter.q.toLowerCase();
      list = list.filter(function (e) {
        return String(e.deviceName || '').toLowerCase().indexOf(q) >= 0 ||
               String(e.day || '').indexOf(q) >= 0;
      });
    }
    return list;
  }

  function renderLog() {
    var body = document.getElementById('logRows');
    if (!body) return;
    var sel = document.getElementById('logDevice');
    if (sel) {
      var cur = sel.value;
      var devices = DB.state.devices;
      sel.innerHTML = '<option value="">كل الأجهزة</option>' + devices.map(function (d) {
        return '<option value="' + d.id + '">' + App.escapeHtml(d.name) + '</option>';
      }).join('');
      sel.value = cur;
    }

    var list = filteredEntries();
    var shown = list.slice(0, 200);
    var total = list.reduce(function (a, e) { return a + ((e.paid != null) ? Number(e.paid) : Number(e.amount) || 0); }, 0);
    var dueTotal = list.reduce(function (a, e) { return a + (Number(e.due) || 0); }, 0);
    var mins = list.reduce(function (a, e) { return a + (Number(e.minutes) || 0); }, 0);

    setText('[data-log-count]', String(list.length));
    setText('[data-log-total]', App.fmtMoney(total));
    setText('[data-log-minutes]', App.fmtDuration(mins));
    setText('[data-log-due]', App.fmtMoney(dueTotal));

    if (!list.length) {
      body.innerHTML = '<tr><td colspan="7"><div class="empty">مفيش جلسات مطابقة للفلتر ده</div></td></tr>';
      return;
    }

    body.innerHTML = shown.map(function (e) {
      var paid = (e.paid != null) ? Number(e.paid) : Number(e.amount) || 0;
      var due = (e.due != null) ? Number(e.due) : 0;
      return '<tr>' +
        '<td>' + App.dayLabel(e.day) + '</td>' +
        '<td>' + App.escapeHtml(e.deviceName) + (e.customer ? '<br><small class="who">' + App.escapeHtml(e.customer) + '</small>' : '') + '</td>' +
        '<td>' + (e.mode === 'timed' ? 'محدد ' + (e.plannedMin || '') + 'د' : 'مفتوح') + '</td>' +
        '<td class="num">' + hm(e.startedAt) + '</td>' +
        '<td class="num">' + hm(e.endedAt) + '</td>' +
        '<td class="num">' + Math.round(e.minutes) + ' د</td>' +
        '<td class="num">' + App.fmtMoney(e.amount) + '</td>' +
        '<td class="num">' + App.fmtMoney(paid) + '</td>' +
        '<td class="num">' + (due > 0 ? '<span class="tag badge-warn">' + App.fmtMoney(due) + '</span>' : '—') + '</td>' +
        '</tr>';
    }).join('') + (list.length > shown.length
      ? '<tr><td colspan="7"><div class="empty">بيتم عرض أول 200 جلسة — استخدم الفلتر لتضييق النتيجة</div></td></tr>'
      : '');
  }

  function exportLogCsv() {
    var list = filteredEntries();
    if (!list.length) { App.toast('مفيش جلسات تتصدر', 'warn'); return; }
    var head = ['التاريخ', 'الجهاز', 'الزبون', 'النوع', 'من', 'إلى', 'الدقايق', 'سعر الساعة', 'المستحق', 'المدفوع', 'الباقي'];
    var rows = list.map(function (e) {
      var paid = (e.paid != null) ? Number(e.paid) : Number(e.amount) || 0;
      return [e.day, e.deviceName, e.customer || '', e.mode === 'timed' ? 'محدد' : 'مفتوح',
        hm(e.startedAt), hm(e.endedAt), Math.round(e.minutes), e.rate, e.amount, paid, (e.due || 0)];
    });
    var csv = '\ufeff' + [head].concat(rows).map(function (r) { return r.join(','); }).join('\n');
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'cyber-milano-log-' + (logFilter.date || 'all') + '.csv';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    App.toast('تم تصدير ' + list.length + ' جلسة');
  }

  /* ============================ المديونون ============================ */

  var debtQuery = '';

  function bindDebts() {
    var search = document.getElementById('debtSearch');
    if (search) {
      search.addEventListener('input', function () { debtQuery = search.value.trim(); renderDebts(); });
    }
    var list = document.getElementById('debtList');
    if (list) {
      list.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-pay-debt]');
        if (!btn) return;
        var id = btn.getAttribute('data-pay-debt');
        var debt = (DB.state.debts || []).filter(function (d) { return d.id === id; })[0];
        if (!debt) return;
        App.openDebtPayModal(debt, renderDebts);
      });
    }
    var csv = document.getElementById('debtCsvBtn');
    if (csv) csv.addEventListener('click', exportDebtsCsv);
  }

  function renderDebts() {
    var list = document.getElementById('debtList');
    if (!list) return;
    var debts = Store.debtsList();
    var q = debtQuery.trim();
    var shown = q
      ? debts.filter(function (d) {
          return (d.key || '').indexOf(DB.normName(q)) >= 0 || App.similarity(q, d.name) >= 0.45;
        }).sort(function (a, b) { return App.similarity(q, b.name) - App.similarity(q, a.name); })
      : debts;

    setText('[data-debt-total]', App.fmtMoney(Store.totalDebt()));
    setText('[data-debt-count]', String(debts.length));
    setText('[data-debt-shown]', String(shown.length));

    if (!shown.length) {
      list.innerHTML = '<div class="empty">' + (debts.length ? 'مفيش اسم مطابق للبحث' : 'مفيش مديونيات — تمام 👌') + '</div>';
      return;
    }

    list.innerHTML = shown.map(function (d) {
      return '<div class="debt-row">' +
        '<div class="debt-who"><b>' + App.escapeHtml(d.name) + '</b>' +
        '<small>' + (d.updatedAt ? 'آخر حركة ' + App.dayLabel(App.dayKey(d.updatedAt)) : '') + '</small></div>' +
        '<div class="debt-amt">' + App.fmtMoney(d.amount) + ' <small>' + DB.state.settings.currency + '</small></div>' +
        '<button class="btn btn-primary btn-sm" data-pay-debt="' + d.id + '">سداد</button>' +
        '</div>';
    }).join('');
  }

  function exportDebtsCsv() {
    var debts = Store.debtsList();
    if (!debts.length) { App.toast('مفيش مديونيات تتصدر', 'warn'); return; }
    var rows = [['الاسم', 'المتبقي', 'آخر تحديث']].concat(debts.map(function (d) {
      return [d.name, d.amount, App.dayKey(d.updatedAt || Date.now())];
    }));
    var csv = '\ufeff' + rows.map(function (r) { return r.join(','); }).join('\n');
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'cyber-milano-debts-' + App.dayKey(Date.now()) + '.csv';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    App.toast('تم تصدير ' + debts.length + ' مديون');
  }

  /* ============================ الملخص والنسخ ============================ */

  function renderSummary() {
    var sum = Store.daySummary(App.dayKey(Date.now()));
    setText('[data-sum="sessions"]', String(sum.sessions));
    setText('[data-sum="avg"]', sum.sessions ? App.fmtDuration(sum.avgMinutes) : '—');
    setText('[data-sum="busiest"]', sum.busiest ? sum.busiest.name : '—');
    setText('[data-sum="busiest-min"]', sum.busiest ? App.fmtDuration(sum.busiest.minutes) : '—');
  }

  function renderBackupInfo() {
    var last = DB.state.meta && DB.state.meta.lastBackup;
    var el = document.getElementById('backupInfo');
    if (el) {
      el.textContent = last
        ? 'آخر نسخة احتياطية على الشيت: ' + App.dayLabel(last) + ' (بتتحدث تلقائيًا كل يوم)'
        : 'النسخة الاحتياطية اليومية هتتعمل أول مزامنة النهارده.';
    }
  }

  /* مؤشر الحالة */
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

  /* ============================ أدوات ============================ */

  function confirmDialog(opts) {
    var html = '<div class="modal-head"><h3>' + App.escapeHtml(opts.title) + '</h3>' +
      '<button class="icon-btn" data-close>✕</button></div>' +
      '<p class="modal-sub">' + App.escapeHtml(opts.body) + '</p>' +
      (opts.requireText
        ? '<label class="field"><span>اكتب «' + App.escapeHtml(opts.requireText) + '»</span><input id="cfText" type="text" autocomplete="off"></label>'
        : '') +
      '<div class="modal-actions"><button class="btn btn-ghost" data-close>إلغاء</button>' +
      '<button class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" data-ok>' + App.escapeHtml(opts.confirmText || 'تأكيد') + '</button></div>';

    var back = App.openModal(html);
    back.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]')) { App.closeModal(); return; }
      if (e.target.closest('[data-ok]')) {
        if (opts.requireText) {
          var t = (back.querySelector('#cfText').value || '').trim();
          if (t !== opts.requireText) { App.toast('اكتب الكلمة زي ما هي', 'warn'); return; }
        }
        App.closeModal();
        if (opts.onConfirm) opts.onConfirm();
      }
    });
  }

  function numVal(id) {
    var v = Number(document.getElementById(id).value);
    return isFinite(v) && v > 0 ? v : 0;
  }

  function hm(ts) {
    var d = new Date(ts);
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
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
