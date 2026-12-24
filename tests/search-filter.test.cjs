const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../assets/inject.js'), 'utf8');
const start = source.indexOf('    async function mergeSearch(');
const end = source.indexOf('    async function mergeLikedPlaylist(', start);
assert.ok(start >= 0 && end > start);

function harness() {
    let indexReads = 0;
    const entry = { id: '42', dto: { id: 42, title: 'Опианариум' }, key: 'опианариум', title: 'опианариум' };
    const mergeSearch = vm.runInNewContext(source.slice(start, end) + '\nmergeSearch', {
        URL,
        resultOf: (data) => data.result,
        normText: (text) => text.toLowerCase(),
        idOf: (dto) => dto.id,
        getSearchIndex: async () => {
            indexReads++;
            return { tracks: [entry], albums: [entry], artists: [entry] };
        },
    });
    return { mergeSearch, indexReads: () => indexReads };
}

for (const [label, filter, types, added] of [
    ['Tracks', 'track', ['track', 'album', 'artist', 'playlist'], ['track']],
    ['Playlists', 'playlist', ['track', 'album', 'artist', 'playlist'], []],
    ['Albums', 'album', ['track', 'album', 'artist', 'playlist'], ['album']],
    ['Top', 'top', ['track', 'album', 'artist', 'playlist'], ['artist', 'track', 'album']],
    ['mixed search without filter', '', ['track', 'album', 'artist', 'playlist'], ['artist', 'track', 'album']],
    ['unfiltered requests', '', 'track,album,artist,playlist', ['artist', 'track', 'album']],
    ['requests with only type', '', 'track', ['track']],
    ['filters excluded by type', 'album', 'track,artist', []],
]) {
    test(`desktop search adds only eligible results for ${label}`, async () => {
        const { mergeSearch, indexReads } = harness();
        const original = { type: 'playlist', playlist: { id: 1 } };
        const data = { result: { results: [original] } };
        const params = new URLSearchParams({ text: 'Опианариум' });
        for (const type of [types].flat()) params.append('type', type);
        if (filter) params.set('filter', filter);

        await mergeSearch('https://example.test/search?' + params, data);

        assert.deepEqual(data.result.results.filter((r) => r !== original).map((r) => r.type), added);
        assert.ok(data.result.results.includes(original));
        assert.equal(indexReads(), added.length ? 1 : 0);
    });
}
