import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../src/adapters/follow-player.js', import.meta.url), 'utf8');

class Media extends EventTarget {
    static HAVE_FUTURE_DATA = 3;
    #muted = false;
    currentSrc = 'track';
    currentTime = 0;
    duration = 180;
    paused = false;
    readyState = 1;
    seeking = false;
    #rate = 1;
    get playbackRate() { return this.#rate; }
    set playbackRate(value) { this.#rate = value; }
    volume = 1;
    get muted() { return this.#muted; }
    set muted(value) { this.#muted = value; }
    setAttribute() {}
    removeAttribute() {}
    load() {}
    remove() {}
    pause() { this.paused = true; }
}

test('подмена ждёт позиционирования и исправляет небольшой дрейф без перемотки', async () => {
    const site = new Media();
    site.currentTime = 20;
    const audio = new Media();
    audio.paused = true;
    audio.seeking = true;
    let played = 0;
    const createFollower = runInNewContext(source + '\ncreatePlaybackFollower', {
        HTMLMediaElement: Media, AbortController, setTimeout, clearTimeout, Event, performance,
        document: { createElement: () => audio, body: { append() {} } },
    });
    const follower = createFollower({
        track: () => ({ id: '1' }),
        load: () => 'blob:replacement',
        nativePlay: async function () {
            played++;
            this.paused = false;
        },
        onPlaying() {},
    });
    try {
        follower.observe(site);
        await follower.follow(site);
        audio.dispatchEvent(new Event('loadedmetadata'));
        assert.equal(audio.currentTime, 20);
        assert.equal(played, 0);
        assert.equal(site.muted, false);

        audio.readyState = 3;
        audio.dispatchEvent(new Event('canplay'));
        assert.equal(played, 0);
        audio.seeking = false;
        audio.dispatchEvent(new Event('seeked'));
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(played, 1);
        assert.equal(Object.hasOwn(site, 'muted'), true);

        site.currentTime = 20.25;
        site.dispatchEvent(new Event('ratechange'));
        assert.equal(audio.currentTime, 20);
        assert.equal(audio.playbackRate, 1.02);

        site.currentTime = 19.75;
        site.dispatchEvent(new Event('ratechange'));
        assert.equal(audio.currentTime, 20);
        assert.equal(audio.playbackRate, 0.98);

        site.currentTime = 20.01;
        site.dispatchEvent(new Event('ratechange'));
        assert.equal(audio.playbackRate, 1);

        site.currentTime = 50;
        site.dispatchEvent(new Event('seeked'));
        assert.equal(audio.currentTime, 50);
        assert.equal(audio.playbackRate, 1);
    } finally {
        follower.stop();
    }
});

test('короткий переход сохраняет громкость пользователя и восстанавливает её при остановке', async () => {
    class VolumeMedia extends Media {
        constructor() {
            super();
            delete this.volume;
        }
    }
    const volumeLevels = new WeakMap();
    Object.defineProperty(Media.prototype, 'volume', {
        configurable: true,
        get() { return volumeLevels.get(this) ?? 1; },
        set(value) { volumeLevels.set(this, value); },
    });
    try {
        const site = new VolumeMedia();
        const audio = new VolumeMedia();
        const nativeVolume = Object.getOwnPropertyDescriptor(Media.prototype, 'volume');
        site.volume = 0.8;
        audio.readyState = 3;
        let frame;
        const createFollower = runInNewContext(source + '\ncreatePlaybackFollower', {
            HTMLMediaElement: Media, AbortController, setTimeout, clearTimeout, Event,
            performance: { now: () => 0 },
            requestAnimationFrame: (callback) => { frame = callback; return 1; },
            cancelAnimationFrame: () => { frame = undefined; },
            document: { createElement: () => audio, body: { append() {} } },
        });
        const follower = createFollower({
            track: () => ({ id: '1' }),
            load: () => 'blob:replacement',
            nativePlay: async () => {},
            onPlaying() {},
        });
        try {
            await follower.follow(site);
            audio.dispatchEvent(new Event('loadedmetadata'));
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(audio.volume, 0);
            frame(32);
            assert.equal(nativeVolume.get.call(site), 0.4);
            assert.equal(audio.volume, 0.4);
            assert.equal(site.volume, 0.8);
            site.volume = 0.6;
            assert.equal(audio.volume, 0.3);
            follower.stop();
            assert.equal(frame, undefined);
            assert.equal(Object.hasOwn(site, 'volume'), false);
            assert.equal(site.volume, 0.6);
            assert.equal(site.muted, false);
        } finally {
            follower.stop();
        }
    } finally {
        delete Media.prototype.volume;
    }
});

test('подмена ждёт уточнения длительности штатного потока', async () => {
    const site = new Media();
    site.duration = 210;
    const audio = new Media();
    audio.duration = 214.077;
    audio.readyState = 3;
    let played = 0;
    const createFollower = runInNewContext(source + '\ncreatePlaybackFollower', {
        HTMLMediaElement: Media, AbortController, setTimeout, clearTimeout, Event, performance,
        document: { hidden: true, createElement: () => audio, body: { append() {} } },
    });
    const follower = createFollower({
        track: () => ({ id: '1' }),
        load: () => 'blob:replacement',
        nativePlay: async () => { played++; },
        onPlaying() {},
    });
    try {
        await follower.follow(site);
        audio.dispatchEvent(new Event('loadedmetadata'));
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(played, 0);
        assert.equal(site.paused, false);
        assert.equal(Object.hasOwn(site, 'muted'), false);

        site.duration = 214;
        site.dispatchEvent(new Event('durationchange'));
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(played, 1);
        assert.equal(follower.playingTrack(site), '1');
    } finally {
        follower.stop();
    }
});

function timelineFixture(duration, candidate = { fromStream: true }) {
    const site = new Media();
    site.duration = duration;
    const audio = new Media();
    audio.duration = 214.077;
    audio.readyState = 3;
    audio.paused = true;
    const createFollower = runInNewContext(source + '\ncreatePlaybackFollower', {
        HTMLMediaElement: Media, AbortController, setTimeout, clearTimeout, Event, performance,
        document: { hidden: true, createElement: () => audio, body: { append() {} } },
    });
    const follower = createFollower({
        track: () => ({ id: '36244992', ...candidate }),
        load: () => 'blob:replacement',
        nativePlay: async function () { this.paused = false; },
        onPlaying() {},
    });
    follower.observe(site);
    const start = async () => {
        await follower.follow(site);
        audio.dispatchEvent(new Event('loadedmetadata'));
        await new Promise(resolve => setImmediate(resolve));
    };
    const native = key => Object.getOwnPropertyDescriptor(Media.prototype, key).get.call(site);
    return { site, audio, follower, start, native };
}

test('на шкале «Волны» середина трека соответствует середине замены, скорость звука выбирает пользователь', async t => {
    const { site, audio, follower, start, native } = timelineFixture(210);
    t.after(() => follower.stop());
    site.currentTime = 105;
    await start();
    assert.equal(follower.playingTrack(site), '36244992');
    assert.equal(native('muted'), true);
    assert.equal(site.muted, false);
    assert.ok(Math.abs(audio.currentTime - audio.duration / 2) < 0.001);
    assert.equal(audio.playbackRate, 1);
    assert.equal(native('playbackRate'), site.duration / audio.duration);
    site.playbackRate = 1.25;
    audio.currentTime -= 0.25;
    site.dispatchEvent(new Event('timeupdate'));
    assert.equal(site.playbackRate, 1.25);
    assert.equal(audio.playbackRate, 1.25);
    site.duration = 225;
    site.dispatchEvent(new Event('durationchange'));
    assert.equal(native('playbackRate'), site.duration / audio.duration * 1.25);
    assert.ok(Math.abs(audio.currentTime - site.currentTime / 225 * audio.duration) < 0.001);
    site.duration = audio.duration;
    site.dispatchEvent(new Event('durationchange'));
    assert.equal(Object.hasOwn(site, 'playbackRate'), false);
    assert.equal(site.playbackRate, 1.25);
    assert.equal(audio.currentTime, site.currentTime);
});

test('конец замены завершает штатный трек без возврата звука оригинала', async t => {
    const { site, audio, follower, start, native } = timelineFixture(225, { confirmedBlob: true });
    t.after(() => follower.stop());
    await start();
    site.currentTime = 224.93;
    audio.ended = true;
    audio.dispatchEvent(new Event('ended'));
    assert.equal(site.currentTime, 225);
    assert.equal(native('muted'), true);
    site.dispatchEvent(new Event('ended'));
    assert.equal(follower.following(site), false);
    assert.equal(site.muted, false);
    assert.equal(site.playbackRate, 1);
    assert.equal(Object.hasOwn(site, 'playbackRate'), false);
});

test('смена источника, сбой замены и отключение режима возвращают настройки плеера', async () => {
    for (const reason of ['source', 'error', 'stop']) {
        const { site, audio, follower, start, native } = timelineFixture(185);
        await start();
        site.playbackRate = 1.5;
        site.muted = true;
        if (reason === 'source') {
            site.currentSrc = 'next';
            follower.refresh();
        } else if (reason === 'error') audio.dispatchEvent(new Event('error'));
        else follower.stop();
        assert.equal(audio.paused, true);
        assert.equal(native('muted'), true);
        assert.equal(native('playbackRate'), 1.5);
        assert.equal(Object.hasOwn(site, 'muted'), false);
        assert.equal(Object.hasOwn(site, 'playbackRate'), false);
        audio.ended = true;
        audio.dispatchEvent(new Event('ended'));
        assert.equal(site.currentTime, 0);
    }
});

test('разная длина при превью или неопознанном источнике не включает замену', async t => {
    for (const [seconds, candidate] of [[30, { fromStream: true }], [210, {}]]) {
        const { site, audio, follower, start, native } = timelineFixture(seconds, candidate);
        t.after(() => follower.stop());
        await start();
        assert.equal(native('muted'), false);
        assert.equal(site.playbackRate, 1);
        assert.equal(audio.paused, true);
        assert.equal(follower.playingTrack(site), undefined);
    }
});
