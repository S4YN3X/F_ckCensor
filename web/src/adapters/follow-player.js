function createPlaybackFollower({ track, barTrack = () => undefined, load, nativePlay, onPlaying, onStopped }) {
    const nativeMuted = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted');
    const nativeVolume = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'volume');
    const nativeRate = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'playbackRate');
    const fadeDuration = 64;
    let active;
    // Неудачная попытка для того же источника и трека не повторяется на каждом timeupdate.
    let attempted;
    let retryAt = 0;
    let retryKey;
    let retryAfter = 0;

    function stop() {
        if (!active) return;
        const { audio, restore, restoreRate, deadline } = active;
        active.controller.abort();
        active = undefined;
        clearTimeout(deadline);
        audio.pause();
        restoreRate?.();
        restore?.();
        audio.removeAttribute('src');
        audio.load();
        audio.remove();
        if (restore) onStopped?.();
    }

    function sameTrack(current) {
        return current.media.currentSrc === current.source
            && (current.fromStream || (barTrack() || current.id) === current.id);
    }

    // Сколько секунд на шкале Яндекса соответствует секунде файла из базы.
    // Для разных версий нужны подтверждённый трек и полный поток (превью длится 30 с).
    function timeScale({ media, audio, fromStream, confirmedBlob }) {
        if (!Number.isFinite(media.duration) || !Number.isFinite(audio.duration)
            || media.duration <= 0 || audio.duration <= 0) return;
        const difference = Math.abs(media.duration - audio.duration);
        if (difference > 0.15 && media.duration >= 45 && (fromStream || confirmedBlob)) {
            return media.duration / audio.duration;
        }
        if (difference <= 1.5) return 1;
    }

    // Кнопки, переход по очереди и событие ended остаются у сайта. Меняем
    // темп только у заглушённого элемента, чтобы обе записи закончились вместе.
    function scaleClock(current) {
        const { media } = current;
        if (current.scale === 1) {
            current.restoreRate?.();
            return;
        }
        if (current.adjustRate) {
            current.adjustRate(0);
            return;
        }
        if (!nativeRate?.get || !nativeRate?.set || Object.hasOwn(media, 'playbackRate')) {
            throw new Error('Cannot adjust the site playback rate');
        }
        let rate = nativeRate.get.call(media);
        // Chrome принимает 0 (стоп) и скорости от 1/16 до 16.
        current.adjustRate = (correction) => {
            const scaled = rate * current.scale * (1 - correction);
            const bounded = rate === 0 ? 0 : Math.max(1 / 16, Math.min(16, scaled));
            if (Math.abs(nativeRate.get.call(media) - bounded) > 0.00001) nativeRate.set.call(media, bounded);
        };
        function setRate(value) {
            const next = Number(value);
            if (!Number.isFinite(next) || next < 0 || next > 16 || (next > 0 && next < 1 / 16)) {
                nativeRate.set.call(media, value);
                return;
            }
            rate = next;
            current.adjustRate(0);
            current.audio.playbackRate = rate;
        }
        Object.defineProperty(media, 'playbackRate', { configurable: true, get: () => rate, set: setRate });
        current.restoreRate = () => {
            current.adjustRate = current.restoreRate = undefined;
            delete media.playbackRate;
            nativeRate.set.call(media, rate);
        };
        current.adjustRate(0);
    }

    function position({ media, audio, scale }) {
        return Math.min(media.currentTime / scale, audio.duration);
    }

    function sync(current, seek = false) {
        const { audio, media } = current;
        if (!current.finishFade) audio.volume = media.volume;
        const target = position(current);
        const drift = target - audio.currentTime;
        const shouldSeek = seek || Math.abs(drift) > 0.8;
        // Малый дрейф выправляется скоростью. Позицию меняем при перемотке или большом расхождении.
        const correction = shouldSeek || media.paused || audio.paused || Math.abs(drift) < 0.06
            ? 0 : Math.max(-0.02, Math.min(0.02, drift * 0.1));
        if (current.adjustRate) {
            // Последние кадры принадлежат файлу из базы. Оставляем заглушённому
            // элементу 120 мс запаса до ended, чтобы он не обрезал конец замены.
            const remaining = audio.duration - target;
            const tail = !shouldSeek && !media.paused && !audio.paused && remaining > 0 && remaining < 2;
            current.adjustRate(tail ? 1 - remaining / (audio.duration - audio.currentTime + 0.12) : correction);
            audio.playbackRate = media.playbackRate;
        } else {
            audio.playbackRate = media.playbackRate * (1 + correction);
        }
        if (shouldSeek && Math.abs(drift) > 0.015) audio.currentTime = target;
    }

    function waitForAudio(current) {
        const { audio, controller } = current;
        const ready = () => !audio.seeking && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
        if (controller.signal.aborted || ready()) return Promise.resolve(!controller.signal.aborted);
        return new Promise((resolve) => {
            const finish = (ok) => {
                audio.removeEventListener('canplay', check);
                audio.removeEventListener('seeked', check);
                controller.signal.removeEventListener('abort', abort);
                resolve(ok);
            };
            const check = () => { if (ready()) finish(true); };
            const abort = () => finish(false);
            audio.addEventListener('canplay', check);
            audio.addEventListener('seeked', check);
            controller.signal.addEventListener('abort', abort, { once: true });
        });
    }

    function fadeOutput(current) {
        const { audio, media } = current;
        let volume = nativeVolume.get.call(media);
        let progress = 0;
        let frame;
        let deadline;
        const start = performance.now();

        function apply() {
            nativeVolume.set.call(media, volume * (1 - progress));
            audio.volume = volume * progress;
        }

        Object.defineProperty(media, 'volume', {
            configurable: true,
            get: () => volume,
            set: (value) => {
                const next = Number(value);
                if (!Number.isFinite(next) || next < 0 || next > 1) {
                    nativeVolume.set.call(media, value);
                    return;
                }
                volume = next;
                apply();
            },
        });
        current.finishFade = (complete = true) => {
            current.finishFade = undefined;
            cancelAnimationFrame(frame);
            clearTimeout(deadline);
            if (complete) nativeMuted.set.call(media, true);
            delete media.volume;
            nativeVolume.set.call(media, volume);
            audio.volume = complete ? volume : 0;
        };
        function update(now) {
            progress = Math.min(1, Math.max(0, (now - start) / fadeDuration));
            if (progress === 1) current.finishFade();
            else {
                apply();
                frame = requestAnimationFrame(update);
            }
        }

        apply();
        audio.muted = false;
        frame = requestAnimationFrame(update);
        deadline = setTimeout(() => current.finishFade?.(), fadeDuration + 25);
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
                if (current.finishFade) nativeMuted.set.call(media, muted);
                media.dispatchEvent(new Event('volumechange'));
            },
        });
        current.restore = () => {
            current.finishFade?.(false);
            delete media.muted;
            nativeMuted.set.call(media, muted);
        };
        if (current.scale === 1 && !muted && media.volume > 0 && !document.hidden && Math.abs(media.currentTime - audio.currentTime) < 0.06
            && nativeVolume?.get && nativeVolume?.set && !Object.hasOwn(media, 'volume')) {
            fadeOutput(current);
        } else {
            nativeMuted.set.call(media, true);
            audio.muted = muted;
        }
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
        try {
            // До первого кадра подмены штатный поток остаётся слышен.
            sync(current, true);
            if (!await waitForAudio(current) || active !== current) return;
            if (Math.abs(position(current) - audio.currentTime) > 0.15) {
                sync(current, true);
                if (!await waitForAudio(current) || active !== current) return;
            }
            if (!sameTrack(current) || media.paused || media.seeking || media.ended) {
                attempted = undefined;
                stop();
                return;
            }
            await nativePlay.call(audio);
            if (active !== current) return;
            if (!sameTrack(current) || media.paused || media.seeking || audio.paused || audio.seeking
                || !timeScale(current) || Math.abs(position(current) - audio.currentTime) > 0.3 || !silence(current)) {
                if (media.paused || media.seeking || (sameTrack(current) && !audio.paused)) attempted = undefined;
                stop();
                return;
            }
            scaleClock(current);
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
            if (active.restore && active.audio.paused && !media.ended && !media.paused) {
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
        const { signal } = current.controller;
        let metadataReady = false;
        let activating = false;
        const tryActivate = () => {
            if (!metadataReady || active !== current) return;
            const scale = timeScale(current);
            if (!scale) {
                if (current.restore) stop();
                return;
            }
            if (current.scale === scale) return;
            current.scale = scale;
            if (current.restore) {
                try {
                    current.finishFade?.();
                    scaleClock(current);
                    sync(current, true);
                } catch { stop(); }
                return;
            }
            if (activating) return;
            activating = true;
            void activate(current);
        };
        // Длительность потока может уточниться после первых метаданных.
        audio.addEventListener('loadedmetadata', () => {
            metadataReady = true;
            tryActivate();
        }, { once: true, signal });
        audio.addEventListener('durationchange', tryActivate, { signal });
        media.addEventListener('durationchange', tryActivate, { signal });
        audio.addEventListener('error', () => { if (active === current) stop(); }, { signal });
        audio.addEventListener('ended', () => {
            if (active !== current || !audio.ended) return;
            // Не возвращаем звук оригинала в зазоре до конца трека. Сам сайт
            // обработает завершение, в том числе повтор и переход «Моей волны».
            if (current.restore && sameTrack(current) && !media.paused && !media.ended && !media.seeking) {
                media.currentTime = media.duration;
            }
        }, { signal });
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
                } else if (active.restore) {
                    active.finishFade?.();
                    active.audio.pause();
                }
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
                // Свою коррекцию скорости не подаём снова на вход синхронизации.
                if (event === 'ratechange' && active.adjustRate) return;
                const now = performance.now();
                if (event === 'timeupdate' && now - active.lastSync < 250) return;
                refresh();
                if (!matches()) return;
                active.lastSync = now;
                if (event === 'volumechange' && !active.finishFade && !nativeMuted.get.call(media)) nativeMuted.set.call(media, true);
                sync(active, event === 'seeked');
                if (event === 'seeked' && !media.paused && media.readyState >= 3) void follow(media);
            });
        }
    }

    return {
        follow, observe, refresh,
        playingTrack: (media) => active?.restore && active.media === media && sameTrack(active) ? active.id : undefined,
        following: (media) => Boolean(active && active.media === media && sameTrack(active)), owns: (media) => active?.audio === media,
        stop: () => { retryKey = attempted = undefined; stop(); },
    };
}
