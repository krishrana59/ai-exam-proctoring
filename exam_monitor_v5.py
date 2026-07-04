"""
exam_monitor_v5.py  –  AI Exam Proctoring System  (Phase 1 + 2 + 3 unified)
=============================================================================
All previous phases preserved unchanged.  Phase 3 adds:

  • WebReporter    – WebSocket client that pushes every violation + live risk
                     score to the FastAPI backend in real time.
                     Falls back silently if the backend is unreachable.
  • REST fallback  – If WS fails, each violation is also POSTed over HTTP.
  • --exam-id N    – bind this detector session to a backend exam record.
  • --api-url URL  – backend base URL (default: http://localhost:8000)
  • --no-web       – disable all Phase 3 networking (standalone mode).

Everything from v4 (standalone CSV + PDF + evidence) still works alongside
the web integration.  The two paths are independent; no v4 data is lost.

Full usage:
  # Standalone (Phase 1+2 only, same as v4):
  python exam_monitor_v5.py --candidate alice --no-web

  # Register face:
  python exam_monitor_v5.py --register-face alice

  # Web-connected session (Phase 3):
  python exam_monitor_v5.py --candidate alice --exam-id 7 --api-url http://localhost:8000

  # Debug overlay:
  python exam_monitor_v5.py --candidate alice --exam-id 7 --debug
"""

# ─── stdlib ──────────────────────────────────────────────────────────────────────
import asyncio
import atexit
import collections
import json
import queue
import signal
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

# ─── third-party (always required) ───────────────────────────────────────────────
import cv2
import mediapipe as mp
import numpy as np
import pandas as pd
from ultralytics import YOLO

import requests

# ─── Optional: face_recognition ──────────────────────────────────────────────────
try:
    import face_recognition
    FACE_AUTH_AVAILABLE = True
except ImportError:
    FACE_AUTH_AVAILABLE = False
    print("[WARN] face_recognition not installed – face auth disabled.")

# ─── Optional: reportlab ─────────────────────────────────────────────────────────
try:
    from reportlab.lib import colors as rl_colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import cm
    from reportlab.platypus import (
        Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle,
    )
    REPORTLAB_AVAILABLE = True
except ImportError:
    REPORTLAB_AVAILABLE = False
    print("[WARN] reportlab not installed – PDF export disabled.")

# ─── Optional: pyaudio + webrtcvad ───────────────────────────────────────────────
try:
    import pyaudio
    PYAUDIO_AVAILABLE = True
except ImportError:
    PYAUDIO_AVAILABLE = False
    print("[WARN] pyaudio not installed – audio monitoring disabled.")

try:
    import webrtcvad
    WEBRTCVAD_AVAILABLE = True
except ImportError:
    WEBRTCVAD_AVAILABLE = False
    print("[WARN] webrtcvad not installed – audio monitoring disabled.")

AUDIO_AVAILABLE = PYAUDIO_AVAILABLE and WEBRTCVAD_AVAILABLE

# ─── Optional: websockets (Phase 3) ──────────────────────────────────────────────
try:
    import websockets
    WEBSOCKETS_AVAILABLE = True
except ImportError:
    WEBSOCKETS_AVAILABLE = False
    print("[WARN] websockets not installed – web reporting disabled (pip install websockets).")

# ─── Optional: httpx for REST fallback (Phase 3) ─────────────────────────────────
try:
    import httpx
    HTTPX_AVAILABLE = True
except ImportError:
    HTTPX_AVAILABLE = False


# ═══════════════════════════════════════════════════════════════════════════════════
# CONFIG
# ═══════════════════════════════════════════════════════════════════════════════════
class Config:
    # ── v2 originals (unchanged) ───────────────────────────────────────────────
    PHONE_CONFIDENCE         = 0.25
    PHONE_TRIGGER_SECS       = 1.0
    PHONE_GRACE_SECS         = 1.0
    YOLO_EVERY_N_FRAMES      = 5

    NO_FACE_TRIGGER_SECS     = 3.0
    MULTI_FACE_TRIGGER_SECS  = 3.0

    LOOK_AWAY_TRIGGER_SECS   = 3.0
    LOOK_AWAY_THRESHOLD      = 0.20
    LOOK_UP_THRESHOLD        = -0.27
    LOOK_DOWN_THRESHOLD      = 0.27

    VIOLATION_COOLDOWN       = 10.0

    SHOW_DEBUG               = "--debug" in sys.argv

    HUD_X        = 10
    HUD_Y_START  = 30
    HUD_LINE_H   = 28
    FONT         = cv2.FONT_HERSHEY_SIMPLEX
    FONT_SCALE   = 0.60
    FONT_THICK   = 2

    # ── Phase 1 ────────────────────────────────────────────────────────────────
    FACES_DIR                = Path("registered_faces")
    FACE_AUTH_TOLERANCE      = 0.55
    FACE_CHECK_INTERVAL      = 5.0

    EVIDENCE_DIR             = Path("evidence")
    CLIP_PRE_SECS            = 5.0
    CLIP_POST_SECS           = 10.0
    CLIP_FPS                 = 20

    RISK_WEIGHTS = {
        "Phone Violation":      50,
        "Multiple Faces":       70,
        "Looking Away":         20,
        "Face Not Detected":    30,
        "Impersonation":        100,
        "Talking":              20,
        "Suspicious Head Pose": 15,
        "Unauthorized Object":  40,
    }
    RISK_DECAY_PER_SEC       = 0.5
    CANDIDATE_NAME           = "unknown"

    # ── Phase 2 ────────────────────────────────────────────────────────────────
    IRIS_H_THRESHOLD         = 0.20
    IRIS_V_THRESHOLD         = 0.20

    HEAD_YAW_THRESHOLD       = 35
    HEAD_PITCH_THRESHOLD     = 25
    HEAD_POSE_TRIGGER_SECS   = 3.0

    MOUTH_OPEN_RATIO         = 0.18
    TALKING_TRIGGER_SECS     = 4.0

    AUDIO_ENABLED            = "--no-audio" not in sys.argv
    AUDIO_RATE               = 16000
    AUDIO_CHANNELS           = 1
    AUDIO_FRAME_MS           = 30
    AUDIO_VAD_MODE           = 3
    AUDIO_SPEECH_TRIGGER_SECS = 5.0

    FORBIDDEN_OBJECTS = {
        "book":       "Book",
        "laptop":     "Laptop",
        "remote":     "Remote/Calculator",
        "scissors":   "Scissors",
        "cell phone": "Phone",
    }
    OBJ_CONFIDENCE           = 0.25

    # ── Phase 3 ────────────────────────────────────────────────────────────────
    WEB_ENABLED              = "--no-web" not in sys.argv
    API_URL                  = "http://localhost:8000"   # overridden by --api-url
    EXAM_ID: int | None      = None                      # overridden by --exam-id
    WS_RECONNECT_SECS        = 5.0    # wait before reconnect attempt
    RISK_PUSH_INTERVAL       = 2.0    # seconds between live risk score pushes


