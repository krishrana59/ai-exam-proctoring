"""
backend/main.py  –  AI Exam Proctoring Platform  –  Phase 3 Backend
=====================================================================
FastAPI application with:
  • JWT auth (admin / teacher / candidate roles)
  • Full CRUD for candidates, exams, violations
  • WebSocket /ws/admin       – live feed to browser dashboard
  • WebSocket /ws/detector/{exam_id} – receives events from v5 detector
  • REST fallback /api/violations    – HTTP POST when WS unavailable
  • Evidence file serving
  • PDF report download
  • Dashboard stats endpoint
  # CHANGE 1 – Added candidate portal endpoints:
  #   GET  /api/candidate/me
  #   GET  /api/candidate/exams
  #   POST /api/candidate/exams/{id}/start
  #   POST /api/candidate/exams/{id}/finish

Default DB: SQLite (zero config).
Switch to PostgreSQL: set DATABASE_URL=postgresql+asyncpg://user:pw@host/db

Run:
  pip install fastapi uvicorn sqlalchemy[asyncio] aiosqlite passlib[bcrypt] pyjwt
  uvicorn backend.main:app --reload --host 0.0.0.0 --port 8000

Default credentials: admin / admin123  (printed on first startup)
"""

from __future__ import annotations

import asyncio
import subprocess
import json
import os
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import jwt
from fastapi import (
    File,
    Depends, FastAPI, HTTPException, Query, WebSocket,
    WebSocketDisconnect, status,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from fastapi.security import OAuth2PasswordBearer, OAuth2PasswordRequestForm
from passlib.context import CryptContext
from pydantic import BaseModel
from sqlalchemy import (
    Boolean, Column, DateTime, Float, ForeignKey,
    Integer, String, Text, select, update, text, delete,  # CHANGE 9 / GUIDE 5b – added delete
)
from sqlalchemy.ext.asyncio import (
    AsyncSession, async_sessionmaker, create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase, relationship

# PDF generation
import io
try:
    from reportlab.lib.pagesizes import A4
    from reportlab.lib import colors
    from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer
    from reportlab.lib.styles import getSampleStyleSheet
    REPORTLAB_AVAILABLE = True
except ImportError:
    REPORTLAB_AVAILABLE = False
    print("[WARN] reportlab not installed – PDF export disabled (pip install reportlab)")

# ─── Settings (override via environment variables) ───────────────────────────────
DATABASE_URL = os.getenv("DATABASE_URL",  "sqlite+aiosqlite:///./examdb.sqlite")
SECRET_KEY   = os.getenv("SECRET_KEY",   "CHANGE-ME-USE-32-RANDOM-BYTES-IN-PROD")
ALGORITHM    = "HS256"
TOKEN_MINS   = int(os.getenv("TOKEN_EXPIRE_MINS", "1440"))   # 24 h
EVIDENCE_DIR = Path(os.getenv("EVIDENCE_DIR", "./evidence"))
CORS_ORIGINS = [
    "http://localhost:5173",
    "http://localhost:5174",
    "http://localhost:5175",
    "http://localhost:3000",
]
# ─── SQLAlchemy async engine ──────────────────────────────────────────────────────
engine       = create_async_engine(DATABASE_URL, echo=False)
SessionLocal = async_sessionmaker(engine, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


# ═══════════════════════════════════════════════════════════════════════════════════
# ORM MODELS
# ═══════════════════════════════════════════════════════════════════════════════════
class User(Base):
    __tablename__ = "users"
    id         = Column(Integer, primary_key=True, index=True)
    username   = Column(String(80),  unique=True, nullable=False, index=True)
    email      = Column(String(200), unique=True, nullable=False)
    hashed_pw  = Column(String(200), nullable=False)
    role       = Column(String(20),  default="teacher")  # admin|teacher|candidate
    created_at = Column(DateTime,    default=datetime.utcnow)
    is_active  = Column(Boolean,     default=True)


class Candidate(Base):
    __tablename__ = "candidates"
    id         = Column(Integer, primary_key=True, index=True)
    name       = Column(String(120), nullable=False)
    email      = Column(String(200), unique=True, nullable=False, index=True)
    face_image = Column(String(300), default="")
    notes      = Column(Text,        default="")
    created_at = Column(DateTime,    default=datetime.utcnow)
    exams      = relationship("Exam", back_populates="candidate",
                              cascade="all, delete-orphan")


class Exam(Base):
    __tablename__ = "exams"
    id           = Column(Integer, primary_key=True, index=True)
    title        = Column(String(200), nullable=False)
    candidate_id = Column(Integer, ForeignKey("candidates.id"), nullable=False)
    # CHANGE 10 – Phase 2/3 new fields: subject, assigned teacher, duration
    subject          = Column(String(100), default="")
    teacher_id       = Column(Integer, ForeignKey("users.id"), nullable=True)
    duration_minutes = Column(Integer, default=60)
    started_at   = Column(DateTime)
    ended_at     = Column(DateTime)
    risk_score   = Column(Float,   default=0.0)
    risk_level   = Column(String(20), default="Safe")
    pdf_path     = Column(String(300), default="")
    notes        = Column(Text, default="")
    candidate    = relationship("Candidate", back_populates="exams")
    violations   = relationship("Violation", back_populates="exam",
                                order_by="Violation.occurred_at",
                                cascade="all, delete-orphan")


class Violation(Base):
    __tablename__ = "violations"
    id            = Column(Integer, primary_key=True, index=True)
    exam_id       = Column(Integer, ForeignKey("exams.id"), nullable=False, index=True)
    event         = Column(String(80),  nullable=False)
    severity      = Column(String(20),  nullable=False)
    risk_delta    = Column(Float,       default=0.0)
    occurred_at   = Column(DateTime,    default=datetime.utcnow, index=True)
    evidence_path = Column(String(300), default="")
    exam          = relationship("Exam", back_populates="violations")


# GUIDE 5a – MCQ Question model (teacher adds questions to an exam)
class Question(Base):
    __tablename__ = "questions"
    id        = Column(Integer, primary_key=True, index=True)
    exam_id   = Column(Integer, ForeignKey("exams.id"), nullable=False, index=True)
    text      = Column(Text,    nullable=False)
    option_a  = Column(String(300), default="")
    option_b  = Column(String(300), default="")
    option_c  = Column(String(300), default="")
    option_d  = Column(String(300), default="")
    correct   = Column(String(1),   default="a")  # a / b / c / d
    marks     = Column(Integer,     default=1)
    order_num = Column(Integer,     default=0)


# GUIDE 5a – Candidate answer model
class Answer(Base):
    __tablename__ = "answers"
    id           = Column(Integer, primary_key=True, index=True)
    exam_id      = Column(Integer, ForeignKey("exams.id"),       nullable=False, index=True)
    question_id  = Column(Integer, ForeignKey("questions.id"),   nullable=False)
    candidate_id = Column(Integer, ForeignKey("candidates.id"),  nullable=False)
    chosen       = Column(String(1), default="")  # a / b / c / d
    is_correct   = Column(Boolean,   default=False)
    submitted_at = Column(DateTime,  default=datetime.utcnow)


# GUIDE 11a – Enrollment table for multi-student exams
class ExamEnrollment(Base):
    __tablename__ = "exam_enrollments"
    id           = Column(Integer, primary_key=True, index=True)
    exam_id      = Column(Integer, ForeignKey("exams.id"),       nullable=False, index=True)
    candidate_id = Column(Integer, ForeignKey("candidates.id"),  nullable=False)
    started_at   = Column(DateTime, nullable=True)
    ended_at     = Column(DateTime, nullable=True)
    risk_score   = Column(Float,    default=0.0)
    risk_level   = Column(String(20), default="Safe")
    score        = Column(Float,    default=0.0)
    result       = Column(String(10), default="PENDING")  # PASS / FAIL / PENDING


# ═══════════════════════════════════════════════════════════════════════════════════
# AUTH HELPERS
# ═══════════════════════════════════════════════════════════════════════════════════
pwd_ctx = CryptContext(schemes=["bcrypt"], deprecated="auto")
oauth2  = OAuth2PasswordBearer(tokenUrl="/api/auth/login")


def hash_pw(pw: str) -> str:
    return pwd_ctx.hash(pw)


def verify_pw(plain: str, hashed: str) -> bool:
    return pwd_ctx.verify(plain, hashed)


def make_token(data: dict) -> str:
    payload = {**data, "exp": datetime.utcnow() + timedelta(minutes=TOKEN_MINS)}
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


async def get_db():
    async with SessionLocal() as db:
        yield db


async def current_user(
    token: str = Depends(oauth2),
    db: AsyncSession = Depends(get_db),
) -> User:
    
    exc = HTTPException(status_code=401, detail="Invalid credentials",
                        headers={"WWW-Authenticate": "Bearer"})
    try:
        payload  = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        username = payload.get("sub")
        print("TOKEN USERNAME =", username)
        
    except jwt.PyJWTError:
        raise exc
    result = await db.execute(select(User).where(User.username == username,
                                                  User.is_active == True))  # noqa
    user = result.scalar_one_or_none()
    print("DB USER =", user)
    if not user:
        raise exc
    return user


def require(*roles: str):
    async def _dep(user: User = Depends(current_user)):
        if user.role not in roles:
            raise HTTPException(403, "Insufficient permissions")
        return user
    return _dep


def _risk_level(score: float) -> str:
    if score <= 20:  return "Safe"
    if score <= 50:  return "Warning"
    if score <= 100: return "High Risk"
    return "Critical"


# ═══════════════════════════════════════════════════════════════════════════════════
# PYDANTIC SCHEMAS
# ═══════════════════════════════════════════════════════════════════════════════════
class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    role: str
    username: str


class UserCreate(BaseModel):
    username: str
    email:    str
    password: str
    role:     str = "teacher"


class UserOut(BaseModel):
    id: int;  username: str;  email: str;  role: str
    class Config: from_attributes = True


class CandidateCreate(BaseModel):
    name:  str
    email: str
    notes: str = ""


class CandidateOut(BaseModel):
    id: int;  name: str;  email: str;  face_image: str;  notes: str;  created_at: datetime
    class Config: from_attributes = True


class ExamCreate(BaseModel):
    title:            str
    candidate_id:     int
    # CHANGE 11 – Phase 2 fields
    subject:          str = ""
    teacher_id:       int | None = None
    duration_minutes: int = 60
    notes:            str = ""


class ExamOut(BaseModel):
    id: int;  title: str;  candidate_id: int
    # CHANGE 12 – New fields exposed in output
    subject: str = "";  teacher_id: int | None = None;  duration_minutes: int = 60
    started_at: datetime | None;  ended_at: datetime | None
    risk_score: float;  risk_level: str;  pdf_path: str;  notes: str
    class Config: from_attributes = True


class ViolationCreate(BaseModel):
    exam_id:       int
    event:         str
    severity:      str
    risk_delta:    float = 0.0
    occurred_at:   str   = ""
    evidence_path: str   = ""


class ViolationOut(BaseModel):
    id: int;  exam_id: int;  event: str;  severity: str
    risk_delta: float;  occurred_at: datetime;  evidence_path: str
    class Config: from_attributes = True


# CHANGE 2 – Candidate portal response schema
class CandidateExamOut(BaseModel):
    """Exam view for the candidate portal – no risk details shown to candidate."""
    id: int
    title: str
    candidate_id: int
    subject: str = ""
    teacher_id: int | None = None
    duration_minutes: int = 60
    started_at: datetime | None
    ended_at: datetime | None
    notes: str = ""
    result: str = "PENDING"   # PASS / FAIL / PENDING — from ExamEnrollment
    class Config: from_attributes = True


# CHANGE 3 – Candidate profile schema returned by /api/candidate/me
class CandidateProfileOut(BaseModel):
    id: int
    name: str
    email: str
    notes: str
    created_at: datetime
    class Config: from_attributes = True


# ═══════════════════════════════════════════════════════════════════════════════════
# WEBSOCKET CONNECTION MANAGER
# ═══════════════════════════════════════════════════════════════════════════════════
class WSManager:
    """
    admin_clients  : browser dashboard sessions  (/ws/admin)
    detector_socks : one detector per exam       (/ws/detector/{exam_id})
    """

    def __init__(self):
        self.admin_clients:   dict[str, WebSocket] = {}
        self.detector_socks:  dict[int, WebSocket] = {}

    async def connect_admin(self, ws: WebSocket) -> str:
        await ws.accept()
        cid = str(uuid.uuid4())
        self.admin_clients[cid] = ws
        return cid

    def disconnect_admin(self, cid: str):
        self.admin_clients.pop(cid, None)

    async def connect_detector(self, ws: WebSocket, exam_id: int):
        await ws.accept()
        self.detector_socks[exam_id] = ws

    def disconnect_detector(self, exam_id: int):
        self.detector_socks.pop(exam_id, None)

    async def broadcast(self, msg: dict):
        dead = []
        payload = json.dumps(msg, default=str)
        for cid, ws in self.admin_clients.items():
            try:
                await ws.send_text(payload)
            except Exception:
                dead.append(cid)
        for cid in dead:
            self.disconnect_admin(cid)

    async def send_to_admin(self, cid: str, msg: dict):
        ws = self.admin_clients.get(cid)
        if ws:
            try:
                await ws.send_text(json.dumps(msg, default=str))
            except Exception:
                self.disconnect_admin(cid)


mgr = WSManager()

# GUIDE 1a – Track running AI monitor processes so we can kill them on exam end
running_monitors: dict[int, subprocess.Popen] = {}
monitor_ready:    dict[int, bool]              = {}   # exam_id → True when monitor camera is open

# GUIDE 13 – Latest webcam frame per candidate keyed as "examId_candidateId"
latest_frames: dict[str, str] = {}


# ═══════════════════════════════════════════════════════════════════════════════════
# FASTAPI APP
# ═══════════════════════════════════════════════════════════════════════════════════
app = FastAPI(
    title       = "AI Exam Proctoring API",
    version     = "3.0.0",
    description = "REST + WebSocket backend for AI Exam Monitor v5.",
)
BASE_DIR = Path(__file__).parent

app.mount(
     "/evidence",
    StaticFiles(directory=str(BASE_DIR / "evidence")),
    name="evidence"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins     = CORS_ORIGINS,
    allow_credentials = True,
    allow_methods     = ["*"],
    allow_headers     = ["*"],
)


# GUIDE 1c – Auto-end exams whose duration_minutes has elapsed
async def auto_end_expired_exams():
    """Background task: every 60 s, end any exam that has exceeded its duration."""
    while True:
        await asyncio.sleep(60)
        try:
            async with SessionLocal() as db:
                r = await db.execute(
                    select(Exam).where(Exam.started_at != None, Exam.ended_at == None)  # noqa
                )
                active = r.scalars().all()
                for exam in active:
                    if not exam.duration_minutes:
                        continue
                    elapsed = (datetime.utcnow() - exam.started_at).total_seconds() / 60
                    if elapsed >= exam.duration_minutes:
                        # Kill monitor if running
                        proc = running_monitors.pop(exam.id, None)
                        monitor_ready.pop(exam.id, None)
                        if proc and proc.poll() is None:
                            proc.terminate()
                            try: proc.wait(timeout=5)
                            except subprocess.TimeoutExpired: proc.kill()
                        # Compute risk and close exam
                        vr    = await db.execute(select(Violation).where(Violation.exam_id == exam.id))
                        viols = vr.scalars().all()
                        total = sum(v.risk_delta for v in viols)
                        level = _risk_level(total)
                        await db.execute(update(Exam).where(Exam.id == exam.id).values(
                            ended_at=datetime.utcnow(), risk_score=total, risk_level=level))
                        await db.commit()
                        await mgr.broadcast({"type": "exam_ended", "exam_id": exam.id,
                                             "risk_score": total, "risk_level": level})
        except Exception:
            pass  # Never crash the background task


@app.on_event("startup")
async def startup():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        # CHANGE 14 – Safe SQLite migration: add new columns if they don't exist yet
        # SQLAlchemy create_all does NOT add columns to existing tables, so we ALTER manually
        for stmt in [
            "ALTER TABLE exams ADD COLUMN subject VARCHAR(100) DEFAULT ''",
            "ALTER TABLE exams ADD COLUMN teacher_id INTEGER",
            "ALTER TABLE exams ADD COLUMN duration_minutes INTEGER DEFAULT 60",
        ]:
            try:
                await conn.execute(text(stmt))
            except Exception:
                pass  # Column already exists – safe to ignore
    async with SessionLocal() as db:
        result = await db.execute(select(User).limit(1))
        if not result.scalar_one_or_none():
            db.add(User(username="admin", email="admin@local",
                        hashed_pw=hash_pw("admin123"), role="admin"))
            await db.commit()
            print("[STARTUP] Default admin created → admin / admin123  (change this!)")
    # GUIDE 1c – Start background task to auto-end expired exams
    asyncio.create_task(auto_end_expired_exams())


# ═══════════════════════════════════════════════════════════════════════════════════
# AUTH ROUTES
# ═══════════════════════════════════════════════════════════════════════════════════
@app.post("/api/auth/login", response_model=TokenOut, tags=["auth"])
async def login(form: OAuth2PasswordRequestForm = Depends(),
                db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(User).where(User.username == form.username))
    user   = result.scalar_one_or_none()
    if not user or not verify_pw(form.password, user.hashed_pw) or not user.is_active:
        raise HTTPException(401, "Incorrect username or password")
    return TokenOut(access_token=make_token({"sub": user.username, "role": user.role}),
                    role=user.role, username=user.username)


@app.post("/api/auth/register", response_model=UserOut, tags=["auth"])
async def register(body: UserCreate,
                   db: AsyncSession = Depends(get_db)):
    existing = await db.execute(select(User).where(User.username == body.username))
    if existing.scalar_one_or_none():
        raise HTTPException(409, "Username already exists")
    user = User(username=body.username, email=body.email,
                hashed_pw=hash_pw(body.password), role=body.role)
    db.add(user);  await db.commit();  await db.refresh(user)
    return user


@app.get("/api/auth/me", response_model=UserOut, tags=["auth"])
async def me(user: User = Depends(current_user)):
    return user


# ═══════════════════════════════════════════════════════════════════════════════════
# CANDIDATE ROUTES  (admin/teacher only – unchanged)
# ═══════════════════════════════════════════════════════════════════════════════════
@app.post("/api/candidates", response_model=CandidateOut, tags=["candidates"])
async def create_candidate(
    body: CandidateCreate,
    _: User = Depends(require("admin", "teacher")),
    db: AsyncSession = Depends(get_db)
):
    # Candidate create
    c = Candidate(
        name=body.name,
        email=body.email,
        notes=body.notes
    )
    db.add(c)

    # Agar login account pehle se nahi hai to create karo
    existing = await db.execute(
        select(User).where(User.username == body.email)
    )
    user = existing.scalar_one_or_none()

    if not user:
        user = User(
            username=body.email,                 # Login username
            email=body.email,
            hashed_pw=hash_pw("Candidate@123"), # Default password
            role="candidate"
        )
        db.add(user)

    await db.commit()
    await db.refresh(c)

    return c


@app.post("/api/candidates/bulk", tags=["candidates"])
async def bulk_create_candidates(
    file: UploadFile = File(...),
    _: User = Depends(require("admin", "teacher")),
    db: AsyncSession = Depends(get_db),
):
    """
    Upload a CSV file to register multiple candidates at once.
    CSV format: name,email,notes (header row required)
    All accounts get password: Candidate@123
    """
    import csv, io

    if not file.filename.endswith(".csv"):
        raise HTTPException(400, "Only .csv files are accepted")

    raw = await file.read()
    try:
        text = raw.decode("utf-8-sig")  # handles BOM from Excel
    except UnicodeDecodeError:
        text = raw.decode("latin-1")

    reader = csv.DictReader(io.StringIO(text))

    # Normalize headers — allow name/Name/NAME, email/Email etc.
    required = {"name", "email"}

    created, skipped, errors = [], [], []

    for i, row in enumerate(reader, start=2):  # row 1 = header
        # Normalize keys to lowercase
        row = {k.strip().lower(): v.strip() for k, v in row.items() if k}

        name  = row.get("name", "").strip()
        email = row.get("email", "").strip()
        notes = row.get("notes", "").strip()

        if not name or not email:
            errors.append(f"Row {i}: missing name or email")
            continue

        if "@" not in email:
            errors.append(f"Row {i}: invalid email '{email}'")
            continue

        # Check if candidate already exists
        existing_check = await db.execute(
            select(Candidate).where(Candidate.email == email)
        )
        if existing_check.scalar_one_or_none():
            skipped.append(email)
            continue

        # Create candidate
        c = Candidate(name=name, email=email, notes=notes)
        db.add(c)

        # Create login account if not exists
        user_check = await db.execute(
            select(User).where(User.username == email)
        )
        if not user_check.scalar_one_or_none():
            user = User(
                username=email,
                email=email,
                hashed_pw=hash_pw("Candidate@123"),
                role="candidate",
            )
            db.add(user)

        created.append(email)

    await db.commit()

    return {
        "created": len(created),
        "skipped": len(skipped),
        "errors":  errors,
        "created_emails": created,
        "skipped_emails": skipped,
    }


@app.get("/api/candidates", response_model=list[CandidateOut], tags=["candidates"])
async def list_candidates(search: str | None = Query(None),
                          _: User = Depends(require("admin", "teacher")),
                          db: AsyncSession = Depends(get_db)):
    q = select(Candidate).order_by(Candidate.name)
    if search:
        q = q.where(Candidate.name.ilike(f"%{search}%"))
    result = await db.execute(q)
    return result.scalars().all()


@app.get("/api/candidates/{cid}", response_model=CandidateOut, tags=["candidates"])
async def get_candidate(cid: int, _: User = Depends(current_user),
                        db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Candidate).where(Candidate.id == cid))
    c = result.scalar_one_or_none()
    if not c: raise HTTPException(404, "Candidate not found")
    return c


@app.put("/api/candidates/{cid}", response_model=CandidateOut, tags=["candidates"])
async def update_candidate(cid: int, body: CandidateCreate,
                           _: User = Depends(require("admin", "teacher")),
                           db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Candidate).where(Candidate.id == cid))
    c = result.scalar_one_or_none()
    if not c: raise HTTPException(404, "Candidate not found")
    c.name = body.name;  c.email = body.email;  c.notes = body.notes
    await db.commit();  await db.refresh(c)
    return c


@app.delete("/api/candidates/{cid}", tags=["candidates"])
async def delete_candidate(cid: int, _: User = Depends(require("admin")),
                           db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Candidate).where(Candidate.id == cid))
    c = result.scalar_one_or_none()
    if not c: raise HTTPException(404, "Candidate not found")
    await db.delete(c);  await db.commit()
    return {"message": "Deleted"}


