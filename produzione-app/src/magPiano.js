/* Abbina la giacenza del Magazzino alle righe del PIANO. Solo calcolo: non scrive niente.
   Articolo del magazzino: { c, m, r, k, d } più, facoltativi:
     pf = { a: "testo articolo PIANO|alternativa", k: "colore|alternativa" }  abbinamento scelto a mano
     pm = true  l'articolo comprende più righe senza distinzione: si divide secondo il pianificato
   Un articolo con il solo cliente (niente modello/referenza/colore) si divide sempre secondo il pianificato. */
const N = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().trim();
const C = (s) => N(s).replace(/[^A-Z0-9]/g, "");
const MARCHI = { "DRIES VAN NOTEN": ["DVN"], CHANEL: ["ROVEDA", "CHANEL"], "PLAN C": ["PLANC"], "PIERRE HARDY": ["PIERRE"], "CHROME HEARTS": ["CHROME"] };
export const marchi = (c) => MARCHI[N(c)] || [N(c)];
const parola = (testo, p) => { const t = N(testo), w = N(p); if (!w) return false; for (let i = t.indexOf(w); i >= 0; i = t.indexOf(w, i + 1)) { const a = t[i - 1], b = t[i + w.length]; if ((!a || !/[A-Z0-9-]/.test(a)) && (!b || !/[A-Z0-9-]/.test(b))) return true; } return false; };
const blocco = (r) => { const m = String(r.bl || "").match(/(\d+)\/(\d+)/); return m ? +m[1] * 1e6 + +m[2] : 9e12; };
export const saldoRiga = (r) => (+r.q || 0) - (+r.sp || 0);
const sett = (r, da) => Object.entries(r.w || {}).filter(([k, n]) => k >= da && +n > 0).sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => [k, +n]);
const dopo = (k) => { const [y, w] = k.split("-").map(Number); const g = new Date(Date.UTC(y, 0, 4)); g.setUTCDate(g.getUTCDate() - ((g.getUTCDay() + 6) % 7) + 7 * w + 3); const y2 = g.getUTCFullYear(), g1 = new Date(Date.UTC(y2, 0, 4)); return `${y2}-${String(1 + Math.round((g - g1) / 6048e5 - (3 - ((g1.getUTCDay() + 6) % 7)) / 7)).padStart(2, "0")}`; };

export const righeAperte = (righe, c) => Object.entries(righe || {}).filter(([, r]) => r && marchi(c).includes(N(r.b)) && !/^DA INS/i.test(r.bl || "") && N(r.a) !== "PREVISIONALE").map(([id, r]) => ({ id, ...r }));
export const generico = (a) => !!a.pm || (!a.pf && ![a.m, a.r, a.k, a.d].some((x) => N(x)));

export function candidate(a, righe) {
  let l = righeAperte(righe, a.c);
  if (a.pf) {
    const pa = String(a.pf.a || "").split("|").map(C).filter(Boolean), pk = String(a.pf.k || "").split("|").map(C).filter(Boolean);
    if (pa.length) l = l.filter((r) => pa.some((x) => C(r.a).includes(x)));
    if (pk.length) return l.filter((r) => pk.some((x) => C(r.k).includes(x)));
  } else if (N(a.m) || N(a.r)) {
    const nucleo = C(a.r).replace(/^H(?=\d)/, "").replace(/Z$/, "");
    const perRef = nucleo.length > 3 ? l.filter((r) => C(r.a).includes(nucleo)) : [];
    l = perRef.length ? perRef : l.filter((r) => N(a.m) && (parola(r.a, a.m) || (!/\d/.test(a.m) && N(r.a).startsWith(N(a.m)))));
  }
  const cod = N(a.k).split("/")[0].trim();
  if (cod) { const x = l.filter((r) => N(r.k).split(/[^A-Z0-9]+/).includes(cod)); if (x.length) return x; }
  if (N(a.d)) return l.filter((r) => C(r.k).includes(C(a.d)));
  return cod ? [] : l;
}

/* articoli = [{ id, ...articolo, n: paia }], settimana = "AAAA-SS" del PIANO aperto */
export function abbina(articoli, righe, settimana) {
  const resta = {}, dest = {}, fuori = [];
  const metti = (r, a, n) => { if (n <= 0) return 0; resta[r.id] -= n; const d = (dest[r.id] ||= []); const x = d.find((y) => y.a === a.id); if (x) x.n += n; else d.push({ a: a.id, n }); return n; };
  const vicina = dopo(settimana);
  // prima gli articoli precisi, poi quelli da dividere: così i secondi usano solo quello che resta
  [...articoli].sort((x, y) => generico(x) - generico(y)).forEach((a) => {
    let n = a.n; if (!(n > 0)) return;
    const l = candidate(a, righe); l.forEach((r) => { if (!(r.id in resta)) resta[r.id] = Math.max(0, saldoRiga(r)); });
    const data = (r) => (/^\d{4}-/.test(r.d || "") ? r.d : "9999");
    const perData = (x, y) => data(x).localeCompare(data(y)) || blocco(x) - blocco(y) || (parseInt(x.r, 10) || 0) - (parseInt(y.r, 10) || 0);
    if (generico(a)) {
      // 1) paia non coperte dal pianificato (quelle già pronte): righe pianificate questa o la prossima settimana, poi righe senza settimane, poi le altre
      const prima = (r) => sett(r, settimana)[0]?.[0] || "";
      const gr = (r) => { const p = prima(r); return p && p <= vicina ? 0 : p ? 2 : 1; };
      const ord = [...l].sort((x, y) => gr(x) - gr(y) || prima(x).localeCompare(prima(y)) || perData(x, y));
      ord.forEach((r) => { n -= metti(r, a, Math.min(n, Math.max(0, resta[r.id] - sett(r, settimana).reduce((s, [, q]) => s + q, 0)))); });
      // 2) quello che avanza copre le settimane pianificate, dalla più vicina
      ord.flatMap((r) => sett(r, settimana).map(([k, q]) => ({ r, k, q }))).sort((x, y) => x.k.localeCompare(y.k) || perData(x.r, y.r)).forEach(({ r, q }) => { n -= metti(r, a, Math.min(n, q, resta[r.id])); });
    } else l.sort(perData).forEach((r) => { n -= metti(r, a, Math.min(n, resta[r.id])); });
    if (n > 0) fuori.push({ a: a.id, n, perche: l.some((r) => saldoRiga(r) > 0) ? "oltre il saldo" : l.length ? "righe già chiuse" : "nessuna riga" });
  });
  return { dest, fuori };
}
