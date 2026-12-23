import { SYNC_MS } from './original/list.mjs';
import { refreshList, validCache } from './database/source.mjs';
import { reportCensor } from './report.mjs';

const local = chrome.storage.local;
const session = chrome.storage.session;
const defaults = { enabled: true, followAudio: true, downloadTimeout: 30, theme: 'system', animations: true, uiScale: 100 };
const alarmName = 'refresh-original-list';
const minimumRetryMs = 60_000;
let cachePromise;
let refreshing;
let counterQueue = Promise.resolve();
let alarmPromise;

function readCache() {
    cachePromise ??= local.get('database').then(({ database }) => validCache(database) ? database : null);
    return cachePromise;
}

function updateDatabase(force = false) {
    refreshing ??= (async () => {
        const cache = await readCache();
        const { databaseStatus } = await local.get('databaseStatus');
        if (!force && databaseStatus?.lastAttempt && Date.now() - databaseStatus.lastAttempt < (cache ? SYNC_MS : minimumRetryMs)) return;
        const lastAttempt = Date.now();
        try {
            const next = await refreshList(cache);
            const status = { revision: next.revision, count: next.count, updatedAt: next.updatedAt, lastAttempt };
            const writing = local.set(next === cache ? { databaseStatus: status } : { database: next, databaseStatus: status });
            cachePromise = writing.then(() => next, () => cache);
            await writing;
        } catch {
            await local.set({ databaseStatus: {
                revision: cache?.revision, count: cache?.count ?? 0, updatedAt: cache?.updatedAt, lastAttempt, error: true,
            } });
        }
    })().finally(() => { refreshing = undefined; });
    return refreshing;
}

function schedule() {
    alarmPromise ??= chrome.alarms.get(alarmName).then((existing) => {
        if (!existing) return chrome.alarms.create(alarmName, { periodInMinutes: SYNC_MS / 60000 });
    }).finally(() => { alarmPromise = undefined; });
    return alarmPromise;
}

function launch(force = false) {
    void schedule().catch(console.error);
    void updateDatabase(force).catch(console.error);
}

chrome.runtime.onInstalled.addListener(({ reason, previousVersion }) => {
    // До 0.2.3 синхронизация была экспериментальной и выключенной: сохранённый выбор сбрасывается к новому значению по умолчанию.
    const [major, minor, patch] = (previousVersion ?? '').split('.').map(Number);
    if (reason === 'update' && (major * 10000 + minor * 100 + patch) < 203) void local.remove('setting:followAudio');
    launch(reason === 'update');
});
chrome.runtime.onStartup.addListener(() => launch());
chrome.alarms.onAlarm.addListener(({ name }) => { if (name === alarmName) launch(); });

function fromMusic(sender) {
    return sender.frameId === 0 && sender.tab && sender.origin === 'https://music.yandex.ru'
        && sender.url?.startsWith('https://music.yandex.ru/');
}

function fromUi(sender) {
    return ['ui/popup.html', 'ui/options.html'].some((path) => sender.url === chrome.runtime.getURL(path));
}

async function settings() {
    const entries = await local.get(Object.keys(defaults).map((key) => 'setting:' + key));
    return Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => [key, entries['setting:' + key] ?? fallback]));
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !message || typeof message !== 'object') return;
    let task;
    if (fromMusic(sender) && message.type === 'snapshot') {
        launch();
        task = Promise.all([settings(), readCache()]).then(([options, database]) => ({
            enabled: options.enabled === true,
            followAudio: options.followAudio === true,
            downloadTimeout: options.downloadTimeout,
            revision: database?.revision ?? null,
            data: database && database.revision !== message.revision ? database.data : undefined,
        }));
    } else if (fromMusic(sender) && message.type === 'replacement') {
        counterQueue = counterQueue.catch(() => {}).then(async () => {
            const { replacements = 0 } = await session.get('replacements');
            await session.set({ replacements: replacements + 1 });
        });
        task = counterQueue;
    } else if (fromMusic(sender) && message.type === 'report') {
        task = readCache().then((database) => reportCensor(message,
            typeof message.id === 'string' && Object.hasOwn(database?.data.replacements ?? {}, message.id) ? database.data.replacements[message.id].url : undefined));
    } else if (fromUi(sender) && message.type === 'refresh') {
        task = updateDatabase(true);
    } else if (fromUi(sender) && message.type === 'setting') {
        const { key, value } = message;
        const valid = (['enabled', 'followAudio', 'animations'].includes(key) && typeof value === 'boolean')
            || (key === 'theme' && ['system', 'dark', 'light'].includes(value))
            || (key === 'downloadTimeout' && [10, 20, 30, 60, 120].includes(value))
            || (key === 'uiScale' && [100, 125, 150, 175, 200].includes(value));
        if (valid) task = local.set({ ['setting:' + key]: value });
    }
    if (!task) return;
    task.then((data) => reply({ ok: true, data }), () => reply({ ok: false }));
    return true;
});


