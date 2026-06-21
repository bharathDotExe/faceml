/**
 * app.js — Router, global state, toasts, confirm modal
 * Updated for Python backend (no face-api.js model loading)
 */

const App = (() => {
  const $ = id => document.getElementById(id);
  let _currentView = 'dashboard';

  // ── Toast ──────────────────────────────────────────────────────────────────
  function toast(message, type = 'info', duration = 3500) {
    const icons = { success: '✓', error: '✕', info: 'ℹ', warning: '⚠' };
    const t = document.createElement('div');
    t.className = `toast ${type}`;
    t.innerHTML = `
      <span class="toast-icon">${icons[type] || 'ℹ'}</span>
      <span class="toast-msg">${message}</span>
    `;
    $('toast-container').appendChild(t);
    setTimeout(() => {
      t.classList.add('out');
      setTimeout(() => t.remove(), 350);
    }, duration);
  }

  // ── Confirm modal ──────────────────────────────────────────────────────────
  function showConfirm({ icon, title, body, confirmText, danger, onConfirm, onCancel }) {
    const overlay    = $('confirm-modal');
    $('modal-icon').textContent  = icon  || '⚠️';
    $('modal-title').textContent = title || 'Confirm';
    $('modal-body').textContent  = body  || '';
    const confirmBtn = $('modal-confirm');
    confirmBtn.textContent = confirmText || 'Confirm';
    confirmBtn.className   = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
    overlay.classList.remove('hidden');

    const cleanup = () => overlay.classList.add('hidden');
    const onOk  = () => { cleanup(); if (onConfirm) onConfirm(); confirmBtn.removeEventListener('click', onOk); $('modal-cancel').removeEventListener('click', onNo); };
    const onNo  = () => { cleanup(); if (onCancel) onCancel();  confirmBtn.removeEventListener('click', onOk); $('modal-cancel').removeEventListener('click', onNo); };

    confirmBtn.addEventListener('click', onOk);
    $('modal-cancel').addEventListener('click', onNo);
    overlay.addEventListener('click', e => { if (e.target === overlay) onNo(); }, { once: true });
  }

  // ── Router ─────────────────────────────────────────────────────────────────
  const VIEWS = ['dashboard', 'recognition', 'register', 'students', 'history'];

  function navigate(viewName) {
    if (!VIEWS.includes(viewName)) return;

    if (_currentView === 'recognition' && viewName !== 'recognition') {
      if (Recognition.isRunning()) Recognition.stop();
    }
    if (_currentView === 'register' && viewName !== 'register') {
      if (Camera.isActive('register')) Registration.cancel();
    }

    _currentView = viewName;
    VIEWS.forEach(v => {
      const el = $(`view-${v}`);
      if (el) el.classList.toggle('hidden', v !== viewName);
    });
    document.querySelectorAll('.nav-item').forEach(item => {
      item.classList.toggle('active', item.dataset.view === viewName);
    });

    if (viewName === 'dashboard') Dashboard.refresh();
    if (viewName === 'students')  Students.load();
    if (viewName === 'history')   History.load();
    if (viewName === 'register') {
      const s2 = $('reg-step-2'), s3 = $('reg-step-3'), s1 = $('reg-step-1');
      if (s3 && !s3.classList.contains('hidden')) { s3.classList.add('hidden'); s1.classList.remove('hidden'); }
      if (s2 && !s2.classList.contains('hidden') && !Camera.isActive('register')) { s2.classList.add('hidden'); s1.classList.remove('hidden'); }
    }
  }

  // ── Backend status display ─────────────────────────────────────────────────
  function _setStatus(state, text) {
    const dot  = $('engine-status-dot');
    const span = $('engine-status-text');
    if (dot)  dot.className   = `status-dot ${state}`;
    if (span) span.textContent = text;
  }

  // ── Init ───────────────────────────────────────────────────────────────────
  async function init() {
    document.querySelectorAll('.nav-item').forEach(item => {
      item.addEventListener('click', e => { e.preventDefault(); navigate(item.dataset.view); });
    });

    _setStatus('loading', 'Connecting to backend...');

    // Check Python backend health
    const loadBar    = $('loading-bar');
    const loadStatus = $('loading-status');

    if (loadBar)    loadBar.style.width = '30%';
    if (loadStatus) loadStatus.textContent = 'Connecting to Python backend...';

    const health = await API.health();

    if (!health) {
      // Backend not running — show error in loading screen but still open the app
      if (loadBar)    { loadBar.style.width = '100%'; loadBar.style.background = '#EF4444'; }
      if (loadStatus) loadStatus.textContent = 'Backend offline — start Python server first!';
      _setStatus('error', 'Backend offline');

      await new Promise(r => setTimeout(r, 1500));
      _showApp();
      toast('Python backend is not running.\nRun: python backend/main.py', 'error', 6000);
      return;
    }

    if (loadBar)    loadBar.style.width = '70%';
    if (loadStatus) loadStatus.textContent = 'Backend connected! Loading database...';

    if (!health.face_recognition) {
      _setStatus('error', 'face_recognition missing');
      if (loadStatus) loadStatus.textContent = 'Install face_recognition: pip install face_recognition';
    } else {
      _setStatus('ready', 'Backend ready');
    }

    if (loadBar)    loadBar.style.width = '100%';
    if (loadStatus) loadStatus.textContent = 'Ready!';

    await new Promise(r => setTimeout(r, 500));
    _showApp();
  }

  function _showApp() {
    const loadScreen = $('loading-screen');
    const appEl      = $('app');
    loadScreen.classList.add('fade-out');
    appEl.classList.remove('hidden');
    setTimeout(() => loadScreen.remove(), 600);

    Dashboard.init();
    Registration.init();
    Recognition.init();
    Students.init();
    History.init();
    navigate('dashboard');
  }

  // Wait for DOM then start
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  return { navigate, toast, showConfirm };
})();
