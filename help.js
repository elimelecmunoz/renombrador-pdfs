// ==========================================
// HELP PAGE LOGIC v3.7
// External JS — required by MV3 CSP (no inline scripts allowed)
// ==========================================

// ── LANGUAGE ──────────────────────────────────────────────────────────────────
function setLang(lang) {
  document.body.className = 'lang-' + lang;
  document.documentElement.lang = lang;
  document.querySelectorAll('.lang-btn').forEach(b => {
    b.classList.toggle('active', b.id === 'lang-btn-' + lang);
  });
  localStorage.setItem('helpLang', lang);
}

// ── PROVIDER TABS ─────────────────────────────────────────────────────────────
function selectProvider(prov) {
  ['groq', 'claude'].forEach(p => {
    const tab   = document.getElementById('tab-'   + p);
    const panel = document.getElementById('panel-' + p);
    if (tab)   tab.className   = 'prov-tab' + (p === prov ? ' active-' + p : '');
    if (panel) panel.classList.toggle('visible', p === prov);
  });
}

// ── FAQ ACCORDION ─────────────────────────────────────────────────────────────
function toggleFAQ(el) {
  el.closest('.faq-item').classList.toggle('open');
}

// ── EVENT LISTENERS ───────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  // Language buttons
  const btnEs = document.getElementById('lang-btn-es');
  const btnEn = document.getElementById('lang-btn-en');
  if (btnEs) btnEs.addEventListener('click', () => setLang('es'));
  if (btnEn) btnEn.addEventListener('click', () => setLang('en'));

  // Provider tabs
  const tabGroq   = document.getElementById('tab-groq');
  const tabClaude = document.getElementById('tab-claude');
  if (tabGroq)   tabGroq.addEventListener('click',   () => selectProvider('groq'));
  if (tabClaude) tabClaude.addEventListener('click', () => selectProvider('claude'));

  // FAQ items — attach to every .faq-q
  document.querySelectorAll('.faq-q').forEach(q => {
    q.addEventListener('click', () => toggleFAQ(q));
  });

  // Restore saved language
  const saved = localStorage.getItem('helpLang') || 'es';
  setLang(saved);
});
