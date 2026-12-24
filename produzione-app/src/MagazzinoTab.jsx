import { useState, useMemo, useEffect } from "react";
import { db, ref, set, update, onValue, auth } from "./firebase.js";

/* ═══ MAGAZZINO: giacenza giornaliera delle scarpe finite ═══
   Database magazzino/
     art/{id}         = { c cliente, m modello, r referenza, k codice colore, d descrizione, on (false = disattivato) }
     mov/{id}         = { g data AAAA-MM-GG, a id articolo, t tipo, n paia (sempre > 0), note, ts, u utente }
                        tipi: SI saldo iniziale, IN inscatolato, SP spedito, RP rettifica in più, RM rettifica in meno
     cont/{data}/{id} = { n paia contate, ts, u }
   Giacenza fine giorno = somma di tutti i movimenti fino a quel giorno compreso.
   L'id articolo non cambia mai: servirà per abbinare gli articoli alle righe del PIANO.                     */

const M = "#2F5BFF", ML = "#EEF3FF", S0 = "#fff", S1 = "#F8FAFC", BRD = "#E2E8F0", BRD2 = "#CBD5E1";
const TXT = "#0B1220", T2 = "#475569", T3 = "#64748B", RED = "#C53030", GRN = "#166534";
const FONT = "'Inter', sans-serif", MONO = "'JetBrains Mono', monospace";
const ROOT = "magazzino";
const TIPI = { IN: "Inscatolato", SP: "Spedito", RP: "Rettifica in più", RM: "Rettifica in meno", SI: "Saldo iniziale" };
const segno = (t) => (t === "SP" || t === "RM" ? -1 : 1);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const oggi = () => iso(new Date());
const sposta = (g, n) => { const d = new Date(g + "T12:00:00"); d.setDate(d.getDate() + n); return iso(d); };
const fd = (g) => (g ? `${g.slice(8, 10)}/${g.slice(5, 7)}/${g.slice(0, 4)}` : "");
const newId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const nome = (a) => (a ? [a.c, a.m, a.r, a.k, a.d].filter(Boolean).join(" · ") : "Articolo non trovato");
const nomeCorto = (a) => (a ? [a.m, a.r, a.k, a.d].filter(Boolean).join(" · ") || a.c : "Articolo non trovato");
const interoOk = (v, min) => /^\d+$/.test(String(v).trim()) && +v >= min;
const utente = () => auth?.currentUser?.email || "";
const trova = (a, q) => q.toUpperCase().split(/\s+/).filter(Boolean).every((w) => nome(a).toUpperCase().includes(w));
const ordina = (x, y) => nome(x).localeCompare(nome(y), "it", { numeric: true });
const nf = (n) => (n || 0).toLocaleString("it-IT", { useGrouping: "always" });

/* Giacenza più bassa di un articolo dal giorno g in poi, con una lista di movimenti ipotetica */
function minimoDa(movs, a, g) {
  const per = {};
  movs.forEach((x) => { if (x.a === a) per[x.g] = (per[x.g] || 0) + segno(x.t) * x.n; });
  let s = 0, min = null;
  Object.keys(per).sort().forEach((k) => {
    if (k > g && min === null) min = s;
    s += per[k];
    if (k >= g) min = min === null ? s : Math.min(min, s);
  });
  return min === null ? s : min;
}

const inp = { width: "100%", boxSizing: "border-box", border: `1px solid ${BRD2}`, borderRadius: 10, padding: "11px 12px", fontSize: 16, fontFamily: FONT, color: TXT, background: S0 };
const th = { background: "#EEF2F8", color: TXT, fontSize: 11, fontWeight: 800, padding: "8px 6px", borderBottom: `2px solid ${BRD2}`, textAlign: "right", position: "sticky", top: 0, zIndex: 2 };
const td = { padding: "7px 6px", borderBottom: `1px solid ${BRD}`, fontSize: 13, color: TXT, textAlign: "right", fontFamily: MONO };
const tdl = { ...td, textAlign: "left", fontFamily: FONT };
const card = { background: S0, border: `1px solid ${BRD}`, borderRadius: 12 };
const lab = { display: "block", fontSize: 12, fontWeight: 700, color: T2, marginBottom: 5 };

