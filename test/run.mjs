// Self-check: loads background.js with a fake `chrome`, resolves real papers, and
// simulates the Firefox Content-Disposition rename flow.  Run: node test/run.mjs
import fs from 'node:fs'; import vm from 'node:vm'; import assert from 'node:assert';

function makeChrome({ firefox }) {
  const store = {}, listeners = {}, calls = [];
  const area = { get: (k, cb) => { const r = k === null ? { ...store } : { [k]: store[k] }; cb ? cb(r) : null; return Promise.resolve(r); },
                 set: (o, cb) => { Object.assign(store, o); cb?.(); }, remove: k => delete store[k] };
  const ev = name => ({ addListener: fn => (listeners[name] = fn) });
  const downloads = {
    onCreated: ev('created'),
    cancel: async id => calls.push(['cancel', id]),
    search: async () => [{ state: 'interrupted' }],
    removeFile: async id => calls.push(['removeFile', id]),
    erase: async q => calls.push(['erase', q.id]),
    download: async o => { calls.push(['download', o.filename]); listeners.created({ id: 99, url: o.url, filename: o.filename }); return 99; },
  };
  if (!firefox) downloads.onDeterminingFilename = ev('determining');
  const webRequest = { onHeadersReceived: ev('headers') };
  return { listeners, calls, chrome: {
    storage: { sync: area, session: area, local: area },
    tabs: { onCreated: ev(), onUpdated: ev(), onRemoved: ev(), get: async () => ({ url: '' }), query: async () => [],
            sendMessage: (id, m, cb) => cb(undefined) },
    runtime: { onMessage: ev(), lastError: null },
    notifications: { create: () => {} },
    downloads, webRequest,
  } };
}

function load(opts) {
  const env = makeChrome(opts);
  const ctx = vm.createContext({ chrome: env.chrome, console: { log() {}, warn() {}, error: console.error },
    fetch, AbortSignal, TextDecoder, DecompressionStream, Uint8Array, URL, setTimeout, clearTimeout, Promise });
  vm.runInContext(fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8'), ctx);
  return { ...env, ctx };
}

// 1. Placeholder bug: a title containing "year"/"journal" must not be clobbered.
{
  const { ctx } = load({ firefox: false });
  const name = await ctx.generateFilename({ author: 'Smith', shortTitle: 'journal-year-review', year: '2020', journal: 'Nature' });
  assert.equal(name, 'Smith_journal-year-review_2020_Nature.pdf');
  console.log('ok  placeholders:', name);
}

// 2. Real resolution (network).
const cases = [
  { url: 'https://www.mdpi.com/2079-9276/9/4/51/pdf', referrer: 'https://doi.org/10.3390/resources9040051', expect: /^Muzirafuti_.*_2020_Resources/ },
  { url: 'https://arxiv.org/pdf/1706.03762', expect: /^Vaswani_.*_2017_/ },
  // Image-only PDF (no text): title/author come from the /Info dictionary at the end of the file.
  { url: 'https://afelma.org/wp-content/uploads/2019/09/interempresas-nov_2018.pdf', expect: /^adolfo_sin-magia-norma-energetica/ },
];
for (const c of cases) {
  const { ctx } = load({ firefox: false });
  const name = await ctx.generateFilename(await ctx.orchestrateMetadata({ url: c.url, referrer: c.referrer || '', mime: 'application/pdf', filename: 'x.pdf' }));
  console.log(c.expect.test(name) ? 'ok ' : 'FAIL', ' resolve:', c.url, '→', name);
}

// 2b. Unidentifiable PDF keeps its original name instead of Author_Untitled_sf_Journal.
{
  const { ctx } = load({ firefox: false });
  const name = await ctx.generateFilename({ _originalName: ctx.originalPdfName({ filename: '', url: 'https://x.org/docs/PROJECT%20MOCKINGBIRD%5B1%5D.pdf' }) });
  assert.equal(name, 'PROJECT MOCKINGBIRD[1].pdf');
  console.log('ok  original name:', name);
}

// 3. Firefox flow: PDF response gets a renamed Content-Disposition (kept inline); HTML untouched.
{
  const { listeners, calls } = load({ firefox: true });
  assert.ok(listeners.headers, 'Firefox listener registered');
  const html = await listeners.headers({ url: 'https://x.org/a', statusCode: 200, tabId: -1, responseHeaders: [{ name: 'Content-Type', value: 'text/html' }] });
  assert.deepEqual(html, {});
  const r = await listeners.headers({ url: 'https://arxiv.org/pdf/1706.03762', statusCode: 200, tabId: -1,
    responseHeaders: [{ name: 'Content-Type', value: 'application/pdf' }, { name: 'content-disposition', value: 'inline; filename="1706.03762.pdf"' }] });
  const cd = r.responseHeaders.filter(h => /content-disposition/i.test(h.name));
  assert.equal(cd.length, 1);
  assert.match(cd[0].value, /^inline; filename="Vaswani_.*\.pdf"/);
  assert.equal(calls.length, 0, 'no cancel / re-download');
  console.log('ok  firefox flow:', cd[0].value);
}

// 4. Name parsing: PubMed initials and word-boundary truncation.
{
  const { ctx } = load({ firefox: false });
  const U = vm.runInContext('Utils', ctx);
  assert.equal(U.getLastName('Satterthwaite D'), 'Satterthwaite');
  assert.equal(U.getLastName('Ashish Vaswani'), 'Vaswani');
  assert.equal(U.getLastName('Talukder, Byomkesh'), 'Talukder');
  const j = U.cleanForFilename('Philosophical transactions of the Royal Society of London Series B Biological sciences');
  assert.ok(j.length <= 60 && !j.endsWith('-Se'), j);
  assert.equal(U.cleanForFilename('PLOS ONE'), 'PLOS-ONE');
  console.log('ok  names:', j);
}

// 4. `date` keyword: save date as DDMMYYYY.
{
  const { ctx } = load({ firefox: false });
  assert.equal(ctx.saveDate(new Date(2026, 11, 1)), '01122026');
  await new Promise(r => ctx.chrome.storage.sync.set({ pdfRenamerConfig: { format: 'author_title_date' } }, r));
  const name = await ctx.generateFilename({ author: 'Smith', shortTitle: 'x', year: '2020', journal: 'J' });
  assert.match(name, /^Smith_x_\d{8}\.pdf$/);
  console.log('ok  date keyword:', name);
}

// 5. Groq vision request (scanned PDFs): images go as image_url parts; the JSON answer is parsed.
{
  const env = makeChrome({ firefox: false });
  let sent;
  const fakeFetch = async (u, o) => { sent = JSON.parse(o.body);
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"title":"Project Mockingbird","author":"Helms","year":"c. 1963","journal":null}' } }] })); };
  const ctx = vm.createContext({ chrome: env.chrome, console: { log() {}, warn: console.warn, error: console.error },
    fetch: fakeFetch, AbortSignal, TextDecoder, Uint8Array, URL, setTimeout, clearTimeout, Promise, Response });
  vm.runInContext(fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8'), ctx);
  const m = await vm.runInContext('AIExtractor', ctx).withGroqVision(['data:image/jpeg;base64,AAA', 'data:image/jpeg;base64,BBB'], 'k', 'https://x.org/a.pdf');
  assert.equal(sent.model, 'qwen/qwen3.8-27b');
  assert.equal(sent.messages[0].content.filter(p => p.type === 'image_url').length, 2);
  assert.deepEqual([m.title, m.author, m.year], ['Project Mockingbird', 'Helms', '1963']);
  console.log('ok  groq vision request:', m.title, m.author, m.year);
}
