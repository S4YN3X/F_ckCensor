(() => {
    'use strict';
    if (location.origin !== 'https://music.yandex.ru') return;

    const apiOrigins = new Set(['https://api.music.yandex.ru', 'https://api.music.yandex.net']);
    const source = 'fkc-extension';
    const nativeFetch = window.fetch;
    const nativeJson = Response.prototype.json;
    let enabled = false;
    let followEnabled = false;
    let downloadTimeout = 30000;
    let revision;
    let database;
    let initialReady;
    const ready = new Promise((resolve) => { initialReady = resolve; });
    const recent = new Map();
    const authenticatedFileResponses = new WeakSet();
    const protectedTracks = new Set();
    const siteStreams = new Map();
    const failed = new Set();
    const bridge = new Map();
    const pendingAudio = new Map();
    const objectUrls = new Map();
    let stream = 0;
    let audioBytes = 0;

    function requestAsset(kind, id, timeout, signal) {
        if (signal?.aborted) return Promise.resolve(null);
        const key = ++stream;
        return new Promise((resolve) => {
            const cancel = () => {
                if (!bridge.has(key)) return;
                bridge.delete(key);
                window.postMessage({ source: 'fkc-page', type: 'cancel', stream: key }, location.origin);
                finish(null);
            };
            const timer = setTimeout(cancel, timeout);
            function finish(bytes) {
                clearTimeout(timer);
                signal?.removeEventListener('abort', cancel);
                resolve(bytes);
            }
            signal?.addEventListener('abort', cancel, { once: true });
            bridge.set(key, finish);
            window.postMessage({ source: 'fkc-page', type: 'asset', kind, id, stream: key, timeout }, location.origin);
        });
    }

    function evictAudio() {
        const [key, entry] = objectUrls.entries().next().value;
        URL.revokeObjectURL(entry.url);
        audioBytes -= entry.size;
        objectUrls.delete(key);
        recent.delete(entry.url);
    }

    function audioType(view) {
        const ascii = (at, text) => [...text].every((c, i) => view[at + i] === c.charCodeAt(0));
        if (ascii(0, 'ID3') || (view[0] === 0xff && (view[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
        if (ascii(0, 'fLaC')) return 'audio/flac';
        if (ascii(0, 'OggS')) return 'audio/ogg';
        if (ascii(4, 'ftyp')) return 'audio/mp4';
        if (ascii(0, 'RIFF') && ascii(8, 'WAVE')) return 'audio/wav';
        return null;
    }

    function playbackUrl(id, original, currentRevision, signal) {
        if (signal?.aborted) return null;
        if (signal) {
            // Отменяем фоновые загрузки другого трека при явном выборе песни.
            for (const [key, request] of pendingAudio) {
                if (key === original || request.users.size) continue;
                pendingAudio.delete(key);
                request.controller.abort();
            }
        }
        if (objectUrls.has(original)) {
            const entry = objectUrls.get(original);
            objectUrls.delete(original);
            objectUrls.set(original, entry);
            return entry.url;
        }
        if (!pendingAudio.has(original)) {
            if (pendingAudio.size >= 3) return null;
            const entry = { original, controller: new AbortController(), users: new Set() };
            entry.promise = requestAsset('audio', id, downloadTimeout, entry.controller.signal).then((bytes) => {
                if (entry.controller.signal.aborted || !readyToPatch() || currentRevision !== revision || !bytes?.byteLength) return null;
                // Формат — по сигнатуре: в базе не только MP3, но и FLAC, OGG и AAC в MP4.
                // Текст и страницы ошибок, пришедшие со статусом 200, отбрасываются.
                const type = audioType(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 12)));
                if (!type) return null;
                const url = URL.createObjectURL(new Blob([bytes], { type }));
                while (objectUrls.size && (audioBytes + bytes.byteLength > 96 * 1024 * 1024 || objectUrls.size >= 6)) evictAudio();
                objectUrls.set(original, { url, size: bytes.byteLength });
                audioBytes += bytes.byteLength;
                return url;
            }).finally(() => {
                if (pendingAudio.get(original) === entry) pendingAudio.delete(original);
            });
            pendingAudio.set(original, entry);
        }
        const entry = pendingAudio.get(original);
        if (signal) {
            const release = () => {
                entry.users.delete(signal);
                if (!entry.users.size && pendingAudio.get(original) === entry) {
                    pendingAudio.delete(original);
                    entry.controller.abort();
                }
            };
            entry.users.add(signal);
            signal.addEventListener('abort', release, { once: true });
            return entry.promise.finally(() => signal.removeEventListener('abort', release));
        }
        return entry.promise;
    }

    // Окружение для фрагментов оригинального renderer: вместо глобальных переменных главного окна.
    const fkc = {
        __fkcGhost: new Set(),
        __fkcCovers: {},
        __fkcApiHeaders: null,
        __fkCensorEnabled: true,
        get __fkCensorMeta() { return database?.meta; },
        get __fkCensorReplacements() { return database?.replacements; },
    };
    const API_PREFIX = 'https://api.music.yandex.ru/';
    const localTracks = {};
    const getMeta = () => database?.meta ?? EMPTY_META;
    const albumMeta = (id) => getMeta().albums[id];
    const getReplacementUrl = (id) => asset(database?.replacements[id]?.url, 'audio');
    const codecFor = () => 'mp3';
    // Свои запросы идут той же cookie-сессией и с теми же служебными заголовками, что у клиента.
    // Ответ разбирается через перехваченный Response.json, поэтому проходит ту же подмену.
    function apiFetch(path, init) {
        const headers = { 'x-yandex-music-client': 'YandexMusicWebNext/1.0.0', ...fkc.__fkcApiHeaders, ...init?.headers };
        return nativeFetch.call(window, API_PREFIX + path, { ...init, headers, credentials: 'include' });
    }

    /* UPSTREAM RENDERER */

    /* FOLLOW PLAYER */

    const notify = (type) => window.postMessage({ source: 'fkc-page', type }, location.origin);

    async function processApi(url, data) {
        const [root, id, sub, tail] = url.pathname.split('/').filter(Boolean);
        if (root === 'albums') {
            const body = resultOf(data);
            // альбомы-заглушки «not-found» оживляем до остального: у них нет даже названия
            if (isNum(id) && body && typeof body === 'object' && !Array.isArray(body) && body.error && body.id == null) body.id = Number(id);
            for (const a of Array.isArray(body) ? body : [body]) {
                if (a && typeof a === 'object' && a.id != null && a.error && albumMeta(idOf(a))) applyAlbum(a);
            }
            if (isNum(id) && sub === 'with-tracks') {
                const hint = url.searchParams.get('richTracks');
                await applyAlbumVolumes(id, body, hint === 'true' ? true : hint === 'false' ? false : null);
            }
            if (isNum(id)) {
                walk(data, 0);
                await fillArtistCovers(body);
                return;
            }
        } else if (root === 'search') {
            await mergeSearch(url.href, data);
        } else if (root === 'artists' && isNum(id)) {
            if (sub === 'tracks') await insertArtistTracks(id, data);
            else if (sub === 'track-ids') insertArtistTrackIds(id, data);
            else if (sub === 'direct-albums' || sub === 'safe-direct-albums') await insertArtistAlbums(id, data, url.href);
            else if (sub === 'blocks' && tail === 'artist-albums') await artistAlbumBlock(id, data);
            else if (sub === 'skeletons') { ensureTracksBlock(id, data); ensureAlbumsBlock(id, data); }
        }
        walk(data, 0);
    }

    const isGhost = (id) => isNum(id) && Boolean(getReplacementUrl(id)) && (isCustomId(id) || fkc.__fkcGhost.has(id));

    function apiUrl(value) {
        try {
            const url = new URL(value, location.href);
            if (apiOrigins.has(url.origin)) return url;
        } catch {}
        return null;
    }

    function asset(value, type) {
        try {
            const url = new URL(value.includes('://') ? value : 'https://' + value);
            const path = type === 'lyrics'
                ? /^\/fcensor-data\/FkCensorData\/(?:refs\/heads\/main|main|[0-9a-f]{40})\/lyrics\/[^/]+$/
                : /^\/fcensor-data\/FkCensorData(?:_\d+)?\/(?:refs\/heads\/main|main|[0-9a-f]{40})\/tracks\/[^/]+$/;
            if (url.origin === 'https://raw.githubusercontent.com' && !url.username && !url.password && path.test(url.pathname)) {
                return url.href;
            }
        } catch {}
        return null;
    }

    function readyToPatch() {
        return enabled && database;
    }

    window.addEventListener('message', (event) => {
        if (event.source !== window || event.origin !== location.origin || event.data?.source !== source) return;
        const state = event.data;
        if (state.type === 'asset' && bridge.has(state.stream)) {
            const accept = bridge.get(state.stream);
            bridge.delete(state.stream);
            accept(state.bytes instanceof ArrayBuffer ? state.bytes : null);
            return;
        }
        if (state.type !== 'state' || typeof state.enabled !== 'boolean') return;
        if (state.revision !== null && !/^[a-f0-9]{64}$/.test(state.revision)) return;
        if (state.data && (!state.data.replacements || !state.data.meta?.tracks)) return;
        enabled = state.enabled;
        followEnabled = state.followAudio === true;
        if (Number.isFinite(state.downloadTimeout)) downloadTimeout = state.downloadTimeout * 1000;
        if (!enabled || !followEnabled || state.revision !== revision) follower.stop();
        if (!enabled || state.revision !== revision) {
            closeSeparatePlayer();
            clearAlbumPage();
            clearCovers();
            for (const entry of pendingAudio.values()) entry.controller.abort();
            pendingAudio.clear();
        }
        if (state.revision !== revision) {
            revision = state.revision;
            database = state.data ?? null;
            while (objectUrls.size) evictAudio();
            recent.clear();
            failed.clear();
            lyrics.clear();
            for (const url of lyricUrls.values()) URL.revokeObjectURL(url);
            lyricUrls.clear();
            lastReplacement = undefined;
            protectedTracks.clear();
            siteStreams.clear();
            fkc.__fkcGhost.clear();
            searchIndex = searchIndexFor = null;
        }
        initialReady();
        schedulePresentation();
    });
    notify('ready');

    const filePath = /^\/(?:get-file-info|resources\/v2\/file-info)(\/batch)?$/;
    const streamPlayerParams = ['container', 'codec', 'vsid', 'source_index'];
    function streamKey(value) {
        if (typeof value !== 'string' || !value.startsWith('https://')) return;
        try {
            const url = new URL(value);
            url.hash = '';
            // Sonata добавляет эти параметры к URL из file-info при запуске.
            for (const param of streamPlayerParams) url.searchParams.delete(param);
            return url.href;
        } catch { return undefined; }
    }

    function rememberSiteStreams(id, urls) {
        for (const url of urls) {
            const key = streamKey(url);
            if (!key) continue;
            const previous = siteStreams.get(key);
            siteStreams.delete(key);
            // Один URL для нескольких треков не позволяет определить трек.
            siteStreams.set(key, previous === undefined || previous === id ? id : null);
            if (siteStreams.size > 256) siteStreams.delete(siteStreams.keys().next().value);
        }
    }

    async function replaceFileInfo(info, requestedIds, authenticated) {
        const id = String(info?.trackId);
        if (!isNum(id) || !requestedIds.has(id)) return info;
        if (info.error || info.preview || info.isPreview || info.quality === 'preview'
            || !Array.isArray(info.urls) || !info.urls.some((url) => typeof url === 'string' && url.startsWith('https://'))) return info;
        if (authenticated && (info.key || info.transport === 'encraw' || info.transport === 'raw')) {
            rememberSiteStreams(id, info.urls);
            schedulePresentation(false);
        }
        const original = asset(database.replacements[id]?.url, 'audio');
        if (info.key || info.transport === 'encraw') {
            if (original && authenticated) {
                if (protectedTracks.size >= 100) protectedTracks.delete(protectedTracks.values().next().value);
                protectedTracks.add(id);
                schedulePresentation();
            }
            return info;
        }
        // Гостевой ответ только отмечается, подмена потока требует штатного авторизованного запроса.
        if (!authenticated || info.transport !== 'raw') return info;
        if (!original || failed.has(original)) return info;
        if (protectedTracks.delete(id)) schedulePresentation();
        const currentRevision = revision;
        const url = await playbackUrl(id, original, currentRevision);
        if (!url || !readyToPatch() || currentRevision !== revision) return info;
        const record = recent.get(url);
        recent.delete(url);
        recent.set(url, { id: record && record.id !== id ? null : id, original });
        if (recent.size > 100) recent.delete(recent.keys().next().value);
        return makeDownloadInfo(info, id, url);
    }

    let audioPrefetch;
    function prefetchProtectedAudio(ids, items) {
        const media = siteMedia?.deref();
        if (!followEnabled || !media || media.paused || media.ended || audioPrefetch || !Array.isArray(items)) return;
        const activeId = siteStreams.get(streamKey(media.currentSrc)) ?? barTrackId();
        if (!activeId) return;
        const nextId = [...ids].find((id) => isNum(id) && id !== activeId);
        const info = items.find((item) => String(item?.trackId) === nextId);
        if (!info || (!info.key && info.transport !== 'encraw')
            || info.preview || info.isPreview || info.quality === 'preview' || info.error
            || !Array.isArray(info.urls)
            || !info.urls.some((url) => siteStreams.get(streamKey(url)) === nextId)) return;
        const original = asset(database.replacements[nextId]?.url, 'audio');
        if (!original || failed.has(original) || objectUrls.has(original) || pendingAudio.has(original)) return;

        // Пакетный запрос идёт в порядке предзагрузки Яндекса. Версия из базы
        // остаётся в кэше и включается только после фактического запуска трека.
        const pending = playbackUrl(nextId, original, revision);
        if (!pending) return;
        audioPrefetch = pending;
        void pending.catch(() => {}).finally(() => { if (audioPrefetch === pending) audioPrefetch = undefined; });
    }

    async function replaceBatch(items, ids, authenticated) {
        const updated = await Promise.all(items.map((info) => replaceFileInfo(info, ids, authenticated)));
        if (authenticated) prefetchProtectedAudio(ids, updated);
        return updated;
    }

    async function audioResult(data, url, batch, authenticated) {
        const ids = new Set(url.searchParams.get(batch ? 'trackIds' : 'trackId')?.split(',') ?? []);
        if (!ids.size || !data || data.error || url.searchParams.get('fromPromoLanding') === 'true' || url.searchParams.get('quality') === 'preview') return data;
        // get-file-info использует downloadInfo(s), resources/v2/file-info возвращает DTO напрямую.
        const body = resultOf(data);
        for (const key of batch ? ['downloadInfos', 'fileInfos'] : ['downloadInfo', 'fileInfo']) {
            if (body && Object.hasOwn(body, key)) {
                const current = body[key];
                body[key] = batch && Array.isArray(current) ? await replaceBatch(current, ids, authenticated)
                    : await replaceFileInfo(current, ids, authenticated);
                return data;
            }
        }
        const updated = batch && Array.isArray(body) ? await replaceBatch(body, ids, authenticated)
            : await replaceFileInfo(body, ids, authenticated);
        if (body === data) return updated;
        data.result = updated;
        return data;
    }

    const catalogRoots = new Set(['albums', 'tracks', 'artists', 'search', 'playlist', 'users', 'landing-blocks', 'collection', 'rotor', 'wheel', 'queues']);
    Response.prototype.json = async function (...args) {
        const data = await nativeJson.apply(this, args);
        const url = this.ok && apiUrl(this.url);
        if (!url) return data;
        const file = filePath.exec(url.pathname);
        const [, root, id, sub] = url.pathname.split('/');
        // Служебные и пользовательские данные вне каталога проходят штатно.
        const catalog = catalogRoots.has(root) && !['lyrics', 'download-info'].includes(sub)
            && (root !== 'users' || sub === 'playlists');
        if (!file && !catalog) return data;
        if (revision === undefined) await Promise.race([ready, new Promise((resolve) => setTimeout(resolve, 200))]);
        if (!readyToPatch() || data?.error) return data;
        if (file) {
            try {
                return await audioResult(data, url, Boolean(file[1]), authenticatedFileResponses.has(this));
            } catch { return data; }
        }
        const updated = structuredClone(data);
        try {
            // Медленное восстановление не задерживает страницу: через 8 с возвращается ответ сайта.
            const done = await Promise.race([processApi(url, updated).then(() => true),
                new Promise((resolve) => setTimeout(resolve, 8000, false))]);
            if (done) { schedulePresentation(); return updated; }
        } catch {
            // Схема ответа сайта может измениться.
        }
        return data;
    };

    const nativeClone = Response.prototype.clone;
    Response.prototype.clone = function (...args) {
        const response = nativeClone.apply(this, args);
        if (authenticatedFileResponses.has(this)) authenticatedFileResponses.add(response);
        return response;
    };

    const lyrics = new Map();
    const lyricUrls = new Map();
    const clientHeaders = ['x-yandex-music-client', 'x-yandex-music-multi-auth-user-id', 'accept-language'];
    window.fetch = async function (input, init) {
        // Запоминаем только служебные заголовки клиента: они нужны для запроса удалённых объектов.
        try {
            if (apiUrl(input instanceof Request ? input.url : input)) {
                const sent = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
                const kept = clientHeaders.filter((name) => sent.has(name)).map((name) => [name, sent.get(name)]);
                if (kept.length) fkc.__fkcApiHeaders = { ...fkc.__fkcApiHeaders, ...Object.fromEntries(kept) };
            }
        } catch {}
        const response = await nativeFetch.call(this, input, init);
        const url = apiUrl(response.url || (input instanceof Request ? input.url : input));
        const lyricsRoute = url && /^\/tracks\/(\d+)\/lyrics$/.exec(url.pathname);
        // У артиста, всё удалившего, Яндекс отвечает на блок альбомов 404: отдаём пустой список, его дополнит база.
        const albumsRoute = response.status === 404 && url && /^\/artists\/(\d+)\/(blocks\/artist-albums|direct-albums|safe-direct-albums)$/.exec(url.pathname);
        if (albumsRoute && readyToPatch() && insertionsFor(albumsRoute[1], 'albums').length) {
            const sent = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
            const empty = albumsRoute[2].startsWith('blocks') ? { items: [] } : { albums: [], pager: { page: 0, perPage: 100, total: 0 } };
            const body = sent.has('x-yandex-music-without-invocation-info') ? empty : { invocationInfo: {}, result: empty };
            const substitute = new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
            Object.defineProperty(substitute, 'url', { value: url.href });
            const nativeCopy = substitute.clone.bind(substitute);
            substitute.clone = () => Object.defineProperty(nativeCopy(), 'url', { value: url.href });
            return substitute;
        }
        if (!response.ok && !(lyricsRoute && readyToPatch() && lyricsOf(lyricsRoute[1]))) return response;
        if (url && filePath.test(url.pathname)) {
            // Проверяем только наличие заголовка в штатном запросе. Значение токена не читается.
            try {
                const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
                // Веб-клиент авторизуется cookie и передаёт номер пользователя мультиавторизации, а не Authorization.
                if (headers.has('authorization') || headers.has('x-yandex-music-multi-auth-user-id')) authenticatedFileResponses.add(response);
            } catch {}
            return response;
        }
        if (!readyToPatch()) return response;
        const match = lyricsRoute;
        if (!match) return response;
        const contextRevision = revision;
        const entry = lyricsOf(match[1]);
        const originalUrl = entry && asset(entry.url, 'lyrics');
        if (!originalUrl) return response;
        try {
            let original = response.ok ? await nativeJson.call(response.clone()) : null;
            if (!original || original.error || !resultOf(original)?.downloadUrl) {
                const sent = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
                const empty = { externalLyricId: '', writers: [], major: { id: 0, name: 'F_ckCensor', prettyName: 'F_ckCensor' } };
                original = sent.has('x-yandex-music-without-invocation-info') ? empty : { invocationInfo: {}, result: empty };
            }
            if (!lyrics.has(originalUrl)) {
                const pending = requestAsset('lyrics', match[1], 2300).then((bytes) => {
                    if (!bytes || bytes.byteLength > 131072) throw new Error('Lyrics unavailable');
                    return new TextDecoder().decode(bytes);
                });
                pending.catch(() => lyrics.delete(originalUrl));
                if (lyrics.size >= 32) lyrics.delete(lyrics.keys().next().value);
                lyrics.set(originalUrl, pending);
            }
            const text = await lyrics.get(originalUrl);
            if (!enabled || revision !== contextRevision || text.length > 131072) return response;
            const synchronized = url.searchParams.get('format') === 'LRC';
            const key = originalUrl + '|' + synchronized;
            if (!lyricUrls.has(key)) {
                if (lyricUrls.size >= 32) {
                    const oldest = lyricUrls.keys().next().value;
                    URL.revokeObjectURL(lyricUrls.get(oldest));
                    lyricUrls.delete(oldest);
                }
                const body = synchronized || !entry.sync ? text : lrcToText(text);
                lyricUrls.set(key, URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' })));
            }
            const dto = resultOf(original);
            dto.downloadUrl = lyricUrls.get(key);
            dto.lyricId = 0;
            const headers = new Headers(response.headers);
            headers.delete('content-length');
            headers.delete('content-encoding');
            headers.set('content-type', 'application/json');
            return new Response(JSON.stringify(original), { status: 200, headers });
        } catch {
            return response;
        }
    };

    const lastSources = new WeakMap();
    const observed = new WeakSet();
    let lastReplacement;

    function findMedia(sourceUrl) {
        for (const [url, record] of recent) if (sameAudio(sourceUrl, url)) return { url, record };
        return null;
    }

    const nativePlay = HTMLMediaElement.prototype.play;
    const mutedProperty = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted');
    const nativeMuted = (media) => mutedProperty.get.call(media);
    // В v4.1787 ссылка панели плеера не имеет data-test-id: берём первую ссылку на трек внутри панели.
    const barLink = () => document.querySelector(['[data-test-id="VIBE_PLAYERBAR"]', '[class*="CommonLayout_playerBar__"]',
        '[class*="PlayerBarDesktop"]', '[class*="PlayerBarMobile"]'].map((bar) => bar + ':not([data-fkc-bar]) a[href*="/track/"]').join(', '));
    const wavePlayerSelector = '[data-test-id="VIBE_PLAYERBAR"], [class*="VibePlayerBar_root__"]';
    const waveTitleSelector = '[data-test-id="VIBE_PLAYERBAR_TRACK_NAME"], [class*="VibePlayerbarTimecodeContent_trackName__"]';
    // У «Перейти к треку» может не быть href. В таком меню React передаёт
    // trackId компоненту navigate-to-track. Изолированному скрипту нужен только ID.
    document.addEventListener('fkc-wave-menu-id', ({ target }) => {
        if (!readyToPatch() || !(target instanceof HTMLElement)) return;
        const menu = target.closest('[data-test-id="VIBE_CONTEXT_MENU"], [role="menu"]');
        if (!menu) return;
        for (let node = target.parentElement; node && menu.contains(node); node = node.parentElement) {
            const key = Object.keys(node).find((name) => name.startsWith('__reactProps$'));
            const children = key && node[key]?.children;
            if (!Array.isArray(children)) continue;
            const action = children.flat(3).find((child) => child?.key === 'navigate-to-track');
            const id = String(action?.props?.trackId);
            if (!isNum(id)) continue;
            target.dataset.fkcMenuTrack = id;
            return;
        }
    }, true);

    const barTrackId = () => { const link = barLink(); return link && routeIds(link.href).track; };
    const follower = createPlaybackFollower({
        nativePlay,
        // Во время перехода между страницами панель может ненадолго пропасть: это не смена трека.
        barTrack: barTrackId,
        track: (media) => {
            if (siteMedia?.deref() !== media || /^data:/.test(media.currentSrc) || media.duration <= 1 || !followEnabled || !readyToPatch() || findMedia(media.currentSrc)) return null;
            // В «Моей волне» панель может ещё показывать предыдущую песню.
            // Точный URL потока из file-info связывает источник элемента с треком.
            const streamId = siteStreams.get(streamKey(media.currentSrc));
            if (streamId === null) return null;
            const link = streamId ? null : barLink();
            const id = streamId ?? (link && routeIds(link.href).track);
            const url = isNum(id) && asset(database.replacements[id]?.url, 'audio');
            if (!url || failed.has(url)) return null;
            if (streamId) return { id, url, fromStream: true };
            // У MediaSource URL непрозрачный. Для версий разной длины дополнительно
            // требуем успешный file-info этого трека и совпадение названия в Media Session.
            const title = normText(navigator.mediaSession?.metadata?.title);
            const linkText = normText(Array.from(link.childNodes).filter((node) => !node.matches?.('[data-fkc-web-badge]'))
                .map((node) => node.textContent).join(' '));
            const names = [linkText, normText(getMeta().tracks[id]?.title)].filter(Boolean);
            if (title && !names.some((name) => name === title || name.includes(title) || title.includes(name))) return null;
            const confirmedBlob = Boolean(title && protectedTracks.has(id)
                && media.currentSrc.startsWith('blob:' + location.origin + '/'));
            return { id, url, confirmedBlob };
        },
        load: ({ id, url, controller }) => playbackUrl(id, url, revision, controller.signal),
        onPlaying: () => {
            notify('replacement');
            schedulePresentation(false);
        },
        onStopped: () => schedulePresentation(false),
    });
    let siteMedia;
    function streamTrackId(media) {
        const src = media?.currentSrc;
        return src && (siteStreams.get(streamKey(src)) ?? findMedia(src)?.record.id);
    }

    function handleSitePlaying(media, recheck = false) {
        const previous = siteMedia?.deref();
        const src = media.currentSrc || media.src;
        if (recheck && (media === previous || !streamTrackId(media))) return;
        if (!src || media.paused || media.ended || /^data:/.test(src) || !(media.duration > 1)) return;

        if (previous !== media) {
            if (media.muted || (previous && !previous.ended
                && (!previous.paused || (follower.following(previous) && !streamTrackId(media))))) return;
            if (previous && follower.following(previous)) follower.stop();
            siteMedia = new WeakRef(media);
        }
        if (!media.muted) closeSeparatePlayer();

        if (followEnabled) void follower.follow(media);
        if (!readyToPatch()) return;
        if (lastSources.get(media) !== src) {
            lastSources.set(media, src);
            lastReplacement = findMedia(src)?.record.id;
            if (lastReplacement) notify('replacement');
            schedulePresentation(false);
        }
    }

    HTMLMediaElement.prototype.play = function (...args) {
        if (this === separatePlayer?.audio || follower.owns(this)) return nativePlay.apply(this, args);
        if (!observed.has(this) && this instanceof HTMLAudioElement) {
            if (this.controls && !this.closest('[class*="CommonLayout_playerBar"], [data-test-id="VIBE_PLAYERBAR"]')) {
                return nativePlay.apply(this, args);
            }
            observed.add(this);
            follower.observe(this);
            this.addEventListener('ended', () => {
                lastSources.delete(this);
                if (siteMedia?.deref() === this) schedulePresentation(false);
            });
            this.addEventListener('emptied', () => {
                if (siteMedia?.deref() === this) schedulePresentation(false);
            });
            this.addEventListener('playing', () => handleSitePlaying(this));
            // При штатном сведении «Волны» второй элемент уже играет, когда первый останавливается.
            this.addEventListener('timeupdate', () => {
                if (siteMedia?.deref() !== this && !this.paused && !this.ended) handleSitePlaying(this, true);
            });
            this.addEventListener('error', () => {
                const hit = findMedia(this.currentSrc || this.src || '');
                if (hit) {
                    if (failed.size >= 100) failed.delete(failed.values().next().value);
                    failed.add(hit.record.original);
                }
            });
        }
        return nativePlay.apply(this, args);
    };

    /* GHOST PLAYER */

    /* ALBUM PAGE */

    function playAction(id, name, compact = false) {
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('data-fkc-play', id);
        button.textContent = compact ? name : 'Слушать версию из базы';
        button.addEventListener('click', (event) => {
            if (event.isTrusted) void playSeparate(id, name);
        });
        return button;
    }

    let trackAction;
    function presentTrackAction(id, anchor, name) {
        const available = anchor && readyToPatch() && asset(database.replacements[id]?.url, 'audio');
        const floating = anchor?.tagName !== 'H1';
        const mounted = floating ? trackAction?.parentElement === document.body : trackAction?.isConnected && trackAction.parentElement === anchor?.parentElement;
        if (available && mounted && trackAction.dataset.fkcPlay === id) return;
        trackAction?.remove();
        trackAction = undefined;
        if (!available) return;
        trackAction = playAction(id, name);
        if (floating) {
            trackAction.setAttribute('data-fkc-floating', '');
            document.body.append(trackAction);
        } else {
            anchor.after(trackAction);
        }
    }

    // SSR / React Server Components не используют Response.json в браузере.
    // Обновляем только существующий текст, привязанный к штатной ссылке или открытому маршруту.
    const originals = new WeakMap();
    let presentationTimer;
    let observer;
    function title(node, name) {
        if (!node || node.nodeType !== Node.TEXT_NODE) return;
        const keep = originals.get(node);
        const before = keep && keep.after === node.data ? keep.before : node.data;
        const after = name || before;
        if (name) originals.set(node, { before, after });
        else originals.delete(node);
        if (after !== node.data) node.data = after;
    }

    function routeIds(href) {
        const url = new URL(href, location.href);
        if (url.origin !== location.origin) return {};
        const [, root, id] = url.pathname.split('/');
        return {
            track: url.searchParams.get('trackId') ?? /\/track\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1],
            album: url.searchParams.get('albumId') ?? (root === 'album' && isNum(id) ? id : undefined),
            artist: url.searchParams.get('artistId') ?? (root === 'artist' && isNum(id) ? id : undefined),
        };
    }

    function badge(parent, show, beside) {
        if (!parent) return;
        const current = parent.querySelector(beside ? ':scope > [data-fkc-wave-badge]'
            : ':scope > [data-fkc-web-badge]:not([data-fkc-wave-badge])');
        if (!show) { current?.remove(); return; }
        const label = 'Есть запись в базе F_ckCensor';
        const icon = current ?? document.createElementNS(SVG_NS, 'svg');
        if (!current) {
            icon.setAttribute('data-fkc-web-badge', '');
            icon.setAttribute('role', 'img');
            icon.append(document.createElementNS(SVG_NS, 'title'));
            icon.setAttribute('width', '14');
            icon.setAttribute('height', '14');
            icon.setAttribute('viewBox', '0 0 16 16');
            icon.style.cssText = 'margin-inline-start:5px;flex:none;vertical-align:middle';
            const path = document.createElementNS(SVG_NS, 'path');
            path.setAttribute('d', 'M8 1v14M2 4.5l12 7M14 4.5l-12 7');
            path.setAttribute('stroke', 'currentColor');
            path.setAttribute('stroke-width', '1.6');
            icon.append(path);
            if (beside) icon.setAttribute('data-fkc-wave-badge', '');
            else parent.append(icon);
        }
        if (beside && beside.nextElementSibling !== icon) beside.after(icon);
        if (icon.getAttribute('aria-label') !== label) {
            icon.setAttribute('aria-label', label);
            icon.firstElementChild.textContent = label;
        }
        return icon;
    }

    function presentWaveBadge() {
        const media = siteMedia?.deref();
        const id = readyToPatch() && media && !media.ended
            && (follower.playingTrack(media) ?? streamTrackId(media));
        // Изолированный скрипт меню видит разметку, а не аудиоплеер из основного мира.
        for (const player of document.querySelectorAll(wavePlayerSelector)) {
            if (isNum(id)) {
                if (player.dataset.fkcWaveTrack !== id) player.dataset.fkcWaveTrack = id;
            } else {
                player.removeAttribute('data-fkc-wave-track');
            }
        }
        const show = isNum(id) && Boolean(database.replacements[id]);
        const badges = new Set();
        if (show) for (const title of document.querySelectorAll(waveTitleSelector)) {
            // Отдельный элемент рядом с названием остаётся за пределами маски бегущей строки.
            const icon = badge(title.parentElement, true, title);
            if (icon) badges.add(icon);
        }
        for (const icon of document.querySelectorAll('[data-fkc-wave-badge]')) {
            if (!badges.has(icon)) icon.remove();
        }
    }

    // CSP сайта не пропускает картинки GitHub: обложки из базы загружаются тем же мостом и подставляются как blob.
    const coverBlobs = new Map();
    function coverKey(url) {
        const match = /raw\.githubusercontent\.com\/fcensor-data\/FkCensorData\/[^\s"')]*\/covers\/(\d+)\.(?:png|jpe?g)/i.exec(url);
        return match?.[1];
    }
    let coverBytes = 0;
    let coverCount = 0;
    let coverController = new AbortController();
    function clearCovers() {
        coverController.abort();
        coverController = new AbortController();
        for (const entry of coverBlobs.values()) if (entry.url) URL.revokeObjectURL(entry.url);
        coverBlobs.clear();
        coverBytes = coverCount = 0;
        for (const img of document.querySelectorAll('img[data-fkc-original-cover]')) {
            if (img.src === img.dataset.fkcBlob) {
                img.src = img.dataset.fkcOriginalCover;
                if (img.dataset.fkcSrcset) img.srcset = img.dataset.fkcSrcset;
            }
            delete img.dataset.fkcOriginalCover;
            delete img.dataset.fkcBlob;
            delete img.dataset.fkcSrcset;
        }
        for (const box of document.querySelectorAll('[data-fkc-cover-box]')) {
            box.querySelector(':scope > [data-fkc-cover]')?.remove();
            box.removeAttribute('data-fkc-cover-box');
        }
    }

    function cachedCover(id) {
        const cached = coverBlobs.get(id);
        if (cached) {
            coverBlobs.delete(id);
            coverBlobs.set(id, cached);
            return cached.promise;
        }
        const entry = {};
        entry.promise = loadCover(id, entry).then((url) => {
            if (!url && coverBlobs.get(id) === entry) coverBlobs.delete(id);
            return url;
        });
        coverBlobs.set(id, entry);
        return entry.promise;
    }
    async function loadCover(id, entry) {
        const owner = Object.entries(getMeta().albums).find(([, album]) => coverKey(album.coverUri ?? '') === id)?.[0];
        const bytes = owner && await requestAsset('cover', owner, 4000, coverController.signal);
        if (!bytes || bytes.byteLength > 2 * 1024 * 1024 || coverBlobs.get(id) !== entry) return null;
        const view = new Uint8Array(bytes);
        const mime = view[0] === 255 && view[1] === 216 ? 'image/jpeg' : view[0] === 137 && view[1] === 80 ? 'image/png' : null;
        if (!mime) return null;
        for (const [key, old] of coverBlobs) {
            if (coverBytes + bytes.byteLength <= 32 * 1024 * 1024 && coverCount < 100) break;
            if (!old.url) continue;
            URL.revokeObjectURL(old.url);
            coverCount--;
            coverBytes -= old.size;
            coverBlobs.delete(key);
        }
        entry.size = bytes.byteLength;
        coverCount++;
        coverBytes += entry.size;
        entry.url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        return entry.url;
    }
    function presentCovers(scope) {
        for (const image of scope.querySelectorAll('img[src*="raw.githubusercontent.com/fcensor-data/"]')) {
            const id = coverKey(image.getAttribute('src'));
            if (!id) continue;
            void cachedCover(id).then((url) => {
                if (!url || !image.isConnected || coverBlobs.get(id)?.url !== url
                    || coverKey(image.getAttribute('src') ?? '') !== id) return;
                image.dataset.fkcOriginalCover = image.src;
                image.dataset.fkcBlob = url;
                image.dataset.fkcSrcset = image.srcset;
                image.removeAttribute('srcset');
                image.src = url;
            });
        }
    }

    const githubCover = (uri) => coverKey(uri ?? '');
    function blobCover(uri) {
        const id = githubCover(uri);
        if (!id) return null;
        return cachedCover(id);
    }
    // Клиент не может загрузить обложку из базы и рисует заглушку с нотой: кладём картинку поверх неё.
    function coverFor(container) {
        for (const link of container.querySelectorAll('a[href*="/album/"], a[href*="/track/"]')) {
            const { track, album } = routeIds(link.href);
            const uri = getMeta().tracks[track]?.coverUri ?? albumMeta(track && getMeta().trackAlbums[track])?.coverUri ?? albumMeta(album)?.coverUri;
            if (githubCover(uri)) return uri;
        }
        return null;
    }
    function presentCardCovers(scope) {
        for (const use of scope.querySelectorAll('use')) {
            if (!/#note/.test(use.getAttribute('href') ?? use.getAttribute('xlink:href') ?? '')) continue;
            const box = use.closest('svg')?.parentElement;
            if (!box || box.querySelector(':scope > [data-fkc-cover]') || box.closest('[data-fkc-bar]')) continue;
            let uri = null;
            let card;
            for (let node = box.parentElement, depth = 0; node && depth < 7 && !uri; node = node.parentElement, depth++) {
                // Общий контейнер списка содержит много треков: дальше строки или карточки не поднимаемся.
                if (node.querySelectorAll('a[href*="/track/"]').length > 1) break;
                uri = coverFor(node);
                if (uri) card = node;
            }
            const url = uri && blobCover(uri);
            if (!url) continue;
            const image = document.createElement('img');
            image.alt = '';
            image.setAttribute('data-fkc-cover', '');
            box.setAttribute('data-fkc-cover-box', '');
            box.append(image);
            void url.then((value) => {
                if (!image.isConnected) return;
                if (value && coverBlobs.get(githubCover(uri))?.url === value
                    && card.contains(image) && coverFor(card) === uri) {
                    image.src = value;
                } else {
                    image.remove();
                    box.removeAttribute('data-fkc-cover-box');
                }
            });
        }
    }

    // Отмечаем строку трека, который играет в плеере расширения.
    function markPlaying() {
        const id = separatePlayer?.id;
        const rows = new Set(document.querySelectorAll('[data-fkc-album-page] [class*="CommonTrack_root"][data-fkc-play]'));
        for (const link of document.querySelectorAll('[class*="CommonTrack_root"] a[href*="/track/"]')) {
            rows.add(link.closest('[class*="CommonTrack_root"]'));
        }
        for (const row of document.querySelectorAll('[data-fkc-current]')) rows.add(row);
        for (const row of rows) {
            const track = row.getAttribute('data-fkc-play') ?? routeIds(row.querySelector('a[href*="/track/"]')?.href ?? location.origin).track;
            const state = id && track === id ? (separatePlayer.audio.paused ? 'paused' : 'playing') : null;
            if (!state) row.removeAttribute('data-fkc-current');
            else if (row.getAttribute('data-fkc-current') !== state) row.setAttribute('data-fkc-current', state);
        }
    }

    // У Яндекса текста нет и кнопка выключена, а в базе он есть. Штатной кнопкой управляет React, поэтому
    // она только скрывается, а на её месте стоит активная копия, открывающая текст из базы.
    let lyricsProxy;
    function presentSiteLyrics() {
        const bar = document.querySelector('[class*="CommonLayout_playerBar"]:not([data-fkc-bar])');
        const native = bar && Array.from(bar.querySelectorAll('button:not([data-fkc-lyrics-for])'))
            .find((item) => item.querySelector('use[*|href*="syncLyrics"], use[*|href*="textLyrics"]') || /текст/i.test(item.getAttribute('aria-label') ?? ''));
        const link = barLink();
        const id = link && routeIds(link.href).track;
        const own = native && readyToPatch() && isNum(id) && lyricsOf(id) && native.disabled;
        if (!own) {
            lyricsProxy?.remove();
            lyricsProxy = undefined;
            for (const hidden of document.querySelectorAll('[data-fkc-hidden]')) hidden.removeAttribute('data-fkc-hidden');
            return;
        }
        if (lyricsProxy?.isConnected && lyricsProxy.previousElementSibling === native && lyricsProxy.dataset.fkcLyricsFor === id) return;
        lyricsProxy?.remove();
        lyricsProxy = native.cloneNode(true);
        lyricsProxy.removeAttribute('id');
        lyricsProxy.removeAttribute('data-fkc-hidden');
        lyricsProxy.removeAttribute('data-disabled');
        lyricsProxy.removeAttribute('aria-disabled');
        lyricsProxy.disabled = false;
        lyricsProxy.dataset.fkcLyricsFor = id;
        native.setAttribute('data-fkc-hidden', '');
        native.after(lyricsProxy);
    }
    window.addEventListener('click', (event) => {
        const button = event.isTrusted && event.target instanceof Element && event.target.closest('button[data-fkc-lyrics-for]');
        const media = siteMedia?.deref();
        if (!button) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (lyricsPanel) closeLyrics();
        else void openLyrics(button.dataset.fkcLyricsFor, media);
    }, true);

    // Страницу удалённого альбома сервер Яндекса отдаёт как «Ничего не нашлось»: рисуем её из базы.
    const albumTracks = (id) => (albumMeta(id)?.volumes ?? []).flat().map(idOf).filter((track) => getReplacementUrl(track));
    const trackName = (id) => getMeta().tracks[id]?.title || 'Трек №' + id;
    function duration(ms) {
        if (!(ms > 0)) return '';
        const seconds = Math.round(ms / 1000);
        return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    }
    const node = (tag, className, text) => {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text) element.textContent = text;
        return element;
    };
    let albumPage;
    function clearAlbumPage() {
        if (!albumPage) return;
        for (const hidden of albumPage.hidden) hidden.style.removeProperty('display');
        albumPage.root.remove();
        albumPage = undefined;
    }
    function presentAlbumPage() {
        const id = /^\/album\/(\d+)\/?$/.exec(location.pathname)?.[1];
        const album = readyToPatch() && id && albumMeta(id);
        const queue = album ? albumTracks(id) : [];
        if (albumPage && (albumPage.id !== id || !albumPage.root.isConnected)) clearAlbumPage();
        if (albumPage || !queue.length || !album.title) return;
        const stub = Array.from(document.querySelectorAll('h1, h2, h3, div, p, span'))
            .find((element) => !element.children.length && element.textContent.trim() === 'Ничего не нашлось');
        if (!stub) return;
        let host = stub;
        while (host.parentElement && host.parentElement !== document.body && !host.querySelector('button, a[href="/"]')) host = host.parentElement;
        // Настоящая страница альбома занимает весь main, а не центрирующий блок заглушки.
        host = stub.closest('main') ?? host;

        const artists = (album.artists ?? []).map((artist) => artist.name).filter(Boolean).join(', ');
        const year = albumDate(album) !== null ? String(new Date(albumDate(album)).getUTCFullYear()) : '';
        let root = nativeAlbumPage(album, queue, { artists, year, cover: blobCover(album.coverUri) },
            (track) => void playSeparate(track, trackName(track), queue));
        if (root) {
            root.setAttribute('data-fkc-album-page', id);
            const hidden = Array.from(host.children);
            for (const child of hidden) child.style.display = 'none';
            host.append(root);
            albumPage = { id, root, hidden };
            return;
        }
        root = node('section', 'fkc-album-page');
        root.setAttribute('data-fkc-album-page', id);
        const top = node('header');
        const cover = node('div', 'fkc-album-art');
        const image = node('img');
        image.alt = '';
        cover.append(image);
        void blobCover(album.coverUri)?.then((url) => { if (url) image.src = url; });
        const info = node('div');
        const play = node('button', '', 'Слушать');
        play.type = 'button';
        play.setAttribute('data-fkc-play', queue[0]);
        play.addEventListener('click', (event) => { if (event.isTrusted) void playSeparate(queue[0], trackName(queue[0]), queue); });
        info.append(node('span', '', 'Альбом из базы F_ckCensor'), node('h1', '', album.title),
            node('p', '', [artists, year].filter(Boolean).join(' • ')), play);
        top.append(cover, info);
        const list = node('ol');
        queue.forEach((track, index) => {
            const row = node('li');
            const button = node('button');
            button.type = 'button';
            button.setAttribute('data-fkc-play', track);
            button.append(node('span', '', String(index + 1)), node('strong', '', trackName(track)),
                node('time', '', duration(getMeta().tracks[track]?.durationMs)));
            button.addEventListener('click', (event) => { if (event.isTrusted) void playSeparate(track, trackName(track), queue); });
            row.append(button);
            list.append(row);
        });
        root.append(top, list);
        const hidden = Array.from(host.children);
        for (const child of hidden) child.style.display = 'none';
        host.append(root);
        albumPage = { id, root, hidden };
    }

    // Ссылки в копии панели и на странице удалённого альбома ведут через роутер сайта:
    // обычный переход перезагрузил бы вкладку и остановил плеер расширения.
    document.addEventListener('click', (event) => {
        if (!event.isTrusted || event.defaultPrevented || event.button !== 0
            || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
        const anchor = event.target.closest('[data-fkc-bar] a[href], [data-fkc-album-page] a[href]');
        const router = window.next?.router;
        if (!anchor || typeof router?.push !== 'function') return;
        const url = new URL(anchor.href, location.href);
        if (url.origin !== location.origin) return;
        event.preventDefault();
        event.stopPropagation();
        router.push(url.pathname + url.search);
    }, true);

    // Удалённый трек Яндекс не отдаёт: штатная кнопка в его строке открывает плеер расширения.
    const rowTrack = (target) => {
        for (let node = target; node && node !== document.body; node = node.parentElement) {
            const ids = new Set(Array.from(node.querySelectorAll?.('a[href*="/track/"]') ?? [], (a) => routeIds(a.href).track));
            if (ids.size === 1) return { id: [...ids][0], row: node };
            if (ids.size > 1) break;
        }
        return null;
    };
    const ghostIds = () => [...new Set(Array.from(document.querySelectorAll('a[href*="/track/"]'), (a) => routeIds(a.href).track))].filter(isGhost);
    document.addEventListener('click', (event) => {
        if (!event.isTrusted || !readyToPatch() || !(event.target instanceof Element)) return;
        const button = event.target.closest('button');
        if (!button || button.closest('[data-fkc-player], [data-fkc-album-page]') || button.hasAttribute('data-fkc-play')
            || !/воспроизв|слушать|пауза/i.test(button.getAttribute('aria-label') || button.textContent)) return;
        if (button.closest('[class*="PlayerBar"]')) return;
        const hit = rowTrack(button);
        let id = hit?.id;
        let queue = ghostIds();
        // Кнопка на карточке или в шапке целиком удалённого альбома: играем его по порядку.
        if (!hit) {
            const link = button.closest('[class*="AlbumCard_root"]')?.querySelector('a[href*="/album/"]');
            const album = link ? routeIds(link.href).album : /^\/album\/(\d+)\/?$/.exec(location.pathname)?.[1];
            const all = album && albumMeta(album) ? albumTracks(album) : [];
            if (all.length && all.every(isGhost)) { id = all[0]; queue = all; }
        }
        if (!isGhost(id)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        void playSeparate(id, trackName(id), queue);
    }, true);

    const dirty = new Set();
    let fullScan = true;
    const titleSelector = 'a[data-test-id="TRACK_TITLE"], a[class*="Meta_title__"], a[class*="Meta_albumLink__"]';
    const relevant = titleSelector + ', ' + wavePlayerSelector + ', ' + waveTitleSelector + ', h1, a[href*="/track/"], img[src*="raw.githubusercontent.com"], use, [class*="CommonLayout_playerBar"], [class*="CommonTrack_root"]';
    function changed(records) {
        for (const record of records) {
            const target = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
            if (!target?.isConnected || target.closest('[data-fkc-lyrics], [data-fkc-player], [data-fkc-web-badge]')) continue;
            const label = target.closest(titleSelector + ', ' + waveTitleSelector + ', h1');
            if (label) dirty.add(label.matches(titleSelector) ? label : label.parentElement);
            else if (record.type === 'attributes') {
                if (target.matches('a, use, button, img[src*="raw.githubusercontent.com"]')) dirty.add(target.parentElement);
            } else if (record.type === 'childList') {
                for (const child of record.addedNodes) {
                    if (child.nodeType === 1 && (child.matches(relevant) || child.querySelector(relevant)
                        || (!albumPage && location.pathname.startsWith('/album/') && child.textContent.includes('Ничего не нашлось')))) dirty.add(child);
                    if (child.nodeType === Node.TEXT_NODE && child.data.trim() === 'Ничего не нашлось') dirty.add(target);
                }
            }
        }
        if (dirty.size) schedulePresentation(false);
    }
    function present() {
        if (!document.body || (!database && !observer)) return;
        observer ??= new MutationObserver(changed);
        observer.disconnect();
        try {
            const roots = fullScan || dirty.size > 80 ? [document] : [...dirty].filter((node) => node?.isConnected);
            dirty.clear();
            fullScan = false;
            presentWaveBadge();
            const active = readyToPatch();
            const meta = getMeta();
            const { track: trackId, album: albumId, artist: artistId } = routeIds(location.href);
            let currentLink;
            let currentName;
            for (const root of roots) for (const link of root.matches?.(titleSelector)
                ? [root] : root.querySelectorAll(titleSelector)) {
                const { track: id } = routeIds(link.href);
                const change = active && isNum(id) && meta.tracks[id];
                const label = link.firstElementChild?.matches('span') ? link.firstElementChild : link;
                const node = Array.from(label.childNodes).find((child) => child.nodeType === Node.TEXT_NODE && child.data.trim());
                title(node, change?.title);
                badge(link, Boolean(node && (change || (active && isNum(id) && database.replacements[id]))));
                if (!currentLink && node && id && id === trackId) {
                    currentLink = link;
                    currentName = node.data;
                }
            }
            const header = document.querySelector('h1 [class*="PageHeaderTitle_title__"]');
            if (header) {
                const change = active && (trackId ? meta.tracks[trackId] : albumId ? meta.albums[albumId] : meta.artists[artistId]);
                title(header.firstChild, change?.title || change?.name);
                badge(header, Boolean(change || (active && isNum(trackId) && database.replacements[trackId])));
            }
            const name = meta.tracks[trackId]?.title || header?.firstChild?.textContent || currentName || 'Трек №' + trackId;
            if (header || currentLink || roots.includes(document)) presentTrackAction(trackId, header?.closest('h1') || currentLink, name);
            if (active) for (const root of roots) {
                const scope = root.matches?.('img, use') ? root.parentElement : root;
                presentCovers(scope);
                presentCardCovers(scope);
            }
            presentAlbumPage();
            rememberTemplate();
            if (separatePlayer) markPlaying();
            presentSiteLyrics();
            follower.refresh();
        } finally {
            if (readyToPatch()) observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href', 'disabled', 'src'] });
        }
    }

    function schedulePresentation(full = true) {
        if (full !== false) fullScan = true;
        if (presentationTimer) return;
        presentationTimer = setTimeout(() => {
            presentationTimer = undefined;
            try { present(); } catch {}
        }, 300);
    }

    document.addEventListener('DOMContentLoaded', schedulePresentation, { once: true });
    window.addEventListener('popstate', schedulePresentation);
    for (const method of ['pushState', 'replaceState']) {
        const original = history[method];
        history[method] = function (...args) {
            const result = original.apply(this, args);
            if (readyToPatch()) schedulePresentation();
            return result;
        };
    }
})();






