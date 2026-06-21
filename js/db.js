/**
 * db.js — IndexedDB + localStorage persistence layer
 * Stores: students (face profiles) and recognition history
 */

const DB = (() => {
  const DB_NAME    = 'FaceML_DB';
  const DB_VERSION = 1;
  const STORES     = { students: 'students', history: 'history' };
  let _db = null;

  // ── Open / init IndexedDB ──────────────────────────────────
  function open() {
    return new Promise((resolve, reject) => {
      if (_db) return resolve(_db);
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORES.students)) {
          const s = db.createObjectStore(STORES.students, { keyPath: 'id' });
          s.createIndex('name', 'name', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.history)) {
          const h = db.createObjectStore(STORES.history, { keyPath: 'id' });
          h.createIndex('studentId', 'studentId', { unique: false });
          h.createIndex('date',      'date',      { unique: false });
          h.createIndex('timestamp', 'timestamp', { unique: false });
        }
      };

      req.onsuccess = (e) => { _db = e.target.result; resolve(_db); };
      req.onerror   = (e) => reject(e.target.error);
    });
  }

  function tx(storeName, mode) {
    return _db.transaction([storeName], mode).objectStore(storeName);
  }

  function promisify(req) {
    return new Promise((res, rej) => {
      req.onsuccess = () => res(req.result);
      req.onerror   = () => rej(req.error);
    });
  }

  function getAll(storeName) {
    return open().then(() => promisify(tx(storeName, 'readonly').getAll()));
  }

  function get(storeName, id) {
    return open().then(() => promisify(tx(storeName, 'readonly').get(id)));
  }

  function put(storeName, obj) {
    return open().then(() => promisify(tx(storeName, 'readwrite').put(obj)));
  }

  function del(storeName, id) {
    return open().then(() => promisify(tx(storeName, 'readwrite').delete(id)));
  }

  function clear(storeName) {
    return open().then(() => promisify(tx(storeName, 'readwrite').clear()));
  }

  // ── Students ──────────────────────────────────────────────
  /**
   * Save a student profile.
   * @param {Object} student
   *   { id, name, descriptors: Float32Array[], registeredAt, sampleCount }
   */
  function saveStudent(student) {
    // Serialize Float32Arrays to plain arrays for IndexedDB
    const stored = {
      ...student,
      descriptors: student.descriptors.map(d => Array.from(d)),
    };
    return put(STORES.students, stored);
  }

  function getAllStudents() {
    return getAll(STORES.students).then(rows =>
      rows.map(r => ({
        ...r,
        descriptors: r.descriptors.map(d => new Float32Array(d)),
      }))
    );
  }

  function getStudent(id) {
    return get(STORES.students, id).then(r => r ? {
      ...r,
      descriptors: r.descriptors.map(d => new Float32Array(d)),
    } : null);
  }

  function deleteStudent(id) { return del(STORES.students, id); }

  function updateStudentName(id, newName) {
    return getStudent(id).then(s => {
      if (!s) throw new Error('Student not found');
      s.name = newName;
      return saveStudent(s);
    });
  }

  // ── History ───────────────────────────────────────────────
  /**
   * Log a recognition event.
   * @param {Object} entry
   *   { studentId, studentName, confidence, isKnown }
   */
  function addHistory(entry) {
    const now = new Date();
    const record = {
      id:          `${Date.now()}-${Math.random().toString(36).slice(2,7)}`,
      studentId:   entry.studentId   || null,
      studentName: entry.studentName || 'Unknown Person',
      confidence:  entry.confidence  || 0,
      isKnown:     entry.isKnown     || false,
      timestamp:   now.getTime(),
      date:        now.toLocaleDateString('en-GB'),   // DD/MM/YYYY
      time:        now.toLocaleTimeString('en-GB'),   // HH:MM:SS
      dateISO:     now.toISOString().split('T')[0],   // YYYY-MM-DD
    };
    return put(STORES.history, record);
  }

  function getAllHistory() {
    return getAll(STORES.history).then(rows =>
      rows.sort((a, b) => b.timestamp - a.timestamp)
    );
  }

  function clearHistory() { return clear(STORES.history); }

  // ── Stats helpers ──────────────────────────────────────────
  async function getTodayStats() {
    const todayISO = new Date().toISOString().split('T')[0];
    const all = await getAllHistory();
    const today = all.filter(r => r.dateISO === todayISO);
    const known   = today.filter(r => r.isKnown);
    const unknown = today.filter(r => !r.isKnown);
    return {
      total:   today.length,
      known:   known.length,
      unknown: unknown.length,
      rate:    today.length ? Math.round((known.length / today.length) * 100) : 0,
      recent:  all.slice(0, 10),
    };
  }

  // Public API
  return {
    open,
    saveStudent,
    getAllStudents,
    getStudent,
    deleteStudent,
    updateStudentName,
    addHistory,
    getAllHistory,
    clearHistory,
    getTodayStats,
  };
})();
