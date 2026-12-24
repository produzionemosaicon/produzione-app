import { useState, useMemo, useEffect, useRef } from "react";
import { db, ref, get, update, onValue, auth } from "./firebase.js";
import MagPianoVista from "./MagPianoVista.jsx";

/* ═══ MAGAZZINO: giacenza giornaliera delle scarpe finite ═══
   Database magazzino/
     art/{id}         = { c cliente, m modello, r referenza, k codice colore, d descrizione, on (false = disattivato),
                          e calzaturificio esterno (stessi e = una riga sola in tabella e stampa), ver dubbio da verificare,
                          pf / pm abbinamento con il PIANO (vedi magPiano.js) }
     mov/{id}         = { g data AAAA-MM-GG, a id articolo, t tipo, n paia (sempre > 0), note, ts, u utente }
                        tipi: SI saldo iniziale, IN inscatolato, AE arrivo da esterno, SP spedito, RP rettifica in più, RM rettifica in meno
     cont/{data}/{id} = { n paia contate, ts, u }   (id articolo, oppure chiaveGr per il totale di un esterno)
   Giacenza fine giorno = somma di tutti i movimenti fino a quel giorno compreso.
   L'id articolo non cambia mai: servirà per abbinare gli articoli alle righe del PIANO.                     */

const M = "#2F5BFF", ML = "#EEF3FF", S0 = "#fff", S1 = "#F8FAFC", BRD = "#E2E8F0", BRD2 = "#CBD5E1";
const TXT = "#0B1220", T2 = "#475569", T3 = "#64748B", RED = "#C53030", GRN = "#166534";
const FONT = "'Inter', sans-serif", MONO = "'JetBrains Mono', monospace";
const ROOT = "magazzino";
const TIPI = { IN: "Inscatolato", AE: "Arrivo da esterno", SP: "Spedito", RP: "Rettifica in più", RM: "Rettifica in meno", SI: "Saldo iniziale" };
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
const ROSSO = "2px solid #D00000", GRIGIO = "1px solid #DDE1E7";
const th = { background: "#EEF2F8", color: TXT, fontSize: 11, fontWeight: 800, padding: "8px 6px", borderBottom: `2px solid ${BRD2}`, textAlign: "right", position: "sticky", top: 0, zIndex: 2 };
const td = { padding: "2px 6px", borderBottom: GRIGIO, fontSize: 13, lineHeight: 1.25, color: TXT, textAlign: "right", fontFamily: MONO };
const tdl = { ...td, textAlign: "left", fontFamily: FONT };
const tdc = { ...td, borderTop: ROSSO, background: "#F5F6F8", fontWeight: 800, padding: "4px 6px" }; // riga del cliente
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
        {ris.length === 0 && <div style={{ padding: 12, fontSize: 13, color: T3 }}>Nessun articolo trovato. Aggiungilo con «Nuovo articolo».</div>}
        {ris.map((a) => (
          <button key={a.id} onClick={() => onChange(a.id)} style={{ display: "block", width: "100%", minHeight: 42, textAlign: "left", background: "none", border: "none", borderBottom: `1px solid ${BRD}`, padding: "8px 12px", fontSize: 14, fontFamily: FONT, color: TXT, cursor: "pointer" }}>
            <b>{a.c}</b> {nomeCorto(a) !== a.c && nomeCorto(a)}
          </button>
        ))}
      </div>
    </div>
  );
}

/* Situazione di ogni articolo in un giorno */
function calcola(articoli, movs, cont, g) {
  const o = {};
  articoli.forEach((a) => { const c = cont?.[a.id]; o[a.id] = { ini: 0, in: 0, ar: 0, sp: 0, ret: 0, fine: 0, cont: c ? c.n : null }; });
  movs.forEach((x) => {
    const v = o[x.a]; if (!v || x.g > g) return;
    const n = segno(x.t) * x.n; v.fine += n;
    if (x.g < g) v.ini += n; else if (x.t === "IN") v.in += x.n; else if (x.t === "AE") v.ar += x.n; else if (x.t === "SP") v.sp += x.n; else v.ret += n;
  });
  return o;
}
const somma = (l) => l.reduce((t, { v }) => ({ ini: t.ini + v.ini, in: t.in + v.in, ar: t.ar + v.ar, sp: t.sp + v.sp, ret: t.ret + v.ret, fine: t.fine + v.fine }), { ini: 0, in: 0, ar: 0, sp: 0, ret: 0, fine: 0 });

/* Annulla / Ripeti: le modifiche fatte da questa finestra, dalla più vecchia alla più recente (restano anche se si ricarica la pagina).
   Passo = { t descrizione, g giorno, ops: [{ p percorso sotto magazzino/, old, nv }] } */
const HIST_MAX = 50, HIST_KEY = "magazzino-hist";
const leggiHist = () => { try { const h = JSON.parse(sessionStorage.getItem(HIST_KEY)); return h && Array.isArray(h.u) && Array.isArray(h.r) ? h : { u: [], r: [] }; } catch { return { u: [], r: [] }; } };
const salvaHist = (h) => { try { sessionStorage.setItem(HIST_KEY, JSON.stringify(h)); } catch { /* resta solo in memoria */ } };
const valore = (o, p) => p.split("/").reduce((x, k) => x?.[k], o) ?? null;
const norma = (v) => (v && typeof v === "object" ? JSON.stringify(Object.keys(v).filter((k) => v[k] !== null && v[k] !== undefined).sort().map((k) => [k, norma(v[k])])) : JSON.stringify(v ?? null));

