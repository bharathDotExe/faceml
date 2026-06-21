"""
main.py — FaceML FastAPI Backend
Run: uvicorn main:app --host 0.0.0.0 --port 8000 --reload
  or: python main.py
"""
import time
import uvicorn
from contextlib import asynccontextmanager
from typing import Optional
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

import db
import face_engine as fe
from models import (
    CaptureRequest, CaptureResponse,
    SaveStudentRequest, SaveStudentResponse,
    RecognizeRequest, RecognizeResponse, FaceResult,
    StudentOut, UpdateStudentRequest,
    HistoryEntry, StatsResponse,
)

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    db.init_db()
    if not fe.is_available():
        print("[WARN] face_recognition not available — run: pip install face_recognition")
    else:
        print("[OK] face_recognition (dlib) loaded successfully")
    yield
    # Shutdown (nothing to clean up)

# ── App init ──────────────────────────────────────────────────────────────────
app = FastAPI(
    title="FaceML API",
    description="Smart Classroom Face Recognition — Python Backend",
    version="2.0.0",
    lifespan=lifespan,
)

# Allow browser (localhost:3000) to call this API
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── In-memory registration sessions ──────────────────────────────────────────
# key: session_id  →  { encodings: [], student_id_override: str|None }
_sessions: dict = {}
TOTAL_ANGLES = 5


# ─────────────────────────────────────────────────────────────────────────────
# REGISTRATION ENDPOINTS
# ─────────────────────────────────────────────────────────────────────────────

@app.post("/api/register/capture", response_model=CaptureResponse)
def register_capture(req: CaptureRequest):
    """
    Receive one camera frame during student registration.
    Extracts a face encoding and stores it in the session.
    """
    if not fe.is_available():
        raise HTTPException(503, "face_recognition library not installed")

    # Initialize session if new
    if req.session_id not in _sessions:
        _sessions[req.session_id] = {"encodings": [], "student_id_override": None}

    session = _sessions[req.session_id]
    captured_count = len(session["encodings"])

    if captured_count >= TOTAL_ANGLES:
        return CaptureResponse(
            success=False,
            captured_count=captured_count,
            total_needed=TOTAL_ANGLES,
            message="All angles already captured",
            error="already_complete",
        )

    # Decode image
    try:
        rgb_image = fe.decode_base64_image(req.frame)
    except Exception as e:
        return CaptureResponse(
            success=False,
            captured_count=captured_count,
            total_needed=TOTAL_ANGLES,
            message="Failed to decode image",
            error=str(e),
        )

    # Extract encoding with higher accuracy (5 jitters) during registration
    encoding = fe.get_encoding(rgb_image, num_jitters=5)

    if encoding is None:
        # Check why — 0 faces or multiple?
        locs = fe.get_face_locations(rgb_image)
        if len(locs) == 0:
            msg = "No face detected — position your face clearly in the frame"
            err = "no_face"
        else:
            msg = "Multiple faces detected — only one person should be in frame"
            err = "multiple_faces"

        return CaptureResponse(
            success=False,
            captured_count=captured_count,
            total_needed=TOTAL_ANGLES,
            message=msg,
            error=err,
        )

    # Duplicate check (only on first capture)
    if captured_count == 0:
        all_students = db.get_all_students()
        skip_id = session.get("student_id_override")
        dup = fe.is_duplicate(encoding, all_students, skip_id=skip_id)
        if dup:
            return CaptureResponse(
                success=False,
                captured_count=0,
                total_needed=TOTAL_ANGLES,
                message=f"This face appears to match existing student: {dup['name']}",
                error=f"duplicate:{dup['id']}:{dup['name']}",
            )

    # Store encoding
    session["encodings"].append(encoding)
    new_count = len(session["encodings"])

    return CaptureResponse(
        success=True,
        captured_count=new_count,
        total_needed=TOTAL_ANGLES,
        message=f"Captured angle {new_count}/{TOTAL_ANGLES}",
    )


