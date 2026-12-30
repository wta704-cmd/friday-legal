// Offline shell for the JOKBAL.L web app.
//
// Only static files are cached: API calls (Supabase REST/Auth/Functions) always
// go to the network, so a stale cache can never show another account's data or
// a vote that was already replaced.
//
// Static files are network-first with a revalidating fetch, and the cache is the
// fallback when the phone is offline. A deploy therefore shows up on the next
// visit instead of waiting for a background refresh that the browser's HTTP
// cache (GitHub Pages sends max-age=600) may answer with the old copy.

const CACHE = 'jokbal-shell-v76';

const SHELL = [
  './',
  './index.html',
  './app.css',
  './refine.css',
  './v3.css',
  './v9.css',
  './pitch-bg.css',
  './ux.css',
  './neumorph.css',
  './manifest.webmanifest',
  './js/app.js',
  './js/api.js',
  './js/config.js',
  './js/diag.js',
  './js/intro.js',
  './js/store.js',
  './js/ui.js',
  './js/lib/avatar.js',
  './js/lib/board.js',
  './js/lib/recruit.js',
  './js/lib/report.js',
  './js/lib/reviewPraise.js',
  './js/lib/crest.js',
  './js/lib/format.js',
  './js/lib/homeAd.js',
  './js/lib/homeFeed.js',
  './js/lib/recordsFocus.js',
  './js/lib/storeCatalog.js',
  './js/lib/gpx.js',
  './js/lib/heatmap.js',
  './js/lib/heatcard.js',
  './js/lib/heatmap3d.js',
  './js/lib/heatPref.js',
  './js/lib/theme.js',
  './js/lib/ux.js',
  './js/lib/tabs.js',
  './js/lib/authIdentity.js',
  './js/lib/inviteJoin.js',
  './js/lib/sheetHistory.js',
  './js/lib/schemaFallback.js',
  './js/lib/attendance.js',
  './js/lib/lineup.js',
  './js/lib/lineupReveal.js',
  './js/lib/activeMatch.js',
  './js/lib/kit.js',
  './js/lib/mark.js',
  './js/lib/matchEdit.js',
  './js/lib/pitch.js',
  './js/lib/pitchGuide.js',
  './js/lib/pull.js',
  './js/lib/preMembers.js',
  './js/lib/preRsvps.js',
  './js/lib/quarterNumbering.js',
  './js/lib/positions.js',
  './js/lib/tiers.js',
  './js/lib/onboarding.js',
  './js/lib/roles.js',
  './js/lib/duesImport.js',
  './js/lib/rosterImport.js',
  './js/lib/scrimmage.js',
  './js/lib/scrimmageRules.js',
  './js/lib/scrimmageWizard.js',
  './js/lib/quarters.js',
  './js/lib/venueLinks.js',
  './js/lib/venueSearch.js',
  './js/lib/venueShare.js',
  './js/lib/share.js',
  './js/views/auth.js',
  './js/views/avatarSheet.js',
  './js/views/board.js',
  './js/views/dues.js',
  './js/views/preMembers.js',
  './js/views/boardkit.js',
  './js/views/freeboard.js',
  './js/views/recruit.js',
  './js/views/common.js',
  './js/views/home.js',
  './js/views/matchBar.js',
  './js/views/my.js',
  './js/views/records.js',
  './js/views/report.js',
  './js/views/reviewPraise.js',
  './js/views/onboarding.js',
  './js/views/joinWizard.js',
  './js/views/team.js',
  './js/views/teamForms.js',
  './js/views/venues.js',
  './legal/terms.html',
  './legal/privacy.html',
  './legal/location.html',
  './icons/avatar-kick.webp',
  './icons/avatar-celebrate.webp',
  './icons/avatar-keeper.webp',
  './icons/avatar-chill.webp',
  './icons/avatar-closeup.webp',
  './icons/avatar-angle.webp',
  './icons/avatar-ball.webp',
  './icons/avatar-gloves.webp',
  './icons/avatar-cleats.webp',
  './icons/favicon-64.png',
  './icons/favicon-32.png',
  './icons/favicon-16.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // `cache: reload` skips the HTTP cache, so a new service worker never seeds
      // itself with the previous deploy's files.
      await Promise.all(
        SHELL.map(async (url) => {
          try {
            const response = await fetch(new Request(url, { cache: 'reload' }));
            if (response.ok) await cache.put(url, response);
          } catch {
            /* one missing file must not block the whole shell */
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      try {
        const response = await fetch(request, { cache: 'no-cache' });
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
        }
        return response;
      } catch {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === 'navigate') {
          const shell = await caches.match('./index.html');
          if (shell) return shell;
        }
        return new Response('오프라인 상태입니다.', {
          status: 503,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        });
      }
    })(),
  );
});
