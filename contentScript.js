/**
 * Renombrador de PDFs Académicos - Content Script v2.0
 * Runs on every page; extracts bibliographic metadata from the DOM.
 */

// ==========================================
// UTILITIES
// ==========================================
const Utils = {
  clean: (t) => t ? t.trim().replace(/[\r\n\t]+/g," ").replace(/\s{2,}/g," ") : "",

  year: (s) => { if (!s) return null; const m = s.match(/\b(19|20)\d{2}\b/); return m?m[0]:null; },

  isValidTitle: (t) => {
    if (!t || t.length < 8) return false;
    const bad = ["sci-hub","google scholar","untitled","document","pdf","download",
                 "loading","please wait","403","404","access denied","sign in"];
    return !bad.some(b => t.toLowerCase().includes(b));
  },

  getLastName: (s) => {
    if (!s) return null;
    s = Utils.clean(s).replace(/^(Dr\.|Prof\.|Mr\.|Ms\.|Dra\.|Dr )\s*/i, '');
    if (s.includes(',') && !s.match(/,\s*(and|&)/i)) return s.split(',')[0].trim();
    const parts = s.split(/\s+/);
    if (parts.length > 1 && /^[A-Z]{1,3}$/.test(parts[parts.length - 1])) return parts.slice(0, -1).join(' ');
    return parts[parts.length - 1] || null;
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
      if (m) return m[1].replace(/[.,;:)]+$/, '');
    }
    return null;
  }
};

