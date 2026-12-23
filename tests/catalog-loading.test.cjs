const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../assets/inject.js'), 'utf8');

function section(start, end) {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from);
    assert.ok(from >= 0 && to > from, start);
    return source.slice(from, to);
}

function harness(responses) {
    const requests = [];
    const context = vm.createContext({
        URL,
        log() {},
        async netGet(url, headers) {
            requests.push({ url, headers });
            assert.ok(responses.length, 'unexpected network request');
            return responses.shift();
        },
    });
    vm.runInContext(
        'const COMPAT_VERSION = "2.0.0"; let replacements, meta;' +
        section('    const S3_BASE', '    const SYNC_MS') +
        section('    function compareVersions', '    function netGet') +
        section('    const listShas', '    function isActive') +
        'globalThis.load = async () => ({ updated: await loadList(false), ok: listLoadOk, replacements });',
        context,
    );
    return { load: context.load, requests };
}

function catalogResponse(urlTemplate, id, etag) {
    return {
        status: 200,
        etag,
        body: JSON.stringify({ sources: [{ tracksStorages: [{ urlTemplate, trackIds: [id] }] }] }),
    };
}

test('S3 304 keeps the active catalog without rebuilding replacements', async () => {
    const { load, requests } = harness([
        catalogResponse('https://s3.spb.sprinthost.ru/s3-1030490/tracks/%%', 42, '"catalog"'),
        { status: 304 },
    ]);
    const first = await load();
    assert.equal(first.updated, true);
    const second = await load();
    assert.equal(second.updated, false);
    assert.equal(second.ok, true);
    assert.equal(second.replacements, first.replacements);
    assert.equal(requests[1].headers['If-None-Match'], '"catalog"');
});

test('GitHub API 403 still fetches the raw branch catalog after a previously known SHA', async () => {
    const raw = 'https://raw.githubusercontent.com/fcensor-data/FkCensorData/';
    const template = raw + 'main/tracks/%%';
    const { load, requests } = harness([
        { status: 503 },
        { status: 200, body: 'a'.repeat(40), etag: '"sha"' },
        catalogResponse(template, 42, '"original"'),
        { status: 503 },
        { status: 403 },
        catalogResponse(template, 43, '"updated"'),
    ]);
    assert.ok((await load()).replacements[42]);
    const result = await load();
    assert.equal(result.updated, true);
    assert.ok(result.replacements[43]);
    assert.equal(requests[5].url, raw + 'refs/heads/main/list_v2.json');
});

test('GitHub API 304 reuses its verified catalog without fetching the commit again', async () => {
    const { load, requests } = harness([
        { status: 503 },
        { status: 200, body: 'a'.repeat(40), etag: '"sha"' },
        catalogResponse('https://raw.githubusercontent.com/fcensor-data/FkCensorData/main/tracks/%%', 42),
        { status: 503 },
        { status: 304 },
    ]);
    const first = await load();
    const second = await load();
    assert.equal(second.updated, false);
    assert.equal(second.ok, true);
    assert.equal(second.replacements, first.replacements);
    assert.equal(requests.length, 5);
    assert.equal(requests[4].headers['If-None-Match'], '"sha"');
});
