/**
 * camera.js — Camera stream management utility
 */

const Camera = (() => {
  const _streams = new Map(); // key: id, value: MediaStream

  /**
   * Start camera stream on a <video> element.
   * @param {HTMLVideoElement} videoEl
   * @param {string} id - unique key to track this stream
   * @param {Object} constraints
   */
  async function start(videoEl, id = 'default', constraints = {}) {
    await stop(id); // stop existing if any

    const finalConstraints = {
      video: {
        width:       { ideal: 1280 },
        height:      { ideal: 720 },
        facingMode:  'user',
        frameRate:   { ideal: 30 },
        ...constraints,
      },
      audio: false,
    };

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(finalConstraints);
    } catch (err) {
      // Fallback: try basic constraints
      if (err.name === 'OverconstrainedError') {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      } else {
        throw err;
      }
    }

    videoEl.srcObject = stream;
    _streams.set(id, stream);

    // Wait for video to be ready
    await new Promise((resolve, reject) => {
      videoEl.onloadedmetadata = () => {
        videoEl.play().then(resolve).catch(reject);
      };
      setTimeout(() => reject(new Error('Camera timeout')), 8000);
    });

    return stream;
  }

  /**
   * Stop a camera stream by id.
   */
  async function stop(id = 'default') {
    const stream = _streams.get(id);
    if (stream) {
      stream.getTracks().forEach(t => t.stop());
      _streams.delete(id);
    }
  }

  /**
   * Stop all active streams.
   */
  async function stopAll() {
    for (const [id] of _streams) await stop(id);
  }

  /**
   * Check if a camera stream is active.
   */
  function isActive(id = 'default') {
    const s = _streams.get(id);
    return s ? s.active : false;
  }

  /**
   * Capture a still frame from a video as a canvas ImageData.
   */
  function captureFrame(videoEl) {
    const c = document.createElement('canvas');
    c.width  = videoEl.videoWidth;
    c.height = videoEl.videoHeight;
    c.getContext('2d').drawImage(videoEl, 0, 0);
    return c;
  }

  return { start, stop, stopAll, isActive, captureFrame };
})();