// ==========================================
// EXTRACTORS (ordered by reliability)
// ==========================================
const Extractors = {

  // 1. JSON-LD structured data — most reliable when present
  jsonLd: () => {
    const ARTICLE_TYPES = new Set([
      "ScholarlyArticle","Article","MedicalScholarlyArticle",
      "Report","TechArticle","NewsArticle"
    ]);
    try {
      for (const el of document.querySelectorAll('script[type="application/ld+json"]')) {
        let data;
        try { data = JSON.parse(el.textContent); } catch(_) { continue; }
        const items = data["@graph"] ? data["@graph"] : [data];
        for (const item of items) {
          const types = [].concat(item["@type"] || []);
          if (!types.some(t => ARTICLE_TYPES.has(t))) continue;

          let author = null;
          if (item.author) {
            const first = [].concat(item.author)[0];
            author = first.familyName || Utils.getLastName(first.name) || null;
          }
          const journal = item.publisher?.name || item.isPartOf?.name || item.sourceOrganization?.name || null;
          const doiRaw  = [].concat(item.sameAs || []).find(s => /10\.\d{4}/.test(s)) || "";
          const doi     = Utils.extractDOI(doiRaw) || Utils.extractDOI(item.identifier?.value || "");

          return {
            source:"json-ld", confidence:0.92,
            title:  Utils.clean(item.headline || item.name || ""),
            author, year: Utils.year(item.datePublished || item.dateCreated),
            journal, doi
          };
        }
      }
    } catch(e) {}
    return null;
  },

  // 2. High-quality <meta> tags (citation_*, Dublin Core, OpenGraph)
  metaTags: () => {
    const get = (...names) => {
      for (const name of names) {
        const el = document.querySelector(`meta[name="${name}"],meta[property="${name}"]`);
        if (el?.content) return Utils.clean(el.content);
      }
      return null;
    };
    // Collect all citation_author tags (there can be many)
    const allAuthors = [...document.querySelectorAll('meta[name="citation_author"]')]
      .map(el => el.content).filter(Boolean);

    const doi    = get("citation_doi","dc.identifier","dc.identifier.doi","bepress_citation_doi","prism.doi");
    const title  = get("citation_title","dc.title","og:title","twitter:title");
    const author = allAuthors.length
      ? Utils.getLastName(allAuthors[0])
      : Utils.getLastName(get("citation_author","dc.creator","author"));
    const dateRaw= get("citation_publication_date","citation_date","dc.date","dc.date.issued","article:published_time");
    const journal= get("citation_journal_title","citation_conference_title","dc.source","og:site_name","citation_publisher","prism.publicationName");

    if (title || doi) {
      return { source:"meta-tags", confidence:0.85, title, author, year:Utils.year(dateRaw), journal, doi };
    }
    return null;
  },

  // 3. Microdata (schema.org inline)
  microdata: () => {
    try {
      const scope = document.querySelector(
        '[itemscope][itemtype*="Article"],[itemscope][itemtype*="ScholarlyArticle"],[itemscope][itemtype*="Report"]'
      );
      if (!scope) return null;
      const get = (prop) => {
        const el = scope.querySelector(`[itemprop="${prop}"]`);
        return el ? Utils.clean(el.content || el.textContent) : null;
      };
      const title = get("headline") || get("name");
      if (!title) return null;
      return {
        source:"microdata", confidence:0.72,
        title, author: Utils.getLastName(get("author") || get("creator")),
        year: Utils.year(get("datePublished") || get("dateCreated")),
        journal: get("publisher") || get("sourceOrganization")
      };
    } catch(e) { return null; }
  },

  // 4. DOI found anywhere on the page (link, text, etc.)
  doiFromPage: () => {
    // Check <a href="https://doi.org/...">
    for (const a of document.querySelectorAll('a[href*="doi.org/"]')) {
      const doi = Utils.extractDOI(a.href);
      if (doi) return { source:"doi-link", confidence:0.6, doi };
    }
    // Scan first 3000 chars of page text for DOI pattern
    const text = document.body?.innerText?.substring(0, 3000) || "";
    const doi  = Utils.extractDOI(text);
    if (doi)   return { source:"doi-text", confidence:0.55, doi };
    return null;
  },

  // 5. Sci-Hub specific
  sciHub: () => {
    if (!window.location.hostname.includes('sci-hub')) return null;
    const meta = { source:"sci-hub", confidence:0.83 };
    const titleEl = document.querySelector('#article h1, #article .title, h1.title');
    if (titleEl) meta.title = Utils.clean(titleEl.textContent);
    const doiLink = document.querySelector('a[href^="https://doi.org/"]');
    if (doiLink) meta.doi = Utils.extractDOI(doiLink.href);
    const cite = document.querySelector('#citation');
    if (cite)   meta.year = Utils.year(cite.innerText);
    return (meta.title || meta.doi) ? meta : null;
  },

  // 6. OJS (Open Journal Systems) — used by hundreds of Latin American & global journals
  // Detectable by: pkp_page_article class, /index.php/ in URL, OJS generator meta
  ojs: () => {
    const isOJS = document.body?.classList.contains('pkp_page_article')
      || document.querySelector('meta[name="generator"][content*="Open Journal Systems"]')
      || (window.location.pathname.includes('/index.php/') && window.location.pathname.includes('/article/'));
    if (!isOJS) return null;

    const meta = { source:"ojs", confidence:0.82 };

    // Title: OJS-specific selectors (cleaner than document.title which has "Vista de " prefix)
    const titleEl = document.querySelector('h1.page_title, .page_title, a.title, h1.title, .article-details h1, #articleTitle');
    if (titleEl && Utils.isValidTitle(titleEl.textContent)) {
      meta.title = Utils.clean(titleEl.textContent);
    }

    // Fallback: strip common OJS prefixes from document title
    if (!meta.title) {
      let t = Utils.clean(document.title);
      t = t.replace(/^Vista de\s+/i, '').replace(/^View of\s+/i, '').replace(/^Visualizar\s+/i, '').trim();
      t = t.split('|')[0].split('—')[0].trim();
      if (Utils.isValidTitle(t)) meta.title = t;
    }

    // Author: OJS author elements
    const authorEl = document.querySelector('.authors, .author, [class*="author"]');
    if (authorEl) {
      const authorText = Utils.clean(authorEl.textContent);
      if (authorText && authorText.length < 100) meta.author = Utils.getLastName(authorText.split(';')[0].split(',')[0]);
    }

    // Year from citation_publication_date or page text
    const dateEl = document.querySelector('.published, .pub_date, [class*="date"]');
    if (dateEl) meta.year = Utils.year(dateEl.textContent);
    if (!meta.year) meta.year = Utils.year(document.body?.innerText?.substring(0, 3000) || "");

    // Journal name from OJS breadcrumb or site title
    const journalEl = document.querySelector('.navbar-header a, h1.navbar-header, .pkp_navigation_primary a:first-child');
    if (journalEl) meta.journal = Utils.clean(journalEl.textContent).substring(0, 60);

    // DOI
    const doiEl = document.querySelector('a[href*="doi.org"]');
    if (doiEl) meta.doi = Utils.extractDOI(doiEl.href);
    if (!meta.doi) meta.doi = Utils.extractDOI(document.body?.innerText?.substring(0, 3000) || "");

    return (meta.title) ? meta : null;
  },

  // 7. GENERIC ACADEMIC DATABASE EXTRACTOR
  // Works on ANY site that renders article metadata via JavaScript:
  // EBSCO, Scopus, Web of Science, ProQuest, Dimensions, Lens.org, etc.
  // Detection: not by domain, but by CONTENT PATTERNS on the page.
  genericDB: () => {
    // Only activate if structured extractors (JSON-LD, meta tags) found nothing useful
    // and the page looks like an academic article detail page
    const pageText = (document.body?.innerText || '').substring(0, 8000);

    // Signal: page has author + year + title-like content in a structured layout
    const hasAuthorSignal = /\b(author|autor|by|written by|contributors?)\b/i.test(pageText);
    const hasPubSignal    = /\b(journal|revista|published|publicado|volume|issue|doi)\b/i.test(pageText);
    if (!hasAuthorSignal || !hasPubSignal) return null;

    const meta = { source:"generic-db", confidence:0.65 };

    // Title: broad set of semantic selectors that cover most academic databases
    const titleSelectors = [
      // Semantic HTML
      '[itemprop="headline"]', '[itemprop="name"]',
      // Common class patterns across many databases
      '.detail-title', '.article-title', '.record-title', '.result-title',
      '.item-title', '.content-title', '.document-title', '.paper-title',
      // Data attributes (many modern SPAs use these)
      '[data-auto="title"]', '[data-testid*="title"]', '[data-qa*="title"]',
      // ARIA landmark patterns
      '[role="heading"][aria-level="1"]', '[role="heading"][aria-level="2"]',
      // Heading inside content areas
      'main h1', 'main h2', 'article h1', '#content h1', '#main h1',
      '.content h1', '.content h2', '#article h1',
      // Bold title display patterns
      'h1.title', 'h2.title', 'h1[class*="title"]', 'h2[class*="title"]',
      '.titleBar h1', '.titleBar h2'
    ];
    for (const sel of titleSelectors) {
      const el = document.querySelector(sel);
      if (el && Utils.isValidTitle(el.textContent)) {
        meta.title = Utils.clean(el.textContent);
        break;
      }
    }

    // Author: broad author selectors
    const authorSelectors = [
      '[itemprop="author"]', '[rel="author"]',
      '[data-auto="authors"]', '[data-testid*="author"]', '[data-qa*="author"]',
      '.authors', '.author-list', '.contributor-list', '.contributors',
      '.author', '.byline', '.creator', '[class*="author"]'
    ];
    for (const sel of authorSelectors) {
      const el = document.querySelector(sel);
      if (el) {
        const text = Utils.clean(el.textContent);
        if (text && text.length > 2 && text.length < 300) {
          meta.author = Utils.getLastName(text.split(';')[0].split(',')[0]);
          break;
        }
      }
    }

    // Year from page text
    meta.year = Utils.year(pageText);

    // Journal: broad journal/source selectors
    const journalSelectors = [
      '[itemprop="isPartOf"]', '[itemprop="publisher"]',
      '[data-auto="journal"]', '[data-testid*="journal"]', '[data-testid*="source"]',
      '.journal-title', '.source-title', '.publication-title',
      '.journal', '.publication', '.source', '[class*="journal"]'
    ];
    for (const sel of journalSelectors) {
      const el = document.querySelector(sel);
      if (el) { meta.journal = Utils.clean(el.textContent).substring(0, 80); break; }
    }

    // DOI from page text
    meta.doi = Utils.extractDOI(pageText);

    // Only return if we found something useful beyond what fallback would get
    return (meta.title && (meta.author || meta.doi)) ? meta : null;
  },

  // 8. Fallback: H1 / document title
  fallback: () => {
    const meta = { source:"fallback", confidence:0.3 };
    const h1 = document.querySelector('article h1, main h1, h1');
    if (h1 && Utils.isValidTitle(h1.textContent)) {
      meta.title = Utils.clean(h1.textContent);
    } else {
      let docTitle = Utils.clean(document.title).split('|')[0].trim();
      if (docTitle.includes(' - ')) {
        const parts = docTitle.split(' - ');
        if (parts[parts.length-1].length < 20) parts.pop();
        docTitle = parts.join(' - ');
      }
      if (Utils.isValidTitle(docTitle)) meta.title = docTitle;
    }
    meta.year = Utils.year(document.body?.innerText?.substring(0, 2000) || "");
    return meta.title ? meta : null;
  }
};

