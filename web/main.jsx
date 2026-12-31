import React, {
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
  createContext,
  useContext,
} from "react";
import { createRoot } from "react-dom/client";
import {
  HashRouter,
  Routes,
  Route,
  NavLink,
  Navigate,
  useParams,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { Provider, useSelector, useDispatch } from "react-redux";
import { configureStore, createSlice } from "@reduxjs/toolkit";
import "bootstrap/dist/css/bootstrap.min.css";
import "./style.css";

/* Division of state: Context = the server's dive view and commands; Redux = preview controls
   that never leave the browser as commands; useDive = polling, freshness and recovery. */
const previews = createSlice({
  name: "preview",
  initialState: { omit: "", window: "", p: "0", remove: "" },
  reducers: {
    set: (s, { payload }) => ({ ...s, ...payload }),
    clear: () => ({ omit: "", window: "", p: "0", remove: "" }),
  },
});
const store = configureStore({ reducer: previews.reducer });
const Console = createContext(null);

async function api(path, body) {
  let r;
  try {
    r = await fetch("/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + sessionStorage.token,
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw Object.assign(Error("Disconnected: the server did not answer"), {
      offline: true,
    });
  }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== "login")
    window.dispatchEvent(new Event("expired"));
  if (!r.ok)
    throw Object.assign(
      Error([].concat(data.message || r.statusText).join(", ")),
      { status: r.status, offline: r.status >= 500 },
    );
  return data;
}
const pct = (n) => (100 * n).toFixed(1) + "%";
const num = (n) => n.toFixed(2);

function useDive(id) {
  const [dive, setDive] = useState(null),
    [notice, setNotice] = useState(null),
    [busy, setBusy] = useState(false);
  const stored = "pending:" + sessionStorage.role + ":" + id;
  const [unsent, setUnsent] = useState(() =>
    JSON.parse(sessionStorage[stored] || "null"),
  );
  // A slower, older response must never replace a newer version.
  const accept = useCallback(
    (v) => setDive((old) => (old && v.version < old.version ? old : v)),
    [],
  );
  const refresh = useCallback(
    () =>
      api("api/dive/" + id)
        .then((v) => {
          accept(v);
          setNotice((n) => (n?.kind === "offline" ? null : n));
        })
        .catch((e) =>
          setNotice({ kind: e.offline ? "offline" : "error", text: e.message }),
        ),
    [id],
  );
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [refresh]);
  /* The command key is kept until the server answers, so a retry cannot spend energy twice. */
  const submit = async (command) => {
    setBusy(true);
    setNotice(null);
    sessionStorage[stored] = JSON.stringify(command);
    try {
      accept(await api("api/dive/" + id, command));
      delete sessionStorage[stored];
      setUnsent(null);
      setNotice({ kind: "ok", text: "Command accepted" });
    } catch (e) {
      if (e.offline || e.status === 401) {
        setUnsent(command);
        setNotice({
          kind: "offline",
          text: e.message + ". Retry sends the same command.",
        });
      } else {
        delete sessionStorage[stored];
        setUnsent(null);
        setNotice({ kind: "error", text: e.message });
        refresh();
      }
    } finally {
      setBusy(false);
    }
  };
  const send = (cmd) =>
    submit({ ...cmd, key: crypto.randomUUID(), version: dive.version });
  return {
    dive,
    notice,
    busy,
    unsent,
    send,
    retry: () => submit(unsent),
    refresh,
  };
}
function useApi(path, deps) {
  const [state, set] = useState({ path: null, data: null, error: "" });
  useEffect(() => {
    let live = true;
    if (path)
      api(path)
        .then((data) => live && set({ path, data, error: "" }))
        .catch((e) => live && set({ path, data: null, error: e.message }));
    else set({ path, data: null, error: "" });
    return () => {
      live = false;
    };
  }, [path, ...deps]);
  return state.path === path ? state : { data: null, error: "" };
}

const Badge = ({ icon, children, kind = "info" }) => (
  <span className={"status status-" + kind}>
    <span aria-hidden="true">{icon}</span> {children}
  </span>
);