function Bt({ children, onClick, tono = "pieno", disabled, style, ...rest }) {
  const c = { pieno: [M, "#fff", M], vuoto: [S0, TXT, BRD2], rosso: [S0, RED, "#FECACA"] }[tono];
  return <button {...rest} disabled={disabled} onClick={onClick} style={{ background: disabled ? BRD : c[0], color: disabled ? T3 : c[1], border: `1px solid ${disabled ? BRD : c[2]}`, borderRadius: 10, padding: "10px 14px", minHeight: 42, fontSize: 14, fontWeight: 700, fontFamily: FONT, cursor: disabled ? "default" : "pointer", ...style }}>{children}</button>;
}

function ScegliArticolo({ lista, value, onChange, art }) {
  const [q, setQ] = useState("");
  if (value) return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", border: `1px solid ${M}`, background: ML, borderRadius: 10, padding: "8px 8px 8px 12px" }}>
      <div style={{ flex: 1, fontSize: 15, fontWeight: 700, color: TXT }}>{nome(art[value])}</div>
      <Bt tono="vuoto" onClick={() => { onChange(""); setQ(""); }}>Cambia</Bt>
    </div>
  );
  const ris = lista.filter((a) => trova(a, q));
  return (
    <div>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cerca: es. oasis gold" aria-label="Cerca articolo" style={inp} />
      <div style={{ ...card, marginTop: 6, maxHeight: 230, overflowY: "auto" }}>
        {ris.length === 0 && <div style={{ padding: 12, fontSize: 13, color: T3 }}>Nessun articolo trovato. Puoi crearlo nella sezione Articoli.</div>}
        {ris.map((a) => (
          <button key={a.id} onClick={() => onChange(a.id)} style={{ display: "block", width: "100%", minHeight: 42, textAlign: "left", background: "none", border: "none", borderBottom: `1px solid ${BRD}`, padding: "8px 12px", fontSize: 14, fontFamily: FONT, color: TXT, cursor: "pointer" }}>
            <b>{a.c}</b> {nomeCorto(a) !== a.c && nomeCorto(a)}
          </button>
        ))}
      </div>
    </div>
  );
}