/* Righe da mostrare: cliente, poi i suoi articoli, poi una riga per ogni esterno. A gruppo chiuso restano visibili solo i modelli da verificare */
const chiaveGr = (a) => `e-${a.c}-${a.e}`.replace(/[^A-Za-z0-9-]/g, "_");
function disponi(righe, cont, aperto) {
  const out = [];
  [...new Set(righe.map(({ a }) => a.c))].forEach((c) => {
    const l = righe.filter(({ a }) => a.c === c);
    out.push({ tipo: "cli", id: `c-${c}`, c, t: somma(l) });
    l.filter(({ a }) => !a.e).forEach((x) => out.push({ tipo: "art", id: x.a.id, ...x }));
    [...new Set(l.filter(({ a }) => a.e).map(({ a }) => a.e))].sort().forEach((e) => {
      const m = l.filter(({ a }) => a.e === e), id = chiaveGr(m[0].a), ap = aperto(id);
      out.push({ tipo: "gr", id, e, ap, n: m.length, t: somma(m), cont: cont?.[id]?.n ?? null });
      m.filter(({ a }) => ap || a.ver).forEach((x) => out.push({ tipo: "art", id: x.a.id, sub: true, ...x }));
    });
  });
  return out;
}
/* Stato del conteggio di un giorno: un articolo vale contato anche se è stato contato il totale del suo esterno */
function statoConta(rr, cont) {
  const gr = {};
  rr.forEach(({ a, v }) => { if (a.e && cont?.[chiaveGr(a)]) { const k = chiaveGr(a); gr[k] = (gr[k] || 0) + v.fine; } });
  const contato = ({ a, v }) => v.cont !== null || (a.e && chiaveGr(a) in gr);
  return {
    contati: rr.filter(contato).length,
    daContare: rr.filter((x) => !contato(x) && x.v.fine !== 0).length,
    diversi: rr.filter(({ v }) => v.cont !== null && v.cont !== v.fine).length + Object.keys(gr).filter((k) => cont[k].n !== gr[k]).length,
  };
}

