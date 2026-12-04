// Отправка сообщения о цензуре в очереди модерации оригинала (порт reportCensor).
import { OWN_REPORT_KEY, OWN_REPORT_URL, REPORT_URL, postReport, reportKey } from '../original/report.mjs';

const local = chrome.storage.local;
const text = (value, limit) => (typeof value === 'string' ? value.trim().slice(0, limit) : '');

function sourceLink(value) {
    try {
        const url = new URL(text(value, 500));
        return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
    } catch { return ''; }
}

// Случайный id установки: нужен очереди только против повторов и спама.
async function clientId() {
    const stored = (await local.get('clientId')).clientId;
    if (stored) return stored;
    const id = crypto.randomUUID();
    await local.set({ clientId: id });
    return id;
}

const sending = new Set();

export async function reportCensor(message, replacementUrl) {
    const key = (message?.wrong === true ? 'track-wrong' : message?.kind) + '_' + message?.id;
    if (sending.has(key)) return false;
    sending.add(key);
    try { return await send(message, replacementUrl); } finally { sending.delete(key); }
}

async function send(message, replacementUrl) {
    const { kind, id } = message;
    if (!['track', 'album'].includes(kind) || typeof id !== 'string' || !/^\d{1,15}$/.test(id)) return false;
    const wrong = message.wrong === true && kind === 'track' && Boolean(replacementUrl);
    const key = (wrong ? 'track-wrong' : kind) + '_' + id;
    const { reports = {} } = await local.get('reports');
    if (reports[key] !== undefined && (!wrong || reports[key] === replacementUrl)) return false;
    const body = { track_id: Number(id), type: kind, replaced: false };
    // Жалоба на замену уходит только в очередь F_ckCensor: в базе FckCensor трека может не быть.
    const jobs = wrong ? [] : [postReport(REPORT_URL, reportKey(), body)];
    const own = {
        ...body,
        title: text(message.title, 300) || null,
        artists: text(message.artists, 300) || null,
        client_id: await clientId(),
    };
    const comment = text(message.comment, 500);
    const source = sourceLink(message.source);
    if (comment) own.comment = comment;
    if (source) own.source_url = source;
    if (wrong) own.wrong = true;
    jobs.push(postReport(OWN_REPORT_URL.replace(/[/]+$/, '') + '/rest/v1/reports', OWN_REPORT_KEY, own));
    const results = await Promise.allSettled(jobs);
    const ok = results.some((result) => result.status === 'fulfilled' && result.value);
    if (ok) await local.set({ reports: { ...(await local.get('reports')).reports, [key]: wrong ? replacementUrl : '' } });
    return ok;
}