# ═══════════════════════════════════════════════════════════════════════════════════
# HELPERS
# ═══════════════════════════════════════════════════════════════════════════════════
def ts_str() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")

def slug() -> str:
    return datetime.now().strftime("%Y%m%d_%H%M%S")


# ═══════════════════════════════════════════════════════════════════════════════════
# PHASE 1 – VIOLATION LOGGER
# ═══════════════════════════════════════════════════════════════════════════════════
class ViolationLogger:
    SEVERITY = {
        "Phone Violation":      "HIGH",
        "Face Not Detected":    "MEDIUM",
        "Multiple Faces":       "HIGH",
        "Looking Away":         "MEDIUM",
        "Impersonation":        "CRITICAL",
        "Talking":              "MEDIUM",
        "Suspicious Head Pose": "LOW",
        "Unauthorized Object":  "HIGH",
    }

    def __init__(self, candidate: str, evidence_dir: Path):
        self.violations  = []
        self.last_logged = {}
        self.counts      = {}
        self.candidate   = candidate
        self.csv_path    = evidence_dir / "exam_log.csv"

    def ready(self, event: str) -> bool:
        return time.time() - self.last_logged.get(event, 0) >= Config.VIOLATION_COOLDOWN

    def log(self, event: str, evidence_path: str = "") -> bool:
        now = time.time()
        if now - self.last_logged.get(event, 0) < Config.VIOLATION_COOLDOWN:
            return False
        self.last_logged[event] = now
        self.counts[event] = self.counts.get(event, 0) + 1
        timestamp = ts_str()
        entry = {
            "Timestamp":  timestamp,
            "Candidate":  self.candidate,
            "Event":      event,
            "Severity":   self.SEVERITY.get(event, "LOW"),
            "Count":      self.counts[event],
            "Evidence":   evidence_path,
        }
        self.violations.append(entry)
        if Config.EXAM_ID:
            try:
                requests.post(
                    "http://127.0.0.1:8000/api/violations",
                    json={
                        "exam_id": Config.EXAM_ID,
                        "event": event,
                        "severity": self.SEVERITY.get(event, "LOW"),
                        "risk_delta": 10.0,
                        "occurred_at": timestamp,
                        "evidence_path": evidence_path,
                    },
                    timeout=2,
                )
            except Exception as e:
                 print(f"[API ERROR] {e}")
        sev = self.SEVERITY.get(event, "LOW")
        print(f"[{sev:8}] {timestamp} - {event} (#{self.counts[event]})")
        try:
            pd.DataFrame(self.violations).to_csv(self.csv_path, index=False)
        except Exception as e:
            print(f"[WARN] CSV write failed: {e}")
        return True

    def save(self):
        if self.violations:
            try:
                pd.DataFrame(self.violations).to_csv(self.csv_path, index=False)
                print(f"\nFinal log -> {self.csv_path}  ({len(self.violations)} record(s))")
            except Exception as e:
                print(f"[ERROR] Final save failed: {e}")
        else:
            print("\nNo violations recorded.")

    def summary(self):
        print("\n========== EXAM SUMMARY ==========")
        if not self.counts:
            print("  No violations detected.")
        else:
            for event, count in sorted(self.counts.items()):
                print(f"  {event}: {count}")
        print("==================================")


# ═══════════════════════════════════════════════════════════════════════════════════
# PHASE 1 – HUD
# ═══════════════════════════════════════════════════════════════════════════════════
class HUD:
    def __init__(self):
        self.lines = []

    def clear(self):
        self.lines = []

    def add(self, text: str, color=(220, 220, 220)):
        self.lines.append((text, color))

    def draw(self, frame):
        if not self.lines:
            return
        pad     = 6
        lh      = Config.HUD_LINE_H
        w_box   = 380
        h_box   = len(self.lines) * lh + pad * 2
        overlay = frame.copy()
        cv2.rectangle(overlay,
                      (Config.HUD_X - pad, Config.HUD_Y_START - 22),
                      (Config.HUD_X + w_box, Config.HUD_Y_START - 22 + h_box),
                      (20, 20, 20), -1)
        cv2.addWeighted(overlay, 0.45, frame, 0.55, 0, frame)
        for i, (text, color) in enumerate(self.lines):
            y = Config.HUD_Y_START + i * Config.HUD_LINE_H
            cv2.putText(frame, text, (Config.HUD_X, y),
                        Config.FONT, Config.FONT_SCALE, color, Config.FONT_THICK)


# ═══════════════════════════════════════════════════════════════════════════════════
# PHASE 1 – TIMER
# ═══════════════════════════════════════════════════════════════════════════════════
class Timer:
    def __init__(self):
        self._start = None

    def start_if_idle(self):
        if self._start is None:
            self._start = time.time()

    def elapsed(self) -> float:
        return 0.0 if self._start is None else time.time() - self._start

    def reset(self):
        self._start = None


# ═══════════════════════════════════════════════════════════════════════════════════
# PHASE 1 – FACE AUTHENTICATOR
# ═══════════════════════════════════════════════════════════════════════════════════
class FaceAuthenticator:
    def __init__(self, candidate: str):
        self.candidate    = candidate
        self.ref_encoding = None
        self.enabled      = False
        if not FACE_AUTH_AVAILABLE:
            return
        ref_path = Config.FACES_DIR / f"{candidate}.jpg"
        if not ref_path.exists():
            print(f"[AUTH] No reference image for '{candidate}'. Run --register-face first.")
            return
        img  = face_recognition.load_image_file(str(ref_path))
        encs = face_recognition.face_encodings(img)
        if not encs:
            print(f"[AUTH] Could not extract encoding from {ref_path}.")
            return
        self.ref_encoding = encs[0]
        self.enabled      = True
        print(f"[AUTH] Loaded reference face for '{candidate}'.")

    def verify(self, rgb_frame: np.ndarray) -> tuple[bool, str]:
        if not self.enabled:
            return True, "Auth disabled"
        encodings = face_recognition.face_encodings(rgb_frame)
        if not encodings:
            return False, "No face for auth check"
        results = face_recognition.compare_faces(
            [self.ref_encoding], encodings[0], tolerance=Config.FACE_AUTH_TOLERANCE)
        dist = face_recognition.face_distance([self.ref_encoding], encodings[0])[0]
        if results[0]:
            return True, f"Identity OK ({dist:.2f})"
        return False, f"IMPERSONATION (dist={dist:.2f})"


