// ==========================================
// CONFIGURATION
// ==========================================

// pdf.js renders scanned PDFs for the vision model. Chrome's service worker loads it here;
// Firefox lists it in background.scripts before this file.
if (typeof importScripts === 'function' && typeof pdfjsLib === 'undefined') {
  importScripts('lib/pdf.min.js', 'lib/pdf.worker.min.js');
}

// Groq retired llama-3.3-70b-versatile for free/dev keys on 2026-08-16; this one also reads images.
const GROQ_MODEL = 'qwen/qwen3.8-27b';

const DEFAULT_CONFIG = {
  enabled: true,
  format: "author_title_year_journal",
  titleWords: 5,
  maxFilenameLength: 120,
  notificationsEnabled: true,
  aiEnabled: false,
  aiProvider: "groq",   // "groq" | "claude"
  groqApiKey: "",
  claudeApiKey: ""
};

async function getConfig() {
  return new Promise((resolve) => {
    chrome.storage.sync.get('pdfRenamerConfig', (data) => {
      resolve({ ...DEFAULT_CONFIG, ...(data.pdfRenamerConfig || {}) });
    });
  });
}

async function showNotification(title, message) {
  const config = await getConfig();
  if (config.notificationsEnabled) {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon48.png',
      title: title,
      message: message
    });
  }
}

// ==========================================
// ==========================================
// SESSION STORAGE HELPERS
// Uses chrome.storage.session (persists across service worker restarts,
// cleared when Chrome closes). This fixes the #1 bug: Chrome kills the
// service worker every ~30s of inactivity, wiping all in-memory Maps.
// ==========================================

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

// chrome.storage.session: supported in Chrome 102+ and Firefox 115+.
// For Firefox < 115, fall back to storage.local transparently.
const _sessionStore = chrome.storage?.session ?? chrome.storage.local;

const Session = {
  get: (key) => new Promise(resolve =>
    _sessionStore.get(key, d => resolve(d[key] ?? null))
  ),
  set: (key, value) => new Promise(resolve =>
    _sessionStore.set({ [key]: value }, resolve)
  ),
  del: (key) => _sessionStore.remove(key)
};

// ── Tab opener tracking ───────────────────────────────────────────────────
// key: "opener_<childTabId>"  value: parentTabId (number)

chrome.tabs.onCreated.addListener((tab) => {
  if (tab.openerTabId) {
    Session.set(`opener_${tab.id}`, tab.openerTabId);
    console.log(`[TabTracker] Tab ${tab.id} opened by tab ${tab.openerTabId}`);
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (tab.openerTabId) {
    Session.get(`opener_${tabId}`).then(existing => {
      if (!existing) Session.set(`opener_${tabId}`, tab.openerTabId);
    });
  }
});

async function getTabOpener(tabId) {
  return Session.get(`opener_${tabId}`);
}

// ── Metadata cache ────────────────────────────────────────────────────────
// key: "meta_<tabId>"  value: { metadata, timestamp, url }

async function cacheMetaForTab(tabId, metadata, url) {
  await Session.set(`meta_${tabId}`, { metadata, timestamp: Date.now(), url: url || '' });
  console.log(`[Cache] ✅ Stored for tab ${tabId}:`, metadata.title?.substring(0, 55));
}

async function getCachedMeta(tabId) {
  const entry = await Session.get(`meta_${tabId}`);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) { Session.del(`meta_${tabId}`); return null; }
  return entry.metadata;
}

// URL-based cache — written directly by contentScript, survives SW sleep
function makeUrlKey(href) {
  const base = (href || '').split('?')[0].split('#')[0].substring(0, 160);
  return 'meta_url_' + base.replace(/[^a-zA-Z0-9]/g, '_');
}

async function getCachedMetaByURL(url) {
  if (!url) return null;
  const entry = await Session.get(makeUrlKey(url));
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) { Session.del(makeUrlKey(url)); return null; }
  return entry.metadata;
}

// Clean up session keys when tab closes
chrome.tabs.onRemoved.addListener((tabId) => {
  Session.del(`meta_${tabId}`);
  Session.del(`opener_${tabId}`);
});

// ── Listen for proactive cache pushes from contentScript ──────────────────
chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (req.action === "cacheMetadata" && sender.tab?.id && req.metadata) {
    // Store by tab ID
    cacheMetaForTab(sender.tab.id, req.metadata, sender.tab.url);
    // Also store by URL key (redundant with contentScript direct write, but ensures consistency)
    if (req.urlKey) {
      Session.set(req.urlKey, { metadata: req.metadata, timestamp: Date.now(), url: sender.tab.url || '' });
    }
  }
  if (req.action === "ping") sendResponse({ pong: true });
});

// ── PUBLISHER CDN DOMAINS — skip PDF download to avoid bot detection ──────
// These sites use protected CDNs. Downloading the PDF triggers CAPTCHAs.
// For these, we rely on the cached page metadata + DOI APIs only.
const SKIP_PDF_DOWNLOAD_DOMAINS = new Set([
  'pdf.sciencedirectassets.com',
  'sciencedirectassets.com',
  'reader.elsevier.com',
  'pubs.acs.org',
  'pubs.rsc.org',
  'onlinelibrary.wiley.com',
  'link.springer.com',
  'nature.com',
  'researchgate.net',
  'academia.edu',
  'tandfonline.com',
  'journals.sagepub.com',
  'ieeexplore.ieee.org',
  'acm.org'
]);

function shouldSkipPDFDownload(url) {
  try {
    const hostname = new URL(url).hostname.replace('www.', '');
    return [...SKIP_PDF_DOWNLOAD_DOMAINS].some(d => hostname.includes(d));
  } catch(_) { return false; }
}

// ==========================================
// UTILITIES
// ==========================================

const Utils = {
  cleanForFilename: (str) => {
    if (!str) return "";
    return str
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')           // Remove diacritics (á→a, ñ→n, etc.)
      .replace(/[\/\\:*?"<>|.]/g, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, "")
      .replace(/^(.{0,60})(-.*)?$/, (all, head, rest) => rest && head ? head : all.substring(0, 60));
  },

  recortarTitulo: (titulo, wordCount = 5) => {
    if (!titulo) return "Untitled";
    const STOPWORDS = new Set([
      "the","a","an","and","or","but","of","for","in","on","to","with","at","by",
      "from","as","is","was","are","were","be","its","it","this","that","these",
      "those","their","which","using","based","new","novel","role","effect","study",
      "el","la","los","las","un","una","y","o","de","para","en","con","del","al","se"
    ]);
    let clean = titulo.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^\w\s-]/g, "").trim();
    let words = clean.split(/\s+/).filter(p => p.length > 1 && !STOPWORDS.has(p));
    return (words.slice(0, wordCount).join("-")) || "Paper";
  },

  extractDOI: (text) => {
    if (!text) return null;
    const patterns = [
      /\b(10\.\d{4,9}\/[-._;()\/:a-zA-Z0-9]+[a-zA-Z0-9])/,
      /doi\.org\/(10\.\d{4,9}\/[-._;()\/:a-zA-Z0-9]+)/i,
      /doi[:\s]+(10\.\d{4,9}\/[-._;()\/:a-zA-Z0-9]+)/i
    ];
    for (const p of patterns) {
      const m = text.match(p);
      if (m) return m[1].replace(/[.,;:]+$/, '');
    }
    return null;
  },

  titleSimilarity: (a, b) => {
    if (!a || !b) return 0;
    const norm = s => s.toLowerCase().replace(/[^\w\s]/g, '').split(/\s+/).filter(w => w.length > 3);
    const wa = new Set(norm(a));
    const wb = new Set(norm(b));
    let common = 0;
    for (const w of wa) if (wb.has(w)) common++;
    return common / Math.max(wa.size, wb.size, 1);
  },

  getLastName: (fullName) => {
    if (!fullName) return null;
    const clean = fullName.trim().replace(/^(Dr\.|Prof\.|Mr\.|Ms\.)\s*/i, '');
    // "Last, First" format
    if (clean.includes(',') && !clean.includes(' and ') && !clean.includes('&')) {
      return clean.split(',')[0].trim();
    }
    // "First Last" format - return last token
    const parts = clean.split(/\s+/);
    if (parts.length > 1 && /^[A-Z]{1,3}$/.test(parts[parts.length - 1])) return parts.slice(0, -1).join(' ');
    return parts[parts.length - 1];
  }
};

