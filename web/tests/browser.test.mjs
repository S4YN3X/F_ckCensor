import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright-core';
import { testNativeControls } from './timeline.mjs';

const music = 'https://music.yandex.ru';
const api = 'https://api.music.yandex.ru';
const raw = 'https://raw.githubusercontent.com';
const id = '70123456';
const id2 = '70123457';
const asset = 'https://s3.spb.sprinthost.ru/s3-1030490/tracks/' + id;
const lyric = raw + '/fcensor-data/FkCensorData/refs/heads/main/lyrics/test.lrc';
const yandex = 'https://media.example.net/original';
const fixtureVersion = 'a'.repeat(64);

const sound = await readFile(new URL('./silence.mp3', import.meta.url));

const ownId = '600000001000001';
const db = {
    format: 1, revision: fixtureVersion, updatedAt: 1, count: 3,
    data: {
        replacements: { [id]: { url: asset }, [id2]: { url: asset + '7' }, [ownId]: { url: asset } },
        meta: {
            tracks: {
                [id]: { title: 'Оригинальный трек', __fckCensor: { lyrics: lyric } },
                [ownId]: { title: 'Свой трек базы', durationMs: 3000, artists: [{ id: 91, name: 'Артист' }] },
            },
            albums: {
                420: { title: 'Оригинальный альбом', volumes: [[id2, id]] },
                421: { title: 'Удалённый альбом', year: 2011, volumes: [[ownId]] },
            },
            artists: {},
            insertions: { 91: { tracks: [{ releaseId: ownId }], albums: [{ releaseId: '420' }, { releaseId: '421' }] } },
            trackAlbums: { [id]: '420', [id2]: '420', [ownId]: '421' },
        },
    },
};

async function launch(profile) {
    const extension = resolve('dist');
    return chromium.launchPersistentContext(profile, {
        channel: 'chromium', headless: true, locale: 'ru-RU',
        args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
    });
}

async function eventually(fn, label, timeout = 12000) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
        const value = await fn();
        if (value) return value;
        await new Promise((done) => setTimeout(done, 100));
    }
    assert.fail(label);
}

const track = { id, title: 'Трек Яндекса', durationMs: 3000, artists: [], albums: [], available: true };
const unlisted = { ...track, id: id2, title: 'Второй трек' };
const file = { trackId: id, transport: 'raw', codec: 'aac', urls: [yandex] };

