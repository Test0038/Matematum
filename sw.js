// Matematum. Генератор и интерфейс поставляются в одном HTML.
// При смене версии меняем и метку в index.html, и RELEASE здесь.
const RELEASE = 11;
const CACHE = 'matematum-v' + RELEASE + '-levels';
const root = new URL('./', self.location.href).href;
const page = new URL('index.html', root).href;
const manifest = new URL('manifest.json', root).href;
const isFont = url => ['fonts.googleapis.com', 'fonts.gstatic.com'].includes(new URL(url).hostname);

async function loadPage() {
    const response = await fetch(page, { cache: 'reload' });
    if (!response.ok) throw new Error('Не удалось получить игру');
    const html = await response.clone().text();
    const marker = `<meta name="matematum-release" content="${RELEASE}">`;
    let from = 0;
    for (const part of [marker, '<script id="compound-generator">', 'const Compound =',
        'const Ordinary =', '/* GEN:END */', 'function rememberCompound()', 'function startGame()', 'function syncClock(',
        'function recordSession(', `<!-- matematum-ready-${RELEASE} -->`, '</html>']) {
        const i = html.indexOf(part, from);
        if (i < 0) throw new Error('Неполная или другая версия игры');
        from = i + part.length;
    }
    return response;
}

async function loadManifest() {
    const response = await fetch(manifest, { cache: 'reload' });
    if (!response.ok) throw new Error('Не удалось получить манифест');
    // Иногда вместо JSON хостинг возвращает HTML с кодом 200.
    const info = await response.clone().json();
    if (info?.name !== 'Matematum' || ![root, page].includes(new URL(info.start_url, root).href) ||
        !Array.isArray(info.icons) || !info.icons.some(icon => icon?.src)) {
        throw new Error('Неверный манифест игры');
    }
    return response;
}

async function install() {
    // При неполной публикации активный кэш остаётся на месте.
    const response = await loadPage();
    const metadata = await loadManifest();
    const cache = await caches.open(CACHE);
    await cache.put(manifest, metadata);
    await cache.put(page, response);
    await self.skipWaiting();
}
self.addEventListener('install', event => event.waitUntil(install()));

async function activate() {
    const current = await caches.open(CACHE);
    for (const name of await caches.keys()) {
        const match = /^matematum-v(\d+)(?:-|$)/.exec(name);
        if (!match || Number(match[1]) >= RELEASE) continue;
        try {
            const old = await caches.open(name);
            if (!await old.match(page) && !await old.match(root)) continue;
            const requests = await old.keys();
            for (const req of requests) {
                if (isFont(req.url) && !await current.match(req)) {
                    await current.put(req, await old.match(req));
                }
            }
            if (requests.every(req => isFont(req.url) || req.url.startsWith(root))) await caches.delete(name);
        } catch (_) { /* Если перенос прервался, сохраняем старый кэш. */ }
    }
    await self.clients.claim();
}
self.addEventListener('activate', event => event.waitUntil(activate()));

async function store(req, res) {
    if (res.ok || res.type === 'opaque') {
        try { await (await caches.open(CACHE)).put(req, res.clone()); } catch (_) {}
    }
    return res;
}
self.addEventListener('fetch', event => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    const font = isFont(url);
    if (!font && !url.href.startsWith(root)) return;
    // Оба адреса игры и запросы с параметрами используют одну копию HTML.
    const address = url.origin + url.pathname;
    const html = address === root || address === page;
    const metadata = address === manifest;
    const key = html ? page : metadata ? manifest : req;
    const cached = caches.open(CACHE).then(c => c.match(key)).catch(() => undefined);
    const refresh = () => (html ? loadPage() : metadata ? loadManifest() : fetch(req)).then(res => store(key, res));
    // При открытии сохранённая версия сразу доступна, а проверка обновления
    // не может записать поверх неё старый или оборванный HTML.
    const pending = font ? cached.then(hit => hit || refresh()) : refresh();
    event.waitUntil(pending.then(() => {}, () => {}));
    event.respondWith(cached.then(hit => hit || pending.catch(() => html ? fetch(req) : Response.error())));
});
