/* 오프라인 캐시용 서비스 워커 (파일을 수정하면 CACHE 버전을 올려 주세요) */
var CACHE = 'ai-triple-studio-v12';
var FILES = [
  './',
  './index.html',
  './css/style.css',
  './js/channels.js',
  './js/app.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

// 앱 실행에 필요 없는 개발용 경로 (tests 폴더, 테스트 결과, README, package 파일)
var NO_CACHE = /\/(tests\/|README\.md$|package(-lock)?\.json$)/;

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }));
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k.indexOf('ai-triple-studio-') === 0 && k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

/* 네트워크 우선, 실패하면 캐시 사용 → 업데이트가 바로 반영되고 오프라인에서도 열림 */
self.addEventListener('fetch', function (e) {
  var req = e.request;
  var url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // 개발용 파일(테스트·문서)은 캐시하지 않고 그대로 네트워크로
  if (NO_CACHE.test(url.pathname)) return;
  e.respondWith(
    fetch(req).then(function (res) {
      // 정상 응답(200, 같은 사이트)만 캐시 → 404·오류 페이지는 저장하지 않음
      if (res && res.status === 200 && res.type === 'basic') {
        var copy = res.clone();
        e.waitUntil(caches.open(CACHE).then(function (c) { return c.put(req, copy); }));
      }
      return res;
    }).catch(function () {
      return caches.match(req, { ignoreSearch: true }).then(function (r) {
        if (r) return r;
        // 페이지 이동 요청만 첫 화면으로 대체 (이미지·스크립트에 HTML을 주지 않음)
        return req.mode === 'navigate' ? caches.match('./index.html') : Response.error();
      });
    })
  );
});
