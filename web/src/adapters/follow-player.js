function createPlaybackFollower({ track, barTrack = () => undefined, load, nativePlay, onPlaying, onMismatch }) {
    const nativeMuted = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted');
    let active;
    // Неудачная попытка для того же источника и трека не повторяется на каждом timeupdate.
    let attempted;
    let retryAt = 0;
    let retryKey;
    let retryAfter = 0;

    function stop() {
        if (!active) return;
        const { media, audio, restore, deadline } = active;
        active.controller.abort();
        active = undefined;
        clearTimeout(deadline);
        restore?.();
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        audio.remove();
    }

    function sameTrack(current) {
        return current.media.currentSrc === current.source && (barTrack() || current.id) === current.id;
    }

    function sync(current, seek = false) {
        const { audio, media } = current;
        audio.volume = media.volume;
        audio.playbackRate = media.playbackRate;
        if (seek || Math.abs(audio.currentTime - media.currentTime) > 0.3) {
            audio.currentTime = Math.min(media.currentTime, audio.duration);
        }
    }

    // Состояние кнопки mute остаётся пользовательским, заглушается только выход элемента.
    function silence(current) {
        const { media, audio } = current;
        if (!nativeMuted?.get || !nativeMuted?.set || Object.hasOwn(media, 'muted')) return false;
        let muted = nativeMuted.get.call(media);
        Object.defineProperty(media, 'muted', {
            configurable: true,
            get: () => muted,
            set: (value) => {
                const next = Boolean(value);
                if (next === muted) return;
                audio.muted = muted = next;
                media.dispatchEvent(new Event('volumechange'));
            },
        });
        current.restore = () => {
            delete media.muted;
            nativeMuted.set.call(media, muted);
        };
        nativeMuted.set.call(media, true);
        audio.muted = muted;
        return true;
    }

    async function activate(current) {
        const { audio, media } = current;
        if (active !== current) return;
        if (!sameTrack(current) || media.paused || media.ended || !Number.isFinite(audio.duration)) {
            if (media.paused) attempted = undefined;
            stop();
            return;
        }
        // Версия из базы другой длины: синхронно её не сыграть, трек целиком забирает плеер расширения.
        if (Math.abs(audio.duration - media.duration) > 1.5) {
            stop();
            onMismatch?.(current.id, media);
            return;
        }
        try {
            sync(current, true);
            await nativePlay.call(audio);
            if (active !== current) return;
            if (!sameTrack(current) || media.paused || !silence(current)) {
                if (media.paused) attempted = undefined;
                stop();
                return;
            }
            clearTimeout(current.deadline);
            onPlaying(current.id);
        } catch {
            if (active === current) {
                if (media.paused) attempted = undefined;
                stop();
            }
        }
    }

    async function follow(media) {
        if (active && active.media === media && sameTrack(active)) {
            if (active.restore && active.audio.paused) {
                const current = active;
                try {
                    sync(current);
                    await nativePlay.call(current.audio);
                } catch { if (active === current) stop(); }
            }
            return;
        }
        if (active?.media === media && !sameTrack(active)) {
            attempted = undefined;
            stop();
        }
        const candidate = track(media);
        if (!candidate || !media.currentSrc || media.paused || !Number.isFinite(media.duration) || media.duration <= 0) return;
        const key = media.currentSrc + '|' + candidate.id;
        if (attempted === key || (retryKey === key && performance.now() < retryAfter)) return;
        stop();
        attempted = key;
        const audio = document.createElement('audio');
        audio.setAttribute('data-fkc-follow-audio', '');
        audio.hidden = true;
        audio.muted = true;
        const current = { ...candidate, controller: new AbortController(), media, audio, source: media.currentSrc, lastSync: 0 };
        active = current;
        let url;
        try { url = await load(current); } catch {}
        if (active !== current) return;
        if (!sameTrack(current) || media.paused) { attempted = undefined; stop(); return; }
        if (!url) {
            if (retryKey !== key) {
                retryKey = key;
                retryAfter = performance.now() + 3000;
                attempted = undefined;
            }
            stop();
            return;
        }
        retryKey = undefined;
        audio.addEventListener('loadedmetadata', () => void activate(current), { once: true });
        for (const event of ['error', 'ended']) {
            audio.addEventListener(event, () => {
                if (active === current) stop();
            });
        }
        current.deadline = setTimeout(() => { if (active === current) stop(); }, 3000);
        document.body.append(audio);
        audio.src = url;
    }

    function refresh() {
        if (active && !sameTrack(active)) { attempted = undefined; stop(); }
    }

    function observe(media) {
        const matches = () => active?.media === media;
        for (const event of ['loadstart', 'emptied', 'ended', 'error']) {
            media.addEventListener(event, () => { if (matches()) { attempted = undefined; stop(); } });
        }
        for (const event of ['pause', 'waiting', 'seeking']) {
            media.addEventListener(event, () => {
                if (!matches()) return;
                if (event === 'pause' && media.paused && !active.restore) {
                    attempted = undefined;
                    stop();
                } else active.audio.pause();
            });
        }
        // Панель плеера и Media Session обновляются позже события playing, поэтому трек сверяется повторно.
        media.addEventListener('timeupdate', () => {
            if (active || media.paused) return;
            const now = performance.now();
            if (now - retryAt < 1000) return;
            retryAt = now;
            void follow(media);
        });
        for (const event of ['seeked', 'ratechange', 'volumechange', 'timeupdate']) {
            media.addEventListener(event, () => {
                if (!matches() || !active.restore) return;
                const now = performance.now();
                if (event === 'timeupdate' && now - active.lastSync < 1000) return;
                refresh();
                if (!matches()) return;
                active.lastSync = now;
                if (event === 'volumechange' && !nativeMuted.get.call(media)) nativeMuted.set.call(media, true);
                sync(active, event === 'seeked');
                if (event === 'seeked' && !media.paused && media.readyState >= 3) void follow(media);
            });
        }
    }

    return {
        follow, observe, refresh, following: (media) => Boolean(active && active.media === media && sameTrack(active)), owns: (media) => active?.audio === media,
        stop: () => { retryKey = attempted = undefined; stop(); },
        // Остановка без сброса: этот же запуск трека не будет перехвачен повторно.
        halt: stop,
    };
}
