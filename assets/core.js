/* =====================================================================
   سايبر ميلانو — النواة المشتركة
   الحساب، عمليات المتجر، كروت الأجهزة، النوافذ، التنبيهات
   ===================================================================== */
(function (global) {
  'use strict';

  var DB = global.CyberDB;

  /* =========================== الحساب =========================== */

  var Billing = {
    /** عدد الدقائق (كسري) لجلسة شغالة أو منتهية */
    minutesOf: function (session, endAt) {
      var end = endAt || Date.now();
      var ms = Math.max(0, end - session.startedAt);
      return ms / 60000;
    },

    /** المبلغ الخام قبل التقريب: (الدقايق ÷ 60) × سعر الساعة */
    rawAmount: function (minutes, rate) {
      return (minutes / 60) * rate;
    },

    /** التقريب لأقرب خطوة (ربع جنيه افتراضياً) — نص لأعلى */
    round: function (amount, step) {
      step = step || 0.25;
      var v = Math.round(amount / step) * step;
      return Math.round(v * 100) / 100;
    },

    /**
     * إيصال كامل لجلسة.
     * المبلغ بيتحسب على الوقت الفعلي (لو الوقت المحدد خلص وفضل شغال، الزيادة بتتحسب).
     */
    receipt: function (session, endAt, settings) {
      var end = endAt || Date.now();
      var rate = session.rate || settings.hourlyRate;
      var minutes = Billing.minutesOf(session, end);
      var raw = Billing.rawAmount(minutes, rate);
      var amount = Billing.round(raw, settings.roundingStep);
      if (minutes > 0 && amount < (settings.minCharge || 0.25)) {
        amount = settings.minCharge || 0.25;
      }
      return {
        deviceId: session.deviceId,
        mode: session.mode,
        startedAt: session.startedAt,
        endedAt: end,
        plannedMin: session.plannedMin || null,
        rate: rate,
        minutes: minutes,
        raw: raw,
        amount: amount
      };
    }
  };

  /* =========================== أدوات تنسيق =========================== */

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function fmtClock(ms) {
    var total = Math.max(0, Math.floor(ms / 1000));
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    return pad(h) + ':' + pad(m) + ':' + pad(s);
  }

  function fmtShort(ms) {
    var total = Math.max(0, Math.floor(ms / 1000));
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    return h > 0 ? pad(h) + ':' + pad(m) + ':' + pad(s) : pad(m) + ':' + pad(s);
  }

  function fmtMoney(v) {
    var n = Number(v) || 0;
    return n.toFixed(2);
  }

  function fmtDuration(minutes) {
    var m = Math.floor(minutes);
    var s = Math.round((minutes - m) * 60);
    if (m >= 60) {
      var h = Math.floor(m / 60);
      return h + ' ساعة ' + (m % 60) + ' دقيقة';
    }
    if (m > 0) return m + ' دقيقة';
    return s + ' ثانية';
  }

  function dayKey(ts) {
    var d = new Date(ts || Date.now());
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function dayLabel(key) {
    var parts = String(key).split('-');
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    var days = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    var months = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    return days[d.getDay()] + ' ' + d.getDate() + ' ' + months[d.getMonth()] + ' ' + d.getFullYear();
  }

  function clockNow() {
    var d = new Date();
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  /* =========================== تشابه الأسماء (fuzzy) =========================== */

  /** درجة تشابه 0..1 بين اسمين بعد التوحيد (Dice على الحروف المزدوجة + مكافأة البداية) */
  function similarity(a, b) {
    var x = DB.normName(a), y = DB.normName(b);
    if (!x || !y) return 0;
    if (x === y) return 1;

    var score = 0;
    if (x.length >= 2 && y.length >= 2) {
      var grams = function (str) {
        var out = {};
        for (var i = 0; i < str.length - 1; i++) {
          var g = str.substr(i, 2);
          out[g] = (out[g] || 0) + 1;
        }
        return out;
      };
      var A = grams(x), B = grams(y), inter = 0, total = 0;
      Object.keys(A).forEach(function (g) { total += A[g]; if (B[g]) inter += Math.min(A[g], B[g]); });
      Object.keys(B).forEach(function (g) { total += B[g]; });
      score = total ? (2 * inter) / total : 0;
    }

    if (x.indexOf(y) === 0 || y.indexOf(x) === 0) score = Math.max(score, 0.86);
    else if (x.indexOf(y) >= 0 || y.indexOf(x) >= 0) score = Math.max(score, 0.72);

    return Math.round(score * 100) / 100;
  }

  /** أقرب الأسماء الموجودة للاسم اللي بيتكتب */
  function suggestDebtors(query, limit) {
    var q = DB.normName(query);
    var list = (DB.state.debts || []).map(function (d) {
      return { id: d.id, name: d.name, amount: d.amount, score: q ? similarity(query, d.name) : 0 };
    });
    if (q) {
      list = list.filter(function (d) { return d.score >= 0.42; });
      list.sort(function (a, b) { return b.score - a.score; });
    } else {
      list.sort(function (a, b) { return b.amount - a.amount; });
    }
    return list.slice(0, limit || 5);
  }

  /* =========================== عمليات المتجر =========================== */

  var Store = {
    settings: function () { return DB.state.settings; },
    devices: function () { return DB.state.devices; },
    sessions: function () { return DB.state.sessions; },

    sessionOf: function (deviceId) { return DB.state.sessions[deviceId] || null; },

    activeCount: function () {
      return Object.keys(DB.state.sessions).length;
    },

    /* كل التعديلات بتروح كعمليات للطابور — بتظهر فورًا وبتتزامن لما النت يبقى متاح */
    startOpen: function (deviceId) {
      var s = DB.state;
      if (s.sessions[deviceId]) return null;
      DB.dispatch({
        type: 'session.start',
        deviceId: deviceId,
        mode: 'open',
        startedAt: Date.now(),
        plannedMin: null,
        rate: s.settings.hourlyRate
      });
      return DB.state.sessions[deviceId];
    },

    startTimed: function (deviceId, minutes) {
      var s = DB.state;
      if (s.sessions[deviceId]) return null;
      DB.dispatch({
        type: 'session.start',
        deviceId: deviceId,
        mode: 'timed',
        startedAt: Date.now(),
        plannedMin: Math.max(1, Math.round(minutes)),
        rate: s.settings.hourlyRate
      });
      return DB.state.sessions[deviceId];
    },

    /** تمديد الوقت المحدد — بيضيف دقايق على المدة المخططة */
    extend: function (deviceId, minutes) {
      var session = DB.state.sessions[deviceId];
      if (!session || session.mode !== 'timed') return false;
      DB.dispatch({ type: 'session.extend', deviceId: deviceId, minutes: Number(minutes) || 0 });
      return true;
    },

    /** إنهاء الجلسة وتسجيلها في السجل — بترجع الإيصال
     *  opts: { paid: المدفوع فعلاً, customer: اسم الزبون لو فيه باقي } */
    end: function (deviceId, endAt, by, opts) {
      var s = DB.state;
      var session = s.sessions[deviceId];
      if (!session) return null;

      var device = s.devices.filter(function (d) { return d.id === deviceId; })[0];
      var rec = Billing.receipt(session, endAt || Date.now(), s.settings);

      var paid = opts && opts.paid != null ? Number(opts.paid) : rec.amount;
      if (!isFinite(paid) || paid < 0) paid = rec.amount;
      if (paid > rec.amount) paid = rec.amount;
      paid = Math.round(paid * 100) / 100;

      var due = Math.round((rec.amount - paid) * 100) / 100;
      var customer = String((opts && opts.customer) || '').trim();

      var entry = {
        id: DB.uid('s'),
        deviceId: deviceId,
        deviceName: device ? device.name : 'جهاز محذوف',
        mode: session.mode,
        plannedMin: session.plannedMin,
        startedAt: session.startedAt,
        endedAt: rec.endedAt,
        minutes: rec.minutes,
        rate: rec.rate,
        raw: rec.raw,
        amount: rec.amount,
        paid: paid,
        due: due > 0 ? due : 0,
        customer: due > 0 ? customer : '',
        customerKey: due > 0 ? DB.normName(customer) : '',
        day: dayKey(rec.endedAt),
        by: by || 'employee'
      };

      DB.dispatch({ type: 'session.end', deviceId: deviceId, entry: entry });
      return entry;
    },

    /* ---------- المديونية ---------- */

    debtsList: function () {
      return (DB.state.debts || []).slice().sort(function (a, b) { return (b.amount || 0) - (a.amount || 0); });
    },

    totalDebt: function () {
      return Math.round((DB.state.debts || []).reduce(function (s2, d) { return s2 + (Number(d.amount) || 0); }, 0) * 100) / 100;
    },

    findDebt: function (name) {
      var k = DB.normName(name);
      if (!k) return null;
      return (DB.state.debts || []).filter(function (d) { return d.key === k; })[0] || null;
    },

    payDebt: function (debtId, amount, by) {
      var debt = (DB.state.debts || []).filter(function (d) { return d.id === debtId; })[0];
      if (!debt) return null;
      var amt = Math.round(Number(amount) * 100) / 100;
      if (!isFinite(amt) || amt <= 0) return null;
      if (amt > debt.amount) amt = Math.round(Number(debt.amount) * 100) / 100;
      var pay = {
        id: DB.uid('pay'),
        debtId: debt.id,
        key: debt.key,
        name: debt.name,
        amount: amt,
        at: Date.now(),
        day: dayKey(Date.now()),
        by: by || 'owner'
      };
      DB.dispatch({ type: 'debt.pay', payment: pay });
      return pay;
    },

    debtPaidToday: function () {
      var k = Store.todayKey();
      return Math.round((DB.state.payments || []).filter(function (p) { return p.day === k; })
        .reduce(function (sum, p) { return sum + (Number(p.amount) || 0); }, 0) * 100) / 100;
    },

    cancel: function (deviceId) {
      if (!DB.state.sessions[deviceId]) return false;
      DB.dispatch({ type: 'session.cancel', deviceId: deviceId });
      return true;
    },

    addDevice: function (name, note) {
      var n = (name || '').trim();
      if (!n) return null;
      var dev = { id: DB.uid('d'), name: n, note: (note || '').trim(), createdAt: Date.now() };
      DB.dispatch({ type: 'device.add', device: dev });
      return dev;
    },

    removeDevice: function (deviceId) {
      DB.dispatch({ type: 'device.remove', deviceId: deviceId });
    },

    renameDevice: function (deviceId, name) {
      DB.dispatch({ type: 'device.rename', deviceId: deviceId, name: name });
    },

    setRate: function (rate) {
      var v = Number(rate);
      if (!isFinite(v) || v <= 0) return false;
      DB.dispatch({ type: 'settings.set', values: { hourlyRate: Math.round(v * 100) / 100 } });
      return true;
    },

    setSetting: function (key, value) {
      var v = {};
      v[key] = value;
      DB.dispatch({ type: 'settings.set', values: v });
    },

    /* ---------- حساب اليوم ---------- */

    entriesOfDay: function (key) {
      return DB.state.ledger.filter(function (e) { return e.day === key; });
    },

    /** التحصيل = المدفوع فعلاً في الجلسات + المسدد من المديونية (الباقي غير المدفوع مش أرباح) */
    revenueOfDay: function (key) {
      var fromSessions = Store.entriesOfDay(key).reduce(function (sum, e) {
        var paid = (e.paid != null) ? Number(e.paid) : (Number(e.amount) || 0);
        return sum + paid;
      }, 0);
      var fromDebts = (DB.state.payments || []).filter(function (p) { return p.day === key; })
        .reduce(function (sum, p) { return sum + (Number(p.amount) || 0); }, 0);
      return Math.round((fromSessions + fromDebts) * 100) / 100;
    },

    todayKey: function () { return dayKey(Date.now()); },

    todayRevenue: function () { return Store.revenueOfDay(Store.todayKey()); },

    dayRecord: function (key) {
      return DB.state.days.filter(function (d) { return d.date === key; })[0] || null;
    },

    /** ملخص يوم: التحصيل، عدد الجلسات، أكتر جهاز شغال، متوسط الوقت */
    daySummary: function (key) {
      var entries = Store.entriesOfDay(key || Store.todayKey());
      var revenue = 0, minutes = 0, byDevice = {};
      entries.forEach(function (e) {
        revenue += Number(e.amount) || 0;
        minutes += Number(e.minutes) || 0;
        var k = e.deviceName || e.deviceId || '—';
        if (!byDevice[k]) byDevice[k] = { name: k, sessions: 0, minutes: 0, amount: 0 };
        byDevice[k].sessions += 1;
        byDevice[k].minutes += Number(e.minutes) || 0;
        byDevice[k].amount += Number(e.amount) || 0;
      });
      var busiest = null;
      Object.keys(byDevice).forEach(function (k) {
        var d = byDevice[k];
        if (!busiest || d.minutes > busiest.minutes) busiest = d;
      });
      return {
        date: key || Store.todayKey(),
        revenue: Store.revenueOfDay(key || Store.todayKey()),
        debtPaid: Store.debtPaidToday(),
        outstanding: Store.totalDebt(),
        sessions: entries.length,
        minutes: minutes,
        avgMinutes: entries.length ? minutes / entries.length : 0,
        busiest: busiest,
        devices: byDevice
      };
    },

    /** تسجيل نهاية اليوم: بيحسب الصافي ويخزنه بتاريخه (لو اليوم متسجل قبل كده بيتحدث) */
    closeDay: function (opts) {
      var key = Store.todayKey();
      var revenue = Store.revenueOfDay(key);
      var employees = Number(opts.employees) || 0;
      var electricity = Number(opts.electricity) || 0;
      var other = Number(opts.other) || 0;
      var net = Math.round((revenue - employees - electricity - other) * 100) / 100;

      var record = {
        date: key,
        revenue: Math.round(revenue * 100) / 100,
        employees: employees,
        electricity: electricity,
        other: other,
        net: net,
        debtPaid: Store.debtPaidToday(),
        debtOutstanding: Store.totalDebt(),
        closedAt: Date.now()
      };

      DB.dispatch({ type: 'day.close', record: record });
      return record;
    },

    totalProfit: function () {
      return DB.state.days.reduce(function (sum, d) { return sum + (Number(d.net) || 0); }, 0);
    },

    totalRevenue: function () {
      return DB.state.days.reduce(function (sum, d) { return sum + (Number(d.revenue) || 0); }, 0);
    },

    resetDays: function () {
      DB.dispatch({ type: 'days.reset' });
    }
  };

  /* =========================== تنبيهات =========================== */

  function toast(message, type) {
    var wrap = document.querySelector('.toasts');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'toasts';
      document.body.appendChild(wrap);
    }
    var el = document.createElement('div');
    el.className = 'toast toast-' + (type || 'ok');
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(function () { el.classList.add('out'); }, 2600);
    setTimeout(function () { el.remove(); }, 3200);
  }

  /* صوت بسيط لما الوقت يخلص */
  var audioCtx = null;
  function beep(times) {
    try {
      if (!audioCtx) {
        var Ctx = global.AudioContext || global.webkitAudioContext;
        if (!Ctx) return;
        audioCtx = new Ctx();
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var n = times || 2;
      for (var i = 0; i < n; i++) {
        var t = audioCtx.currentTime + i * 0.28;
        var osc = audioCtx.createOscillator();
        var gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, t);
        osc.frequency.exponentialRampToValueAtTime(1320, t + 0.12);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.32, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
        osc.connect(gain).connect(audioCtx.destination);
        osc.start(t);
        osc.stop(t + 0.26);
      }
    } catch (e) { /* الصوت مش أساسي */ }
  }

  /* ------------------------- محرك تنبيه انتهاء الوقت -------------------------
     بيعيد الرنة كل 7 ثواني لحد ما الموظف يدوس «إسكات» أو ينهي الجلسة.
     ------------------------------------------------------------------------- */
  var Alerts = {
    acked: {},
    lastRing: {},

    key: function (devId, session) { return devId + ':' + (session ? session.startedAt : ''); },

    isAcked: function (devId, session) {
      return !!Alerts.acked[Alerts.key(devId, session)];
    },

    ack: function (devId, session) {
      if (session) Alerts.acked[Alerts.key(devId, session)] = true;
    },

    /** بينده كل 7 ثواني طول ما الوقت خلص والموظف ما سكتش */
    ring: function (devId, session) {
      if (!session || Alerts.isAcked(devId, session)) return;
      var k = Alerts.key(devId, session);
      var now = Date.now();
      if (!Alerts.lastRing[k] || now - Alerts.lastRing[k] > 7000) {
        Alerts.lastRing[k] = now;
        beep(4);
      }
    }
  };

  // المتصفح بيمنع الصوت قبل أول لمسة من المستخدم — بنفتحه أول ما يدوس أي حاجة
  function unlockAudio() {
    try {
      if (!audioCtx) {
        var Ctx = global.AudioContext || global.webkitAudioContext;
        if (Ctx) audioCtx = new Ctx();
      }
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) {}
  }
  document.addEventListener('pointerdown', unlockAudio, { once: true });
  document.addEventListener('keydown', unlockAudio, { once: true });

  /* =========================== النوافذ =========================== */

  function openModal(html, opts) {
    closeModal();
    var back = document.createElement('div');
    back.className = 'modal-backdrop';
    back.id = 'modal-backdrop';
    back.innerHTML = '<div class="modal ' + ((opts && opts.wide) ? 'modal-wide' : '') + '" role="dialog" aria-modal="true">' + html + '</div>';
    document.body.appendChild(back);
    requestAnimationFrame(function () { back.classList.add('in'); });
    back.addEventListener('click', function (e) {
      if (e.target === back && !(opts && opts.sticky)) closeModal();
    });
    return back;
  }

  function closeModal() {
    var el = document.getElementById('modal-backdrop');
    if (el) el.remove();
  }

  /* =========================== كروت الأجهزة =========================== */

  var firedAlerts = {};   // أجهزة صوت لها تنبيه الانتهاء
  var mounted = [];

  function ringSvg() {
    return '<svg class="ring" viewBox="0 0 120 120" aria-hidden="true">' +
      '<circle class="ring-bg" cx="60" cy="60" r="52"></circle>' +
      '<circle class="ring-fg" cx="60" cy="60" r="52" stroke-dasharray="326.7" stroke-dashoffset="0"></circle>' +
      '</svg>';
  }

  function deviceCard(dev, opts) {
    var session = DB.state.sessions[dev.id];
    var settings = DB.state.settings;
    var cls = 'card dev' + (opts && opts.compact ? ' compact' : '') + ' ' + (session ? (session.mode === 'timed' ? 'is-timed' : 'is-open') : 'is-idle');
    var html = '<article class="' + cls + '" data-dev="' + dev.id + '">';

    html += '<div class="dev-head"><div class="dev-id">' +
      '<span class="dev-badge">' + (opts && opts.compact ? 'PC' : 'PC') + '</span>' +
      '<h3 class="dev-name">' + escapeHtml(dev.name) + '</h3>' +
      '</div>';

    if (!session) {
      html += '<span class="chip chip-free">متاح</span>';
    } else if (session.mode === 'open') {
      html += '<span class="chip chip-live">شغال</span>';
    } else {
      html += '<span class="chip chip-timed" data-chip>محدد وقت</span>';
    }
    html += '</div>';

    if (!session) {
      html += '<div class="dev-idle">' +
        '<div class="idle-glyph"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v11H3z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M9 20h6M12 16v4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg></div>' +
        '<p class="idle-txt">جاهز للعب</p>' +
        '<p class="idle-rate">' + fmtMoney(settings.hourlyRate) + ' ' + settings.currency + ' / ساعة</p>' +
        '</div>' +
        '<div class="dev-actions">' +
        '<button class="btn btn-primary" data-act="open">بداية وقت</button>' +
        '<button class="btn btn-ghost" data-act="timed">تحديد وقت</button>' +
        '</div>';
    } else {
      html += '<div class="dev-timer-wrap">' +
        (session.mode === 'timed' ? ringSvg() : '') +
        '<div class="dev-clock" dir="ltr" data-clock>00:00</div>' +
        '<div class="dev-clock-label" data-label>' + (session.mode === 'timed' ? 'باقي من الوقت' : 'وقت مفتوح') + '</div>' +
        '</div>' +
        '<div class="dev-meta">' +
        '<span class="meta-rate">' + fmtMoney(session.rate) + ' ' + settings.currency + ' / ساعة</span>' +
        '<span class="meta-due">المستحق: <b data-due>0.00</b> ' + settings.currency + '</span>' +
        '</div>' +
        '<div class="dev-actions">' +
        (session.mode === 'timed' ? '<button class="btn btn-ghost btn-sm" data-act="extend" data-min="15">+15 دقيقة</button>' : '') +
        '<button class="btn btn-ghost btn-sm" data-act="ack" data-ack hidden>إسكات</button>' +
        '<button class="btn btn-danger" data-act="end">إنهاء وتحصيل</button>' +
        '</div>';
    }

    html += '</article>';
    return html;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function paintCard(el) {
    var devId = el.getAttribute('data-dev');
    var session = DB.state.sessions[devId];
    if (!session) return;
    var settings = DB.state.settings;
    var now = Date.now();

    var clock = el.querySelector('[data-clock]');
    var label = el.querySelector('[data-label]');
    var due = el.querySelector('[data-due]');
    var chip = el.querySelector('[data-chip]');
    var ring = el.querySelector('.ring-fg');

    var elapsed = now - session.startedAt;
    var rec = Billing.receipt(session, now, settings);

    if (session.mode === 'timed') {
      var total = session.plannedMin * 60000;
      var left = total - elapsed;
      if (left >= 0) {
        clock.textContent = fmtShort(left);
        label.textContent = 'باقي من الوقت';
        el.classList.remove('is-over');
        if (ring) {
          var p = Math.max(0, Math.min(1, left / total));
          ring.setAttribute('stroke-dashoffset', String(326.7 * (1 - p)));
        }
      } else {
        clock.textContent = '+' + fmtShort(-left);
        label.textContent = 'وقت إضافي';
        el.classList.add('is-over');
        if (chip) { chip.textContent = 'انتهى الوقت'; chip.className = 'chip chip-over'; }
        if (ring) ring.setAttribute('stroke-dashoffset', '326.7');
        Alerts.ring(devId, session);
        var ackBtn = el.querySelector('[data-ack]');
        if (ackBtn) ackBtn.hidden = Alerts.isAcked(devId, session);
        if (!firedAlerts[devId]) {
          firedAlerts[devId] = true;
          toast('وقت ' + el.querySelector('.dev-name').textContent + ' خلص', 'warn');
        }
      }
    } else {
      clock.textContent = fmtClock(elapsed);
      if (label) label.textContent = 'وقت مفتوح';
    }

    if (due) due.textContent = fmtMoney(rec.amount);
  }

  function paintAll() {
    mounted.forEach(function (root) {
      root.querySelectorAll('.dev').forEach(paintCard);
    });
  }

  /**
   * يركّب شبكة الأجهزة في عنصر + يظبط التايمر والأحداث
   * options: { compact: bool, allowOwnerOps: bool }
   */
  function mountDevices(container, options) {
    options = options || {};
    if (mounted.indexOf(container) === -1) mounted.push(container);

    function render() {
      container.innerHTML = DB.state.devices.map(function (d) {
        return deviceCard(d, options);
      }).join('');
      paintAll();
    }

    container.__render = render;
    render();

    container.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-act]');
      if (!btn) return;
      var card = btn.closest('[data-dev]');
      if (!card) return;
      var devId = card.getAttribute('data-dev');
      var act = btn.getAttribute('data-act');

      if (act === 'open') {
        Store.startOpen(devId);
        toast('بداية وقت — ' + deviceName(devId));
        render();
      } else if (act === 'timed') {
        openTimedModal(devId, render);
      } else if (act === 'extend') {
        var mins = Number(btn.getAttribute('data-min')) || 15;
        Store.extend(devId, mins);
        toast('تمت إضافة ' + mins + ' دقيقة — ' + deviceName(devId));
        render();
      } else if (act === 'ack') {
        Alerts.ack(devId, DB.state.sessions[devId]);
        toast('تم إسكات التنبيه — ' + deviceName(devId));
        render();
      } else if (act === 'end') {
        openEndModal(devId, render);
      }
    });

    return { render: render };
  }

  function deviceName(devId) {
    var d = DB.state.devices.filter(function (x) { return x.id === devId; })[0];
    return d ? d.name : 'الجهاز';
  }

  /* ---------- نافذة تحديد الوقت ---------- */

  function openTimedModal(devId, done) {
    var presets = [15, 30, 45, 60, 90, 120];
    var chips = presets.map(function (m) {
      return '<button type="button" class="chip-opt" data-min="' + m + '">' + m + ' دقيقة</button>';
    }).join('');

    var html = '<div class="modal-head">' +
      '<h3>تحديد وقت — ' + escapeHtml(deviceName(devId)) + '</h3>' +
      '<button class="icon-btn" data-close aria-label="إغلاق">✕</button>' +
      '</div>' +
      '<p class="modal-sub">اختار المدة، والعداد هيعد تنازلي لحد ما يخلص.</p>' +
      '<div class="chip-grid" data-chips>' + chips + '</div>' +
      '<label class="field"><span>مدة مخصصة (بالدقايق)</span>' +
      '<input type="number" inputmode="numeric" min="1" step="1" data-custom placeholder="مثال: 40"></label>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-ghost" data-close>إلغاء</button>' +
      '<button class="btn btn-primary" data-start>ابدأ العد التنازلي</button>' +
      '</div>';

    var back = openModal(html);
    var chosen = null;
    var chipsWrap = back.querySelector('[data-chips]');
    var custom = back.querySelector('[data-custom]');

    chipsWrap.addEventListener('click', function (e) {
      var b = e.target.closest('[data-min]');
      if (!b) return;
      chosen = Number(b.getAttribute('data-min'));
      chipsWrap.querySelectorAll('.chip-opt').forEach(function (c) { c.classList.remove('on'); });
      b.classList.add('on');
      custom.value = '';
    });

    custom.addEventListener('input', function () {
      chosen = null;
      chipsWrap.querySelectorAll('.chip-opt').forEach(function (c) { c.classList.remove('on'); });
    });

    back.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]')) { closeModal(); return; }
      if (e.target.closest('[data-start]')) {
        var minutes = chosen || Number(custom.value);
        if (!minutes || minutes < 1) { toast('اختار المدة الأول', 'warn'); return; }
        Store.startTimed(devId, minutes);
        closeModal();
        toast('تم تشغيل ' + deviceName(devId) + ' — ' + minutes + ' دقيقة');
        if (done) done();
      }
    });

    setTimeout(function () { if (custom) custom.focus(); }, 120);
  }

  /* ---------- نافذة الإنهاء والتحصيل (بالمدفوع والباقي) ---------- */

  function openEndModal(devId, done, by) {
    var session = DB.state.sessions[devId];
    if (!session) return;
    var settings = DB.state.settings;
    var endAt = Date.now();                    // نجمّد الوقت لحظة الضغط
    var rec = Billing.receipt(session, endAt, settings);

    var plannedLine = session.mode === 'timed'
      ? '<div class="rc-row"><span>الوقت المحدد</span><b>' + session.plannedMin + ' دقيقة</b></div>'
      : '<div class="rc-row"><span>نوع الوقت</span><b>مفتوح</b></div>';

    var debtorNames = (DB.state.debts || []).map(function (d) { return d.name; });

    var html = '<div class="modal-head">' +
      '<h3>تحصيل — ' + escapeHtml(deviceName(devId)) + '</h3>' +
      '<button class="icon-btn" data-close aria-label="إغلاق">✕</button>' +
      '</div>' +
      '<div class="receipt">' +
      plannedLine +
      '<div class="rc-row"><span>الوقت الفعلي</span><b dir="ltr">' + fmtClock(rec.endedAt - rec.startedAt) + '</b></div>' +
      '<div class="rc-row"><span>الدقايق المحسوبة</span><b>' + rec.minutes.toFixed(1) + ' دقيقة</b></div>' +
      '<div class="rc-row"><span>سعر الساعة</span><b>' + fmtMoney(rec.rate) + ' ' + settings.currency + '</b></div>' +
      '<div class="rc-row calc"><span>الحساب</span><b dir="ltr">(' + rec.minutes.toFixed(1) + ' ÷ 60) × ' + fmtMoney(rec.rate) + ' = ' + fmtMoney(rec.raw) + '</b></div>' +
      '</div>' +
      '<div class="due-box">' +
      '<span>المطلوب من الزبون</span>' +
      '<strong>' + fmtMoney(rec.amount) + ' <small>' + settings.currency + '</small></strong>' +
      '</div>' +
      '<div class="pay-grid">' +
      '<label class="field"><span>المدفوع</span>' +
      '<input id="paidInput" type="number" inputmode="decimal" min="0" step="0.25" value="' + fmtMoney(rec.amount) + '"></label>' +
      '<div class="pay-remain"><span>الباقي</span><b id="remainOut">0.00</b><small>' + settings.currency + '</small></div>' +
      '</div>' +
      '<div class="customer-wrap" id="customerWrap" hidden>' +
      '<label class="field"><span>اسم الزبون (هيتسجل عليه الباقي)</span>' +
      '<input id="customerInput" type="text" autocomplete="off" placeholder="اكتب اسم الزبون"></label>' +
      '<div class="suggest" id="customerSuggest"></div>' +
      '<p class="modal-note" id="debtNote"></p>' +
      '</div>' +
      '<p class="modal-note">التقريب لأقرب ' + fmtMoney(settings.roundingStep) + ' ' + settings.currency + ' — أي كسر من الساعة بيتحسب بنسبته.</p>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-ghost" data-full>دفع كامل</button>' +
      '<button class="btn btn-primary" data-confirm>تحصيل وإنهاء</button>' +
      '</div>';

    var back = openModal(html);
    var paidInput = back.querySelector('#paidInput');
    var remainOut = back.querySelector('#remainOut');
    var customerWrap = back.querySelector('#customerWrap');
    var customerInput = back.querySelector('#customerInput');
    var debtNote = back.querySelector('#debtNote');
    var suggestBox = back.querySelector('#customerSuggest');

    function currentPaid() {
      var v = Number(paidInput.value);
      if (!isFinite(v) || v < 0) v = 0;
      return Math.round(v * 100) / 100;
    }

    function paint() {
      var paid = currentPaid();
      var remain = Math.round((rec.amount - paid) * 100) / 100;
      if (remain < 0) remain = 0;
      remainOut.textContent = fmtMoney(remain);
      remainOut.classList.toggle('has-remain', remain > 0);
      customerWrap.hidden = remain <= 0;

      if (remain > 0 && debtNote) {
        var typed = (customerInput.value || '').trim();
        var existing = Store.findDebt(typed);
        var near = typed ? suggestDebtors(typed, 4).filter(function (d) { return d.score >= 0.55; }) : [];

        if (suggestBox) {
          suggestBox.innerHTML = typed && !existing && near.length
            ? '<span class="suggest-lbl">أسماء قريبة:</span>' + near.map(function (d) {
                return '<button type="button" class="suggest-chip" data-pick="' + escapeHtml(d.name) + '">' +
                  escapeHtml(d.name) + ' · ' + fmtMoney(d.amount) + '</button>';
              }).join('')
            : '';
        }

        if (existing) {
          debtNote.textContent = 'الاسم ده عليه باقي قديم: ' + fmtMoney(existing.amount) + ' ' + settings.currency + ' — هيضاف عليه.';
          debtNote.className = 'modal-note ok-note';
        } else if (near.length) {
          debtNote.textContent = 'في اسم قريب: ' + near[0].name + ' — لو هو نفس الزبون اختاره عشان الحساب يتجمع.';
          debtNote.className = 'modal-note warn-note';
        } else {
          debtNote.textContent = 'لو الاسم مش موجود هيتعمل حساب جديد.';
          debtNote.className = 'modal-note';
        }
      }
    }

    paidInput.addEventListener('input', paint);
    customerInput.addEventListener('input', paint);

    if (suggestBox) {
      suggestBox.addEventListener('click', function (e) {
        var chip = e.target.closest('[data-pick]');
        if (!chip) return;
        customerInput.value = chip.getAttribute('data-pick');
        paint();
      });
    }
    setTimeout(function () { paidInput.select && paidInput.select(); }, 120);

    back.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]')) { closeModal(); return; }
      if (e.target.closest('[data-full]')) {
        paidInput.value = fmtMoney(rec.amount);
        paint();
        return;
      }
      if (e.target.closest('[data-confirm]')) {
        var paid = currentPaid();
        var remain = Math.round((rec.amount - paid) * 100) / 100;
        var customer = (customerInput.value || '').trim();

        if (paid > rec.amount) { toast('المدفوع أكبر من المستحق', 'warn'); return; }
        if (remain > 0 && !customer) {
          toast('اكتب اسم الزبون عشان الباقي يتسجل عليه', 'warn');
          customerInput.focus();
          return;
        }

        var entry = Store.end(devId, endAt, by || 'employee', { paid: paid, customer: customer });
        closeModal();
        if (entry) {
          if (entry.due > 0) {
            toast('تحصيل ' + fmtMoney(entry.paid) + ' — باقي ' + fmtMoney(entry.due) + ' على ' + entry.customer);
          } else {
            toast('تم تحصيل ' + fmtMoney(entry.amount) + ' ' + settings.currency + ' — ' + entry.deviceName + ' بقى متاح');
          }
          beep(1);
        }
        if (done) done();
      }
    });

    paint();
  }

  /* ---------- نافذة سداد مديونية ---------- */

  function openDebtPayModal(debt, done) {
    if (!debt) return;
    var settings = DB.state.settings;

    var html = '<div class="modal-head">' +
      '<h3>سداد — ' + escapeHtml(debt.name) + '</h3>' +
      '<button class="icon-btn" data-close aria-label="إغلاق">✕</button>' +
      '</div>' +
      '<div class="due-box">' +
      '<span>المتبقي عليه</span>' +
      '<strong>' + fmtMoney(debt.amount) + ' <small>' + settings.currency + '</small></strong>' +
      '</div>' +
      '<label class="field"><span>المبلغ المسدد</span>' +
      '<input id="payInput" type="number" inputmode="decimal" min="0" step="0.25" value="' + fmtMoney(debt.amount) + '"></label>' +
      '<p class="modal-note" id="payNote">هيتضاف للتحصيل النهارده، والباقي يفضل عليه.</p>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-ghost" data-close>إلغاء</button>' +
      '<button class="btn btn-primary" data-pay>تسجيل السداد</button>' +
      '</div>';

    var back = openModal(html);
    var input = back.querySelector('#payInput');
    var note = back.querySelector('#payNote');
    setTimeout(function () { input.focus(); input.select && input.select(); }, 120);

    input.addEventListener('input', function () {
      var v = Number(input.value) || 0;
      var left = Math.round((debt.amount - v) * 100) / 100;
      note.textContent = left > 0
        ? 'هيتضاف للتحصيل النهارده، وهيفضل عليه ' + fmtMoney(left) + ' ' + settings.currency
        : 'سداد كامل — المديونية هتتقفل.';
    });

    back.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]')) { closeModal(); return; }
      if (e.target.closest('[data-pay]')) {
        var v = Number(input.value);
        if (!isFinite(v) || v <= 0) { toast('اكتب مبلغ صحيح', 'warn'); return; }
        var pay = Store.payDebt(debt.id, v, 'owner');
        closeModal();
        if (pay) {
          toast('تم سداد ' + fmtMoney(pay.amount) + ' — ' + pay.name);
          beep(1);
        }
        if (done) done();
      }
    });
  }

  /* =========================== التصدير =========================== */

  var App = {
    Billing: Billing,
    Store: Store,
    fmtClock: fmtClock,
    fmtShort: fmtShort,
    fmtMoney: fmtMoney,
    fmtDuration: fmtDuration,
    dayKey: dayKey,
    dayLabel: dayLabel,
    clockNow: clockNow,
    toast: toast,
    beep: beep,
    openModal: openModal,
    closeModal: closeModal,
    mountDevices: mountDevices,
    paintAll: paintAll,
    openEndModal: openEndModal,
    openDebtPayModal: openDebtPayModal,
    escapeHtml: escapeHtml,
    deviceName: deviceName,
    Alerts: Alerts,
    similarity: similarity,
    suggestDebtors: suggestDebtors
  };

  global.CyberApp = App;
})(window);
