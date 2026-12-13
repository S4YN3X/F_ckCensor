import test from 'node:test';
import assert from 'node:assert/strict';

test('параллельные отчёты сохраняют единый clientId и записи всех вкладок', async t => {
    const data = { reports: { track_1: '', track_2: {value:'',at:1} } };
    const ids = new Set();
    const previous = globalThis.fetch;
    t.after(() => { delete globalThis.chrome; globalThis.fetch = previous; });
    globalThis.chrome = {storage:{local:{
        async get(key) { return structuredClone({[key]:data[key]}); },
        async set(update) { await new Promise(resolve=>setTimeout(resolve,1)); Object.assign(data,update); },
    }}};
    globalThis.fetch = async (url, init) => {
        const {client_id} = JSON.parse(init.body);
        if (client_id) ids.add(client_id);
        return new Response('',{status:201});
    };
    const {reportCensor} = await import('../src/background/report.mjs');
    const send = id => reportCensor({kind:'track',id:String(id)});
    assert.equal(await send(1),false);
    assert.ok((await Promise.all([3,4,5,6].map(send))).every(Boolean));
    assert.deepEqual([...ids],[data.clientId]);
    assert.deepEqual(Object.keys(data.reports).sort(),[1,3,4,5,6].map(id=>'track_'+id));
    assert.equal(await send(4),false);
});
