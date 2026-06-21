/**
 * recognition.js — Live face recognition via Python backend
 * POSTs canvas frames to /api/recognize every N ms
 * Draws bounding boxes + labels received from Python
 */

const Recognition = (() => {
  const FRAME_INTERVAL = 350;    // ms between recognition requests (~3fps)
  const LOG_COOLDOWN   = 30000;  // ms before re-logging same person

  let _running      = false;
  let _loopId       = null;
  let _busy         = false;     // prevent concurrent requests
  let _lastLogTime  = {};
  let _sessionStart = null;
  let _sessionTimer = null;
  let _stats        = { recognized: 0, unknown: 0 };
  let _lastFps      = 0;

  const $ = id => document.getElementById(id);

  // ── Timer ──────────────────────────────────────────────────────────────────
  function _startTimer() {
    _sessionStart = Date.now();
    _sessionTimer = setInterval(() => {
      const elapsed = Date.now() - _sessionStart;
      const mm = String(Math.floor(elapsed / 60000)).padStart(2, '0');
      const ss = String(Math.floor((elapsed % 60000) / 1000)).padStart(2, '0');
      $('sess-time').textContent = `${mm}:${ss}`;
    }, 1000);
  }

  function _stopTimer() {
    clearInterval(_sessionTimer);
    _sessionTimer = null;
    $('sess-time').textContent = '00:00';
  }

  // ── Detected faces sidebar ─────────────────────────────────────────────────
  function _updateDetectedList(faces) {
    const list = $('detected-list');
    if (!list) return;
    list.innerHTML = '';

    if (!faces || faces.length === 0) {
      list.innerHTML = '<div class="empty-state-small">No faces in frame</div>';
      return;
    }

    for (const face of faces) {
      const item = document.createElement('div');
      item.className = `detected-item ${face.is_known ? 'known' : 'unknown'}`;
      item.innerHTML = `
        <div class="detected-dot ${face.is_known ? 'known' : 'unknown'}"></div>
        <div class="detected-name">${face.is_known ? face.name : 'Unknown'}</div>
        <div class="detected-conf">${face.is_known ? face.confidence + '%' : '—'}</div>
      `;
      list.appendChild(item);
    }
  }

  function _updateSessionStats() {
    $('sess-recognized').textContent = _stats.recognized;
    $('sess-unknown').textContent    = _stats.unknown;
  }

  // ── Main loop ──────────────────────────────────────────────────────────────
  async function _recognitionLoop() {
    if (!_running) return;
    if (_busy) {
      _loopId = setTimeout(_recognitionLoop, 50);
      return;
    }

    const videoEl  = $('recognition-video');
    const canvasEl = $('recognition-canvas');
    _busy = true;
    const t0 = Date.now();

    try {
      const frame = API.captureFrame(videoEl, 0.75);
      const resp  = await API.recognize(frame);
      const faces = resp.faces || [];

      // Draw bounding boxes
      API.drawFaces(canvasEl, videoEl, faces);
      _updateDetectedList(faces);

      // Log stats / activity
      const now = Date.now();
      for (const face of faces) {
        const key = face.is_known ? (face.name || 'known') : '_unknown';
        if (!_lastLogTime[key] || now - _lastLogTime[key] > LOG_COOLDOWN) {
          _lastLogTime[key] = now;
          if (face.is_known) {
            _stats.recognized++;
            Dashboard.addActivityItem(face.name, face.confidence);
          } else {
            _stats.unknown++;
          }
        }
      }
      _updateSessionStats();

      // FPS based on Python's processing time + network
      const totalMs = Date.now() - t0;
      _lastFps = Math.min(99, Math.round(1000 / totalMs));
      $('rec-fps').textContent = `${_lastFps} fps  (${Math.round(resp.processing_ms || 0)}ms)`;

    } catch (err) {
      if (_running) {
        const fpsEl = $('rec-fps');
        if (fpsEl) fpsEl.textContent = 'Backend error';
        // Clear canvas on error
        const canvasEl = $('recognition-canvas');
        if (canvasEl) canvasEl.getContext('2d').clearRect(0, 0, canvasEl.width, canvasEl.height);
      }
    } finally {
      _busy = false;
    }

    _loopId = setTimeout(_recognitionLoop, FRAME_INTERVAL);
  }

  // ── Start / Stop ───────────────────────────────────────────────────────────
  async function start() {
    if (_running) return;

    // Check backend health
    const health = await API.health();
    if (!health) {
      App.toast('Python backend is not running!\nStart it with: python backend/main.py', 'error', 5000);
      return;
    }
    if (!health.face_recognition) {
      App.toast('face_recognition library not installed. Run: pip install face_recognition', 'error', 5000);
      return;
    }

    const videoEl = $('recognition-video');
    try {
      await Camera.start(videoEl, 'recognition');
    } catch (err) {
      App.toast('Camera access denied. Please allow camera permissions.', 'error');
      return;
    }

    // Show camera UI
    $('recognition-placeholder').classList.add('hidden');
    $('recognition-video').classList.remove('hidden');
    $('recognition-canvas').classList.remove('hidden');
    $('recognition-ui').classList.remove('hidden');

    // Sync canvas size with video
    videoEl.addEventListener('loadedmetadata', () => {
      $('recognition-canvas').width  = videoEl.videoWidth;
      $('recognition-canvas').height = videoEl.videoHeight;
    }, { once: true });

    _running     = true;
    _busy        = false;
    _stats       = { recognized: 0, unknown: 0 };
    _lastLogTime = {};
    _startTimer();
    _loopId = setTimeout(_recognitionLoop, 800);

    $('btn-start-recognition').classList.add('hidden');
    $('btn-stop-recognition').classList.remove('hidden');

    const badge = $('recognition-badge');
    if (badge) badge.style.display = '';

    App.toast('Live recognition started!', 'success');
  }

  async function stop() {
    _running = false;
    _busy    = false;
    clearTimeout(_loopId);
    _stopTimer();
    await Camera.stop('recognition');

    $('recognition-placeholder').classList.remove('hidden');
    $('recognition-video').classList.add('hidden');
    $('recognition-canvas').classList.add('hidden');
    $('recognition-ui').classList.add('hidden');
    $('detected-list').innerHTML = '<div class="empty-state-small">Camera not active</div>';

    // Clear canvas
    const canvas = $('recognition-canvas');
    if (canvas) canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);

    $('btn-start-recognition').classList.remove('hidden');
    $('btn-stop-recognition').classList.add('hidden');

    const badge = $('recognition-badge');
    if (badge) badge.style.display = 'none';

    App.toast('Recognition stopped', 'info');
  }

  function isRunning() { return _running; }

  // ── Event Binding ──────────────────────────────────────────────────────────
  function init() {
    $('btn-start-recognition').addEventListener('click', start);
    $('btn-stop-recognition').addEventListener('click', stop);
  }

  return { init, start, stop, isRunning };
})();
