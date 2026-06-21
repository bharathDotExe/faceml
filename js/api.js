/**
 * api.js — REST API client for FaceML Python backend
 * Replaces both db.js (IndexedDB) and faceEngine.js (browser ML)
 * All data now lives on the PC in data/faceml.db
 */

const API = (() => {
  const BASE = 'http://localhost:8000/api';

  // ── Core fetch wrapper ─────────────────────────────────────────────────────
  async function _req(method, path, body = null) {
    const opts = {
      method,
      headers: { 'Content-Type': 'application/json' },
    };
    if (body !== null) opts.body = JSON.stringify(body);
    const res = await fetch(`${BASE}${path}`, opts);
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }));
      throw new Error(err.detail || `HTTP ${res.status}`);
    }
    return res.json();
  }

  const get  = (path)        => _req('GET',    path);
  const post = (path, body)  => _req('POST',   path, body);
  const put  = (path, body)  => _req('PUT',    path, body);
  const del  = (path)        => _req('DELETE', path);

  // ── Health / backend check ─────────────────────────────────────────────────
  async function health() {
    try {
      return await get('/health');
    } catch {
      return null;
    }
  }

  /**
   * Capture the current video frame as a base64 JPEG string.
   * Scales down the image to a maximum width to optimize network transfer and server processing.
   * @param {HTMLVideoElement} videoEl
   * @param {number} quality - JPEG quality 0–1
   * @param {number} maxWidth - maximum width of the captured frame
   * @returns {string} base64 data URL
   */
  function captureFrame(videoEl, quality = 0.80, maxWidth = 640) {
    const c = document.createElement('canvas');
    const vw = videoEl.videoWidth  || 640;
    const vh = videoEl.videoHeight || 480;

    let w = vw;
    let h = vh;
    if (w > maxWidth) {
      const ratio = maxWidth / w;
      w = maxWidth;
      h = Math.round(vh * ratio);
    }

    c.width  = w;
    c.height = h;
    c.getContext('2d').drawImage(videoEl, 0, 0, w, h);
    return c.toDataURL('image/jpeg', quality);
  }

  // ── Registration ───────────────────────────────────────────────────────────
  async function registerCapture(sessionId, frame, angleIndex) {
    return post('/register/capture', {
      session_id:  sessionId,
      frame,
      angle_index: angleIndex,
    });
  }

  async function registerSave(sessionId, name, studentId = null) {
    return post('/register/save', {
      session_id:  sessionId,
      name,
      student_id:  studentId,
    });
  }

  async function cancelSession(sessionId) {
    return del(`/register/session/${sessionId}`);
  }

  // ── Recognition ────────────────────────────────────────────────────────────
  async function recognize(frame) {
    return post('/recognize', { frame });
  }

  // ── Registration preview (real-time face guidance) ─────────────────────────
  async function previewFace(frame) {
    try {
      return await post('/register/preview', { frame });
    } catch {
      return { face_found: false, quality: 'error' };
    }
  }

  // ── Students ───────────────────────────────────────────────────────────────
  async function getStudents() {
    const data = await get('/students');
    return data.students || [];
  }

  async function updateStudent(id, name) {
    return put(`/students/${id}`, { name });
  }

  async function deleteStudent(id) {
    return del(`/students/${id}`);
  }

  // ── History ────────────────────────────────────────────────────────────────
  async function getHistory(filters = {}) {
    const params = new URLSearchParams();
    if (filters.studentId) params.append('student_id', filters.studentId);
    if (filters.date)      params.append('date', filters.date);
    const qs   = params.toString();
    const data = await get(`/history${qs ? '?' + qs : ''}`);
    return data.history || [];
  }

  async function clearHistory() {
    return del('/history');
  }

  // ── Stats ──────────────────────────────────────────────────────────────────
  async function getStats() {
    return get('/stats');
  }

  // ── Canvas drawing (bounding boxes from Python results) ───────────────────
  /**
   * Draw face bounding boxes and labels on a canvas overlay.
   * Handles mirroring: video/canvas CSS is scaleX(-1), so we flip x coords.
   *
   * @param {HTMLCanvasElement} canvas
   * @param {HTMLVideoElement}  video
   * @param {Array} faces  — [{ name, confidence, is_known, box:{x,y,w,h} }]
   */
  function drawFaces(canvas, video, faces) {
    const vw = video.videoWidth  || canvas.offsetWidth;
    const vh = video.videoHeight || canvas.offsetHeight;
    canvas.width  = vw;
    canvas.height = vh;

    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, vw, vh);

    for (const face of faces) {
      const { name, confidence, is_known, box } = face;
      
      // Scale box coordinates from backend image resolution to frontend video resolution
      const backendW = box.img_w || 640;
      const backendH = box.img_h || 480;
      const sx = vw / backendW;
      const sy = vh / backendH;
      
      const bx = box.x * sx;
      const by = box.y * sy;
      const bw = box.w * sx;
      const bh = box.h * sy;

      // Mirror x because CSS transform: scaleX(-1) is applied to both video + canvas
      const mx = vw - bx - bw;   // mirrored left edge
      const my = by;
      const mw = bw;
      const mh = bh;

      const boxColor = is_known ? '#10B981' : '#EF4444';
      const labelBg  = is_known ? 'rgba(16,185,129,0.88)' : 'rgba(239,68,68,0.88)';
      const label    = is_known ? `${name}  ${confidence}%` : 'Unknown Person';

      // Bounding box glow
      ctx.shadowColor = boxColor;
      ctx.shadowBlur  = 14;
      ctx.strokeStyle = boxColor;
      ctx.lineWidth   = 2.5;
      ctx.strokeRect(mx, my, mw, mh);
      ctx.shadowBlur  = 0;

      // Corner accents
      const cL = 18;
      ctx.lineWidth   = 3.5;
      ctx.strokeStyle = boxColor;
      // TL
      ctx.beginPath(); ctx.moveTo(mx, my + cL); ctx.lineTo(mx, my); ctx.lineTo(mx + cL, my); ctx.stroke();
      // TR
      ctx.beginPath(); ctx.moveTo(mx + mw - cL, my); ctx.lineTo(mx + mw, my); ctx.lineTo(mx + mw, my + cL); ctx.stroke();
      // BL
      ctx.beginPath(); ctx.moveTo(mx, my + mh - cL); ctx.lineTo(mx, my + mh); ctx.lineTo(mx + cL, my + mh); ctx.stroke();
      // BR
      ctx.beginPath(); ctx.moveTo(mx + mw - cL, my + mh); ctx.lineTo(mx + mw, my + mh); ctx.lineTo(mx + mw, my + mh - cL); ctx.stroke();

      // Label
      ctx.font = 'bold 13px Inter, sans-serif';
      const tw = ctx.measureText(label).width;
      const lh = 24, lp = 8, lr = 6;
      const lx = mx;
      const ly = my > lh + 6 ? my - lh - 6 : my + mh + 6;

      ctx.fillStyle = labelBg;
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(lx, ly, tw + lp * 2, lh, lr);
      } else {
        const w2 = tw + lp * 2;
        ctx.moveTo(lx + lr, ly); ctx.lineTo(lx + w2 - lr, ly);
        ctx.quadraticCurveTo(lx + w2, ly, lx + w2, ly + lr);
        ctx.lineTo(lx + w2, ly + lh - lr);
        ctx.quadraticCurveTo(lx + w2, ly + lh, lx + w2 - lr, ly + lh);
        ctx.lineTo(lx + lr, ly + lh);
        ctx.quadraticCurveTo(lx, ly + lh, lx, ly + lh - lr);
        ctx.lineTo(lx, ly + lr);
        ctx.quadraticCurveTo(lx, ly, lx + lr, ly);
      }
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(label, lx + lp, ly + lh / 2 + 4.5);
    }
  }

  // ── Registration canvas guidance drawing ─────────────────────────────────
  /**
   * Draw a live face bounding box + guidance overlay on the registration canvas.
   * quality: 'no_face' | 'too_small' | 'too_close' | 'off_center' | 'multiple' | 'good'
   * box: { x, y, w, h, img_w, img_h } — coords in resized (640px) space
   */
  function drawRegistrationGuide(canvas, video, result) {
    const vw = video.videoWidth  || canvas.offsetWidth;
    const vh = video.videoHeight || canvas.offsetHeight;
    canvas.width  = vw;
    canvas.height = vh;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, vw, vh);

    const { face_found, box, quality } = result;

    // Color by quality
    const colors = {
      good:       '#10B981',   // green
      off_center: '#F59E0B',   // amber
      too_small:  '#F59E0B',   // amber
      too_close:  '#F59E0B',   // amber
      multiple:   '#EF4444',   // red
      no_face:    '#6366F1',   // indigo (scanning)
    };
    const color = colors[quality] || '#6366F1';

    if (face_found && box) {
      // Scale box from resized image (img_w x img_h) to video coords (vw x vh)
      const sx = vw / (box.img_w || 640);
      const sy = vh / (box.img_h || 480);

      // Mirror x (video is CSS scaleX(-1))
      const bw = box.w * sx;
      const bh = box.h * sy;
      const bx = vw - (box.x * sx) - bw;
      const by = box.y * sy;

      // Glow box
      ctx.shadowColor  = color;
      ctx.shadowBlur   = quality === 'good' ? 20 : 12;
      ctx.strokeStyle  = color;
      ctx.lineWidth    = quality === 'good' ? 3 : 2;
      ctx.globalAlpha  = 0.9;
      ctx.strokeRect(bx, by, bw, bh);
      ctx.shadowBlur   = 0;
      ctx.globalAlpha  = 1;

      // Corner L-brackets
      const cL = Math.min(22, bw * 0.2);
      ctx.lineWidth   = 4;
      ctx.strokeStyle = color;
      ctx.beginPath(); ctx.moveTo(bx, by + cL); ctx.lineTo(bx, by); ctx.lineTo(bx + cL, by); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(bx + bw - cL, by); ctx.lineTo(bx + bw, by); ctx.lineTo(bx + bw, by + cL); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(bx, by + bh - cL); ctx.lineTo(bx, by + bh); ctx.lineTo(bx + cL, by + bh); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(bx + bw - cL, by + bh); ctx.lineTo(bx + bw, by + bh); ctx.lineTo(bx + bw, by + bh - cL); ctx.stroke();

      // Quality badge below the face box
      const badges = {
        good:       '✓ Good position',
        off_center: '→ Center your face',
        too_small:  '↔ Move closer',
        too_close:  '↕ Move back a little',
        multiple:   '⚠ One face only',
      };
      const badge = badges[quality] || '';
      if (badge) {
        ctx.font = 'bold 13px Inter, sans-serif';
        const tw = ctx.measureText(badge).width;
        const bpx = bx + bw / 2 - tw / 2 - 10;
        const bpy = by + bh + 10;
        ctx.fillStyle = color + 'DD';
        if (ctx.roundRect) {
          ctx.beginPath(); ctx.roundRect(bpx, bpy, tw + 20, 26, 6); ctx.fill();
        } else {
          ctx.fillRect(bpx, bpy, tw + 20, 26);
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(badge, bpx + 10, bpy + 17);
      }
    } else {
      // No face — draw scanning animation crosshair
      const cx = vw / 2, cy = vh / 2;
      const r  = Math.min(vw, vh) * 0.3;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.3;
      ctx.lineWidth   = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath(); ctx.ellipse(cx, cy, r * 0.7, r, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
  }

  return {
    health,
    captureFrame,
    registerCapture,
    registerSave,
    cancelSession,
    previewFace,
    recognize,
    getStudents,
    updateStudent,
    deleteStudent,
    getHistory,
    clearHistory,
    getStats,
    drawFaces,
    drawRegistrationGuide,
  };
})();