// ==========================================
// API #1: CrossRef (Best for journal articles)
// ==========================================

const CrossRefAPI = {
  byDOI: async (doi) => {
    try {
      console.log("[CrossRef] Querying:", doi);
      const res = await fetch(
        `https://api.crossref.org/works/${encodeURIComponent(doi)}?mailto=elimelec@thermalsustain.org`,
        { signal: AbortSignal.timeout(6000) }
      );
      if (!res.ok) return null;
      const { message: m } = await res.json();
      if (!m) return null;

      const author = m.author?.[0]
        ? (m.author[0].family || Utils.getLastName(m.author[0].name) || "Unknown")
        : "Unknown";

      const year = m.published?.['date-parts']?.[0]?.[0]?.toString()
        || m['published-print']?.['date-parts']?.[0]?.[0]?.toString()
        || null;

      const journal = m['container-title']?.[0] || m.publisher || null;

      return { source:"crossref", confidence:0.97, title:m.title?.[0]||null, author, year, journal, doi };
    } catch (e) { console.warn("[CrossRef]", e.message); return null; }
  }
};

// ==========================================
// API #2: Semantic Scholar (250M+ papers, free)
// ==========================================

const SemanticScholarAPI = {
  byDOI: async (doi) => {
    try {
      console.log("[S2] Querying by DOI:", doi);
      const res = await fetch(
        `https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(doi)}?fields=title,authors,year,venue,publicationVenue`,
        { signal: AbortSignal.timeout(6000) }
      );
      if (!res.ok) return null;
      const d = await res.json();
      if (!d.title) return null;

      const author = d.authors?.[0]?.name ? Utils.getLastName(d.authors[0].name) : "Unknown";
      const journal = d.publicationVenue?.name || d.venue || null;

      return { source:"semantic-scholar", confidence:0.93, title:d.title, author, year:d.year?.toString()||null, journal, doi };
    } catch (e) { console.warn("[S2 DOI]", e.message); return null; }
  },

  byTitle: async (title) => {
    if (!title || title.length < 15) return null;
    try {
      console.log("[S2] Searching by title:", title.substring(0, 60));
      const res = await fetch(
        `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(title)}&limit=3&fields=title,authors,year,venue,publicationVenue,externalIds`,
        { signal: AbortSignal.timeout(7000) }
      );
      if (!res.ok) return null;
      const d = await res.json();
      if (!d.data?.length) return null;

      // Find best match by title similarity
      let best = null, bestScore = 0;
      for (const p of d.data) {
        const score = Utils.titleSimilarity(title, p.title);
        if (score > bestScore) { bestScore = score; best = p; }
      }
      if (!best || bestScore < 0.45) return null;

      const author = best.authors?.[0]?.name ? Utils.getLastName(best.authors[0].name) : "Unknown";
      const journal = best.publicationVenue?.name || best.venue || null;

      return {
        source: "semantic-scholar-search",
        confidence: 0.65 + bestScore * 0.25,
        title: best.title, author,
        year: best.year?.toString() || null,
        journal,
        doi: best.externalIds?.DOI || null
      };
    } catch (e) { console.warn("[S2 Search]", e.message); return null; }
  }
};

// ==========================================
// API #3: OpenAlex (200M+ works, free)
// ==========================================

const OpenAlexAPI = {
  byDOI: async (doi) => {
    try {
      console.log("[OpenAlex] Querying:", doi);
      const res = await fetch(
        `https://api.openalex.org/works/doi:${encodeURIComponent(doi)}?select=title,authorships,publication_year,primary_location`,
        {
          headers: { 'User-Agent': 'AcademicPDFRenamer/2.0 (mailto:elimelec@thermalsustain.org)' },
          signal: AbortSignal.timeout(6000)
        }
      );
      if (!res.ok) return null;
      const d = await res.json();
      if (!d.title) return null;

      const firstAuthor = d.authorships?.[0]?.author?.display_name;
      const author = firstAuthor ? Utils.getLastName(firstAuthor) : "Unknown";
      const journal = d.primary_location?.source?.display_name || null;

      return { source:"openalex", confidence:0.93, title:d.title, author, year:d.publication_year?.toString()||null, journal, doi };
    } catch (e) { console.warn("[OpenAlex]", e.message); return null; }
  }
};

// Try all DOI APIs in parallel, return first success
async function resolveByDOI(doi) {
  // CrossRef first (most complete metadata for journals)
  const crossref = await CrossRefAPI.byDOI(doi);
  if (crossref) return crossref;
  // Then S2 and OpenAlex in parallel
  const [s2, oa] = await Promise.all([
    SemanticScholarAPI.byDOI(doi),
    OpenAlexAPI.byDOI(doi)
  ]);
  return s2 || oa || null;
}

// ==========================================
// URL-BASED ID EXTRACTORS
// Extract known IDs from URLs for direct API lookup
// ==========================================

function extractKnownIDs(url) {
  if (!url) return {};
  const ids = {};

  // arXiv: arxiv.org/abs/2603.14312 or arxiv.org/pdf/2603.14312
  const arxiv = url.match(/arxiv\.org\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5}(?:v\d+)?)/i)
    || url.match(/arxiv\.org\/(?:abs|pdf|html)\/((?:cs|math|physics|q-bio|stat|econ|eess|gr-qc|hep-[a-z]+|nlin|nucl-[a-z]+|quant-ph|cond-mat)[./][^\s?#&]+)/i);
  if (arxiv) ids.arxiv = arxiv[1].replace('/', '.');

  // PubMed Central: pmc.ncbi.nlm.nih.gov/articles/PMC2935117
  const pmc = url.match(/pmc\.ncbi\.nlm\.nih\.gov\/articles\/(PMC\d+)/i);
  if (pmc) ids.pmc = pmc[1];

  // PubMed: pubmed.ncbi.nlm.nih.gov/12345678
  const pubmed = url.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d{6,9})/);
  if (pubmed) ids.pubmed = pubmed[1];

  // DOI in URL
  const doi = Utils.extractDOI(url);
  if (doi) ids.doi = doi;

  return ids;
}