def register_face(candidate: str):
    Config.FACES_DIR.mkdir(parents=True, exist_ok=True)
    cam = cv2.VideoCapture(0)
    if not cam.isOpened():
        print("[ERROR] Cannot open webcam.")
        sys.exit(1)
    print(f"Registering face for '{candidate}'.  SPACE to capture, ESC to abort.")
    while True:
        ret, frame = cam.read()
        if not ret:
            break
        frame = cv2.flip(frame, 1)
        cv2.putText(frame, "Look at camera — SPACE to capture",
                    (20, 40), Config.FONT, 0.7, (0, 255, 0), 2)
        cv2.imshow("Register Face", frame)
        k = cv2.waitKey(1)
        if k == 27:
            print("Aborted.")
            break
        if k == 32:
            path = Config.FACES_DIR / f"{candidate}.jpg"
            cv2.imwrite(str(path), frame)
            print(f"Saved -> {path}")
            break
    cam.release()
    cv2.destroyAllWindows()
    sys.exit(0)


# ═══════════════════════════════════════════════════════════════════════════════════
# PHASE 1 – EVIDENCE COLLECTOR
# ═══════════════════════════════════════════════════════════════════════════════════
class EvidenceCollector:
    def __init__(self, candidate: str, base_dir: Path):
        self.candidate = candidate
        self.base_dir  = base_dir / candidate
        self.base_dir.mkdir(parents=True, exist_ok=True)
        buf_size       = int((Config.CLIP_PRE_SECS + 1) * Config.CLIP_FPS)
        self._buf: queue.Queue = queue.Queue(maxsize=buf_size)
        self._active_clips: list[threading.Thread] = []

    def push_frame(self, frame: np.ndarray):
        if self._buf.full():
            try:
                self._buf.get_nowait()
            except queue.Empty:
                pass
        try:
            self._buf.put_nowait(frame.copy())
        except queue.Full:
            pass

    def trigger(self, event: str, frame: np.ndarray) -> str:
        safe_event = event.replace(" ", "_")
        folder     = self.base_dir / f"{slug()}_{safe_event}"
        folder.mkdir(parents=True, exist_ok=True)
        shot_path  = folder / "screenshot.jpg"
        cv2.imwrite(str(shot_path), frame)
        pre_frames = list(self._buf.queue)
        clip_path  = folder / "clip.avi"
        t = threading.Thread(
            target=self._write_clip,
            args=(clip_path, pre_frames, frame),
            daemon=True,
        )
        t.start()
        self._active_clips.append(t)
        print(f"[EVIDENCE] {event} → {folder}")
        return str(shot_path)

    def _write_clip(self, path: Path, pre_frames: list, trigger_frame: np.ndarray):
        if not pre_frames and trigger_frame is None:
            return
        h, w   = trigger_frame.shape[:2]
        fourcc = cv2.VideoWriter_fourcc(*"XVID")
        writer = cv2.VideoWriter(str(path), fourcc, Config.CLIP_FPS, (w, h))
        for f in pre_frames:
            writer.write(f)
        post_count = int(Config.CLIP_POST_SECS * Config.CLIP_FPS)
        for _ in range(post_count):
            writer.write(trigger_frame)
        writer.release()

    def wait_for_clips(self):
        for t in self._active_clips:
            t.join(timeout=15)


# ═══════════════════════════════════════════════════════════════════════════════════
# PHASE 1 – RISK SCORER
# ═══════════════════════════════════════════════════════════════════════════════════
class RiskScorer:
    LEVELS = [
        (0,   20,  "Safe",      (80,  200,  80)),
        (21,  50,  "Warning",   (0,   165, 255)),
        (51,  100, "High Risk", (0,   80,  255)),
        (101, 9999,"Critical",  (0,   0,   220)),
    ]

    def __init__(self):
        self.score      = 0.0
        self._last_tick = time.time()

    def add(self, event: str):
        self.score = min(self.score + Config.RISK_WEIGHTS.get(event, 10), 200.0)

    def tick(self):
        now  = time.time()
        dt   = now - self._last_tick
        self._last_tick = now
        self.score = max(0.0, self.score - Config.RISK_DECAY_PER_SEC * dt)

    def level(self) -> tuple[str, tuple]:
        for lo, hi, label, color in self.LEVELS:
            if lo <= int(self.score) <= hi:
                return label, color
        return "Critical", (0, 0, 220)

    def hud_text(self) -> tuple[str, tuple]:
        label, color = self.level()
        return f"Risk: {int(self.score):3d}  [{label}]", color


