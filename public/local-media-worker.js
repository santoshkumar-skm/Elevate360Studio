self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
    const { request } = event;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin || !url.href.startsWith(new URL('local-media/', self.registration.scope).href)) return;
    event.respondWith(readMedia(request));
});

async function readMedia(request) {
    const cache = await caches.open('xr-local-media-v1');
    const response = await cache.match(request.url);
    if (!response) return new Response(null, { status: 404 });
    const headers = new Headers(response.headers);
    headers.set('Accept-Ranges', 'bytes');
    if (request.method === 'HEAD') return new Response(null, { headers });
    const range = request.headers.get('Range');
    if (!range) return response;
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const blob = await response.blob();
    const start = match?.[1] ? Number(match[1]) : Math.max(0, blob.size - Number(match?.[2]));
    const end = match?.[1] && match[2] ? Math.min(Number(match[2]), blob.size - 1) : blob.size - 1;
    if (!match || (!match[1] && !match[2]) || start > end || start >= blob.size) {
        return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + blob.size } });
    }
    headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + blob.size);
    headers.set('Content-Length', String(end - start + 1));
    return new Response(blob.slice(start, end + 1), { status: 206, headers });
}
self.addEventListener('fetch', event => {
    const prefix = new URL('cloud-media/', self.registration.scope).href;
    if (!event.request.url.startsWith(prefix)) return;
    event.respondWith((async () => {
        const client = await self.clients.get(event.clientId);
        if (!client) return new Response(null, {status:403});
        const channel = new MessageChannel();
        const url = await new Promise(resolve => {
            const timeout = setTimeout(() => resolve(null), 15000);
            channel.port1.onmessage = e => {clearTimeout(timeout);resolve(e.data)};
            client.postMessage({type:'cloud-read',id:decodeURIComponent(event.request.url.slice(prefix.length).split('?')[0])}, [channel.port2]);
        });
        channel.port1.close();
        if (!url) return new Response(null, {status:403});
        const headers = new Headers();
        if (event.request.headers.has('Range')) headers.set('Range', event.request.headers.get('Range'));
        return fetch(url, {headers,method:event.request.method});
    })());
});