# ═══════════════════════════════════════════════════════════════════════════════════
# EXAM ROUTES  (admin/teacher only – unchanged)
# ═══════════════════════════════════════════════════════════════════════════════════
@app.post("/api/exams", response_model=ExamOut, tags=["exams"])
async def create_exam(body: ExamCreate,
                      _: User = Depends(require("admin", "teacher")),
                      db: AsyncSession = Depends(get_db)):
    # CHANGE 15 – Persist new fields: subject, teacher_id, duration_minutes
    assigned_teacher = body.teacher_id
    # GUIDE 1b – Auto-assign teacher with fewest active exams when none specified
    if assigned_teacher is None:
        tr = await db.execute(select(User).where(User.role == "teacher", User.is_active == True))  # noqa
        teachers = tr.scalars().all()
        if teachers:
            # Count active (not ended) exams per teacher
            counts = {}
            for t in teachers:
                cr = await db.execute(
                    select(Exam).where(Exam.teacher_id == t.id, Exam.ended_at == None)  # noqa
                )
                counts[t.id] = len(cr.scalars().all())
            assigned_teacher = min(counts, key=counts.get)
    exam = Exam(
        title=body.title,
        candidate_id=body.candidate_id,
        subject=body.subject,
        teacher_id=assigned_teacher,
        duration_minutes=body.duration_minutes,
        notes=body.notes,
    )
    db.add(exam);  await db.commit();  await db.refresh(exam)
    return exam


