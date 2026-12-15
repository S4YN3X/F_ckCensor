const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

// Test the renderer code that is actually embedded in the application, including
// template-string escaping, without starting Electron or accessing the network.
const source = fs.readFileSync(path.join(__dirname, '../assets/inject.js'), 'utf8');
const rendererStart = source.indexOf('    function buildRendererScript() {');
const rendererEnd = source.indexOf('\n    function setupWebContentsHook()', rendererStart);
assert.ok(rendererStart >= 0 && rendererEnd > rendererStart);
const renderer = vm.runInNewContext('(' + source.slice(rendererStart, rendererEnd) + ')()', {
    buildDataScript: () => '',
});
new vm.Script(renderer, { filename: 'renderer.js' });

function section(start, end) {
    const from = renderer.indexOf(start);
    const to = renderer.indexOf(end, from);
    assert.ok(from >= 0 && to > from, 'renderer section exists: ' + start);
    return renderer.slice(from, to);
}

const helpers = section('    function makeDownloadInfo(', '\n    function noteReplaced(')
    + section('    function skipDownloaded(', '\n    function patchLocalFirst(')
    + section('    // ---- Офлайн-загрузка замен ----', '\n    function hookFileInfo(');

function harness({ bytes = Buffer.from('Replacement audio bytes'), status = 200, codec = 'mp3', fetchImpl } = {}) {
    const replacements = new Map([['42', 'https://audio.example/replacement.mp3']]);
    const storage = new Map();
    const requests = [];
    const navigator = { onLine: true };
    const context = vm.createContext({
        Blob, URL, AbortController, setTimeout, clearTimeout,
        crypto: webcrypto,
        navigator,
        console: { log() {}, warn() {}, error() {} },
        getReplacementUrl: (id) => replacements.get(String(id)) || null,
        codecFor: () => codec,
        localStorage: {
            getItem: (key) => storage.has(key) ? storage.get(key) : null,
            setItem: (key, value) => storage.set(key, String(value)),
        },
        fetch: async (url, options) => {
            requests.push({ url, options });
            return fetchImpl ? fetchImpl(url, options) : new Response(bytes, { status });
        },
    });
    vm.runInContext(helpers + '\n globalThis.hooks = { prepareOfflineAudio, wrapDownloadTask, '
        + 'hookOfflineDownloader, patchOfflineManager, offlineModeEnabled, skipDownloaded };', context);
    return { ...context.hooks, replacements, storage, requests, navigator };
}

function nativeResource() {
    return {
        calls: [],
        identity: 'native resource',
        async getFileInfo(...args) {
            this.calls.push(['getFileInfo', ...args]);
            return { native: true, owner: this.identity };
        },
        async getByteRange(...args) {
            this.calls.push(['getByteRange', ...args]);
            return { native: true, owner: this.identity };
        },
        describe() { return this.identity; },
    };
}

// A consumer of the public native download contract: encraw + a hex key,
// inclusive byte ranges, and completion only after all declared bytes arrive.
// The final request deliberately uses end === size, as the client does.
function nativeTask(resource, { id = '42', chunkSize = 17, afterInfo, afterRange } = {}) {
    return {
        id,
        isStopped: false,
        getFileInfoResource: resource,
        stop() { this.isStopped = true; },
        async start() {
            const response = await this.getFileInfoResource.getFileInfo({
                trackId: this.id, quality: 'hq', codecs: ['mp3'], transports: ['encraw'],
            });
            const info = response.downloadInfo;
            assert.equal(info.transport, 'encraw', 'native downloader rejects raw audio');
            assert.match(info.key, /^[0-9a-f]{32}$/i);
            if (afterInfo) await afterInfo(this, info);
            const chunks = [];
            const ranges = [];
            let offset = 0;
            let total = null;
            while (!this.isStopped && (total === null || offset < total)) {
                const end = total !== null && offset + chunkSize >= total ? total : offset + chunkSize - 1;
                const part = await this.getFileInfoResource.getByteRange({ srcUrl: info.urls[0], start: offset, end });
                const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(part.contentRange);
                assert.ok(match, 'range includes start, inclusive end and total size');
                total = Number(match[3]);
                assert.equal(Number(match[1]), offset);
                assert.equal(Number(match[2]), Math.min(end, total - 1));
                assert.equal(part.contentLength, part.data.byteLength);
                assert.equal(part.contentLength, Number(match[2]) - offset + 1);
                assert.ok(part.contentLength > 0);
                chunks.push(Buffer.from(part.data));
                ranges.push({ start: offset, end, contentRange: part.contentRange });
                offset += part.contentLength;
                if (afterRange) await afterRange(this, info);
            }
            return { state: this.isStopped ? 'stopped' : 'downloaded', info, ranges, bytes: Buffer.concat(chunks) };
        },
    };
}

