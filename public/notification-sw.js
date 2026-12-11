// Loaded into the app's service worker (see workbox.importScripts in vite.config.ts).
// When someone taps a lightning alert, bring the app to the front.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) return client.focus();
      }
      return self.clients.openWindow('/dashboard');
    }),
  );
});