@app.get("/api/exams", response_model=list[ExamOut], tags=["exams"])
async def list_exams(candidate_id: int | None = Query(None),
                     active_only:  bool        = Query(False),
                     teacher_id:   int | None  = Query(None),  # CHANGE 16 – filter by teacher
                     _: User = Depends(current_user),
                     db: AsyncSession = Depends(get_db)):
    q = select(Exam).order_by(Exam.id.desc())
    if candidate_id: q = q.where(Exam.candidate_id == candidate_id)
    if active_only:  q = q.where(Exam.ended_at == None)  # noqa
    if teacher_id:   q = q.where(Exam.teacher_id == teacher_id)  # CHANGE 16
    result = await db.execute(q)
    return result.scalars().all()


@app.get("/api/exams/{eid}", tags=["exams"])
async def get_exam(eid: int, _: User = Depends(current_user),
                   db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Exam).where(Exam.id == eid))
    exam   = result.scalar_one_or_none()
    if not exam: raise HTTPException(404, "Exam not found")

    vr = await db.execute(select(Violation).where(Violation.exam_id == eid)
                          .order_by(Violation.occurred_at))
    violations = vr.scalars().all()

    # CHANGE 17 – Resolve candidate and teacher display names for report page
    candidate_name = ""
    if exam.candidate_id:
        cr = await db.execute(select(Candidate).where(Candidate.id == exam.candidate_id))
        c  = cr.scalar_one_or_none()
        candidate_name = c.name if c else ""

    teacher_name = ""
    if exam.teacher_id:
        tr = await db.execute(select(User).where(User.id == exam.teacher_id))
        t  = tr.scalar_one_or_none()
        teacher_name = t.username if t else ""

    return {
        "id": exam.id, "title": exam.title, "candidate_id": exam.candidate_id,
        # CHANGE 17 – new detail fields
        "candidate_name":    candidate_name,
        "subject":           exam.subject           or "",
        "teacher_id":        exam.teacher_id,
        "teacher_name":      teacher_name,
        "duration_minutes":  exam.duration_minutes  or 60,
        "started_at":  exam.started_at.isoformat() if exam.started_at else None,
        "ended_at":    exam.ended_at.isoformat()   if exam.ended_at   else None,
        "risk_score":  exam.risk_score, "risk_level": exam.risk_level,
        "pdf_path":    exam.pdf_path,   "notes":      exam.notes,
        "violations": [
            {"id": v.id, "event": v.event, "severity": v.severity,
             "risk_delta": v.risk_delta,
             "occurred_at": v.occurred_at.isoformat(),
             "evidence_path": v.evidence_path}
            for v in violations
        ],
    }


