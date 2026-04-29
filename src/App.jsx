import { useState, useEffect, useRef } from "react";
import "./App.css";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:3001";

const DEFAULT_CONFIG = {
  startUrl: "",
  loginUrl: "",
  username: "",
  password: "",
  usernameSelector: "input[name=email], input[type=email]",
  passwordSelector: "input[name=password], input[type=password]",
  submitSelector: "button[type=submit], input[type=submit]",
  postLoginSelector: "nav, .sidebar, .navbar, main, #app",
  maxPages: 100,
  actionDelay: 800,
  pageTimeout: 20000,
  checkTimeout: 8000,
  checkConcurrency: 10,
};

function Field({ label, name, value, onChange, type = "text", placeholder = "", hint }) {
  return (
    <div className="field">
      <label className="field-label">{label}</label>
      {hint && <span className="field-hint">{hint}</span>}
      <input
        type={type}
        name={name}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        className="field-input"
        autoComplete={type === "password" ? "current-password" : "off"}
      />
    </div>
  );
}

function NumberField({ label, name, value, onChange, hint }) {
  return (
    <div className="field">
      <label className="field-label">{label}</label>
      {hint && <span className="field-hint">{hint}</span>}
      <input
        type="number"
        name={name}
        value={value}
        onChange={onChange}
        className="field-input field-input--sm"
      />
    </div>
  );
}

