// La Gran Vuelta · 🔔 avisos aunque la página esté cerrada (te rebasaron, se acaba tu tanque…). Los manda el bot.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'La Gran Vuelta', {
    body: d.body || '', tag: d.tag || 'lgv', renotify: true, data: { url: d.url || 'https://lagranvuelta.com/' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || 'https://lagranvuelta.com/';
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ws) => {
    for (const w of ws) if (w.url.startsWith('https://lagranvuelta.com') && 'focus' in w) return w.focus();
    return clients.openWindow(url);
  }));
});
