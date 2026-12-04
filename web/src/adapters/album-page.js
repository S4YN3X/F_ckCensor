// Страница удалённого альбома: та же разметка, что у настоящих страниц альбомов сайта.
// Шаблон запоминается при посещении любого обычного альбома.
const TEMPLATE_KEY = 'fkc-album-template';
let rememberedPage;

function rememberTemplate() {
    const page = document.querySelector('[class*="CommonAlbumPage_root"]');
    if (!page || page === rememberedPage || page.closest('[data-fkc-album-page]') || !page.querySelector('h1')
        || !page.querySelector('[class*="CommonTrack_root"]')) return;
    rememberedPage = page;
    const copy = page.cloneNode(true);
    for (const element of copy.querySelectorAll('[data-fkc-web-badge], [data-fkc-report], [data-fkc-play], [data-fkc-cover]')) element.remove();
    Array.from(copy.querySelectorAll('[class*="CommonTrack_root"]')).slice(1)
        .forEach((row) => (row.closest('[class*="virtualItem"]') ?? row).remove());
    const styles = Array.from(document.querySelectorAll('link[rel="stylesheet"]'), (link) => link.getAttribute('href')).filter(Boolean);
    try { localStorage.setItem(TEMPLATE_KEY, JSON.stringify({ html: copy.outerHTML, styles })); } catch {}
}

function nativeAlbumPage(album, queue, details, play) {
    let stored;
    try { stored = JSON.parse(localStorage.getItem(TEMPLATE_KEY)); } catch {}
    if (!stored?.html) return null;
    const page = new DOMParser().parseFromString(stored.html, 'text/html').body.firstElementChild;
    const header = page?.querySelector('[class*="CommonAlbumPage_header"]');
    const row = page?.querySelector('[class*="CommonTrack_root"]');
    if (!header || !row) return null;
    // Шаблон лежит в localStorage сайта: из него убираются активное содержимое и обработчики.
    for (const element of page.querySelectorAll('script, iframe, object, embed')) element.remove();
    for (const element of page.querySelectorAll('*')) {
        for (const { name, value } of Array.from(element.attributes)) {
            if (name.startsWith('on') || name === 'id' || /^\s*javascript:/i.test(value)) element.removeAttribute(name);
        }
    }
    for (const href of stored.styles ?? []) {
        const url = new URL(href, location.href);
        if (!/(^|\.)(yandex\.(ru|net)|yastatic\.net)$/.test(url.hostname)
            || document.querySelector('link[rel="stylesheet"][href="' + CSS.escape(href) + '"]')) continue;
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        document.head.append(link);
    }
    const set = (root, selector, value) => {
        const target = root.querySelector(selector);
        if (target) target.textContent = value;
    };
    // Приписки версии, значки и кнопки расширения принадлежат альбому из шаблона.
    const heading = header.querySelector('h1');
    const title = heading?.querySelector('[class*="PageHeaderTitle_title"]');
    if (title) { title.textContent = album.title; heading.replaceChildren(title); }
    for (const element of page.querySelectorAll('.fkc-report, [data-fkc-report], [data-fkc-web-badge]')) element.remove();
    set(header, '[class*="PageHeaderAlbumMeta_artistLabel"]', details.artists);
    header.querySelector('[class*="PageHeaderAlbumMeta_artistLink"]')?.setAttribute('href', '/artist/' + (album.artists?.[0]?.id ?? ''));
    set(header, '[class*="PageHeaderAlbumMeta_year"]', details.year);
    header.querySelector('[class*="PageHeaderAlbumMeta_artistCover"]')?.remove();
    const image = header.querySelector('img[class*="PageHeaderCover"]');
    if (image) {
        image.removeAttribute('srcset');
        image.removeAttribute('src');
        void details.cover?.then((url) => { if (url) image.src = url; });
    }
    for (const button of header.querySelectorAll('button')) {
        const main = button.textContent.trim() === 'Слушать';
        button.disabled = !main;
        if (!main) {
            if (/^[\d\s]+$/.test(button.textContent)) for (const node of button.querySelectorAll('span')) if (!node.querySelector('svg')) node.textContent = '';
            continue;
        }
        button.setAttribute('data-fkc-play', queue[0]);
        button.addEventListener('click', (event) => { if (event.isTrusted) play(queue[0]); });
    }

    const item = row.closest('[class*="virtualItem"]') ?? row;
    const list = item.parentElement;
    list.removeAttribute('style');
    const template = item.cloneNode(true);
    list.replaceChildren(...queue.map((id, index) => {
        const entry = template.cloneNode(true);
        entry.removeAttribute('style');
        entry.removeAttribute('data-index');
        entry.style.position = 'static';
        const target = entry.matches('[class*="CommonTrack_root"]') ? entry : entry.querySelector('[class*="CommonTrack_root"]');
        set(entry, '[class*="PlayButtonWithPosition_position"]', String(index + 1));
        set(entry, '[class*="Meta_title__"]', trackName(id));
        entry.querySelector('[class*="Meta_albumLink"]')?.removeAttribute('href');
        for (const extra of entry.querySelectorAll('[class*="Meta_explicitMarkContainer"], [class*="Meta_artists"], [class*="Meta_version"]')) extra.remove();
        set(entry, '[class*="CommonControlsBar_duration"]', clock((getMeta().tracks[id]?.durationMs ?? NaN) / 1000));
        for (const button of entry.querySelectorAll('button')) button.disabled = !String(button.className).includes('playButton');
        target.setAttribute('aria-label', trackName(id));
        target.setAttribute('data-fkc-play', id);
        target.style.cursor = 'pointer';
        target.addEventListener('click', (event) => {
            if (!event.isTrusted) return;
            event.preventDefault();
            play(id);
        });
        return entry;
    }));
    // Остальные блоки настоящего альбома к этому альбому не относятся.
    for (const child of Array.from(list.parentElement.children)) if (child !== header && child !== list) child.remove();
    return page;
}
