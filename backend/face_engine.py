"""
face_engine.py — face_recognition (dlib) wrapper for FaceML
Handles: encoding extraction, face matching, bounding box detection
"""
import base64
import io
import numpy as np
from PIL import Image
from typing import List, Optional, Tuple

try:
    import face_recognition
    _AVAILABLE = True
except ImportError:
    _AVAILABLE = False
    print("[FaceEngine] WARNING: face_recognition not installed. Run: pip install face_recognition")


# ── Matching threshold ────────────────────────────────────────────────────────
# Lower = stricter. dlib default = 0.6; 0.50 = balanced accuracy
MATCH_TOLERANCE = 0.52

# ── Detection upsampling ──────────────────────────────────────────────────────
# Higher = detects smaller / more angled faces, but slower
# 1 = fast (may miss some faces), 2 = better for webcam use
UPSAMPLE = 1



def is_available() -> bool:
    return _AVAILABLE


# ── Image decoding + resizing ─────────────────────────────────────────────────

def decode_base64_image(b64_string: str, max_width: int = 640) -> np.ndarray:
    """
    Decode a base64 JPEG/PNG string to an RGB numpy array.
    Resizes to max_width (keeping aspect ratio) for faster dlib processing.
    Strips 'data:image/jpeg;base64,' prefix if present.
    """
    if ',' in b64_string:
        b64_string = b64_string.split(',', 1)[1]
    img_bytes = base64.b64decode(b64_string)
    img = Image.open(io.BytesIO(img_bytes)).convert('RGB')

    # Resize for performance — dlib works well at 480-640px wide
    w, h = img.size
    if w > max_width:
        ratio = max_width / w
        img = img.resize((max_width, int(h * ratio)), Image.BILINEAR)

    return np.array(img)


# ── Face locations ────────────────────────────────────────────────────────────

def get_face_locations(rgb_image: np.ndarray) -> List[Tuple[int, int, int, int]]:
    """
    Detect faces using HOG model (fast, CPU-friendly).
    Returns list of (top, right, bottom, left) tuples.
    upsample_num_times=2 improves detection of smaller / angled faces.
    """
    if not _AVAILABLE:
        return []
    return face_recognition.face_locations(
        rgb_image,
        model='hog',
        number_of_times_to_upsample=UPSAMPLE,
    )


# ── Best face selection ───────────────────────────────────────────────────────

def _largest_face(locations: List[Tuple], img_w: int, img_h: int) -> Tuple:
    """
    Return the face location closest to the center of the image.
    Handles cases where multiple faces are detected — picks the primary/closest subject.
    """
    cx, cy = img_w / 2, img_h / 2
    best = min(
        locations,
        key=lambda loc: (
            ((loc[3] + (loc[1] - loc[3]) / 2) - cx) ** 2 +   # face center x vs image center
            ((loc[0] + (loc[2] - loc[0]) / 2) - cy) ** 2     # face center y vs image center
        ),
    )
    return best


# ── Face encoding ─────────────────────────────────────────────────────────────

def get_encoding(rgb_image: np.ndarray, num_jitters: int = 1) -> Optional[np.ndarray]:
    """
    Extract a 128D face encoding from an image.
    If multiple faces detected, picks the one closest to the image center.
    Returns None only if no face is found at all.
    """
    if not _AVAILABLE:
        return None

    locations = get_face_locations(rgb_image)
    if len(locations) == 0:
        return None

    # Pick the most central face (not strict "exactly 1" anymore)
    img_h, img_w = rgb_image.shape[:2]
    target_loc = _largest_face(locations, img_w, img_h)

    encodings = face_recognition.face_encodings(
        rgb_image,
        known_face_locations=[target_loc],
        num_jitters=num_jitters,          # 1 = fast; increase to 5 for higher accuracy
    )
    return encodings[0] if encodings else None


def get_all_encodings(rgb_image: np.ndarray) -> List[Tuple[np.ndarray, Tuple]]:
    """
    Extract encodings for ALL detected faces (used in recognition loop).
    Returns list of (encoding, (top, right, bottom, left)) tuples.
    """
    if not _AVAILABLE:
        return []

    locations = get_face_locations(rgb_image)
    if not locations:
        return []

    encodings = face_recognition.face_encodings(
        rgb_image,
        known_face_locations=locations,
        num_jitters=1,
    )
    return list(zip(encodings, locations))


# ── Matching ──────────────────────────────────────────────────────────────────

def match_encoding(
    unknown_encoding: np.ndarray,
    students: List[dict],
) -> dict:
    """
    Match a single unknown encoding against all registered students.

    Args:
        unknown_encoding: 128D numpy array
        students: list of { id, name, encodings: List[np.ndarray], ... }

    Returns:
        { matched: bool, student: dict|None, distance: float, confidence: float }
    """
    if not students:
        return {"matched": False, "student": None, "distance": 1.0, "confidence": 0.0}

    best_dist    = float('inf')
    best_student = None

    for student in students:
        if not student["encodings"]:
            continue
        # Compare unknown against all stored samples — take minimum distance
        distances = face_recognition.face_distance(student["encodings"], unknown_encoding)
        min_dist  = float(np.min(distances))
        if min_dist < best_dist:
            best_dist    = min_dist
            best_student = student

    if best_dist <= MATCH_TOLERANCE:
        # Scale confidence: distance=0 → 100%, distance=MATCH_TOLERANCE → 0%
        confidence = (1.0 - best_dist / MATCH_TOLERANCE) * 100.0
        confidence = max(1.0, min(99.0, confidence))
        return {
            "matched":    True,
            "student":    best_student,
            "distance":   round(best_dist, 4),
            "confidence": round(confidence, 1),
        }

    return {"matched": False, "student": None, "distance": round(best_dist, 4), "confidence": 0.0}


# ── Duplicate check ───────────────────────────────────────────────────────────

def is_duplicate(
    new_encoding: np.ndarray,
    students: List[dict],
    threshold: float = 0.40,
    skip_id: Optional[str] = None,
) -> Optional[dict]:
    """
    Check if a new encoding is too similar to an existing student.
    Returns the matching student dict or None.
    """
    for student in students:
        if skip_id and student["id"] == skip_id:
            continue
        if not student["encodings"]:
            continue
        distances = face_recognition.face_distance(student["encodings"], new_encoding)
        if float(np.min(distances)) < threshold:
            return student
    return None


# ── Box conversion ────────────────────────────────────────────────────────────

def location_to_box(location: Tuple[int, int, int, int]) -> dict:
    """
    Convert dlib (top, right, bottom, left) to {x, y, w, h}.
    """
    top, right, bottom, left = location
    return {
        "x": left,
        "y": top,
        "w": right - left,
        "h": bottom - top,
    }
