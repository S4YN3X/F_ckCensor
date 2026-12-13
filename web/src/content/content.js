(() => {
    const origin = 'https://music.yandex.ru';
    let revision;
    let data;
    let enabled = false;
    let syncing = false;
    let pending = false;
    let lastCountAt = 0;
    let loading = 0;
    const waiting = [];
    const jobs = new Map();

    function pump() {
        while (loading < 3 && waiting.length) {
            const job = waiting.shift();
            if (job.signal.aborted) continue;
            loading++;
            job.start();
        }
    }

    function enqueue(message) {
        const { stream, kind, timeout } = message;
        if (jobs.has(stream) || !enabled) return;
        const controller = new AbortController();
        const signal = controller.signal;
        const duration = kind === 'audio' ? Math.min(Math.max(Number(timeout) || 30000, 1000), 120000) : 4000;
        const timer = setTimeout(() => controller.abort(), duration);
        const finish = () => {
            clearTimeout(timer);
            jobs.delete(stream);
        };
        const job = { signal, start() {
            void asset(message, signal).finally(() => { finish(); loading--; pump(); });
        } };
        signal.addEventListener('abort', () => {
            const index = waiting.indexOf(job);
            if (index >= 0) { waiting.splice(index, 1); finish(); }
        }, { once: true });
        jobs.set(stream, controller);
        if (kind === 'audio') waiting.unshift(job);
        else waiting.push(job);
        pump();
    }

    async function sync() {
        pending = true;
        if (syncing) return;
        syncing = true;
        try {
            while (pending) {
                pending = false;
                const reply = await chrome.runtime.sendMessage({ type: 'snapshot', revision });
                if (!reply?.ok) return;
                const next = reply.data;
                if (!next.enabled || next.revision !== revision) {
                    for (const controller of jobs.values()) controller.abort();
                }
                if (next.revision !== revision) data = next.data ?? null;
                revision = next.revision;
                enabled = next.enabled;
                window.postMessage({ source: 'fkc-extension', type: 'state', ...next }, origin);
            }
        } catch {
            // Документ может закрыться во время сообщения.
        } finally {
            syncing = false;
        }
    }

    async function asset({ stream, kind, id }, signal) {
        let bytes = null;
        const path = kind === 'audio' ? data?.replacements[id]?.url
            : kind === 'cover' ? data?.meta.albums[id]?.coverUri : data?.meta.tracks[id]?.__fckCensor?.lyrics;
        if (enabled && typeof path === 'string') {
            try {
                const url = new URL(path.includes('://') ? path : 'https://' + path);
                const audioPath = /^\/fcensor-data\/FkCensorData(?:_\d+)?\/(?:refs\/heads\/main|main|[0-9a-f]{40})\/tracks\/[^/]+$/;
                const lyricsPath = /^\/fcensor-data\/FkCensorData\/(?:refs\/heads\/main|main|[0-9a-f]{40})\/lyrics\/[^/]+$/;
                const coverPath = /^\/fcensor-data\/FkCensorData\/(?:refs\/heads\/main|main|[0-9a-f]{40})\/covers\/[^/]+\.(?:png|jpe?g)$/i;
                const pattern = kind === 'audio' ? audioPath : kind === 'cover' ? coverPath : lyricsPath;
                // звук бывает и во FLAC 24 бит: трек на 2–3 минуты весит 30–40 МБ
                const limit = kind === 'audio' ? 64 * 1024 * 1024 : kind === 'cover' ? 2 * 1024 * 1024 : 128 * 1024;
                if (url.origin === 'https://raw.githubusercontent.com' && !url.username && !url.password
                    && pattern.test(url.pathname)) {
                    const response = await fetch(url.href, {
                        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
                        signal,
                    });
                    if (response.ok && response.body && Number(response.headers.get('content-length')) <= limit) {
                        bytes = await readAsset(response.body, limit);
                    }
                }
            } catch {
                // Возвращаем ответ сайта, если источник недоступен или ответ неполный.
            }
        }
        if (signal.aborted) return;
        window.postMessage({ source: 'fkc-extension', type: 'asset', stream, bytes }, { targetOrigin: origin, transfer: bytes ? [bytes] : [] });
    }

    async function readAsset(body, limit) {
        const reader = body.getReader();
        const chunks = [];
        let size = 0;
        try {
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                size += value.byteLength;
                if (size > limit) {
                    await reader.cancel();
                    return null;
                }
                chunks.push(value);
            }
        } finally { reader.releaseLock(); }
        const result = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
            result.set(chunk, offset);
            offset += chunk.byteLength;
        }
        return result.buffer;
    }

    window.addEventListener('message', (event) => {
        if (event.source !== window || event.origin !== origin || event.data?.source !== 'fkc-page' || !chrome.runtime?.id) return;
        const message = event.data;
        if (message.type === 'cancel') jobs.get(message.stream)?.abort();
        if (message.type === 'ready') void sync();
        if (message.type === 'asset' && Number.isSafeInteger(message.stream) && message.stream > 0
            && ['audio', 'lyrics', 'cover'].includes(message.kind) && typeof message.id === 'string' && /^\d{1,20}$/.test(message.id)) {
            enqueue(message);
        }
        if (message.type === 'replacement' && enabled && Date.now() - lastCountAt >= 250) {
            lastCountAt = Date.now();
            try { void chrome.runtime.sendMessage({ type: 'replacement' }).catch(() => {}); }
            catch { /* Расширение перезагрузили: старая вкладка ждёт обновления. */ }
        }
    });
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && ('setting:enabled' in changes || 'setting:followAudio' in changes || 'setting:downloadTimeout' in changes
            || (changes.databaseStatus && (changes.databaseStatus.newValue?.revision ?? null) !== revision))) void sync();
    });
    void sync();
})();

