// Self-check: loads background.js with a fake `chrome`, resolves real papers, and
// simulates the Firefox cancel + re-download flow.  Run: node test/run.mjs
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
  return { listeners, calls, chrome: {
    storage: { sync: area, session: area, local: area },
    tabs: { onCreated: ev(), onUpdated: ev(), onRemoved: ev(), get: async () => ({ url: '' }), query: async () => [],
            sendMessage: (id, m, cb) => cb(undefined) },
    runtime: { onMessage: ev(), lastError: null },
    notifications: { create: () => {} },
    downloads,
  } };
}

function load(opts) {
  const env = makeChrome(opts);
  const ctx = vm.createContext({ chrome: env.chrome, console: { log() {}, warn() {}, error: console.error },
    fetch, AbortSignal, TextDecoder, URL, setTimeout, clearTimeout, Promise });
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
];
for (const c of cases) {
  const { ctx } = load({ firefox: false });
  const name = await ctx.generateFilename(await ctx.orchestrateMetadata({ url: c.url, referrer: c.referrer || '', mime: 'application/pdf', filename: 'x.pdf' }));
  console.log(c.expect.test(name) ? 'ok ' : 'FAIL', ' resolve:', c.url, '→', name);
}

// 3. Firefox flow: original is cancelled+erased, file re-downloaded once with the new name, no loop.
{
  const { listeners, calls } = load({ firefox: true });
  assert.ok(listeners.created, 'Firefox listener registered');
  await listeners.created({ id: 1, url: 'https://arxiv.org/pdf/1706.03762', filename: '/home/u/Descargas/1706.03762.pdf', mime: 'application/pdf' });
  const dl = calls.filter(c => c[0] === 'download');
  assert.deepEqual(calls.slice(0, 2), [['cancel', 1], ['erase', 1]]);
  assert.equal(dl.length, 1);
  console.log('ok  firefox flow:', JSON.stringify(calls));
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