@app.post("/api/exams/{eid}/start", tags=["exams"])
async def start_exam(eid: int, _: User = Depends(require("admin", "teacher")),
                     db: AsyncSession = Depends(get_db)):
    await db.execute(update(Exam).where(Exam.id == eid)
                     .values(started_at=datetime.utcnow()))
    await db.commit()
    await mgr.broadcast({"type": "exam_started", "exam_id": eid})
    # GUIDE 1a – Store process handle so it can be killed on exam end
    proc = subprocess.Popen(["python", "exam_monitor_v5.py", "--exam-id", str(eid)])
    running_monitors[eid] = proc
    return {"message": "Exam started"}


@app.post("/api/exams/{eid}/end", tags=["exams"])
async def end_exam(eid: int, _: User = Depends(require("admin", "teacher")),
                   db: AsyncSession = Depends(get_db)):
    # GUIDE 1a – Kill the AI monitor process for this exam
    proc = running_monitors.pop(eid, None)
    monitor_ready.pop(eid, None)   # clear ready state on exam end
    if proc and proc.poll() is None:
        proc.terminate()
        try: proc.wait(timeout=5)
        except subprocess.TimeoutExpired: proc.kill()
    vr    = await db.execute(select(Violation).where(Violation.exam_id == eid))
    viols = vr.scalars().all()
    total = sum(v.risk_delta for v in viols)
    level = _risk_level(total)
    await db.execute(update(Exam).where(Exam.id == eid).values(
        ended_at=datetime.utcnow(), risk_score=total, risk_level=level))
    await db.commit()
    await mgr.broadcast({"type": "exam_ended", "exam_id": eid,
                         "risk_score": total, "risk_level": level})
    return {"message": "Exam ended", "risk_score": total, "risk_level": level}


@app.delete("/api/exams/{eid}", tags=["exams"])
async def delete_exam(eid: int, _: User = Depends(require("admin")),
                      db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Exam).where(Exam.id == eid))
    exam   = result.scalar_one_or_none()
    if not exam: raise HTTPException(404, "Exam not found")
    await db.delete(exam);  await db.commit()
    return {"message": "Deleted"}


# ═══════════════════════════════════════════════════════════════════════════════════
# VIOLATION ROUTES
# ═══════════════════════════════════════════════════════════════════════════════════
async def _persist_violation(db: AsyncSession, body: ViolationCreate) -> Violation:
    """Core violation persistence logic — reused by REST and WS detector bridge."""
    occ = datetime.utcnow()
    if body.occurred_at:
        try:
            occ = datetime.fromisoformat(body.occurred_at)
        except ValueError:
            pass

    v = Violation(exam_id=body.exam_id, event=body.event, severity=body.severity,
                  risk_delta=body.risk_delta, occurred_at=occ,
                  evidence_path=body.evidence_path)
    db.add(v)

    # Update exam live risk
    er = await db.execute(select(Exam).where(Exam.id == body.exam_id))
    exam = er.scalar_one_or_none()
    if exam:
        new_score = min((exam.risk_score or 0.0) + body.risk_delta, 200.0)
        await db.execute(update(Exam).where(Exam.id == body.exam_id).values(
            risk_score=new_score, risk_level=_risk_level(new_score)))

    await db.commit();  await db.refresh(v)
    return v


@app.post("/api/monitor/ready/{exam_id}", tags=["monitor"])
async def monitor_ready_signal(exam_id: int):
    """Called by exam_monitor_v5.py when webcam is open and models are loaded."""
    monitor_ready[exam_id] = True
    print(f"[MONITOR] Exam {exam_id} monitor is ready ✓")
    return {"ready": True}


@app.get("/api/monitor/ready/{exam_id}", tags=["monitor"])
async def check_monitor_ready(exam_id: int):
    """Frontend polls this to know when to show the exam."""
    return {"ready": monitor_ready.get(exam_id, False)}


@app.post("/api/violations", response_model=ViolationOut, tags=["violations"])
async def ingest_violation(body: ViolationCreate,
                           db: AsyncSession = Depends(get_db)):
    """
    Open endpoint (no JWT required) — the v5 detector calls this as HTTP fallback.
    In production, restrict by network firewall (accept only from localhost/VPC).
    """
    v = await _persist_violation(db, body)
    await mgr.broadcast({
        "type":          "violation",
        "exam_id":       body.exam_id,
        "event":         body.event,
        "severity":      body.severity,
        "risk_delta":    body.risk_delta,
        "occurred_at":   v.occurred_at.isoformat(),
        "evidence_path": body.evidence_path,
    })
    return v


@app.get("/api/violations", response_model=list[ViolationOut], tags=["violations"])
async def list_violations(exam_id:  int | None = Query(None),
                          event:    str | None = Query(None),
                          severity: str | None = Query(None),
                          limit:    int         = Query(200, le=1000),
                          _: User = Depends(current_user),
                          db: AsyncSession = Depends(get_db)):
    q = select(Violation).order_by(Violation.occurred_at.desc()).limit(limit)
    if exam_id:  q = q.where(Violation.exam_id == exam_id)
    if event:    q = q.where(Violation.event    == event)
    if severity: q = q.where(Violation.severity == severity)
    result = await db.execute(q)
    return result.scalars().all()


# ═══════════════════════════════════════════════════════════════════════════════════
# EVIDENCE + REPORT FILE SERVING
# ═══════════════════════════════════════════════════════════════════════════════════
@app.get("/api/evidence/{file_path:path}", tags=["files"])
async def serve_evidence(file_path: str):
    full = (EVIDENCE_DIR / file_path).resolve()
    try:
        full.relative_to(EVIDENCE_DIR.resolve())   # path-traversal guard
    except ValueError:
        raise HTTPException(400, "Invalid path")
    if not full.exists() or not full.is_file():
        raise HTTPException(404, "File not found")
    return FileResponse(str(full))


