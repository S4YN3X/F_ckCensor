import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright-core';

const music = 'https://music.yandex.ru';
const api = 'https://api.music.yandex.ru';
const raw = 'https://raw.githubusercontent.com';
const id = '70123456';
const id2 = '70123457';
const asset = raw + '/fcensor-data/FkCensorData_01/refs/heads/main/tracks/' + id;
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
        const scripts = await Promise.all(['main.js','content.js'].map(name=>readFile('dist/'+name,'utf8')));
        await context.addInitScript({content: `
            window.chrome = window.chrome || {};
            const fixture = ${JSON.stringify(db)};
            const listeners = [];
            chrome.storage = { onChanged: {addListener: fn=>listeners.push(fn)} };
            let options = {enabled:true,followAudio:true,downloadTimeout:10};
            window.updateSettings = values => {Object.assign(options, values); listeners.forEach(fn=>fn({'setting:enabled':{}},'local'));};
            chrome.runtime = { id:'test', sendMessage: async msg=>({ok:true,data:{...options,revision:fixture.revision,data:fixture.data}}) };
            ${scripts.join('\n;')}
        `});
        await context.route(music + '/**', async (route) => route.fulfill({
            contentType: 'text/html; charset=utf-8',
            headers: { 'content-security-policy': "default-src 'self'; style-src 'unsafe-inline'; connect-src https://api.music.yandex.ru https://raw.githubusercontent.com blob:; media-src blob:; img-src 'self' blob: data:" },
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
        // Полный трек Яндекса другой длины: версию из базы целиком играет плеер расширения, Яндекс на паузе.
        await startSite('Оригинальный трек', 17);
        await a.locator('[data-fkc-player] audio').waitFor({ state: 'attached', timeout: 8000 });
        await a.waitForFunction(() => document.querySelector('#site-audio').paused && document.querySelector('[data-fkc-player] audio')?.currentTime > 0);
        // После окончания версии из базы управление возвращается штатному плееру.
        await a.locator('[data-fkc-player]').waitFor({ state: 'detached', timeout: 10000 });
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
