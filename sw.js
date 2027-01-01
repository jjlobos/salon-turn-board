/* VenQueue development PWA: v2. No caching of authenticated data. */
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('push', event => {
    event.waitUntil((async () => {
        let data = {};
        try { data = event.data?.json() || {}; } catch (_) {}
        const id = typeof data.id === 'string' && /^[0-9a-f-]{36}$/i.test(data.id) ? data.id : 'turn-alert';
        // No employee names or private service details on the lock screen.
        await self.registration.showNotification('VenQueue', {
            body: 'You have a new turn notification. Open VenQueue for details.',
            icon: '/app-icon-192.png',
            tag: 'venqueue-' + id,
            data: {url:'/?screen=tech'}
        });
    })());
});
self.addEventListener('notificationclick', event => {
    event.notification.close();
    event.waitUntil((async () => {
        const target = new URL('/?screen=tech',self.location.origin).href;
        for (const client of await self.clients.matchAll({type:'window',includeUncontrolled:true})) {
            if (new URL(client.url).origin === self.location.origin &&
                new URL(client.url).searchParams.get('view') !== 'tv') {
                try {
                    const opened = await client.navigate(target);
                    if (opened) { await opened.focus(); return; }
                } catch (_) {}
            }
        }
        await self.clients.openWindow(target);
    })());
});
