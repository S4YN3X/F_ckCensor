const s3Origin = 'https://s3.spb.sprinthost.ru';
const s3Prefix = '/s3-1030490/';
const githubOrigin = 'https://raw.githubusercontent.com';

const assetPaths = {
    audio: {
        s3: /^tracks\/[A-Za-z0-9._~-]+$/,
        github: /^\/fcensor-data\/FkCensorData(?:_\d+)?\/(?:refs\/heads\/main|main|[0-9a-f]{40})\/tracks\/[^/]+$/,
    },
    lyrics: {
        s3: /^lyrics\/[A-Za-z0-9._~-]+$/,
        github: /^\/fcensor-data\/FkCensorData\/(?:refs\/heads\/main|main|[0-9a-f]{40})\/lyrics\/[^/]+$/,
    },
    cover: {
        s3: /^covers\/[A-Za-z0-9._~-]+\.(?:png|jpe?g)$/i,
        github: /^\/fcensor-data\/FkCensorData\/(?:refs\/heads\/main|main|[0-9a-f]{40})\/covers\/[^/]+\.(?:png|jpe?g)$/i,
    },
};

function sourceAsset(value, type) {
    if (typeof value !== 'string' || !Object.hasOwn(assetPaths, type)) return null;
    try {
        const url = new URL(value.includes('://') ? value : 'https://' + value);
        if (url.username || url.password) return null;
        const paths = assetPaths[type];
        if (url.origin === s3Origin && url.pathname.startsWith(s3Prefix)
            && paths.s3.test(url.pathname.slice(s3Prefix.length))) return url.href;
        if (url.origin === githubOrigin && paths.github.test(url.pathname)) return url.href;
    } catch {}
    return null;
}

export { s3Origin, s3Prefix, sourceAsset };
