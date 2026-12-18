import { useState, useMemo, useEffect, useLayoutEffect, useRef, useCallback, cloneElement } from "react";
import { db, ref, set, update } from "./firebase.js";

/* ═══ Foglio SBLOCCHI: componenti, conformità, taglio e giunteria ═══
   Database:
     sblocchi/{id}      = una riga (modello) — vedi campi sotto
     sblocchiFoto/{id}  = foto in miniatura (data URL), separata per non appesantire la tabella
   Campi riga: o (ordine), cliente, stag, calz, modello, forma, paia, stato, pc, pm, ps (prove),
     sblocco, conf, taglio, note, orig, h (altezza riga), sb (true = totalmente sbloccato → Storico), sbAt (data),
     c/{COMPONENTE} = { k: codice, f: fornitore, s: sblocco }                                                  */

const COMP = ["FORMA", "SPERONE", "SOTTOPIEDE", "SCASSO", "FUSSBETT", "TACCO", "SUOLA"];
const PAGE = 80;

const norm = (v) => {
  v = String(v || "").trim().toUpperCase();
  if (!v) return "";
  if (["—", "-", "/", "NON SERVE", "NONSERVE", "⮾"].includes(v)) return "NS";
  if (v.startsWith("OK") || v === "GO" || /^\d/.test(v)) return "OK";
  if (v.startsWith("ESISTE") || v.includes("CARRY")) return "EX";
  if (v.includes("STAND") || v.includes("ATTEND") || v.includes("TBC") || v === "TBD") return "ATT";
  if (v.includes("DA FARE") || v.includes("DA RIVEDERE") || v === "NO" || v.startsWith("KO")) return "DA";
  return "ATT";
};

const getV = (r, k) => {
  if (k.startsWith("c.")) { const [, c, f] = k.split("."); return ((r.c || {})[c] || {})[f] ?? ""; }
  return r[k] ?? "";
};

function calc(r) {
  let tot = 0, ok = 0;
  COMP.forEach((k) => {
    const n = norm(getV(r, `c.${k}.s`));
    if (n && n !== "NS") { tot++; if (n === "OK" || n === "EX") ok++; }
  });
  const p = tot ? ok / tot : null;
  return { p, av: p === null ? "" : p === 1 ? "COMPLETO" : p === 0 ? "DA INIZIARE" : "IN CORSO" };
}
const avCls = (av) => (av === "COMPLETO" ? "OK" : av === "IN CORSO" ? "ATT" : av ? "DA" : "");

/* colonne: key, titolo, tipo (t testo, s stato, k calcolata, r origine, p foto, x selezione), larghezza, gruppo, ruotata, classi */
const COLS = (() => {
  const c = [
    ["sel", "", "x", 38, 0, 0, "f0"], ["cliente", "CLIENTE", "t", 100, 0, 0, "f1"], ["modello", "MODELLO", "t", 170, 0, 0, "f2"],
    ["stag", "STAG.", "t", 34, 0, 1, "n"], ["calz", "CALZ.", "t", 34, 0, 1, "n"], ["foto", "FOTO", "p", 84, 0, 0, ""],
    ["forma", "FORMA", "t", 110, 0, 0, ""], ["paia", "PAIA", "t", 56, 0, 0, ""], ["stato", "STATO GENERALE", "t", 200, 0, 0, ""],
    ["pc", "PROVA CALZATA", "s", 130, 1, 0, ""], ["pm", "PROVA MODELLO", "s", 130, 1, 0, ""], ["ps", "PROVA STRUTTURA", "s", 170, 1, 0, ""],
    ["sblocco", "SBLOCCO", "s", 34, 1, 1, "n"],
  ];
  COMP.forEach((k, i) => {
    const g = 2 + (i % 2);
    const oriz = k === "FORMA" || k === "SOTTOPIEDE" || k === "TACCO" || k === "SUOLA"; // queste colonne sono in orizzontale
    const ab = k === "SOTTOPIEDE" ? "SOTTOP." : k;
    c.push([`c.${k}.k`, k === "FORMA" ? "FORMA (COD.)" : k, "t", oriz ? (k === "FORMA" ? 110 : 96) : 50, g, oriz ? 0 : 1, oriz ? "" : "n"]);
    c.push([`c.${k}.f`, `FORN. ${ab}`, "t", 38, g, 1, "n fv"]);
    c.push([`c.${k}.s`, `SBL. ${ab}`, "s", 34, g, 1, "n"]);
  });
  c.push(["conf", "CONFORMITÀ", "s", 96, 4, 0, ""], ["taglio", "TAGLIO E TG.GIU.", "s", 96, 4, 0, ""],
    ["pct", "% SBLOCCHI", "k", 58, 5, 1, "n"], ["av", "AVANZAMENTO", "k", 64, 5, 1, "n"],
    ["note", "NOTE", "t", 300, 5, 0, ""], ["orig", "ORIGINE", "r", 90, 5, 0, ""]);
  return c;
})();
const OPT = [["OK", "OK", "#1f8f6b"], ["ESISTE", "ESISTE", "#3f6fd1"], ["DA FARE", "DA FARE", "#d9482b"], ["IN ATTESA", "IN ATTESA", "#f2b134"], ["—", "NON SERVE", "#b3bbcb"], ["", "svuota", "#e2e6ee"]];

const OPTD = [["—", "—  (non serve)", "#b3bbcb"], ["", "svuota", "#e2e6ee"]];
const lsGet = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignora */ } };
const fmtDate = (ts) => { if (!ts) return ""; const d = new Date(ts); return `${d.getDate()}/${d.getMonth() + 1}`; };
/* fornitore ricavato dal codice: vale solo se quel codice, per quel componente, è sempre stato usato con lo stesso fornitore */
const codeKey = (v) => String(v || "").trim().toUpperCase();
const codeValido = (v) => { const c = codeKey(v); return !!c && norm(c) !== "NS" && !/^(DA FARE|DA RIVEDERE|ESISTE|IN ATTESA|ATTESA|STAND|TBC|TBD|OK|NO|KO)\b/.test(c); };
const dbSet = (path, v) => set(ref(db, path), v === undefined || v === "" ? null : v);