@app.get("/api/reports/{eid}", tags=["files"])
async def get_report(eid: int, _: User = Depends(current_user),
                     db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Exam).where(Exam.id == eid))
    exam   = result.scalar_one_or_none()
    if not exam: raise HTTPException(404, "Exam not found")
    if not exam.pdf_path or not Path(exam.pdf_path).exists():
        raise HTTPException(404, "Report not yet generated")
    return FileResponse(exam.pdf_path, media_type="application/pdf",
                        filename=f"exam_{eid}_report.pdf")


# ─── Pass / Fail result route ───────────────────────────────────────────────────
@app.post("/api/exams/{eid}/candidates/{cid}/result", tags=["exams"])
async def set_candidate_result(eid: int, cid: int, body: dict,
                                _: User = Depends(require("admin", "teacher")),
                                db: AsyncSession = Depends(get_db)):
    """Teacher marks a candidate as PASS or FAIL after exam ends."""
    result_val = body.get("result", "PENDING")
    # Try to update ExamEnrollment first
    er = await db.execute(
        select(ExamEnrollment).where(
            ExamEnrollment.exam_id == eid,
            ExamEnrollment.candidate_id == cid
        )
    )
    enrollment = er.scalar_one_or_none()
    if enrollment:
        enrollment.result = result_val
        await db.commit()
        return {"updated": True, "result": result_val}
    # Fallback — store on exam itself if no enrollment
    await db.execute(
        update(Exam).where(Exam.id == eid).values(notes=f"result:{result_val}")
    )
    await db.commit()
    return {"updated": True, "result": result_val}


# ─── On-demand PDF report generation ───────────────────────────────────────────
@app.get("/api/exams/{eid}/report.pdf", tags=["files"])
async def generate_exam_pdf(eid: int,
                             _: User = Depends(require("admin", "teacher")),
                             db: AsyncSession = Depends(get_db)):
    """Generate and stream a PDF report for an exam."""
    if not REPORTLAB_AVAILABLE:
        raise HTTPException(500, "reportlab not installed on server — run: pip install reportlab")

    # Fetch exam
    er = await db.execute(select(Exam).where(Exam.id == eid))
    exam = er.scalar_one_or_none()
    if not exam:
        raise HTTPException(404, "Exam not found")

    # Fetch candidate name
    candidate_name = f"ID #{exam.candidate_id}"
    if exam.candidate_id:
        cr = await db.execute(select(Candidate).where(Candidate.id == exam.candidate_id))
        c = cr.scalar_one_or_none()
        if c:
            candidate_name = f"{c.name} ({c.email})"

    # Fetch teacher name
    teacher_name = "—"
    if exam.teacher_id:
        tr = await db.execute(select(User).where(User.id == exam.teacher_id))
        t = tr.scalar_one_or_none()
        if t:
            teacher_name = t.username

    # Fetch violations
    vr = await db.execute(
        select(Violation).where(Violation.exam_id == eid).order_by(Violation.occurred_at)
    )
    violations = vr.scalars().all()

    # Build PDF in memory
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4,
                            leftMargin=40, rightMargin=40,
                            topMargin=40, bottomMargin=40)
    styles = getSampleStyleSheet()
    story  = []

    # Title
    story.append(Paragraph("<b>ProctorAI — Exam Violation Report</b>", styles["Title"]))
    story.append(Spacer(1, 12))

    # Exam info table
    started  = str(exam.started_at)[:19] if exam.started_at else "—"
    ended    = str(exam.ended_at)[:19]   if exam.ended_at   else "Not yet"
    info = [
        ["Exam Title",   exam.title or "—"],
        ["Subject",      exam.subject or "—"],
        ["Candidate",    candidate_name],
        ["Teacher",      teacher_name],
        ["Started",      started],
        ["Ended",        ended],
        ["Risk Score",   f"{round(exam.risk_score or 0)} pts"],
        ["Risk Level",   exam.risk_level or "—"],
        ["Violations",   f"{len(violations)} detected"],
    ]
    info_table = Table(info, colWidths=[120, 370])
    info_table.setStyle(TableStyle([
        ("FONTNAME",  (0, 0), (0, -1), "Helvetica-Bold"),
        ("FONTSIZE",  (0, 0), (-1, -1), 10),
        ("ROWBACKGROUNDS", (0, 0), (-1, -1), [colors.white, colors.HexColor("#f5f5f5")]),
        ("GRID",      (0, 0), (-1, -1), 0.4, colors.grey),
        ("PADDING",   (0, 0), (-1, -1), 6),
        ("TEXTCOLOR", (0, 0), (0, -1), colors.HexColor("#6c3483")),
    ]))
    story.append(info_table)
    story.append(Spacer(1, 20))

    # Violations table
    story.append(Paragraph("<b>Violation Timeline</b>", styles["Heading2"]))
    story.append(Spacer(1, 6))

    if violations:
        vdata = [["#", "Time", "Event", "Severity", "Risk Pts"]]
        for i, v in enumerate(violations, 1):
            vdata.append([
                str(i),
                str(v.occurred_at)[:19],
                v.event or "—",
                v.severity or "—",
                str(int(v.risk_delta or 0)),
            ])
        vdata.append(["", "", "", "TOTAL RISK SCORE", str(round(exam.risk_score or 0))])

        vtable = Table(vdata, colWidths=[25, 135, 175, 80, 75])
        vtable.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#2d2d3f")),
            ("TEXTCOLOR",  (0, 0), (-1, 0), colors.white),
            ("FONTNAME",   (0, 0), (-1, 0), "Helvetica-Bold"),
            ("FONTSIZE",   (0, 0), (-1, -1), 9),
            ("ROWBACKGROUNDS", (0, 1), (-1, -2), [colors.white, colors.HexColor("#f9f9f9")]),
            ("BACKGROUND", (0, -1), (-1, -1), colors.HexColor("#ffe0e0")),
            ("FONTNAME",   (3, -1), (-1, -1), "Helvetica-Bold"),
            ("GRID",       (0, 0), (-1, -1), 0.4, colors.grey),
            ("PADDING",    (0, 0), (-1, -1), 5),
        ]))
        story.append(vtable)
    else:
        story.append(Paragraph("No violations recorded during this exam.", styles["Normal"]))

    story.append(Spacer(1, 20))
    story.append(Paragraph(
        f"<i>Generated by ProctorAI · Exam ID: {eid} · {datetime.utcnow().strftime('%Y-%m-%d %H:%M')} UTC</i>",
        styles["Normal"]
    ))

    doc.build(story)
    buf.seek(0)

    return StreamingResponse(
        buf,
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename=exam_{eid}_report.pdf"}
    )


# ═══════════════════════════════════════════════════════════════════════════════════
# DASHBOARD STATS
# ═══════════════════════════════════════════════════════════════════════════════════
@app.get("/api/stats", tags=["dashboard"])
async def stats(_: User = Depends(require("admin", "teacher")),
                db: AsyncSession = Depends(get_db)):
    active_r = await db.execute(select(Exam).where(Exam.ended_at == None))  # noqa
    active   = active_r.scalars().all()

    total_r  = await db.execute(select(Exam))
    total    = total_r.scalars().all()

    cand_r   = await db.execute(select(Candidate))
    cands    = cand_r.scalars().all()

    viol_r   = await db.execute(select(Violation))
    viols    = viol_r.scalars().all()

    high_risk = [e for e in active if e.risk_level in ("High Risk", "Critical")]

    # Violation breakdown
    breakdown: dict[str, int] = {}
    for v in viols:
        breakdown[v.event] = breakdown.get(v.event, 0) + 1

    return {
        "active_exams":        len(active),
        "total_exams":         len(total),
        "total_candidates":    len(cands),
        "total_violations":    len(viols),
        "high_risk_sessions":  len(high_risk),
        "violation_breakdown": breakdown,
        "active_exam_list": [
            {"id": e.id, "title": e.title,
             "risk_score": e.risk_score, "risk_level": e.risk_level,
             "candidate_id": e.candidate_id}
            for e in active
        ],
    }


# ═══════════════════════════════════════════════════════════════════════════════════
# CHANGE 18 – TEACHER MANAGEMENT ROUTES  (admin only – Phase 1)
# ═══════════════════════════════════════════════════════════════════════════════════

@app.get("/api/users/teachers", tags=["users"])
async def list_teachers(
    _: User = Depends(require("admin")),
    db: AsyncSession = Depends(get_db),
):
    """List all teacher accounts (admin only)."""
    result = await db.execute(
        select(User).where(User.role == "teacher").order_by(User.username)
    )
    return [
        {"id": u.id, "username": u.username, "email": u.email, "role": u.role, "is_active": u.is_active}
        for u in result.scalars().all()
    ]


