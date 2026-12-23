import { mergeLists, parseListV2 } from '../original/list.mjs';
import { s3Origin, s3Prefix, sourceAsset } from './assets.mjs';

export const listUrl = s3Origin + s3Prefix + 'list_v2.json';
export const fallbackListUrl = 'https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/list_v2.json';
const idPattern = /^\d{1,20}$/;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const forbiddenKeys = new Set(['__proto__', 'prototype', 'constructor']);
const maxBytes = 3_000_000;

function safeTree(value, depth = 0) {
    if (depth > 20) return false;
    if (value === null || typeof value !== 'object') return true;
    return Object.entries(value).every(([key, item]) => !forbiddenKeys.has(key) && safeTree(item, depth + 1));
}

function checkMap(value, checkValue) {
    return isRecord(value) && Object.entries(value).every(([key, item]) => idPattern.test(key) && checkValue(item));
}

export function decodeList(json) {
    if (!isRecord(json) || !Array.isArray(json.sources) || !json.sources.length || !safeTree(json)) {
        throw new Error('Формат списка изменился');
    }
    for (const source of json.sources) {
        if (!isRecord(source)) throw new Error('Повреждён источник базы');
        for (const key of ['tracks', 'albums', 'artists', 'artistsInsertions']) {
            if (source[key] !== undefined && !checkMap(source[key], isRecord)) throw new Error('Повреждены метаданные');
        }
        if (source.tracksStorages !== undefined && (!Array.isArray(source.tracksStorages) || !source.tracksStorages.every(isRecord))) {
            throw new Error('Повреждён список хранилищ');
        }
    }
    const result = mergeLists([parseListV2(json)]);
    for (const [id, entry] of Object.entries(result.replacements)) {
        if (!idPattern.test(id) || !sourceAsset(entry.url, 'audio')) delete result.replacements[id];
    }
    for (const track of Object.values(result.meta.tracks)) {
        if (track.__fckCensor?.lyrics && !sourceAsset(track.__fckCensor.lyrics, 'lyrics')) delete track.__fckCensor.lyrics;
    }
    if (!Object.keys(result.replacements).length) throw new Error('В источнике нет совместимых записей');
    return result;
}

export function validCache(cache) {
    return cache?.format === 1 && typeof cache.revision === 'string' && Number.isFinite(cache.updatedAt)
        && safeTree(cache.data) && checkMap(cache.data?.replacements, (item) => isRecord(item) && Boolean(sourceAsset(item.url, 'audio')))
        && Object.keys(cache.data.replacements).length === cache.count && cache.count > 0
        && ['tracks', 'albums', 'artists', 'insertions'].every((key) => checkMap(cache.data.meta?.[key], isRecord))
        && checkMap(cache.data.meta.trackAlbums, (id) => typeof id === 'string' && idPattern.test(id));
}

async function boundedText(response, limit) {
    if (!response.body || Number(response.headers.get('content-length')) > limit) {
        await response.body?.cancel();
        throw new Error('Недопустимый размер ответа');
    }
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const chunks = [];
    let size = 0;
    for await (const bytes of response.body) {
        size += bytes.byteLength;
        if (size > limit) throw new Error('Список слишком велик');
        chunks.push(decoder.decode(bytes, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join('');
}

export async function refreshList(cache, fetcher = fetch) {
    const download = async (url) => {
        const headers = {};
        if (cache?.source === url && cache.etag) headers['If-None-Match'] = cache.etag;
        const response = await fetcher(url, {
            credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
            cache: 'no-store', signal: AbortSignal.timeout(20000), headers,
        });
        if (response.status === 304 && cache?.source === url) return cache;
        if (!response.ok) throw new Error('Источник ответил HTTP ' + response.status);
        const text = await boundedText(response, maxBytes);
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
        const revision = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
        const version = { source: url, etag: response.headers.get('etag') };
        if (cache?.revision === revision) return { ...cache, ...version };
        const data = decodeList(JSON.parse(text));
        return { format: 1, revision, updatedAt: Date.now(), count: Object.keys(data.replacements).length, data, ...version };
    };
    try {
        return await download(listUrl);
    } catch (error) {
        // Как в десктопе, при недоступности S3 предпочитаем сохранённый каталог.
        if (cache) throw error;
        try { return await download(fallbackListUrl); }
        catch { throw error; }
    }
}