# ═══════════════════════════════════════════════════════════════════════════════════
# PHASE 1 – PDF REPORT GENERATOR
# ═══════════════════════════════════════════════════════════════════════════════════
class ReportGenerator:
    def __init__(self, candidate: str, evidence_dir: Path,
                 logger: ViolationLogger, scorer: RiskScorer, start_time: float):
        self.candidate    = candidate
        self.evidence_dir = evidence_dir
        self.logger       = logger
        self.scorer       = scorer
        self.start_time   = start_time

    def generate(self) -> str | None:
        if not REPORTLAB_AVAILABLE:
            print("[WARN] reportlab unavailable – PDF export skipped.")
            return None
        out_path = self.evidence_dir / self.candidate / f"report_{slug()}.pdf"
        doc      = SimpleDocTemplate(str(out_path), pagesize=A4,
                                     topMargin=2*cm, bottomMargin=2*cm,
                                     leftMargin=2*cm, rightMargin=2*cm)
        styles   = getSampleStyleSheet()
        H1 = ParagraphStyle("H1", parent=styles["Heading1"], fontSize=18, spaceAfter=6)
        H2 = ParagraphStyle("H2", parent=styles["Heading2"], fontSize=13, spaceAfter=4)
        BO = styles["BodyText"]

        duration_secs = time.time() - self.start_time
        mins, secs    = divmod(int(duration_secs), 60)
        risk_label, _ = self.scorer.level()

        def tbl_style(small=False):
            s = TableStyle([
                ("BACKGROUND",     (0, 0), (-1, 0), rl_colors.HexColor("#2c2c2a")),
                ("TEXTCOLOR",      (0, 0), (-1, 0), rl_colors.white),
                ("FONTNAME",       (0, 0), (-1, 0), "Helvetica-Bold"),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1),
                 [rl_colors.HexColor("#f1efe8"), rl_colors.white]),
                ("GRID",           (0, 0), (-1, -1), 0.4, rl_colors.HexColor("#b4b2a9")),
                ("FONTSIZE",       (0, 0), (-1, -1), 9 if small else 10),
                ("TOPPADDING",     (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING",  (0, 0), (-1, -1), 4),
            ])
            return s

        story = [
            Paragraph("AI Exam Proctoring Report", H1),
            Spacer(1, 0.3*cm),
            Paragraph(f"<b>Candidate:</b> {self.candidate}", BO),
            Paragraph(f"<b>Generated:</b> {ts_str()}", BO),
            Paragraph(f"<b>Duration:</b> {mins}m {secs}s", BO),
            Paragraph(f"<b>Final Risk Score:</b> {int(self.scorer.score)}  ({risk_label})", BO),
        ]

        if Config.EXAM_ID:
            story.append(Paragraph(f"<b>Backend Exam ID:</b> {Config.EXAM_ID}", BO))

        story += [Spacer(1, 0.5*cm), Paragraph("Violation Summary", H2)]

        if self.logger.counts:
            data = [["Event", "Severity", "Count"]]
            for event, count in sorted(self.logger.counts.items()):
                data.append([event, ViolationLogger.SEVERITY.get(event, "LOW"), str(count)])
            tbl = Table(data, colWidths=[9*cm, 4*cm, 2.5*cm])
            tbl.setStyle(tbl_style())
            story.append(tbl)
        else:
            story.append(Paragraph("No violations recorded.", BO))

        story += [Spacer(1, 0.5*cm), Paragraph("Violation Timeline", H2)]

        if self.logger.violations:
            data = [["Timestamp", "Event", "Severity", "Evidence"]]
            for v in self.logger.violations:
                ev_short = Path(v.get("Evidence", "")).name or "—"
                data.append([v["Timestamp"], v["Event"], v["Severity"], ev_short])
            tbl2 = Table(data, colWidths=[4.5*cm, 5*cm, 3*cm, 3*cm])
            tbl2.setStyle(tbl_style(small=True))
            story.append(tbl2)
        else:
            story.append(Paragraph("No violations recorded.", BO))

        story += [
            Spacer(1, 0.5*cm),
            Paragraph("Evidence Folder", H2),
            Paragraph(str(self.evidence_dir / self.candidate), BO),
        ]
        doc.build(story)
        print(f"[REPORT] PDF saved -> {out_path}")
        return str(out_path)


# ═══════════════════════════════════════════════════════════════════════════════════
# PHASE 2 – IRIS GAZE TRACKER
# ═══════════════════════════════════════════════════════════════════════════════════
class IrisGazeTracker:
    L_IRIS_C  = 468;  L_EYE_L = 33;  L_EYE_R = 133
    L_EYE_TOP = 159;  L_EYE_BOT = 145
    R_IRIS_C  = 473;  R_EYE_L = 362; R_EYE_R = 263
    R_EYE_TOP = 386;  R_EYE_BOT = 374

    def __init__(self):
        self._h_buf = collections.deque(maxlen=8)
        self._v_buf = collections.deque(maxlen=8)

    def estimate(self, face_landmarks, frame_w: int, frame_h: int
                 ) -> tuple[str, float, float]:
        lm = face_landmarks.landmark

        def px(idx):
            return np.array([lm[idx].x * frame_w, lm[idx].y * frame_h])

        l_iris = px(self.L_IRIS_C)
        l_el   = px(self.L_EYE_L);  l_er = px(self.L_EYE_R)
        l_et   = px(self.L_EYE_TOP); l_eb = px(self.L_EYE_BOT)
        l_w    = max(np.linalg.norm(l_er - l_el), 1.0)
        l_h    = max(np.linalg.norm(l_eb - l_et), 1.0)
        l_hrat = (l_iris[0] - l_el[0]) / l_w
        l_vrat = (l_iris[1] - l_et[1]) / l_h

        r_iris = px(self.R_IRIS_C)
        r_el   = px(self.R_EYE_L);  r_er = px(self.R_EYE_R)
        r_et   = px(self.R_EYE_TOP); r_eb = px(self.R_EYE_BOT)
        r_w    = max(np.linalg.norm(r_er - r_el), 1.0)
        r_h    = max(np.linalg.norm(r_eb - r_et), 1.0)
        r_hrat = (r_iris[0] - r_el[0]) / r_w
        r_vrat = (r_iris[1] - r_et[1]) / r_h

        h_raw = (l_hrat + r_hrat) / 2.0
        v_raw = (l_vrat + r_vrat) / 2.0
        self._h_buf.append(h_raw)
        self._v_buf.append(v_raw)
        h = float(np.mean(self._h_buf))
        v = float(np.mean(self._v_buf))

        h_dev = h - 0.5
        v_dev = v - 0.5
        if abs(v_dev) > Config.IRIS_V_THRESHOLD and abs(v_dev) >= abs(h_dev):
            direction = "Looking Up" if v_dev < 0 else "Looking Down"
        elif abs(h_dev) > Config.IRIS_H_THRESHOLD:
            direction = "Looking Left" if h_dev < 0 else "Looking Right"
        else:
            direction = "Center"
        return direction, h, v

    def draw_iris(self, frame, face_landmarks, w: int, h: int):
        lm = face_landmarks.landmark
        for idx in (self.L_IRIS_C, self.R_IRIS_C):
            cx = int(lm[idx].x * w);  cy = int(lm[idx].y * h)
            cv2.circle(frame, (cx, cy), 3, (0, 255, 0), -1)


