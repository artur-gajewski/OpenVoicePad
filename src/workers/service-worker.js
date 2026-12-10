const shell = '__SHELL_NAME__'
const assets = __SHELL_ASSETS__

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(shell)
        await cache.addAll(
          assets.map((url) => new Request(url, { cache: 'reload' })),
        )
      } catch (error) {
        await caches.delete(shell)
        throw error
      }
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter(
            (key) => key.startsWith('openvoicepad-shell-') && key !== shell,
          )
          .map((key) => caches.delete(key)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (
    request.method !== 'GET' ||
    new URL(request.url).origin !== self.location.origin
  )
    return
  const path = new URL(request.url).pathname
  if (request.mode === 'navigate') {
    event.respondWith(
      caches
        .open(shell)
        .then(
          async (cache) => (await cache.match('/index.html')) ?? fetch(request),
        ),
    )
    return
  }
  if (assets.includes(path)) {
    event.respondWith(
      caches
        .open(shell)
        .then(async (cache) => (await cache.match(path)) ?? fetch(request)),
    )
  }
})

self.addEventListener('message', (event) => {
  if (event.data !== 'offline-status' || !event.ports[0]) return
  event.waitUntil(
    (async () => {
      const cache = await caches.open(shell)
      const keys = new Set(
        (await cache.keys()).map((request) => new URL(request.url).pathname),
      )
      event.ports[0].postMessage(assets.every((path) => keys.has(path)))
    })(),
  )
})