/* cella di testo modificabile: salva quando si esce dalla cella */
function Ce({ value, onCommit, editable, status, dash, onMenu, onMenuClose }) {
  const el = useRef(null);
  useLayoutEffect(() => {
    const e = el.current;
    if (e && document.activeElement !== e && e.textContent !== String(value)) e.textContent = String(value);
  }, [value]);
  return (
    <div
      ref={el}
      className="ce"
      contentEditable={editable ? "plaintext-only" : false}
      suppressContentEditableWarning
      data-s={status ? 1 : undefined}
      onFocus={(status || dash) && editable ? () => onMenu(el.current, dash ? "d" : "s") : undefined}
      onBlur={(e) => { if ((status || dash) && onMenuClose) onMenuClose(); const v = e.currentTarget.textContent; if (v !== String(value)) onCommit(v); }}
    />
  );
}

function resizeImage(file, max = 160) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onerror = rej;
    fr.onload = () => {
      const img = new Image();
      img.onerror = rej;
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL("image/jpeg", 0.72));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

export default function SbloccoTab({ sbl, foto }) {
  const [mode, setMode] = useState(false); // false = Attivi, true = Storico
  const [q, setQ] = useState("");
  const [fc, setFc] = useState("");
  const [fs, setFs] = useState("");
  const [fz, setFz] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [sel, setSel] = useState(() => new Set());
  const [rh, setRh] = useState(() => lsGet("sblRh", 72));
  const [zoom, setZoom] = useState(() => lsGet("sblZoom", 100));
  const [manual, setManual] = useState(() => lsGet("sblW", {}));
  const [auto, setAuto] = useState({});
  const [menu, setMenu] = useState(null); // { el, x, y }
  const [toast, setToast] = useState(null);
  const [modal, setModal] = useState(null);
  const [newId, setNewId] = useState("");
  const [fmenu, setFmenu] = useState(null); // { id, x, y }
  const [fix, setFix] = useState(null);
  const [busy, setBusy] = useState("");
  const wrapRef = useRef(null);
  const topRef = useRef(null);
  const syncing = useRef(false);
  const [vw, setVw] = useState(() => window.innerWidth);
  useEffect(() => { const f = () => setVw(window.innerWidth); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  const tableRef = useRef(null);
  const drag = useRef(null);
  const phRow = useRef(null);
  const fileRef = useRef(null);
  useEffect(() => { import("./sbloccoFix.json").then((m) => setFix(m.default)).catch(() => {}); }, []);

  const canEdit = true; // modificano tutti quelli che hanno accesso all'app

  const all = useMemo(() => Object.entries(sbl || {}).filter(([, r]) => r && typeof r === "object").map(([id, r]) => ({ ...r, id })).sort((a, b) => (a.o || 0) - (b.o || 0)), [sbl]);
  const base = useMemo(() => all.filter((r) => !!r.sb === mode), [all, mode]);
  const clients = useMemo(() => { const m = {}; base.forEach((r) => { const c = r.cliente || "—"; m[c] = (m[c] || 0) + 1; }); return m; }, [base]);
  const stags = useMemo(() => [...new Set(all.map((r) => r.stag).filter(Boolean))].sort(), [all]);
  const calzs = useMemo(() => [...new Set(all.map((r) => r.calz).filter(Boolean))].sort(), [all]);
  const list = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return base.filter((r) => (!fc || (r.cliente || "—") === fc) && (!fs || r.stag === fs) && (!fz || r.calz === fz) && (!ql || `${r.cliente} ${r.modello} ${r.note} ${r.stato}`.toLowerCase().includes(ql)))
      /* raggruppa per cliente (A→Z, senza cliente in fondo); dentro il cliente resta l'ordine del foglio */
      .sort((a, b) => { const ca = (a.cliente || "").trim().toUpperCase(), cb = (b.cliente || "").trim().toUpperCase(); if (ca !== cb) { if (!ca) return 1; if (!cb) return -1; return ca.localeCompare(cb, "it"); } return (a.o || 0) - (b.o || 0); });
  }, [base, q, fc, fs, fz]);
  const shown = list.slice(0, limit);
  /* codice → fornitore (unico) per ogni componente, imparato da tutte le righe */
  const supMap = useMemo(() => {
    const m = {};
    all.forEach((r) => COMP.forEach((k) => {
      const c = (r.c || {})[k] || {}; const f = String(c.f || "").trim();
      if (!codeValido(c.k) || !f || norm(f) === "NS") return;
      const key = k + "|" + codeKey(c.k); (m[key] = m[key] || new Set()).add(f);
    }));
    return m;
  }, [all]);
  const supFor = (k, code) => { if (!codeValido(code)) return ""; const st = supMap[k + "|" + codeKey(code)]; return st && st.size === 1 ? [...st][0] : ""; };
  const fillable = useMemo(() => {
    const out = [];
    list.forEach((r) => COMP.forEach((k) => {
      const c = (r.c || {})[k] || {};
      if (String(c.f || "").trim()) return;
      const f = supFor(k, c.k); if (f) out.push([r.id, k, f]);
    }));
    return out;
  }, [list, supMap]);
  const paiaTot = list.reduce((a, r) => a + (+r.paia || 0), 0);

  useEffect(() => { if (fc && !clients[fc]) setFc(""); }, [clients, fc]);
  useEffect(() => { setSel(new Set()); setLimit(PAGE); setFc(""); }, [mode]);
  useEffect(() => { lsSet("sblRh", rh); }, [rh]);
  useEffect(() => { lsSet("sblZoom", zoom); }, [zoom]);
  const zRef = useRef(1); zRef.current = zoom / 100;

  const W = COLS.map((c, i) => manual[c[0]] ?? auto[c[0]] ?? c[3]);
  const o1 = W[0], o2 = W[0] + W[1];
  const NF = vw >= 1000 ? 9 : 3; // colonne bloccate: fino a STATO GENERALE (su telefono solo cliente e modello)
  const lefts = []; W.reduce((a, w, i) => { lefts[i] = a; return a + w; }, 0);
  const totalW = W.reduce((a, b) => a + b, 0);

  /* adatta la larghezza delle colonne verticali al loro testo */
  useLayoutEffect(() => {
    const t = tableRef.current; if (!t) return;
    const next = {};
    COLS.forEach((c, i) => {
      if (!c[5] || c[2] === "k") return;
      let m = 0;
      t.querySelectorAll(`tbody tr td:nth-child(${i + 1}) .ce`).forEach((e) => { m = Math.max(m, e.offsetWidth); });
      const hv = t.querySelector(`thead th[data-ci="${i}"] .v`);
      next[c[0]] = Math.max(30, Math.ceil(Math.max(m + 10, (hv ? hv.offsetWidth : 0) + 10)));
    });
    setAuto((prev) => (COLS.some((c) => next[c[0]] !== undefined && next[c[0]] !== prev[c[0]]) ? { ...prev, ...next } : prev));
  }, [shown, sbl]);

  const flash = (msg, undo) => { setToast({ msg, undo }); clearTimeout(flash.t); flash.t = setTimeout(() => setToast(null), 6000); };

  const commit = (id, key, v) => {
    if (!canEdit) return;
    const mk = /^c\.([A-Z]+)\.k$/.exec(key);
    if (mk && String(v).trim() && !String(((((sbl[id] || {}).c || {})[mk[1]] || {}).f) || "").trim()) {
      const f = supFor(mk[1], v);
      if (f) { dbSet(`sblocchi/${id}/c/${mk[1]}/f`, f); flash(`Fornitore ${mk[1].toLowerCase()} compilato: ${f}`, () => dbSet(`sblocchi/${id}/c/${mk[1]}/f`, null)); }
    }
    dbSet(`sblocchi/${id}/${key.startsWith("c.") ? key.replace(/\./g, "/") : key}`, key === "paia" ? (v === "" ? "" : (Number.isFinite(+v) ? +v : v)) : v);
  };

  /* compila in una volta i fornitori mancanti dove il codice c'è già */
  const fillSuppliers = () => {
    if (!fillable.length || !canEdit) return;
    if (!window.confirm(`Compilare ${fillable.length} fornitori mancanti (${new Set(fillable.map((x) => x[0])).size} articoli) usando il fornitore già associato a quello stesso codice?\n\nPuoi annullare subito dopo.`)) return;
    const up = {}; fillable.forEach(([id, k, f]) => { up[`sblocchi/${id}/c/${k}/f`] = f; });
    update(ref(db), up);
    flash(`${fillable.length} fornitori compilati`, () => { const u = {}; fillable.forEach(([id, k]) => { u[`sblocchi/${id}/c/${k}/f`] = null; }); update(ref(db), u); });
  };

  /* menu a tendina per le celle di stato */
  const openMenu = useCallback((el, kind) => {
    const r = el.getBoundingClientRect();
    const h = (kind === "d" ? 2 : 6) * 38 + 16;
    setMenu({ el, kind, x: Math.min(Math.max(8, r.left + r.width / 2 - 80), window.innerWidth - 168), y: r.bottom + h + 8 > window.innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4 });
  }, []);
  useEffect(() => {
    const off = () => setMenu(null);
    const w = wrapRef.current;
    if (w) w.addEventListener("scroll", off);
    return () => { if (w) w.removeEventListener("scroll", off); };
  }, []);
  const pickMenu = (v) => {
    const el = menu && menu.el; if (!el) return;
    el.textContent = v; el.blur(); setMenu(null); // uscendo dalla cella il valore viene salvato
  };

  /* ridimensiona colonne e righe */
  useEffect(() => {
    const mv = (e) => {
      const d = drag.current; if (!d) return;
      const p = e.touches ? e.touches[0] : e;
      if (d.kind === "col") {
        const w = Math.max(24, Math.round(d.w0 + (p.clientX - d.x) / zRef.current));
        setManual((m) => ({ ...m, [d.key]: w }));
      } else {
        const h = Math.max(36, Math.round(d.h0 + (p.clientY - d.y) / zRef.current - 2));
        d.tr.style.setProperty("--rh", h + "px"); d.h = h;
      }
      if (e.cancelable && e.touches) e.preventDefault();
    };
    const up = () => {
      const d = drag.current; if (!d) return;
      if (d.kind === "col") setManual((m) => { lsSet("sblW", m); return m; });
      else if (d.h && canEdit) dbSet(`sblocchi/${d.id}/h`, d.h);
      d.el.classList.remove("dr"); drag.current = null;
    };
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
    window.addEventListener("touchmove", mv, { passive: false }); window.addEventListener("touchend", up);
    return () => { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); window.removeEventListener("touchmove", mv); window.removeEventListener("touchend", up); };
  }, [canEdit]);
  const startCol = (e, i) => { e.preventDefault(); const p = e.touches ? e.touches[0] : e; drag.current = { kind: "col", key: COLS[i][0], x: p.clientX, w0: W[i], el: e.currentTarget }; e.currentTarget.classList.add("dr"); };
  const startRow = (e, id) => { e.preventDefault(); const tr = e.currentTarget.closest("tr"), p = e.touches ? e.touches[0] : e; drag.current = { kind: "row", tr, id, y: p.clientY, h0: tr.getBoundingClientRect().height / zRef.current, el: e.currentTarget }; e.currentTarget.classList.add("dr"); };

  /* selezione, sblocco → storico */
  const toggleSel = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleAll = (on) => setSel(on ? new Set(shown.map((r) => r.id)) : new Set());
  const moveSel = (toStorico) => {
    const ids = [...sel]; if (!ids.length || !canEdit) return;
    const prev = ids.map((id) => [id, (sbl[id] || {}).sb || null, (sbl[id] || {}).sbAt || null]);
    const up = {}; const now = Date.now();
    ids.forEach((id) => { up[`sblocchi/${id}/sb`] = toStorico ? true : null; up[`sblocchi/${id}/sbAt`] = toStorico ? now : null; });
    update(ref(db), up);
    setSel(new Set());
    flash(`${ids.length} ${ids.length === 1 ? "articolo spostato" : "articoli spostati"} ${toStorico ? "nello Storico" : "in Produzione"}`, () => {
      const u = {}; prev.forEach(([id, s, a]) => { u[`sblocchi/${id}/sb`] = s; u[`sblocchi/${id}/sbAt`] = a; }); update(ref(db), u);
    });
  };

  /* foto */
  const saveFotoBlob = async (id, blob) => {
    try { await dbSet(`sblocchiFoto/${id}`, await resizeImage(blob)); flash("Foto aggiornata"); } catch (err) { window.alert("Foto non caricata: " + (err && err.message ? err.message : "immagine non valida")); }
  };
  const openFotoMenu = (e, id) => {
    if (!canEdit) return;
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.focus();
    setFmenu({ id, x: Math.min(Math.max(8, r.left), window.innerWidth - 220), y: r.bottom + 190 > window.innerHeight ? Math.max(8, r.top - 190) : r.bottom + 4 });
  };
  const fotoFromFile = () => { if (!fmenu) return; phRow.current = fmenu.id; setFmenu(null); if (fileRef.current) { fileRef.current.value = ""; fileRef.current.click(); } };
  const onFoto = async (e) => { const f = e.target.files && e.target.files[0]; if (f && phRow.current) await saveFotoBlob(phRow.current, f); };
  const fotoPasteBtn = async () => {
    const id = fmenu && fmenu.id; setFmenu(null); if (!id) return;
    try {
      const items = await navigator.clipboard.read();
      for (const it of items) { const ty = it.types.find((x) => x.startsWith("image/")); if (ty) { await saveFotoBlob(id, await it.getType(ty)); return; } }
      window.alert("Negli appunti non c'è nessuna immagine. Copia prima la foto, poi riprova.");
    } catch { window.alert("Il browser non permette di leggere gli appunti da qui: clicca sulla foto e premi Ctrl+V (o Cmd+V)."); }
  };
  const onFotoPaste = async (e, id) => {
    if (!canEdit) return;
    const it = [...(e.clipboardData ? e.clipboardData.items : [])].find((x) => x.type.startsWith("image/"));
    if (!it) return;
    e.preventDefault(); setFmenu(null); await saveFotoBlob(id, it.getAsFile());
  };
  const onFotoDrop = async (e, id) => {
    e.preventDefault(); if (!canEdit) return;
    const f = [...(e.dataTransfer ? e.dataTransfer.files : [])].find((x) => x.type.startsWith("image/"));
    if (f) await saveFotoBlob(id, f);
  };
  const fotoDelete = () => {
    const id = fmenu && fmenu.id; setFmenu(null); if (!id) return;
    const prev = (foto || {})[id]; if (!prev) return;
    dbSet(`sblocchiFoto/${id}`, null);
    flash("Foto eliminata", () => dbSet(`sblocchiFoto/${id}`, prev));
  };

  /* aggiungi articolo */
  const addArticle = async (f) => {
    const minO = all.reduce((m, r) => Math.min(m, r.o || 0), 1);
    const id = "n" + Date.now().toString(36);
    const row = { o: minO - 1, cliente: f.cliente, stag: f.stag || null, calz: f.calz || null, modello: f.modello, forma: f.forma || null, paia: f.paia === "" ? null : +f.paia, stato: f.stato || null, orig: "PRODUZIONE", ts: Date.now() };
    Object.keys(row).forEach((k) => (row[k] === null || row[k] === "") && delete row[k]);
    await set(ref(db, `sblocchi/${id}`), row);
    setMode(false); setFc(""); setModal(null); setNewId(id);
    setTimeout(() => setNewId(""), 2500);
    if (wrapRef.current) wrapRef.current.scrollTop = 0;
    flash("Articolo aggiunto in cima alla produzione");
  };

  /* correzioni ai dati importati dall'Excel (clienti scritti male, riga mancante, foto sbagliate): toccano solo ciò che è ancora com'era all'import */
  const hashStr = (s) => { let x = 5381; for (let i = 0; i < s.length; i++) x = ((x * 33) ^ s.charCodeAt(i)) >>> 0; return x; };
  const pend = useMemo(() => {
    if (!fix || !sbl || !sbl.s0000) return null;
    const cli = Object.entries(fix.cli || {}).filter(([id, [o]]) => sbl[id] && (sbl[id].cliente || "") === o).map(([id, [, n]]) => [id, n]);
    const extra = Object.entries(fix.extra || {}).filter(([id]) => !sbl[id]);
    const fo = Object.entries(fix.foto || {}).filter(([id, f]) => sbl[id] && (f.h === 0 ? !(foto || {})[id] : (foto || {})[id] && hashStr((foto || {})[id]) === f.h));
    return cli.length + extra.length + fo.length ? { cli, extra, fo } : null;
  }, [fix, sbl, foto]);
  const applyFix = async () => {
    if (!pend) return;
    const up = {};
    pend.cli.forEach(([id, n]) => { up[`sblocchi/${id}/cliente`] = n; });
    pend.extra.forEach(([id, r]) => { up[`sblocchi/${id}`] = r; if (fix.foto && fix.foto[id]) up[`sblocchiFoto/${id}`] = fix.foto[id].v; });
    pend.fo.forEach(([id, f]) => { up[`sblocchiFoto/${id}`] = f.v; });
    await update(ref(db), up);
    flash("Correzioni applicate");
  };

  /* importa lo storico dal file Excel (una volta sola) */
  const importSeed = async () => {
    if (!window.confirm("Caricare nell'app le 555 righe del file Excel «Modelleria Mosaicon» (32 attivi + storico)?")) return;
    setBusy("Carico i dati…");
    try {
      const seed = (await import("./sbloccoSeed.json")).default;
      const up = {};
      seed.rows.forEach((r, i) => { const id = "s" + String(i).padStart(4, "0"); up[`sblocchi/${id}`] = r; if (seed.foto[i]) up[`sblocchiFoto/${id}`] = seed.foto[i]; });
      await update(ref(db), up);
      setBusy("");
      flash("Dati importati");
    } catch (e) { console.error(e); setBusy(""); window.alert("Import non riuscito: " + e.message); }
  };

  const head = () => {
    return (
      <thead>
        <tr className="h">
          {COLS.map((c, i) => (
            <th key={c[0]} data-ci={i} style={i < NF ? { left: lefts[i] } : undefined} className={`g${c[4]} ${c[6].split(" ").filter((x) => x.length === 2 && x[0] === "f").join(" ")}${c[5] ? " rot" : ""}${i < NF ? " fz" + (i === NF - 1 ? " fzl" : "") : ""}`}>
              {c[2] === "x" ? (canEdit ? <input type="checkbox" checked={shown.length > 0 && shown.every((r) => sel.has(r.id))} onChange={(e) => toggleAll(e.target.checked)} aria-label="Seleziona tutti" /> : null) : c[5] ? <span className="v">{c[1]}</span> : c[1]}
              <span className="rz" onMouseDown={(e) => startCol(e, i)} onTouchStart={(e) => startCol(e, i)} />
            </th>
          ))}
        </tr>
      </thead>
    );
  };

  const cell = (r, c) => {
    const [key, , type, , , rot, cls] = c;
    if (type === "x") {
      const x = calc(r);
      return (
        <td key={key} className={`sel f0 acc-${avCls(x.av) || "NS"}`}>
          {canEdit && <input type="checkbox" checked={sel.has(r.id)} onChange={() => toggleSel(r.id)} aria-label="Seleziona riga" />}
          {canEdit && <div className="rh" onMouseDown={(e) => startRow(e, r.id)} onTouchStart={(e) => startRow(e, r.id)} title="Trascina per cambiare l'altezza della riga" />}
        </td>
      );
    }
    if (type === "k") {
      const x = calc(r);
      return <td key={key} className={`calc ${key === "av" ? avCls(x.av) : ""} n`}>{key === "pct" ? (x.p === null ? "" : Math.round(x.p * 100) + "%") : x.av}</td>;
    }
    if (type === "r") return <td key={key} className="orig">{r.orig || ""}{r.sbAt ? <><br /><b>sbloccato {fmtDate(r.sbAt)}</b></> : null}</td>;
    if (type === "p") {
      const f = (foto || {})[r.id];
      return <td key={key} className="ph" tabIndex={canEdit ? 0 : undefined} onClick={(e) => openFotoMenu(e, r.id)} onPaste={(e) => onFotoPaste(e, r.id)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => onFotoDrop(e, r.id)} title={canEdit ? "Clic: cambia / incolla / elimina · oppure trascina o incolla (Ctrl+V) un'immagine" : undefined}>{f ? <img src={f} alt="" draggable={false} /> : <span>{canEdit ? "+ foto" : ""}</span>}</td>;
    }
    const v = String(getV(r, key));
    const st = type === "s";
    return (
      <td key={key} className={`${st ? "s " + norm(v) : ""} ${rot ? "vt" : ""} ${cls}`.trim()} onClick={rot && canEdit ? (e) => { const ce = e.currentTarget.querySelector(".ce"); if (ce && e.target !== ce) ce.focus(); } : undefined}>
        <Ce value={v} editable={canEdit} status={st} dash={!st && key.startsWith("c.")} onMenu={openMenu} onMenuClose={() => setMenu(null)} onCommit={(nv) => commit(r.id, key, nv)} />
      </td>
    );
  };

  const empty = all.length === 0;

  return (
    <div className="sbl" style={{ ["--rh"]: rh + "px", ["--o1"]: o1 + "px", ["--o2"]: o2 + "px" }}>
      <style>{CSS}</style>
      <div className="panel">
        <div className="bar">
          <div className="seg">
            <button className={!mode ? "on" : ""} onClick={() => setMode(false)}>Attivi</button>
            <button className={mode ? "on" : ""} onClick={() => setMode(true)}>Storico</button>
          </div>
          <input className="srch" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} placeholder="Cerca modello, note…" />
          <button className="btn pri" onClick={() => setModal("add")}>+ Aggiungi articolo</button>
          <button className="btn" disabled={!fillable.length} onClick={fillSuppliers} title="Dove il codice c'è ma il fornitore è vuoto, usa il fornitore già associato a quel codice">Compila fornitori mancanti ({fillable.length})</button>
          <label className="hs">Altezza righe <input type="range" min="44" max="200" value={rh} onChange={(e) => setRh(+e.target.value)} /></label>
          <label className="hs">Zoom <input type="range" min="40" max="160" value={zoom} onChange={(e) => setZoom(+e.target.value)} /><span className="zv">{zoom}%</span></label>
          <select value={fs} onChange={(e) => { setFs(e.target.value); setLimit(PAGE); }}><option value="">Tutte le stagioni</option>{stags.map((s) => <option key={s}>{s}</option>)}</select>
          <select value={fz} onChange={(e) => { setFz(e.target.value); setLimit(PAGE); }}><option value="">Tutti i calzaturifici</option>{calzs.map((s) => <option key={s}>{s}</option>)}</select>
          <select value={fc} onChange={(e) => { setFc(e.target.value); setLimit(PAGE); }}><option value="">Tutti i clienti ({base.length})</option>{Object.keys(clients).sort().map((c) => <option key={c} value={c}>{c} ({clients[c]})</option>)}</select>
        </div>
      </div>

      {empty && canEdit && (
        <div className="ro imp">
          <b>Il foglio è vuoto.</b> Puoi caricare i dati del file Excel «Modelleria Mosaicon» (articoli attivi, storico e foto).{" "}
          <button className="btn pri" onClick={importSeed} disabled={!!busy}>{busy || "Importa dal file Excel"}</button>
        </div>
      )}
      {pend && (
        <div className="ro imp">
          <b>Correzioni ai dati importati dall'Excel:</b>{" "}
          {[pend.cli.length ? `${pend.cli.length} clienti scritti in modo diverso (GO, DONNA, DVN UOMO… → DVN, ecc.)` : "", pend.extra.length ? `${pend.extra.length} modello mancante` : "", pend.fo.length ? `${pend.fo.length} foto sbagliate o mancanti` : ""].filter(Boolean).join(" · ")}{" "}
          <button className="btn pri" onClick={applyFix}>Applica correzioni</button>
        </div>
      )}
      {sel.size > 0 && canEdit && (
        <div className="bulk">
          <b>{sel.size} {sel.size === 1 ? "articolo selezionato" : "articoli selezionati"}</b>
          {mode ? <button className="btn" onClick={() => moveSel(false)}>↩ Riporta in produzione</button> : <button className="btn ok" onClick={() => moveSel(true)}>✔ Segna come totalmente sbloccato → Storico</button>}
          <button className="btn" onClick={() => setSel(new Set())}>Deseleziona</button>
        </div>
      )}
      <div className="meta">
        <div><b>{list.length}</b> modelli · <b>{paiaTot.toLocaleString("it")}</b> paia</div>
        <div className="tip">Trascina il bordo di un'intestazione per allargare la colonna · clic su una cella di stato per il menu, o scrivi liberamente (anche a capo){canEdit ? " · trascina il bordo in basso della casella a sinistra per l'altezza di una riga" : ""}</div>
      </div>

      <div className="topscroll" ref={topRef} onScroll={(e) => { if (syncing.current) { syncing.current = false; return; } if (wrapRef.current && wrapRef.current.scrollLeft !== e.currentTarget.scrollLeft) { syncing.current = true; wrapRef.current.scrollLeft = e.currentTarget.scrollLeft; } }}><div style={{ width: Math.ceil(totalW * zoom / 100), height: 1 }} /></div>
      <div className="wrap" ref={wrapRef} onScroll={(e) => { const w = e.currentTarget; if (topRef.current && topRef.current.scrollLeft !== w.scrollLeft) { if (syncing.current) { syncing.current = false; } else { syncing.current = true; topRef.current.scrollLeft = w.scrollLeft; } } if (list.length > limit && w.scrollTop + w.clientHeight > w.scrollHeight - 500) setLimit((l) => l + PAGE); }}>
        <table ref={tableRef} style={{ width: totalW, zoom: zoom / 100 }}>
          <colgroup>{W.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
          {head()}
          <tbody>
            {shown.map((r, k) => (
              <tr key={r.id} data-id={r.id} className={[r.id === newId ? "newrow" : "", k < shown.length - 1 && (shown[k + 1].cliente || "").trim().toUpperCase() !== (r.cliente || "").trim().toUpperCase() ? "gend" : ""].filter(Boolean).join(" ") || undefined} style={r.h ? { ["--rh"]: r.h + "px" } : undefined}>
                {COLS.map((c, i) => { const el = cell(r, c); return i < NF ? cloneElement(el, { className: (el.props.className || "") + " fz" + (i === NF - 1 ? " fzl" : ""), style: { left: lefts[i] } }) : el; })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.length > limit && <div className="more"><button className="btn" onClick={() => setLimit((l) => l + PAGE)}>Mostra altri {Math.min(PAGE, list.length - limit)} ({list.length - limit} rimasti)</button></div>}
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={onFoto} />

      {menu && (
        <div className="smenu" style={{ left: menu.x, top: menu.y }} onMouseDown={(e) => e.preventDefault()} onTouchStart={(e) => e.preventDefault()}>
          {(menu.kind === "d" ? OPTD : OPT).map((o) => <button key={o[1]} onClick={() => pickMenu(o[0])}><i style={{ background: o[2] }} />{o[1]}</button>)}
        </div>
      )}
      {fmenu && <div className="smask" onMouseDown={() => setFmenu(null)} />}
      {fmenu && (
        <div className="smenu fmenu" style={{ left: fmenu.x, top: fmenu.y }}>
          <button onClick={fotoFromFile}>📁 Carica da file…</button>
          <button onClick={fotoPasteBtn}>📋 Incolla dagli appunti</button>
          {(foto || {})[fmenu.id] && <button className="del" onClick={fotoDelete}>🗑 Elimina foto</button>}
          <div className="hint">Oppure trascina un'immagine sulla foto, o con la foto selezionata premi Ctrl+V.</div>
        </div>
      )}
      {toast && <div className="toast"><span>{toast.msg}</span>{toast.undo && <button onClick={() => { toast.undo(); setToast(null); }}>Annulla</button>}</div>}
      {modal === "add" && <AddModal rows={all} onClose={() => setModal(null)} onSave={addArticle} />}
    </div>
  );
}

function AddModal({ rows, onClose, onSave }) {
  const [f, setF] = useState({ cliente: "", stag: "", calz: "", modello: "", forma: "", paia: "", stato: "" });
  const clients = [...new Set(rows.map((r) => r.cliente).filter(Boolean))].sort();
  const inp = (k, l, props = {}, cls = "") => (<label className={cls}>{l}<input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} /></label>);
  return (
    <div className="modal" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="box">
        <h2>Aggiungi articolo</h2>
        <div className="g2c">
          <label>Cliente<input value={f.cliente} onChange={(e) => setF({ ...f, cliente: e.target.value })} list="sbl-cl" autoComplete="off" autoFocus /><datalist id="sbl-cl">{clients.map((c) => <option key={c} value={c} />)}</datalist></label>
          {inp("stag", "Stagione", { placeholder: "es. FW27" })}
          {inp("modello", "Modello", {}, "full")}
          {inp("calz", "Calzaturificio", { placeholder: "MOS, STIL3, MACB…" })}
          {inp("paia", "Paia", { type: "number", min: 0 })}
          {inp("forma", "Forma", {}, "full")}
          <label className="full">Stato generale / appunti<textarea rows={3} value={f.stato} onChange={(e) => setF({ ...f, stato: e.target.value })} /></label>
        </div>
        <div className="acts">
          <button className="btn" onClick={onClose}>Annulla</button>
          <button className="btn pri" disabled={!f.modello.trim() && !f.cliente.trim()} onClick={() => onSave({ ...f, cliente: f.cliente.trim(), modello: f.modello.trim() })}>Aggiungi alla produzione</button>
        </div>
      </div>
    </div>
  );
}

const CSS = `
.sbl{--ink:#18213a;--mut:#6b7691;--line:#e1e6f0;--rowline:#b9c3da;--bg:#eef1f8;--navy:#1b2748;--acc:#3556a8;
--ok:#1f8f6b;--okt:#fff;--da:#d9482b;--dat:#fff;--att:#f2b134;--attt:#3b2a00;--ex:#3f6fd1;--ext:#fff;--ns:#e7eaf0;--nst:#8a94a8;
font:13px/1.35 'Inter',-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink);background:var(--bg);padding-bottom:90px;min-height:100%}
.sbl *{box-sizing:border-box}
.sbl .panel{background:#fff;margin:8px 14px 6px;border:1px solid var(--line);border-radius:14px}
.sbl .bar{display:flex;flex-wrap:wrap;gap:8px;padding:6px 10px;align-items:center}
@media(min-width:1100px){.sbl .bar{flex-wrap:nowrap}.sbl .bar>*{flex:none}.sbl .bar .srch{flex:1 1 120px!important;min-width:110px}.sbl .bar select{max-width:150px;padding:6px 6px}.sbl .hs input{width:70px}.sbl .hs{font-size:12px;white-space:nowrap}.sbl .btn{white-space:nowrap}}
.sbl .zv{min-width:34px;font-variant-numeric:tabular-nums;color:var(--ink)}
.sbl .bar input.srch,.sbl .bar select{padding:6px 10px;border:1px solid var(--line);border-radius:10px;font:inherit;min-width:0;background:#fff;color:var(--ink)}
.sbl .bar input.srch{flex:1 1 200px}
.sbl .seg{display:flex;background:#eef1f7;border-radius:10px;padding:2px}.sbl .seg button{border:0;background:transparent;padding:4px 14px;font:inherit;cursor:pointer;border-radius:8px;color:var(--mut);font-weight:600}.sbl .seg button.on{background:#fff;color:var(--navy);box-shadow:0 1px 3px rgba(20,30,60,.12)}
.sbl .chips{display:flex;gap:6px;padding:2px 12px 12px;overflow-x:auto}
.sbl .chips button{flex:none;border:1px solid var(--line);background:#fff;border-radius:99px;padding:6px 13px;font:inherit;cursor:pointer;color:var(--ink);font-weight:500}.sbl .chips button.on{background:var(--navy);color:#fff;border-color:var(--navy)}.sbl .chips small{opacity:.6;margin-left:6px;font-weight:600}
.sbl .meta{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:2px 16px 4px;color:var(--mut)}.sbl .meta b{color:var(--ink)}.sbl .tip{font-size:12px}
.sbl .btn{border:1px solid var(--line);background:#fff;border-radius:10px;padding:6px 12px;font:inherit;font-weight:600;cursor:pointer;color:var(--ink)}.sbl .btn:hover{border-color:#aab6d0}.sbl .btn.pri{background:var(--acc);border-color:var(--acc);color:#fff}.sbl .btn.ok{background:#1f9d5a;border-color:#1f9d5a;color:#fff}.sbl .btn:disabled{opacity:.5;cursor:default}
.sbl .hs{display:flex;align-items:center;gap:8px;color:var(--mut);font-weight:600}.sbl .hs input{width:100px;accent-color:#3556a8}
.sbl .bulk{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:10px 14px 0;padding:10px 14px;background:#fff8e1;border:1px solid #f2dc8b;border-radius:12px}.sbl .bulk b{color:#6b4e00}
.sbl .ro{margin:10px 14px 0;padding:10px 14px;background:#fff;border:1px solid var(--line);border-radius:12px;color:var(--mut)}.sbl .ro.imp{background:#fff0ea;border-color:#ffd2bf;color:var(--ink)}
.sbl .wrap{overflow:auto;max-height:calc(100vh - 140px);margin:0 14px 14px;border:1px solid var(--line);border-radius:14px;background:#fff}
.sbl table{border-collapse:separate;border-spacing:0;table-layout:fixed}
.sbl th,.sbl td{border-right:1px solid var(--line);border-bottom:1px solid var(--line);padding:0;background:#fff;overflow:hidden}
.sbl tbody tr:nth-child(even) td{background:#f6f7fb}
.sbl tbody td{border-bottom:2px solid var(--rowline)}
.sbl tbody tr:last-child td{border-bottom:0}
.sbl tbody tr.gend td{border-bottom:3px solid #e0262f}
.sbl thead th{position:sticky;top:0;z-index:3;color:#fff;font-size:10.5px;font-weight:700;letter-spacing:.05em;padding:6px 4px;text-align:center;vertical-align:middle;border-right:1px solid rgba(255,255,255,.18);border-bottom:0}
.sbl thead tr.h th{top:0}
.sbl .g0,.sbl .g1,.sbl .g2,.sbl .g3,.sbl .g4,.sbl .g5{background:#1f2a4d!important}
.sbl th .rz{position:absolute;right:0;top:0;bottom:0;width:8px;cursor:col-resize;z-index:6}.sbl th .rz:hover,.sbl th .rz.dr{background:rgba(255,255,255,.5)}
.sbl th{position:sticky}
.sbl th.rot{height:96px;padding:6px 0;font-size:9.5px;letter-spacing:.03em}.sbl thead th{white-space:normal;line-height:1.2}.sbl th.rot .v{display:inline-block;writing-mode:vertical-rl;transform:rotate(180deg);white-space:nowrap}
.sbl td{text-align:center;vertical-align:middle}
.sbl .ce{display:flex;align-items:center;justify-content:center;text-align:center;min-height:var(--rh);padding:6px 8px;white-space:pre-wrap;overflow-wrap:anywhere;outline:0;font:inherit;line-height:1.3;cursor:text}
.sbl .ce:focus{box-shadow:inset 0 0 0 2px #3b6fd4;background:#fff!important;color:var(--ink)!important;position:relative;z-index:1}
.sbl td.n:not(.vt) .ce{padding:4px 2px;font-size:11px}
.sbl .vt{cursor:text}
.sbl .vt .ce{display:inline-block;vertical-align:middle;writing-mode:vertical-rl;transform:rotate(180deg);min-height:44px;min-width:1.5em;max-height:150px;padding:8px 3px;white-space:pre-wrap;overflow-wrap:normal;text-align:center;font-weight:700;letter-spacing:.03em;font-size:11px;line-height:1.35}
.sbl .vt.fv .ce{font-weight:600;letter-spacing:0}
.sbl td.s .ce{font-weight:700;font-size:11.5px;text-transform:uppercase;letter-spacing:.02em}
.sbl td.s.vt .ce{font-size:11px;min-height:44px}
.sbl td.OK{background:var(--ok)!important;color:var(--okt)}.sbl td.DA{background:var(--da)!important;color:var(--dat)}.sbl td.ATT{background:var(--att)!important;color:var(--attt)}.sbl td.EX{background:var(--ex)!important;color:var(--ext)}.sbl td.NS{background:var(--ns)!important;color:var(--nst)}
.sbl .fz{position:sticky;z-index:2}.sbl thead .fz{z-index:6}.sbl .fzl{box-shadow:4px 0 6px -3px rgba(20,30,60,.3)}
.sbl .topscroll{overflow-x:auto;overflow-y:hidden;height:16px;margin:0 14px;border-radius:8px}.sbl .topscroll::-webkit-scrollbar{height:12px}.sbl .topscroll::-webkit-scrollbar-track{background:#dfe4ee;border-radius:8px}.sbl .topscroll::-webkit-scrollbar-thumb{background:#7d8db3;border-radius:8px}.sbl .topscroll::-webkit-scrollbar-thumb:hover{background:#4f6296}
.sbl tbody td.fz{background:#fff}.sbl tbody tr:nth-child(even) td.fz{background:#f6f7fb}
.sbl .f1 .ce,.sbl .f2 .ce{font-weight:700}
.sbl td.calc{font-weight:700;font-size:11px;padding:0 2px}
.sbl td.orig{color:#6b7488;font-size:11.5px}.sbl td.orig b{color:#1f9d5a}
.sbl td.ph{cursor:pointer;padding:4px}.sbl td.ph img{display:block;margin:auto;max-width:100%;max-height:calc(var(--rh) - 8px);object-fit:contain;border-radius:6px}.sbl td.ph span{color:var(--mut);font-size:11px}
.sbl td.sel{position:relative}.sbl td.sel input,.sbl th input[type=checkbox]{width:18px;height:18px;margin:0;cursor:pointer;accent-color:#3556a8}
.sbl td.sel .rh{position:absolute;left:0;right:0;bottom:0;height:9px;cursor:row-resize;z-index:4}.sbl td.sel .rh:hover,.sbl td.sel .rh.dr{background:linear-gradient(transparent,rgba(53,86,168,.5))}
.sbl td.acc-OK{box-shadow:inset 5px 0 0 #1f8f6b}.sbl td.acc-ATT{box-shadow:inset 5px 0 0 #f2b134}.sbl td.acc-DA{box-shadow:inset 5px 0 0 #d9482b}.sbl td.acc-NS{box-shadow:inset 5px 0 0 #c3cad8}
.sbl tr.newrow td{animation:sblfl 2.2s ease-out}@keyframes sblfl{0%{background:#fff3b0}}
.sbl .smask{position:fixed;inset:0;z-index:48}
.sbl .smenu{position:fixed;z-index:50;background:#fff;border:1px solid var(--line);border-radius:12px;box-shadow:0 10px 30px rgba(20,30,60,.22);padding:6px;min-width:150px}
.sbl .smenu button{display:flex;align-items:center;gap:8px;width:100%;border:0;background:transparent;padding:8px 10px;border-radius:8px;font:inherit;font-weight:600;cursor:pointer;text-align:left;color:var(--ink)}.sbl .smenu button:hover{background:#eef2fb}
.sbl .smenu i{width:12px;height:12px;border-radius:4px;display:inline-block}
.sbl .smask{position:fixed;inset:0;z-index:49}.sbl .fmenu{z-index:50;min-width:210px}.sbl .fmenu .del{color:#a30f1b}.sbl .fmenu .hint{font-size:11px;color:var(--mut);padding:6px 10px 4px;line-height:1.35;max-width:210px}.sbl td.ph:focus{outline:2px solid #3b6fd4;outline-offset:-2px}
.sbl .more{padding:0 14px 20px}
.sbl .toast{position:fixed;left:50%;bottom:78px;transform:translateX(-50%);background:#1b2748;color:#fff;padding:11px 16px;border-radius:12px;display:flex;gap:14px;align-items:center;box-shadow:0 10px 30px rgba(0,0,0,.3);z-index:60}.sbl .toast button{background:transparent;border:0;color:#9ec1ff;font:inherit;font-weight:700;cursor:pointer}
.sbl .modal{position:fixed;inset:0;background:rgba(20,28,50,.5);display:flex;align-items:center;justify-content:center;z-index:70;padding:16px}
.sbl .modal .box{background:#fff;border-radius:16px;padding:20px;width:min(520px,100%);box-shadow:0 20px 60px rgba(0,0,0,.35);max-height:92vh;overflow:auto}
.sbl .modal h2{margin:0 0 14px;font-size:17px}.sbl .modal .g2c{display:grid;grid-template-columns:1fr 1fr;gap:10px}.sbl .modal label{display:grid;gap:4px;font-size:12px;color:var(--mut);font-weight:600}.sbl .modal input,.sbl .modal textarea{padding:10px;border:1px solid var(--line);border-radius:10px;font:inherit;color:var(--ink);width:100%}.sbl .modal .full{grid-column:1/-1}.sbl .modal .acts{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
@media(max-width:520px){.sbl .modal .g2c{grid-template-columns:1fr}.sbl .wrap{max-height:calc(100vh - 300px)}}
`;
