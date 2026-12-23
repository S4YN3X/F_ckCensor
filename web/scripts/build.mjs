import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';

const dist = new URL('../dist/', import.meta.url);
await mkdir(dist, { recursive: true });
for (const [source, target] of [
    ['public/manifest.json', 'manifest.json'], ['public/icons', 'icons'], ['LICENSE', 'LICENSE'],
    ['src/background/worker.mjs', 'background.mjs'], ['src/original/report.mjs', 'original/report.mjs'], ['src/database/source.mjs', 'database/source.mjs'], ['src/database/assets.mjs', 'database/assets.mjs'],
    ['src/original/list.mjs', 'original/list.mjs'],
    ['src/ui', 'ui'], ['src/content/artist-albums.css', 'artist-albums.css'],
]) {
    const dest = new URL(target, dist);
    await mkdir(new URL('.', dest), { recursive: true });
    const data = new URL('../' + source, import.meta.url);
    if (source.endsWith('.json')) {
        await writeFile(dest, (await readFile(data, 'utf8')).replace(/^\uFEFF/, ''));
    } else await cp(data, dest, { recursive: true });
}
const sourceAssets = (await readFile(new URL('../src/database/assets.mjs', import.meta.url), 'utf8')).split('\nexport {')[0];
const content = await readFile(new URL('../src/content/content.js', import.meta.url), 'utf8');
await writeFile(new URL('content.js', dist), content.replace('/* SOURCE ASSETS */', () => sourceAssets));
const worker = new URL('background.mjs', dist);
await writeFile(worker, (await readFile(worker, 'utf8')).replace("'./report.mjs'", "'./background-report.mjs'"));
await writeFile(new URL('background-report.mjs', dist), (await readFile(new URL('../src/background/report.mjs', import.meta.url), 'utf8'))
    .replace("'../original/report.mjs'", "'./original/report.mjs'"));
const dialog = await readFile(new URL('../src/original/dialog.js', import.meta.url), 'utf8');
const report = await readFile(new URL('../src/content/report.js', import.meta.url), 'utf8');
await writeFile(new URL('report.js', dist), report.replace('/* UPSTREAM DIALOG */', () => dialog));
const renderer = await readFile(new URL('../src/original/renderer.js', import.meta.url), 'utf8');
const follow = await readFile(new URL('../src/adapters/follow-player.js', import.meta.url), 'utf8');
const ghost = await readFile(new URL('../src/adapters/ghost-player.js', import.meta.url), 'utf8');
const page = await readFile(new URL('../src/adapters/album-page.js', import.meta.url), 'utf8');
const adapter = await readFile(new URL('../src/adapters/main.js', import.meta.url), 'utf8');
await writeFile(new URL('main.js', dist), adapter.replace('/* UPSTREAM RENDERER */', () => renderer)
    .replace('/* SOURCE ASSETS */', () => sourceAssets).replace('/* FOLLOW PLAYER */', () => follow)
    .replace('/* GHOST PLAYER */', () => ghost).replace('/* ALBUM PAGE */', () => page));

