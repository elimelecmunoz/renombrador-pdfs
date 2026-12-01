// ==========================================
// OPTIONS PAGE LOGIC
// ==========================================

const DEFAULT_CONFIG = {
  enabled: true,
  format: "author_title_year_journal",
  titleWords: 5,
  maxFilenameLength: 120,
  notificationsEnabled: true,
  aiEnabled: false,
  aiProvider: "groq",
  groqApiKey: "",
  claudeApiKey: ""
};

const SAMPLE = {
  author: "Munoz-Nunez",
  shortTitle: "stochastic-frontier-model-evaluation-sustainability",
  year: "2025",
  journal: "Urban-Science"
};

// DOM refs
const $ = id => document.getElementById(id);
const els = {
  enabled:       $('enabled'),
  notifications: $('notifications'),
  format:        $('format'),
  titleWords:    $('titleWords'),
  titleWordsVal: $('title-words-val'),
  maxLength:     $('maxLength'),
  previewOut:    $('preview-out'),
  aiEnabled:     $('aiEnabled'),
  aiConfig:      $('ai-config'),
  cardGroq:      $('card-groq'),
  cardClaude:    $('card-claude'),
  groqSection:   $('groq-key-section'),
  claudeSection: $('claude-key-section'),
  groqApiKey:    $('groqApiKey'),
  claudeApiKey:  $('claudeApiKey'),
  save:          $('save'),
  statusMsg:     $('status-msg')
};

let currentProvider = 'groq';

// ── LANGUAGE ──────────────────────────────────────────────────────────────────
function setLang(lang) {
  document.body.className = 'lang-' + lang;
  document.documentElement.lang = lang;
  document.querySelectorAll('.lang-btn').forEach(b => {
    b.classList.toggle('active', b.id === 'lang-btn-' + lang);
  });
  localStorage.setItem('optionsLang', lang);
}

function currentLang() {
  return localStorage.getItem('optionsLang') || 'es';
}

function openHelpPage() {
  chrome.tabs.create({ url: chrome.runtime.getURL('help.html') });
}

// ── LOAD ──────────────────────────────────────────────────────────────────────
function loadConfig() {
  chrome.storage.sync.get('pdfRenamerConfig', ({ pdfRenamerConfig }) => {
    const cfg = { ...DEFAULT_CONFIG, ...(pdfRenamerConfig || {}) };

    els.enabled.checked       = cfg.enabled;
    els.notifications.checked = cfg.notificationsEnabled;
    els.format.value          = cfg.format;
    els.titleWords.value      = cfg.titleWords;
    els.titleWordsVal.textContent = cfg.titleWords;
    els.maxLength.value        = cfg.maxFilenameLength;
    els.aiEnabled.checked     = cfg.aiEnabled;
    els.groqApiKey.value      = cfg.groqApiKey   || '';
    els.claudeApiKey.value    = cfg.claudeApiKey  || '';

    setProvider(cfg.aiProvider || 'groq');
    toggleAISection(cfg.aiEnabled);
    updatePreview();
  });
}

// ── SAVE ──────────────────────────────────────────────────────────────────────
function saveConfig() {
  const cfg = {
    enabled:             els.enabled.checked,
    notificationsEnabled:els.notifications.checked,
    format:              els.format.value.trim() || DEFAULT_CONFIG.format,
    titleWords:          parseInt(els.titleWords.value) || 5,
    maxFilenameLength:   parseInt(els.maxLength.value)  || 120,
    aiEnabled:           els.aiEnabled.checked,
    aiProvider:          currentProvider,
    groqApiKey:          els.groqApiKey.value.trim(),
    claudeApiKey:        els.claudeApiKey.value.trim()
  };

  chrome.storage.sync.set({ pdfRenamerConfig: cfg }, () => {
    if (chrome.runtime.lastError) {
      showStatus('error', 'Error: ' + chrome.runtime.lastError.message);
    } else {
      const msg = currentLang() === 'en' ? '✓ Settings saved' : '✓ Configuración guardada';
      showStatus('success', msg);
    }
  });
}

// ── PREVIEW ───────────────────────────────────────────────────────────────────
function updatePreview() {
  const words = parseInt(els.titleWords.value) || 5;
  const sampleWords = SAMPLE.shortTitle.split('-').slice(0, words).join('-');
  let name = (els.format.value || DEFAULT_CONFIG.format)
    .replace('author',  SAMPLE.author)
    .replace('title',   sampleWords)
    .replace('year',    SAMPLE.year)
    .replace('journal', SAMPLE.journal)
    .replace('date',    (d => String(d.getDate()).padStart(2, '0') + String(d.getMonth() + 1).padStart(2, '0') + d.getFullYear())(new Date()));
  if (!name.toLowerCase().endsWith('.pdf')) name += '.pdf';
  els.previewOut.textContent = name;
  els.titleWordsVal.textContent = words;
}

// ── AI SECTION TOGGLE ─────────────────────────────────────────────────────────
function toggleAISection(enabled) {
  els.aiConfig.classList.toggle('visible', enabled);
}

function setProvider(provider) {
  currentProvider = provider;
  els.cardGroq.classList.toggle('selected',   provider === 'groq');
  els.cardClaude.classList.toggle('selected', provider === 'claude');
  els.groqSection.style.display   = provider === 'groq'   ? 'block' : 'none';
  els.claudeSection.style.display = provider === 'claude' ? 'block' : 'none';
}

// ── STATUS MESSAGE ─────────────────────────────────────────────────────────────
function showStatus(type, msg) {
  els.statusMsg.textContent = msg;
  els.statusMsg.className   = `status-msg ${type}`;
  setTimeout(() => { els.statusMsg.className = 'status-msg'; }, 3500);
}

// ── EVENT LISTENERS ───────────────────────────────────────────────────────────
els.format.addEventListener('input', updatePreview);
els.titleWords.addEventListener('input', updatePreview);
els.aiEnabled.addEventListener('change', () => toggleAISection(els.aiEnabled.checked));
els.save.addEventListener('click', saveConfig);

// Language buttons — NO inline onclick, attached here to comply with MV3 CSP
document.getElementById('lang-btn-es').addEventListener('click', () => setLang('es'));
document.getElementById('lang-btn-en').addEventListener('click', () => setLang('en'));

// Help page links
const helpLinkEs = document.getElementById('help-link-es');
const helpLinkEn = document.getElementById('help-link-en');
if (helpLinkEs) helpLinkEs.addEventListener('click', (e) => { e.preventDefault(); openHelpPage(); });
if (helpLinkEn) helpLinkEn.addEventListener('click', (e) => { e.preventDefault(); openHelpPage(); });

// Provider cards
document.querySelectorAll('.provider-card').forEach(card => {
  card.addEventListener('click', () => setProvider(card.dataset.provider));
});

// Show/hide key toggles
document.querySelectorAll('.key-toggle').forEach(btn => {
  btn.addEventListener('click', () => {
    const input = $(btn.dataset.target);
    const isPassword = input.type === 'password';
    input.type = isPassword ? 'text' : 'password';
    btn.textContent = isPassword ? '🙈' : '👁';
  });
});

// ── INIT ──────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  const saved = localStorage.getItem('optionsLang') || 'es';
  setLang(saved);
  loadConfig();
});

// Version shown in the header comes from the manifest, so it never goes stale.
document.querySelectorAll('.ext-version').forEach(el => { el.textContent = chrome.runtime.getManifest().version; });
