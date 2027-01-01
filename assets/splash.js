/* =====================================================================
   سايبر ميلانو — شاشة الافتتاح (حرف M بيتكوّن) + مؤشر تحميل على شكل M
   خفيف: SVG + CSS بس، مفيش مكتبات، وبيرسم مرة واحدة في الجلسة.
   ===================================================================== */
(function (global) {
  'use strict';

  var KEY = 'cm-splash-v1';
  var startedAt = Date.now();
  var el = null;
  var finished = false;
  var shellReady = false;
  var dataReady = false;
  var MIN_MS = 3600;   // أقل مدة عرض (الرسم + الاسم + وقفة التحميل)
  var MAX_MS = 3900;   // أقصى مدة — بعدها تختفي مهما حصل

  function seen() {
    try { return sessionStorage.getItem(KEY) === '1'; } catch (e) { return false; }
  }

  function markSeen() {
    try { sessionStorage.setItem(KEY, '1'); } catch (e) {}
  }

  function reduced() {
    try { return global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }

  var MARKUP =
    '<div class="splash-stage">' +
      '<svg class="splash-m" viewBox="0 0 120 120" aria-hidden="true">' +
        '<defs>' +
          '<linearGradient id="cmGrad" x1="0" y1="1" x2="1" y2="0">' +
            '<stop offset="0%" stop-color="#22e6ff"/>' +
            '<stop offset="55%" stop-color="#7a5cff"/>' +
            '<stop offset="100%" stop-color="#ff2ec4"/>' +
          '</linearGradient>' +
          '<filter id="cmGlow" x="-60%" y="-60%" width="220%" height="220%">' +
            '<feGaussianBlur stdDeviation="3.4" result="b"/>' +
            '<feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>' +
          '</filter>' +
        '</defs>' +
        '<path class="m-ghost" d="M24 98 L24 22 L60 62 L96 22 L96 98"/>' +
        '<path class="m-line" filter="url(#cmGlow)" d="M24 98 L24 22 L60 62 L96 22 L96 98"/>' +
        '<g class="m-sparks">' +
          '<circle cx="24" cy="98" r="2.2" style="--dx:26px;--dy:-30px;--d:.05s"/>' +
          '<circle cx="24" cy="60" r="1.8" style="--dx:-24px;--dy:22px;--d:.18s"/>' +
          '<circle cx="60" cy="62" r="2.4" style="--dx:18px;--dy:28px;--d:.34s"/>' +
          '<circle cx="96" cy="40" r="1.8" style="--dx:-30px;--dy:-18px;--d:.5s"/>' +
          '<circle cx="96" cy="98" r="2.2" style="--dx:22px;--dy:26px;--d:.62s"/>' +
          '<circle cx="42" cy="42" r="1.4" style="--dx:-20px;--dy:-26px;--d:.26s"/>' +
          '<circle cx="78" cy="82" r="1.4" style="--dx:28px;--dy:-22px;--d:.44s"/>' +
        '</g>' +
      '</svg>' +
      '<p class="splash-name">سايبر ميلانو</p>' +
      '<p class="splash-sub">CYBER MILANO</p>' +
      '<div class="splash-load"><span class="splash-bar"></span></div>' +
      '<p class="splash-status" data-status>بيحمّل البيانات…</p>' +
    '</div>';

  function mount() {
    el = document.createElement('div');
    el.className = 'splash' + (reduced() ? ' is-static' : '');
    el.setAttribute('role', 'presentation');
    el.innerHTML = MARKUP;
    document.body.appendChild(el);
    // سقف زمني: لو البيانات اتأخرت أو النت مقطوع، نقفل بعد 3 ثواني مهما حصل
    setTimeout(function () { dataReady = true; finish(); }, MAX_MS);
  }

  function finish() {
    if (finished) return;
    if (!el) { document.documentElement.classList.remove('cm-splashing'); return; }
    if (!dataReady) return;                     // مستنيين أول تحميل للبيانات
    finished = true;
    var left = MIN_MS - (Date.now() - startedAt);
    if (left > 0 && !reduced()) {
      setTimeout(finish, left);
      finished = false;
      return;
    }
    markSeen();
    el.classList.add('out');
    document.documentElement.classList.remove('cm-splashing');
    setTimeout(function () {
      if (el && el.parentNode) el.parentNode.removeChild(el);
      el = null;
    }, 460);
  }

  var api = {
    /** الهيكل جاهز على الشاشة (من غير ما نقفل) */
    ready: function () {
      shellReady = true;
      if (el) el.classList.add('is-loading');
    },
    /** أول تحميل للبيانات خلص — اقفل الشاشة (بعد أقل مدة عرض) */
    dataReady: function () {
      dataReady = true;
      finish();
    },
    /** لو محتاجين نقفلها فورًا */
    hideNow: function () {
      dataReady = true;
      if (!el) { document.documentElement.classList.remove('cm-splashing'); return; }
      finished = true;
      el.classList.add('out');
      document.documentElement.classList.remove('cm-splashing');
      setTimeout(function () { if (el && el.parentNode) el.parentNode.removeChild(el); el = null; }, 400);
    },
    active: function () { return !!el; }
  };

  if (!seen()) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', mount);
    } else {
      mount();
    }
  } else {
    document.documentElement.classList.remove('cm-splashing');
  }

  global.CyberSplash = api;
})(window);
