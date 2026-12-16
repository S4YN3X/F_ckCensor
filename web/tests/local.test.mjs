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
const asset = raw + '/fcensor-data/FkCensorData_01/refs/heads/main/tracks/' + id;
const lyric = raw + '/fcensor-data/FkCensorData/refs/heads/main/lyrics/test.lrc';
const yandex = 'https://media.example.net/original';
const waveStream = 'https://media.example.net/wave?sig=example';
const previousStream = 'https://media.example.net/previous';
const previousId = '70123458';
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


test('Собранные скрипты с локальным API Chrome', async () => {
    const browser = await chromium.launch({executablePath:process.env.CHROMIUM || undefined});
    const context = await browser.newContext();
    context.setDefaultTimeout(6000);
    context.on('page', p=>p.on('pageerror', e=>console.error(e)));
    try {
        const base = 'https://raw.githubusercontent.com/fcensor-data/FkCensorData/main/covers/';
        for (let i=1;i<=101;i++) db.data.meta.albums[1000+i]={coverUri:base+i+'.jpg'};
        const css = await readFile('dist/artist-albums.css','utf8');
        const scripts = await Promise.all(['main.js','content.js','report.js'].map(name=>readFile('dist/'+name,'utf8')));
        await context.addInitScript({content: `
            window.chrome = window.chrome || {};
            const fixture = ${JSON.stringify(db)};
            const listeners = [];
            const reports = {};
            window.sentReports = [];
            chrome.storage = {
                onChanged: { addListener: fn => listeners.push(fn) },
                local: { get: async keys => keys === 'database'
                    ? { database: fixture } : { 'setting:enabled': options.enabled, reports } },
            };
            let options = {enabled:true,followAudio:true,downloadTimeout:10};
            window.updateSettings = values => {Object.assign(options, values); listeners.forEach(fn=>fn({'setting:enabled':{}},'local'));};
            chrome.runtime = { id: 'test', sendMessage: async msg => {
                if (msg.type !== 'report') return { ok: true, data: { ...options, revision: fixture.revision, data: fixture.data } };
                window.sentReports.push(msg);
                const key = (msg.wrong ? 'track-wrong' : msg.kind) + '_' + msg.id;
                reports[key] = msg.wrong ? fixture.data.replacements[msg.id].url : '';
                return { ok: true, data: true };
            } };
            ${scripts.join('\n;')}
        `});
        await context.route(music + '/**', async (route) => route.fulfill({
            contentType: 'text/html; charset=utf-8',
            headers: { 'content-security-policy': "default-src 'self'; style-src 'unsafe-inline'; connect-src https://api.music.yandex.ru https://raw.githubusercontent.com blob:; media-src blob: https://media.example.net; img-src 'self' blob: data:" },
            body: '<!doctype html><style>'+css+'</style><h1><span class="PageHeaderTitle_title__test">Трек Яндекса</span></h1><div class="PlayerBarDesktopWithBackgroundProgressBar_root__test CommonLayout_playerBar__test"><a class="Meta_albumLink__bar" aria-label="Трек Трек Яндекса" href="/album/420/track/' + id + '"><span class="Meta_title__test">Трек Яндекса</span></a><button type="button" disabled aria-label="Включить текстомузыку">T</button></div><a class="Meta_albumLink__gASh6" href="/album/420/track/' + id2 + '"><span>Второй трек</span></a><audio id="site-audio"></audio><div class="CommonTrack_root__test"><a href="/album/421/track/' + ownId + '">Свой трек базы</a><button type="button" aria-label="Воспроизведение">▶</button></div><div class="ArtistPage_content__test"><section data-test-id="ARTIST_ALBUMS"><a href="/album/420">Релиз Яндекса</a></section></div>',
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
            if (version === 'wave-batch') return route.fulfill({ headers, json: { downloadInfos: [
                { ...file, trackId: id2, urls: [yandex + '-other'], transport: 'encraw' },
                { ...file, trackId: id, urls: [waveStream], transport: 'encraw' },
            ] } });
            const body = url.pathname.endsWith('/batch') ? { downloadInfos: [file, { ...file, trackId: id2 }] }
                : version === 'raw-previous' ? { downloadInfo: { ...file, trackId: previousId, urls: [previousStream] } }
                : url.pathname === '/get-file-info' ? { downloadInfo: ['protected', 'wave', 'previous'].includes(version) ? {
                    ...file, trackId: url.searchParams.get('trackId'), key: 'fixture-key', transport: 'encraw',
                    urls: [version === 'wave' ? waveStream : version === 'previous' ? previousStream : yandex],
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
        await context.route('https://media.example.net/wave?**', (route) => route.fulfill({ body: sound, contentType: 'audio/mpeg' }));
        await context.route(previousStream, (route) => route.fulfill({ body: sound, contentType: 'audio/mpeg' }));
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
        // Меню с закреплением доступно ещё до playing. У кнопки перехода нет href.
        await a.goto(music + '/home');
        await a.evaluate(trackId => {
            const wave = document.createElement('section');
            wave.className = 'VibePlayerBar_root__test';
            wave.innerHTML = '<div data-test-id="VIBE_PLAYERBAR_TRACK_NAME">Текущий трек</div>'
                + '<button id="wave-menu-button" aria-controls="wave-popup">Ещё</button>';
            const popup = document.createElement('div');
            popup.id = 'wave-popup';
            popup.setAttribute('role', 'menu');
            popup.setAttribute('aria-labelledby', 'wave-menu-button');
            const list = document.createElement('div');
            list.dataset.testId = 'VIBE_CONTEXT_MENU';
            list.innerHTML = '<div><button data-test-id="VIBE_CONTEXT_MENU_PIN_ITEM">Закрепить Мою волну</button></div>'
                + '<button>Поделиться</button><button data-test-id="TRACK_CONTEXT_MENU_NAVIGATE_TO_TRACK">'
                + '<svg width="16" height="16"></svg>Перейти к треку</button><button>Перейти к альбому</button>';
            list.__reactProps$fixture = { children: [[[], [
                { key: 'navigate-to-album', props: { albumId: '420' } },
                { key: 'navigate-to-track', props: { trackId: Number(trackId) } },
            ]]] };
            popup.append(list);
            document.body.append(wave, popup);
        }, previousId);
        const pinnedMenu = a.locator('#wave-popup');
        const pinnedReport = pinnedMenu.getByRole('menuitem', { name: 'Сообщить о цензуре', exact: true });
        await pinnedReport.waitFor();
        assert.equal(await pinnedReport.getAttribute('data-fkc-wave-report'), previousId);
        assert.equal(await pinnedReport.evaluate(item => item.nextElementSibling.textContent), 'Перейти к треку');
        await pinnedReport.click();
        await a.locator('.fkc-dialog textarea').fill('До запуска трека');
        await a.locator('.fkc-dialog').getByRole('button', { name: 'Отправить' }).click();
        const firstReport = await a.evaluate(() => window.sentReports[0]);
        assert.equal(firstReport.id, previousId);
        assert.equal(firstReport.title, 'Текущий трек');
        // Отдельное всплывающее меню может не иметь контейнера с data-test-id.
        await pinnedMenu.evaluate((menu, trackId) => {
            const list = menu.firstElementChild;
            list.removeAttribute('data-test-id');
            list.querySelector('[data-test-id="VIBE_CONTEXT_MENU_PIN_ITEM"]').removeAttribute('data-test-id');
            menu.removeAttribute('aria-labelledby');
            delete list.__reactProps$fixture;
            const link = document.createElement('a');
            link.href = '/album/420/track/' + trackId;
            link.textContent = 'Перейти к треку';
            list.querySelector('[data-test-id="TRACK_CONTEXT_MENU_NAVIGATE_TO_TRACK"]').replaceWith(link);
        }, id);
        await pinnedMenu.getByRole('menuitem', { name: 'В замене цензура' }).waitFor();
        assert.equal(await pinnedMenu.locator('[data-fkc-wave-report]').count(), 1);
        assert.equal(await pinnedMenu.locator('[data-fkc-wave-report]').getAttribute('data-fkc-wave-report'), id);
        await pinnedMenu.evaluate(menu => {
            menu.querySelector('a').removeAttribute('href');
            menu.setAttribute('aria-labelledby', 'wave-menu-button');
            menu.querySelector('button').remove();
            menu.querySelector('a').replaceWith(Object.assign(document.createElement('button'), { textContent: 'Перейти к треку' }));
        });
        await pinnedReport.click();
        await a.locator('.fkc-toast').filter({ hasText: 'Не удалось определить трек' }).waitFor();
        assert.equal(await a.locator('.fkc-dialog').count(), 0);
        assert.equal(await a.evaluate(() => window.sentReports.length), 1);
        // Полноэкранная «Моя волна»: название без ссылки, параметры CDN и два аудиоэлемента.
        await a.goto(music + '/home');
        await a.evaluate(() => {
            document.querySelector('[class*="PlayerBarDesktop"]').remove();
            const wave = document.createElement('section');
            wave.dataset.testId = 'VIBE_PLAYERBAR';
            const title = document.createElement('div');
            title.dataset.testId = 'VIBE_PLAYERBAR_TRACK_NAME';
            const text = document.createElement('span');
            text.className = 'VibePlayerbarTrackName_trackNameText__test';
            text.textContent = 'Предыдущий трек';
            title.append(text);
            wave.append(title);
            const more = document.createElement('button');
            more.dataset.testId = 'VIBE_CONTEXT_MENU_BUTTON';
            more.textContent = 'Ещё';
            more.addEventListener('click', () => {
                const old = document.querySelector('[data-test-id="VIBE_CONTEXT_MENU"]');
                if (old) { old.parentElement.remove(); return; }
                const popup = document.createElement('div');
                popup.setAttribute('role', 'menu');
                const list = document.createElement('div');
                list.dataset.testId = 'VIBE_CONTEXT_MENU';
                const item = document.createElement('button');
                item.setAttribute('role', 'menuitem');
                item.dataset.testId = 'TRACK_CONTEXT_MENU_NAVIGATE_TO_TRACK';
                item.textContent = 'Перейти к треку';
                list.append(item);
                popup.append(list);
                document.body.append(popup);
            });
            wave.append(more);
            document.body.append(wave);
            const next = document.createElement('audio');
            next.id = 'wave-next';
            document.body.append(next);
            navigator.mediaSession.metadata = new MediaMetadata({ title: 'Предыдущий трек' });
        });
        await get(a, '/get-file-info?trackId=' + previousId + '&mode=raw-previous');
        await a.locator('#site-audio').evaluate(audio => { audio.loop = true; });
        const playStream = (selector, src) => a.locator(selector).evaluate(async (audio, source) => {
            audio.src = source;
            await audio.play();
        }, src);
        await playStream('#site-audio', previousStream);
        const waveBadge = a.locator('[data-test-id="VIBE_PLAYERBAR_TRACK_NAME"] + [data-fkc-web-badge]');
        assert.equal(await waveBadge.count(), 0);

        const more = a.locator('[data-test-id="VIBE_CONTEXT_MENU_BUTTON"]');
        const waveMenu = a.locator('[data-test-id="VIBE_CONTEXT_MENU"]');
        await more.click();
        const reportItem = waveMenu.getByRole('menuitem', { name: 'Сообщить о цензуре', exact: true });
        await reportItem.waitFor();
        await reportItem.evaluate(button => button.click());
        assert.equal(await a.locator('.fkc-dialog').count(), 0);
        await reportItem.click();
        const reportDialog = a.locator('.fkc-dialog');
        await reportDialog.locator('textarea').fill('Проверка меню «Моей волны»');
        await reportDialog.getByRole('button', { name: 'Отправить' }).click();
        const sent = await a.evaluate(() => window.sentReports);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].id, previousId);
        assert.equal(sent[0].wrong, false);
        assert.equal(sent[0].comment, 'Проверка меню «Моей волны»');
        await waveMenu.getByRole('menuitem', { name: 'Уже отправлено' }).waitFor();
        assert.equal(await waveMenu.getByRole('menuitem', { name: 'Уже отправлено' }).isDisabled(), true);

        const download = a.waitForResponse(asset);
        const waveBatch = await get(a, '/get-file-info/batch?trackIds=' + id + ',' + id2 + '&mode=wave-batch');
        assert.equal(waveBatch.downloadInfos[1].urls[0], waveStream);
        const preload = await download;
        assert.equal(await preload.finished(), null);
        assert.equal(await a.locator('#site-audio').evaluate(audio => audio.currentSrc), previousStream);
        assert.equal(await a.locator('[data-fkc-follow-audio]').count(), 0);

        // Яндекс добавляет параметры к ответу file-info и запускает следующий элемент до остановки старого.
        let repeatDownloads = 0;
        await a.route(asset, route => { repeatDownloads++; return route.abort(); });
        await playStream('#wave-next', waveStream + '&container=mp4&codec=flac&vsid=session&source_index=0#t=0');
        await a.evaluate(() => {
            document.querySelector('[data-test-id="VIBE_PLAYERBAR_TRACK_NAME"] span').textContent = 'Трек Яндекса';
            document.querySelector('#site-audio').pause();
        });
        await a.waitForFunction(() => {
            const site = document.querySelector('#wave-next');
            const alt = document.querySelector('[data-fkc-follow-audio]');
            return alt && !alt.paused && Object.hasOwn(site, 'muted');
        }, null, { timeout: 2500 });
        await waveBadge.waitFor({ timeout: 1500 });
        assert.equal(await waveBadge.count(), 1);
        // Уже открытое меню обновляет цель и предлагает жалобу на версию из базы.
        const wrongItem = waveMenu.getByRole('menuitem', { name: 'В замене цензура' });
        await wrongItem.click();
        await reportDialog.getByRole('button', { name: 'Отмена' }).click();
        assert.equal(await a.evaluate(() => window.sentReports.length), 1);
        await more.click();

        assert.equal(repeatDownloads, 0);
        await a.unroute(asset);
        await playStream('#wave-next', previousStream);
        await waveBadge.waitFor({ state: 'detached', timeout: 1500 });
        // При резервной подмене из ссылки нижней панели исходный blob URL неизвестен.
        await a.evaluate(async ({ bytes, trackId }) => {
            const wave = document.querySelector('[data-test-id="VIBE_PLAYERBAR"]');
            const title = wave.querySelector('[data-test-id="VIBE_PLAYERBAR_TRACK_NAME"]');
            title.removeAttribute('data-test-id');
            title.className = 'VibePlayerbarTimecodeContent_trackName__test';
            // Значок внутри заголовка мог быть обрезан маской бегущей строки.
            title.style.maskImage = 'linear-gradient(black, transparent)';
            const bar = document.createElement('div');
            bar.className = 'CommonLayout_playerBar__test';
            const link = document.createElement('a');
            link.href = '/album/420/track/' + trackId;
            link.textContent = 'Трек Яндекса';
            bar.append(link);
            document.body.append(bar);
            navigator.mediaSession.metadata = new MediaMetadata({ title: 'Трек Яндекса' });
            const audio = document.querySelector('#wave-next');
            audio.src = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'audio/mpeg' }));
            await audio.play();
        }, { bytes: Array.from(sound), trackId: id });
        await a.waitForFunction(() => Object.hasOwn(document.querySelector('#wave-next'), 'muted'), null, { timeout: 2500 });
        const visibleWaveBadge = a.locator('[class*="VibePlayerbarTimecodeContent_trackName__"] + [data-fkc-web-badge]');
        await visibleWaveBadge.waitFor({ state: 'visible', timeout: 1800 });
        assert.equal(await visibleWaveBadge.getAttribute('aria-label'), 'Есть запись в базе F_ckCensor');
        await a.evaluate(() => updateSettings({ enabled: false }));
        await visibleWaveBadge.waitFor({ state: 'detached', timeout: 1800 });

        await a.goto(music + '/album/420/track/' + id);
        await a.getByRole('heading', { name: /Оригинальный трек/ }).waitFor();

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

        const follow = {uncheck:()=>a.evaluate(()=>updateSettings({followAudio:false}))};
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
        // Отмена незавершённой загрузки и возобновление того же источника.
        await a.reload();
        await a.getByRole('heading', { name: /Оригинальный трек/ }).waitFor();
        await a.evaluate(() => {
            const original = window.fetch;
            window.fetch = (url, init) => {
                if (!String(url).includes('raw.githubusercontent.com')) return original(url, init);
                window.fetch = original;
                window.pendingDownload = true;
                return new Promise((resolve,reject) => init.signal.addEventListener('abort', () => {
                    window.wasAborted = true;
                    reject(init.signal.reason);
                }));
            };
        });
        await startSite('Оригинальный трек');
        await a.waitForFunction(()=>window.pendingDownload);
        await a.locator('#site-audio').evaluate(media=>media.pause());
        await a.waitForFunction(()=>window.wasAborted);
        await a.locator('#site-audio').evaluate(media=>media.play());
        await a.waitForFunction(()=>Object.hasOwn(document.querySelector('#site-audio'),'muted'));
        assert.equal(await a.evaluate(async () => {
            const alt = document.querySelector('[data-fkc-follow-audio]');
            const video = document.createElement('video');
            video.src = document.querySelector('#site-audio').src;
            video.muted = true;
            await video.play();
            video.pause();
            return alt.isConnected && !alt.paused;
        }),true);
        await a.locator('#site-audio').evaluate(media=>media.pause());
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
        assert.equal(await a.evaluate(async () => {
            const alt = document.querySelector('[data-fkc-follow-audio]');
            const other = new Audio(document.querySelector('#site-audio').src);
            await other.play();
            other.pause();
            return alt.isConnected && alt.paused;
        }),true);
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

        await a.evaluate(() => history.pushState({}, '', '/track/70123456'));
        const listen = a.getByRole('button', { name: 'Слушать версию из базы', exact: true });
        await listen.click();
        await a.waitForFunction(() => document.querySelector('[data-fkc-player] audio')?.currentTime > 0);
        await a.evaluate(() => history.pushState({}, '', '/track/70123457'));
        await a.locator('button[data-fkc-play="70123457"]').click();
        const retry = a.getByRole('button',{name:'Повторить загрузку'});
        await retry.waitFor();
        await a.evaluate(async bytes => {
            const other = new Audio(URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'audio/mpeg'})));
            other.controls = true;
            document.body.append(other);
            await other.play();
            other.pause();
            other.remove();
            URL.revokeObjectURL(other.src);
        },Array.from(sound));
        assert.equal(await retry.isVisible(),true);
        assert.equal(await a.locator('[data-fkc-player] audio').getAttribute('src'),null);
        await a.route(asset+'7', route=>route.fulfill({body:sound,contentType:'audio/mpeg',headers:{'access-control-allow-origin':'*'}}));
        await retry.click();
        await a.waitForFunction(() => document.querySelector('[data-fkc-player] audio')?.currentTime > 0);
        await b.evaluate((base) => {
            window.revoked = [];
            const revoke = URL.revokeObjectURL;
            URL.revokeObjectURL = url=>{ window.revoked.push(url); revoke(url); };
            const original = window.fetch;
            window.fetch = (url, init) => String(url).startsWith(base) ?
                Promise.resolve(new Response(new Uint8Array([255,216,255,217]))) : original(url,init);
            const list = document.createElement('section');
            list.innerHTML = '<a data-test-id="TRACK_TITLE" href="/track/70123456">Старое название</a>';
            for (let i=1;i<=101;i++) {
                const img = document.createElement('img');
                img.src = base + i + '.jpg';
                list.append(img);
            }
            document.body.append(list);
        },base);
        await b.waitForFunction(()=>window.revoked.length>0);
        assert.equal(await b.locator('section img[src^="blob:"]').count(),101);
        assert.match(await b.locator('section a[data-test-id="TRACK_TITLE"]').textContent(),/Оригинальный трек/);
        await b.evaluate(()=>updateSettings({enabled:false}));
        await b.waitForFunction(()=>window.revoked.length===101);
        assert.equal(await b.locator('section img[src^="blob:"]').count(),0);
    } finally { await browser.close(); }
});