@app.post("/api/register/save", response_model=SaveStudentResponse)
def register_save(req: SaveStudentRequest):
    """
    Finalize student registration — save encodings to SQLite.
    """
    session = _sessions.get(req.session_id)
    if not session or not session["encodings"]:
        raise HTTPException(400, "No captured encodings for this session. Start capture first.")

    encodings = session["encodings"]
    student   = db.save_student(
        name=req.name.strip(),
        encodings=encodings,
        student_id=req.student_id or session.get("student_id_override"),
    )

    # Clean up session
    del _sessions[req.session_id]

    return SaveStudentResponse(
        success=True,
        student_id=student["id"],
        name=student["name"],
        sample_count=student["sample_count"],
        message=f"Student '{student['name']}' registered with {student['sample_count']} face samples.",
    )


@app.delete("/api/register/session/{session_id}")
def cancel_session(session_id: str):
    """Cancel an in-progress registration session."""
    _sessions.pop(session_id, None)
    return {"cancelled": True}


# ─────────────────────────────────────────────────────────────────────────────
# RECOGNITION ENDPOINT
# ─────────────────────────────────────────────────────────────────────────────

@app.post("/api/recognize", response_model=RecognizeResponse)
def recognize(req: RecognizeRequest):
    """
    Detect and identify all faces in a camera frame.
    Returns bounding boxes + name + confidence for each face.
    """
    if not fe.is_available():
        raise HTTPException(503, "face_recognition library not installed")

    t0 = time.perf_counter()

    try:
        rgb_image = fe.decode_base64_image(req.frame)
    except Exception as e:
        raise HTTPException(400, f"Failed to decode image: {e}")

    # Detect all faces + encodings
    face_data = fe.get_all_encodings(rgb_image)
    img_h, img_w = rgb_image.shape[:2]

    if not face_data:
        return RecognizeResponse(faces=[], processing_ms=0)

    # Load students from DB for matching
    all_students = db.get_all_students()

    results = []
    for encoding, location in face_data:
        match  = fe.match_encoding(encoding, all_students)
        box    = {**fe.location_to_box(location), "img_w": img_w, "img_h": img_h}

        if match["matched"]:
            name       = match["student"]["name"]
            confidence = match["confidence"]
            is_known   = True
            student_id = match["student"]["id"]
        else:
            name       = "Unknown Person"
            confidence = 0.0
            is_known   = False
            student_id = None

        results.append(FaceResult(
            name=name,
            confidence=confidence,
            is_known=is_known,
            box=box,
        ))

        # Log to history (async-safe fire-and-forget)
        db.add_history(
            student_name=name,
            confidence=confidence,
            is_known=is_known,
            student_id=student_id,
        )

    elapsed_ms = (time.perf_counter() - t0) * 1000
    return RecognizeResponse(faces=results, processing_ms=round(elapsed_ms, 1))


# ─────────────────────────────────────────────────────────────────────────────
# STUDENT MANAGEMENT
# ─────────────────────────────────────────────────────────────────────────────

@app.get("/api/students")
def list_students():
    return {"students": db.get_students_list()}


@app.put("/api/students/{student_id}")
def update_student(student_id: str, req: UpdateStudentRequest):
    if not req.name.strip():
        raise HTTPException(400, "Name cannot be empty")
    ok = db.update_student_name(student_id, req.name.strip())
    if not ok:
        raise HTTPException(404, "Student not found")
    return {"success": True, "name": req.name.strip()}


@app.delete("/api/students/{student_id}")
def delete_student(student_id: str):
    ok = db.delete_student(student_id)
    if not ok:
        raise HTTPException(404, "Student not found")
    return {"success": True, "deleted_id": student_id}


# ─────────────────────────────────────────────────────────────────────────────
# HISTORY
# ─────────────────────────────────────────────────────────────────────────────

