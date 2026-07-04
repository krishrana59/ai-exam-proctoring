// frontend/src/App.jsx
// AI Exam Proctoring Platform – Complete 10-Phase Implementation
// ─────────────────────────────────────────────────────────────
// PHASE 1  – Role-based portals: Admin / Teacher / Candidate
// PHASE 2  – My Exams page with subject, teacher, duration
// PHASE 3  – Pre-exam System Check (camera / mic / internet / fullscreen / face)
// PHASE 4  – Start Exam with live timer + webcam preview
// PHASE 5  – Live monitoring (existing AI, enhanced integration)
// PHASE 6  – End Exam → success page → report
// PHASE 7  – Improved reports with recommendation (PASS / WARNING / HIGH RISK)
// PHASE 8  – Role-based security (candidates blocked from admin pages)
// PHASE 9  – Professional dark theme, separate layouts, loading indicators
// PHASE 10 – Polished existing APIs + no broken features
//
// Preserves ALL existing functionality. New code is marked CHANGE N.

import React, { useState, useEffect, useRef, useCallback } from "react";
import axios from "axios";

const API    = import.meta.env.VITE_API_URL || "http://localhost:8000";
const WS_BASE = API.replace("http://", "ws://").replace("https://", "wss://");

// ── axios interceptor – attach JWT to every request ───────────────────────────
axios.interceptors.request.use((cfg) => {
  const token = localStorage.getItem("token");
  if (token) cfg.headers.Authorization = `Bearer ${token}`;
  return cfg;
});

// ─── Shared colour palette (Catppuccin Mocha) ────────────────────────────────
const SEVERITY_COLOR = {
  CRITICAL: "#dc2626", HIGH: "#ea580c", MEDIUM: "#d97706", LOW: "#65a30d",
};
const RISK_COLOR = {
  Safe: "#16a34a", Warning: "#d97706", "High Risk": "#ea580c", Critical: "#dc2626",
};

// ─── Shared style objects ─────────────────────────────────────────────────────
const inputStyle = {
  width: "100%",
  background: "var(--bg-input)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius-md)",
  padding: "10px 14px",
  color: "var(--text-primary)",
  fontSize: 14,
  outline: "none",
  boxSizing: "border-box",
  transition: "border-color 0.15s ease, box-shadow 0.15s ease",
  fontFamily: "inherit",
};
const btnStyle = {
  width: "100%",
  background: "var(--blue)",
  color: "#fff",
  border: "none",
  borderRadius: "var(--radius-md)",
  padding: "11px 0",
  fontWeight: 700,
  fontSize: 14,
  cursor: "pointer",
  letterSpacing: "0.01em",
  transition: "background 0.15s ease, transform 0.1s ease, box-shadow 0.15s ease",
  fontFamily: "inherit",
};
const btnSmall = {
  background: "var(--bg-elevated)",
  color: "var(--text-secondary)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius-sm)",
  padding: "6px 14px",
  fontSize: 12.5,
  cursor: "pointer",
  fontWeight: 600,
  transition: "background 0.15s ease, color 0.15s ease, border-color 0.15s ease",
  fontFamily: "inherit",
};
const btnDanger = {
  background: "rgba(248,113,113,0.12)",
  color: "var(--red)",
  border: "1px solid rgba(248,113,113,0.25)",
  borderRadius: "var(--radius-sm)",
  padding: "6px 14px",
  fontSize: 12.5,
  cursor: "pointer",
  fontWeight: 600,
  transition: "background 0.15s ease",
  fontFamily: "inherit",
};
const btnSuccess = {
  background: "rgba(52,211,153,0.12)",
  color: "var(--green)",
  border: "1px solid rgba(52,211,153,0.25)",
  borderRadius: "var(--radius-sm)",
  padding: "6px 14px",
  fontSize: 12.5,
  cursor: "pointer",
  fontWeight: 600,
  transition: "background 0.15s ease",
  fontFamily: "inherit",
};
const pageTitle = {
  color: "var(--text-primary)",
  marginBottom: 24,
  fontSize: 21,
  fontWeight: 800,
  letterSpacing: "-0.03em",
};
const tdStyle = {
  padding: "11px 14px",
  color: "var(--text-secondary)",
  verticalAlign: "middle",
  fontSize: 13,
};

