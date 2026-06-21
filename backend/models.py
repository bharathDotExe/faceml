"""
models.py — Pydantic request/response models for FaceML API
"""
from pydantic import BaseModel
from typing import Optional, List


# ── Registration ──────────────────────────────────────────────────────────────

class CaptureRequest(BaseModel):
    """Single frame capture during registration."""
    frame: str          # base64-encoded JPEG image
    session_id: str     # temporary ID for this registration session
    angle_index: int    # 0=front,1=left,2=right,3=up,4=down


class CaptureResponse(BaseModel):
    success: bool
    captured_count: int     # how many encodings collected so far
    total_needed: int       # always 5
    message: str
    error: Optional[str] = None


class SaveStudentRequest(BaseModel):
    session_id: str
    name: str
    student_id: Optional[str] = None   # set when re-registering existing student


class SaveStudentResponse(BaseModel):
    success: bool
    student_id: str
    name: str
    sample_count: int
    message: str


# ── Recognition ───────────────────────────────────────────────────────────────

class RecognizeRequest(BaseModel):
    frame: str          # base64-encoded JPEG


class FaceResult(BaseModel):
    name: str
    confidence: float           # 0–100 (0 = unknown)
    is_known: bool
    box: dict                   # {x, y, w, h} in image pixel coords


class RecognizeResponse(BaseModel):
    faces: List[FaceResult]
    processing_ms: float


# ── Students ──────────────────────────────────────────────────────────────────

class StudentOut(BaseModel):
    id: str
    name: str
    sample_count: int
    registered_at: str


class UpdateStudentRequest(BaseModel):
    name: str


# ── History ───────────────────────────────────────────────────────────────────

class HistoryEntry(BaseModel):
    id: str
    student_id: Optional[str]
    student_name: str
    confidence: float
    is_known: bool
    timestamp: float
    date: str
    time: str
    date_iso: str


# ── Stats ─────────────────────────────────────────────────────────────────────

class StatsResponse(BaseModel):
    total_students: int
    today_total: int
    today_known: int
    today_unknown: int
    success_rate: int           # percentage 0–100
    recent: List[HistoryEntry]