async function esporta({ g, righe, tot, clienti }) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const foglio = (titolo, testa, dati, totali, larg) => {
    const ws = wb.addWorksheet(titolo, { views: [{ state: "frozen", ySplit: 3 }] });
    ws.getCell(1, 1).value = `Giacenza magazzino – ${fd(g)}`; ws.getCell(1, 1).font = { bold: true, size: 14 };
    ws.getRow(3).values = testa; ws.getRow(3).font = { bold: true }; ws.getRow(3).alignment = { wrapText: true, vertical: "middle" };
    dati.forEach((r) => ws.addRow(r));
    ws.addRow(totali).font = { bold: true };
    larg.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  };
  foglio("Giacenza", ["Cliente", "Modello", "Referenza", "Colore", "Descrizione", "Inizio giorno", "Inscatolate", "Spedite", "Saldi / rettifiche", "Fine giorno", "Conteggio fisico", "Differenza"],
    righe.map(({ a, v }) => [a.c, a.m, a.r, a.k, a.d, v.ini, v.in, v.sp, v.ret, v.fine, v.cont, v.cont === null ? null : v.cont - v.fine]),
    ["TOTALE", null, null, null, null, tot.ini, tot.in, tot.sp, tot.ret, tot.fine], [20, 16, 14, 10, 20, 10, 11, 10, 12, 10, 11, 11]);
  foglio("Per cliente", ["Cliente", "Articoli", "Inizio giorno", "Inscatolate", "Spedite", "Saldi / rettifiche", "Fine giorno"],
    clienti.map((c) => [c.c, c.art, c.ini, c.in, c.sp, c.ret, c.fine]),
    ["TOTALE", clienti.reduce((s, c) => s + c.art, 0), tot.ini, tot.in, tot.sp, tot.ret, tot.fine], [22, 10, 12, 12, 10, 12, 12]);
  const url = URL.createObjectURL(new Blob([await wb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a"); a.href = url; a.download = `Giacenza_magazzino_${g}.xlsx`; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const VUOTO = { g: "", a: "", t: "IN", n: "", note: "" };

export default function MagazzinoTab({ wide }) {
  const [data, setData] = useState(null);
  const [errLett, setErrLett] = useState("");
  const [vista, setVista] = useState("giorno");
  const [g, setG] = useState(oggi);
  const [q, setQ] = useState("");
  const [cli, setCli] = useState("");
  const [zeri, setZeri] = useState(false);
  const [form, setForm] = useState(VUOTO);
  const [modId, setModId] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [conta, setConta] = useState({});
  const [fa, setFa] = useState(null);

  useEffect(() => onValue(ref(db, ROOT), (s) => { setData(s.exists() ? s.val() : {}); setErrLett(""); },
    () => setErrLett("Non riesco a leggere il magazzino: accesso al database negato.")), []);

  const art = data?.art || {};
  const movs = useMemo(() => Object.entries(data?.mov || {}).map(([id, x]) => ({ id, ...x })), [data]);
  const articoli = useMemo(() => Object.entries(data?.art || {}).map(([id, a]) => ({ id, ...a })).sort(ordina), [data]);
  const attivi = articoli.filter((a) => a.on !== false);
  const primo = useMemo(() => movs.reduce((m, x) => (!m || x.g < m ? x.g : m), ""), [movs]);

  const calc = useMemo(() => {
    const o = {};
    articoli.forEach((a) => { const c = data?.cont?.[g]?.[a.id]; o[a.id] = { ini: 0, in: 0, sp: 0, ret: 0, fine: 0, cont: c ? c.n : null }; });
    movs.forEach((x) => {
      const v = o[x.a]; if (!v || x.g > g) return;
      const n = segno(x.t) * x.n; v.fine += n;
      if (x.g < g) v.ini += n; else if (x.t === "IN") v.in += x.n; else if (x.t === "SP") v.sp += x.n; else v.ret += n;
    });
    return o;
  }, [articoli, movs, data, g]);

  const somma = (l) => l.reduce((t, { v }) => ({ ini: t.ini + v.ini, in: t.in + v.in, sp: t.sp + v.sp, ret: t.ret + v.ret, fine: t.fine + v.fine }), { ini: 0, in: 0, sp: 0, ret: 0, fine: 0 });
  const mosso = (v) => v.ini || v.in || v.sp || v.ret || v.fine || v.cont !== null;
  const tutte = articoli.map((a) => ({ a, v: calc[a.id] }));
  const righe = tutte.filter(({ a, v }) => (!cli || a.c === cli) && trova(a, q) && (mosso(v) || (zeri && a.on !== false)));
  const tot = somma(righe);
  const nomiCli = [...new Set(articoli.map((a) => a.c))];
  const clienti = nomiCli.map((c) => { const l = righe.filter((r) => r.a.c === c); return { c, art: l.length, ...somma(l) }; }).filter((c) => c.art);
  const delGiorno = movs.filter((x) => x.g === g).sort((a, b) => (b.ts || 0) - (a.ts || 0));

  const scrivi = async (fn, ok) => {
    if (busy) return false;
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ ok: true, t: ok }); return true; }
    catch (e) { setMsg({ ok: false, t: /permission/i.test(e?.code || e?.message || "") ? "Non salvato: accesso al database negato." : "Non salvato: controlla la connessione e riprova." }); return false; }
    finally { setBusy(false); }
  };

  const salvaMov = async () => {
    if (!form.a) return setMsg({ t: "Scegli l'articolo." });
    if (!interoOk(form.n, 1)) return setMsg({ t: "Inserisci le paia, un numero intero maggiore di zero." });
    const vecchio = modId ? data.mov[modId] : null;
    const x = { g, a: form.a, t: form.t, n: +form.n, note: form.note.trim().slice(0, 200), ts: vecchio?.ts || Date.now(), u: utente() };
    const min = minimoDa([...movs.filter((m) => m.id !== modId), x], x.a, vecchio && vecchio.g < g ? vecchio.g : g);
    if (min < 0 && !window.confirm(`Con questo movimento la giacenza di ${nome(art[x.a])} scende a ${min} paia. Salvare lo stesso?`)) return undefined;
    const fatto = await scrivi(() => set(ref(db, `${ROOT}/mov/${modId || newId("m")}`), x), `${TIPI[x.t]}: ${x.n} paia, ${nome(art[x.a])}.`);
    if (fatto) { setForm({ ...VUOTO, t: form.t }); setModId(null); }
    return undefined;
  };
  const eliminaMov = (x) => {
    const min = minimoDa(movs.filter((m) => m.id !== x.id), x.a, x.g);
    if (!window.confirm(`Eliminare ${TIPI[x.t].toLowerCase()} di ${x.n} paia, ${nome(art[x.a])}?${min < 0 ? ` La giacenza scenderebbe a ${min}.` : ""}`)) return;
    scrivi(() => set(ref(db, `${ROOT}/mov/${x.id}`), null), "Movimento eliminato.");
    if (modId === x.id) { setModId(null); setForm(VUOTO); }
  };
  const modifica = (x) => { setModId(x.id); setForm({ a: x.a, t: x.t, n: String(x.n), note: x.note || "" }); setVista("movimenti"); setMsg(null); window.scrollTo?.(0, 0); };

  const salvaConta = (id) => {
    const t = conta[id]; if (t === undefined) return;
    if (t.trim() !== "" && !interoOk(t, 0)) { setMsg({ t: "Il conteggio deve essere un numero intero." }); return; }
    scrivi(() => set(ref(db, `${ROOT}/cont/${g}/${id}`), t.trim() === "" ? null : { n: +t, ts: Date.now(), u: utente() }), "Conteggio salvato.")
      .then((ok) => { if (ok) setConta((o) => { const n = { ...o }; delete n[id]; return n; }); });
  };
  const rettifica = (a, v) => {
    const diff = v.cont - v.fine;
    if (!window.confirm(`Creare una rettifica di ${diff > 0 ? "+" : ""}${diff} paia per ${nome(a)}? La giacenza del ${fd(g)} diventa ${v.cont}.`)) return;
    scrivi(() => set(ref(db, `${ROOT}/mov/${newId("m")}`), { g, a: a.id, t: diff > 0 ? "RP" : "RM", n: Math.abs(diff), note: "Da conteggio fisico", ts: Date.now(), u: utente() }), "Rettifica registrata.");
  };

  const salvaArt = async () => {
    const x = { c: fa.c.trim().toUpperCase(), m: fa.m.trim().toUpperCase(), r: fa.r.trim().toUpperCase(), k: fa.k.trim().toUpperCase(), d: fa.d.trim().toUpperCase() };
    if (!x.c) return setMsg({ t: "Il cliente è obbligatorio." });
    if (articoli.some((a) => a.id !== fa.id && nome(a).toUpperCase() === nome(x))) return setMsg({ t: "Esiste già un articolo uguale." });
    const ok = await scrivi(() => update(ref(db, `${ROOT}/art/${fa.id || newId("a")}`), fa.id ? x : { ...x, on: true }), "Articolo salvato.");
    if (ok) setFa(null);
    return undefined;
  };

  if (errLett) return <div role="alert" style={{ padding: 20, color: RED, fontFamily: FONT, fontWeight: 700 }}>{errLett}</div>;
  if (!data) return <div style={{ padding: 20, color: T3, fontFamily: FONT }}>Caricamento…</div>;

  const cambiaG = (n) => { if (n) { setG(n); setConta({}); setMsg(null); } };
  const numero = (t, v, c = TXT) => <div style={{ ...card, padding: "10px 12px", flex: "1 1 120px" }}><div style={{ fontSize: 12, color: T2, fontWeight: 600 }}>{t}</div><div style={{ fontFamily: MONO, fontSize: 22, fontWeight: 800, color: c }}>{nf(v)}</div></div>;
  const filtri = (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "12px 0" }}>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cerca articolo" aria-label="Cerca articolo" style={{ ...inp, flex: "2 1 180px", width: "auto" }} />
      <select value={cli} onChange={(e) => setCli(e.target.value)} aria-label="Cliente" style={{ ...inp, flex: "1 1 150px", width: "auto" }}>
        <option value="">Tutti i clienti</option>{nomiCli.map((c) => <option key={c}>{c}</option>)}
      </select>
      <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: T2 }}><input type="checkbox" checked={zeri} onChange={(e) => setZeri(e.target.checked)} /> Mostra anche a zero</label>
    </div>
  );

  return (
    <div style={{ fontFamily: FONT, color: TXT, maxWidth: wide ? 1400 : "none", padding: wide ? "0 4px" : 0 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", marginBottom: 12 }}>
        <div style={{ fontSize: 18, fontWeight: 900, flex: "1 1 160px" }}>Magazzino</div>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <Bt tono="vuoto" aria-label="Giorno prima" onClick={() => cambiaG(sposta(g, -1))}>‹</Bt>
          <input type="date" value={g} onChange={(e) => cambiaG(e.target.value)} aria-label="Data" style={{ ...inp, width: 160, padding: "9px 10px" }} />
          <Bt tono="vuoto" aria-label="Giorno dopo" onClick={() => cambiaG(sposta(g, 1))}>›</Bt>
          <Bt tono="vuoto" disabled={g === oggi()} onClick={() => cambiaG(oggi())}>Oggi</Bt>
        </div>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
        {[["giorno", "Situazione"], ["movimenti", "Movimenti"], ["conteggio", "Conteggio"], ["articoli", "Articoli"]].map(([id, l]) => (
          <Bt key={id} tono={vista === id ? "pieno" : "vuoto"} aria-pressed={vista === id} style={{ flex: wide ? "0 0 auto" : "1 1 40%" }} onClick={() => { setVista(id); setMsg(null); }}>{l}</Bt>
        ))}
      </div>
      {msg && <div role="status" style={{ marginBottom: 12, padding: "10px 12px", borderRadius: 10, fontSize: 14, fontWeight: 600, background: msg.ok ? "#DCFCE7" : "#FEE2E2", color: msg.ok ? GRN : RED }}>{msg.t}</div>}
      {primo && g < primo && <div style={{ marginBottom: 12, padding: "10px 12px", borderRadius: 10, fontSize: 14, background: "#FFF6D6", color: "#854D0E" }}>Il magazzino nell'app parte dal {fd(primo)}: prima di quella data non ci sono dati.</div>}

      {vista === "giorno" && <>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {numero("Inizio giorno", tot.ini)}{numero("Inscatolate", tot.in)}{numero("Spedite", tot.sp)}{tot.ret !== 0 && numero("Saldi / rettifiche", tot.ret)}{numero("Fine giorno", tot.fine, M)}
        </div>
        {filtri}
        <div style={{ display: "flex", flexDirection: wide ? "row" : "column", gap: 16, alignItems: wide ? "flex-start" : "stretch" }}>
          <div style={{ ...card, flex: 3, minWidth: 0, overflow: "auto", maxHeight: wide ? "68vh" : "none" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={{ ...th, textAlign: "left" }}>Articolo</th><th style={th}>Inizio</th><th style={th}>Inscat.</th><th style={th}>Spedite</th>{wide && <th style={th}>Saldi / rett.</th>}<th style={th}>Fine</th></tr></thead>
              <tbody>
                {righe.length === 0 && <tr><td colSpan={6} style={{ ...tdl, color: T3, padding: 14 }}>Nessun articolo da mostrare.</td></tr>}
                {righe.map(({ a, v }) => (
                  <tr key={a.id}>
                    <td style={tdl}><div style={{ fontSize: 11, color: T3, fontWeight: 700 }}>{a.c}</div><div style={{ fontWeight: 600 }}>{nomeCorto(a)}</div></td>
                    <td style={td}>{nf(v.ini)}</td><td style={{ ...td, color: v.in ? GRN : T3 }}>{v.in ? nf(v.in) : "–"}</td><td style={{ ...td, color: v.sp ? RED : T3 }}>{v.sp ? nf(v.sp) : "–"}</td>
                    {wide && <td style={{ ...td, color: v.ret ? TXT : T3 }}>{v.ret ? nf(v.ret) : "–"}</td>}
                    <td style={{ ...td, fontWeight: 800, color: v.fine < 0 ? RED : TXT }}>{nf(v.fine)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ flex: 1, minWidth: wide ? 300 : 0 }}>
            <div style={{ ...card, overflow: "hidden" }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr><th style={{ ...th, textAlign: "left" }}>Cliente</th><th style={th}>Articoli</th><th style={th}>Fine giorno</th></tr></thead>
                <tbody>{clienti.map((c) => <tr key={c.c}><td style={{ ...tdl, fontWeight: 600 }}>{c.c}</td><td style={td}>{c.art}</td><td style={{ ...td, fontWeight: 800 }}>{nf(c.fine)}</td></tr>)}</tbody>
              </table>
            </div>
            <Bt tono="vuoto" style={{ width: "100%", marginTop: 10 }} disabled={!righe.length} onClick={() => esporta({ g, righe, tot, clienti }).catch(() => setMsg({ t: "Esportazione non riuscita. Riprova." }))}>Esporta in Excel</Bt>
          </div>
        </div>
      </>}

      {vista === "movimenti" && (
        <div style={{ display: "grid", gridTemplateColumns: wide ? "minmax(320px, 440px) 1fr" : "minmax(0, 1fr)", gap: 16, alignItems: "start" }}>
          <div style={{ ...card, padding: 14 }}>
            <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 12 }}>{modId ? "Modifica movimento" : "Nuovo movimento"} del {fd(g)}</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginBottom: 12 }}>
              {Object.entries(TIPI).filter(([t]) => t !== "SI" || form.t === "SI").map(([t, l]) => <Bt key={t} tono={form.t === t ? "pieno" : "vuoto"} aria-pressed={form.t === t} onClick={() => setForm({ ...form, t })}>{l}</Bt>)}
            </div>
            <span style={lab}>Articolo</span>
            <ScegliArticolo lista={attivi} art={art} value={form.a} onChange={(a) => setForm({ ...form, a })} />
            {form.a && calc[form.a] && <div style={{ fontSize: 13, color: T2, marginTop: 6 }}>Giacenza al {fd(g)}: <b>{nf(calc[form.a].fine)}</b> paia</div>}
            <label style={{ ...lab, marginTop: 12 }}>Paia<input value={form.n} onChange={(e) => setForm({ ...form, n: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") salvaMov(); }} inputMode="numeric" placeholder="0" style={{ ...inp, marginTop: 5, fontFamily: MONO, fontWeight: 700 }} /></label>
            <label style={{ ...lab, marginTop: 12 }}>Nota (facoltativa)<input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Es. numero DDT" style={{ ...inp, marginTop: 5 }} /></label>
            <Bt style={{ width: "100%", marginTop: 14 }} disabled={busy} onClick={salvaMov}>{busy ? "Salvataggio…" : modId ? "Salva modifica" : "Registra"}</Bt>
            {modId && <Bt tono="vuoto" style={{ width: "100%", marginTop: 8 }} onClick={() => { setModId(null); setForm(VUOTO); }}>Annulla modifica</Bt>}
          </div>
          <div style={{ ...card, minWidth: 0 }}>
            <div style={{ padding: "12px 14px", fontSize: 14, fontWeight: 800 }}>Movimenti del {fd(g)} ({delGiorno.length})</div>
            {delGiorno.length === 0 && <div style={{ padding: "0 14px 14px", fontSize: 13, color: T3 }}>Nessun movimento in questo giorno.</div>}
            {delGiorno.map((x) => (
              <div key={x.id} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", padding: "9px 14px", borderTop: `1px solid ${BRD}`, background: modId === x.id ? ML : "transparent" }}>
                <div style={{ flex: "1 1 200px", minWidth: 0 }}><div style={{ fontSize: 14, fontWeight: 600 }}>{nome(art[x.a])}</div><div style={{ fontSize: 12, color: T3 }}>{[TIPI[x.t], x.note].filter(Boolean).join(" · ")}</div></div>
                <div style={{ fontFamily: MONO, fontWeight: 800, color: segno(x.t) < 0 ? RED : GRN }}>{segno(x.t) < 0 ? "−" : "+"}{nf(x.n)}</div>
                <Bt tono="vuoto" onClick={() => modifica(x)}>Modifica</Bt><Bt tono="rosso" disabled={busy} onClick={() => eliminaMov(x)}>Elimina</Bt>
              </div>
            ))}
          </div>
        </div>
      )}

      {vista === "conteggio" && <>
        <div style={{ fontSize: 13, color: T2 }}>Scrivi le paia contate a fine giornata del {fd(g)}. Se non tornano, «Rettifica» allinea la giacenza al conteggio.</div>
        {filtri}
        <div style={{ ...card, overflow: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={{ ...th, textAlign: "left" }}>Articolo</th><th style={th}>Giacenza</th><th style={th}>Contate</th><th style={th}>Diff.</th></tr></thead>
            <tbody>{righe.map(({ a, v }) => { const diff = v.cont === null ? null : v.cont - v.fine; return (
              <tr key={a.id}>
                <td style={tdl}><div style={{ fontSize: 11, color: T3, fontWeight: 700 }}>{a.c}</div><div style={{ fontWeight: 600 }}>{nomeCorto(a)}</div></td>
                <td style={td}>{nf(v.fine)}</td>
                <td style={td}><input inputMode="numeric" aria-label={`Paia contate ${nome(a)}`} value={conta[a.id] ?? (v.cont ?? "")} onChange={(e) => setConta({ ...conta, [a.id]: e.target.value })} onBlur={() => salvaConta(a.id)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} style={{ ...inp, width: 76, padding: "8px 6px", textAlign: "right", fontFamily: MONO }} /></td>
                <td style={{ ...td, fontWeight: 800, color: diff ? RED : GRN }}>{diff === null ? "" : diff === 0 ? "OK" : <>{diff > 0 ? "+" : ""}{diff}<br /><Bt tono="vuoto" disabled={busy} style={{ padding: "4px 8px", fontSize: 12, marginTop: 4 }} onClick={() => rettifica(a, v)}>Rettifica</Bt></>}</td>
              </tr>); })}</tbody>
          </table>
        </div>
      </>}

      {vista === "articoli" && <>
        {!fa && <Bt onClick={() => { setFa({ c: "", m: "", r: "", k: "", d: "" }); setMsg(null); }}>Nuovo articolo</Bt>}
        {fa && <div style={{ ...card, padding: 14 }}>
          <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 12 }}>{fa.id ? "Modifica articolo" : "Nuovo articolo"}</div>
          <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(150px, 1fr))`, gap: 10 }}>
            {[["c", "Cliente"], ["m", "Modello"], ["r", "Referenza"], ["k", "Codice colore"], ["d", "Descrizione"]].map(([k, l]) => <label key={k} style={lab}>{l}<input list={k === "c" ? "mag-clienti" : undefined} value={fa[k] || ""} onChange={(e) => setFa({ ...fa, [k]: e.target.value })} style={{ ...inp, marginTop: 5 }} /></label>)}
            <datalist id="mag-clienti">{nomiCli.map((c) => <option key={c} value={c} />)}</datalist>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}><Bt disabled={busy} onClick={salvaArt}>Salva articolo</Bt><Bt tono="vuoto" onClick={() => setFa(null)}>Annulla</Bt></div>
        </div>}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cerca articolo" aria-label="Cerca articolo" style={{ ...inp, margin: "12px 0" }} />
        <div style={card}>{articoli.filter((a) => trova(a, q)).map((a) => (
          <div key={a.id} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", padding: "8px 14px", borderBottom: `1px solid ${BRD}`, background: a.on === false ? S1 : "transparent" }}>
            <div style={{ flex: "1 1 200px", fontSize: 14, fontWeight: 600, color: a.on === false ? T3 : TXT }}>{nome(a)}{a.on === false && " (disattivato)"}</div>
            <Bt tono="vuoto" onClick={() => { setFa({ c: "", m: "", r: "", k: "", d: "", ...a }); setMsg(null); window.scrollTo?.(0, 0); }}>Modifica</Bt>
            <Bt tono="vuoto" disabled={busy} onClick={() => scrivi(() => update(ref(db, `${ROOT}/art/${a.id}`), { on: a.on === false }), a.on === false ? "Articolo riattivato." : "Articolo disattivato.")}>{a.on === false ? "Riattiva" : "Disattiva"}</Bt>
          </div>))}</div>
      </>}
    </div>
  );
}