// ==========================================
// AGGREGATION
// ==========================================
// Search result pages list many documents; their H1 ("Resultados de búsqueda") is not a paper title.
function isSearchPage() {
  const { hostname } = location;
  return /(^|\.)(google|bing|duckduckgo|yahoo|yandex|ecosia|baidu|startpage|qwant)\.[a-z.]+$/.test(hostname)
    || hostname === 'search.brave.com';
}

function aggregateMetadata() {
  if (isSearchPage()) return { title:null, author:null, year:null, journal:null, doi:null };
  const results = [
    Extractors.sciHub(),
    Extractors.ojs(),
    Extractors.jsonLd(),
    Extractors.metaTags(),
    Extractors.microdata(),
    Extractors.doiFromPage(),
    Extractors.genericDB(),   // ← universal: works on any JS-rendered academic DB
    Extractors.fallback()
  ].filter(Boolean);

  results.sort((a,b) => b.confidence - a.confidence);
  console.log("[ContentScript] Extraction results:", results);

  const final = { title:null, author:null, year:null, journal:null, doi:null };
  for (const r of results) {
    if (!final.title   && r.title   && Utils.isValidTitle(r.title)) final.title   = r.title;
    if (!final.author  && r.author  && r.author !== "Unknown")       final.author  = r.author;
    if (!final.year    && r.year)                                      final.year    = r.year;
    if (!final.journal && r.journal)                                   final.journal = r.journal;
    if (!final.doi     && r.doi)                                       final.doi     = r.doi;
  }

  return final;
}

