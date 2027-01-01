/* سايبر ميلانو — Service Worker
   الواجهة (HTML/CSS/JS/الخطوط/الأيقونات) من الكاش = فتح سريع وبدون نت.
   بيانات جوجل شيت دايمًا من الشبكة — مفيش أي كاش لطلبات Apps Script. */

const VERSION = 'milano-v12';
const SHELL = VERSION + '-shell';
const FONTS = VERSION + '-fonts';

const PRECACHE = [
  './',
  './index.html',
  './owner.html',
  './manifest.webmanifest',
  './assets/styles.css',
  './assets/data.js',
  './assets/core.js',
  './assets/splash.js',
  './assets/employee.js',
  './assets/owner.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/splash-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon-180.png',
  './icons/favicon-32.png',
  'https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Orbitron:wght@600;800&display=swap'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    // كل ملف لوحده: لو واحد فشل (شبكة/خط) التثبيت يكمّل
    await Promise.all(PRECACHE.map((url) =>
      cache.add(new Request(url, { cache: 'reload' })).catch(() => {})
    ));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

function isSheets(url) {
  return url.hostname === 'script.google.com' ||
         url.hostname === 'script.googleusercontent.com' ||
         url.hostname.endsWith('googleusercontent.com') ||
         url.hostname === 'docs.google.com';
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // بيانات الشيت: شبكة فقط
  if (isSheets(url)) return;

  // الخطوط: من الكاش فورًا مع تحديث في الخلفية
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith((async () => {
      const cache = await caches.open(FONTS);
      const hit = await cache.match(req);
      const net = fetch(req).then((res) => {
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      }).catch(() => null);
      return hit || (await net) || Response.error();
    })());
    return;
  }

  // التنقل بين الصفحات: الشبكة الأول، ولو مفيش نت نفتح من الكاش
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        const cache = await caches.open(SHELL);
        cache.put(req, res.clone()).catch(() => {});
        return res;
      } catch (e) {
        const cache = await caches.open(SHELL);
        const hit = (await cache.match(req)) || (await cache.match('./index.html'));
        return hit || Response.error();
      }
    })());
    return;
  }

  // باقي ملفات الموقع: الكاش الأول مع تحديث صامت في الخلفية
  if (url.origin === self.location.origin) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL);
      const hit = await cache.match(req);
      if (hit) {
        fetch(req).then((res) => { if (res && res.ok) cache.put(req, res.clone()); }).catch(() => {});
        return hit;
      }
      try {
        const res = await fetch(req);
        if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
        return res;
      } catch (e) {
        return Response.error();
      }
    })());
  }
});
