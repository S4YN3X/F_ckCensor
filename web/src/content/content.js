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

    async function asset({ stream, kind, id, timeout }) {
        let bytes = null;
        const path = kind === 'audio' ? data?.replacements[id]?.url
            : kind === 'cover' ? data?.meta.albums[id]?.coverUri : data?.meta.tracks[id]?.__fckCensor?.lyrics;
        if (enabled && typeof path === 'string') {
            // Не больше трёх загрузок разом. Остальные ждут, звук — первым в очереди, раньше обложек.
            if (loading < 3) loading++;
            else await new Promise((resolve) => (kind === 'audio' ? waiting.unshift(resolve) : waiting.push(resolve)));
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
                        signal: AbortSignal.timeout(kind === 'audio' ? Math.min(Math.max(Number(timeout) || 30000, 1000), 120000) - 300 : 2000),
                    });
                    if (response.ok && response.body && Number(response.headers.get('content-length')) <= limit) {
                        bytes = await readAsset(response.body, limit);
                    }
                }
            } catch {
                // Возвращаем ответ сайта, если источник недоступен или ответ неполный.
            } finally {
                const next = waiting.shift();
                if (next) next(); else loading--;
            }
        }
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
        if (message.type === 'ready') void sync();
        if (message.type === 'asset' && Number.isSafeInteger(message.stream) && message.stream > 0
            && ['audio', 'lyrics', 'cover'].includes(message.kind) && typeof message.id === 'string' && /^\d{1,20}$/.test(message.id)) {
            void asset(message);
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