@app.post("/api/users/teachers", tags=["users"])
async def create_teacher(
    body: UserCreate,
    _: User = Depends(require("admin")),
    db: AsyncSession = Depends(get_db),
):
    """Create a teacher account (admin only)."""
    existing = await db.execute(select(User).where(User.username == body.username))
    if existing.scalar_one_or_none():
        raise HTTPException(409, "Username already exists")
    teacher = User(
        username=body.username, email=body.email,
        hashed_pw=hash_pw(body.password), role="teacher",
    )
    db.add(teacher)
    await db.commit()
    await db.refresh(teacher)
    return {"id": teacher.id, "username": teacher.username, "email": teacher.email, "role": teacher.role}


@app.put("/api/users/teachers/{uid}", tags=["users"])
async def update_teacher(
    uid: int,
    body: UserCreate,
    _: User = Depends(require("admin")),
    db: AsyncSession = Depends(get_db),
):
    """Update a teacher account (admin only)."""
    result = await db.execute(select(User).where(User.id == uid, User.role == "teacher"))
    teacher = result.scalar_one_or_none()
    if not teacher:
        raise HTTPException(404, "Teacher not found")
    teacher.username = body.username
    teacher.email    = body.email
    if body.password:
        teacher.hashed_pw = hash_pw(body.password)
    await db.commit()
    await db.refresh(teacher)
    return {"id": teacher.id, "username": teacher.username, "email": teacher.email, "role": teacher.role}


@app.delete("/api/users/teachers/{uid}", tags=["users"])
async def delete_teacher(
    uid: int,
    _: User = Depends(require("admin")),
    db: AsyncSession = Depends(get_db),
):
    """Delete a teacher account (admin only)."""
    result = await db.execute(select(User).where(User.id == uid, User.role == "teacher"))
    teacher = result.scalar_one_or_none()
    if not teacher:
        raise HTTPException(404, "Teacher not found")
    await db.delete(teacher)
    await db.commit()
    return {"message": "Teacher deleted"}


# ═══════════════════════════════════════════════════════════════════════════════════
# CHANGE 19 – TEACHER PORTAL ROUTES  (teacher only – Phase 1/5/7)
# Teachers see only exams where teacher_id = their user id.
# ═══════════════════════════════════════════════════════════════════════════════════

@app.get("/api/teacher/exams", response_model=list[ExamOut], tags=["teacher-portal"])
async def teacher_exams(
    user: User = Depends(require("teacher")),
    db: AsyncSession = Depends(get_db),
):
    """Teacher sees only their assigned exams."""
    result = await db.execute(
        select(Exam).where(Exam.teacher_id == user.id).order_by(Exam.id.desc())
    )
    return result.scalars().all()


@app.get("/api/teacher/stats", tags=["teacher-portal"])
async def teacher_stats(
    user: User = Depends(require("teacher")),
    db: AsyncSession = Depends(get_db),
):
    """Dashboard aggregates for the logged-in teacher."""
    exam_r = await db.execute(select(Exam).where(Exam.teacher_id == user.id))
    exams  = exam_r.scalars().all()
    ids    = [e.id for e in exams]

    active    = [e for e in exams if e.started_at and not e.ended_at]
    completed = [e for e in exams if e.ended_at]

    viols: list = []
    if ids:
        vr    = await db.execute(select(Violation).where(Violation.exam_id.in_(ids)))
        viols = vr.scalars().all()

    breakdown: dict[str, int] = {}
    for v in viols:
        breakdown[v.event] = breakdown.get(v.event, 0) + 1

    return {
        "total_exams":      len(exams),
        "active_exams":     len(active),
        "completed_exams":  len(completed),
        "total_violations": len(viols),
        "violation_breakdown": breakdown,
        "active_exam_list": [
            {"id": e.id, "title": e.title,
             "risk_score": e.risk_score, "risk_level": e.risk_level}
            for e in active
        ],
    }


@app.get("/api/teacher/violations", tags=["teacher-portal"])
async def teacher_violations(
    user: User = Depends(require("teacher")),
    db: AsyncSession = Depends(get_db),
):
    """Violations for the logged-in teacher's exams."""
    exam_r = await db.execute(select(Exam).where(Exam.teacher_id == user.id))
    ids    = [e.id for e in exam_r.scalars().all()]
    if not ids:
        return []
    vr = await db.execute(
        select(Violation)
        .where(Violation.exam_id.in_(ids))
        .order_by(Violation.occurred_at.desc())
        .limit(200)
    )
    return [
        {"id": v.id, "exam_id": v.exam_id, "event": v.event,
         "severity": v.severity, "risk_delta": v.risk_delta,
         "occurred_at": v.occurred_at.isoformat(),
         "evidence_path": v.evidence_path}
        for v in vr.scalars().all()
    ]


@app.post("/api/teacher/exams/{eid}/start", tags=["teacher-portal"])
async def teacher_start_exam(
    eid: int,
    user: User = Depends(require("teacher")),
    db: AsyncSession = Depends(get_db),
):
    """Teacher starts one of their assigned exams."""
    result = await db.execute(select(Exam).where(Exam.id == eid, Exam.teacher_id == user.id))
    exam   = result.scalar_one_or_none()
    if not exam:
        raise HTTPException(404, "Exam not found or not assigned to you")
    if exam.ended_at:
        raise HTTPException(400, "Exam already completed")
    await db.execute(update(Exam).where(Exam.id == eid).values(started_at=datetime.utcnow()))
    await db.commit()
    await mgr.broadcast({"type": "exam_started", "exam_id": eid})
    # GUIDE 1a – Store process so we can terminate it on end
    proc = subprocess.Popen(["python", "exam_monitor_v5.py", "--exam-id", str(eid)])
    running_monitors[eid] = proc
    return {"message": "Exam started"}


@app.post("/api/teacher/exams/{eid}/end", tags=["teacher-portal"])
async def teacher_end_exam(
    eid: int,
    user: User = Depends(require("teacher")),
    db: AsyncSession = Depends(get_db),
):
    """Teacher ends one of their assigned exams."""
    result = await db.execute(select(Exam).where(Exam.id == eid, Exam.teacher_id == user.id))
    exam   = result.scalar_one_or_none()
    if not exam:
        raise HTTPException(404, "Exam not found or not assigned to you")
    # GUIDE 1a – Kill the AI monitor process
    proc = running_monitors.pop(eid, None)
    monitor_ready.pop(eid, None)   # clear ready state on exam end
    if proc and proc.poll() is None:
        proc.terminate()
        try: proc.wait(timeout=5)
        except subprocess.TimeoutExpired: proc.kill()
    vr    = await db.execute(select(Violation).where(Violation.exam_id == eid))
    viols = vr.scalars().all()
    total = sum(v.risk_delta for v in viols)
    level = _risk_level(total)
    await db.execute(update(Exam).where(Exam.id == eid).values(
        ended_at=datetime.utcnow(), risk_score=total, risk_level=level))
    await db.commit()
    await mgr.broadcast({"type": "exam_ended", "exam_id": eid,
                         "risk_score": total, "risk_level": level})
    return {"message": "Exam ended", "risk_score": total, "risk_level": level}


# ═══════════════════════════════════════════════════════════════════════════════════
# CHANGE 4 – CANDIDATE PORTAL ROUTES
# These are NEW routes — nothing above is modified.
# Candidates can ONLY access their own data.
# ═══════════════════════════════════════════════════════════════════════════════════

async def _get_candidate_for_user(user: User, db: AsyncSession) -> Candidate:
    """
    Resolve the Candidate row that matches the logged-in candidate User.
    Candidates log in with their email as username, so we match on email.
    """
    result = await db.execute(
        select(Candidate).where(Candidate.email == user.email)
    )
    candidate = result.scalar_one_or_none()
    if not candidate:
        raise HTTPException(404, "Candidate profile not found for this account")
    return candidate


# CHANGE 5 – GET /api/candidate/me  →  returns the candidate's own profile
@app.get("/api/candidate/me", response_model=CandidateProfileOut, tags=["candidate-portal"])
async def candidate_me(
    user: User = Depends(require("candidate")),
    db: AsyncSession = Depends(get_db),
):
    """Return the candidate's own profile. Candidates only."""
    candidate = await _get_candidate_for_user(user, db)
    return candidate