# ═══════════════════════════════════════════════════════════════════════════════════
# PHASE 2 – HEAD POSE ESTIMATOR
# ═══════════════════════════════════════════════════════════════════════════════════
class HeadPoseEstimator:
    MODEL_POINTS = np.array([
        (0.0,    0.0,    0.0),
        (0.0,  -330.0, -65.0),
        (-225.0, 170.0,-135.0),
        (225.0,  170.0,-135.0),
        (-150.0,-150.0,-125.0),
        (150.0, -150.0,-125.0),
    ], dtype=np.float64)
    LM_IDS    = [4, 152, 33, 263, 61, 291]
    UPPER_LIP = 13;  LOWER_LIP = 14
    L_EYE     = 33;  R_EYE     = 263

    def __init__(self):
        pass

    def _cam(self, w: int, h: int) -> np.ndarray:
        f = w
        return np.array([[f,0,w/2],[0,f,h/2],[0,0,1]], dtype=np.float64)

    def estimate(self, face_landmarks, frame_w: int, frame_h: int
                 ) -> tuple[float, float, float, float]:
        lm = face_landmarks.landmark
        pts = np.array([(lm[i].x*frame_w, lm[i].y*frame_h) for i in self.LM_IDS],
                       dtype=np.float64)
        ok, rvec, _ = cv2.solvePnP(self.MODEL_POINTS, pts, self._cam(frame_w, frame_h),
                                    np.zeros((4,1)), flags=cv2.SOLVEPNP_ITERATIVE)
        if not ok:
            return 0.0, 0.0, 0.0, 0.0
        R, _ = cv2.Rodrigues(rvec)
        sy = np.sqrt(R[0,0]**2 + R[1,0]**2)
        if sy > 1e-6:
            pitch = np.degrees(np.arctan2( R[2,1], R[2,2]))
            yaw   = np.degrees(np.arctan2(-R[2,0], sy))
            roll  = np.degrees(np.arctan2( R[1,0], R[0,0]))
        else:
            pitch = np.degrees(np.arctan2(-R[1,2], R[1,1]))
            yaw   = np.degrees(np.arctan2(-R[2,0], sy))
            roll  = 0.0
        ul = np.array([lm[self.UPPER_LIP].x*frame_w, lm[self.UPPER_LIP].y*frame_h])
        ll = np.array([lm[self.LOWER_LIP].x*frame_w, lm[self.LOWER_LIP].y*frame_h])
        le = np.array([lm[self.L_EYE].x*frame_w, lm[self.L_EYE].y*frame_h])
        re = np.array([lm[self.R_EYE].x*frame_w, lm[self.R_EYE].y*frame_h])
        iod = max(np.linalg.norm(re - le), 1.0)
        return float(yaw), float(pitch), float(roll), float(np.linalg.norm(ll-ul)/iod)

    def draw_axes(self, frame, face_landmarks, fw: int, fh: int,
                  yaw: float, pitch: float, roll: float):
        lm  = face_landmarks.landmark
        tip = (int(lm[4].x*fw), int(lm[4].y*fh))
        L   = 60
        cv2.arrowedLine(frame, tip, (int(tip[0]+L*np.sin(np.radians(yaw))),   tip[1]),   (0,255,0), 2)
        cv2.arrowedLine(frame, tip, (tip[0], int(tip[1]+L*np.sin(np.radians(pitch)))), (255,0,0), 2)