// Resolve arXiv ID via Semantic Scholar (free, no key needed)
const ArxivAPI = {
  byId: async (arxivId) => {
    try {
      console.log("[arXiv→S2] Querying:", arxivId);
      const res = await fetch(
        `https://api.semanticscholar.org/graph/v1/paper/ARXIV:${encodeURIComponent(arxivId)}?fields=title,authors,year,venue,publicationVenue,externalIds`,
        { signal: AbortSignal.timeout(7000) }
      );
      if (!res.ok) return null;
      const d = await res.json();
      if (!d.title) return null;
      const author = d.authors?.[0]?.name ? Utils.getLastName(d.authors[0].name) : "Unknown";
      const journal = d.publicationVenue?.name || d.venue || "arXiv";
      const doi = d.externalIds?.DOI || null;
      return { source:"arxiv-s2", confidence:0.93, title:d.title, author, year:d.year?.toString()||null, journal, doi };
    } catch(e) { console.warn("[arXiv]", e.message); return null; }
  }
};

// Resolve PMC ID via NCBI E-utilities (free, no key needed)
const PubMedAPI = {
  byPMC: async (pmcId) => {
    try {
      console.log("[PMC] Querying:", pmcId);
      const numId = pmcId.replace('PMC','');
      const res = await fetch(
        `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pmc&id=${numId}&retmode=json`,
        { signal: AbortSignal.timeout(7000) }
      );
      if (!res.ok) return null;
      const d = await res.json();
      const item = d.result?.[numId];
      if (!item) return null;
      const author = item.authors?.[0]?.name ? Utils.getLastName(item.authors[0].name) : "Unknown";
      const journal = item.fulljournalname || item.source || null;
      const year = item.pubdate?.match(/\d{4}/)?.[0] || null;
      const doi = item.elocationid?.match(/10\.\d{4,}\/\S+/)?.[0] || null;
      return { source:"pubmed-pmc", confidence:0.93, title:item.title||null, author, year, journal, doi };
    } catch(e) { console.warn("[PMC]", e.message); return null; }
  }
};


// ==========================================
// AI EXTRACTOR (Groq free / Claude cheap)
// ==========================================

const AIExtractor = {
  prompt: (text, url) => {
    const urlContext = url ? `\nSource URL: ${url.substring(0, 200)}` : '';
    return `Extract bibliographic metadata from this academic PDF content. Return ONLY a valid JSON object, no explanation or markdown.

IMPORTANT: Some PDFs have a repository cover page on page 1 and the actual article starts on page 2. Look for the ARTICLE title and author, not the repository name.
${urlContext}

JSON schema:
{
  "title": "complete article title (string or null — NOT the journal/repository name)",
  "author": "last name of first author ONLY (string or null)",
  "year": "4-digit publication year (string or null)",
  "journal": "journal or conference name (string or null — NOT the repository)"
}

PDF text (first 2 pages):
---
${text.substring(0, 3500)}
---`;
  },

  withGroq: async (text, apiKey, url) => {
    if (!apiKey) return null;
    try {
      console.log("[Groq] AI extraction...");
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: GROQ_MODEL,
          reasoning_effort: 'none',
          max_tokens: 300,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: 'You are a bibliographic metadata extraction tool. Return only valid JSON.' },
            { role: 'user', content: AIExtractor.prompt(text, url) }
          ]
        }),
        signal: AbortSignal.timeout(12000)
      });
      if (!res.ok) { console.warn("[Groq] HTTP", res.status, await res.text()); return null; }
      const d = await res.json();
      const parsed = JSON.parse(d.choices?.[0]?.message?.content || '{}');
      return { source:"groq-ai", confidence:0.82,
        title:parsed.title||null, author:parsed.author||null,
        year:parsed.year?.toString()||null, journal:parsed.journal||null };
    } catch (e) { console.warn("[Groq]", e.message); return null; }
  },

  withClaude: async (text, apiKey, url) => {
    if (!apiKey) return null;
    try {
      console.log("[Claude] AI extraction...");
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: 'claude-haiku-4-5-20251001',
          max_tokens: 300,
          messages: [{ role: 'user', content: AIExtractor.prompt(text, url) }]
        }),
        signal: AbortSignal.timeout(15000)
      });
      if (!res.ok) { console.warn("[Claude] HTTP", res.status); return null; }
      const d = await res.json();
      const content = d.content?.[0]?.text || '';
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return null;
      const parsed = JSON.parse(jsonMatch[0]);
      return { source:"claude-ai", confidence:0.88,
        title:parsed.title||null, author:parsed.author||null,
        year:parsed.year?.toString()||null, journal:parsed.journal||null };
    } catch (e) { console.warn("[Claude]", e.message); return null; }
  },

  // Scanned PDFs: same JSON fields, read from images of the first pages.
  withGroqVision: async (images, apiKey, url) => {
    try {
      console.log("[Groq vision] Reading scanned page...");
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: GROQ_MODEL,
          reasoning_effort: 'none',
          max_tokens: 300,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content: [
            { type: 'text', text: AIExtractor.prompt('(scanned pages: read the images, in page order)', url) },
            ...images.map(u => ({ type: 'image_url', image_url: { url: u } }))
          ] }]
        }),
        signal: AbortSignal.timeout(25000)
      });
      if (!res.ok) { console.warn("[Groq vision] HTTP", res.status, await res.text()); return null; }
      const content = (await res.json()).choices?.[0]?.message?.content || '';
      const parsed = JSON.parse(content.match(/\{[\s\S]*\}/)?.[0] || '{}');
      return { source:"groq-vision", confidence:0.75,
        title:parsed.title||null, author:parsed.author||null,
        year:parsed.year?.toString().match(/\d{4}/)?.[0]||null, journal:parsed.journal||null };
    } catch (e) { console.warn("[Groq vision]", e.message); return null; }
  },

  extract: async (text, config, url) => {
    if (!config.aiEnabled || !text || text.length < 50) return null;
    if (config.aiProvider === 'groq' && config.groqApiKey)
      return AIExtractor.withGroq(text, config.groqApiKey, url);
    if (config.aiProvider === 'claude' && config.claudeApiKey)
      return AIExtractor.withClaude(text, config.claudeApiKey, url);
    return null;
  }
};

// ==========================================
// PDF EXTRACTOR (IMPROVED)
// ==========================================

