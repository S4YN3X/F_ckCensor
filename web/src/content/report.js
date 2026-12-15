// «Сообщить о цензуре». Работает в изолированном мире: отправить сообщение может только
// настоящий щелчок пользователя в этом окне. Окно и стили берутся из оригинала.
(() => {
    'use strict';
    const isNum = (x) => typeof x === 'string' && /^[0-9]{1,20}$/.test(x);

    /* UPSTREAM DIALOG */

    // Программные щелчки скриптов страницы не должны отправлять сообщения от имени пользователя.
    for (const type of ['click', 'mousedown', 'keydown']) {
        window.addEventListener(type, (event) => {
            if (!event.isTrusted && event.target instanceof Element && event.target.closest('.fkc-overlay')) event.stopImmediatePropagation();
        }, true);
    }

    let state = { enabled: false, data: null, reported: {} };
    const send = (message) => chrome.runtime.sendMessage(message);

    async function load() {
        try {
            const [{ database }, stored] = await Promise.all([
                chrome.storage.local.get('database'),
                chrome.storage.local.get(['setting:enabled', 'reports']),
            ]);
            state = { enabled: stored['setting:enabled'] ?? true, data: database?.data ?? null, reported: stored.reports ?? {} };
            schedule();
        } catch {
            // Расширение могли перезагрузить: старая вкладка перестаёт показывать кнопку.
        }
    }

    // В светлой теме сайта серые подписи оригинала не читаются: задаём цвет, видимый в обеих темах.
    function ensureStyles() {
        ensureDialogCss();
        if (document.getElementById('fkc-report-css')) return;
        const style = el('style', '', '.fkc-dialog .fkc-text,.fkc-dialog .fkc-label{color:#808080}');
        style.id = 'fkc-report-css';
        document.head.append(style);
    }

    // Что можно сообщить о треке или альбоме: как в оригинале.
    function status(kind, id) {
        const data = state.data;
        const replacement = kind === 'track' && data?.replacements[id];
        const key = replacement ? 'track-wrong' : kind;
        const entry = state.reported[key + '_' + id];
        const sent = typeof entry === 'string' ? entry : Date.now() - entry?.at < 90 * 86_400_000 ? entry.value : undefined;
        if (sent !== undefined && (!replacement || sent === replacement.url)) return { label: 'Уже отправлено', disabled: true };
        if (replacement) return { label: 'В замене цензура', key };
        if (data?.meta[kind === 'album' ? 'albums' : 'tracks'][id]) return { label: 'Уже подменяется', disabled: true };
        return { label: 'Сообщить о цензуре', key };
    }

    let reporting = false;
    async function report(kind, id, info) {
        const current = status(kind, id);
        if (current.disabled) { showToast(current.label); return; }
        if (reporting) return;
        reporting = true;
        try { await reportNow(kind, id, info, current); } finally { reporting = false; }
    }

    async function reportNow(kind, id, info, current) {
        ensureStyles();
        const answer = await askReportComment(current.key);
        if (!answer) return;
        let reply;
        try {
            reply = await send({ type: 'report', kind, id, wrong: current.key === 'track-wrong',
                title: info.title, artists: info.artists, comment: answer.comment, source: answer.source });
        } catch {}
        showToast(!reply?.ok || !reply.data ? 'Не удалось сообщить о цензуре.'
            : current.key === 'track-wrong' ? 'Спасибо! Модераторы проверят замену и поставят версию без цензуры.'
                : 'Спасибо! В скором времени этот ' + (kind === 'album' ? 'альбом' : 'трек') + ' будет добавлен в список автоматически подменяемых.');
        await load();
    }

    function route(href) {
        const url = new URL(href, location.href);
        const track = url.searchParams.get('trackId') ?? /\/track\/(\d+)/.exec(url.pathname)?.[1];
        const album = url.searchParams.get('albumId') ?? /^\/album\/(\d+)/.exec(url.pathname)?.[1];
        if (isNum(track)) return { kind: 'track', id: track };
        return isNum(album) ? { kind: 'album', id: album } : null;
    }

    const textOf = (node) => (node?.textContent ?? '').trim().slice(0, 300);
    const artistsNear = (root) => [...new Set(Array.from(root?.querySelectorAll('a[href*="/artist/"]') ?? [], textOf).filter(Boolean))].join(', ').slice(0, 300);

    // Кнопка у заголовка открытого трека или альбома.
    let button;
    function present() {
        const header = document.querySelector('h1 [class*="PageHeaderTitle_title__"], h1[class*="PageHeaderTitle"]');
        const heading = header?.closest('h1');
        const target = state.enabled && state.data && heading && !heading.closest('[data-fkc-album-page]') && route(location.href);
        if (!target) { button?.remove(); button = undefined; return; }
        const current = status(target.kind, target.id);
        const key = target.kind + target.id + current.label;
        if (button?.isConnected && button.dataset.fkcReport === key && button.parentElement === heading.parentElement) return;
        button?.remove();
        ensureStyles();
        button = el('button', 'fkc-btn fkc-secondary fkc-report', current.label);
        button.type = 'button';
        button.dataset.fkcReport = key;
        button.disabled = Boolean(current.disabled);
        button.style.cssText = 'align-self:flex-start;margin:8px 0;height:36px';
        button.addEventListener('click', (event) => {
            if (event.isTrusted) void report(target.kind, target.id, { title: textOf(header), artists: artistsNear(heading.parentElement) });
        });
        heading.after(button);
    }

    // Пункт в меню «…» строки трека.
    let menuTarget;
    // Клиент открывает меню уже на pointerdown и может останавливать click, поэтому слушаем window.
    window.addEventListener('pointerdown', (event) => {
        if (!event.isTrusted || !(event.target instanceof Element) || event.target.closest('[role="menu"]')) return;
        menuTarget = undefined;
        for (let node = event.target.closest('button'); node && node !== document.body; node = node.parentElement) {
            const links = Array.from(node.querySelectorAll('a[href*="/track/"]'));
            const ids = new Set(links.map((a) => route(a.href)?.id));
            if (ids.size === 1) {
                menuTarget = { id: [...ids][0], info: { title: textOf(links.find(textOf)), artists: artistsNear(node) } };
            }
            if (ids.size) break;
        }
        schedule();
    }, true);

    function presentMenu() {
        const menu = menuTarget && state.enabled && state.data && document.querySelector('[role="menu"]');
        if (!menu || menu.querySelector('[data-fkc-menu]')) return;
        const sample = menu.querySelector('[role="menuitem"]');
        if (!sample) return;
        const { id, info } = menuTarget;
        const item = el('button', sample.className, status('track', id).label);
        item.type = 'button';
        item.setAttribute('role', 'menuitem');
        item.setAttribute('data-fkc-menu', '');
        item.addEventListener('click', (event) => { if (event.isTrusted) void report('track', id, info); });
        (sample.closest('li')?.parentElement ?? sample.parentElement).append(item);
    }

    let timer;
    function schedule() {
        timer ??= setTimeout(() => {
            timer = undefined;
            present();
            presentMenu();
        }, 250);
    }

    document.addEventListener('DOMContentLoaded', () => {
        new MutationObserver((records) => {
            if (records.some(({ target, addedNodes }) => target.closest?.('h1') || Array.from(addedNodes).some((node) => node.nodeType === 1
                && !node.closest('[data-fkc-player], .fkc-overlay, .fkc-report, [data-fkc-web-badge]')))) schedule();
        }).observe(document.body, { childList: true, subtree: true });
        schedule();
    }, { once: true });
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && ('database' in changes || 'reports' in changes || 'setting:enabled' in changes)) void load();
    });
    void load();
})();
