import { useState, useRef, useEffect } from "react";

const API = "/api";

// ── Grafana Faro ──────────────────────────────────────────────────────────────
let faro = null;

function initFaro() {
  const url = import.meta.env.VITE_FARO_URL;
  if (!url || faro) return;
  // Faro is loaded via CDN script tag in index.html
  // Wait for it to be available
  const attempt = () => {
    if (!window.GrafanaFaroWebSdk) return setTimeout(attempt, 200);
    try {
      faro = window.GrafanaFaroWebSdk.initializeFaro({
        url,
        app: {
          name: import.meta.env.VITE_FARO_APP_NAME || "mise-en-place",
          version: "1.0.0",
          environment: import.meta.env.MODE || "production",
        },
      });
      console.log("Faro initialized →", url);
    } catch (e) {
      console.warn("Faro init failed:", e);
    }
  };
  attempt();
}

function faroEvent(name, attributes = {}) {
  try { faro?.api?.pushEvent(name, attributes); } catch (_) {}
}

function faroError(err) {
  try { faro?.api?.pushError(err); } catch (_) {}
}


// ── API helpers ───────────────────────────────────────────────────────────────
async function apiFetch(path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  return res.json();
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function StarRating({ rating, onChange }) {
  const [hover, setHover] = useState(0);
  return (
    <span className="stars">
      {[1, 2, 3, 4, 5].map((s) => (
        <span
          key={s}
          style={{
            color: s <= (hover || rating) ? "#f59e0b" : "#d1d5db",
            fontSize: 14,
            cursor: onChange ? "pointer" : "default",
          }}
          onMouseEnter={() => onChange && setHover(s)}
          onMouseLeave={() => onChange && setHover(0)}
          onClick={() => onChange && onChange(s)}
        >
          ★
        </span>
      ))}
    </span>
  );
}

function TypingIndicator() {
  return (
    <div className="msg msg-ai">
      <div className="msg-bubble typing-bubble">
        <span className="dot" /><span className="dot" /><span className="dot" />
      </div>
    </div>
  );
}

function Spinner() {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", flex: 1 }}>
      <div className="spinner" />
    </div>
  );
}

