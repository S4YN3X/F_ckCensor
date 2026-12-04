// Extracted from S4YN3X/F_ckCensor assets/inject.js (MIT, see LICENSE).
// Concatenated inside the browser adapter closure by the build.
    const resultOf = (data) => (data && typeof data === 'object' && !Array.isArray(data) && data.result !== undefined ? data.result : data);
    const RKN_DISCLAIMER = '65256e7f0ec8594f3459e3fa';
    const EMPTY_META = { tracks: {}, albums: {}, artists: {}, insertions: {}, trackAlbums: {} };
    const isEmpty = (o) => !o || Object.keys(o).length === 0;
    const idOf = (x) => String(x && typeof x === 'object' ? x.id : x).split(':')[0];
    const isNum = (x) => typeof x === 'string' && /^[0-9]+$/.test(x);
    const withoutMeta = (o) => { const r = Object.assign({}, o); delete r.__fckCensor; return r; };

    function insertAt(list, item, index) {
        let i = typeof index === 'number' ? index : -1;
        i = i < 0 ? list.length + i + 1 : i;
        list.splice(Math.max(0, Math.min(list.length, i)), 0, item);
    }

    const isTrackDto = (o) => 'title' in o && (Array.isArray(o.albums) || 'durationMs' in o || 'trackSource' in o || 'storageDir' in o);
    const isAlbumDto = (o) => 'title' in o && ('trackCount' in o || 'volumes' in o || 'albumType' in o || 'metaType' in o);
    const isArtistDto = (o) => 'name' in o && !('title' in o) && ('various' in o || 'composer' in o || 'cover' in o || 'genres' in o || 'counts' in o);

    function albumSpoof(id) {
        const raw = albumMeta(id);
        if (!raw) return null;
        const a = withoutMeta(raw);
        // трек-лист меняем только в ответе альбома (applyAlbumVolumes), здесь — счётчики
        if (Array.isArray(a.volumes)) {
            a.trackCount = a.volumes.reduce((n, v) => n + v.length, 0);
            a.type = a.trackCount > 1 ? 'album' : 'single';
        }
        delete a.volumes;
        if (a.coverUri) {
            if (!a.ogImage) a.ogImage = a.coverUri;
            if (!a.cover) a.cover = { uri: a.coverUri };
        }
        if (a.year === undefined && a.releaseDate) a.year = new Date(a.releaseDate).getFullYear();
        else if (a.releaseDate === undefined && a.year) a.releaseDate = new Date(a.year, 0, 1, 11).toJSON();
        return isEmpty(a) ? null : a;
    }

    function applyArtist(a) {
        const s = getMeta().artists[idOf(a)];
        if (s) Object.assign(a, withoutMeta(s));
    }

    // Удалённого альбома (или альбома с таким id нет вовсе) API отдаёт заглушку { id, error: 'not-found' }.
    // Если альбом есть в списке замен, собираем его из записи: клиент покажет его как обычный
    // альбомы, которых нет в Яндекс Музыке (удалены или созданы в базе): их ищет поиск
    const goneAlbums = new Set();
    const ALBUM_DEFAULTS = {
        title: 'Без названия', type: 'album', metaType: 'music', availableForPremiumUsers: true, availableForMobile: true,
        availablePartially: false, labels: [], genre: '', artists: [], trackCount: 0, likesCount: 0, recent: false,
        veryImportant: false, bests: [], disclaimers: [], sortOrder: 'asc',
    };
    // Чего нет в записи, берём по порядку: название волны альбома (Яндекс отдаёт его и у удалённого),
    // запомненный вид альбома, пока он был доступен, исполнителей по трекам альбома
    function reviveAlbum(a) {
        const id = String(idOf(a));
        goneAlbums.add(id);
        delete a.error;
        if (a.title === undefined && a.customWave && a.customWave.title) {
            a.title = a.customWave.title;
            rememberSeenAlbum(id, Object.assign({}, seenAlbums[id], { title: a.title }));
        }
        const seen = seenAlbums[id] || {};
        // названия нет нигде: оно есть в волне ответа with-tracks — запрашиваем его один раз
        if (a.title === undefined && !seen.title && !albumAsked.has(id + '/wave') && fkc.__fkcApiHeaders) {
            albumAsked.add(id + '/wave');
            apiFetch('albums/' + id + '/with-tracks').then((r) => r.json()).catch(() => {});
        }
        for (const [k, v] of Object.entries(seen)) if (a[k] === undefined) a[k] = v;
        const fc = (albumMeta(id) || {}).__fckCensor || {};
        if ((!Array.isArray(a.artists) || !a.artists.length) && Array.isArray(fc.trackArtists)) a.artists = fc.trackArtists;
        for (const [k, v] of Object.entries(ALBUM_DEFAULTS)) if (a[k] === undefined) a[k] = Array.isArray(v) ? [] : v;
        a.available = true;
    }

    // Альбомы из ответов API (уже с подменой): по ним строим альбом трека, перенесённого
    // в другой альбом. Названия нет — запрашиваем альбом один раз, ответ попадёт сюда же.
    // Альбомы из базы ещё и запоминаем: если Яндекс удалит альбом, его название, год
    // и исполнители останутся (в записи базы их может не быть)
    const SEEN_ALBUMS = 'fkc-seen-albums';
    const seenAlbums = (() => {
        try { return JSON.parse(localStorage.getItem(SEEN_ALBUMS) || '{}') || {}; } catch (_) { return {}; }
    })();
    let seenSaveTimer = 0;
    function rememberSeenAlbum(id, keep) {
        seenAlbums[id] = keep;
        if (!albumMeta(id)) return;
        clearTimeout(seenSaveTimer);
        seenSaveTimer = setTimeout(() => {
            const out = {};
            for (const [k, v] of Object.entries(seenAlbums)) if (albumMeta(k)) out[k] = v;
            try { localStorage.setItem(SEEN_ALBUMS, JSON.stringify(out)); } catch (_) {}
        }, 1000);
    }
    const albumAsked = new Set();
    function seenAlbum(id) {
        if (!seenAlbums[id] && !albumAsked.has(id) && fkc.__fkcApiHeaders) {
            albumAsked.add(id);
            apiFetch('albums/' + id).then((r) => r.json()).catch(() => {});
        }
        return seenAlbums[id];
    }

    function applyAlbum(a) {
        const s = albumSpoof(idOf(a));
        const revived = !!(s && a.error);
        if (revived) reviveAlbum(a);
        if (s) Object.assign(a, s);
        if (!revived && a.title && !a.error && 'trackCount' in a) {
            const keep = {};
            for (const k of ['title', 'year', 'releaseDate', 'genre', 'artists', 'labels'])
                if (a[k] !== undefined) keep[k] = a[k];
            rememberSeenAlbum(String(idOf(a)), keep);
        }
        // сингл: название, обложка и исполнители берутся из подмены его единственного трека
        if (Array.isArray(a.volumes) && a.volumes.length === 1 && a.volumes[0].length === 1) {
            const ts = getMeta().tracks[idOf(a.volumes[0][0])];
            if (ts) for (const k of ['coverUri', 'title', 'artists']) if (k in ts) a[k] = ts[k];
        }
        return !!s;
    }

    // треки, прошедшие через подмену: id → { durationMs, albumId, artistId } (последние ~2000).
    // Нужны для «сейчас играет», когда плеер сам их не сообщил
    const knownTracks = new Map();
    function rememberTrack(t) {
        const id = String(idOf(t));
        const info = {
            durationMs: t.durationMs > 0 ? t.durationMs : 0,
            albumId: t.albums && t.albums[0] && t.albums[0].id != null ? String(t.albums[0].id) : '',
            artistId: t.artists && t.artists[0] && t.artists[0].id != null ? String(t.artists[0].id) : '',
        };
        if (knownTracks.has(id)) knownTracks.delete(id);
        knownTracks.set(id, info);
        if (knownTracks.size > 2000) knownTracks.delete(knownTracks.keys().next().value);
    }
    fkc.__fkcTrackInfo = (id) => knownTracks.get(String(id)) || null;
    const askedTracks = new Set();
    fkc.__fkcAskTrack = (id) => {
        id = String(id);
        if (askedTracks.has(id)) return; // данные трека отдаются и без входа
        askedTracks.add(id);
        apiFetch('tracks?track-ids=' + encodeURIComponent(id)).then((r) => r.json()).catch(() => {});
    };

    function applyTrack(t) {
        const id = idOf(t);
        // загруженный трек (свой, UGC): у него есть только coverUri, а экран «Моей волны» берёт
        // обложку из ogImage и без неё показывает заглушку
        if (t.trackSource === 'UGC' && t.coverUri && !t.ogImage) t.ogImage = t.coverUri;
        const m = getMeta();
        const raw = m.tracks[id];
        const s = raw ? withoutMeta(raw) : {};
        // Своя подмена пользователя поверх подмены из базы
        const local = fkc.__fkCensorEnabled === true ? localTracks[id] : null;
        if (local && local.title) s.title = local.title;
        if (local && local.durationMs) s.durationMs = local.durationMs;
        const unblock = !!getReplacementUrl(id);
        // У трека может не быть своей подмены, но его альбом подменён: тогда трек всё равно
        // получает обложку альбома и, если включено, исполнителей альбома
        if (!isEmpty(s) || unblock) {
            if (s.coverUri && !s.ogImage) s.ogImage = s.coverUri;
            Object.assign(t, s);
        }
        if (unblock) {
            if (t.available === false || t.error) fkc.__fkcGhost.add(String(id));
            // недоступный трек с заменой — делаем доступным, звук подставит хук file-info
            t.available = true;
            delete t.error;
        }
        (t.artists || []).forEach(applyArtist);
        // текст песни из базы: кнопка текста и синхронный текст в плеере
        const lyr = lyricsOf(id);
        if (lyr) {
            t.lyricsInfo = { hasAvailableTextLyrics: true, hasAvailableSyncLyrics: lyr.sync };
            t.lyricsAvailable = true;
        }

        // Трек из чужого альбома, вставленный базой в трек-лист другого альбома: в карточке
        // трека остаётся его настоящий альбом, и ссылка «альбом трека» ведёт туда. Ведём в тот,
        // куда его поставили
        const movedTo = m.trackAlbums[id];
        if (movedTo && Array.isArray(t.albums) && t.albums.length && !(Array.isArray(s.albums) && s.albums.length) &&
            !t.albums.some((a) => String(idOf(a)) === String(movedTo))) {
            const as = albumSpoof(movedTo) || {};
            const pos = trackPositionIn(movedTo, id);
            t.albums = [Object.assign({ title: '', available: true }, seenAlbum(String(movedTo)), as,
                { id: Number(movedTo) }, pos ? { trackPosition: pos } : {})];
        }

        if (Array.isArray(t.albums) && t.albums.length) {
            let spoofedAlbum = Array.isArray(s.albums) && s.albums.length > 0;
            for (const a of t.albums) if (applyAlbum(a)) spoofedAlbum = true;
            if (spoofedAlbum) {
                for (const a of t.albums) {
                    const uri = (a.cover && a.cover.uri) || a.coverUri || a.ogImage;
                    if (!('coverUri' in s) && !('ogImage' in s) && uri) t.coverUri = t.ogImage = uri;
                    const fc = (albumMeta(idOf(a)) || {}).__fckCensor || {};
                    if (!('artists' in s) && a.artists && fc.replaceArtistsInAlbumVolumes) t.artists = a.artists;
                }
            }
        } else {
            // у удалённых треков альбомов нет — подставляем альбом из списка, если трек в нём есть
            const albumId = m.trackAlbums[id];
            if (albumId) {
                const as = albumSpoof(albumId) || {};
                t.albums = [Object.assign({ id: Number(albumId), title: as.title || '', available: true }, as)];
                if (!t.coverUri && as.coverUri) t.coverUri = t.ogImage = as.coverUri;
            }
        }
        if ((!isEmpty(s) || unblock) && t.available && Array.isArray(t.disclaimers)) {
            t.disclaimers = t.disclaimers.filter((d) => !String(d).includes(RKN_DISCLAIMER));
        }
        // обложку, которую увидит клиент, запоминаем для истории F_ckCensor:
        // у удалённых треков публичный API обложки не отдаёт
        if (unblock && t.coverUri) fkc.__fkcCovers[id] = t.coverUri;
    }

    // Место трека в трек-листе альбома из базы: { volume, index }, с единицы, как у API
    function trackPositionIn(albumId, trackId) {
        const vols = (albumMeta(albumId) || {}).volumes;
        if (!Array.isArray(vols)) return null;
        for (let v = 0; v < vols.length; v++) {
            const i = vols[v].findIndex((x) => String(x && typeof x === 'object' ? x.id : x) === String(trackId));
            if (i >= 0) return { volume: v + 1, index: i + 1 };
        }
        return null;
    }

    function walk(v, depth) {
        if (!v || typeof v !== 'object' || depth > 14) return;
        if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
        if (v.id != null) {
            // запоминаем уже после подмены: у удалённых треков длительность и альбом — из неё
            if (isTrackDto(v)) { applyTrack(v); rememberTrack(v); }
            else if (isAlbumDto(v)) applyAlbum(v);
            else if (isArtistDto(v)) applyArtist(v);
        }
        for (const k in v) {
            const x = v[k];
            if (x && typeof x === 'object') walk(x, depth + 1);
        }
    }

    function insertionsFor(artistId, type) {
        const seen = new Set();
        return ((getMeta().insertions[artistId] || {})[type] || []).filter((x) => {
            const id = String(x.releaseId);
            if (seen.has(id)) return false;
            seen.add(id);
            return true;
        });
    }
    const CUSTOM_BASE = 600000000000000;
    const CUSTOM_LIMIT = 1000000;
    const BASE_CUSTOM_BASE = CUSTOM_BASE + CUSTOM_LIMIT;
    function isCustomId(id) {
        const n = Number(String(id).split(':')[0]);
        return n >= CUSTOM_BASE && n < BASE_CUSTOM_BASE + CUSTOM_LIMIT;
    }

    // Свой трек из базы в том же виде, что и свой трек пользователя: название, исполнители
    // и длительность — из записи трека, альбом — тот, в трек-лист которого он вставлен
    function baseCustomTrack(id) {
        if (Number(id) < BASE_CUSTOM_BASE || !getReplacementUrl(id)) return null;
        const m = getMeta();
        const t = m.tracks[id] || {};
        const albumId = m.trackAlbums[id];
        const al = (albumId && albumMeta(albumId)) || {};
        const fc = al.__fckCensor || {};
        // у удалённого альбома в записи может не быть названия — берём запомненное
        const seen = (albumId && seenAlbums[albumId]) || {};
        return {
            custom: true, title: t.title, durationMs: t.durationMs, albumId,
            albumTitle: seen.title, albumArtists: seen.artists || fc.trackArtists,
            artists: t.artists || al.artists || seen.artists || fc.trackArtists || [],
        };
    }
    function lyricsOf(id) {
        const raw = getMeta().tracks[String(id)];
        const url = raw && raw.__fckCensor && raw.__fckCensor.lyrics;
        if (typeof url !== 'string' || !url) return null;
        const full = url.includes('://') ? url : 'https://' + url;
        return { url: full, sync: full.split('?')[0].toLowerCase().endsWith('.lrc') };
    }
    function lrcToText(lrc) {
        const out = [];
        for (const raw of String(lrc).split(String.fromCharCode(10))) {
            let line = raw.trim();
            let tagged = false;
            while (line.startsWith('[') && line.includes(']')) { line = line.slice(line.indexOf(']') + 1).trim(); tagged = true; }
            if (tagged && !line && raw.includes(':') && !/[0-9]:[0-9]/.test(raw)) continue; // служебная строка
            out.push(line);
        }
        return out.join(String.fromCharCode(10)).trim();
    }
    // Объект трека в том виде, в каком его отдаёт API
    function customTrackDto(id) {
        const local = (fkc.__fkcLocalTracks || {})[String(id)];
        const rec = local && local.custom ? local : baseCustomTrack(String(id));
        if (!rec) return null;
        const al = (rec.albumId && albumMeta(rec.albumId)) || {};
        const cover = al.coverUri || rec.albumCover || '';
        const album = {
            id: Number(rec.albumId) || 0,
            title: al.title || rec.albumTitle || '',
            type: 'album',
            metaType: 'music',
            coverUri: cover,
            ogImage: cover,
            artists: al.artists || rec.albumArtists || [],
            labels: [],
            available: true,
            availableForPremiumUsers: true,
            trackPosition: { volume: 1, index: 1 },
        };
        return {
            id: Number(id),
            realId: String(id),
            title: rec.title || 'Без названия',
            available: true,
            availableForPremiumUsers: true,
            availableFullWithoutPermission: true,
            availableForOptions: [],
            disclaimers: [],
            storageDir: '',
            durationMs: rec.durationMs || 0,
            fileSize: 0,
            artists: rec.artists || [],
            albums: [album],
            coverUri: cover,
            ogImage: cover,
            lyricsAvailable: !!lyricsOf(id),
            lyricsInfo: { hasAvailableTextLyrics: !!lyricsOf(id), hasAvailableSyncLyrics: !!(lyricsOf(id) || {}).sync },
            type: 'music',
            rememberPosition: false,
            trackSharingFlag: 'COVER_ONLY',
            trackSource: 'OWN',
        };
    }
    // API Яндекс Музыки отдаёт и удалённые треки; ответ тоже пройдёт через подмену
    async function fetchTracks(ids) {
        if (!ids.length) return [];
        const r = await apiFetch('tracks?track-ids=' + ids.join(','));
        return ((await r.json()).result) || [];
    }

    async function fetchAlbums(ids) {
        if (!ids.length) return [];
        // альбомы из базы без названия ни в записи, ни в запомненном: если Яндекс их удалил,
        // название есть только в волне ответа with-tracks — берём его до запроса списка
        // один раз на альбом: если волны с названием нет, повторный запрос ничего не даст
        const untitled = ids.filter((id) => { const r = albumMeta(id); return r && !r.title && !(seenAlbums[id] && seenAlbums[id].title) && !albumAsked.has(id + '/wave'); });
        untitled.forEach((id) => albumAsked.add(id + '/wave'));
        await Promise.all(untitled.map((id) => apiFetch('albums/' + id + '/with-tracks').then((r) => r.json()).catch(() => {})));
        const r = await apiFetch('albums?album-ids=' + ids.join(','), { method: 'POST' });
        return ((await r.json()).result) || [];
    }

    // Трек-лист альбома из списка (возвращает удалённые треки в альбом)
    // richHint: что просил клиент (?richTracks=true/false); без подсказки — по содержимому ответа
    async function applyAlbumVolumes(albumId, data, richHint) {
        const raw = albumMeta(albumId);
        if (!raw || !Array.isArray(raw.volumes) || !data || typeof data !== 'object') return;
        const ids = raw.volumes.map((v) => v.map(idOf));
        const all = ids.flat();
        const rich = typeof richHint === 'boolean' ? richHint
            : (data.volumes || []).some((v) => v.some((x) => x && typeof x === 'object' && 'title' in x));
        if (rich) {
            const have = new Map();
            (data.volumes || []).flat().forEach((t) => have.set(idOf(t), t));
            const missing = all.filter((i) => !have.has(i));
            for (const t of await fetchTracks(missing)) have.set(idOf(t), t);
            if (all.some((i) => !have.has(i))) return;
            data.volumes = ids.map((v) => v.map((i) => have.get(i)));
        } else {
            data.volumes = ids.map((v) => v.map((i) => ({ id: isNum(i) ? Number(i) : i })));
        }
        data.trackCount = all.length;
        if (data.pager) data.pager = Object.assign({}, data.pager, { page: 0, perPage: Math.max(data.pager.perPage || 0, all.length), total: all.length });
    }

    // Порядок популярности треков исполнителя из базы (админка берёт его с Deezer):
    // artists[id].__fckCensor.popular — id треков, самые популярные первыми
    function popularOrder(artistId) {
        const a = getMeta().artists[artistId];
        const list = a && a.__fckCensor && a.__fckCensor.popular;
        return Array.isArray(list) ? list.map(String) : [];
    }
    // вставки треков исполнителя: сначала по популярности, остальные — как в базе
    function artistTrackInsertions(artistId) {
        const ins = insertionsFor(artistId, 'tracks');
        const order = popularOrder(artistId);
        if (!order.length) return ins;
        const rank = (x) => { const i = order.indexOf(String(x.releaseId)); return i < 0 ? order.length : i; };
        return ins.map((x, i) => ({ x, i })).sort((a, b) => rank(a.x) - rank(b.x) || a.i - b.i).map((e) => e.x);
    }

    async function insertArtistTracks(artistId, data) {
        const body = Array.isArray(data) ? data : resultOf(data);
        if (!body || typeof body !== 'object' || (body.pager && body.pager.page > 0)) return;
        // у исполнителя, чьи треки удалили, Яндекс отдаёт только pager — без списка tracks
        if (!Array.isArray(body) && !Array.isArray(body.tracks)) {
            if (!body.pager) return;
            body.tracks = [];
        }
        const list = Array.isArray(body) ? body : body.tracks;
        const ins = artistTrackInsertions(artistId).filter((x) => !list.some((t) => idOf(t) === String(x.releaseId)));
        if (!ins.length) return;
        // свои треки (созданные в базе) Яндекс не знает — берём из записи
        const real = ins.map((x) => String(x.releaseId)).filter((id) => !isCustomId(id));
        const fetched = real.length ? await fetchTracks(real) : [];
        let added = 0;
        for (const x of ins) {
            const id = String(x.releaseId);
            const t = isCustomId(id) ? customTrackDto(id) : fetched.find((f) => idOf(f) === id);
            if (t) { insertAt(list, t, x.index); added++; }
        }
        const pager = !Array.isArray(body) && body.pager;
        if (pager && typeof pager.total === 'number') {
            pager.total += added;
            // perPage 0 — клиент решит, что на странице нет ни одного трека
            if (typeof pager.perPage === 'number' && pager.perPage < list.length) pager.perPage = list.length;
        }
    }

    function insertArtistTrackIds(artistId, data) {
        const list = Array.isArray(data) ? data : data && (data.trackIds || data.ids);
        if (!Array.isArray(list)) return;
        const asNumber = typeof list[0] === 'number';
        for (const x of artistTrackInsertions(artistId)) {
            const id = String(x.releaseId);
            if (list.some((y) => String(y) === id)) continue;
            insertAt(list, asNumber && isNum(id) ? Number(id) : id, x.index);
        }
    }

    // Место альбома в профиле исполнителя: число — позиция (как в FckCensor), без числа — по дате
    // выхода, среди остальных релизов; null — не добавлять (такие в список вставок не попадают)
    const albumDate = (a) => {
        const d = a && (a.releaseDate || (a.year ? String(a.year) + '-01-01' : ''));
        const t = d ? Date.parse(d) : NaN;
        return isNaN(t) ? null : t;
    };
    // список отсортирован от новых к старым: ставим перед первым, который старше
    function insertByDate(list, item, d, dateOf) {
        let i = d == null ? -1 : list.findIndex((x) => { const xd = dateOf(x); return xd != null && xd < d; });
        if (i < 0) i = list.length;
        list.splice(i, 0, item);
    }

    // Все альбомы исполнителя приходят страницами по дате (?page=N&sort-by=year). Альбом «по дате»
    // попадает на страницу, в чей промежуток дат он входит: от конца прошлой страницы до конца этой
    const albumPages = {}; // artistId → { page, last } — дата последнего альбома прошлой страницы
    async function insertArtistAlbums(artistId, data, url) {
        const list = Array.isArray(data) ? data : data && data.albums;
        if (!Array.isArray(list)) return;
        const pager = data && !Array.isArray(data) ? data.pager : null;
        const page = pager ? pager.page || 0 : 0;
        const size = pager ? pager.perPage || list.length : list.length;
        const isLast = !pager || list.length < size || (page + 1) * size >= (pager.total || 0);
        const byYear = !url || url.includes('sort-by=year');
        const seen = albumPages[artistId];
        const prev = page === 0 ? Infinity : seen && seen.page === page - 1 ? seen.last : null;
        const dates = list.map(albumDate).filter((x) => x != null);
        const last = dates.length ? dates[dates.length - 1] : null;
        albumPages[artistId] = { page, last };

        const all = insertionsFor(artistId, 'albums').filter((x) => !list.some((a) => idOf(a) === String(x.releaseId)));
        if (!all.length) return;
        const fixed = page === 0 ? all.filter((x) => typeof x.index === 'number') : [];
        const byDate = all.filter((x) => typeof x.index !== 'number');
        const fetched = await fetchAlbums(fixed.concat(byDate).map((x) => String(x.releaseId)));
        const get = (x) => fetched.find((f) => idOf(f) === String(x.releaseId) && !f.error);
        for (const x of fixed) { const a = get(x); if (a) insertAt(list, a, x.index); }
        for (const x of byDate) {
            const a = get(x);
            if (!a) continue;
            const d = albumDate(a);
            if (!byYear) { if (page === 0) list.push(a); continue; }
            const fits = prev != null && (d == null ? isLast : d < prev && (last == null || d >= last || isLast));
            if (fits) insertByDate(list, a, d, albumDate);
        }
        // в общем числе — все вставки, чтобы клиент правильно считал страницы
        if (pager && typeof pager.total === 'number') pager.total += all.length;
    }

    // Блок «Популярные альбомы» в профиле исполнителя (/artists/{id}/blocks/artist-albums):
    // { items: [{ type: 'album_item', data: { album: { id, title, cover: { uri } }, artists, releaseDate } }] }.
    // Здесь альбомы урезанные, общий обход их не узнаёт — подменяем отдельно и добавляем свои
    function albumItemSpoof(it) {
        const al = it && it.data && it.data.album;
        if (!al || al.id == null) return;
        const sp = albumSpoof(idOf(al));
        if (!sp) return;
        if (sp.title) al.title = sp.title;
        if (sp.coverUri) al.cover = Object.assign({}, al.cover, { uri: sp.coverUri });
        if (Array.isArray(sp.artists) && sp.artists.length) it.data.artists = sp.artists;
        if (sp.releaseDate) it.data.releaseDate = sp.releaseDate;
    }

    function albumItemFrom(a) {
        const date = a.releaseDate || (a.year ? new Date(a.year, 0, 1, 12).toJSON() : undefined);
        return {
            type: 'album_item',
            data: {
                album: {
                    id: a.id,
                    title: a.title || '',
                    cover: { uri: a.coverUri || (a.cover && a.cover.uri) || '' },
                    contentRestrictions: { available: true, disclaimers: [] },
                },
                artists: (a.artists || []).map((ar) => ({ id: ar.id, name: ar.name, cover: ar.cover, various: !!ar.various })),
                releaseDate: date,
            },
        };
    }

    async function artistAlbumBlock(artistId, data) {
        const body = resultOf(data);
        const items = body && Array.isArray(body.items) ? body.items : null;
        if (!items) return;
        items.forEach(albumItemSpoof);
        const has = (rid) => items.some((it) => it && it.data && it.data.album && idOf(it.data.album) === String(rid));
        const ins = insertionsFor(artistId, 'albums').filter((x) => !has(x.releaseId));
        if (!ins.length) return;
        // альбомы целиком — через тот же API: удалённые оживут из записи
        const fetched = await fetchAlbums(ins.map((x) => String(x.releaseId)));
        const itemDate = (it) => albumDate(it && it.data);
        for (const x of ins) {
            const a = fetched.find((f) => idOf(f) === String(x.releaseId));
            if (!a || a.error) continue;
            if (typeof x.index === 'number') insertAt(items, albumItemFrom(a), x.index);
            else insertByDate(items, albumItemFrom(a), albumDate(a), itemDate);
        }
    }

    // Страница исполнителя собирается по скелету (/artists/{id}/skeletons/...): список блоков,
    // которые клиент потом загружает. У исполнителя без своих альбомов блока альбомов в нём нет —
    // и альбомам из базы негде показаться. Ставим блок туда же, где он у остальных исполнителей
    // То же для «Популярных треков»: у исполнителя, чьи треки в Яндексе удалили, этого блока нет.
    // Блок берёт треки из /artists/{id}/tracks — туда треки из базы уже вставляются
    function ensureTracksBlock(artistId, data) {
        if (!insertionsFor(artistId, 'tracks').length) return;
        const body = resultOf(data);
        if (!body || !Array.isArray(body.blocks)) return;
        let found = false, wrapper = null;
        const lists = [];
        const scan = (blocks) => {
            if (!Array.isArray(blocks)) return;
            lists.push(blocks);
            for (const b of blocks) {
                if (!b || typeof b !== 'object') continue;
                if (b.type === 'ARTIST_POPULAR_TRACKS') found = true;
                if (b.type === 'ARTIST_POPULAR_TRACKS_AND_RELEASES' && !wrapper) wrapper = b;
                const d = b.data || {};
                if (Array.isArray(d.tabs)) d.tabs.forEach((t) => scan(t && t.blocks));
                scan(d.blocks);
            }
        };
        scan(body.blocks);
        if (found) return;
        const block = {
            id: 'artist_popular_tracks',
            type: 'ARTIST_POPULAR_TRACKS',
            data: {
                title: 'Популярные треки',
                showPolicy: 'SHOW_AND_LOAD',
                viewAllAction: { deeplink: 'yandexmusic://artist/' + artistId + '/all/tracks', weblink: '/artist/' + artistId + '/tracks' },
                source: { uri: '/artists/' + artistId + '/tracks', countWeb: 0, count: 0 },
            },
        };
        if (wrapper) {
            wrapper.data = wrapper.data || {};
            wrapper.data.blocks = Array.isArray(wrapper.data.blocks) ? wrapper.data.blocks : [];
            wrapper.data.blocks.unshift(block);
            return;
        }
        // вкладка «Артист» — список, где лежат «Знакомое вам» или альбомы; блок — первым
        const list = lists.find((l) => l.some((b) => b && (b.type === 'FAMILIAR_YOU_AND_ARTIST_PICK' || b.type === 'ARTIST_ALBUMS'))) || lists[0];
        list.unshift({ id: 'artist_popular_tracks_and_releases', type: 'ARTIST_POPULAR_TRACKS_AND_RELEASES', data: { blocks: [block] } });
    }

    function ensureAlbumsBlock(artistId, data) {
        if (!insertionsFor(artistId, 'albums').length) return;
        const body = resultOf(data);
        if (!body || !Array.isArray(body.blocks)) return;
        let found = false;
        const lists = [];
        const scan = (blocks) => {
            if (!Array.isArray(blocks)) return;
            lists.push(blocks);
            for (const b of blocks) {
                if (!b || typeof b !== 'object') continue;
                if (b.type === 'ARTIST_ALBUMS') found = true;
                const d = b.data || {};
                if (Array.isArray(d.tabs)) d.tabs.forEach((t) => scan(t && t.blocks));
                scan(d.blocks);
            }
        };
        scan(body.blocks);
        if (found) return;
        // список вкладки «Артист»: в нём лежат популярные треки и «Знакомое вам»
        const list = lists.find((l) => l.some((b) => b && (b.type === 'ARTIST_POPULAR_TRACKS_AND_RELEASES' || b.type === 'FAMILIAR_YOU_AND_ARTIST_PICK'))) || lists[0];
        const after = ['FAMILIAR_YOU_AND_ARTIST_PICK', 'ARTIST_POPULAR_TRACKS_AND_RELEASES']
            .map((t) => list.findIndex((b) => b && b.type === t)).find((i) => i >= 0);
        list.splice(after === undefined ? Math.min(1, list.length) : after + 1, 0, {
            id: 'artist_albums',
            type: 'ARTIST_ALBUMS',
            data: {
                title: 'Популярные альбомы',
                showPolicy: 'SHOW_AND_LOAD',
                viewAllAction: { deeplink: 'yandexmusic://artist/' + artistId + '/all/albums', weblink: '/artist/' + artistId + '/albums' },
                source: { uri: '/artists/' + artistId + '/blocks/artist-albums', countWeb: 0, count: 0 },
            },
        });
    }
    function makeDownloadInfo(base, trackId, url, quality) {
        const di = Object.assign({}, base && !('error' in base) ? base : {});
        delete di.key;
        return Object.assign(di, {
            trackId: String(trackId),
            realId: String(trackId),
            quality: di.quality || quality || 'nq',
            codec: codecFor(trackId, url),
            bitrate: 320,
            transport: 'raw',
            gain: false,
            urls: [url],
            url,
        });
    }
    function sameAudio(src, url) {
        return src === url || (src.startsWith(url) && '?&#'.includes(src.charAt(url.length)));
    }
    const normText = (x) => String(x || '').toLowerCase().replace(/ё/g, 'е').replace(/[^0-9a-zа-я]+/g, ' ').trim();
    let searchIndex = null, searchIndexFor = null, searchIndexBuilding = null;

    async function buildSearchIndex() {
        const m = getMeta();
        const tracks = [], albums = [];
        const ids = new Set();
        for (const [albumId, al] of Object.entries(m.albums)) {
            for (const vol of al.volumes || []) for (const x of vol) ids.add(String(idOf(x)));
            ids.add('album:' + albumId);
        }
        const trackIds = [...ids].filter((x) => !x.startsWith('album:'));
        // свои треки — сразу, удалённые — после ответа API (подмена отметит их как недоступные)
        const real = trackIds.filter((id) => !isCustomId(id));
        // пачки по 100 — параллельно, не больше четырёх разом
        const chunks = [];
        for (let i = 0; i < real.length; i += 100) chunks.push(real.slice(i, i + 100));
        const dtoById = new Map();
        for (let i = 0; i < chunks.length; i += 4) {
            const got = await Promise.all(chunks.slice(i, i + 4).map((c) => fetchTracks(c).catch(() => [])));
            for (const list of got) for (const d of list) if (d) dtoById.set(String(idOf(d)), d);
        }
        const artistsOf = (list) => (list || []).map((a) => a && a.name).filter(Boolean).join(', ');
        for (const id of trackIds) {
            const dto = isCustomId(id) ? customTrackDto(id) : dtoById.get(id);
            // живой трек Яндекс найдёт сам — кроме переименованного базой: по новому названию не найдёт
            const renamed = !!(m.tracks[id] && m.tracks[id].title);
            if (!dto || (!isCustomId(id) && !fkc.__fkcGhost.has(id) && !renamed)) continue;
            const title = dto.title || '';
            tracks.push({ id, dto, key: normText(title + ' ' + artistsOf(dto.artists)), title: normText(title) });
        }
        const albumIds = Object.keys(m.albums);
        let fetched = [];
        try { fetched = await fetchAlbums(albumIds); } catch (_) {}
        for (const a of fetched) {
            const id = String(idOf(a));
            if (!a || a.error || !goneAlbums.has(id)) continue;
            albums.push({ id, dto: a, key: normText((a.title || '') + ' ' + artistsOf(a.artists)), title: normText(a.title) });
        }
        return { tracks, albums, artists: await searchableArtists(m) };
    }

    // Исполнители, которым база вставляет релизы, но в Яндексе у них не осталось ни одного трека
    // (всё удалили): страница есть, а поиск Яндекса таких не показывает
    async function searchableArtists(m) {
        const ids = Object.keys(m.insertions).filter(isNum);
        const out = [];
        const chunks = [];
        for (let i = 0; i < ids.length; i += 50) chunks.push(ids.slice(i, i + 50));
        for (let i = 0; i < chunks.length; i += 4) {
            const got = await Promise.all(chunks.slice(i, i + 4).map(async (c) => {
                try {
                    const r = await apiFetch('artists', { method: 'POST', body: new URLSearchParams({ 'artist-ids': c.join(',') }) });
                    return ((await r.json()) || {}).result || [];
                } catch (_) { return []; }
            }));
            for (const a of got.flat()) {
                if (!a || a.id == null || !a.name) continue;
                const c = a.counts || {};
                if (c.tracks || c.directAlbums || c.alsoTracks) continue;
                const id = String(a.id);
                if (a.cover && a.cover.uri) artistCovers[id] = a.cover;
                applyArtist(a);
                // счётчики — по тому, что вставит база, а не нули Яндекса
                const ins = m.insertions[id] || {};
                a.counts = Object.assign({}, c, { tracks: (ins.tracks || []).length, directAlbums: (ins.albums || []).length });
                out.push({ id, dto: a, key: normText(a.name), title: normText(a.name) });
            }
        }
        return out;
    }

    async function getSearchIndex() {
        const m = getMeta();
        if (searchIndex && searchIndexFor === m) return searchIndex;
        if (!searchIndexBuilding) {
            searchIndexBuilding = buildSearchIndex().then((ix) => { searchIndex = ix; searchIndexFor = m; return ix; })
                .finally(() => { searchIndexBuilding = null; });
        }
        return searchIndexBuilding;
    }

    async function mergeSearch(url, data) {
        const body = resultOf(data);
        if (!body || !Array.isArray(body.results)) return;
        let text = body.text || '', types = [];
        try { const u = new URL(url); text = u.searchParams.get('text') || text; types = (u.searchParams.get('type') || '').split(','); } catch (_) {}
        const words = normText(text).split(' ').filter(Boolean);
        if (!words.length) return;
        // первая страница; вкладка «Треки» или «Альбомы» — только свой тип
        try { if (Number(new URL(url).searchParams.get('page') || 0) > 0) return; } catch (_) {}
        const want = (t) => !types.length || !types[0] || types.includes(t);
        const ix = await getSearchIndex();
        const match = (e) => words.every((w) => e.key.includes(w));
        // сначала точное совпадение названия, потом — начало названия
        const score = (e) => (e.title === words.join(' ') ? 0 : e.title.startsWith(words.join(' ')) ? 1 : 2);
        const have = (type, id) => body.results.some((r) => r && r.type === type && r[type] && String(idOf(r[type])) === id);
        const add = [];
        if (want('artist')) for (const e of (ix.artists || []).filter(match).sort((a, b) => score(a) - score(b)).slice(0, 3)) {
            if (!have('artist', e.id)) add.push({ type: 'artist', artist: Object.assign({}, e.dto) });
        }
        if (want('track')) for (const e of ix.tracks.filter(match).sort((a, b) => score(a) - score(b)).slice(0, 10)) {
            if (have('track', e.id)) continue;
            const t = Object.assign({}, e.dto);
            if (body.results.some((r) => r && r.track && typeof r.track.id === 'string')) t.id = String(t.id);
            add.push({ type: 'track', track: t });
        }
        if (want('album')) for (const e of ix.albums.filter(match).sort((a, b) => score(a) - score(b)).slice(0, 5)) {
            if (!have('album', e.id)) add.push({ type: 'album', album: Object.assign({}, e.dto) });
        }
        if (!add.length) return;
        // после лучшего результата Яндекса (на вкладке «Топ» он первый), иначе — в начало
        const at = body.results.length && types.length > 1 ? 1 : 0;
        body.results.splice(at, 0, ...add);
    }

    // плейлист «Мне нравится» (kind 3): трек-лист, счётчик и длительность
    const artistCovers = {};
    const coverAsked = new Set();
    async function fillArtistCovers(data) {
        const need = [];
        const lists = [];
        const body = data && typeof data === 'object' ? data : null;
        if (!body) return;
        // сам альбом и его треки с исполнителями из базы (свои треки, подменённые исполнители)
        const m = getMeta();
        const owners = [body];
        for (const t of (Array.isArray(body.volumes) ? body.volumes : []).flat()) {
            const spoof = t && typeof t === 'object' ? m.tracks[idOf(t)] : null;
            if (spoof && spoof.artists) owners.push(t);
        }
        for (const o of owners) {
            if (!Array.isArray(o.artists) || !o.artists.length) continue;
            lists.push(o.artists);
            for (const a of o.artists) {
                const id = a && a.id != null ? String(a.id) : '';
                if (!id || (a.cover && a.cover.uri)) continue;
                if (!artistCovers[id] && !coverAsked.has(id) && !need.includes(id)) need.push(id);
            }
        }
        if (need.length) {
            need.forEach((id) => coverAsked.add(id));
            try {
                const form = new URLSearchParams({ 'artist-ids': need.slice(0, 50).join(',') });
                const r = await apiFetch('artists', { method: 'POST', body: form });
                const list = ((await r.json()) || {}).result || [];
                for (const a of list) if (a && a.cover && a.cover.uri) artistCovers[String(a.id)] = a.cover;
            } catch (_) {}
        }
        for (const l of lists) {
            for (const a of l) {
                const c = a && artistCovers[String(a.id)];
                if (c && !(a.cover && a.cover.uri)) a.cover = Object.assign({}, c);
            }
        }
    }
    const SVG_NS = 'http://www.w3.org/2000/svg';
