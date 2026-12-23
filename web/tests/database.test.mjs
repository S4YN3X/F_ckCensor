import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeList, fallbackListUrl, listUrl, refreshList, validCache } from '../src/database/source.mjs';
import { sourceAsset } from '../src/database/assets.mjs';
import { mergeLists, parseListV2 } from '../src/original/list.mjs';

const root = 's3.spb.sprinthost.ru/s3-1030490';
const audio = root + '/tracks/';
const legacyAudio = 'https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/tracks/1';

function list(ids = [1, 2]) {
    return { sources: [{ tracksStorages: [{ urlTemplate: audio + '%%', trackIds: ids }] }] };
}

function mock(routes, calls = []) {
    return async (url, opts) => {
        calls.push({ url, opts });
        if (!Object.hasOwn(routes, url)) throw new Error('Offline');
        const { body, ...init } = routes[url];
        return new Response(body, init);
    };
}

test('парсер сохраняет приоритет метаданных, хранилищ, версию файла и наследование обложки', () => {
    const source = list([1, 2]);
    source.sources[0].tracks = { 2: { title: 'Первый' } };
    source.sources[0].albums = { 44: { title: 'Альбом', coverUri: 'cover', volumes: [[2]] } };
    source.sources.push({ supportedVersions: '>=2 & <3', tracks: { 2: { title: 'Второй' } }, tracksStorages: [{
        urlTemplate: audio + '%%', tracks: { 2: { url: 'second', v: 4, durationMs: 2000 } }, trackIds: [2, 3],
    }] });
    source.sources.push({ supportedVersions: '>2', tracksStorages: [{ urlTemplate: audio + '%%', trackIds: [4] }] });
    const parsed = decodeList(structuredClone(source));
    assert.deepEqual(parsed, mergeLists([parseListV2(source)]));
    assert.deepEqual(parsed.replacements[2], { url: 'https://' + audio + 'second?v=4', durationMs: 2000 });
    assert.equal(parsed.meta.tracks[2].title, 'Первый');
    assert.equal(parsed.meta.tracks[2].coverUri, 'cover');
    assert.equal(parsed.meta.trackAlbums[2], '44');
    assert.deepEqual(Object.keys(parsed.replacements), ['1', '2', '3']);
});

test('использует S3 и условный запрос по ETag', async () => {
    const cache = await refreshList(null, mock({
        [listUrl]: { body: JSON.stringify(list()), headers: { etag: '"s3"' } },
    }));
    assert.equal(cache.source, listUrl);
    assert.ok(validCache(cache));
    const calls = [];
    assert.equal(await refreshList(cache, mock({ [listUrl]: { status: 304 } }, calls)), cache);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].opts.headers['If-None-Match'], '"s3"');
    assert.equal(calls[0].opts.credentials, 'omit');
});

test('GitHub используется только при отсутствии сохранённого каталога', async () => {
    const calls = [];
    const legacy = { sources: [{ tracksStorages: [{ tracks: { 1: legacyAudio } }] }] };
    const legacyCache = await refreshList(null, mock({
        [fallbackListUrl]: { body: JSON.stringify(legacy), headers: { etag: '"github"' } },
    }, calls));
    assert.deepEqual(calls.map(({ url }) => url), [listUrl, fallbackListUrl]);
    assert.equal(legacyCache.data.replacements[1].url, legacyAudio);
    assert.ok(validCache(legacyCache));
    calls.length = 0;
    await assert.rejects(refreshList(legacyCache, mock({}, calls)), /Offline/);
    assert.deepEqual(calls.map(({ url }) => url), [listUrl]);
    assert.equal(calls[0].opts.headers['If-None-Match'], undefined);
});

test('свежий снимок удаляет пропавшие записи и обновляет существующие', async () => {
    const first = await refreshList(null, mock({ [listUrl]: { body: JSON.stringify(list()), headers: { etag: '"branch"' } } }));
    const revised = list([{ id: 2, v: 'new' }, 3]);
    const second = await refreshList(first, mock({
        [listUrl]: { body: JSON.stringify(revised) },
    }));
    assert.notEqual(first.revision, second.revision);
    assert.deepEqual(Object.keys(second.data.replacements), ['2', '3']);
    assert.ok(second.data.replacements[2].url.endsWith('?v=new'));
});

test('проверяет ETag каталога, отклоняет повреждённый ответ и оставляет исходный снимок', async () => {
    const cache = await refreshList(null, mock({ [listUrl]: { body: JSON.stringify(list()), headers: { etag: '"branch"' } } }));
    const calls = [];
    assert.equal(await refreshList(cache, mock({ [listUrl]: { status: 304 } }, calls)), cache);
    assert.equal(calls.at(-1).opts.headers['If-None-Match'], '"branch"');
    await assert.rejects(refreshList(cache, mock({ [listUrl]: { body: '{}' } })), /Формат/);
    await assert.rejects(refreshList(cache, mock({})), /Offline/);
    assert.equal(cache.count, 2);
    assert.ok(!validCache({ ...cache, count: 99 }));
    assert.ok(!validCache({ ...cache, data: {} }));
});

test('отбрасывает неизвестный источник и запрещённые ключи', () => {
    const fixture = list();
    fixture.sources[0].tracksStorages[0].tracks = { 5: 'https://example.net/tracks/5' };
    assert.deepEqual(Object.keys(decodeList(fixture).replacements), ['1', '2']);
    assert.throws(() => decodeList(JSON.parse('{"sources":[{"tracks":{"__proto__":{}}}]}')), /Формат/);
});

test('лимит учитывает байты UTF-8 без Content-Length и отменяет поток', async () => {
    let cancelled = false;
    const chunk = new TextEncoder().encode('я'.repeat(500001));
    let calls = 0;
    await assert.rejects(refreshList(null, async url => {
        if (url !== listUrl) throw Error('offline');
        return new Response(new ReadableStream({
            pull(controller) { calls++; controller.enqueue(chunk); },
            cancel() { cancelled = true; },
        }));
    }), /слишком велик/);
    assert.ok(cancelled && calls <= 4);
});

test('разрешает только нужные типы объектов в бакете медиа', () => {
    const s3 = 'https://' + root;
    assert.equal(sourceAsset(s3 + '/tracks/1?v=4', 'audio'), s3 + '/tracks/1?v=4');
    assert.equal(sourceAsset(s3 + '/lyrics/1.lrc', 'lyrics'), s3 + '/lyrics/1.lrc');
    assert.equal(sourceAsset(s3 + '/covers/1.jpg', 'cover'), s3 + '/covers/1.jpg');
    assert.equal(sourceAsset(s3 + '/covers/1.jpg', 'audio'), null);
    assert.equal(sourceAsset(s3 + '/tracks/a%2F..%2Fsecret', 'audio'), null);
    assert.equal(sourceAsset('https://s3.spb.sprinthost.ru/another/tracks/1', 'audio'), null);
});