// ── Main App ──────────────────────────────────────────────────────────────────
export default function App() {
  const [recipes, setRecipes] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [activeRecipe, setActiveRecipe] = useState(null);
  const [tab, setTab] = useState("recipe");
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingRecipes, setIsLoadingRecipes] = useState(true);
  const [isLoadingRecipe, setIsLoadingRecipe] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [newMode, setNewMode] = useState(null);
  const [newInput, setNewInput] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState(null);
  const bottomRef = useRef(null);

  // Init Faro on mount
  useEffect(() => { initFaro(); }, []);

  // Load recipe list on mount
  useEffect(() => {
    apiFetch("/recipes")
      .then((data) => {
        setRecipes(data);
        if (data.length > 0) setActiveId(data[0].id);
      })
      .catch(() => setError("Couldn't load recipes. Is the backend running?"))
      .finally(() => setIsLoadingRecipes(false));
  }, []);

  // Load full recipe (with messages) when activeId changes
  useEffect(() => {
    if (!activeId) return;
    setIsLoadingRecipe(true);
    apiFetch(`/recipes/${activeId}`)
      .then(setActiveRecipe)
      .catch(() => setError("Couldn't load recipe."))
      .finally(() => setIsLoadingRecipe(false));
  }, [activeId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeRecipe?.history, isLoading]);

  // ── Send chat message ─────────────────────────────────────────────────────
  async function sendMessage() {
    if (!input.trim() || isLoading) return;
    const content = input.trim();
    setInput("");

    // Optimistic user message
    setActiveRecipe((prev) => ({
      ...prev,
      history: [...prev.history, { role: "user", content }],
    }));
    faroEvent("chat.message_sent", { recipe_id: String(activeId), recipe_name: activeRecipe?.name });
    setIsLoading(true);

    try {
      const data = await apiFetch(`/recipes/${activeId}/chat`, {
        method: "POST",
        body: JSON.stringify({ content }),
      });

      if (data.recipe) {
        faroEvent("recipe.updated", { recipe_id: String(activeId), version: String(data.recipe.version) });
        // Recipe was updated — replace full recipe state
        setActiveRecipe(data.recipe);
        // Update summary in sidebar
        setRecipes((prev) =>
          prev.map((r) => (r.id === activeId ? { ...r, version: data.recipe.version } : r))
        );
      } else {
        // Just append assistant message
        setActiveRecipe((prev) => ({
          ...prev,
          history: [...prev.history, data.message],
        }));
      }
    } catch (err) {
      faroError(err);
      setActiveRecipe((prev) => ({
        ...prev,
        history: [
          ...prev.history,
          { role: "assistant", content: "Something went wrong. Please try again." },
        ],
      }));
    }
    setIsLoading(false);
  }

  // ── Create recipe ─────────────────────────────────────────────────────────
  async function createRecipe() {
    if (!newInput.trim() || isCreating) return;
    setIsCreating(true);
    setError(null);

    try {
      const recipe = await apiFetch("/recipes", {
        method: "POST",
        body: JSON.stringify({ mode: newMode === "chat" ? "describe" : "paste", input: newInput }),
      });

      faroEvent("recipe.created", { mode: newMode, name: recipe.name });
      setRecipes((prev) => [recipe, ...prev]);
      setActiveId(recipe.id);
      setActiveRecipe({ ...recipe, history: [] });
      setTab("recipe");
      setShowNew(false);
      setNewInput("");
      setNewMode(null);
    } catch (err) {
      setError("Couldn't create recipe. Please try again.");
    }
    setIsCreating(false);
  }

  // ── Update rating ─────────────────────────────────────────────────────────
  async function updateRating(rating) {
    if (!activeRecipe) return;
    try {
      const updated = await apiFetch(`/recipes/${activeId}`, {
        method: "PATCH",
        body: JSON.stringify({ rating }),
      });
      setActiveRecipe(updated);
      setRecipes((prev) => prev.map((r) => (r.id === activeId ? { ...r, rating } : r)));
    } catch (_) {}
  }

  // ── Delete recipe ─────────────────────────────────────────────────────────
  async function deleteRecipe(id) {
    if (!confirm("Delete this recipe?")) return;
    await apiFetch(`/recipes/${id}`, { method: "DELETE" });
    faroEvent("recipe.deleted", { recipe_id: String(id) });
    const remaining = recipes.filter((r) => r.id !== id);
    setRecipes(remaining);
    if (activeId === id) {
      setActiveId(remaining[0]?.id || null);
      setActiveRecipe(null);
    }
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,300;0,9..144,500;1,9..144,300&family=DM+Sans:wght@400;500&display=swap');

        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
        body { background: #0f0f0f; }

        .app {
          display: flex;
          height: 100vh;
          max-width: 1100px;
          margin: 0 auto;
          font-family: 'DM Sans', sans-serif;
          color: #1a1a1a;
          background: #fafaf8;
          box-shadow: 0 0 80px rgba(0,0,0,0.4);
        }

        .sidebar {
          width: 240px;
          min-width: 240px;
          background: #1c1c1a;
          display: flex;
          flex-direction: column;
          overflow: hidden;
        }

        .sidebar-header { padding: 28px 20px 16px; border-bottom: 1px solid #2e2e2b; }

        .app-logo {
          font-family: 'Fraunces', serif;
          font-size: 20px;
          font-weight: 500;
          color: #f5f0e8;
          letter-spacing: -0.3px;
        }

        .app-tagline { font-size: 11px; color: #666; margin-top: 2px; letter-spacing: 0.3px; text-transform: uppercase; }

        .recipe-list { flex: 1; overflow-y: auto; padding: 8px 0; }

        .recipe-item {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 10px 16px;
          cursor: pointer;
          border-left: 3px solid transparent;
          transition: all 0.15s;
          position: relative;
        }

        .recipe-item:hover { background: #252521; }
        .recipe-item.active { background: #252521; border-left-color: #c8a97e; }
        .recipe-item:hover .delete-btn { opacity: 1; }

        .delete-btn {
          position: absolute;
          right: 10px;
          top: 50%;
          transform: translateY(-50%);
          background: none;
          border: none;
          color: #555;
          cursor: pointer;
          font-size: 14px;
          opacity: 0;
          transition: opacity 0.15s;
          padding: 2px 4px;
        }

        .delete-btn:hover { color: #e55; }

        .recipe-emoji { font-size: 18px; }
        .recipe-info { flex: 1; min-width: 0; }

        .recipe-title {
          font-size: 13px;
          font-weight: 500;
          color: #e8e4dc;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .recipe-meta { font-size: 11px; color: #555; margin-top: 1px; }

        .version-badge {
          font-size: 10px;
          color: #c8a97e;
          background: rgba(200,169,126,0.12);
          padding: 1px 5px;
          border-radius: 3px;
          flex-shrink: 0;
        }

        .new-recipe-btn {
          margin: 12px 16px;
          padding: 9px;
          background: transparent;
          border: 1px solid #333;
          border-radius: 8px;
          color: #888;
          font-family: 'DM Sans', sans-serif;
          font-size: 12px;
          cursor: pointer;
          transition: all 0.15s;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
        }

        .new-recipe-btn:hover { border-color: #c8a97e; color: #c8a97e; }

        .main { flex: 1; display: flex; flex-direction: column; overflow: hidden; }

        .recipe-header { padding: 24px 28px 0; border-bottom: 1px solid #e8e4dc; }

        .recipe-header-top {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          margin-bottom: 16px;
        }

        .recipe-name-row { display: flex; align-items: center; gap: 12px; }
        .recipe-big-emoji { font-size: 32px; }

        .recipe-name {
          font-family: 'Fraunces', serif;
          font-size: 26px;
          font-weight: 300;
          color: #1a1a1a;
          letter-spacing: -0.5px;
        }

        .recipe-submeta { display: flex; gap: 12px; align-items: center; margin-top: 4px; }
        .recipe-submeta span { font-size: 12px; color: #888; }
        .tags { display: flex; gap: 6px; flex-wrap: wrap; }

        .tag {
          font-size: 11px;
          padding: 2px 8px;
          background: #f0ece4;
          border-radius: 20px;
          color: #666;
          text-transform: capitalize;
        }

        .tabs { display: flex; }

        .tab-btn {
          padding: 10px 18px;
          background: none;
          border: none;
          border-bottom: 2px solid transparent;
          font-family: 'DM Sans', sans-serif;
          font-size: 13px;
          font-weight: 500;
          color: #999;
          cursor: pointer;
          transition: all 0.15s;
          margin-bottom: -1px;
        }

        .tab-btn.active { color: #1a1a1a; border-bottom-color: #1a1a1a; }
        .tab-btn:hover:not(.active) { color: #555; }

        .recipe-content { flex: 1; overflow-y: auto; padding: 24px 28px; }

        .two-col { display: grid; grid-template-columns: 1fr 1.4fr; gap: 32px; }

        .section-label {
          font-size: 10px;
          font-weight: 500;
          letter-spacing: 1.2px;
          text-transform: uppercase;
          color: #b0a898;
          margin-bottom: 12px;
        }

        .ingredient-list { list-style: none; }

        .ingredient-list li {
          font-size: 14px;
          color: #333;
          padding: 6px 0;
          border-bottom: 1px solid #f0ece4;
          line-height: 1.5;
        }

        .ingredient-list li:last-child { border-bottom: none; }

        .step-list { list-style: none; counter-reset: step; }

        .step-list li {
          counter-increment: step;
          display: flex;
          gap: 14px;
          padding: 10px 0;
          border-bottom: 1px solid #f0ece4;
          font-size: 14px;
          color: #333;
          line-height: 1.6;
        }

        .step-list li:last-child { border-bottom: none; }

        .step-list li::before {
          content: counter(step);
          min-width: 22px;
          height: 22px;
          background: #1a1a1a;
          color: white;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 11px;
          font-weight: 500;
          margin-top: 2px;
          flex-shrink: 0;
        }

        .notes-box {
          margin-top: 20px;
          padding: 14px 16px;
          background: #fdf8f0;
          border-left: 3px solid #c8a97e;
          border-radius: 0 6px 6px 0;
          font-size: 13px;
          color: #6b5e4e;
          font-style: italic;
          line-height: 1.6;
        }

        .chat-area {
          flex: 1;
          overflow-y: auto;
          padding: 20px 28px;
          display: flex;
          flex-direction: column;
          gap: 16px;
        }

        .chat-empty {
          flex: 1;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          color: #bbb;
          gap: 8px;
          text-align: center;
        }

        .chat-empty .big-icon { font-size: 36px; margin-bottom: 4px; }
        .chat-empty p { font-size: 13px; line-height: 1.6; max-width: 280px; }

        .msg { display: flex; }
        .msg-ai { justify-content: flex-start; }
        .msg-user { justify-content: flex-end; }

        .msg-bubble {
          max-width: 75%;
          padding: 11px 14px;
          border-radius: 14px;
          font-size: 14px;
          line-height: 1.6;
        }

        .msg-ai .msg-bubble { background: #f2ede6; color: #1a1a1a; border-bottom-left-radius: 4px; }
        .msg-user .msg-bubble { background: #1a1a1a; color: #f5f0e8; border-bottom-right-radius: 4px; }

        .typing-bubble { display: flex; align-items: center; gap: 4px; padding: 14px 18px; }

        .dot {
          width: 7px; height: 7px;
          background: #bbb;
          border-radius: 50%;
          animation: bounce 1.2s infinite;
        }
        .dot:nth-child(2) { animation-delay: 0.15s; }
        .dot:nth-child(3) { animation-delay: 0.3s; }

        @keyframes bounce {
          0%, 60%, 100% { transform: translateY(0); opacity: 0.5; }
          30% { transform: translateY(-5px); opacity: 1; }
        }

        .input-bar {
          padding: 14px 28px 18px;
          border-top: 1px solid #e8e4dc;
          display: flex;
          gap: 10px;
          background: #fafaf8;
        }

        .input-bar input {
          flex: 1;
          padding: 10px 14px;
          border: 1px solid #e0dbd2;
          border-radius: 24px;
          font-family: 'DM Sans', sans-serif;
          font-size: 14px;
          background: #fff;
          outline: none;
          color: #1a1a1a;
          transition: border-color 0.15s;
        }

        .input-bar input:focus { border-color: #c8a97e; }
        .input-bar input::placeholder { color: #bbb; }

        .send-btn {
          width: 40px; height: 40px;
          border-radius: 50%;
          background: #1a1a1a;
          border: none;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          transition: background 0.15s;
        }

        .send-btn:hover { background: #333; }
        .send-btn:disabled { background: #ccc; cursor: default; }
        .send-btn svg { width: 16px; height: 16px; fill: white; }

        .modal-overlay {
          position: fixed; inset: 0;
          background: rgba(0,0,0,0.5);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 100;
        }

        .modal {
          background: #fafaf8;
          border-radius: 16px;
          padding: 28px;
          width: 460px;
          max-width: 90vw;
        }

        .modal h2 { font-family: 'Fraunces', serif; font-size: 20px; font-weight: 300; margin-bottom: 6px; }
        .modal p { font-size: 13px; color: #888; margin-bottom: 20px; }

        .modal-modes { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 20px; }

        .mode-card {
          padding: 14px;
          border: 2px solid #e0dbd2;
          border-radius: 10px;
          cursor: pointer;
          transition: all 0.15s;
          text-align: center;
        }

        .mode-card:hover { border-color: #c8a97e; }
        .mode-card.selected { border-color: #1a1a1a; background: #f5f0e8; }
        .mode-card .mode-icon { font-size: 24px; margin-bottom: 6px; }
        .mode-card .mode-label { font-size: 13px; font-weight: 500; }
        .mode-card .mode-desc { font-size: 11px; color: #999; margin-top: 2px; }

        .modal textarea {
          width: 100%;
          height: 120px;
          padding: 12px;
          border: 1px solid #e0dbd2;
          border-radius: 8px;
          font-family: 'DM Sans', sans-serif;
          font-size: 13px;
          resize: vertical;
          outline: none;
          color: #1a1a1a;
          margin-bottom: 14px;
        }

        .modal textarea:focus { border-color: #c8a97e; }
        .modal-actions { display: flex; gap: 10px; justify-content: flex-end; }

        .btn-cancel {
          padding: 9px 16px;
          background: none;
          border: 1px solid #e0dbd2;
          border-radius: 8px;
          font-family: 'DM Sans', sans-serif;
          font-size: 13px;
          cursor: pointer;
          color: #666;
        }

        .btn-create {
          padding: 9px 18px;
          background: #1a1a1a;
          border: none;
          border-radius: 8px;
          font-family: 'DM Sans', sans-serif;
          font-size: 13px;
          font-weight: 500;
          color: white;
          cursor: pointer;
          transition: background 0.15s;
        }

        .btn-create:hover { background: #333; }
        .btn-create:disabled { background: #ccc; cursor: default; }

        .error-banner {
          background: #fef2f2;
          border: 1px solid #fecaca;
          color: #b91c1c;
          padding: 10px 16px;
          font-size: 13px;
          display: flex;
          justify-content: space-between;
          align-items: center;
        }

        .error-banner button { background: none; border: none; cursor: pointer; color: #b91c1c; font-size: 16px; }

        .spinner {
          width: 28px; height: 28px;
          border: 2px solid #e0dbd2;
          border-top-color: #c8a97e;
          border-radius: 50%;
          animation: spin 0.7s linear infinite;
        }

        @keyframes spin { to { transform: rotate(360deg); } }

        .empty-state {
          flex: 1;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          color: #bbb;
          gap: 12px;
        }

        .empty-state .big-icon { font-size: 48px; }
        .empty-state p { font-size: 14px; }
      `}</style>

      <div className="app">
        {/* ── Sidebar ── */}
        <div className="sidebar">
          <div className="sidebar-header">
            <div className="app-logo">Mise en Place</div>
            <div className="app-tagline">Your living recipe book</div>
          </div>

          <div className="recipe-list">
            {isLoadingRecipes ? (
              <div style={{ padding: 20, display: "flex", justifyContent: "center" }}>
                <div className="spinner" />
              </div>
            ) : (
              recipes.map((r) => (
                <div
                  key={r.id}
                  className={`recipe-item ${r.id === activeId ? "active" : ""}`}
                  onClick={() => { setActiveId(r.id); setTab("recipe"); }}
                >
                  <span className="recipe-emoji">{r.emoji}</span>
                  <div className="recipe-info">
                    <div className="recipe-title">{r.name}</div>
                    <div className="recipe-meta">{r.last_made}</div>
                  </div>
                  {r.version > 1 && <span className="version-badge">v{r.version}</span>}
                  <button
                    className="delete-btn"
                    onClick={(e) => { e.stopPropagation(); deleteRecipe(r.id); }}
                    title="Delete recipe"
                  >×</button>
                </div>
              ))
            )}
          </div>

          <button className="new-recipe-btn" onClick={() => setShowNew(true)}>
            <span>＋</span> New Recipe
          </button>
        </div>

        {/* ── Main ── */}
        <div className="main">
          {error && (
            <div className="error-banner">
              {error}
              <button onClick={() => setError(null)}>×</button>
            </div>
          )}

          {isLoadingRecipe ? (
            <Spinner />
          ) : !activeRecipe ? (
            <div className="empty-state">
              <div className="big-icon">🍽️</div>
              <p>Add your first recipe to get started.</p>
              <button className="btn-create" onClick={() => setShowNew(true)}>
                Add a Recipe →
              </button>
            </div>
          ) : (
            <>
              <div className="recipe-header">
                <div className="recipe-header-top">
                  <div>
                    <div className="recipe-name-row">
                      <span className="recipe-big-emoji">{activeRecipe.emoji}</span>
                      <div>
                        <div className="recipe-name">{activeRecipe.name}</div>
                        <div className="recipe-submeta">
                          <span>Last made {activeRecipe.last_made}</span>
                          <StarRating rating={activeRecipe.rating} onChange={updateRating} />
                          <span style={{ color: "#c8a97e" }}>v{activeRecipe.version}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="tags">
                    {activeRecipe.tags?.map((t) => <span key={t} className="tag">{t}</span>)}
                  </div>
                </div>

                <div className="tabs">
                  <button className={`tab-btn ${tab === "recipe" ? "active" : ""}`} onClick={() => setTab("recipe")}>
                    Recipe
                  </button>
                  <button className={`tab-btn ${tab === "chat" ? "active" : ""}`} onClick={() => setTab("chat")}>
                    Conversation {activeRecipe.history?.length > 0 && `(${activeRecipe.history.length})`}
                  </button>
                </div>
              </div>

              {tab === "recipe" && (
                <div className="recipe-content">
                  <div className="two-col">
                    <div>
                      <div className="section-label">Ingredients</div>
                      <ul className="ingredient-list">
                        {activeRecipe.ingredients?.map((ing, i) => <li key={i}>{ing}</li>)}
                      </ul>
                    </div>
                    <div>
                      <div className="section-label">Method</div>
                      <ol className="step-list">
                        {activeRecipe.steps?.map((step, i) => <li key={i}>{step}</li>)}
                      </ol>
                    </div>
                  </div>
                  {activeRecipe.notes && <div className="notes-box">✦ {activeRecipe.notes}</div>}
                </div>
              )}

              {tab === "chat" && (
                <>
                  <div className="chat-area">
                    {!activeRecipe.history?.length ? (
                      <div className="chat-empty">
                        <div className="big-icon">💬</div>
                        <p>Cook this recipe and come back to talk about it.<br />
                          "It was too salty." "The texture was off." The AI will help you refine it.</p>
                      </div>
                    ) : (
                      activeRecipe.history.map((msg, i) => (
                        <div key={i} className={`msg msg-${msg.role === "user" ? "user" : "ai"}`}>
                          <div className="msg-bubble">{msg.content}</div>
                        </div>
                      ))
                    )}
                    {isLoading && <TypingIndicator />}
                    <div ref={bottomRef} />
                  </div>

                  <div className="input-bar">
                    <input
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      placeholder={`How did the ${activeRecipe.name?.toLowerCase()} turn out?`}
                      onKeyDown={(e) => e.key === "Enter" && sendMessage()}
                    />
                    <button className="send-btn" onClick={sendMessage} disabled={isLoading || !input.trim()}>
                      <svg viewBox="0 0 24 24"><path d="M2 21l21-9L2 3v7l15 2-15 2z"/></svg>
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* ── New Recipe Modal ── */}
      {showNew && (
        <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && setShowNew(false)}>
          <div className="modal">
            <h2>Add a Recipe</h2>
            <p>Start from a description or paste one in.</p>

            <div className="modal-modes">
              <div className={`mode-card ${newMode === "chat" ? "selected" : ""}`} onClick={() => setNewMode("chat")}>
                <div className="mode-icon">✏️</div>
                <div className="mode-label">Describe it</div>
                <div className="mode-desc">Tell the AI what you want to make</div>
              </div>
              <div className={`mode-card ${newMode === "paste" ? "selected" : ""}`} onClick={() => setNewMode("paste")}>
                <div className="mode-icon">📋</div>
                <div className="mode-label">Paste a recipe</div>
                <div className="mode-desc">Import from anywhere, AI will clean it up</div>
              </div>
            </div>

            {newMode && (
              <>
                <textarea
                  value={newInput}
                  onChange={(e) => setNewInput(e.target.value)}
                  placeholder={
                    newMode === "chat"
                      ? "e.g. A hearty lentil soup with smoked paprika and lemon..."
                      : "Paste your recipe here — any format works..."
                  }
                  autoFocus
                />
                {error && <div style={{ color: "#b91c1c", fontSize: 13, marginBottom: 10 }}>{error}</div>}
                <div className="modal-actions">
                  <button className="btn-cancel" onClick={() => { setShowNew(false); setNewMode(null); setNewInput(""); setError(null); }}>
                    Cancel
                  </button>
                  <button className="btn-create" onClick={createRecipe} disabled={isCreating || !newInput.trim()}>
                    {isCreating ? "Creating..." : "Create Recipe →"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
