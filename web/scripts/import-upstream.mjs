import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const checkout = process.argv[2];
if (!checkout) throw new Error('Usage: node scripts/import-upstream.mjs PATH_TO_F_CKCENSOR');
const source = (await readFile(join(checkout, 'assets/inject.js'), 'utf8')).replaceAll('\r\n', '\n');
const section = (start, end) => {
    const first = source.indexOf(start);
    const last = source.indexOf(end, first + start.length);
    if (first < 0 || last < 0) throw new Error('Review upstream changes near ' + start);
    return source.slice(first, last).trimEnd() + '\n';
};
const notice = '// Extracted from S4YN3X/F_ckCensor assets/inject.js (MIT, see LICENSE).\n';
await writeFile('src/original/list.mjs', notice
    + section('    const LISTS = [', '    const APP_SYNC_MS')
    + section('    const COMPAT_VERSION', '    // trackId ->')
    + section('    function compareVersions', '    // Последний удачно')
    + section('    function githubParts', '    async function listUrlAtHead')
    + section('    function mergeLists', '    // Когда началась')
    + '\nexport { LISTS, SYNC_MS, parseListV2, mergeLists, githubParts };\n');

// Глобальные переменные главного окна десктопной версии живут в объекте fkc внутри замыкания адаптера.
const local = (code) => code.replaceAll('window.__fk', 'fkc.__fk');
await writeFile('src/original/renderer.js', local(notice
    + '// Concatenated inside the browser adapter closure by the build.\n'
    + section('    const resultOf', '    const RKN_DISCLAIMER')
    + section('    const RKN_DISCLAIMER', '    const getMeta')
    + section('    const isEmpty', '    // ---- Свои треки')
    + section('    const CUSTOM_BASE', '    const CUSTOM_SEQ')
    + section('    function isCustomId', '    function allocCustomId')
    + section('    function lyricsOf', '    const lyricsCache')
    + section('    function lrcToText', '    async function lyricsResponse')
    + section('    // Объект трека в том виде', '    function splitCustomIds')
    + section('    // API Яндекс Музыки отдаёт и удалённые треки', '    // ---- Лайки треков')
    + section('    function makeDownloadInfo', '    function noteReplaced')
    + section('    function sameAudio', '    // Какой адрес элемент')
    + section('    const normText', '    async function mergeLikedPlaylist')
    + section('    const artistCovers', '    async function processApi')
    + section('    const SVG_NS', '    const XLINK_NS')));

// Окно «Сообщить о цензуре» и его стили: выполняются в изолированном скрипте расширения.
await writeFile('src/original/dialog.js', notice
    + section('    const DIALOG_CSS', '    function spriteIcon')
    + section('    function showToast', '    const coverUrl')
    + section('    // Ссылка на версию без цензуры от пользователя', '    // Как в аддоне: сообщать не о чем'));

// Адреса и публичные ключи очередей модерации оригинала: используются только service worker.
await writeFile('src/original/report.mjs', notice
    + section('    const REPORT_URL', '    const REPORTED_STORAGE')
    + section('    const OWN_REPORT_URL', '    const CLIENT_ID_STORAGE')
    + section('    async function postReport', '    function reportedSet')
    + '\nexport { REPORT_URL, OWN_REPORT_URL, OWN_REPORT_KEY, postReport, reportKey };\n');