# CHANGE 6 – GET /api/candidate/exams  →  returns only exams assigned to this candidate
@app.get("/api/candidate/exams", tags=["candidate-portal"])
async def candidate_exams(
    user: User = Depends(require("candidate")),
    db: AsyncSession = Depends(get_db),
):
    """Return only the exams assigned to the logged-in candidate (no risk details)."""
    candidate = await _get_candidate_for_user(user, db)
    result = await db.execute(
        select(Exam)
        .where(Exam.candidate_id == candidate.id)
        .order_by(Exam.id.desc())
    )
    exams = result.scalars().all()

    # Get enrollment results for this candidate
    er = await db.execute(
        select(ExamEnrollment).where(ExamEnrollment.candidate_id == candidate.id)
    )
    enrollments = {e.exam_id: e.result for e in er.scalars().all()}

    return [
        {
            "id": e.id,
            "title": e.title,
            "candidate_id": e.candidate_id,
            "subject": e.subject or "",
            "teacher_id": e.teacher_id,
            "duration_minutes": e.duration_minutes or 60,
            "started_at": e.started_at.isoformat() if e.started_at else None,
            "ended_at": e.ended_at.isoformat() if e.ended_at else None,
            "notes": e.notes or "",
            "result": enrollments.get(e.id, "PENDING"),
        }
        for e in exams
    ]


# CHANGE 7 – POST /api/candidate/exams/{eid}/start
# Marks the exam as started (sets started_at) and launches AI monitor.
# Candidate can only start their own exams.
@app.post("/api/candidate/exams/{eid}/start", tags=["candidate-portal"])
async def candidate_start_exam(
    eid: int,
    user: User = Depends(require("candidate")),
    db: AsyncSession = Depends(get_db),
):
    """Candidate starts their own exam. Launches AI monitoring process."""
    candidate = await _get_candidate_for_user(user, db)

    # Security: ensure this exam belongs to this candidate
    result = await db.execute(
        select(Exam).where(Exam.id == eid, Exam.candidate_id == candidate.id)
    )
    exam = result.scalar_one_or_none()
    if not exam:
        raise HTTPException(404, "Exam not found or not assigned to you")
    if exam.ended_at:
        raise HTTPException(400, "This exam has already been completed")

    # Mark exam as started
    await db.execute(
        update(Exam).where(Exam.id == eid).values(started_at=datetime.utcnow())
    )
    await db.commit()

    # Broadcast to admin dashboard
    await mgr.broadcast({"type": "exam_started", "exam_id": eid})

    # GUIDE 1a – Launch AI monitor and store handle for later termination
    proc = subprocess.Popen(["python", "exam_monitor_v5.py", "--exam-id", str(eid)])
    running_monitors[eid] = proc

    return {"message": "Exam started. AI monitoring is now active.", "exam_id": eid}


# CHANGE 8 – POST /api/candidate/exams/{eid}/finish
# Candidate submits / finishes their exam.
@app.post("/api/candidate/exams/{eid}/finish", tags=["candidate-portal"])
async def candidate_finish_exam(
    eid: int,
    user: User = Depends(require("candidate")),
    db: AsyncSession = Depends(get_db),
):
    """Candidate finishes their exam. Computes final risk score."""
    candidate = await _get_candidate_for_user(user, db)

    # Security: ensure this exam belongs to this candidate
    result = await db.execute(
        select(Exam).where(Exam.id == eid, Exam.candidate_id == candidate.id)
    )
    exam = result.scalar_one_or_none()
    if not exam:
        raise HTTPException(404, "Exam not found or not assigned to you")
    if exam.ended_at:
        raise HTTPException(400, "This exam has already been submitted")

    # Compute final risk from violations
    vr    = await db.execute(select(Violation).where(Violation.exam_id == eid))
    viols = vr.scalars().all()
    total = sum(v.risk_delta for v in viols)
    level = _risk_level(total)

    # GUIDE 1a – Kill the AI monitor process when candidate finishes
    proc = running_monitors.pop(eid, None)
    monitor_ready.pop(eid, None)   # clear ready state on exam end
    if proc and proc.poll() is None:
        proc.terminate()
        try: proc.wait(timeout=5)
        except subprocess.TimeoutExpired: proc.kill()

    await db.execute(
        update(Exam).where(Exam.id == eid).values(
            ended_at=datetime.utcnow(), risk_score=total, risk_level=level
        )
    )
    await db.commit()

    # Broadcast to admin dashboard
    await mgr.broadcast({
        "type": "exam_ended", "exam_id": eid,
        "risk_score": total, "risk_level": level,
    })

    return {"message": "Exam submitted successfully.", "risk_score": total, "risk_level": level}


# ═══════════════════════════════════════════════════════════════════════════════════
# WEBSOCKET – ADMIN DASHBOARD
# ═══════════════════════════════════════════════════════════════════════════════════
@app.websocket("/ws/admin")
async def ws_admin(websocket: WebSocket):
    """
    Browser connects here.  Auth via ?token=<JWT> query param.
    Receives live violation events, risk updates, exam state changes.
    """
    token = websocket.query_params.get("token", "")
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        role    = payload.get("role", "")
        if role not in ("admin", "teacher"):
            await websocket.close(code=4003)
            return
    except jwt.PyJWTError:
        await websocket.close(code=4001)
        return

    cid = await mgr.connect_admin(websocket)
    try:
        # Send initial state on connect
        async with SessionLocal() as db:
            ar = await db.execute(select(Exam).where(Exam.ended_at == None))  # noqa
            active = ar.scalars().all()
        await websocket.send_text(json.dumps({
            "type": "init",
            "active_exams": [
                {"id": e.id, "title": e.title,
                 "risk_score": e.risk_score, "risk_level": e.risk_level}
                for e in active
            ],
        }))

        while True:
            try:
                data = await asyncio.wait_for(websocket.receive_text(), timeout=25)
                if data == "ping":
                    await websocket.send_text('{"type":"pong"}')
            except asyncio.TimeoutError:
                await websocket.send_text('{"type":"heartbeat"}')
    except WebSocketDisconnect:
        pass
    finally:
        mgr.disconnect_admin(cid)


# ═══════════════════════════════════════════════════════════════════════════════════
# WEBSOCKET – DETECTOR BRIDGE
# ═══════════════════════════════════════════════════════════════════════════════════
@app.websocket("/ws/detector/{exam_id}")
async def ws_detector(websocket: WebSocket, exam_id: int):
    """
    exam_monitor_v5.py WebReporter connects here.
    Accepts violation events and risk_update messages.
    Persists to DB and fans out to all admin dashboard clients.
    """
    await mgr.connect_detector(websocket, exam_id)
    try:
        while True:
            raw = await websocket.receive_text()
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue

            msg_type = msg.get("type", "violation")

            if msg_type == "risk_update":
                score = float(msg.get("score", 0))
                level = _risk_level(score)
                async with SessionLocal() as db:
                    await db.execute(update(Exam).where(Exam.id == exam_id).values(
                        risk_score=score, risk_level=level))
                    await db.commit()
                await mgr.broadcast({
                    "type": "risk_update", "exam_id": exam_id,
                    "risk_score": score,   "risk_level": level,
                })

            else:
                # violation
                body = ViolationCreate(
                    exam_id       = exam_id,
                    event         = msg.get("event", "Unknown"),
                    severity      = msg.get("severity", "LOW"),
                    risk_delta    = float(msg.get("risk_delta", 0)),
                    occurred_at   = msg.get("occurred_at", ""),
                    evidence_path = msg.get("evidence_path", ""),
                )
                async with SessionLocal() as db:
                    v = await _persist_violation(db, body)

                await mgr.broadcast({
                    "type":          "violation",
                    "exam_id":       exam_id,
                    "event":         body.event,
                    "severity":      body.severity,
                    "risk_delta":    body.risk_delta,
                    "occurred_at":   v.occurred_at.isoformat(),
                    "evidence_path": body.evidence_path,
                })

    except WebSocketDisconnect:
        pass
    finally:
        mgr.disconnect_detector(exam_id)


# ═══════════════════════════════════════════════════════════════════════════════════
# GUIDE 5b – QUESTION / ANSWER / ENROLLMENT / FRAME ROUTES
# ═══════════════════════════════════════════════════════════════════════════════════

