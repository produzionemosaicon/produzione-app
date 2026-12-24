import { useMemo, useState } from "react";
import { db, ref, get, update } from "./firebase.js";
import { abbina, righeAperte, saldoRiga, generico } from "./magPiano.js";

/* Magazzino → PIANO: anteprima della giacenza riga per riga. Scrive solo piano/righe/{id}/g e solo dopo conferma.
   Prima di scrivere salva il PIANO in pianoBackup/ e i valori precedenti in magazzino/pianoUltimo { ts, u, g, prima, dopo } */
const RED = "#D00000", T2 = "#475569", T3 = "#64748B", GRN = "#166534";
const nf = (n) => (n || 0).toLocaleString("it-IT", { useGrouping: "always" });
const vuoto = (v) => (v === undefined || v === null || v === "" ? 0 : +v || 0);

export default function MagPianoVista({ g, fd, articoli, calc, pia, ultimo, utente, scriviArt, provaScrivi, busy, nome, nomeCorto, verifica, stili, Bt }) {
  const { th, td, tdl, tdc, card, inp, wide } = stili;
  const [mano, setMano] = useState({});
  const [solo, setSolo] = useState(false);
  const righe = pia?.righe || {};
  const sett = pia?.meta?.week || "";
  const art = useMemo(() => Object.fromEntries(articoli.map((a) => [a.id, a])), [articoli]);
  const conPaia = useMemo(() => articoli.map((a) => ({ ...a, n: calc[a.id]?.fine || 0 })), [articoli, calc]);
  const { dest, fuori } = useMemo(() => abbina(conPaia, righe, sett), [conPaia, righe, sett]);
  const negativi = conPaia.filter((a) => a.n < 0);

  if (!Object.keys(righe).length || !sett) return <div style={{ color: T3 }}>Il PIANO non è ancora caricato.</div>;

  const calcolata = (id) => (dest[id] || []).reduce((s, x) => s + x.n, 0);
  const manoN = (id) => (mano[id] === undefined || !/^\d+$/.test(mano[id].trim()) ? null : +mano[id]);
  const nuova = (id) => manoN(id) ?? calcolata(id);
  const ids = Object.keys(righe).filter((id) => righe[id] && (dest[id] || vuoto(righe[id].g) || mano[id] !== undefined));
  const mostra = ids.map((id) => ({ id, r: righe[id], ora: vuoto(righe[id].g), poi: nuova(id), da: dest[id] || [] }))
    .sort((x, y) => String(x.r.b).localeCompare(String(y.r.b)) || (+x.r.o || 0) - (+y.r.o || 0));
  const cambia = mostra.filter((x) => x.ora !== x.poi);
  const lista = solo ? cambia : mostra;
  const totMag = conPaia.reduce((s, a) => s + a.n, 0), totPoi = mostra.reduce((s, x) => s + x.poi, 0);
  const sotto = mostra.filter((x) => x.poi > 0 && x.poi > saldoRiga(x.r)); // il saldo del PIANO non deve mai andare sotto zero
  const storto = Object.entries(mano).some(([, v]) => !/^\d+$/.test(v.trim()));

  const scrivi = () => provaScrivi(async () => {
    const attuale = (await get(ref(db, "piano"))).val() || {};
    if (attuale.meta?.week !== sett || cambia.some((x) => !attuale.righe?.[x.id] || vuoto(attuale.righe[x.id].g) !== x.ora || saldoRiga(attuale.righe[x.id]) !== saldoRiga(x.r))) {
      window.alert("Il PIANO è cambiato mentre guardavi l'anteprima. Ricontrolla i numeri e riprova."); return false;
    }
    if (!window.confirm(`Scrivere la giacenza del ${fd(g)} nel PIANO ${pia.meta.name || sett}?\n\n${cambia.length} righe cambiano, totale giacenza ${nf(totPoi)} paia.\n\nLo spedito di Gea deve essere aggiornato allo stesso momento, altrimenti alcune paia sono contate due volte.`)) return false;
    const ts = Date.now();
    await update(ref(db), { [`pianoBackup/piano-prima-giacenza-magazzino-${ts}`]: attuale });
    const mod = {};
    cambia.forEach((x) => { mod[`piano/righe/${x.id}/g`] = x.poi || null; });
    mod["magazzino/pianoUltimo"] = { ts, u: utente(), g, sett, prima: Object.fromEntries(cambia.map((x) => [x.id, x.ora])), dopo: Object.fromEntries(cambia.map((x) => [x.id, x.poi])) };
    await update(ref(db), mod);
    setMano({});
    return `Giacenza scritta nel PIANO: ${cambia.length} righe, ${nf(totPoi)} paia in totale.`;
  });
  const ripristina = () => provaScrivi(async () => {
    const att = (await get(ref(db, "piano"))).val() || {};
    if (att.meta?.week !== ultimo.sett) { window.alert("Nel frattempo è stata aperta un'altra settimana del PIANO: non posso rimettere la giacenza di prima."); return false; }
    const k = Object.keys(ultimo.prima).filter((id) => att.righe?.[id]);
    const toccate = k.filter((id) => vuoto(att.righe[id].g) !== ultimo.dopo[id]).length;
    if (!window.confirm(`Rimettere nel PIANO la giacenza che c'era prima dell'ultimo invio (${k.length} righe)?${toccate ? `\n\nAttenzione: ${toccate} righe sono state cambiate a mano dopo l'invio.` : ""}`)) return false;
    await update(ref(db), { ...Object.fromEntries(k.map((id) => [`piano/righe/${id}/g`, ultimo.prima[id] || null])), "magazzino/pianoUltimo": null });
    return "Rimessa nel PIANO la giacenza di prima.";
  });

  const scegli = (a) => (
    <select value="" disabled={busy} aria-label={`Riga del PIANO per ${nome(a)}`} style={{ ...inp, padding: "6px 8px", fontSize: 13 }}
      onChange={(e) => { const r = righe[e.target.value]; if (r) scriviArt({ [`art/${a.id}/pf`]: { a: r.a, k: r.k || "" }, [`art/${a.id}/pm`]: null }, `Abbinato al PIANO: ${nome(a)} → ${r.a} ${r.k || ""}.`); }}>
      <option value="">Scegli la riga del PIANO</option>
      {righeAperte(righe, a.c).filter((r) => saldoRiga(r) > 0).map((r) => <option key={r.id} value={r.id}>{[r.a, r.k, r.bl, `saldo ${saldoRiga(r)}`].filter(Boolean).join(" · ")}</option>)}
    </select>
  );
  const num = (t, v, c) => <div style={{ ...card, padding: "10px 12px", flex: "1 1 130px" }}><div style={{ fontSize: 12, color: T2, fontWeight: 600 }}>{t}</div><div style={{ fontSize: 22, fontWeight: 800, color: c }}>{nf(v)}</div></div>;

  return (
    <div>
      <div style={{ fontSize: 13, color: T2, marginBottom: 10 }}>Giacenza di fine giornata del {fd(g)} distribuita sulle righe del PIANO {pia.meta.name || sett}. Finché non premi «Scrivi nel PIANO» non cambia niente. Gli articoli senza modello sono divisi secondo il pianificato, dalla settimana più vicina.</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
        {num("In magazzino", totMag)}{num("Nel PIANO dopo l'invio", totPoi, "#2F5BFF")}{num("Differenza", totMag - totPoi, totMag === totPoi ? GRN : RED)}
      </div>
      {negativi.length > 0 && <div style={{ marginBottom: 10, color: RED, fontWeight: 700, fontSize: 13 }}>Giacenza sotto zero in magazzino: {negativi.map((a) => `${nome(a)} (${a.n})`).join(", ")}. Correggila prima di scrivere.</div>}

      {fuori.length > 0 && <div style={{ ...card, marginBottom: 12, borderColor: "#FECACA" }}>
        <div style={{ padding: "10px 14px", fontWeight: 800, fontSize: 14, color: RED }}>Paia che non entrano nel PIANO ({nf(fuori.reduce((s, x) => s + x.n, 0))})</div>
        {fuori.map((x) => <div key={x.a} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", padding: "6px 14px", borderTop: "1px solid #DDE1E7", fontSize: 13 }}>
          <div style={{ flex: "2 1 200px" }}><b>{nome(art[x.a])}</b> <span style={{ color: T3 }}>{x.perche}</span></div>
          <div style={{ fontWeight: 800 }}>{nf(x.n)} paia</div>
          {x.perche !== "oltre il saldo" && <div style={{ flex: "2 1 220px" }}>{scegli(art[x.a])}</div>}
        </div>)}
      </div>}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 10 }}>
        <Bt disabled={busy || !cambia.length || storto || sotto.length > 0 || negativi.length > 0} onClick={scrivi}>Scrivi nel PIANO ({cambia.length} righe)</Bt>
        {ultimo && <Bt tono="vuoto" disabled={busy} onClick={ripristina}>Rimetti la giacenza di prima</Bt>}
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, color: T2 }}><input type="checkbox" checked={solo} onChange={(e) => setSolo(e.target.checked)} /> Solo righe che cambiano</label>
      </div>
      {storto && <div style={{ color: RED, fontSize: 13, fontWeight: 700, marginBottom: 8 }}>Una delle caselle non contiene un numero intero.</div>}

      {sotto.length > 0 && <div role="alert" style={{ color: RED, fontSize: 13, fontWeight: 700, marginBottom: 8 }}>Il saldo andrebbe sotto zero su: {sotto.map((x) => `${x.r.a} ${x.r.bl || ""} (massimo ${nf(Math.max(0, saldoRiga(x.r)))})`).join(", ")}. Riduci la giacenza per poter scrivere.</div>}

      <div style={{ ...card, overflow: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={{ ...th, textAlign: "left" }}>Riga del PIANO</th>{wide && <th style={{ ...th, textAlign: "left" }}>Dal magazzino</th>}<th style={th}>Saldo</th><th style={th}>Ora</th><th style={th}>Nuova</th></tr></thead>
          <tbody>{lista.map((x, i) => {
            const da = x.da.map((y) => <div key={y.a} style={{ fontSize: 12, color: art[y.a].ver ? RED : T2 }}>{nf(y.n)} da {nomeCorto(art[y.a])}{generico(art[y.a]) && " (secondo il pianificato)"} {verifica(art[y.a])}</div>);
            const oltre = x.poi > saldoRiga(x.r);
            return [
              x.r.b !== lista[i - 1]?.r.b && <tr key={`c${x.r.b}`}><td colSpan={wide ? 4 : 3} style={{ ...tdc, textAlign: "left", fontFamily: "inherit" }}>{x.r.b}</td><td style={tdc}>{nf(lista.filter((y) => y.r.b === x.r.b).reduce((s, y) => s + y.poi, 0))}</td></tr>,
              <tr key={x.id}>
                <td style={{ ...tdl, paddingLeft: 14 }}><div style={{ fontWeight: 600 }}>{x.r.a} {x.r.k && <span style={{ fontWeight: 500, color: T2 }}>{x.r.k}</span>}</div><div style={{ fontSize: 11, color: T3 }}>{[x.r.bl && `${x.r.bl}${x.r.r ? ` riga ${x.r.r}` : ""}`, x.r.c].filter(Boolean).join(" · ")}</div>{!wide && da}{!x.da.length && <div style={{ fontSize: 12, color: RED }}>Non più in magazzino: verrà tolta</div>}</td>
                {wide && <td style={tdl}>{da}</td>}
                <td style={td}>{nf(saldoRiga(x.r))}</td>
                <td style={{ ...td, color: x.ora ? "#0B1220" : T3 }}>{x.ora ? nf(x.ora) : "–"}</td>
                <td style={td}><input inputMode="numeric" aria-label={`Nuova giacenza ${x.r.a} ${x.r.k || ""} ${x.r.bl || ""}`} value={mano[x.id] ?? String(calcolata(x.id))}
                  onChange={(e) => setMano((m) => { const o = { ...m }; if (e.target.value === String(calcolata(x.id))) delete o[x.id]; else o[x.id] = e.target.value; return o; })}
                  style={{ ...inp, width: wide ? 80 : 64, padding: wide ? "2px 6px" : "6px", borderRadius: 8, textAlign: "right", fontFamily: td.fontFamily, fontWeight: 800, color: oltre ? RED : "#0B1220", background: mano[x.id] !== undefined ? "#FFFCEB" : "#fff" }} />{oltre && <div style={{ fontSize: 11, color: RED, fontWeight: 700 }}>oltre il saldo</div>}</td>
              </tr>];
          })}</tbody>
        </table>
      </div>
    </div>
  );
}
