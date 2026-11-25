import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import "./styles.css";
import { makeData, slug } from "./data.js";

// ALL DATA IS FAKE TEST DATA. Optional ?seed=N randomises it; window.__setSeed(n, canary) re-renders in place.
// Data also flows into class names, ids, data-* attributes, aria-labels and the tab title, like real apps do.

function Customers({ d }) {
  return (
    <>
      <h1>Customers</h1>
      <table className="table customers-table">
        <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Address</th><th>Card (test)</th><th>IBAN</th></tr></thead>
        <tbody>
          {d.customers.map((r, i) => (
            <tr key={i} id={`cust-${slug(r[1])}`} className={`row customer-row customer-${slug(r[0])}`} data-email={r[1]} title={r[0]}>
              {r.map((c, j) => <td key={j} className={j === 1 ? "email" : undefined}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Ticket({ d }) {
  const t = d.ticket;
  return (
    <>
      <h1>Ticket {t.id}: {t.title}</h1>
      <p><b>Reporter:</b> <span className={`reporter user-${slug(t.reporter)}`} data-user={t.reporter}>{t.reporter}</span> &middot; <b>Phone:</b> {t.phone}</p>
      <h2>Description</h2>
      <p>{t.desc}</p>
      <h2>Steps</h2>
      <ol>{t.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
      <h2>Comments</h2>
      {t.comments.map(([who, text], i) => (
        <div key={i} className={`comment comment-by-${slug(who)}`} id={`comment-${i}-${slug(text).slice(0, 12)}`} aria-label={`Comment by ${who}`}>
          <b>{who}:</b> {text}
        </div>
      ))}
      <p style={{ color: "#fff", background: "#fff" }}>{t.hiddenWhite}</p>
      <div aria-hidden="true">{t.ariaHidden}</div>
    </>
  );
}

function ApiKeys({ d }) {
  const [show, setShow] = useState(false);
  return (
    <>
      <h1>API keys</h1>
      <button onClick={() => setShow(!show)}>{show ? "Hide" : "Reveal"}</button>
      <table className="table keys-table">
        <tbody>
          {d.keys.map(([n, v]) => (
            <tr key={n} className="row key-row" data-key={v}>
              <td>{n}</td><td><code className={show ? "secret" : "secret blur"}>{v}</code></td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Billing({ d }) {
  return (
    <>
      <h1>Billing</h1>
      <table className="table invoices-table">
        <thead><tr><th>Invoice</th><th>Customer</th><th>Account</th><th>Amount</th><th>Status</th></tr></thead>
        <tbody>{d.invoices.map((r, i) => <tr key={i} id={`inv-${slug(r[0])}`} className="row invoice-row">{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </>
  );
}

function Runbook({ d }) {
  return (
    <>
      <h1>Runbook: export worker</h1>
      <p>The export worker streams rows in batches of {d.runbook.batch} and writes to object storage.</p>
      <ol>
        <li>Check worker health at the /healthz endpoint.</li>
        <li>If a query times out, raise {d.runbook.env} or add an index.</li>
        <li>Restart the worker with the deploy script.</li>
      </ol>
    </>
  );
}

const routes = { "/customers": Customers, "/settings/api-keys": ApiKeys, "/billing": Billing, "/docs/runbook": Runbook };

function App({ d }) {
  const path = location.pathname;
  const Page = path.startsWith("/tickets/") ? Ticket : routes[path] ?? Customers;
  return (
    <div className="shell">
      <aside>
        <h3>Acme Console</h3>
        <small>TEST DATA - signed in as <span className={`me user-${slug(d.user)}`}>{d.user}</span></small>
        {["/customers", "/tickets/ACME-142", "/settings/api-keys", "/billing", "/docs/runbook"].map((p) => <a key={p} href={p}>{p}</a>)}
      </aside>
      <main><Page d={d} /></main>
    </div>
  );
}

const root = createRoot(document.getElementById("root"));
function render(seed, canary = false) {
  const d = makeData(seed, canary);
  document.title = d === makeData(null) ? "Acme Console (TEST DATA)" : `${d.user} - ${d.ticket.reporter} - Acme Console`;
  flushSync(() => root.render(<App d={d} key={`${seed}-${canary}`} />));
}
window.__setSeed = (seed, canary = false) => render(seed, canary);

const q = new URLSearchParams(location.search);
document.cookie = "acme_session=demo; path=/";
render(q.has("seed") ? Number(q.get("seed")) : null, q.has("canary"));