test('Chrome MV3: оригинальная база, управление, метаданные, защищённые ответы и проигрывание', { timeout: 90000 }, async (t) => {
    const profile = await mkdtemp(join(tmpdir(), 'fkc-chrome-'));
    let context = await launch(profile);
    try {
        const background = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
        const origin = 'chrome-extension://' + new URL(background.url()).hostname;
        const settings = await context.newPage();
        const popup = await context.newPage();
        await popup.goto(origin + '/ui/popup.html');
        const count = await eventually(async () => {
            const status = await background.evaluate(async () => (await chrome.storage.local.get('databaseStatus')).databaseStatus);
            return status?.count;
        }, 'Не загрузился оригинальный список', 30000);
        const first = await background.evaluate(async () => (await chrome.storage.local.get('databaseStatus')).databaseStatus);
        assert.ok(count > 100 && first.revision);
        const source = await background.evaluate(async () => (await chrome.storage.local.get('database')).database.source);
        assert.equal(source, 'https://s3.spb.sprinthost.ru/s3-1030490/list_v2.json');
        await popup.locator('#refresh').click();
        await popup.getByText('Проверили свежую версию базы').waitFor();
        const next = await background.evaluate(async () => (await chrome.storage.local.get('databaseStatus')).databaseStatus);
        assert.ok(next.lastAttempt >= first.lastAttempt);
        const interval = await background.evaluate(async () => (await chrome.alarms.get('refresh-original-list')).periodInMinutes);
        assert.equal(interval, 10);
        await background.evaluate(() => {
            globalThis.fkcNativeFetch = globalThis.fetch;
            globalThis.fetch = () => Promise.reject(new Error('Offline fixture'));
        });
        await popup.locator('#refresh').click();
        await popup.getByText('Используется кэш').waitFor();
        const offline = await background.evaluate(async () => (await chrome.storage.local.get('databaseStatus')).databaseStatus);
        assert.equal(offline.revision, next.revision);
        assert.equal(offline.count, count);
        await background.evaluate(() => { globalThis.fetch = globalThis.fkcNativeFetch; delete globalThis.fkcNativeFetch; });
        await popup.locator('#options').click();
        await eventually(() => context.pages().some((page) => page.url().endsWith('/ui/options.html')), 'Кнопка настроек');
        await settings.goto(origin + '/ui/options.html');
        await settings.locator('#theme').selectOption('dark');
        await eventually(() => popup.locator('html').getAttribute('data-theme').then((value) => value === 'dark'), 'Синхронизация темы');
        if (process.env.FKC_TEST_SCREENSHOT) await popup.locator('main').screenshot({ path: process.env.FKC_TEST_SCREENSHOT });

        if (process.env.FKC_LIVE === '1') {
            const page = await context.newPage();
            await page.goto(music + '/album/27584063/track/51998064', { waitUntil: 'domcontentloaded' });
            await page.locator('h1 [class*="PageHeaderTitle_title__"]').first().waitFor();
            await page.locator('h1 [data-fkc-web-badge], a[href*="51998064"] [data-fkc-web-badge]').first().waitFor({ timeout: 10000 });
            t.diagnostic('Появился значок у трека оригинальной базы на живой странице');
            await page.locator('[data-fkc-play="51998064"]').waitFor({ timeout: 10000 });
            await page.goto(music + '/album/5023378', { waitUntil: 'domcontentloaded' });
            await page.locator('h1 [data-fkc-web-badge]').waitFor({ timeout: 10000 });
            t.diagnostic('Оригинальная запись базы сработала в заголовке живого альбома');
            await page.goto(music + '/artist/218095', { waitUntil: 'domcontentloaded' });
            await page.getByText('Река крови', { exact: true }).first().waitFor({ timeout: 20000 });
            t.diagnostic('Удалённый альбом «Река крови» стоит в штатном списке альбомов');
            // Сохраняем реальный источник MP3, подставляя только страницу для сценария без гостевого баннера.
            const audioPage = music + '/track/51998064?fkc-browser-test=1';
            await page.route(audioPage, (route) => route.fulfill({
                contentType: 'text/html; charset=utf-8',
                headers: { 'content-security-policy': "default-src 'self'; media-src blob:" },
                body: '<!doctype html><h1><span class="PageHeaderTitle_title__test">Трек из живой базы</span></h1>',
            }));
            await page.goto(audioPage);
            await page.getByRole('button', { name: 'Слушать версию из базы', exact: true }).click({ timeout: 10000 });
            await page.waitForFunction(() => document.querySelector('[data-fkc-player] audio')?.currentTime > 0, null, { timeout: 10000 });
            t.diagnostic('Отдельный плеер воспроизвёл реальный MP3 из оригинальной базы в проверочной странице');
            await page.close();
        }

        // Локальные тестовые ответы на штатных маршрутах. Реальная авторизация не используется.
        await background.evaluate(async (fixture) => {
            await chrome.storage.local.set({ database: fixture, databaseStatus: { ...fixture, data: undefined, lastAttempt: Date.now() } });
        }, db);
        // Новый worker обязан прочитать зафиксированный снимок с диска.
        await context.close();
        context = await launch(profile);
        await context.route(music + '/**', async (route) => route.fulfill({
            contentType: 'text/html; charset=utf-8',
            headers: { 'content-security-policy': "default-src 'self'; connect-src https://api.music.yandex.ru blob:; media-src blob: https://media.example.net; img-src 'self' blob: data:" },
            body: '<!doctype html><h1><span class="PageHeaderTitle_title__test">Трек Яндекса</span></h1><div class="PlayerBarDesktopWithBackgroundProgressBar_root__test CommonLayout_playerBar__test"><a class="Meta_albumLink__bar" aria-label="Трек Трек Яндекса" href="/album/420/track/' + id + '"><span class="Meta_title__test">Трек Яндекса</span></a><button type="button" disabled aria-label="Включить текстомузыку">T</button></div><a class="Meta_albumLink__gASh6" href="/album/420/track/' + id2 + '"><span>Второй трек</span></a><audio id="site-audio"></audio><div class="CommonTrack_root__test"><a href="/album/421/track/' + ownId + '">Свой трек базы</a><button type="button" aria-label="Воспроизведение">▶</button></div><div class="ArtistPage_content__test"><section data-test-id="ARTIST_ALBUMS"><a href="/album/420">Релиз Яндекса</a></section></div>',
        }));
        await context.route(api + '/**', async (route) => {
            const req = route.request();
            const url = new URL(req.url());
            const headers = { 'access-control-allow-origin': music, 'access-control-allow-headers': 'authorization, x-yandex-music-multi-auth-user-id, x-yandex-music-client', 'access-control-allow-credentials': 'true' };
            if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
            const version = url.searchParams.get('mode');
            if (url.pathname === '/artists/91/direct-albums') return route.fulfill({ status: 404, headers, json: { error: 'not-found' } });
            if (version === 'denied') return route.fulfill({ status: 403, headers, json: { error: 'forbidden' } });
            const special = url.pathname === '/albums' ? { result: [{ id: 420, title: 'Альбом', trackCount: 2 }, { id: 421, error: 'not-found' }] }
                : url.pathname === '/tracks' ? { result: url.searchParams.get('track-ids')?.split(',').includes(id) ? [track] : [] }
                : url.pathname === '/artists' ? { result: [] }
                : url.pathname === '/artists/91/tracks' ? { pager: { page: 0, perPage: 0, total: 0 } }
                : url.pathname === '/artists/91/blocks/artist-albums' ? { items: [] }
                : url.pathname === '/artists/91/skeletons/artist_web' ? { blocks: [{ type: 'FAMILIAR_YOU_AND_ARTIST_PICK', data: {} }] }
                : null;
            if (special) return route.fulfill({ headers, json: special });
            const body = url.pathname.endsWith('/batch') ? { downloadInfos: [file, { ...file, trackId: id2 }] }
                : url.pathname === '/get-file-info' ? { downloadInfo: version === 'protected' ? {
                    ...file, trackId: url.searchParams.get('trackId'), key: 'fixture-key', transport: 'encraw',
                } : file }
                : url.pathname === '/resources/v2/file-info' ? file
                : url.pathname.endsWith('/lyrics') ? { result: { downloadUrl: yandex, lyricId: 10 } }
                : url.pathname.endsWith('/with-tracks') ? { id: 420, title: 'Альбом', volumes: [[track, unlisted]], trackCount: 2 }
                : url.pathname.startsWith('/search') ? { results: [] }
                : { result: [track, unlisted, { ...track, available: false }] };
            return route.fulfill({ headers, json: body });
        });
        await context.route(asset, (route) => route.fulfill({ body: sound, contentType: 'audio/mpeg', headers: { 'access-control-allow-origin': '*' } }));
        await context.route(asset + '7', (route) => route.abort());
        await context.route(lyric, (route) => route.fulfill({
            headers: { 'access-control-allow-origin': '*' }, contentType: 'text/plain', body: '[ar: Test]\n[00:00.01]Строка',
        }));
        const a = await context.newPage();
        const b = await context.newPage();
        await Promise.all([a, b].map((page) => page.goto(music + '/album/420/track/' + id)));
        for (const page of [a, b]) await page.getByRole('heading', { name: /Оригинальный трек/ }).waitFor();

        await a.locator('a.Meta_albumLink__gASh6 [data-fkc-web-badge]').waitFor({ timeout: 3000 });
        await a.evaluate((id) => history.pushState({}, '', '/track/' + id), id2);
        await a.getByRole('heading', { name: /^Трек Яндекса/ }).waitFor({ timeout: 3000 });
        await a.locator('h1 [data-fkc-web-badge]').waitFor({ timeout: 3000 });
        await a.evaluate((id) => history.replaceState({}, '', '/album/420/track/' + id), id);
        await a.getByRole('heading', { name: /Оригинальный трек/ }).waitFor();
        const get = (page, path, auth = true) => page.evaluate(async ({ url, auth }) => {
            // Веб-клиент авторизуется cookie и передаёт заголовок мультиавторизации.
            const headers = auth === 'cookie' ? { 'X-Yandex-Music-Multi-Auth-User-Id': '1' } : auth ? { Authorization: 'fixture' } : {};
            const response = await fetch(new Request(url, { headers, credentials: 'include' }));
            return response.clone().json();
        }, { url: api + path, auth });
        await testNativeControls({ context, music, asset, id, yandex, get });
        const currentWorker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
        const replacementsBefore = await currentWorker.evaluate(async () => (await chrome.storage.session.get('replacements')).replacements ?? 0);
        const single = '/get-file-info?trackId=' + id;
        assert.match((await get(a, single)).downloadInfo.urls[0], /^blob:/);
        assert.match((await get(b, '/resources/v2/file-info?trackId=' + id)).urls[0], /^blob:/);
        assert.match((await get(b, '/resources/v2/file-info?trackId=' + id, 'cookie')).urls[0], /^blob:/);
        assert.equal((await get(a, single, false)).downloadInfo.urls[0], yandex);
        assert.equal((await get(a, single + '&mode=protected')).downloadInfo.urls[0], yandex);
        await a.getByRole('button', { name: 'Слушать версию из базы', exact: true }).click();
        await a.waitForFunction(() => document.querySelector('[data-fkc-player] audio')?.currentTime > 0);
        assert.equal((await get(a, single + '&mode=protected')).downloadInfo.key, 'fixture-key');
await a.getByRole('button', { name: 'Закрыть плеер F_ckCensor' }).click();
        assert.equal((await get(a, single + '&fromPromoLanding=true')).downloadInfo.urls[0], yandex);
        assert.equal((await get(a, single + '&quality=preview')).downloadInfo.urls[0], yandex);
        assert.deepEqual(await get(a, single + '&mode=denied'), { error: 'forbidden' });
        const batch = await get(a, '/get-file-info/batch?trackIds=' + id + ',' + id2);
        assert.match(batch.downloadInfos[0].urls[0], /^blob:/);
        assert.equal(batch.downloadInfos[1].urls[0], yandex);
        const playlist = await get(a, '/users/1/playlists/3');
        assert.equal(playlist.result[0].title, 'Оригинальный трек');
        assert.equal(playlist.result[1].title, 'Второй трек');
        // Недоступный трек с заменой оживает, как в оригинале.
        assert.equal(playlist.result[2].title, 'Оригинальный трек');
        assert.equal(playlist.result[2].available, true);
        const wave = await get(a, '/rotor/station/user:onyourwave/tracks');
        assert.equal(wave.result[0].title, 'Оригинальный трек');
        const album = await get(a, '/albums/420/with-tracks');
        assert.equal(album.title, 'Оригинальный альбом');
        assert.deepEqual(album.volumes[0].map((entry) => entry.id), [id2, id]);
        assert.equal((await get(a, '/search?text=оригинальный+трек&type=track')).results[0].track.id, id);
        const lyrics = await get(a, '/tracks/' + id + '/lyrics?format=TEXT');
        assert.match(lyrics.result.downloadUrl, /^blob:/);
        const text = (url) => a.evaluate(async (url) => (await fetch(url)).text(), url);
        assert.equal(await text(lyrics.result.downloadUrl), 'Строка');
        const lrc = await get(a, '/tracks/' + id + '/lyrics?format=LRC');
        assert.match(await text(lrc.result.downloadUrl), /\[00:00\.01\]Строка/);

        await a.evaluate(async (url) => {
            const audio = document.querySelector('audio');
            audio.src = url;
            await audio.play();
            audio.pause();
            if (!audio.paused) throw new Error('Pause failed');
            const sought = new Promise((resolve) => audio.addEventListener('seeked', resolve, { once: true }));
            audio.currentTime = 0.75;
            await sought;
            audio.volume = 0.4;
            await audio.play();
            if (Math.abs(audio.volume - 0.4) > 0.01 || audio.currentTime < 0.7 || audio.paused) throw new Error('Controls failed');
            audio.pause();
        }, batch.downloadInfos[0].url);
        const testPopup = await context.newPage();
        await testPopup.goto(origin + '/ui/popup.html');
        await eventually(() => testPopup.locator('#replacements').textContent().then((text) => Number(text) > replacementsBefore), 'Счётчик запущенной замены');

        const testOptions = await context.newPage();
        await testOptions.goto(origin + '/ui/options.html');
        const follow = testOptions.getByRole('switch', { name: 'Синхронизация MP3' });
        assert.equal(await follow.isChecked(), true);
        await follow.check();
        const protectedFile = await get(a, single + '&mode=protected');
        assert.deepEqual(protectedFile.downloadInfo, { ...file, key: 'fixture-key', transport: 'encraw' });
        assert.equal(await a.locator('[data-fkc-follow-audio]').count(), 0);
        const startSite = (title, repeats = 1) => a.evaluate(async ({ bytes, title, repeats }) => {
            const audio = document.querySelector('#site-audio');
            window.fkcAttempted = 0;
            const watcher = new MutationObserver((records) => {
                for (const record of records) {
                    if ([...record.addedNodes].some((node) => node.matches?.('[data-fkc-follow-audio]'))) window.fkcAttempted++;
                }
            });
            watcher.observe(document.body, { childList: true });
            setTimeout(() => watcher.disconnect(), 2000);
            navigator.mediaSession.metadata = new MediaMetadata({ title });
            audio.src = URL.createObjectURL(new Blob(Array.from({ length: repeats }, () => new Uint8Array(bytes)), { type: 'audio/mpeg' }));
            await audio.play();
        }, { bytes: Array.from(sound), title, repeats });
        await startSite('Другой трек');
        await a.waitForTimeout(250);
        assert.equal(await a.locator('[data-fkc-follow-audio]').count(), 0);
        await startSite('Оригинальный трек', 2);
        await a.waitForFunction(() => document.querySelector('#site-audio').duration > 5);
        await a.waitForFunction(() => window.fkcAttempted > 0, null, { timeout: 3000 });
        await eventually(() => a.locator('[data-fkc-follow-audio]').count().then((count) => count === 0), 'Возврат при разной длительности');
        assert.equal(await a.locator('#site-audio').evaluate((media) => media.muted || Object.hasOwn(media, 'muted')), false);
        // Короткая длительность фикстуры считается превью: плеер расширения её не перехватывает.
        assert.equal(await a.locator('[data-fkc-player]').count(), 0);
        // Отличающаяся длительность и одна ссылка без подтверждения трека недостаточны.
        await startSite('', 17);
        await a.waitForFunction(() => window.fkcAttempted > 0, null, { timeout: 3000 });
        await a.locator('[data-fkc-follow-audio]').waitFor({ state: 'detached', timeout: 5000 });
        assert.equal(await a.locator('[data-fkc-player]').count(), 0);
        const site = a.locator('#site-audio');
        assert.deepEqual(await site.evaluate((media) => [media.paused, media.muted, Object.hasOwn(media, 'muted')]), [false, false, false]);
        await startSite('Оригинальный трек');
        await a.waitForFunction(() => {
            const alt = document.querySelector('[data-fkc-follow-audio]');
            const site = document.querySelector('#site-audio');
            return alt && !alt.paused && Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted').get.call(site) && !site.muted;
        }, null, { timeout: 8000 });
        await a.locator('#site-audio').evaluate((media) => {
            media.pause();
            media.currentTime = 0.75;
            media.playbackRate = 1.25;
            media.volume = 0.35;
            media.muted = true;
        });
        await a.waitForFunction(() => {
            const alt = document.querySelector('[data-fkc-follow-audio]');
            return alt?.paused && Math.abs(alt.currentTime - 0.75) < 0.15 && alt.playbackRate === 1.25 && alt.volume === 0.35 && alt.muted;
        });
        await a.locator('#site-audio').evaluate((media) => { media.muted = false; return media.play(); });
        await a.waitForFunction(() => {
            const alt = document.querySelector('[data-fkc-follow-audio]');
            return alt && !alt.muted && !alt.paused;
        });
        await a.evaluate((next) => {
            const link = document.querySelector('[class*="PlayerBarDesktop"] a');
            link.href = '/album/420/track/' + next;
            link.textContent = 'Второй трек';
            navigator.mediaSession.metadata = new MediaMetadata({ title: 'Второй трек' });
        }, id2);
        await a.locator('[data-fkc-follow-audio]').waitFor({ state: 'detached', timeout: 3000 });
        assert.deepEqual(await a.locator('#site-audio').evaluate((media) => [media.muted, media.paused]), [false, false]);
        await get(a, '/get-file-info?trackId=' + id2 + '&mode=protected');
        const missingAudio = a.waitForRequest(asset + '7', { timeout: 5000 });
        await startSite('Второй трек');
        await missingAudio;
        await a.waitForTimeout(500);
        assert.equal(await a.locator('[data-fkc-follow-audio]').count(), 0);
        assert.deepEqual(await a.locator('#site-audio').evaluate((media) => [media.muted, media.paused]), [false, false]);
        // Панель плеера обновляется после события playing: синхронизация подхватывает трек при следующей сверке.
        await a.evaluate(() => { document.querySelector('[class*="PlayerBarDesktop"] a').href = '/album/420/track/1'; });
        await startSite('Оригинальный трек');
        await a.waitForTimeout(400);
        assert.equal(await a.locator('[data-fkc-follow-audio]').count(), 0);
        await a.evaluate((id) => {
            document.querySelector('[class*="PlayerBarDesktop"] a').href = '/album/420/track/' + id;
        }, id);
        await a.locator('[data-fkc-follow-audio]').waitFor({ state: 'attached', timeout: 4000 });
        await follow.uncheck();
        await a.locator('[data-fkc-follow-audio]').waitFor({ state: 'detached', timeout: 3000 });
        assert.deepEqual(await a.locator('#site-audio').evaluate((media) => [media.muted, media.paused, Object.hasOwn(media, 'muted')]), [false, false, false]);
        await a.locator('#site-audio').evaluate((media) => { media.pause(); media.volume = 1; media.playbackRate = 1; });

        await a.evaluate(() => {
            history.pushState({}, '', '/track/70123457');
        });
        await a.getByRole('heading', { name: /^Трек Яндекса/ }).waitFor({ timeout: 3000 });
        await a.evaluate((id) => history.replaceState({}, '', '/album/420/track/' + id), id);
        await a.getByRole('heading', { name: /Оригинальный трек/ }).waitFor();
        await a.reload();
        await a.getByText('Оригинальный трек').first().waitFor();
        await a.evaluate(() => history.pushState({}, '', '/artist/91'));
        // Профиль исполнителя: удалённые релизы добавляются в штатные блоки ответов API.
        const blocks = await get(a, '/artists/91/blocks/artist-albums');
        assert.deepEqual(blocks.items.map((item) => item.data.album.title).sort(), ['Оригинальный альбом', 'Удалённый альбом']);
        const skeleton = await get(a, '/artists/91/skeletons/artist_web');
        assert.deepEqual(skeleton.blocks.map((block) => block.type), ['ARTIST_POPULAR_TRACKS_AND_RELEASES', 'FAMILIAR_YOU_AND_ARTIST_PICK', 'ARTIST_ALBUMS']);
        // 404 на список альбомов не должен ломать профиль: отдаётся список, дополненный базой.
        const direct = await a.evaluate(async (url) => (await fetch(url)).status, api + '/artists/91/direct-albums');
        assert.equal(direct, 200);
        // Кнопка текста штатной панели включается, когда текст есть в базе.
        const lyricsButton = a.getByRole('button', { name: 'Включить текстомузыку' });
        await eventually(() => lyricsButton.isEnabled(), 'Кнопка текста в штатной панели');
        await lyricsButton.click();
        await a.locator('[data-fkc-lyrics] p').getByText('Строка').waitFor();
        await a.getByRole('button', { name: 'Закрыть текст' }).click();
        const popular = await get(a, '/artists/91/tracks');
        assert.deepEqual(popular.tracks.map((entry) => entry.title), ['Свой трек базы']);
        assert.equal(popular.pager.total, 1);
        const found = await get(a, '/search/instant/mixed?text=свой+трек&type=track,album&page=0');
        assert.deepEqual(found.results.map((entry) => entry.track?.id), [Number(ownId)]);
        const gone = await get(a, '/search/instant/mixed?text=удаленный&type=album&page=0');
        assert.deepEqual(gone.results.map((entry) => entry.album?.title), ['Удалённый альбом']);
        // Штатная кнопка в строке удалённого трека открывает плеер расширения.
        await a.getByRole('button', { name: 'Воспроизведение' }).click();
        await a.waitForFunction(() => document.querySelector('[data-fkc-player] audio')?.currentTime > 0);
        await a.getByRole('button', { name: 'Закрыть плеер F_ckCensor' }).click();

        // Сообщение о цензуре: очереди подменены, наружу ничего не уходит.
        const worker = context.serviceWorkers()[0];
        await worker.evaluate(() => {
            globalThis.fkcReports = [];
            globalThis.fetch = async (url, init) => {
                if (!String(url).includes('supabase.co')) throw new Error('Offline fixture');
                globalThis.fkcReports.push({ host: new URL(url).hostname, body: JSON.parse(init.body) });
                return new Response('', { status: 201 });
            };
        });
        await a.evaluate(() => history.pushState({}, '', '/track/999'));
        await a.getByRole('button', { name: 'Сообщить о цензуре' }).click();
        await a.locator('.fkc-overlay textarea').fill('0:45 запикано слово');
        await a.getByRole('button', { name: 'Отмена' }).click();
        assert.equal(await worker.evaluate(() => globalThis.fkcReports.length), 0);
        await a.getByRole('button', { name: 'Сообщить о цензуре' }).click();
        await a.locator('.fkc-overlay textarea').fill('0:45 запикано слово');
        await a.evaluate(() => document.querySelector('.fkc-overlay .fkc-primary').click());
        assert.equal(await worker.evaluate(() => globalThis.fkcReports.length), 0);
        await a.locator('.fkc-overlay').getByRole('button', { name: 'Отправить' }).click();
        await a.getByRole('button', { name: 'Уже отправлено' }).waitFor();
        const sent = await worker.evaluate(() => globalThis.fkcReports);
        assert.equal(sent.length, 2);
        assert.deepEqual(sent[0].body, { track_id: 999, type: 'track', replaced: false });
        assert.equal(sent[1].body.comment, '0:45 запикано слово');
        await a.evaluate((id) => history.replaceState({}, '', '/album/420/track/' + id), id);
        await testPopup.getByRole('switch', { name: 'Подмены' }).uncheck();
        for (const page of [a, b]) {
            await page.getByRole('heading', { name: 'Трек Яндекса' }).waitFor();
            assert.equal((await get(page, single)).downloadInfo.urls[0], yandex);
        }
        t.diagnostic('Проверены две вкладки, перезапуск, переключатель, плейлист, альбом, поиск, LRC, очередь, pause/seek/volume');
    } finally {
        await context.close();
        await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
});








