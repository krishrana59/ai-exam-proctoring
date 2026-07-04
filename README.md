# AI Exam Proctoring System — v5 (Phase 1 + 2 + 3)

Full-stack AI-powered exam proctoring platform.

---

## Architecture

```
exam_monitor_v5.py          ←  CV detector  (Phase 1 + 2 + 3)
    │
    │  WebSocket  /ws/detector/{exam_id}
    ▼
backend/main.py             ←  FastAPI backend  (Phase 3)
    │                           SQLite / PostgreSQL
    │  WebSocket  /ws/admin
    ▼
frontend/src/App.jsx        ←  React dashboard  (Phase 3)
```

---

## Quick start (local, no Docker)

### 1 · Install dependencies

```bash
pip install -r requirements.txt
# Frontend
cd frontend && npm install
```

### 2 · Start the backend

```bash
uvicorn backend.main:app --reload --host 0.0.0.0 --port 8000
```

First startup prints:
```
[STARTUP] Default admin created → admin / admin123  (change this!)
```

API docs: http://localhost:8000/docs

### 3 · Start the React dashboard

```bash
cd frontend
echo "VITE_API_URL=http://localhost:8000" > .env.local
npm run dev
# Open http://localhost:5173
```

### 4 · Register a candidate face

```bash
python exam_monitor_v5.py --register-face alice
```

### 5 · Create an exam via the dashboard

Login → Exams → Create Exam → note the exam ID (e.g. `7`)

### 6 · Start the detector session

```bash
python exam_monitor_v5.py \
  --candidate alice \
  --exam-id 7 \
  --api-url http://localhost:8000
```

The detector connects to the backend over WebSocket.  Every violation appears
on the dashboard live within milliseconds.

---

## Docker (full stack)

```bash
docker compose up --build
```

- Dashboard: http://localhost:3000
- API:       http://localhost:8000/docs
- Login:     admin / admin123

---

## CLI flags (exam_monitor_v5.py)

| Flag | Default | Effect |
|------|---------|--------|
| `--candidate NAME` | `unknown` | Candidate identifier |
| `--exam-id N` | none | Link session to backend exam record |
| `--api-url URL` | `http://localhost:8000` | Backend URL |
| `--no-web` | off | Disable all Phase 3 networking |
| `--no-audio` | off | Disable audio monitoring |
| `--debug` | off | Show iris dots + head pose axes |
| `--register-face NAME` | — | Capture reference image and exit |

During a session:
- **ESC** — end session (auto-generates PDF + notifies backend)
- **R** — export PDF report immediately

---

## Environment variables (backend)

| Variable | Default | Description |
|----------|---------|-------------|
| `DATABASE_URL` | `sqlite+aiosqlite:///./examdb.sqlite` | DB connection string |
| `SECRET_KEY` | `CHANGE-ME-…` | JWT signing secret (32+ random bytes) |
| `EVIDENCE_DIR` | `./evidence` | Shared evidence folder |
| `CORS_ORIGINS` | `http://localhost:5173,http://localhost:3000` | Allowed browser origins |
| `TOKEN_EXPIRE_MINS` | `1440` | JWT lifetime (24 h) |

---

## REST API summary

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/api/auth/login` | — | Get JWT token |
| POST | `/api/auth/register` | admin | Create user |
| GET | `/api/auth/me` | any | Current user info |
| POST | `/api/candidates` | admin/teacher | Register candidate |
| GET | `/api/candidates` | admin/teacher | List candidates |
| GET | `/api/candidates/{id}` | any | Candidate detail |
| PUT | `/api/candidates/{id}` | admin/teacher | Update candidate |
| DELETE | `/api/candidates/{id}` | admin | Delete candidate |
| POST | `/api/exams` | admin/teacher | Create exam |
| GET | `/api/exams` | any | List exams |
| GET | `/api/exams/{id}` | any | Exam + violations |
| POST | `/api/exams/{id}/start` | admin/teacher | Mark exam started |
| POST | `/api/exams/{id}/end` | admin/teacher | End exam, compute risk |
| DELETE | `/api/exams/{id}` | admin | Delete exam |
| POST | `/api/violations` | open | Ingest violation (detector) |
| GET | `/api/violations` | any | List + filter violations |
| GET | `/api/evidence/{path}` | any | Serve evidence file |
| GET | `/api/reports/{id}` | any | Download PDF report |
| GET | `/api/stats` | admin/teacher | Dashboard stats |

WebSocket endpoints:
- `WS /ws/admin?token=<JWT>` — browser dashboard live feed
- `WS /ws/detector/{exam_id}` — detector subprocess pushes events

---

## File layout

```
proctoring/
├── exam_monitor_v5.py      ← unified Phase 1+2+3 detector
├── requirements.txt
├── docker-compose.yml
├── docker/
│   ├── Dockerfile.backend
│   └── Dockerfile.frontend
├── backend/
│   └── main.py             ← FastAPI backend
├── frontend/
│   └── src/
│       └── App.jsx         ← React dashboard
├── registered_faces/       ← candidate reference images
│   └── alice.jpg
├── evidence/               ← violation screenshots + clips
│   └── alice/
│       ├── exam_log.csv
│       ├── report_*.pdf
│       └── 20240615_143022_Phone_Violation/
│           ├── screenshot.jpg
│           └── clip.avi
└── data/                   ← SQLite DB (docker volume)
    └── examdb.sqlite
```

---

## Phase roadmap

| Phase | Status | Feature set |
|-------|--------|-------------|
| 1 | ✅ Done | Face auth · evidence (screenshot + clip) · risk score · PDF report |
| 2 | ✅ Done | Iris gaze · head pose · audio VAD · extended YOLO objects |
| 3 | ✅ Done | FastAPI · PostgreSQL · React · WebSocket live feed · Docker |
| 4 | Planned | Multi-camera · CCTV/IP cam · teacher live grid · cloud deploy |