@app.get("/api/history")
def get_history(student_id: Optional[str] = None, date: Optional[str] = None):
    records = db.get_all_history(student_id=student_id, date_iso=date)
    return {"history": records}


@app.delete("/api/history")
def clear_history():
    db.clear_history()
    return {"success": True}


# ─────────────────────────────────────────────────────────────────────────────
# STATS / DASHBOARD
# ─────────────────────────────────────────────────────────────────────────────

@app.get("/api/stats")
def get_stats():
    return db.get_today_stats()


# ─────────────────────────────────────────────────────────────────────────────
# HEALTH CHECK
# ─────────────────────────────────────────────────────────────────────────────

@app.post("/api/register/preview")
def register_preview(req: RecognizeRequest):
    """
    Real-time face presence check for registration guidance.
    Returns face bounding box + quality assessment.
    Does NOT store anything — purely for UI guidance.
    """
    if not fe.is_available():
        return {"face_found": False, "box": None, "quality": "unavailable", "multiple": False}

    try:
        rgb = fe.decode_base64_image(req.frame)
    except Exception:
        return {"face_found": False, "box": None, "quality": "error", "multiple": False}

    h, w = rgb.shape[:2]
    locations = fe.get_face_locations(rgb)

    if not locations:
        return {"face_found": False, "box": None, "quality": "no_face", "multiple": False}

    multiple = len(locations) > 1
    target = fe._largest_face(locations, w, h)
    box = fe.location_to_box(target)

    # Scale box back to original image coords (decode_base64_image resizes to 640px)
    # The box coords are already in the resized image space, so we need to unscale
    # Actually they are correct since we're returning them as-is for frontend to map

    face_w = box['w']
    face_h = box['h']
    face_cx = box['x'] + face_w / 2
    face_cy = box['y'] + face_h / 2

    face_ratio = (face_w * face_h) / (w * h)
    off_x = abs(face_cx - w / 2) / w
    off_y = abs(face_cy - h / 2) / h
    off_center = off_x + off_y

    if multiple:
        quality = "multiple"
    elif face_ratio < 0.04:
        quality = "too_small"
    elif face_ratio > 0.55:
        quality = "too_close"
    elif off_center > 0.22:
        quality = "off_center"
    else:
        quality = "good"

    return {
        "face_found": True,
        "box": {**box, "img_w": w, "img_h": h},
        "quality": quality,
        "multiple": multiple,
        "face_ratio": round(face_ratio, 3),
    }


# ─────────────────────────────────────────────────────────────────────────────
# HEALTH CHECK
# ─────────────────────────────────────────────────────────────────────────────

@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "face_recognition": fe.is_available(),
        "db_path": db.DB_PATH,
    }


# ─────────────────────────────────────────────────────────────────────────────
# DEBUG — test face detection on a frame
# ─────────────────────────────────────────────────────────────────────────────

@app.post("/api/debug/detect")
def debug_detect(req: RecognizeRequest):
    """
    Returns detailed info about what faces are detected in a frame.
    Useful for diagnosing registration failures.
    GET http://localhost:8000/docs to test interactively.
    """
    if not fe.is_available():
        raise HTTPException(503, "face_recognition not available")
    try:
        rgb = fe.decode_base64_image(req.frame)
    except Exception as e:
        raise HTTPException(400, f"Image decode failed: {e}")

    h, w = rgb.shape[:2]
    locs  = fe.get_face_locations(rgb)
    print(f"[DEBUG] Image size: {w}x{h}, Faces found: {len(locs)}, Locations: {locs}")

    return {
        "image_width":  w,
        "image_height": h,
        "faces_found":  len(locs),
        "locations":    [{"top": t, "right": r, "bottom": b, "left": l} for t, r, b, l in locs],
        "upsample_used": fe.UPSAMPLE,
    }


# ─────────────────────────────────────────────────────────────────────────────
# Entry point
# ─────────────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=8000,
        reload=True,
        log_level="info",
    )
