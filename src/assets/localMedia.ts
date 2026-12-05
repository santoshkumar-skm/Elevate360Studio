export async function persistLocalMedia(file: File): Promise<string> {
    if (!navigator.serviceWorker || !window.caches) {
        throw new Error('Local media requires localhost or HTTPS.');
    }
    await navigator.serviceWorker.register(import.meta.env.BASE_URL + 'local-media-worker.js');
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
        await new Promise<void>(resolve => navigator.serviceWorker.addEventListener(
            'controllerchange', () => resolve(), { once: true }
        ));
    }
    const url = new URL(import.meta.env.BASE_URL + 'local-media/' + crypto.randomUUID() + '/' + encodeURIComponent(file.name), document.baseURI).pathname;
    const cache = await caches.open('xr-local-media-v1');
    await cache.put(url, new Response(file, { headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'Content-Length': String(file.size)
    } }));
    return url;
}