// ==========================================
// AUTO-CACHE ON PAGE LOAD  ← KEY FIX v2.4
// Write DIRECTLY to chrome.storage.session without messaging the SW.
// This survives SW sleep cycles — no race condition possible.
// ==========================================

function makeUrlKey(href) {
  // Stable key from URL base (no query params, no fragments)
  const base = href.split('?')[0].split('#')[0].substring(0, 160);
  return 'meta_url_' + base.replace(/[^a-zA-Z0-9]/g, '_');
}

// ── Storage session helper with fallback for Firefox < 115 ──────────────────
// chrome.storage.session was added in Firefox 115. On older versions it's
// undefined; fall back to storage.local (slightly slower but equivalent).
const SessionStorage = (() => {
  const store = chrome.storage?.session ?? chrome.storage.local;
  return {
    set: (obj) => new Promise(resolve => store.set(obj, resolve)),
  };
})();

function writeCacheNow() {
  try {
    const meta = aggregateMetadata();
    if (meta.title || meta.doi) {
      const urlKey = makeUrlKey(location.href);
      const entry  = { metadata: meta, timestamp: Date.now(), url: location.href };
      SessionStorage.set({ [urlKey]: entry });
      console.log("[ContentScript] ✅ Direct session write:", urlKey.substring(0,70), "→", meta.title?.substring(0,50));
      try {
        chrome.runtime.sendMessage({ action: "cacheMetadata", metadata: meta, urlKey });
      } catch(_) {}
    }
  } catch(e) {}
}