export default function App() {
  const [config, setConfig] = useState(DEFAULT_CONFIG);
  const [phase, setPhase] = useState("form"); // form | running | stopping | done | error
  const [jobId, setJobId] = useState(null);
  const [logs, setLogs] = useState([]);
  const [stats, setStats] = useState(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const logsEndRef = useRef(null);
  const esRef = useRef(null);

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  function handleChange(e) {
    const { name, value, type } = e.target;
    setConfig((c) => ({ ...c, [name]: type === "number" ? Number(value) : value }));
  }

  async function handleStart(e) {
    e.preventDefault();
    setLogs([]);
    setStats(null);
    setPhase("running");

    try {
      const res = await fetch(`${API_BASE}/api/crawl`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to start");
      setJobId(data.id);
      subscribeToJob(data.id);
    } catch (err) {
      setLogs(["Error: " + err.message]);
      setPhase("error");
    }
  }

  function subscribeToJob(id) {
    let errorCount = 0;

    function connect() {
      const es = new EventSource(`${API_BASE}/api/crawl/${id}/stream`);
      esRef.current = es;

      es.onmessage = (e) => {
        errorCount = 0; // reset on successful message
        const data = JSON.parse(e.data);
        if (data.type === "progress") {
          setLogs((l) => [...l, data.message]);
        } else if (data.type === "done") {
          setStats(data.stats);
          setPhase("done");
          es.close();
        } else if (data.type === "error") {
          setPhase("error");
          es.close();
        }
      };

      es.onerror = () => {
        es.close();
        errorCount++;
        if (errorCount >= 3) {
          // 3 consecutive failures — poll for report instead
          setLogs((l) => [...l, "⚠️  Connection lost — checking for report…"]);
          pollForReport(id);
        } else {
          // Transient error — reconnect after 2s
          setTimeout(connect, 2000);
        }
      };
    }

    connect();
  }

  async function pollForReport(id) {
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      try {
        const res = await fetch(`${API_BASE}/api/crawl/${id}/status`);
        const data = await res.json();
        if (data.status === "done" || data.status === "stopped") {
          setStats(data.stats);
          setPhase("done");
          return;
        } else if (data.status === "error") {
          setPhase("error");
          return;
        }
      } catch { /* keep polling */ }
    }
    setPhase("error");
  }

  async function handleStop() {
    if (!jobId) return;
    setPhase("stopping");
    setLogs((l) => [...l, "🛑  Stop requested — saving partial report…"]);
    try {
      await fetch(`${API_BASE}/api/crawl/${jobId}/stop`, { method: "POST" });
      // SSE stream stays open — crawler finishes current page then emits done
    } catch {
      esRef.current?.close();
      setPhase("error");
    }
  }

  function handleReset() {
    esRef.current?.close();
    setPhase("form");
    setLogs([]);
    setStats(null);
    setJobId(null);
  }

  function openReport() {
    window.open(`${API_BASE}/api/crawl/${jobId}/report`, "_blank");
  }

  return (
    <div className="app">
      <header className="header">
        <div className="header-inner">
          <div className="logo">
            <span className="logo-icon">⬡</span>
            <span className="logo-text">LinkProbe</span>
          </div>
          <span className="header-sub">Broken link crawler</span>
        </div>
      </header>

      <main className="main">
        {phase === "form" && (
          <form className="form-card" onSubmit={handleStart}>
            <div className="form-section">
              <h2 className="section-title">Target</h2>
              <div className="fields-row">
                <Field label="Start URL" name="startUrl" value={config.startUrl} onChange={handleChange} placeholder="https://example.com/dashboard" />
                <Field label="Login URL" name="loginUrl" value={config.loginUrl} onChange={handleChange} placeholder="https://example.com/login" />
              </div>
            </div>

            <div className="form-section">
              <h2 className="section-title">Credentials</h2>
              <div className="fields-row">
                <Field label="Username / Email" name="username" value={config.username} onChange={handleChange} placeholder="user@example.com" />
                <Field label="Password" name="password" value={config.password} onChange={handleChange} type="password" placeholder="••••••••" />
              </div>
            </div>

            <button
              type="button"
              className="advanced-toggle"
              onClick={() => setShowAdvanced((v) => !v)}
            >
              {showAdvanced ? "▲" : "▼"} Advanced settings
            </button>

            {showAdvanced && (
              <div className="form-section form-section--advanced">
                <h2 className="section-title">Selectors</h2>
                <div className="fields-col">
                  <Field label="Username field selector" name="usernameSelector" value={config.usernameSelector} onChange={handleChange} hint="CSS selector for the email/username input" />
                  <Field label="Password field selector" name="passwordSelector" value={config.passwordSelector} onChange={handleChange} hint="CSS selector for the password input" />
                  <Field label="Submit button selector" name="submitSelector" value={config.submitSelector} onChange={handleChange} hint="CSS selector for the login submit button" />
                  <Field label="Post-login element selector" name="postLoginSelector" value={config.postLoginSelector} onChange={handleChange} hint="Element that appears after successful login" />
                </div>
                <h2 className="section-title" style={{ marginTop: "1.5rem" }}>Limits</h2>
                <div className="fields-row fields-row--3">
                  <NumberField label="Max pages" name="maxPages" value={config.maxPages} onChange={handleChange} hint="Stop crawling after N pages" />
                  <NumberField label="Action delay (ms)" name="actionDelay" value={config.actionDelay} onChange={handleChange} hint="Wait after page load" />
                  <NumberField label="Page timeout (ms)" name="pageTimeout" value={config.pageTimeout} onChange={handleChange} hint="Per-page load timeout" />
                  <NumberField label="Check timeout (ms)" name="checkTimeout" value={config.checkTimeout} onChange={handleChange} hint="Per-link HTTP timeout" />
                  <NumberField label="Concurrency" name="checkConcurrency" value={config.checkConcurrency} onChange={handleChange} hint="Parallel link checks" />
                </div>
              </div>
            )}

            <div className="form-footer">
              <button type="submit" className="btn btn--primary">
                Start crawl →
              </button>
            </div>
          </form>
        )}

        {(phase === "running" || phase === "stopping" || phase === "done" || phase === "error") && (
          <div className="run-layout">
            <div className="run-header">
              <div className="run-status">
                {(phase === "running" || phase === "stopping") && <span className="status-dot status-dot--running" />}
                {phase === "done" && <span className="status-dot status-dot--done" />}
                {phase === "error" && <span className="status-dot status-dot--error" />}
                <span className="run-status-text">
                  {phase === "running" ? "Crawling…"
                    : phase === "stopping" ? "Stopping — saving report…"
                    : phase === "done" ? "Complete"
                    : "Stopped / Error"}
                </span>
              </div>
              <div className="run-actions">
                {phase === "running" && (
                  <button className="btn btn--danger" onClick={handleStop}>Stop</button>
                )}
                {phase === "stopping" && (
                  <button className="btn btn--danger" disabled style={{ opacity: 0.5 }}>Stopping…</button>
                )}
                {phase === "done" && (
                  <button className="btn btn--primary" onClick={openReport}>Open report ↗</button>
                )}
                <button className="btn btn--ghost" onClick={handleReset}>New crawl</button>
              </div>
            </div>

            {stats && (
              <div className="stats-bar">
                <div className="stat-pill"><span className="stat-n">{stats.pages}</span><span className="stat-l">pages</span></div>
                <div className="stat-pill"><span className="stat-n">{stats.total}</span><span className="stat-l">links checked</span></div>
                <div className={`stat-pill ${stats.broken > 0 ? "stat-pill--bad" : "stat-pill--good"}`}>
                  <span className="stat-n">{stats.broken}</span><span className="stat-l">broken</span>
                </div>
                <div className="stat-pill stat-pill--good"><span className="stat-n">{stats.ok}</span><span className="stat-l">ok</span></div>
              </div>
            )}

            <div className="log-box">
              {logs.map((line, i) => (
                <div key={i} className={`log-line ${line.startsWith("❌") ? "log-line--err" : line.startsWith("✅") ? "log-line--ok" : ""}`}>
                  {line}
                </div>
              ))}
              {phase === "running" && (
                <div className="log-line log-line--pulse">●</div>
              )}
              <div ref={logsEndRef} />
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
