/**
 * registration.js — Multi-angle face capture → Python backend
 * Sends canvas frames to POST /api/register/capture
 * Saves student via POST /api/register/save
 */

const Registration = (() => {
  const ANGLES = [
    { id: 'front', label: '👁 Look straight at the camera' },
    { id: 'left',  label: '◀ Turn your head slightly to the left' },
    { id: 'right', label: '▶ Turn your head slightly to the right' },
    { id: 'up',    label: '▲ Tilt your head slightly upward' },
    { id: 'down',  label: '▼ Tilt your head slightly downward' },
  ];

  const CAPTURE_INTERVAL = 2000; // ms to pause between successful captures (shows user the ✓)
  const RETRY_INTERVAL   = 800;  // ms between retries when no face detected
  const FIRST_DELAY      = 1500; // ms before very first capture attempt

  let _state = {
    running:     false,
    sessionId:   null,
    studentId:   null,   // for re-registration
    studentName: '',
    captured:    0,      // count of successfully captured encodings
    currentAngle:0,
    capturing:   false,  // prevent concurrent capture requests
    previewId:   null,   // handle for the preview loop
    previewing:  false,  // prevent concurrent preview requests
    cooldownUntil:0,     // timestamp when next auto-capture is allowed
  };

  const $ = id => document.getElementById(id);

  // ── UI helpers ─────────────────────────────────────────────────────────────
  function _setStatus(msg, type = 'info') {
    const el = $('reg-status-msg');
    if (!el) return;
    el.textContent = msg;
    el.className = `reg-status-msg ${type === 'info' ? '' : type}`;
  }

  function _setProgress(count) {
    const fill = $('reg-progress-fill');
    const text = $('reg-progress-text');
    const pct  = (count / ANGLES.length) * 100;
    if (fill) fill.style.width = pct + '%';
    if (text) text.textContent = `${count} / ${ANGLES.length} samples`;
  }

  function _markAngleDone(index) {
    const guide = document.getElementById(`guide-${ANGLES[index].id}`);
    if (!guide) return;
    guide.classList.remove('active');
    guide.classList.add('done');
    const check = guide.querySelector('.angle-check');
    if (check) check.classList.remove('hidden');
  }

  function _setActiveAngle(index) {
    ANGLES.forEach((a, i) => {
      const g = document.getElementById(`guide-${a.id}`);
      if (!g) return;
      if (!g.classList.contains('done')) g.classList.toggle('active', i === index);
    });
    const prompt = $('reg-direction-prompt');
    if (prompt && index < ANGLES.length) prompt.textContent = ANGLES[index].label;
  }

  function _resetAngles() {
    ANGLES.forEach(a => {
      const g = document.getElementById(`guide-${a.id}`);
      if (!g) return;
      g.classList.remove('active', 'done');
      const ch = g.querySelector('.angle-check');
      if (ch) ch.classList.add('hidden');
    });
    _setProgress(0);
    _setStatus('Position your face in the camera');
  }

  function _showStep(n) {
    [1, 2, 3].forEach(i => {
      const el = $(`reg-step-${i}`);
      if (el) el.classList.toggle('hidden', i !== n);
    });
  }

  // ── Auto-trigger capture ───────────────────────────────────────────────────
  async function _triggerCapture(frameData) {
    if (_state.capturing || !_state.running) return;
    _state.capturing = true;

    const frameEl = $('face-guide-frame');
    if (frameEl) frameEl.classList.remove('face-detected');

    try {
      _setStatus(`⚡ Capturing ${ANGLES[_state.currentAngle]?.label || ''}...`, 'info');
      const resp = await API.registerCapture(_state.sessionId, frameData, _state.currentAngle);

      if (resp.success) {
        // Successful capture feedback
        if (frameEl) {
          frameEl.classList.add('face-detected');
          setTimeout(() => frameEl.classList.remove('face-detected'), 600);
        }
        _state.captured = resp.captured_count;
        _markAngleDone(_state.currentAngle);
        _setProgress(_state.captured);
        _state.currentAngle++;

        if (_state.captured >= ANGLES.length) {
          // All angles captured successfully — finalize registration
          await _finalizeRegistration();
          return;
        }

        // Set 2-second transition cooldown for next pose
        _state.cooldownUntil = Date.now() + 2000;
        _setActiveAngle(_state.currentAngle);
        _setStatus(`✓ Captured! Turn for: ${ANGLES[_state.currentAngle].label}`, 'success');

      } else {
        // Handle failure response
        if (frameEl) frameEl.classList.remove('face-detected');
        const err = resp.error || '';

        if (err.startsWith('duplicate:')) {
          const parts = err.split(':');
          const dupName = parts[2] || 'another student';
          _stopLoop();
          App.showConfirm({
            icon: '⚠️',
            title: 'Possible Duplicate',
            body:  `This face appears to match "${dupName}". Register anyway?`,
            confirmText: 'Register Anyway',
            danger: false,
            onConfirm: () => {
              _state.running = true;
              _state.cooldownUntil = 0; // Reset cooldown to try again
              _state.previewId = setTimeout(_previewLoop, 100);
            },
            onCancel: () => _cleanup(),
          });
          return;
        }

        // Show helpful warning messages
        if (err === 'no_face') {
          _setStatus('⚠ No face detected — ensure good lighting and face the camera directly', 'warning');
        } else if (err === 'multiple_faces') {
          _setStatus('⚠ Multiple faces detected — only you should be in frame', 'warning');
        } else {
          _setStatus(resp.message || 'Could not detect face — try adjusting position', 'warning');
        }
      }
    } catch (err) {
      if (_state.running) {
        _setStatus('⚠ Cannot reach backend — is Python server running?', 'error');
      }
    } finally {
      _state.capturing = false;
    }
  }

  // ── Live preview loop (runs continuously at ~4fps while step 2 is active) ──────
  async function _previewLoop() {
    if (!_state.running) return;
    if (_state.previewing) {
      _state.previewId = setTimeout(_previewLoop, 100);
      return;
    }

    const videoEl  = $('reg-video');
    const canvasEl = $('reg-canvas');
    const frameEl  = $('face-guide-frame');

    if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0) {
      _state.previewId = setTimeout(_previewLoop, 500);
      return;
    }

    _state.previewing = true;
    try {
      const frame  = API.captureFrame(videoEl, 0.70); // 70% quality is optimal balance
      const result = await API.previewFace(frame);

      if (!_state.running) return; // stopped while awaiting

      // Draw bounding box on canvas
      if (canvasEl) API.drawRegistrationGuide(canvasEl, videoEl, result);

      // Update guide frame border color via class
      if (frameEl) {
        frameEl.classList.remove('guide-no-face', 'guide-ready', 'guide-warn', 'guide-bad');
        if (!result.face_found)                           frameEl.classList.add('guide-no-face');
        else if (result.quality === 'good')               frameEl.classList.add('guide-ready');
        else if (result.quality === 'multiple')           frameEl.classList.add('guide-bad');
        else                                              frameEl.classList.add('guide-warn');
      }

      // Check transition cooldown
      const now = Date.now();
      const inCooldown = _state.cooldownUntil && now < _state.cooldownUntil;

      if (inCooldown) {
        const secondsLeft = Math.ceil((_state.cooldownUntil - now) / 1000);
        _setStatus(`⏳ Get ready for next pose... (${secondsLeft}s)`, 'info');
      } else if (_state.captured === _state.currentAngle) {
        const msgs = {
          no_face:    '🔍 Scanning... position your face in the frame',
          too_small:  '↔ Move closer to the camera',
          too_close:  '↕ Too close — step back slightly',
          off_center: '→ Center your face in the frame',
          multiple:   '⚠ Only one person should be in frame',
          good:       `✅ Hold still! Capturing ${ANGLES[_state.currentAngle]?.label || ''}`,
        };
        _setStatus(msgs[result.quality] || ANGLES[_state.currentAngle]?.label || '');

        // Auto-trigger capture immediately if the face posture is perfect and we are not busy
        if (result.quality === 'good' && !_state.capturing) {
          _triggerCapture(frame);
        }
      }

    } catch (_) {
      // Silent — preview errors shouldn't disrupt registration
    } finally {
      _state.previewing = false;
      if (_state.running) {
        _state.previewId = setTimeout(_previewLoop, 250); // ~4fps
      }
    }
  }

  function _stopPreview() {
    clearTimeout(_state.previewId);
    _state.previewing = false;
  }

  function _stopLoop() {
    _state.running   = false;
    _state.capturing = false;
    _stopPreview();

    // Clear canvas
    const c = $('reg-canvas');
    const v = $('reg-video');
    if (c && v) {
      c.width  = v.videoWidth  || c.offsetWidth;
      c.height = v.videoHeight || c.offsetHeight;
      c.getContext('2d').clearRect(0, 0, c.width, c.height);
    }
    // Reset guide frame state
    const f = $('face-guide-frame');
    if (f) f.classList.remove('guide-no-face', 'guide-ready', 'guide-warn', 'guide-bad');
  }

  async function _finalizeRegistration() {
    _stopLoop();
    _setStatus('Saving to database...', 'info');

    try {
      const resp = await API.registerSave(
        _state.sessionId,
        _state.studentName,
        _state.studentId,
      );

      await Camera.stop('register');
      $('reg-step-2').classList.add('hidden');
      $('reg-step-3').classList.remove('hidden');
      $('reg-success-name').textContent   = `${resp.name} Registered!`;
      $('reg-success-detail').textContent = `Face profile saved to database with ${resp.sample_count} samples.`;

      App.toast(`${resp.name} registered successfully!`, 'success');
      Dashboard.refresh();

    } catch (err) {
      App.toast(`Failed to save: ${err.message}`, 'error');
      _setStatus('Save failed — try again', 'error');
      _state.running = true;
    }
  }

  function _cleanup() {
    _stopLoop();
    if (_state.sessionId) API.cancelSession(_state.sessionId).catch(() => {});
    Camera.stop('register');

    $('reg-video').classList.add('hidden');
    $('reg-canvas').classList.add('hidden');
    $('reg-overlay').classList.add('hidden');
    $('reg-placeholder').classList.remove('hidden');

    _showStep(1);
    _resetAngles();
    $('student-name-input').value = '';
    _state = { ..._state, running: false, sessionId: null, studentId: null,
                studentName: '', captured: 0, currentAngle: 0, capturing: false, cooldownUntil: 0 };
  }

  // ── Public ─────────────────────────────────────────────────────────────────
  async function startRegistration(name, existingStudentId = null) {
    _state.studentName  = name.trim();
    _state.studentId    = existingStudentId;
    _state.sessionId    = `sess_${Date.now()}_${Math.random().toString(36).slice(2,7)}`;
    _state.captured     = 0;
    _state.currentAngle = 0;
    _state.capturing    = false;
    _state.cooldownUntil= 0;

    $('reg-placeholder').classList.add('hidden');
    $('reg-video').classList.remove('hidden');
    $('reg-canvas').classList.remove('hidden');
    $('reg-overlay').classList.remove('hidden');

    try {
      await Camera.start($('reg-video'), 'register');
    } catch (err) {
      App.toast('Camera access denied. Please allow camera permissions.', 'error');
      $('reg-placeholder').classList.remove('hidden');
      $('reg-video').classList.add('hidden');
      return;
    }

    _showStep(2);
    _resetAngles();
    _setActiveAngle(0);
    _setStatus('🔍 Scanning... position your face in the frame');
    _state.running = true;

    // Start preview loop which now handles guidance and auto-capturing
    _state.previewId = setTimeout(_previewLoop, 300);
  }

  function cancel() { _cleanup(); }

  // ── Event Binding ──────────────────────────────────────────────────────────
  function init() {
    $('btn-start-capture').addEventListener('click', async () => {
      const name = $('student-name-input').value.trim();
      const hint = $('name-hint');

      if (!name) {
        hint.textContent = 'Please enter the student\'s name.';
        hint.className   = 'input-hint error';
        $('student-name-input').focus();
        return;
      }
      if (name.length < 2) {
        hint.textContent = 'Name must be at least 2 characters.';
        hint.className   = 'input-hint error';
        return;
      }
      hint.textContent = '';
      hint.className   = 'input-hint';
      await startRegistration(name);
    });

    $('student-name-input').addEventListener('input', () => {
      $('name-hint').textContent = '';
      $('name-hint').className   = 'input-hint';
    });

    $('btn-cancel-reg').addEventListener('click', () => {
      App.showConfirm({
        icon: '⚠️', title: 'Cancel Registration?',
        body: 'Your progress will be lost.',
        confirmText: 'Yes, Cancel', danger: true,
        onConfirm: cancel,
      });
    });

    $('btn-reg-another').addEventListener('click', () => {
      _showStep(1);
      _resetAngles();
      $('student-name-input').value = '';
    });
  }

  return { init, startRegistration, cancel };
})();
