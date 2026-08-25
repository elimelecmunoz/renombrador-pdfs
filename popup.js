// ==========================================
// DOM REFS
// ==========================================
const enabledToggle      = document.getElementById('enabled');
const statusText         = document.getElementById('status');
const optionsButton      = document.getElementById('options-button');
const helpButton         = document.getElementById('help-button');
const coffeeButton       = document.getElementById('coffee-button');
const cookieWarning      = document.getElementById('cookie-warning');
const openSiteSettingsBtn= document.getElementById('open-site-settings');
const siteBadge          = document.getElementById('site-badge');
const siteNameEl         = document.getElementById('site-name');

// ==========================================
// SITES THAT COMMONLY BLOCK THIRD-PARTY COOKIES
// and break the plugin's metadata extraction
// ==========================================
const COOKIE_SENSITIVE_SITES = [
  'sciencedirect.com',
  'elsevier.com',
  'sciencedirectassets.com',
  'onlinelibrary.wiley.com',
  'link.springer.com',
  'ieeexplore.ieee.org',
  'pubs.acs.org',
  'pubs.rsc.org',
  'tandfonline.com',
  'journals.sagepub.com',
  'nature.com',
  'researchgate.net',
  'jstor.org',
  'ebsco.com',
  'elogim.com',
  'acm.org'
];

// ==========================================
// COOKIE DETECTION
// ==========================================

// Ask the active tab's contentScript if third-party cookies are blocked.
// We do this by injecting a quick check script into the page.
async function checkCookiesBlocked(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        // Chrome exposes navigator.cookieEnabled (first-party only in some contexts)
        // A more reliable signal: check if the page itself reports cookie issues
        // via Cloudflare-style block pages or Chrome's own cookie blocked header
        const bodyText = document.body?.innerText || '';
        const hasCookieBlock =
          bodyText.includes('third-party cookie') ||
          bodyText.includes('cookies de terceros') ||
          bodyText.includes('Are you a robot') ||        // Cloudflare challenge
          document.title.includes('Security verification') ||
          document.querySelector('iframe[src*="challenges.cloudflare.com"]') !== null;

        // Also check Chrome's own cookie blocked indicator in the URL bar
        // This is surfaced via the chrome.privacy API but not from content scripts.
        // So we return what we can detect from the DOM.
        return {
          blocked: hasCookieBlock,
          title: document.title,
          url: window.location.href
        };
      }
    });
    return results?.[0]?.result || null;
  } catch(e) {
    return null;
  }
}

function isCookieSensitiveSite(url) {
  try {
    const hostname = new URL(url).hostname.replace('www.', '');
    return COOKIE_SENSITIVE_SITES.some(site => hostname.includes(site));
  } catch(_) { return false; }
}

// ==========================================
// MAIN: Check current tab and show warning
// ==========================================
async function checkCurrentTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url || !tab.url.startsWith('http')) return;

    const hostname = new URL(tab.url).hostname.replace('www.', '');
    const shortName = hostname.split('.').slice(-2).join('.');

    // Show site badge
    siteNameEl.textContent = shortName;
    siteBadge.classList.add('visible');

    const isSensitive = isCookieSensitiveSite(tab.url);
    if (!isSensitive) return; // Not a known sensitive site — no warning needed

    // Check if cookies actually appear blocked on this tab
    const check = await checkCookiesBlocked(tab.id);

    // Show warning if:
    // 1. The DOM has a detectable cookie block sign, OR
    // 2. It's a known sensitive site (proactive warning)
    const showWarning = check?.blocked || isSensitive;

    if (showWarning) {
      cookieWarning.classList.add('visible');
    }
  } catch(e) {
    console.warn('[Popup] checkCurrentTab error:', e);
  }
}

// ==========================================
// CONFIG
// ==========================================
function loadConfig() {
  chrome.storage.sync.get('pdfRenamerConfig', (data) => {
    const config = data.pdfRenamerConfig || { enabled: true };
    enabledToggle.checked = config.enabled;
    updateStatusText(config.enabled);
  });
}

function updateStatusText(enabled) {
  statusText.textContent = enabled ? 'Activado' : 'Desactivado';
  statusText.style.color = enabled ? '#0d652d' : '#c5221f';
}

function toggleEnabled() {
  const enabled = enabledToggle.checked;
  chrome.storage.sync.get('pdfRenamerConfig', (data) => {
    const config = data.pdfRenamerConfig || {
      format: "author_title_year_journal",
      maxFilenameLength: 120,
      notificationsEnabled: true
    };
    config.enabled = enabled;
    chrome.storage.sync.set({ 'pdfRenamerConfig': config }, () => {
      updateStatusText(enabled);
    });
  });
}

// ==========================================
// OPEN SITE SETTINGS (Chrome's per-site cookie control)
// ==========================================
async function openSiteSettings() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url) {
      // Open Chrome's site settings for the current URL
      const origin = new URL(tab.url).origin;
      await chrome.tabs.create({
        url: `chrome://settings/content/siteDetails?site=${encodeURIComponent(origin)}`
      });
    }
  } catch(e) {
    // Fallback: open general cookie settings
    chrome.tabs.create({ url: 'chrome://settings/cookies' });
  }
}

function openOptions() {
  chrome.runtime.openOptionsPage
    ? chrome.runtime.openOptionsPage()
    : window.open(chrome.runtime.getURL('options.html'));
}

function openHelp() {
  chrome.tabs.create({ url: chrome.runtime.getURL('help.html') });
}

function openCoffeePage() {
  chrome.tabs.create({ url: 'https://buymeacoffee.com/elimelecmunoz' });
}

// ==========================================
// EVENT LISTENERS
// ==========================================
enabledToggle.addEventListener('change', toggleEnabled);
optionsButton.addEventListener('click', openOptions);
helpButton.addEventListener('click', openHelp);
coffeeButton.addEventListener('click', openCoffeePage);
openSiteSettingsBtn.addEventListener('click', openSiteSettings);

// ==========================================
// INIT
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
  loadConfig();
  checkCurrentTab();
});
