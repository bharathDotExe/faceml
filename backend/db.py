"""
db.py — SQLite persistence layer for FaceML
Stores: student profiles (with face encodings) and recognition history
Database file: ../data/faceml.db  (relative to this script)
"""
import sqlite3
import pickle
import uuid
import time
import os
from datetime import datetime
from typing import List, Optional


# ── Database path ─────────────────────────────────────────────────────────────
_BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
_DATA_DIR    = os.path.join(_BACKEND_DIR, '..', 'data')
DB_PATH      = os.path.join(_DATA_DIR, 'faceml.db')


def _ensure_data_dir():
    os.makedirs(_DATA_DIR, exist_ok=True)


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


# ── Schema Init ───────────────────────────────────────────────────────────────
def init_db():
    """Create tables if they don't exist. Called once on startup."""
    _ensure_data_dir()
    with get_conn() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS students (
                id            TEXT PRIMARY KEY,
                name          TEXT NOT NULL,
                encodings     BLOB NOT NULL,
                sample_count  INTEGER DEFAULT 0,
                registered_at TEXT
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS history (
                id           TEXT PRIMARY KEY,
                student_id   TEXT,
                student_name TEXT,
                confidence   REAL,
                is_known     INTEGER DEFAULT 0,
                timestamp    REAL,
                date         TEXT,
                time         TEXT,
                date_iso     TEXT
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_history_date ON history(date_iso)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_history_student ON history(student_id)")
        conn.commit()
    print(f"[DB] Database ready at: {os.path.abspath(DB_PATH)}")


# ── Students Cache ────────────────────────────────────────────────────────────
_students_cache = None


def save_student(
    name: str,
    encodings: list,          # List of numpy arrays (from face_engine)
    student_id: Optional[str] = None,
    registered_at: Optional[str] = None,
) -> dict:
    """Insert or replace a student record."""
    sid = student_id or f"stu_{uuid.uuid4().hex[:12]}"
    enc_blob = pickle.dumps(encodings)
    reg_at   = registered_at or datetime.utcnow().isoformat()

    with get_conn() as conn:
        conn.execute("""
            INSERT OR REPLACE INTO students (id, name, encodings, sample_count, registered_at)
            VALUES (?, ?, ?, ?, ?)
        """, (sid, name, enc_blob, len(encodings), reg_at))
        conn.commit()

    # Invalidate and reload cache
    get_all_students(force_refresh=True)

    return {
        "id":            sid,
        "name":          name,
        "sample_count":  len(encodings),
        "registered_at": reg_at,
    }


def get_all_students(force_refresh: bool = False) -> List[dict]:
    """Return all students with their face encodings deserialized, using cache."""
    global _students_cache
    if _students_cache is not None and not force_refresh:
        return _students_cache

    with get_conn() as conn:
        rows = conn.execute(
            "SELECT id, name, encodings, sample_count, registered_at FROM students ORDER BY name"
        ).fetchall()

    students = []
    for row in rows:
        students.append({
            "id":            row["id"],
            "name":          row["name"],
            "encodings":     pickle.loads(row["encodings"]),   # List[np.ndarray]
            "sample_count":  row["sample_count"],
            "registered_at": row["registered_at"] or "",
        })
    _students_cache = students
    return students


def get_students_list() -> List[dict]:
    """Return all students WITHOUT encodings (for API list response)."""
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT id, name, sample_count, registered_at FROM students ORDER BY name"
        ).fetchall()
    return [dict(r) for r in rows]


def update_student_name(student_id: str, name: str) -> bool:
    with get_conn() as conn:
        cur = conn.execute(
            "UPDATE students SET name=? WHERE id=?", (name, student_id)
        )
        conn.commit()
    if cur.rowcount > 0:
        get_all_students(force_refresh=True)
    return cur.rowcount > 0


def delete_student(student_id: str) -> bool:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM students WHERE id=?", (student_id,))
        conn.commit()
    if cur.rowcount > 0:
        get_all_students(force_refresh=True)
    return cur.rowcount > 0


# ── History ───────────────────────────────────────────────────────────────────

def add_history(
    student_name: str,
    confidence: float,
    is_known: bool,
    student_id: Optional[str] = None,
) -> dict:
    now      = datetime.now()
    entry_id = f"h_{uuid.uuid4().hex[:12]}"
    record   = {
        "id":           entry_id,
        "student_id":   student_id,
        "student_name": student_name,
        "confidence":   round(confidence, 1),
        "is_known":     1 if is_known else 0,
        "timestamp":    time.time(),
        "date":         now.strftime("%d/%m/%Y"),
        "time":         now.strftime("%H:%M:%S"),
        "date_iso":     now.strftime("%Y-%m-%d"),
    }
    with get_conn() as conn:
        conn.execute("""
            INSERT INTO history (id, student_id, student_name, confidence,
                                 is_known, timestamp, date, time, date_iso)
            VALUES (:id, :student_id, :student_name, :confidence,
                    :is_known, :timestamp, :date, :time, :date_iso)
        """, record)
        conn.commit()
    return record


def get_all_history(
    student_id: Optional[str] = None,
    date_iso: Optional[str] = None,
    limit: int = 500,
) -> List[dict]:
    query  = "SELECT * FROM history WHERE 1=1"
    params = []
    if student_id:
        query += " AND student_id=?"
        params.append(student_id)
    if date_iso:
        query += " AND date_iso=?"
        params.append(date_iso)
    query += " ORDER BY timestamp DESC LIMIT ?"
    params.append(limit)

    with get_conn() as conn:
        rows = conn.execute(query, params).fetchall()

    result = []
    for r in rows:
        d = dict(r)
        d['is_known'] = bool(d.get('is_known', 0))  # SQLite stores 0/1, JS needs true/false
        result.append(d)
    return result


def clear_history():
    with get_conn() as conn:
        conn.execute("DELETE FROM history")
        conn.commit()


# ── Stats ─────────────────────────────────────────────────────────────────────

def get_today_stats() -> dict:
    today = datetime.now().strftime("%Y-%m-%d")
    with get_conn() as conn:
        total_students = conn.execute("SELECT COUNT(*) FROM students").fetchone()[0]
        today_rows = conn.execute(
            "SELECT is_known FROM history WHERE date_iso=?", (today,)
        ).fetchall()
        recent_rows = conn.execute(
            "SELECT * FROM history ORDER BY timestamp DESC LIMIT 10"
        ).fetchall()

    today_known   = sum(1 for r in today_rows if r["is_known"])
    today_unknown = len(today_rows) - today_known
    rate = round((today_known / len(today_rows)) * 100) if today_rows else 0

    # Cast is_known to bool for JSON serialization
    recent = []
    for r in recent_rows:
        d = dict(r)
        d['is_known'] = bool(d.get('is_known', 0))
        recent.append(d)

    return {
        "total_students": total_students,
        "today_total":    len(today_rows),
        "today_known":    today_known,
        "today_unknown":  today_unknown,
        "success_rate":   rate,
        "recent":         recent,
    }