async function decrypt(result) {
    const key = await webcrypto.subtle.importKey('raw', Buffer.from(result.info.key, 'hex'), 'AES-CTR', false, ['decrypt']);
    return Buffer.from(await webcrypto.subtle.decrypt({ name: 'AES-CTR', counter: new Uint8Array(16), length: 128 }, key, result.bytes));
}

function makeManager(controller) {
    return class Manager {
        constructor(ready = false) { this.ready = ready; }
        createCacheController() {}
        init(value) { this.ready = true; return value; }
        get tracksController() { return this.ready ? controller : null; }
        get albumsController() { return this.ready ? { album: true } : null; }
        get playlistsController() { return this.ready ? { playlist: true } : null; }
        get artistsController() { return this.ready ? { artist: true } : null; }
    };
}

function downloaderController() {
    const downloader = {
        tasks: [],
        injectTask(task) { this.tasks.push(task); return task; },
    };
    return { trackManager: { downloader } };
}

test('replacement survives native range assembly and offline AES-CTR decryption', async () => {
    const bytes = Buffer.from(Array.from({ length: 71 }, (_, i) => (i * 13 + 7) % 256));
    const h = harness({ bytes });
    const resource = nativeResource();
    const originalFileInfo = resource.getFileInfo;
    const task = nativeTask(resource);
    assert.equal(h.wrapDownloadTask(task), true);
    const result = await task.start();
    assert.equal(result.state, 'downloaded');
    assert.equal(result.bytes.length, bytes.length);
    assert.notDeepEqual(result.bytes, bytes);
    assert.deepEqual(await decrypt(result), bytes);
    assert.equal(result.info.codec, 'mp3');
    assert.equal(result.ranges.at(-1).end, bytes.length);
    assert.equal(h.requests.length, 1);
    assert.equal(resource.getFileInfo, originalFileInfo, 'player keeps its original shared resource');
    assert.equal(task.getFileInfoResource.describe(), 'native resource');
    assert.equal(resource.calls.length, 0, 'replacement does not silently download the original');
    const released = await task.getFileInfoResource.getByteRange({ srcUrl: result.info.urls[0], start: 0, end: 1 });
    assert.equal(released.native, true, 'temporary ciphertext is released after completion');
});

test('locally supplied blob audio retains its codec and bytes', async () => {
    const bytes = Buffer.from('fLaC local audio fixture');
    const h = harness({ bytes, codec: 'flac' });
    h.replacements.set('42', 'blob:https://music.yandex.ru/local-audio');
    const task = nativeTask(nativeResource());
    h.wrapDownloadTask(task);
    const result = await task.start();
    assert.equal(result.info.codec, 'flac');
    assert.equal(h.requests[0].url, 'blob:https://music.yandex.ru/local-audio');
    assert.deepEqual(await decrypt(result), bytes);
});

test('concurrent tasks for the same source use independent encryption keys and buffers', async () => {
    const bytes = Buffer.from('Concurrent replacement audio, shared source, separate tasks.');
    const h = harness({ bytes });
    const shared = nativeResource();
    const tasks = [nativeTask(shared), nativeTask(shared)];
    tasks.forEach((task) => h.wrapDownloadTask(task));
    const results = await Promise.all(tasks.map((task) => task.start()));
    assert.notEqual(results[0].info.key, results[1].info.key);
    assert.notDeepEqual(results[0].bytes, results[1].bytes);
    for (const result of results) assert.deepEqual(await decrypt(result), bytes);
    assert.equal(h.requests.length, 2);
    assert.equal(shared.calls.length, 0);
});

test('ordinary or inactive tracks and unrelated ranges delegate with original bindings', async () => {
    const h = harness();
    h.replacements.clear();
    const resource = nativeResource();
    const infoParams = { trackId: '42', quality: 'hq' };
    const rangeParams = { srcUrl: 'https://audio.example/original', start: 0, end: 7 };
    const options = { signal: new AbortController().signal };
    const task = {
        getFileInfoResource: resource,
        async start() {
            return [await this.getFileInfoResource.getFileInfo(infoParams, options),
                await this.getFileInfoResource.getByteRange(rangeParams, options)];
        },
    };
    h.wrapDownloadTask(task);
    const result = await task.start();
    assert.deepEqual(result, [{ native: true, owner: 'native resource' }, { native: true, owner: 'native resource' }]);
    assert.deepEqual(resource.calls, [['getFileInfo', infoParams, options], ['getByteRange', rangeParams, options]]);
    assert.equal(h.requests.length, 0);
});

