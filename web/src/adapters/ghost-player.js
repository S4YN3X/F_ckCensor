// Плеер для треков из базы: копия штатной нижней панели, подключённая к своему <audio>.
// Если штатной панели нет, используется небольшое всплывающее окно.
const LYRICS_LINE = /^\[(\d+):(\d+(?:\.\d+)?)\]/;

function icon(button, name) {
    const use = button?.querySelector('use');
    if (!use) return;
    for (const attribute of ['href', 'xlink:href']) {
        const value = use.getAttribute(attribute);
        if (!value) continue;
        const next = value.replace(/#.*$/, '#' + name);
        if (value === next) continue;
        if (attribute === 'xlink:href') use.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', next);
        else use.setAttribute(attribute, next);
    }
}

function clock(seconds) {
    if (!Number.isFinite(seconds)) return '';
    const whole = Math.max(0, Math.floor(seconds));
    return String(Math.floor(whole / 60)).padStart(2, '0') + ':' + String(whole % 60).padStart(2, '0');
}

let separatePlayer;
let lyricsPanel;

function closeLyrics() {
    lyricsPanel?.controller.abort();
    lyricsPanel?.root.remove();
    lyricsPanel = undefined;
}

function closeSeparatePlayer() {
    closeLyrics();
    if (!separatePlayer) return;
    const { root, audio, cleanup } = separatePlayer;
    separatePlayer.controller?.abort();
    separatePlayer = undefined;
    cleanup?.();
    markPlaying();
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    root.remove();
}

function pauseSite() {
    siteMedia?.deref()?.pause();
    document.querySelector('[class*="CommonLayout_playerBar"]:not([data-fkc-bar]) button[aria-label="Пауза"]')?.click();
}

function defaultQueue(id) {
    const tracks = albumTracks(getMeta().trackAlbums[id]);
    return tracks.includes(id) ? tracks : [id];
}

// Трек из очереди Яндекса: после него управление возвращается штатному плееру.
function handBack(offset) {
    const site = siteMedia?.deref();
    closeSeparatePlayer();
    const bar = document.querySelector('[class*="CommonLayout_playerBar"]:not([data-fkc-bar])');
    const label = offset < 0 ? 'Предыдущая' : 'Следующая';
    const button = bar && Array.from(bar.querySelectorAll('button')).find((item) => item.getAttribute('aria-label')?.startsWith(label));
    if (offset < 0 && site) site.currentTime = 0;
    button?.click();
}

function step(offset) {
    const player = separatePlayer;
    if (!player) return;
    if (offset < 0 && player.audio.currentTime > 3) { player.audio.currentTime = 0; return; }
    if (player.handBack) { handBack(offset); return; }
    const next = player.queue[player.queue.indexOf(player.id) + offset];
    if (next) void playSeparate(next, trackName(next), player.queue);
}

function floatingPlayer(audio) {
    const root = document.createElement('aside');
    root.setAttribute('aria-label', 'Плеер F_ckCensor');
    const header = document.createElement('div');
    const title = document.createElement('strong');
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Закрыть плеер F_ckCensor');
    close.addEventListener('click', closeSeparatePlayer);
    header.append(title, close);
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    audio.controls = true;
    audio.setAttribute('aria-label', 'Версия трека из базы F_ckCensor');
    root.append(header, status, audio);
    document.body.append(root);
    return {
        root,
        loading: (busy) => { audio.controls = !busy; },
        show: (id, label) => { title.textContent = label; },
        status: (text) => { status.textContent = text; },
    };
}

function barPlayer(native, audio) {
    const root = native.cloneNode(true);
    root.setAttribute('data-fkc-bar', '');
    root.setAttribute('aria-label', 'Плеер F_ckCensor');
    for (const element of root.querySelectorAll('[id]')) element.removeAttribute('id');
    for (const element of root.querySelectorAll('[data-fkc-web-badge], [class*="Meta_explicitMarkContainer"], img[data-fkc-cover]')) element.remove();
    const find = (selector) => root.querySelector(selector);
    const labelled = (...labels) => Array.from(root.querySelectorAll('button'))
        .find((button) => labels.some((label) => button.getAttribute('aria-label')?.startsWith(label)));
    const play = labelled('Воспроизведение', 'Пауза');
    const previous = labelled('Предыдущая');
    const next = labelled('Следующая');
    const mute = labelled('Выключить звук', 'Включить звук');
    const text = labelled('Включить текст', 'Выключить текст', 'Текст');
    const back = labelled('Контекстное меню');
    const wired = [play, previous, next, mute, text, back];
    for (const button of root.querySelectorAll('button')) {
        const active = wired.includes(button);
        button.disabled = !active;
        if (active) {
            button.removeAttribute('data-disabled');
            button.removeAttribute('aria-disabled');
        }
    }
    back?.setAttribute('aria-label', 'Вернуть плеер Яндекса');
    back?.setAttribute('title', 'Вернуть плеер Яндекса');
    play?.addEventListener('click', () => {
        if (audio.paused) { pauseSite(); void nativePlay.call(audio).catch(() => {}); } else audio.pause();
    });
    previous?.addEventListener('click', () => step(-1));
    next?.addEventListener('click', () => step(1));
    text?.addEventListener('click', () => { if (lyricsPanel) closeLyrics(); else void openLyrics(); });
    back?.addEventListener('click', closeSeparatePlayer);

    const timecode = find('[class*="ChangeTimecodeBackground_root"]');
    const seek = timecode?.querySelector('input[type="range"]');
    const tooltip = timecode?.querySelector('[class*="timecodeTooltip"]');
    const volume = find('[class*="ChangeVolume"] input[type="range"], input[type="range"][class*="ChangeVolume"]');
    for (const input of [seek, volume]) if (input) input.disabled = false;
    const volumeMax = Number(volume?.max) || 1;
    seek?.addEventListener('input', () => { audio.currentTime = Number(seek.value); });

    // Громкость общая со штатным плеером. У Яндекса шкала ползунка нелинейная, поэтому ползунок и кнопка
    // звука передаются родным элементам, а громкость своего <audio> копируется со штатного элемента.
    const nativeVolume = native.querySelector('[class*="ChangeVolume"] input[type="range"], input[type="range"][class*="ChangeVolume"]');
    const nativeMute = Array.from(native.querySelectorAll('button')).find((button) => /^(Выключить|Включить) звук/.test(button.getAttribute('aria-label') ?? ''));
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const site = siteMedia?.deref();
    const linked = () => site && nativeVolume?.isConnected;
    function copyVolume() {
        if (!site) return;
        audio.volume = Math.min(1, Math.max(0, site.volume));
        audio.muted = nativeMuted(site);
        // React обновляет штатный ползунок после события громкости: положение копии читаем следующим кадром.
        requestAnimationFrame(() => requestAnimationFrame(volumes));
    }
    volume?.addEventListener('input', () => {
        if (!linked()) { audio.volume = Number(volume.value) / volumeMax; audio.muted = false; return; }
        setValue.call(nativeVolume, volume.value);
        nativeVolume.dispatchEvent(new Event('input', { bubbles: true }));
        nativeVolume.dispatchEvent(new Event('change', { bubbles: true }));
    });
    mute?.addEventListener('click', () => {
        if (linked() && nativeMute?.isConnected) nativeMute.click();
        else audio.muted = !audio.muted;
    });
    site?.addEventListener('volumechange', copyVolume);
    copyVolume();

    function progress() {
        const length = audio.duration || 0;
        const percent = length ? (audio.currentTime / length) * 100 : 0;
        if (seek) {
            seek.max = String(length);
            seek.value = String(audio.currentTime);
            seek.style.setProperty('--seek-before-width', percent + '%');
            seek.style.setProperty('--buffered-width', '100%');
            seek.style.backgroundSize = percent + '% 100%';
        }
        timecode?.style.setProperty('--track-progress', percent + '%');
        timecode?.style.setProperty('--thumb-position', (timecode.clientWidth * percent) / 100 + 'px');
        if (tooltip) tooltip.textContent = (clock(audio.currentTime) || '00:00') + ' / ' + (clock(length) || '00:00');
    }
    function volumes() {
        const level = audio.muted ? 0 : audio.volume;
        // Положение ползунка — как у штатного, громкость — как у штатного элемента.
        const position = audio.muted ? 0 : linked() ? Number(nativeVolume.value) / volumeMax : level;
        if (volume) {
            volume.value = String(position * volumeMax);
            volume.style.setProperty('--seek-before-width', position * 100 + '%');
            volume.style.backgroundSize = position * 100 + '% 100%';
        }
        icon(mute, level ? 'volume_xs' : 'volumeOff_xs');
    }
    function state() {
        icon(play, audio.paused ? 'play_filled_l' : 'pause_filled_l');
        play?.setAttribute('aria-label', audio.paused ? 'Воспроизведение' : 'Пауза');
    }
    audio.addEventListener('timeupdate', progress);
    audio.addEventListener('durationchange', progress);
    audio.addEventListener('volumechange', volumes);
    audio.addEventListener('play', state);
    audio.addEventListener('pause', state);

    root.append(audio);
    native.after(root);
    volumes();
    state();

    return {
        root,
        loading: (busy) => { if (play) play.disabled = busy; },
        cleanup: () => site?.removeEventListener('volumechange', copyVolume),
        show(id, label, info = {}) {
            const meta = getMeta().tracks[id] ?? {};
            const albumId = getMeta().trackAlbums[id];
            const album = albumMeta(albumId) ?? {};
            // У пустой штатной панели (трек ещё не выбран) блока с названием и обложкой нет.
            const card = find('[class*="_infoCard"]') ?? find('[class*="_info"]') ?? root;
            let title = find('[class*="Meta_titleContainer"], [data-fkc-meta] strong');
            if (!title) {
                const block = document.createElement('div');
                block.setAttribute('data-fkc-meta', '');
                const text = document.createElement('div');
                title = document.createElement('strong');
                const by = document.createElement('span');
                by.className = 'Meta_artists';
                text.append(title, by);
                block.append(document.createElement('img'), text);
                block.firstChild.className = 'fkc_cover';
                card.append(block);
            }
            const link = title.querySelector('a');
            const name = title.querySelector('[class*="Meta_title__"]') ?? link ?? title;
            // Трек есть у Яндекса: название, исполнители и обложка берутся из штатной панели.
            name.textContent = info.title || label;
            // Приписка версии и метка 18+ относились к треку, с которого скопирована панель.
            if (link && name !== link) link.replaceChildren(name);
            if (link && link.parentElement !== title) link.parentElement.replaceChildren(link);
            for (const extra of title.querySelectorAll('[class*="Meta_version"], [class*="Meta_explicitMarkContainer"]')) extra.remove();
            const href = info.href ?? (albumId ? '/album/' + albumId : null);
            if (href) link?.setAttribute('href', href); else link?.removeAttribute('href');
            link?.setAttribute('aria-label', 'Трек ' + (info.title || label));
            const artists = find('[class*="Meta_artists"]');
            if (artists) {
                // Исполнители — ссылками, как в штатной панели: из неё же или из записи базы.
                const list = info.artistLinks?.length ? info.artistLinks
                    : (meta.artists ?? album.artists ?? []).filter((artist) => artist?.name)
                        .map((artist) => ({ name: artist.name, href: isNum(String(artist.id)) ? '/artist/' + artist.id : null }));
                const sample = artists.querySelector('a');
                const parts = [];
                list.forEach((artist, index) => {
                    if (index) parts.push(', ');
                    if (!/^\/artist\/\d+\/?$/.test(artist.href ?? '')) { parts.push(artist.name); return; }
                    const anchor = sample ? sample.cloneNode(false) : document.createElement('a');
                    anchor.setAttribute('href', artist.href);
                    anchor.setAttribute('aria-label', 'Артист ' + artist.name);
                    const label = sample?.firstElementChild?.cloneNode(false);
                    if (label) { label.textContent = artist.name; anchor.append(label); } else anchor.textContent = artist.name;
                    parts.push(anchor);
                });
                if (!list.length && info.artists) parts.push(info.artists);
                artists.replaceChildren(...parts);
            }
            const image = find('img[class*="_cover"]');
            if (image) {
                image.removeAttribute('srcset');
                image.removeAttribute('src');
                image.style.visibility = 'hidden';
                image.onload = () => { image.style.visibility = ''; };
                if (info.cover) image.src = info.cover;
                else void blobCover(meta.coverUri ?? album.coverUri)?.then((url) => { if (url && separatePlayer?.id === id) image.src = url; });
            }
            for (const button of [previous, next]) if (button) button.disabled = false;
            if (text) text.disabled = !lyricsOf(id);
            progress();
        },
        status: (message) => { root.title = message; },
    };
}

async function openLyrics(siteId, siteAudio) {
    const player = siteId ? { id: siteId, audio: siteAudio } : separatePlayer;
    if (!player || !lyricsOf(player.id)) return;
    closeLyrics();
    const root = document.createElement('aside');
    root.setAttribute('data-fkc-lyrics', '');
    root.setAttribute('aria-label', 'Текст песни');
    const header = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = trackName(player.id);
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Закрыть текст');
    close.addEventListener('click', closeLyrics);
    header.append(title, close);
    const list = document.createElement('div');
    list.textContent = 'Загружаем текст';
    root.append(header, list);
    document.body.append(root);
    const panel = { root, controller: new AbortController() };
    lyricsPanel = panel;
    const bytes = await requestAsset('lyrics', player.id, 4000, panel.controller.signal);
    if (lyricsPanel !== panel) return;
    if (!bytes) { list.textContent = 'Текст не загрузился'; return; }
    list.textContent = '';
    const lines = [];
    for (const raw of new TextDecoder().decode(bytes).split('\n')) {
        const time = LYRICS_LINE.exec(raw.trim());
        const text = lrcToText(raw);
        if (!text && !time) continue;
        const line = document.createElement('p');
        line.textContent = text || '♪';
        if (time) {
            const at = Number(time[1]) * 60 + Number(time[2]);
            lines.push({ at, line });
            line.addEventListener('click', () => { if (player.audio) player.audio.currentTime = at; });
        }
        list.append(line);
    }
    let current;
    const follow = () => {
        if (lyricsPanel !== panel) { player.audio?.removeEventListener('timeupdate', follow); return; }
        if (!player.audio) return;
        let active;
        for (const { at, line } of lines) if (at <= player.audio.currentTime + 0.2) active = line;
        if (active === current) return;
        current?.removeAttribute('data-active');
        current = active;
        active?.setAttribute('data-active', '');
        active?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
    player.audio?.addEventListener('timeupdate', follow);
    follow();
}

function createSeparatePlayer() {
    const audio = document.createElement('audio');
    const native = Array.from(document.querySelectorAll('[class*="CommonLayout_playerBar"]'))
        .find((bar) => bar.querySelector('[class*="ChangeTimecodeBackground_root"] input[type="range"]'));
    const site = siteMedia?.deref();
    if (site?.volume > 0) audio.volume = site.volume;
    const view = native ? barPlayer(native, audio) : floatingPlayer(audio);
    view.root.setAttribute('data-fkc-player', '');
    const player = { ...view, audio, queue: [], id: undefined };
    audio.addEventListener('playing', () => {
        if (separatePlayer !== player) return;
        pauseSite();
        player.status('Версия из базы F_ckCensor');
    });
    audio.addEventListener('error', () => {
        if (separatePlayer === player && audio.getAttribute('src')) player.status('Не удалось воспроизвести файл из базы');
    });
    audio.addEventListener('ended', () => { if (separatePlayer === player && audio.ended) step(1); });
    for (const type of ['play', 'pause', 'emptied']) audio.addEventListener(type, () => markPlaying());
    return player;
}

async function playSeparate(id, label, queue, options = {}) {
    const original = readyToPatch() && asset(database.replacements[id]?.url, 'audio');
    if (!original) return;
    if (options.handBack) follower.halt(); else follower.stop();
    pauseSite();
    if (separatePlayer && !separatePlayer.root.isConnected) closeSeparatePlayer();
    const player = separatePlayer ??= createSeparatePlayer();
    player.controller?.abort();
    const controller = player.controller = new AbortController();
    player.retry?.remove();
    player.loading(true);
    player.id = id;
    player.handBack = options.handBack === true;
    player.queue = player.handBack ? [id] : queue?.includes(id) && queue.length > 1 ? queue : defaultQueue(id);
    player.audio.pause();
    player.audio.removeAttribute('src');
    player.audio.load();
    player.show(id, label, options.info);
    player.status('Загружаем файл из базы F_ckCensor');
    if (lyricsPanel) { closeLyrics(); void openLyrics(); }
    const url = await playbackUrl(id, original, revision, controller.signal);
    if (controller.signal.aborted || separatePlayer !== player) return;
    if (!url) {
        player.status('Файл из базы недоступен');
        const retry = player.retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = 'Повторить загрузку';
        retry.addEventListener('click', () => void playSeparate(id, label, queue, options), { once: true, signal: controller.signal });
        player.root.append(retry);
        return;
    }
    player.loading(false);
    player.audio.src = url;
    if (player.handBack) notify('replacement');
    try { await nativePlay.call(player.audio); }
    catch {
        if (!controller.signal.aborted && !player.audio.error && separatePlayer === player) player.status('Нажмите воспроизведение');
    }
}