const PdfExtractor = {
  // Rendering needs the whole file; skip huge ones so the rename never stalls.
  downloadFull: async (url, maxBytes = 40e6) => {
    try {
      const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
      if (!res.ok || Number(res.headers.get('content-length')) > maxBytes) return null;
      const buf = await res.arrayBuffer();
      return buf.byteLength <= maxBytes ? buf : null;
    } catch (e) { console.warn("[PDF Full]", e.message); return null; }
  },

  // First pages as JPEG data URLs (scans often open with a cover page). OffscreenCanvas because Chrome's service worker has no DOM.
  renderPages: async (buffer, maxPages = 2) => {
    if (typeof pdfjsLib === 'undefined' || typeof OffscreenCanvas === 'undefined') return null;
    const canvasFactory = {
      create: (w, h) => { const canvas = new OffscreenCanvas(w, h); return { canvas, context: canvas.getContext('2d') }; },
      reset: (cc, w, h) => { cc.canvas.width = w; cc.canvas.height = h; },
      destroy: (cc) => { cc.canvas.width = cc.canvas.height = 0; cc.canvas = cc.context = null; },
    };
    // isEvalSupported:false closes CVE-2024-4367 in this pdf.js version.
    const doc = await pdfjsLib.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false,
      disableFontFace: true, useSystemFonts: false, canvasFactory, verbosity: 0 }).promise;
    try {
      const images = [];
      for (let n = 1; n <= Math.min(maxPages, doc.numPages); n++) {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(3, 1600 / Math.max(base.width, base.height)) });
        const { canvas, context } = canvasFactory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
        context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: context, viewport }).promise;
        const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
        images.push(await new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = fail; r.readAsDataURL(blob); }));
      }
      return images;
    } finally { doc.destroy(); }
  },

  download: async (url, bytes = 80000) => {  // 80KB = ~2 pages of most PDFs
    try {
      const res = await fetch(url, {
        headers: { 'Range': `bytes=0-${bytes}` },
        cache: 'no-store', // Firefox: don't wait on the cache entry of the PDF we are holding in onHeadersReceived
        signal: AbortSignal.timeout(12000)
      });
      if (!res.ok && res.status !== 206) {
        // Server doesn't support range requests — try full download
        const full = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
        return full.ok ? full.arrayBuffer() : null;
      }
      return res.arrayBuffer();
    } catch (e) { console.warn("[PDF Download]", e.message); return null; }
  },

  // The /Info dictionary (Title, Author) usually sits in the trailer at the end of the file.
  downloadTail: async (url, bytes = 65536) => {
    try {
      const res = await fetch(url, { headers: { 'Range': `bytes=-${bytes}` }, cache: 'no-store', signal: AbortSignal.timeout(12000) });
      return res.status === 206 ? res.arrayBuffer() : null;
    } catch (e) { console.warn("[PDF Tail]", e.message); return null; }
  },

  // PDF strings are latin1 bytes holding PDFDocEncoding, UTF-16BE (BOM FE FF) or, from some tools, UTF-8.
  decodeString: (bin) => {
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0) & 255);
    if (bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (_) { return bin; }
  },

  // Parse /Title /Author /CreationDate from PDF dictionary
  parseMetaDict: (buffer) => {
    try {
      const raw = new TextDecoder('latin1').decode(new Uint8Array(buffer));
      const meta = { source:"pdf-dict", confidence:0.6 };

      const getField = (key) => {
        const patterns = [
          new RegExp(`\\/${key}\\s*\\(([^)]{2,300})\\)`, 'i'),
          new RegExp(`\\/${key}\\s*<([0-9A-Fa-f]{4,600})>`, 'i')
        ];
        for (const p of patterns) {
          const m = raw.match(p);
          if (m) {
            let val = m[1];
            // Hex decode
            if (p === patterns[1]) {
              val = val.match(/.{2}/g).map(h => String.fromCharCode(parseInt(h,16))).join('');
            } else {
              val = val.replace(/\\([0-7]{1,3})/g, (_, o) => String.fromCharCode(parseInt(o, 8) & 255))
                       .replace(/\\(.)/g, '$1');
            }
            return PdfExtractor.decodeString(val).replace(/[\x00-\x1F]/g, ' ').trim() || null;
          }
        }
        return null;
      };

      meta.title  = getField('Title');
      meta.author = getField('Author');
      const year  = raw.match(/\/CreationDate\s*\(D:(\d{4})/i);
      if (year) meta.year = year[1];
      meta.journal = getField('Subject');

      return (meta.title || meta.author) ? meta : null;
    } catch(e) { return null; }
  },

  // Extract readable text from PDF content streams (BT...ET blocks)
  // Most PDFs keep page text in FlateDecode streams; inflate them (tolerates the truncated Range download).
  inflateStreams: async (raw) => {
    if (typeof DecompressionStream === 'undefined') return '';
    let out = '', pos = 0, n = 0;
    while (n < 60 && out.length < 400000) {
      const s = raw.indexOf('stream', pos);
      if (s < 0) break;
      pos = s + 6;
      if (raw.startsWith('end', s - 3)) continue;
      const dict = raw.substring(Math.max(0, s - 600), s);
      const dictStart = dict.lastIndexOf(' obj');
      const d = dictStart >= 0 ? dict.substring(dictStart) : dict;
      if (!d.includes('/FlateDecode') || /\/Subtype\s*\/Image/.test(d)) continue;
      const start = raw[pos] === '\r' ? pos + 2 : pos + 1;
      let end = raw.indexOf('endstream', start);
      if (end < 0) end = raw.length;
      const bytes = Uint8Array.from(raw.substring(start, end), c => c.charCodeAt(0));
      n++;
      try {
        const ds = new DecompressionStream('deflate');
        const w = ds.writable.getWriter();
        w.write(bytes).catch(() => {}); w.close().catch(() => {});
        const r = ds.readable.getReader(), dec = new TextDecoder('latin1');
        try { for (;;) { const { done, value } = await r.read(); if (done) break; out += dec.decode(value, { stream: true }); } }
        catch (_) {} // truncated/corrupt stream: keep what was inflated
        out += '\n';
      } catch (_) {}
      pos = end;
    }
    return out;
  },

  extractText: async (buffer) => {
    try {
      const plain = new TextDecoder('latin1').decode(new Uint8Array(buffer));
      const raw = plain + '\n' + await PdfExtractor.inflateStreams(plain);
      let text = '';

      // Extract from BT (Begin Text) ... ET (End Text) blocks
      const btRe = /BT([\s\S]{1,4000}?)ET/g;
      let bm;
      while ((bm = btRe.exec(raw)) !== null && text.length < 4000) {
        const block = bm[1];

        // (text) Tj  and  (text) '  and  (text) "
        const tjRe = /\(([^)]{1,300})\)\s*(?:Tj|'|")/g;
        let tm;
        while ((tm = tjRe.exec(block)) !== null) {
          const s = tm[1]
            .replace(/\\n/g,' ').replace(/\\r/g,' ').replace(/\\t/g,' ')
            .replace(/\\\(/g,'(').replace(/\\\)/g,')').replace(/\\\\/g,'\\');
          if (/[a-zA-Z]{2,}/.test(s)) text += s + ' ';
        }

        // [(text)-kern(text)] TJ
        const tjArrRe = /\[([^\]]{1,600})\]\s*TJ/g;
        let ta;
        while ((ta = tjArrRe.exec(block)) !== null) {
          const parts = ta[1].match(/\(([^)]*)\)/g) || [];
          for (const p of parts) {
            const s = p.slice(1,-1);
            if (/[a-zA-Z]{2,}/.test(s)) text += s + ' ';
          }
        }
      }

      // Fallback: extract runs of printable words if BT/ET failed
      if (text.length < 80) {
        const clean = raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x80-\x9F]/g,' ');
        const runs = clean.match(/[A-Z][a-zA-Z\s,.:;\-']{10,250}/g) || [];
        text = runs.filter(r => /[A-Z][a-z]{2,}/.test(r)).slice(0,60).join(' ');
      }

      return text.length > 30 ? text.substring(0, 4000) : null;
    } catch(e) { return null; }
  },

  // Find DOI anywhere in the raw PDF binary
  findDOI: (buffer) => {
    try {
      const raw = new TextDecoder('latin1').decode(new Uint8Array(buffer))
        .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,' ');
      return Utils.extractDOI(raw.substring(0, 15000));
    } catch(e) { return null; }
  }
};