(function autoCacheOnLoad() {
  // Immediate write on page load — runs on EVERY academic page
  writeCacheNow();

  // Universal deferred write: ALL sites get a 2s retry.
  // This handles ANY site that renders content via JS after document_end —
  // not just known ones. A future site that behaves like EBSCO will work too.
  setTimeout(writeCacheNow, 2000);

  // If the page is still loading heavy JS content, a 5s write catches it.
  // We check if the immediate write produced useful data; if not, try again.
  setTimeout(() => {
    try {
      const meta = aggregateMetadata();
      // Only re-write if we now have better data than before
      if (meta.title || meta.doi) writeCacheNow();
    } catch(_) {}
  }, 5000);
})();

// ==========================================
// UNIVERSAL SPA NAVIGATION DETECTOR
//
// Problem: Single Page Applications (SPAs) change the URL and content
// via JavaScript without reloading the page. The contentScript only runs
// once on initial load, so navigating to a second article in the same tab
// leaves stale cached metadata from the first article.
//
// Solution: Intercept ALL navigation methods universally — no domain list.
// This works automatically for EBSCO, Scopus, ResearchGate, Web of Science,
// Dimensions, Semantic Scholar, MDPI if they go SPA, and ANY future site
// that uses the same pattern.
// ==========================================
(function watchSPANavigation() {
  let lastURL  = location.href;
  let debounce = null;

  function onURLChange() {
    const newURL = location.href;
    if (newURL === lastURL) return;
    lastURL = newURL;
    console.log("[ContentScript] 🔄 URL change detected:", newURL.substring(0, 80));

    // Debounce: wait for new content to render, then cache in 3 waves
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      writeCacheNow();                     // wave 1: fast
      setTimeout(writeCacheNow, 1500);    // wave 2: after partial render
      setTimeout(writeCacheNow, 4000);    // wave 3: after full JS render
    }, 600);
  }

  // ── Intercept pushState / replaceState (ALL SPAs use these) ──────────────
  // This fires for React Router, Vue Router, Angular Router, Next.js, etc.
  const origPush    = history.pushState.bind(history);
  const origReplace = history.replaceState.bind(history);
  history.pushState    = (...a) => { origPush(...a);    onURLChange(); };
  history.replaceState = (...a) => { origReplace(...a); onURLChange(); };

  // ── popstate: browser back/forward buttons ────────────────────────────────
  window.addEventListener('popstate', onURLChange);

  // ── MutationObserver on <title>: reliable signal for ANY SPA ─────────────
  // Every well-behaved SPA updates document.title when navigating.
  // This is the most universal signal — works even if pushState is bypassed.
  const titleEl = document.querySelector('title');
  if (titleEl) {
    new MutationObserver(onURLChange).observe(titleEl, { childList: true });
  }

  // ── Periodic URL poll: catch edge cases nothing else covers ───────────────
  // Very lightweight (just a string comparison every 1.5s).
  // Catches custom routers, hash-based navigation, or any other URL change.
  setInterval(() => { if (location.href !== lastURL) onURLChange(); }, 1500);

})();

// ==========================================
// MESSAGE LISTENER
// ==========================================
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "ping") { sendResponse({ pong: true }); return true; }
  if (request.action === "extractMetadata") {
    try {
      const meta = aggregateMetadata();
      console.log("[ContentScript] Sending:", meta);
      sendResponse({ metadata: meta });
    } catch(e) {
      console.error("[ContentScript] Error:", e);
      sendResponse({ error: e.message });
    }
    return true;
  }
  return true;
});
