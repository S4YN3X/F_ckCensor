import assert from 'node:assert/strict';

// Разные частоты позволяют отличить воспроизводимую версию от исходной.
function tone(seconds, hz) {
    const rate = 8000;
    const length = Math.round(seconds * rate);
    const wav = Buffer.alloc(44 + length);
    wav.write('RIFF');
    wav.writeUInt32LE(36 + length, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(rate, 24);
    wav.writeUInt32LE(rate, 28);
    wav.writeUInt16LE(1, 32);
    wav.writeUInt16LE(8, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(length, 40);
    for (let i = 0; i < length; i++) wav[44 + i] = 128 + Math.round(32 * Math.sin(i * hz * 2 * Math.PI / rate));
    return wav;
}

async function testTimeline(page, selector, siteSeconds, fileSeconds) {
    const site = page.locator(selector);
    await page.waitForFunction(selector => {
        const site = document.querySelector(selector);
        const alt = document.querySelector('[data-fkc-follow-audio]');
        const muted = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted');
        return alt && !alt.paused && !alt.muted && muted.get.call(site) && !site.muted && !site.paused;
    }, selector, { timeout: 3500 });
    assert.equal(await page.locator('[data-fkc-player]').count(), 0);
    const rates = await site.evaluate(media => {
        const native = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'playbackRate');
        const alt = document.querySelector('[data-fkc-follow-audio]');
        return [media.duration, alt.duration, media.playbackRate, native.get.call(media), alt.playbackRate];
    });
    assert.ok(Math.abs(rates[0] - siteSeconds) < 0.02);
    assert.ok(Math.abs(rates[1] - fileSeconds) < 0.02);
    assert.equal(rates[2], 1);
    assert.ok(Math.abs(rates[3] - siteSeconds / fileSeconds) < 0.001);
    assert.ok(Math.abs(rates[4] - 1) < 0.001);
    // Уход из полноэкранной «Волны» на страницу альбома меняет панель в DOM.
    await page.evaluate(() => {
        const wave = document.querySelector('[data-test-id="VIBE_PLAYERBAR"]');
        if (!wave) return;
        const link = document.createElement('a');
        link.href = location.href;
        link.textContent = 'Трек Яндекса';
        history.pushState({}, '', '/album/420');
        const bar = document.createElement('div');
        bar.className = 'CommonLayout_playerBar__test';
        bar.append(link);
        wave.replaceWith(bar);
    });
    await site.evaluate(media => {
        media.pause();
        media.currentTime = media.duration / 2;
        media.volume = 0.35;
        media.playbackRate = 1.25;
        media.muted = true;
    });
    await page.waitForFunction(() => {
        const alt = document.querySelector('[data-fkc-follow-audio]');
        return alt?.paused && Math.abs(alt.currentTime - alt.duration / 2) < 0.05
            && alt.playbackRate === 1.25 && alt.volume === 0.35 && alt.muted;
    }, null, { timeout: 2500 });
    await site.evaluate(media => {
        media.muted = false;
        return media.play();
    });
    await page.waitForFunction(() => {
        const alt = document.querySelector('[data-fkc-follow-audio]');
        return alt && !alt.paused && !alt.muted && alt.currentTime - alt.duration / 2 > 0.35;
    }, null, { timeout: 2500 });
    const error = await site.evaluate(media => {
        const alt = document.querySelector('[data-fkc-follow-audio]');
        return Math.abs(media.currentTime / media.duration * alt.duration - alt.currentTime);
    });
    assert.ok(error < 0.15, 'После перемотки расхождение ' + error);
    assert.equal(await page.locator('[data-fkc-player]').count(), 0);
    await site.evaluate(media => {
        const alt = document.querySelector('[data-fkc-follow-audio]');
        window.timeline = [];
        alt.addEventListener('ended', () => window.timeline.push('replacement'));
        media.addEventListener('ended', () => window.timeline.push('site'));
        media.currentTime = media.duration - 1.5;
    });
    await page.waitForFunction(() => window.timeline.includes('site'), null, { timeout: 4000 });
    await page.locator('[data-fkc-follow-audio]').waitFor({ state: 'detached', timeout: 1000 });
    const result = await page.evaluate(() => window.timeline);
    assert.deepEqual(result, ['replacement', 'site']);
    assert.deepEqual(await site.evaluate(media => [
        media.ended, media.muted, media.playbackRate, Object.hasOwn(media, 'muted'), Object.hasOwn(media, 'playbackRate'),
    ]), [true, false, 1.25, false, false]);
    await site.evaluate(media => { media.playbackRate = 1; media.volume = 1; });
}

export async function testNativeControls({ context, music, asset, id, yandex, get }) {
    const page = await context.newPage();
    try {
        const replacement = tone(214.077, 440);
        await page.route(asset, route => route.fulfill({
            body: replacement, contentType: 'audio/wav', headers: { 'access-control-allow-origin': '*' },
        }));
        const original = tone(210, 220);
        await page.route(yandex + '**', route => {
            const range = route.request().headers().range;
            const start = Number(range?.match(/^bytes=(\d+)-/)?.[1] ?? 0);
            const headers = { 'accept-ranges': 'bytes' };
            if (range) headers['content-range'] = 'bytes ' + start + '-' + (original.length - 1) + '/' + original.length;
            return route.fulfill({ status: range ? 206 : 200, body: original.subarray(start), contentType: 'audio/wav', headers });
        });
        const path = '/get-file-info?trackId=' + id + '&mode=protected';
        const open = async () => {
            await page.goto(music + '/album/420/track/' + id);
            await page.getByRole('heading', { name: /Оригинальный трек/ }).waitFor();
            const info = await get(page, path, 'cookie');
            assert.equal(info.downloadInfo.transport, 'encraw');
            assert.equal(info.downloadInfo.urls[0], yandex);
            assert.equal(info.downloadInfo.key, 'fixture-key');
        };
        await open();
        await page.evaluate(async src => {
            const bar = document.querySelector('[class*="CommonLayout_playerBar"]');
            bar.className = '';
            bar.dataset.testId = 'VIBE_PLAYERBAR';
            bar.innerHTML = '<div data-test-id="VIBE_PLAYERBAR_TRACK_NAME">Трек Яндекса</div>';
            const audio = document.querySelector('#site-audio');
            audio.src = src + '?vsid=test&source_index=0#t=0';
            await audio.play();
        }, yandex);
        await page.locator('[data-fkc-wave-badge]').waitFor({ state: 'visible', timeout: 3500 });
        await testTimeline(page, '#site-audio', 210, 214.077);
        await open();
        await page.evaluate(async data => {
            const audio = document.querySelector('#site-audio');
            navigator.mediaSession.metadata = new MediaMetadata({ title: 'Оригинальный трек' });
            audio.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type: 'audio/wav' }));
            await audio.play();
        }, tone(225, 220).toString('base64'));
        await testTimeline(page, '#site-audio', 225, 214.077);
    } finally { await page.close(); }
}