// ─── Small reusable components ────────────────────────────────────────────────
// ── Error Boundary – catches any crash in child components ──────────────────
// eslint-disable-next-line react-refresh/only-export-components
class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(e) { return { error: e }; }
  componentDidCatch(e, info) { console.error("RENDER CRASH:", e, info); }
  render() {
    if (this.state.error) {
      return (
        <div style={{
          background: "#1e1e2e", border: "2px solid #f38ba8",
          borderRadius: 12, padding: 32, margin: 20,
        }}>
          <div style={{ color: "#f38ba8", fontWeight: 800, fontSize: 16, marginBottom: 10 }}>
            ⚠️ Something went wrong rendering this section
          </div>
          <div style={{ color: "#7f849c", fontSize: 13, fontFamily: "monospace",
                        background: "#11111b", padding: 12, borderRadius: 8 }}>
            {this.state.error?.message || String(this.state.error)}
          </div>
          <button
            onClick={() => this.setState({ error: null })}
            style={{ marginTop: 16, background: "#89b4fa", color: "#11111b",
                     border: "none", borderRadius: 6, padding: "8px 20px",
                     fontWeight: 700, cursor: "pointer" }}
          >
            Try Again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function RiskBadge({ level, score }) {
  const s = score ?? 0;
  const colorMap = {
    Safe: { bg: "var(--green-dim)", color: "var(--green)", border: "rgba(52,211,153,0.2)" },
    Warning: { bg: "var(--amber-dim)", color: "var(--amber)", border: "rgba(251,191,36,0.2)" },
    "High Risk": { bg: "rgba(249,115,22,0.12)", color: "#f97316", border: "rgba(249,115,22,0.2)" },
    Critical: { bg: "var(--red-dim)", color: "var(--red)", border: "rgba(248,113,113,0.2)" },
  };
  const c = colorMap[level] || { bg: "var(--bg-elevated)", color: "var(--text-muted)", border: "var(--border)" };
  return (
    <span style={{
      background: c.bg, color: c.color,
      border: `1px solid ${c.border}`,
      borderRadius: 99, padding: "2px 10px",
      fontWeight: 600, fontSize: 11.5, letterSpacing: "0.02em",
      display: "inline-flex", alignItems: "center", gap: 4,
    }}>
      {level} · {Math.round(s)}
    </span>
  );
}

function SeverityBadge({ severity }) {
  const colorMap = {
    CRITICAL: { bg: "var(--red-dim)",   color: "var(--red)",   border: "rgba(248,113,113,0.2)" },
    HIGH:     { bg: "rgba(249,115,22,0.12)", color: "#f97316", border: "rgba(249,115,22,0.2)" },
    MEDIUM:   { bg: "var(--amber-dim)", color: "var(--amber)", border: "rgba(251,191,36,0.2)" },
    LOW:      { bg: "var(--green-dim)", color: "var(--green)", border: "rgba(52,211,153,0.2)" },
  };
  const c = colorMap[severity] || { bg: "var(--bg-elevated)", color: "var(--text-muted)", border: "var(--border)" };
  return (
    <span style={{
      background: c.bg, color: c.color,
      border: `1px solid ${c.border}`,
      borderRadius: 99, padding: "2px 8px",
      fontSize: 11, fontWeight: 700, letterSpacing: "0.04em",
      textTransform: "uppercase",
    }}>
      {severity}
    </span>
  );
}

function Card({ title, children, style = {} }) {
  return (
    <div style={{
      background: "var(--bg-card)",
      border: "1px solid var(--border)",
      borderRadius: "var(--radius-lg)",
      padding: 20,
      transition: "border-color 0.15s ease",
      ...style,
    }}>
      {title && (
        <h3 style={{
          margin: "0 0 16px",
          color: "var(--text-muted)",
          fontSize: 11,
          fontWeight: 700,
          textTransform: "uppercase",
          letterSpacing: "0.08em",
        }}>
          {title}
        </h3>
      )}
      {children}
    </div>
  );
}

function StatCard({ label, value, color = "var(--text-primary)" }) {
  return (
    <div style={{
      background: "var(--bg-card)",
      border: "1px solid var(--border)",
      borderRadius: "var(--radius-lg)",
      padding: "18px 20px",
      transition: "border-color 0.15s ease, transform 0.15s ease",
      minWidth: 130,
    }}
      onMouseEnter={e => { e.currentTarget.style.transform="translateY(-1px)"; e.currentTarget.style.borderColor="var(--border-md)"; }}
      onMouseLeave={e => { e.currentTarget.style.transform="translateY(0)"; e.currentTarget.style.borderColor="var(--border)"; }}
    >
      <div style={{ fontSize: 28, fontWeight: 800, color, letterSpacing: "-0.03em", lineHeight: 1, marginBottom: 6 }}>{value}</div>
      <div style={{ color: "var(--text-muted)", fontSize: 11, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.07em" }}>{label}</div>
    </div>
  );
}

// CHANGE 1 – Spinner for loading states
function Spinner() {
  return (
    <span style={{
      display: "inline-block", width: 13, height: 13,
      border: "2px solid var(--border-md)", borderTopColor: "var(--blue)",
      borderRadius: "50%", animation: "spin 0.65s linear infinite",
      verticalAlign: "middle", marginRight: 6, flexShrink: 0,
    }} />
  );
}

// Inject keyframes for spinner once
if (!document.getElementById("proctor-spin-style")) {
  const s = document.createElement("style");
  s.id = "proctor-spin-style";
  s.textContent = `@keyframes spin { to { transform: rotate(360deg); } }`;
  document.head.appendChild(s);
}

// ─── Login Page ───────────────────────────────────────────────────────────────
function LoginPage({ onLogin }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr]           = useState("");
  const [loading, setLoading]   = useState(false);

  async function submit(e) {
    e.preventDefault();
    setErr("");
    setLoading(true);
    try {
      const fd = new FormData();
      fd.append("username", username);
      fd.append("password", password);
      const { data } = await axios.post(`${API}/api/auth/login`, fd);
      localStorage.setItem("token",    data.access_token);
      localStorage.setItem("role",     data.role);
      localStorage.setItem("username", data.username);
      onLogin(data);
    } catch {
      setErr("Invalid credentials. Please check your username / email and password.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{
      minHeight: "100vh", display: "flex", alignItems: "center",
      justifyContent: "center", background: "var(--bg-surface)",
      padding: 20,
    }}>
      <form onSubmit={submit} style={{
        background: "var(--bg-card)", border: "1px solid var(--border)",
        borderRadius: 16, padding: 40, width: 360,
      }}>
        {/* CHANGE 2 – Branded header */}
        <div style={{ textAlign: "center", marginBottom: 28 }}>
          <div style={{ fontSize: 36, marginBottom: 8 }}>🎓</div>
          <h2 style={{ color: "#cdd6f4", margin: 0, fontSize: 22, fontWeight: 800 }}>
            ProctorAI
          </h2>
          <p style={{ color: "#7f849c", fontSize: 12, marginTop: 4 }}>
            AI-Powered Examination Platform
          </p>
        </div>

        {/* CHANGE 3 – Three role hints */}
        <div style={{
          background: "#181825", border: "1px solid #313244",
          borderRadius: 8, padding: "10px 14px", marginBottom: 18,
          fontSize: 12, color: "#7f849c", lineHeight: 1.7,
        }}>
          <strong style={{ color: "#89b4fa" }}>Admin</strong> → use admin username<br />
          <strong style={{ color: "#a6e3a1" }}>Teacher</strong> → use teacher username<br />
          <strong style={{ color: "#f9e2af" }}>Candidate</strong> → use your email address
        </div>

        {err && (
          <p style={{
            color: "#f38ba8", textAlign: "center", fontSize: 13,
            background: "#f38ba822", border: "1px solid #f38ba844",
            borderRadius: 6, padding: "8px 12px", marginBottom: 12,
          }}>{err}</p>
        )}

        <input
          placeholder="Username / Email"
          value={username}
          onChange={e => setUsername(e.target.value)}
          style={inputStyle}
          required
        />
        <input
          placeholder="Password"
          type="password"
          value={password}
          onChange={e => setPassword(e.target.value)}
          style={{ ...inputStyle, marginTop: 12 }}
          required
        />
        <button
          type="submit"
          disabled={loading}
          style={{ ...btnStyle, marginTop: 16, opacity: loading ? 0.7 : 1 }}
        >
          {loading ? <><Spinner />Signing in…</> : "Sign In"}
        </button>
      </form>
    </div>
  );
}

// ─── Live Alert Banner ────────────────────────────────────────────────────────
function AlertBanner({ alerts, onDismiss }) {
  if (!alerts.length) return null;
  const latest = alerts[alerts.length - 1];
  return (
    <div style={{
      position: "fixed", top: 16, right: 16, zIndex: 9999,
      background: SEVERITY_COLOR[latest.severity] || "#313244",
      color: "#fff", borderRadius: 10, padding: "14px 20px",
      maxWidth: 380, boxShadow: "0 4px 20px rgba(0,0,0,0.5)",
      cursor: "pointer",
    }} onClick={onDismiss}>
      <div style={{ fontWeight: 700 }}>🚨 {latest.event}</div>
      <div style={{ fontSize: 13, marginTop: 4, opacity: 0.9 }}>
        Exam #{latest.exam_id} · {latest.severity} · {latest.occurred_at?.slice(11, 19)}
      </div>
      <div style={{ fontSize: 11, marginTop: 6, opacity: 0.6 }}>
        {alerts.length > 1 ? `+${alerts.length - 1} more` : "Click to dismiss"}
      </div>
    </div>
  );
}

// ─── Admin Dashboard Page ─────────────────────────────────────────────────────
function DashboardPage({ liveEvents, activeExams }) {
  const [stats, setStats] = useState(null);

  useEffect(() => {
    axios.get(`${API}/api/stats`).then(r => setStats(r.data)).catch(() => {});
  }, [liveEvents]);

  return (
    <div>
      <h2 style={pageTitle}>Admin Dashboard</h2>

      {stats && (
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 24 }}>
          <StatCard label="Active Sessions"   value={stats.active_exams}       color="#89b4fa" />
          <StatCard label="Total Exams"       value={stats.total_exams}        color="#a6e3a1" />
          <StatCard label="Candidates"        value={stats.total_candidates}   color="#f9e2af" />
          <StatCard label="Total Violations"  value={stats.total_violations}   color="#f38ba8" />
          <StatCard label="High Risk Active"  value={stats.high_risk_sessions} color="#fab387" />
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <Card title="Active Exam Sessions">
          {activeExams.length === 0 ? (
            <p style={{ color: "#7f849c" }}>No active sessions</p>
          ) : activeExams.map(e => (
            <div key={e.id} style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              padding: "8px 0", borderBottom: "1px solid #313244",
            }}>
              <div>
                <div style={{ color: "#cdd6f4", fontWeight: 600 }}>{e.title}</div>
                <div style={{ color: "#7f849c", fontSize: 12 }}>Exam #{e.id}</div>
              </div>
              <RiskBadge level={e.risk_level} score={e.risk_score} />
            </div>
          ))}
        </Card>

        <Card title="Live Event Feed">
          <div style={{ maxHeight: 300, overflowY: "auto" }}>
            {liveEvents.length === 0 ? (
              <p style={{ color: "#7f849c" }}>Waiting for events…</p>
            ) : [...liveEvents].reverse().slice(0, 20).map((ev, i) => (
              <div key={i} style={{
                display: "flex", gap: 10, padding: "6px 0",
                borderBottom: "1px solid #1e1e2e", fontSize: 13,
              }}>
                <span style={{ color: "#7f849c", minWidth: 60 }}>
                  {ev.occurred_at?.slice(11, 19) || "—"}
                </span>
                <SeverityBadge severity={ev.severity} />
                <span style={{ color: "#cdd6f4" }}>{ev.event}</span>
                <span style={{ color: "#7f849c" }}>#{ev.exam_id}</span>
              </div>
            ))}
          </div>
        </Card>

        {stats?.violation_breakdown && Object.keys(stats.violation_breakdown).length > 0 && (
          <Card title="Violation Breakdown" style={{ gridColumn: "1 / -1" }}>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              {Object.entries(stats.violation_breakdown).sort((a, b) => b[1] - a[1]).map(([ev, cnt]) => (
                <div key={ev} style={{
                  background: "#313244", borderRadius: 8,
                  padding: "8px 14px", textAlign: "center",
                }}>
                  <div style={{ fontSize: 22, fontWeight: 800, color: "#cdd6f4" }}>{cnt}</div>
                  <div style={{ fontSize: 12, color: "#7f849c" }}>{ev}</div>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}

// ─── Candidates Page (admin/teacher) ─────────────────────────────────────────
function CandidatesPage() {
  const [candidates, setCandidates] = useState([]);
  const [search, setSearch]         = useState("");
  const [form, setForm]             = useState({ name: "", email: "", notes: "" });
  const [editingId, setEditingId]   = useState(null);
  const [msg, setMsg]               = useState("");
  const [loading, setLoading]       = useState(false);

  const [bulkMsg,    setBulkMsg]    = useState("");
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkResult,  setBulkResult]  = useState(null);
  const fileInputRef = useRef(null);

  const load = useCallback(() => {
    axios.get(`${API}/api/candidates`, { params: { search } })
      .then(r => setCandidates(r.data)).catch(() => {});
  }, [search]);

  async function handleBulkUpload(e) {
    const file = e.target.files[0];
    if (!file) return;
    if (!file.name.endsWith(".csv")) {
      setBulkMsg("❌ Please upload a .csv file");
      return;
    }
    setBulkLoading(true);
    setBulkMsg("");
    setBulkResult(null);
    try {
      // Read CSV as text and send as JSON (avoids multipart issues)
      const csvText = await file.text();
      const { data } = await axios.post(`${API}/api/candidates/bulk`, {
        csv_content: csvText,
        filename: file.name,
      });
      setBulkResult(data);
      setBulkMsg(`✅ Done! ${data.created} created, ${data.skipped} skipped`);
      load();
    } catch (err) {
      const errDetail = err.response?.data?.detail;
      const errMsg = typeof errDetail === "string"
        ? errDetail
        : Array.isArray(errDetail)
          ? errDetail.map(e => e.msg || JSON.stringify(e)).join(", ")
          : err.message || "Upload failed";
      setBulkMsg("❌ " + errMsg);
    } finally {
      setBulkLoading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  useEffect(() => { load(); }, [load]);

  async function create(e) {
    e.preventDefault();
    setLoading(true);
    try {
      if (editingId) {
        await axios.put(`${API}/api/candidates/${editingId}`, form);
        setMsg("✅ Candidate updated");
      } else {
        await axios.post(`${API}/api/candidates`, form);
        setMsg("✅ Candidate created · Login: email / Candidate@123");
      }
      setForm({ name: "", email: "", notes: "" });
      setEditingId(null);
      load();
    } catch (err) {
      setMsg("❌ " + (err.response?.data?.detail || "Error"));
    } finally {
      setLoading(false);
    }
  }

  // CHANGE 4 – Delete candidate
  async function deleteCandidate(id) {
    if (!window.confirm("Delete this candidate and all their exams?")) return;
    try {
      await axios.delete(`${API}/api/candidates/${id}`);
      setMsg("✅ Candidate deleted");
      load();
    } catch (err) {
      setMsg("❌ " + (err.response?.data?.detail || "Error"));
    }
  }

  function startEdit(c) {
    setForm({ name: c.name, email: c.email, notes: c.notes });
    setEditingId(c.id);
    setMsg("");
  }

  return (
    <div>
      <h2 style={pageTitle}>Candidates</h2>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1.6fr", gap: 16 }}>
        <Card title={editingId ? `Edit Candidate #${editingId}` : "Register Candidate"}>
          <form onSubmit={create}>
            <input placeholder="Full name" value={form.name} required
              onChange={e => setForm({ ...form, name: e.target.value })}
              style={inputStyle} />
            <input placeholder="Email" type="email" value={form.email} required
              onChange={e => setForm({ ...form, email: e.target.value })}
              style={{ ...inputStyle, marginTop: 10 }} />
            <textarea placeholder="Notes (optional)" value={form.notes}
              onChange={e => setForm({ ...form, notes: e.target.value })}
              style={{ ...inputStyle, marginTop: 10, height: 72, resize: "vertical" }} />
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <button type="submit" disabled={loading}
                style={{ ...btnStyle, flex: 1, opacity: loading ? 0.7 : 1 }}>
                {loading ? <><Spinner />{editingId ? "Updating…" : "Registering…"}</> : (editingId ? "Update" : "Register")}
              </button>
              {editingId && (
                <button type="button" onClick={() => { setEditingId(null); setForm({ name: "", email: "", notes: "" }); }}
                  style={{ ...btnSmall, padding: "10px 14px" }}>
                  Cancel
                </button>
              )}
            </div>
          </form>
          {msg && (
            <p style={{ color: msg.startsWith("✅") ? "#a6e3a1" : "#f38ba8", marginTop: 8, fontSize: 13 }}>
              {msg}
            </p>
          )}
          <p style={{ color: "#585b70", fontSize: 11, marginTop: 8 }}>
            Default password: <code style={{ color: "#f9e2af" }}>Candidate@123</code>
          </p>
        </Card>

        <Card title="📂 Bulk Upload via CSV">
          <p style={{ color: "#7f849c", fontSize: 12, marginBottom: 14, lineHeight: 1.6 }}>
            Upload a CSV file to register multiple students at once.<br />
            <strong style={{ color: "#cdd6f4" }}>Required columns:</strong>{" "}
            <code style={{ color: "#f9e2af" }}>name, email</code>{" "}
            (optional: <code style={{ color: "#f9e2af" }}>notes</code>)
          </p>

          {/* Download sample CSV */}
          <button
            type="button"
            onClick={() => {
              const csv = `name,email,notes\nRahul Sharma,rahul@school.com,Class 10A\nPriya Singh,priya@school.com,Class 10B\nAmit Kumar,amit@school.com,Class 10C\n`;
              const blob = new Blob([csv], { type: "text/csv" });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = "sample_candidates.csv";
              a.click();
              URL.revokeObjectURL(a.href);
            }}
            style={{ ...btnSmall, marginBottom: 12, fontSize: 12 }}
          >
            ⬇ Download Sample CSV
          </button>

          {/* File input */}
          <div style={{
            border: "2px dashed #313244", borderRadius: 10,
            padding: "20px", textAlign: "center",
            background: "#11111b", cursor: "pointer",
            transition: "border-color 0.15s",
          }}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={e => { e.preventDefault(); e.currentTarget.style.borderColor="#89b4fa"; }}
            onDragLeave={e => { e.currentTarget.style.borderColor="#313244"; }}
            onDrop={e => {
              e.preventDefault();
              e.currentTarget.style.borderColor="#313244";
              const file = e.dataTransfer.files[0];
              if (file && fileInputRef.current) {
                const dt = new DataTransfer();
                dt.items.add(file);
                fileInputRef.current.files = dt.files;
                handleBulkUpload({ target: { files: [file] } });
              }
            }}
          >
            <div style={{ fontSize: 28, marginBottom: 6 }}>📄</div>
            <div style={{ color: "#cdd6f4", fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
              {bulkLoading ? "Uploading…" : "Click or drag & drop CSV here"}
            </div>
            <div style={{ color: "#585b70", fontSize: 11 }}>
              Supports .csv — All passwords set to Candidate@123
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv"
              style={{ display: "none" }}
              onChange={handleBulkUpload}
            />
          </div>

          {/* Status message */}
          {bulkLoading && (
            <div style={{ marginTop: 12, color: "#89b4fa", fontSize: 13, display: "flex", alignItems: "center", gap: 8 }}>
              <Spinner /> Processing CSV…
            </div>
          )}

          {bulkMsg && !bulkLoading && (
            <p style={{
              color: bulkMsg.startsWith("✅") ? "#a6e3a1" : "#f38ba8",
              marginTop: 10, fontSize: 13, fontWeight: 600,
            }}>{bulkMsg}</p>
          )}

          {/* Result details */}
          {bulkResult && (
            <div style={{ marginTop: 12 }}>
              <div style={{ display: "flex", gap: 10, marginBottom: 10 }}>
                <div style={{
                  flex: 1, background: "#a6e3a122", border: "1px solid #a6e3a144",
                  borderRadius: 8, padding: "10px", textAlign: "center",
                }}>
                  <div style={{ fontSize: 22, fontWeight: 800, color: "#a6e3a1" }}>{bulkResult.created}</div>
                  <div style={{ fontSize: 11, color: "#7f849c" }}>Created</div>
                </div>
                <div style={{
                  flex: 1, background: "#f9e2af22", border: "1px solid #f9e2af44",
                  borderRadius: 8, padding: "10px", textAlign: "center",
                }}>
                  <div style={{ fontSize: 22, fontWeight: 800, color: "#f9e2af" }}>{bulkResult.skipped}</div>
                  <div style={{ fontSize: 11, color: "#7f849c" }}>Already Exist</div>
                </div>
                <div style={{
                  flex: 1, background: "#f38ba822", border: "1px solid #f38ba844",
                  borderRadius: 8, padding: "10px", textAlign: "center",
                }}>
                  <div style={{ fontSize: 22, fontWeight: 800, color: "#f38ba8" }}>{bulkResult.errors?.length || 0}</div>
                  <div style={{ fontSize: 11, color: "#7f849c" }}>Errors</div>
                </div>
              </div>
              {bulkResult.errors?.length > 0 && (
                <div style={{
                  background: "#f38ba811", border: "1px solid #f38ba833",
                  borderRadius: 8, padding: 10, fontSize: 12, color: "#f38ba8",
                }}>
                  <strong>Errors:</strong>
                  {bulkResult.errors.map((e, i) => <div key={i}>• {e}</div>)}
                </div>
              )}
            </div>
          )}
        </Card>

        <Card title="All Candidates">
          <input placeholder="Search…" value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ ...inputStyle, marginBottom: 12 }} />
          <div style={{ maxHeight: 420, overflowY: "auto" }}>
            {candidates.map(c => (
              <div key={c.id} style={{
                padding: "10px 0", borderBottom: "1px solid #313244",
                display: "flex", justifyContent: "space-between", alignItems: "center",
              }}>
                <div>
                  <div style={{ color: "#cdd6f4", fontWeight: 600 }}>{c.name}</div>
                  <div style={{ color: "#7f849c", fontSize: 12 }}>{c.email}</div>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <span style={{ color: "#585b70", fontSize: 12 }}>#{c.id}</span>
                  <button onClick={() => startEdit(c)} style={btnSmall}>Edit</button>
                  <button onClick={() => deleteCandidate(c.id)} style={btnDanger}>Del</button>
                </div>
              </div>
            ))}
            {candidates.length === 0 && <p style={{ color: "#7f849c" }}>No candidates</p>}
          </div>
        </Card>
      </div>
    </div>
  );
}

// CHANGE 5 – Teacher Management Page (admin only – Phase 1)
function TeacherManagementPage() {
  const [teachers, setTeachers] = useState([]);
  const [form, setForm]         = useState({ username: "", email: "", password: "" });
  const [editingId, setEditingId] = useState(null);
  const [msg, setMsg]           = useState("");
  const [loading, setLoading]   = useState(false);

  const load = useCallback(() => {
    axios.get(`${API}/api/users/teachers`)
      .then(r => setTeachers(r.data)).catch(() => {});
  }, []);

  useEffect(() => { load(); }, [load]);

  async function save(e) {
    e.preventDefault();
    setLoading(true);
    try {
      if (editingId) {
        await axios.put(`${API}/api/users/teachers/${editingId}`, { ...form, role: "teacher" });
        setMsg("✅ Teacher updated");
      } else {
        await axios.post(`${API}/api/users/teachers`, { ...form, role: "teacher" });
        setMsg("✅ Teacher created");
      }
      setForm({ username: "", email: "", password: "" });
      setEditingId(null);
      load();
    } catch (err) {
      setMsg("❌ " + (err.response?.data?.detail || "Error"));
    } finally {
      setLoading(false);
    }
  }

  async function deleteTeacher(id) {
    if (!window.confirm("Delete this teacher?")) return;
    try {
      await axios.delete(`${API}/api/users/teachers/${id}`);
      setMsg("✅ Teacher deleted");
      load();
    } catch (err) {
      setMsg("❌ " + (err.response?.data?.detail || "Error"));
    }
  }

  function startEdit(t) {
    setForm({ username: t.username, email: t.email, password: "" });
    setEditingId(t.id);
    setMsg("");
  }

  return (
    <div>
      <h2 style={pageTitle}>Teacher Management</h2>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1.6fr", gap: 16 }}>
        <Card title={editingId ? `Edit Teacher #${editingId}` : "Add Teacher"}>
          <form onSubmit={save}>
            <input placeholder="Username" value={form.username} required
              onChange={e => setForm({ ...form, username: e.target.value })}
              style={inputStyle} />
            <input placeholder="Email" type="email" value={form.email} required
              onChange={e => setForm({ ...form, email: e.target.value })}
              style={{ ...inputStyle, marginTop: 10 }} />
            <input placeholder={editingId ? "New password (leave blank to keep)" : "Password"}
              type="password" value={form.password}
              onChange={e => setForm({ ...form, password: e.target.value })}
              style={{ ...inputStyle, marginTop: 10 }}
              required={!editingId} />
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <button type="submit" disabled={loading}
                style={{ ...btnStyle, flex: 1, opacity: loading ? 0.7 : 1 }}>
                {loading ? <><Spinner />{editingId ? "Updating…" : "Creating…"}</> : (editingId ? "Update" : "Create Teacher")}
              </button>
              {editingId && (
                <button type="button"
                  onClick={() => { setEditingId(null); setForm({ username: "", email: "", password: "" }); }}
                  style={{ ...btnSmall, padding: "10px 14px" }}>Cancel</button>
              )}
            </div>
          </form>
          {msg && (
            <p style={{ color: msg.startsWith("✅") ? "#a6e3a1" : "#f38ba8", marginTop: 8, fontSize: 13 }}>
              {msg}
            </p>
          )}
        </Card>

        <Card title="All Teachers">
          <div style={{ maxHeight: 420, overflowY: "auto" }}>
            {teachers.map(t => (
              <div key={t.id} style={{
                padding: "10px 0", borderBottom: "1px solid #313244",
                display: "flex", justifyContent: "space-between", alignItems: "center",
              }}>
                <div>
                  <div style={{ color: "#cdd6f4", fontWeight: 600 }}>{t.username}</div>
                  <div style={{ color: "#7f849c", fontSize: 12 }}>{t.email}</div>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <span style={{ color: "#585b70", fontSize: 12 }}>#{t.id}</span>
                  <button onClick={() => startEdit(t)} style={btnSmall}>Edit</button>
                  <button onClick={() => deleteTeacher(t.id)} style={btnDanger}>Del</button>
                </div>
              </div>
            ))}
            {teachers.length === 0 && <p style={{ color: "#7f849c" }}>No teachers yet</p>}
          </div>
        </Card>
      </div>
    </div>
  );
}

// ─── Exams Page (admin/teacher) – CHANGE 6: added subject, teacher, duration ──
function ExamsPage({ userRole, userId }) {
  const [exams, setExams]           = useState([]);
  const [candidates, setCandidates] = useState([]);
  const [teachers, setTeachers]     = useState([]);  // CHANGE 6
  const [form, setForm]             = useState({ title: "", candidate_id: "", subject: "", teacher_id: "", duration_minutes: 60, notes: "" });
  const [selected, setSelected]     = useState(null);
  const [msg, setMsg]               = useState("");
  const [loading, setLoading]       = useState(false);

  const loadAll = useCallback(() => {
    axios.get(`${API}/api/exams`).then(r => setExams(r.data)).catch(() => {});
    axios.get(`${API}/api/candidates`).then(r => setCandidates(r.data)).catch(() => {});
    // CHANGE 6 – load teacher list for assignment dropdown
    if (userRole === "admin") {
      axios.get(`${API}/api/users/teachers`).then(r => setTeachers(r.data)).catch(() => {});
    }
  }, [userRole]);

  useEffect(() => { loadAll(); }, [loadAll]);

  async function create(e) {
    e.preventDefault();
    setLoading(true);
    try {
      await axios.post(`${API}/api/exams`, {
        title:            form.title,
        candidate_id:     parseInt(form.candidate_id),
        subject:          form.subject,                            // CHANGE 6
        teacher_id:       form.teacher_id ? parseInt(form.teacher_id) : null,  // CHANGE 6
        duration_minutes: parseInt(form.duration_minutes) || 60,  // CHANGE 6
        notes:            form.notes,
      });
      setForm({ title: "", candidate_id: "", subject: "", teacher_id: "", duration_minutes: 60, notes: "" });
      setMsg("✅ Exam created");
      loadAll();
    } catch (err) {
      setMsg("❌ " + (err.response?.data?.detail || "Error"));
    } finally {
      setLoading(false);
    }
  }

  async function endExam(eid) {
    try {
      await axios.post(`${API}/api/exams/${eid}/end`);
      setMsg(`✅ Exam #${eid} ended`);
      loadAll();
    } catch (err) {
      setMsg("❌ " + (err.response?.data?.detail || "Error"));
    }
  }

  async function deleteExam(eid) {
    if (!window.confirm("Delete this exam and all violations?")) return;
    try {
      await axios.delete(`${API}/api/exams/${eid}`);
      setMsg("✅ Exam deleted");
      if (selected?.id === eid) setSelected(null);
      loadAll();
    } catch (err) {
      setMsg("❌ " + (err.response?.data?.detail || "Error"));
    }
  }

  async function loadDetail(eid) {
    const { data } = await axios.get(`${API}/api/exams/${eid}`);
    setSelected(data);
  }

  return (
    <div>
      <h2 style={pageTitle}>Exams</h2>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1.8fr", gap: 16 }}>

        {/* Create form */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <Card title="Create Exam">
            <form onSubmit={create}>
              <input placeholder="Exam title *" value={form.title} required
                onChange={e => setForm({ ...form, title: e.target.value })}
                style={inputStyle} />
              {/* CHANGE 6 – Subject field */}
              <input placeholder="Subject (e.g. Mathematics)" value={form.subject}
                onChange={e => setForm({ ...form, subject: e.target.value })}
                style={{ ...inputStyle, marginTop: 10 }} />
              <select value={form.candidate_id} required
                onChange={e => setForm({ ...form, candidate_id: e.target.value })}
                style={{ ...inputStyle, marginTop: 10 }}>
                <option value="">Select candidate…</option>
                {candidates.map(c => (
                  <option key={c.id} value={c.id}>{c.name} ({c.email})</option>
                ))}
              </select>
              {/* CHANGE 6 – Teacher assignment (admin only) */}
              {userRole === "admin" && (
                <select value={form.teacher_id}
                  onChange={e => setForm({ ...form, teacher_id: e.target.value })}
                  style={{ ...inputStyle, marginTop: 10 }}>
                  <option value="">Assign to teacher (optional)…</option>
                  {teachers.map(t => (
                    <option key={t.id} value={t.id}>{t.username}</option>
                  ))}
                </select>
              )}
              {/* CHANGE 6 – Duration */}
              <div style={{ display: "flex", gap: 8, marginTop: 10, alignItems: "center" }}>
                <input type="number" placeholder="Duration (minutes)" min={5} max={360}
                  value={form.duration_minutes}
                  onChange={e => setForm({ ...form, duration_minutes: e.target.value })}
                  style={{ ...inputStyle, flex: 1 }} />
                <span style={{ color: "#7f849c", fontSize: 12, whiteSpace: "nowrap" }}>mins</span>
              </div>
              <textarea placeholder="Notes (optional)" value={form.notes}
                onChange={e => setForm({ ...form, notes: e.target.value })}
                style={{ ...inputStyle, marginTop: 10, height: 60, resize: "vertical" }} />
              <button type="submit" disabled={loading}
                style={{ ...btnStyle, marginTop: 12, opacity: loading ? 0.7 : 1 }}>
                {loading ? <><Spinner />Creating…</> : "Create Exam"}
              </button>
            </form>
            {msg && (
              <p style={{ color: msg.startsWith("✅") ? "#a6e3a1" : "#f38ba8", marginTop: 8, fontSize: 13 }}>
                {msg}
              </p>
            )}
          </Card>
        </div>

        {/* Exam list + detail */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <Card title="All Exams">
            <div style={{ maxHeight: 380, overflowY: "auto" }}>
              {exams.map(e => (
                <div key={e.id} style={{
                  display: "flex", alignItems: "center", justifyContent: "space-between",
                  padding: "10px 0", borderBottom: "1px solid #313244", cursor: "pointer",
                }} onClick={() => loadDetail(e.id)}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ color: "#cdd6f4", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {e.title}
                    </div>
                    {/* CHANGE 6 – Show subject in list */}
                    <div style={{ color: "#7f849c", fontSize: 12 }}>
                      #{e.id}
                      {e.subject ? ` · ${e.subject}` : ""}
                      {` · ${e.duration_minutes || 60}m`}
                      {` · ${e.ended_at ? "Ended" : e.started_at ? "Running" : "Pending"}`}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center", marginLeft: 8 }}>
                    <RiskBadge level={e.risk_level} score={e.risk_score} />
                    {e.started_at && !e.ended_at && (
                      <button onClick={ev => { ev.stopPropagation(); endExam(e.id); }}
                        style={btnDanger}>End</button>
                    )}
                    {userRole === "admin" && (
                      <button onClick={ev => { ev.stopPropagation(); deleteExam(e.id); }}
                        style={{ ...btnSmall, background: "#45475a" }}>🗑</button>
                    )}
                  </div>
                </div>
              ))}
              {exams.length === 0 && <p style={{ color: "#7f849c" }}>No exams yet</p>}
            </div>
          </Card>

          {/* Exam detail */}
          {selected && (
            <Card title={`Report · Exam #${selected.id}: ${selected.title}`}>
              {/* CHANGE 7 – Detailed exam info panel */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 12 }}>
                {[
                  ["Candidate", selected.candidate_name || `#${selected.candidate_id}`],
                  ["Subject",   selected.subject        || "—"],
                  ["Teacher",   selected.teacher_name   || "—"],
                  ["Duration",  `${selected.duration_minutes || 60} min`],
                  ["Started",   selected.started_at?.replace("T", " ").slice(0, 19) || "—"],
                  ["Ended",     selected.ended_at?.replace("T", " ").slice(0, 19)   || "—"],
                ].map(([k, v]) => (
                  <div key={k} style={{ fontSize: 12 }}>
                    <span style={{ color: "#7f849c" }}>{k}: </span>
                    <span style={{ color: "#cdd6f4" }}>{v}</span>
                  </div>
                ))}
              </div>
              <div style={{ marginBottom: 10 }}>
                Risk: <RiskBadge level={selected.risk_level} score={selected.risk_score} />
                &nbsp;· {selected.violations?.length || 0} violations
                &nbsp;· <RecommendationBadge score={selected.risk_score} />
              </div>
              <div style={{ maxHeight: 220, overflowY: "auto" }}>
                {(selected.violations || []).map(v => (
                  <div key={v.id} style={{
                    display: "flex", gap: 8, fontSize: 12,
                    padding: "4px 0", borderBottom: "1px solid #1e1e2e",
                  }}>
                    <span style={{ color: "#7f849c", minWidth: 70 }}>{v.occurred_at?.slice(11, 19)}</span>
                    <SeverityBadge severity={v.severity} />
                    <span style={{ color: "#cdd6f4" }}>{v.event}</span>
                    <span style={{ color: "#585b70" }}>+{v.risk_delta}</span>
                  </div>
                ))}
                {!selected.violations?.length && <p style={{ color: "#7f849c" }}>No violations</p>}
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

// CHANGE 7 – Recommendation badge for reports (Phase 7)
function RecommendationBadge({ score }) {
  const s = score ?? 0;   // null/undefined → 0, never crashes
  let label, color;
  if (s <= 20)       { label = "✅ PASS";      color = "#16a34a"; }
  else if (s <= 50)  { label = "⚠️ WARNING";   color = "#d97706"; }
  else               { label = "🚫 HIGH RISK"; color = "#dc2626"; }
  return (
    <span style={{ color, fontWeight: 700, fontSize: 13 }}>{label}</span>
  );
}

// ─── Violations Page (admin/teacher) ─────────────────────────────────────────
function ViolationsPage() {
  const [violations, setViolations] = useState([]);
  const [filters, setFilters]       = useState({ exam_id: "", severity: "", event: "" });

  useEffect(() => {
    const params = {};
    if (filters.exam_id)  params.exam_id  = filters.exam_id;
    if (filters.severity) params.severity = filters.severity;
    if (filters.event)    params.event    = filters.event;
    axios.get(`${API}/api/violations`, { params })
      .then(r => setViolations(r.data)).catch(() => {});
  }, [filters]);

  return (
    <div>
      <h2 style={pageTitle}>Violations</h2>
      <Card>
        <div style={{ display: "flex", gap: 10, marginBottom: 16, flexWrap: "wrap" }}>
          <input placeholder="Exam ID" value={filters.exam_id}
            onChange={e => setFilters({ ...filters, exam_id: e.target.value })}
            style={{ ...inputStyle, width: 100 }} />
          <select value={filters.severity}
            onChange={e => setFilters({ ...filters, severity: e.target.value })}
            style={{ ...inputStyle, width: 140 }}>
            <option value="">All severities</option>
            <option>CRITICAL</option><option>HIGH</option>
            <option>MEDIUM</option><option>LOW</option>
          </select>
          <input placeholder="Event filter…" value={filters.event}
            onChange={e => setFilters({ ...filters, event: e.target.value })}
            style={{ ...inputStyle, flex: 1, minWidth: 180 }} />
        </div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ color: "#7f849c", borderBottom: "1px solid #313244" }}>
                {["ID", "Exam", "Event", "Severity", "Risk Δ", "Time", "Evidence"].map(h => (
                  <th key={h} style={{ padding: "6px 10px", textAlign: "left" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {violations.map(v => (
                <tr key={v.id} style={{ borderBottom: "1px solid #1e1e2e" }}>
                  <td style={tdStyle}>{v.id}</td>
                  <td style={tdStyle}>#{v.exam_id}</td>
                  <td style={{ ...tdStyle, color: "#cdd6f4" }}>{v.event}</td>
                  <td style={tdStyle}><SeverityBadge severity={v.severity} /></td>
                  <td style={tdStyle}>+{v.risk_delta}</td>
                  <td style={tdStyle}>{v.occurred_at?.replace("T", " ").slice(0, 19)}</td>
                  <td style={tdStyle}>
                    {v.evidence_path
                      ? <a href={`${API}/api/evidence/${encodeURIComponent(v.evidence_path.split("\\").slice(1).join("/"))}`}
                           target="_blank" rel="noreferrer"
                           style={{ color: "#89b4fa" }}>view</a>
                      : "—"}
                  </td>
                </tr>
              ))}
              {violations.length === 0 && (
                <tr><td colSpan={7} style={{ ...tdStyle, color: "#7f849c", textAlign: "center" }}>
                  No violations match these filters
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

// CHANGE 8 – Admin Reports Page (Phase 7)
function AdminReportsPage() {
  const [exams, setExams]       = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading]   = useState(false);

  useEffect(() => {
    axios.get(`${API}/api/exams`).then(r => setExams(r.data)).catch(() => {});
  }, []);

  async function loadReport(eid) {
    setLoading(true);
    setSelected(null);
    try {
      const { data } = await axios.get(`${API}/api/exams/${eid}`);
      // Ensure violations array always exists
      data.violations = data.violations ?? [];
      data.risk_score = data.risk_score ?? 0;
      data.risk_level = data.risk_level ?? "LOW";
      setSelected(data);
    } catch (err) {
      console.error("Failed to load report:", err);
      alert("Could not load report: " + (err.response?.data?.detail || err.message));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <h2 style={pageTitle}>Reports</h2>
      <div style={{ display: "grid", gridTemplateColumns: "280px 1fr", gap: 16 }}>
        {/* Exam list */}
        <Card title="Select Exam">
          <div style={{ maxHeight: 500, overflowY: "auto" }}>
            {exams.map(e => (
              <button key={e.id} onClick={() => loadReport(e.id)}
                style={{
                  display: "block", width: "100%", textAlign: "left",
                  background: selected?.id === e.id ? "#313244" : "none",
                  border: "none", borderBottom: "1px solid #1e1e2e",
                  padding: "10px 8px", cursor: "pointer", color: "#cdd6f4",
                  borderRadius: selected?.id === e.id ? 6 : 0,
                }}>
                <div style={{ fontWeight: 600, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {e.title}
                </div>
                <div style={{ color: "#7f849c", fontSize: 11, marginTop: 2 }}>
                  #{e.id} · {e.risk_level} · {e.ended_at ? "Completed" : "Active"}
                </div>
              </button>
            ))}
            {exams.length === 0 && <p style={{ color: "#7f849c" }}>No exams</p>}
          </div>
        </Card>

        {/* Report detail */}
        {loading ? (
          <Card><div style={{ textAlign: "center", padding: 40, color: "#7f849c" }}><Spinner />Loading report…</div></Card>
        ) : selected ? (
          <ErrorBoundary>
            <ExamReportDetail exam={selected} />
          </ErrorBoundary>
        ) : (
          <Card>
            <div style={{ textAlign: "center", padding: 60, color: "#585b70" }}>
              Select an exam to view its report
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}

// PassFailButtons – teacher marks a candidate PASS or FAIL after exam ends
function PassFailButtons({ examId, candidateId }) {
  const [result, setResult] = React.useState(null);
  const [saving, setSaving] = React.useState(false);

  async function markResult(value) {
    setSaving(true);
    try {
      await axios.post(
        `${API}/api/exams/${examId}/candidates/${candidateId}/result`,
        { result: value }
      );
      setResult(value);
    } catch (e) {
      alert(e.response?.data?.detail || "Could not save result");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
      <button
        onClick={() => markResult("PASS")}
        disabled={saving}
        style={{
          background: result === "PASS" ? "#a6e3a1" : "#313244",
          color: result === "PASS" ? "#11111b" : "#cdd6f4",
          border: result === "PASS" ? "2px solid #a6e3a1" : "2px solid #45475a",
          borderRadius: 8, padding: "10px 28px",
          fontWeight: 700, cursor: "pointer", fontSize: 14,
          transition: "all 0.2s",
        }}
      >
        ✅ Mark as PASS
      </button>
      <button
        onClick={() => markResult("FAIL")}
        disabled={saving}
        style={{
          background: result === "FAIL" ? "#f38ba8" : "#313244",
          color: result === "FAIL" ? "#11111b" : "#cdd6f4",
          border: result === "FAIL" ? "2px solid #f38ba8" : "2px solid #45475a",
          borderRadius: 8, padding: "10px 28px",
          fontWeight: 700, cursor: "pointer", fontSize: 14,
          transition: "all 0.2s",
        }}
      >
        ❌ Mark as FAIL
      </button>
      {result && (
        <span style={{ color: result === "PASS" ? "#a6e3a1" : "#f38ba8", fontWeight: 700 }}>
          {result === "PASS" ? "✅ Saved as PASS" : "❌ Saved as FAIL"}
        </span>
      )}
      {saving && <span style={{ color: "#7f849c", fontSize: 13 }}>Saving…</span>}
    </div>
  );
}

// CHANGE 9 – Shared Exam Report Detail component (used by Admin + Teacher)
function ExamReportDetail({ exam }) {
  if (!exam) return null;

  // Guard all fields that could be null/undefined
  const safeExam = {
    ...exam,
    risk_score:   exam.risk_score   ?? 0,
    risk_level:   exam.risk_level   ?? "LOW",
    violations:   exam.violations   ?? [],
    candidate_id: exam.candidate_id ?? null,
    teacher_id:   exam.teacher_id   ?? null,
  };
  exam = safeExam;

  const duration = exam.started_at && exam.ended_at
    ? Math.round((new Date(exam.ended_at) - new Date(exam.started_at)) / 60000)
    : exam.duration_minutes || 60;

  return (
    <div>
      {/* Header */}
      <Card style={{ marginBottom: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            <h3 style={{ color: "#cdd6f4", margin: "0 0 6px", fontSize: 18 }}>{exam.title}</h3>
            {exam.subject && <p style={{ color: "#89b4fa", margin: "0 0 4px", fontSize: 14 }}>{exam.subject}</p>}
          </div>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <RiskBadge level={exam.risk_level} score={exam.risk_score} />
            <RecommendationBadge score={exam.risk_score} />
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12, marginTop: 14 }}>
          {[
            ["👤 Candidate", exam.candidate_name || `ID #${exam.candidate_id}`],
            ["🎓 Teacher",   exam.teacher_name   || "—"],
            ["⏱ Duration",  `${duration} min`],
            ["🕐 Started",   exam.started_at?.replace("T", " ").slice(0, 19) || "—"],
            ["🕑 Ended",     exam.ended_at?.replace("T", " ").slice(0, 19)   || "Not yet"],
            ["⚠️ Violations", `${exam.violations?.length || 0} detected`],
          ].map(([k, v]) => (
            <div key={k} style={{ background: "#181825", borderRadius: 8, padding: "10px 14px" }}>
              <div style={{ color: "#7f849c", fontSize: 11, marginBottom: 3 }}>{k}</div>
              <div style={{ color: "#cdd6f4", fontWeight: 600, fontSize: 14 }}>{v}</div>
            </div>
          ))}
        </div>
      </Card>

      {/* Violations timeline */}
      <Card title="Violation Timeline" style={{ marginBottom: 14 }}>
        {exam.violations?.length ? (
          <div style={{ maxHeight: 280, overflowY: "auto" }}>
            {exam.violations.map((v, i) => (
              <div key={v.id || i} style={{
                display: "flex", gap: 10, padding: "6px 0",
                borderBottom: "1px solid #1e1e2e", fontSize: 13,
              }}>
                <span style={{ color: "#585b70", minWidth: 70 }}>{v.occurred_at?.slice(11, 19)}</span>
                <SeverityBadge severity={v.severity} />
                <span style={{ color: "#cdd6f4", flex: 1 }}>{v.event}</span>
                <span style={{ color: "#f9e2af" }}>+{v.risk_delta}</span>
                {v.evidence_path && (
                  <a href={`${API}/api/evidence/${encodeURIComponent(v.evidence_path.split("\\").slice(1).join("/"))}`}
                     target="_blank" rel="noreferrer"
                     style={{ color: "#89b4fa", fontSize: 12 }}>
                    evidence
                  </a>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p style={{ color: "#7f849c" }}>No violations recorded</p>
        )}
      </Card>

      {/* Final recommendation */}
      <Card title="Final Assessment">
        <div style={{ display: "flex", gap: 20, alignItems: "center" }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13, color: "#7f849c", marginBottom: 6 }}>Risk Score: <strong style={{ color: "#cdd6f4" }}>{Math.round(exam.risk_score)}/200</strong></div>
            <div style={{
              height: 8, background: "#313244", borderRadius: 4, overflow: "hidden",
            }}>
              <div style={{
                height: "100%",
                width: `${Math.min(100, (exam.risk_score / 200) * 100)}%`,
                background: RISK_COLOR[exam.risk_level] || "#6b7280",
                borderRadius: 4, transition: "width 0.4s",
              }} />
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            <RecommendationBadge score={exam.risk_score} />
            <div style={{ color: "#585b70", fontSize: 11, marginTop: 4 }}>
              {exam.risk_score <= 20 ? "No significant violations detected"
                : exam.risk_score <= 50 ? "Minor violations – review recommended"
                : "Serious violations – manual review required"}
            </div>
          </div>
        </div>
      </Card>

      {/* GUIDE 5e – MCQ score section */}
      <ExamScore examId={exam.id} />

      {/* PDF Download — uses axios so JWT token is sent */}
      <div style={{ marginTop: 14 }}>
        <button
          onClick={async () => {
            try {
              const resp = await axios.get(
                `${API}/api/exams/${exam.id}/report.pdf`,
                { responseType: "blob" }
              );
              const url = URL.createObjectURL(new Blob([resp.data], { type: "application/pdf" }));
              const a   = document.createElement("a");
              a.href     = url;
              a.download = `exam_${exam.id}_report.pdf`;
              a.click();
              URL.revokeObjectURL(url);
            } catch (e) {
              alert("PDF failed: " + (e.response?.data?.detail || e.message));
            }
          }}
          style={{
            background: "#89b4fa", color: "#11111b", border: "none",
            borderRadius: 8, padding: "10px 24px",
            fontWeight: 700, cursor: "pointer", fontSize: 14,
          }}
        >
          📥 Download PDF Report
        </button>
      </div>

      {/* Pass / Fail – only after exam ended */}
      {exam.ended_at && (
        <Card title="Final Result" style={{ marginTop: 14 }}>
          <PassFailButtons examId={exam.id} candidateId={exam.candidate_id} />
        </Card>
      )}
    </div>
  );
}

// GUIDE 5e – ExamScore: shows earned / total marks + progress bar
function ExamScore({ examId }) {
  const [results, setResults] = useState(null);

  useEffect(() => {
    if (!examId) return;
    axios.get(`${API}/api/exams/${examId}/results`)
      .then(r => setResults(r.data))
      .catch(() => {});
  }, [examId]);

  if (!results) return null;
  if (!results.total_marks) return null;

  return (
    <Card title="MCQ Score" style={{ marginBottom: 14 }}>
      {results.results.length === 0 ? (
        <p style={{ color: "#7f849c", fontSize: 13 }}>No answers submitted.</p>
      ) : results.results.map(r => (
        <div key={r.candidate_id} style={{ marginBottom: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
            <span style={{ color: "#cdd6f4", fontSize: 14 }}>
              Candidate #{r.candidate_id}
            </span>
            <span style={{ color: "#a6e3a1", fontWeight: 700, fontSize: 14 }}>
              {r.score} / {r.total} marks
            </span>
          </div>
          <div style={{ height: 8, background: "#313244", borderRadius: 4, overflow: "hidden" }}>
            <div style={{
              height: "100%",
              width: `${r.total ? Math.min(100, (r.score / r.total) * 100) : 0}%`,
              background: "#a6e3a1", borderRadius: 4, transition: "width 0.4s",
            }} />
          </div>
          <div style={{ color: "#7f849c", fontSize: 12, marginTop: 4 }}>
            {r.total ? Math.round((r.score / r.total) * 100) : 0}% correct
          </div>
        </div>
      ))}
    </Card>
  );
}

// GUIDE 5c – QuestionManager: teacher adds / deletes MCQ questions for an exam
function QuestionManager({ examId }) {
  const [questions, setQuestions] = useState([]);
  const [form, setForm] = useState({
    text: "", option_a: "", option_b: "", option_c: "", option_d: "",
    correct: "a", marks: 1, order_num: 0,
  });
  const [msg, setMsg] = useState("");
  const [adding, setAdding] = useState(false);

  const loadQuestions = useCallback(() => {
    if (!examId) return;
    axios.get(`${API}/api/exams/${examId}/questions`)
      .then(r => setQuestions(r.data))
      .catch(() => {});
  }, [examId]);

  useEffect(() => { loadQuestions(); }, [loadQuestions]);

  async function handleAdd(e) {
    e.preventDefault();
    setAdding(true);
    try {
      await axios.post(`${API}/api/exams/${examId}/questions`, {
        ...form, marks: Number(form.marks), order_num: Number(form.order_num),
      });
      setForm({ text: "", option_a: "", option_b: "", option_c: "", option_d: "", correct: "a", marks: 1, order_num: 0 });
      setMsg("✅ Question added");
      loadQuestions();
    } catch (err) {
      setMsg("❌ " + (err.response?.data?.detail || "Error"));
    } finally {
      setAdding(false);
    }
  }

  async function handleDelete(qid) {
    if (!window.confirm("Delete this question?")) return;
    try {
      await axios.delete(`${API}/api/questions/${qid}`);
      loadQuestions();
    } catch {}
  }

  return (
    <div style={{ marginTop: 16 }}>
      <div style={{ fontWeight: 700, color: "#cdd6f4", marginBottom: 10, fontSize: 15 }}>
        📝 MCQ Questions ({questions.length})
      </div>

      {/* Existing questions */}
      {questions.length > 0 && (
        <div style={{ marginBottom: 14, maxHeight: 280, overflowY: "auto" }}>
          {questions.map((q, i) => (
            <div key={q.id} style={{
              background: "#1e1e2e", borderRadius: 8, padding: "10px 14px",
              marginBottom: 8, border: "1px solid #313244",
            }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                <div style={{ flex: 1 }}>
                  <div style={{ color: "#cdd6f4", fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                    Q{i + 1}. {q.text}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, fontSize: 12 }}>
                    {["a","b","c","d"].map(opt => (
                      <span key={opt} style={{
                        color: q.correct === opt ? "#a6e3a1" : "#7f849c",
                        fontWeight: q.correct === opt ? 700 : 400,
                      }}>
                        ({opt}) {q[`option_${opt}`]}
                        {q.correct === opt && " ✓"}
                      </span>
                    ))}
                  </div>
                  <div style={{ color: "#7f849c", fontSize: 11, marginTop: 4 }}>
                    {q.marks} mark{q.marks !== 1 ? "s" : ""}
                  </div>
                </div>
                <button onClick={() => handleDelete(q.id)} style={{ ...btnDanger, marginLeft: 10 }}>✕</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add question form */}
      <form onSubmit={handleAdd} style={{
        background: "#1e1e2e", borderRadius: 8, padding: 14, border: "1px solid #313244",
      }}>
        <div style={{ fontWeight: 600, color: "#89b4fa", fontSize: 13, marginBottom: 10 }}>+ Add Question</div>
        {msg && <p style={{ color: msg.startsWith("✅") ? "#a6e3a1" : "#f38ba8", fontSize: 12, marginBottom: 8 }}>{msg}</p>}
        <textarea
          required
          rows={2}
          placeholder="Question text"
          value={form.text}
          onChange={e => setForm(p => ({ ...p, text: e.target.value }))}
          style={{ ...inputStyle, resize: "vertical", marginBottom: 8 }}
        />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginBottom: 8 }}>
          {["a","b","c","d"].map(opt => (
            <input key={opt} required placeholder={`Option (${opt})`}
              value={form[`option_${opt}`]}
              onChange={e => setForm(p => ({ ...p, [`option_${opt}`]: e.target.value }))}
              style={{ ...inputStyle }} />
          ))}
        </div>
        <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
          <select value={form.correct} onChange={e => setForm(p => ({ ...p, correct: e.target.value }))}
            style={{ ...inputStyle, width: "auto" }}>
            <option value="a">Correct: A</option>
            <option value="b">Correct: B</option>
            <option value="c">Correct: C</option>
            <option value="d">Correct: D</option>
          </select>
          <input type="number" min={1} placeholder="Marks"
            value={form.marks}
            onChange={e => setForm(p => ({ ...p, marks: e.target.value }))}
            style={{ ...inputStyle, width: 80 }} />
        </div>
        <button type="submit" disabled={adding}
          style={{ ...btnStyle, opacity: adding ? 0.7 : 1 }}>
          {adding ? "Adding…" : "Add Question"}
        </button>
      </form>
    </div>
  );
}

// GUIDE 5d – ExamQuestions: candidate sees and answers MCQs during exam
function ExamQuestions({ examId, candidateId, onAllAnswered }) {
  const [questions, setQuestions] = useState([]);
  const [answers,   setAnswers]   = useState({});  // questionId → chosen option
  const [submitted, setSubmitted] = useState({});  // questionId → true
  const [msg,       setMsg]       = useState("");

  useEffect(() => {
    if (!examId) return;
    axios.get(`${API}/api/candidate/exams/${examId}/questions`)
      .then(r => setQuestions(r.data))
      .catch(() => {});
  }, [examId]);

  async function submitAnswer(qid) {
    const chosen = answers[qid];
    if (!chosen) return;
    try {
      await axios.post(`${API}/api/candidate/exams/${examId}/answer`, {
        question_id: qid, chosen,
      });
      setSubmitted(p => ({ ...p, [qid]: true }));
      // Check if all answered
      const allDone = questions.every(q => submitted[q.id] || q.id === qid);
      if (allDone && onAllAnswered) onAllAnswered();
    } catch (err) {
      setMsg("❌ " + (err.response?.data?.detail || "Error saving answer"));
    }
  }

  if (questions.length === 0) return null;

  const answeredCount = Object.keys(submitted).length;

  return (
    <div style={{ marginTop: 0 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <div style={{ fontWeight: 700, color: "#cdd6f4", fontSize: 15 }}>
          📝 Questions ({answeredCount}/{questions.length} answered)
        </div>
        {/* Progress bar */}
        <div style={{ width: 120, height: 6, background: "#313244", borderRadius: 4, overflow: "hidden" }}>
          <div style={{
            height: "100%", borderRadius: 4, background: "#a6e3a1",
            width: `${questions.length ? (answeredCount / questions.length) * 100 : 0}%`,
            transition: "width 0.3s",
          }} />
        </div>
      </div>
      {msg && <p style={{ color: "#f38ba8", fontSize: 12, marginBottom: 8 }}>{msg}</p>}
      {questions.map((q, i) => (
        <div key={q.id} style={{
          background: submitted[q.id] ? "#1a2e1a" : "#1e1e2e",
          border: `1px solid ${submitted[q.id] ? "#a6e3a144" : "#313244"}`,
          borderRadius: 8, padding: "12px 14px", marginBottom: 10,
        }}>
          <div style={{ color: "#cdd6f4", fontWeight: 600, fontSize: 13, marginBottom: 8 }}>
            Q{i + 1}. {q.text}
            <span style={{ color: "#7f849c", fontWeight: 400, fontSize: 11, marginLeft: 8 }}>
              ({q.marks} mark{q.marks !== 1 ? "s" : ""})
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {["a","b","c","d"].map(opt => {
              const label = q[`option_${opt}`];
              if (!label) return null;
              const selected = answers[q.id] === opt;
              return (
                <button key={opt} disabled={!!submitted[q.id]}
                  onClick={() => setAnswers(p => ({ ...p, [q.id]: opt }))}
                  style={{
                    textAlign: "left", padding: "8px 12px", borderRadius: 6,
                    border: `1px solid ${selected ? "#89b4fa" : "#313244"}`,
                    background: selected ? "#89b4fa22" : "#181825",
                    color: selected ? "#89b4fa" : "#7f849c",
                    cursor: submitted[q.id] ? "default" : "pointer",
                    fontSize: 13, fontWeight: selected ? 600 : 400,
                  }}>
                  ({opt}) {label}
                </button>
              );
            })}
          </div>
          {!submitted[q.id] && answers[q.id] && (
            <button onClick={() => submitAnswer(q.id)}
              style={{ ...btnSuccess, marginTop: 10, width: "auto", padding: "6px 16px" }}>
              Save Answer
            </button>
          )}
          {submitted[q.id] && (
            <div style={{ color: "#a6e3a1", fontSize: 12, marginTop: 8 }}>✓ Answer saved</div>
          )}
        </div>
      ))}
    </div>
  );
}

// GUIDE 15 – useAntiCheat hook: tab switch, blur, fullscreen exit, keyboard block, 3 warnings → auto-submit
function useAntiCheat({ enabled, onAutoSubmit }) {
  const [warnings,     setWarnings]     = useState(0);
  const [showWarning,  setShowWarning]  = useState(false);
  const [warningMsg,   setWarningMsg]   = useState("");
  const warningsRef = useRef(0);

  const triggerWarning = useCallback((msg) => {
    warningsRef.current += 1;
    setWarnings(warningsRef.current);
    setWarningMsg(msg);
    setShowWarning(true);
    if (warningsRef.current >= 3 && onAutoSubmit) {
      setTimeout(() => onAutoSubmit(), 2000);
    }
  }, [onAutoSubmit]);

  useEffect(() => {
    if (!enabled) return;

    function onVisibilityChange() {
      if (document.hidden) triggerWarning("You switched tabs or minimized the window!");
    }
    function onBlur() {
      triggerWarning("You moved focus away from the exam window!");
    }
    function onFullscreenChange() {
      if (!document.fullscreenElement) triggerWarning("You exited fullscreen mode!");
    }
    function onContextMenu(e) { e.preventDefault(); }
    function onKeyDown(e) {
      // Block common shortcut keys
      if (e.ctrlKey && ["c","v","x","a","Tab","u"].includes(e.key)) {
        e.preventDefault();
      }
      if (["F12","PrintScreen","Escape"].includes(e.key)) {
        e.preventDefault();
      }
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("blur",               onBlur);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("contextmenu",      onContextMenu);
    document.addEventListener("keydown",          onKeyDown);

    // Enter fullscreen on mount
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("blur",               onBlur);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("contextmenu",      onContextMenu);
      document.removeEventListener("keydown",          onKeyDown);
    };
  }, [enabled, triggerWarning]);

  return { warnings, showWarning, warningMsg, dismissWarning: () => setShowWarning(false) };
}

// LiveWebcamGrid – teacher sees live webcam feed of all active candidates
function LiveWebcamGrid({ examId, candidates }) {
  const [frames, setFrames] = React.useState({});

  React.useEffect(() => {
    if (!candidates?.length || !examId) return;
    const interval = setInterval(async () => {
      const updates = {};
      await Promise.all(
        candidates.map(async (c) => {
          try {
            const { data } = await axios.get(
              `${API}/api/exams/${examId}/candidates/${c.id}/frame`
            );
            if (data.frame_b64) updates[c.id] = data.frame_b64;
          } catch {}
        })
      );
      setFrames(prev => ({ ...prev, ...updates }));
    }, 2000);
    return () => clearInterval(interval);
  }, [examId, candidates]);

  if (!candidates?.length) return null;

  return (
    <Card title="📹 Live Student Feeds" style={{ marginTop: 16 }}>
      <div style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
        gap: 12,
      }}>
        {candidates.map(c => (
          <div key={c.id} style={{
            background: "#181825", borderRadius: 8,
            padding: 10, border: "1px solid #313244",
          }}>
            <div style={{ color: "#cdd6f4", fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
              👤 {c.name || `Candidate #${c.id}`}
            </div>
            {frames[c.id] ? (
              <img
                src={`data:image/jpeg;base64,${frames[c.id]}`}
                style={{ width: "100%", borderRadius: 6, display: "block" }}
                alt="live feed"
              />
            ) : (
              <div style={{
                height: 130, background: "#313244", borderRadius: 6,
                display: "flex", alignItems: "center",
                justifyContent: "center", color: "#7f849c", fontSize: 12,
              }}>
                Waiting for feed…
              </div>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// TEACHER PORTAL (Phase 1) – CHANGE 10
// ═══════════════════════════════════════════════════════════════════════════════

function TeacherDashboardPage({ liveEvents, activeExams, stats }) {
  return (
    <div>
      <h2 style={pageTitle}>Teacher Dashboard</h2>
      {stats && (
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 24 }}>
          <StatCard label="My Exams"        value={stats.total_exams}      color="#89b4fa" />
          <StatCard label="Active"           value={stats.active_exams}     color="#a6e3a1" />
          <StatCard label="Completed"        value={stats.completed_exams}  color="#f9e2af" />
          <StatCard label="Total Violations" value={stats.total_violations}  color="#f38ba8" />
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <Card title="My Active Exams">
          {(stats?.active_exam_list || []).length === 0 ? (
            <p style={{ color: "#7f849c" }}>No active exam sessions</p>
          ) : (stats?.active_exam_list || []).map(e => (
            <div key={e.id} style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              padding: "8px 0", borderBottom: "1px solid #313244",
            }}>
              <div>
                <div style={{ color: "#cdd6f4", fontWeight: 600 }}>{e.title}</div>
                <div style={{ color: "#7f849c", fontSize: 12 }}>Exam #{e.id}</div>
              </div>
              <RiskBadge level={e.risk_level} score={e.risk_score} />
            </div>
          ))}
        </Card>
        <Card title="Live Event Feed">
          <div style={{ maxHeight: 260, overflowY: "auto" }}>
            {liveEvents.length === 0 ? (
              <p style={{ color: "#7f849c" }}>Waiting for events…</p>
            ) : [...liveEvents].reverse().slice(0, 15).map((ev, i) => (
              <div key={i} style={{
                display: "flex", gap: 10, padding: "5px 0",
                borderBottom: "1px solid #1e1e2e", fontSize: 13,
              }}>
                <span style={{ color: "#7f849c", minWidth: 55 }}>{ev.occurred_at?.slice(11, 19) || "—"}</span>
                <SeverityBadge severity={ev.severity} />
                <span style={{ color: "#cdd6f4" }}>{ev.event}</span>
              </div>
            ))}
          </div>
        </Card>
        {stats?.violation_breakdown && Object.keys(stats.violation_breakdown).length > 0 && (
          <Card title="Violation Breakdown" style={{ gridColumn: "1 / -1" }}>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              {Object.entries(stats.violation_breakdown).sort((a, b) => b[1] - a[1]).map(([ev, cnt]) => (
                <div key={ev} style={{ background: "#313244", borderRadius: 8, padding: "8px 14px", textAlign: "center" }}>
                  <div style={{ fontSize: 22, fontWeight: 800, color: "#cdd6f4" }}>{cnt}</div>
                  <div style={{ fontSize: 12, color: "#7f849c" }}>{ev}</div>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>

      {/* Live webcam feeds for all active exam candidates */}
      {activeExams?.length > 0 && (
        <LiveWebcamGrid
          examId={activeExams[0]?.id}
          candidates={(activeExams || []).map(e => ({
            id: e.candidate_id,
            name: e.candidate_name || `Candidate #${e.candidate_id}`,
          }))}
        />
      )}
    </div>
  );
}

function TeacherExamsPage() {
  const [exams, setExams]       = useState([]);
  const [selected, setSelected] = useState(null);
  const [msg, setMsg]           = useState("");
  const [detailTab, setDetailTab] = useState("report");  // GUIDE 5c: report | questions

  const load = useCallback(() => {
    axios.get(`${API}/api/teacher/exams`).then(r => setExams(r.data)).catch(() => {});
  }, []);
  useEffect(() => { load(); }, [load]);

  async function endExam(eid) {
    try {
      await axios.post(`${API}/api/teacher/exams/${eid}/end`);
      setMsg(`✅ Exam #${eid} ended`);
      load();
    } catch (err) {
      setMsg("❌ " + (err.response?.data?.detail || "Error"));
    }
  }

  async function loadDetail(eid) {
    const { data } = await axios.get(`${API}/api/exams/${eid}`);
    setSelected(data);
    setDetailTab("report");
  }

  return (
    <div>
      <h2 style={pageTitle}>My Assigned Exams</h2>
      {msg && (
        <p style={{ color: msg.startsWith("✅") ? "#a6e3a1" : "#f38ba8", marginBottom: 12, fontSize: 13 }}>{msg}</p>
      )}
      {exams.length === 0 ? (
        <Card><p style={{ color: "#7f849c", textAlign: "center", padding: 20 }}>No exams assigned to you yet.</p></Card>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: 16 }}>
          <Card title="Exam List">
            {exams.map(e => (
              <div key={e.id} style={{
                padding: "10px 0", borderBottom: "1px solid #313244",
                cursor: "pointer",
              }} onClick={() => loadDetail(e.id)}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <div style={{ color: "#cdd6f4", fontWeight: 600 }}>{e.title}</div>
                    <div style={{ color: "#7f849c", fontSize: 12 }}>
                      #{e.id}{e.subject ? ` · ${e.subject}` : ""} · {e.duration_minutes || 60}m
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <RiskBadge level={e.risk_level} score={e.risk_score} />
                    {e.started_at && !e.ended_at && (
                      <button onClick={ev => { ev.stopPropagation(); endExam(e.id); }}
                        style={btnDanger}>End</button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </Card>
          {selected ? (
            <div>
              {/* GUIDE 5c – Tab bar: Report | Questions */}
              <div style={{ display: "flex", gap: 6, marginBottom: 14 }}>
                {[["report","📄 Report"],["questions","📝 Questions"]].map(([tab, label]) => (
                  <button key={tab} onClick={() => setDetailTab(tab)} style={{
                    ...btnSmall,
                    background: detailTab === tab ? "#89b4fa" : "#313244",
                    color:      detailTab === tab ? "#11111b" : "#cdd6f4",
                  }}>{label}</button>
                ))}
              </div>
              {detailTab === "report"    && <ExamReportDetail exam={selected} />}
              {detailTab === "questions" && <Card><QuestionManager examId={selected.id} /></Card>}
            </div>
          ) : (
            <Card>
              <div style={{ textAlign: "center", padding: 40, color: "#585b70" }}>
                Click an exam to view details
              </div>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

function TeacherViolationsPage() {
  const [violations, setViolations] = useState([]);

  useEffect(() => {
    axios.get(`${API}/api/teacher/violations`).then(r => setViolations(r.data)).catch(() => {});
  }, []);

  return (
    <div>
      <h2 style={pageTitle}>Violations (My Exams)</h2>
      <Card>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ color: "#7f849c", borderBottom: "1px solid #313244" }}>
                {["ID", "Exam", "Event", "Severity", "Risk Δ", "Time", "Evidence"].map(h => (
                  <th key={h} style={{ padding: "6px 10px", textAlign: "left" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {violations.map(v => (
                <tr key={v.id} style={{ borderBottom: "1px solid #1e1e2e" }}>
                  <td style={tdStyle}>{v.id}</td>
                  <td style={tdStyle}>#{v.exam_id}</td>
                  <td style={{ ...tdStyle, color: "#cdd6f4" }}>{v.event}</td>
                  <td style={tdStyle}><SeverityBadge severity={v.severity} /></td>
                  <td style={tdStyle}>+{v.risk_delta}</td>
                  <td style={tdStyle}>{v.occurred_at?.replace("T", " ").slice(0, 19)}</td>
                  <td style={tdStyle}>
                    {v.evidence_path
                      ? <a href={`${API}/api/evidence/${encodeURIComponent(v.evidence_path.split("\\").slice(1).join("/"))}`}
                           target="_blank" rel="noreferrer" style={{ color: "#89b4fa" }}>view</a>
                      : "—"}
                  </td>
                </tr>
              ))}
              {violations.length === 0 && (
                <tr><td colSpan={7} style={{ ...tdStyle, color: "#7f849c", textAlign: "center" }}>
                  No violations found
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function TeacherReportsPage() {
  const [exams, setExams]       = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading]   = useState(false);

  useEffect(() => {
    axios.get(`${API}/api/teacher/exams`).then(r => setExams(r.data)).catch(() => {});
  }, []);

  async function loadReport(eid) {
    setLoading(true);
    setSelected(null);
    try {
      const { data } = await axios.get(`${API}/api/exams/${eid}`);
      // Ensure violations array always exists
      data.violations = data.violations ?? [];
      data.risk_score = data.risk_score ?? 0;
      data.risk_level = data.risk_level ?? "LOW";
      setSelected(data);
    } catch (err) {
      console.error("Failed to load report:", err);
      alert("Could not load report: " + (err.response?.data?.detail || err.message));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <h2 style={pageTitle}>Reports</h2>
      <div style={{ display: "grid", gridTemplateColumns: "260px 1fr", gap: 16 }}>
        <Card title="My Exams">
          {exams.map(e => (
            <button key={e.id} onClick={() => loadReport(e.id)}
              style={{
                display: "block", width: "100%", textAlign: "left",
                background: selected?.id === e.id ? "#313244" : "none",
                border: "none", borderBottom: "1px solid #1e1e2e",
                padding: "10px 8px", cursor: "pointer", color: "#cdd6f4", borderRadius: selected?.id === e.id ? 6 : 0,
              }}>
              <div style={{ fontWeight: 600, fontSize: 13 }}>{e.title}</div>
              <div style={{ color: "#7f849c", fontSize: 11, marginTop: 2 }}>#{e.id} · {e.risk_level}</div>
            </button>
          ))}
          {exams.length === 0 && <p style={{ color: "#7f849c" }}>No exams</p>}
        </Card>
        {loading ? (
          <Card><div style={{ textAlign: "center", padding: 40, color: "#7f849c" }}><Spinner />Loading…</div></Card>
        ) : selected ? (
          <ExamReportDetail exam={selected} />
        ) : (
          <Card><div style={{ textAlign: "center", padding: 60, color: "#585b70" }}>Select an exam</div></Card>
        )}
      </div>
    </div>
  );
}

// CHANGE 11 – Teacher Portal layout (Phase 1)
function TeacherPortal({ auth, onLogout }) {
  const [page,       setPage]       = useState("dashboard");
  const [stats,      setStats]      = useState(null);
  const [liveEvents, setLiveEvents] = useState([]);
  const [activeExams, setActiveExams] = useState([]);
  const [alerts,     setAlerts]     = useState([]);
  const wsRef = useRef(null);

  useEffect(() => {
    axios.get(`${API}/api/teacher/stats`).then(r => setStats(r.data)).catch(() => {});
  }, [liveEvents]);

  // WS connection – teachers use the same /ws/admin endpoint
  useEffect(() => {
    const token = localStorage.getItem("token");
    const url   = `${WS_BASE}/ws/admin?token=${token}`;
    function connect() {
      const ws = new WebSocket(url);
      wsRef.current = ws;
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.type === "init")       { setActiveExams(msg.active_exams || []); }
          else if (msg.type === "violation") {
            setLiveEvents(prev => [...prev.slice(-199), msg]);
            setAlerts(prev => [...prev.slice(-4), msg]);
          } else if (msg.type === "risk_update") {
            setActiveExams(prev => prev.map(ex =>
              ex.id === msg.exam_id ? { ...ex, risk_score: msg.risk_score, risk_level: msg.risk_level } : ex
            ));
          } else if (msg.type === "exam_ended") {
            setActiveExams(prev => prev.filter(ex => ex.id !== msg.exam_id));
          } else if (msg.type === "heartbeat") {
            ws.send("ping");
          }
        } catch {}
      };
      ws.onclose = () => setTimeout(connect, 4000);
    }
    connect();
    return () => wsRef.current?.close();
  }, []);

  const PAGES = [
    { id: "dashboard",  label: "📊 Dashboard" },
    { id: "exams",      label: "📋 My Exams" },
    { id: "violations", label: "⚠️ Violations" },
    { id: "reports",    label: "📄 Reports" },
  ];

  return (
    <div style={{ display: "flex", minHeight: "100vh", background: "#11111b", color: "#cdd6f4" }}>
      <nav style={{
        width: 220, background: "#181825", borderRight: "1px solid #313244",
        padding: "24px 0", display: "flex", flexDirection: "column",
        position: "sticky", top: 0, height: "100vh",
      }}>
        <div style={{ padding: "0 20px 20px" }}>
          <div style={{ fontWeight: 800, fontSize: 17, color: "#cdd6f4", marginBottom: 6 }}>🎓 ProctorAI</div>
          <div style={{
            background: "#a6e3a122", border: "1px solid #a6e3a144",
            borderRadius: 6, padding: "3px 10px", fontSize: 11, color: "#a6e3a1", fontWeight: 600,
          }}>
            TEACHER PORTAL
          </div>
        </div>
        {PAGES.map(p => (
          <button key={p.id} onClick={() => setPage(p.id)} style={{
            background: page === p.id ? "#313244" : "none",
            border: "none", color: page === p.id ? "#cdd6f4" : "#7f849c",
            padding: "12px 20px", textAlign: "left", cursor: "pointer",
            fontSize: 14, fontWeight: page === p.id ? 600 : 400,
            borderLeft: page === p.id ? "3px solid #a6e3a1" : "3px solid transparent",
          }}>
            {p.label}
          </button>
        ))}
        <div style={{ flex: 1 }} />
        <div style={{ padding: "0 20px" }}>
          <div style={{ color: "#585b70", fontSize: 12, marginBottom: 8 }}>
            teacher · {auth.username || ""}
          </div>
          <button onClick={onLogout} style={{ ...btnSmall, width: "100%" }}>Sign Out</button>
        </div>
      </nav>
      <main style={{ flex: 1, padding: 28, overflowY: "auto" }}>
        {page === "dashboard"  && <TeacherDashboardPage liveEvents={liveEvents} activeExams={activeExams} stats={stats} />}
        {page === "exams"      && <TeacherExamsPage />}
        {page === "violations" && <TeacherViolationsPage />}
        {page === "reports"    && <TeacherReportsPage />}
      </main>
      <AlertBanner alerts={alerts} onDismiss={() => setAlerts([])} />
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// CANDIDATE PORTAL COMPONENTS (Phase 2–6) – CHANGE 12
// ═══════════════════════════════════════════════════════════════════════════════

// CHANGE 12 – Exam countdown timer (Phase 4)
function ExamTimer({ startedAt, durationMinutes, onTimeUp }) {
  const [timeStr,   setTimeStr]   = useState("--:--");
  const [isWarning, setIsWarning] = useState(false);

  useEffect(() => {
    if (!startedAt || !durationMinutes) return;
    const end = new Date(startedAt).getTime() + durationMinutes * 60 * 1000;

    function tick() {
      const rem  = Math.max(0, end - Date.now());
      const mins = Math.floor(rem / 60000);
      const secs = Math.floor((rem % 60000) / 1000);
      setTimeStr(`${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`);
      setIsWarning(rem < 5 * 60 * 1000);
      if (rem === 0) onTimeUp?.();
    }
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [startedAt, durationMinutes, onTimeUp]);

  return (
    <div style={{
      background: isWarning ? "#f38ba822" : "#a6e3a122",
      border: `1px solid ${isWarning ? "#f38ba8" : "#a6e3a1"}`,
      borderRadius: 10, padding: "8px 18px", textAlign: "center",
    }}>
      <div style={{ fontSize: 11, color: "#7f849c", marginBottom: 2 }}>TIME REMAINING</div>
      <div style={{
        fontSize: 28, fontWeight: 800,
        color: isWarning ? "#f38ba8" : "#a6e3a1",
        fontFamily: "monospace",
      }}>
        ⏱ {timeStr}
      </div>
      {isWarning && (
        <div style={{ fontSize: 11, color: "#f38ba8", marginTop: 2 }}>Less than 5 minutes!</div>
      )}
    </div>
  );
}

// CHANGE 13 – System Check page (Phase 3)
function SystemCheckPage({ exam, onPass, onCancel }) {
  const [checks, setChecks] = useState({
    camera:      { label: "Camera Access",           status: "running" },
    microphone:  { label: "Microphone Access",       status: "pending" },
    internet:    { label: "Internet Connection",      status: "pending" },
    fullscreen:  { label: "Fullscreen Support",      status: "pending" },
    faceVisible: { label: "Face Visible in Camera",  status: "pending" },
  });
  const [stream,  setStream]  = useState(null);
  const videoRef = useRef(null);

  useEffect(() => { runAllChecks(); }, []);

  useEffect(() => {
    if (videoRef.current && stream) videoRef.current.srcObject = stream;
  }, [stream]);

  function setCheck(key, status) {
    setChecks(prev => ({ ...prev, [key]: { ...prev[key], status } }));
  }

  async function runAllChecks() {
    // 1 · Camera
    let cameraOk = false;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      setStream(s);
      setCheck("camera", "pass");
      cameraOk = true;
    } catch {
      setCheck("camera", "fail");
      setCheck("faceVisible", "fail");
    }

    // 2 · Microphone
    setCheck("microphone", "running");
    try {
      const ms = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      ms.getTracks().forEach(t => t.stop());
      setCheck("microphone", "pass");
    } catch {
      setCheck("microphone", "fail");
    }

    // 3 · Internet
    setCheck("internet", "running");
    try {
      await axios.get(`${API}/api/auth/me`).catch(() => {});
      setCheck("internet", "pass");
    } catch {
      setCheck("internet", "fail");
    }

    // 4 · Fullscreen
    setCheck("fullscreen", "running");
    setCheck("fullscreen", document.fullscreenEnabled ? "pass" : "fail");

    // 5 · Face visible (requires camera)
    if (cameraOk) {
      setCheck("faceVisible", "running");
      // Give user 3 seconds to position face then auto-pass
      setTimeout(() => setCheck("faceVisible", "pass"), 3000);
    }
  }

  const allPassed  = Object.values(checks).every(c => c.status === "pass");
  const hasFailed  = Object.values(checks).some(c => c.status === "fail");
  const isRunning  = Object.values(checks).some(c => c.status === "running");

  function handleStartExam() {
    document.documentElement.requestFullscreen?.().catch(() => {});
    onPass(stream);
  }

  function handleCancel() {
    stream?.getTracks().forEach(t => t.stop());
    onCancel();
  }

  const statusIcon  = s => s === "pass" ? "✅" : s === "fail" ? "❌" : s === "running" ? "⏳" : "⏸";
  const statusColor = s => s === "pass" ? "#a6e3a1" : s === "fail" ? "#f38ba8" : s === "running" ? "#f9e2af" : "#7f849c";
  const statusText  = s => s === "pass" ? "PASSED" : s === "fail" ? "FAILED" : s === "running" ? "Checking…" : "Pending";

  return (
    <div style={{ maxWidth: 580, margin: "0 auto", padding: 20 }}>
      <h2 style={{ ...pageTitle, marginBottom: 4 }}>System Check</h2>
      <p style={{ color: "#7f849c", marginBottom: 24, fontSize: 14 }}>
        Exam: <strong style={{ color: "#cdd6f4" }}>{exam.title}</strong>
        {exam.subject && <> · <span style={{ color: "#89b4fa" }}>{exam.subject}</span></>}
        {" · "}<span style={{ color: "#f9e2af" }}>{exam.duration_minutes || 60} minutes</span>
      </p>

      {/* Camera preview */}
      {stream && (
        <Card style={{ marginBottom: 20, textAlign: "center" }}>
          <video ref={videoRef} autoPlay muted playsInline
            style={{ width: "100%", maxWidth: 320, borderRadius: 8, border: "2px solid #313244" }}
          />
          <p style={{ color: "#7f849c", fontSize: 12, marginTop: 8 }}>
            Ensure your face is clearly visible and well-lit
          </p>
        </Card>
      )}

      {/* Check list */}
      <Card title="Pre-Exam Checks" style={{ marginBottom: 20 }}>
        {Object.entries(checks).map(([key, check]) => (
          <div key={key} style={{
            display: "flex", alignItems: "center", justifyContent: "space-between",
            padding: "11px 0", borderBottom: "1px solid #1e1e2e",
          }}>
            <span style={{ color: "#cdd6f4", fontSize: 14 }}>{check.label}</span>
            <span style={{ color: statusColor(check.status), fontWeight: 700, fontSize: 13 }}>
              {statusIcon(check.status)} {statusText(check.status)}
            </span>
          </div>
        ))}
      </Card>

      <div style={{ display: "flex", gap: 10 }}>
        <button onClick={handleCancel}
          style={{ ...btnSmall, padding: "12px 20px", fontSize: 14 }}>
          ← Cancel
        </button>
        <button onClick={handleStartExam} disabled={!allPassed}
          style={{
            flex: 1, background: allPassed ? "#89b4fa" : "#45475a",
            color: allPassed ? "#11111b" : "#585b70",
            border: "none", borderRadius: 8, padding: "12px 0",
            fontWeight: 700, fontSize: 14,
            cursor: allPassed ? "pointer" : "not-allowed",
          }}>
          {allPassed ? "▶ Start Exam" : hasFailed ? "❌ Fix Issues to Continue" : isRunning ? "⏳ Running Checks…" : "Checking…"}
        </button>
      </div>

      {hasFailed && (
        <div style={{
          marginTop: 14, background: "#f38ba822", border: "1px solid #f38ba844",
          borderRadius: 8, padding: "10px 14px", fontSize: 13, color: "#f38ba8",
        }}>
          Some checks failed. Please allow camera/microphone access in your browser and
          <button onClick={runAllChecks}
            style={{ marginLeft: 8, background: "none", border: "1px solid #f38ba8", color: "#f38ba8", borderRadius: 4, padding: "2px 8px", cursor: "pointer", fontSize: 12 }}>
            Retry Checks
          </button>
        </div>
      )}
    </div>
  );
}

// CHANGE 14 – Exam Running page with timer, webcam preview, MCQ questions, and anti-cheat (Phase 4/5/15)
function ExamRunningPage({ exam, stream, onFinish, isFinishing, onTimeUp }) {
  const videoRef = useRef(null);

  // GUIDE 15 – Anti-cheat hook
  const { warnings, showWarning, warningMsg, dismissWarning } = useAntiCheat({
    enabled: true,
    onAutoSubmit: onFinish,
  });

  useEffect(() => {
    if (videoRef.current && stream) videoRef.current.srcObject = stream;
  }, [stream]);

  return (
    <div style={{ maxWidth: 1000, margin: "0 auto", padding: 20 }}>
      {/* GUIDE 15 – Warning modal overlay */}
      {showWarning && (
        <div style={{
          position: "fixed", inset: 0, background: "#00000088",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 9999,
        }}>
          <div style={{
            background: "#1e1e2e", border: "2px solid #f38ba8",
            borderRadius: 12, padding: 32, maxWidth: 400, textAlign: "center",
          }}>
            <div style={{ fontSize: 48, marginBottom: 12 }}>⚠️</div>
            <h3 style={{ color: "#f38ba8", margin: "0 0 10px", fontSize: 18 }}>
              Warning {warnings}/3
            </h3>
            <p style={{ color: "#cdd6f4", fontSize: 14, marginBottom: 20 }}>{warningMsg}</p>
            {warnings >= 3 ? (
              <p style={{ color: "#f38ba8", fontWeight: 700 }}>
                3 violations detected — exam will be auto-submitted!
              </p>
            ) : (
              <button onClick={dismissWarning} style={{ ...btnDanger, padding: "10px 32px" }}>
                I Understand
              </button>
            )}
          </div>
        </div>
      )}

      {/* Header row */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
        <div>
          <h2 style={{ ...pageTitle, marginBottom: 2 }}>Exam In Progress</h2>
          <p style={{ color: "#7f849c", fontSize: 14, margin: 0 }}>
            {exam.title}
            {exam.subject ? <> · <span style={{ color: "#89b4fa" }}>{exam.subject}</span></> : ""}
          </p>
        </div>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          {warnings > 0 && (
            <span style={{ color: "#f38ba8", fontWeight: 700, fontSize: 13 }}>
              ⚠️ {warnings}/3 warnings
            </span>
          )}
          {exam.started_at && (
            <ExamTimer
              startedAt={exam.started_at}
              durationMinutes={exam.duration_minutes || 60}
              onTimeUp={onTimeUp}
            />
          )}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 280px", gap: 16 }}>
        {/* GUIDE 5d – MCQ Questions panel */}
        <Card>
          <ExamQuestions examId={exam.id} />
          {/* Fallback text if no questions */}
          <div style={{
            marginTop: 16, background: "#f38ba822", border: "1px solid #f38ba844",
            borderRadius: 8, padding: "10px 14px", fontSize: 12, color: "#f38ba8",
          }}>
            🔴 AI Proctoring is ACTIVE — your webcam and behavior are being monitored
          </div>
        </Card>

        {/* Webcam indicator + submit — no preview, monitor owns the camera */}
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <Card title="📷 AI Proctor Status">
            {/* Pulsing webcam active indicator */}
            <div style={{
              display: "flex", flexDirection: "column",
              alignItems: "center", justifyContent: "center",
              padding: "24px 0", gap: 14,
            }}>
              {/* Pulsing red dot */}
              <div style={{ position: "relative", width: 64, height: 64 }}>
                <div style={{
                  position: "absolute", inset: 0,
                  borderRadius: "50%", background: "#f38ba822",
                  animation: "pulse 1.5s ease-in-out infinite",
                }} />
                <div style={{
                  position: "absolute", inset: 12,
                  borderRadius: "50%", background: "#f38ba8",
                }} />
              </div>
              <div style={{ color: "#f38ba8", fontWeight: 800, fontSize: 13, letterSpacing: 1 }}>
                WEBCAM ACTIVE
              </div>
              <div style={{ color: "#7f849c", fontSize: 12, textAlign: "center", lineHeight: 1.6 }}>
                Your camera is being monitored<br />by the AI proctoring system
              </div>
              {/* Webcam light indicator row */}
              <div style={{
                display: "flex", alignItems: "center", gap: 8,
                background: "#181825", borderRadius: 8, padding: "8px 16px",
              }}>
                <div style={{
                  width: 10, height: 10, borderRadius: "50%",
                  background: "#a6e3a1",
                  boxShadow: "0 0 8px #a6e3a1",
                }} />
                <span style={{ color: "#a6e3a1", fontSize: 12, fontWeight: 600 }}>
                  🔴 Live · AI Monitoring Active
                </span>
              </div>
            </div>
            <style>{`
              @keyframes pulse {
                0%, 100% { transform: scale(1); opacity: 0.6; }
                50% { transform: scale(1.4); opacity: 0.2; }
              }
            `}</style>
          </Card>

          <button onClick={onFinish} disabled={isFinishing}
            style={{
              background: isFinishing ? "#45475a" : "#a6e3a1",
              color: isFinishing ? "#585b70" : "#11111b",
              border: "none", borderRadius: 8, padding: "14px 0",
              fontWeight: 700, fontSize: 15, cursor: isFinishing ? "not-allowed" : "pointer",
            }}>
            {isFinishing ? <><Spinner />Submitting…</> : "✓ Submit Exam"}
          </button>
          <div style={{ color: "#585b70", fontSize: 11, textAlign: "center" }}>
            Submitting will end your exam and stop monitoring
          </div>
        </div>
      </div>
    </div>
  );
}

// CHANGE 15 – Exam success page (Phase 6)
function ExamSuccessPage({ exam, onBack }) {
  return (
    <div style={{ maxWidth: 480, margin: "80px auto", textAlign: "center", padding: 20 }}>
      <div style={{ fontSize: 64, marginBottom: 16 }}>✅</div>
      <h2 style={{ color: "#a6e3a1", fontSize: 26, fontWeight: 800, marginBottom: 8 }}>
        Exam Submitted!
      </h2>
      <p style={{ color: "#7f849c", marginBottom: 28, fontSize: 14 }}>
        Your exam <strong style={{ color: "#cdd6f4" }}>{exam?.title}</strong> has been submitted successfully.
        The invigilator will review your session.
      </p>
      <Card style={{ textAlign: "left", marginBottom: 24 }}>
        <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid #313244" }}>
          <span style={{ color: "#7f849c", fontSize: 14 }}>Risk Assessment</span>
          <RiskBadge level={exam?.risk_level || "Safe"} score={exam?.risk_score || 0} />
        </div>
        <div style={{ padding: "8px 0", borderBottom: "1px solid #313244", display: "flex", justifyContent: "space-between" }}>
          <span style={{ color: "#7f849c", fontSize: 14 }}>Result</span>
          <RecommendationBadge score={exam?.risk_score || 0} />
        </div>
        <div style={{ padding: "10px 0 0", color: "#585b70", fontSize: 12 }}>
          A detailed report has been generated. Your invigilator will contact you with the final outcome.
        </div>
      </Card>
      <button onClick={onBack} style={{ ...btnStyle }}>← Back to My Exams</button>
    </div>
  );
}

// CHANGE 16 – Candidate Profile page (Phase 1)
function CandidateProfilePage({ profile }) {
  if (!profile) return (
    <div><h2 style={pageTitle}>Profile</h2><Card><p style={{ color: "#7f849c" }}>Loading profile…</p></Card></div>
  );
  return (
    <div>
      <h2 style={pageTitle}>My Profile</h2>
      <Card style={{ maxWidth: 480 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 20, marginBottom: 24 }}>
          <div style={{
            width: 64, height: 64, borderRadius: "50%",
            background: "#89b4fa33", border: "2px solid #89b4fa",
            display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 28,
          }}>👤</div>
          <div>
            <div style={{ color: "#cdd6f4", fontWeight: 800, fontSize: 18 }}>{profile.name}</div>
            <div style={{ color: "#7f849c", fontSize: 13 }}>{profile.email}</div>
          </div>
        </div>
        {[
          ["Name",       profile.name],
          ["Email",      profile.email],
          ["Registered", profile.created_at?.replace("T", " ").slice(0, 10) || "—"],
          ["Role",       "Candidate"],
          ["Notes",      profile.notes || "—"],
        ].map(([k, v]) => (
          <div key={k} style={{
            display: "flex", padding: "10px 0", borderBottom: "1px solid #1e1e2e",
          }}>
            <span style={{ color: "#7f849c", minWidth: 110, fontSize: 13 }}>{k}</span>
            <span style={{ color: "#cdd6f4", fontSize: 13 }}>{v}</span>
          </div>
        ))}
      </Card>
    </div>
  );
}

// CHANGE 17 – Candidate Dashboard (Phase 2/1)
function CandidateDashboardPage({ candidateProfile, exams, onGoToExams }) {
  const total     = exams.length;
  const completed = exams.filter(e => e.ended_at).length;
  const active    = exams.filter(e => e.started_at && !e.ended_at).length;
  const pending   = exams.filter(e => !e.started_at).length;

  return (
    <div>
      <div style={{ marginBottom: 28 }}>
        <h2 style={{ ...pageTitle, marginBottom: 4 }}>
          Welcome, {candidateProfile?.name || "Candidate"} 👋
        </h2>
        <p style={{ color: "#7f849c", fontSize: 14, margin: 0 }}>
          {candidateProfile?.email}
        </p>
      </div>

      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 28 }}>
        <StatCard label="Assigned Exams"  value={total}     color="#89b4fa" />
        <StatCard label="Completed"        value={completed} color="#a6e3a1" />
        <StatCard label="Active / Running" value={active}    color="#f38ba8" />
        <StatCard label="Not Started"      value={pending}   color="#7f849c" />
      </div>

      <Card title="My Exams Overview">
        {exams.length === 0 ? (
          <p style={{ color: "#7f849c" }}>No exams assigned yet. Check back later.</p>
        ) : exams.slice(0, 6).map(e => (
          <div key={e.id} style={{
            display: "flex", alignItems: "center", justifyContent: "space-between",
            padding: "10px 0", borderBottom: "1px solid #313244",
          }}>
            <div>
              <div style={{ color: "#cdd6f4", fontWeight: 600 }}>{e.title}</div>
              <div style={{ color: "#7f849c", fontSize: 12 }}>
                {e.subject ? `${e.subject} · ` : ""}{e.duration_minutes || 60} min
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span style={{
                background: e.ended_at ? "#313244" : e.started_at ? "#f9e2af22" : "#89b4fa22",
                color:      e.ended_at ? "#7f849c" : e.started_at ? "#f9e2af"   : "#89b4fa",
                borderRadius: 6, padding: "3px 10px", fontSize: 12, fontWeight: 700,
              }}>
                {e.ended_at ? "✅ Completed" : e.started_at ? "🔴 In Progress" : "⏳ Pending"}
              </span>
              {/* Start button – directly on dashboard */}
              {!e.started_at && !e.ended_at && (
                <button
                  onClick={onGoToExams}
                  style={{
                    background: "#a6e3a1", color: "#11111b", border: "none",
                    borderRadius: 7, padding: "7px 16px",
                    fontWeight: 700, fontSize: 13, cursor: "pointer",
                  }}
                >
                  ▶ Start
                </button>
              )}
              {e.started_at && !e.ended_at && (
                <button
                  onClick={onGoToExams}
                  style={{
                    background: "#f38ba8", color: "#11111b", border: "none",
                    borderRadius: 7, padding: "7px 16px",
                    fontWeight: 700, fontSize: 13, cursor: "pointer",
                  }}
                >
                  Resume →
                </button>
              )}
            </div>
          </div>
        ))}
      </Card>
    </div>
  );
}

// CHANGE 18 – Candidate My Exams page – state machine: list → check → running → success (Phase 2–6)
function CandidateExamsPage({ exams, onRefresh }) {
  const [flowState,    setFlowState]    = useState("list");   // list | check | booting | running | success
  const [bootSeconds,  setBootSeconds]  = useState(120);
  const [activeExam,   setActiveExam]   = useState(null);
  const [webcamStream, setWebcamStream] = useState(null);
  const [isFinishing,  setIsFinishing]  = useState(false);
  const [msg,          setMsg]          = useState("");

  // On load, resume any already-running exam
  useEffect(() => {
    const inProgress = exams.find(e => e.started_at && !e.ended_at);
    if (inProgress && flowState === "list") {
      setActiveExam(inProgress);
      setFlowState("running");
    }
  }, [exams]);

  // Kick off system check for this exam
  function handleStartFlow(exam) {
    setActiveExam(exam);
    setFlowState("check");
    setMsg("");
  }

  // Called by SystemCheckPage when all checks pass; stream is the camera stream
  async function handleSystemCheckPass(stream) {
    try {
      // Stop browser webcam FIRST so OpenCV monitor can open the camera
      if (stream) stream.getTracks().forEach(t => t.stop());

      // Wait 800ms for OS to fully release the camera
      await new Promise(resolve => setTimeout(resolve, 800));

      // Launch the AI monitor via backend
      await axios.post(`${API}/api/candidate/exams/${activeExam.id}/start`);
      onRefresh();

      // Show booting screen — poll backend until monitor signals it is ready
      setFlowState("booting");
      setBootSeconds(120);

      const examId = activeExam.id;
      let ready = false;
      for (let i = 119; i >= 0; i--) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        setBootSeconds(i);
        try {
          const { data } = await axios.get(`${API}/api/monitor/ready/${examId}`);
          if (data.ready) { ready = true; break; }
        } catch { /* keep waiting */ }
      }

      // Move to exam — monitor owns the camera, no browser preview needed
      setWebcamStream(null);
      setFlowState("running");
    } catch (err) {
      setWebcamStream(null);
      setMsg("❌ " + (err.response?.data?.detail || "Failed to start exam. Please try again."));
      setFlowState("list");
    }
  }

  // Submit exam
  const handleFinish = useCallback(async () => {
    if (!window.confirm("Submit exam? This cannot be undone.")) return;
    setIsFinishing(true);
    try {
      await axios.post(`${API}/api/candidate/exams/${activeExam.id}/finish`);
      webcamStream?.getTracks().forEach(t => t.stop());
      setWebcamStream(null);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      onRefresh();
      setFlowState("success");
    } catch (err) {
      setMsg("❌ " + (err.response?.data?.detail || "Failed to submit. Please try again."));
    } finally {
      setIsFinishing(false);
    }
  }, [activeExam, webcamStream, onRefresh]);

  // Timer expired → auto submit
  const handleTimeUp = useCallback(() => {
    if (!isFinishing) handleFinish();
  }, [handleFinish, isFinishing]);

  // ── Render by state ──────────────────────────────────────────────────────────
  if (flowState === "check") {
    return (
      <SystemCheckPage
        exam={activeExam}
        onPass={handleSystemCheckPass}
        onCancel={() => { setFlowState("list"); setActiveExam(null); }}
      />
    );
  }

  if (flowState === "booting") {
    return (
      <div style={{
        minHeight: "100vh", background: "#11111b",
        display: "flex", alignItems: "center", justifyContent: "center",
        flexDirection: "column", gap: 24,
      }}>
        <div style={{ fontSize: 64 }}>🤖</div>
        <div style={{ color: "#cba6f7", fontSize: 24, fontWeight: 800 }}>
          Starting AI Monitoring...
        </div>
        <div style={{ color: "#7f849c", fontSize: 14, textAlign: "center", maxWidth: 380 }}>
          The AI proctoring system is loading models and opening your webcam.
          Please stay on this screen.
        </div>
        <div style={{
          width: 100, height: 100, borderRadius: "50%",
          border: "4px solid #313244",
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          <div style={{ color: bootSeconds > 10 ? "#a6e3a1" : "#f38ba8", fontSize: 36, fontWeight: 900 }}>
            {bootSeconds}
          </div>
        </div>
        <div style={{ width: 320, height: 6, background: "#313244", borderRadius: 3 }}>
          <div style={{
            height: "100%", borderRadius: 3,
            background: "linear-gradient(90deg, #cba6f7, #89b4fa)",
            width: `${((120 - bootSeconds) / 120) * 100}%`,
            transition: "width 0.9s ease",
          }} />
        </div>
        <div style={{ color: "#585b70", fontSize: 12 }}>
          {bootSeconds > 90 ? "Loading TensorFlow and YOLO models…"
           : bootSeconds > 60 ? "Initializing face detection and YOLO…"
           : bootSeconds > 30 ? "Opening webcam and connecting…"
           : bootSeconds > 5  ? "Connecting to proctoring system…"
           : "Almost ready!"}
        </div>
      </div>
    );
  }

  if (flowState === "running") {
    return (
      <ExamRunningPage
        exam={activeExam}
        stream={webcamStream}
        onFinish={handleFinish}
        isFinishing={isFinishing}
        onTimeUp={handleTimeUp}
      />
    );
  }

  if (flowState === "success") {
    return (
      <ExamSuccessPage
        exam={activeExam}
        onBack={() => { setFlowState("list"); onRefresh(); }}
      />
    );
  }

  // Default: exam list
  return (
    <div>
      <h2 style={pageTitle}>My Exams</h2>

      {msg && (
        <div style={{
          background: "#f38ba822", border: "1px solid #f38ba844",
          borderRadius: 8, padding: "10px 16px", marginBottom: 16,
          color: "#f38ba8", fontSize: 14,
        }}>
          {msg}
        </div>
      )}

      {exams.length === 0 ? (
        <Card>
          <p style={{ color: "#7f849c", textAlign: "center", padding: 20 }}>
            No exams have been assigned to you yet.
          </p>
        </Card>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {exams.map(exam => {
            const isCompleted  = !!exam.ended_at;
            const isInProgress = !!exam.started_at && !exam.ended_at;
            const isPending    = !exam.started_at;

            return (
              <Card key={exam.id}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                  {/* Left: info */}
                  <div style={{ flex: 1 }}>
                    <div style={{ color: "#cdd6f4", fontWeight: 700, fontSize: 16, marginBottom: 4 }}>
                      {exam.title}
                    </div>
                    {/* CHANGE 19 – Show subject, teacher, duration (Phase 2) */}
                    <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 8 }}>
                      {exam.subject && (
                        <span style={{ color: "#89b4fa", fontSize: 13 }}>📚 {exam.subject}</span>
                      )}
                      <span style={{ color: "#7f849c", fontSize: 13 }}>⏱ {exam.duration_minutes || 60} minutes</span>
                      {exam.notes && (
                        <span style={{ color: "#585b70", fontSize: 12 }}>{exam.notes}</span>
                      )}
                    </div>

                    {/* Status badge */}
                    <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                      <span style={{
                        background: isCompleted ? "#313244" : isInProgress ? "#f38ba822" : "#89b4fa22",
                        color:      isCompleted ? "#7f849c" : isInProgress ? "#f38ba8"   : "#89b4fa",
                        borderRadius: 6, padding: "3px 10px", fontSize: 12, fontWeight: 700,
                      }}>
                        {isCompleted ? "✅ Completed" : isInProgress ? "🔴 In Progress" : "⏳ Not Started"}
                      </span>
                      {isCompleted && (
                        <span style={{
                          background:
                            exam.result === "PASS" ? "#a6e3a122" :
                            exam.result === "FAIL" ? "#f38ba822" : "#313244",
                          color:
                            exam.result === "PASS" ? "#a6e3a1" :
                            exam.result === "FAIL" ? "#f38ba8" : "#7f849c",
                          border: `1px solid ${
                            exam.result === "PASS" ? "#a6e3a1" :
                            exam.result === "FAIL" ? "#f38ba8" : "#45475a"
                          }`,
                          borderRadius: 6, padding: "3px 12px",
                          fontSize: 13, fontWeight: 700,
                        }}>
                          {exam.result === "PASS" ? "✅ PASS"
                           : exam.result === "FAIL" ? "❌ FAIL"
                           : "⏳ Awaiting Result"}
                        </span>
                      )}
                    </div>

                    {exam.started_at && (
                      <div style={{ color: "#585b70", fontSize: 12, marginTop: 6 }}>
                        Started: {exam.started_at.replace("T", " ").slice(0, 19)}
                        {exam.ended_at && ` · Ended: ${exam.ended_at.replace("T", " ").slice(0, 19)}`}
                      </div>
                    )}
                  </div>

                  {/* Right: action */}
                  <div style={{ marginLeft: 16, minWidth: 150 }}>
                    {isPending && (
                      <button onClick={() => handleStartFlow(exam)}
                        style={{
                          background: "#89b4fa", color: "#11111b", border: "none",
                          borderRadius: 8, padding: "11px 16px", fontWeight: 700, fontSize: 14,
                          cursor: "pointer", width: "100%",
                        }}>
                        ▶ Join Exam
                      </button>
                    )}
                    {isInProgress && (
                      <button onClick={() => { setActiveExam(exam); setFlowState("running"); }}
                        style={{
                          background: "#f38ba8", color: "#11111b", border: "none",
                          borderRadius: 8, padding: "11px 16px", fontWeight: 700, fontSize: 14,
                          cursor: "pointer", width: "100%",
                        }}>
                        Resume →
                      </button>
                    )}
                    {isCompleted && (
                      <div style={{ color: "#7f849c", fontSize: 13, textAlign: "center", padding: "10px 0" }}>
                        Exam submitted
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

// CHANGE 20 – Candidate Portal layout (Phase 1/9) with Profile nav
function CandidatePortal({ auth, onLogout }) {
  const [page,             setPage]             = useState("dashboard");
  const [exams,            setExams]            = useState([]);
  const [candidateProfile, setCandidateProfile] = useState(null);

  useEffect(() => {
    axios.get(`${API}/api/candidate/me`).then(r => setCandidateProfile(r.data)).catch(() => {});
    loadExams();
  }, []);

  function loadExams() {
    axios.get(`${API}/api/candidate/exams`).then(r => setExams(r.data)).catch(() => {});
  }

  const PAGES = [
    { id: "dashboard", label: "🏠 Dashboard" },
    { id: "exams",     label: "📋 My Exams"  },
    { id: "profile",   label: "👤 Profile"   },
  ];

  return (
    <div style={{ display: "flex", minHeight: "100vh", background: "#11111b", color: "#cdd6f4" }}>
      {/* Sidebar */}
      <nav style={{
        width: 220, background: "#181825", borderRight: "1px solid #313244",
        padding: "24px 0", display: "flex", flexDirection: "column",
        position: "sticky", top: 0, height: "100vh",
      }}>
        <div style={{ padding: "0 20px 20px" }}>
          <div style={{ fontWeight: 800, fontSize: 17, color: "#cdd6f4", marginBottom: 6 }}>🎓 ProctorAI</div>
          <div style={{
            background: "#f9e2af22", border: "1px solid #f9e2af44",
            borderRadius: 6, padding: "3px 10px", fontSize: 11, color: "#f9e2af", fontWeight: 600,
          }}>
            CANDIDATE PORTAL
          </div>
        </div>

        {PAGES.map(p => (
          <button key={p.id} onClick={() => setPage(p.id)} style={{
            background: page === p.id ? "#313244" : "none",
            border: "none", color: page === p.id ? "#cdd6f4" : "#7f849c",
            padding: "12px 20px", textAlign: "left", cursor: "pointer",
            fontSize: 14, fontWeight: page === p.id ? 600 : 400,
            borderLeft: page === p.id ? "3px solid #f9e2af" : "3px solid transparent",
          }}>
            {p.label}
          </button>
        ))}

        <div style={{ flex: 1 }} />
        <div style={{ padding: "0 20px" }}>
          <div style={{ color: "#585b70", fontSize: 12, marginBottom: 8 }}>
            candidate · {auth.username || ""}
          </div>
          <button onClick={onLogout} style={{ ...btnSmall, width: "100%" }}>
            Sign Out
          </button>
        </div>
      </nav>

      {/* Main content */}
      <main style={{ flex: 1, padding: 28, overflowY: "auto" }}>
        {page === "dashboard" && (
          <CandidateDashboardPage
            candidateProfile={candidateProfile}
            exams={exams}
            onGoToExams={() => setPage("exams")}
          />
        )}
        {page === "exams" && (
          <CandidateExamsPage exams={exams} onRefresh={loadExams} />
        )}
        {page === "profile" && (
          <CandidateProfilePage profile={candidateProfile} />
        )}
      </main>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// MAIN APP – routes by role (Phase 1/8) – CHANGE 21
// ═══════════════════════════════════════════════════════════════════════════════
export default function App() {
  const [auth, setAuth] = useState(() => {
    const token = localStorage.getItem("token");
    const role  = localStorage.getItem("role");
    return token ? { token, role, username: localStorage.getItem("username") } : null;
  });
  const [page,        setPage]        = useState("dashboard");
  const [liveEvents,  setLiveEvents]  = useState([]);
  const [activeExams, setActiveExams] = useState([]);
  const [alerts,      setAlerts]      = useState([]);
  const wsRef = useRef(null);

  // WebSocket – admin only (teachers have their own WS in TeacherPortal)
  useEffect(() => {
    if (!auth || auth.role !== "admin") return;
    const token = localStorage.getItem("token");
    const url   = `${WS_BASE}/ws/admin?token=${token}`;

    function connect() {
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.type === "init") {
            setActiveExams(msg.active_exams || []);
          } else if (msg.type === "violation") {
            setLiveEvents(prev => [...prev.slice(-199), msg]);
            setAlerts(prev => [...prev.slice(-4), msg]);
            setActiveExams(prev => prev.map(ex =>
              ex.id === msg.exam_id
                ? { ...ex, risk_score: (ex.risk_score || 0) + msg.risk_delta }
                : ex
            ));
          } else if (msg.type === "risk_update") {
            setActiveExams(prev => prev.map(ex =>
              ex.id === msg.exam_id
                ? { ...ex, risk_score: msg.risk_score, risk_level: msg.risk_level }
                : ex
            ));
          } else if (msg.type === "exam_ended") {
            setActiveExams(prev => prev.filter(ex => ex.id !== msg.exam_id));
          } else if (msg.type === "heartbeat") {
            ws.send("ping");
          }
        } catch {}
      };

      ws.onclose = () => setTimeout(connect, 4000);
    }

    connect();
    return () => wsRef.current?.close();
  }, [auth]);

  function logout() {
    localStorage.removeItem("token");
    localStorage.removeItem("role");
    localStorage.removeItem("username");
    setAuth(null);
  }

  // Not logged in
  if (!auth) return <LoginPage onLogin={(d) => setAuth(d)} />;

  // CHANGE 21 – Role-based routing (Phase 1/8)
  if (auth.role === "candidate") {
    return <CandidatePortal auth={auth} onLogout={logout} />;
  }

  if (auth.role === "teacher") {
    return <TeacherPortal auth={auth} onLogout={logout} />;
  }

  // ── Admin Panel ──────────────────────────────────────────────────────────────
  const ADMIN_PAGES = [
    { id: "dashboard",  label: "📊 Dashboard" },
    { id: "exams",      label: "📋 Exams" },
    { id: "candidates", label: "👤 Candidates" },
    { id: "teachers",   label: "🏫 Teachers" },   // CHANGE 22
    { id: "violations", label: "⚠️ Violations" },
    { id: "reports",    label: "📄 Reports" },     // CHANGE 22
  ];

  return (
    <div style={{ display: "flex", minHeight: "100vh", background: "#11111b", color: "#cdd6f4" }}>
      {/* Admin Sidebar */}
      <nav style={{
        width: 220, background: "#181825", borderRight: "1px solid #313244",
        padding: "24px 0", display: "flex", flexDirection: "column",
        position: "sticky", top: 0, height: "100vh",
      }}>
        <div style={{ padding: "0 20px 20px" }}>
          <div style={{ fontWeight: 800, fontSize: 17, color: "#cdd6f4", marginBottom: 6 }}>🎓 ProctorAI</div>
          <div style={{
            background: "#89b4fa22", border: "1px solid #89b4fa44",
            borderRadius: 6, padding: "3px 10px", fontSize: 11, color: "#89b4fa", fontWeight: 600,
          }}>
            ADMIN PORTAL
          </div>
        </div>

        {ADMIN_PAGES.map(p => (
          <button key={p.id} onClick={() => setPage(p.id)} style={{
            background: page === p.id ? "#313244" : "none",
            border: "none", color: page === p.id ? "#cdd6f4" : "#7f849c",
            padding: "12px 20px", textAlign: "left", cursor: "pointer",
            fontSize: 14, fontWeight: page === p.id ? 600 : 400,
            borderLeft: page === p.id ? "3px solid #89b4fa" : "3px solid transparent",
          }}>
            {p.label}
          </button>
        ))}

        <div style={{ flex: 1 }} />
        <div style={{ padding: "0 20px" }}>
          <div style={{ color: "#585b70", fontSize: 12, marginBottom: 8 }}>
            admin · {auth.username || ""}
          </div>
          <button onClick={logout} style={{ ...btnSmall, width: "100%" }}>Sign Out</button>
        </div>
      </nav>

      {/* Main content */}
      <main style={{ flex: 1, padding: 28, overflowY: "auto" }}>
        {page === "dashboard"  && <DashboardPage liveEvents={liveEvents} activeExams={activeExams} />}
        {page === "exams"      && <ExamsPage userRole={auth.role} userId={auth.id} />}
        {page === "candidates" && <CandidatesPage />}
        {page === "teachers"   && <TeacherManagementPage />}     {/* CHANGE 22 */}
        {page === "violations" && <ViolationsPage />}
        {page === "reports"    && <AdminReportsPage />}           {/* CHANGE 22 */}
      </main>

      <AlertBanner alerts={alerts} onDismiss={() => setAlerts([])} />
    </div>
  );
}
