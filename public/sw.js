const CACHE_NAME = "awayday-offline-v2";
const NETWORK_TIMEOUT_MS = 3000;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("awayday-offline-") && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isCacheableRequest(request) {
  if (request.method !== "GET") return false;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;

  const { pathname } = url;
  if (pathname.startsWith("/_next/static/")) return true;
  if (pathname.startsWith("/t/")) return true;
  if (pathname.startsWith("/api/tournaments/")) return true;
  if (pathname === "/api/manifest") return true;
  if (
    pathname === "/awayday-icon.png" ||
    pathname === "/icon-192.png" ||
    pathname === "/icon-512.png" ||
    pathname === "/apple-touch-icon.png"
  ) {
    return true;
  }
  return request.mode === "navigate";
}

async function networkFirstWithTimeout(request) {
  const cache = await caches.open(CACHE_NAME);
  let timedOut = false;

  const networkPromise = fetch(request)
    .then((response) => {
      if (response && response.ok && (response.type === "basic" || response.type === "cors")) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  const timeoutPromise = new Promise((resolve) => {
    setTimeout(() => {
      timedOut = true;
      resolve(null);
    }, NETWORK_TIMEOUT_MS);
  });

  const raced = await Promise.race([networkPromise, timeoutPromise]);
  if (raced && raced.ok) {
    return raced;
  }

  const cached =
    (await cache.match(request)) ||
    (request.mode === "navigate"
      ? await cache.match(request, { ignoreSearch: true })
      : null);

  if (cached) {
    return cached;
  }

  if (timedOut) {
    const lateResponse = await networkPromise;
    if (lateResponse) return lateResponse;
  }

  return new Response(
    "Offline — reconnect briefly to sync this AwayDay run-sheet for zero-service gyms.",
    {
      status: 503,
      statusText: "Service Unavailable",
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    }
  );
}

self.addEventListener("fetch", (event) => {
  if (!isCacheableRequest(event.request)) return;
  event.respondWith(networkFirstWithTimeout(event.request));
});
