/* VenQueue development PWA: v1.
   No offline cache or interception of authenticated/network requests.
   Push handling will be added after subscription security is implemented. */
self.addEventListener('install', event => {
    event.waitUntil(self.skipWaiting());
});
self.addEventListener('activate', event => {
    event.waitUntil(self.clients.claim());
});
