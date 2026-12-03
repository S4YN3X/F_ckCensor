const byId = (id) => document.getElementById(id);
const local = chrome.storage.local;
const session = chrome.storage.session;
const defaults = { enabled: true, followAudio: true, downloadTimeout: 30, theme: 'system', animations: true, uiScale: 100 };
const optionKeys = Object.keys(defaults);
const storageKeys = optionKeys.map((key) => 'setting:' + key);
const date = new Intl.DateTimeFormat('ru', { dateStyle: 'short', timeStyle: 'short' });
const integer = new Intl.NumberFormat('ru');
let updating = false;

byId('version').textContent = 'v' + chrome.runtime.getManifest().version;

function feedback(message) {
    byId('feedback').hidden = !message;
    byId('feedback').textContent = message;
}

async function render() {
    const [values, stats] = await Promise.all([
        local.get([...storageKeys, 'databaseStatus']),
        session.get('replacements'),
    ]);
    const options = Object.fromEntries(optionKeys.map((key) => [key, values['setting:' + key] ?? defaults[key]]));
    const root = document.documentElement;
    if (options.theme === 'system') root.removeAttribute('data-theme');
    else root.dataset.theme = options.theme;
    root.dataset.motion = options.animations ? 'on' : 'off';
    root.style.zoom = options.uiScale / 100;
    if (document.body.classList.contains('popup')) document.body.style.width = Math.min(370, Math.floor(78000 / options.uiScale)) + 'px';
    for (const key of optionKeys) {
        const input = byId(key);
        if (!input) continue;
        if (input.type === 'checkbox') input.checked = options[key];
        else input.value = options[key];
        input.disabled = false;
    }
    const status = values.databaseStatus;
    byId('state').textContent = !options.enabled ? 'Выключены' : status?.count ? 'Включены' : 'Ожидают загрузки базы';
    if (!byId('database')) return;
    byId('database').textContent = updating ? 'Обновляем' :
        status?.error ? (status.count ? 'Используется кэш' : 'Источник недоступен') :
        status?.count ? 'Загружена' : 'Загружаем';
    byId('database').dataset.tone = status?.error && !updating ? 'error' : status?.count && !updating ? 'ok' : '';
    byId('count').textContent = integer.format(status?.count ?? 0);
    byId('replacements').textContent = integer.format(stats.replacements ?? 0);
    byId('updated').textContent = status?.updatedAt ? date.format(status.updatedAt) : 'Ожидается';
}

async function send(message) {
    const reply = await chrome.runtime.sendMessage(message);
    if (!reply?.ok) throw new Error('Нет ответа расширения');
}

for (const key of optionKeys) {
    const input = byId(key);
    input?.addEventListener('change', async () => {
        const value = input.type === 'checkbox' ? input.checked : ['uiScale', 'downloadTimeout'].includes(key) ? Number(input.value) : input.value;
        input.disabled = true;
        try {
            await send({ type: 'setting', key, value });
            feedback('');
        } catch { feedback('Не удалось сохранить настройку'); }
        await render();
    });
}

const refresh = byId('refresh');
refresh?.addEventListener('click', async () => {
    refresh.disabled = updating = true;
    feedback('');
    await render();
    try {
        await send({ type: 'refresh' });
        const { databaseStatus } = await local.get('databaseStatus');
        feedback(databaseStatus?.error ? 'Не удалось получить свежий список' : 'Проверили свежую версию базы');
    } catch { feedback('Не удалось обновить базу'); }
    finally {
        refresh.disabled = updating = false;
        await render();
    }
});
byId('options')?.addEventListener('click', () => chrome.runtime.openOptionsPage());
chrome.storage.onChanged.addListener((changes) => {
    if (['databaseStatus', 'replacements', ...storageKeys].some((key) => Object.hasOwn(changes, key))) {
        void render().catch(() => feedback('Не удалось прочитать состояние'));
    }
});
void render().catch(() => feedback('Не удалось прочитать состояние'));