# ═══════════════════════════════════════════════════════════════════════════════════
# PHASE 2 – AUDIO MONITOR
# ═══════════════════════════════════════════════════════════════════════════════════
class AudioMonitor:
    def __init__(self):
        self.speech_active  = False
        self.speech_seconds = 0.0
        self.enabled        = False
        self._stop_evt      = threading.Event()
        self._lock          = threading.Lock()
        self._thread        = None

        if not AUDIO_AVAILABLE or not Config.AUDIO_ENABLED:
            return
        try:
            self._vad    = webrtcvad.Vad(Config.AUDIO_VAD_MODE)
            self.enabled = True
            self._thread = threading.Thread(target=self._run, daemon=True)
            self._thread.start()
            print("[AUDIO] Audio monitor started.")
        except Exception as e:
            print(f"[AUDIO] Init failed: {e}")

    def _run(self):
        pa = stream = None
        try:
            pa = pyaudio.PyAudio()
            try:
                pa.get_default_input_device_info()
            except IOError:
                print("[AUDIO] No input device – audio disabled.")
                return
            fb  = int(Config.AUDIO_RATE * Config.AUDIO_FRAME_MS / 1000) * 2
            stream = pa.open(rate=Config.AUDIO_RATE, channels=Config.AUDIO_CHANNELS,
                             format=pyaudio.paInt16, input=True,
                             frames_per_buffer=fb // 2)
            wf   = int(1000 / Config.AUDIO_FRAME_MS)
            win  = collections.deque([False]*wf, maxlen=wf)
            t0   = None
            while not self._stop_evt.is_set():
                try:
                    chunk = stream.read(fb // 2, exception_on_overflow=False)
                except Exception:
                    time.sleep(0.05);  continue
                if len(chunk) < fb:
                    continue
                try:
                    sp = self._vad.is_speech(chunk[:fb], Config.AUDIO_RATE)
                except Exception:
                    sp = False
                win.append(sp)
                speaking = sum(win)/len(win) > 0.5
                with self._lock:
                    if speaking:
                        if t0 is None:
                            t0 = time.time()
                        self.speech_active  = True
                        self.speech_seconds = time.time() - t0
                    else:
                        t0 = None
                        self.speech_active  = False
                        self.speech_seconds = 0.0
        except Exception as e:
            print(f"[AUDIO] Error: {e}")
        finally:
            try:
                stream and stream.stop_stream() or stream and stream.close()
            except Exception:
                pass
            try:
                pa and pa.terminate()
            except Exception:
                pass

    def get_state(self) -> tuple[bool, float]:
        with self._lock:
            return self.speech_active, self.speech_seconds

    def stop(self):
        self._stop_evt.set()
        if self._thread:
            self._thread.join(timeout=3)


# ═══════════════════════════════════════════════════════════════════════════════════
# PHASE 3 – WEB REPORTER
# Runs an asyncio event loop in a dedicated background thread.
# The main CV loop calls .push_violation() and .push_risk() which are thread-safe
# (they put items onto a queue that the asyncio loop drains).
# ═══════════════════════════════════════════════════════════════════════════════════
class WebReporter:
    """
    Maintains a persistent WebSocket connection to /ws/detector/{exam_id}.
    On connection loss, retries every WS_RECONNECT_SECS.
    If the WebSocket send fails, falls back to HTTP POST /api/violations.

    Thread-safety: all public methods are safe to call from the main thread.
    The asyncio loop runs in _thread and owns the WebSocket object exclusively.
    """

    def __init__(self, api_url: str, exam_id: int):
        self.api_url  = api_url.rstrip("/")
        self.exam_id  = exam_id
        self.enabled  = False
        self._q: asyncio.Queue | None = None   # set inside the thread
        self._loop: asyncio.AbstractEventLoop | None = None
        self._thread: threading.Thread | None = None
        self._connected = False
        self._stop_evt  = threading.Event()

        if not WEBSOCKETS_AVAILABLE:
            print("[WEB] websockets not installed – web reporting disabled.")
            return
        if not exam_id:
            print("[WEB] No --exam-id supplied – web reporting disabled.")
            return

        self.enabled = True
        self._thread = threading.Thread(target=self._start_loop, daemon=True)
        self._thread.start()
        print(f"[WEB] Web reporter started → {self.api_url}  exam_id={exam_id}")

    # ── public API (called from main thread) ─────────────────────────────────
    def push_violation(self, event: str, severity: str, risk_delta: float,
                       occurred_at: str = "", evidence_path: str = ""):
        if not self.enabled or self._loop is None:
            return
        msg = {
            "type":          "violation",
            "event":         event,
            "severity":      severity,
            "risk_delta":    risk_delta,
            "occurred_at":   occurred_at or ts_str(),
            "evidence_path": evidence_path,
        }
        self._loop.call_soon_threadsafe(self._enqueue, msg)

    def push_risk(self, score: float):
        if not self.enabled or self._loop is None:
            return
        msg = {"type": "risk_update", "score": score}
        self._loop.call_soon_threadsafe(self._enqueue, msg)

    def stop(self):
        self._stop_evt.set()
        if self._thread:
            self._thread.join(timeout=5)

    # ── internals (run inside the asyncio thread) ─────────────────────────────
    def _enqueue(self, msg: dict):
        """Called from the asyncio loop via call_soon_threadsafe."""
        if self._q is not None:
            try:
                self._q.put_nowait(msg)
            except asyncio.QueueFull:
                pass   # drop oldest if queue is full

    def _start_loop(self):
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        self._loop = loop
        self._q    = asyncio.Queue(maxsize=200)
        try:
            loop.run_until_complete(self._run())
        finally:
            loop.close()

    async def _run(self):
        ws_url = (self.api_url
                  .replace("http://", "ws://")
                  .replace("https://", "wss://")
                  + f"/ws/detector/{self.exam_id}")

        while not self._stop_evt.is_set():
            try:
                async with websockets.connect(ws_url, ping_interval=20,
                                              ping_timeout=10) as ws:
                    self._connected = True
                    print(f"[WEB] WebSocket connected to {ws_url}")
                    while not self._stop_evt.is_set():
                        try:
                            msg = await asyncio.wait_for(self._q.get(), timeout=1.0)
                        except asyncio.TimeoutError:
                            continue
                        try:
                            await ws.send(json.dumps(msg))
                        except Exception as send_err:
                            print(f"[WEB] Send failed: {send_err} – falling back to HTTP")
                            await self._http_fallback(msg)
                            break   # reconnect WS
            except Exception as conn_err:
                self._connected = False
                print(f"[WEB] WS connection error: {conn_err} "
                      f"– retrying in {Config.WS_RECONNECT_SECS}s")
                await asyncio.sleep(Config.WS_RECONNECT_SECS)

    async def _http_fallback(self, msg: dict):
        """POST violation to REST endpoint when WS is unavailable."""
        if not HTTPX_AVAILABLE or msg.get("type") != "violation":
            return
        url = f"{self.api_url}/api/violations"
        payload = {
            "exam_id":       self.exam_id,
            "event":         msg.get("event", ""),
            "severity":      msg.get("severity", "LOW"),
            "risk_delta":    msg.get("risk_delta", 0),
            "occurred_at":   msg.get("occurred_at", ""),
            "evidence_path": msg.get("evidence_path", ""),
        }
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                await client.post(url, json=payload)
        except Exception as e:
            print(f"[WEB] HTTP fallback failed: {e}")

    @property
    def connected(self) -> bool:
        return self._connected


# ═══════════════════════════════════════════════════════════════════════════════════
# MODEL LOADER
# ═══════════════════════════════════════════════════════════════════════════════════
def load_models():
    print("Loading models…")
    face_mesh = mp.solutions.face_mesh.FaceMesh(
        max_num_faces=5,
        refine_landmarks=True,        # required for iris indices 468+
        min_detection_confidence=0.5,
        min_tracking_confidence=0.5,
    )
    yolo_model = YOLO("yolov8n.pt")
    print("Models ready.\n")
    return face_mesh, yolo_model


# ═══════════════════════════════════════════════════════════════════════════════════
# MAIN
# ═══════════════════════════════════════════════════════════════════════════════════
def main():
    # ── CLI parsing ────────────────────────────────────────────────────────────
    args = sys.argv[1:]

    if "--register-face" in args:
        idx  = args.index("--register-face")
        name = args[idx+1] if idx+1 < len(args) else "candidate"
        register_face(name)
        return

    candidate = "unknown"
    if "--candidate" in args:
        idx       = args.index("--candidate")
        candidate = args[idx+1] if idx+1 < len(args) else "unknown"

    if "--api-url" in args:
        idx            = args.index("--api-url")
        Config.API_URL = args[idx+1] if idx+1 < len(args) else Config.API_URL

    if "--exam-id" in args:
        idx            = args.index("--exam-id")
        try:
            Config.EXAM_ID = int(args[idx+1]) if idx+1 < len(args) else None
        except ValueError:
            Config.EXAM_ID = None

    Config.CANDIDATE_NAME = candidate

    # ── Directory setup ─────────────────────────────────────────────────────────
    ev_base = Config.EVIDENCE_DIR
    ev_base.mkdir(parents=True, exist_ok=True)
    (ev_base / candidate).mkdir(parents=True, exist_ok=True)

    # ── Subsystem initialisation ────────────────────────────────────────────────
    logger        = ViolationLogger(candidate, ev_base)
    hud           = HUD()
    evidence      = EvidenceCollector(candidate, ev_base)
    risk          = RiskScorer()
    auth          = FaceAuthenticator(candidate)
    gaze_tracker  = IrisGazeTracker()
    head_pose     = HeadPoseEstimator()
    audio_monitor = AudioMonitor()

    # Phase 3: web reporter (no-op if --no-web or missing exam-id)
    web = WebReporter(Config.API_URL, Config.EXAM_ID) \
          if Config.WEB_ENABLED and Config.EXAM_ID else None

    def stream_frame(frame_bgr, exam_id, api_url):
        """Send compressed JPEG frame to backend in background thread."""
        try:
            import base64
            _, buf = cv2.imencode(".jpg", frame_bgr, [cv2.IMWRITE_JPEG_QUALITY, 40])
            b64 = base64.b64encode(buf).decode()
            requests.post(
                f"{api_url}/api/internal/frame",
                json={"exam_id": exam_id, "candidate_id": 0, "frame_b64": b64},
                timeout=1,
            )
        except Exception:
            pass  # never crash the monitor for a failed frame

    face_mesh, yolo_model = load_models()
    session_start = time.time()
    reporter = ReportGenerator(candidate, ev_base, logger, risk, session_start)

    # ── Graceful shutdown ───────────────────────────────────────────────────────
    _done = [False]

    def shutdown(signum=None, _frame=None):
        if _done[0]:
            return
        _done[0] = True
        print("\nShutting down…")
        audio_monitor.stop()
        if web:
            web.stop()
        logger.save()
        logger.summary()
        evidence.wait_for_clips()
        pdf_path = reporter.generate()
        # Phase 3: update backend exam record with final PDF path
        if web and web.enabled and Config.EXAM_ID and HTTPX_AVAILABLE and pdf_path:
            try:
                import httpx as _hx
                _hx.post(
                    f"{Config.API_URL}/api/exams/{Config.EXAM_ID}/end",
                    timeout=5,
                )
            except Exception:
                pass
        sys.exit(0)

    atexit.register(shutdown)
    signal.signal(signal.SIGTERM, shutdown)
    signal.signal(signal.SIGINT,  shutdown)

    # ── State flags ─────────────────────────────────────────────────────────────
    phone_timer      = Timer()
    no_face_timer    = Timer()
    multi_face_timer = Timer()
    look_away_timer  = Timer()
    head_pose_timer  = Timer()
    talking_timer    = Timer()

    phone_last_seen  = None
    phone_violation  = False
    last_auth_time   = 0.0
    last_risk_push   = 0.0
    auth_status      = "Checking…" if auth.enabled else "Auth disabled"
    auth_color       = (200, 200, 200)

    camera = cv2.VideoCapture(0)
    if not camera.isOpened():
        print("[ERROR] Could not open webcam (device 0).")
        sys.exit(1)

    frame_count     = 0
    last_yolo_boxes = []

    print(f"\n{'='*56}")
    print(f"  Exam Monitor v5  |  Candidate: {candidate}")
    mode_parts = ["Phase 1+2"]
    if web and web.enabled:
        mode_parts.append(f"Phase 3 → {Config.API_URL} exam={Config.EXAM_ID}")
    print(f"  Mode: {' + '.join(mode_parts)}")
    if audio_monitor.enabled:
        print("  Audio monitoring: ON")
    print("  ESC = end  |  R = export PDF now")
    print(f"{'='*56}\n")

    # ── Signal backend that monitor is ready (camera open, models loaded) ────
    if Config.EXAM_ID and Config.WEB_ENABLED:
        try:
            requests.post(
                f"{Config.API_URL}/api/monitor/ready/{Config.EXAM_ID}",
                timeout=3,
            )
            print(f"[MONITOR] Signalled backend: ready for exam {Config.EXAM_ID}")
        except Exception as e:
            print(f"[MONITOR] Could not signal ready: {e}")

    # ── Unified fire() helper ───────────────────────────────────────────────────
    def fire(event: str):
        """Persist violation locally (Phase 1) and push to backend (Phase 3)."""
        if not logger.ready(event):
            return
        shot     = evidence.trigger(event, frame)
        severity = ViolationLogger.SEVERITY.get(event, "LOW")
        delta    = Config.RISK_WEIGHTS.get(event, 10)
        logger.log(event, evidence_path=shot)
        risk.add(event)
        # Phase 3 – push to backend
        if web and web.enabled:
            web.push_violation(
                event         = event,
                severity      = severity,
                risk_delta    = delta,
                occurred_at   = ts_str(),
                evidence_path = shot,
            )

    # ══════════════════════════════════════════════════════════════════════════
    # MAIN LOOP
    # ══════════════════════════════════════════════════════════════════════════
    while True:
        ret, frame = camera.read()
        if not ret:
            print("[WARN] Camera read failed — exiting.")
            break

        frame     = cv2.flip(frame, 1)
        rgb_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)

        # Stream frame to teacher dashboard every 30 frames (~1/sec at 30fps)
        if Config.EXAM_ID and web and frame_count % 30 == 0:
            threading.Thread(
                target=stream_frame,
                args=(frame.copy(), Config.EXAM_ID, Config.API_URL),
                daemon=True,
            ).start()
        h_fr, w_fr = frame.shape[:2]
        hud.clear()
        risk.tick()
        current    = time.time()
        frame_count += 1

        evidence.push_frame(frame)

        # Phase 3: push live risk score to backend periodically
        if web and web.enabled and current - last_risk_push >= Config.RISK_PUSH_INTERVAL:
            last_risk_push = current
            web.push_risk(risk.score)

        # ── YOLO: phone + extended objects ──────────────────────────────────
        if frame_count % Config.YOLO_EVERY_N_FRAMES == 0:
            yolo_res = yolo_model(frame, verbose=False, conf=Config.OBJ_CONFIDENCE)[0]
            last_yolo_boxes = []
            for box in yolo_res.boxes:
                cls_id     = int(box.cls[0])
                label      = yolo_model.names[cls_id]
                confidence = float(box.conf[0])
                if label in Config.FORBIDDEN_OBJECTS and confidence > Config.OBJ_CONFIDENCE:
                    last_yolo_boxes.append((box.xyxy[0], confidence, label))

        phone_detected = False
        for xyxy, confidence, label in last_yolo_boxes:
            x1, y1, x2, y2 = map(int, xyxy)
            if label == "cell phone":
                phone_detected  = True
                phone_last_seen = current
                box_color       = (0, 165, 255)
                tag_label       = f"Phone {confidence:.0%}"
            else:
                friendly  = Config.FORBIDDEN_OBJECTS.get(label, label)
                box_color = (0, 80, 255)
                tag_label = f"{friendly} {confidence:.0%}"
                fire("Unauthorized Object")
                hud.add(f"OBJECT: {friendly}!", (0, 0, 230))
            cv2.rectangle(frame, (x1, y1), (x2, y2), box_color, 2)
            cv2.putText(frame, tag_label, (x1, y1-8), Config.FONT, 0.6, box_color, 2)

        if phone_detected:
            phone_timer.start_if_idle()
            elapsed = phone_timer.elapsed()
            hud.add(f"Phone detected  {elapsed:.1f}s", (0, 165, 255))
            if elapsed >= Config.PHONE_TRIGGER_SECS:
                phone_violation = True
        else:
            if phone_last_seen and current - phone_last_seen > Config.PHONE_GRACE_SECS:
                phone_timer.reset()
                phone_violation = False

        if phone_violation:
            fire("Phone Violation")
            hud.add("PHONE VIOLATION!", (0, 0, 230))

        # ── Face / gaze / pose / talking ─────────────────────────────────────
        results = face_mesh.process(rgb_frame)

        if results.multi_face_landmarks:
            no_face_timer.reset()
            face_count = len(results.multi_face_landmarks)
            hud.add(f"Faces: {face_count}", (80, 200, 80))

            if face_count > 1:
                multi_face_timer.start_if_idle()
                elapsed = multi_face_timer.elapsed()
                hud.add(f"Multi-face  {elapsed:.1f}s", (0, 100, 230))
                if elapsed >= Config.MULTI_FACE_TRIGGER_SECS:
                    fire("Multiple Faces")
                    hud.add("MULTIPLE FACES VIOLATION!", (0, 0, 230))
            else:
                multi_face_timer.reset()

            primary_face = results.multi_face_landmarks[0]

            # ── Iris gaze (Phase 2) ─────────────────────────────────────────
            look_direction, h_ratio, v_ratio = gaze_tracker.estimate(
                primary_face, w_fr, h_fr)
            dir_color = (60, 60, 255) if look_direction != "Center" else (80, 200, 80)
            fh_lm = primary_face.landmark[10]
            cv2.putText(frame, look_direction,
                        (int(fh_lm.x*w_fr)-60, int(fh_lm.y*h_fr)-20),
                        Config.FONT, 0.65, dir_color, 2)

            if Config.SHOW_DEBUG:
                gaze_tracker.draw_iris(frame, primary_face, w_fr, h_fr)
                for idx in [33, 263, 4, 10, 152]:
                    lpt = primary_face.landmark[idx]
                    cv2.circle(frame, (int(lpt.x*w_fr), int(lpt.y*h_fr)), 4, (0,255,255), -1)

            if look_direction != "Center":
                look_away_timer.start_if_idle()
                elapsed = look_away_timer.elapsed()
                hud.add(f"{look_direction}  {elapsed:.1f}s", (255, 180, 0))
                if elapsed >= Config.LOOK_AWAY_TRIGGER_SECS:
                    fire("Looking Away")
                    hud.add("LOOKING AWAY VIOLATION!", (0, 0, 230))
            else:
                look_away_timer.reset()

            # ── Head pose (Phase 2) ─────────────────────────────────────────
            yaw, pitch, roll, mouth_ratio = head_pose.estimate(primary_face, w_fr, h_fr)
            pose_bad = abs(yaw) > Config.HEAD_YAW_THRESHOLD or \
                       abs(pitch) > Config.HEAD_PITCH_THRESHOLD

            if pose_bad:
                head_pose_timer.start_if_idle()
                hp_el = head_pose_timer.elapsed()
                hud.add(f"Head: Y={yaw:+.0f} P={pitch:+.0f}  {hp_el:.1f}s", (255, 140, 0))
                if hp_el >= Config.HEAD_POSE_TRIGGER_SECS:
                    fire("Suspicious Head Pose")
                    hud.add("SUSPICIOUS HEAD POSE!", (0, 0, 230))
            else:
                head_pose_timer.reset()
                hud.add(f"Pose: Y={yaw:+.0f} P={pitch:+.0f} R={roll:+.0f}", (160, 160, 160))

            if Config.SHOW_DEBUG:
                head_pose.draw_axes(frame, primary_face, w_fr, h_fr, yaw, pitch, roll)

            # ── Mouth / talking proxy (Phase 2) ────────────────────────────
            if mouth_ratio > Config.MOUTH_OPEN_RATIO:
                talking_timer.start_if_idle()
                t_el = talking_timer.elapsed()
                hud.add(f"Mouth open  {t_el:.1f}s  ({mouth_ratio:.2f})", (255, 200, 0))
                if t_el >= Config.TALKING_TRIGGER_SECS:
                    fire("Talking")
                    hud.add("TALKING VIOLATION!", (0, 0, 230))
            else:
                talking_timer.reset()

            # ── Face auth (Phase 1) ─────────────────────────────────────────
            if auth.enabled and current - last_auth_time >= Config.FACE_CHECK_INTERVAL:
                last_auth_time = current
                ok, msg = auth.verify(rgb_frame)
                if ok:
                    auth_status = f"ID: {msg}";  auth_color = (80, 200, 80)
                else:
                    auth_status = msg;            auth_color = (0, 0, 230)
                    fire("Impersonation")
            hud.add(auth_status, auth_color)

        else:
            multi_face_timer.reset();  look_away_timer.reset()
            head_pose_timer.reset();   talking_timer.reset()
            no_face_timer.start_if_idle()
            elapsed = no_face_timer.elapsed()
            hud.add(f"No face  {elapsed:.1f}s", (0, 80, 230))
            if elapsed >= Config.NO_FACE_TRIGGER_SECS:
                fire("Face Not Detected")
                hud.add("FACE MISSING VIOLATION!", (0, 0, 230))

        # ── Audio (Phase 2) ────────────────────────────────────────────────
        if audio_monitor.enabled:
            speech_on, speech_secs = audio_monitor.get_state()
            if speech_on:
                hud.add(f"Speech: {speech_secs:.1f}s", (255, 200, 0))
                if speech_secs >= Config.AUDIO_SPEECH_TRIGGER_SECS:
                    fire("Talking")
                    hud.add("TALKING VIOLATION (audio)!", (0, 0, 230))
            else:
                hud.add("Audio: quiet", (120, 200, 120))

        # ── Risk HUD ──────────────────────────────────────────────────────
        risk_text, risk_color = risk.hud_text()
        hud.add(risk_text, risk_color)

        # ── Phase 3: web status indicator ─────────────────────────────────
        if web and web.enabled:
            ws_color = (80, 200, 80) if web.connected else (0, 80, 255)
            ws_label = "WEB: live" if web.connected else "WEB: reconnecting…"
            hud.add(ws_label, ws_color)

        # ── Violation counter strip ────────────────────────────────────────
        if logger.counts:
            hud.add("- - - - - - - - - -", (70, 70, 70))
            for event, count in sorted(logger.counts.items()):
                short = (event.replace(" Violation", "")
                              .replace("Looking ", "Away-")
                              .replace("Suspicious ", ""))
                hud.add(f"{short}: {count}", (200, 200, 200))

        # ── Render ─────────────────────────────────────────────────────────
        cv2.putText(frame, candidate, (w_fr-160, 28), Config.FONT, 0.65, (180, 180, 180), 2)
        hud.draw(frame)
        cv2.imshow("AI Exam Monitor v5  [ESC=quit | R=PDF]", frame)

        key = cv2.waitKey(1) & 0xFF
        if key == 27:
            break
        if key in (ord("r"), ord("R")):
            print("[INFO] Exporting PDF on demand…")
            reporter.generate()

    camera.release()
    cv2.destroyAllWindows()
    shutdown()


if __name__ == "__main__":
    main()
