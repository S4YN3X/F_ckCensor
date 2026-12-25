const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../assets/inject.js'), 'utf8');
const start = source.indexOf('    function applyTrack(');
const end = source.indexOf('\n    //', source.indexOf('window.__fkcCovers[id] = t.coverUri;', start));
const disclaimer = source.match(/const RKN_DISCLAIMER = '[^']+';/)?.[0];
assert.ok(start >= 0 && end > start && disclaimer);
const legalModal = 'modal:65256e7f0ec8594f3459e3fa';

for (const [label, replacement, initial, expected] of [
    ['replacement', true, [legalModal, 'modal', 'explicit'], ['explicit']],
    ['metadata only', false, [legalModal, 'modal', 'explicit'], [legalModal, 'modal', 'explicit']],
    ['another modal', true, [legalModal, 'modal', 'modal:other'], ['modal', 'modal:other']],
    ['unrelated warning', true, ['modal', 'explicit'], ['modal', 'explicit']],
]) {
    test(`track disclaimer handling with ${label}`, () => {
        const applyTrack = vm.runInNewContext(disclaimer + source.slice(start, end) + '\napplyTrack', {
            idOf: (track) => track.id,
            getMeta: () => ({ tracks: { 42: { title: 'Test' } }, trackAlbums: {} }),
            withoutMeta: (metadata) => ({ ...metadata }),
            isEmpty: (metadata) => Object.keys(metadata).length === 0,
            getReplacementUrl: () => replacement ? 'https://example.test/fixture' : null,
            applyArtist() {},
            lyricsOf: () => null,
            window: { __fkcGhost: new Set() },
        });
        const track = { id: 42, available: !replacement, disclaimers: initial };
        applyTrack(track);
        assert.deepEqual(track.disclaimers, expected);
        assert.equal(track.available, true);
    });
}
