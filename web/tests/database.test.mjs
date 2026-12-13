import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeList, headUrl, listUrl, refreshList, validCache } from '../src/database/source.mjs';
import { mergeLists, parseListV2 } from '../src/original/list.mjs';

const root = 'raw.githubusercontent.com/fcensor-data/FkCensorData';
const audio = root + '/refs/heads/main/tracks/';
const sha = 'a'.repeat(40);
const sha2 = 'b'.repeat(40);
const at = (hash) => 'https://' + root + '/' + hash + '/list_v2.json';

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

test('условная проверка SHA не скачивает повторно тот же список', async () => {
    const cache = await refreshList(null, mock({
        [headUrl]: { body: sha, headers: { etag: '"head"' } },
        [at(sha)]: { body: JSON.stringify(list()) },
    }));
    assert.equal(cache.sha, sha);
    assert.ok(validCache(cache));
    const calls = [];
    assert.equal(await refreshList(cache, mock({ [headUrl]: { status: 304 } }, calls)), cache);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].opts.headers['If-None-Match'], '"head"');
    assert.equal(calls[0].opts.credentials, 'omit');
});

test('свежий снимок удаляет пропавшие записи и обновляет существующие', async () => {
    const first = await refreshList(null, mock({ [listUrl]: { body: JSON.stringify(list()), headers: { etag: '"branch"' } } }));
    const revised = list([{ id: 2, v: 'new' }, 3]);
    const second = await refreshList(first, mock({
        [headUrl]: { body: sha2 }, [at(sha2)]: { body: JSON.stringify(revised) },
    }));
    assert.notEqual(first.revision, second.revision);
    assert.deepEqual(Object.keys(second.data.replacements), ['2', '3']);
    assert.ok(second.data.replacements[2].url.endsWith('?v=new'));
});

test('проверяет ETag ветки, отклоняет повреждённый ответ и оставляет исходный снимок', async () => {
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
        if (url === headUrl) throw Error('offline');
        return new Response(new ReadableStream({
            pull(controller) { calls++; controller.enqueue(chunk); },
            cancel() { cancelled = true; },
        }));
    }), /слишком велик/);
    assert.ok(cancelled && calls <= 4);
});