function Login({ enter, reason }) {
  const [form, set] = useState({ name: "pilot", password: "" }),
    [error, fail] = useState(reason);
  const change = (e) => set({ ...form, [e.target.name]: e.target.value });
  async function login(e) {
    e.preventDefault();
    try {
      const info = await api("login", form);
      sessionStorage.token = info.token;
      sessionStorage.role = info.role;
      enter(info.role);
    } catch (x) {
      fail(x.message);
    }
  }
  return (
    <main className="container auth">
      <small>PELAGIC RESEARCH / 03</small>
      <h1>Nereid</h1>
      <p>Bring the last recording home.</p>
      <form onSubmit={login}>
        <label>
          Console
          <select name="name" value={form.name} onChange={change}>
            {["pilot", "relay", "scientist"].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label>
          Password
          <input
            required
            type="password"
            name="password"
            value={form.password}
            onChange={change}
          />
        </label>
        <button>Sign in</button>
        <p role="alert">{error}</p>
      </form>
    </main>
  );
}

const COORDS = {
  Kite: [80, 180],
  Bell: [270, 105],
  Moth: [460, 180],
  Ice: [270, 35],
};
function Network({ state: s }) {
  const w = s.window;
  const holdings = Object.keys(COORDS)
    .map((n) => `${n} holds ${s.copies[n].join(", ") || "nothing"}`)
    .join("; ");
  const remaining = s.manifest.windows.slice(s.step);
  return (
    <figure>
      <svg viewBox="0 0 540 230" role="img" aria-label="Relay network">
        <defs>
          <marker
            id="arrow"
            viewBox="0 0 10 10"
            refX="14"
            refY="5"
            markerWidth="5"
            markerHeight="5"
            orient="auto"
          >
            <path d="M0 0L10 5L0 10z" fill="#ffc679" />
          </marker>
        </defs>
        {Object.keys(COORDS).map((a, i) =>
          Object.keys(COORDS)
            .slice(i + 1)
            .map((b) => (
              <line
                key={a + b}
                x1={COORDS[a][0]}
                y1={COORDS[a][1]}
                x2={COORDS[b][0]}
                y2={COORDS[b][1]}
                stroke="#325567"
                strokeDasharray="4 5"
              />
            )),
        )}
        {w && (
          <line
            x1={COORDS[w.sender][0]}
            y1={COORDS[w.sender][1]}
            x2={COORDS[w.receiver][0]}
            y2={COORDS[w.receiver][1]}
            stroke="#ffc679"
            strokeWidth="4"
            markerEnd="url(#arrow)"
          />
        )}
        {Object.entries(COORDS).map(([id, [x, y]]) => (
          <g key={id} transform={`translate(${x} ${y})`}>
            <circle r="9" fill={w?.sender === id ? "#ffc679" : "#72efdd"} />
            <text y="-14">{id}</text>
            <text y="26">{s.copies[id].join(" · ") || "—"}</text>
          </g>
        ))}
      </svg>
      <figcaption>
        {w
          ? `Active link ${w.id}: ${w.sender} to ${w.receiver}, cost ${w.cost}. `
          : "No window open. "}
        {holdings}. {s.energy} energy. Remaining contacts:{" "}
        {remaining.map((r) => `${r.id} ${r.sender}→${r.receiver}`).join(", ") ||
          "none"}
        .
      </figcaption>
    </figure>
  );
}

function Tree({ node, depth = 0 }) {
  if (!node.window) return <p>Terminal: final score {node.score} points.</p>;
  if (!node.actions.length)
    return <p>Continues at {node.window} (open the next preview to see it).</p>;
  return (
    <ul className="tree">
      {node.actions.map((a) => (
        <li key={a.packet}>
          <details>
            <summary>
              {node.window}: {a.packet} → {num(a.expected)}
            </summary>
            {a.branches.map((b) => (
              <div key={b.result} className="branch">
                <b>If {b.result}</b>
                <Tree node={b.tree} depth={depth + 1} />
              </div>
            ))}
          </details>
        </li>
      ))}
    </ul>
  );
}

// Each first-window action and each possible outcome can be inspected without a command.
function DecisionDiagram({ node }) {
  const [action, chooseAction] = useState(0);
  const [branch, chooseBranch] = useState(0);
  if (!node.actions.length) return <Tree node={node} />;
  const selected = node.actions[Math.min(action, node.actions.length - 1)];
  const outcome =
    selected.branches[Math.min(branch, selected.branches.length - 1)];
  const next = outcome.tree;
  return (
    <figure aria-label="Two-window decision diagram">
      <div className="decision-diagram">
        <div className="diagram-root">{node.window} · choose action</div>
        <div className="diagram-fork">
          {node.actions.map((a, i) => (
            <button
              key={a.packet}
              aria-pressed={a === selected}
              onClick={() => {
                chooseAction(i);
                chooseBranch(0);
              }}
            >
              {a.packet} · {num(a.expected)} pts
            </button>
          ))}
        </div>
        <div className="diagram-root">
          {selected.packet} · possible outcomes
        </div>
        <div className="diagram-fork">
          {selected.branches.map((b, i) => (
            <button
              key={b.result}
              aria-pressed={b === outcome}
              onClick={() => chooseBranch(i)}
            >
              {b.result} ·{" "}
              {num(b.result === "lost" ? selected.failure : selected.success)}{" "}
              pts
            </button>
          ))}
        </div>
        <div className="diagram-root">
          {next.window
            ? next.window + " · next decision"
            : "Terminal · " + next.score + " pts"}
        </div>
        {!!next.actions.length && (
          <div className="diagram-fork">
            {next.actions.map((a) => (
              <div className="diagram-leaf" key={a.packet}>
                <b>{a.packet}</b> · {num(a.expected)} pts
                {a.branches.map((b) => (
                  <div key={b.result}>
                    {b.result}: {b.tree.window || "Terminal"} · {b.tree.score}{" "}
                    realised pts
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
      <figcaption>
        Select any action and outcome to redraw its continuation. No operational
        state changes.
      </figcaption>
      <details>
        <summary>Full keyboard-accessible tree</summary>
        <Tree node={node} />
      </details>
    </figure>
  );
}

function Decision() {
  const { s, id, at } = useContext(Console);
  const control = useSelector((v) => v),
    dispatch = useDispatch();
  const q = `at=${s.version}`;
  const forced = control.window
    ? `&window=${control.window}&p=${control.p || 0}`
    : "";
  const removed = control.remove ? `&remove=${control.remove}` : "";
  const live = useApi(
    s.phase === "InTransit" ? null : `api/dive/${id}/advice?${q}`,
    [s.version],
  ).data;
  const alt = useApi(
    forced || removed ? `api/dive/${id}/advice?${q}${forced}${removed}` : null,
    [s.version],
  ).data;
  const [showTree, setTree] = useState(false);
  const tree = useApi(showTree ? `api/dive/${id}/tree?${q}` : null, [
    s.version,
  ]).data;
  const compare = useApi(`api/dive/${id}/compare?${q}`, [s.version]).data;
  const future = s.manifest.windows.slice(s.step);
  if (s.phase === "InTransit")
    return (
      <p>
        Receipt pending. No pilot command is legal until the relay reports an
        outcome.
      </p>
    );
  if (!live || live.version !== s.version) return <p>Calculating…</p>;
  if (!live.window)
    return (
      <p>Horizon reached. Final score {s.score.total}. No further action.</p>
    );
  return (
    <section aria-label="Decision support">
      <h3>
        Recommendation for {live.window}: {live.choices[0].packet}
      </h3>
      <p>
        Model {s.model}
        {at !== null && " · historical: only information known at this version"}
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Action</th>
              <th>q</th>
              <th>Cost</th>
              <th>Expected</th>
              <th>If received</th>
              <th>If lost</th>
            </tr>
          </thead>
          <tbody>
            {live.choices.map((c) => (
              <tr key={c.packet}>
                <th>{c.packet}</th>
                <td>{c.packet === "WAIT" ? "—" : pct(c.q)}</td>
                <td>{c.cost}</td>
                <td>{num(c.expected)}</td>
                <td>
                  {num(c.success)} then{" "}
                  {c.onSuccess === "END" ? "END (terminal)" : c.onSuccess}
                </td>
                <td>
                  {c.packet === "WAIT"
                    ? "single continuation"
                    : `${num(c.failure)} then ${c.onFailure === "END" ? "END (terminal)" : c.onFailure}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Highest-value baseline: {num(live.baseline)}. Policy advantage:{" "}
        {num(live.expected - live.baseline)}. P(Trace):{" "}
        {pct(live.traceProbability)} (baseline{" "}
        {pct(live.baselineTraceProbability)}). {live.explored} states,{" "}
        {live.milliseconds.toFixed(0)} ms, {live.memoryMB.toFixed(0)} MB peak
        resident.
      </p>

      <fieldset>
        <legend>Preview only (never recorded)</legend>
        <label>
          Alternate forecast for window
          <select
            value={control.window}
            onChange={(e) =>
              dispatch(previews.actions.set({ window: e.target.value }))
            }
          >
            <option value="">none</option>
            {future.map((w) => (
              <option key={w.id}>{w.id}</option>
            ))}
          </select>
        </label>
        <label>
          Success probability (0 = blackout, 1 = perfect)
          <input
            type="number"
            min="0"
            max="1"
            step="0.05"
            value={control.p}
            onChange={(e) =>
              dispatch(previews.actions.set({ p: e.target.value }))
            }
          />
        </label>
        <label>
          Remove a future contact
          <select
            value={control.remove}
            onChange={(e) =>
              dispatch(previews.actions.set({ remove: e.target.value }))
            }
          >
            <option value="">none</option>
            {future.slice(1).map((w) => (
              <option key={w.id}>{w.id}</option>
            ))}
          </select>
        </label>
        <button onClick={() => dispatch(previews.actions.clear())}>
          Clear preview
        </button>
        {alt && (
          <p>
            <Badge icon="◇" kind="preview">
              PREVIEW of v{alt.version}
            </Badge>{" "}
            next action {alt.choices[0]?.packet} (was {live.choices[0].packet});
            expected {num(alt.expected)} ({num(alt.expected - live.expected)});
            P(Trace) {pct(alt.traceProbability)} (was{" "}
            {pct(live.traceProbability)}).
          </p>
        )}
      </fieldset>

      <button onClick={() => setTree(!showTree)}>
        {showTree ? "Hide" : "Show"} two-window decision tree
      </button>
      {showTree && tree && (
        <>
          <p>
            Preview from{" "}
            <NavLink to={`/dive/${id}/journal?v=${tree.version}`}>
              dive version {tree.version}
            </NavLink>
          </p>
          <DecisionDiagram key={tree.version} node={tree} />
        </>
      )}
      {compare && (
        <p>
          Constant vs learned forecast:{" "}
          {compare.firstDifference
            ? `first differ at ${compare.firstDifference.window} (v${compare.firstDifference.version}): ${compare.firstDifference.chosen} vs ${compare.firstDifference.constant}`
            : "same recommendation at every contact on this path"}
          .
        </p>
      )}
    </section>
  );
}

function Contacts() {
  const { s, hook, role, at } = useContext(Console);
  const { send, busy } = hook;
  const w = s.window;
  const can = at === null && !busy && !hook.unsent;
  return (
    <div className="row g-4">
      <section className="col-lg-7">
        <h2>{s.manifest.name}</h2>
        <Network state={s} />
        <h3>Contact windows</h3>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Link</th>
                <th>Cost</th>
                <th>Noise</th>
                <th>Turb.</th>
                <th>Range</th>
                <th>Chance</th>
                <th>Log</th>
              </tr>
            </thead>
            <tbody>
              {s.manifest.windows.map((l, i) => (
                <tr
                  key={l.id}
                  className={i === s.step ? "now" : ""}
                  aria-current={i === s.step ? "step" : undefined}
                >
                  <td>
                    {i === s.step ? "▶ " : ""}
                    {l.id}
                  </td>
                  <td>
                    {l.sender} → {l.receiver}
                  </td>
                  <td>{l.cost}</td>
                  <td>{l.noise}</td>
                  <td>{l.turbulence}</td>
                  <td>{l.range}</td>
                  <td>{pct(l.p)}</td>
                  <td>
                    {s.receipts[i] &&
                      `${s.receipts[i].packet || "WAIT"} ${s.receipts[i].result}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Decision />
      </section>
      <aside className="col-lg-5 order-first order-lg-last">
        <div className="panel">
          <small>{s.phase.toUpperCase()}</small>
          <h2>{w ? `${w.sender} → ${w.receiver}` : "Contact ended"}</h2>
          {role === "pilot" && s.phase === "Ready" && (
            <button disabled={!can} onClick={() => send({ action: "launch" })}>
              Launch dive
            </button>
          )}
          {role === "pilot" && s.phase === "Open" && (
            <>
              {s.available.map((packet) => (
                <button
                  key={packet}
                  disabled={!can}
                  onClick={() => send({ action: "send", packet })}
                >
                  Send {packet}
                </button>
              ))}
              <button disabled={!can} onClick={() => send({ action: "wait" })}>
                Wait
              </button>
              {!s.available.length && (
                <p>No legal or affordable transmission in this window.</p>
              )}
            </>
          )}
          {s.pending && (
            <p>
              <Badge icon="⏳" kind="pending">
                Pending receipt for {s.pending}
              </Badge>
            </p>
          )}
          {role === "relay" &&
            s.pending &&
            ["received", "lost"].map((outcome) => (
              <button
                key={outcome}
                disabled={!can}
                onClick={() => send({ action: "resolve", outcome })}
              >
                Report {outcome}
              </button>
            ))}
          {role === "scientist" && s.phase === "Review" && (
            <button disabled={!can} onClick={() => send({ action: "publish" })}>
              Publish finding
            </button>
          )}
        </div>
        <h3>Score at Ice: {s.score.total}</h3>
        <p>Base {s.score.base}</p>
        {s.score.bonuses.map((b) => (
          <p key={b.id}>
            {b.id}:{" "}
            {b.points
              ? `bonus ${b.points}`
              : `incomplete, absent ${b.absent.join(", ")}`}
          </p>
        ))}
        <h3>Payload manifest</h3>
        {s.manifest.packets.map((p) => (
          <p key={p.id}>
            <b>{p.id}</b> from {p.source} · {p.value} pts{" "}
            {s.copies.Ice.includes(p.id) && "· ✓ Delivered"}
          </p>
        ))}
      </aside>
    </div>
  );
}

function Scope({ analysis: a }) {
  const [raw, setRaw] = useState(false);
  const spans = useMemo(
    () => a.readings.flatMap((r) => (raw ? r.raw : r.times)),
    [a, raw],
  );
  if (!a.readings.length) return <p>No acoustic recordings at Ice.</p>;
  const lo = Math.min(...spans),
    hi = Math.max(...spans);
  const x = (t) => 100 + (500 * (t - lo)) / (hi - lo || 1);
  return (
    <div>
      <label>
        <input
          type="checkbox"
          checked={raw}
          onChange={(e) => setRaw(e.target.checked)}
        />{" "}
        Show local (raw) clocks
      </label>
      <svg
        viewBox="0 0 640 235"
        role="img"
        aria-label="Pulse trains on a common axis in milliseconds"
      >
        {a.readings.map((r, i) => (
          <g key={r.id} transform={`translate(0 ${45 + i * 65})`}>
            <text x="45">{r.node}</text>
            <path d="M85 0H620" stroke="#456174" />
            {(raw ? r.raw : r.times).map((t, j) => (
              <g key={j} transform={`translate(${x(t)} 0)`}>
                <path d="M-4 0L0 -27L4 0" stroke="#6ee5cb" fill="none" />
                <text
                  y={
                    j > 0 &&
                    Math.abs(x(t) - x((raw ? r.raw : r.times)[j - 1])) < 15
                      ? 30
                      : 15
                  }
                >
                  {j + 1}
                </text>
                <title>{t} ms</title>
              </g>
            ))}
          </g>
        ))}
        <text x="110" y="225">
          {Math.round(lo)} ms
        </text>
        <text x="590" y="225">
          {Math.round(hi)} ms
        </text>
      </svg>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Record</th>
              <th>Local ms</th>
              <th>Mission ms</th>
            </tr>
          </thead>
          <tbody>
            {a.readings.map((r) => (
              <tr key={r.id}>
                <th>
                  {r.id} ({r.node})
                </th>
                <td>{r.raw.join(" · ")}</td>
                <td>{r.times.map(num).join(" · ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Grid({ m, fits, selected }) {
  const coords = [...m.grid, ...Object.values(m.nodes).flat()];
  const lo = Math.min(...coords),
    hi = Math.max(...coords);
  const scale = 250 / Math.max(1, hi - lo);
  const px = (v) => 35 + (v - lo) * scale,
    py = (v) => 285 - (v - lo) * scale;
  const f = fits[selected];
  return (
    <svg
      viewBox="0 0 320 320"
      role="img"
      aria-label="Coordinate grid of surviving explanations (metres)"
      className="grid"
    >
      <path d="M35 285H285 M35 285V35" stroke="#91acbe" fill="none" />
      <text x="160" y="315">
        x (m)
      </text>
      <text x="15" y="160" transform="rotate(-90 15 160)">
        y (m)
      </text>
      {m.grid.map((v) => (
        <g key={v}>
          <text x={px(v)} y="299" style={{ fontSize: 9 }}>
            {v}
          </text>
          <text x="27" y={py(v)} style={{ fontSize: 9, textAnchor: "end" }}>
            {v}
          </text>
        </g>
      ))}
      {m.grid.map((x) =>
        m.grid.map((y) => (
          <circle
            key={x + "-" + y}
            cx={px(x)}
            cy={py(y)}
            r="2"
            fill="#456174"
          />
        )),
      )}
      {f &&
        ["Bell", "Moth"].map((n) => (
          <polyline
            key={n}
            fill="none"
            stroke="#ffc679"
            strokeWidth="2"
            points={[m.nodes.Kite, [f.x, f.y], m.nodes[n]]
              .map(([x, y]) => `${px(x)},${py(y)}`)
              .join(" ")}
          />
        ))}
      {["Kite", "Bell", "Moth"].map((n) => (
        <text key={n} x={px(m.nodes[n][0]) + 4} y={py(m.nodes[n][1]) - 10}>
          {n}
        </text>
      ))}
      {fits.map((v, i) => (
        <g key={i}>
          <rect
            x={px(v.x) - 5}
            y={py(v.y) - 5}
            width="10"
            height="10"
            fill={i === selected ? "#ffc679" : "#72efdd"}
          />
          <text x={px(v.x)} y={py(v.y) - 9}>
            #{i + 1}
          </text>
        </g>
      ))}
    </svg>
  );
}

function SignalRoom() {
  const { s, id } = useContext(Console);
  const omit = useSelector((v) => v.omit),
    dispatch = useDispatch();
  const fetched = useApi(
    `api/dive/${id}/analysis?at=${s.version}&omit=${omit}`,
    [s.version],
  ).data;
  const a = fetched || s.science;
  const [sel, pick] = useState(0);
  const [extra, place] = useState({
    x: s.manifest.grid[0],
    y: s.manifest.grid[0],
  });
  const m = s.manifest;
  const predict = (f) => {
    const d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const shift =
      f.delay +
      (1000 *
        (d(m.nodes.Kite, [f.x, f.y]) + d([f.x, f.y], [extra.x, extra.y]))) /
        m.speed;
    return a.readings.find((r) => r.id === "TX").times.map((t) => t + shift);
  };
  return (
    <>
      <h2>Signal room</h2>
      <label>
        Evidence
        <select
          value={omit}
          onChange={(e) =>
            dispatch(previews.actions.set({ omit: e.target.value }))
          }
        >
          <option value="">All delivered recordings</option>
          {s.copies.Ice.map((p) => (
            <option key={p} value={p}>
              Preview without {p}
            </option>
          ))}
        </select>
      </label>
      {omit && (
        <p>
          <Badge icon="◇" kind="preview">
            PREVIEW without {omit}; the official record is unchanged
          </Badge>
        </p>
      )}
      <div className="row g-4">
        <section className="col-lg-7">
          <Scope analysis={a} />
          <h3>Clock anchors (local ms at mission 0 and 20000)</h3>
          {Object.entries(m.clocks).map(([n, p]) => (
            <p key={n}>
              {n}: {p.join(" → ")}
            </p>
          ))}
        </section>
        <section className="col-lg-5">
          <div className="panel">
            <small>
              {a.fits.length} admissible explanation(s), tolerance ±
              {m.tolerance} ms
            </small>
            <h2>{a.verdict}</h2>
            {a.absent.length > 0 && <p>Absent: {a.absent.join(", ")}</p>}
            <p>
              A model result about delays. It is not evidence of life; multipath
              or a clock fault could produce it.
            </p>
            {a.fits.length > 0 && (
              <>
                <p>
                  x {a.uncertainty.x.join("–")} m, y {a.uncertainty.y.join("–")}{" "}
                  m, delay {a.uncertainty.delay.join("–")} ms
                </p>
                <Grid
                  m={m}
                  fits={a.fits}
                  selected={Math.min(sel, a.fits.length - 1)}
                />
              </>
            )}
            {a.fits.map((f, i) => (
              <details key={i} open={i === sel}>
                <summary onClick={() => pick(i)}>
                  #{i + 1} ({f.x}, {f.y}) m · delay {f.delay} ms · RMS{" "}
                  {num(f.rms)}
                </summary>
                {f.records.map((r) => (
                  <p key={r.id}>
                    {r.id}:{" "}
                    {r.matches
                      .map(
                        (o, k) =>
                          `pulse ${k + 1} → peak ${o.peak} (residual ${num(o.residual)} ms)`,
                      )
                      .join("; ")}
                  </p>
                ))}
              </details>
            ))}
            {a.fits.length > 1 && (
              <fieldset>
                <legend>
                  Proposed extra receiver (prediction, not evidence)
                </legend>
                {["x", "y"].map((k) => (
                  <label key={k}>
                    {k}
                    <select
                      value={extra[k]}
                      onChange={(e) =>
                        place({ ...extra, [k]: Number(e.target.value) })
                      }
                    >
                      {m.grid.map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                ))}
                {a.fits.map((f, i) => (
                  <p key={i}>
                    #{i + 1} predicts{" "}
                    {predict(f)
                      .map((t) => t.toFixed(1))
                      .join(", ")}{" "}
                    ms
                  </p>
                ))}
              </fieldset>
            )}
          </div>
        </section>
      </div>
    </>
  );
}

function Journal() {
  const { s, id, at, live } = useContext(Console);
  const nav = useNavigate();
  const pack = useApi(`api/dive/${id}/package?at=${s.version}`, [
    s.version,
  ]).data;
  const events = (
    useApi(`api/dive/${id}/events`, [live.version]).data || []
  ).filter((e) => e.version <= s.version);
  return (
    <>
      <h2>
        Black box · v{s.version} {at === null ? "(live)" : "(historical)"}
      </h2>
      <button onClick={() => nav(`/dive/${id}/journal`)}>Live</button>
      <button onClick={() => window.print()}>Print mission statement</button>
      {pack && (
        <a
          className="export"
          download={`${id}-v${pack.version}.json`}
          href={
            "data:application/json;charset=utf-8," +
            encodeURIComponent(JSON.stringify(pack, null, 2))
          }
        >
          Export evidence package
        </a>
      )}
      <div className="row g-4">
        <div className="col-lg-7">
          <article className="panel">
            <h3>Mission statement</h3>
            <p>
              Dive {id}, version {s.version}, phase {s.phase}. Surface score{" "}
              {s.score.total}. Acoustic finding: <b>{s.science.verdict}</b> (
              {s.science.fits.length} admissible). Energy left {s.energy}. Model{" "}
              {s.model}
              {pack && `, catalogue ${pack.catalogue}, release ${pack.release}`}
              .
            </p>
            <p>
              This describes a model fit to synthetic recordings. It does not
              establish an intelligent source.
            </p>
            {s.missing.map((x) => (
              <p key={x.packet}>
                {x.packet} absent; held by {x.heldBy.join(", ")};{" "}
                {x.canStillReachIce
                  ? "a legal path to Ice remains"
                  : "no legal path to Ice remains"}
                .
              </p>
            ))}
          </article>
          <h3>How each delivery happened</h3>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Window</th>
                  <th>Chosen</th>
                  <th>Advised then</th>
                  <th>Result</th>
                  <th>Versions</th>
                </tr>
              </thead>
              <tbody>
                {pack?.trace.map((t) => (
                  <tr key={t.version}>
                    <td>{t.window}</td>
                    <td>{t.chosen}</td>
                    <td>
                      {t.recommended}
                      {t.forecast !== null && ` (q ${pct(t.forecast)})`}
                    </td>
                    <td>
                      {t.result}
                      {t.receiptActor && ` · ${t.receiptActor}`}
                    </td>
                    <td>
                      <NavLink to={`/dive/${id}/journal?v=${t.version - 1}`}>
                        before v{t.version}
                      </NavLink>
                      {t.receiptVersion && ` → v${t.receiptVersion}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Network state={s} />
          <Scope analysis={s.science} />
          {s.science.fits.map((fit, i) => (
            <details key={i}>
              <summary>
                Explanation #{i + 1}: ({fit.x}, {fit.y}), delay {fit.delay} ms
              </summary>
              {fit.records.map((r) => (
                <p key={r.id}>
                  {r.id}:{" "}
                  {r.matches
                    .map(
                      (match, j) =>
                        `pulse ${j + 1} → peak ${match.peak}, residual ${num(match.residual)} ms`,
                    )
                    .join("; ")}
                  {pack?.trace
                    .filter((t) => t.chosen === r.id && t.result === "received")
                    .map((t) => (
                      <React.Fragment key={t.version}>
                        {" "}
                        ·{" "}
                        <NavLink
                          to={`/dive/${id}/journal?v=${t.receiptVersion}`}
                        >
                          {t.window} receipt v{t.receiptVersion}
                        </NavLink>
                      </React.Fragment>
                    ))}
                </p>
              ))}
              {pack?.trace
                .filter((t) => t.chosen === "TX" && t.result === "received")
                .map((t) => (
                  <p key={t.version}>
                    TX:{" "}
                    <NavLink to={`/dive/${id}/journal?v=${t.receiptVersion}`}>
                      {t.window} receipt v{t.receiptVersion}
                    </NavLink>
                  </p>
                ))}
            </details>
          ))}
        </div>
        <ol className="col-lg-5">
          {events.map((e) => (
            <li key={e.seq}>
              <button
                aria-pressed={s.version === e.version}
                onClick={() => nav(`/dive/${id}/journal?v=${e.version}`)}
              >
                v{e.version}
              </button>{" "}
              {e.actor} / {e.command.action} {e.command.packet}{" "}
              {e.command.outcome}
            </li>
          ))}
        </ol>
      </div>
    </>
  );
}

function Mission({ role, logout }) {
  const { id } = useParams();
  const [query] = useSearchParams();
  const nav = useNavigate();
  const v = query.get("v");
  const at = v === null ? null : Number(v);
  const hook = useDive(id);
  const past = useApi(
    at === null ? null : `api/dive/${id}?at=${encodeURIComponent(v)}`,
    [],
  );
  const [name, setName] = useState(id);
  const dispatch = useDispatch();
  useEffect(() => {
    localStorage.dive = id;
    dispatch(previews.actions.clear());
  }, [id]);
  const s = at === null ? hook.dive : past.data;
  const notice = past.error ? { kind: "error", text: past.error } : hook.notice;
  return (
    <main className="container py-3">
      <header>
        <b>NEREID / {role}</b>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            nav(`/dive/${name}/contacts`);
          }}
        >
          <input
            required
            aria-label="Dive name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            pattern="[a-z0-9\-]{1,40}"
          />
          <button>Open</button>
        </form>
        <button onClick={logout}>Sign out</button>
      </header>
      <nav>
        <NavLink to={`/dive/${id}/contacts`}>Contacts</NavLink>
        <NavLink to={`/dive/${id}/signal`}>Signal room</NavLink>
        <NavLink to={`/dive/${id}/journal`}>Black box</NavLink>
      </nav>
      <div role="status" aria-live="polite">
        {hook.busy && (
          <Badge icon="…" kind="pending">
            Draft being sent
          </Badge>
        )}
        {notice && (
          <Badge
            icon={{ ok: "✓", offline: "⚠", error: "✕" }[notice.kind]}
            kind={notice.kind}
          >
            {notice.kind === "offline" ? "Disconnected: " : ""}
            {notice.text}
          </Badge>
        )}
        {hook.unsent && (
          <button onClick={hook.retry}>
            Retry unconfirmed {hook.unsent.action}
          </button>
        )}
      </div>
      {s ? (
        <Console.Provider
          value={{ s, live: hook.dive || s, id, at, role, hook }}
        >
          <p>
            {id} / {s.phase} / v{s.version} · {s.energy} energy ·{" "}
            {s.score.total} pts{" "}
            {at !== null && (
              <Badge icon="⧖" kind="preview">
                HISTORICAL, commands disabled
              </Badge>
            )}
          </p>
          <Routes>
            <Route path="signal" element={<SignalRoom />} />
            <Route path="journal" element={<Journal />} />
            <Route path="*" element={<Contacts />} />
          </Routes>
        </Console.Provider>
      ) : (
        <p>Connecting…</p>
      )}
    </main>
  );
}

function App() {
  const [role, enter] = useState(sessionStorage.role),
    [reason, why] = useState("");
  const logout = (text = "") => {
    sessionStorage.removeItem("token");
    sessionStorage.removeItem("role");
    why(text);
    enter("");
  };
  useEffect(() => {
    const expired = () => logout("Your session expired. Sign in again.");
    window.addEventListener("expired", expired);
    return () => window.removeEventListener("expired", expired);
  }, []);
  if (!role) return <Login enter={enter} reason={reason} />;
  return (
    <Routes>
      <Route
        path="/dive/:id/*"
        element={<Keyed role={role} logout={() => logout()} />}
      />
      <Route
        path="*"
        element={
          <Navigate
            replace
            to={`/dive/${localStorage.dive || "abyss"}/contacts`}
          />
        }
      />
    </Routes>
  );
}
function Keyed(props) {
  const { id } = useParams();
  return <Mission key={id} {...props} />;
}
createRoot(document.getElementById("root")).render(
  <Provider store={store}>
    <HashRouter>
      <App />
    </HashRouter>
  </Provider>,
);