test('HTTP and empty-file failures propagate without falling back to original audio', async () => {
    for (const options of [{ status: 503 }, { bytes: Buffer.alloc(0) }]) {
        const h = harness(options);
        const resource = nativeResource();
        const task = nativeTask(resource);
        h.wrapDownloadTask(task);
        await assert.rejects(task.start());
        assert.equal(resource.calls.length, 0);
        assert.equal(h.requests.length, 1);
        const released = await task.getFileInfoResource.getByteRange({ srcUrl: h.requests[0].url, start: 0, end: 1 });
        assert.equal(released.native, true);
    }
});

test('native cancellation and later download errors release temporary audio', async () => {
    for (const fail of [false, true]) {
        const h = harness({ bytes: Buffer.alloc(80, 31) });
        const resource = nativeResource();
        const task = nativeTask(resource, {
            afterRange: async (task) => {
                if (fail) throw new Error('native storage failure');
                task.stop();
            },
        });
        h.wrapDownloadTask(task);
        if (fail) await assert.rejects(task.start(), /native storage failure/);
        else assert.equal((await task.start()).state, 'stopped');
        const released = await task.getFileInfoResource.getByteRange({ srcUrl: h.requests[0].url, start: 0, end: 1 });
        assert.equal(released.native, true);
    }
});

test('range requests for another URL keep using the native resource', async () => {
    const h = harness();
    const resource = nativeResource();
    const task = nativeTask(resource, {
        afterInfo: async (task) => {
            const params = { srcUrl: 'https://audio.example/unrelated', start: 0, end: 3 };
            const value = await task.getFileInfoResource.getByteRange(params);
            assert.equal(value.native, true);
            assert.equal(resource.calls[0][1], params);
        },
    });
    h.wrapDownloadTask(task);
    assert.equal((await task.start()).state, 'downloaded');
});

test('manager init hooks native tasks once without changing the player resource', async () => {
    const h = harness();
    const controller = downloaderController();
    const Manager = makeManager(controller);
    const manager = new Manager();
    assert.equal(h.patchOfflineManager(Manager.prototype), true);
    assert.equal(h.patchOfflineManager(Manager.prototype), false);
    const value = {};
    assert.equal(manager.init(value), value);
    const resource = nativeResource();
    const task = nativeTask(resource);
    const downloader = controller.trackManager.downloader;
    assert.equal(downloader.injectTask(task), task);
    assert.equal(downloader.tasks.length, 1);
    assert.notEqual(task.getFileInfoResource, resource);
    const wrapped = task.getFileInfoResource;
    h.hookOfflineDownloader(controller);
    assert.equal(h.wrapDownloadTask(task), false);
    assert.equal(task.getFileInfoResource, wrapped);
    assert.equal((await task.start()).state, 'downloaded');
    assert.equal(h.requests.length, 1);
});

test('controller access hooks already initialized managers, including album and playlist access', async () => {
    for (const getter of ['tracksController', 'albumsController', 'playlistsController', 'artistsController']) {
        const h = harness();
        const controller = downloaderController();
        const Manager = makeManager(controller);
        const manager = new Manager(true);
        h.patchOfflineManager(Manager.prototype);
        assert.ok(manager[getter]);
        const original = nativeResource();
        const task = nativeTask(original);
        controller.trackManager.downloader.injectTask(task);
        assert.notEqual(task.getFileInfoResource, original, getter);
        assert.equal((await task.start()).state, 'downloaded');
    }
});

test('manual offline setting and disconnected network retain native downloaded playback', async () => {
    const h = harness();
    class Provider { async isTrackDownloaded() { return true; } }
    const provider = new Provider();
    h.skipDownloaded({ localFileInfoProvider: provider });
    assert.equal(await provider.isTrackDownloaded('42'), false, 'online playback still selects the replacement');
    h.storage.set('offlineMode', JSON.stringify({ value: true }));
    assert.equal(h.offlineModeEnabled(), true);
    assert.equal(await provider.isTrackDownloaded('42'), true, 'manual offline mode uses the saved file while Wi-Fi remains on');
    h.storage.set('offlineMode', JSON.stringify({ value: true, expires: '2000-01-01T00:00:00.000Z' }));
    assert.equal(h.offlineModeEnabled(), false);
    h.storage.set('offlineMode', 'broken JSON');
    assert.equal(h.offlineModeEnabled(), false);
    h.storage.set('offlineMode', JSON.stringify({ value: false }));
    assert.equal(h.offlineModeEnabled(), false);
    h.navigator.onLine = false;
    assert.equal(h.offlineModeEnabled(), true);
    assert.equal(await provider.isTrackDownloaded('42'), true);
});
