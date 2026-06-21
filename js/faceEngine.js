/**
 * faceEngine.js — face-api.js orchestration layer
 * Handles: model loading, face detection, descriptor extraction, matching
 */

const FaceEngine = (() => {
  // CDN base for face-api.js model weights
  const MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/';
  // Euclidean distance threshold — below = match
  const MATCH_THRESHOLD = 0.50;
  // Minimum face detection confidence
  const MIN_DETECTION_CONFIDENCE = 0.6;

  let _ready = false;
  let _loadProgress = 0;
  let _onProgress = null;

  function onProgress(cb) { _onProgress = cb; }

  function _setProgress(pct, msg) {
    _loadProgress = pct;
    if (_onProgress) _onProgress(pct, msg);
  }

  // ── Model Loading ──────────────────────────────────────────
  async function loadModels() {
    if (_ready) return true;
    try {
      _setProgress(10, 'Loading face detection model...');
      await faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_URL);

      _setProgress(45, 'Loading landmark detection model...');
      await faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL);

      _setProgress(80, 'Loading face recognition model...');
      await faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL);

      _setProgress(100, 'AI engine ready!');
      _ready = true;
      return true;
    } catch (err) {
      console.error('[FaceEngine] Model load failed:', err);
      throw new Error('Failed to load AI models. Check your internet connection.');
    }
  }

  function isReady() { return _ready; }

  // ── Detection Options ──────────────────────────────────────
  function _detectionOptions() {
    return new faceapi.SsdMobilenetv1Options({
      minConfidence: MIN_DETECTION_CONFIDENCE,
    });
  }

  // ── Single Face Detection ──────────────────────────────────
  /**
   * Detect a single face in a video/canvas element.
   * Returns: detection object or null
   */
  async function detectSingleFace(input) {
    if (!_ready) throw new Error('Engine not ready');
    const detection = await faceapi
      .detectSingleFace(input, _detectionOptions())
      .withFaceLandmarks();
    return detection || null;
  }

  /**
   * Detect all faces in a video/canvas element with descriptors.
   * Returns: array of { detection, landmarks, descriptor }
   */
  async function detectAllFaces(input) {
    if (!_ready) throw new Error('Engine not ready');
    const detections = await faceapi
      .detectAllFaces(input, _detectionOptions())
      .withFaceLandmarks()
      .withFaceDescriptors();
    return detections || [];
  }

  // ── Descriptor Extraction ──────────────────────────────────
  /**
   * Extract a 128D face descriptor from video input.
   * Returns: Float32Array (length 128) or null
   */
  async function extractDescriptor(input) {
    if (!_ready) throw new Error('Engine not ready');
    const result = await faceapi
      .detectSingleFace(input, _detectionOptions())
      .withFaceLandmarks()
      .withFaceDescriptor();
    return result ? result.descriptor : null;
  }

  // ── Matching ───────────────────────────────────────────────
  /**
   * Compute Euclidean distance between two 128D descriptors.
   */
  function euclideanDistance(d1, d2) {
    return faceapi.euclideanDistance(d1, d2);
  }

  /**
   * Average multiple descriptors into one.
   */
  function averageDescriptors(descriptors) {
    if (descriptors.length === 0) return null;
    const len = descriptors[0].length;
    const avg = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      let sum = 0;
      for (const d of descriptors) sum += d[i];
      avg[i] = sum / descriptors.length;
    }
    return avg;
  }

  /**
   * Match a descriptor against all registered student profiles.
   * @param {Float32Array} descriptor - query descriptor
   * @param {Array} students - array of { id, name, descriptors[] }
   * @returns { matched: bool, student: obj|null, distance: number, confidence: number }
   */
  function matchDescriptor(descriptor, students) {
    if (!students || students.length === 0) {
      return { matched: false, student: null, distance: 1, confidence: 0 };
    }

    let bestDist = Infinity;
    let bestStudent = null;

    for (const student of students) {
      // Compare against all descriptors (multi-sample), take minimum
      for (const storedDesc of student.descriptors) {
        const dist = euclideanDistance(descriptor, storedDesc);
        if (dist < bestDist) {
          bestDist = dist;
          bestStudent = student;
        }
      }
    }

    if (bestDist <= MATCH_THRESHOLD) {
      // Confidence: linear scale from threshold=0% to 0=100%
      const confidence = Math.round((1 - bestDist / MATCH_THRESHOLD) * 100);
      return {
        matched: true,
        student: bestStudent,
        distance: bestDist,
        confidence: Math.min(99, Math.max(1, confidence)),
      };
    }

    return { matched: false, student: null, distance: bestDist, confidence: 0 };
  }

  // ── Canvas Drawing ─────────────────────────────────────────
  /**
   * Draw bounding boxes and labels on a canvas overlay.
   * @param {HTMLCanvasElement} canvas
   * @param {HTMLVideoElement} video
   * @param {Array} results - [{ detection, match: { matched, student, confidence } }]
   */
  function drawResults(canvas, video, results) {
    const ctx = canvas.getContext('2d');
    canvas.width  = video.videoWidth  || video.offsetWidth;
    canvas.height = video.videoHeight || video.offsetHeight;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const displaySize = { width: canvas.width, height: canvas.height };

    for (const { detection, match } of results) {
      const box = faceapi.resizeResults(detection, displaySize).detection.box;
      const isKnown = match.matched;

      // Colors
      const boxColor   = isKnown ? '#10B981' : '#EF4444';
      const labelBg    = isKnown
        ? 'rgba(16,185,129,0.85)'
        : 'rgba(239,68,68,0.85)';
      const label = isKnown
        ? `${match.student.name}  ${match.confidence}%`
        : 'Unknown Person';

      // Bounding box
      ctx.strokeStyle = boxColor;
      ctx.lineWidth = 2.5;
      ctx.shadowColor = boxColor;
      ctx.shadowBlur = 12;
      ctx.strokeRect(box.x, box.y, box.width, box.height);
      ctx.shadowBlur = 0;

      // Corner accents
      const cLen = 18;
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = boxColor;
      // TL
      ctx.beginPath(); ctx.moveTo(box.x, box.y + cLen); ctx.lineTo(box.x, box.y); ctx.lineTo(box.x + cLen, box.y); ctx.stroke();
      // TR
      ctx.beginPath(); ctx.moveTo(box.x + box.width - cLen, box.y); ctx.lineTo(box.x + box.width, box.y); ctx.lineTo(box.x + box.width, box.y + cLen); ctx.stroke();
      // BL
      ctx.beginPath(); ctx.moveTo(box.x, box.y + box.height - cLen); ctx.lineTo(box.x, box.y + box.height); ctx.lineTo(box.x + cLen, box.y + box.height); ctx.stroke();
      // BR
      ctx.beginPath(); ctx.moveTo(box.x + box.width - cLen, box.y + box.height); ctx.lineTo(box.x + box.width, box.y + box.height); ctx.lineTo(box.x + box.width, box.y + box.height - cLen); ctx.stroke();

      // Label background
      ctx.font = 'bold 13px Inter, sans-serif';
      const tw = ctx.measureText(label).width;
      const lh = 24, lp = 8, lr = 6;
      const lx = box.x;
      const ly = box.y > lh + 6 ? box.y - lh - 6 : box.y + box.height + 6;

      ctx.fillStyle = labelBg;
      ctx.beginPath();
      // roundRect polyfill for older browsers
      if (ctx.roundRect) {
        ctx.roundRect(lx, ly, tw + lp * 2, lh, lr);
      } else {
        const w2 = tw + lp * 2;
        ctx.moveTo(lx + lr, ly);
        ctx.lineTo(lx + w2 - lr, ly);
        ctx.quadraticCurveTo(lx + w2, ly, lx + w2, ly + lr);
        ctx.lineTo(lx + w2, ly + lh - lr);
        ctx.quadraticCurveTo(lx + w2, ly + lh, lx + w2 - lr, ly + lh);
        ctx.lineTo(lx + lr, ly + lh);
        ctx.quadraticCurveTo(lx, ly + lh, lx, ly + lh - lr);
        ctx.lineTo(lx, ly + lr);
        ctx.quadraticCurveTo(lx, ly, lx + lr, ly);
      }
      ctx.fill();

      // Label text
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(label, lx + lp, ly + lh / 2 + 4.5);
    }
  }

  // Public API
  return {
    loadModels,
    isReady,
    onProgress,
    detectSingleFace,
    detectAllFaces,
    extractDescriptor,
    averageDescriptors,
    matchDescriptor,
    drawResults,
    MATCH_THRESHOLD,
  };
})();