class QuestionCreate(BaseModel):
    text:     str
    option_a: str = ""
    option_b: str = ""
    option_c: str = ""
    option_d: str = ""
    correct:  str = "a"
    marks:    int = 1
    order_num: int = 0


class AnswerSubmit(BaseModel):
    question_id: int
    chosen:      str  # a / b / c / d


@app.post("/api/exams/{eid}/questions", tags=["questions"])
async def add_question(
    eid: int,
    body: QuestionCreate,
    _: User = Depends(require("admin", "teacher")),
    db: AsyncSession = Depends(get_db),
):
    """Add an MCQ question to an exam (teacher/admin only)."""
    q = Question(
        exam_id=eid, text=body.text,
        option_a=body.option_a, option_b=body.option_b,
        option_c=body.option_c, option_d=body.option_d,
        correct=body.correct.lower(), marks=body.marks, order_num=body.order_num,
    )
    db.add(q)
    await db.commit()
    await db.refresh(q)
    return {"id": q.id, "exam_id": q.exam_id, "text": q.text,
            "option_a": q.option_a, "option_b": q.option_b,
            "option_c": q.option_c, "option_d": q.option_d,
            "correct": q.correct, "marks": q.marks, "order_num": q.order_num}


@app.get("/api/exams/{eid}/questions", tags=["questions"])
async def list_questions(
    eid: int,
    _: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """List all questions for an exam (any authenticated user)."""
    r = await db.execute(
        select(Question).where(Question.exam_id == eid).order_by(Question.order_num, Question.id)
    )
    qs = r.scalars().all()
    return [{"id": q.id, "exam_id": q.exam_id, "text": q.text,
             "option_a": q.option_a, "option_b": q.option_b,
             "option_c": q.option_c, "option_d": q.option_d,
             "correct": q.correct, "marks": q.marks, "order_num": q.order_num}
            for q in qs]


@app.delete("/api/questions/{qid}", tags=["questions"])
async def delete_question(
    qid: int,
    _: User = Depends(require("admin", "teacher")),
    db: AsyncSession = Depends(get_db),
):
    """Delete a question (teacher/admin only)."""
    await db.execute(delete(Question).where(Question.id == qid))
    await db.commit()
    return {"message": "Question deleted"}


@app.get("/api/candidate/exams/{eid}/questions", tags=["candidate-portal"])
async def candidate_exam_questions(
    eid: int,
    user: User = Depends(require("candidate")),
    db: AsyncSession = Depends(get_db),
):
    """Candidate fetches MCQ questions for their exam (correct answer hidden)."""
    candidate = await _get_candidate_for_user(user, db)
    r = await db.execute(select(Exam).where(Exam.id == eid, Exam.candidate_id == candidate.id))
    if not r.scalar_one_or_none():
        raise HTTPException(404, "Exam not found or not assigned to you")
    qr = await db.execute(
        select(Question).where(Question.exam_id == eid).order_by(Question.order_num, Question.id)
    )
    return [{"id": q.id, "text": q.text,
             "option_a": q.option_a, "option_b": q.option_b,
             "option_c": q.option_c, "option_d": q.option_d,
             "marks": q.marks, "order_num": q.order_num}
            for q in qr.scalars().all()]


@app.post("/api/candidate/exams/{eid}/answer", tags=["candidate-portal"])
async def candidate_submit_answer(
    eid: int,
    body: AnswerSubmit,
    user: User = Depends(require("candidate")),
    db: AsyncSession = Depends(get_db),
):
    """Candidate submits/updates their answer to one question."""
    candidate = await _get_candidate_for_user(user, db)
    # Validate exam ownership
    er = await db.execute(select(Exam).where(Exam.id == eid, Exam.candidate_id == candidate.id))
    if not er.scalar_one_or_none():
        raise HTTPException(404, "Exam not found or not assigned to you")
    # Fetch question to know the correct answer
    qr = await db.execute(select(Question).where(Question.id == body.question_id, Question.exam_id == eid))
    question = qr.scalar_one_or_none()
    if not question:
        raise HTTPException(404, "Question not found")
    is_correct = body.chosen.lower() == question.correct.lower()
    # Upsert: delete previous answer for this question by this candidate, then insert
    await db.execute(
        delete(Answer).where(Answer.question_id == body.question_id,
                             Answer.candidate_id == candidate.id,
                             Answer.exam_id == eid)
    )
    ans = Answer(
        exam_id=eid, question_id=body.question_id,
        candidate_id=candidate.id, chosen=body.chosen.lower(),
        is_correct=is_correct,
    )
    db.add(ans)
    await db.commit()
    return {"is_correct": is_correct}


@app.get("/api/exams/{eid}/results", tags=["questions"])
async def exam_results(
    eid: int,
    _: User = Depends(require("admin", "teacher")),
    db: AsyncSession = Depends(get_db),
):
    """Aggregated MCQ scores per candidate for an exam."""
    qr = await db.execute(select(Question).where(Question.exam_id == eid))
    questions = qr.scalars().all()
    total_marks = sum(q.marks for q in questions)
    q_map = {q.id: q for q in questions}

    ar = await db.execute(select(Answer).where(Answer.exam_id == eid))
    answers = ar.scalars().all()

    per_candidate: dict[int, dict] = {}
    for ans in answers:
        cid = ans.candidate_id
        if cid not in per_candidate:
            per_candidate[cid] = {"candidate_id": cid, "score": 0, "total": total_marks, "answers": []}
        if ans.is_correct:
            q = q_map.get(ans.question_id)
            per_candidate[cid]["score"] += q.marks if q else 1
        per_candidate[cid]["answers"].append({
            "question_id": ans.question_id, "chosen": ans.chosen, "is_correct": ans.is_correct
        })

    return {"total_marks": total_marks, "results": list(per_candidate.values())}


# GUIDE 11a – Enrollment routes
@app.get("/api/exams/{eid}/enrollments", tags=["enrollments"])
async def list_enrollments(
    eid: int,
    _: User = Depends(require("admin", "teacher")),
    db: AsyncSession = Depends(get_db),
):
    r = await db.execute(select(ExamEnrollment).where(ExamEnrollment.exam_id == eid))
    enr = r.scalars().all()
    return [{"id": e.id, "exam_id": e.exam_id, "candidate_id": e.candidate_id,
             "started_at": e.started_at, "ended_at": e.ended_at,
             "risk_score": e.risk_score, "risk_level": e.risk_level,
             "score": e.score, "result": e.result}
            for e in enr]


@app.post("/api/exams/{eid}/enroll", tags=["enrollments"])
async def enroll_candidate(
    eid: int,
    candidate_id: int,
    _: User = Depends(require("admin", "teacher")),
    db: AsyncSession = Depends(get_db),
):
    """Enroll a candidate in an exam (creates an ExamEnrollment row)."""
    existing = await db.execute(
        select(ExamEnrollment).where(ExamEnrollment.exam_id == eid,
                                      ExamEnrollment.candidate_id == candidate_id)
    )
    if existing.scalar_one_or_none():
        raise HTTPException(409, "Candidate already enrolled")
    enr = ExamEnrollment(exam_id=eid, candidate_id=candidate_id)
    db.add(enr)
    await db.commit()
    await db.refresh(enr)
    return {"id": enr.id, "exam_id": enr.exam_id, "candidate_id": enr.candidate_id, "result": enr.result}


# GUIDE 13 – Frame relay endpoints (AI detector posts frames, dashboard fetches)
class FramePost(BaseModel):
    exam_id:      int
    candidate_id: int
    frame_b64:    str  # base64-encoded JPEG


@app.post("/api/internal/frame", tags=["frames"])
async def post_frame(body: FramePost):
    """AI detector POSTs latest webcam frame here (no auth – internal only)."""
    key = f"{body.exam_id}_{body.candidate_id}"
    latest_frames[key] = body.frame_b64
    return {"ok": True}


@app.get("/api/exams/{eid}/candidates/{cid}/frame", tags=["frames"])
async def get_frame(
    eid: int,
    cid: int,
    _: User = Depends(require("admin", "teacher")),
):
    """Dashboard fetches latest webcam frame for a candidate in an exam."""
    key = f"{eid}_{cid}"
    frame = latest_frames.get(key, "")
    return {"frame_b64": frame}