// Extract DOI from well-known publisher URL patterns
function extractDOIFromURL(url) {
  if (!url) return null;

  // Direct DOI in URL
  const direct = Utils.extractDOI(url);
  if (direct) return direct;

  // ScienceDirect: /science/article/pii/S0304380026000906 → search CrossRef by PII
  const sdPII = url.match(/\/pii\/([A-Z0-9]{17,18})/i);
  if (sdPII) return `PII:${sdPII[1]}`; // Special marker, handled below

  // Springer: /article/10.1007/s12345-021-00123-4
  const springer = url.match(/\/article\/(10\.\d{4,}\/[^\s?#&]+)/);
  if (springer) return springer[1];

  // Wiley: /doi/10.1111/abc.12345
  const wiley = url.match(/\/doi\/(10\.\d{4,}\/[^\s?#&]+)/);
  if (wiley) return wiley[1];

  // Taylor & Francis: /doi/full/10.1080/...
  const tf = url.match(/\/doi\/(?:full|abs|pdf)\/(10\.\d{4,}\/[^\s?#&]+)/);
  if (tf) return tf[1];

  return null;
}

// Resolve ScienceDirect PII to DOI via CrossRef search
async function resolvePII(pii) {
  try {
    console.log("[PII] Searching CrossRef for PII:", pii);
    const res = await fetch(
      `https://api.crossref.org/works?filter=alternative-id:${encodeURIComponent(pii)}&rows=1&mailto=elimelec@thermalsustain.org`,
      { signal: AbortSignal.timeout(6000) }
    );
    if (!res.ok) return null;
    const { message } = await res.json();
    const item = message?.items?.[0];
    if (!item) return null;

    const doi = item.DOI;
    if (doi) return resolveByDOI(doi);
    return null;
  } catch(e) { console.warn("[PII]", e.message); return null; }
}

// ==========================================
// STAGE 1.5 HELPER: UNIVERSAL PARENT PAGE METADATA FETCHER
//
// Problem: Some publishers serve PDFs via URLs that include a "viewer ID"
// or "galley ID" as the last path segment. This viewer page has minimal
// metadata (just the title in a link). The article's actual landing page —
// one level up in the URL hierarchy — has full citation meta tags.
//
// Examples of URLs this catches:
//   OJS:     /article/view/2402/2165     → /article/view/2402
//   Generic: /paper/view/99/download/77  → /paper/view/99
//   Future:  /content/article/12345/pdf  → /content/article/12345
//
// Detection: purely by URL shape — no list of domains or platforms.
// Only activates when the last path segment looks like a numeric/short ID
// AND we're still missing key metadata after Stage 1.
// ==========================================

async function fetchParentPageMeta(url) {
  if (!url) return null;
  try {
    const cleanUrl = url.split('?')[0].split('#')[0];

    // Don't try for direct PDF files — they won't have HTML meta tags
    if (cleanUrl.toLowerCase().endsWith('.pdf')) return null;

    const urlObj   = new URL(cleanUrl);
    const segments = urlObj.pathname.split('/').filter(Boolean);

    // Need at least 2 segments to have a parent (e.g. /view/2402/2165)
    if (segments.length < 2) return null;

    // Last segment must look like a bare ID — numeric or short alphanumeric.
    // This avoids triggering on /article/view/my-long-article-slug-2025
    const lastSeg  = segments[segments.length - 1];
    const isIdLike = /^\d+$/.test(lastSeg)                          // pure number: 2165
      || /^[a-zA-Z0-9]{4,16}$/.test(lastSeg);                      // short code: abc123
    if (!isIdLike) return null;

    // Build parent URL by stripping the last segment
    const parentUrl = urlObj.origin + '/' + segments.slice(0, -1).join('/');
    if (parentUrl === cleanUrl) return null;                          // already at root

    console.log("[Stage1.5] Trying parent page:", parentUrl);
    const res = await fetch(parentUrl, {
      signal: AbortSignal.timeout(8000),
      headers: { 'Accept': 'text/html' }
    });
    if (!res.ok) return null;

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) return null;             // got a PDF/redirect, skip

    const html = await res.text();

    // ── Regex-based meta tag extractor (no DOM in Service Worker) ──────────
    const getMeta = (...names) => {
      for (const name of names) {
        for (const re of [
          new RegExp(`<meta[^>]+name=["']${name}["'][^>]+content=["']([^"']{1,400})["']`, 'i'),
          new RegExp(`<meta[^>]+content=["']([^"']{1,400})["'][^>]+name=["']${name}["']`, 'i'),
          new RegExp(`<meta[^>]+property=["']${name}["'][^>]+content=["']([^"']{1,400})["']`, 'i'),
          new RegExp(`<meta[^>]+content=["']([^"']{1,400})["'][^>]+property=["']${name}["']`, 'i')
        ]) {
          const m = html.match(re);
          if (m?.[1]?.trim()) return m[1].trim();
        }
      }
      return null;
    };

    // Get the FIRST value of a repeated meta name (e.g. first author)
    const getMetaFirst = (name) => {
      const re = new RegExp(
        `<meta[^>]+(?:name|property)=["']${name}["'][^>]+content=["']([^"']{1,400})["']` +
        `|<meta[^>]+content=["']([^"']{1,400})["'][^>]+(?:name|property)=["']${name}["']`,
        'i'
      );
      const m = html.match(re);
      return m ? (m[1] || m[2] || '').trim() || null : null;
    };

    const title   = getMeta('citation_title',            'DC.Title',           'og:title');
    const doi     = getMeta('citation_doi',              'DC.Identifier',      'DC.Identifier.DOI', 'prism.doi');
    const journal = getMeta('citation_journal_title',    'citation_conference_title', 'DC.Source', 'prism.publicationName');
    const dateRaw = getMeta('citation_publication_date', 'citation_date',      'DC.Date', 'DC.Date.issued', 'article:published_time');
    const rawAuthor = getMetaFirst('citation_author') || getMeta('DC.Creator', 'author');
    const author  = rawAuthor ? Utils.getLastName(rawAuthor) : null;
    const year    = dateRaw?.match(/\b(19|20)\d{2}\b/)?.[0] || null;

    // Only return if the parent page gave us something the viewer page didn't
    if (!title && !doi) {
      console.log("[Stage1.5] Parent page has no citation metadata, skipping");
      return null;
    }

    console.log("[Stage1.5] ✅ Parent page metadata:", {
      title: title?.substring(0, 60), doi, author, year, journal: journal?.substring(0, 40)
    });
    return { source: "parent-page-fetch", confidence: 0.90, title, author, year, journal, doi };

  } catch (e) {
    console.warn("[Stage1.5]", e.message);
    return null;
  }
}

// ==========================================
// MAIN ORCHESTRATOR
// ==========================================

async function orchestrateMetadata(downloadItem) {
  const config = await getConfig();

  let meta = {
    title:  null,
    author: null,
    year:   null,
    journal:null,
    doi:    null
  };

  // ── STAGE 1: METADATA LOOKUP ──────────────────────────────────────────────
  // Priority order:
  //   1a. URL-based cache of download tab (written directly by contentScript)
  //   1b. URL-based cache of opener tab   ← MAIN FIX for embedded PDFs
  //   1c. Tab-ID cache of download tab
  //   1d. Tab-ID cache of opener tab
  //   1e. Live query download tab
  //   1f. Live query opener tab
  //   1g. Scan all session url-keys for referrer match

  async function extractFromTab(tabId) {
    if (!tabId || tabId < 0) return null;
    return new Promise(resolve => {
      const t = setTimeout(() => resolve(null), 3000);
      chrome.tabs.sendMessage(tabId, { action: "extractMetadata" }, (res) => {
        clearTimeout(t);
        resolve(chrome.runtime.lastError ? null : res?.metadata || null);
      });
    });
  }

  function isUseful(m) {
    return m && (m.doi || (m.title && m.title.length > 8 && m.title !== "Untitled"));
  }

  // Safe tab URL getter
  async function getTabURL(tabId) {
    if (!tabId || tabId < 0) return null;
    try { const t = await chrome.tabs.get(tabId); return t?.url || null; }
    catch(_) { return null; }
  }

  let webMeta = null;
  let downloadTabId = downloadItem.tabId;

  if (!downloadTabId || downloadTabId < 0) {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs.length) downloadTabId = tabs[0].id;
  }

  const openerTabId = await getTabOpener(downloadTabId);

  // 1a. URL-based cache — download tab (written directly by contentScript, no SW dependency)
  const downloadTabURL = await getTabURL(downloadTabId);
  webMeta = await getCachedMetaByURL(downloadTabURL);
  if (isUseful(webMeta)) console.log("[Stage1a] ✅ URL cache hit (download tab):", webMeta.title?.substring(0,55));

  // 1b. URL-based cache — opener tab (THE KEY FIX for ScienceDirect, Corpus, etc.)
  if (!isUseful(webMeta) && openerTabId) {
    const openerTabURL = await getTabURL(openerTabId);
    webMeta = await getCachedMetaByURL(openerTabURL);
    if (isUseful(webMeta)) console.log("[Stage1b] ✅ URL cache hit (opener tab):", webMeta.title?.substring(0,55));
  }

  // 1c. Tab-ID cache — download tab
  if (!isUseful(webMeta)) {
    webMeta = await getCachedMeta(downloadTabId);
    if (isUseful(webMeta)) console.log("[Stage1c] Tab-ID cache hit (download tab):", webMeta.title?.substring(0,55));
  }

  // 1d. Tab-ID cache — opener tab
  if (!isUseful(webMeta) && openerTabId) {
    webMeta = await getCachedMeta(openerTabId);
    if (isUseful(webMeta)) console.log("[Stage1d] Tab-ID cache hit (opener tab):", webMeta.title?.substring(0,55));
  }

  // 1e. Live query download tab (works for same-tab direct downloads)
  if (!isUseful(webMeta)) {
    webMeta = await extractFromTab(downloadTabId);
    if (isUseful(webMeta)) console.log("[Stage1e] Live query (download tab):", webMeta.title?.substring(0,55));
  }

  // 1f. Live query opener tab
  if (!isUseful(webMeta) && openerTabId) {
    webMeta = await extractFromTab(openerTabId);
    if (isUseful(webMeta)) console.log("[Stage1f] ✅ Live query (opener tab):", webMeta.title?.substring(0,55));
  }

  // 1g. Scan all meta_url_* session keys for referrer match (last resort)
  if (!isUseful(webMeta)) {
    const referrer = downloadItem.referrer || '';
    if (referrer.startsWith('http')) {
      try {
        const allSession = await new Promise(r => chrome.storage.session.get(null, r));
        for (const [key, entry] of Object.entries(allSession)) {
          if (!key.startsWith('meta_url_')) continue;
          if (!entry?.metadata || !entry?.url) continue;
          if (Date.now() - entry.timestamp > CACHE_TTL_MS) continue;
          const cachedBase = entry.url.split('?')[0].split('#')[0];
          const refBase    = referrer.split('?')[0].split('#')[0];
          if (cachedBase.length > 20 && (
            refBase.startsWith(cachedBase.substring(0, cachedBase.length - 5)) ||
            cachedBase.startsWith(refBase.substring(0, Math.min(refBase.length, 60)))
          )) {
            console.log("[Stage1g] ✅ Referrer scan match:", entry.metadata.title?.substring(0,55));
            webMeta = entry.metadata;
            break;
          }
        }
      } catch(_) {}
    }
  }

  if (isUseful(webMeta)) {
    if (webMeta.title   && webMeta.title   !== "Untitled") meta.title   = webMeta.title;
    if (webMeta.author  && webMeta.author  !== "Unknown")  meta.author  = webMeta.author;
    if (webMeta.year)                                       meta.year    = webMeta.year;
    if (webMeta.journal && webMeta.journal !== "Journal")   meta.journal = webMeta.journal;
    if (webMeta.doi)                                        meta.doi     = webMeta.doi;
  }

  // Also extract DOI from URL patterns (no HTTP request needed)
  if (!meta.doi) {
    const urlDOI = extractDOIFromURL(downloadItem.url)
      || extractDOIFromURL(downloadItem.referrer || '');
    if (urlDOI && !urlDOI.startsWith('PII:')) {
      console.log("[Stage1] DOI from URL:", urlDOI);
      meta.doi = urlDOI;
    } else if (urlDOI?.startsWith('PII:')) {
      meta._pii = urlDOI.replace('PII:', '');
      console.log("[Stage1] PII from URL:", meta._pii);
    }
  }

  if (webMeta) {
    console.log("[Stage1] Web meta:", webMeta);
    if (webMeta.title   && webMeta.title   !== "Untitled") meta.title   = webMeta.title;
    if (webMeta.author  && webMeta.author  !== "Unknown")  meta.author  = webMeta.author;
    if (webMeta.year)                                       meta.year    = webMeta.year;
    if (webMeta.journal && webMeta.journal !== "Journal")   meta.journal = webMeta.journal;
    if (webMeta.doi)                                        meta.doi     = webMeta.doi;
  }

  // ── STAGE 1.5: PARENT PAGE METADATA FETCH ────────────────────────────────
  // If we're still missing key metadata, check whether the download URL or
  // the current tab URL is a "viewer" page with a trailing ID segment.
  // If so, fetch the parent page one level up — which often has full
  // citation meta tags (citation_title, citation_doi, citation_author, etc.)
  // Works for OJS, and any publisher that structures their URLs the same way.
  if (!meta.doi || !meta.author) {
    const parentMeta = await fetchParentPageMeta(downloadItem.url)
      || (!meta.doi && downloadTabURL ? await fetchParentPageMeta(downloadTabURL) : null);
    if (parentMeta) {
      mergeMeta(meta, parentMeta, false);
      if (meta.doi) {
        const apiMeta = await resolveByDOI(meta.doi);
        if (apiMeta) { mergeMeta(meta, apiMeta, true); return finalize(meta, config); }
      }
      if (meta.title && meta.author && meta.year) return finalize(meta, config);
    }
  }

  // ── STAGE 2: DOI RESOLUTION (from web meta) ───────────────────────────────
  if (meta.doi) {
    const apiMeta = await resolveByDOI(meta.doi);
    if (apiMeta) {
      console.log("[Stage2] DOI resolved via:", apiMeta.source);
      mergeMeta(meta, apiMeta, true);
      return finalize(meta, config);
    }
  }

  // ── STAGE 2b: ScienceDirect PII RESOLUTION ────────────────────────────────
  if (meta._pii && !meta.doi) {
    console.log("[Stage2b] Resolving PII:", meta._pii);
    const piiMeta = await resolvePII(meta._pii);
    if (piiMeta) {
      mergeMeta(meta, piiMeta, true);
      return finalize(meta, config);
    }
  }

  // ── STAGE 2c: KNOWN ID EXTRACTION FROM URL (arXiv, PMC, PubMed) ──────────
  // This is the key fix for arXiv (PARTIAL) and direct PDF URLs
  const knownIds = { ...extractKnownIDs(downloadItem.referrer || ''), ...extractKnownIDs(downloadItem.url) };

  if (!meta.doi && knownIds.doi) meta.doi = knownIds.doi;

  if (knownIds.arxiv && !meta.title) {
    console.log("[Stage2c] arXiv ID found:", knownIds.arxiv);
    // S2 rate-limits keyless clients (429) often; OpenAlex knows arXiv by its DataCite DOI.
    const arxivMeta = await ArxivAPI.byId(knownIds.arxiv)
      || await OpenAlexAPI.byDOI(`10.48550/arXiv.${knownIds.arxiv.replace(/v\d+$/, '')}`);
    if (arxivMeta) {
      mergeMeta(meta, arxivMeta, true);
      // If we got a real DOI from arXiv, resolve it for even cleaner data
      if (arxivMeta.doi) {
        const doiMeta = await resolveByDOI(arxivMeta.doi);
        if (doiMeta) mergeMeta(meta, doiMeta, true);
      }
      return finalize(meta, config);
    }
  }

  if (knownIds.pmc && !meta.title) {
    console.log("[Stage2c] PMC ID found:", knownIds.pmc);
    const pmcMeta = await PubMedAPI.byPMC(knownIds.pmc);
    if (pmcMeta) {
      mergeMeta(meta, pmcMeta, true);
      if (pmcMeta.doi) {
        const doiMeta = await resolveByDOI(pmcMeta.doi);
        if (doiMeta) mergeMeta(meta, doiMeta, true);
      }
      return finalize(meta, config);
    }
  }

  // Re-run DOI resolution if we found a DOI in the URL IDs
  if (meta.doi && !meta.title) {
    const apiMeta = await resolveByDOI(meta.doi);
    if (apiMeta) { mergeMeta(meta, apiMeta, true); return finalize(meta, config); }
  }

  // ── STAGE 3: TITLE SEARCH ─────────────────────────────────────────────────
  // If we have a title but missing author/DOI, search S2
  if (meta.title && meta.title.length > 15 && !meta.author) {
    const found = await SemanticScholarAPI.byTitle(meta.title);
    if (found && found.confidence > 0.72) {
      console.log("[Stage3] S2 title match:", found.title?.substring(0,60));
      mergeMeta(meta, found, false);
      // If S2 gave us a DOI, resolve it for cleaner metadata
      if (found.doi) {
        const apiMeta = await resolveByDOI(found.doi);
        if (apiMeta) { mergeMeta(meta, apiMeta, true); return finalize(meta, config); }
      }
    }
  }

  // ── STAGE 4: PDF ANALYSIS ─────────────────────────────────────────────────
  // Always run for direct PDF URLs that have no metadata at all.
  // Also run when we're missing any key field (title, author, year).
  const hasUsefulMeta = meta.title && meta.title.length > 5
    && meta.author && meta.author !== "Unknown" && meta.author !== "Author";
  const skipPDF = shouldSkipPDFDownload(downloadItem.url);

  // Direct PDF URL heuristic: URL ends in .pdf or mime is pdf and no context was found
  const isDirectPDF = (downloadItem.url || '').split('?')[0].toLowerCase().endsWith('.pdf')
    || (downloadItem.mime === 'application/pdf' && !meta.title);

  const needsPDF = !hasUsefulMeta || isDirectPDF;

  if (needsPDF && !skipPDF) {
    console.log("[Stage4] Downloading partial PDF...");
    const buf = await PdfExtractor.download(downloadItem.url);

    if (buf) {
      // 4a. PDF internal metadata dictionary (head first, then the trailer at the end of the file)
      let dictMeta = PdfExtractor.parseMetaDict(buf);
      if (!dictMeta?.title && buf.byteLength >= 80000) {
        const tail = await PdfExtractor.downloadTail(downloadItem.url);
        if (tail) dictMeta = PdfExtractor.parseMetaDict(tail) || dictMeta;
      }
      if (dictMeta) {
        console.log("[Stage4a] PDF dict:", dictMeta);
        if (!meta.title  && dictMeta.title)  meta.title  = dictMeta.title;
        if (!meta.author && dictMeta.author) meta.author = dictMeta.author;
        if (!meta.year   && dictMeta.year)   meta.year   = dictMeta.year;
        if (!meta.journal&& dictMeta.journal)meta.journal= dictMeta.journal;
      }

      // 4b. Scan binary for DOI
      if (!meta.doi) {
        const pdfDOI = PdfExtractor.findDOI(buf);
        if (pdfDOI) {
          console.log("[Stage4b] DOI in PDF:", pdfDOI);
          meta.doi = pdfDOI;
          const apiMeta = await resolveByDOI(pdfDOI);
          if (apiMeta) {
            mergeMeta(meta, apiMeta, true);
            return finalize(meta, config);
          }
        }
      }

      // 4c. Extract readable text from PDF content streams
      const pdfText = await PdfExtractor.extractText(buf);
      if (pdfText) {
        console.log("[Stage4c] Text sample:", pdfText.substring(0,80));

        // Search for DOI in extracted text
        if (!meta.doi) {
          const textDOI = Utils.extractDOI(pdfText);
          if (textDOI) {
            meta.doi = textDOI;
            const apiMeta = await resolveByDOI(textDOI);
            if (apiMeta) { mergeMeta(meta, apiMeta, true); return finalize(meta, config); }
          }
        }

        // Try title search with extracted text if we have title but no author
        if (meta.title && meta.title.length > 15 && (!meta.author || meta.author === "Unknown")) {
          const found = await SemanticScholarAPI.byTitle(meta.title);
          if (found && found.confidence > 0.6) mergeMeta(meta, found, false);
        }
      }

      // 4d. AI — runs if ANYTHING is still missing
      // KEY FIX: AI activates even if pdfText extraction failed.
      // We build the best possible text for the AI using every source available.
      const aiNeeded = !meta.title || !meta.author
        || meta.author === "Unknown" || meta.author === "Author" || !meta.year;

      if (aiNeeded) {
        // Build AI input: use pdfText if available, otherwise fall back to
        // raw printable characters from the binary (works for more PDF types)
        let aiText = pdfText;
        if (!aiText || aiText.length < 100) {
          // Raw text fallback: extract any readable ASCII/Latin runs from the PDF binary
          // This works on PDFs where BT/ET stream parsing fails but text is still present
          try {
            const rawLatin = new TextDecoder('latin1').decode(new Uint8Array(buf));
            const printable = rawLatin.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ');
            // Extract runs of at least 4 printable characters that contain letters
            const runs = printable.match(/[^\x00-\x1F]{4,}/g) || [];
            aiText = runs
              .filter(r => /[a-zA-Z]{3,}/.test(r) && r.length < 500)
              .slice(0, 120)
              .join(' ')
              .substring(0, 4000);
            if (aiText.length > 80) {
              console.log("[Stage4d] Using raw binary text for AI:", aiText.substring(0, 60));
            }
          } catch(_) {}
        }

        if (aiText && aiText.length > 80) {
          const aiMeta = await AIExtractor.extract(aiText, config, downloadItem.url);
          if (aiMeta) {
            console.log("[Stage4d] AI result:", aiMeta);
            mergeMeta(meta, aiMeta, false);

            // If AI found a title, search Semantic Scholar for richer metadata
            if (aiMeta.title && aiMeta.title.length > 15) {
              const found = await SemanticScholarAPI.byTitle(aiMeta.title);
              if (found && found.confidence > 0.6) {
                mergeMeta(meta, found, false);
                if (found.doi) {
                  const doiMeta = await resolveByDOI(found.doi);
                  if (doiMeta) mergeMeta(meta, doiMeta, true);
                }
              }
            }
          }
        } else {
          console.log("[Stage4d] Not enough text for AI extraction");
        }
      }
    }
  }

  // 4e. Still no title (scans, image-only PDFs): let the Groq vision model read the first pages.
  if (!meta.title && !skipPDF && config.aiEnabled && config.aiProvider === 'groq' && config.groqApiKey) {
    try {
      const full = await PdfExtractor.downloadFull(downloadItem.url);
      const images = full && await PdfExtractor.renderPages(full);
      console.log("[Stage4e] Page images:", images ? images.map(i => Math.round(i.length / 1024) + " KB").join(", ") : "none");
      const visionMeta = images?.length && await AIExtractor.withGroqVision(images, config.groqApiKey, downloadItem.url);
      if (visionMeta) { console.log("[Stage4e] Vision result:", visionMeta); mergeMeta(meta, visionMeta, false); }
    } catch (e) { console.warn("[Stage4e]", e.message); }
  }

  // Nothing identified the document: keep its original name.
  if (!meta.title) {
    meta._originalName = originalPdfName(downloadItem);
  }
  return finalize(meta, config);
}

function originalPdfName(item) {
  let base = (item.filename || '').split(/[\\/]/).pop();
  if (!base || /^download/i.test(base)) {
    try { base = decodeURIComponent(new URL(item.url).pathname.split('/').pop()); } catch (_) { base = ''; }
  }
  return base.replace(/\.pdf$/i, '').replace(/[\/\\:*?"<>|]/g, '').trim() || null;
}

// Merge source into target; if authoritative=true, overwrite existing
function mergeMeta(target, source, authoritative) {
  const fields = ['title','author','year','journal','doi'];
  for (const f of fields) {
    if (!source[f] || source[f] === "Unknown") continue;
    if (authoritative || !target[f] || target[f] === "Unknown") {
      target[f] = source[f];
    }
  }
}

function finalize(meta, config) {
  const wordCount = config.titleWords || 5;
  meta.shortTitle = Utils.recortarTitulo(meta.title, wordCount);
  meta.author      = Utils.cleanForFilename(meta.author  || "Author");
  meta.journal     = Utils.cleanForFilename(meta.journal || "Journal");
  meta.year        = meta.year || "sf"; // sin fecha: never invent a year
  meta.shortTitle  = Utils.cleanForFilename(meta.shortTitle) || "Paper";
  console.log("[Final]", meta);
  return meta;
}

// Day the PDF was saved, DDMMYYYY (e.g. 01122026), so readers can find files by when they read them.
function saveDate(d = new Date()) {
  return String(d.getDate()).padStart(2, '0') + String(d.getMonth() + 1).padStart(2, '0') + d.getFullYear();
}

async function generateFilename(metadata) {
  const config = await getConfig();
  if (metadata._originalName) return metadata._originalName.substring(0, config.maxFilenameLength) + '.pdf';
  const values = { author: metadata.author, title: metadata.shortTitle, year: metadata.year, journal: metadata.journal, date: saveDate() };
  let name = config.format.replace(/author|title|year|journal|date/g, k => values[k]);

  name = name.replace(/-+/g,'-').replace(/_+/g,'_');
  if (name.length > config.maxFilenameLength) name = name.substring(0, config.maxFilenameLength);
  if (!name.toLowerCase().endsWith('.pdf')) name += '.pdf';
  return name;
}

// ==========================================
// LISTENERS
// ==========================================

function isPdfDownload(item) {
  const url = (item.url || '').split(/[?#]/)[0].toLowerCase();
  return (item.filename || '').toLowerCase().endsWith('.pdf')
    || item.mime === 'application/pdf'
    || url.endsWith('.pdf');
}

async function computeNewName(item) {
  const config = await getConfig();
  if (!config.enabled || !isPdfDownload(item)) return null;
  console.log("[Main] Processing PDF:", item.filename || item.url?.substring(0, 80));
  const newName = await generateFilename(await orchestrateMetadata(item));
  console.log("[Main] → Rename to:", newName);
  return newName;
}

if (chrome.downloads.onDeterminingFilename) {
  // Chrome / Edge / Brave / Opera: the download waits until we suggest a name.
  chrome.downloads.onDeterminingFilename.addListener((downloadItem, suggest) => {
    let suggested = false;
    const safeSuggest = (opts) => { if (!suggested) { suggested = true; suggest(opts); } };
    // Cap the wait so a slow API never blocks the download for long.
    setTimeout(() => safeSuggest({ filename: downloadItem.filename }), 45000); // room for scans read by the vision model
    computeNewName(downloadItem)
      .then(newName => {
        if (!newName) return safeSuggest({ filename: downloadItem.filename });
        safeSuggest({ filename: newName, conflictAction: 'uniquify' });
        showNotification("📄 PDF Renombrado", newName);
      })
      .catch(e => { console.error("[Main] Fatal error:", e); safeSuggest({ filename: downloadItem.filename }); });
    return true; // async suggest
  });
} else {
  // Firefox has no onDeterminingFilename. Instead of cancel + re-download (which loses the
  // site's cookies/Referer → "failed" on ResearchGate, and misses PDFs shown in viewers like
  // Sci-Hub's), rename the server response itself: Firefox's download and the PDF viewer's
  // save button both take the name from Content-Disposition.
  chrome.webRequest.onHeadersReceived.addListener(async (details) => {
    if ((details.originUrl || '').startsWith('moz-extension:')) return {}; // our own metadata fetches
    const headers = details.responseHeaders || [];
    const get = n => headers.find(h => h.name.toLowerCase() === n);
    const disp = get('content-disposition');
    const mime = (get('content-type')?.value || '').split(';')[0].trim().toLowerCase();
    const dispName = (disp?.value.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i) || [])[1] || '';
    const item = { url: details.url, mime, filename: dispName, tabId: details.tabId, referrer: details.documentUrl || details.originUrl || '' };
    // Bail out before any await so normal pages are never held up.
    if (details.statusCode !== 200 || mime === 'text/html' || !isPdfDownload(item)) return {};

    let newName = null;
    try {
      // Cap the wait so a slow API never holds the PDF for long.
      newName = await Promise.race([computeNewName(item), new Promise(r => setTimeout(() => r(null), 45000))]);
    } catch (e) { console.error("[Main] Fatal error:", e); }
    if (!newName) return {};

    // Keep "inline" so PDFs still open in the viewer; non-PDF mimes (octet-stream) were downloads anyway.
    const type = /^\s*attachment/i.test(disp?.value || '') || mime !== 'application/pdf' ? 'attachment' : 'inline';
    const value = `${type}; filename="${newName.replace(/["\\]/g, '')}"; filename*=UTF-8''${encodeURIComponent(newName)}`;
    showNotification("📄 PDF Renombrado", newName);
    return { responseHeaders: [...headers.filter(h => h !== disp), { name: 'Content-Disposition', value }] };
  }, { urls: ['<all_urls>'], types: ['main_frame', 'sub_frame', 'object', 'other'] }, ['blocking', 'responseHeaders']);
}