/* Foglio A4 per la verifica fisica: giacenza dell'app, casella per le paia contate, differenza e note */
function stampa({ g, righe, filtro, cont }) {
  const e = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const l = righe.filter(({ v }) => v.fine !== 0 || v.cont !== null);
  const riga = (cls, nomeR, fine, c) => `<tr class="${cls}"><td class="art">${nomeR}</td><td class="n">${nf(fine)}</td><td class="n">${c === null ? "" : nf(c)}</td><td class="n">${c === null ? "" : (c - fine > 0 ? "+" : "") + (c - fine)}</td><td></td></tr>`;
  const corpo = disponi(l, cont, () => false).map((x) => {
    if (x.tipo === "cli") return `<tr class="cli"><td>${e(x.c)}</td><td class="n">${nf(x.t.fine)}</td><td></td><td></td><td></td></tr>`;
    if (x.tipo === "gr") return riga("gr", `Esterno ${e(x.e)} (${x.n} ${x.n === 1 ? "modello" : "modelli"})`, x.t.fine, x.cont);
    return riga([x.sub && "sub", x.a.ver && "ver"].filter(Boolean).join(" "), `${x.sub ? "di cui " : ""}${e(nomeCorto(x.a))}${x.a.ver ? " <b>DA VERIFICARE</b>" : ""}`, x.v.fine, x.v.cont);
  }).join("");
  const html = `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Giacenza magazzino ${fd(g).replace(/\//g, "-")}</title><style>
    @page { size: A4 portrait; margin: 10mm }
    body { font: 11pt Arial, sans-serif; color: #000; margin: 0 } h1 { font-size: 16pt; margin: 0 0 2mm } p { margin: 0 0 4mm }
    table { width: calc(100% - 2px); border-collapse: collapse; table-layout: fixed } thead { display: table-header-group } tr { break-inside: avoid }
    th, td { border: 1px solid #c4c4c4; padding: 0.35mm 2mm; line-height: 1.15; text-align: left; overflow-wrap: anywhere } th { font-size: 9.5pt; background: #e6e6e6 }
    .n { text-align: right; font-weight: bold } .cli { break-after: avoid } .cli td { background: #f5f5f5; font-weight: bold; border-top: 2px solid #d00000 } tbody tr:last-child td { border-bottom: 2px solid #d00000 } .art { padding-left: 5mm } .gr td { font-weight: bold } .sub .art { padding-left: 10mm } .ver td { color: #d00000 } .ver .art b { font-size: 8pt }
    .v td { height: 5mm } .firma { margin-top: 6mm; display: flex; gap: 15mm; break-inside: avoid } .firma div { flex: 1; border-bottom: 1px solid #000; padding-bottom: 6mm }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact }
  </style></head><body><h1>Giacenza magazzino del ${fd(g)}</h1><p>Fine giornata: <b>${nf(somma(l).fine)} paia</b>, ${l.length} articoli${filtro ? `. Solo: ${e(filtro)}` : ""}</p>
  <table><colgroup><col style="width:39%"><col style="width:11%"><col style="width:24%"><col style="width:10%"><col style="width:16%"></colgroup>
  <thead><tr><th>Articolo</th><th>Giacenza</th><th>Contate</th><th>Diff.</th><th>Note</th></tr></thead>
  <tbody>${corpo}<tr class="cli"><td>Trovati ma non in elenco</td><td></td><td></td><td></td><td></td></tr>${'<tr class="v"><td></td><td></td><td></td><td></td><td></td></tr>'.repeat(3)}</tbody></table>
  <div class="firma"><div>Verificato da</div><div>Data e ora</div></div></body></html>`;
  document.getElementById("mag-stampa")?.remove();
  const f = document.createElement("iframe");
  f.id = "mag-stampa"; f.title = "Stampa giacenza"; f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  f.onload = () => { f.contentWindow.focus(); f.contentWindow.print(); };
  f.srcdoc = html; document.body.appendChild(f);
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
  foglio("Giacenza", ["Cliente", "Esterno", "Modello", "Referenza", "Colore", "Descrizione", "Inizio giorno", "Inscatolate", "Arrivi da esterni", "Spedite", "Saldi / rettifiche", "Fine giorno", "Conteggio fisico", "Differenza", "Da verificare"],
    righe.map(({ a, v }) => [a.c, a.e || null, a.m, a.r, a.k, a.d, v.ini, v.in, v.ar, v.sp, v.ret, v.fine, v.cont, v.cont === null ? null : v.cont - v.fine, a.ver || null]),
    ["TOTALE", null, null, null, null, null, tot.ini, tot.in, tot.ar, tot.sp, tot.ret, tot.fine], [20, 13, 16, 14, 10, 20, 10, 11, 11, 10, 12, 10, 11, 11, 40]);
  foglio("Per cliente", ["Cliente", "Articoli", "Inizio giorno", "Inscatolate", "Arrivi da esterni", "Spedite", "Saldi / rettifiche", "Fine giorno"],
    clienti.map((c) => [c.c, c.art, c.ini, c.in, c.ar, c.sp, c.ret, c.fine]),
    ["TOTALE", clienti.reduce((s, c) => s + c.art, 0), tot.ini, tot.in, tot.ar, tot.sp, tot.ret, tot.fine], [22, 10, 12, 12, 12, 10, 12, 12]);
  const url = URL.createObjectURL(new Blob([await wb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a"); a.href = url; a.download = `Giacenza_magazzino_${g}.xlsx`; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const VUOTO = { g: "", a: "", t: "IN", n: "", note: "" };

export default function MagazzinoTab({ wide, pia }) {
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
  const [aperti, setAperti] = useState({});
  const [hist, setHist] = useState(leggiHist);
  const [mese, setMese] = useState("");
  const [corr, setCorr] = useState(null); // correzione a mano della giacenza: { id, n }

  useEffect(() => onValue(ref(db, ROOT), (s) => { setData(s.exists() ? s.val() : {}); setErrLett(""); },
    () => setErrLett("Non riesco a leggere il magazzino: accesso al database negato.")), []);

  const art = data?.art || {};
  const movs = useMemo(() => Object.entries(data?.mov || {}).map(([id, x]) => ({ id, ...x })), [data]);
  const articoli = useMemo(() => Object.entries(data?.art || {}).map(([id, a]) => ({ id, ...a })).sort(ordina), [data]);
  const attivi = articoli.filter((a) => a.on !== false);
  const primo = useMemo(() => movs.reduce((m, x) => (!m || x.g < m ? x.g : m), ""), [movs]);

  const calc = useMemo(() => calcola(articoli, movs, data?.cont?.[g], g), [articoli, movs, data, g]);

  const mosso = (v) => v.ini || v.in || v.ar || v.sp || v.ret || v.fine || v.cont !== null;
  const tutte = articoli.map((a) => ({ a, v: calc[a.id] }));
  const righe = tutte.filter(({ a, v }) => (!cli || a.c === cli) && trova(a, q) && (mosso(v) || (zeri && a.on !== false)));
  const tot = somma(righe);
  const contG = data?.cont?.[g];
  const lista = disponi(righe, contG, (id) => !!q.trim() || !!aperti[id]);
  const nomiEst = [...new Set(articoli.map((a) => a.e).filter(Boolean))].sort();
  const nomiCli = [...new Set(articoli.map((a) => a.c))];
  const clienti = nomiCli.map((c) => { const l = righe.filter((r) => r.a.c === c); return { c, art: l.length, ...somma(l) }; }).filter((c) => c.art);
  // Storico: tutti i giorni dalla partenza a oggi (sabati e domeniche solo se c'è stato qualcosa), dal più recente
  const storico = useMemo(() => {
    if (!primo || vista !== "storico") return [];
    const con = new Set([...movs.map((x) => x.g), ...Object.keys(data?.cont || {})]);
    const out = [];
    for (let d = primo; d <= oggi(); d = sposta(d, 1)) {
      const fest = [0, 6].includes(new Date(d + "T12:00:00").getDay());
      if (!fest || con.has(d)) out.push(d);
    }
    return out.reverse();
  }, [primo, movs, data, vista]);
  const mesi = [...new Set(storico.map((d) => d.slice(0, 7)))];
  const meseOk = mesi.includes(mese) ? mese : mesi[0];
  const giorni = storico.filter((d) => d.startsWith(meseOk)).map((d) => {
    const o = calcola(articoli, movs, data?.cont?.[d], d);
    const rr = articoli.map((a) => ({ a, v: o[a.id] }));
    return { d, rr, t: somma(rr), ...statoConta(rr, data?.cont?.[d]) };
  });
  const esito = (x) => (!x.contati ? ["Non verificata", T3] : x.diversi ? [`${x.diversi} con differenza${x.daContare ? `, ${x.daContare} da contare` : ""}`, RED] : x.daContare ? [`${x.daContare} da contare`, "#854D0E"] : ["Verificata", GRN]);
  const delGiorno = movs.filter((x) => x.g === g).sort((a, b) => (b.ts || 0) - (a.ts || 0));

  const provaScrivi = async (fn, ok) => {
    if (busy) return false;
    setBusy(true); setMsg(null);
    try { const t = await fn(); if (t === false) return false; setMsg({ ok: true, t: typeof t === "string" ? t : ok }); return true; }
    catch (e) { setMsg({ ok: false, t: /permission/i.test(e?.code || e?.message || "") ? "Non salvato: accesso al database negato." : "Non salvato: controlla la connessione e riprova." }); return false; }
    finally { setBusy(false); }
  };
  const memorizza = (h) => { setHist(h); salvaHist(h); };
  // Ogni modifica passa da qui: mod = { "mov/xyz": valore nuovo o null }. Salva tutto insieme e lo ricorda per Annulla
  const scrivi = (mod, ok) => {
    const ops = Object.entries(mod).map(([p, nv]) => ({ p, old: valore(data, p), nv }));
    return provaScrivi(async () => {
      await update(ref(db, ROOT), mod);
      memorizza({ u: [...hist.u, { t: ok, g, ops }].slice(-HIST_MAX), r: [] });
    }, ok);
  };
  const tornaIndietro = (annulla) => {
    const da = annulla ? hist.u : hist.r, passo = da[da.length - 1];
    if (!passo) return;
    provaScrivi(async () => {
      const ora = (await get(ref(db, ROOT))).val() || {};
      const mod = Object.fromEntries(passo.ops.map((o) => [o.p, annulla ? o.old : o.nv]));
      if (passo.ops.some((o) => norma(valore(ora, o.p)) !== norma(annulla ? o.nv : o.old))
        && !window.confirm(`Qualcun altro ha cambiato lo stesso dato dopo di te. ${annulla ? "Annullo" : "Ripeto"} lo stesso?\n\n${passo.t}`)) return false;
      // togliere un articolo che nel frattempo ha movimenti o conteggi lascerebbe paia senza articolo
      const via = passo.ops.filter((o) => /^art\/[^/]+$/.test(o.p) && mod[o.p] === null).map((o) => o.p.slice(4));
      if (via.some((id) => Object.entries(ora.mov || {}).some(([k, x]) => x.a === id && mod[`mov/${k}`] !== null) || Object.values(ora.cont || {}).some((c) => c[id]))) {
        window.alert("Non posso togliere l'articolo: nel frattempo sono stati registrati movimenti o conteggi. Puoi disattivarlo nella sezione Articoli."); return false;
      }
      await update(ref(db, ROOT), mod);
      memorizza(annulla ? { u: hist.u.slice(0, -1), r: [...hist.r, passo] } : { u: [...hist.u, passo], r: hist.r.slice(0, -1) });
      setG(passo.g); setConta({}); setCorr(null); setModId(null); setForm(VUOTO); setFa(null);
      return `${annulla ? "Annullato" : "Ripetuto"} (${fd(passo.g)}): ${passo.t}`;
    });
  };
  const tasti = useRef(null);
  tasti.current = tornaIndietro;
  useEffect(() => {
    const h = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || "")) return;
      const k = e.key.toLowerCase(), ripeti = k === "y" || (k === "z" && e.shiftKey);
      if (k !== "z" && !ripeti) return;
      e.preventDefault(); tasti.current(!ripeti);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const salvaMov = async () => {
    if (!form.a) return setMsg({ t: "Scegli l'articolo." });
    if (!interoOk(form.n, 1)) return setMsg({ t: "Inserisci le paia, un numero intero maggiore di zero." });
    const vecchio = modId ? data.mov[modId] : null;
    const x = { g, a: form.a, t: form.t, n: +form.n, note: form.note.trim().slice(0, 200), ts: vecchio?.ts || Date.now(), u: utente() };
    const min = minimoDa([...movs.filter((m) => m.id !== modId), x], x.a, vecchio && vecchio.g < g ? vecchio.g : g);
    if (min < 0 && !window.confirm(`Con questo movimento la giacenza di ${nome(art[x.a])} scende a ${min} paia. Salvare lo stesso?`)) return undefined;
    const fatto = await scrivi({ [`mov/${modId || newId("m")}`]: x }, `${modId ? "Movimento modificato, " : ""}${TIPI[x.t]}: ${x.n} paia, ${nome(art[x.a])}.`);
    if (fatto) { setForm({ ...VUOTO, t: form.t }); setModId(null); }
    return undefined;
  };
  const eliminaMov = (x) => {
    const min = minimoDa(movs.filter((m) => m.id !== x.id), x.a, x.g);
    if (!window.confirm(`Eliminare ${TIPI[x.t].toLowerCase()} di ${x.n} paia, ${nome(art[x.a])}?${min < 0 ? ` La giacenza scenderebbe a ${min}.` : ""}`)) return;
    scrivi({ [`mov/${x.id}`]: null }, `Movimento eliminato: ${TIPI[x.t].toLowerCase()} ${x.n} paia, ${nome(art[x.a])}.`);
    if (modId === x.id) { setModId(null); setForm(VUOTO); }
  };
  const modifica = (x) => { setModId(x.id); setForm({ a: x.a, t: x.t, n: String(x.n), note: x.note || "" }); setVista("movimenti"); setMsg(null); setFa(null); window.scrollTo?.(0, 0); };

  const salvaConta = (id) => {
    const t = conta[id]; if (t === undefined) return;
    if (t.trim() === String(contG?.[id]?.n ?? "")) { setConta((o) => { const n = { ...o }; delete n[id]; return n; }); return; }
    if (t.trim() !== "" && !interoOk(t, 0)) { setMsg({ t: "Il conteggio deve essere un numero intero." }); return; }
    scrivi({ [`cont/${g}/${id}`]: t.trim() === "" ? null : { n: +t, ts: Date.now(), u: utente() } }, `Conteggio ${t.trim() === "" ? "tolto" : "salvato"}: ${art[id] ? nome(art[id]) : `esterno ${lista.find((x) => x.id === id)?.e || ""}`}${t.trim() === "" ? "" : `, ${+t} paia`}.`)
      .then((ok) => { if (ok) setConta((o) => { const n = { ...o }; delete n[id]; return n; }); });
  };
  const rettifica = (a, v) => {
    const diff = v.cont - v.fine;
    if (!window.confirm(`Creare una rettifica di ${diff > 0 ? "+" : ""}${diff} paia per ${nome(a)}? La giacenza del ${fd(g)} diventa ${v.cont}.`)) return;
    scrivi({ [`mov/${newId("m")}`]: { g, a: a.id, t: diff > 0 ? "RP" : "RM", n: Math.abs(diff), note: "Da conteggio fisico", ts: Date.now(), u: utente() } }, `Rettifica registrata: ${diff > 0 ? "+" : ""}${diff} paia, ${nome(a)}.`);
  };

  // Correzione a mano: una sola rettifica per articolo e giorno (id cm-...), che si aggiorna se si corregge di nuovo
  const salvaCorr = async (a, v) => {
    if (!interoOk(corr.n, 0)) return setMsg({ t: "Scrivi la giacenza giusta, un numero intero." });
    const id = `cm-${g}-${a.id}`, prima = data?.mov?.[id];
    if (+corr.n === v.fine) return setCorr(null);
    const n = (prima ? segno(prima.t) * prima.n : 0) + (+corr.n - v.fine);
    const x = n === 0 ? null : { g, a: a.id, t: n > 0 ? "RP" : "RM", n: Math.abs(n), note: "Correzione manuale", ts: Date.now(), u: utente() };
    const min = minimoDa([...movs.filter((m) => m.id !== id), ...(x ? [x] : [])], a.id, g);
    if (min < 0 && !window.confirm(`Con questa correzione la giacenza di ${nome(a)} scende a ${min} paia in un giorno successivo. Salvare lo stesso?`)) return undefined;
    const ok = await scrivi({ [`mov/${id}`]: x }, `Giacenza corretta: ${nome(a)}, da ${nf(v.fine)} a ${nf(+corr.n)} paia al ${fd(g)}.`);
    if (ok) setCorr(null);
    return undefined;
  };

  const salvaArt = async () => {
    const x = { c: fa.c.trim().toUpperCase(), m: fa.m.trim().toUpperCase(), r: fa.r.trim().toUpperCase(), k: fa.k.trim().toUpperCase(), d: fa.d.trim().toUpperCase(), e: (fa.e || "").trim().toUpperCase() || null };
    if (!x.c) return setMsg({ t: "Il cliente è obbligatorio." });
    if (articoli.some((a) => a.id !== fa.id && nome(a).toUpperCase() === nome(x))) return setMsg({ t: "Esiste già un articolo uguale." });
    const paia = !fa.id && vista !== "movimenti" ? String(fa.n || "").trim() : "";
    if (paia && !interoOk(paia, 0)) return setMsg({ t: "Le paia devono essere un numero intero." });
    const id = fa.id || newId("a");
    const nuovo = { [`art/${id}`]: { ...x, on: true } };
    if (+paia) nuovo[`mov/${newId("m")}`] = { g, a: id, t: x.e ? "AE" : "IN", n: +paia, note: "Articolo nuovo", ts: Date.now(), u: utente() };
    const ok = await scrivi(fa.id ? Object.fromEntries(Object.entries(x).map(([k, v]) => [`art/${id}/${k}`, v])) : nuovo,
      fa.id ? `Articolo modificato: ${nome(x)}.` : `Articolo aggiunto: ${nome(x)}${+paia ? `, ${nf(+paia)} paia ${x.e ? "arrivate" : "inscatolate"} il ${fd(g)}` : ""}.`);
    if (ok) {
      setFa(null);
      if (!fa.id && vista === "movimenti") setForm({ ...form, a: id });
      if (!fa.id && vista === "giorno") { setQ(""); setCli(""); if (!+paia) setZeri(true); }
    }
    return undefined;
  };

  if (errLett) return <div role="alert" style={{ padding: 20, color: RED, fontFamily: FONT, fontWeight: 700 }}>{errLett}</div>;
  if (!data) return <div style={{ padding: 20, color: T3, fontFamily: FONT }}>Caricamento…</div>;

  const cambiaG = (n) => { if (n) { setG(n); setConta({}); setCorr(null); setMsg(null); } };
  const bottoneNuovo = <Bt tono={vista === "articoli" ? "pieno" : "vuoto"} onClick={() => { setFa({ c: cli, m: "", r: "", k: "", d: "", e: "", n: "" }); setMsg(null); }}>+ Nuovo articolo</Bt>;
  const moduloArt = fa && <div style={{ ...card, padding: 14, marginBottom: 12 }}>
          <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 12 }}>{fa.id ? "Modifica articolo" : "Nuovo articolo"}</div>
          <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(150px, 1fr))`, gap: 10 }}>
            {[["c", "Cliente"], ["m", "Modello"], ["r", "Referenza"], ["k", "Codice colore"], ["d", "Descrizione"], ["e", "Calzaturificio esterno"]].map(([k, l]) => <label key={k} style={lab}>{l}<input list={k === "c" ? "mag-clienti" : k === "e" ? "mag-esterni" : undefined} value={fa[k] || ""} onChange={(e) => setFa({ ...fa, [k]: e.target.value })} style={{ ...inp, marginTop: 5 }} /></label>)}
            {!fa.id && vista !== "movimenti" && <label style={lab}>Paia {(fa.e || "").trim() ? "arrivate" : "inscatolate"} il {fd(g)}<input inputMode="numeric" placeholder="Facoltativo" value={fa.n || ""} onChange={(e) => setFa({ ...fa, n: e.target.value })} style={{ ...inp, marginTop: 5 }} /></label>}
            <datalist id="mag-esterni">{nomiEst.map((c) => <option key={c} value={c} />)}</datalist>
            <datalist id="mag-clienti">{nomiCli.map((c) => <option key={c} value={c} />)}</datalist>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}><Bt disabled={busy} onClick={salvaArt}>Salva articolo</Bt><Bt tono="vuoto" onClick={() => setFa(null)}>Annulla</Bt></div>
        </div>;
  // Etichetta rossa: toccandola si legge il dubbio e lo si conferma
  const verifica = (a) => a.ver && <button disabled={busy} title={a.ver} onClick={() => { if (window.confirm(`${nome(a)}\n\n${a.ver}\n\nÈ tutto giusto? Con OK tolgo «DA VERIFICARE». Se non è giusto, premi Annulla e correggi l'articolo nella sezione Articoli.`)) scrivi({ [`art/${a.id}/ver`]: null }, `Articolo verificato: ${nome(a)}.`); }} style={{ background: "#D00000", color: "#fff", border: "none", borderRadius: 6, padding: "2px 7px", fontSize: 11, fontWeight: 800, fontFamily: FONT, cursor: "pointer", whiteSpace: "nowrap" }}>DA VERIFICARE</button>;
  const nomeGr = (x) => <button onClick={() => setAperti({ ...aperti, [x.id]: !aperti[x.id] })} aria-expanded={x.ap} style={{ background: "none", border: "none", padding: "3px 0", minHeight: wide ? 24 : 32, font: "inherit", fontWeight: 800, color: TXT, cursor: "pointer", textAlign: "left" }}>{x.ap ? "▾" : "▸"} Esterno {x.e} <span style={{ fontWeight: 500, color: T2 }}>({x.n} {x.n === 1 ? "modello" : "modelli"})</span></button>;
  const casella = (id, val, l) => <input inputMode="numeric" aria-label={`Paia contate ${l}`} value={conta[id] ?? (val ?? "")} onChange={(e) => setConta({ ...conta, [id]: e.target.value })} onBlur={() => salvaConta(id)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} style={{ ...inp, width: wide ? 110 : 84, padding: wide ? "2px 6px" : "6px", borderRadius: 8, textAlign: "right", fontFamily: MONO }} />;
  const cellaNome = (x) => <div style={{ fontWeight: 600, color: x.a.ver ? "#D00000" : TXT }}>{nomeCorto(x.a)} {verifica(x.a)}</div>;
  const basso = { padding: "2px 10px", minHeight: wide ? 26 : 34, fontSize: 13, borderRadius: 8 };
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
        <div style={{ display: "flex", gap: 6 }}>
          <Bt tono="vuoto" disabled={!hist.u.length || busy} title={hist.u.length ? `Ctrl+Z. Annulla: ${hist.u[hist.u.length - 1].t}` : "Niente da annullare"} onClick={() => tornaIndietro(true)}>↶ Annulla{hist.u.length ? ` (${hist.u.length})` : ""}</Bt>
          <Bt tono="vuoto" disabled={!hist.r.length || busy} title={hist.r.length ? `Ctrl+Y. Ripeti: ${hist.r[hist.r.length - 1].t}` : "Niente da ripetere"} onClick={() => tornaIndietro(false)}>↷ Ripeti{hist.r.length ? ` (${hist.r.length})` : ""}</Bt>
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <Bt tono="vuoto" aria-label="Giorno prima" onClick={() => cambiaG(sposta(g, -1))}>‹</Bt>
          <input type="date" value={g} onChange={(e) => cambiaG(e.target.value)} aria-label="Data" style={{ ...inp, width: 160, padding: "9px 10px" }} />
          <Bt tono="vuoto" aria-label="Giorno dopo" onClick={() => cambiaG(sposta(g, 1))}>›</Bt>
          <Bt tono="vuoto" disabled={g === oggi()} onClick={() => cambiaG(oggi())}>Oggi</Bt>
        </div>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
        {[["giorno", "Situazione"], ["movimenti", "Movimenti"], ["conteggio", "Conteggio"], ["storico", "Storico"], ["articoli", "Articoli"], ["piano", "Porta nel PIANO"]].map(([id, l]) => (
          <Bt key={id} tono={vista === id ? "pieno" : "vuoto"} aria-pressed={vista === id} style={{ flex: wide ? "0 0 auto" : "1 1 30%", padding: wide ? "10px 14px" : "10px 6px" }} onClick={() => { setVista(id); setMsg(null); setFa(null); }}>{l}</Bt>
        ))}
      </div>
      {msg && <div role="status" style={{ marginBottom: 12, padding: "10px 12px", borderRadius: 10, fontSize: 14, fontWeight: 600, background: msg.ok ? "#DCFCE7" : "#FEE2E2", color: msg.ok ? GRN : RED }}>{msg.t}</div>}
      {primo && g < primo && <div style={{ marginBottom: 12, padding: "10px 12px", borderRadius: 10, fontSize: 14, background: "#FFF6D6", color: "#854D0E" }}>Il magazzino nell'app parte dal {fd(primo)}: prima di quella data non ci sono dati.</div>}

      {vista === "giorno" && <>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {numero("Inizio giorno", tot.ini)}{numero("Inscatolate", tot.in)}{numero("Arrivi da esterni", tot.ar)}{numero("Spedite", tot.sp)}{tot.ret !== 0 && numero("Saldi / rettifiche", tot.ret)}{numero("Fine giorno", tot.fine, M)}
        </div>
        {filtri}
        {fa ? moduloArt : <div style={{ marginBottom: 10 }}>{bottoneNuovo}</div>}
        <div style={{ fontSize: 13, color: T2, marginBottom: 8 }}>Per correggere una giacenza tocca il numero nella colonna Fine e scrivi quello giusto.</div>
        <div style={{ display: "flex", flexDirection: wide ? "row" : "column", gap: 16, alignItems: wide ? "flex-start" : "stretch" }}>
          <div style={{ ...card, flex: 3, minWidth: 0, overflow: "auto", maxHeight: wide ? "68vh" : "none" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={{ ...th, textAlign: "left" }}>Articolo</th><th style={th}>Inizio</th><th style={th}>Inscat.</th>{wide && <th style={th}>Arrivi est.</th>}<th style={th}>Spedite</th>{wide && <th style={th}>Saldi / rett.</th>}<th style={th}>Fine</th></tr></thead>
              <tbody>
                {righe.length === 0 && <tr><td colSpan={7} style={{ ...tdl, color: T3, padding: 14 }}>Nessun articolo da mostrare.</td></tr>}
                {lista.map((x) => { const { a, v } = x; return x.tipo !== "art" ? (() => { const t = x.t, st = x.tipo === "cli" ? tdc : { ...td, fontWeight: 800 }; return (
                  <tr key={x.id}><td style={{ ...st, textAlign: "left", fontFamily: FONT, paddingLeft: x.tipo === "cli" ? 6 : 14 }}>{x.tipo === "cli" ? x.c : nomeGr(x)}{!wide && t.ar > 0 && <div style={{ fontSize: 11, fontWeight: 600, color: GRN }}>+{nf(t.ar)} arrivate</div>}</td><td style={st}>{nf(t.ini)}</td><td style={st}>{t.in ? nf(t.in) : "–"}</td>{wide && <td style={st}>{t.ar ? nf(t.ar) : "–"}</td>}<td style={st}>{t.sp ? nf(t.sp) : "–"}</td>{wide && <td style={st}>{t.ret ? nf(t.ret) : "–"}</td>}<td style={{ ...st, paddingRight: 13 }}>{nf(t.fine)}</td></tr>); })() : (
                  <tr key={x.id}>
                    <td style={{ ...tdl, paddingLeft: x.sub ? 32 : 14 }}>{cellaNome(x)}{!wide && v.ar > 0 && <div style={{ fontSize: 11, color: GRN }}>+{nf(v.ar)} arrivate</div>}
                      {corr?.id === a.id && <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", margin: "6px 0" }}>
                        <input autoFocus inputMode="numeric" aria-label={`Giacenza giusta ${nome(a)}`} value={corr.n} onFocus={(e) => e.target.select()} onChange={(e) => setCorr({ id: a.id, n: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") salvaCorr(a, v); if (e.key === "Escape") setCorr(null); }} style={{ ...inp, width: 84, padding: "8px 6px", textAlign: "right", fontFamily: MONO }} />
                        <Bt disabled={busy} onClick={() => salvaCorr(a, v)}>Salva</Bt><Bt tono="vuoto" onClick={() => setCorr(null)}>Annulla</Bt>
                      </div>}</td>
                    <td style={td}>{nf(v.ini)}</td><td style={{ ...td, color: v.in ? GRN : T3 }}>{v.in ? nf(v.in) : "–"}</td>{wide && <td style={{ ...td, color: v.ar ? GRN : T3 }}>{v.ar ? nf(v.ar) : "–"}</td>}<td style={{ ...td, color: v.sp ? RED : T3 }}>{v.sp ? nf(v.sp) : "–"}</td>
                    {wide && <td style={{ ...td, color: v.ret ? TXT : T3 }}>{v.ret ? nf(v.ret) : "–"}</td>}
                    <td style={td}><button onClick={() => { setCorr({ id: a.id, n: String(v.fine) }); setMsg(null); }} aria-label={`Correggi giacenza ${nome(a)}`} title="Correggi la giacenza" style={{ minWidth: 44, minHeight: wide ? 24 : 32, padding: "1px 6px", border: `1px solid ${BRD2}`, borderRadius: 8, background: S0, fontFamily: MONO, fontSize: 13, fontWeight: 800, color: v.fine < 0 ? RED : TXT, cursor: "pointer" }}>{nf(v.fine)}</button></td>
                  </tr>
                ); })}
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
            <Bt style={{ width: "100%", marginTop: 10 }} disabled={!righe.length} onClick={() => stampa({ g, righe, cont: contG, filtro: [cli, q.trim()].filter(Boolean).join(", ") })}>Stampa per verifica</Bt>
            <Bt tono="vuoto" style={{ width: "100%", marginTop: 8 }} disabled={!righe.length} onClick={() => esporta({ g, righe, tot, clienti }).catch(() => setMsg({ t: "Esportazione non riuscita. Riprova." }))}>Esporta in Excel</Bt>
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
            {!form.a && <div style={{ marginTop: 8 }}>{fa ? moduloArt : bottoneNuovo}</div>}
            {form.a && calc[form.a] && <div style={{ fontSize: 13, color: T2, marginTop: 6 }}>Giacenza al {fd(g)}: <b>{nf(calc[form.a].fine)}</b> paia</div>}
            <label style={{ ...lab, marginTop: 12 }}>Paia<input value={form.n} onChange={(e) => setForm({ ...form, n: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") salvaMov(); }} inputMode="numeric" placeholder="0" style={{ ...inp, marginTop: 5, fontFamily: MONO, fontWeight: 700 }} /></label>
            <label style={{ ...lab, marginTop: 12 }}>Nota (facoltativa)<input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder={form.t === "AE" ? "Numero DDT e data" : "Es. numero DDT"} style={{ ...inp, marginTop: 5 }} /></label>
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
        <div style={{ fontSize: 13, color: T2 }}>Scrivi le paia contate a fine giornata del {fd(g)}. Se non tornano, «Rettifica» allinea la giacenza al conteggio. Per un esterno basta il totale: se non torna, apri la riga e conta i modelli.</div>
        {filtri}
        <Bt style={{ marginBottom: 12 }} disabled={!righe.length} onClick={() => stampa({ g, righe, cont: contG, filtro: [cli, q.trim()].filter(Boolean).join(", ") })}>Stampa per verifica</Bt>
        <div style={{ ...card, overflow: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={{ ...th, textAlign: "left" }}>Articolo</th><th style={th}>Giacenza</th><th style={th}>Contate</th><th style={th}>Diff.</th></tr></thead>
            <tbody>{lista.map((x) => { const { a, v } = x;
              if (x.tipo === "cli") return <tr key={x.id}><td style={{ ...tdc, textAlign: "left", fontFamily: FONT }}>{x.c}</td><td style={tdc}>{nf(x.t.fine)}</td><td style={tdc}></td><td style={tdc}></td></tr>;
              if (x.tipo === "gr") { const dg = x.cont === null ? null : x.cont - x.t.fine; return <tr key={x.id}><td style={{ ...tdl, paddingLeft: 14 }}>{nomeGr(x)}</td><td style={{ ...td, fontWeight: 800 }}>{nf(x.t.fine)}</td><td style={td}>{q.trim() ? "" : casella(x.id, x.cont, `Esterno ${x.e}`)}</td><td style={{ ...td, fontWeight: 800, color: dg ? RED : GRN }}>{dg === null || q.trim() ? "" : dg === 0 ? "OK" : `${dg > 0 ? "+" : ""}${dg}`}</td></tr>; }
              const diff = v.cont === null ? null : v.cont - v.fine; return (
              <tr key={x.id}>
                <td style={{ ...tdl, paddingLeft: x.sub ? 32 : 14 }}>{cellaNome(x)}</td>
                <td style={td}>{nf(v.fine)}</td>
                <td style={td}>{casella(a.id, v.cont, nome(a))}</td>
                <td style={{ ...td, fontWeight: 800, color: diff ? RED : GRN }}>{diff === null ? "" : diff === 0 ? "OK" : <>{diff > 0 ? "+" : ""}{diff} <Bt tono="vuoto" disabled={busy} style={{ padding: "1px 8px", minHeight: wide ? 24 : 32, fontSize: 12, borderRadius: 8 }} onClick={() => rettifica(a, v)}>Rettifica</Bt></>}</td>
              </tr>); })}</tbody>
          </table>
        </div>
      </>}

      {vista === "storico" && <>
        <select value={meseOk || ""} onChange={(e) => setMese(e.target.value)} aria-label="Mese" style={{ ...inp, maxWidth: 260, marginBottom: 12 }}>
          {mesi.map((m) => <option key={m} value={m}>{new Date(m + "-15T12:00:00").toLocaleDateString("it-IT", { month: "long", year: "numeric" })}</option>)}
        </select>
        <div style={card}>
          {giorni.length === 0 && <div style={{ padding: 14, fontSize: 13, color: T3 }}>Ancora nessuna giornata.</div>}
          {giorni.map((x, i) => { const [t, c] = esito(x); return (
            <div key={x.d} style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", padding: "10px 14px", borderTop: i ? `1px solid ${BRD}` : "none" }}>
              <div style={{ flex: "1 1 170px" }}>
                <div style={{ fontSize: 14, fontWeight: 700 }}>{new Date(x.d + "T12:00:00").toLocaleDateString("it-IT", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" })}</div>
                <div style={{ fontSize: 12, fontWeight: 600, color: c }}>{t}</div>
              </div>
              <div style={{ flex: "2 1 220px", fontSize: 13, color: T2 }}>
                Inscatolate <b>{nf(x.t.in)}</b>{x.t.ar > 0 && <>, arrivi da esterni <b>{nf(x.t.ar)}</b></>}, spedite <b>{nf(x.t.sp)}</b>{x.t.ret !== 0 && <>, saldi / rettifiche <b>{nf(x.t.ret)}</b></>}
              </div>
              <div style={{ fontFamily: MONO, fontSize: 18, fontWeight: 800, minWidth: 80, textAlign: "right" }}>{nf(x.t.fine)}</div>
              <Bt tono="vuoto" onClick={() => { cambiaG(x.d); setCli(""); setQ(""); setVista("giorno"); }}>Apri</Bt>
              <Bt tono="vuoto" onClick={() => stampa({ g: x.d, righe: x.rr, cont: data?.cont?.[x.d] })}>Stampa</Bt>
            </div>); })}
        </div>
      </>}

      {vista === "piano" && <MagPianoVista g={g} fd={fd} articoli={articoli} calc={calc} pia={pia} ultimo={data.pianoUltimo} utente={utente} scriviArt={scrivi} provaScrivi={provaScrivi} busy={busy}
        nome={nome} nomeCorto={nomeCorto} verifica={verifica} stili={{ th, td, tdl, tdc, card, inp, wide }} Bt={Bt} />}

      {vista === "articoli" && <>
        {!fa && bottoneNuovo}
        {moduloArt}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cerca articolo" aria-label="Cerca articolo" style={{ ...inp, margin: "12px 0" }} />
        <div style={card}>{articoli.filter((a) => trova(a, q)).map((a, i, l) => (
          <div key={a.id} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", padding: "3px 14px", borderTop: i === 0 ? "none" : a.c !== l[i - 1].c ? ROSSO : GRIGIO, background: a.on === false ? S1 : "transparent" }}>
            <div style={{ flex: "1 1 120px", minWidth: 0, fontSize: 13, fontWeight: 600, color: a.on === false ? T3 : TXT }}>{nome(a)}{a.e && <span style={{ color: T3 }}> (esterno {a.e})</span>}{a.on === false && " (disattivato)"} {verifica(a)}</div>
            <Bt tono="vuoto" style={basso} onClick={() => { setFa({ c: "", m: "", r: "", k: "", d: "", ...a }); setMsg(null); window.scrollTo?.(0, 0); }}>Modifica</Bt>
            <Bt tono="vuoto" style={basso} disabled={busy} onClick={() => scrivi({ [`art/${a.id}/on`]: a.on === false }, `${a.on === false ? "Articolo riattivato" : "Articolo disattivato"}: ${nome(a)}.`)}>{a.on === false ? "Riattiva" : "Disattiva"}</Bt>
          </div>))}</div>
      </>}
    </div>
  );
}
