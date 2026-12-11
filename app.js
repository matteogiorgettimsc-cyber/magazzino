/* Magazzino – La Spesa Sfusa
   App offline: vendita al banco, scadenze e ordini. Dati salvati sul telefono (IndexedDB), backup su Drive. */
(function () {
'use strict';

const VERSIONE = '1.49.0';

/* =========================================================
   Utilità
   ========================================================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const uid = p => (p || '') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];

function todayISO(d = new Date()) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function isoToDate(iso) { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); }
function daysUntil(iso) { return Math.round((isoToDate(iso) - isoToDate(todayISO())) / 86400000); }
function fmtDate(iso) { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${d}/${m}/${y.slice(2)}`; }
function fmtDateLong(iso) { const d = isoToDate(iso); return `${d.getDate()} ${MESI[d.getMonth()]} ${d.getFullYear()}`; }
function fmtEuro(n) { return (n == null || n === '' || isNaN(n)) ? '–' : Number(n).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' }); }
function fmtNum(n) { return String(n).replace('.', ','); }
function relDays(n) {
  if (n === 0) return 'oggi';
  if (n === 1) return 'domani';
  if (n === -1) return 'scaduto ieri';
  return n > 0 ? `tra ${n} giorni` : `scaduto da ${-n} giorni`;
}
function parseNum(s) { if (s == null) return null; const v = parseFloat(String(s).replace(/\s/g, '').replace(',', '.')); return isNaN(v) ? null : v; }

/* Scadenza: 6 cifre ggmmaa, 8 cifre ggmmaaaa, 4 cifre mmaa (= fine mese) */
function parseScadenza(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  let dd, mm, yy, fine = false;
  if (d.length === 6) { dd = +d.slice(0, 2); mm = +d.slice(2, 4); yy = 2000 + +d.slice(4, 6); }
  else if (d.length === 8) { dd = +d.slice(0, 2); mm = +d.slice(2, 4); yy = +d.slice(4, 8); }
  else if (d.length === 4) { mm = +d.slice(0, 2); yy = 2000 + +d.slice(2, 4); fine = true; if (mm < 1 || mm > 12) return null; dd = new Date(yy, mm, 0).getDate(); }
  else return null;
  if (mm < 1 || mm > 12 || dd < 1) return null;
  const dt = new Date(yy, mm - 1, dd);
  if (dt.getMonth() !== mm - 1 || dt.getDate() !== dd) return null;
  return { iso: `${yy}-${pad(mm)}-${pad(dd)}`, fine };
}
/* maiuscolo (dalla 1.24.0): nome e formato dei prodotti in maiuscolo, le unità di misura in minuscolo
   (500 g, 1,5 l, 6 pz, 6x100 g). Il nome del fornitore resta come lo si scrive. */
const RE_UNITA = /(\d)(\s?)(KG|HG|GR|G|MG|ML|CL|DL|LT|L|PZ|CC|MM|CM|M)(?![A-ZÀ-ÖØ-Þ0-9])/g;
function maiuscolo(t) {
  if (t == null) return t;
  return String(t).toUpperCase().replace(RE_UNITA, (m, n, sp, u) => n + sp + u.toLowerCase()).replace(/(\d)\s?X\s?(?=\d)/g, m => m.toLowerCase());
}
/* una volta sola (alla prima apertura della 1.24.0): i prodotti già caricati passano in maiuscolo.
   Da lì in poi ci pensano i campi (scheda, nuovo prodotto, frutta, foglio Google) */
async function nomiMaiuscoli() {
  if (S.meta.maiuscolo) return 0;
  const nuovi = [];
  for (const p of S.prodotti.values()) {
    const n = maiuscolo(p.nome || ''), f = maiuscolo(p.formato || '');
    if (n !== (p.nome || '') || f !== (p.formato || '')) nuovi.push({ ...p, nome: n, formato: f });
  }
  if (nuovi.length) await saveMany('prodotti', nuovi);
  await setMeta('maiuscolo', 1);
  return nuovi.length;
}
/* IVA del fornitore (dalla 1.23.0): la più frequente tra i suoi prodotti. I prodotti restano come sono:
   serve a segnalare in verde chi ha la stessa del fornitore e in rosso chi ne ha una diversa (o non ce l'ha),
   e a darla ai prodotti nuovi. */
const ALIQUOTE = [4, 5, 10, 22];
const haIva = p => p && p.iva != null && p.iva !== '';
function ivePerFornitore() {
  const m = new Map(), out = new Map();
  for (const p of S.prodotti.values()) {
    if (!p.fornitoreId || !haIva(p)) continue;
    const e = m.get(p.fornitoreId) || new Map(); e.set(+p.iva, (e.get(+p.iva) || 0) + 1); m.set(p.fornitoreId, e);
  }
  for (const [fid, e] of m) {
    const [iva, quanti] = [...e.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    out.set(fid, { iva, quanti, su: [...e.values()].reduce((a, b) => a + b, 0) });
  }
  return out;
}
const ivaFornitore = fid => (fid && ivePerFornitore().get(fid)) || null;
const ivaDiversa = (iva, f) => !!f && (iva == null || iva === '' || +iva !== f.iva);
/* all'avvio (dalla 1.25.0): nei prodotti senza IVA si scrive quella del fornitore; quelle già scritte non si toccano */
async function iveMancanti() {
  const IF = ivePerFornitore(), nuovi = [];
  for (const p of S.prodotti.values()) { const f = !haIva(p) && IF.get(p.fornitoreId); if (f) nuovi.push({ ...p, iva: f.iva }); }
  if (nuovi.length) await saveMany('prodotti', nuovi);
  return nuovi.length;
}
/* nella scheda: il numero del fornitore, verde se il prodotto ha la stessa IVA, rosso se è diversa o manca */
const chipIva = (iva, f) => f ? `<span class="iva-f ${ivaDiversa(iva, f) ? 'diversa' : 'uguale'}" data-iva-f title="IVA della maggior parte dei prodotti del fornitore (${f.quanti} su ${f.su})">fornitore <b>${fmtNum(f.iva)}%</b></span>` : '<span data-iva-f></span>';
const opzioniIva = iva => [...new Set([...ALIQUOTE, ...(iva != null && iva !== '' ? [+iva] : [])])].sort((a, b) => a - b)
  .map(v => `<option value="${v}" ${iva != null && iva !== '' && +iva === v ? 'selected' : ''}>${fmtNum(v)}%</option>`).join('');
/* arriva a kg, si vende a pezzi (dalla 1.26.0): il fornitore vende e fattura a kg, in negozio si contano e si vendono i pezzi
   (biscotti, brioche, frutta a pezzo…). Nella scheda: «Il fornitore lo vende a kg» (acquistoKg) e il peso medio di un pezzo
   (pesoPezzo, in grammi). L'acquisto resta al kg; il costo di un pezzo = acquisto al kg × peso; all'arrivo i kg diventano pezzi;
   gli ordini al fornitore sono in kg. Non vale per lo sfuso a peso (lì il magazzino è già in kg). */
const aKg = p => !!(p && p.acquistoKg && !isSfuso(p));
const kgPezzo = p => aKg(p) && p.pesoPezzo > 0 ? p.pesoPezzo / 1000 : null;
const pezziDaKg = (p, kg) => Math.max(1, Math.round(kg / kgPezzo(p)));
function costoUnita(p) {   // costo di quello che si conta in magazzino (un pezzo, o un kg/litro dello sfuso)
  if (!p || p.prezzoAcquisto == null) return null;
  if (!aKg(p)) return p.prezzoAcquisto;
  return kgPezzo(p) ? Math.round(p.prezzoAcquisto * kgPezzo(p) * 10000) / 10000 : null;
}
function infoKg(fp, acq) {   // sotto «Peso medio di un pezzo»: quanto costa un pezzo e quanti pezzi fa un kg
  if (!(fp.pesoPezzo > 0)) return 'Scrivi quanto pesa in media un pezzo: serve per il costo di un pezzo e per contare i pezzi dai kg arrivati.';
  const n = 1000 / fp.pesoPezzo, c = acq != null ? Math.round(acq * fp.pesoPezzo / 1000 * 10000) / 10000 : null;
  return `1 kg ≈ ${fmtNum(Math.round(n * 10) / 10)} pezzi${c != null ? ` · un pezzo costa ${fmtEuro(c)} (${fmtEuro(acq)} al kg)` : ''}. All'arrivo puoi scrivere i kg: l'app li trasforma in pezzi.`;
}
const fmtOrd = (p, q) => isSfuso(p) ? fmtSacchi(q, p) : aKg(p) ? fmtNum(q) + ' kg' : fmtNum(q);   // quantità negli ordini
function prezzoCalcolato(p) {
  const acq = costoUnita(p), iva = p.iva;
  if (acq == null || iva == null) return null;
  const ric = p.ricarico || 50;
  return Math.ceil(acq * (1 + ric / 100) * (1 + iva / 100) * 10 - 1e-9) / 10;
}
/* sfuso: il magazzino si conta in kg (in litri per i liquidi); il prezzo di vendita è al kg, all'etto o al litro.
   I prezzi restano salvati al kg (o al litro): l'etto è solo il modo di mostrarli, 1 etto = 1/10 di kg.
   Sfuso «al pezzo» (dalla 1.22.0, unita 'pz'): sfuso nel contenitore ma si vende a pezzi. Magazzino e prezzi a pezzo,
   un'etichetta sola per il contenitore; per tutto il resto (banco, arrivi, cucina, spreco) è come un prodotto a pezzi.
   isSfuso vuol dire «a peso o alla spina»: per lo sfuso al pezzo è falso. */
const r3 = x => Math.round((+x || 0) * 1000) / 1000;
const isSfuso = p => !!(p && p.sfuso && p.unita !== 'pz');
const sfusoPezzi = p => !!(p && p.sfuso && p.unita === 'pz');
const UNITA = { kg: { al: 'al kg', corto: '/kg', f: 1 }, etto: { al: "all'etto", corto: '/etto', f: 0.1 }, l: { al: 'al litro', corto: '/l', f: 1 } };
const unitaDi = p => isSfuso(p) && UNITA[p.unita] ? p.unita : 'kg';
const inLitri = p => unitaDi(p) === 'l';
const unitaScelta = p => sfusoPezzi(p) ? 'pz' : unitaDi(p);   // quella da mostrare nel campo «Si vende»
function fmtKg(q) {
  q = r3(q);
  if (Math.abs(q) < 1) return `${Math.round(q * 1000)} g`;
  return `${(Math.round(q * 100) / 100).toLocaleString('it-IT', { maximumFractionDigits: 2 })} kg`;
}
function fmtLitri(q) {
  q = r3(q);
  if (Math.abs(q) < 1) return `${Math.round(q * 1000)} ml`;
  const n = Math.round(q * 100) / 100;
  return `${n.toLocaleString('it-IT', { maximumFractionDigits: 2 })} ${n === 1 ? 'litro' : 'litri'}`;
}
const fmtSf = (p, q) => inLitri(p) ? fmtLitri(q) : fmtKg(q);
const fq = (p, q) => isSfuso(p) ? fmtSf(p, q) : `${fmtNum(q)} pz`;
/* nome da mostrare per una vendita: se il prodotto è stato tolto dal catalogo, quello scritto nella vendita (dalla 1.14.1) */
const nomeVendita = v => !v.prodottoId ? (v.codice || v.nome || '?') : prodotto(v.prodottoId) ? prodotto(v.prodottoId).nome : v.nome ? `${v.nome} (eliminato)` : 'Prodotto eliminato';
const ELIMINATI = 'Prodotti eliminati';
const alKg = p => isSfuso(p) ? ' ' + UNITA[unitaDi(p)].al : '';             // prezzo di vendita
const prezzoBreve = p => { const pr = prezzoVendita(p); return pr == null ? '–' : fmtEuro(perUnita(p, pr)) + (isSfuso(p) ? UNITA[unitaDi(p)].corto : ''); };
const alBase = p => isSfuso(p) ? (inLitri(p) ? ' al litro' : ' al kg') : ''; // prezzo d'acquisto
const nomeBase = p => inLitri(p) ? 'litri' : 'kg';
const perUnita = (p, pr) => pr == null ? null : isSfuso(p) ? Math.round(pr * UNITA[unitaDi(p)].f * 100) / 100 : pr;   // €/kg → €/etto
/* il contenitore del fornitore: sacco per lo sfuso a peso; per i liquidi dama (olio, aceto, vino) o tanica (detersivi) */
const daDama = p => /\b(OLI|OLIO|ACETO|VINO)\b/.test(String((p && p.nome) || '').toUpperCase()) || /olio|aceto|condiment|vino/i.test((p && p.categoria) || '');
const nomeSacco = (p, n = 1) => inLitri(p) ? (daDama(p) ? (+n === 1 ? 'dama' : 'dame') : (+n === 1 ? 'tanica' : 'taniche')) : (+n === 1 ? 'sacco' : 'sacchi');
const Nome = s => s.charAt(0).toUpperCase() + s.slice(1);
const fmtSacchi = (n, p) => `${fmtNum(n)} ${nomeSacco(p, n)}`;
function beep() {
  try { if (navigator.vibrate) navigator.vibrate(40); } catch (e) { }
  try {
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return;
    beep.ctx = beep.ctx || new A();
    const o = beep.ctx.createOscillator(), g = beep.ctx.createGain();
    o.frequency.value = 1320; g.gain.value = 0.06; o.connect(g); g.connect(beep.ctx.destination);
    o.start(); o.stop(beep.ctx.currentTime + 0.07);
  } catch (e) { }
}

/* =========================================================
   Dati (IndexedDB) – tutto in memoria, scrittura immediata
   ========================================================= */
const DB_NAME = 'spesasfusa-magazzino';
const STORES = ['fornitori', 'prodotti', 'lotti', 'ordini', 'sprechi', 'vendite', 'chiusure', 'fatture', 'spese', 'pacchi', 'meta'];
const DATI = ['fornitori', 'prodotti', 'lotti', 'ordini', 'sprechi', 'vendite', 'chiusure', 'fatture', 'spese', 'pacchi'];   // archivi salvati nel backup
let db;
const S = { fornitori: new Map(), prodotti: new Map(), lotti: new Map(), ordini: new Map(), sprechi: new Map(), vendite: new Map(), chiusure: new Map(), fatture: new Map(), spese: new Map(), pacchi: new Map(), meta: {}, coda: new Map() };

function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 7);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const s of STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: s === 'meta' ? 'key' : 'id' });
      if (!d.objectStoreNames.contains('coda')) d.createObjectStore('coda', { keyPath: 'k' });   // modifiche da mandare agli altri dispositivi
    };
    r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); location.reload(); }; res(d); };
    r.onerror = () => rej(r.error);
  });
}
function tx(store, fn) {
  return new Promise((res, rej) => {
    const t = db.transaction(store, 'readwrite');
    fn(t.objectStore(store));
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('Scrittura annullata'));
  });
}
function getAll(store) {
  return new Promise((res, rej) => {
    const r = db.transaction(store, 'readonly').objectStore(store).getAll();
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function loadAll() {
  for (const s of DATI) S[s] = new Map((await getAll(s)).map(o => [o.id, o]));
  S.meta = {}; (await getAll('meta')).forEach(m => { S.meta[m.key] = m.value; });
  S.coda = new Map((await getAll('coda')).map(e => [e.k, e]));
  for (const k of S.coda.keys()) if (k > ultimoK) ultimoK = k;
}
/* ANNULLA L'ULTIMA MODIFICA: ogni azione di chi usa l'app (un tocco, un tasto, una scansione) è un gruppo;
   per ogni scrittura del gruppo si ricorda com'era prima e com'è dopo, così «Annulla» la rimette com'era
   (e «Rifai» la ripete). Le scritture fatte all'avvio o ricevute dagli altri dispositivi non contano. */
const ANN = { pila: [], rifare: null, gruppo: 0, applico: false };
['pointerdown', 'keydown'].forEach(t => document.addEventListener(t, e => { if (!(e.target.closest && e.target.closest('#undoBtn'))) ANN.gruppo++; }, true));
const copia = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o));
function ricorda(store, prima, dopo) {
  if (ANN.applico || !ANN.gruppo) return;
  const id = (dopo || prima || {}).id; if (id == null) return;
  let v = ANN.pila[ANN.pila.length - 1];
  if (!v || v.gruppo !== ANN.gruppo) { v = { gruppo: ANN.gruppo, voci: new Map() }; ANN.pila.push(v); if (ANN.pila.length > 30) ANN.pila.shift(); }
  const k = store + '~' + id, x = v.voci.get(k);
  if (x) x.dopo = copia(dopo); else v.voci.set(k, { store, id, prima: copia(prima), dopo: copia(dopo) });
  ANN.rifare = null;
  aggiornaUndo();
}
function aggiornaUndo() { const bt = document.getElementById('undoBtn'); if (bt) bt.hidden = !ANN.pila.length; }
/* ogni scrittura passa da qui: con la sincronizzazione attiva, la modifica entra nella coda
   nella stessa transazione, così non si perde nemmeno se l'app si chiude subito dopo */
async function save(store, obj) {
  const prev = S[store].get(obj.id);
  ricorda(store, prev, obj);
  S[store].set(obj.id, obj);
  const q = codaPer(store, [[prev, obj]]);
  await txConCoda(store, s => s.put(obj), q);
  if (store === 'vendite') venditeToccate([[prev, obj]]);   // spesa di un cliente corretta dopo la chiusura (dalla 1.35.0)
  if (store === 'prodotti') rebuildCodeIndex();
  if (store === 'lotti') dopoLotti([[prev, obj]]);
}
async function saveMany(store, arr) {
  const coppie = arr.map(o => [S[store].get(o.id), o]);
  coppie.forEach(([a, b]) => ricorda(store, a, b));
  arr.forEach(o => S[store].set(o.id, o));
  const q = codaPer(store, coppie);
  await txConCoda(store, s => arr.forEach(o => s.put(o)), q);
  if (store === 'vendite') venditeToccate(coppie);
  if (store === 'prodotti') rebuildCodeIndex();
  if (store === 'lotti') dopoLotti(coppie);
}
async function remove(store, id) {
  const prev = S[store].get(id);
  if (prev) ricorda(store, prev, undefined);
  S[store].delete(id);
  const q = prev && syncAttiva() && SYNC_STORES.includes(store) ? [voceCoda({ st: store, id, del: true })] : [];
  await txConCoda(store, s => s.delete(id), q);
  if (store === 'vendite' && prev) venditeToccate([[prev, undefined]]);
  if (store === 'prodotti') rebuildCodeIndex();
  if (store === 'lotti' && prev) dopoLotti([[prev, undefined]]);
}
/* scorta minima: quando la merce di un prodotto SCENDE fino alla soglia (vendita, spreco, esaurito…),
   il prodotto va da solo nell'ordine da preparare. Solo nel momento in cui la soglia si passa:
   un prodotto mai contato (0 in negozio) non fa scattare niente, e le modifiche ricevute
   dagli altri dispositivi non passano da qui (così non si ordina due volte). */
function dopoLotti(coppie) {
  const c = l => l && l.stato === 'attivo' ? (+l.quantita || 0) : 0;
  const delta = new Map();
  for (const [prev, obj] of coppie) { const pid = (obj || prev).prodottoId; delta.set(pid, (delta.get(pid) || 0) + c(obj) - c(prev)); }
  for (const [pid, d] of delta) {
    const dopo = giacenza(pid);
    if (d < 0) controllaScorta(pid, r3(dopo - d), dopo);
    else if (d > 0 && (S.meta.riordinoTolti || {})[pid]) { const s = sogliaScorta(prodotto(pid)); if (s == null || dopo > s) setTimeout(() => segnaTolto(pid, false), 0); }
  }
}
async function removeMany(store, ids) {
  const prev = ids.map(id => S[store].get(id)).filter(Boolean);
  prev.forEach(p => ricorda(store, p, undefined));
  ids.forEach(id => S[store].delete(id));
  const q = syncAttiva() && SYNC_STORES.includes(store) ? prev.map(p => voceCoda({ st: store, id: p.id, del: true })) : [];
  await txConCoda(store, s => ids.forEach(id => s.delete(id)), q);
  if (store === 'vendite') venditeToccate(prev.map(x => [x, undefined]));
  if (store === 'prodotti') rebuildCodeIndex();
}
async function setMeta(key, value) {
  if (key === 'settings') ricorda('meta', { id: key, value: S.meta[key] }, { id: key, value });
  S.meta[key] = value;
  const q = syncAttiva() && SYNC_META.includes(key) ? [voceCoda({ st: 'meta', id: key, set: { value } })] : [];
  await txConCoda('meta', s => s.put({ key, value }), q);
}
function txConCoda(store, fn, coda) {
  if (!coda.length) return tx(store, fn);
  coda.forEach(e => S.coda.set(e.k, e));
  return new Promise((res, rej) => {
    const t = db.transaction([store, 'coda'], 'readwrite');
    fn(t.objectStore(store));
    const c = t.objectStore('coda'); coda.forEach(e => c.put(e));
    t.oncomplete = () => { res(); syncPresto(); };
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('Scrittura annullata'));
  });
}
/* cosa è cambiato in un record: solo i campi diversi; per le confezioni la quantità va come differenza */
let ultimoK = 0;
const voceCoda = e => { ultimoK = Math.max(Date.now() * 1000, ultimoK + 1); return { k: ultimoK, ...e }; };
function codaPer(store, coppie) {
  if (!syncAttiva() || !SYNC_STORES.includes(store)) return [];
  const out = [];
  for (const [prev, obj] of coppie) {
    const set = {}; let dq = 0, n = 0;
    const chiavi = new Set([...Object.keys(obj), ...(prev ? Object.keys(prev) : [])]);
    for (const k of chiavi) {
      if (k[0] === '_') continue;    // campi solo di questo dispositivo
      if (store === 'lotti' && k === 'quantita') { dq = r3((+obj.quantita || 0) - (prev ? +prev.quantita || 0 : 0)); continue; }
      const a = prev ? prev[k] : undefined, b = obj[k];
      if (!prev || JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) { set[k] = b ?? null; n++; }
    }
    if (n || dq) out.push(voceCoda({ st: store, id: obj.id, set, dq }));
  }
  return out;
}

const DEFAULT_SETTINGS = { soglie: { preferibilmente: [7, 15, 30], entro: [2, 5, 10] }, negozio: 'La Spesa Sfusa', avanzoSfuso: 5, scortaMin: 3 };
function settings() {
  const s = S.meta.settings || {};
  return { negozio: s.negozio || DEFAULT_SETTINGS.negozio, soglie: Object.assign({}, DEFAULT_SETTINGS.soglie, s.soglie || {}), avanzoSfuso: s.avanzoSfuso ?? DEFAULT_SETTINGS.avanzoSfuso, scortaMin: s.scortaMin ?? DEFAULT_SETTINGS.scortaMin,
    catSoloUscite: Array.isArray(s.catSoloUscite) ? s.catSoloUscite : ['Frutta e verdura'], fornSoloUscite: Array.isArray(s.fornSoloUscite) ? s.fornSoloUscite : [] };
}
/* SOLO USCITE (dalla 1.33.0): per alcune categorie (di base Frutta e verdura; poi quella della bottega) non si registrano
   arrivi e inventario. Al banco (e in cucina, e negli sprechi) si scansionano solo le uscite con le quantità:
   non toccano confezioni, niente «non risultava in negozio», niente ordini automatici, scadenze e inventario.
   Le confezioni registrate prima restano salvate ma non contano finché la categoria è «solo uscite». */
/* per categoria (Frutta e verdura) o per fornitore (dalla 1.33.1: «Nostra produzione») */
const regolaSU = () => { const st = settings(); return { cat: new Set(st.catSoloUscite), forn: new Set(st.fornSoloUscite) }; };
const catSoloUscite = () => regolaSU().cat;
const soloUscite = (p, r = regolaSU()) => !!p && (r.cat.has((p.categoria || '').trim()) || (!!p.fornitoreId && r.forn.has(p.fornitoreId)));
const perSoloUscite = p => p && regolaSU().forn.has(p.fornitoreId) ? `i prodotti di «${nomeForn(p.fornitoreId)}»` : `«${catDi(p)}»`;
/* il fornitore «Nostra produzione» (o con «Produzione interna»): si spunta da solo, una volta; poi si cambia nella sua scheda */
const RE_NOSTRA = /nostr[aeio]\s+produzion|produzion[ei]\s+(propri|intern|nostr)/i;
async function soloUsciteNostra() {
  if (S.meta.soloUsciteNostra) return false;
  if (Array.isArray((S.meta.settings || {}).fornSoloUscite)) { await setMeta('soloUsciteNostra', todayISO()); return false; }   // già scelto (anche da un altro telefono)
  const st = settings(), fs = new Set(st.fornSoloUscite), nuovi = [...S.fornitori.values()].filter(f => (RE_NOSTRA.test(f.nome) || f.metodo === 'interno') && !fs.has(f.id));
  if (nuovi.length) { nuovi.forEach(f => fs.add(f.id)); await setMeta('settings', { ...(S.meta.settings || {}), fornSoloUscite: [...fs] }); await togliAutoSoloUscite(); }
  await setMeta('soloUsciteNostra', todayISO());
  if (nuovi.length) toast(`Solo uscite per i prodotti di «${nuovi.map(f => f.nome).join('», «')}»: niente arrivi, al banco si scrive la quantità`, { ms: 7000 });
  return nuovi.length > 0;
}
/* sfuso: quanto può restare in un sacco (polvere, pesate) prima di considerarlo finito */
function tolleranza(p) { return isSfuso(p) && p.pesoSacco ? r3(p.pesoSacco * settings().avanzoSfuso / 100) : 0; }

/* ---------- indici e calcoli ---------- */
let codeIndex = new Map();
function rebuildCodeIndex() { codeIndex = new Map(); for (const p of S.prodotti.values()) for (const c of (p.codici || [])) codeIndex.set(String(c), p.id); }
const prodotto = id => S.prodotti.get(id);
const fornitore = id => S.fornitori.get(id);
const nomeForn = id => { const f = fornitore(id); return f ? f.nome : 'Senza fornitore'; };
function byCode(code) { const id = codeIndex.get(String(code)); return id ? prodotto(id) : null; }
const lottiAttivi = () => { const r = regolaSU(), c = r.cat.size || r.forn.size; return [...S.lotti.values()].filter(l => l.stato === 'attivo' && !(c && soloUscite(S.prodotti.get(l.prodottoId), r))); };
function soglie(tipo) { const s = settings().soglie; return s[tipo] || s.preferibilmente; }
function fascia(l) {
  if (!l.scadenza) return 'nessuna';
  const d = daysUntil(l.scadenza);
  const p = prodotto(l.prodottoId);
  const [a, b, c] = soglie(p ? p.tipoScadenza : 'preferibilmente');
  if (d < 0) return 'scaduto';
  if (d <= a) return 'rosso';
  if (d <= b) return 'arancio';
  if (d <= c) return 'giallo';
  return 'ok';
}
const ordineAperto = fid => [...S.ordini.values()].find(o => o.fornitoreId === fid && o.stato === 'aperto');
const ordiniInviati = () => [...S.ordini.values()].filter(o => o.stato === 'inviato').sort((a, b) => (a.inviato || '').localeCompare(b.inviato || ''));
function ultimoOrdine(pid) {
  let best = null;
  for (const o of S.ordini.values()) {
    if (o.stato === 'aperto' || !o.inviato) continue;
    const r = o.righe.find(r => r.prodottoId === pid);
    if (r && (!best || o.inviato > best.data)) best = { qta: r.qta, data: o.inviato };
  }
  return best;
}
const giacenza = pid => r3(lottiAttivi().filter(l => l.prodottoId === pid).reduce((s, l) => s + (+l.quantita || 0), 0));
const nameNorm = new WeakMap();
function cerca(q, { fornitoreId = '', limit = 60, soloSenzaCodice = false, soloSfuso = false, categoria = '' } = {}) {
  const nq = norm(q), words = nq ? nq.split(' ') : [], code = String(q || '').trim();
  const out = [];
  for (const p of S.prodotti.values()) {
    if (fornitoreId && p.fornitoreId !== fornitoreId) continue;
    if (soloSenzaCodice && (p.codici || []).length) continue;
    if (soloSfuso && !p.sfuso) continue;
    if (categoria && (catDi(p) || SENZA_CAT) !== categoria) continue;
    if (!words.length) { out.push([p, 1]); continue; }
    if (code && (p.codici || []).includes(code)) { out.push([p, -1]); continue; }
    let n = nameNorm.get(p); if (!n) { n = norm(p.nome); nameNorm.set(p, n); }
    if (words.every(w => n.includes(w))) out.push([p, n.startsWith(words[0]) ? 0 : 1]);
  }
  out.sort((a, b) => a[1] - b[1] || a[0].nome.localeCompare(b[0].nome, 'it'));
  return { total: out.length, items: out.slice(0, limit).map(x => x[0]) };
}

/* =========================================================
   Interfaccia: messaggi, finestre, conferme
   ========================================================= */
let toastTimer;
function toast(msg, { err = false, action = null, ms = 3200 } = {}) {
  const t = $('#toast');
  t.className = err ? 'err' : '';
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}`;
  t.hidden = false;
  if (action) t.querySelector('button').onclick = () => { t.hidden = true; action.run(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, action ? 6500 : (err ? 4500 : ms));
}
const modal = $('#modal');
let modalScan = null, modalOnClose = null;
function openModal(html, mount, { onScan = null, onClose = null } = {}) {
  stopCamera();
  const prev = modalOnClose; modalOnClose = null; if (prev) prev();
  $('#modalBody').innerHTML = html;
  modalScan = onScan; modalOnClose = onClose;
  if (!modal.open) modal.showModal();
  const corpo = $('#modalBody'); corpo.setAttribute('tabindex', '-1'); corpo.focus({ preventScroll: true });
  if (mount) mount(corpo);
}
/* la pulizia è immediata: l'evento "close" del browser arriva dopo e non deve
   cancellare una finestra aperta subito dopo (es. collega codice → scheda rapida) */
function pulisciModal() {
  stopCamera(); $('#modalBody').innerHTML = ''; modalScan = null;
  const cb = modalOnClose; modalOnClose = null; if (cb) cb();
  if (SYNC.ridisegna) setTimeout(() => { if (SYNC.ridisegna && !modal.open) aggiornaVista(); }, 0);
}
function closeModal() {
  if (modal.open) modal.close();
  pulisciModal();
}
modal.addEventListener('close', () => { if (modal.open) return; if ($('#modalBody').innerHTML) pulisciModal(); });
modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
const mhead = title => `<div class="modal-head"><h2>${esc(title)}</h2><button class="modal-close" type="button" data-act="close-modal" aria-label="Chiudi">×</button></div>`;
function confirmBox(text, { ok = 'Conferma', danger = false, title = 'Conferma' } = {}) {
  return new Promise(res => {
    let done = false;
    openModal(`${mhead(title)}<p>${esc(text)}</p>
      <div class="btn-grid" style="grid-template-columns:1fr 1fr"><button class="btn" type="button" data-x="no">Annulla</button><button class="btn ${danger ? 'danger' : 'primary'}" type="button" data-x="ok">${esc(ok)}</button></div>`,
      b => {
        b.querySelector('[data-x=no]').onclick = () => { done = true; closeModal(); res(false); };
        b.querySelector('[data-x=ok]').onclick = () => { done = true; closeModal(); res(true); };
      }, { onClose: () => { if (!done) res(false); } });
  });
}

/* due scelte; risolve true (si), false (no) o null (finestra chiusa) */
function dividiModal({ v, sac, lit, base, cont }) {   // → litri/kg per cui dividere, false = è già al litro/kg, null = chiusa
  const u = lit ? 'litri' : 'kg', di = cont === 'sacco' ? 'un sacco intero' : `una ${cont} intera`;
  return new Promise(res => {
    let done = false;
    openModal(`${mhead('Prezzo d\'acquisto')}<p>${esc(fmtEuro(v))} è il prezzo di ${esc(di)}? Scrivi quant${lit ? 'i litri' : 'i kg'} contiene e lo divido.</p>
      <label class="field">${lit ? 'Litri' : 'Kg'} ${cont === 'sacco' ? 'nel sacco' : 'nella ' + esc(cont)}<input type="text" inputmode="decimal" id="dvN" value="${sac ? fmtNum(sac) : ''}" placeholder="es. 7" autocomplete="off"></label>
      <div class="faint small" id="dvRis">&nbsp;</div>
      <div class="stack"><button class="btn primary block" type="button" data-x="si">Dividi</button><button class="btn block" type="button" data-x="no">No, è già al ${base}</button></div>`,
      b => {
        const i = b.querySelector('#dvN'), ris = () => { const n = parseNum(i.value); b.querySelector('#dvRis').textContent = n > 0 ? `${fmtEuro(v)} ÷ ${fmtNum(n)} ${u} = ${fmtEuro(Math.round(v / n * 10000) / 10000)} al ${base}` : '\u00a0'; };
        i.addEventListener('input', ris); ris(); setTimeout(() => { i.focus(); i.select(); }, 60);
        b.querySelector('[data-x=si]').onclick = () => { const n = parseNum(i.value); if (!(n > 0)) { toast(`Scrivi quant${lit ? 'i litri' : 'i kg'} contiene`, { err: true }); i.focus(); return; } done = true; closeModal(); res(n); };
        b.querySelector('[data-x=no]').onclick = () => { done = true; closeModal(); res(false); };
      }, { onClose: () => { if (!done) res(null); } });
  });
}
function sceltaBox(text, { si, no, title = 'Scegli' }) {
  return new Promise(res => {
    let done = false;
    openModal(`${mhead(title)}<p>${esc(text)}</p>
      <div class="stack"><button class="btn primary block" type="button" data-x="si">${esc(si)}</button><button class="btn block" type="button" data-x="no">${esc(no)}</button></div>`,
      b => {
        b.querySelector('[data-x=si]').onclick = () => { done = true; closeModal(); res(true); };
        b.querySelector('[data-x=no]').onclick = () => { done = true; closeModal(); res(false); };
      }, { onClose: () => { if (!done) res(null); } });
  });
}

/* =========================================================
   Lettore di codici a barre
   - lettore Bluetooth: si comporta come una tastiera e manda "Invio"
   - fotocamera: BarcodeDetector di Chrome per Android
   ========================================================= */
const SC = { chars: '', times: [], field: null, before: null, timer: null };
const tastiRicevuti = [];   // per la schermata "Prova del lettore"
function resetSC() { clearTimeout(SC.timer); SC.chars = ''; SC.times = []; SC.field = null; SC.before = null; }
function confermaScan() {
  const code = SC.chars, field = SC.field, before = SC.before;
  resetSC();
  if (field && before !== null) { field.value = before; field.dispatchEvent(new Event('input', { bubbles: true })); }
  onScan(code);
}
const isTextField = t => t && (t.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'file'].includes(t.type) || t.tagName === 'TEXTAREA' || t.isContentEditable);
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const now = performance.now();
  const field = isTextField(e.target) ? e.target : null;
  const prec = SC.times.length ? SC.times[SC.times.length - 1] : null;
  tastiRicevuti.push(`${e.key === 'Enter' ? '⏎' : e.key === 'Tab' ? '⇥' : e.key.length === 1 ? e.key : '[' + e.key + ']'}`);
  if (tastiRicevuti.length > 60) tastiRicevuti.shift();
  aggiornaDiagnosi();
  if (prec !== null && now - prec > 300) resetSC();
  if (e.key === 'Enter' || e.key === 'Tab') {
    const n = SC.chars.length;
    const avg = n > 1 ? (SC.times[n - 1] - SC.times[0]) / (n - 1) : 999;
    if (n >= 4 && (field ? avg < 80 : true)) { e.preventDefault(); e.stopPropagation(); confermaScan(); return; }
    resetSC(); return;
  }
  if (e.key && e.key.length === 1) {
    if (!SC.chars) { SC.field = field; SC.before = field ? field.value : null; }
    SC.chars += e.key; SC.times.push(now);
    if (!field) {
      e.preventDefault();
      // lettori che non mandano "Invio": se arrivano almeno 8 cifre e poi silenzio, è un codice
      clearTimeout(SC.timer);
      SC.timer = setTimeout(() => { if (/^\d{8,}$/.test(SC.chars)) confermaScan(); else resetSC(); }, 400);
    }
  }
}, true);
function aggiornaDiagnosi() {
  const el = document.getElementById('diagTasti');
  if (el) el.textContent = tastiRicevuti.join(' ') || '—';
}

let camStream = null, camTimer = null;
async function openCamera() {
  if (!('BarcodeDetector' in window)) { toast('Su questo dispositivo la fotocamera non legge i codici: usa il lettore o scrivi il codice', { err: true }); return; }
  const voluti = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'];
  let det;
  try {
    let sup = []; try { sup = await BarcodeDetector.getSupportedFormats(); } catch (e) { }
    const f = voluti.filter(x => sup.includes(x));
    det = f.length ? new BarcodeDetector({ formats: f }) : new BarcodeDetector();
  } catch (e) {
    try { det = new BarcodeDetector(); }
    catch (e2) { toast('La fotocamera di questo telefono non riesce a leggere i codici: usa "Scrivi codice"', { err: true }); return; }
  }
  openModal(`${mhead('Inquadra il codice a barre')}<div class="video-wrap"><video id="camVideo" playsinline muted></video></div>
    <div class="row"><p class="faint spacer" style="margin:0" id="camMsg">Tieni il codice dentro il riquadro, ben fermo e con buona luce.</p><button class="btn small" type="button" id="camTorch" hidden>Luce</button></div>
    <button class="btn block" type="button" data-act="scrivi-codice">Non legge? Scrivi il codice</button>`, async b => {
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }); }
    catch (e) { closeModal(); toast('Non riesco ad aprire la fotocamera: controlla i permessi di Chrome', { err: true }); return; }
    const v = b.querySelector('#camVideo');
    if (!v || !modal.open) { stream.getTracks().forEach(t => t.stop()); return; }
    camStream = stream;
    const track = stream.getVideoTracks()[0];
    try {
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      if (caps.focusMode && caps.focusMode.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
      if (caps.torch) {
        const tb = b.querySelector('#camTorch'); let on = false; tb.hidden = false;
        tb.onclick = async () => { on = !on; try { await track.applyConstraints({ advanced: [{ torch: on }] }); tb.textContent = on ? 'Spegni luce' : 'Luce'; } catch (e) { } };
      }
    } catch (e) { }
    v.srcObject = stream; await v.play().catch(() => { });
    let ultimo = null, volte = 0;
    const inizio = Date.now();
    const tick = async () => {
      if (camStream && Date.now() - inizio > 9000) { const m = b.querySelector('#camMsg'); if (m) m.textContent = 'Non riesco a leggerlo: prova ad avvicinarti o allontanarti un po\', con più luce. Oppure scrivi il codice.'; }
      if (!camStream) return;
      try {
        const r = await det.detect(v);
        if (!camStream) return;
        if (r && r.length) {
          const code = r[0].rawValue;
          if (code === ultimo) volte++; else { ultimo = code; volte = 1; }
          if (volte >= 2) { closeModal(); onScan(code); return; }   // stesso codice letto due volte: niente letture sbagliate
        }
      } catch (e) { }
      camTimer = setTimeout(tick, 120);
    };
    tick();
  });
}
function stopCamera() { clearTimeout(camTimer); if (camStream) { camStream.getTracks().forEach(t => t.stop()); camStream = null; } }

let ultimoCodice = '';
document.addEventListener('pointerdown', e => { const t = $('#toast'); if (!t.hidden && !t.contains(e.target)) t.hidden = true; }, true);
function onScan(code) {
  code = String(code || '').trim();
  if (!code) return;
  $('#toast').hidden = true;
  ultimoCodice = code;
  beep();
  if (codiceTessera(code) && current.name !== 'impostazioni' && current.name !== 'regole') {   // tessera dell'app clienti (dalla 1.34.0): vale solo al Banco (e nelle Regole dei punti, per le tessere di prova)
    if (current.name !== 'banco') { toast('È una tessera cliente: si scansiona al Banco, in Vendita'); return; }
    if (modal.open && modalScan && modalScan.accettaTessera) { modalScan(code); return; }
    if (modal.open) closeModal();
    bancoScan(code); return;
  }
  if (modal.open && modalScan) { modalScan(code); return; }
  if (modal.open) closeModal();
  if (current.onScan) { current.onScan(code); return; }
  scanGenerico(code);
}
function scanGenerico(code) {
  const p = byCode(code);
  if (p) schedaRapida(p); else collegaCodice(code, schedaRapida);
}
function scriviCodice() {
  openModal(`${mhead('Scrivi il codice')}
    <label class="field">Numeri sotto il codice a barre<input type="text" inputmode="numeric" id="mCode" autocomplete="off"></label>
    <button class="btn primary block" type="button" id="mCodeOk">Cerca</button>`, b => {
    const i = b.querySelector('#mCode'); i.focus();
    const go = () => { const v = i.value.trim(); if (v.length < 4) { toast('Scrivi almeno 4 cifre', { err: true }); return; } closeModal(); onScan(v); };
    b.querySelector('#mCodeOk').onclick = go;
    i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  });
}

/* ---------- scegliere un prodotto / collegare un codice ---------- */
function rigaProdotto(p, act) {
  const g = giacenza(p.id);
  return `<button class="item" type="button" data-act="${act}" data-id="${esc(p.id)}">
    <div class="main"><div class="name">${esc(p.nome)}</div>
    <div class="sub">${esc(nomeForn(p.fornitoreId))}${p.formato ? ' · ' + esc(p.formato) : ''}${g ? ' · in negozio ' + fq(p, g) : ''}</div></div>
    ${p.sfuso ? '<span class="tag sfuso">sfuso</span>' : ''}${(p.codici || []).length ? '<span class="tag ok">codice</span>' : ''}</button>`;
}
function pickerModal({ title, intro = '', code = null, onPick, q0 = '', fornitoreId = '', nomeNuovo = null }) {
  let q = q0;
  const draw = b => {
    const res = cerca(q, { limit: 40 });
    b.querySelector('#pkList').innerHTML = res.items.length
      ? res.items.map(p => rigaProdotto(p, 'pk-pick')).join('') + (res.total > res.items.length ? `<div class="item faint">Altri ${res.total - res.items.length}: scrivi di più per restringere</div>` : '')
      : `<div class="empty">Nessun prodotto trovato.</div>`;
  };
  openModal(`${mhead(title)}${intro}
    <input type="search" id="pkQ" placeholder="Cerca per nome, es. mozzarella bufala" autocomplete="off" value="${esc(q0)}">
    <div class="list" id="pkList"></div>
    <button class="btn block" type="button" id="pkNew">Nuovo</button>`, b => {
    const i = b.querySelector('#pkQ');
    i.addEventListener('input', () => { q = i.value; draw(b); });
    draw(b);
    b.querySelector('#pkList').addEventListener('click', async e => {
      const el = e.target.closest('[data-act=pk-pick]'); if (!el) return;
      e.stopPropagation();
      const p = prodotto(el.dataset.id);
      if (code) {
        const prima = byCode(code);
        if (prima && prima.id !== p.id) await save('prodotti', { ...prima, codici: (prima.codici || []).filter(c => c !== code) });
        const np = { ...p, codici: [...new Set([...(p.codici || []), code])] };
        await save('prodotti', np); closeModal(); toast(`Codice collegato a ${np.nome}`); onPick(np);
      } else { closeModal(); onPick(p); }
    });
    b.querySelector('#pkNew').onclick = () => nuovoProdottoModal({ code, nome: nomeNuovo || q, fornitoreId, onDone: onPick });
    setTimeout(() => i.focus(), 50);
  }, { onScan: c => { const p = byCode(c); closeModal(); if (p) onPick(p); else collegaCodice(c, onPick); } });
}
function collegaCodice(code, onPick) {
  if (codiceTessera(code)) { toast('È una tessera cliente: non si collega a un prodotto', { err: true }); return; }
  pickerModal({
    title: 'Codice nuovo', code, onPick,
    intro: `<div class="notice"><span>Il codice <b>${esc(code)}</b> non è ancora collegato a un prodotto. Cerca il prodotto qui sotto: la prossima volta lo riconosco da solo.</span></div>`
  });
}
function nuovoProdottoModal({ code = null, nome = '', fornitoreId = '', onDone }) {
  const forn = [...S.fornitori.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
  const last = fornitoreId || S.meta.ultimoFornitore || '';
  openModal(`${mhead('Nuovo prodotto')}
    ${code ? `<div class="faint">Codice: ${esc(code)}</div>` : ''}
    <label class="field">Nome<input type="text" id="npNome" value="${esc(maiuscolo(nome))}" autocomplete="off" autocapitalize="characters" data-maiusc></label>
    <label class="field">Fornitore<select id="npForn"><option value="">— scegli —</option>${forn.map(f => `<option value="${esc(f.id)}" ${f.id === last ? 'selected' : ''}>${esc(f.nome)}</option>`).join('')}</select></label>
    <label class="field">Formato <span class="hint">es. 500 g, 1 l, 6 pz</span><input type="text" id="npFormato" autocomplete="off" autocapitalize="characters" data-maiusc></label>
    <div class="field" id="npCatBox">Categoria <span class="hint">proposta dall'app: tocca quella giusta</span><div class="chips" id="npCatProp"></div>${campoCategoria('npCat', '')}</div>
    <label class="field">Tipo di scadenza<select id="npTipo"><option value="preferibilmente">Preferibilmente entro (secchi, conserve)</option><option value="entro">Da consumarsi entro (freschi)</option></select></label>
    <label class="check"><input type="checkbox" id="npSfuso"> Sfuso (a peso, alla spina o a pezzo)</label>
    <div class="stack" id="npSaccoBox" hidden>
      ${campoUnita('npUnita', 'kg')}
      <label class="field" data-sacco-campo><span data-sacco-lab>${testoSacco('kg')}</span> <span class="hint" data-sacco-hint>${hintSacco('kg')}</span><input type="text" inputmode="decimal" id="npSacco" autocomplete="off"></label>
    </div>
    ${code ? '' : `<label class="check"><input type="checkbox" id="npCrea"> Non ha il codice a barre: crealo e fai le etichette</label>${sceltaDopoCodice('npDopo', true)}`}
    <button class="btn primary block" type="button" id="npSave">Crea</button>`, b => {
    const cr = b.querySelector('#npCrea'); if (cr) cr.addEventListener('change', () => { b.querySelector('#npDopo').hidden = !cr.checked; });
    b.querySelector('#npNome').focus();
    let catToccata = false;
    const proponi = () => {   // le proposte cambiano col nome e col fornitore, finché non se ne sceglie una
      const prop = proposteCategoria(maiuscolo(b.querySelector('#npNome').value), b.querySelector('#npForn').value), sel = b.querySelector('#npCatSel');
      if (!catToccata) mettiCat(sel, prop.length ? prop[0].c : '');
      b.querySelector('#npCatProp').innerHTML = chipsCategoria(prop, sel.value, 'data-np-cat') || '<span class="faint small">Nessuna proposta: scegli dall\'elenco.</span>';
    };
    b.querySelector('#npNome').addEventListener('input', proponi); b.querySelector('#npForn').addEventListener('change', proponi);
    b.querySelector('#npCatProp').addEventListener('click', e => { const c = e.target.closest('[data-np-cat]'); if (!c) return; catToccata = true; mettiCat(b.querySelector('#npCatSel'), c.dataset.npCat); b.querySelector('#npCat').hidden = true; proponi(); });
    b.querySelector('#npCatSel').addEventListener('change', () => { catToccata = true; proponi(); });
    proponi();
    b.querySelector('#npSfuso').addEventListener('change', e => { b.querySelector('#npSaccoBox').hidden = !e.target.checked; const c = b.querySelector('#npCrea'); if (c) { c.checked = e.target.checked; b.querySelector('#npDopo').hidden = !c.checked; } });
    b.querySelector('#npUnita').addEventListener('change', e => aggiornaTestiSacco(b, e.target.value));
    b.querySelector('#npSave').onclick = async () => {
      const n = maiuscolo(b.querySelector('#npNome').value.replace(/\s+/g, ' ').trim());
      if (!n) { toast('Scrivi il nome del prodotto', { err: true }); return; }
      const fid = b.querySelector('#npForn').value;
      const sf = b.querySelector('#npSfuso').checked, un = sf ? b.querySelector('#npUnita').value : undefined, sacco = un === 'pz' ? null : parseNum(b.querySelector('#npSacco').value);
      const crea = !code && b.querySelector('#npCrea').checked, dopo = dopoScelto(b, 'npDopo');
      const codici = code ? [code] : crea ? [await codiceInterno()] : [];
      const cat = categoriaScelta(b, 'npCat') || '';
      const p = { id: uid('p'), nome: n, fornitoreId: fid, categoria: cat, formato: maiuscolo(b.querySelector('#npFormato').value.trim()), prezzoAcquisto: null, iva: (ivaFornitore(fid) || {}).iva ?? null, prezzoVendita: null, prezzoManuale: null, ricarico: 50, codici, tipoScadenza: b.querySelector('#npTipo').value, note: '', origine: 'Creato nell\'app', sfuso: sf, unita: un, pesoSacco: sf && sacco > 0 ? sacco : null };
      if (code) { const prima = byCode(code); if (prima) await save('prodotti', { ...prima, codici: prima.codici.filter(c => c !== code) }); }
      await save('prodotti', p); if (fid) await setMeta('ultimoFornitore', fid);
      closeModal(); toast(`Creato: ${p.nome}${cat ? ' · ' + cat : ''}`); onDone && onDone(p);
      if (crea) etichettaPronta(p.id, null, dopo);
    };
  });
}
/* campi dello sfuso, uguali nel nuovo prodotto e nella scheda */
const campoUnita = (id, u) => `<label class="field">Si vende<select id="${id}">${[['kg', 'al kg'], ['etto', "all'etto"], ['l', 'al litro (olio, detersivi alla spina…)'], ['pz', 'al pezzo']].map(([v, t]) => `<option value="${v}" ${u === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
const testoSacco = u => u === 'l' ? 'Litri della dama o tanica' : 'Peso del sacco in kg';
const hintSacco = u => u === 'l' ? 'come arriva dal fornitore, es. 5 o 10' : 'come arriva dal fornitore, es. 5 · 1 per la frutta secca';
function aggiornaTestiSacco(b, u) {
  $$('[data-sacco-campo]', b).forEach(x => { x.hidden = u === 'pz'; });   // al pezzo: niente peso del sacco
  $$('[data-sacco-lab]', b).forEach(x => { x.textContent = testoSacco(u); });
  $$('[data-sacco-hint]', b).forEach(x => { x.textContent = hintSacco(u); });
}
/* etichetta da stampare subito dopo aver creato il codice: si apre la finestra di stampa,
   oppure, se c'è già un'altra finestra aperta (banco, arrivi), un avviso con «Stampa» */
/* appena creato il codice (dalla 1.31.0) si sceglie: «Stampo subito» o «Nei fogli da stampare» (si stampano dopo, tutte insieme).
   La scelta si ricorda su questo telefono e vale anche dove non c'è la domanda (arrivi, «Crea il codice per un prodotto…») */
const dopoCodice = () => S.meta.etiDopoCodice === 'fogli' ? 'fogli' : 'subito';
const sceltaDopoCodice = (id, nascosta = false) => `<div class="field eti-dopo" id="${id}"${nascosta ? ' hidden' : ''}><span class="small" style="font-weight:600">Le etichette</span>
  <div class="segmented">${[['subito', 'Stampo subito'], ['fogli', 'Nei fogli da stampare']].map(([v, t]) => `<button type="button" data-act="eti-dopo" data-dopo="${v}" class="${dopoCodice() === v ? 'on' : ''}" aria-pressed="${dopoCodice() === v}">${t}</button>`).join('')}</div></div>`;
const dopoScelto = (b, id) => { const x = b && b.querySelector(`#${id} [data-dopo].on`); return x ? x.dataset.dopo : dopoCodice(); };
let etiPronta = { id: null, t: 0 };
function etichettaPronta(pid, copie = null, modo = dopoCodice()) {
  if (etiPronta.id === pid && Date.now() - etiPronta.t < 2000) return;   // già in arrivo (per esempio prodotto nuovo creato dalla scelta)
  etiPronta = { id: pid, t: Date.now() };
  setTimeout(async () => {
    const p = prodotto(pid); if (!p) return;
    const n = copie ?? copieIniziali(p);
    const apri = () => stampaModal([p.id], { titolo: p.sfuso ? 'Etichetta pronta' : 'Etichette pronte', copie: { [p.id]: n } });
    if (modo === 'fogli') {
      await mettiInCoda({ [p.id]: Math.max(n, inCodaEti(p.id)) });
      if (['etichette', 'prodotto', 'fornitore', 'home', 'catalogo'].includes(current.name) && !modal.open) { if (current.name === 'prodotto') aggiornaCodici(); else render(); }
      toast(`Codice creato · ${testoScelte(n)} nei fogli da stampare`, { ms: 8000, action: { label: 'Stampa ora', run: apri } });
    } else if (modal.open) toast(`Codice creato per ${p.nome}`, { ms: 8000, action: { label: 'Stampa etichette', run: apri } });
    else apri();
  }, 350);
}
/* quante etichette proporre: una per lo sfuso (il contenitore), una per pezzo in negozio per gli altri */
const copieIniziali = p => p.sfuso ? 1 : Math.min(48, Math.max(1, Math.round(giacenza(p.id)) || 1));
/* codice creato dall'app (29…): il prodotto non ha il codice del produttore e si riconosce dall'etichetta */
const codiceNegozio = p => ((p && p.codici) || []).find(c => /^29\d{11}$/.test(c)) || null;
async function creaCodiceEStampa(p, copie = null, modo = dopoCodice()) {
  if (!p) return;
  if (!(p.codici || []).length) { await save('prodotti', { ...p, codici: [await codiceInterno()] }); toast('Codice creato'); }
  if (current.name === 'prodotto') aggiornaCodici(); else render();
  etichettaPronta(p.id, copie, modo);
}
function schedaRapida(p) {
  const lotti = lottiAttivi().filter(l => l.prodottoId === p.id).sort((a, b) => (a.scadenza || '9').localeCompare(b.scadenza || '9'));
  const u = ultimoOrdine(p.id);
  openModal(`${mhead(p.nome)}
    <div class="faint">${esc(nomeForn(p.fornitoreId))}${p.formato ? ' · ' + esc(p.formato) : ''}${p.sfuso ? ' · sfuso' + (sfusoPezzi(p) ? ' a pezzo' : '') + (isSfuso(p) && p.pesoSacco ? `, ${nomeSacco(p, 2)} da ${fmtSf(p, p.pesoSacco)}` : '') : ''}</div>
    ${soloUscite(p) ? `<div class="notice green"><span><b>Solo uscite</b>: per ${esc(perSoloUscite(p))} non si registrano arrivi e inventario. Al banco si scansionano le vendite.</span></div>`
      : lotti.length ? `<div class="list">${lotti.map(l => rigaConfezione(l)).join('')}</div>` : '<div class="faint">Nessuna confezione registrata in negozio.</div>'}
    ${u ? `<div class="faint">Ultimo ordine: ${fmtOrd(p, u.qta)} il ${fmtDate(u.data)}</div>` : ''}
    <div class="stack">
      ${soloUscite(p) ? '' : `<div class="btn-grid" style="grid-template-columns:1fr 1fr"><button class="btn primary" type="button" data-act="sr-carico" data-id="${esc(p.id)}">Arrivo merce</button><button class="btn primary" type="button" data-act="sr-inventario" data-id="${esc(p.id)}">Inventario</button></div>`}
      <div class="btn-grid" style="grid-template-columns:1fr 1fr"><button class="btn" type="button" data-act="sr-ordina" data-id="${esc(p.id)}">Aggiungi all'ordine</button><button class="btn" type="button" data-act="sr-cucina" data-id="${esc(p.id)}">Per la cucina</button></div>
      <a class="btn ghost block" href="#prodotto/${encodeURIComponent(p.id)}" data-act="close-modal-link">Apri la scheda</a>
    </div>`);
}

const ICO_MATITA = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
function rigaConfezione(l, { arrivo = false, togli = false } = {}) {
  return `<div class="item" style="flex-wrap:wrap"><div class="main tappable" style="flex:1 1 60%" data-act="lot-modifica" data-id="${esc(l.id)}" role="button" tabindex="0"><div class="name">${l.scadenza ? 'Scade ' + fmtDate(l.scadenza) : 'Senza scadenza'} · ${fq(prodotto(l.prodottoId), l.quantita)}</div>
    <div class="sub">${l.scadenza ? relDays(daysUntil(l.scadenza)) : 'tocca Modifica per scrivere la data'}${arrivo && l.arrivo ? ' · ' + ({ inventario: 'contato', reso: 'reso del cliente' }[l.origine] || 'arrivato') + ' il ' + fmtDate(l.arrivo) : ''}${l.gestito ? ' · ' + esc(l.nota || 'gestito') : ''}</div></div>
    <div class="conf-acts">
      <button class="btn small" type="button" data-act="lot-modifica" data-id="${esc(l.id)}">${ICO_MATITA} Modifica</button>
      ${togli ? `<button class="btn small ghost" type="button" data-act="lotto-annulla" data-id="${esc(l.id)}">Togli</button>` : `<button class="btn small" type="button" data-act="lot-esaurito" data-id="${esc(l.id)}">Esaurito</button><button class="btn small danger" type="button" data-act="lot-buttato" data-id="${esc(l.id)}">Buttato</button>`}
    </div></div>`;
}

/* =========================================================
   Navigazione
   ========================================================= */
let current = { name: 'home', arg: null, onScan: null, back: null };
const routes = {};
/* PERCORSO (dalla 1.30.0): «indietro», la freccia o il tasto del telefono, torna alla pagina da cui si è arrivati,
   con i filtri e il punto dell'elenco dov'eri (prima la freccia andava sempre al Catalogo e apriva una pagina in più).
   - ogni pagina aperta ha il suo numero (history.state.n): NAV.pila[n] ricorda indirizzo, nome e dove si era nell'elenco
   - toccando una pagina che è già nel percorso (una scheda in basso, una voce del percorso) ci si torna, non se ne apre un'altra
   - le schede in basso ripartono dalla Home (Home › Catalogo › …): indietro risale sempre verso la Home
   - senza una pagina prima (app appena aperta) la freccia sale di un gruppo: prodotto › prodotti del fornitore › fornitore › fornitori
   - la riga sotto il titolo mostra il percorso: si tocca per tornare a quel punto, «Home» porta alla pagina principale */
let NAV = { n: 0, pila: [], coda: [], codaT: 0, sost: false, poi: null };
try { const x = JSON.parse(sessionStorage.getItem('magNav') || 'null'); if (x && Array.isArray(x.pila)) { NAV.pila = x.pila; NAV.n = x.n || 0; } } catch (e) { }
const salvaNav = () => { try { sessionStorage.setItem('magNav', JSON.stringify({ n: NAV.n, pila: NAV.pila })); } catch (e) { } };
const quiHash = () => location.hash || '#home';
const chiaveH = h => { try { return decodeURIComponent(h || '#home'); } catch (e) { return h; } };
const primaDiQui = () => NAV.pila.slice(0, NAV.n).map(x => x ? chiaveH(x.h) : null);
function passi(dopo, k) { NAV.coda = dopo; NAV.codaT = Date.now(); history.go(k - NAV.n); }
/* andare a una pagina: se è già nel percorso si torna lì, altrimenti si apre */
function vai(h, { tab = false } = {}) {
  h = h || '#home';
  if (chiaveH(h) === chiaveH(quiHash())) return;
  const prima = primaDiQui(), k = prima.lastIndexOf(chiaveH(h));
  if (k >= 0) { passi([], k); return; }
  if ((!tab && h !== '#home') || current.name === 'home') { location.hash = h; return; }
  const kh = prima.lastIndexOf('#home'), dopo = h === '#home' ? [] : [{ h }];
  if (kh >= 0) passi(dopo, kh);
  else if (NAV.n > 0) passi([{ h: '#home', sost: true }, ...dopo], 0);
  else { NAV.sost = true; NAV.coda = dopo; NAV.codaT = Date.now(); location.replace('#home'); }
}
/* dopo aver eliminato una cosa: si torna su senza lasciarla nel percorso */
function vaiSu(h) {
  const k = primaDiQui().lastIndexOf(chiaveH(h));
  if (k >= 0) passi([], k); else { NAV.sost = true; location.replace(h); }
}
/* indietro: alla pagina di prima; se non c'è, al gruppo più grande */
function torna(poi) {
  if (poi) NAV.poi = poi;
  if (NAV.n > 0 && NAV.pila[NAV.n - 1]) { history.back(); return; }
  const su = current.back;
  if (!su || chiaveH(su) === chiaveH(quiHash())) { const f = NAV.poi; NAV.poi = null; if (f) f(); return; }
  NAV.sost = true; location.replace(su);
}
const casaIcon = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/></svg>';
function disegnaPercorso() {
  const el = $('#percorso'); if (!el) return;
  if (current.name === 'home') { el.hidden = true; el.innerHTML = ''; return; }
  let da = 0;
  for (let i = NAV.n - 1; i >= 0; i--) if (NAV.pila[i] && chiaveH(NAV.pila[i].h) === '#home') { da = i + 1; break; }
  let parti = NAV.pila.slice(da, NAV.n).filter(Boolean).map(x => `<a href="${esc(x.h)}">${esc(x.nome || '…')}</a>`);
  if (parti.length > 3) parti = [parti[0], '<span class="perc-piu">…</span>', ...parti.slice(-2)];
  const qui = NAV.pila[NAV.n];
  el.innerHTML = `<a href="#home" class="perc-casa">${casaIcon}<span>Home</span></a><div class="perc-scorre">` + parti.map(x => `<span class="perc-sep" aria-hidden="true">›</span>${x}`).join('')
    + (qui && qui.nome ? `<span class="perc-sep" aria-hidden="true">›</span><b>${esc(qui.nome)}</b>` : '') + '</div>';
  el.hidden = false;
  const sc = el.querySelector('.perc-scorre'); sc.scrollLeft = sc.scrollWidth;   // si vede la fine; «Home» resta sempre a sinistra
}
/* il nome di questa pagina nel percorso, quando cambia senza ridisegnarla (es. i filtri del Catalogo) */
function nomeQui(nome) { const e = NAV.pila[NAV.n]; if (e && nome && e.nome !== nome) { e.nome = nome; salvaNav(); disegnaPercorso(); } }
/* =========================================================
   SALVATAGGIO AUTOMATICO delle schede (prodotto, fornitore, impostazioni)
   - si salva all'uscita da un campo, poco dopo aver smesso di scrivere e lasciando la pagina
   - i valori si leggono subito (anche mentre la pagina sta cambiando); i salvataggi vanno in fila
   ========================================================= */
let paginaSalva = null, autoCtrl = null;   // salva adesso la pagina aperta, se c'è qualcosa di cambiato
function salvaPagina() {
  if (paginaSalva) { const f = paginaSalva; paginaSalva = null; try { f(); } catch (e) { console.error(e); } }
  if (autoCtrl) { autoCtrl.abort(); autoCtrl = null; }
}
function autoSalva(b, leggi) {
  if (autoCtrl) autoCtrl.abort();
  autoCtrl = new AbortController();
  const signal = autoCtrl.signal;
  let timer = null, coda = Promise.resolve(), sporco = false;
  const mostra = (t, err) => b.querySelectorAll('.salva-stato').forEach(x => { x.textContent = t; x.classList.toggle('err', !!err); });
  const ora = () => {
    clearTimeout(timer); timer = null;
    if (!sporco) return coda;
    sporco = false;
    let r;
    try { r = leggi(); } catch (e) { console.error(e); return coda; }
    if (!r) return coda;
    if (r.errore) { mostra(r.errore, true); return coda; }
    coda = coda.then(() => r.salva()).then(esito => { if (esito !== false) mostra(`Salvato alle ${fmtOra(Date.now())}`); })
      .catch(e => { console.error(e); mostra('Non salvato: ' + e.message, true); });
    return coda;
  };
  b.addEventListener('input', e => {
    if (!e.target.closest('[data-auto]')) return;
    sporco = true; clearTimeout(timer); timer = setTimeout(ora, 900);
  }, { signal });
  b.addEventListener('change', e => { if (e.target.closest('[data-auto]')) { sporco = true; ora(); } }, { signal });
  signal.addEventListener('abort', () => clearTimeout(timer));
  paginaSalva = ora;
  return ora;
}
document.addEventListener('visibilitychange', () => { if (document.hidden && paginaSalva) paginaSalva(); });
function route(forza) {
  const qui = quiHash(), sn = history.state && typeof history.state.n === 'number' ? history.state.n : null;
  if (forza !== true && sn != null && sn === NAV.n && NAV.pila[sn] && NAV.pila[sn].h === qui && !NAV.coda.length) return;   // già qui (arrivano sia popstate sia hashchange)
  salvaPagina();   // prima di cambiare pagina: quello che è stato scritto si salva
  const lascio = NAV.pila[NAV.n]; if (lascio && forza !== true) lascio.y = window.scrollY;
  let ritorno = false;
  if (sn != null && NAV.pila[sn] && NAV.pila[sn].h === qui) { NAV.n = sn; ritorno = true; }   // indietro (o avanti) su una pagina già vista
  else {
    const n = sn != null ? sn : NAV.sost ? NAV.n : NAV.pila.length ? NAV.n + 1 : 0;
    NAV.pila.length = Math.min(NAV.pila.length, n); NAV.pila[n] = { h: qui, y: 0 }; NAV.n = n;
    try { history.replaceState({ ...(history.state || {}), n }, ''); } catch (e) { }
  }
  NAV.sost = false;
  if (NAV.coda.length) {   // un passo in più (es. una scheda in basso: prima si torna alla Home, poi si apre)
    const p = Date.now() - NAV.codaT < 4000 ? NAV.coda.shift() : null;
    if (!p) NAV.coda = [];
    else if (p.h !== qui) { salvaNav(); if (p.sost) { NAV.sost = true; location.replace(p.h); } else location.hash = p.h; return; }
  }
  const h = decodeURIComponent(qui.slice(1));
  const i = h.indexOf('/');
  const name = i < 0 ? h : h.slice(0, i), arg = i < 0 ? null : h.slice(i + 1);
  current = { name: routes[name] ? name : 'home', arg, onScan: null, back: null, ritorno };
  if (modal.open) closeModal();
  $('#toast').hidden = true;
  render(!ritorno, true);
  if (ritorno) { const y = NAV.pila[NAV.n].y || 0; window.scrollTo(0, y); }
  salvaNav();
  if (NAV.poi) { const f = NAV.poi; NAV.poi = null; setTimeout(f, 0); }
}
function render(scrollTop = false, fresh = scrollTop) {
  salvaPagina();
  current.fresh = !!fresh; SYNC.ridisegna = false;
  const r = routes[current.name](current.arg) || {};
  $('#viewTitle').textContent = r.title || 'Magazzino';
  document.title = (r.title ? r.title + ' – ' : '') + 'Magazzino';
  $('#view').innerHTML = r.html || '';
  current.onScan = r.onScan || null;
  current.back = r.back || null;
  const e = NAV.pila[NAV.n]; if (e && e.h === quiHash()) { e.nome = r.nome || r.title || ''; salvaNav(); }
  $('#backBtn').hidden = current.name === 'home' || !((NAV.n > 0 && NAV.pila[NAV.n - 1]) || r.back);
  disegnaPercorso();
  document.documentElement.dataset.modo = current.name === 'banco' && BANCO.modo !== 'vendita' ? BANCO.modo : '';
  $$('.tabbar a').forEach(a => a.classList.toggle('on', a.dataset.tab === (r.tab || current.name)));
  if (r.mount) r.mount($('#view'));
  aggiornaBadge();
  if (scrollTop) window.scrollTo(0, 0);
}
function aggiornaBadge() {
  const urg = lottiAttivi().filter(l => !l.gestito && ['scaduto', 'rosso'].includes(fascia(l))).length;
  const b1 = $('#badgeScad'); b1.hidden = !urg; b1.textContent = urg;
  const righe = [...S.ordini.values()].filter(o => o.stato === 'aperto').reduce((s, o) => s + o.righe.length, 0);
  const b2 = $('#badgeOrd'); b2.hidden = !righe; b2.textContent = righe;
}
window.addEventListener('hashchange', route);
window.addEventListener('popstate', route);
/* i collegamenti dentro l'app passano da vai(): se la pagina è già nel percorso ci si torna */
document.addEventListener('click', e => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest('a[href^="#"]'); if (!a || a.target || a.closest('[data-act]')) return;
  e.preventDefault();
  vai(a.getAttribute('href'), { tab: !!a.closest('.tabbar, .perc-casa') });
});

const scanIcon = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3M7 9v6M10 9v6M13 9v6M16 9v6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
function scanbox(title, sub, cercaAct) {
  return `<div class="scanbox"><div class="pulse">${scanIcon}</div><strong>${esc(title)}</strong><div class="faint">${esc(sub)}</div>
    <div class="row"><button class="btn small" type="button" data-act="${cercaAct}">Cerca per nome</button>
    <button class="btn small" type="button" data-act="camera">Fotocamera</button>
    <button class="btn small" type="button" data-act="scrivi-codice">Scrivi codice</button></div></div>`;
}
const tagTipo = p => p && p.tipoScadenza === 'entro' ? '<span class="tag fresh">fresco</span>' : '';

/* =========================================================
   REPARTO FRUTTA E VERDURA (dalla 1.18.0)
   - ogni frutto o verdura è un prodotto della categoria «Frutta e verdura», di solito venduto al kg
   - ha il suo codice a barre (lo crea l'app) e l'etichetta per la cassetta o lo scaffale
   - al Banco si scansiona l'etichetta e si scrivono i grammi; i prezzi cambiano spesso: si cambiano da qui
   ========================================================= */
const FV = 'Frutta e verdura';
const prodottiFV = () => [...S.prodotti.values()].filter(p => catDi(p) === FV).sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
const prezzoFV = p => { const pr = prezzoVendita(p); return pr == null ? 'prezzo da scrivere' : fmtEuro(perUnita(p, pr)) + (isSfuso(p) ? ' ' + UNITA[unitaDi(p)].al : ' al pezzo'); };
routes.frutta = () => {
  const lista = prodottiFV(), senzaCod = lista.filter(p => !(p.codici || []).length).length;
  let html = `${segCat('v')}<div class="notice green"><span>Si vendono a peso (o a pezzo). Ogni prodotto ha il suo <b>codice a barre</b>: attacca l'etichetta alla cassetta o allo scaffale. Al Banco si scansiona e si scrivono i grammi.</span></div>
    <button class="btn primary block" type="button" data-act="fv-nuovo">+ Nuovo frutto o verdura</button>`;
  if (lista.length) {
    html += `<div class="section-title"><h2>Prodotti</h2><span class="count">${lista.length}</span></div>
      <div class="list" id="fvList">${lista.map(p => `<div class="item" style="flex-wrap:wrap"><a class="main" href="#prodotto/${encodeURIComponent(p.id)}" style="flex:1 1 55%;text-decoration:none;color:inherit"><div class="name">${esc(p.nome)}</div>
        <div class="sub">${esc(prezzoFV(p))}${giacenza(p.id) > 0 ? ' · in negozio ' + fq(p, giacenza(p.id)) : ''}${(p.codici || []).length ? '' : ' · <span class="arancio">senza codice</span>'}</div></a>
        <div class="conf-acts"><button class="btn small" type="button" data-act="fv-prezzo" data-id="${esc(p.id)}">Prezzo</button><button class="btn small" type="button" data-act="fv-eti" data-id="${esc(p.id)}">Etichetta</button></div></div>`).join('')}</div>
      <button class="btn block" type="button" data-act="fv-eti-tutte">Stampa le etichette di tutti (${lista.length})</button>
      ${senzaCod ? `<div class="faint small" style="text-align:center">${senzaCod === 1 ? '1 prodotto non ha' : senzaCod + ' prodotti non hanno'} ancora il codice: lo crea l'app quando stampi l'etichetta.</div>` : ''}`;
  } else html += `<div class="empty">Ancora nessun prodotto in questo reparto.<br>Aggiungi la frutta e la verdura che vendete: nome e prezzo al kg bastano.</div>`;
  html += `<div class="faint small" style="text-align:center">Gli arrivi si registrano in kg da «Arrivi», come lo sfuso. Al Banco, senza etichetta a portata di mano: «Senza codice» li mostra tutti.</div>`;
  return { title: 'Frutta e verdura', html, back: '#catalogo', tab: 'catalogo', onScan: code => { const p = byCode(code); if (p) schedaRapida(p); else collegaCodice(code, p2 => location.hash = '#prodotto/' + encodeURIComponent(p2.id)); } };
};
function fvNuovoModal() {
  const forn = [...S.fornitori.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
  let kg = true;
  openModal(`${mhead('Nuovo frutto o verdura')}
    <label class="field">Nome <span class="hint">es. Mele Golden, Zucchine</span><input type="text" id="fvNome" autocomplete="off" autocapitalize="characters" data-maiusc></label>
    <div class="field" style="font-weight:600">Si vende<div class="segmented" id="fvModo"><button type="button" class="on" data-m="kg">Al kg</button><button type="button" data-m="pz">A pezzo</button></div></div>
    <div class="btn-grid" style="grid-template-columns:1fr 1fr">
      <label class="field"><span>Vendita € <span class="hint" data-u>al kg</span></span><input type="text" inputmode="decimal" id="fvPrezzo" autocomplete="off" placeholder="es. 2,40"></label>
      <label class="field"><span>Acquisto € <span class="hint" data-u>al kg</span></span><input type="text" inputmode="decimal" id="fvAcq" autocomplete="off" placeholder="facoltativo"></label></div>
    <div class="btn-grid" style="grid-template-columns:1fr 1fr">
      <label class="field">IVA<select id="fvIva">${[4, 5, 10, 22].map(v => `<option value="${v}" ${v === 4 ? 'selected' : ''}>${v}%</option>`).join('')}</select></label>
      <label class="field">Fornitore<select id="fvForn"><option value="">— nessuno —</option>${forn.map(x => `<option value="${esc(x.id)}">${esc(x.nome)}</option>`).join('')}</select></label></div>
    <label class="check"><input type="checkbox" id="fvEti" checked> Crea il codice a barre e fai l'etichetta</label>${sceltaDopoCodice('fvDopo')}
    <button class="btn primary block" type="button" data-x="ok">Aggiungi al reparto</button>`, b => {
    b.querySelector('#fvEti').addEventListener('change', e => { b.querySelector('#fvDopo').hidden = !e.target.checked; });
    b.querySelector('#fvNome').focus();
    $$('#fvModo [data-m]', b).forEach(x => x.onclick = () => { kg = x.dataset.m === 'kg'; $$('#fvModo [data-m]', b).forEach(y => y.classList.toggle('on', y === x)); $$('[data-u]', b).forEach(u => { u.textContent = kg ? 'al kg' : 'al pezzo'; }); });
    b.querySelector('[data-x=ok]').onclick = async () => {
      const nome = maiuscolo(b.querySelector('#fvNome').value.replace(/\s+/g, ' ').trim());
      if (!nome) { toast('Scrivi il nome', { err: true }); return; }
      const doppio = prodottiFV().find(p => p.nome.toLowerCase() === nome.toLowerCase());
      if (doppio && !(await confirmBox(`«${doppio.nome}» c'è già nel reparto. Ne creo un altro?`, { ok: 'Crea lo stesso' }))) return;
      const pr = parseNum(b.querySelector('#fvPrezzo').value), acq = parseNum(b.querySelector('#fvAcq').value);
      if (b.querySelector('#fvPrezzo').value.trim() && !(pr > 0)) { toast('Il prezzo di vendita non è un numero valido', { err: true }); return; }
      if (b.querySelector('#fvAcq').value.trim() && !(acq > 0)) { toast('Il prezzo d\'acquisto non è un numero valido', { err: true }); return; }
      const conEti = b.querySelector('#fvEti').checked, dopo = dopoScelto(b, 'fvDopo');
      const p = { id: uid('p'), nome, fornitoreId: b.querySelector('#fvForn').value, categoria: FV, formato: '', prezzoAcquisto: acq > 0 ? r3(acq) : null, iva: +b.querySelector('#fvIva').value, prezzoVendita: null, prezzoManuale: pr > 0 ? r2(pr) : null, ricarico: 50,
        codici: conEti ? [await codiceInterno()] : [], tipoScadenza: 'entro', note: '', origine: 'Creato nell\'app', sfuso: kg, unita: 'kg', pesoSacco: null };
      await save('prodotti', p);
      closeModal(); toast(`Aggiunto: ${p.nome}`); render();
      if (conEti) etichettaPronta(p.id, 1, dopo);
    };
  });
}
function fvPrezzoModal(p) {
  const f = isSfuso(p) ? UNITA[unitaDi(p)].f : 1, u = isSfuso(p) ? UNITA[unitaDi(p)].al : 'al pezzo';
  const ora = p.prezzoManuale != null ? fmtNum(Math.round(p.prezzoManuale * f * 1000) / 1000) : '';
  openModal(`${mhead('Prezzo di ' + p.nome)}
    <label class="field"><span>Vendita € <span class="hint">${esc(u)}</span></span><input type="text" inputmode="decimal" id="fpPrezzo" value="${ora}" autocomplete="off" placeholder="${p.prezzoManuale == null && prezzoCalcolato(p) != null ? 'calcolato: ' + fmtNum(perUnita(p, prezzoCalcolato(p))) : ''}"></label>
    <label class="field"><span>Acquisto € <span class="hint">${esc(u)}, facoltativo</span></span><input type="text" inputmode="decimal" id="fpAcq" value="${p.prezzoAcquisto != null ? fmtNum(Math.round(p.prezzoAcquisto * f * 1000) / 1000) : ''}" autocomplete="off"></label>
    <label class="check"><input type="checkbox" id="fpEti" checked> Ristampa l'etichetta con il prezzo nuovo</label>
    <button class="btn primary block" type="button" data-x="ok">Salva</button>`, b => {
    const i = b.querySelector('#fpPrezzo'); i.focus(); i.select();
    b.querySelector('[data-x=ok]').onclick = async () => {
      const tv = i.value.trim(), ta = b.querySelector('#fpAcq').value.trim(), pr = parseNum(tv), acq = parseNum(ta);
      if (tv && !(pr > 0)) { toast('Il prezzo non è un numero valido', { err: true }); return; }
      if (ta && !(acq > 0)) { toast('Il prezzo d\'acquisto non è un numero valido', { err: true }); return; }
      const cur = prodotto(p.id) || p, n = { ...cur, prezzoManuale: tv ? r3(pr / f) : null, prezzoAcquisto: ta ? r3(acq / f) : null };
      const cambiato = n.prezzoManuale !== cur.prezzoManuale, eti = b.querySelector('#fpEti').checked;
      await save('prodotti', n); closeModal(); toast(`${n.nome}: ${prezzoFV(n)}`); render();
      if (cambiato && eti) setTimeout(() => stampaModal([n.id], { titolo: 'Etichetta con il prezzo nuovo', copie: { [n.id]: 1 } }), 300);
    };
  });
}
/* =========================================================
   HOME «OGGI» (dalla 1.42.0): un cruscotto del giorno. In cima l'incasso di oggi ora per ora e il confronto con lo
   stesso giorno della settimana scorsa alla stessa ora; poi «Da fare» (solo se c'è qualcosa), gli ultimi 7 giorni,
   il mese con il ritmo del mese scorso, il margine, i più venduti e le categorie del mese.
   Oggi e le ore: vendite scansionate (l'incasso della cassa si sa alla chiusura). Gli altri giorni: come scelto nel
   Cruscotto (incasso della cassa, o scansionato se manca la chiusura).
   ========================================================= */
let installPrompt = null;
const euroG = (x, dec = false) => { const n = dec ? Math.abs(x).toFixed(2) : String(Math.round(Math.abs(x))); const [i, d] = n.split('.'); return (x < 0 ? '−' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (d ? ',' + d : '') + ' €'; };
const pct = (a, b) => b > 0 ? Math.round((a / b - 1) * 100) : null;
const chipVar = (v, testo, scuro = false) => v == null ? '' : `<span class="gr-chip ${v > 0 ? 'su' : v < 0 ? 'giu' : ''} ${scuro ? 'scuro' : ''}">${v > 0 ? '▲' : v < 0 ? '▼' : '='} ${Math.abs(v)}%${testo ? ' ' + testo : ''}</span>`;
const minutiDi = ts => { const d = new Date(ts); return d.getHours() * 60 + d.getMinutes(); };
function scansionatoGiorno(d, finoA = null) {
  let t = 0;
  for (const v of S.vendite.values()) if (v.data === d && (finoA == null || minutiDi(v.creato) <= finoA)) { const imp = importo(v); if (imp != null) t += imp; }
  return r2(t);
}
/* il valore di un giorno nei grafici: incasso della chiusura se si conta la cassa (e c'è), altrimenti lo scansionato */
function valoreGiorno(d, serie = entrate()) {
  const c = S.chiusure.get('c' + d);
  if (serie === 'cassa' && c && c.incasso != null) return { val: r2(+c.incasso || 0), da: 'cassa' };
  return { val: scansionatoGiorno(d), da: 'app' };
}
function perOra(d) {
  const ore = new Array(24).fill(0);
  for (const v of S.vendite.values()) if (v.data === d) { const imp = importo(v); if (imp != null) ore[new Date(v.creato).getHours()] += imp; }
  return ore.map(r2);
}
/* ---- grafici SVG (disegnati qui, senza librerie: l'app funziona anche senza internet) ---- */
const svgG = (W, H, corpo, et) => `<svg class="gr-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(et)}">${corpo}</svg>`;
function barraG(x, y0, w, h, r, cls) {
  if (h <= 0) return '';
  r = Math.min(r, w / 2, h);
  return `<path class="${cls}" d="M${x.toFixed(1)},${y0.toFixed(1)} v${(-(h - r)).toFixed(1)} q0,${(-r).toFixed(1)} ${r.toFixed(1)},${(-r).toFixed(1)} h${(w - 2 * r).toFixed(1)} q${r.toFixed(1)},0 ${r.toFixed(1)},${r.toFixed(1)} v${(h - r).toFixed(1)} z"/>`;
}
const scala = max => { if (!(max > 0)) return 1; const mag = 10 ** Math.floor(Math.log10(max)); return [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(x => x * mag).find(x => x >= max * 1.08); };
function graficoOre(ore) {
  const usate = ore.map((v, h) => v > 0 ? h : null).filter(h => h != null);
  const da = Math.min(8, ...usate), a = Math.max(19, ...usate), n = a - da + 1, W = 330, H = 104, base = 82, slot = W / n, bw = Math.min(18, slot - 6);
  const mx = Math.max(...ore), best = mx > 0 ? ore.indexOf(mx) : -1, oraNow = new Date().getHours();
  let g = '';
  for (let h = da; h <= a; h++) {
    const v = ore[h], x = (h - da) * slot + (slot - bw) / 2;
    if (v > 0) {
      g += barraG(x, base, bw, Math.max(3, v / mx * 66), 5, h === best ? 'gr-b-top' : 'gr-b-ora');
      if (h === best) g += `<text x="${(x + bw / 2).toFixed(1)}" y="${(base - v / mx * 66 - 6).toFixed(1)}" class="gr-t-top" text-anchor="middle">${Math.round(v)} €</text>`;
    } else g += `<rect x="${x.toFixed(1)}" y="${base - 2}" width="${bw.toFixed(1)}" height="2" rx="1" class="gr-b-zero"/>`;
    if (h === oraNow && h !== best) g += `<circle cx="${(x + bw / 2).toFixed(1)}" cy="${base + 7}" r="2.5" class="gr-ora-ora"/>`;
    if (h % 2 === 0) g += `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 4}" class="gr-t-asse-sc" text-anchor="middle">${h}</text>`;
  }
  return svgG(W, H, g, 'Incasso di oggi ora per ora');
}
/* colonne: punti [{val, etichetta, oggi, chiuso, nome}]; tema chiaro (carta bianca) o scuro (riquadro verde) */
function graficoColonne(punti, { scuro = false, media = null, etMedia = null, valori = false, evidenzia = 'oggi', W = 334, H = 168 } = {}) {
  const n = punti.length, mx = Math.max(0, ...punti.map(p => p.val)), top = scala(mx), base = H - 26, alt = H - 26 - (valori ? 26 : 22), slot = W / n;
  const bw = Math.max(3, Math.min(30, slot * (n > 12 ? .62 : .64)));
  const y = v => base - v / top * alt, iBest = evidenzia === 'max' && mx > 0 ? punti.findIndex(p => p.val === mx) : -1;
  let g = `<line x1="0" x2="${W}" y1="${base}" y2="${base}" class="${scuro ? 'gr-l-base-sc' : 'gr-l-base'}"/>`;
  punti.forEach((p, i) => {
    const x = i * slot + (slot - bw) / 2, cx = x + bw / 2, spicca = p.oggi && evidenzia === 'oggi' || i === iBest;
    if (p.val > 0) {
      g += barraG(x, base, bw, Math.max(2, p.val / top * alt), n > 12 ? 3 : 8, spicca ? (scuro ? 'gr-b-top' : 'gr-b-oggi') : (scuro ? 'gr-b-ora' : 'gr-b'));
      if (valori) g += `<text x="${cx.toFixed(1)}" y="${(y(p.val) - 6).toFixed(1)}" class="${spicca ? 'gr-t-oggi' : 'gr-t-val'}" text-anchor="middle">${Math.round(p.val)}</text>`;
      if (i === iBest) g += `<text x="${Math.min(W - 4, Math.max(4, cx)).toFixed(1)}" y="${(y(p.val) - 6).toFixed(1)}" class="gr-t-top" text-anchor="${cx > W - 50 ? 'end' : cx < 50 ? 'start' : 'middle'}">${esc(p.nome || '')} · ${euroG(p.val)}</text>`;
    } else if (p.chiuso) g += scuro ? `<circle cx="${cx.toFixed(1)}" cy="${base - 2}" r="1.6" class="gr-b-zero"/>` : `<text x="${cx.toFixed(1)}" y="${base - 6}" class="gr-t-chiuso" text-anchor="middle">chiuso</text>`;
    if (p.etichetta) g += `<text x="${cx.toFixed(1)}" y="${H - 8}" class="${scuro ? 'gr-t-asse-sc' : p.oggi ? 'gr-t-asse-oggi' : 'gr-t-asse'}" text-anchor="middle">${esc(p.etichetta)}</text>`;
    if (p.nome) g += `<rect x="${(i * slot).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${base}" fill="transparent"><title>${esc(p.nome)}: ${fmtEuro(p.val)}</title></rect>`;
  });
  if (media > 0) {
    const ym = y(media), t = etMedia || 'media ' + Math.round(media), lw = t.length * 6.2 + 16;
    let xm = punti.findIndex(p => !(p.val > 0)); xm = xm >= 0 ? xm * slot + slot / 2 - lw / 2 : 0; xm = Math.max(0, Math.min(W - lw, xm));
    g += `<line x1="0" x2="${W}" y1="${ym.toFixed(1)}" y2="${ym.toFixed(1)}" class="${scuro ? 'gr-l-media-sc' : 'gr-l-media'}"/><rect x="${xm.toFixed(1)}" y="${(ym - 10).toFixed(1)}" width="${lw.toFixed(1)}" height="20" rx="10" class="${scuro ? 'gr-pill-sc' : 'gr-pill'}"/><text x="${(xm + lw / 2).toFixed(1)}" y="${(ym + 4).toFixed(1)}" class="${scuro ? 'gr-t-media-sc' : 'gr-t-media'}" text-anchor="middle">${esc(t)}</text>`;
  }
  return svgG(W, H, g, 'Andamento');
}
function semicerchio(perc, { W = 150, H = 92, r = 60, s = 14 } = {}) {
  const cx = W / 2, cy = H - 12, p = Math.max(0, Math.min(100, perc || 0)), a = Math.PI * (1 - p / 100);
  let g = `<path d="M${cx - r},${cy} A${r},${r} 0 0 1 ${cx + r},${cy}" class="gr-arco-fondo" stroke-width="${s}"/>`;
  if (p > 0) g += `<path d="M${cx - r},${cy} A${r},${r} 0 0 1 ${(cx + r * Math.cos(a)).toFixed(1)},${(cy - r * Math.sin(a)).toFixed(1)}" class="gr-arco" stroke-width="${s}"/>`;
  g += `<text x="${cx}" y="${cy - 6}" class="gr-t-arco" style="font-size:${Math.round(r * .46)}px" text-anchor="middle">${perc == null ? '–' : fmtNum(perc) + '%'}</text>`;
  return svgG(W, H, g, perc == null ? 'Margine non calcolabile' : `Margine ${fmtNum(perc)}%`);
}
const COL_CAT = ['#2E4A2C', '#5E8A4F', '#9BB58F', '#D98E2B', '#E8C27A', '#D6D8CC'];
function voci6(lista) {   // le prime 5 categorie e «Altre»
  const tot = lista.reduce((t, e) => t + e.imp, 0); if (!(tot > 0)) return [];
  const v = lista.filter(e => e.imp > 0).slice(0, 5).map(e => ({ nome: e.nome, imp: e.imp, q: e.imp / tot * 100, perc: e.perc }));
  const resto = tot - v.reduce((t, e) => t + e.imp, 0);
  if (resto > 0.005) v.push({ nome: 'Altre', imp: resto, q: resto / tot * 100, perc: null });
  return v;
}
function ciambella(voci, c1, c2) {
  const S0 = 136, c = S0 / 2, r = 52, s = 22, circ = 2 * Math.PI * r;
  let g = `<circle cx="${c}" cy="${c}" r="${r}" class="gr-arco-fondo" stroke-width="${s}"/>`, off = 0;
  voci.forEach((v, i) => { const l = circ * v.q / 100; g += `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${COL_CAT[i]}" stroke-width="${s}" stroke-dasharray="${Math.max(0, l - 1.5).toFixed(2)} ${(circ - l + 1.5).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 ${c} ${c})"/>`; off += l; });
  g += `<text x="${c}" y="${c + 2}" class="gr-t-centro" text-anchor="middle">${esc(c1)}</text><text x="${c}" y="${c + 19}" class="gr-t-centro2" text-anchor="middle">${esc(c2)}</text>`;
  return `<div class="gr-ciambella">${svgG(S0, S0, g, 'Vendite per categoria')}</div>`;
}
const legendaCat = voci => `<div class="gr-legenda">${voci.map((v, i) => `<div><i style="background:${COL_CAT[i]}"></i><span>${esc(v.nome)}</span><b>${Math.round(v.q)}%</b></div>`).join('')}</div>`;
function classifica(voci, tot) {
  const mx = voci.length ? voci[0][1].imp : 0;
  return voci.map(([pid, e], i) => {
    const p = prodotto(pid), nome = p ? p.nome : nomeVendita(e.v), dentro = `<span class="gr-pos ${i ? '' : 'primo'}">${i + 1}</span><span class="gr-cl-tx"><span class="gr-cl-testa"><span>${esc(nome)}</span><b>${fmtEuro(r2(e.imp))}${tot ? ` <small>${Math.round(e.imp / tot * 100)}%</small>` : ''}</b></span><span class="gr-cl-barra"><i style="width:${mx > 0 ? (e.imp / mx * 100).toFixed(1) : 0}%"></i></span></span>`;
    return p ? `<a class="gr-cl" href="#prodotto/${encodeURIComponent(pid)}">${dentro}</a>` : `<div class="gr-cl">${dentro}</div>`;
  }).join('');
}
/* ---- «Da fare»: un riquadro per ogni cosa da fare, solo se c'è ---- */
function riquadriDaFare() {
  const out = [], q = (n, et, sub, c, attr) => out.push(`<${attr.startsWith('href') ? 'a' : 'button type="button"'} class="df ${c}" ${attr}><b>${n}</b><span>${et}</span>${sub ? `<small>${sub}</small>` : ''}</${attr.startsWith('href') ? 'a' : 'button'}>`);
  const att = lottiAttivi().filter(l => l.scadenza && !l.gestito), scad = att.filter(l => fascia(l) === 'scaduto').length, urg = att.filter(l => ['scaduto', 'rosso', 'arancio'].includes(fascia(l))).length;
  if (urg) q(urg, urg === 1 ? 'in scadenza' : 'in scadenza', scad ? (scad === 1 ? '1 già scaduto' : scad + ' già scaduti') : 'nei prossimi giorni', scad ? 'rosso' : 'arancio', 'href="#scadenze/urgenti"');
  const aperti = [...S.ordini.values()].filter(o => o.stato === 'aperto'), righe = aperti.reduce((t, o) => t + o.righe.length, 0);
  if (righe) q(righe, 'da ordinare', aperti.length === 1 ? '1 fornitore' : aperti.length + ' fornitori', 'arancio', 'href="#ordini"');
  const ap = tuttiPagamenti().filter(x => !x.pagata), pS = ap.filter(x => x.data < todayISO()), pP = ap.filter(x => x.data >= todayISO() && x.data <= piuGiorni(7));
  if (pS.length) q(pS.length, pS.length === 1 ? 'pagamento scaduto' : 'pagamenti scaduti', fmtEuro(totale(pS)), 'rosso', 'href="#pagamenti"');
  if (pP.length) q(pP.length, 'da pagare', 'entro 7 giorni', 'arancio', 'href="#pagamenti"');
  const daC = conFatture() ? [...S.fatture.values()].filter(f => f.stato !== 'controllata').length : 0;
  if (daC) q(daC, daC === 1 ? 'fattura' : 'fatture', 'da controllare', '', 'href="#fatture"');
  const nE = nCoda(); if (nE) q(nE, nE === 1 ? 'etichetta' : 'etichette', 'da stampare', '', 'href="#etichette/coda"');
  const nC = daControllare().length; if (nC) q(nC, nC === 1 ? 'categoria' : 'categorie', 'da controllare', '', 'href="#controllacategorie"');
  const gg = giorniBackup();
  if (gg == null || gg >= 1) q(gg == null ? '!' : gg, gg == null ? 'nessun backup' : gg === 1 ? 'giorno senza backup' : 'giorni senza backup', 'Backup ›', gg == null || gg >= 3 ? 'rosso pieno' : 'arancio', 'data-act="backup"');
  return out;
}
routes.home = () => {
  const oggi = todayISO(), ora = minutiDi(Date.now()), d7 = piuGiorni(-7), R = new Date();
  let html = '';
  if (!S.prodotti.size) {
    html += `<div class="card"><h2>Benvenuta! Per iniziare carica il catalogo</h2>
      <p class="muted small">Scegli il file <b>catalogo_iniziale.json</b> (dai listini) salvato su Drive o sul telefono. Si fa una volta sola.</p>
      <button class="btn primary block" type="button" data-act="import-catalogo">Carica</button>
      <button class="btn ghost block" type="button" data-act="ripristina">Ripristina</button></div>`;
  }
  // --- oggi ---
  const rv = venditeDel(oggi), inc = r2(rv.reduce((t, v) => t + (importo(v) || 0), 0)), ore = perOra(oggi), mxOra = Math.max(...ore);
  const scorsa = scansionatoGiorno(d7, ora), varOggi = rv.length ? pct(inc, scorsa) : null, nomeG = GIORNI_SETT[R.getDay()];
  const DEI = { domenica: 'delle domeniche', sabato: 'dei sabati' }, deiG = DEI[nomeG] || 'dei ' + nomeG, scorsoG = nomeG + (nomeG === 'domenica' ? ' scorsa' : ' scorso');
  const stessi = [7, 14, 21, 28].map(k => scansionatoGiorno(piuGiorni(-k))).filter(x => x > 0), mediaG = stessi.length ? stessi.reduce((a, b) => a + b, 0) / stessi.length : null;
  const tessere = new Set(rv.filter(v => v.spesa).map(v => v.spesa)).size;
  html += `<section class="gr-hero">
    <div class="gr-h-top"><span>Oggi · ${nomeG} ${R.getDate()} ${MESI[R.getMonth()]}</span>${rv.length ? '<span class="gr-live"><i></i>in corso</span>' : ''}</div>
    <div class="gr-h-num"><b>${euroG(inc, true)}</b>${chipVar(varOggi, '', true)}</div>
    <div class="gr-h-sub">${rv.length ? `${totaleQta(rv, v => v.tipo === 'reso' ? -1 : 1)}${tessere ? ` · ${tessere === 1 ? '1 spesa' : tessere + ' spese'} con la tessera` : ''}` : 'Ancora nessuna vendita scansionata'}</div>
    ${varOggi != null ? `<div class="gr-h-sub2">${varOggi >= 0 ? '▲' : '▼'} ${Math.abs(varOggi)}% rispetto a ${scorsoG} alla stessa ora (${euroG(scorsa)})</div>` : ''}
    ${rv.length ? `<div class="gr-h-grafico">${graficoOre(ore)}</div>` : ''}
    <div class="gr-h-piede"><span><small>Media ${deiG}</small><b>${mediaG == null ? '–' : euroG(mediaG)}</b></span><span><small>Ora più forte</small><b>${mxOra > 0 ? `${ore.indexOf(mxOra)}–${ore.indexOf(mxOra) + 1} · ${euroG(mxOra)}` : '–'}</b></span></div>
  </section>`;
  html += cartaPacchiHome();   // pacchi regalo (dalla 1.43.0): ben visibile, subito sotto «Oggi»
  // --- da fare ---
  const df = riquadriDaFare();
  html += `<div class="gr-sez">Da fare</div>` + (df.length ? `<div class="df-griglia">${df.join('')}</div>` : '<div class="df-niente">Niente da fare: tutto in ordine.</div>');
  // --- ultimi 7 giorni ---
  const serie = entrate(), g7 = [], prec = [];
  for (let k = 6; k >= 0; k--) { const d = piuGiorni(-k), v = valoreGiorno(d, serie); g7.push({ val: v.val, etichetta: k ? GIORNI_SETT[isoToDate(d).getDay()].slice(0, 3).replace(/^./, c => c.toUpperCase()) : 'Oggi', oggi: !k, chiuso: !v.val, nome: nomeGiorno(d) }); }
  for (let k = 13; k >= 7; k--) prec.push(valoreGiorno(piuGiorni(-k), serie).val);
  const tot7 = r2(g7.reduce((t, p) => t + p.val, 0)), aperti7 = g7.filter(p => !p.oggi && p.val > 0), media7 = aperti7.length ? aperti7.reduce((t, p) => t + p.val, 0) / aperti7.length : null;
  html += `<section class="gr-card"><div class="gr-c-testa"><span><span class="gr-lab">Ultimi 7 giorni</span><b class="gr-c-num">${euroG(tot7)}</b></span>${chipVar(pct(tot7, r2(prec.reduce((a, b) => a + b, 0))), 'sui 7 prima')}</div>
    ${tot7 > 0 ? graficoColonne(g7, { media: media7, valori: true }) : '<div class="gr-vuoto">Ancora nessuna vendita negli ultimi 7 giorni.</div>'}
    <div class="gr-nota">${serie === 'cassa' ? 'Incasso della cassa; oggi e i giorni senza chiusura: scansionati.' : 'Vendite scansionate nell\'app.'}</div></section>`;
  // --- mese e margine ---
  const [daM] = periodo('mese'), [daS, aS] = periodo('scorso');
  let totM = 0; for (let d = isoToDate(daM); todayISO(d) <= oggi; d.setDate(d.getDate() + 1)) totM += valoreGiorno(todayISO(d), serie).val;
  let totS = 0; for (let d = isoToDate(daS); todayISO(d) <= aS; d.setDate(d.getDate() + 1)) totS += valoreGiorno(todayISO(d), serie).val;
  const giorniM = new Date(R.getFullYear(), R.getMonth() + 1, 0).getDate(), ritmo = R.getDate() / giorniM * 100, quota = totS > 0 ? totM / totS * 100 : null, nM = numeriPeriodo('mese');
  const meseS = MESI[(R.getMonth() + 11) % 12], meseQ = MESI[R.getMonth()];
  html += `<div class="gr-due">
    <section class="gr-card"><span class="gr-lab">${meseQ}</span><b class="gr-c-num">${euroG(totM)}</b><small class="gr-c-sub">in ${R.getDate() === 1 ? '1 giorno' : R.getDate() + ' giorni'}</small>
      ${quota != null ? `<div class="gr-ritmo"><i style="width:${Math.min(100, quota).toFixed(1)}%"></i><b style="left:${ritmo.toFixed(1)}%"></b></div>
      <div class="gr-c-sub"><b>${Math.round(quota)}% di ${meseS}</b><br>la tacca è il ritmo di ${meseS}: ${quota >= ritmo ? 'sei avanti' : 'sei indietro'}</div>` : `<div class="gr-c-sub">Il mese scorso non ha numeri da confrontare.</div>`}</section>
    <a class="gr-card gr-centro" href="#cruscotto"><span class="gr-lab">Margine</span>${semicerchio(nM.perc)}<small class="gr-c-sub">${nM.ricavo > 0 ? `guadagno lordo <b>${euroG(nM.margine)}</b>` : 'nessuna vendita'}</small></a></div>`;
  // --- più venduti e categorie del mese ---
  if (nM.piuVenduti.length) html += `<section class="gr-card"><div class="gr-c-testa"><span class="gr-lab">Più venduti · ${meseQ}</span><small class="gr-c-sub">tocca per la scheda</small></div>${classifica(nM.piuVenduti)}</section>`;
  const vc = voci6(venditeCategorie('mese').lista);
  if (vc.length) html += `<a class="gr-card" href="#categorie"><span class="gr-lab">Categorie · ${meseQ}</span><div class="gr-cat">${ciambella(vc, euroG(nM.scansionato), meseQ)}${legendaCat(vc)}</div></a>`;
  html += `<a class="gr-bottone" href="#cruscotto">${svgB('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>', 22)}Cruscotto</a>`;
  return { title: settings().negozio, html: `<div class="gr">${html}</div>`, tab: 'home' };
};

/* =========================================================
   ARRIVO MERCE / INVENTARIO
   ========================================================= */
let CS = nuovoCarico('arrivo');
function nuovoCarico(modo) { return { pid: null, qta: '1', scad: '', senza: false, field: 'scad', qtaFresh: true, modo, unita: 'pz' }; }
/* carico aperto su un prodotto: lo sfuso si conta a sacchi all'arrivo, in kg all'inventario */
function caricoPer(p, modo) {
  const c = nuovoCarico(modo); c.pid = p.id;
  if (isSfuso(p)) { c.unita = modo === 'arrivo' && p.pesoSacco && !inLitri(p) ? 'sacchi' : 'kg'; if (c.unita === 'kg') c.qta = ''; }   // i liquidi si caricano sempre in litri (dalla 1.27.3)
  else if (kgPezzo(p) && modo === 'arrivo') { c.unita = 'kg'; c.qta = ''; }   // arriva a kg: si scrivono i kg, diventano pezzi
  return c;
}
function qtaCarico(p) {
  if (kgPezzo(p)) {
    if (CS.unita === 'kg') { const k = r3(parseNum(CS.qta) || 0); return k > 0 ? { q: pezziDaKg(p, k), kg: k, ordine: k } : { q: 0, kg: 0, ordine: 0 }; }
    const n = parseInt(CS.qta, 10) || 0; return { q: n, ordine: r3(n * kgPezzo(p)) };
  }
  if (!isSfuso(p)) { const n = parseInt(CS.qta, 10) || 0; return { q: n, ordine: n }; }
  if (CS.unita === 'sacchi') { const n = parseInt(CS.qta, 10) || 0; return { q: r3(n * p.pesoSacco), sacchi: n, ordine: n }; }
  const k = r3(parseNum(CS.qta) || 0);
  return { q: k, ordine: p.pesoSacco ? r3(k / p.pesoSacco) : k };
}
/* totale di una lista di righe con prodotti a pezzi e sfusi: "6 pz · 1,25 kg" */
function totaleQta(righe, segno = () => 1) {
  let pz = 0, kg = 0, l = 0;
  for (const r of righe) { const p = prodotto(r.prodottoId), q = (+r.qta || 0) * segno(r); if (!isSfuso(p)) pz += q; else if (inLitri(p)) l += q; else kg += q; }
  const out = [];
  if (pz || (!kg && !l)) out.push(`${fmtNum(pz)} pz`);
  if (kg) out.push(fmtKg(kg));
  if (l) out.push(fmtLitri(l));
  return out.join(' · ');
}
function infoOrdine(p) {
  const o = ordiniInviati().find(o => o.fornitoreId === p.fornitoreId && o.righe.some(r => r.prodottoId === p.id));
  if (!o) return null;
  const r = o.righe.find(r => r.prodottoId === p.id);
  return { o, qta: r.qta, ric: r.ricevuto || 0 };
}
function fmtScadDigits(d) {
  const ph = 'ggmmaa';
  let s = '';
  for (let i = 0; i < 6; i++) { s += i < d.length ? d[i] : `<span style="color:#B5BCAD">${ph[i]}</span>`; if (i === 1 || i === 3) s += '/'; }
  if (d.length > 6) s = `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
  return s;
}
function anteprimaScad() {
  if (CS.senza) return { t: 'Senza scadenza', err: false };
  return anteprimaData(CS.scad, 'Scrivi la data con i tasti qui sotto');
}
function anteprimaData(d, vuota = '') {
  if (!d.length) return { t: vuota, err: false, faint: true };
  if (d.length === 4) {
    const r = parseScadenza(d), anno = +d.slice(2), ora = new Date().getFullYear() % 100;
    if (r && anno >= ora - 1) return { t: `Solo mese e anno: fine ${fmtDateLong(r.iso).split(' ').slice(1).join(' ')} · oppure continua a scrivere`, err: false };
    return { t: 'Continua: mancano le 2 cifre dell\'anno', err: false, faint: true };
  }
  if (d.length === 6 || d.length === 8) { const r = parseScadenza(d); return r ? { t: `${fmtDateLong(r.iso)} · ${relDays(daysUntil(r.iso))}`, err: daysUntil(r.iso) < 0 } : { t: 'Data non valida', err: true }; }
  return { t: '', err: false };
}
/* ARRIVI (nuovo dalla 1.47.0): carta «Scansiona» con Scansiona · Cerca · Scrivi come al Banco; in Arrivo gli ordini
   «In arrivo» (tocchi un prodotto e si apre già pronto); le righe non hanno pulsanti: si toccano e la finestra ha
   Modifica, Esaurito, Buttato e, per quelle di oggi, Togli ed Etichette. Il tastierino è quello di prima. */
const progressoRiga = r => { const ric = r.ricevuto || 0, ok = ric >= r.qta; return `<span class="ct-b ${ok ? 'neg' : 'vic'} od-prog">${fmtNum(Math.round(ric * 100) / 100)} / ${fmtNum(r.qta)}${ok ? ' ✓' : ''}</span>`; };
const testaFornitore = (fid, sotto, link = false) => {
  const f = fornitore(fid), [col, ico] = icoMetodo((f && f.metodo) || '');
  const tx = `<b>${esc(nomeForn(fid))}</b><small>${sotto}</small>`;
  return `<header class="od-testa"><span class="imp-ico ${col}" title="${esc(METODI[(f && f.metodo) || ''])}">${svgB(ico, 20)}</span>${link && f ? `<a class="od-tt" href="#fornitore/${encodeURIComponent(fid)}">${tx}</a>` : `<span class="od-tt">${tx}</span>`}</header>`;
};
function inArrivoHTML() {
  const os = ordiniInviati(); if (!os.length) return '';
  return `<div class="ct-sez"><span>In arrivo</span><b class="ar-n">${os.length === 1 ? '1 ordine' : os.length + ' ordini'}</b></div>` + os.map(o => {
    const ok = o.righe.filter(r => (r.ricevuto || 0) >= r.qta).length;
    const righe = [...o.righe].sort((a, b) => ((a.ricevuto || 0) >= a.qta) - ((b.ricevuto || 0) >= b.qta));   // prima quelli che mancano
    return `<section class="od-forn">${testaFornitore(o.fornitoreId, `inviato il ${fmtDate(o.inviato).slice(0, 5)} · arrivati ${ok} su ${o.righe.length}`)}
      ${righe.map(r => { const p = prodotto(r.prodottoId);
        return `<button class="bn-riga" type="button" data-act="ar-apri" data-id="${esc(r.prodottoId)}" ${p ? '' : 'disabled'}><span class="bn-tx"><span class="bn-nm">${esc(p ? p.nome : 'Prodotto eliminato')}</span>${p && p.formato ? `<span class="bn-sb">${esc(p.formato)}</span>` : ''}</span>${progressoRiga(r)}${FRECCIA_B}</button>`; }).join('')}</section>`;
  }).join('');
}
/* una confezione già in negozio: quanto, scadenza, quando è arrivata */
function rigaLottoAr(l) {
  const p = prodotto(l.prodottoId), d = l.scadenza ? daysUntil(l.scadenza) : null;
  const sc = l.scadenza ? `<span class="ct-b ${d < 0 ? 'dom' : 'sc'}">${d < 0 ? 'scaduto il ' : 'scade '}${fmtDate(l.scadenza)}</span>` : '<span class="ct-b warn">senza scadenza</span>';
  const arr = l.arrivo ? `<span class="ct-b neg">${{ inventario: 'contato', reso: 'reso del cliente' }[l.origine] || 'arrivato'} il ${fmtDate(l.arrivo).slice(0, 5)}</span>` : '';
  return `<button class="bn-riga" type="button" data-act="lot-modifica" data-id="${esc(l.id)}"><span class="bn-tx"><span class="bn-nm">${fq(p, l.quantita)}</span><span class="ct-bd">${sc}${arr}${l.gestito ? `<span class="ct-b neg">${esc(l.nota || 'gestito')}</span>` : ''}</span></span>${FRECCIA_B}</button>`;
}
routes.carico = arg => {
  if (arg === 'inventario' && CS.modo !== 'inventario') CS = cambiaModo('inventario');
  if (arg !== 'inventario' && CS.modo === 'inventario' && !CS.pid && arg !== 'keep') CS = nuovoCarico('arrivo');
  const inv = CS.modo === 'inventario';
  const p = CS.pid ? prodotto(CS.pid) : null;
  let html = `<div class="segmented"><button type="button" data-act="modo" data-m="arrivo" class="${inv ? '' : 'on'}">Arrivo</button><button type="button" data-act="modo" data-m="inventario" class="${inv ? 'on' : ''}">Inventario</button></div>`;
  if (!p) {
    html += `<div class="ar-scan"><section class="ar-carta"><span class="ar-ic">${svgB(ICO_SCAN_B, 28)}</span><span class="ar-tx"><b>${inv ? 'Scansiona un prodotto sullo scaffale' : 'Scansiona il prodotto arrivato'}</b><span>Senza codice: Cerca, per nome.</span></span></section>
      <div class="bn-azioni"><button class="bn-az" type="button" data-act="camera">${svgB(ICO_SCAN_B, 22)}<span>Scansiona</span></button>
        <button class="bn-az" type="button" data-act="carico-cerca">${svgB(ICO_CERCA, 22)}<span>Cerca</span></button>
        <button class="bn-az" type="button" data-act="scrivi-codice">${svgB(ICO_TASTI, 22)}<span>Scrivi</span></button></div></div>`;
    if (!inv) html += inArrivoHTML();
  } else {
    const info = inv ? null : infoOrdine(p);
    const pr = anteprimaScad();
    const kgMode = (isSfuso(p) || kgPezzo(p)) && CS.unita === 'kg', virgola = kgMode && CS.field === 'qta';
    html += `<section class="bn-carta ar-prod" aria-label="${esc(p.nome)}">
      <div class="bn-ca-lab"><span>${inv ? 'Contato' : 'Arrivato'}</span>${info ? `<span class="ct-b vic">in ordine ${fmtOrd(p, info.qta)} · arrivati ${aKg(p) ? fmtOrd(p, r3(info.ric)) : fmtNum(r3(info.ric))}</span>` : ''}</div>
      <div><div class="bn-ca-nome">${esc(p.nome)}</div><div class="bn-ca-info">${esc(nomeForn(p.fornitoreId))}${p.formato ? ' · ' + esc(p.formato) : ''} ${tagTipo(p)}</div></div>
      ${isSfuso(p) && !p.pesoSacco && !inv && catDi(p) !== FV && !inLitri(p) ? `<div class="notice"><span>Sfuso senza ${inLitri(p) ? 'litri della ' + nomeSacco(p) : 'peso del sacco'}: scrivi i <b>${nomeBase(p)}</b>. Per contare a ${nomeSacco(p, 2)}, scrivi ${inLitri(p) ? 'i litri della ' + nomeSacco(p) : 'il peso del sacco'} nella <a href="#prodotto/${encodeURIComponent(p.id)}"><b>scheda</b></a>.</span></div>` : ''}
      <div class="kp-fields">
        <button type="button" class="kp-field ${CS.field === 'scad' ? 'on' : ''}" data-act="kp-field" data-f="scad" ${CS.senza ? 'disabled' : ''}><small>Scadenza</small><b>${CS.senza ? '—' : fmtScadDigits(CS.scad)}</b></button>
        <div class="kp-qta ${kgMode ? 'solo' : ''}">
          ${kgMode ? '' : '<button type="button" class="kp-pm" data-act="qta-" aria-label="Meno uno">−</button>'}
          <button type="button" class="kp-field ${CS.field === 'qta' ? 'on' : ''}" data-act="kp-field" data-f="qta"><small>${{ pz: 'Pezzi', sacchi: Nome(nomeSacco(p, 2)), kg: inLitri(p) ? 'Litri' : 'Kg' }[CS.unita]}</small><b>${esc(CS.qta || '0')}</b></button>
          ${kgMode ? '' : '<button type="button" class="kp-pm" data-act="qta+" aria-label="Più uno">+</button>'}
        </div>
      </div>
      ${isSfuso(p) ? `<div class="sf-unita">${p.pesoSacco && CS.modo === 'arrivo' && !inLitri(p) ? `<div class="segmented mini"><button type="button" data-act="unita" data-u="sacchi" class="${CS.unita === 'sacchi' ? 'on' : ''}">${Nome(nomeSacco(p, 2))}</button><button type="button" data-act="unita" data-u="kg" class="${CS.unita === 'kg' ? 'on' : ''}">${inLitri(p) ? 'Litri' : 'Kg'}</button></div>` : ''}<span>${CS.unita === 'sacchi' ? `${fmtSacchi(parseInt(CS.qta, 10) || 0, p)} da ${fmtSf(p, p.pesoSacco)} = <b>${fmtSf(p, qtaCarico(p).q)}</b>` : `Scrivi i ${nomeBase(p)} con la virgola, es. 2,5`}</span></div>` : ''}
      ${kgPezzo(p) ? `<div class="sf-unita"><div class="segmented mini"><button type="button" data-act="unita" data-u="kg" class="${CS.unita === 'kg' ? 'on' : ''}">Kg</button><button type="button" data-act="unita" data-u="pz" class="${CS.unita !== 'kg' ? 'on' : ''}">Pezzi</button></div><span>${CS.unita === 'kg' ? (qtaCarico(p).kg > 0 ? `${fmtNum(qtaCarico(p).kg)} kg ≈ <b>${qtaCarico(p).q} pezzi</b> da ${fmtNum(p.pesoPezzo)} g` : `Scrivi i kg arrivati, es. 2,5: diventano pezzi (${fmtNum(p.pesoPezzo)} g l'uno)`) : `Si contano i pezzi`}</span></div>` : ''}
      <div class="date-preview ${pr.err ? 'err' : ''} ${pr.faint ? 'faint' : ''}">${esc(pr.t)}</div>
      <div class="keypad">${['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(k => `<button type="button" data-act="kp" data-k="${k}">${k}</button>`).join('')}
        ${virgola ? `<button type="button" data-act="kp" data-k=",">,</button><button type="button" data-act="kp" data-k="0">0</button><button type="button" data-act="kp" data-k="back" aria-label="Cancella">⌫</button>
        <button type="button" class="ok largo" data-act="carico-salva">Salva</button>` : `<button type="button" data-act="kp" data-k="back" aria-label="Cancella">⌫</button><button type="button" data-act="kp" data-k="0">0</button>
        <button type="button" class="ok" data-act="carico-salva">Salva</button>`}</div>
      <div class="ar-sotto"><label class="ar-sw"><span class="imp-switch"><input type="checkbox" data-act="senza" ${CS.senza ? 'checked' : ''}><span></span></span>Senza scadenza</label>
        <button class="bn-pill" type="button" data-act="carico-annulla">Annulla</button></div>
    </section>`;
    const gia = lottiAttivi().filter(l => l.prodottoId === p.id).sort((a, b) => (a.scadenza || '9').localeCompare(b.scadenza || '9'));
    if (gia.length) html += `<div class="ct-sez"><span>Già in negozio</span><b class="ar-n">${fq(p, gia.reduce((t, l) => t + (+l.quantita || 0), 0))}</b></div><div class="bn-lista">${gia.map(rigaLottoAr).join('')}</div>`;
  }
  const oggi = [...S.lotti.values()].filter(l => l.arrivo === todayISO() && (l.origine || 'arrivo') === CS.modo).sort((a, b) => b.creato - a.creato);
  html += `<div class="ct-sez"><span>${inv ? 'Contati oggi' : 'Arrivati oggi'}</span>${oggi.length ? `<b class="ar-n">${oggi.length} · ${totaleQta(oggi.map(l => ({ prodottoId: l.prodottoId, qta: l.quantita })))}</b>` : ''}</div>`;
  html += oggi.length ? `<div class="bn-lista">${oggi.map(l => {
    const pp = prodotto(l.prodottoId);
    return `<button class="bn-riga" type="button" data-act="lot-modifica" data-id="${esc(l.id)}"><span class="bn-tx"><span class="bn-nm">${esc(pp ? pp.nome : '?')}</span><span class="bn-sb">${l.sacchi ? fmtSacchi(l.sacchi, pp) + ' = ' : l.kg ? fmtNum(l.kg) + ' kg = ' : ''}${fq(pp, l.quantita)} · ${l.scadenza ? 'scade ' + fmtDate(l.scadenza) : 'senza scadenza'}${l.creato ? ' · ' + fmtOra(l.creato) : ''}</span></span>${FRECCIA_B}</button>`;
  }).join('')}</div>` : `<div class="empty">Ancora niente oggi.</div>`;
  return { title: inv ? 'Inventario' : 'Arrivi', html, back: '#home', tab: 'carico', onScan: caricoScan };
};
function avvisoSoloUscite(p) { toast(`${p.nome}: per ${perSoloUscite(p)} non si registrano arrivi e inventario. Al banco si scansionano solo le vendite.`, { err: true, ms: 6000 }); }
async function caricoScan(code) {
  const p = byCode(code);
  if (p && soloUscite(p) && (!CS.pid || p.id !== CS.pid)) { avvisoSoloUscite(p); return; }
  const go = p2 => { if (soloUscite(p2)) { avvisoSoloUscite(p2); return; } CS = caricoPer(p2, CS.modo); render(); };
  if (CS.pid) {
    if (p && p.id === CS.pid) {
      if (isSfuso(p) && CS.unita === 'kg') {
        if (!p.pesoSacco) { toast(`Scrivi i ${nomeBase(p)} con i tasti`, { err: true }); return; }
        CS.qta = fmtNum(r3((parseNum(CS.qta) || 0) + p.pesoSacco)); CS.qtaFresh = false; render(); toast(`${inLitri(p) ? 'Litri' : 'Kg'}: ${CS.qta}`); return;
      }
      CS.qta = String((parseInt(CS.qta, 10) || 0) + 1); render(); toast(`${isSfuso(p) ? Nome(nomeSacco(p, 2)) : 'Quantità'}: ${CS.qta}`); return;
    }
    const pronto = CS.senza || parseScadenza(CS.scad);
    if (!pronto) { toast(`Prima scrivi la scadenza di ${prodotto(CS.pid).nome}, oppure premi Annulla`, { err: true }); return; }
    const ok = await salvaCarico(); if (!ok) return;
  }
  if (p) go(p); else collegaCodice(code, go);
}
/* una confezione nuova in negozio: all'arrivo si segna anche nell'ordine aperto */
async function aggiungiConfezione(p, { modo, qta, sacchi = null, kg = null, ordine = qta, scad = null }) {
  const l = { id: uid('l'), prodottoId: p.id, quantita: qta, scadenza: scad, arrivo: todayISO(), creato: Date.now(), stato: 'attivo', gestito: false, nota: '', ordineId: null, origine: modo, sprechi: [] };
  if (sacchi) l.sacchi = sacchi;
  if (kg) l.kg = kg;   // arrivato a kg (i pezzi sono contati dal peso medio): per il confronto con le fatture
  if (modo === 'arrivo') l.qtaIniziale = qta;   // per il confronto con le fatture
  if (modo === 'arrivo') {
    const info = infoOrdine(p);
    if (info) {
      const righe = info.o.righe.map(r => r.prodottoId === p.id ? { ...r, ricevuto: r3((r.ricevuto || 0) + ordine) } : r);
      await save('ordini', { ...info.o, righe }); l.ordineId = info.o.id; l.ordineQta = ordine;
    }
  }
  await save('lotti', l);
  return l;
}
async function salvaCarico() {
  const p = prodotto(CS.pid); if (!p) return false;
  const qc = qtaCarico(p), qta = qc.q;
  if (!(qta > 0)) { toast(isSfuso(p) && CS.unita === 'kg' ? `Scrivi quanti ${nomeBase(p)}` : kgPezzo(p) && CS.unita === 'kg' ? 'Scrivi quanti kg sono arrivati' : 'La quantità deve essere almeno 1', { err: true }); return false; }
  let scad = null;
  if (!CS.senza) {
    const r = parseScadenza(CS.scad);
    if (!r) { toast('Scrivi la scadenza: 6 cifre, per esempio 280527', { err: true }); return false; }
    scad = r.iso;
    if (daysUntil(scad) < 0 && !(await confirmBox(`La data ${fmtDate(scad)} è già passata. Salvo lo stesso?`, { ok: 'Salva' }))) return false;
  }
  const l = await aggiungiConfezione(p, { modo: CS.modo, qta, sacchi: qc.sacchi, kg: qc.kg, ordine: qc.ordine, scad });
  const cosa = isSfuso(p) ? `${qc.sacchi ? fmtSacchi(qc.sacchi, p) + ' (' + fmtSf(p, qta) + ')' : fmtSf(p, qta)} di ${p.nome}` : qc.kg ? `${fmtNum(qc.kg)} kg = ${qta} pz di ${p.nome}` : `${qta} × ${p.nome}`;
  toast(`Salvato: ${cosa}${scad ? ' · scade ' + fmtDate(scad) : ''}`, { action: { label: 'Annulla', run: () => annullaLotto(l.id) } });
  CS = nuovoCarico(CS.modo);
  render();
  return true;
}
async function annullaLotto(id) {
  const l = S.lotti.get(id); if (!l) return;
  if (l.ordineId) {
    const o = S.ordini.get(l.ordineId);
    if (o) await save('ordini', { ...o, righe: o.righe.map(r => r.prodottoId === l.prodottoId ? { ...r, ricevuto: Math.max(0, r3((r.ricevuto || 0) - (l.ordineQta ?? l.quantita))) } : r) });
  }
  await remove('lotti', id); toast('Tolto'); render();
}

/* =========================================================
   SCADENZE
   ========================================================= */
/* «In scadenza» (dalla 1.22.1, la prima): tutti i colori, gialli compresi, senza i gestiti; «Urgenti» solo scaduti, rossi e arancioni.
   Dalla 1.47.0: filtri in una riga con il numero, «Cerca o scansiona», data colorata a sinistra e Gestito · Esaurito · Buttato in una riga. */
let SZ = { filtro: 'inscadenza', q: '' };
const FILTRI = [['inscadenza', 'In scadenza'], ['urgenti', 'Urgenti'], ['scaduti', 'Scaduti'], ['gestiti', 'Gestiti'], ['tutti', 'Tutti']];
const FASCE = [['scaduto', 'Scaduti'], ['rosso', 'Scadono a brevissimo'], ['arancio', 'Scadono presto'], ['giallo', 'Entro il mese'], ['ok', 'Più avanti']];
function nelFiltro(l, filtro) {
  if (!l.scadenza) return filtro === 'tutti';
  const f = fascia(l);
  if (filtro === 'gestiti') return !!l.gestito;
  if (filtro === 'urgenti') return !l.gestito && ['scaduto', 'rosso', 'arancio'].includes(f);
  if (filtro === 'scaduti') return f === 'scaduto';
  if (filtro === 'inscadenza') return !l.gestito && f !== 'ok';
  return true;
}
function lottiFiltrati() {
  const q = norm(SZ.q);
  return lottiAttivi().filter(l => {
    if (q) { const p = prodotto(l.prodottoId); return !!p && q.split(' ').every(w => norm(p.nome).includes(w)); }
    return nelFiltro(l, SZ.filtro);
  }).sort((a, b) => (a.scadenza || '9').localeCompare(b.scadenza || '9'));
}
/* la data nel riquadro: giorno/mese e quanto manca (l'anno se è lontana) */
function dataLotto(l) {
  if (!l.scadenza) return '<b>—</b><small>senza</small>';
  const d = daysUntil(l.scadenza), rel = d === 0 ? 'oggi' : d === 1 ? 'domani' : d === -1 ? 'ieri' : d < 0 ? `${-d} gg fa` : d < 100 ? `tra ${d} gg` : '20' + l.scadenza.slice(2, 4);
  return `<b>${fmtDate(l.scadenza).slice(0, 5)}</b><small>${rel}</small>`;
}
function rigaLotto(l) {
  const p = prodotto(l.prodottoId), f = l.scadenza ? fascia(l) : 'nessuna';
  return `<div class="sc-lot ${l.gestito ? 'gestito' : ''}">
    <button class="sc-su" type="button" data-act="lot-modifica" data-id="${esc(l.id)}" aria-label="Modifica ${esc(p ? p.nome : '')}"><span class="sc-dt ${f}">${dataLotto(l)}</span>
      <span class="sc-tx"><span class="sc-nm">${esc(p ? p.nome : '?')}</span><span class="sc-sb">${esc(p ? nomeForn(p.fornitoreId) : '')} · ${fq(p, l.quantita)}${p && p.tipoScadenza === 'entro' ? '<span class="sc-tg fr">fresco</span>' : ''}${p && p.sfuso ? '<span class="sc-tg sf">sfuso</span>' : ''}</span>
      ${l.gestito ? `<span class="sc-ges">${svgB(ICO_OK, 16)}${esc(l.nota || 'Gestito')}</span>` : ''}</span></button>
    <div class="sc-az"><button type="button" class="${l.gestito ? 'on' : ''}" data-act="lot-gestito" data-id="${esc(l.id)}" aria-pressed="${!!l.gestito}">${l.gestito ? svgB(ICO_OK, 16) : ''}Gestito</button><button type="button" data-act="lot-esaurito" data-id="${esc(l.id)}">Esaurito</button><button type="button" class="ros" data-act="lot-buttato" data-id="${esc(l.id)}">Buttato</button></div></div>`;
}
function listaScadenzeHTML() {
  const ls = lottiFiltrati();
  const testa = `<div class="ct-sez"><span>${ls.length === 1 ? '1 confezione' : ls.length + ' confezioni'}</span>${ls.some(l => l.scadenza) ? '<button class="ct-pill" type="button" data-act="sz-condividi">Condividi</button>' : ''}</div>`;
  if (!ls.length) {
    const msg = SZ.q ? 'Nessun prodotto caricato con questo nome.' : SZ.filtro === 'urgenti' ? 'Niente di urgente. Ottimo!' : SZ.filtro === 'inscadenza' ? 'Niente in scadenza. Ottimo!' : 'Niente da mostrare.';
    const altri = !SZ.q && SZ.filtro !== 'tutti' && lottiAttivi().length;
    return `<div class="empty">${msg}${altri ? `<div style="margin-top:10px"><button class="ct-pill" type="button" data-act="sz-filtro" data-f="tutti">Tutti</button></div>` : ''}</div>`;
  }
  let html = testa;
  if (SZ.q && SZ.filtro !== 'tutti') html += `<div class="faint small">Ricerca su tutti i prodotti caricati, non solo «${esc((FILTRI.find(x => x[0] === SZ.filtro) || ['', ''])[1])}».</div>`;
  for (const [k, label] of [...FASCE, ['nessuna', 'Senza scadenza']]) {
    const g = ls.filter(l => (l.scadenza ? fascia(l) : 'nessuna') === k);
    if (!g.length) continue;
    html += `<div class="ct-sez"><span>${label}</span><b class="ar-n">${g.length}</b></div><div class="sc-lista">${g.map(rigaLotto).join('')}</div>`;
  }
  return html;
}
const chipsScadenze = () => { const ls = lottiAttivi();
  return `<div class="ct-filtri" role="group" aria-label="Filtri">${FILTRI.map(([k, l]) => `<button class="ct-chip ${SZ.filtro === k && !SZ.q ? 'on' : ''}" type="button" data-act="sz-filtro" data-f="${k}" aria-pressed="${SZ.filtro === k}">${l} <small class="ct-n">${ls.filter(x => nelFiltro(x, k)).length}</small></button>`).join('')}</div>`; };
routes.scadenze = arg => {
  if (arg === '30') arg = 'inscadenza';   // vecchio filtro «Entro 30 giorni»
  if (current.fresh && arg && FILTRI.some(f => f[0] === arg)) SZ.filtro = arg;
  const html = `${segScad('s')}
    <label class="ct-cerca">${svgB(ICO_CERCA, 22)}<input type="search" id="szQ" placeholder="Cerca o scansiona" value="${esc(SZ.q)}" autocomplete="off" aria-label="Cerca un prodotto per nome"></label>
    <div id="szChips">${chipsScadenze()}</div>
    <div id="szList" class="ct-sotto">${listaScadenzeHTML()}</div>`;
  return {
    title: 'Scadenze', html, back: '#home', tab: 'scadenze',
    mount: b => { const i = b.querySelector('#szQ'); i.addEventListener('input', () => { SZ.q = i.value; b.querySelector('#szList').innerHTML = listaScadenzeHTML(); b.querySelector('#szChips').innerHTML = chipsScadenze(); }); },
    onScan: code => { const p = byCode(code); if (p) { SZ.q = p.nome; SZ.filtro = 'tutti'; render(); } else collegaCodice(code, p2 => { SZ.q = p2.nome; SZ.filtro = 'tutti'; render(); }); }
  };
};
function testoScadenze() {   // quello che si vede nella pagina (filtro e ricerca)
  const ls = lottiFiltrati().filter(l => l.scadenza);
  if (!ls.length) return 'Nessun prodotto in scadenza.';
  return `Scadenze ${fmtDate(todayISO())}${SZ.q ? '' : ' · ' + ((FILTRI.find(x => x[0] === SZ.filtro) || ['', ''])[1])}:\n` + ls.map(l => { const p = prodotto(l.prodottoId); return `- ${fmtDate(l.scadenza)} ${p ? p.nome : '?'} (${fq(p, l.quantita)})${l.gestito ? ' – ' + (l.nota || 'gestito') : ''}`; }).join('\n');
}

/* =========================================================
   SPRECHI
   ========================================================= */
const MOTIVI = ['Scaduto', 'In scadenza', 'Rovinato', 'Consumo interno', 'Omaggio', 'Reso al fornitore', 'Altro'];
/* uscite per la cucina (pasti, pane, dolci): stanno con gli sprechi ma non sono una perdita (dalla 1.15.0) */
const isCucina = r => r.tipo === 'cucina';
const perso = r => r.motivo !== 'Reso al fornitore' && !isCucina(r);   // il reso al fornitore esce dal negozio ma non è una perdita
async function migraSprechi() {
  if (S.meta.sprechiMigrati) return;
  const recs = [];
  for (const l of S.lotti.values()) for (const sp of (l.sprechi || [])) {
    const p = prodotto(l.prodottoId);
    recs.push({ id: uid('s'), prodottoId: l.prodottoId, qta: sp.qta, data: sp.data, motivo: 'Scaduto', lottoId: l.id, scadenza: l.scadenza, prezzoAcquisto: p ? (costoUnita(p) ?? null) : null, creato: Date.now() });
  }
  if (recs.length) await saveMany('sprechi', recs);
  await setMeta('sprechiMigrati', true);
}
function sprecoModal({ lot = null, prod = null, qta = null, vuoto = false }) {
  const p = lot ? prodotto(lot.prodottoId) : prod;
  if (!p) return;
  const sf = isSfuso(p);
  const max = lot ? lot.quantita : 9999;
  const iniziale = sf ? (vuoto ? null : qta != null ? qta : (lot ? lot.quantita : null)) : Math.min(max, qta || (lot ? lot.quantita : 1));
  let motivo = lot && lot.scadenza ? (daysUntil(lot.scadenza) < 0 ? 'Scaduto' : 'In scadenza') : 'Rovinato';
  openModal(`${mhead(sf ? 'Quanto ne togli?' : 'Quanti ne togli?')}
    <div class="faint">${esc(p.nome)}${lot && lot.scadenza ? ' · scade ' + fmtDate(lot.scadenza) : ''}${lot ? ' · in negozio ' + fq(p, lot.quantita) : ''}</div>
    ${sf ? `<label class="field">${inLitri(p) ? 'Litri <span class="hint">con la virgola: 0,25 = 250 ml</span>' : 'Kg <span class="hint">con la virgola: 0,25 = 250 g</span>'}<input type="text" inputmode="decimal" id="bQ" value="${iniziale != null ? fmtNum(r3(iniziale)) : ''}" autocomplete="off"></label>
    <div class="chips">${[0.1, 0.25, 0.5, 1].map(k => `<button type="button" class="chip" data-kg="${k}">${fmtSf(p, k)}</button>`).join('')}${lot ? `<button type="button" class="chip" data-kg="${r3(lot.quantita)}">Tutto (${fmtSf(p, lot.quantita)})</button>` : ''}</div>`
    : `<div class="stepper"><button type="button" data-x="-" aria-label="Meno">−</button><input type="number" inputmode="numeric" id="bQ" value="${iniziale}" min="1" ${lot ? `max="${max}"` : ''}><button type="button" data-x="+" aria-label="Più">+</button></div>`}
    <div class="field" style="font-weight:600">Perché
      <div class="chips" id="bMot">${MOTIVI.map(m => `<button type="button" class="chip ${m === motivo ? 'on' : ''}" data-m="${m}">${m}</button>`).join('')}</div>
      <input type="text" id="bAltro" placeholder="Scrivi il motivo" hidden></div>
    <button class="btn primary block" type="button" data-x="ok" style="background:var(--red);border-color:var(--red)">Registra</button>`, b => {
    const i = b.querySelector('#bQ'), altro = b.querySelector('#bAltro');
    if (sf) { $$('[data-kg]', b).forEach(c => c.onclick = () => { i.value = fmtNum(+c.dataset.kg); }); if (!i.value) setTimeout(() => i.focus(), 50); }
    else {
      b.querySelector('[data-x="-"]').onclick = () => { i.value = Math.max(1, (+i.value || 1) - 1); };
      b.querySelector('[data-x="+"]').onclick = () => { i.value = Math.min(max, (+i.value || 0) + 1); };
    }
    $$('#bMot [data-m]', b).forEach(c => c.onclick = () => {
      motivo = c.dataset.m; $$('#bMot [data-m]', b).forEach(x => x.classList.toggle('on', x === c));
      altro.hidden = motivo !== 'Altro'; if (!altro.hidden) altro.focus();
    });
    b.querySelector('[data-x=ok]').onclick = async () => {
      let n;
      if (sf) { n = r3(parseNum(i.value)); if (!(n > 0)) { toast(`Scrivi quanti ${nomeBase(p)}`, { err: true }); return; } n = Math.min(r3(max), n); }
      else n = Math.min(max, Math.max(1, parseInt(i.value, 10) || 1));
      const m = motivo === 'Altro' ? (altro.value.trim() || 'Altro') : motivo;
      closeModal();
      await registraSpreco({ p, lot, qta: n, motivo: m });
    };
  });
}
async function registraSpreco({ p, lot, qta, motivo }) {
  const rec = { id: uid('s'), prodottoId: p.id, qta, data: todayISO(), motivo, lottoId: lot ? lot.id : null, scadenza: lot ? lot.scadenza : null, prezzoAcquisto: costoUnita(p) ?? null, creato: Date.now() };
  await save('sprechi', rec);
  if (lot) {
    const cur = S.lotti.get(lot.id) || lot;
    await save('lotti', qta >= r3(cur.quantita) ? { ...cur, stato: 'buttato', chiuso: todayISO() } : { ...cur, quantita: r3(cur.quantita - qta) });
  }
  const v = perso(rec) && rec.prezzoAcquisto != null ? ' · ' + fmtEuro(rec.prezzoAcquisto * qta) : '';
  toast(`Tolti ${isSfuso(p) ? fmtSf(p, qta) : fmtNum(qta)} · ${motivo}${v}`, { action: { label: 'Annulla', run: () => annullaSpreco(rec.id) } });
  render();
}
async function annullaSpreco(id) {
  const r = S.sprechi.get(id); if (!r) return;
  if (r.lottoId) {
    const l = S.lotti.get(r.lottoId);
    if (l) await save('lotti', l.stato === 'buttato' ? { ...l, stato: 'attivo', chiuso: null } : { ...l, quantita: r3(l.quantita + r.qta) });
  }
  await remove('sprechi', id); toast('Spreco annullato'); render();
}
const ICO_CONDIVIDI = '<path d="M12 15V4M8 8l4-4 4 4M5 13v6h14v-6"/>';
let SPF = 'mese';
const PERIODI = [['mese', 'Questo mese', 'Mese'], ['scorso', 'Mese scorso', 'Scorso'], ['anno', 'Ultimi 12 mesi', '12 mesi'], ['tutto', 'Tutto', 'Tutto']];
function periodo(f) {
  const t = new Date(), y = t.getFullYear(), m = t.getMonth();
  if (f === 'mese') return [todayISO(new Date(y, m, 1)), todayISO(t)];
  if (f === 'scorso') return [todayISO(new Date(y, m - 1, 1)), todayISO(new Date(y, m, 0))];
  if (f === 'anno') return [todayISO(new Date(y - 1, m, t.getDate() + 1)), todayISO(t)];
  return ['0000-00-00', '9999-12-31'];
}
const valoreSpreco = r => perso(r) && r.prezzoAcquisto != null ? r.prezzoAcquisto * r.qta : null;
function sprechiPeriodo(f) { const [da, a] = periodo(f); return [...S.sprechi.values()].filter(r => !isCucina(r) && r.data >= da && r.data <= a).sort((x, y) => y.data.localeCompare(x.data) || y.creato - x.creato); }
const segScad = on => `<div class="segmented"><a href="#scadenze" class="${on === 's' ? 'on' : ''}">Scadenze</a><a href="#sprechi" class="${on === 'w' ? 'on' : ''}">Sprechi</a></div>`;
/* il nome del periodo nel riquadro scuro: dicembre, novembre, ultimi 12 mesi, sempre */
const nomePeriodo = f => { const t = new Date(); return f === 'mese' ? MESI[t.getMonth()] : f === 'scorso' ? MESI[(t.getMonth() + 11) % 12] : f === 'anno' ? 'ultimi 12 mesi' : 'da sempre'; };
const COLORI_MOTIVO = { 'Scaduto': '#F08A7E', 'In scadenza': '#F4A261', 'Rovinato': '#F2C14E', 'Consumo interno': '#B9C7B4', 'Omaggio': '#9CC3E6' };
/* SPRECHI (nuovo dalla 1.47.0): un riquadro scuro con il valore perso e la barra per motivo; Registra · Condividi; le righe si toccano */
routes.sprechi = () => {
  const list = sprechiPeriodo(SPF), persi = list.filter(perso);
  const tot = list.reduce((t, r) => t + (valoreSpreco(r) || 0), 0);
  const senzaPrezzo = persi.filter(r => r.prezzoAcquisto == null).length;
  const perMotivo = new Map();
  for (const r of persi) { const v = valoreSpreco(r); if (v) perMotivo.set(r.motivo, (perMotivo.get(r.motivo) || 0) + v); }
  const motivi = [...perMotivo.entries()].sort((a, b) => b[1] - a[1]);
  const colore = m => COLORI_MOTIVO[m] || '#D9D3C7';
  const per = new Map();
  for (const r of persi) { const e = per.get(r.prodottoId) || { qta: 0, val: 0 }; e.qta += r.qta; e.val += valoreSpreco(r) || 0; per.set(r.prodottoId, e); }
  const top = [...per.entries()].sort((a, b) => b[1].val - a[1].val || b[1].qta - a[1].qta).slice(0, 5);
  let html = segScad('w') + `<div class="ct-filtri" role="group" aria-label="Periodo">${PERIODI.map(([k, , c]) => `<button class="ct-chip ${SPF === k ? 'on' : ''}" type="button" data-act="sp-periodo" data-f="${k}" aria-pressed="${SPF === k}">${c}</button>`).join('')}</div>
    <section class="sp-hero" aria-label="Valore perso">
      <span class="sp-h-lab">Valore perso · ${esc(nomePeriodo(SPF))}</span>
      <b class="sp-h-num">${fmtEuro(tot)}</b>
      <span class="sp-h-sub">${persi.length ? `${totaleQta(persi)} buttati · al prezzo d'acquisto` : 'Niente buttato in questo periodo'}</span>
      ${tot > 0 ? `<div class="sp-barra" role="img" aria-label="${esc(motivi.map(([m, v]) => `${m} ${Math.round(v / tot * 100)}%`).join(', '))}">${motivi.map(([m, v]) => `<i style="width:${(v / tot * 100).toFixed(1)}%;background:${colore(m)}"></i>`).join('')}</div>
      <div class="sp-leg">${motivi.map(([m, v]) => `<span><i style="background:${colore(m)}"></i>${esc(m)}</span><b>${fmtEuro(v)}</b>`).join('')}</div>` : ''}
      ${senzaPrezzo ? `<span class="sp-h-nota">Per ${senzaPrezzo} ${senzaPrezzo === 1 ? 'riga manca' : 'righe manca'} il prezzo d'acquisto: non ${senzaPrezzo === 1 ? 'è contata' : 'sono contate'}.</span>` : ''}
    </section>
    <div class="sp-az"><div class="bn-azioni due"><button class="bn-az sp-reg" type="button" data-act="spreco-nuovo">${svgB(ICO_MODI.spreco, 22)}<span>Registra</span></button><button class="bn-az" type="button" data-act="sp-condividi" ${list.length ? '' : 'disabled'}>${svgB(ICO_CONDIVIDI, 22)}<span>Condividi</span></button></div>
    <div class="faint small" style="text-align:center">Oppure scansiona il prodotto da buttare.</div></div>`;
  if (top.length > 1) html += `<div class="ct-sez"><span>Più buttati</span></div><div class="bn-lista">${top.map(([pid, e]) => { const p = prodotto(pid); return `<div class="bn-riga sp-fermo"><span class="bn-tx"><span class="bn-nm">${esc(p ? p.nome : '?')}</span><span class="bn-sb">${esc(p ? nomeForn(p.fornitoreId) : '')}</span></span><span class="bn-pr"><b>${e.val ? fmtEuro(e.val) : '–'}</b><time>${fq(p, e.qta)}</time></span></div>`; }).join('')}</div>`;
  html += `<div class="ct-sez"><span>Elenco</span><b class="ar-n">${list.length}</b></div>`;
  html += list.length ? `<div class="bn-lista">${list.map(r => {
    const p = prodotto(r.prodottoId), v = valoreSpreco(r);
    return `<button class="bn-riga" type="button" data-act="spreco-mod" data-id="${esc(r.id)}"><span class="bn-tx"><span class="bn-nm">${esc(p ? p.nome : 'Prodotto eliminato')}</span>
      <span class="bn-sb">${fmtDate(r.data).slice(0, 5)} · ${fq(p, r.qta)} · ${esc(r.motivo)}${r.scadenza ? ' · scadenza ' + fmtDate(r.scadenza) : ''}</span></span><span class="bn-pr"><b>${v != null ? fmtEuro(v) : '–'}</b></span></button>`;
  }).join('')}</div>` : `<div class="empty">Nessuno spreco in questo periodo.</div>`;
  return {
    title: 'Sprechi', html, back: '#scadenze', tab: 'scadenze',
    onScan: code => { const p = byCode(code); if (p) sprecoModal({ prod: p }); else collegaCodice(code, p2 => sprecoModal({ prod: p2 })); }
  };
};
function testoSprechi() {
  const list = sprechiPeriodo(SPF), lab = PERIODI.find(x => x[0] === SPF)[1];
  const tot = list.reduce((t, r) => t + (valoreSpreco(r) || 0), 0);
  return `Sprechi – ${lab.toLowerCase()}: ${totaleQta(list.filter(perso))}, ${fmtEuro(tot)}\n` +
    list.map(r => { const p = prodotto(r.prodottoId), v = valoreSpreco(r); return `- ${fmtDate(r.data)} ${p ? p.nome : '?'}: ${fq(p, r.qta)} (${r.motivo})${v != null ? ' ' + fmtEuro(v) : ''}`; }).join('\n');
}

/* =========================================================
   BANCO: vendita, reso e spreco al banco
   - il cassiere batte in cassa come sempre e intanto scansiona qui
   - ogni vendita toglie i pezzi dalla confezione che scade prima
   - un codice sconosciuto non blocca: la vendita resta "da sistemare"
   ========================================================= */
const ICO_ANNULLA = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICO_GRIGLIA = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
const MODI_BANCO = [['vendita', 'Vendita'], ['reso', 'Reso'], ['spreco', 'Spreco'], ['cucina', 'Cucina']];
const RAGGRUPPA_MS = 3 * 60 * 1000;   // lo stesso prodotto scansionato di nuovo entro 3 minuti va sulla stessa riga
let BANCO = { modo: 'vendita', tutte: false };

/* prezzo di vendita: quello scritto a mano comanda; se non c'è, il calcolato (il prezzo del listino non si usa più) */
const prezzoVendita = p => p ? (p.prezzoManuale ?? prezzoCalcolato(p) ?? null) : null;
const prezzoRiga = v => v.prezzo ?? (v.prodottoId ? prezzoVendita(prodotto(v.prodottoId)) : null);
/* arrotonda ai centesimi come la cassa (0,525 → 0,53), senza gli errori dei decimali del computer */
const centesimi = x => Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-6) / 100;
const importo = v => { const pr = prezzoRiga(v); return pr == null ? null : centesimi(pr * v.qta * (v.tipo === 'reso' ? -1 : 1)); };
/* pezzi venduti che non risultavano in negozio; per lo sfuso si ignora il piccolo avanzo del sacco */
const mancaVisibile = v => !soloUscite(prodotto(v.prodottoId)) && (v.mancanti || 0) > (isSfuso(prodotto(v.prodottoId)) ? Math.max(tolleranza(prodotto(v.prodottoId)), 0.001) : 0);
const fmtOra = ts => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const venditeDel = data => [...S.vendite.values()].filter(v => v.data === data).sort((a, b) => b.creato - a.creato);
const ultimaRiga = () => venditeDel(todayISO()).find(v => v.origine !== 'pacco') || null;   // i pacchi regalo pagati non sono del Banco (dalla 1.43.0)
const daSistemare = () => [...S.vendite.values()].filter(v => !v.prodottoId && v.codice);

/* le operazioni del banco vanno in fila, così due scansioni veloci non si pestano i piedi */
let codaBanco = Promise.resolve();
function inCoda(fn) {
  codaBanco = codaBanco.then(fn).catch(err => { console.error(err); toast('Qualcosa non ha funzionato: ' + err.message, { err: true }); });
  return codaBanco;
}

/* confezioni di un prodotto, prima quella che scade prima */
function lottiFEFO(pid) {
  return lottiAttivi().filter(l => l.prodottoId === pid && (+l.quantita || 0) > 0)
    .sort((a, b) => (a.scadenza || '9999-99-99').localeCompare(b.scadenza || '9999-99-99') || (a.creato || 0) - (b.creato || 0));
}
/* per le vendite (dalla 1.27.2): prima le confezioni buone (e quelle scadute ma «gestite», es. in offerta), per ultime quelle
   scadute. Così una confezione scaduta non sparisce dalle Scadenze perché al banco si è venduto lo stesso prodotto da una
   confezione nuova: resta finché non la butti, la metti in offerta o la correggi. */
function lottiVendita(pid) {
  const ls = lottiFEFO(pid), oggi = todayISO(), scaduto = l => l.scadenza && l.scadenza < oggi && !l.gestito;
  return [...ls.filter(l => !scaduto(l)), ...ls.filter(scaduto)];
}
function unisci(a, b) {
  const m = new Map();
  for (const x of [...(a || []), ...(b || [])]) m.set(x.lottoId, (m.get(x.lottoId) || 0) + x.qta);
  return [...m.entries()].map(([lottoId, qta]) => ({ lottoId, qta })).filter(x => x.qta > 0);
}
/* segno -1: toglie i pezzi dalle confezioni (a zero diventano esaurite); +1: li rimette */
async function muovi(prelievi, segno) {
  const mod = new Map();
  for (const pr of prelievi || []) {
    const l = mod.get(pr.lottoId) || S.lotti.get(pr.lottoId);
    // confezione cancellata, o di un prodotto tolto dal catalogo: resta com'è (non torna in negozio)
    if (!l || !pr.qta || l.stato === 'eliminato' || !S.prodotti.has(l.prodottoId)) continue;
    let n;
    if (segno > 0) n = l.stato === 'attivo' ? { ...l, quantita: r3((+l.quantita || 0) + pr.qta) } : { ...l, stato: 'attivo', chiuso: null, esauritoDaVendita: false, quantita: r3((l.avanzo || 0) + pr.qta), avanzo: 0 };
    else {
      const q = Math.max(0, r3((+l.quantita || 0) - pr.qta));
      n = q > 0 ? { ...l, quantita: q } : { ...l, quantita: 0, stato: 'esaurito', chiuso: todayISO(), esauritoDaVendita: true };
    }
    mod.set(l.id, n);
  }
  if (mod.size) await saveMany('lotti', [...mod.values()]);
}
async function preleva(pid, qta, { fefo = false } = {}) {   // fefo: in cucina si usa prima quello che scade prima, anche se scaduto
  if (soloUscite(prodotto(pid))) return { prelievi: [], mancanti: 0 };   // solo uscite: si registra la quantità, il magazzino non c'è
  const prelievi = []; let resto = r3(qta);
  for (const l of fefo ? lottiFEFO(pid) : lottiVendita(pid)) {
    if (resto <= 0) break;
    const t = r3(Math.min(+l.quantita || 0, resto));
    if (t > 0) { prelievi.push({ lottoId: l.id, qta: t }); resto = r3(resto - t); }
  }
  await muovi(prelievi, -1);
  const tol = tolleranza(prodotto(pid));
  if (tol > 0) await chiudiAvanzi(pid, tol, fefo);
  return { prelievi, mancanti: resto };   // mancanti: venduti ma non risultavano in negozio
}
/* sfuso: il sacco più vecchio con solo un piccolo avanzo si considera finito e si passa al successivo.
   L'avanzo resta scritto sulla confezione, così "annulla" lo rimette a posto. */
async function chiudiAvanzi(pid, tol, fefo = false) {
  const ls = fefo ? lottiFEFO(pid) : lottiVendita(pid), chiusi = [];
  for (let i = 0; i < ls.length - 1; i++) {
    const l = ls[i];
    if ((+l.quantita || 0) >= tol) break;
    chiusi.push({ ...l, avanzo: r3(l.quantita), quantita: 0, stato: 'esaurito', chiuso: todayISO(), esauritoDaVendita: true });
  }
  if (chiusi.length) await saveMany('lotti', chiusi);
}
async function vendiPeso(p, kg, { origine = 'scansione' } = {}) {
  const ora = Date.now(), sp = spesaPerVendita(), r = await preleva(p.id, kg);
  await save('vendite', { id: uid('v'), tipo: 'vendita', data: todayISO(), creato: ora, aggiornato: ora, prodottoId: p.id, nome: p.nome, codice: null, qta: r3(kg), prezzo: prezzoVendita(p), sfuso: true, prelievi: r.prelievi, mancanti: r.mancanti, origine, ...(sp ? { spesa: sp.id, tessera: sp.codice } : {}) });
  render();
}

async function vendi(p, { origine = 'scansione' } = {}) {
  const u = ultimaRiga(), ora = Date.now(), sp = spesaPerVendita();
  if (u && u.tipo === 'vendita' && u.prodottoId === p.id && (u.spesa || null) === (sp ? sp.id : null) && ora - (u.aggiornato || u.creato) < RAGGRUPPA_MS) return cambiaQta(u.id, 1);
  const r = await preleva(p.id, 1);
  await save('vendite', { id: uid('v'), tipo: 'vendita', data: todayISO(), creato: ora, aggiornato: ora, prodottoId: p.id, nome: p.nome, codice: null, qta: 1, prezzo: prezzoVendita(p), prelievi: r.prelievi, mancanti: r.mancanti, origine, ...(sp ? { spesa: sp.id, tessera: sp.codice } : {}) });
  render();
}
async function vendiSconosciuto(code) {
  const u = ultimaRiga(), ora = Date.now(), sp = spesaPerVendita();
  if (u && u.tipo === 'vendita' && !u.prodottoId && u.codice === code && (u.spesa || null) === (sp ? sp.id : null) && ora - (u.aggiornato || u.creato) < RAGGRUPPA_MS) return cambiaQta(u.id, 1);
  await save('vendite', { id: uid('v'), tipo: 'vendita', data: todayISO(), creato: ora, aggiornato: ora, prodottoId: null, codice: code, qta: 1, prezzo: null, prelievi: [], mancanti: 0, origine: 'scansione', ...(sp ? { spesa: sp.id, tessera: sp.codice } : {}) });
  render();
}
async function cambiaQta(id, delta) {
  const v = S.vendite.get(id);
  delta = r3(delta);
  if (!v || !delta || r3(v.qta + delta) < (v.sfuso ? 0.001 : 1)) return;
  const ora = Date.now(), nuova = r3(v.qta + delta);
  if (!v.prodottoId || (v.tipo === 'reso' && !(v.prelievi || []).length)) await save('vendite', { ...v, qta: nuova, aggiornato: ora });
  else if (v.tipo === 'reso') {
    const lottoId = v.prelievi[0].lottoId;
    await muovi([{ lottoId, qta: Math.abs(delta) }], delta > 0 ? 1 : -1);
    await save('vendite', { ...v, qta: nuova, prelievi: [{ lottoId, qta: nuova }], aggiornato: ora });
  } else if (delta > 0) {
    const r = await preleva(v.prodottoId, delta);
    await save('vendite', { ...v, qta: nuova, prelievi: unisci(v.prelievi, r.prelievi), mancanti: r3((v.mancanti || 0) + r.mancanti), pesoMancante: null, aggiornato: ora });
  } else {
    const x = await rimettiParte(v, -delta);
    await save('vendite', { ...v, qta: nuova, ...x, aggiornato: ora });
  }
  render();
}
/* ne torna in negozio una parte (vendita o cucina): prima si tolgono i pezzi che non risultavano, poi dalle confezioni, dall'ultima */
async function rimettiParte(v, togli) {
  let mancanti = v.mancanti || 0;
  const m = Math.min(mancanti, togli); mancanti = r3(mancanti - m); togli = r3(togli - m);
  const prel = (v.prelievi || []).map(x => ({ ...x })), indietro = [];
  for (let i = prel.length - 1; i >= 0 && togli > 0; i--) { const t = r3(Math.min(prel[i].qta, togli)); prel[i].qta = r3(prel[i].qta - t); togli = r3(togli - t); indietro.push({ lottoId: prel[i].lottoId, qta: t }); }
  await muovi(indietro, 1);
  return { prelievi: prel.filter(x => x.qta > 0), mancanti };
}
/* reso del cliente: il pezzo torna nella confezione da cui era uscito */
async function rendi(p, qta = 1) {
  BANCO.modo = 'vendita'; qta = r3(qta);
  if (soloUscite(p)) {   // solo uscite: il reso si segna, ma non torna in una confezione
    const ora = Date.now();
    await save('vendite', { id: uid('v'), tipo: 'reso', data: todayISO(), creato: ora, aggiornato: ora, prodottoId: p.id, nome: p.nome, codice: null, qta, prezzo: prezzoVendita(p), sfuso: isSfuso(p) || undefined, prelievi: [], mancanti: 0, origine: 'scansione' });
    toast(`Reso: ${isSfuso(p) ? fmtSf(p, qta) + ' di ' : ''}${p.nome}`); render(); return;
  }
  const ultimaV = [...S.vendite.values()].filter(v => v.tipo === 'vendita' && v.prodottoId === p.id && (v.prelievi || []).length).sort((a, b) => b.creato - a.creato)[0];
  let lottoId = ultimaV ? ultimaV.prelievi[ultimaV.prelievi.length - 1].lottoId : null;
  if (!lottoId || !S.lotti.has(lottoId)) { const fe = lottiFEFO(p.id); lottoId = fe.length ? fe[fe.length - 1].id : null; }
  let nuovo = false;
  if (lottoId) await muovi([{ lottoId, qta }], 1);
  else {
    const l = { id: uid('l'), prodottoId: p.id, quantita: qta, scadenza: null, arrivo: todayISO(), creato: Date.now(), stato: 'attivo', gestito: false, nota: '', ordineId: null, origine: 'reso', sprechi: [] };
    await save('lotti', l); lottoId = l.id; nuovo = true;
  }
  const ora = Date.now();
  await save('vendite', { id: uid('v'), tipo: 'reso', data: todayISO(), creato: ora, aggiornato: ora, prodottoId: p.id, nome: p.nome, codice: null, qta, prezzo: prezzoVendita(p), sfuso: isSfuso(p) || undefined, prelievi: [{ lottoId, qta }], mancanti: 0, lottoNuovo: nuovo, origine: 'scansione' });
  toast(`Reso: ${isSfuso(p) ? fmtSf(p, qta) + ' di ' : ''}${p.nome} torna in negozio`);
  render();
}
async function annullaRiga(id, { silenzioso = false } = {}) {
  const v = S.vendite.get(id); if (!v) return;
  if (v.tipo === 'reso') {
    const l = v.prelievi[0] && S.lotti.get(v.prelievi[0].lottoId);
    if (v.lottoNuovo && l && l.stato === 'attivo' && (+l.quantita || 0) <= v.qta) await remove('lotti', l.id);
    else await muovi(v.prelievi, -1);
  } else await muovi(v.prelievi, 1);
  await remove('vendite', id);
  if (silenzioso) return;
  const p = prodotto(v.prodottoId);
  toast(`Annullato: ${p && v.sfuso ? fmtSf(p, v.qta) + ' di' : fmtNum(v.qta) + ' ×'} ${nomeVendita(v)}`);
  render();
}
/* vendite con codice sconosciuto: quando il codice viene collegato, i pezzi escono dal magazzino */
async function sistemaCodici() {
  let n = 0;
  for (const v0 of daSistemare()) {
    const p = byCode(v0.codice); if (!p) continue;
    const v = S.vendite.get(v0.id); if (!v || v.prodottoId) continue;
    if (isSfuso(p)) {   // il peso non si conosce: si collega il prodotto ma il magazzino non cambia
      await save('vendite', { ...v, prodottoId: p.id, nome: p.nome, prezzo: prezzoVendita(p), sfuso: true, qta: 0, pesoMancante: v.qta, prelievi: [], mancanti: 0, sistemato: Date.now() });
      n++; continue;
    }
    const r = await preleva(p.id, v.qta);
    await save('vendite', { ...v, prodottoId: p.id, nome: p.nome, prezzo: prezzoVendita(p), prelievi: r.prelievi, mancanti: r.mancanti, sistemato: Date.now() });
    n++;
  }
  return n;
}
async function sistemaEAvvisa() {
  const n = await sistemaCodici();
  if (n) { toast(n === 1 ? 'Codice collegato: la vendita è uscita dal magazzino' : `Codici collegati: ${n} vendite sono uscite dal magazzino`); render(); }
}
const daCollegarePronti = () => daSistemare().some(v => byCode(v.codice));

/* Reso e Spreco valgono per un prodotto solo: appena lo si scansiona (o lo si sceglie) si torna in Vendita,
   anche se poi la finestra si chiude senza confermare. In Vendita si torna anche uscendo dal Banco
   o dopo un minuto senza scansioni (dalla 1.17.1: prima la scelta restava e le vendite finivano in reso o spreco). */
const modoBreve = m => m === 'reso' || m === 'spreco';
function prendiModo() {
  const m = BANCO.modo;
  if (modoBreve(m)) { BANCO.modo = 'vendita'; clearTimeout(BANCO.timer); if (current.name === 'banco') render(); }
  return m;
}
function scadeModo() {
  if (!modoBreve(BANCO.modo)) return;
  if (modal.open) { BANCO.timer = setTimeout(scadeModo, 30000); return; }   // sta scegliendo il prodotto: si aspetta
  BANCO.modo = 'vendita';
  if (current.name === 'banco') { render(); toast('Nessuna scansione da un minuto: di nuovo in Vendita'); }
}
function bancoScan(code) {
  const tess = codiceTessera(code);
  if (tess) return inCoda(() => apriSpesa(tess));
  return inCoda(async () => {
    if (S.meta.spesaCliente && Date.now() - S.meta.spesaCliente.ultimo >= SPESA_MS) await chiudiSpesa('tempo');
    const p = byCode(code), modo = prendiModo();
    if (modo === 'reso') {
      if (p) { if (isSfuso(p)) resoPeso(p); else await rendi(p); }
      else collegaCodice(code, p2 => isSfuso(p2) ? resoPeso(p2) : inCoda(() => rendi(p2)));
      return;
    }
    if (modo === 'spreco') { if (p) sprecoBanco(p); else collegaCodice(code, sprecoBanco); return; }
    if (modo === 'cucina') { if (p && isSfuso(p)) cucinaPeso(p); else if (p) await usaInCucina(p, 1); else collegaCodice(code, p2 => isSfuso(p2) ? cucinaPeso(p2) : inCoda(() => usaInCucina(p2, 1))); return; }
    if (p && isSfuso(p)) { vendiPesoModal(p); return; }
    if (p) await vendi(p); else await vendiSconosciuto(code);
  });
}
function vendiPesoModal(p, origine = 'scansione') { pesoModal(p, { onOk: kg => inCoda(() => vendiPeso(p, kg, { origine })) }); }
function resoPeso(p) { pesoModal(p, { titolo: 'Reso: quanto riporta?', ok: 'Rimetti', onOk: kg => inCoda(() => rendi(p, kg)) }); }
function azioneBanco(p) {
  const modo = prendiModo();
  if (modo === 'reso') { if (isSfuso(p)) return resoPeso(p); return inCoda(() => rendi(p)); }
  if (modo === 'spreco') return sprecoBanco(p);
  if (modo === 'cucina') return isSfuso(p) ? cucinaPeso(p) : inCoda(() => usaInCucina(p, 1, { origine: 'ricerca' }));
  if (isSfuso(p)) return vendiPesoModal(p, 'ricerca');
  return inCoda(() => vendi(p, { origine: 'ricerca' }));
}
function sprecoBanco(p) {
  BANCO.modo = 'vendita';
  render();
  const lot = lottiFEFO(p.id)[0];
  sprecoModal(lot ? { lot, qta: isSfuso(p) ? null : 1, vuoto: isSfuso(p) } : { prod: p });
}

/* finestra del peso: i grammi letti sulla bilancia (i ml per i liquidi alla spina) */
function pesoModal(p, { titolo = null, ok = 'Aggiungi', iniziale = 0, perCucina = false, veloci: vel = null, onOk }) {
  let g = iniziale ? String(Math.round(iniziale * 1000)) : '';
  const pr = perCucina ? null : prezzoVendita(p), lt = inLitri(p), mu = lt ? 'ml' : 'g';
  const grammi = () => parseInt(g, 10) || 0;
  const conferma = () => { const gr = grammi(); if (!gr) return false; closeModal(); onOk(r3(gr / 1000)); return true; };
  const draw = b => {
    const gr = grammi();
    b.querySelector('#pgVal').textContent = gr.toLocaleString('it-IT');
    b.querySelector('#pgKg').textContent = gr ? `= ${fmtSf(p, gr / 1000)}` : (lt ? 'Scrivi i ml' : 'Scrivi i grammi letti sulla bilancia');
    b.querySelector('#pgEuro').textContent = pr != null && gr ? fmtEuro(centesimi(pr * gr / 1000)) : '';
    const bo = b.querySelector('#pgOk'); bo.textContent = ok; bo.disabled = !gr;
  };
  const veloci = vel || (lt ? [250, 500, 750, 1000] : [100, 250, 500, 1000]);
  openModal(`${mhead(titolo || (lt ? 'Quanti ml?' : 'Quanto pesa?'))}
    <div class="peso-prod"><b>${esc(p.nome)}</b><span>${perCucina ? 'Per la cucina' : pr != null ? fmtEuro(perUnita(p, pr)) + alKg(p) : 'Prezzo' + alKg(p) + ' non impostato'}${soloUscite(p) ? '' : ' · in negozio ' + fmtSf(p, giacenza(p.id))}</span></div>
    <div class="peso-display" aria-live="polite"><span id="pgVal">0</span><small>${mu}</small></div>
    <div class="peso-info"><span id="pgKg"></span><b id="pgEuro"></b></div>
    <div class="peso-veloci">${veloci.map(x => `<button type="button" class="chip" data-g="${x}">${x === 1000 ? (lt ? '1 litro' : '1 kg') : x + ' ' + mu}</button>`).join('')}</div>
    <div class="keypad peso-kp">${'123456789'.split('').map(k => `<button type="button" data-k="${k}">${k}</button>`).join('')}<button type="button" data-k="C" aria-label="Cancella tutto">C</button><button type="button" data-k="0">0</button><button type="button" data-k="back" aria-label="Cancella una cifra">⌫</button></div>
    <button class="btn primary block" type="button" id="pgOk">${ok}</button>`, b => {
    b.addEventListener('click', e => {
      const k = e.target.closest('[data-k]'), q = e.target.closest('[data-g]');
      if (k) {
        const c = k.dataset.k;
        if (c === 'C') g = ''; else if (c === 'back') g = g.slice(0, -1); else if (g.length < 5) g = (g + c).replace(/^0+(?=\d)/, '');
        draw(b);
      } else if (q) { g = q.dataset.g; draw(b); }
    });
    b.querySelector('#pgOk').onclick = conferma;
    draw(b);
  }, {
    // nuova scansione con la finestra aperta: si conferma il peso scritto e si passa al prodotto dopo
    onScan: Object.assign(code => {
      if (!grammi()) { toast(`Scrivi prima ${lt ? 'i ml' : 'il peso'} di ${p.nome}`, { err: true }); return; }
      conferma(); if (current.onScan) current.onScan(code);
    }, { accettaTessera: true })
  });
}

function infoLotti(v) {
  const ls = (v.prelievi || []).map(x => S.lotti.get(x.lottoId)).filter(Boolean);
  if (!ls.length) return '';
  const sc = ls.map(l => l.scadenza).filter(Boolean).sort();
  const p = prodotto(v.prodottoId), fem = !v.sfuso || inLitri(p);
  const c = v.sfuso ? nomeSacco(p, 1) : 'confezione', cc = v.sfuso ? nomeSacco(p, 2) : 'confezioni';
  if (v.tipo === 'reso') return sc.length ? `nel${fem ? 'la' : ''} ${c} che scade ${fmtDate(sc[0])}` : `in ${fem ? 'una' : 'un'} ${c} senza scadenza`;
  if (ls.length > 1) return `da ${ls.length} ${cc}${sc.length ? `, ${fem ? 'la prima' : 'il primo'} scade ` + fmtDate(sc[0]) : ''}`;
  return sc.length ? `dal${fem ? 'la' : ''} ${c} che scade ${fmtDate(sc[0])}` : `da ${fem ? 'una' : 'un'} ${c} senza scadenza`;
}
/* BANCO (dalla 1.42.0): modi con l'icona, una carta per l'ultimo prodotto, sotto sempre Annulla · Cerca · Scrivi,
   il riquadro «Oggi» e l'elenco «Prima». Con la tessera l'ultimo prodotto sta dentro la spesa (non si ripete sotto). */
const ICO_MODI = {
  vendita: '<path d="M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2"/>',
  reso: '<path d="M9 10L4 15l5 5M4 15h11a5 5 0 0 0 0-10H11"/>',
  spreco: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  cucina: '<path d="M4 11h16v3a6 6 0 0 1-6 6h-4a6 6 0 0 1-6-6zM2 11h2M20 11h2M9 4v3M12 3v4M15 4v3"/>'
};
const svgB = (d, n = 20) => `<svg viewBox="0 0 24 24" width="${n}" height="${n}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICO_CERCA = '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>';
const ICO_TASTI = '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h1M10 10h1M14 10h1M18 10h.01M7 14h10"/>';
const ICO_UNDO = '<path d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>';
const ICO_SCAN_B = '<path d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3M7 9v6M10 9v6M13 9v6M16 9v6"/>';
const ICO_TESSERA = '<rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M3 10h18M7 15h4"/>';
const ICO_AVVISO = '<path d="M12 4l9 16H3zM12 10v4M12 17v.01"/>';
const ICO_OK = '<path d="M5 12.5l4.5 4.5L19 7.5"/>';
const FRECCIA_B = '<svg class="bn-freccia" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const modiBanco = () => `<div class="bn-modi" role="group" aria-label="Cosa fa il Banco">${MODI_BANCO.map(([k, l]) => `<button type="button" data-act="banco-modo" data-m="${k}" class="${BANCO.modo === k ? 'on ' + k : ''}" aria-pressed="${BANCO.modo === k}">${svgB(ICO_MODI[k], 18)}<span>${l}</span></button>`).join('')}</div>`;
function strisciaModo(m) {
  const t = { reso: '<b>Reso</b>: il prodotto che scansioni torna in negozio. Poi si torna in Vendita.',
    spreco: '<b>Spreco</b>: il prodotto che scansioni esce dal negozio senza essere venduto. Poi si torna in Vendita.',
    cucina: '<b>Cucina</b>: quello che prendete per i pasti o per fare pane e dolci. Esce dal magazzino, ma non è venduto né buttato.' }[m];
  return `<div class="bn-striscia ${m}"><span class="bn-st-ico">${svgB(ICO_MODI[m])}</span><span class="bn-st-tx">${t}</span><button class="bn-pill bianco" type="button" data-act="banco-modo" data-m="vendita">${m === 'cucina' ? 'Fine' : 'Annulla'}</button></div>`;
}
const invitoScan = (titolo, sotto, modo = '') => `<section class="bn-invito ${modo}"><span class="bn-in-ico">${svgB(ICO_SCAN_B, 36)}</span><b>${esc(titolo)}</b><span>${esc(sotto)}</span></section>`;
const azioniBanco = (annulla, attivo) => `<div class="bn-azioni">
  <button class="bn-az" type="button" data-act="${annulla}" ${attivo ? '' : 'disabled'}>${svgB(ICO_UNDO, 22)}<span>Annulla</span></button>
  <button class="bn-az" type="button" data-act="banco-senza">${svgB(ICO_CERCA, 22)}<span>Cerca</span></button>
  <button class="bn-az" type="button" data-act="scrivi-codice">${svgB(ICO_TASTI, 22)}<span>Scrivi</span></button></div>`;
/* − 1 + per i pezzi: il numero si tocca per scriverlo */
const qtaBanco = (v, piccolo = false) => `<div class="bn-qta ${piccolo ? 'piccolo' : ''}" role="group" aria-label="Quantità"><button type="button" data-act="banco-qta" data-d="-1" data-id="${esc(v.id)}" aria-label="Togli un pezzo" ${v.qta <= 1 ? 'disabled' : ''}>${svgB('<path d="M5 12h14"/>', 20)}</button><button type="button" class="bn-qta-n" data-act="banco-qta-scrivi" data-id="${esc(v.id)}" aria-label="Scrivi quanti">${fmtNum(v.qta)}</button><button type="button" data-act="banco-qta" data-d="1" data-id="${esc(v.id)}" aria-label="Aggiungi un pezzo">${svgB('<path d="M5 12h14M12 5v14"/>', 20)}</button></div>`;
const nonRisultava = (v, p) => `<div class="bn-manca"><b>${v.sfuso ? fmtSf(p, v.mancanti) + ' non risultavano' : v.mancanti === 1 ? '1 pezzo non risultava' : fmtNum(v.mancanti) + ' pezzi non risultavano'} in negozio.</b> La vendita è registrata lo stesso: controlla gli arrivi di questo prodotto.</div>`;
function cartaUltima(v) {
  if (!v.prodottoId) {
    return `<section class="bn-carta sconosciuto" aria-label="Codice non riconosciuto">
      <div class="bn-ca-lab"><span>Codice non riconosciuto</span><time>${fmtOra(v.creato)}</time></div>
      <div class="bn-ca-nome mono">${esc(v.codice)}</div>
      <div class="bn-ca-info">Battilo in cassa come sempre. Il codice resta in «Da sistemare»: quando lo colleghi a un prodotto, il magazzino si aggiorna da solo.</div>
      <div class="bn-ca-giu"><button class="bn-pill" type="button" data-act="ds-collega" data-c="${esc(v.codice)}">Collega</button>${qtaBanco(v)}</div></section>`;
  }
  const p = prodotto(v.prodottoId), imp = importo(v), reso = v.tipo === 'reso', sf = !!v.sfuso, lt = sf && inLitri(p);
  const destra = sf ? `<button class="bn-pill" type="button" data-act="banco-peso" data-id="${esc(v.id)}">Cambia</button>` : qtaBanco(v);
  const sotto = sf ? (v.pesoMancante ? `<small>${lt ? 'Quantità non scritta' : 'Peso non scritto'}</small>` : `<small>${fmtSf(p, v.qta)} × ${fmtEuro(perUnita(p, prezzoRiga(v)))}${alKg(p)}</small>`) : (imp != null && v.qta > 1 ? `<small>${fmtNum(v.qta)} × ${fmtEuro(prezzoRiga(v))}</small>` : '');
  return `<section class="bn-carta ${reso ? 'reso' : ''} ${sf ? 'peso' : ''}" aria-label="Ultima registrazione">
    <div class="bn-ca-lab"><span>${reso ? 'Reso del cliente' : sf ? (lt ? 'Venduto alla spina' : 'Venduto a peso') : 'Venduto'}</span><time>${fmtOra(v.creato)}</time></div>
    <div class="bn-ca-nome">${esc(nomeVendita(v))}</div>
    <div class="bn-ca-info">${soloUscite(p) ? 'Solo uscite' : [infoLotti(v), 'in negozio ' + fq(p, giacenza(v.prodottoId))].filter(Boolean).join(' · ').replace(/^./, c => c.toUpperCase())}</div>
    ${mancaVisibile(v) ? nonRisultava(v, p) : ''}
    <div class="bn-ca-giu"><div class="bn-ca-tot">${imp == null ? '<small>Prezzo non impostato</small>' : fmtEuro(imp)}${sotto}</div>${destra}</div></section>`;
}
function rigaVendita(v) {
  const p = prodotto(v.prodottoId), imp = importo(v);
  const sub = [v.tipo === 'reso' ? 'reso' : '', v.sfuso ? 'sfuso · ' + fmtSf(p, v.qta) : fmtNum(v.qta) + ' pz', mancaVisibile(v) ? 'non risultava in negozio' : ''].filter(Boolean).join(' · ');
  return `<button class="bn-riga vrow" type="button" data-act="vendita-apri" data-id="${esc(v.id)}"><span class="bn-tx"><span class="bn-nm ${v.prodottoId ? '' : 'mono'}">${esc(nomeVendita(v))}</span><span class="bn-sb">${esc(sub)}${v.prodottoId ? '' : ' <span class="tag warn">da sistemare</span>'}${premioRiga(v)}</span></span>
    <span class="bn-pr"><b>${imp == null ? '–' : fmtEuro(imp)}</b><time>${fmtOra(v.creato)}</time></span></button>`;
}
/* l'ultimo prodotto della spesa con la tessera, dentro la carta della spesa, con − e + */
function rigaUltimaSpesa(v) {
  const p = prodotto(v.prodottoId), imp = importo(v), sf = !!v.sfuso;
  const info = v.prodottoId ? (soloUscite(p) ? 'solo uscite' : infoLotti(v)) : 'codice da sistemare';
  const ctl = !v.prodottoId ? `<span class="bn-ul-ctl"><button class="bn-pill" type="button" data-act="ds-collega" data-c="${esc(v.codice)}">Collega</button>${qtaBanco(v, true)}</span>`
    : sf ? `<button class="bn-pill" type="button" data-act="banco-peso" data-id="${esc(v.id)}">Cambia</button>` : qtaBanco(v, true);
  return `<div class="bn-ultima"><button class="bn-riga" type="button" data-act="vendita-apri" data-id="${esc(v.id)}"><span class="bn-tx"><span class="bn-nm ${v.prodottoId ? '' : 'mono'}">${esc(nomeVendita(v))}</span><span class="bn-sb">${premioRiga(v).trim()} ${esc([sf ? fmtSf(p, v.qta) : '', info].filter(Boolean).join(' · '))}</span></span>
    <span class="bn-pr"><b>${imp == null ? '–' : fmtEuro(imp)}</b><time>${fmtOra(v.creato)}</time></span></button>
    ${mancaVisibile(v) ? nonRisultava(v, p) : ''}
    <div class="bn-ul-giu"><span class="bn-lab">Ultimo</span>${ctl}</div></div>`;
}
const oggiBanco = (etichetta, valore, dettaglio, href, pulsante) => `<div class="bn-oggi"><span><span class="bn-lab">${etichetta}</span><span class="bn-og-n"><b>${valore}</b>${dettaglio ? ` <span>· ${dettaglio}</span>` : ''}</span></span><a class="bn-pill" href="${href}">${pulsante}</a></div>`;
const avvisoDaSistemare = n => `<button class="bn-avviso" type="button" data-act="ds-apri"><span class="bn-av-ico">${svgB(ICO_AVVISO)}</span><span class="bn-tx"><span class="bn-nm">${n === 1 ? '1 codice da sistemare' : n + ' codici da sistemare'}</span><span class="bn-sb">Venduti ma non collegati a un prodotto</span></span>${FRECCIA_B}</button>`;
routes.banco = () => {
  if (modoBreve(BANCO.modo) && current.fresh) { BANCO.modo = 'vendita'; clearTimeout(BANCO.timer); }   // tornando al Banco si riparte da Vendita
  if (BANCO.modo === 'cucina' && current.fresh && Date.now() - (BANCO.toccato || 0) > 10 * 60000) BANCO.modo = 'vendita';   // tornando al banco dopo un po' si riparte da Vendita
  if (BANCO.modo === 'cucina') return bancoCucina();
  const tutteOggi = venditeDel(todayISO()), righe = tutteOggi.filter(v => v.origine !== 'pacco');   // i pacchi regalo pagati contano nel totale, ma non sono righe del Banco
  const tot = tutteOggi.reduce((t, v) => t + (importo(v) || 0), 0);
  const codiciDS = new Set(daSistemare().map(v => v.codice)).size;
  const vend = BANCO.modo === 'vendita', u = righe[0];
  const aperta = vend && S.meta.spesaCliente ? S.meta.spesaCliente.id : null, uInSpesa = !!(aperta && u && u.spesa === aperta);
  let html = modiBanco();
  if (!vend) html += strisciaModo(BANCO.modo);
  // l'ultima riga è di una spesa con la tessera già chiusa: la spesa resta intera (dalla 1.35.1)
  const chiusa = vend && u && u.spesa && u.spesa !== (S.meta.spesaCliente || {}).id ? u.spesa : null, inAlto = chiusa && !S.meta.spesaCliente ? chiusa : null;
  if (vend) html += cartaSpesa(uInSpesa ? u.id : null);
  if (inAlto) html += cartaSpesaChiusa(inAlto, righe.filter(v => v.spesa === inAlto));
  else if (vend && u && !chiusa) { if (!uInSpesa) html += cartaUltima(u); }
  else if (!chiusa && !aperta) html += invitoScan(BANCO.modo === 'reso' ? 'Scansiona il prodotto reso' : BANCO.modo === 'spreco' ? 'Scansiona il prodotto da togliere' : 'Scansiona il prodotto venduto',
    vend ? 'Battilo in cassa come sempre: qui il magazzino scende da solo.' : 'Senza codice: tocca «Cerca».', BANCO.modo);
  html += azioniBanco('banco-annulla', !!u);
  if (codiciDS) html += avvisoDaSistemare(codiciDS);
  html += oggiBanco('Oggi', fmtEuro(tot), righe.length ? totaleQta(righe, v => v.tipo === 'reso' ? -1 : 1) : '', '#chiusura', 'Chiusura');
  const resto = vend && !chiusa ? righe.slice(1) : righe, voci = elencoBanco(resto, righe, vend, inAlto);   // le spese con la tessera restano insieme (dalla 1.35.0)
  if (voci.length) {
    const max = BANCO.tutte ? voci.length : 25;
    html += `<div class="bn-sez">${vend ? 'Prima' : 'Oggi'} · ${voci.length}</div><div class="bn-lista">${voci.slice(0, max).join('')}</div>`;
    if (voci.length > max) html += `<button class="bn-pill largo" type="button" data-act="banco-tutte">Tutte</button>`;
  }
  return { title: vend ? 'Banco' : BANCO.modo === 'reso' ? 'Banco · Reso' : 'Banco · Spreco', html: `<div class="bn">${html}</div>`, back: '#home', tab: 'banco', onScan: bancoScan, mount: () => { if (daCollegarePronti()) inCoda(sistemaEAvvisa); } };
};
/* =========================================================
   CUCINA: merce presa dagli scaffali per i pasti o per fare pane e dolci (dalla 1.15.0)
   - esce dal magazzino come una vendita (dalla confezione che scade prima), ma non è venduta né buttata
   - si scrive con gli sprechi (tipo 'cucina'), così va anche sull'altro dispositivo e nel backup
   ========================================================= */
const usiCucina = (da, a) => [...S.sprechi.values()].filter(r => isCucina(r) && r.data >= da && r.data <= a).sort((x, y) => y.data.localeCompare(x.data) || y.creato - x.creato);
const valoreCucina = r => r.prezzoAcquisto != null ? r.prezzoAcquisto * r.qta : null;
const ultimaCucina = () => usiCucina(todayISO(), todayISO())[0] || null;
const nomeUso = r => { const p = prodotto(r.prodottoId); return p ? p.nome : r.nome ? `${r.nome} (eliminato)` : 'Prodotto eliminato'; };
const qtaUso = (r, q = r.qta) => { const p = prodotto(r.prodottoId); return r.sfuso ? (p ? fmtSf(p, q) : fmtKg(q)) : fmtNum(q) + ' pz'; };
function piuUsatiCucina(n = 12) {
  const m = new Map();
  for (const r of usiCucina(piuGiorni(-60), todayISO())) m.set(r.prodottoId, (m.get(r.prodottoId) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => prodotto(id)).filter(Boolean).slice(0, n);
}
async function usaInCucina(p, qta, { origine = 'scansione' } = {}) {
  qta = r3(qta); if (!p || !(qta > 0)) return;
  const u = ultimaCucina(), ora = Date.now(); BANCO.toccato = ora;
  if (!isSfuso(p) && u && u.prodottoId === p.id && !u.sfuso && ora - (u.aggiornato || u.creato) < RAGGRUPPA_MS) return qtaCucina(u.id, r3(u.qta + qta));
  const r = await preleva(p.id, qta, { fefo: true });
  await save('sprechi', { id: uid('k'), tipo: 'cucina', motivo: 'Cucina', prodottoId: p.id, nome: p.nome, qta, data: todayISO(), creato: ora, aggiornato: ora,
    prelievi: r.prelievi, mancanti: r.mancanti, sfuso: isSfuso(p) || undefined, prezzoAcquisto: costoUnita(p) ?? null, lottoId: null, scadenza: null, origine });
  render();
}
async function qtaCucina(id, nuova) {
  const r = S.sprechi.get(id); nuova = r3(nuova);
  if (!r || !(nuova > 0) || nuova === r.qta) return;
  if (nuova > r.qta && !S.prodotti.has(r.prodottoId)) return;
  const ora = Date.now(); BANCO.toccato = ora;
  if (nuova > r.qta) { const x = await preleva(r.prodottoId, r3(nuova - r.qta), { fefo: true }); await save('sprechi', { ...r, qta: nuova, prelievi: unisci(r.prelievi, x.prelievi), mancanti: r3((r.mancanti || 0) + x.mancanti), aggiornato: ora }); }
  else await save('sprechi', { ...r, qta: nuova, ...(await rimettiParte(r, r3(r.qta - nuova))), aggiornato: ora });
  render();
}
async function annullaCucina(id) {
  const r = S.sprechi.get(id); if (!r) return;
  await muovi(r.prelievi, 1); await remove('sprechi', id);
  toast(`Tolto dalla cucina: ${qtaUso(r)} di ${nomeUso(r)}, torna in negozio`); render();
}
function cucinaPeso(p, rec = null) {
  pesoModal(p, { titolo: rec ? 'Cucina: quanto avete preso?' : 'Cucina: quanto ne prendi?', ok: rec ? 'Correggi' : 'Prendi', iniziale: rec ? rec.qta : 0, perCucina: true,
    onOk: kg => inCoda(() => rec ? qtaCucina(rec.id, kg) : usaInCucina(p, kg)) });
}
function cucinaPezzi(p) {
  openModal(`${mhead('Quanti per la cucina?')}<div class="faint">${esc(p.nome)} · in negozio ${fq(p, giacenza(p.id))}</div>
    <div class="stepper"><button type="button" data-x="-" aria-label="Meno">−</button><input type="number" inputmode="numeric" id="kQ" value="1" min="1"><button type="button" data-x="+" aria-label="Più">+</button></div>
    <button class="btn primary block" type="button" data-x="ok">Prendi</button>`, b => {
    const i = b.querySelector('#kQ');
    b.querySelector('[data-x="-"]').onclick = () => { i.value = Math.max(1, (+i.value || 1) - 1); };
    b.querySelector('[data-x="+"]').onclick = () => { i.value = (+i.value || 0) + 1; };
    b.querySelector('[data-x=ok]').onclick = () => { const n = parseInt(i.value, 10); if (!(n > 0)) { toast('Scrivi quanti', { err: true }); return; } closeModal(); inCoda(() => usaInCucina(p, n, { origine: 'ricerca' })); };
  });
}
const cucinaScegli = p => isSfuso(p) ? cucinaPeso(p) : cucinaPezzi(p);
function cucinaModal(id) {
  const r = S.sprechi.get(id); if (!r) return;
  const p = prodotto(r.prodottoId), sf = !!r.sfuso, v = valoreCucina(r);
  openModal(`${mhead('Usato in cucina')}<div class="faint">${esc(nomeUso(r))} · ${fmtDate(r.data)} alle ${fmtOra(r.creato)}${v != null ? ' · ' + fmtEuro(r2(v)) + ' al costo' : ''}</div>
    ${p ? (sf ? `<label class="field">${inLitri(p) ? 'Litri <span class="hint">con la virgola: 0,25 = 250 ml</span>' : 'Kg <span class="hint">con la virgola: 0,25 = 250 g</span>'}<input type="text" inputmode="decimal" id="kQ" value="${fmtNum(r.qta)}" autocomplete="off"></label>`
      : `<div class="stepper"><button type="button" data-x="-" aria-label="Meno">−</button><input type="number" inputmode="numeric" id="kQ" value="${r.qta}" min="1"><button type="button" data-x="+" aria-label="Più">+</button></div>`)
      + '<button class="btn primary block" type="button" data-x="ok">Salva</button>' : ''}
    <button class="btn danger block" type="button" data-x="del">Togli</button>`, b => {
    const i = b.querySelector('#kQ');
    if (i && !sf) { b.querySelector('[data-x="-"]').onclick = () => { i.value = Math.max(1, (+i.value || 1) - 1); }; b.querySelector('[data-x="+"]').onclick = () => { i.value = (+i.value || 0) + 1; }; }
    const ok = b.querySelector('[data-x=ok]');
    if (ok) ok.onclick = () => { const n = sf ? r3(parseNum(i.value)) : parseInt(i.value, 10); if (!(n > 0)) { toast(sf ? 'Scrivi quanto' : 'Scrivi quanti', { err: true }); return; } closeModal(); inCoda(() => qtaCucina(r.id, n)); };
    b.querySelector('[data-x=del]').onclick = () => { closeModal(); inCoda(() => annullaCucina(r.id)); };
  });
}
/* ---- Cucina (stessa forma del Banco) ---- */
function cartaCucina(r) {
  const p = prodotto(r.prodottoId), sf = !!r.sfuso, v = valoreCucina(r);
  const destra = sf ? (p ? `<button class="bn-pill" type="button" data-act="cucina-peso" data-id="${esc(r.id)}">Cambia</button>` : '')
    : `<div class="bn-qta" role="group" aria-label="Quantità"><button type="button" data-act="cucina-qta" data-d="-1" data-id="${esc(r.id)}" aria-label="Togli un pezzo" ${r.qta <= 1 ? 'disabled' : ''}>${svgB('<path d="M5 12h14"/>', 20)}</button><b class="bn-qta-n">${fmtNum(r.qta)}</b><button type="button" data-act="cucina-qta" data-d="1" data-id="${esc(r.id)}" aria-label="Aggiungi un pezzo">${svgB('<path d="M5 12h14M12 5v14"/>', 20)}</button></div>`;
  const manca = mancaVisibile(r) ? `<div class="bn-manca"><b>${sf ? qtaUso(r, r.mancanti) + ' non risultavano' : r.mancanti === 1 ? '1 pezzo non risultava' : fmtNum(r.mancanti) + ' pezzi non risultavano'} in negozio.</b> È registrato lo stesso: controlla gli arrivi di questo prodotto.</div>` : '';
  return `<section class="bn-carta cucina" aria-label="Ultimo preso per la cucina">
    <div class="bn-ca-lab"><span>Per la cucina</span><time>${fmtOra(r.creato)}</time></div>
    <div class="bn-ca-nome">${esc(nomeUso(r))}</div>
    <div class="bn-ca-info">${[infoLotti(r), p ? 'in negozio ' + fq(p, giacenza(p.id)) : ''].filter(Boolean).join(' · ').replace(/^./, c => c.toUpperCase())}</div>
    ${manca}
    <div class="bn-ca-giu"><div class="bn-ca-tot">${sf ? esc(qtaUso(r)) : fmtNum(r.qta) + ' pz'}<small>${v != null ? fmtEuro(r2(v)) + ' al prezzo d\'acquisto' : 'Prezzo d\'acquisto non impostato'}</small></div>${destra}</div></section>`;
}
const rigaCucina = (r, conData = false) => `<button class="bn-riga" type="button" data-act="cucina-mod" data-id="${esc(r.id)}"><span class="bn-tx"><span class="bn-nm">${esc(nomeUso(r))}</span><span class="bn-sb">${conData ? fmtDate(r.data) : fmtOra(r.creato)} · ${esc(qtaUso(r))}${mancaVisibile(r) ? ' · non risultava in negozio' : ''}</span></span><span class="bn-pr"><b>${valoreCucina(r) != null ? fmtEuro(r2(valoreCucina(r))) : ''}</b></span>${FRECCIA_B}</button>`;
function bancoCucina() {
  const oggi = usiCucina(todayISO(), todayISO()), u = oggi[0], val = r2(oggi.reduce((t, r) => t + (valoreCucina(r) || 0), 0));
  let html = modiBanco() + strisciaModo('cucina');
  html += u ? cartaCucina(u) : invitoScan('Scansiona quello che prendi per la cucina', 'Senza codice: tocca «Cerca».', 'cucina');
  html += azioniBanco('cucina-annulla', !!u);
  html += oggiBanco('In cucina oggi', oggi.length ? totaleQta(oggi) : '0 pz', val ? fmtEuro(val) : '', '#cucina', 'Tutto');
  if (oggi.length > 1) html += `<div class="bn-sez">Prima · ${oggi.length - 1}</div><div class="bn-lista">${oggi.slice(1).map(r => rigaCucina(r)).join('')}</div>`;
  return { title: 'Banco · Cucina', html: `<div class="bn">${html}</div>`, back: '#home', tab: 'banco', onScan: bancoScan };
}
routes.cucina = () => {
  const [da, a] = periodo(CRU), list = usiCucina(da, a), val = r2(list.reduce((t, r) => t + (valoreCucina(r) || 0), 0));
  const senzaPrezzo = list.filter(r => r.prezzoAcquisto == null).length, per = new Map();
  for (const r of list) { const e = per.get(r.prodottoId) || { r, qta: 0, val: 0, n: 0 }; e.qta += r.qta; e.val += valoreCucina(r) || 0; e.n++; per.set(r.prodottoId, e); }
  const top = [...per.values()].sort((x, y) => y.val - x.val || y.n - x.n);
  let html = `<div class="chips">${PERIODI_CRU.map(([k, l]) => `<button class="chip ${CRU === k ? 'on' : ''}" type="button" data-act="cru-periodo" data-f="${k}">${l}</button>`).join('')}</div>
    <div class="stats" style="grid-template-columns:1fr 1fr"><div class="stat"><b class="euro">${fmtEuro(val)}</b><span>Merce usata, al prezzo d'acquisto</span></div>
      <div class="stat"><b>${per.size}</b><span>${per.size === 1 ? 'prodotto' : 'prodotti diversi'} · ${list.length} ${list.length === 1 ? 'volta' : 'volte'}</span></div></div>
    ${senzaPrezzo ? `<div class="notice"><span>Per ${senzaPrezzo === 1 ? '1 riga manca' : senzaPrezzo + ' righe manca'} il prezzo d'acquisto: non ${senzaPrezzo === 1 ? 'è contata' : 'sono contate'} nel valore.</span></div>` : ''}
    <div class="btn-grid" style="grid-template-columns:1fr 1fr"><button class="btn primary" type="button" data-act="cucina-banco">Scansiona al Banco</button><button class="btn" type="button" data-act="cucina-nuovo">Aggiungi a mano</button></div>
    <div class="faint small" style="text-align:center">Quello che prendete dagli scaffali per i pasti o per fare pane e dolci. Esce dal magazzino ma non conta come venduto né come spreco.</div>`;
  if (top.length) html += `<div class="section-title"><h2>Più usati</h2></div>` + barreHTML(top.slice(0, 10).map(e => ({ nome: nomeUso(e.r), valore: r2(e.val), href: prodotto(e.r.prodottoId) ? '#prodotto/' + encodeURIComponent(e.r.prodottoId) : null, sotto: qtaUso(e.r, r3(e.qta)) + ' · ' + (e.n === 1 ? '1 volta' : e.n + ' volte') })), top[0].val || 1);
  html += `<div class="section-title"><h2>Elenco</h2><span class="count">${list.length}</span></div>`;
  html += list.length ? `<div class="list">${list.slice(0, 200).map(r => rigaCucina(r, true)).join('')}</div>` : '<div class="empty">Niente usato in cucina in questo periodo.</div>';
  return { title: 'Usato in cucina', html, back: '#cruscotto', tab: 'home', onScan: code => { const p = byCode(code); if (p) cucinaScegli(p); else collegaCodice(code, cucinaScegli); } };
};
function piuVendutiSenzaCodice(n = 12) {
  const da = todayISO(new Date(Date.now() - 60 * 86400000));
  const m = new Map();
  for (const v of S.vendite.values()) if (v.tipo === 'vendita' && v.prodottoId && v.data >= da) m.set(v.prodottoId, (m.get(v.prodottoId) || 0) + (v.sfuso ? 1 : v.qta));
  return [...m.entries()].map(([id, q]) => [prodotto(id), q]).filter(([p]) => p && !(p.codici || []).length).sort((a, b) => b[1] - a[1]).slice(0, n).map(x => x[0]);
}
function senzaCodiceModal() {
  const titolo = { vendita: 'Vendi senza codice', reso: 'Reso: cerca il prodotto', spreco: 'Spreco: cerca il prodotto', cucina: 'Cucina: cerca il prodotto' }[BANCO.modo];
  const cuc = BANCO.modo === 'cucina', top = cuc ? piuUsatiCucina() : piuVendutiSenzaCodice();
  openModal(`${mhead(titolo)}<div class="stack" id="scWrap">
    <label class="field">Cerca per nome<input type="search" id="scQ" placeholder="Scrivi le prime lettere" autocomplete="off"></label>
    <div id="scRis"></div>
    ${!cuc && BANCO.modo === 'vendita' && prodottiFV().length ? `<div class="section-title"><h2>Frutta e verdura</h2></div><div class="grid-prod">${prodottiFV().map(p => `<button type="button" data-pid="${esc(p.id)}">${esc(p.nome)}<small>${prezzoBreve(p)}</small></button>`).join('')}</div>` : ''}
    <div class="section-title"><h2>${cuc ? 'I più usati in cucina' : 'I più venduti senza codice'}</h2></div>
    ${top.length ? `<div class="grid-prod">${top.map(p => `<button type="button" data-pid="${esc(p.id)}">${esc(p.nome)}<small>${cuc ? 'in negozio ' + fq(p, giacenza(p.id)) : prezzoBreve(p)}</small></button>`).join('')}</div>` : `<div class="faint small">${cuc ? 'Qui compariranno da soli i prodotti usati più spesso in cucina.' : 'Qui compariranno da soli i prodotti senza codice venduti più spesso.'}</div>`}</div>`, b => {
    const i = b.querySelector('#scQ'), ris = b.querySelector('#scRis');
    i.addEventListener('input', () => {
      const q = i.value.trim();
      if (!q) { ris.innerHTML = ''; return; }
      const r = cerca(q, { limit: 12 });
      ris.innerHTML = r.items.length ? `<div class="list">${r.items.map(p => `<button class="item" type="button" data-pid="${esc(p.id)}"><div class="main"><div class="name">${esc(p.nome)}</div><div class="sub">${esc(nomeForn(p.fornitoreId))}${p.formato ? ' · ' + esc(p.formato) : ''} · in negozio ${fq(p, giacenza(p.id))}</div></div><span class="prezzo">${prezzoBreve(p)}</span></button>`).join('')}</div>${r.total > r.items.length ? `<div class="faint small">Altri ${r.total - r.items.length}: scrivi di più per restringere</div>` : ''}` : '<div class="empty">Nessun prodotto trovato.</div>';
    });
    b.querySelector('#scWrap').addEventListener('click', e => {
      const el = e.target.closest('[data-pid]'); if (!el) return;
      const p = prodotto(el.dataset.pid); closeModal(); if (p) azioneBanco(p);
    });
    setTimeout(() => i.focus(), 50);
  }, { onScan: code => { closeModal(); bancoScan(code); } });
}
function daSistemareModal() {
  const g = new Map();
  for (const v of daSistemare()) { const x = g.get(v.codice) || { codice: v.codice, qta: 0, ultima: '' }; x.qta += v.qta; if (v.data > x.ultima) x.ultima = v.data; g.set(v.codice, x); }
  const gruppi = [...g.values()].sort((a, b) => b.ultima.localeCompare(a.ultima));
  openModal(`${mhead('Da sistemare')}
    <p class="muted small" style="margin:0">Codici venduti che l'app non conosceva. Collega ognuno al prodotto giusto: i pezzi venduti escono dal magazzino da soli.</p>
    ${gruppi.length ? `<div class="list">${gruppi.map(x => `<div class="item" style="flex-wrap:wrap"><div class="main" style="flex:1 1 60%"><div class="name mono">${esc(x.codice)}</div><div class="sub">${fmtNum(x.qta)} pz venduti · ultima volta ${fmtDate(x.ultima)}</div></div>
      <div class="conf-acts"><button class="btn small" type="button" data-act="ds-collega" data-c="${esc(x.codice)}">Collega</button><button class="btn small ghost" type="button" data-act="ds-elimina" data-c="${esc(x.codice)}">Elimina</button></div></div>`).join('')}</div>` : '<div class="empty">Niente da sistemare.</div>'}`);
}

/* =========================================================
   CHIUSURA DI FINE GIORNATA
   ========================================================= */
let CH = null;
const fmtImporto = n => n == null ? '' : Number(n).toFixed(2).replace('.', ',');
/* importo scritto a mano: «612,40», «1.234,50», «€ 80»; con lettere o segni strani non è un numero (niente salvataggi a metà) */
function parseEuro(t) {
  let x = String(t == null ? '' : t).replace(/[\s€]/g, '');
  if (!x) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(x)) x = x.replace(/\./g, '');
  x = x.replace(',', '.');
  return /^\d+(\.\d+)?$/.test(x) ? +x : null;
}
function datiChiusura() {
  const oggi = todayISO(), righe = venditeDel(oggi);
  const scansionato = Math.round(righe.reduce((t, v) => t + (importo(v) || 0), 0) * 100) / 100;
  const inc = parseEuro(CH.incasso), fr = parseEuro(CH.frutta);
  const confronto = inc == null ? null : Math.round((inc - (fr || 0)) * 100) / 100;
  const diff = confronto == null ? null : Math.round((scansionato - confronto) * 100) / 100;
  const pct = confronto ? Math.abs(diff) / confronto * 100 : null;
  return { oggi, righe, scansionato, inc, fr, confronto, diff, pct };
}
function riepilogoChiusuraHTML() {
  const d = datiChiusura();
  let h = `<dl class="kv"><dt>Da confrontare</dt><dd>${d.confronto == null ? '–' : fmtEuro(d.confronto)}</dd><dt>Scansionato nell'app</dt><dd>${fmtEuro(d.scansionato)}</dd></dl>`;
  if (d.diff == null) return h + `<div class="faint small">Scrivi l'incasso per vedere la differenza.</div>`;
  const ok = Math.abs(d.diff) < 0.005 || (d.pct != null && d.pct < 2);
  h += `<div class="row"><div class="spacer"><b>Differenza</b><div><span class="tag ${ok ? 'ok' : 'warn'}">${d.pct == null ? '' : fmtNum(d.pct.toFixed(1)) + '% · '}${ok ? 'va bene' : 'da controllare'}</span></div></div><span class="diff">${d.diff > 0 ? '+ ' : d.diff < 0 ? '− ' : ''}${fmtEuro(Math.abs(d.diff))}</span></div>`;
  if (!ok) h += `<div class="faint small">${d.diff < 0 ? 'Nell\'app c\'è meno che in cassa: forse qualche prodotto non è stato scansionato.' : 'Nell\'app c\'è più che in cassa: controlla scansioni doppie o prezzi diversi da quelli della cassa.'}</div>`;
  return h;
}
/* l'incasso si salva da solo mentre si scrive (dalla 1.29.0): prima si salvava solo col pulsante in fondo,
   e se si usciva dalla pagina, o si annullava il backup, sembrava (o era) perso */
async function salvaChiusura(d) {
  const prima = S.chiusure.get('c' + d.oggi);
  if (prima && prima.incasso === d.inc && (prima.frutta ?? null) === (d.fr ?? null) && prima.scansionato === d.scansionato) return false;
  await save('chiusure', { ...(prima || {}), id: 'c' + d.oggi, data: d.oggi, incasso: d.inc, frutta: d.fr, scansionato: d.scansionato, differenza: d.diff, creato: prima ? prima.creato : Date.now(), modificato: Date.now() });
  return true;
}
function leggiChiusura(b) {
  if (current.name !== 'chiusura' || !CH || !b.querySelector('#chInc')) return null;
  CH.incasso = b.querySelector('#chInc').value; CH.frutta = b.querySelector('#chFr').value;
  const d = datiChiusura();
  if (!CH.incasso.trim()) return null;
  if (d.inc == null) return { errore: 'L\'incasso non è un numero: non salvato' };
  if (CH.frutta.trim() && d.fr == null) return { errore: 'La frutta e verdura non è un numero: non salvato' };
  return { salva: () => salvaChiusura(d) };
}
/* ---------- clienti con la tessera in un giorno (dalla 1.39.0): per la Chiusura e lo Storico di cassa ----------
   Si calcolano dalle vendite (non si salvano a parte), così restano giusti anche dopo le correzioni. */
function primeSpeseTessere() {
  const m = new Map();
  for (const v of S.vendite.values()) if (v.tessera && v.tipo === 'vendita' && v.qta > 0 && (!m.has(v.tessera) || v.data < m.get(v.tessera))) m.set(v.tessera, v.data);
  return m;
}
function tessereDel(data, prime) {
  const perSpesa = new Map();
  for (const v of venditeDel(data)) if (v.spesa) { if (!perSpesa.has(v.spesa)) perSpesa.set(v.spesa, []); perSpesa.get(v.spesa).push(v); }
  const spese = [...perSpesa].map(([id, vs]) => {
    if (!vs.some(v => v.tipo === 'vendita' && v.qta > 0)) return null;   // spesa tutta annullata
    const dd = datiSpesaChiusa(vs);
    return { id, vs, codice: dd.cod || null, punti: dd.c.punti, euro: r2(dd.tot), buono: !!dd.buono, inizio: dd.inizio };
  }).filter(Boolean).sort((a, b) => b.inizio - a.inizio);
  const codici = [...new Set(spese.map(s => s.codice || 'spesa:' + s.id))];   // le spese della 1.34.0 non hanno il codice: contano una per una
  prime = prime || primeSpeseTessere();
  const scansionato = scansionatoDel(data), euro = r2(spese.reduce((t, s) => t + s.euro, 0));
  return { spese, codici, clienti: codici.length, euro, pct: scansionato ? euro / scansionato * 100 : null,
    punti: spese.reduce((t, s) => t + s.punti, 0), buoni: spese.filter(s => s.buono).length,
    nuove: codici.filter(c => prime.get(c) === data).length };
}
function cardTessereChiusura(data) {
  const t = tessereDel(data);
  if (syncAttiva()) setTimeout(() => aggiornaNumeriApp(), 0);
  const app = syncAttiva() ? `<div id="chIscritti">${htmlIscrittiChiusura(data)}</div>` : '';
  if (!t.spese.length) return `<div class="card" id="chTessere"><h3>Clienti con la tessera</h3><div class="faint small">Oggi nessuna spesa con la tessera.</div>${app}</div>`;
  return `<div class="card" id="chTessere"><h3>Clienti con la tessera</h3>
    <div class="stats" style="grid-template-columns:1fr 1fr"><div class="stat green"><b>${t.clienti}</b><span>${t.clienti === 1 ? 'cliente' : 'clienti'}${t.nuove ? ` · ${t.nuove} alla prima spesa` : ''}</span></div>
      <div class="stat"><b>${t.spese.length}</b><span>${t.spese.length === 1 ? 'spesa' : 'spese'}</span></div></div>
    <dl class="kv"><dt>Incasso con la tessera</dt><dd>${fmtEuro(t.euro)}${t.pct != null ? ` · ${fmtNum(t.pct.toFixed(0))}% dello scansionato` : ''}</dd><dt>Punti dati</dt><dd>${t.punti}</dd><dt>Buoni usati</dt><dd>${t.buoni}</dd></dl>
    ${app}
    <div class="list">${raggruppaPerTessera(t.spese).map(g => bloccoTessera(g)).join('')}</div></div>`;
}
/* un blocco per tessera (cliente): con una spesa sola è il blocco della spesa, con più spese le contiene tutte */
function raggruppaPerTessera(spese) {
  const g = new Map();
  for (const x of spese) { const k = x.codice || 'spesa:' + x.id; if (!g.has(k)) g.set(k, { codice: x.codice, spese: [] }); g.get(k).spese.push(x); }
  return [...g.values()];
}
function bloccoTessera(g) {
  if (g.spese.length === 1) return bloccoSpesa(g.spese[0].id, g.spese[0].vs);
  const euro = r2(g.spese.reduce((t, x) => t + x.euro, 0)), punti = g.spese.reduce((t, x) => t + x.punti, 0), buoni = g.spese.filter(x => x.buono).length;
  return `<details class="spesa-blocco tessera-blocco"><summary><span class="sb-main"><span class="sb-tit">Tessera ${esc(leggibileTessera(g.codice))}</span>
    <span class="sb-sub">${g.spese.length} spese · ${fmtEuro(euro)}${buoni ? ` · ${buoni === 1 ? 'buono usato' : buoni + ' buoni usati'}` : ''}</span></span><span class="sb-punti"><b>${punti}</b> punti</span></summary>
    <div class="tb-spese">${g.spese.map(x => bloccoSpesa(x.id, x.vs, true)).join('')}</div></details>`;
}
routes.chiusura = () => {
  const oggi = todayISO(), salvata = S.chiusure.get('c' + oggi);
  if (!CH || CH.data !== oggi) CH = { data: oggi, incasso: salvata ? fmtImporto(salvata.incasso) : '', frutta: salvata ? fmtImporto(salvata.frutta) : '' };
  const righe = venditeDel(oggi);
  const senzaPrezzo = new Set(righe.filter(v => v.prodottoId && prezzoRiga(v) == null).map(v => v.prodottoId)).size;
  const senzaCarico = new Set(righe.filter(v => v.tipo === 'vendita' && mancaVisibile(v)).map(v => v.prodottoId)).size;
  const codiciDS = new Set(daSistemare().map(v => v.codice)).size;
  const voce = (act, extra, titolo, sotto) => `<button class="item" type="button" data-act="${act}" ${extra}><span class="dot" aria-hidden="true"></span><div class="main"><div class="name">${titolo}</div><div class="sub">${sotto}</div></div><span class="chev">›</span></button>`;
  const controlli = [];
  if (codiciDS) controlli.push(voce('ds-apri', '', codiciDS === 1 ? '1 codice da sistemare' : `${codiciDS} codici da sistemare`, 'Venduti ma non ancora collegati a un prodotto'));
  if (senzaCarico) controlli.push(voce('ch-lista', 'data-l="carico"', senzaCarico === 1 ? '1 prodotto venduto senza carico' : `${senzaCarico} prodotti venduti senza carico`, 'Probabile arrivo non registrato'));
  if (senzaPrezzo) controlli.push(voce('ch-lista', 'data-l="prezzo"', senzaPrezzo === 1 ? '1 prodotto senza prezzo' : `${senzaPrezzo} prodotti senza prezzo`, 'Non contano nel confronto con la cassa'));
  const html = `<div><h2 style="margin:0">${esc(fmtDateLong(oggi))}</h2>${salvata ? `<div class="faint">Incasso salvato alle ${fmtOra(salvata.modificato || salvata.creato)}: puoi correggerlo, si salva da solo.</div>` : ''}</div>
    <div class="card" data-auto><h3>Dalla cassa</h3>
      <label class="field">Incasso totale €<input type="text" inputmode="decimal" id="chInc" value="${esc(CH.incasso)}" autocomplete="off" placeholder="es. 612,40"></label>
      <label class="field">Di cui frutta e verdura € <span class="hint">solo per la frutta e verdura <b>non</b> scansionata al Banco (dalla chiusura per reparto della cassa); se la scansionate tutta, lascia vuoto</span><input type="text" inputmode="decimal" id="chFr" value="${esc(CH.frutta)}" autocomplete="off"></label>
      <div class="faint small salva-stato" aria-live="polite">${salvata ? `Salvato alle ${fmtOra(salvata.modificato || salvata.creato)}` : 'L\'incasso si salva da solo mentre lo scrivi.'}</div></div>
    <div class="card" id="chRis" aria-live="polite">${riepilogoChiusuraHTML()}</div>
    ${cardTessereChiusura(oggi)}
    <div class="section-title"><h2>Da controllare</h2></div>
    ${controlli.length ? `<div class="list">${controlli.join('')}</div>` : '<div class="notice green"><span>Niente da controllare.</span></div>'}
    <button class="btn primary block" type="button" data-act="ch-chiudi">Chiudi la giornata e fai il backup</button>
    <div class="faint small" style="text-align:center">Il backup va sul Google Drive del negozio.</div>
    <a class="btn ghost block" href="#cassa">Storico di cassa: correggi i giorni passati</a>`;
  return {
    title: 'Chiusura di oggi', html, back: '#banco', tab: 'banco',
    mount: b => {
      const upd = () => { CH.incasso = b.querySelector('#chInc').value; CH.frutta = b.querySelector('#chFr').value; b.querySelector('#chRis').innerHTML = riepilogoChiusuraHTML(); };
      b.querySelector('#chInc').addEventListener('input', upd);
      b.querySelector('#chFr').addEventListener('input', upd);
      autoSalva(b, () => leggiChiusura(b));
      if (daCollegarePronti()) inCoda(sistemaEAvvisa);
    },
    onScan: () => toast('Sei nella chiusura: per vendere torna al Banco', { err: true })
  };
};

/* =========================================================
   ORDINI
   ========================================================= */
const METODI ={ whatsapp: 'WhatsApp', email: 'Email', sito: 'Sito', telefono: 'Telefono', interno: 'Produzione interna', '': 'Da impostare' };
/* soglia: pezzi (di base quella delle impostazioni, 3) oppure kg/litri per lo sfuso (solo se scritta nella scheda) */
function sogliaScorta(p) {
  if (!p || soloUscite(p)) return null;
  if (isSfuso(p)) return p.scortaMin > 0 ? p.scortaMin : null;
  const v = p.scortaMin ?? settings().scortaMin;
  return v > 0 ? v : null;
}
function controllaScorta(pid, prima, dopo) {
  const s = sogliaScorta(prodotto(pid));
  if (s == null || !(prima > s) || dopo > s) return;
  setTimeout(() => riordina(pid, dopo).catch(e => console.error(e)), 0);
}
const inArrivo = pid => ordiniInviati().some(o => o.righe.some(r => r.prodottoId === pid && (r.ricevuto || 0) < r.qta));
const riordinoInCorso = new Set();   // due vendite ravvicinate non devono aggiungere il prodotto due volte
async function riordina(pid, resto) {
  if (riordinoInCorso.has(pid)) return;
  riordinoInCorso.add(pid);
  try { await riordinaOra(pid, resto); } finally { riordinoInCorso.delete(pid); }
}
async function riordinaOra(pid, resto) {
  const p = prodotto(pid); if (!p) return;
  const quanto = fq(p, resto);
  if (!p.fornitoreId) { toast(`Sta finendo ${p.nome} (restano ${quanto}), ma non ha un fornitore: aggiungilo nella scheda`, { err: true, ms: 6000 }); return; }
  const o = ordineAperto(p.fornitoreId);
  if (o && o.righe.some(r => r.prodottoId === pid)) return;     // c'è già in Da ordinare
  if (inArrivo(pid)) return;                                      // già ordinato, sta arrivando
  const u = ultimoOrdine(pid);
  await aggiungiOrdine(pid, u && u.qta > 0 ? u.qta : 1, { silent: true, auto: true });
  aggiornaBadge();
  toast(`Sta finendo ${p.nome} (restano ${quanto}): messo in Da ordinare`, { action: { label: 'Togli', run: () => togliDaOrdine(pid) } });
}
async function togliDaOrdine(pid) {
  const p = prodotto(pid), o = p && ordineAperto(p.fornitoreId);
  if (!o) return;
  await save('ordini', { ...o, righe: o.righe.filter(r => r.prodottoId !== pid) });
  await segnaTolto(pid, true);
  toast(`Tolto da Da ordinare: ${p.nome}`); render();
}
/* tolto a mano da Da ordinare: non ce lo rimetto finché la merce non risale sopra la soglia */
async function segnaTolto(pid, si) {
  const t = { ...(S.meta.riordinoTolti || {}) };
  if (si ? t[pid] : !t[pid]) return;
  if (si) t[pid] = todayISO(); else delete t[pid];
  await setMeta('riordinoTolti', t);
}
/* controllo di tutte le scorte: prodotti già contati (con almeno una confezione registrata, anche finita)
   che sono alla soglia o sotto, e non ancora ordinati. Serve per la merce caricata con pochi pezzi
   (inventario, arrivi) e per quello che è finito prima della 1.8.0. */
function daRiordinare() {
  const g = new Map(), contati = new Set();
  for (const l of S.lotti.values()) { contati.add(l.prodottoId); if (l.stato === 'attivo') g.set(l.prodottoId, (g.get(l.prodottoId) || 0) + (+l.quantita || 0)); }
  const tolti = S.meta.riordinoTolti || {}, out = [];
  for (const p of S.prodotti.values()) {
    if (!contati.has(p.id) || !p.fornitoreId || tolti[p.id]) continue;
    const s = sogliaScorta(p);
    if (s == null || r3(g.get(p.id) || 0) > s) continue;
    const o = ordineAperto(p.fornitoreId);
    if (o && o.righe.some(r => r.prodottoId === p.id)) continue;
    if (inArrivo(p.id)) continue;
    out.push(p);
  }
  return out;
}
let controlloInCorso = false;
async function controlloScorte({ avviso = true } = {}) {
  if (controlloInCorso) return 0;
  controlloInCorso = true;
  try {
    // chi è risalito sopra la soglia esce dai «tolti»
    const t = S.meta.riordinoTolti || {}, via = Object.keys(t).filter(pid => { const p = prodotto(pid), s = sogliaScorta(p); return !p || s == null || giacenza(pid) > s; });
    if (via.length) { const n = { ...t }; via.forEach(k => delete n[k]); await setMeta('riordinoTolti', n); }
    await togliAutoSoloUscite();
    const lista = daRiordinare();
    for (const p of lista) { const u = ultimoOrdine(p.id); await aggiungiOrdine(p.id, u && u.qta > 0 ? u.qta : 1, { silent: true, auto: true }); }
    if (lista.length) {
      aggiornaBadge();
      if (avviso) toast(lista.length === 1 ? `Sta finendo ${lista[0].nome}: messo in Da ordinare` : `${lista.length} prodotti stanno finendo: messi in Da ordinare`,
        { action: { label: 'Vedi', run: () => { location.hash = '#ordini'; } } });
    }
    return lista.length;
  } finally { controlloInCorso = false; }
}
/* «solo uscite»: le righe messe da sole in Da ordinare per questi prodotti si tolgono (quelle scritte a mano restano) */
async function togliAutoSoloUscite() {
  const su = regolaSU(); if (!su.cat.size && !su.forn.size) return 0;
  let n = 0;
  for (const o of [...S.ordini.values()].filter(o => o.stato === 'aperto')) {
    const righe = o.righe.filter(r => !(r.auto && soloUscite(prodotto(r.prodottoId), su)));
    if (righe.length !== o.righe.length) { n += o.righe.length - righe.length; await save('ordini', { ...o, righe }); }
  }
  return n;
}
async function aggiungiOrdine(pid, qta = 1, { silent = false, auto = false } = {}) {
  const p = prodotto(pid); if (!p) return;
  if (!p.fornitoreId) { toast(`${p.nome} non ha un fornitore: aggiungilo nella scheda prodotto`, { err: true }); return; }
  let o = ordineAperto(p.fornitoreId);
  if (!o) o = { id: uid('o'), fornitoreId: p.fornitoreId, stato: 'aperto', righe: [], creato: Date.now(), inviato: null, chiuso: null };
  const righe = o.righe.map(r => ({ ...r }));
  const r = righe.find(r => r.prodottoId === pid);
  if (r) r.qta += qta; else righe.push(auto ? { prodottoId: pid, qta, ricevuto: 0, auto: true } : { prodottoId: pid, qta, ricevuto: 0 });
  await save('ordini', { ...o, righe });
  if (!silent) {
    const u = ultimoOrdine(pid);
    toast(`Da ordinare: ${p.nome}${u ? ` · ultima volta ${fmtOrd(p, u.qta)} il ${fmtDate(u.data)}` : ''}`);
  }
}
function normTel(t) {
  let d = String(t || '').replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1); else if (d.startsWith('00')) d = d.slice(2);
  else if (d.length >= 9 && d.length <= 10) d = '39' + d;
  return d;
}
function testoOrdine(o) {
  const righe = o.righe.filter(r => r.qta > 0).map(r => { const p = prodotto(r.prodottoId); return isSfuso(p) ? `- ${fmtSacchi(r.qta, p)} ${p.pesoSacco ? 'da ' + fmtSf(p, p.pesoSacco) + ' ' : ''}di ${p.nome}` : aKg(p) ? `- ${fmtNum(r.qta)} kg di ${p.nome}` : `- ${fmtNum(r.qta)} x ${p ? p.nome : '?'}`; });
  return `Buongiorno,\nvorrei ordinare:\n${righe.join('\n')}\n\nGrazie,\n${settings().negozio}`;
}
/* ORDINI (nuovo dalla 1.47.0): tre schede Da ordinare · In arrivo · Chiusi; «Aggiungi: cerca o scansiona» come nel Catalogo;
   l'icona dice come si ordina; le righe In arrivo e Chiusi si toccano (finestra con i comandi). */
const ICO_INVIA = '<path d="M4 12l16-8-6 16-2.5-6.5z"/>';
let ORD = { tab: 'da', q: '' };
const TAB_ORD = [['da', 'Da ordinare'], ['arrivo', 'In arrivo'], ['chiusi', 'Chiusi']];
const ordiniAperti = () => [...S.ordini.values()].filter(o => o.stato === 'aperto' && o.righe.length).sort((a, b) => nomeForn(a.fornitoreId).localeCompare(nomeForn(b.fornitoreId), 'it'));
const ordiniChiusi = () => [...S.ordini.values()].filter(o => o.stato === 'chiuso').sort((a, b) => (b.chiuso || '').localeCompare(a.chiuso || '')).slice(0, 20);
/* il totale sotto un ordine: «10 pz · 3 sacchi · 2 kg» */
function totaleOrdine(o) {
  let pz = 0, kg = 0; const sac = new Map();
  for (const r of o.righe) { const p = prodotto(r.prodottoId), q = +r.qta || 0; if (!q) continue; if (isSfuso(p)) { const n = nomeSacco(p, 2); sac.set(n, (sac.get(n) || 0) + q); } else if (aKg(p)) kg += q; else pz += q; }
  const out = [];
  if (pz) out.push(`${fmtNum(pz)} pz`);
  for (const [n, q] of sac) out.push(`${fmtNum(q)} ${q === 1 ? { sacchi: 'sacco', taniche: 'tanica', dame: 'dama' }[n] || n : n}`);
  if (kg) out.push(`${fmtNum(r3(kg))} kg`);
  return out.join(' · ') || 'niente';
}
function rigaDaOrdinare(o, r) {
  const p = prodotto(r.prodottoId), u = ultimoOrdine(r.prodottoId);
  const tag = p && isSfuso(p) ? `<span class="sc-tg sf">${nomeSacco(p, 2)}${p.pesoSacco ? ' da ' + fmtSf(p, p.pesoSacco) : ''}</span>` : p && aKg(p) ? '<span class="sc-tg sf">kg</span>' : '';
  const sotto = [p ? 'in negozio ' + fq(p, giacenza(p.id)) : '', u ? `ultima volta ${p && p.sfuso ? fmtSacchi(u.qta, p) : fmtNum(u.qta)} il ${fmtDate(u.data).slice(0, 5)}` : 'mai ordinato'].filter(Boolean).join(' · ');
  return `<div class="od-riga"><span class="bn-tx"><span class="bn-nm">${esc(p ? p.nome : '?')}${tag}${r.auto ? '<span class="sc-tg fin">sta finendo</span>' : ''}</span><span class="bn-sb">${sotto}</span></span>
    <span class="od-step"><button type="button" data-act="riga-" data-o="${esc(o.id)}" data-p="${esc(r.prodottoId)}" aria-label="Meno">${svgB('<path d="M5 12h14"/>', 16)}</button><input type="number" inputmode="numeric" min="0" value="${r.qta}" data-riga="${esc(o.id)}|${esc(r.prodottoId)}" aria-label="Quantità di ${esc(p ? p.nome : '')}"><button type="button" data-act="riga+" data-o="${esc(o.id)}" data-p="${esc(r.prodottoId)}" aria-label="Più">${svgB(ICO_PIU, 16)}</button></span>
    <button class="od-x" type="button" data-act="riga-del" data-o="${esc(o.id)}" data-p="${esc(r.prodottoId)}" aria-label="Togli ${esc(p ? p.nome : '')}">${svgB(ICO_X, 18)}</button></div>`;
}
function risultatiOrdine() {
  const q = ORD.q.trim(); if (!q) return '';
  const r = cerca(q, { limit: 8 });
  if (!r.total) return `<div class="empty">Nessun prodotto con «${esc(q)}».</div>`;
  return `<div class="bn-lista">${r.items.map(p => { const o = ordineAperto(p.fornitoreId), gia = o && o.righe.find(x => x.prodottoId === p.id);
    return `<button class="bn-riga" type="button" data-act="ord-agg" data-id="${esc(p.id)}"><span class="bn-tx"><span class="bn-nm">${esc(p.nome)}</span><span class="bn-sb">${esc(nomeForn(p.fornitoreId) || 'senza fornitore')} · in negozio ${fq(p, giacenza(p.id))}${gia ? ' · già in ordine: ' + fmtOrd(p, gia.qta) : ''}</span></span><span class="ct-pill">${svgB(ICO_PIU, 16)}1</span></button>`; }).join('')}</div>`;
}
function ordiniHTML() {
  const aperti = ordiniAperti(), inviati = ordiniInviati(), chiusi = ordiniChiusi();
  const n = { da: aperti.reduce((s, o) => s + o.righe.length, 0), arrivo: inviati.length, chiusi: 0 };
  let html = `<div class="segmented od-tab">${TAB_ORD.map(([k, l]) => `<button type="button" data-act="ord-tab" data-t="${k}" class="${ORD.tab === k ? 'on' : ''}">${l}${n[k] ? ` <small class="od-n">${n[k]}</small>` : ''}</button>`).join('')}</div>`;
  if (ORD.tab === 'da') {
    html += `<div class="ct-sotto"><label class="ct-cerca">${svgB(ICO_PIU, 22)}<input type="search" id="ordQ" placeholder="Aggiungi: cerca o scansiona" value="${esc(ORD.q)}" autocomplete="off" aria-label="Aggiungi un prodotto all'ordine: cerca o scansiona"></label>
      <div id="ordRis">${risultatiOrdine()}</div>
      <div class="faint small od-nota">Ogni scansione aggiunge 1 al prossimo ordine del suo fornitore.</div></div>`;
    if (!aperti.length) html += `<div class="empty">La lista è vuota. Scansiona i prodotti che stanno finendo, anche durante la settimana.</div>`;
    for (const o of aperti) {
      const f = fornitore(o.fornitoreId);
      html += `<section class="od-forn">${testaFornitore(o.fornitoreId, `${METODI[(f && f.metodo) || '']}${f && f.note ? ' · ' + esc(f.note) : ''} · ${o.righe.length === 1 ? '1 prodotto' : o.righe.length + ' prodotti'}`, true)}
        ${o.righe.map(r => rigaDaOrdinare(o, r)).join('')}
        <div class="od-piede"><span>${esc(totaleOrdine(o))}</span><button class="bn-pill scuro-v" type="button" data-act="ord-invia" data-o="${esc(o.id)}">${svgB(ICO_INVIA, 18)}Invia</button></div></section>`;
    }
  } else if (ORD.tab === 'arrivo') {
    if (!inviati.length) html += `<div class="empty">Nessun ordine in arrivo.</div>`;
    for (const o of inviati) {
      const ok = o.righe.filter(r => (r.ricevuto || 0) >= r.qta).length;
      html += `<section class="od-forn">${testaFornitore(o.fornitoreId, `inviato il ${fmtDate(o.inviato).slice(0, 5)} · arrivati ${ok} su ${o.righe.length}`, true)}
        ${o.righe.map(r => { const p = prodotto(r.prodottoId); return `<button class="bn-riga" type="button" data-act="ord-riga-mod" data-o="${esc(o.id)}" data-p="${esc(r.prodottoId)}"><span class="bn-tx"><span class="bn-nm">${esc(p ? p.nome : '?')}</span></span>${progressoRiga(r)}${FRECCIA_B}</button>`; }).join('')}
        <div class="od-piede"><button class="bn-pill" type="button" data-act="ord-riapri" data-o="${esc(o.id)}">Riapri</button><button class="bn-pill scuro-v" type="button" data-act="ord-chiudi" data-o="${esc(o.id)}">Chiudi</button></div></section>`;
    }
  } else {
    html += chiusi.length ? `<div class="ct-sez"><span>Ultimi ordini chiusi</span><b class="ar-n">${chiusi.length}</b></div><div class="bn-lista">${chiusi.map(o => `<button class="bn-riga" type="button" data-act="ord-chiuso" data-o="${esc(o.id)}"><span class="bn-tx"><span class="bn-nm">${esc(nomeForn(o.fornitoreId))}</span><span class="bn-sb">inviato ${fmtDate(o.inviato)} · chiuso ${fmtDate(o.chiuso)} · ${o.righe.length === 1 ? '1 prodotto' : o.righe.length + ' prodotti'}</span></span>${FRECCIA_B}</button>`).join('')}</div>`
      : `<div class="empty">Nessun ordine chiuso.</div>`;
  }
  return html;
}
routes.ordini = arg => {
  if (current.fresh) { ORD.tab = TAB_ORD.some(t => t[0] === arg) ? arg : 'da'; ORD.q = ''; }
  return {
    title: 'Ordini', html: ordiniHTML(), back: '#home', tab: 'ordini',
    mount: b => {
      if (current.fresh) controlloScorte({ avviso: false }).then(n => { if (n && current.name === 'ordini') render(); });
      b.addEventListener('change', async e => {
        const i = e.target.closest('[data-riga]'); if (!i) return;
        const [oid, pid] = i.dataset.riga.split('|'); const o = S.ordini.get(oid); const v = Math.max(0, parseInt(i.value, 10) || 0);
        await save('ordini', { ...o, righe: o.righe.map(r => r.prodottoId === pid ? { ...r, qta: v } : r) });
      });
      const q = b.querySelector('#ordQ');
      if (q) q.addEventListener('input', () => { ORD.q = q.value; b.querySelector('#ordRis').innerHTML = risultatiOrdine(); });
    },
    onScan: code => { const p = byCode(code); if (p) { aggiungiOrdine(p.id).then(() => render()); } else collegaCodice(code, p2 => aggiungiOrdine(p2.id).then(() => render())); }
  };
};
function inviaOrdineModal(o) {
  const f = fornitore(o.fornitoreId) || {};
  const tel = normTel(f.telefono);
  const testo = testoOrdine(o);
  openModal(`${mhead('Invia ordine a ' + nomeForn(o.fornitoreId))}
    <label class="field">Testo dell'ordine <span class="hint">puoi modificarlo prima di inviare</span><textarea id="ordTxt">${esc(testo)}</textarea></label>
    ${!tel && !f.email && !f.sito ? `<div class="notice"><span>Per questo fornitore non ci sono contatti. <a href="#fornitore/${encodeURIComponent(o.fornitoreId)}">Aggiungili</a>, oppure usa Condividi.</span></div>` : ''}
    <div class="stack">
      ${tel ? `<button class="btn primary block" type="button" data-x="wa">WhatsApp</button>` : ''}
      ${f.email ? `<button class="btn ${tel ? '' : 'primary'} block" type="button" data-x="mail">Email</button>` : ''}
      ${f.sito ? `<button class="btn block" type="button" data-x="sito">Sito</button>` : ''}
      <div class="btn-grid" style="grid-template-columns:1fr 1fr"><button class="btn" type="button" data-x="copia">Copia</button><button class="btn" type="button" data-x="share">Condividi</button></div>
      <button class="btn block" type="button" data-x="fatto" style="border-color:var(--accent);color:var(--accent)">Inviato</button>
      <div class="faint small" style="text-align:center">Dopo averlo mandato tocca «Inviato»: l'ordine passa in «In arrivo».</div>
    </div>`, b => {
    const txt = () => b.querySelector('#ordTxt').value;
    const on = (k, fn) => { const el = b.querySelector(`[data-x=${k}]`); if (el) el.onclick = fn; };
    on('wa', () => window.open(`https://wa.me/${tel}?text=${encodeURIComponent(txt())}`, '_blank'));
    on('mail', () => { location.href = `mailto:${encodeURIComponent(f.email)}?subject=${encodeURIComponent('Ordine ' + settings().negozio)}&body=${encodeURIComponent(txt())}`; });
    on('sito', () => { let u = f.sito; if (!/^https?:/i.test(u)) u = 'https://' + u; window.open(u, '_blank'); });
    on('copia', async () => { try { await navigator.clipboard.writeText(txt()); toast('Testo copiato'); } catch (e) { b.querySelector('#ordTxt').select(); toast('Seleziona e copia il testo', { err: true }); } });
    on('share', () => condividiTesto(txt(), 'Testo'));
    on('fatto', async () => {
      for (const r of o.righe) if (!(r.qta > 0)) await segnaTolto(r.prodottoId, true);   // messo a 0: non serviva
      await save('ordini', { ...o, stato: 'inviato', inviato: todayISO(), righe: o.righe.filter(r => r.qta > 0), testo: txt() });
      closeModal(); toast('Ordine segnato come inviato'); render();
    });
  });
}

/* =========================================================
   CATALOGO, PRODOTTO, FORNITORI
   ========================================================= */
/* CATALOGO (nuovo dalla 1.45.0): si apre sui riquadri delle categorie; cercando, scegliendo una categoria, «Tutti i
   prodotti» o un filtro si vede l'elenco. Il riquadro «Da sistemare» mostra i problemi del catalogo. Etichette e Listini
   in Excel non stanno più qui: Impostazioni › Etichette, Fornitori › Listini in Excel. */
const catVuoto = () => ({ q: '', forn: '', cat: '', limite: 60, senzaCodice: false, sfuso: false, sel: null, tutti: false, problema: '', tieni: false });
let CAT = catVuoto();   // sel: prodotti scelti per eliminarli (null = scelta spenta); problema: 'prezzo' | 'iva'
const PROBLEMI_CAT = { prezzo: 'Senza prezzo', iva: 'IVA diversa' };
const ivaDiversaP = (p, IF) => haIva(p) && ivaDiversa(p.iva, IF.get(p.fornitoreId));
function filtroCat(limit = CAT.limite) {
  const r = cerca(CAT.q, { fornitoreId: CAT.forn, limit: Infinity, soloSenzaCodice: CAT.senzaCodice, soloSfuso: CAT.sfuso, categoria: CAT.cat });
  let items = r.items;
  if (CAT.problema) { const IF = ivePerFornitore(); items = items.filter(p => CAT.problema === 'prezzo' ? prezzoVendita(p) == null : ivaDiversaP(p, IF)); }
  return { total: items.length, items: items.slice(0, limit) };
}
const aperturaCat = () => !CAT.sel && !CAT.q.trim() && !CAT.cat && !CAT.tutti && !CAT.forn && !CAT.senzaCodice && !CAT.sfuso && !CAT.problema;
const ICO_GIU = '<path d="M6 9l6 6 6-6"/>', ICO_SX = '<path d="M15 5l-7 7 7 7"/>', ICO_X = '<path d="M6 6l12 12M18 6L6 18"/>';
/* la scadenza nella riga: rossa, arancione o grigia con le soglie degli avvisi di scadenza (Impostazioni) */
function scadeCat(p, s) {
  const d = daysUntil(s), [a, , c] = soglie(p.tipoScadenza || 'preferibilmente');   // rossa come «rosso» delle Scadenze, arancione fino all'ultima soglia
  const t = d < 0 ? 'scaduto il ' + fmtDate(s) : d === 0 ? 'scade oggi' : d === 1 ? 'scade domani' : 'scade ' + fmtDate(s);
  return `<span class="ct-b ${d <= a ? 'dom' : d <= c ? 'vic' : 'sc'}">${t}</span>`;
}
function rigaCat(p, prima, IF, ctrl, sel) {
  const g = giacenza(p.id), s = prima.get(p.id), pv = prezzoVendita(p);
  const sub = [nomeForn(p.fornitoreId), p.sfuso ? 'sfuso' : '', p.formato && !/^sfuso$/i.test(p.formato.trim()) ? p.formato : ''].filter(Boolean).join(' · ');
  const bd = [g ? `<span class="ct-b neg">${esc(fq(p, g))} in negozio</span>` : '', s ? scadeCat(p, s) : '',
    pv == null ? '<span class="ct-b warn">senza prezzo</span>' : '', ivaDiversaP(p, IF) ? `<span class="ct-b red" title="IVA diversa da quella del fornitore">IVA ${fmtNum(+p.iva)}%</span>` : '',
    ctrl.has(p.id) ? '<span class="ct-b warn">categoria da controllare</span>' : ''].join('');
  const pr = pv == null ? '<span class="ct-pr no">–</span>' : `<span class="ct-pr">${fmtEuro(perUnita(p, pv))}${isSfuso(p) ? `<small>${UNITA[unitaDi(p)].al}</small>` : ''}</span>`;
  const corpo = `<span class="ct-tx"><span class="ct-nm">${esc(p.nome)}</span><span class="ct-sb">${esc(sub)}</span>${bd ? `<span class="ct-bd">${bd}</span>` : ''}</span>${pr}`;
  return sel ? `<label class="ct-riga sel"><input type="checkbox" data-sel="${esc(p.id)}" ${sel.has(p.id) ? 'checked' : ''}>${corpo}</label>`
    : `<a class="ct-riga" href="#prodotto/${encodeURIComponent(p.id)}">${corpo}</a>`;
}
function catListHTML() {
  const res = filtroCat(), sel = CAT.sel;
  const testa = sel
    ? `<div class="ct-sez"><b class="ct-sel-n" id="selN">${testoSel(sel.size, 'prodotto', 'prodotti')}</b><button class="ct-pill" type="button" data-act="cat-sel-tutti">Tutti</button><button class="ct-pill" type="button" data-act="cat-sel-nessuno">Nessuno</button><button class="ct-pill" type="button" data-act="cat-categoria">Categoria</button></div>`
    : `<div class="ct-sez"><span>${res.total === 1 ? '1 prodotto' : res.total + ' prodotti'}${CAT.q.trim() ? '' : ' · A–Z'}</span>${res.total ? '<button class="ct-pill" type="button" data-act="cat-sel">Seleziona</button>' : ''}<button class="ct-pill scuro" type="button" data-act="nuovo-prodotto">${svgB(ICO_PIU, 18)}Nuovo</button></div>`;
  if (!res.total) return `${testa}<div class="empty">Nessun prodotto.</div>`;
  const prima = new Map();
  for (const l of lottiAttivi()) if (l.scadenza) { const x = prima.get(l.prodottoId); if (!x || l.scadenza < x) prima.set(l.prodottoId, l.scadenza); }
  const IF = ivePerFornitore(), ctrl = new Set(daControllare().map(p => p.id));
  return `${testa}<div class="ct-lista">${res.items.map(p => rigaCat(p, prima, IF, ctrl, sel)).join('')}</div>${res.total > res.items.length ? '<button class="ct-pill largo" type="button" data-act="cat-altri">Altri</button>' : ''}`;
}
/* i filtri in una riga: «Categorie» torna all'apertura, quelli attivi si tolgono con la × */
function filtriCat(ap) {
  const forn = [...S.fornitori.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'it')), x = svgB(ICO_X, 14);
  let h = '';
  if (!ap && !CAT.sel) h += `<button class="ct-chip" type="button" data-act="cat-apertura">${svgB(ICO_SX, 16)}Categorie</button>`;
  if (CAT.tutti && !CAT.cat) h += `<button class="ct-chip on" type="button" data-act="cat-togli" data-k="tutti">Tutti i prodotti ${x}</button>`;
  if (CAT.cat) h += `<button class="ct-chip on" type="button" data-act="cat-togli" data-k="cat">${esc(CAT.cat)} ${x}</button>`;
  if (CAT.problema) h += `<button class="ct-chip on" type="button" data-act="cat-togli" data-k="problema">${PROBLEMI_CAT[CAT.problema]} ${x}</button>`;
  h += `<label class="ct-chip ct-sel ${CAT.forn ? 'on' : ''}"><select id="catF" aria-label="Fornitore"><option value="">Fornitore</option>${forn.map(f => `<option value="${esc(f.id)}" ${CAT.forn === f.id ? 'selected' : ''}>${esc(f.nome)}</option>`).join('')}</select>${svgB(ICO_GIU, 14)}</label>`;
  for (const [k, l] of [['sfuso', 'Sfuso'], ['senzaCodice', 'Senza codice']]) h += `<button class="ct-chip ${CAT[k] ? 'on' : ''}" type="button" data-act="cat-filtro" data-k="${k}" aria-pressed="${!!CAT[k]}">${l}</button>`;
  return `<div class="ct-filtri" role="group" aria-label="Filtri">${h}</div>`;
}
function fixCat() {
  const IF = ivePerFornitore(), ps = [...S.prodotti.values()];
  const v = [[daControllare().length, 'categoria da controllare', 'href="#controllacategorie"'], [ps.filter(p => prezzoVendita(p) == null).length, 'senza prezzo', 'data-act="cat-problema" data-p="prezzo"'],
    [ps.filter(p => ivaDiversaP(p, IF)).length, 'IVA diversa dal fornitore', 'data-act="cat-problema" data-p="iva"']].filter(x => x[0]);
  if (!v.length) return '';
  return `<section class="ct-fix" aria-label="Da sistemare"><div class="ct-fix-t">${svgB(ICO_AVVISO, 18)}Da sistemare</div>
    <div class="ct-fix-r">${v.map(([n, t, attr]) => attr.startsWith('href') ? `<a class="ct-fix-v" ${attr}><b>${n}</b><small>${t}</small></a>` : `<button class="ct-fix-v" type="button" ${attr}><b>${n}</b><small>${t}</small></button>`).join('')}</div></section>`;
}
function riquadriCat() {
  const n = new Map();
  for (const p of S.prodotti.values()) { const c = catDi(p) || SENZA_CAT; if (c !== FV) n.set(c, (n.get(c) || 0) + 1); }   // frutta e verdura: scheda «Frutta»
  const cats = [...n.keys()].filter(c => c !== SENZA_CAT).sort((a, b) => a.localeCompare(b, 'it'));
  if (n.has(SENZA_CAT)) cats.push(SENZA_CAT);
  return `<div class="ct-cats"><button class="ct-cat tutti" type="button" data-act="cat-tutti"><b>Tutti i prodotti</b><small>${S.prodotti.size} · dalla A alla Z</small>${FRECCIA_B}</button>
    ${cats.map(c => `<button class="ct-cat ${c === SENZA_CAT ? 'senza' : ''}" type="button" data-act="cat-apri" data-c="${esc(c)}"><b>${esc(c)}</b><small>${n.get(c) === 1 ? '1 prodotto' : n.get(c) + ' prodotti'}</small></button>`).join('')}</div>`;
}
/* tutto quello che sta sotto la ricerca: si ridisegna mentre si scrive senza togliere il cursore dalla ricerca */
function sottoCat() {
  if (!S.prodotti.size) return `<div class="empty">Nessun prodotto.</div><button class="ct-pill scuro largo" type="button" data-act="nuovo-prodotto">${svgB(ICO_PIU, 18)}Nuovo</button>`;
  const ap = aperturaCat();
  if (!ap) return `${filtriCat(false)}<div id="catList" class="ct-elenco">${catListHTML()}</div>`;
  return `${filtriCat(true)}${fixCat()}<div class="ct-sez"><span>Categorie</span><button class="ct-pill scuro" type="button" data-act="nuovo-prodotto">${svgB(ICO_PIU, 18)}Nuovo</button></div>${riquadriCat()}`;
}
function aggiornaCat() {
  const s = $('#catSotto');
  if (!s || current.name !== 'catalogo') { render(); return; }
  s.innerHTML = sottoCat(); nomeQui(nomeCatalogo());
}
const testoSel = (n, uno, tanti) => n === 1 ? `1 ${uno} scelto` : `${n} ${tanti} scelti`;
/* barra in fondo mentre si sceglie cosa eliminare */
const barraSel = (n, uno, tanti, act, fine) => `<div class="sel-barra"><button class="btn" type="button" data-act="${fine}">Annulla</button>
  <button class="btn danger" type="button" data-act="${act}" id="selDel" ${n ? '' : 'disabled'}>Elimina ${n === 1 ? '1 ' + uno : n + ' ' + tanti}</button></div>`;
function aggiornaSel(b, sel, uno, tanti) {
  const n = sel.size, t = b.querySelector('#selN'), d = b.querySelector('#selDel');
  if (t) t.textContent = testoSel(n, uno, tanti);
  if (d) { d.textContent = `Elimina ${n === 1 ? '1 ' + uno : n + ' ' + tanti}`; d.disabled = !n; }
}
const segCat = on => `<div class="segmented"><a href="#catalogo" class="${on === 'p' ? 'on' : ''}">Prodotti</a><a href="#fornitori" class="${on === 'f' ? 'on' : ''}">Fornitori</a><a href="#frutta" class="${on === 'v' ? 'on' : ''}">Frutta</a></div>`;
const nomeCatalogo = () => { const f = CAT.forn && fornitore(CAT.forn); return f ? 'Prodotti di ' + f.nome : CAT.cat ? 'Catalogo · ' + CAT.cat : CAT.problema ? 'Catalogo · ' + PROBLEMI_CAT[CAT.problema] : 'Catalogo'; };
routes.catalogo = arg => {
  if (current.fresh && !current.ritorno) {   // arrivando da fuori si riparte dall'apertura; da un fornitore, i suoi prodotti
    const tieni = CAT.tieni;
    if (arg) CAT = { ...catVuoto(), forn: arg };
    else if (!tieni) CAT = catVuoto();
    CAT.tieni = false;
  }
  if (current.fresh) CAT.sel = null;     // la scelta per eliminare si spegne uscendo dalla pagina
  const html = `${segCat('p')}
    <label class="ct-cerca">${svgB(ICO_CERCA, 22)}<input type="search" id="catQ" placeholder="Cerca o scansiona" value="${esc(CAT.q)}" autocomplete="off" aria-label="Cerca per nome o codice"></label>
    <div id="catSotto" class="ct-sotto">${sottoCat()}</div>
    ${CAT.sel ? barraSel(CAT.sel.size, 'prodotto', 'prodotti', 'cat-elimina', 'cat-sel-fine') : ''}`;
  return {
    title: 'Catalogo', html, back: arg && fornitore(arg) ? '#fornitore/' + encodeURIComponent(arg) : '#home', tab: 'catalogo', nome: nomeCatalogo(),
    mount: b => {
      b.addEventListener('change', e => {
        if (e.target.id === 'catF') { CAT.forn = e.target.value; CAT.limite = 60; aggiornaCat(); return; }
        const c = e.target.closest('[data-sel]'); if (!c || !CAT.sel) return;
        if (c.checked) CAT.sel.add(c.dataset.sel); else CAT.sel.delete(c.dataset.sel);
        aggiornaSel(b, CAT.sel, 'prodotto', 'prodotti');
      });
      b.querySelector('#catQ').addEventListener('input', e => { CAT.q = e.target.value; CAT.limite = 60; aggiornaCat(); });
    },
    onScan: code => { const p = byCode(code); if (p) location.hash = '#prodotto/' + encodeURIComponent(p.id); else collegaCodice(code, p2 => { location.hash = '#prodotto/' + encodeURIComponent(p2.id); }); }
  };
};
/* il prezzo che vale davvero: a mano se c'è, altrimenti calcolato */
function valeHtml(p, calc, man) {
  if (man != null && !isNaN(man)) return `Prezzo di vendita: <b>${fmtEuro(perUnita(p, man))}</b>${alKg(p)} <span class="tag">scritto a mano</span>`;
  if (calc != null) return `Prezzo di vendita: <b>${fmtEuro(perUnita(p, calc))}</b>${alKg(p)} <span class="tag ok">calcolato</span>`;
  return `<span class="arancio">Senza prezzo di vendita: scrivi acquisto e IVA, oppure il prezzo a mano.</span>`;
}
/* scorta minima nella scheda: pezzi per i prodotti normali, kg (o litri) per lo sfuso */
const unitaScorta = p => isSfuso(p) ? nomeBase(p) : 'pezzi';
const segnapostoScorta = p => isSfuso(p) ? 'nessuna' : String(settings().scortaMin);
const aiutoScorta = p => isSfuso(p)
  ? `Scrivi i ${nomeBase(p)}: quando in negozio ne restano così pochi, va in «Da ordinare» (${inLitri(p) ? 'una ' + nomeSacco(p) : 'un sacco'}, o quanti l'ultima volta). Vuoto = mai da solo.`
  : `Vuoto = ${settings().scortaMin}, come tutti gli altri prodotti. 0 = mai da solo. Si ordina la quantità dell'ultimo ordine (o 1).`;
/* scheda prodotto: codici e etichetta si aggiornano senza perdere quello che si sta scrivendo */
const codiciHtml = p => (p.codici || []).map(c => `<span class="tag" style="font-size:.9rem;padding:6px 10px">${esc(c)} <button type="button" data-act="p-codice-del" data-c="${esc(c)}" style="border:0;background:none;font-size:1rem;cursor:pointer" aria-label="Togli codice">×</button></span>`).join('') || '<span class="faint">Nessun codice: scansiona ora il prodotto per collegarlo.</span>';
const infoSfuso = u => u === 'pz' ? 'Magazzino e prezzo a pezzo, un\'etichetta sola sul contenitore. Al banco ogni scansione è un pezzo: con + e − cambi quanti.'
  : u === 'l' ? 'Magazzino in litri, prezzo al litro (olio, detersivi…). Al banco si scansiona l\'etichetta e si scrivono i ml.'
  : `Magazzino in kg, prezzo ${UNITA[u].al}. Al banco si scansiona l'etichetta del contenitore e si scrivono i grammi.`;
function boxEtichetta(p) {
  if (!(p.codici || []).length) return `${sceltaDopoCodice('pDopo')}<button class="btn block" type="button" data-act="p-crea-codice" data-id="${esc(p.id)}" id="pCrea">Crea il codice a barre</button>
    <div class="faint small">${p.sfuso ? 'Se il ' + (sfusoPezzi(p) ? 'cartone' : 'sacco') + ' ha già il suo codice, non serve: scansionalo adesso e si collega da solo.' : 'Per i prodotti senza codice a barre (fatti da voi o da piccoli produttori): un\'etichetta per pezzo. Se il prodotto ha già il suo codice, non serve: scansionalo adesso e si collega da solo.'}</div>`;
  if (p.sfuso) return `<button class="btn block" type="button" data-act="p-stampa-eti" data-id="${esc(p.id)}">Stampa l'etichetta</button>`;
  if (codiceNegozio(p)) return `<button class="btn block" type="button" data-act="p-stampa-eti" data-id="${esc(p.id)}">Stampa le etichette</button>`;
  return '';
}
function aggiornaCodici() {
  const p = prodotto(current.arg); if (!p) return;
  const c = $('#pCodici'); if (c) c.innerHTML = codiciHtml(p);
  const e = $('#pEtiBox'); if (e) e.innerHTML = boxEtichetta(p);
}
const lottiScheda = p => { const lotti = lottiAttivi().filter(l => l.prodottoId === p.id).sort((a, b) => (a.scadenza || '9').localeCompare(b.scadenza || '9'));
  return lotti.length ? `<div class="faint small">Per cambiare la scadenza o ${isSfuso(p) ? 'i ' + nomeBase(p) : 'i pezzi'} tocca <b>Modifica</b>.</div><div class="list">${lotti.map(l => rigaConfezione(l, { arrivo: true })).join('')}</div>` : '<div class="empty">Nessuna confezione registrata.</div>'; };
/* scheda prodotto: scadenze e pezzi senza andare in Arrivi o Inventario (dalla 1.24.0).
   Più righe = colli con scadenze diverse, salvati insieme come confezioni separate. */
const pcSacchi = p => isSfuso(p) && p.pesoSacco > 0 && !inLitri(p);   // i liquidi: sempre in litri, niente dame
const pcNomeQta = (p, u) => !isSfuso(p) ? (u === 'kg' && kgPezzo(p) ? 'Kg' : 'Pezzi') : u === 'sacchi' ? Nome(nomeSacco(p, 2)) : (inLitri(p) ? 'Litri' : 'Kg');
const pcRiga = (p, u, togli) => `<div class="pc-riga">
    <label class="field"><span class="pc-qlab">${pcNomeQta(p, u)}</span><input type="text" inputmode="${(isSfuso(p) && u !== 'sacchi') || (kgPezzo(p) && u === 'kg') ? 'decimal' : 'numeric'}" class="pc-qta" autocomplete="off"></label>
    <label class="field pc-scad-campo">Scadenza<input type="text" inputmode="numeric" class="pc-scad" maxlength="10" placeholder="gg mm aa" autocomplete="off"><small class="pc-ante faint"></small></label>
    ${togli ? '<button type="button" class="btn small ghost pc-togli" aria-label="Togli questa riga">✕</button>' : '<span></span>'}</div>`;
function cardCarica(p) {
  const u = pcSacchi(p) ? 'sacchi' : isSfuso(p) || kgPezzo(p) ? 'kg' : 'pz';   // per i prodotti a pezzi «kg» = arriva a kg (col peso di un pezzo)
  return `<div class="card stack" id="pCarica">
    <div class="segmented" id="pcModo"><button type="button" data-m="arrivo" class="on">Arrivo merce</button><button type="button" data-m="inventario">Inventario</button></div>
    <div class="faint small" id="pcAiuto">Merce appena arrivata: si segna anche nell'ordine aperto.</div>
    ${kgPezzo(p) ? `<div class="segmented mini" id="pcUnita"><button type="button" data-u="kg" class="on">Kg (pezzi da ${fmtNum(p.pesoPezzo)} g)</button><button type="button" data-u="pz">Pezzi</button></div>` : ''}
    ${pcSacchi(p) ? `<div class="segmented mini" id="pcUnita"><button type="button" data-u="sacchi" class="on">${Nome(nomeSacco(p, 2))} da ${fmtSf(p, p.pesoSacco)}</button><button type="button" data-u="kg">${inLitri(p) ? 'Litri' : 'Kg'}</button></div>` : ''}
    <div class="stack" id="pcRighe" data-u="${u}">${pcRiga(p, u, false)}</div>
    <div class="row wrap"><button class="btn small" type="button" id="pcAltra">+ Altra scadenza</button><label class="check"><input type="checkbox" id="pcSenza"> Senza scadenza</label></div>
    <button class="btn primary block" type="button" id="pcSalva">Aggiungi in negozio</button></div>`;
}
function montaCarica(b, pid) {
  const box = b.querySelector('#pCarica'); if (!box) return;
  const p0 = prodotto(pid); if (!p0) return;
  let modo = 'arrivo';
  const righe = () => box.querySelector('#pcRighe'), unita = () => righe().dataset.u;
  const metti = u => {
    righe().dataset.u = u;
    $$('#pcUnita [data-u]', box).forEach(x => x.classList.toggle('on', x.dataset.u === u));
    $$('.pc-qlab', box).forEach(x => { x.textContent = pcNomeQta(p0, u); });
    $$('.pc-qta', box).forEach(x => { x.inputMode = (isSfuso(p0) && u !== 'sacchi') || (kgPezzo(p0) && u === 'kg') ? 'decimal' : 'numeric'; });
  };
  $$('#pcModo [data-m]', box).forEach(x => x.onclick = () => {
    modo = x.dataset.m; $$('#pcModo [data-m]', box).forEach(y => y.classList.toggle('on', y === x));
    box.querySelector('#pcAiuto').textContent = modo === 'arrivo' ? 'Merce appena arrivata: si segna anche nell\'ordine aperto.' : 'Merce che c\'era già in negozio e non era ancora nell\'app.';
    if (pcSacchi(p0)) { metti(modo === 'arrivo' ? 'sacchi' : 'kg'); box.querySelector('#pcUnita').hidden = modo !== 'arrivo'; }   // all'inventario si contano kg o litri
    if (kgPezzo(p0)) metti(modo === 'arrivo' ? 'kg' : 'pz');
  });
  $$('#pcUnita [data-u]', box).forEach(x => x.onclick = () => metti(x.dataset.u));
  box.querySelector('#pcAltra').onclick = () => {
    righe().insertAdjacentHTML('beforeend', pcRiga(p0, unita(), true));
    box.querySelector('#pcSenza').checked = false; $$('.pc-scad-campo', box).forEach(x => { x.hidden = false; });
    const r = righe().lastElementChild; r.querySelector('.pc-qta').focus();
  };
  box.addEventListener('click', e => { const t = e.target.closest('.pc-togli'); if (t) t.closest('.pc-riga').remove(); });
  box.addEventListener('input', e => {
    if (!e.target.classList.contains('pc-scad')) return;
    const d = e.target.value.replace(/\D/g, '').slice(0, 8), a = anteprimaData(d), sm = e.target.parentElement.querySelector('.pc-ante');
    sm.textContent = a.t; sm.classList.toggle('err', !!a.err);
  });
  box.querySelector('#pcSenza').onchange = e => { $$('.pc-scad-campo', box).forEach(x => { x.hidden = e.target.checked; }); };
  box.querySelector('#pcSalva').onclick = async () => {
    if (paginaSalva) await paginaSalva();
    const p = prodotto(pid); if (!p) return;
    const u = unita(), senza = box.querySelector('#pcSenza').checked, dati = [];
    const rr = $$('.pc-riga', box);
    for (let i = 0; i < rr.length; i++) {
      const qt = rr[i].querySelector('.pc-qta').value.trim(), st = rr[i].querySelector('.pc-scad').value.replace(/\D/g, '');
      if (!qt && !st && rr.length > 1) continue;   // riga lasciata vuota
      const dove = rr.length > 1 ? `Riga ${i + 1}: ` : '';
      let qta, sacchi = null, kg = null, ordine;
      if (!isSfuso(p) && kgPezzo(p) && u === 'kg') { kg = r3(parseNum(qt) || 0); if (!(kg > 0)) { toast(dove + 'scrivi quanti kg sono arrivati', { err: true }); return; } qta = pezziDaKg(p, kg); ordine = kg; }
      else if (!isSfuso(p)) { qta = parseInt(qt, 10); ordine = kgPezzo(p) ? r3(qta * kgPezzo(p)) : qta; if (!(qta >= 1) || String(qta) !== qt.replace(/^0+(?=\d)/, '')) { toast(dove + 'scrivi quanti pezzi (un numero intero)', { err: true }); return; } }
      else if (u === 'sacchi') { const n = parseInt(qt, 10); if (!(n >= 1)) { toast(dove + `scrivi quant${inLitri(p) ? 'e ' + nomeSacco(p, 2) : 'i sacchi'}`, { err: true }); return; } sacchi = n; ordine = n; qta = r3(n * p.pesoSacco); }
      else { qta = r3(parseNum(qt) || 0); if (!(qta > 0)) { toast(dove + `scrivi quanti ${nomeBase(p)}`, { err: true }); return; } ordine = p.pesoSacco ? r3(qta / p.pesoSacco) : qta; }
      let scad = null;
      if (!senza) { const r = st.length === 4 || st.length === 6 || st.length === 8 ? parseScadenza(st) : null; if (!r) { toast(dove + 'scrivi la scadenza, per esempio 280527 (o spunta «Senza scadenza»)', { err: true }); return; } scad = r.iso; }
      dati.push({ qta, sacchi, kg, ordine, scad });
    }
    if (!dati.length) { toast('Scrivi quanti e la scadenza', { err: true }); return; }
    const passate = dati.filter(x => x.scad && daysUntil(x.scad) < 0);
    if (passate.length && !(await confirmBox(`${passate.length === 1 ? 'La data ' + fmtDate(passate[0].scad) + ' è' : 'Alcune date sono'} già passat${passate.length === 1 ? 'a' : 'e'}. Salvo lo stesso?`, { ok: 'Salva' }))) return;
    const ids = [];
    for (const x of dati) ids.push((await aggiungiConfezione(p, { modo, ...x })).id);
    const testo = dati.map(x => (x.sacchi ? fmtSacchi(x.sacchi, p) : x.kg ? `${fmtNum(x.kg)} kg = ${fq(p, x.qta)}` : fq(p, x.qta)) + (x.scad ? ' · scade ' + fmtDate(x.scad) : '')).join(' + ');
    toast(`${modo === 'arrivo' ? 'Arrivati' : 'Contati'}: ${testo}`, { ms: 6000, action: { label: 'Annulla', run: async () => { for (const id of ids) await annullaLotto(id); } } });
    render();
  };
}
routes.prodotto = id => {
  const p = prodotto(id);
  if (!p) return { title: 'Prodotto', html: '<div class="empty">Prodotto non trovato.</div>', back: '#catalogo', tab: 'catalogo' };
  const forn = [...S.fornitori.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
  const calc = prezzoCalcolato(p);
  const html = `<div><h2 style="margin:0" id="pTitolo">${esc(p.nome)}</h2><div class="faint" id="pSotto">${esc(nomeForn(p.fornitoreId))}${p.formato ? ' · ' + esc(p.formato) : ''}</div></div>
    ${soloUscite(p) ? `<div class="notice green" id="pSoloUscite"><span><b>Solo uscite</b>: per ${esc(perSoloUscite(p))} non si registrano arrivi e inventario. Al banco si scansionano le vendite con le quantità. <a href="#impostazioni/solouscite">Cambia in Impostazioni</a></span></div>`
      : `<div class="section-title"><h2>In negozio</h2><span class="count" id="pGiac">${fq(p, giacenza(p.id))}</span></div>
    <div class="stack" id="pLotti">${lottiScheda(p)}</div>
    ${cardCarica(p)}`}
    <div class="btn-grid" style="grid-template-columns:1fr 1fr"><button class="btn" type="button" data-act="sr-ordina" data-id="${esc(p.id)}">Aggiungi all'ordine</button><button class="btn" type="button" data-act="sr-cucina" data-id="${esc(p.id)}">Per la cucina</button></div>
    ${cardFotoVetrina(p)}
    <div class="section-title"><h2>Dati del prodotto</h2></div>
    <div class="faint small salva-stato">Ogni modifica si salva da sola.</div>
    <div class="stack" data-auto>
    <div class="card">
      <label class="field">Nome<textarea id="pNome" rows="2" style="min-height:0" autocapitalize="characters" data-maiusc>${esc(p.nome)}</textarea></label>
      <label class="field">Fornitore<select id="pForn"><option value="">— nessuno —</option>${forn.map(f => `<option value="${esc(f.id)}" ${p.fornitoreId === f.id ? 'selected' : ''}>${esc(f.nome)}</option>`).join('')}</select></label>
      ${(() => { const prop = p.catAuto || !catDi(p) ? proposteCategoria(p.nome, p.fornitoreId) : [];
        return `<div class="field">Categoria${p.catAuto && catDi(p) ? ' <span class="hint" id="pCatAuto">messa dall\'app: controlla</span>' : ''}${campoCategoria('pCat', p.categoria)}
          ${prop.length ? `<div class="chips" id="pCatProp"><span class="faint small">Proposte:</span>${chipsCategoria(prop, catDi(p), 'data-p-cat')}${p.catAuto && catDi(p) ? '<button type="button" class="chip ok" id="pCatOk">✓ Va bene così</button>' : ''}</div>` : ''}</div>`; })()}
      <label class="field">Formato<input type="text" id="pFormato" value="${esc(p.formato)}" autocapitalize="characters" data-maiusc></label>
      <label class="field">Tipo di scadenza<select id="pTipo"><option value="preferibilmente" ${p.tipoScadenza !== 'entro' ? 'selected' : ''}>Preferibilmente entro (secchi, conserve)</option><option value="entro" ${p.tipoScadenza === 'entro' ? 'selected' : ''}>Da consumarsi entro (freschi)</option></select></label>
      <div class="field" style="font-weight:600">Codici a barre
        <div class="row wrap" id="pCodici">${codiciHtml(p)}</div></div>
      <div class="stack" id="pEtiBox">${boxEtichetta(p)}</div>
    </div>
    <div class="card"><h3>Sfuso</h3>
      <label class="check"><input type="checkbox" id="pSfuso" ${p.sfuso ? 'checked' : ''}> Sfuso (a peso, alla spina o a pezzo)</label>
      <div class="stack" id="pSfusoBox" ${p.sfuso ? '' : 'hidden'}>
        ${campoUnita('pUnita', unitaScelta(p))}
        <label class="field" data-sacco-campo ${sfusoPezzi(p) ? 'hidden' : ''}><span data-sacco-lab>${testoSacco(unitaDi(p))}</span> <span class="hint" data-sacco-hint>${hintSacco(unitaDi(p))}</span><input type="text" inputmode="decimal" id="pSacco" value="${p.pesoSacco ? fmtNum(p.pesoSacco) : ''}"></label>
        <div class="faint small" id="pSfInfo">${infoSfuso(unitaScelta(p))}</div>
      </div></div>
    <div class="card" ${soloUscite(p) ? 'hidden' : ''}><h3>Riordino</h3>
      <label class="field"><span>Va da solo in «Da ordinare» quando ne restano</span>
        <span class="row" style="gap:10px"><input type="text" inputmode="decimal" id="pScorta" value="${p.scortaMin != null ? fmtNum(p.scortaMin) : ''}" placeholder="${esc(segnapostoScorta(p))}" style="flex:1"><span class="faint" data-scorta-u>${unitaScorta(p)}</span></span></label>
      <div class="faint small" data-scorta-hint>${aiutoScorta(p)}</div></div>
    <div class="card"><h3>Prezzi</h3>
      <div class="stack" id="pKgBox" ${isSfuso(p) ? 'hidden' : ''}>
        <label class="field">Il fornitore lo vende<select id="pAcqKg"><option value="">a pezzi</option><option value="1" ${p.acquistoKg ? 'selected' : ''}>a kg (qui si vende a pezzi)</option></select></label>
        <div class="stack" id="pPesoBox" ${p.acquistoKg ? '' : 'hidden'}>
          <label class="field"><span>Peso medio di un pezzo <span class="hint">grammi</span></span><input type="text" inputmode="decimal" id="pPesoPz" value="${p.pesoPezzo ? fmtNum(p.pesoPezzo) : ''}" placeholder="es. 25"></label>
          <div class="faint small" id="pKgInfo">${infoKg(p, p.prezzoAcquisto)}</div></div></div>
      <div class="btn-grid" style="grid-template-columns:1fr 1fr">
        <label class="field"><span>Acquisto €<span class="u-acq">${aKg(p) ? ' al kg' : alBase(p)}</span></span><input type="text" inputmode="decimal" id="pAcq" value="${p.prezzoAcquisto != null ? fmtNum(p.prezzoAcquisto) : ''}"></label>
        ${(() => { const fi = ivaFornitore(p.fornitoreId), v = haIva(p) ? p.iva : fi ? fi.iva : null;   // senza IVA: già quella del fornitore (dalla 1.25.0)
          return `<label class="field"><span class="row iva-lab"><span class="spacer">IVA</span>${chipIva(v, fi)}</span><select id="pIva"><option value="">—</option>${opzioniIva(v)}</select></label>`; })()}
        <label class="field">Ricarico<select id="pRic"><option value="50" ${p.ricarico !== 40 ? 'selected' : ''}>50%</option><option value="40" ${p.ricarico === 40 ? 'selected' : ''}>40% (eccezione)</option></select></label>
        <label class="field"><span>Prezzo a mano €<span class="u-kg">${alKg(p)}</span></span><input type="text" inputmode="decimal" id="pMan" value="${p.prezzoManuale != null ? fmtNum(Math.round(p.prezzoManuale * (isSfuso(p) ? UNITA[unitaDi(p)].f : 1) * 1000) / 1000) : ''}" placeholder="vuoto = calcolato"></label></div>
      <button type="button" class="btn small block" id="pDividi" hidden></button>
      <dl class="kv"><dt>Prezzo calcolato</dt><dd id="pCalc">${fmtEuro(perUnita(p, calc))}<span class="u-kg">${alKg(p)}</span></dd></dl>
      <div class="prezzo-vale" id="pVale">${valeHtml(p, calc, p.prezzoManuale)}</div>
      <div class="faint small">Calcolato: acquisto + ricarico + IVA, arrotondato ai 10 centesimi superiori. Se scrivi un prezzo a mano, vale quello.</div></div>
    <div class="card"><label class="field">Note<textarea id="pNote" style="min-height:80px">${esc(p.note)}</textarea></label>
      ${p.origine ? `<div class="faint small">Origine: ${esc(p.origine)}</div>` : ''}</div>
    </div>
    <div class="salva-riga"><span class="salva-stato" aria-live="polite">Ogni modifica si salva da sola.</span></div>
    <button class="btn danger block" type="button" data-act="p-elimina" data-id="${esc(p.id)}">Elimina prodotto</button>`;
  return {
    title: 'Scheda prodotto', html, back: p.fornitoreId && fornitore(p.fornitoreId) ? '#catalogo/' + encodeURIComponent(p.fornitoreId) : '#catalogo', tab: 'catalogo', nome: p.nome,
    mount: b => {
      montaFotoVetrina(b, p);
      // com'era il prodotto quando si è aperta la scheda (resta uguale anche se la pagina si ridisegna)
      if (!PSTATO || PSTATO.id !== p.id || current.fresh) PSTATO = { id: p.id, eraSfuso: isSfuso(p), chiesto: false };
      const stato = PSTATO;
      autoSalva(b, () => leggiScheda(p.id, b, stato));
      montaCarica(b, p.id);
      const cp = b.querySelector('#pCatProp');
      if (cp) cp.addEventListener('click', async e => {   // proposta toccata: è la categoria scelta (e non più «messa dall'app»)
        const t = e.target.closest('[data-p-cat], #pCatOk'); if (!t) return;
        const c = t.id === 'pCatOk' ? catDi(prodotto(p.id)) : t.dataset.pCat, sel = b.querySelector('#pCatSel');
        if (c === catDi(prodotto(p.id))) await save('prodotti', { ...prodotto(p.id), catAuto: null });
        else { mettiCat(sel, c); b.querySelector('#pCat').hidden = true; sel.dispatchEvent(new Event('change', { bubbles: true })); }
        cp.remove(); const h = b.querySelector('#pCatAuto'); if (h) h.remove();
        toast('Categoria: ' + c);
      });
      // la scheda com'è nel modulo, anche prima di salvare
      const forma = () => ({ sfuso: b.querySelector('#pSfuso').checked, unita: b.querySelector('#pUnita').value, acquistoKg: b.querySelector('#pAcqKg').value === '1', pesoPezzo: parseNum(b.querySelector('#pPesoPz').value) });
      const upd = () => {
        const fp = forma(), tmp = { prezzoAcquisto: parseNum(b.querySelector('#pAcq').value), iva: parseNum(b.querySelector('#pIva').value), ricarico: +b.querySelector('#pRic').value, sfuso: fp.sfuso, unita: fp.unita, acquistoKg: fp.acquistoKg, pesoPezzo: fp.pesoPezzo };
        b.querySelector('#pKgBox').hidden = isSfuso(fp); b.querySelector('#pPesoBox').hidden = !fp.acquistoKg;
        b.querySelector('.u-acq').textContent = aKg(fp) ? ' al kg' : alBase(fp);
        b.querySelector('#pKgInfo').textContent = infoKg(fp, tmp.prezzoAcquisto);
        const cc = prezzoCalcolato(tmp), mt = b.querySelector('#pMan').value.trim(), mv = mt ? parseNum(mt) : null;
        b.querySelector('#pCalc').innerHTML = fmtEuro(perUnita(forma(), cc)) + `<span class="u-kg">${alKg(forma())}</span>`;
        b.querySelector('#pVale').innerHTML = valeHtml(forma(), cc, mv != null ? mv / (isSfuso(forma()) ? UNITA[unitaDi(forma())].f : 1) : null);
      };
      const unitaTesti = () => {
        const fp = forma();
        $$('.u-kg', b).forEach(x => { x.textContent = alKg(fp); });
        $$('.u-base', b).forEach(x => { x.textContent = alBase(fp); });
        aggiornaTestiSacco(b, fp.unita); b.querySelector('#pSfInfo').textContent = infoSfuso(fp.unita);
        b.querySelector('[data-scorta-u]').textContent = unitaScorta(fp);
        b.querySelector('[data-scorta-hint]').textContent = aiutoScorta(fp);
        b.querySelector('#pScorta').placeholder = segnapostoScorta(fp);
        upd();
      };
      ['#pAcq', '#pIva', '#pRic', '#pMan', '#pPesoPz'].forEach(s => b.querySelector(s).addEventListener('input', upd));
      /* prezzo d'acquisto della dama (o del sacco) intera: si chiede se dividerlo per i litri (o i kg) scritti dal negozio.
         Si chiede uscendo dal campo dopo averci scritto (anche se il numero è lo stesso), o col pulsante sotto per i prezzi già scritti. */
      /* la dama (o il sacco) può essere ogni volta di misura diversa: si chiede quanti litri (o kg) contiene e si divide (dalla 1.27.4) */
      const dama = () => {
        const fp = forma(), sac = parseNum(b.querySelector('#pSacco').value), v = parseNum(b.querySelector('#pAcq').value);
        if (!isSfuso(fp) || !(v > 0)) return null;
        const pp = { ...fp, nome: b.querySelector('#pNome').value, categoria: p.categoria }, cont = nomeSacco(pp), lit = inLitri(fp);
        return { fp, sac: sac > 0 ? sac : null, v, lit, base: lit ? 'litro' : 'kg', cont, chiedi: lit || sac > 1 };   // da solo: per i liquidi sempre, per i sacchi se c'è il peso
      };
      const tastoDama = () => { const d = dama(), t = b.querySelector('#pDividi'); t.hidden = !d; if (d) t.textContent = d.lit ? 'Dividi per i litri' : 'Dividi per i kg'; };
      const chiediDama = async (daSolo) => {
        const d = dama(); if (!d || stato.attesaDama || (daSolo === true && !d.chiedi)) return;
        stato.attesaDama = true;   // finché non risponde, il salvataggio automatico aspetta
        const n = await dividiModal(d);
        stato.attesaDama = false;
        if (!(current.name === 'prodotto' && current.arg === p.id && b.querySelector('#pNome'))) return;
        const acq = b.querySelector('#pAcq');
        if (n > 0) { acq.value = fmtNum(Math.round(d.v / n * 10000) / 10000); upd(); }
        acq.dispatchEvent(new Event('input', { bubbles: true })); scritto = false;
        if (paginaSalva) paginaSalva();
        tastoDama();
      };
      let scritto = false;
      b.querySelector('#pAcq').addEventListener('input', () => { scritto = true; tastoDama(); });
      const dopoScritto = () => { if (scritto) { scritto = false; chiediDama(true); } };
      b.querySelector('#pAcq').addEventListener('change', dopoScritto);   // prima del salvataggio automatico (che ascolta più in alto)
      b.querySelector('#pAcq').addEventListener('blur', dopoScritto);     // anche se il numero riscritto è lo stesso
      b.querySelector('#pDividi').addEventListener('click', () => chiediDama(false));
      ['#pSacco', '#pSfuso', '#pUnita'].forEach(x => { b.querySelector(x).addEventListener('input', tastoDama); b.querySelector(x).addEventListener('change', tastoDama); });
      tastoDama();
      b.querySelector('#pAcqKg').addEventListener('change', upd);
      const coloraIva = () => { const c = b.querySelector('[data-iva-f]'); if (c) c.outerHTML = chipIva(b.querySelector('#pIva').value, ivaFornitore(b.querySelector('#pForn').value)); };
      let fornPrima = b.querySelector('#pForn').value;
      b.querySelector('#pIva').addEventListener('change', coloraIva);
      b.querySelector('#pForn').addEventListener('change', () => {   // (prima del salvataggio automatico, che ascolta più in alto)
        const sel = b.querySelector('#pIva'), vec = ivaFornitore(fornPrima), nuo = ivaFornitore(b.querySelector('#pForn').value);
        if (nuo && (!sel.value || (vec && +sel.value === vec.iva))) { if (![...sel.options].some(o => +o.value === nuo.iva && o.value)) sel.insertAdjacentHTML('beforeend', `<option value="${nuo.iva}">${fmtNum(nuo.iva)}%</option>`); sel.value = String(nuo.iva); upd(); }
        fornPrima = b.querySelector('#pForn').value; coloraIva();
      });
      b.querySelector('#pSfuso').addEventListener('change', e => {
        b.querySelector('#pSfusoBox').hidden = !e.target.checked;
        unitaTesti();
        if (e.target.checked) setTimeout(() => b.querySelector('#pSacco').focus(), 50);
      });
      // da kg a etto e ritorno: il prezzo a mano già scritto si converte
      let unitaPrima = b.querySelector('#pUnita').value;
      b.querySelector('#pUnita').addEventListener('change', e => {
        const m = b.querySelector('#pMan'), v = parseNum(m.value);
        if (v != null && m.value.trim() && UNITA[e.target.value] && UNITA[unitaPrima]) m.value = fmtNum(Math.round(v * UNITA[e.target.value].f / UNITA[unitaPrima].f * 100) / 100);
        unitaPrima = e.target.value; unitaTesti();
      });
    },
    onScan: async code => {
      const prima = byCode(code);
      if (prima && prima.id === p.id) { toast('Questo codice è già collegato'); return; }
      if (prima && !(await confirmBox(`Il codice è collegato a "${prima.nome}". Lo sposto su questo prodotto?`, { ok: 'Sposta' }))) return;
      if (prima) await save('prodotti', { ...prima, codici: prima.codici.filter(c => c !== code) });
      const cur = prodotto(p.id);
      await save('prodotti', { ...cur, codici: [...new Set([...(cur.codici || []), code])] });
      toast('Codice collegato'); aggiornaCodici();
    }
  };
};
let FSEL = null;   // fornitori scelti per eliminarli (null = scelta spenta)
/* FORNITORI (dalla 1.45.0 nello stile delle Impostazioni): l'icona dice come si ordina; i listini in Excel stanno qui */
const ICO_MAIL = '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M4 7l8 6 8-6"/>';
const ICO_SITO = '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.5 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.5-3.5-8.5s1-5.9 3.5-8.5z"/>';
const ICO_FOGLIO = '<rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M4 9.5h16M4 15h16M10 9.5v11"/>';
const icoMetodo = m => ({ whatsapp: ['verde', ICO_MSG], email: ['blu', ICO_MAIL], telefono: ['viola', ICO_TEL], sito: ['blu', ICO_SITO], interno: ['aran', ICO_CASA] }[m] || ['grigio', ICO_FOGLIO]);
routes.fornitori = () => {
  const counts = new Map(); for (const p of S.prodotti.values()) counts.set(p.fornitoreId, (counts.get(p.fornitoreId) || 0) + 1);
  const all = [...S.fornitori.values()];
  const dn = all.filter(f => f.daNominare).sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
  const ok = all.filter(f => !f.daNominare).sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
  if (current.fresh) FSEL = null;
  if (FSEL) for (const id of [...FSEL]) if (!S.fornitori.has(id)) FSEL.delete(id);
  const nP = f => { const n = counts.get(f.id) || 0; return n === 1 ? '1 prodotto' : n + ' prodotti'; };
  const corpo = f => { const [col, ico] = f.daNominare ? ['aran', ICO_AVVISO] : icoMetodo(f.metodo || '');
    return `<span class="imp-ico ${col}">${svgB(ico, 20)}</span><span class="imp-tx"><span class="imp-tt">${esc(f.nome)}</span><span class="imp-st">${nP(f)} · ${f.daNominare ? 'nei listini mancava il nome' : METODI[f.metodo || '']}</span></span>${f.daNominare ? '<span class="ct-b warn">da nominare</span>' : ''}`; };
  const row = f => FSEL ? `<label class="imp-riga ct-fsel"><input type="checkbox" data-sel="${esc(f.id)}" ${FSEL.has(f.id) ? 'checked' : ''}>${corpo(f)}</label>`
    : `<a class="imp-riga" href="#fornitore/${encodeURIComponent(f.id)}">${corpo(f)}${FRECCIA}</a>`;
  const testa = FSEL
    ? `<div class="ct-sez"><b class="ct-sel-n" id="selN">${testoSel(FSEL.size, 'fornitore', 'fornitori')}</b><button class="ct-pill" type="button" data-act="for-sel-tutti">Tutti</button><button class="ct-pill" type="button" data-act="for-sel-nessuno">Nessuno</button></div>`
    : `<div class="ct-sez"><span>Fornitori · ${ok.length}</span>${all.length ? '<button class="ct-pill" type="button" data-act="for-sel">Seleziona</button>' : ''}<button class="ct-pill scuro" type="button" data-act="nuovo-fornitore">${svgB(ICO_PIU, 18)}Nuovo</button></div>`;
  const html = `${segCat('f')}
    ${dn.length ? `<div class="ct-sez"><span>Da nominare · ${dn.length}</span></div><div class="imp-grp">${dn.map(row).join('')}</div>` : ''}
    ${testa}
    ${ok.length ? `<div class="imp-grp">${ok.map(row).join('')}</div>` : '<div class="empty">Nessun fornitore.</div>'}
    ${!FSEL && S.prodotti.size ? `<div class="ct-sez"><span>Listini</span></div><div class="imp-grp"><div class="imp-riga"><span class="imp-ico grigio">${svgB(ICO_FOGLIO, 20)}</span><span class="imp-tx"><span class="imp-tt">Listini in Excel</span><span class="imp-st">Un foglio per fornitore</span></span><button class="imp-pill" type="button" data-act="listini-excel">Scarica</button></div></div>` : ''}
    ${FSEL ? barraSel(FSEL.size, 'fornitore', 'fornitori', 'for-elimina', 'for-sel-fine') : ''}`;
  return {
    title: 'Fornitori', html, back: '#catalogo', tab: 'catalogo',
    mount: b => b.addEventListener('change', e => {
      const c = e.target.closest('[data-sel]'); if (!c || !FSEL) return;
      if (c.checked) FSEL.add(c.dataset.sel); else FSEL.delete(c.dataset.sel);
      aggiornaSel(b, FSEL, 'fornitore', 'fornitori');
    })
  };
};
function cardEtiFornitore(f) {
  const ps = etichetteDi(f.id), sf = ps.filter(p => p.sfuso).length, pz = ps.length - sf;
  return `<div class="card"><h3>Etichette</h3>
    ${ps.length ? `<div class="faint small">${[sf ? `${sf} contenitor${sf === 1 ? 'e' : 'i'} dello sfuso` : '', pz ? `${pz} prodott${pz === 1 ? 'o' : 'i'} senza codice del produttore` : ''].filter(Boolean).join(' · ')}</div>
      ${ps.some(p => inCodaEti(p.id)) ? `<div class="faint small">${ps.filter(p => inCodaEti(p.id)).length} già nei <a href="#etichette/coda">fogli da stampare</a></div>` : ''}
      <a class="btn primary block" href="#etichette/${encodeURIComponent(f.id)}~f">Prepara le etichette di ${esc(f.nome)}</a>`
      : '<div class="faint small">Nessuna etichetta da stampare: servono per lo sfuso e per i prodotti senza codice a barre.</div>'}</div>`;
}
function cardIvaFornitore(f) {
  const fi = ivaFornitore(f.id), suoi = [...S.prodotti.values()].filter(p => p.fornitoreId === f.id).sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
  if (!suoi.length) return '';
  if (!fi) return `<div class="card"><h3>IVA</h3><div class="faint small">Nessun suo prodotto ha ancora l'IVA: scrivila nella scheda dei prodotti.</div></div>`;
  const diverse = suoi.filter(p => haIva(p) && +p.iva !== fi.iva), senza = suoi.filter(p => !haIva(p));
  const riga = (p, dx) => `<a class="item" href="#prodotto/${encodeURIComponent(p.id)}"><div class="main"><div class="name">${esc(p.nome)}</div></div>${dx}<span class="chev">›</span></a>`;
  const max = 30, lista = (ps, dx) => `<div class="list">${ps.slice(0, max).map(p => riga(p, dx(p))).join('')}</div>${ps.length > max ? `<div class="faint small">e altri ${ps.length - max}</div>` : ''}`;
  return `<div class="card"><h3>IVA</h3>
    <div class="row"><span class="spacer">IVA dei suoi prodotti</span><span class="iva-f uguale"><b>${fmtNum(fi.iva)}%</b></span></div>
    <div class="faint small">È quella della maggior parte dei suoi prodotti (${fi.quanti} su ${fi.su} con l'IVA scritta). Nella scheda di ogni prodotto il numero del fornitore è <span class="iva-f uguale"><b>verde</b></span> se l'IVA è la stessa, <span class="iva-f diversa"><b>rosso</b></span> se è diversa o manca. I prodotti nuovi di questo fornitore partono con il ${fmtNum(fi.iva)}%.</div>
    ${diverse.length ? `<div class="section-title"><h2>Con IVA diversa</h2><span class="count">${diverse.length}</span></div><div class="faint small">Se sono eccezioni vere va bene così; se no, correggi l'IVA nella scheda.</div>${lista(diverse, p => `<span class="tag red">${fmtNum(+p.iva)}%</span>`)}` : '<div class="faint small">Nessun prodotto con un\'IVA diversa.</div>'}
    ${senza.length ? `<div class="section-title"><h2>Senza IVA</h2><span class="count">${senza.length}</span></div><div class="faint small">Senza IVA il prezzo di vendita non si calcola.</div>${lista(senza, () => '<span class="tag warn">manca</span>')}` : ''}</div>`;
}
routes.fornitore = id => {
  const f = fornitore(id);
  if (!f) return { title: 'Fornitore', html: '<div class="empty">Fornitore non trovato.</div>', back: '#fornitori', tab: 'catalogo' };
  const n = [...S.prodotti.values()].filter(p => p.fornitoreId === f.id).length;
  const html = `<div class="card" data-auto>
      <label class="field">Nome<input type="text" id="fNome" value="${esc(f.nome)}"></label>
      <label class="field">Partita IVA <span class="hint">serve a riconoscere le sue fatture</span><input type="text" id="fPiva" value="${esc(f.piva || '')}" autocomplete="off" placeholder="es. IT01234567890"></label>
      <label class="field">Come si ordina<select id="fMet">${Object.entries(METODI).map(([k, v]) => `<option value="${k}" ${(f.metodo || '') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="field">Telefono / WhatsApp<input type="tel" id="fTel" value="${esc(f.telefono)}" placeholder="es. 333 1234567"></label>
      <label class="field">Email<input type="email" id="fMail" value="${esc(f.email)}"></label>
      <label class="field">Sito per gli ordini<input type="url" id="fSito" value="${esc(f.sito)}" placeholder="es. www.fornitore.it"></label>
      <label class="field">Note <span class="hint">giorni di consegna, ordine minimo, trasporto</span><textarea id="fNote" style="min-height:80px">${esc(f.note)}</textarea></label>
      <div class="faint small salva-stato" aria-live="polite">Ogni modifica si salva da sola.</div></div>
    <div class="card tight"><label class="check"><input type="checkbox" data-act="forn-solo-uscite" data-f="${esc(f.id)}" ${regolaSU().forn.has(f.id) ? 'checked' : ''}> <span><b>Solo uscite</b> <span class="faint small">(es. nostra produzione)</span><br><span class="faint small">I suoi prodotti non si mettono in Arrivi né in Inventario: al banco si scansionano e si scrive la quantità.</span></span></label></div>
    ${cardEtiFornitore(f)}
    ${cardIvaFornitore(f)}
    <a class="btn block" href="#catalogo/${encodeURIComponent(f.id)}">Vedi i ${n} prodotti</a>
    ${n ? `<button class="btn block" type="button" data-act="listino-excel" data-id="${esc(f.id)}">Scarica il listino in Excel</button>` : ''}
    <button class="btn danger block" type="button" data-act="f-elimina" data-id="${esc(f.id)}">Elimina fornitore</button>`;
  return { title: 'Fornitore', html, back: '#fornitori', tab: 'catalogo', nome: f.nome, mount: b => autoSalva(b, () => leggiFornitore(f.id, b)) };
};

/* =========================================================
   CODICI A BARRE ED ETICHETTE DEI CONTENITORI SFUSI
   - EAN-13 / EAN-8 / UPC-A: come quelli dei sacchi; Code 128 per gli altri
   - codici creati dall'app: EAN-13 che inizia con 29 (uso interno del negozio)
   ========================================================= */
const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const EAN_R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const EAN_PAR = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
const C128 = ['212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112'];
function eanCheck(d) { let s = 0; for (let i = 0; i < d.length; i++) s += (+d[d.length - 1 - i]) * (i % 2 === 0 ? 3 : 1); return (10 - s % 10) % 10; }
function barreCodice(code) {
  code = String(code || '').trim();
  if (/^\d{12}$/.test(code)) code = '0' + code;   // UPC-A
  if (/^\d{13}$/.test(code)) {
    const par = EAN_PAR[+code[0]]; let b = '101';
    for (let i = 1; i <= 6; i++) b += (par[i - 1] === 'L' ? EAN_L : EAN_G)[+code[i]];
    b += '01010';
    for (let i = 7; i <= 12; i++) b += EAN_R[+code[i]];
    return b + '101';
  }
  if (/^\d{8}$/.test(code)) {
    let b = '101';
    for (let i = 0; i < 4; i++) b += EAN_L[+code[i]];
    b += '01010';
    for (let i = 4; i < 8; i++) b += EAN_R[+code[i]];
    return b + '101';
  }
  const vals = [104];
  for (const ch of code) { const c = ch.charCodeAt(0); if (c < 32 || c > 126) return null; vals.push(c - 32); }
  let sum = 104; for (let i = 1; i < vals.length; i++) sum += vals[i] * i;
  vals.push(sum % 103, 106);
  let b = '';
  for (const v of vals) { const w = C128[v]; for (let j = 0; j < w.length; j++) b += (j % 2 === 0 ? '1' : '0').repeat(+w[j]); }
  return b;
}
function barcodeSVG(code) {
  const bits = barreCodice(code); if (!bits) return '';
  const q = 10, w = bits.length + 2 * q;
  let r = '', i = 0;
  while (i < bits.length) {
    if (bits[i] === '1') { let j = i; while (j < bits.length && bits[j] === '1') j++; r += `<rect x="${i + q}" y="0" width="${j - i}" height="50"/>`; i = j; } else i++;
  }
  return `<svg class="barre" viewBox="0 0 ${w} 50" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg" aria-label="Codice ${esc(code)}" role="img"><rect width="${w}" height="50" fill="#fff"/><g fill="#000">${r}</g></svg>`;
}
/* con più dispositivi, ognuno ha il suo numero (10-99) dentro il codice: due dispositivi non creano mai lo stesso codice */
function formaCodice(n) {
  const slot = S.meta.syncSlot;
  const d = slot ? '29' + String(slot).padStart(2, '0') + String(n).padStart(8, '0') : '29' + String(n).padStart(10, '0');
  return d + eanCheck(d);
}
async function codiceInterno() {
  let n = S.meta.ultimoCodiceInterno || 0, code;
  do { n++; code = formaCodice(n); } while (codeIndex.has(code));
  await setMeta('ultimoCodiceInterno', n);
  return code;
}
/* codice da stampare: quello del sacco se c'è (meglio un EAN), altrimenti nessuno */
const codiceEtichetta = p => { const cs = p.codici || []; return cs.find(c => /^\d{13}$/.test(c)) || cs.find(c => /^\d{8}$|^\d{12}$/.test(c)) || cs[0] || null; };

/* si ricordano solo quelle tolte: un prodotto appena diventato sfuso (o con il codice appena creato) è già spuntato */
/* etichette per fornitore (dalla 1.25.0): prima si sceglie il fornitore, poi le sue etichette.
   ETI.forn: id del fornitore, '-' = senza fornitore, 'tutti' = tutti insieme, null = da scegliere */
let ETI = { tolte: new Set(), copie: new Map(), forn: null, scelti: new Set() };   // scelti: fornitori spuntati per stamparli insieme (dalla 1.28.0)
const tutteEtichette = () => [...S.prodotti.values()].filter(p => p.sfuso || codiceNegozio(p)).sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
const fornEti = p => p.fornitoreId && fornitore(p.fornitoreId) ? p.fornitoreId : '-';
const etichetteDi = fid => { const ids = String(fid).split(','); return tutteEtichette().filter(p => fid === 'tutti' || ids.includes(fornEti(p))); };
const nomeFornEti = fid => fid === '-' ? 'Senza fornitore' : nomeForn(fid);
const prodottiEtichette = () => ETI.forn ? etichetteDi(ETI.forn) : tutteEtichette();
const etiScelte = () => prodottiEtichette().filter(p => !ETI.tolte.has(p.id));
const copieDi = id => ETI.copie.get(id) || 1;
const totEtichette = () => etiScelte().reduce((t, p) => t + copieDi(p.id), 0);
const testoScelte = n => n === 1 ? '1 etichetta' : `${n} etichette`;
const rigaEti = (p, conForn) => `<div class="item eti-riga${ETI.tolte.has(p.id) ? ' tolta' : ''}"><label class="eti-sel"><input type="checkbox" data-eti="${esc(p.id)}" ${ETI.tolte.has(p.id) ? '' : 'checked'}><div class="eti-anteprima">${htmlEtichetta(p, true)}</div>${conForn || inCodaEti(p.id) ? `<div class="faint small eti-di">${[conForn ? esc(nomeFornEti(fornEti(p))) : '', inCodaEti(p.id) ? `<span class="tag ok">nei fogli ×${inCodaEti(p.id)}</span>` : ''].filter(Boolean).join('<br>')}</div>` : ''}</label>
  <div class="eti-copie" role="group" aria-label="Quante etichette di ${esc(p.nome)}"><button type="button" data-act="eti-copie" data-id="${esc(p.id)}" data-d="1" aria-label="Una in più">+</button><b>×${copieDi(p.id)}</b><button type="button" data-act="eti-copie" data-id="${esc(p.id)}" data-d="-1" aria-label="Una in meno" ${copieDi(p.id) <= 1 ? 'disabled' : ''}>−</button></div></div>`;
function cardCoda() {
  const n = nCoda(), c = etiCoda();
  return `<a class="card tight eti-coda-card" href="#etichette/coda" style="text-decoration:none"><div class="row"><div class="spacer"><b>Fogli da stampare</b><div class="faint small">${n ? `${testoFogli(n)}: tocca per vederle e stamparle tutte insieme` : 'Vuoti: prepara le etichette di un fornitore e mettile qui'}${c.stampate ? ' · <b>stampa da confermare</b>' : ''}</div></div>${n ? `<span class="count">${n}</span>` : ''}<span class="chev">›</span></div></a>`;
}
function sceltaFornitoreEti() {
  const per = new Map();
  for (const p of tutteEtichette()) { const k = fornEti(p); per.set(k, (per.get(k) || 0) + 1); }
  const voci = [...per.entries()].map(([fid, n]) => ({ fid, n, nome: fid === '-' ? 'Senza fornitore' : nomeForn(fid) }))
    .sort((a, b) => (a.fid === '-') - (b.fid === '-') || a.nome.localeCompare(b.nome, 'it'));
  const nuovo = '<button class="btn block" type="button" data-act="eti-nuovo">+ Crea il codice per un prodotto che non ce l\'ha</button>';
  if (!voci.length) return `<div class="empty">Ancora nessuna etichetta.<br>Servono per lo sfuso (contenitori) e per i prodotti che non hanno il codice a barre: l'app crea il codice e stampa le etichette.</div>${nuovo}<a class="btn block" href="#catalogo">Vai al Catalogo</a>`;
  for (const f of [...ETI.scelti]) if (!per.has(f)) ETI.scelti.delete(f);
  return `<div class="notice"><span>Tocca un fornitore per le sue etichette, oppure <b>spunta più fornitori</b> per stamparli insieme sullo stesso foglio.</span></div>
    <div class="list" id="etiForn">${voci.map(v => `<div class="item eti-forn"><label class="eti-fsel" aria-label="Stampa insieme: ${esc(v.nome)}"><input type="checkbox" data-eti-f="${esc(v.fid)}" ${ETI.scelti.has(v.fid) ? 'checked' : ''}></label><a class="main" href="#etichette/${encodeURIComponent(v.fid)}"><div class="name">${esc(v.nome)}</div></a><span class="count">${v.n}</span><a class="chev" href="#etichette/${encodeURIComponent(v.fid)}" aria-hidden="true" tabindex="-1">›</a></div>`).join('')}</div>
    <button class="btn primary block" type="button" id="etiInsieme" data-act="eti-insieme" ${ETI.scelti.size ? '' : 'disabled'}>${testoInsieme(per)}</button>
    ${voci.length > 1 ? '<a class="btn block" href="#etichette/tutti">Tutti i fornitori insieme</a>' : ''}
    ${nuovo}`;
}
function testoInsieme(per) {
  if (!ETI.scelti.size) return 'Spunta i fornitori da stampare insieme';
  let n = 0; for (const f of ETI.scelti) n += per.get(f) || 0;
  return `Insieme: ${ETI.scelti.size} fornitor${ETI.scelti.size === 1 ? 'e' : 'i'} · ${n} etichett${n === 1 ? 'a' : 'e'}`;
}
routes.etichette = arg => {
  if (arg === 'coda') return { title: 'Fogli da stampare', html: paginaCoda(), back: '#etichette', tab: 'catalogo' };
  const [fa, da] = String(arg || '').split('~');   // «~f»: aperta dalla scheda del fornitore, «indietro» torna lì
  ETI.forn = fa || null;
  if (!ETI.forn) return { title: 'Etichette', html: cardCoda() + sceltaFornitoreEti(), back: '#catalogo', tab: 'catalogo', mount: b => {
    const l = b.querySelector('#etiForn'); if (!l) return;
    l.addEventListener('change', e => {
      const c = e.target.closest('[data-eti-f]'); if (!c) return;
      if (c.checked) ETI.scelti.add(c.dataset.etiF); else ETI.scelti.delete(c.dataset.etiF);
      const per = new Map(); for (const p of tutteEtichette()) { const k = fornEti(p); per.set(k, (per.get(k) || 0) + 1); }
      const bt = b.querySelector('#etiInsieme'); bt.textContent = testoInsieme(per); bt.disabled = !ETI.scelti.size;
    });
  } };
  const piu = ETI.forn.includes(',');
  const lista = prodottiEtichette(), sfusi = lista.filter(p => p.sfuso), pezzi = lista.filter(p => !p.sfuso);
  const chi = ETI.forn === 'tutti' ? 'Tutti i fornitori' : piu ? ETI.forn.split(',').map(nomeFornEti).join(' + ') : nomeFornEti(ETI.forn);
  const testa = `<div class="row"><b class="spacer">${esc(chi)}</b><a class="btn small" href="#etichette">Cambia fornitore</a></div>`;
  const n = totEtichette();
  const nuovo = '<button class="btn block" type="button" data-act="eti-nuovo">+ Crea il codice per un prodotto che non ce l\'ha</button>';
  for (const p of lista) if (!ETI.copie.has(p.id) && inCodaEti(p.id)) ETI.copie.set(p.id, inCodaEti(p.id));   // quelle già messe da parte partono dal loro numero
  const html = testa + (lista.length ? `<div class="notice"><span>Per fogli A4 di etichette adesive <b>70 × 37 mm</b> (24 per foglio). Togli la spunta a quelle che non ti servono, con + e − scegli quante, poi <b>mettile nei fogli da stampare</b>: restano salvate e le stampi tutte insieme.</span></div>
    <div class="row"><button class="btn small" type="button" data-act="eti-tutte">Tutte</button><button class="btn small" type="button" data-act="eti-nessuna">Nessuna</button><span class="spacer"></span><span class="faint" id="etiN">${testoScelte(n)}</span></div>
    <div class="stack" id="etiList">
    ${sfusi.length ? `<div class="section-title"><h2>Contenitori dello sfuso</h2><span class="count">${sfusi.length}</span></div><div class="list">${sfusi.map(p => rigaEti(p, piu || ETI.forn === 'tutti')).join('')}</div>` : ''}
    ${pezzi.length ? `<div class="section-title"><h2>Prodotti senza codice del produttore</h2><span class="count">${pezzi.length}</span></div><div class="faint small">Il codice l'ha creato l'app: un'etichetta su ogni pezzo, così al Banco si scansiona.</div><div class="list">${pezzi.map(p => rigaEti(p, piu || ETI.forn === 'tutti')).join('')}</div>` : ''}
    </div>
    ${nuovo}
    <button class="btn primary block" type="button" data-act="eti-in-coda" id="etiCoda"${n ? '' : ' disabled'}>Metti nei fogli da stampare: ${testoScelte(n)}</button>
    <button class="btn block" type="button" data-act="eti-stampa" id="etiStampa"${n ? '' : ' disabled'}>Stampa subito ${testoScelte(n)}</button>
    ${nCoda() ? `<a class="btn block" href="#etichette/coda">Fogli da stampare: ${testoScelte(nCoda())}</a>` : ''}`
    : `<div class="empty">Nessuna etichetta per questo fornitore.<br>Servono per lo sfuso (contenitori) e per i prodotti che non hanno il codice a barre.</div>${nuovo}`);
  return {
    title: 'Etichette', html, back: da === 'f' && fornitore(ETI.forn) ? '#fornitore/' + encodeURIComponent(ETI.forn) : '#etichette', tab: 'catalogo', nome: 'Etichette · ' + chi,
    mount: b => {
      const l = b.querySelector('#etiList'); if (!l) return;
      l.addEventListener('change', e => {
        const c = e.target.closest('[data-eti]'); if (!c) return;
        if (c.checked) ETI.tolte.delete(c.dataset.eti); else ETI.tolte.add(c.dataset.eti);
        c.closest('.eti-riga').classList.toggle('tolta', !c.checked);
        const n = totEtichette(), bt = b.querySelector('#etiStampa'), bc = b.querySelector('#etiCoda');
        b.querySelector('#etiN').textContent = testoScelte(n);
        bt.textContent = 'Stampa subito ' + testoScelte(n); bt.disabled = !n;
        bc.textContent = 'Metti nei fogli da stampare: ' + testoScelte(n); bc.disabled = !n;
      });
    }
  };
};
function htmlEtichetta(p, anteprima = false) {
  const c = codiceEtichetta(p), pr = prezzoVendita(p);
  const prezzo = pr == null ? (anteprima ? '<span class="eti-manca">prezzo da scrivere</span>' : '')
    : isSfuso(p) ? `${fmtEuro(perUnita(p, pr))} <small>${UNITA[unitaDi(p)].al}</small>` : sfusoPezzi(p) ? `${fmtEuro(pr)} <small>al pezzo</small>` : `${fmtEuro(pr)}${p.formato ? ` <small>· ${esc(p.formato)}</small>` : ''}`;
  const codice = c ? `${barcodeSVG(c)}<div class="eti-cod">${esc(c)}</div>` : (anteprima ? '<div class="eti-manca">il codice lo crea l\'app quando stampi</div>' : '');
  return `<div class="eti"><div class="eti-nome">${esc(p.nome)}</div><div class="eti-prezzo">${prezzo}</div>${codice}</div>`;
}
window.addEventListener('afterprint', () => { const st = document.getElementById('stampa'); if (st) st.remove(); });

/* finestra di stampa: anteprima e da quale etichetta del foglio partire.
   L'app ricorda dove si è fermata, così un foglio iniziato si rimette nella stampante e si continua. */
const ETI_FOGLIO = 24, MAX_COPIE = 240;   // al massimo 10 fogli alla volta
/* FOGLI DA STAMPARE (dalla 1.30.0): le etichette preparate (per fornitore, dalla scheda, da un arrivo) restano salvate,
   anche sull'altro telefono, finché non si stampano tutte insieme da «Fogli da stampare» (#etichette/coda).
   S.meta.etiCoda = { righe: [{ id, n }], stampate: { id: n } (l'ultima stampa, da confermare), quando } */
function etiCoda() {
  const c = S.meta.etiCoda || {};
  return { righe: Array.isArray(c.righe) ? c.righe.filter(r => r && S.prodotti.has(r.id) && r.n > 0) : [], stampate: c.stampate || null, quando: c.quando || null };
}
const nCoda = () => etiCoda().righe.reduce((t, r) => t + r.n, 0);
const inCodaEti = id => (etiCoda().righe.find(r => r.id === id) || {}).n || 0;
/* { id: quante }: si scrive quante ne servono (non si sommano: rifare un fornitore non le raddoppia); 0 = via */
async function mettiInCoda(copie) {
  const c = etiCoda(), m = new Map(c.righe.map(r => [r.id, r.n]));
  for (const [id, n] of Object.entries(copie)) { const v = Math.max(0, Math.min(MAX_COPIE, Math.round(+n) || 0)); if (v) m.set(id, v); else m.delete(id); }
  await setMeta('etiCoda', { ...c, righe: [...m].map(([id, n]) => ({ id, n })) });
}
const righeCoda = () => etiCoda().righe.map(r => ({ ...r, p: prodotto(r.id), f: nomeFornEti(fornEti(prodotto(r.id))) }))
  .sort((a, b) => (a.f === 'Senza fornitore') - (b.f === 'Senza fornitore') || a.f.localeCompare(b.f, 'it') || (!!b.p.sfuso - !!a.p.sfuso) || a.p.nome.localeCompare(b.p.nome, 'it'));
const testoFogli = n => { const k = Math.ceil(n / ETI_FOGLIO); return `${testoScelte(n)} · ${k === 1 ? '1 foglio' : k + ' fogli'}`; };
function toastCoda(n) { toast(`${testoScelte(n)} nei fogli da stampare`, { action: { label: 'Vedi', run: () => vai('#etichette/coda') } }); }
function paginaCoda() {
  const c = etiCoda(), righe = righeCoda(), n = righe.reduce((t, r) => t + r.n, 0);
  let html = '';
  if (c.stampate) {
    const k = Object.values(c.stampate).reduce((t, v) => t + v, 0);
    html += `<div class="notice"><div class="stack" style="gap:8px;flex:1"><span>Stampate ${c.quando ? 'alle ' + fmtOra(c.quando) : ''}: <b>${testoScelte(k)}</b>. Sono venute bene?</span>
      <div class="row wrap"><button class="btn small primary" type="button" data-act="coda-ok">Sì, toglile dai fogli</button><button class="btn small" type="button" data-act="coda-tieni">No, le tengo</button></div></div></div>`;
  }
  if (!righe.length) return html + `<div class="empty">Nessuna etichetta da stampare.<br>Scegli un fornitore, spunta le etichette che servono e tocca <b>«Metti nei fogli da stampare»</b>: restano qui, anche chiudendo l'app, finché non le stampi tutte insieme.</div>
    <a class="btn primary block" href="#etichette">Scegli il fornitore</a>`;
  const per = new Map(); for (const r of righe) { if (!per.has(r.f)) per.set(r.f, []); per.get(r.f).push(r); }
  const pos = Math.min(ETI_FOGLIO - 1, Math.max(0, parseInt(S.meta.etiPosizione, 10) || 0));
  html += `<div class="card tight"><div class="row"><div class="spacer"><b id="codaN">${testoFogli(n)}</b><div class="faint small">${per.size === 1 ? '1 fornitore' : per.size + ' fornitori'}${pos ? ` · il foglio iniziato riparte dalla n. ${pos + 1}` : ''}</div></div></div></div>
    <div class="stack" id="codaList">${[...per].map(([f, rr]) => `<div class="section-title"><h2>${esc(f)}</h2><span class="count">${rr.reduce((t, r) => t + r.n, 0)}</span></div>
      <div class="list">${rr.map(r => `<div class="item eti-riga coda-riga" data-coda="${esc(r.id)}"><div class="eti-sel"><div class="eti-anteprima">${htmlEtichetta(r.p, true)}</div></div>
        <div class="eti-copie" role="group" aria-label="Quante etichette di ${esc(r.p.nome)}"><button type="button" data-act="coda-copie" data-id="${esc(r.id)}" data-d="1" aria-label="Una in più">+</button><b>×${r.n}</b><button type="button" data-act="coda-copie" data-id="${esc(r.id)}" data-d="-1" aria-label="Una in meno" ${r.n <= 1 ? 'disabled' : ''}>−</button></div>
        <button type="button" class="coda-x" data-act="coda-togli" data-id="${esc(r.id)}" aria-label="Togli ${esc(r.p.nome)} dai fogli">×</button></div>`).join('')}</div>`).join('')}</div>
    <button class="btn primary block" type="button" data-act="coda-stampa">Stampa tutte: ${testoScelte(n)}</button>
    <a class="btn block" href="#etichette">+ Aggiungi etichette di un altro fornitore</a>
    <button class="btn danger block" type="button" data-act="coda-svuota">Svuota i fogli da stampare</button>`;
  return html;
}
/* riempire il foglio (dalla 1.28.0): le caselle che restano vuote sull'ultimo foglio si possono riempire con etichette di
   altri fornitori. Prima quelle «da stampare»: prodotti arrivati negli ultimi 30 giorni dopo l'ultima stampa della loro etichetta. */
function etichetteDaProporre(escludi) {
  const arr = new Map();
  for (const l of S.lotti.values()) if ((l.origine || 'arrivo') === 'arrivo' && l.arrivo && l.stato !== 'eliminato' && (!arr.has(l.prodottoId) || l.arrivo > arr.get(l.prodottoId))) arr.set(l.prodottoId, l.arrivo);
  const da = p => { const a = arr.get(p.id); return !!a && a > (p.etiStampata || '') && daysUntil(a) >= -30; };
  return tutteEtichette().filter(p => !escludi.has(p.id)).map(p => ({ p, da: da(p), f: nomeFornEti(fornEti(p)) }))
    .sort((a, b) => (b.da - a.da) || a.f.localeCompare(b.f, 'it') || a.p.nome.localeCompare(b.p.nome, 'it'));
}
function stampaModal(ids, { titolo = null, copie = null, start: inizio = null, daCoda = false } = {}) {
  ids = ids.filter(id => S.prodotti.has(id)); if (!ids.length) return;
  const uno = ids.length === 1, p1 = prodotto(ids[0]), quante = id => Math.max(1, Math.min(MAX_COPIE, Math.round((copie && copie[id]) || 1)));
  let q = quante(ids[0]), n;
  const lista = () => uno ? Array(q).fill(ids[0]) : ids.flatMap(id => Array(quante(id)).fill(id));
  let start = inizio != null ? inizio : Math.min(ETI_FOGLIO - 1, Math.max(0, parseInt(S.meta.etiPosizione, 10) || 0));
  const vuote = () => (ETI_FOGLIO - (start + n) % ETI_FOGLIO) % ETI_FOGLIO;
  const copieOra = () => uno ? { [ids[0]]: q } : Object.fromEntries(ids.map(id => [id, quante(id)]));
  const riempi = b => {   // l'elenco per riempire le caselle vuote
    const box = b.querySelector('#spAltre'), cerca = norm(box.querySelector('#spCerca').value || ''), scelte = new Set($$('[data-agg]:checked', box).map(x => x.dataset.agg));
    const tutte = etichetteDaProporre(new Set(ids)), mostra = cerca ? tutte.filter(x => norm(x.p.nome + ' ' + x.f).includes(cerca)) : tutte.filter(x => x.da || scelte.has(x.p.id)).concat(tutte.filter(x => !x.da && !scelte.has(x.p.id)).slice(0, Math.max(0, 25 - tutte.filter(x => x.da).length)));
    box.querySelector('#spLista').innerHTML = mostra.length ? mostra.slice(0, 60).map(x => `<label class="item sp-agg"><input type="checkbox" data-agg="${esc(x.p.id)}" ${scelte.has(x.p.id) ? 'checked' : ''}><div class="main"><div class="name">${esc(x.p.nome)}</div><div class="sub">${esc(x.f)}${x.da ? ' · <b>arrivato da poco</b>' : ''}</div></div></label>`).join('')
      : '<div class="faint small">Nessuna etichetta da aggiungere.</div>';
    contaAgg(b);
  };
  const contaAgg = b => {
    const k = $$('#spAltre [data-agg]:checked', b).length, v = vuote(), bt = b.querySelector('[data-x=aggiungi]');
    bt.disabled = !k; bt.textContent = k ? `Aggiungi ${k} al foglio${k > v ? ` (${k - v} su un altro foglio)` : ''}` : `Spunta quelle da aggiungere (ne entrano ${v})`;
  };
  const draw = b => {
    n = lista().length;
    b.querySelector('#spGrid').innerHTML = Array.from({ length: ETI_FOGLIO }, (_, i) => {
      const cls = i < start ? 'usata' : i < start + n ? 'nuova' : '';
      return `<button type="button" data-pos="${i}" class="${cls}" aria-label="Parti dall'etichetta ${i + 1}">${cls === 'nuova' ? i - start + 1 : ''}</button>`;
    }).join('');
    const oltre = start + n > ETI_FOGLIO, fogli = Math.ceil((start + n) / ETI_FOGLIO);
    b.querySelector('#spInfo').innerHTML = (start === 0 ? 'Foglio nuovo: parte dalla <b>prima</b> etichetta.' : `${start === 1 ? 'La prima è già usata' : `Le prime ${start} sono già usate`}: parte dalla <b>n. ${start + 1}</b>.`)
      + (oltre ? ` Poi continua su altri fogli (in tutto ${fogli}).` : '') + '<br><span class="faint">Tocca il foglio per cambiare.</span>';
    b.querySelector('[data-x=stampa]').textContent = 'Stampa ' + testoScelte(n);
    const v = vuote(), r = b.querySelector('#spRiempi');
    r.hidden = !v; if (v) r.querySelector('#spVuote').innerHTML = `Restano <b>${v}</b> caselle vuote sull'ultimo foglio.`;
  };
  const giac = uno && !p1.sfuso ? Math.round(giacenza(p1.id)) : 0;
  openModal(`${mhead(titolo || `Stampa ${testoScelte(lista().length)}`)}
    ${uno ? `<div class="eti-anteprima">${htmlEtichetta(p1, true)}</div>
      <div class="field" style="font-weight:600">Quante etichette?
        <div class="stepper"><button type="button" data-x="-" aria-label="Una in meno">−</button><input type="number" inputmode="numeric" id="spQ" value="${q}" min="1" max="${MAX_COPIE}"><button type="button" data-x="+" aria-label="Una in più">+</button></div>
        ${giac > 1 ? `<div class="chips"><button type="button" class="chip" data-x="giac">Una per pezzo in negozio: ${giac}</button><button type="button" class="chip" data-x="uno">Solo una</button></div>` : ''}</div>`
      : `<div class="faint">${ids.slice(0, 4).map(id => esc(prodotto(id).nome) + (quante(id) > 1 ? ' ×' + quante(id) : '')).join(' · ')}${ids.length > 4 ? ` e altri ${ids.length - 4}` : ''}</div>`}
    <div class="sp-foglio"><div class="sp-grid" id="spGrid" role="group" aria-label="Foglio di etichette"></div>
      <div class="sp-testo"><b>Dove sul foglio?</b><span id="spInfo"></span><button class="btn small" type="button" data-x="nuovo">Foglio nuovo</button></div></div>
    <div class="stack sp-riempi" id="spRiempi" hidden>
      <div class="row"><span class="spacer" id="spVuote"></span><button class="btn small" type="button" data-x="riempi">Riempile</button></div>
      <div class="stack" id="spAltre" hidden><div class="faint small">Etichette di altri fornitori: prima quelle arrivate da poco.</div>
        <input type="search" id="spCerca" placeholder="Cerca prodotto o fornitore" autocomplete="off">
        <div class="list" id="spLista"></div>
        <button class="btn block" type="button" data-x="aggiungi" disabled>Aggiungi</button></div></div>
    <button class="btn primary block" type="button" data-x="stampa">Stampa</button>
    ${daCoda ? '' : '<button class="btn block" type="button" data-x="coda">Metti nei fogli da stampare (stampo dopo)</button>'}
    <div class="faint small" style="text-align:center">Si apre la stampa del telefono: scegli la stampante oppure «Salva come PDF». A4, margini «Nessuno», scala 100%.</div>`, b => {
    b.querySelector('#spGrid').addEventListener('click', e => { const c = e.target.closest('[data-pos]'); if (!c) return; start = +c.dataset.pos; draw(b); });
    b.querySelector('[data-x=nuovo]').onclick = () => { start = 0; draw(b); };
    const qi = b.querySelector('#spQ');
    if (qi) {
      const metti = v => { q = Math.max(1, Math.min(MAX_COPIE, Math.round(+v) || 1)); qi.value = q; draw(b); };
      b.querySelector('[data-x="-"]').onclick = () => metti(q - 1);
      b.querySelector('[data-x="+"]').onclick = () => metti(q + 1);
      qi.addEventListener('input', () => { const v = parseInt(qi.value, 10); if (v > 0) { q = Math.min(MAX_COPIE, v); draw(b); } });
      qi.addEventListener('change', () => metti(qi.value));
      const g = b.querySelector('[data-x=giac]'), u = b.querySelector('[data-x=uno]');
      if (g) g.onclick = () => metti(giac); if (u) u.onclick = () => metti(1);
    }
    b.querySelector('[data-x=stampa]').onclick = () => stampaEtichette(lista(), start, { daCoda });
    const bc = b.querySelector('[data-x=coda]');
    if (bc) bc.onclick = async () => { const c = copieOra(); await mettiInCoda(c); closeModal(); if (['etichette', 'prodotto', 'fornitore'].includes(current.name)) render(); toastCoda(Object.values(c).reduce((t, v) => t + v, 0)); };
    b.querySelector('[data-x=riempi]').onclick = () => { const a = b.querySelector('#spAltre'); a.hidden = !a.hidden; if (!a.hidden) riempi(b); };
    b.querySelector('#spCerca').addEventListener('input', () => riempi(b));
    b.querySelector('#spLista').addEventListener('change', () => contaAgg(b));
    b.querySelector('[data-x=aggiungi]').onclick = () => {
      const agg = $$('#spAltre [data-agg]:checked', b).map(x => x.dataset.agg); if (!agg.length) return;
      stampaModal([...ids, ...agg], { titolo, copie: { ...copieOra(), ...Object.fromEntries(agg.map(id => [id, 1])) }, start, daCoda });
    };
    draw(b);
  });
}
/* tutto senza attese: alcuni telefoni aprono la stampa solo se parte subito dal tocco */
function stampaEtichette(ids, start = 0, { daCoda = false } = {}) {
  let n = S.meta.ultimoCodiceInterno || 0;
  const nuovi = [], pronti = new Map();
  for (const id of new Set(ids)) {
    const p = prodotto(id); if (!p) continue;
    if (codiceEtichetta(p)) { pronti.set(id, p); continue; }
    let code;
    do { n++; code = formaCodice(n); } while (codeIndex.has(code));
    const np = { ...p, codici: [...(p.codici || []), code] };
    codeIndex.set(code, np.id); nuovi.push(np); pronti.set(id, np);
  }
  const lista = ids.map(id => pronti.get(id)).filter(Boolean);
  if (nuovi.length) setMeta('ultimoCodiceInterno', n);
  saveMany('prodotti', [...pronti.values()].map(p => ({ ...p, etiStampata: todayISO() })));   // nuovi codici e data dell'ultima stampa
  setMeta('etiPosizione', (start + lista.length) % ETI_FOGLIO);
  if (daCoda) {   // si chiede dopo se sono venute bene: solo allora escono dai fogli da stampare
    const c = etiCoda(), quante = new Map(c.righe.map(r => [r.id, r.n])), st = {};
    for (const p of lista) if (quante.has(p.id) && (st[p.id] || 0) < quante.get(p.id)) st[p.id] = (st[p.id] || 0) + 1;
    setMeta('etiCoda', { ...c, stampate: st, quando: Date.now() });
  }
  const celle = [...Array(start).fill('<div class="eti"></div>'), ...lista.map(p => htmlEtichetta(p))];
  const fogli = [];
  for (let i = 0; i < celle.length; i += ETI_FOGLIO) fogli.push(`<div class="foglio">${celle.slice(i, i + ETI_FOGLIO).join('')}</div>`);
  let st = document.getElementById('stampa');
  if (!st) { st = document.createElement('div'); st.id = 'stampa'; document.body.appendChild(st); }
  st.innerHTML = fogli.join('');
  closeModal();
  if (nuovi.length || daCoda) { if (current.name === 'prodotto') aggiornaCodici(); else render(); }
  window.print();
}

/* =========================================================
   FATTURE DEI FORNITORI (FatturaPA)
   - si caricano i file scaricati da «Fatture e Corrispettivi»: .xml, .p7m firmati o un .zip con tanti file
   - la fattura NON carica la merce (si carica scansionando, per le scadenze): serve a controllare
     fatturato e arrivato, ad aggiornare i prezzi d'acquisto e a tenere le scadenze dei pagamenti
   - le righe collegate a un prodotto si ricordano per fornitore (codice articolo o descrizione)
   ========================================================= */
/* --- .zip: indice centrale, file salvati o compressi (deflate) --- */
async function apriZip(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let e = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('il file .zip non è leggibile');
  const n = dv.getUint16(e + 10, true); let off = dv.getUint32(e + 16, true);
  const out = [];
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(off, true) !== 0x02014b50) break;
    const metodo = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true);
    const nl = dv.getUint16(off + 28, true), el = dv.getUint16(off + 30, true), cl = dv.getUint16(off + 32, true), loc = dv.getUint32(off + 42, true);
    const nome = new TextDecoder().decode(u8.subarray(off + 46, off + 46 + nl));
    off += 46 + nl + el + cl;
    if (nome.endsWith('/')) continue;
    const ini = loc + 30 + dv.getUint16(loc + 26, true) + dv.getUint16(loc + 28, true);
    const dati = u8.subarray(ini, ini + csize);
    let bytes = null;
    if (metodo === 0) bytes = dati;
    else if (metodo === 8) bytes = new Uint8Array(await new Response(new Blob([dati]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    if (bytes) out.push({ nome: nome.split('/').pop(), bytes });
  }
  return out;
}
/* --- .p7m: la fattura sta dentro la busta firmata (CMS SignedData), a volte scritta in base64 --- */
function contenutoP7m(u8) {
  if (u8[0] !== 0x30) {
    try { const t = new TextDecoder('latin1').decode(u8).replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''); u8 = Uint8Array.from(atob(t), c => c.charCodeAt(0)); } catch (e) { return null; }
  }
  const leggi = p => {
    const tag = u8[p]; let q = p + 1, len = u8[q++];
    if (len & 0x80) { const nb = len & 0x7f; if (!nb) len = -1; else { len = 0; for (let i = 0; i < nb; i++) len = len * 256 + u8[q++]; } }
    return { tag, cons: !!(tag & 0x20), len, start: q };
  };
  const fine = n => { if (n.len >= 0) return n.start + n.len; let p = n.start; while (!(u8[p] === 0 && u8[p + 1] === 0)) p = fine(leggi(p)); return p + 2; };
  const figli = n => {
    const out = []; let p = n.start; const e = n.len >= 0 ? n.start + n.len : u8.length;
    while (p < e) { if (n.len < 0 && u8[p] === 0 && u8[p + 1] === 0) break; const c = leggi(p); out.push(c); p = fine(c); }
    return out;
  };
  const ottetti = n => n.cons ? figli(n).flatMap(ottetti) : [u8.subarray(n.start, n.start + n.len)];
  try {
    const ci = figli(leggi(0));                         // ContentInfo: tipo, [0]
    const sd = figli(figli(ci[1])[0]);                  // SignedData: versione, algoritmi, contenuto, …
    const eci = figli(sd[2]);                           // EncapsulatedContentInfo: tipo, [0]
    const pezzi = ottetti(figli(eci[1])[0]);
    const r = new Uint8Array(pezzi.reduce((t, x) => t + x.length, 0)); let o = 0;
    for (const x of pezzi) { r.set(x, o); o += x.length; }
    return r;
  } catch (e) {
    // ripiego: il testo XML in chiaro dentro la busta
    const t = new TextDecoder('latin1').decode(u8), a = t.indexOf('<?xml'), m = t.match(/<\/[\w.-]*:?FatturaElettronica>/);
    return a >= 0 && m ? u8.subarray(a, m.index + m[0].length) : null;
  }
}
function testoXml(u8) {
  const m = new TextDecoder('latin1').decode(u8.subarray(0, 200)).match(/encoding=["']([^"']+)/i);
  let enc = m ? m[1].toLowerCase() : 'utf-8';
  if (/^(iso-?8859-?(1|15)|latin-?1|windows-1252|cp1252)$/.test(enc)) enc = 'windows-1252';
  try { return new TextDecoder(enc).decode(u8); } catch (e) { return new TextDecoder().decode(u8); }
}
/* --- lettura della FatturaPA: un file può contenere più fatture (lotto) --- */
const xFigli = (el, n) => el ? [...el.children].filter(c => c.localName === n) : [];
const xFiglio = (el, n) => xFigli(el, n)[0] || null;
const xVia = (el, path) => path.split('/').reduce((e, n) => xFiglio(e, n), el);
const xTesto = (el, path) => { const e = path ? xVia(el, path) : el; return e ? e.textContent.trim() : ''; };
const xNum = t => { if (t === '' || t == null) return null; const v = parseFloat(String(t).replace(',', '.')); return isNaN(v) ? null : v; };
const r2 = x => Math.round((+x || 0) * 100) / 100;
function leggiFatturaPA(xml, file) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('XML non valido');
  const root = doc.documentElement;
  if (root.localName !== 'FatturaElettronica') return [];      // ricevute, notifiche, metadati: si saltano
  const h = xFiglio(root, 'FatturaElettronicaHeader');
  const ced = xVia(h, 'CedentePrestatore/DatiAnagrafici'), an = xFiglio(ced, 'Anagrafica');
  const codice = xTesto(ced, 'IdFiscaleIVA/IdCodice');
  const forn = {
    nome: xTesto(an, 'Denominazione') || [xTesto(an, 'Nome'), xTesto(an, 'Cognome')].filter(Boolean).join(' ') || 'Fornitore senza nome',
    piva: codice ? (xTesto(ced, 'IdFiscaleIVA/IdPaese') || 'IT') + codice : '',
    cf: xTesto(ced, 'CodiceFiscale')
  };
  return xFigli(root, 'FatturaElettronicaBody').map(b => {
    const dg = xFiglio(b, 'DatiGenerali'), g = xFiglio(dg, 'DatiGeneraliDocumento');
    const tipo = xTesto(g, 'TipoDocumento'), numero = xTesto(g, 'Numero'), data = xTesto(g, 'Data');
    const bs = xFiglio(b, 'DatiBeniServizi');
    const righe = xFigli(bs, 'DettaglioLinee').map(l => {
      const qta = xNum(xTesto(l, 'Quantita')), totale = xNum(xTesto(l, 'PrezzoTotale')), pu = xNum(xTesto(l, 'PrezzoUnitario'));
      return {
        n: +xTesto(l, 'NumeroLinea') || 0,
        codici: xFigli(l, 'CodiceArticolo').map(c => ({ tipo: xTesto(c, 'CodiceTipo'), valore: xTesto(c, 'CodiceValore') })).filter(c => c.valore),
        descrizione: xTesto(l, 'Descrizione'), qta, um: xTesto(l, 'UnitaMisura'),
        prezzo: qta && totale != null ? Math.round(totale / qta * 10000) / 10000 : pu,     // netto: comprende gli sconti di riga
        totale, iva: xNum(xTesto(l, 'AliquotaIVA')), cessione: xTesto(l, 'TipoCessionePrestazione')
      };
    });
    const riepilogo = xFigli(bs, 'DatiRiepilogo').map(r => ({ aliquota: xNum(xTesto(r, 'AliquotaIVA')), natura: xTesto(r, 'Natura'), imponibile: xNum(xTesto(r, 'ImponibileImporto')) || 0, imposta: xNum(xTesto(r, 'Imposta')) || 0 }));
    const pagamenti = xFigli(b, 'DatiPagamento').flatMap(p => xFigli(p, 'DettaglioPagamento').map(d => ({
      modalita: xTesto(d, 'ModalitaPagamento'), scadenza: xTesto(d, 'DataScadenzaPagamento') || null, importo: xNum(xTesto(d, 'ImportoPagamento')), iban: xTesto(d, 'IBAN'), pagata: null
    })));
    let totale = xNum(xTesto(g, 'ImportoTotaleDocumento'));
    if (totale == null) totale = r2(riepilogo.reduce((t, r) => t + r.imponibile + r.imposta, 0));
    const chi = (forn.piva || forn.cf || norm(forn.nome)).replace(/[^A-Za-z0-9]/g, '');
    return {
      id: `fa-${chi}-${data}-${numero.replace(/[^A-Za-z0-9]/g, '_')}-${tipo}`,
      tipo, numero, data, totale, divisa: xTesto(g, 'Divisa') || 'EUR',
      fornitore: forn, fornitoreId: null,
      ddt: xFigli(dg, 'DatiDDT').map(d => ({ numero: xTesto(d, 'NumeroDDT'), data: xTesto(d, 'DataDDT') })),
      righe, riepilogo, pagamenti, file, importata: Date.now(), stato: 'nuova'
    };
  });
}
/* --- da un file scelto alle fatture (anche dentro uno zip, anche firmate) --- */
async function fattureDaFile(nome, u8, prof = 0) {
  if (u8[0] === 0x50 && u8[1] === 0x4b) {                // PK: zip
    if (prof > 1) return { fatture: [], saltati: [nome] };
    const out = { fatture: [], saltati: [] };
    for (const x of await apriZip(u8)) { const r = await fattureDaFile(x.nome, x.bytes, prof + 1); out.fatture.push(...r.fatture); out.saltati.push(...r.saltati); }
    return out;
  }
  let xmlBytes = u8;
  if (/\.p7m$/i.test(nome) || u8[0] === 0x30) xmlBytes = contenutoP7m(u8);
  if (!xmlBytes) return { fatture: [], saltati: [nome] };
  try {
    const f = leggiFatturaPA(testoXml(xmlBytes), nome.replace(/\.p7m$/i, ''));
    return { fatture: f, saltati: f.length ? [] : [nome] };
  } catch (e) { return { fatture: [], saltati: [nome] }; }
}
const fornPerPiva = piva => piva ? [...S.fornitori.values()].find(f => f.piva && f.piva.replace(/\s/g, '').toUpperCase() === piva.toUpperCase()) : null;
async function caricaFatture(files) {
  let nuove = 0, doppie = 0; const saltati = [], perFornitore = new Set();
  for (const file of files) {
    let r;
    try { r = await fattureDaFile(file.name, new Uint8Array(await file.arrayBuffer())); }
    catch (e) { saltati.push(file.name); continue; }
    saltati.push(...r.saltati);
    for (const fa of r.fatture) {
      if (S.fatture.has(fa.id)) { doppie++; continue; }
      const f = fornPerPiva(fa.fornitore.piva);
      if (f) fa.fornitoreId = f.id;
      await save('fatture', fa); nuove++; perFornitore.add(fa.fornitore.nome);
      if (fa.fornitoreId) await imparaDaEan([fa]);
    }
  }
  return { nuove, doppie, saltati };
}
/* --- righe: collegamento ai prodotti, ricordato sul fornitore --- */
const chiaviRiga = r => [...r.codici.map(c => 'c:' + norm(c.valore)), 'd:' + norm(r.descrizione)];
const nonProdotto = r => !!r.cessione || (r.qta == null && !r.codici.length) || (r.totale != null && r.totale < 0);
function prodottoRiga(fa, r) {
  const f = fornitore(fa.fornitoreId), mappa = (f && f.articoli) || {};
  for (const k of chiaviRiga(r)) if (k in mappa) return mappa[k] === '-' ? { no: true } : (S.prodotti.has(mappa[k]) ? { p: prodotto(mappa[k]), certo: true } : null);
  if (nonProdotto(r)) return { no: true, auto: true };
  for (const c of r.codici) { const p = /^\d{8}$|^\d{12,14}$/.test(c.valore) ? byCode(c.valore) : null; if (p) return { p, certo: true, ean: true }; }
  // un suggerimento per nome tra i prodotti di quel fornitore (va confermato)
  const parole = norm(r.descrizione).split(' ').filter(w => w.length > 2);
  if (!parole.length) return null;
  let best = null, punti = 0;
  for (const p of S.prodotti.values()) {
    if (fa.fornitoreId && p.fornitoreId !== fa.fornitoreId) continue;
    const n = norm(p.nome), x = parole.filter(w => n.includes(w)).length / parole.length;
    if (x > punti) { punti = x; best = p; }
  }
  return best && punti >= 0.6 ? { p: best, certo: false } : null;
}
async function ricordaRiga(fa, r, pid) {
  const f = fornitore(fa.fornitoreId); if (!f) return;
  const articoli = { ...(f.articoli || {}) };
  for (const k of chiaviRiga(r)) articoli[k] = pid;
  await save('fornitori', { ...f, articoli });
}
/* le righe riconosciute dal codice a barre insegnano anche il codice articolo del fornitore,
   così le fatture dopo (a volte senza codice a barre) si riconoscono lo stesso */
async function imparaDaEan(fatture) {
  const perForn = new Map();
  for (const fa of fatture) {
    const f = fornitore(fa.fornitoreId); if (!f) continue;
    const art = perForn.get(f.id) || { ...(f.articoli || {}) };
    for (const r of fa.righe) {
      if (chiaviRiga(r).some(k => k in art)) continue;
      const c = r.codici.find(c => /^\d{8}$|^\d{12,14}$/.test(c.valore) && byCode(c.valore));
      if (c) for (const k of chiaviRiga(r)) art[k] = byCode(c.valore).id;
    }
    perForn.set(f.id, art);
  }
  for (const [fid, articoli] of perForn) if (JSON.stringify(articoli) !== JSON.stringify(fornitore(fid).articoli || {})) await save('fornitori', { ...fornitore(fid), articoli });
}
/* quantità e prezzo della riga nell'unità del magazzino (pezzi, kg o litri) */
function qtaRiga(p, r) {
  if (r.qta == null) return null;
  if (aKg(p)) {   // arriva a kg: in fattura si confrontano i kg (e il prezzo è al kg)
    const um = (r.um || '').toLowerCase().replace(/[^a-z]/g, '');
    if (/^(g|gr|grammi)$/.test(um)) return r.qta / 1000;
    if (/^(pz|pezzi|n|nr|num)$/.test(um) && kgPezzo(p)) return r3(r.qta * kgPezzo(p));
    return r.qta;
  }
  if (!isSfuso(p)) return r.qta;
  const um = (r.um || '').toLowerCase().replace(/[^a-z]/g, '');
  if (/^(kg|kgs|kgm|kilo|kili|chilo|chili|chilogrammi)$/.test(um)) return r.qta;
  if (/^(g|gr|grammi)$/.test(um)) return r.qta / 1000;
  if (/^(l|lt|lit|litro|litri)$/.test(um)) return r.qta;
  if (um === 'ml') return r.qta / 1000;
  return p.pesoSacco ? r.qta * p.pesoSacco : r.qta;
}
function prezzoRigaFattura(p, r) {
  const q = qtaRiga(p, r);
  if (q && r.totale != null) return Math.round(r.totale / q * 10000) / 10000;
  return r.prezzo;
}
/* arrivato nell'app intorno alla data della fattura (o dei documenti di trasporto) */
function finestraFattura(fa) {
  const date = (fa.ddt || []).map(d => d.data).filter(Boolean).sort();
  const sposta = (d, g) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + g); return x.toISOString().slice(0, 10); };
  return date.length ? [sposta(date[0], -3), sposta(date[date.length - 1], 5)] : [sposta(fa.data, -12), sposta(fa.data, 5)];
}
function arrivatoNellApp(pid, fa) {
  const [da, a] = finestraFattura(fa), p = prodotto(pid), kp = kgPezzo(p);
  return r3([...S.lotti.values()].filter(l => l.prodottoId === pid && (l.origine || 'arrivo') === 'arrivo' && l.stato !== 'eliminato' && l.arrivo >= da && l.arrivo <= a)
    .reduce((t, l) => t + (aKg(p) ? (+l.kg || (+(l.qtaIniziale ?? l.quantita) || 0) * (kp || 0)) : (+(l.qtaIniziale ?? l.quantita) || 0)), 0));   // arriva a kg: in kg
}
const fqFattura = (p, q) => aKg(p) ? fmtNum(r3(q)) + ' kg' : fq(p, q);
/* tutto quello che serve per mostrare e controllare una riga */
function esameRiga(fa, r) {
  const m = prodottoRiga(fa, r);
  const e = { r, m, p: m && m.p ? m.p : null };
  if (!e.p || !m.certo) return e;
  const p = e.p, nota = fa.tipo === 'TD04';
  e.qta = qtaRiga(p, r);
  if (!nota && e.qta != null) { e.arrivato = arrivatoNellApp(p.id, fa); e.diff = Math.abs(e.arrivato - e.qta) > (aKg(p) ? Math.max(0.001, e.qta * 0.05) : 0.001); }   // a kg: i pezzi pesano in media, si tollera il 5%
  const nuovo = prezzoRigaFattura(p, r);
  if (!nota && nuovo != null && nuovo > 0) {
    e.prezzo = nuovo; e.prima = p.prezzoAcquisto;
    e.cambia = p.prezzoAcquisto == null || Math.abs(nuovo - p.prezzoAcquisto) >= 0.005;
    e.strano = p.prezzoAcquisto > 0 && (nuovo / p.prezzoAcquisto > 3 || nuovo / p.prezzoAcquisto < 1 / 3);   // forse è il prezzo di un cartone
  }
  return e;
}
function statoFattura(fa) {
  const es = fa.righe.map(r => esameRiga(fa, r));
  return {
    es,
    daCollegare: es.filter(e => !e.m || (e.m.p && !e.m.certo)).length,
    prezzi: es.filter(e => e.cambia && !e.strano).length,
    strani: es.filter(e => e.cambia && e.strano).length,
    differenze: es.filter(e => e.diff).length
  };
}
const NOMI_TIPO = { TD01: 'Fattura', TD02: 'Acconto', TD04: 'Nota di credito', TD05: 'Nota di debito', TD06: 'Parcella', TD24: 'Fattura differita', TD25: 'Fattura differita' };
const NOMI_PAGAMENTO = { MP01: 'contanti', MP02: 'assegno', MP05: 'bonifico', MP08: 'carta', MP12: 'RiBa', MP19: 'addebito SEPA', MP20: 'addebito SEPA', MP21: 'addebito SEPA', MP23: 'PagoPA' };
const segnoFattura = fa => fa.tipo === 'TD04' ? -1 : 1;
/* pagamenti: ogni scadenza di ogni fattura, più le altre spese (affitto, bollette…) */
const voceFattura = (fa, p, i) => ({ k: 'f', fa, i, p, data: p.scadenza || fa.data, importo: r2((p.importo ?? fa.totale) * segnoFattura(fa)), nome: nomeFornFattura(fa), pagata: p.pagata || null });
const voceSpesa = sp => ({ k: 's', s: sp, data: sp.scadenza, importo: r2(sp.importo), nome: sp.descrizione, pagata: sp.pagata || null });
function tuttiPagamenti() {
  const out = [];
  if (conFatture()) for (const fa of S.fatture.values()) (fa.pagamenti || []).forEach((p, i) => out.push(voceFattura(fa, p, i)));
  if (conPagamenti()) for (const sp of S.spese.values()) out.push(voceSpesa(sp));
  return out.sort((a, b) => a.data.localeCompare(b.data) || a.nome.localeCompare(b.nome, 'it'));
}
const nomeFornFattura = fa => fa.fornitoreId && fornitore(fa.fornitoreId) ? fornitore(fa.fornitoreId).nome : fa.fornitore.nome;
function rigaFattura(fa) {
  const st = statoFattura(fa), tag = [];
  if (st.daCollegare) tag.push(`<span class="tag warn">${st.daCollegare} da collegare</span>`);
  const np = st.prezzi + st.strani;
  if (np) tag.push(`<span class="tag">${np === 1 ? '1 prezzo cambiato' : np + ' prezzi cambiati'}</span>`);
  if (st.differenze) tag.push(`<span class="tag warn">${st.differenze === 1 ? '1 differenza' : st.differenze + ' differenze'}</span>`);
  if (!fa.fornitoreId) tag.unshift('<span class="tag warn">fornitore da collegare</span>');
  return `<a class="item" href="#fattura/${encodeURIComponent(fa.id)}"><div class="main"><div class="name">${esc(nomeFornFattura(fa))}</div>
    <div class="sub">${NOMI_TIPO[fa.tipo] && fa.tipo !== 'TD01' ? esc(NOMI_TIPO[fa.tipo]) + ' ' : ''}n. ${esc(fa.numero)} del ${fmtDate(fa.data)}${tag.length ? '<br>' + tag.join(' ') : ''}</div></div>
    <span class="prezzo">${fmtEuro(fa.totale * segnoFattura(fa))}</span><span class="chev">›</span></a>`;
}
let FAT = { tutte: false };
/* sezione Fatture spenta per ora (ottobre 2026): restano codice e dati, si riaccende con S.meta.sezioneFatture */
const conFatture = () => !!S.meta.sezioneFatture;
/* anche la sezione Pagamenti è spenta per ora: le spese restano salvate, si riaccende con S.meta.sezionePagamenti */
const conPagamenti = () => !!S.meta.sezionePagamenti;
const nomeSpese = () => conFatture() ? 'Altre spese' : 'Spese';
const segFatture = on => `<div class="segmented"><a href="#fatture" class="${on === 'f' ? 'on' : ''}">Fatture</a><a href="#pagamenti" class="${on === 'p' ? 'on' : ''}">Pagamenti</a></div>`;
routes.fatture = arg => {
  if (arg === 'pagamenti' || !conFatture()) return routes.pagamenti();
  const tutte = [...S.fatture.values()].sort((a, b) => b.data.localeCompare(a.data) || b.importata - a.importata);
  const nuove = tutte.filter(f => f.stato !== 'controllata'), vecchie = tutte.filter(f => f.stato === 'controllata');
  let html = segFatture('f') + `<button class="btn primary block" type="button" data-act="fatture-carica">Carica fatture</button>
    <div class="faint small">Scaricale da <b>Fatture e Corrispettivi</b> (Agenzia delle Entrate, con SPID): fatture ricevute. Puoi scegliere più file insieme: .xml, .p7m o un .zip.</div>`;
  html += `<div class="section-title"><h2>Da controllare</h2><span class="count">${nuove.length}</span></div>`;
  html += nuove.length ? `<div class="list">${nuove.map(rigaFattura).join('')}</div>` : '<div class="empty">Nessuna fattura da controllare.</div>';
  if (vecchie.length) {
    const mostra = FAT.tutte ? vecchie : vecchie.slice(0, 20);
    html += `<div class="section-title"><h2>Controllate</h2><span class="count">${vecchie.length}</span></div><div class="list">${mostra.map(rigaFattura).join('')}</div>`;
    if (mostra.length < vecchie.length) html += `<button class="btn block" type="button" data-act="fatture-tutte">Mostra tutte (${vecchie.length})</button>`;
  }
  html += `<a class="btn ghost block" href="#riepilogo">Riepilogo del mese per la contabilità</a>`;
  return { title: 'Fatture e pagamenti', html, back: '#home', tab: 'home' };
};
/* una riga di pagamento: scadenza di una fattura o spesa */
function rigaPagamento(x, cls) {
  const pag = x.pagata, rossa = cls === 'red' && !pag;
  const dett = x.k === 'f'
    ? [NOMI_PAGAMENTO[x.p.modalita] || x.p.modalita || '', 'fattura ' + x.fa.numero]
    : [x.s.modalita || '', nomeRipeti(x.s.ripeti), x.s.note || ''];
  const testa = `<div class="name">${esc(x.nome)}</div><div class="sub ${rossa ? 'arancio' : ''}">${[pag ? 'pagata il ' + fmtDate(pag) : 'scade ' + fmtDate(x.data), ...dett].filter(Boolean).map(esc).join(' · ')}</div>`;
  const main = x.k === 'f'
    ? `<a class="main" href="#fattura/${encodeURIComponent(x.fa.id)}" style="color:inherit;text-decoration:none">${testa}</a>`
    : `<button class="main pag-apri" type="button" data-act="spesa-mod" data-id="${esc(x.s.id)}">${testa}</button>`;
  const dati = x.k === 'f' ? `data-f="${esc(x.fa.id)}" data-i="${x.i}"` : `data-s="${esc(x.s.id)}"`;
  return `<div class="item pag" style="flex-wrap:wrap">${main}<span class="prezzo">${fmtEuro(x.importo)}</span>
    <button class="btn small ${pag ? 'ghost' : ''}" type="button" data-act="pag-segna" ${dati}>${pag ? 'Non pagata' : 'Pagata'}</button></div>`;
}
routes.fattura = id => {
  if (!conFatture()) return routes.pagamenti();
  const fa = S.fatture.get(id);
  if (!fa) return { title: 'Fattura', html: '<div class="empty">Fattura non trovata.</div>', back: '#fatture', tab: 'home' };
  const st = statoFattura(fa), nota = fa.tipo === 'TD04';
  const forn = [...S.fornitori.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
  // proposta: il fornitore del catalogo che ha una parola lunga del nome in comune con quello della fattura
  const nf = ' ' + norm(fa.fornitore.nome) + ' ';
  const simile = !fa.fornitoreId ? (forn.find(f => nf.includes(' ' + norm(f.nome) + ' ')) ||
    forn.find(f => norm(f.nome).split(' ').some(w => w.length > 3 && !/^(srl|srls|spa|snc|sas|societa|soc|coop|cooperativa)$/.test(w) && nf.includes(' ' + w + ' ')))) : null;
  let html = `<div class="card"><div class="row"><div class="spacer"><h2 style="margin:0">${esc(nomeFornFattura(fa))}</h2>
      <div class="faint">${esc(NOMI_TIPO[fa.tipo] || fa.tipo)} n. ${esc(fa.numero)} del ${fmtDate(fa.data)}${fa.fornitore.piva ? ' · P.IVA ' + esc(fa.fornitore.piva) : ''}</div>
      ${fa.ddt && fa.ddt.length ? `<div class="faint small">Documenti di trasporto: ${fa.ddt.map(d => esc(d.numero) + (d.data ? ' del ' + fmtDate(d.data) : '')).join(', ')}</div>` : ''}</div>
      <b style="font-size:1.25rem">${fmtEuro(fa.totale * segnoFattura(fa))}</b></div>
      <div class="faint small">${(fa.riepilogo || []).map(r => `IVA ${r.aliquota != null ? fmtNum(r.aliquota) + '%' : esc(r.natura)}: imponibile ${fmtEuro(r.imponibile)}, imposta ${fmtEuro(r.imposta)}`).join(' · ')}</div></div>`;
  if (!fa.fornitoreId) html += `<div class="card"><h3>Di quale fornitore è?</h3>
      <p class="muted small">«${esc(fa.fornitore.nome)}» non è ancora collegato a un fornitore del catalogo. Scegli quello giusto: la prossima volta lo riconosco dalla partita IVA.</p>
      <select id="faForn"><option value="">— scegli —</option>${forn.map(f => `<option value="${esc(f.id)}" ${simile && simile.id === f.id ? 'selected' : ''}>${esc(f.nome)}</option>`).join('')}</select>
      <div class="btn-grid" style="grid-template-columns:1fr 1fr"><button class="btn primary" type="button" data-act="fa-forn" data-id="${esc(fa.id)}">Collega</button><button class="btn" type="button" data-act="fa-forn-nuovo" data-id="${esc(fa.id)}">Nuovo fornitore</button></div></div>`;
  if (nota) html += `<div class="notice"><span>È una <b>nota di credito</b>: un rimborso o uno sconto del fornitore. Non cambia i prezzi.</span></div>`;
  if (st.prezzi > 1) html += `<button class="btn block" type="button" data-act="fa-prezzi" data-id="${esc(fa.id)}">Aggiorna tutti i prezzi cambiati (${st.prezzi})</button>`;
  html += `<div class="section-title"><h2>Righe</h2><span class="count">${fa.righe.length}</span></div><div class="list">${st.es.map((e, i) => rigaFatturaRiga(fa, e, i)).join('')}</div>`;
  if ((fa.pagamenti || []).length) html += `<div class="section-title"><h2>Pagamento</h2></div><div class="list">${fa.pagamenti.map((p, i) => rigaPagamento(voceFattura(fa, p, i), p.scadenza && p.scadenza < todayISO() ? 'red' : '')).join('')}</div>`;
  else if (!nota) html += `<div class="section-title"><h2>Pagamento</h2></div><div class="card"><p class="muted small" style="margin:0">La fattura non dice quando pagarla.</p>
      <div class="btn-grid" style="grid-template-columns:1fr 1fr"><button class="btn" type="button" data-act="fa-pag-scad" data-id="${esc(fa.id)}">Scrivi la scadenza</button><button class="btn" type="button" data-act="fa-pag-fatto" data-id="${esc(fa.id)}">Già pagata</button></div></div>`;
  html += fa.stato === 'controllata'
    ? `<div class="faint small" style="text-align:center">Controllata${fa.controllata ? ' il ' + fmtDate(fa.controllata) : ''}.</div><button class="btn ghost block" type="button" data-act="fa-stato" data-id="${esc(fa.id)}">Rimetti da controllare</button>`
    : `<button class="btn primary block" type="button" data-act="fa-stato" data-id="${esc(fa.id)}">Fatto: segna come controllata</button>`;
  html += `<button class="btn danger block" type="button" data-act="fa-elimina" data-id="${esc(fa.id)}">Elimina questa fattura</button>`;
  return { title: NOMI_TIPO[fa.tipo] || 'Fattura', html, back: '#fatture', tab: 'home' };
};
function rigaFatturaRiga(fa, e, i) {
  const r = e.r, m = e.m, nota = fa.tipo === 'TD04';
  const qt = r.qta != null ? `${fmtNum(r.qta)}${r.um ? ' ' + esc(r.um.toLowerCase()) : ''} × ${fmtEuro(r.prezzo)}` : '';
  const testa = `<div class="name">${esc(r.descrizione || 'Riga ' + r.n)}</div><div class="sub">${[qt, r.totale != null ? 'totale ' + fmtEuro(r.totale) : '', r.iva != null ? 'IVA ' + fmtNum(r.iva) + '%' : ''].filter(Boolean).join(' · ')}${r.codici.length ? ' · cod. ' + esc(r.codici[0].valore) : ''}</div>`;
  const dati = `data-f="${esc(fa.id)}" data-i="${i}"`;
  let corpo;
  if (m && m.no) corpo = `<div class="fr-riga faint">Non è un prodotto del magazzino${m.auto ? '' : ` · <button class="link" type="button" data-act="fr-collega" ${dati}>collega</button>`}</div>`;
  else if (!m) corpo = `<div class="fr-riga"><button class="btn small primary" type="button" data-act="fr-collega" ${dati}>Collega a un prodotto</button><button class="btn small ghost" type="button" data-act="fr-no" ${dati}>Non è un prodotto</button></div>`;
  else if (!m.certo) corpo = `<div class="fr-riga"><span>È <b>${esc(m.p.nome)}</b>?</span><button class="btn small primary" type="button" data-act="fr-si" ${dati} data-p="${esc(m.p.id)}">Sì</button><button class="btn small" type="button" data-act="fr-collega" ${dati}>No, scegli</button></div>`;
  else {
    const p = e.p, righe = [`<div class="fr-riga"><span>→ <a href="#prodotto/${encodeURIComponent(p.id)}"><b>${esc(p.nome)}</b></a></span><button class="link" type="button" data-act="fr-collega" ${dati}>cambia</button></div>`];
    if (e.arrivato != null && !nota) righe.push(`<div class="fr-riga ${e.diff ? 'arancio' : 'verde'}">${e.diff ? (e.arrivato ? `Arrivati nell'app: ${fqFattura(p, e.arrivato)} su ${fqFattura(p, e.qta)} fatturati` : `Arrivo non registrato nell'app (fatturati ${fqFattura(p, e.qta)})`) : `Arrivati ${fqFattura(p, e.qta)} ✓`}</div>`);
    if (e.cambia) {
      const iva = p.iva ?? r.iva, dopo = prezzoCalcolato({ ...p, prezzoAcquisto: e.prezzo, iva });
      const perc = e.prima ? ` (${e.prezzo > e.prima ? '+' : ''}${fmtNum(Math.round((e.prezzo / e.prima - 1) * 1000) / 10)}%)` : '';
      // il prezzo scritto a mano comanda: resta quello, ma si avvisa se ora è sotto il costo (acquisto + IVA)
      const cu = costoUnita({ ...p, prezzoAcquisto: e.prezzo }) ?? e.prezzo, costo = iva != null ? cu * (1 + iva / 100) : cu;   // costo di un pezzo (o di un kg dello sfuso)
      const vendita = p.prezzoManuale != null
        ? (p.prezzoManuale < costo - 0.0001
          ? `<span class="arancio">vendita${alKg(p)} scritta a mano ${fmtEuro(perUnita(p, p.prezzoManuale))}: <b>sotto il costo</b> (${fmtEuro(perUnita(p, costo))} con IVA), cambiala nella scheda</span>`
          : `vendita${alKg(p)} scritta a mano ${fmtEuro(perUnita(p, p.prezzoManuale))}: resta quella${dopo != null ? ` (calcolata sarebbe ${fmtEuro(perUnita(p, dopo))})` : ''}`)
        : `vendita${alKg(p)}: ${prezzoVendita(p) != null ? fmtEuro(perUnita(p, prezzoVendita(p))) : 'senza prezzo'} → <b>${fmtEuro(perUnita(p, dopo))}</b>`;
      righe.push(`<div class="fr-riga fr-prezzo"><span>Acquisto${aKg(p) ? ' al kg' : alBase(p)}: ${e.prima != null ? fmtEuro(e.prima) + ' → ' : ''}<b>${fmtEuro(e.prezzo)}</b>${perc}${e.strano ? ' <span class="tag warn">unità diversa? controlla</span>' : ''}<br>
        <span class="faint">${vendita}</span></span>
        <button class="btn small" type="button" data-act="fr-prezzo" ${dati}>Aggiorna</button></div>`);
    } else if (e.prezzo != null) righe.push(`<div class="fr-riga faint">Prezzo d'acquisto uguale ✓</div>`);
    corpo = righe.join('');
  }
  return `<div class="item fr"><div class="main">${testa}${corpo}</div></div>`;
}
/* aggiornare il prezzo d'acquisto di una riga: il prezzo di vendita si ricalcola (se non è scritto a mano) */
async function aggiornaPrezzoRiga(fa, e) {
  const p = prodotto(e.p.id); if (!p || e.prezzo == null) return null;
  const prima = prezzoVendita(p);
  const np = { ...p, prezzoAcquisto: e.prezzo, iva: p.iva ?? e.r.iva };
  await save('prodotti', np);
  const dopo = prezzoVendita(np);
  return dopo !== prima && np.prezzoManuale == null ? { p: np, prima, dopo } : null;
}
function avvisoCassa(cambi) {
  cambi = cambi.filter(Boolean); if (!cambi.length) { toast('Prezzi aggiornati'); return; }
  openModal(`${mhead('Cambia anche in cassa')}
    <p class="muted small">Il prezzo di vendita di questi prodotti è cambiato nell'app. Cambialo anche sul registratore di cassa, altrimenti la chiusura non torna.</p>
    <div class="list">${cambi.map(c => `<div class="item"><div class="main"><div class="name">${esc(c.p.nome)}</div><div class="sub">${c.prima != null ? fmtEuro(perUnita(c.p, c.prima)) : 'senza prezzo'} → <b>${fmtEuro(perUnita(c.p, c.dopo))}</b>${alKg(c.p)}</div></div></div>`).join('')}</div>
    <button class="btn primary block" type="button" data-act="close-modal">Ho capito</button>`);
}
async function collegaFornitoreFattura(fa, fid) {
  const f = fornitore(fid); if (!f) return;
  if (fa.fornitore.piva && !f.piva) await save('fornitori', { ...f, piva: fa.fornitore.piva });
  const stesse = [...S.fatture.values()].filter(x => !x.fornitoreId && (x.id === fa.id || (fa.fornitore.piva && x.fornitore.piva === fa.fornitore.piva)));
  await saveMany('fatture', stesse.map(x => ({ ...x, fornitoreId: fid })));
  await imparaDaEan(stesse.map(x => S.fatture.get(x.id)).sort((a, b) => a.data.localeCompare(b.data)));
}
async function importaFatture(files) {
  toast('Leggo le fatture…', { ms: 15000 });
  let r;
  try { r = await caricaFatture(files); } catch (e) { toast('Non riesco a leggere i file: ' + e.message, { err: true }); return; }
  const parti = [];
  if (r.nuove) parti.push(r.nuove === 1 ? '1 fattura caricata' : r.nuove + ' fatture caricate');
  if (r.doppie) parti.push(r.doppie === 1 ? '1 era già caricata' : r.doppie + ' erano già caricate');
  if (r.saltati.length) parti.push(`${r.saltati.length} file saltati (non sono fatture)`);
  const msg = parti.join(' · ') || 'Nessuna fattura trovata nei file scelti';
  if (current.name === 'fatture') render(); else location.hash = '#fatture';
  setTimeout(() => toast(msg, { err: !r.nuove && !r.doppie, ms: 6000 }), 150);
}

/* =========================================================
   PAGAMENTI: scadenze delle fatture e altre spese (affitto, bollette…)
   - una spesa che si ripete, quando è pagata, prepara da sola la prossima
   ========================================================= */
const RIPETI = [[0, 'Una volta'], [1, 'Ogni mese'], [2, 'Ogni 2 mesi'], [3, 'Ogni 3 mesi'], [6, 'Ogni 6 mesi'], [12, 'Ogni anno']];
const nomeRipeti = n => n ? (RIPETI.find(r => r[0] === +n) || [0, ''])[1].toLowerCase() : '';
const MODI_SPESA = ['', 'bonifico', 'addebito SEPA', 'contanti', 'carta', 'F24'];
const SPESE_SUGG = ['Affitto', 'Luce', 'Gas', 'Acqua', 'Telefono e internet', 'Rifiuti (TARI)', 'Assicurazione', 'F24 tasse e contributi', 'Commissioni POS e banca', 'Pulizie'];
function piuGiorni(n) { const d = new Date(); d.setDate(d.getDate() + n); return todayISO(d); }
/* stessa data tra n mesi (il 31 diventa l'ultimo del mese, poi torna al 31 quando c'è) */
function piuMesi(iso, n, giorno) {
  const [y, m, d] = iso.split('-').map(Number), g = giorno || d;
  const ultimo = new Date(y, m - 1 + n + 1, 0).getDate();
  return todayISO(new Date(y, m - 1 + n, Math.min(g, ultimo)));
}
const totale = l => r2(l.reduce((t, x) => t + (x.importo || 0), 0));
routes.pagamenti = () => {
  if (!conPagamenti() && !conFatture()) return routes.home();
  const oggi = todayISO(), tra30 = piuGiorni(30);
  const tutti = tuttiPagamenti(), aperti = tutti.filter(x => !x.pagata);
  const scaduti = aperti.filter(x => x.data < oggi), prossimi = aperti.filter(x => x.data >= oggi && x.data <= tra30), dopo = aperti.filter(x => x.data > tra30);
  let html = (conFatture() ? segFatture('p') : '') + `<div class="stats" style="grid-template-columns:1fr 1fr">
      <div class="stat ${scaduti.length ? 'red' : ''}"><b class="euro">${fmtEuro(totale(scaduti))}</b><span>Scaduti${scaduti.length ? ' · ' + scaduti.length : ''}</span></div>
      <div class="stat ${prossimi.length ? 'orange' : ''}"><b class="euro">${fmtEuro(totale(prossimi))}</b><span>Nei prossimi 30 giorni${prossimi.length ? ' · ' + prossimi.length : ''}</span></div></div>
    <button class="btn block" type="button" data-act="spesa-nuova">+ Aggiungi una spesa: affitto, bollette…</button>`;
  for (const [tit, l, cls] of [['Scaduti', scaduti, 'red'], ['Nei prossimi 30 giorni', prossimi, ''], ['Più avanti', dopo, '']]) {
    if (!l.length && tit !== 'Nei prossimi 30 giorni') continue;
    html += `<div class="section-title"><h2>${tit}</h2><span class="count">${l.length ? fmtEuro(totale(l)) : ''}</span></div>`;
    html += l.length ? `<div class="list">${l.map(x => rigaPagamento(x, cls)).join('')}</div>` : '<div class="empty">Niente da pagare.</div>';
  }
  const perF = new Map();
  for (const x of aperti.filter(x => x.k === 'f')) perF.set(x.nome, r2((perF.get(x.nome) || 0) + x.importo));
  if (perF.size > 1) html += `<div class="section-title"><h2>Da pagare per fornitore</h2></div><div class="list">${[...perF.entries()].sort((a, b) => b[1] - a[1]).map(([n, v]) => `<div class="item"><div class="main"><div class="name">${esc(n)}</div></div><span class="prezzo">${fmtEuro(v)}</span></div>`).join('')}</div>`;
  const fatti = tutti.filter(x => x.pagata && x.pagata >= piuGiorni(-45)).sort((a, b) => b.pagata.localeCompare(a.pagata)).slice(0, 15);
  if (fatti.length) html += `<div class="section-title"><h2>Pagati di recente</h2></div><div class="list">${fatti.map(x => rigaPagamento(x, '')).join('')}</div>`;
  html += `<div class="faint small" style="text-align:center">${conFatture() ? 'Le scadenze delle fatture arrivano da sole quando carichi le fatture. Qui aggiungi le altre spese del negozio.' : 'Scrivi qui le spese del negozio: affitto, bollette, F24, fornitori da pagare…'}</div>`;
  return { title: conFatture() ? 'Fatture e pagamenti' : 'Pagamenti', html, back: '#home', tab: 'home' };
};
function spesaModal(id) {
  const sp = id ? S.spese.get(id) : null;
  const rip = sp ? +sp.ripeti || 0 : 1;
  openModal(`${mhead(sp ? 'Spesa' : 'Nuova spesa')}
    <label class="field">Che spesa è<input type="text" id="spDesc" list="spSugg" value="${esc(sp ? sp.descrizione : '')}" placeholder="es. Affitto" autocomplete="off"></label>
    <datalist id="spSugg">${SPESE_SUGG.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
    <div class="btn-grid" style="grid-template-columns:1fr 1fr">
      <label class="field">Importo €<input type="text" inputmode="decimal" id="spImp" value="${sp ? fmtImporto(sp.importo) : ''}" autocomplete="off"></label>
      <label class="field">Scadenza<input type="date" id="spScad" value="${sp ? sp.scadenza : todayISO()}"></label></div>
    <div class="btn-grid" style="grid-template-columns:1fr 1fr">
      <label class="field">Si ripete<select id="spRip">${RIPETI.map(([v, l]) => `<option value="${v}" ${rip === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field">Come si paga<select id="spMod">${MODI_SPESA.map(m => `<option value="${esc(m)}" ${(sp ? sp.modalita || '' : '') === m ? 'selected' : ''}>${m || '—'}</option>`).join('')}</select></label></div>
    <label class="field">Note<input type="text" id="spNote" value="${esc(sp ? sp.note || '' : '')}" autocomplete="off"></label>
    ${sp && sp.pagata ? `<div class="notice green"><span>Pagata il ${fmtDate(sp.pagata)}.</span></div>` : ''}
    <button class="btn primary block" type="button" data-x="ok">Salva</button>
    ${sp ? `<button class="btn danger block" type="button" data-x="del">Elimina questa spesa</button>` : ''}
    <div class="faint small">Se si ripete, quando la segni pagata compare da sola la prossima. Per smettere: «Si ripete» → «Una volta».</div>`, b => {
    b.querySelector('[data-x=ok]').onclick = async () => {
      const descrizione = b.querySelector('#spDesc').value.trim(), importo = parseNum(b.querySelector('#spImp').value), scadenza = b.querySelector('#spScad').value;
      if (!descrizione) { toast('Scrivi che spesa è', { err: true }); return; }
      if (importo == null || importo <= 0) { toast('Scrivi l\'importo', { err: true }); return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(scadenza)) { toast('Scegli la data di scadenza', { err: true }); return; }
      const ripeti = +b.querySelector('#spRip').value || 0;
      const nuovo = { ...(sp || { id: uid('sp'), pagata: null, creato: Date.now() }), descrizione, importo: r2(importo), scadenza, ripeti, giorno: +scadenza.slice(8, 10), modalita: b.querySelector('#spMod').value, note: b.querySelector('#spNote').value.trim() };
      if (!nuovo.serie) nuovo.serie = nuovo.id;
      await save('spese', nuovo); closeModal(); render();
      setTimeout(() => toast(sp ? 'Spesa salvata' : `Spesa aggiunta: scade il ${fmtDate(scadenza)}`), 120);
    };
    const del = b.querySelector('[data-x=del]');
    if (del) del.onclick = async () => {
      const prima = { ...sp };
      await remove('spese', sp.id); closeModal(); render();
      setTimeout(() => toast('Spesa eliminata', { action: { label: 'Annulla', run: async () => { await save('spese', prima); render(); } } }), 120);
    };
  });
}
async function segnaSpesa(id) {
  const sp = S.spese.get(id); if (!sp) return;
  if (sp.pagata) { await save('spese', { ...sp, pagata: null }); render(); return; }
  await save('spese', { ...sp, pagata: todayISO() });
  let dopo = null;
  const serie = sp.serie || sp.id;
  if (+sp.ripeti > 0 && ![...S.spese.values()].some(x => x.id !== sp.id && (x.serie || x.id) === serie && x.scadenza > sp.scadenza)) {
    dopo = { ...sp, id: uid('sp'), scadenza: piuMesi(sp.scadenza, +sp.ripeti, sp.giorno), pagata: null, serie, creato: Date.now() };
    await save('spese', dopo);
  }
  render();
  setTimeout(() => toast(dopo ? `Pagata. La prossima: ${fmtDate(dopo.scadenza)}` : 'Pagata', { action: { label: 'Annulla', run: async () => {
    if (dopo) await remove('spese', dopo.id);
    const cur = S.spese.get(id); if (cur) await save('spese', { ...cur, pagata: null });
    render();
  } } }), 60);
}
function scadenzaFatturaModal(fa) {
  openModal(`${mhead('Scadenza del pagamento')}
    <p class="muted small" style="margin:0">${esc(nomeFornFattura(fa))} · fattura ${esc(fa.numero)} · ${fmtEuro(fa.totale)}</p>
    <label class="field">Da pagare entro il<input type="date" id="fsData" value="${piuMesi(fa.data, 1)}"></label>
    <label class="field">Come si paga<select id="fsMod">${[['', '—'], ['MP05', 'bonifico'], ['MP12', 'RiBa'], ['MP19', 'addebito SEPA'], ['MP01', 'contanti'], ['MP08', 'carta'], ['MP02', 'assegno']].map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
    <button class="btn primary block" type="button" data-x="ok">Salva</button>`, b => {
    b.querySelector('[data-x=ok]').onclick = async () => {
      const d = b.querySelector('#fsData').value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { toast('Scegli la data', { err: true }); return; }
      await save('fatture', { ...S.fatture.get(fa.id), pagamenti: [{ modalita: b.querySelector('#fsMod').value, scadenza: d, importo: fa.totale, pagata: null }] });
      closeModal(); render();
    };
  });
}

/* =========================================================
   CRUSCOTTO: i numeri del negozio in una pagina
   - incassi dalle chiusure di cassa, acquisti dalle fatture, altre spese
   - margine stimato sulle vendite scansionate (prezzo senza IVA meno prezzo d'acquisto di oggi)
   ========================================================= */
let CRU = 'mese';
const PERIODI_CRU = [['mese', 'Questo mese'], ['scorso', 'Mese scorso'], ['anno', 'Ultimi 12 mesi']];
const segnoVendita = v => v.tipo === 'reso' ? -1 : 1;
/* ENTRATE (dalla 1.36.0): nei numeri (Cruscotto, Home, Riepilogo) si sceglie se contare l'incasso scritto nella chiusura
   della cassa o il venduto scansionato nell'app. La scelta vale su tutti i telefoni (settings.entrate). */
const entrate = () => (S.meta.settings || {}).entrate === 'app' ? 'app' : 'cassa';
const sceltaEntrate = () => `<div class="segmented mini entrate-sc" role="group" aria-label="Cosa contare">${[['cassa', 'Incasso della cassa'], ['app', 'Scansionati nell\'app']].map(([k, l]) => `<button type="button" data-act="entrate" data-m="${k}" class="${entrate() === k ? 'on' : ''}" aria-pressed="${entrate() === k}">${l}</button>`).join('')}</div>`;
function numeriPeriodo(f) {
  const [da, a] = periodo(f), dentro = d => !!d && d >= da && d <= a, oggi = todayISO();
  const chiusure = [...S.chiusure.values()].filter(c => dentro(c.data));
  const incassi = r2(chiusure.reduce((t, c) => t + (+c.incasso || 0), 0));
  const vendite = [...S.vendite.values()].filter(v => dentro(v.data));
  const senzaChiusura = [...new Set(vendite.map(v => v.data))].filter(d => d !== oggi && !S.chiusure.has('c' + d)).sort();
  const fatture = conFatture() ? [...S.fatture.values()].filter(fa => dentro(fa.data)) : [];
  const acquisti = r2(fatture.reduce((t, fa) => t + (+fa.totale || 0) * segnoFattura(fa), 0));
  const spese = conPagamenti() ? [...S.spese.values()].filter(sp => dentro(sp.scadenza)) : [];
  const altreSpese = r2(spese.reduce((t, sp) => t + (+sp.importo || 0), 0));
  let scansionato = 0, ricavo = 0, costo = 0, senzaCosto = new Set();
  const perProd = new Map();
  for (const v of vendite) {
    const imp = importo(v); if (imp == null) continue;
    scansionato += imp;
    if (!v.prodottoId) continue;
    const e = perProd.get(v.prodottoId) || { imp: 0, qta: 0, v }; e.imp += imp; e.qta += v.qta * segnoVendita(v); perProd.set(v.prodottoId, e);
    const p = prodotto(v.prodottoId);
    if (!p) continue;   // prodotto eliminato: fuori dal margine
    if (costoUnita(p) == null || p.iva == null) { senzaCosto.add(v.prodottoId); continue; }
    ricavo += imp / (1 + p.iva / 100); costo += costoUnita(p) * v.qta * segnoVendita(v);
  }
  const sprechi = sprechiPeriodo(f).filter(perso), cucina = usiCucina(da, a);
  return {
    cucina, valCucina: r2(cucina.reduce((t, r) => t + (valoreCucina(r) || 0), 0)),
    da, a, chiusure, incassi, senzaChiusura, vendite, fatture, acquisti, spese, altreSpese,
    giorniVendite: new Set(vendite.map(v => v.data)).size,
    scansionato: r2(scansionato), ricavo: r2(ricavo), costo: r2(costo), margine: r2(ricavo - costo),
    perc: ricavo > 0 ? Math.round((ricavo - costo) / ricavo * 1000) / 10 : null, senzaCosto: senzaCosto.size,
    piuVenduti: [...perProd.entries()].filter(([, e]) => e.imp > 0).sort((x, y) => y[1].imp - x[1].imp).slice(0, 5),
    sprechi: r2(sprechi.reduce((t, r) => t + (valoreSpreco(r) || 0), 0)), nSprechi: sprechi.length
  };
}
/* merce in negozio al prezzo d'acquisto, e merce ferma: niente vendite da 60 giorni */
function numeriMerce() {
  const limite = piuGiorni(-60), ultimaVendita = new Map();
  for (const v of S.vendite.values()) if (v.prodottoId && v.tipo !== 'reso' && (!ultimaVendita.has(v.prodottoId) || v.data > ultimaVendita.get(v.prodottoId))) ultimaVendita.set(v.prodottoId, v.data);
  const ultimaCuc = new Map();
  for (const r of S.sprechi.values()) if (isCucina(r) && !(ultimaCuc.get(r.prodottoId) >= r.data)) ultimaCuc.set(r.prodottoId, r.data);
  for (const [pid, d] of ultimaCuc) if (!(ultimaVendita.get(pid) >= d)) ultimaVendita.set(pid, d);
  let valore = 0, senzaPrezzo = 0; const perProd = new Map();
  for (const l of lottiAttivi()) {
    const p = prodotto(l.prodottoId), q = +l.quantita || 0; if (!p || q <= 0) continue;
    const e = perProd.get(p.id) || { q: 0, val: 0, arrivo: l.arrivo || '' };
    e.q += q; if (l.arrivo && l.arrivo < e.arrivo) e.arrivo = l.arrivo;
    if (costoUnita(p) != null) { e.val += costoUnita(p) * q; valore += costoUnita(p) * q; } else senzaPrezzo++;
    perProd.set(p.id, e);
  }
  const fermi = [...perProd.entries()].filter(([pid, e]) => e.arrivo && e.arrivo <= limite && !((ultimaVendita.get(pid) || '') > limite))
    .map(([pid, e]) => ({ p: prodotto(pid), ...e, ultima: ultimaVendita.get(pid) || null })).sort((x, y) => y.val - x.val);
  return { valore: r2(valore), senzaPrezzo, fermi, valoreFermi: r2(fermi.reduce((t, x) => t + x.val, 0)) };
}
function cosaDaFare() {
  const oggi = todayISO(), tra7 = piuGiorni(7), out = [];
  const aperti = tuttiPagamenti().filter(x => !x.pagata);
  const scad = aperti.filter(x => x.data < oggi), presto = aperti.filter(x => x.data >= oggi && x.data <= tra7);
  if (scad.length) out.push(['#pagamenti', `${scad.length === 1 ? '1 pagamento scaduto' : scad.length + ' pagamenti scaduti'}`, fmtEuro(totale(scad)), 'red']);
  if (presto.length) out.push(['#pagamenti', `${presto.length === 1 ? '1 pagamento' : presto.length + ' pagamenti'} entro 7 giorni`, fmtEuro(totale(presto)), 'orange']);
  const daC = conFatture() ? [...S.fatture.values()].filter(f => f.stato !== 'controllata').length : 0;
  if (daC) out.push(['#fatture', daC === 1 ? '1 fattura da controllare' : `${daC} fatture da controllare`, '', '']);
  const urg = lottiAttivi().filter(l => !l.gestito && ['scaduto', 'rosso', 'arancio'].includes(fascia(l))).length;
  if (urg) out.push(['#scadenze/urgenti', urg === 1 ? '1 prodotto in scadenza' : `${urg} prodotti in scadenza o scaduti`, '', '']);
  const righe = [...S.ordini.values()].filter(o => o.stato === 'aperto').reduce((t, o) => t + o.righe.length, 0);
  if (righe) out.push(['#ordini', righe === 1 ? '1 prodotto da ordinare' : `${righe} prodotti da ordinare`, '', '']);
  const lb = S.meta.lastBackup, gg = lb ? -daysUntil(lb.slice(0, 10)) : null;
  if (gg == null || gg >= 3) out.push(['#impostazioni', gg == null ? 'Nessun backup ancora' : `Ultimo backup ${gg} giorni fa`, '', 'red']);
  return out;
}
/* CRUSCOTTO (dalla 1.42.0): un riquadro scuro con gli incassi del periodo giorno per giorno (o mese per mese),
   entrate e uscite a barre, il margine a semicerchio, i più venduti e le categorie a ciambella.
   «Da fare» sta nella Home; merce, sprechi, cucina e merce ferma nella pagina «Merce». */
const PERIODI_CRU2 = [['mese', 'Questo mese'], ['scorso', 'Mese scorso'], ['anno', '12 mesi']];
function confrontoPeriodo(f, serie) {   // lo stesso tratto di tempo prima: mese scorso fino allo stesso giorno, il mese prima, i 12 mesi prima
  const t = new Date(), y = t.getFullYear(), m = t.getMonth();
  const [da, a] = f === 'mese' ? [todayISO(new Date(y, m - 1, 1)), todayISO(new Date(y, m - 1, Math.min(t.getDate(), new Date(y, m, 0).getDate())))]
    : f === 'scorso' ? [todayISO(new Date(y, m - 2, 1)), todayISO(new Date(y, m - 1, 0))] : [todayISO(new Date(y - 2, m, t.getDate() + 1)), todayISO(new Date(y - 1, m, t.getDate()))];
  let tot = 0; for (let d = isoToDate(da); todayISO(d) <= a; d.setDate(d.getDate() + 1)) tot += valoreGiorno(todayISO(d), serie).val;
  return r2(tot);
}
/* PACCHI REGALO PAGATI nel Cruscotto (dalla 1.48.0): nel Banco non hanno righe, qui si vedono con il giorno del pagamento */
function cartaPacchiCruscotto(da, a, titoloP) {
  if (!S.pacchi.size) return '';
  const per = new Map();
  for (const v of S.vendite.values()) if (v.origine === 'pacco' && v.data >= da && v.data <= a) { const e = per.get(v.pacco) || { val: 0, data: v.data }; e.val += importo(v) || 0; if (v.data > e.data) e.data = v.data; per.set(v.pacco, e); }
  const righe = [...per.entries()].map(([id, e]) => ({ id, o: pk(id), val: centesimi(e.val), data: e.data })).sort((x, y) => y.data.localeCompare(x.data));
  const tot = centesimi(righe.reduce((t, r) => t + r.val, 0)), oggi = righe.filter(r => r.data === todayISO()), totOggi = centesimi(oggi.reduce((t, r) => t + r.val, 0));
  const nP = righe.reduce((t, r) => t + (r.o ? nPacchi(r.o) : 0), 0);
  return `<section class="gr-card"><div class="gr-c-testa"><span><span class="gr-lab">Pacchi regalo pagati · ${esc(titoloP)}</span><b class="gr-c-num">${euroG(tot, true)}</b></span><small class="gr-c-sub">${righe.length ? `${righe.length === 1 ? '1 ordine' : righe.length + ' ordini'} · ${nP === 1 ? '1 pacco' : nP + ' pacchi'}${oggi.length ? `<br>oggi ${fmtEuro(totOggi)}` : ''}` : ''}</small></div>
    ${righe.length ? `<div class="gr-pk">${righe.slice(0, 6).map(r => `<a class="gr-pk-r" href="#pacco/${esc(r.id)}"><span><b>${esc(r.o ? r.o.nome || 'Senza nome' : 'Ordine eliminato')}</b><small>${r.data === todayISO() ? 'oggi' : fmtDate(r.data)}${r.o ? ' · ' + (nPacchi(r.o) === 1 ? '1 pacco' : nPacchi(r.o) + ' pacchi') : ''}</small></span><b>${fmtEuro(r.val)}</b></a>`).join('')}</div>${righe.length > 6 ? `<div class="gr-nota">e altri ${righe.length - 6}.</div>` : ''}` : '<div class="gr-vuoto">Nessun pacco pagato in questo periodo.</div>'}
    <div class="gr-nota">Sono già nel totale del Banco e nella Chiusura del giorno in cui sono stati pagati, ma non hanno righe nel Banco. <a href="#pacchi">Tutti i pacchi ›</a></div></section>`;
}
routes.cruscotto = () => {
  const n = numeriPeriodo(CRU), serie = entrate(), app = serie === 'app', mesi = CRU === 'anno';
  const [da, a] = periodo(CRU), punti = [], perMese = new Map();
  for (let d = isoToDate(da); todayISO(d) <= a; d.setDate(d.getDate() + 1)) {
    const iso = todayISO(d), v = valoreGiorno(iso, serie).val;
    if (mesi) perMese.set(iso.slice(0, 7), (perMese.get(iso.slice(0, 7)) || 0) + v);
    else punti.push({ val: v, etichetta: [1, 8, 15, 22, 29].includes(d.getDate()) ? String(d.getDate()) : '', chiuso: !v, nome: `${GIORNI_SETT[d.getDay()].slice(0, 3)} ${d.getDate()}`, oggi: iso === todayISO() });
  }
  if (mesi) {   // 12 colonne, una per mese, fino a questo (come nella pagina dei grafici)
    const t = new Date();
    for (let i = 11; i >= 0; i--) { const x = new Date(t.getFullYear(), t.getMonth() - i, 1), k = `${x.getFullYear()}-${pad(x.getMonth() + 1)}`, v = perMese.get(k) || 0;
      punti.push({ val: r2(v), etichetta: MESI[x.getMonth()].slice(0, 1).toUpperCase(), chiuso: !v, nome: MESI[x.getMonth()].slice(0, 3) + ' ' + String(x.getFullYear()).slice(2), oggi: i === 0 }); }
  }
  const ent = r2(punti.reduce((t, p) => t + p.val, 0)), conV = punti.filter(p => p.val > 0), media = conV.length ? ent / conV.length : null;
  const varP = pct(ent, confrontoPeriodo(CRU, serie)), titoloP = CRU === 'mese' ? nomeMese(da.slice(0, 7)) : CRU === 'scorso' ? nomeMese(da.slice(0, 7)) : 'ultimi 12 mesi';
  let html = `<div class="gr-periodi" role="group" aria-label="Periodo">${PERIODI_CRU2.map(([k, l]) => `<button type="button" data-act="cru-periodo" data-f="${k}" class="${CRU === k ? 'on' : ''}" aria-pressed="${CRU === k}">${l}</button>`).join('')}</div>`;
  const meseStorico = CRU === 'scorso' ? da.slice(0, 7) : todayISO().slice(0, 7);
  html += `<section class="gr-hero tocca" data-act="cru-storico" data-h="#cassa/${meseStorico}" aria-label="Incassi: tocca per lo Storico di cassa">
    <div class="gr-h-top"><span>Incassi · ${esc(titoloP)}</span><span class="gr-serie" role="group" aria-label="Cosa contare">${[['cassa', 'Cassa'], ['app', 'App']].map(([k, l]) => `<button type="button" data-act="entrate" data-m="${k}" class="${serie === k ? 'on' : ''}" aria-pressed="${serie === k}">${l}</button>`).join('')}</span></div>
    <div class="gr-h-num"><b>${euroG(ent)}</b>${chipVar(varP, '', true)}</div>
    <div class="gr-h-sub">${conV.length ? `${mesi ? (conV.length === 1 ? '1 mese' : conV.length + ' mesi') : (conV.length === 1 ? '1 giorno aperto' : conV.length + ' giorni aperti')} · media ${euroG(media)} ${mesi ? 'al mese' : 'al giorno'}` : 'Nessun incasso in questo periodo'}</div>
    ${varP != null ? `<div class="gr-h-sub2">${varP >= 0 ? '▲' : '▼'} ${Math.abs(varP)}% rispetto ${CRU === 'mese' ? 'al mese scorso fino allo stesso giorno' : CRU === 'scorso' ? 'al mese prima' : 'ai 12 mesi prima'}</div>` : ''}
    ${!app && n.senzaChiusura.length ? `<div class="gr-h-avviso">${n.senzaChiusura.length === 1 ? `Il ${fmtDate(n.senzaChiusura[0])} manca la chiusura` : `In ${n.senzaChiusura.length} giorni manca la chiusura`}: per ${n.senzaChiusura.length === 1 ? 'quel giorno' : 'quei giorni'} conta lo scansionato.</div>` : ''}
    ${ent > 0 ? `<div class="gr-h-grafico">${graficoColonne(punti, { scuro: true, media, etMedia: 'media ' + euroG(media), evidenzia: 'max', W: 330, H: 150 })}</div>` : ''}
    <a class="gr-h-link" href="#cassa/${meseStorico}">Storico ›</a>
  </section>`;
  // entrate e uscite (con le fatture o i pagamenti)
  if (conFatture() || conPagamenti()) {
    const usc = r2(n.acquisti + n.altreSpese), diff = r2(ent - usc), mx = Math.max(ent, usc, 1), w = v => (v / mx * 100).toFixed(1);
    html += `<section class="gr-card"><div class="gr-c-testa"><span><span class="gr-lab">Entrate e uscite</span><b class="gr-c-num ${diff < 0 ? 'neg' : 'pos'}">${diff >= 0 ? '+' : ''}${euroG(diff)}</b></span><small class="gr-c-sub">entrate meno uscite</small></div>
      <div class="gr-eu"><div class="gr-eu-r"><span>Entrate</span><b>${euroG(ent)}</b></div><div class="gr-eu-b"><i class="ent" style="width:${w(ent)}%"></i></div>
      <div class="gr-eu-r"><span>Uscite: ${conFatture() ? `<a href="#fatture">fatture <b class="amb">${euroG(n.acquisti)}</b></a> · ` : ''}<a href="#pagamenti">${conFatture() ? 'altre spese' : 'spese'} <b>${euroG(n.altreSpese)}</b></a></span></div>
      <div class="gr-eu-b">${n.acquisti ? `<i class="fat" style="width:${w(n.acquisti)}%"></i>` : ''}${n.altreSpese ? `<i class="spe" style="width:${w(n.altreSpese)}%"></i>` : ''}</div></div>
      <div class="gr-nota">Un'idea, non il bilancio: la merce comprata in questo periodo si vende anche dopo. Fatture e spese con IVA.</div></section>`;
  }
  // margine
  html += `<section class="gr-card"><span class="gr-lab">Margine sulle vendite scansionate</span>
    ${n.ricavo > 0 ? `<div class="gr-centro">${semicerchio(n.perc, { W: 200, H: 112, r: 80, s: 18 })}</div>
    <div class="gr-tre"><span><b class="verde">${euroG(n.margine)}</b><small>guadagno lordo</small></span><span><b>${euroG(n.ricavo)}</b><small>venduto senza IVA</small></span><span><b>${euroG(n.costo)}</b><small>costo della merce</small></span></div>` : '<div class="gr-vuoto">Nessuna vendita scansionata in questo periodo.</div>'}
    ${n.senzaCosto ? `<a class="gr-attenzione" href="#categorie">${n.senzaCosto === 1 ? '1 prodotto venduto non ha' : n.senzaCosto + ' prodotti venduti non hanno'} prezzo d'acquisto o IVA: fuori dal margine ›</a>` : ''}
    <div class="gr-nota">Con il ricarico del 50% il margine è circa il 33%; con il 40%, circa il 29%.</div></section>`;
  html += cartaPacchiCruscotto(da, a, titoloP);
  if (n.piuVenduti.length) html += `<section class="gr-card"><span class="gr-lab">Più venduti · ${esc(titoloP)}</span>${classifica(n.piuVenduti, n.scansionato)}</section>`;
  const vc = voci6(venditeCategorie(CRU).lista);
  if (vc.length) {
    const marg = vc.filter(v => v.perc != null).map(v => `${v.nome.toLowerCase()} ${fmtNum(v.perc)}%`).join(' · ');
    html += `<a class="gr-card" href="#categorie"><span class="gr-lab">Categorie · ${esc(titoloP)}</span><div class="gr-cat">${ciambella(vc, euroG(n.scansionato), mesi ? '12 mesi' : titoloP.split(' ')[0].toLowerCase())}${legendaCat(vc)}</div>
      ${marg ? `<div class="gr-nota">Margine: ${esc(marg)}</div>` : ''}<div class="gr-nota">Tocca per tutte le categorie e i grafici.</div></a>`;
  }
  html += `<div class="gr-bottoni"><a class="gr-bottone scuro" href="#riepilogo">Riepilogo</a><a class="gr-bottone" href="#merce">Merce</a></div>`;
  return { title: 'Cruscotto', html: `<div class="gr">${html}</div>`, back: '#home', tab: 'home' };
};
/* MERCE (dalla 1.42.0; prima in fondo al Cruscotto): valore in negozio, buttati, cucina, merce ferma */
routes.merce = () => {
  const n = numeriPeriodo(CRU), m = numeriMerce(), titoloP = (PERIODI_CRU2.find(x => x[0] === CRU) || [, ''])[1].toLowerCase();
  let html = `<div class="gr-periodi" role="group" aria-label="Periodo">${PERIODI_CRU2.map(([k, l]) => `<button type="button" data-act="cru-periodo" data-f="${k}" class="${CRU === k ? 'on' : ''}" aria-pressed="${CRU === k}">${l}</button>`).join('')}</div>`;
  html += `<div class="stats" style="grid-template-columns:1fr 1fr">
      <div class="stat"><b class="euro">${fmtEuro(m.valore)}</b><span>In negozio, al prezzo d'acquisto</span></div>
      <a class="stat ${n.sprechi ? 'red' : ''}" href="#sprechi"><b class="euro">${fmtEuro(n.sprechi)}</b><span>Buttati · ${n.nSprechi} · ${esc(titoloP)}</span></a>
      <a class="stat" href="#cucina" style="grid-column:1/-1"><b class="euro">${fmtEuro(n.valCucina)}</b><span>Usata in cucina (pasti, pane e dolci) · ${n.cucina.length} ${n.cucina.length === 1 ? 'volta' : 'volte'}</span></a></div>`;
  if (m.senzaPrezzo) html += `<div class="faint small">${m.senzaPrezzo === 1 ? '1 confezione non ha' : m.senzaPrezzo + ' confezioni non hanno'} prezzo d'acquisto: non ${m.senzaPrezzo === 1 ? 'è contata' : 'sono contate'} nel valore.</div>`;
  if (m.fermi.length) html += `<div class="section-title"><h2>Ferma da più di 60 giorni</h2><span class="count">${m.fermi.length} · ${fmtEuro(m.valoreFermi)}</span></div>
    <div class="list fermi">${m.fermi.slice(0, 30).map(x => `<a class="item" href="#prodotto/${encodeURIComponent(x.p.id)}"><div class="main"><div class="name">${esc(x.p.nome)}</div><div class="sub">${fq(x.p, r3(x.q))} · ${x.ultima ? 'ultima uscita ' + fmtDate(x.ultima) : 'mai venduto nell\'app'}</div></div><span class="prezzo">${x.val ? fmtEuro(r2(x.val)) : ''}</span></a>`).join('')}</div>
    <div class="faint small">Da valutare: metterli in vista, in sconto, o non riordinarli.</div>`;
  else html += '<div class="notice green"><span>Niente fermo da più di 60 giorni.</span></div>';
  return { title: 'Merce', html, back: '#cruscotto', tab: 'home' };
};

/* =========================================================
   RIEPILOGO DEL MESE per la contabilità (anche in Excel)
   ========================================================= */
const nomeMese = ym => { const [y, m] = ym.split('-').map(Number); const n = MESI[m - 1]; return n[0].toUpperCase() + n.slice(1) + ' ' + y; };
const meseVicino = (ym, d) => { const [y, m] = ym.split('-').map(Number); const x = new Date(y, m - 1 + d, 1); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}`; };
function datiRiepilogo(mese) {
  const dentro = d => !!d && d.slice(0, 7) === mese;
  const incassi = [...S.chiusure.values()].filter(c => dentro(c.data)).sort((a, b) => a.data.localeCompare(b.data));
  const perGiorno = new Map();
  for (const v of S.vendite.values()) if (dentro(v.data)) { const imp = importo(v); if (imp != null) perGiorno.set(v.data, (perGiorno.get(v.data) || 0) + imp); }
  const mancano = [...perGiorno.keys()].filter(d => !S.chiusure.has('c' + d)).sort().map(d => ({ data: d, scansionato: r2(perGiorno.get(d)) }));
  const fatture = (conFatture() ? [...S.fatture.values()] : []).filter(fa => dentro(fa.data)).sort((a, b) => a.data.localeCompare(b.data) || String(a.numero).localeCompare(String(b.numero)));
  const iva = new Map();
  let imponibile = 0, imposta = 0;
  for (const fa of fatture) for (const r of fa.riepilogo || []) {
    const k = r.aliquota != null && +r.aliquota > 0 ? fmtNum(+r.aliquota) + '%' : (r.natura ? '0% (' + r.natura + ')' : '0%');
    const e = iva.get(k) || { imponibile: 0, imposta: 0, al: +r.aliquota || 0 }, sg = segnoFattura(fa);
    e.imponibile += (+r.imponibile || 0) * sg; e.imposta += (+r.imposta || 0) * sg; iva.set(k, e);
    imponibile += (+r.imponibile || 0) * sg; imposta += (+r.imposta || 0) * sg;
  }
  const spese = (conPagamenti() ? [...S.spese.values()] : []).filter(sp => dentro(sp.scadenza)).sort((a, b) => a.scadenza.localeCompare(b.scadenza));
  const tutti = tuttiPagamenti();
  const pagati = tutti.filter(x => dentro(x.pagata)).sort((a, b) => a.pagata.localeCompare(b.pagata));
  const daPagare = tutti.filter(x => !x.pagata && dentro(x.data));
  const sprechi = [...S.sprechi.values()].filter(r => dentro(r.data) && perso(r)).sort((a, b) => a.data.localeCompare(b.data));
  const cucina = [...S.sprechi.values()].filter(r => dentro(r.data) && isCucina(r)).sort((a, b) => a.data.localeCompare(b.data) || a.creato - b.creato);
  return {
    cucina, totCucina: r2(cucina.reduce((t, r) => t + (valoreCucina(r) || 0), 0)),
    scansionatiGiorni: [...perGiorno].sort((a, b) => a[0].localeCompare(b[0])).map(([data, imp]) => ({ data, imp: r2(imp), c: S.chiusure.get('c' + data) || null })),
    mese, incassi, mancano, totIncassi: r2(incassi.reduce((t, c) => t + (+c.incasso || 0), 0)), totFrutta: r2(incassi.reduce((t, c) => t + (+c.frutta || 0), 0)),
    fatture, iva: [...iva.entries()].sort((a, b) => a[1].al - b[1].al), imponibile: r2(imponibile), imposta: r2(imposta),
    totFatture: r2(fatture.reduce((t, fa) => t + (+fa.totale || 0) * segnoFattura(fa), 0)),
    spese, totSpese: r2(spese.reduce((t, sp) => t + (+sp.importo || 0), 0)),
    pagati, totPagati: totale(pagati), daPagare, totDaPagare: totale(daPagare),
    sprechi, totSprechi: r2(sprechi.reduce((t, r) => t + (valoreSpreco(r) || 0), 0))
  };
}
routes.riepilogo = arg => {
  const oggiM = todayISO().slice(0, 7), mese = /^\d{4}-\d{2}$/.test(arg || '') && arg <= oggiM ? arg : oggiM;
  const NUM = ['Incasso', 'Scansionato', 'Frutta e verdura', 'Totale', 'Imponibile', 'IVA', 'Importo', 'Margine'];
  const app = entrate() === 'app';
  const d = datiRiepilogo(mese), t = (l, testa) => `<table class="tab"><thead><tr>${testa.map(h => `<th${NUM.includes(h) ? ' class="n"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${l}</tbody></table>`;
  let html = `<div class="mese-nav"><a class="btn small" href="#riepilogo/${meseVicino(mese, -1)}" aria-label="Mese prima">‹</a><h2>${nomeMese(mese)}</h2>${mese < oggiM ? `<a class="btn small" href="#riepilogo/${meseVicino(mese, 1)}" aria-label="Mese dopo">›</a>` : '<span class="btn small" style="visibility:hidden">›</span>'}</div>
    ${sceltaEntrate()}
    <div class="card"><dl class="kv riep">
      ${app ? `<dt><b>Scansionati nell'app</b></dt><dd><b>${fmtEuro(venditeMese(mese).totale)}</b></dd><dt>Incassi (dalla cassa)</dt><dd>${fmtEuro(d.totIncassi)}</dd>`
        : `<dt>Incassi (dalla cassa)</dt><dd>${fmtEuro(d.totIncassi)}</dd>`}
      ${d.totFrutta ? `<dt>di cui frutta e verdura</dt><dd>${fmtEuro(d.totFrutta)}</dd>` : ''}
      ${conFatture() ? `<dt>Fatture dei fornitori</dt><dd>${fmtEuro(d.totFatture)}</dd>
      <dt>di cui IVA</dt><dd>${fmtEuro(d.imposta)}</dd>` : ''}
      ${conPagamenti() || conFatture() ? `${conPagamenti() ? `<dt>${nomeSpese()}</dt><dd>${fmtEuro(d.totSpese)}</dd>` : ''}
      <dt>Pagato nel mese</dt><dd>${fmtEuro(d.totPagati)}</dd>
      <dt>Ancora da pagare (scadenze del mese)</dt><dd class="${d.daPagare.length ? 'arancio' : ''}">${fmtEuro(d.totDaPagare)}</dd>` : app ? '' : `<dt>Venduto nell'app (scansionato)</dt><dd>${fmtEuro(venditeMese(mese).totale)}</dd>`}
      <dt>Merce buttata (al costo)</dt><dd>${fmtEuro(d.totSprechi)}</dd>
      <dt>Merce usata in cucina (al costo)</dt><dd>${fmtEuro(d.totCucina)}</dd></dl>
      <button class="btn primary block" type="button" data-act="riep-excel" data-m="${mese}">Scarica in Excel</button></div>`;
  if (app) {   // giorno per giorno: lo scansionato, e accanto l'incasso della cassa se c'è
    html += `<div class="section-title"><h2>Scansionati</h2><span class="count">${fmtEuro(venditeMese(mese).totale)}</span></div>`;
    html += d.scansionatiGiorni.length ? t(d.scansionatiGiorni.map(x => `<tr><td>${fmtDate(x.data)}</td><td class="n">${fmtEuro(x.imp)}</td><td class="n faint">${x.c ? fmtEuro(x.c.incasso) : '–'}</td></tr>`).join(''), ['Giorno', 'Scansionato', 'Incasso']) : '<div class="empty">Nessuna vendita scansionata in questo mese.</div>';
  } else {
  html += `<div class="section-title"><h2>Incassi</h2><span class="count">${fmtEuro(d.totIncassi)}</span></div>`;
  html += d.incassi.length ? t(d.incassi.map(c => `<tr><td>${fmtDate(c.data)}</td><td class="n">${fmtEuro(c.incasso)}</td><td class="n faint">${c.frutta ? fmtEuro(c.frutta) : ''}</td></tr>`).join(''), ['Giorno', 'Incasso', 'Frutta e verdura']) : '<div class="empty">Nessuna chiusura di cassa in questo mese.</div>';
  if (d.mancano.length) html += `<div class="notice"><span>Manca la chiusura: ${d.mancano.map(x => `${fmtDate(x.data)} (scansionati ${fmtEuro(x.scansionato)})`).join(', ')}. Scrivi l'incasso nello storico di cassa.</span></div>`;
  }
  html += `<a class="btn ghost block" href="#cassa/${mese}">Correggi gli incassi: storico di cassa</a>`;
  if (conFatture()) html += `<div class="section-title"><h2>Fatture dei fornitori</h2><span class="count">${d.fatture.length}</span></div>` + (d.fatture.length ? t(d.fatture.map(fa => { const sg = segnoFattura(fa); const imp = (fa.riepilogo || []).reduce((x, r) => x + (+r.imponibile || 0), 0) * sg; return `<tr><td>${fmtDate(fa.data)}</td><td><a href="#fattura/${encodeURIComponent(fa.id)}">${esc(nomeFornFattura(fa))}</a><div class="faint">${fa.tipo === 'TD04' ? 'nota di credito ' : 'n. '}${esc(fa.numero)}</div></td><td class="n">${fmtEuro(fa.totale * sg)}<div class="faint">impon. ${fmtEuro(r2(imp))}</div></td></tr>`; }).join(''), ['Data', 'Fornitore', 'Totale']) : '<div class="empty">Nessuna fattura in questo mese.</div>');
  if (d.iva.length) html += `<div class="section-title"><h2>IVA sugli acquisti</h2></div>` + t(d.iva.map(([k, e]) => `<tr><td>${k}</td><td class="n">${fmtEuro(r2(e.imponibile))}</td><td class="n">${fmtEuro(r2(e.imposta))}</td></tr>`).join('') + `<tr class="tot"><td>Totale</td><td class="n">${fmtEuro(d.imponibile)}</td><td class="n">${fmtEuro(d.imposta)}</td></tr>`, ['Aliquota', 'Imponibile', 'IVA']);
  if (conPagamenti()) html += `<div class="section-title"><h2>${nomeSpese()}</h2><span class="count">${fmtEuro(d.totSpese)}</span></div>` + (d.spese.length ? t(d.spese.map(sp => `<tr><td>${fmtDate(sp.scadenza)}</td><td>${esc(sp.descrizione)}${sp.pagata ? '' : ' <span class="tag warn">da pagare</span>'}</td><td class="n">${fmtEuro(sp.importo)}</td></tr>`).join(''), ['Scadenza', 'Spesa', 'Importo']) : '<div class="empty">Nessuna spesa in questo mese. Si aggiungono in Pagamenti.</div>');
  if (conPagamenti() || conFatture()) html += `<div class="section-title"><h2>Pagamenti fatti</h2><span class="count">${fmtEuro(d.totPagati)}</span></div>` + (d.pagati.length ? t(d.pagati.map(x => `<tr><td>${fmtDate(x.pagata)}</td><td>${esc(x.nome)}<div class="faint">${x.k === 'f' ? 'fattura ' + esc(x.fa.numero) : 'spesa'}</div></td><td class="n">${fmtEuro(x.importo)}</td></tr>`).join(''), ['Pagato il', 'A chi', 'Importo']) : '<div class="empty">Nessun pagamento segnato in questo mese.</div>');
  const vm = venditeMese(mese).lista.filter(e => e.imp);
  html += `<div class="section-title"><h2>Venduto per categoria</h2><span class="count">${fmtEuro(venditeMese(mese).totale)}</span></div>` + (vm.length ? t(vm.map(e => `<tr><td><a href="#categoria/${encodeURIComponent(e.nome)}">${esc(e.nome)}</a><div class="faint">${qtaCat(e)}</div></td><td class="n">${e.perc != null ? fmtNum(e.perc) + '%' : ''}</td><td class="n">${fmtEuro(e.imp)}</td></tr>`).join(''), ['Categoria', 'Margine', 'Importo']) : '<div class="empty">Nessuna vendita scansionata in questo mese.</div>');
  if (conFatture()) html += `<div class="faint small" style="text-align:center">L'IVA delle vendite è nel riepilogo dei corrispettivi della cassa.</div>`;
  return { title: 'Riepilogo del mese', html, back: '#cruscotto', tab: 'home' };
};

/* --- Excel (.xlsx) senza librerie: un archivio zip di file xml --- */
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function creaZip(files, tipo) {
  const enc = new TextEncoder(), parti = [], centrale = []; let off = 0;
  for (const f of files) {
    const nome = enc.encode(f.nome), dati = typeof f.dati === 'string' ? enc.encode(f.dati) : f.dati, crc = crc32(dati), n = dati.length;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(12, 0x21, true);
    h.setUint32(14, crc, true); h.setUint32(18, n, true); h.setUint32(22, n, true); h.setUint16(26, nome.length, true);
    parti.push(new Uint8Array(h.buffer), nome, dati);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(14, 0x21, true);
    c.setUint32(16, crc, true); c.setUint32(20, n, true); c.setUint32(24, n, true); c.setUint16(28, nome.length, true); c.setUint32(42, off, true);
    centrale.push(new Uint8Array(c.buffer), nome);
    off += 30 + nome.length + n;
  }
  const lenC = centrale.reduce((t, x) => t + x.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, lenC, true); e.setUint32(16, off, true);
  return new Blob([...parti, ...centrale, new Uint8Array(e.buffer)], { type: tipo || 'application/zip' });
}
const xmlEsc = s => String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const colonna = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = (i - m - 1) / 26; } return s; };
const serialeData = iso => { const [y, m, d] = iso.split('-').map(Number); return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000; };
/* celle: testo, numero, {e: euro}, {et: euro in grassetto}, {d: data}, {t: titolo in grassetto}, {c: riga di categoria}, {h: titolo grande} */
function cellaXml(v, ref) {
  if (v == null || v === '') return '';
  const testo = (x, st) => `<c r="${ref}"${st ? ` s="${st}"` : ''} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(x)}</t></is></c>`;
  if (typeof v === 'number') return isFinite(v) ? `<c r="${ref}"><v>${v}</v></c>` : '';
  if (typeof v === 'string') return testo(v);
  if ('e' in v) return v.e == null || isNaN(v.e) ? '' : `<c r="${ref}" s="1"><v>${r2(v.e)}</v></c>`;
  if ('et' in v) return v.et == null || isNaN(v.et) ? '' : `<c r="${ref}" s="4"><v>${r2(v.et)}</v></c>`;
  if ('d' in v) return v.d ? `<c r="${ref}" s="2"><v>${serialeData(v.d)}</v></c>` : '';
  if ('t' in v) return testo(v.t, 3);
  if ('c' in v) return v.c ? testo(v.c, 5) : `<c r="${ref}" s="5"/>`;
  if ('h' in v) return testo(v.h, 6);
  return '';
}
const STILI_XLSX = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/></numFmts>' +
  '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDEE8D8"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
function creaXlsx(fogli) {
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', NR = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', TESTA = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const files = [
    { nome: '[Content_Types].xml', dati: `${TESTA}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${fogli.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { nome: '_rels/.rels', dati: `${TESTA}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${NR}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { nome: 'xl/workbook.xml', dati: `${TESTA}<workbook xmlns="${NS}" xmlns:r="${NR}"><sheets>${fogli.map((f, i) => `<sheet name="${xmlEsc(f.nome)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${fogli.some(f => f.stampa && f.blocca) ? `<definedNames>${fogli.map((f, i) => f.stampa && f.blocca ? `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${xmlEsc(f.nome.replace(/'/g, "''"))}'!$${f.blocca}:$${f.blocca}</definedName>` : '').join('')}</definedNames>` : ''}</workbook>` },
    { nome: 'xl/_rels/workbook.xml.rels', dati: `${TESTA}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${fogli.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${NR}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${fogli.length + 1}" Type="${NR}/styles" Target="styles.xml"/></Relationships>` },
    { nome: 'xl/styles.xml', dati: STILI_XLSX }
  ];
  fogli.forEach((f, i) => {
    const vista = f.blocca ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${f.blocca}" topLeftCell="A${f.blocca + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : '';
    const cols = f.larghezze ? `<cols>${f.larghezze.map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
    const rows = f.righe.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => cellaXml(v, colonna(ci) + (ri + 1))).join('')}</row>`).join('');
    files.push({ nome: `xl/worksheets/sheet${i + 1}.xml`, dati: `${TESTA}<worksheet xmlns="${NS}">${f.stampa ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : ''}${vista}${cols}<sheetData>${rows}</sheetData>${f.stampa ? '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>' : ''}</worksheet>` });
  });
  return creaZip(files, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
function fogliRiepilogo(mese) {
  const fogli = tuttiFogli(mese);
  return fogli.filter(f => (conFatture() || (f.nome !== 'Fatture' && f.nome !== 'IVA acquisti')) && (conPagamenti() || (f.nome !== nomeSpese())) && (conPagamenti() || conFatture() || f.nome !== 'Pagamenti'));
}
function tuttiFogli(mese) {
  const d = datiRiepilogo(mese), T = x => ({ t: x }), E = x => ({ e: x }), D = x => ({ d: x });
  const neg = settings().negozio;
  return [
    { nome: 'Riepilogo', larghezze: [38, 16], righe: [
      [T(`${neg} – ${nomeMese(mese)}`)], [],
      ['Incassi (dalla cassa)', E(d.totIncassi)], ['di cui frutta e verdura', E(d.totFrutta)],
      ...(conFatture() ? [['Fatture dei fornitori (totale)', E(d.totFatture)], ['Fatture: imponibile', E(d.imponibile)], ['Fatture: IVA', E(d.imposta)]] : []),
      ...(conPagamenti() ? [[nomeSpese(), E(d.totSpese)]] : []), ...(conPagamenti() || conFatture() ? [['Pagato nel mese', E(d.totPagati)], ['Ancora da pagare (scadenze del mese)', E(d.totDaPagare)]] : []),
      ['Venduto nell\'app (scansionato)', E(venditeMese(mese).totale)],
      ['Merce buttata (al costo)', E(d.totSprechi)], ['Merce usata in cucina (al costo)', E(d.totCucina)], [],
      [d.mancano.length ? `Mancano le chiusure di ${d.mancano.length} giorni: vedi il foglio Incassi.` : ''],
      [`Preparato dall'app Magazzino il ${fmtDate(todayISO())}.`]] },
    { nome: 'Incassi', larghezze: [12, 16, 18, 22, 14, 34], righe: [
      ['Giorno', 'Incasso cassa', 'Frutta e verdura', 'Scansionato nell\'app', 'Differenza', 'Nota'].map(T),
      ...[...d.incassi.map(c => ({ data: c.data, c })), ...d.mancano.map(x => ({ data: x.data, x }))].sort((a, b) => a.data.localeCompare(b.data)).map(r => r.c
        ? [D(r.c.data), E(r.c.incasso), E(r.c.frutta), E(r.c.scansionato), E(r.c.differenza), '']
        : [D(r.x.data), '', '', E(r.x.scansionato), '', 'manca la chiusura: scrivi l\'incasso della cassa']),
      [T('Totale'), { et: d.totIncassi }, { et: d.totFrutta }]] },
    { nome: 'Fatture', larghezze: [12, 30, 16, 16, 16, 14, 14, 14, 14, 20], righe: [
      ['Data', 'Fornitore', 'Partita IVA', 'Numero', 'Tipo', 'Imponibile', 'IVA', 'Totale', 'Scadenza', 'Pagata il'].map(T),
      ...d.fatture.map(fa => { const sg = segnoFattura(fa), rp = fa.riepilogo || [], p0 = (fa.pagamenti || [])[0] || {};
        return [D(fa.data), nomeFornFattura(fa), fa.fornitore.piva || '', String(fa.numero), NOMI_TIPO[fa.tipo] || fa.tipo, E(rp.reduce((t, r) => t + (+r.imponibile || 0), 0) * sg), E(rp.reduce((t, r) => t + (+r.imposta || 0), 0) * sg), E(fa.totale * sg), D(p0.scadenza), D(p0.pagata)]; }),
      [T('Totale'), '', '', '', '', { et: d.imponibile }, { et: d.imposta }, { et: d.totFatture }]] },
    { nome: 'IVA acquisti', larghezze: [16, 16, 16], righe: [
      ['Aliquota', 'Imponibile', 'IVA'].map(T), ...d.iva.map(([k, e]) => [k, E(e.imponibile), E(e.imposta)]), [T('Totale'), { et: d.imponibile }, { et: d.imposta }]] },
    { nome: nomeSpese(), larghezze: [12, 30, 14, 12, 16, 16, 30], righe: [
      ['Scadenza', 'Spesa', 'Importo', 'Pagata il', 'Come', 'Si ripete', 'Note'].map(T),
      ...d.spese.map(sp => [D(sp.scadenza), sp.descrizione, E(sp.importo), D(sp.pagata), sp.modalita || '', nomeRipeti(sp.ripeti), sp.note || '']),
      [T('Totale'), '', { et: d.totSpese }]] },
    { nome: 'Pagamenti', larghezze: [12, 30, 26, 14, 12], righe: [
      ['Pagato il', 'A chi', 'Cosa', 'Importo', 'Scadenza'].map(T),
      ...d.pagati.map(x => [D(x.pagata), x.nome, x.k === 'f' ? 'fattura ' + x.fa.numero : 'spesa', E(x.importo), D(x.data)]),
      [T('Totale'), '', '', { et: d.totPagati }], [],
      [T('Ancora da pagare (scadenze del mese)')],
      ...d.daPagare.map(x => [D(x.data), x.nome, x.k === 'f' ? 'fattura ' + x.fa.numero : 'spesa', E(x.importo)])] },
    { nome: 'Categorie', larghezze: [30, 16, 22, 16, 12], righe: [
      ['Categoria', 'Venduto', 'Quantità', 'Margine', 'Margine %'].map(T),
      ...venditeMese(mese).lista.filter(e => e.imp).map(e => [e.nome, E(e.imp), qtaCat(e), E(r2(e.ricavo - e.costo)), e.perc != null ? e.perc : '']),
      [], ['Vendite scansionate al banco; margine sul prezzo senza IVA, con il prezzo d\'acquisto di oggi.']] },
    { nome: 'Merce buttata', larghezze: [12, 34, 14, 22, 14], righe: [
      ['Giorno', 'Prodotto', 'Quantità', 'Motivo', 'Valore (costo)'].map(T),
      ...d.sprechi.map(r => { const p = prodotto(r.prodottoId); return [D(r.data), p ? p.nome : '?', p && isSfuso(p) ? fmtSf(p, r.qta) : r.qta, r.motivo, E(valoreSpreco(r))]; }),
      [T('Totale'), '', '', '', { et: d.totSprechi }]] },
    { nome: 'Cucina', larghezze: [12, 34, 14, 16], righe: [
      ['Giorno', 'Prodotto', 'Quantità', 'Valore (costo)'].map(T),
      ...d.cucina.map(r => [D(r.data), nomeUso(r), r.sfuso ? qtaUso(r) : r.qta, E(valoreCucina(r))]),
      [T('Totale'), '', '', { et: d.totCucina }], [], ['Merce presa dagli scaffali per i pasti o per fare pane e dolci.']] }
  ];
}
/* =========================================================
   LISTINI IN EXCEL (dalla 1.16.0): un foglio per fornitore, dentro i prodotti divisi per categoria.
   Prezzi per la stessa unità sulla riga: a pezzo, o al kg / all'etto / al litro per lo sfuso.
   ========================================================= */
function nomeFoglio(nome, usati) {
  const base = String(nome || '').replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31).trim() || 'Fornitore';
  let n = base, k = 2;
  while (usati.has(n.toLowerCase()) || n.toLowerCase() === 'history') { const suf = ` (${k++})`; n = base.slice(0, 31 - suf.length).trim() + suf; }
  usati.add(n.toLowerCase()); return n;
}
const unitaListino = p => aKg(p) ? 'pezzo (acquisto al kg)' : !isSfuso(p) ? 'pezzo' : ({ kg: 'kg', etto: 'etto', l: 'litro' }[unitaDi(p)] || 'kg');
const ordineCat = c => c === SENZA_CAT ? 999 : CATEGORIE_BASE.includes(c) ? CATEGORIE_BASE.indexOf(c) : 100;
function rigaListino(p) {
  const ven = prezzoVendita(p);
  const formato = [p.formato || '', isSfuso(p) ? 'sfuso' + (p.pesoSacco ? `, ${nomeSacco(p)} da ${fmtSf(p, p.pesoSacco)}` : '') : sfusoPezzi(p) ? 'sfuso a pezzo' : ''].filter(Boolean).join(' · ');
  return [p.nome, formato, (p.codici || []).join(', '), unitaListino(p), { e: p.prezzoAcquisto != null ? perUnita(p, p.prezzoAcquisto) : null },
    p.iva != null ? +p.iva : '', p.prezzoAcquisto != null && p.prezzoManuale == null ? (+p.ricarico || 50) : '', { e: ven != null ? perUnita(p, ven) : null },
    p.prezzoManuale != null ? 'scritto a mano' : ven != null ? 'calcolato' : 'manca', p.note || ''];
}
function fogliListini(soloId = null) {
  const per = new Map();
  for (const p of S.prodotti.values()) {
    const fid = p.fornitoreId && S.fornitori.has(p.fornitoreId) ? p.fornitoreId : '';
    if (soloId != null && fid !== soloId) continue;
    if (!per.has(fid)) per.set(fid, []); per.get(fid).push(p);
  }
  const forn = [...per.keys()].sort((a, b) => (a === '') - (b === '') || nomeForn(a).localeCompare(nomeForn(b), 'it'));
  const oggi = fmtDate(todayISO()), neg = settings().negozio, conIndice = soloId == null && per.size > 1, usati = new Set(conIndice ? ['fornitori'] : []), fogli = [];
  const TESTA = ['Prodotto', 'Formato', 'Codice a barre', 'Unità', 'Acquisto € (senza IVA)', 'IVA %', 'Ricarico %', 'Vendita € (con IVA)', 'Prezzo di vendita', 'Note'];
  for (const fid of forn) {
    const f = fornitore(fid), prodotti = per.get(fid), cats = new Map();
    for (const p of prodotti) { const c = catDi(p) || SENZA_CAT; if (!cats.has(c)) cats.set(c, []); cats.get(c).push(p); }
    const righe = [[{ h: `Listino ${nomeForn(fid)}` }], [`${neg} · prodotti nell'app al ${oggi} · ${prodotti.length} ${prodotti.length === 1 ? 'prodotto' : 'prodotti'} in ${cats.size} ${cats.size === 1 ? 'categoria' : 'categorie'}`], [], TESTA.map(t => ({ t }))];
    for (const c of [...cats.keys()].sort((a, b) => ordineCat(a) - ordineCat(b) || a.localeCompare(b, 'it'))) {
      const l = cats.get(c).sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
      righe.push([{ c: `${c} · ${l.length}` }, ...TESTA.slice(1).map(() => ({ c: '' }))], ...l.map(rigaListino), []);
    }
    righe.push(['Prezzi per unità: a pezzo, oppure al kg, all\'etto o al litro per lo sfuso. Vendita: il prezzo scritto a mano, se c\'è, altrimenti quello calcolato da acquisto, ricarico e IVA.']);
    fogli.push({ nome: nomeFoglio(nomeForn(fid), usati), larghezze: [42, 22, 16, 8, 20, 7, 10, 19, 16, 40], blocca: 4, stampa: true, righe, fid, f, n: prodotti.length, nCat: cats.size });
  }
  if (!conIndice) return fogli;
  const indice = { nome: 'Fornitori', larghezze: [34, 24, 10, 11, 18, 30, 30, 18], blocca: 4, stampa: true, righe: [
    [{ h: 'Listini dei fornitori' }], [`${neg} · ${oggi} · un foglio per fornitore, dentro divisi per categoria`], [],
    ['Fornitore', 'Foglio', 'Prodotti', 'Categorie', 'Telefono', 'Email', 'Sito', 'Come si ordina'].map(t => ({ t })),
    ...fogli.map(x => [nomeForn(x.fid), x.nome, x.n, x.nCat, x.f ? x.f.telefono || '' : '', x.f ? x.f.email || '' : '', x.f ? x.f.sito || '' : '', x.f ? METODI[x.f.metodo || ''] || '' : '']),
    [], [{ t: 'Totale' }, '', fogli.reduce((t, x) => t + x.n, 0)]] };
  return [indice, ...fogli];
}
async function listiniExcel(soloId = null) {
  const fogli = fogliListini(soloId);
  if (!fogli.length) { toast('Nessun prodotto da mettere nel listino', { err: true }); return; }
  const slug = x => x.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  const nome = soloId != null ? `listino-${slug(nomeForn(soloId)) || 'fornitore'}-${todayISO()}.xlsx` : `listini-fornitori-${todayISO()}.xlsx`;
  avvisoFile(await mandaFile(creaXlsx(fogli), nome, soloId != null ? 'Listino ' + nomeForn(soloId) : 'Listini dei fornitori'), nome);
}
/* un file da mettere su Drive o aprire con Excel: si condivide se il telefono lo permette, altrimenti va nei Download */
async function mandaFile(blob, nome, titolo) {
  const file = new File([blob], nome, { type: blob.type });
  let ok = false;
  try { ok = !!(navigator.canShare && navigator.canShare({ files: [file] })); } catch (e) { }
  if (ok) {
    try { await navigator.share({ files: [file], title: titolo }); return 'condiviso'; }
    catch (e) { if (e && e.name === 'AbortError') return 'annullato'; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  return 'scaricato';
}
async function riepilogoExcel(mese) {
  const blob = creaXlsx(fogliRiepilogo(mese));
  const nome = `riepilogo-${mese}-${settings().negozio.replace(/[^A-Za-z0-9]+/g, '-')}.xlsx`;
  avvisoFile(await mandaFile(blob, nome, 'Riepilogo ' + nomeMese(mese)), nome);
}
function avvisoFile(r, nome) {
  if (r === 'scaricato') openModal(`${mhead('Excel salvato nei Download')}
    <p>Il file <b>${esc(nome)}</b> è nella cartella <b>Download</b>.</p>
    <p class="muted small">Si apre con Excel o Fogli Google. Per metterlo su Drive: app <b>Drive</b> → account del negozio → <b>+</b> → <b>Carica</b> → Download → il file.</p>
    <button class="btn primary block" type="button" data-act="close-modal">Ho capito</button>`);
  else if (r === 'annullato') toast('Excel non salvato', { err: true });
}

/* =========================================================
   STORICO DI CASSA: gli incassi giorno per giorno, da correggere o cancellare
   ========================================================= */
const GIORNI_SETT = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
const nomeGiorno = iso => { const d = isoToDate(iso), s = GIORNI_SETT[d.getDay()]; return `${s[0].toUpperCase() + s.slice(1)} ${d.getDate()} ${MESI[d.getMonth()]}`; };
const scansionatoDel = data => r2(venditeDel(data).reduce((t, v) => t + (importo(v) || 0), 0));
routes.cassa = arg => {
  const oggiM = todayISO().slice(0, 7), mese = /^\d{4}-\d{2}$/.test(arg || '') && arg <= oggiM ? arg : oggiM;
  const giorni = new Set([...S.chiusure.values()].filter(c => (c.data || '').slice(0, 7) === mese).map(c => c.data));
  for (const v of S.vendite.values()) if ((v.data || '').slice(0, 7) === mese) giorni.add(v.data);
  const lista = [...giorni].sort().reverse(), chiuse = lista.map(d => S.chiusure.get('c' + d)).filter(Boolean);
  const tot = r2(chiuse.reduce((t, c) => t + (+c.incasso || 0), 0));
  const prime = primeSpeseTessere(), tess = new Map(lista.map(d => [d, tessereDel(d, prime)]));
  if (syncAttiva()) setTimeout(() => aggiornaNumeriApp(), 0);
  const cliMese = new Set([...tess.values()].flatMap(t => t.codici)).size, speseMese = [...tess.values()].reduce((n, t) => n + t.spese.length, 0);
  const nuoveMese = [...prime.values()].filter(d => d.slice(0, 7) === mese).length;
  let html = `<div class="mese-nav"><a class="btn small" href="#cassa/${meseVicino(mese, -1)}" aria-label="Mese prima">‹</a><h2>${nomeMese(mese)}</h2>${mese < oggiM ? `<a class="btn small" href="#cassa/${meseVicino(mese, 1)}" aria-label="Mese dopo">›</a>` : '<span class="btn small" style="visibility:hidden">›</span>'}</div>
    <div class="stats" style="grid-template-columns:1fr 1fr"><div class="stat green"><b class="euro">${fmtEuro(tot)}</b><span>Incassi del mese</span></div>
      <div class="stat"><b class="euro">${chiuse.length ? fmtEuro(r2(tot / chiuse.length)) : '–'}</b><span>Media al giorno · ${chiuse.length} ${chiuse.length === 1 ? 'giorno' : 'giorni'}</span></div></div>
    <div class="stats" style="grid-template-columns:1fr 1fr" id="cassaTessere"><div class="stat green"><b>${cliMese}</b><span>Clienti con la tessera nel mese${nuoveMese ? ` · ${nuoveMese} nuovi` : ''}</span></div>
      <div class="stat"><b>${speseMese}</b><span>${speseMese === 1 ? 'Spesa' : 'Spese'} con la tessera</span></div></div>
    ${syncAttiva() ? `<div class="stats" style="grid-template-columns:1fr 1fr" id="cassaIscritti" data-m="${mese}">${htmlIscrittiMese(mese)}</div>` : ''}
    <button class="btn block" type="button" data-act="cassa-nuova" data-m="${mese}">+ Scrivi l'incasso di un giorno</button>`;
  html += lista.length ? `<div class="list">${lista.map(d => {
    const c = S.chiusure.get('c' + d), sc = scansionatoDel(d), t = tess.get(d);
    const cli = t && t.clienti ? `tessera: ${t.clienti} ${t.clienti === 1 ? 'cliente' : 'clienti'}` : '';
    const sotto = c ? [c.frutta ? 'frutta e verdura ' + fmtEuro(c.frutta) : '', sc ? 'scansionato ' + fmtEuro(sc) : '', cli].filter(Boolean).join(' · ') : [`manca la chiusura · scansionati ${fmtEuro(sc)}`, cli].filter(Boolean).join(' · ');
    return `<button class="item" type="button" data-act="cassa-mod" data-d="${d}"><div class="main"><div class="name">${nomeGiorno(d)}</div><div class="sub ${c ? '' : 'arancio'}">${sotto}</div></div><span class="prezzo">${c ? fmtEuro(c.incasso) : '–'}</span><span class="chev">›</span></button>`;
  }).join('')}</div>` : '<div class="empty">Nessun incasso in questo mese.</div>';
  html += `<div class="faint small" style="text-align:center">Tocca un giorno per correggere l'incasso o cancellarlo.</div>`;
  return { title: 'Storico di cassa', html, back: '#cruscotto', tab: 'banco' };
};
function cassaModal(data, mese) {
  const c = data ? S.chiusure.get('c' + data) : null, oggi = todayISO();
  const proposta = mese && mese < oggi.slice(0, 7) ? `${mese}-01` : oggi;
  openModal(`${mhead(data ? nomeGiorno(data) : 'Incasso di un giorno')}
    ${data ? '' : `<label class="field">Giorno<input type="date" id="caData" max="${oggi}" value="${proposta}"></label>`}
    <label class="field">Incasso totale €<input type="text" inputmode="decimal" id="caInc" value="${c ? fmtImporto(c.incasso) : ''}" autocomplete="off" placeholder="es. 612,40"></label>
    <label class="field">Di cui frutta e verdura non scansionata € <span class="hint">se la scansionate al Banco, o la cassa non lo separa, lascia vuoto</span><input type="text" inputmode="decimal" id="caFr" value="${c && c.frutta != null ? fmtImporto(c.frutta) : ''}" autocomplete="off"></label>
    ${data ? `<div class="faint small">Scansionato nell'app quel giorno: ${fmtEuro(scansionatoDel(data))}${venditeDel(data).length ? ` (${venditeDel(data).length} ${venditeDel(data).length === 1 ? 'vendita' : 'vendite'})` : ''}</div>` : ''}
    <button class="btn primary block" type="button" data-x="ok">Salva</button>
    ${c ? `<button class="btn danger block" type="button" data-x="del">Cancella l'incasso di questo giorno</button>` : ''}
`, b => {
    b.querySelector('[data-x=ok]').onclick = async () => {
      const d = data || b.querySelector('#caData').value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d > oggi) { toast('Scegli un giorno, al massimo oggi', { err: true }); return; }
      const inc = parseNum(b.querySelector('#caInc').value), fr = parseNum(b.querySelector('#caFr').value);
      if (inc == null || inc < 0) { toast('Scrivi l\'incasso della cassa', { err: true }); return; }
      const prima = S.chiusure.get('c' + d), sc = scansionatoDel(d);
      await save('chiusure', { ...(prima || {}), id: 'c' + d, data: d, incasso: r2(inc), frutta: fr == null ? null : r2(fr), scansionato: sc, differenza: r2(sc - (inc - (fr || 0))), creato: prima ? prima.creato : Date.now(), modificato: Date.now() });
      CH = null; closeModal(); render();
      setTimeout(() => toast(`Incasso del ${fmtDate(d)} salvato`), 120);
    };
    const del = b.querySelector('[data-x=del]');
    if (del) del.onclick = async () => {
      const prima = { ...c };
      await remove('chiusure', c.id); CH = null; closeModal(); render();
      setTimeout(() => toast(`Incasso del ${fmtDate(data)} cancellato`, { action: { label: 'Annulla', run: async () => { await save('chiusure', prima); CH = null; render(); } } }), 120);
    };
  });
}

/* =========================================================
   CATEGORIE: cosa si vende di più e di meno, con i grafici
   - la categoria è un campo libero del prodotto; c'è un elenco di base
   - "Proponi dal nome" la scrive per i prodotti che non ce l'hanno (si può annullare)
   ========================================================= */
const CATEGORIE_BASE = ['Frutta e verdura', 'Pasta', 'Riso e cereali', 'Farine, lieviti e preparati', 'Legumi', 'Frutta secca e semi',
  'Pane, crackers e snack salati', 'Biscotti e dolci', 'Cioccolato e caramelle', 'Miele, confetture e creme', 'Latte, formaggi e uova',
  'Salumi e carne', 'Pesce', 'Gastronomia e pasta fresca', 'Sughi, conserve e sottoli', 'Olio, aceto e condimenti', 'Spezie, sale e brodi',
  'Caffè, tè e tisane', 'Bevande e succhi', 'Vino, birra e liquori', 'Zucchero e dolcificanti', 'Detersivi e casa', 'Cura della persona', 'Altro'];
const SENZA_CAT = 'Senza categoria';
const catDi = p => (p && p.categoria || '').trim();
const categorieUsate = () => [...new Set([...CATEGORIE_BASE, ...[...S.prodotti.values()].map(catDi).filter(Boolean)])].sort((a, b) => a.localeCompare(b, 'it'));
/* per i prodotti nuovi: la categoria dal nome. L'ordine conta: «farina di ceci» è una farina, «latte di avena» una bevanda */
const [C_FV, C_PA, C_RI, C_FA, C_LE, C_FS, C_PN, C_BD, C_CC, C_MI, C_LA, C_SA, C_PE, C_GA, C_SU, C_OL, C_SP, C_CT, C_BE, C_VI, C_ZU, C_DE, C_CU] = CATEGORIE_BASE;
const REGOLE_CAT = [
  [C_CU, /\b(dentifric|shampoo|shampo|bagnodoccia|bagnoschiuma|balsamo (labbra|solido|capelli)|deo\b|deodorant|crema (viso|corpo|mani)|bb cream|sapone|saponett|struccant|collutorio|colluttorio)/],
  [C_DE, /\b(detersiv|detergent|ammorbident|bucato|lavatrice|lavastoviglie|stoviglie|sgrass|anticalcare|candeggin|percarbonat|acido citrico|bicarbonato|pavimenti|vetri|igieniz|carta igienica|pannocarta|tovaglio|sacchett|shopper|spugn)/],
  [C_VI, /\b(vino|rosso conero|verdicchio|prosecco|moscato|igt|doc|docg|(?<!lievito di )birra|liquore|grappa|spumante|gin)\b/],
  [C_CT, /\b(caffe|espresso|cialde|capsule|chicchi|miscela|orzo (solubile|anice|classico)|te verde|te nero|tisan|infuso|camomilla|rooibos|matcha|earl grey|bancha|sencha|chai)/],
  [C_CC, /\b(cioccolat|tavolett|cacao|caramell|liquirizi|gianduiott|praline|cremino|uovo di pasqua)/],
  [C_MI, /\b(miele|millefiori|composta|confettur|marmellat|crema (di |nocciol|pistacch|mandorl|arachid)|spalmabil|nocciolata|polline|propoli|pappa reale|burro di (arachidi|mandorl|nocciol))/],
  [C_PE, /\b(tonno|acciugh|alici|sgombro|salmone|baccala|trota|branzino|orata|sardin|pesce|merluzz|polpo|gamber|cozze|vongol|bottarga|insalata di mare)/],
  [C_SA, /\b(prosciutt|salam(?!oia)|salsicc|ciauscol|bresaola|speck|mortadell|porchetta|coppa|lonza|guanciale|pancett|lardo|wurstel|tacchino|pollo|manzo|vitell|maiale|suino|agnello|coniglio|hamburger|scottona|arista|spezzatino|roastbeef|carne|cotechino|zampone|nduja)/],
  [C_BE, /\blatte (di |d )?(avena|soia|riso|mandorl|cocco|nocciol|farro|anacard)/],
  [C_LA, /\b(latte|yogurt|yoghurt|kefir|formagg|caciott|mozzarell|ricott|burro|panna|stracchin|parmigian|pecorin|grana|robiola|tomino|primo sale|scamorz|provola|fontina|asiago|gorgonzola|taleggio|stracciatell|bocconcin|uova|uovo|feta|mascarpone|emmental|camembert)/],
  [C_GA, /\b(lasagn(?!e senza uova)|tortellin|raviol|gnocchi di patate|insalata russa|piatti pronti|polpett|crocchett|arancin|frittat|parmigiana|pulled|torta salata|sformat|olive ascolane|burger)/],
  [C_SU, /\b(passata|pelati|polpa di pomodoro|sugo|sughi|pesto|ragu|conserv|sottolio|sott olio|in olio|carciof|olive|capperi|giardiniera|semiconcentrato|cipolline|borettane|caponata|pate|zuppa|vellutat|minestron|hummus|humus|funghi secchi|porcini secchi|pomodori secchi|pomodori essiccati)/],
  [C_OL, /\b(olio|aceto|balsamic|salsa di soia|tamari|shoyu|senape|maionese|ketchup|condiment|gomasio|miso\b|aglio nero)/],
  [C_SP, /\b(sale\b|spezi|pepe\b|curcuma|paprika|cannella|zenzero|origano|rosmarino|timo\b|curry|noce moscata|chiodi di garofano|cumino|peperoncino|erbe\b|vaniglia|alloro|anice stellato|coriandolo|zafferano|brodo|dado\b|lievito alimentare|ginepro)/],
  [C_ZU, /\b(zucchero|dolcificant|stevia|eritritolo|sciroppo d agave|sciroppo d acero|malto|panela|fruttosio|xilitolo)/],
  [C_BE, /\b(succo|succhi|bevanda|drink|acqua (natur|frizz|di cocco)|kombucha|spremut|nettare|aranciata|limonata|chinotto|gassosa|sciroppo)/],
  [C_FA, /\b(farina|semola|amido|fecola|lievit|crusca|preparato|mix (per|pane|pizza|dolci)|pasta madre|colorante|pan di spagna|frolla)/],
  [C_PA, /\b(pasta|spaghett|penne|fusill|maccheron|rigaton|tagliatell|fettuccin|lasagne|linguin|farfall|orecchiett|gnocchett|vermicell|ditalin|mezze maniche|paccher|trofie|strozzapret|bucatin|sedanin|conchigli|tagliolin|pappardell|casarecc|mafald|stellin|calamarata|maltagliati|filini|cannelloni|tortiglion|anellini|risoni|grano duro)/],
  [C_BD, /\b(biscott|cantucci|torta|crostat|plumcake|frollin|amaretti|torrone|panettone|pandoro|colomba|wafer|merendin|macarons|pasticcin|muffin|ciambell|savoiardi|tozzetti|maritozz|dolc)/],
  [C_PN, /\b(pane|panin|focacc|piadin|cracker|gallett|grissin|taralli|fette biscottate|pizzett|chips|patatin|snack|bretzel|frisell|crostin|schiacciat|sfoglie)/],
  [C_RI, /\b(riso|carnaroli|arborio|basmati|venere|quinoa|miglio|grano saraceno|orzo|farro|avena|fiocchi|muesli|granola|amaranto|sorgo|polenta|mais|corn ?flakes|cereali|teff|kamut|segale|couscous|cous cous|bulgur)/],
  [C_LE, /\b(ceci|lenticch|fagiol|piselli|lupin|soia|cicerchi|fave|azuki|edamame|legumi|borlotti|cannellini)/],
  [C_FS, /\b(mandorl|noci|noce|gherigli|nocciol|anacard|pistacch|arachid|pinoli|semi|uvetta|uva sultanina|datter|fichi secchi|albicocche secche|prugne secche|goji|cranberry|frutta secca|disidratat|essiccat|cocco|candit|granella)/],
  [C_FV, /\b(mele|mela|pere|pera|banan|aranc|limon|mandarin|clementin|kiwi|patate|batata|zucchin|carot|insalat|lattuga|cipoll|aglio|melanzan|peperon|spinac|cavol|broccol|finocch|sedan|verdur|frutta|albicocch|ananas|anguria|avocado|bieta|cetriol|ciliegi|fragol|lampon|mirtill|pesche|pesca|prugne|susin|uva|melone|cocomer|pomodor|radicchi|rucola|scarola|zucca|zucche|funghi|asparag|porri|rape|ravanell|fagiolini|melograno|cachi|castagne|cicoria|basilico|prezzemolo)/],
];
/* menu a tendina delle categorie, con «Scrivine un'altra…» per una categoria nuova */
function campoCategoria(id, valore) {
  const v = (valore || '').trim(), lista = categorieUsate();
  return `<select id="${id}Sel" data-cat-sel="${id}"><option value="">— nessuna —</option>${lista.map(c => `<option value="${esc(c)}" ${c === v ? 'selected' : ''}>${esc(c)}</option>`).join('')}<option value="__altra">✎ Scrivine un'altra…</option></select>
    <input type="text" id="${id}" value="" placeholder="scrivi la categoria nuova" autocomplete="off" hidden>`;
}
function mettiCat(sel, c) {
  if (c && ![...sel.options].some(o => o.value === c)) { const o = document.createElement('option'); o.value = o.textContent = c; sel.insertBefore(o, sel.querySelector('option[value="__altra"]')); }
  sel.value = c || '';
}
const categoriaScelta = (root, id) => { const sel = root.querySelector('#' + id + 'Sel'); if (!sel) return null; return sel.value === '__altra' ? root.querySelector('#' + id).value.replace(/\s+/g, ' ').trim() : sel.value; };
document.addEventListener('focusout', e => {   // nome e formato: maiuscolo quando si esce dal campo (unità in minuscolo)
  const t = e.target; if (!t.matches || !t.matches('[data-maiusc]')) return;
  const v = maiuscolo(t.value); if (v !== t.value) t.value = v;
});
document.addEventListener('change', e => {
  const sel = e.target.closest('[data-cat-sel]'); if (!sel) return;
  const inp = document.getElementById(sel.dataset.catSel); if (!inp) return;
  inp.hidden = sel.value !== '__altra';
  if (!inp.hidden) setTimeout(() => inp.focus(), 30);
}, true);
function categoriaDalNome(nome) { const n = norm(nome); for (const [c, re] of REGOLE_CAT) if (re.test(n)) return c; return ''; }
/* categoria dedotta dall'app (dalla 1.24.0), in quest'ordine:
   1. i prodotti simili già con la categoria (parole in comune; quelle rare contano di più), se è una categoria inventata in negozio;
   2. le parole del nome (le regole qui sopra);
   3. i prodotti simili, per le categorie di base;
   4. la categoria di quasi tutti i prodotti dello stesso fornitore (almeno 3, il 70%).
   Impara solo dalle categorie scelte in negozio o dal catalogo, non da quelle dedotte (catAuto). */
const PAROLE_VUOTE = new Set(['con', 'per', 'del', 'della', 'delle', 'dei', 'degli', 'dello', 'alla', 'alle', 'allo', 'agli', 'senza', 'una', 'uno', 'kg', 'gr', 'ml', 'pz', 'confezione', 'conf', 'busta', 'vasetto', 'barattolo', 'bottiglia', 'sacco']);
const paroleNome = n => [...new Set(norm(n).split(' ').filter(w => w.length >= 3 && !/\d/.test(w) && !PAROLE_VUOTE.has(w)))];
function contestoCategorie() {
  const idx = new Map(), forn = new Map(); let n = 0;
  for (const p of S.prodotti.values()) {
    const c = catDi(p); if (!c || c === SENZA_CAT || p.catAuto) continue;
    n++;
    for (const w of paroleNome(p.nome)) { let m = idx.get(w); if (!m) idx.set(w, m = new Map()); m.set(c, (m.get(c) || 0) + 1); }
    if (p.fornitoreId) { let m = forn.get(p.fornitoreId); if (!m) forn.set(p.fornitoreId, m = new Map()); m.set(c, (m.get(c) || 0) + 1); }
  }
  return { idx, forn, n };
}
function deduciCategoria(nome, fornitoreId, ctx = contestoCategorie()) {
  const simile = simili(nome, ctx);
  if (simile && !CATEGORIE_BASE.includes(simile)) return { c: simile, come: 'simili' };   // una categoria inventata in negozio (es. «Senza glutine») vince sulle regole
  const r = categoriaDalNome(nome); if (r) return { c: r, come: 'nome' };
  if (simile) return { c: simile, come: 'simili' };
  const fm = fornitoreId && ctx.forn.get(fornitoreId);
  if (fm) {
    let tot = 0; for (const k of fm.values()) tot += k;
    const [c, k] = [...fm.entries()].sort((a, b) => b[1] - a[1])[0];
    if (tot >= 3 && k / tot >= 0.7) return { c, come: 'fornitore' };
  }
  return null;
}
/* le proposte da mostrare (dalla 1.29.0): fino a 3 categorie diverse, la prima è quella che l'app sceglierebbe.
   L'app non scrive più da sola la categoria: la propone e si sceglie (scheda, nuovo prodotto, «Categorie da controllare»). */
const COME_CAT = { simili: 'come prodotti simili', nome: 'dal nome', fornitore: 'come il fornitore' };
function proposteCategoria(nome, fornitoreId, ctx = contestoCategorie()) {
  const out = [], metti = (c, come) => { if (c && c !== SENZA_CAT && !out.some(x => x.c === c)) out.push({ c, come }); };
  const d = deduciCategoria(nome, fornitoreId, ctx); if (d) metti(d.c, d.come);
  metti(categoriaDalNome(nome), 'nome');
  for (const [c] of punteggiSimili(nome, ctx).slice(0, 3)) metti(c, 'simili');
  const fm = fornitoreId && ctx.forn.get(fornitoreId);
  if (fm) for (const [c] of [...fm.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)) metti(c, 'fornitore');
  return out.slice(0, 3);
}
function punteggiSimili(nome, ctx) {
  const punti = new Map();
  for (const w of paroleNome(nome)) {
    const m = ctx.idx.get(w); if (!m) continue;
    let df = 0; for (const k of m.values()) df += k;
    const peso = Math.log(1 + ctx.n / df);
    for (const [c, k] of m) punti.set(c, (punti.get(c) || 0) + peso * k / df);
  }
  return [...punti.entries()].filter(x => x[1] >= 0.5).sort((a, b) => b[1] - a[1]);
}
const daControllare = () => [...S.prodotti.values()].filter(p => p.catAuto || !catDi(p) || catDi(p) === SENZA_CAT);
/* i pulsanti delle proposte: toccandone uno si sceglie quella categoria */
const chipsCategoria = (prop, attuale, attr) => prop.map(x => `<button type="button" class="chip${x.c === attuale ? ' on' : ''}" ${attr}="${esc(x.c)}" title="${esc(COME_CAT[x.come] || '')}">${esc(x.c)}</button>`).join('');
function simili(nome, ctx) {
  const punti = new Map();
  for (const w of paroleNome(nome)) {
    const m = ctx.idx.get(w); if (!m) continue;
    let df = 0; for (const k of m.values()) df += k;
    const peso = Math.log(1 + ctx.n / df);
    for (const [c, k] of m) punti.set(c, (punti.get(c) || 0) + peso * k / df);
  }
  const ord = [...punti.entries()].sort((a, b) => b[1] - a[1]);
  return ord.length && ord[0][1] >= 2 && ord[0][1] >= 1.5 * ((ord[1] || [])[1] || 0) ? ord[0][0] : null;
}
/* le categorie preparate per il catalogo iniziale (file categorie_catalogo.js): si scrivono una volta sola,
   solo nei prodotti che non ne hanno una o che hanno ancora l'appunto del listino in quel campo */
const impronta = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16); };
async function categorieDalCatalogo() {
  const cc = window.CATEGORIE_CATALOGO;
  if (!cc || !S.prodotti.size || (S.meta.categorieCatalogo || 0) >= cc.versione) return 0;
  const nuovi = [];
  for (const riga of cc.prodotti.split(';')) {
    const [id, i, h] = riga.split(','), p = S.prodotti.get(id), c = cc.nomi[+i];
    if (!p || !c || catDi(p) === c) continue;
    if (catDi(p) && !(h && impronta(norm(p.categoria)) === h)) continue;    // scritta in negozio: resta
    // l'appunto del listino che stava nel campo categoria non si perde: va nelle note
    const vecchio = catDi(p), nota = vecchio && !(p.note || '').includes(vecchio) ? [p.note, 'Dal listino: ' + vecchio].filter(Boolean).join(' · ') : p.note;
    nuovi.push({ ...p, categoria: c, note: nota });
  }
  if (nuovi.length) await saveMany('prodotti', nuovi);
  await setMeta('categorieCatalogo', cc.versione);
  return nuovi.length;
}
/* «Categorie da controllare» (dalla 1.29.0): i prodotti senza categoria e quelli con la categoria messa dall'app.
   Per ognuno le proposte: tocca quella giusta (o scegline un'altra) e il prodotto esce dall'elenco. */
const avvisoCtrl = n => `<div class="notice"><span class="spacer"><b>${n}</b> ${n === 1 ? 'prodotto ha' : 'prodotti hanno'} la categoria da controllare.</span><a class="btn small" href="#controllacategorie">Controlla</a></div>`;
let CR = { filtro: 'tutti', forn: '', limite: 40 };
function crElenco() {
  const nf = p => (S.fornitori.get(p.fornitoreId) || {}).nome || '';
  return daControllare().filter(p => (CR.filtro === 'tutti' || (CR.filtro === 'app') === !!(p.catAuto && catDi(p))) && (!CR.forn || p.fornitoreId === CR.forn))
    .sort((a, b) => nf(a).localeCompare(nf(b), 'it') || a.nome.localeCompare(b.nome, 'it'));
}
function crRigheHTML() {
  const lista = crElenco(), ctx = contestoCategorie(), tutte = categorieUsate();
  if (!lista.length) return '<div class="empty">Niente da controllare qui.</div>';
  return lista.slice(0, CR.limite).map(p => {
    const c = catDi(p) && catDi(p) !== SENZA_CAT ? catDi(p) : '', prop = proposteCategoria(p.nome, p.fornitoreId, ctx);
    if (c && !prop.some(x => x.c === c)) prop.unshift({ c, come: '' });
    const f = S.fornitori.get(p.fornitoreId);
    return `<div class="item cr-riga" data-cr="${esc(p.id)}"><div class="main">
      <a class="name" href="#prodotto/${encodeURIComponent(p.id)}">${esc(p.nome)}</a>
      <div class="sub">${[f ? esc(f.nome) : '', p.formato ? esc(p.formato) : '', c ? `ora: <b>${esc(c)}</b> (messa dall'app)` : 'senza categoria'].filter(Boolean).join(' · ')}</div>
      <div class="chips cr-chips">${chipsCategoria(prop, c, 'data-cr-cat')}
        <select class="cr-altra" data-cr-sel aria-label="Un'altra categoria"><option value="">Un'altra…</option>${tutte.filter(x => !prop.some(y => y.c === x)).map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('')}<option value="__altra">✎ Scrivine una nuova…</option></select></div>
    </div></div>`;
  }).join('') + (lista.length > CR.limite ? `<button class="btn block" type="button" data-act="cr-altri">Mostra altri (${lista.length - CR.limite})</button>` : '');
}
routes.controllacategorie = () => {
  if (current.fresh && !current.ritorno) CR.limite = 40;
  const tutti = daControllare(), nApp = tutti.filter(p => p.catAuto && catDi(p)).length;
  const fid = new Set(tutti.map(p => p.fornitoreId).filter(Boolean)), forn = [...S.fornitori.values()].filter(f => fid.has(f.id)).sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
  const html = `<p class="muted small" style="margin:0">L'app propone la categoria dal nome, dai prodotti simili e dal fornitore, ma può sbagliare. <b>Tocca quella giusta</b>: il prodotto esce dall'elenco. Quella evidenziata è quella che ha adesso.</p>
    <div class="chips">${[['tutti', `Tutti (${tutti.length})`], ['app', `Messe dall'app (${nApp})`], ['senza', `Senza categoria (${tutti.length - nApp})`]].map(([k, l]) => `<button class="chip ${CR.filtro === k ? 'on' : ''}" type="button" data-act="cr-filtro" data-f="${k}">${l}</button>`).join('')}</div>
    ${forn.length > 1 ? `<select id="crF"><option value="">Tutti i fornitori</option>${forn.map(f => `<option value="${esc(f.id)}" ${CR.forn === f.id ? 'selected' : ''}>${esc(f.nome)}</option>`).join('')}</select>` : ''}
    <div class="list" id="crList">${crRigheHTML()}</div>`;
  return {
    title: 'Categorie da controllare', html, back: '#catalogo', tab: 'catalogo',
    mount: b => {
      const sceglie = async (id, c) => {
        const p = prodotto(id); if (!p) return;
        const prima = { ...p };
        await save('prodotti', { ...p, categoria: c, catAuto: null });
        render();   // il prodotto esce dall'elenco e i numeri sopra si aggiornano
        toast(`${p.nome}: ${c}`, { action: { label: 'Annulla', run: async () => { await save('prodotti', { ...(prodotto(id) || prima), categoria: prima.categoria || '', catAuto: prima.catAuto ?? null }); render(); } } });
      };
      const fs = b.querySelector('#crF'); if (fs) fs.addEventListener('change', e => { CR.forn = e.target.value; CR.limite = 40; render(); });
      b.querySelector('#crList').addEventListener('click', e => { const t = e.target.closest('[data-cr-cat]'); if (t) sceglie(t.closest('[data-cr]').dataset.cr, t.dataset.crCat); });
      b.querySelector('#crList').addEventListener('change', e => {
        const t = e.target.closest('[data-cr-sel]'); if (!t || !t.value) return;
        const id = t.closest('[data-cr]').dataset.cr;
        if (t.value === '__altra') { t.value = ''; categoriaModal([id]); } else sceglie(id, t.value);
      });
    }
  };
};
function categoriaModal(ids) {
  openModal(`${mhead('Categoria')}
    <p class="muted small" style="margin:0">${ids.length === 1 ? '1 prodotto scelto' : ids.length + ' prodotti scelti'}.</p>
    <label class="field">Categoria${campoCategoria('cgNome', '')}</label>
    <button class="btn primary block" type="button" data-x="ok">Salva</button>`, b => {
    b.querySelector('[data-x=ok]').onclick = async () => {
      const c = categoriaScelta(b, 'cgNome');
      const prima = ids.map(id => S.prodotti.get(id)).filter(Boolean).map(p => ({ ...p }));
      await saveMany('prodotti', prima.map(p => ({ ...p, categoria: c, catAuto: null })));
      CAT.sel = null; closeModal(); render();
      setTimeout(() => toast(`${c || SENZA_CAT}: ${prima.length === 1 ? '1 prodotto' : prima.length + ' prodotti'}`, { action: { label: 'Annulla', run: async () => { await saveMany('prodotti', prima.map(p => ({ ...(S.prodotti.get(p.id) || p), categoria: p.categoria || '', catAuto: p.catAuto ?? null }))); render(); } } }), 120);
    };
  });
}
/* vendite di un periodo raggruppate per categoria e per prodotto */
function venditeCategorie(f) {
  const [da, a] = Array.isArray(f) ? f : periodo(f), per = new Map(), nuova = () => ({ imp: 0, ricavo: 0, costo: 0, pz: 0, kg: 0, l: 0, prodotti: new Map(), merce: 0, sprechi: 0 });
  const voce = c => { if (!per.has(c)) per.set(c, nuova()); return per.get(c); };
  let totale = 0;
  for (const v of S.vendite.values()) {
    if (!v.prodottoId || v.data < da || v.data > a) continue;
    const imp = importo(v); if (imp == null) continue;
    const p = prodotto(v.prodottoId), e = voce(p ? catDi(p) || SENZA_CAT : ELIMINATI), q = v.qta * segnoVendita(v);
    e.imp += imp; totale += imp;
    if (p ? !isSfuso(p) : !v.sfuso) e.pz += q; else if (p && inLitri(p)) e.l += q; else e.kg += q;
    if (p && costoUnita(p) != null && p.iva != null) { e.ricavo += imp / (1 + p.iva / 100); e.costo += costoUnita(p) * q; }
    const x = e.prodotti.get(v.prodottoId) || { imp: 0, qta: 0, v }; x.imp += imp; x.qta += q; e.prodotti.set(v.prodottoId, x);
  }
  for (const l of lottiAttivi()) { const p = prodotto(l.prodottoId); if (p && costoUnita(p) != null && l.quantita > 0) voce(catDi(p) || SENZA_CAT).merce += costoUnita(p) * l.quantita; }
  for (const r of S.sprechi.values()) if (r.data >= da && r.data <= a && perso(r)) voce(prodotto(r.prodottoId) ? catDi(prodotto(r.prodottoId)) || SENZA_CAT : ELIMINATI).sprechi += valoreSpreco(r) || 0;
  const lista = [...per.entries()].map(([nome, e]) => ({ nome, ...e, imp: r2(e.imp), perc: e.ricavo > 0 ? Math.round((e.ricavo - e.costo) / e.ricavo * 1000) / 10 : null, quota: totale ? e.imp / totale * 100 : 0 }))
    .sort((x, y) => y.imp - x.imp || y.merce - x.merce);
  return { da, a, lista, totale: r2(totale) };
}
const venditeMese = mese => venditeCategorie([`${mese}-01`, `${mese}-31`]);
const qtaCat = e => [e.pz ? `${fmtNum(r3(e.pz))} pz` : '', e.kg ? fmtKg(e.kg) : '', e.l ? fmtLitri(e.l) : ''].filter(Boolean).join(' + ');
/* barre orizzontali: una riga per voce (nome e valore sopra, barra sotto), dal più al meno */
function barreHTML(voci, max) {
  return `<div class="list barre">${voci.map(v => `${v.href ? `<a class="item hbar" href="${v.href}">` : '<div class="item hbar">'}<div class="main"><div class="hb-testa"><span class="name">${esc(v.nome)}</span><b>${fmtEuro(v.valore)}</b></div>
    <div class="hb-traccia" aria-hidden="true"><i style="width:${max > 0 ? Math.max(v.valore > 0 ? 1.5 : 0, v.valore / max * 100).toFixed(1) : 0}%"></i></div>
    ${v.sotto ? `<div class="sub">${v.sotto}</div>` : ''}</div>${v.href ? '<span class="chev">›</span></a>' : '</div>'}`).join('')}</div>`;
}
/* andamento nel tempo: colonne (un giorno o un mese ciascuna), una serie alla volta */
let VC = { periodo: 'mese', serie: 'cassa' };
function puntiAndamento(f, serie) {
  const [da, a] = periodo(f), mesi = f === 'anno';
  const chiave = d => mesi ? d.slice(0, 7) : d, punti = new Map();
  if (mesi) { const [y, m] = a.split('-').map(Number); for (let i = 11; i >= 0; i--) { const x = new Date(y, m - 1 - i, 1); punti.set(`${x.getFullYear()}-${pad(x.getMonth() + 1)}`, 0); } }
  else { for (let d = isoToDate(da); todayISO(d) <= a; d.setDate(d.getDate() + 1)) punti.set(todayISO(d), 0); }
  if (serie === 'cassa') { for (const c of S.chiusure.values()) if (c.data >= da && c.data <= a && punti.has(chiave(c.data))) punti.set(chiave(c.data), punti.get(chiave(c.data)) + (+c.incasso || 0)); }
  else for (const v of S.vendite.values()) if (v.data >= da && v.data <= a && punti.has(chiave(v.data))) { const imp = importo(v); if (imp != null) punti.set(chiave(v.data), punti.get(chiave(v.data)) + imp); }
  return { mesi, punti: [...punti.entries()].map(([k, val]) => ({ k, val: r2(val) })) };
}
function colonneSVG({ mesi, punti }) {
  const W = 340, H = 170, L = 44, B = 22, T = 8, n = punti.length, max = Math.max(...punti.map(p => p.val), 0);
  if (!max) return '<div class="empty" style="padding:18px">Niente da mostrare in questo periodo.</div>';
  const mag = 10 ** Math.floor(Math.log10(max)), top = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(x => x * mag).find(x => x >= max - 1e-9);
  const y = v => T + (H - T - B) * (1 - v / top);
  const larg = (W - L) / n, bw = Math.max(2, larg - 2);
  const etichetta = p => mesi ? MESI[+p.k.slice(5) - 1].slice(0, 3) : String(+p.k.slice(8));
  const ogni = mesi ? 1 : n > 20 ? 5 : n > 10 ? 2 : 1;
  let g = '';
  for (const v of [0, top / 2, top]) g += `<line x1="${L}" x2="${W}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="ch-grid"/><text x="${L - 6}" y="${(y(v) + 3.5).toFixed(1)}" class="ch-asse" text-anchor="end">${v >= 1000 ? fmtNum(Math.round(v / 100) / 10) + 'k' : Math.round(v)}</text>`;
  punti.forEach((p, i) => {
    const x = L + i * larg + 1, h = y(0) - y(p.val), r = Math.min(4, bw / 2, h);
    if (p.val > 0) g += `<path class="ch-bar" data-i="${i}" d="M${x.toFixed(1)},${y(0).toFixed(1)} v${(-h + r).toFixed(1)} q0,${(-r).toFixed(1)} ${r.toFixed(1)},${(-r).toFixed(1)} h${(bw - 2 * r).toFixed(1)} q${r.toFixed(1)},0 ${r.toFixed(1)},${r.toFixed(1)} v${(h - r).toFixed(1)} z"/>`;
    g += `<rect class="ch-hit" data-i="${i}" x="${(L + i * larg).toFixed(1)}" y="${T}" width="${larg.toFixed(1)}" height="${H - T}"><title>${esc(nomePunto(p, mesi))}: ${fmtEuro(p.val)}</title></rect>`;
    if (i % ogni === 0 || i === n - 1 && !mesi && (n - 1) % ogni > ogni / 2) g += `<text x="${(L + i * larg + larg / 2).toFixed(1)}" y="${H - 6}" class="ch-asse" text-anchor="middle">${etichetta(p)}</text>`;
  });
  return `<svg class="grafico" viewBox="0 0 ${W} ${H}" role="img" aria-label="Andamento">${g}</svg>`;
}
const nomePunto = (p, mesi) => mesi ? nomeMese(p.k) : nomeGiorno(p.k);
routes.categorie = () => {
  if (current.fresh && !current.ritorno) VC.serie = entrate();   // il grafico parte da quello scelto nei numeri
  const d = venditeCategorie(VC.periodo), nCtrl = daControllare().length;
  const and = puntiAndamento(VC.periodo, VC.serie), totA = r2(and.punti.reduce((t, p) => t + p.val, 0));
  const conV = and.punti.filter(p => p.val > 0), media = conV.length ? r2(totA / conV.length) : 0;
  const migliore = conV.reduce((m, p) => !m || p.val > m.val ? p : m, null);
  let html = `<div class="chips">${PERIODI_CRU.map(([k, l]) => `<button class="chip ${VC.periodo === k ? 'on' : ''}" type="button" data-act="vc-periodo" data-f="${k}">${l}</button>`).join('')}</div>`;
  html += `<div class="card"><div class="row"><h3 class="spacer" style="margin:0">Andamento</h3>
      <div class="segmented mini"><button type="button" class="${VC.serie === 'cassa' ? 'on' : ''}" data-act="vc-serie" data-s="cassa">Cassa</button><button type="button" class="${VC.serie === 'app' ? 'on' : ''}" data-act="vc-serie" data-s="app">Scansionato</button></div></div>
      <div class="faint small" id="vcInfo">${VC.serie === 'cassa' ? 'Incassi dalle chiusure di cassa' : 'Vendite scansionate nell\'app'}, ${and.mesi ? 'mese per mese' : 'giorno per giorno'}. Tocca una colonna.</div>
      ${colonneSVG(and)}
      <dl class="kv"><dt>Totale</dt><dd>${fmtEuro(totA)}</dd><dt>Media ${and.mesi ? 'al mese' : 'al giorno'}</dt><dd>${conV.length ? fmtEuro(media) : '–'}</dd>${migliore ? `<dt>${and.mesi ? 'Mese migliore' : 'Giorno migliore'}</dt><dd>${esc(nomePunto(migliore, and.mesi))}: ${fmtEuro(migliore.val)}</dd>` : ''}</dl></div>`;
  if (nCtrl) html += avvisoCtrl(nCtrl);
  html += `<div class="section-title"><h2>Per categoria</h2><span class="count">${fmtEuro(d.totale)}</span></div>`;
  html += d.lista.length ? barreHTML(d.lista.map(e => ({
    nome: e.nome, valore: e.imp, href: '#categoria/' + encodeURIComponent(e.nome),
    sotto: e.imp ? [qtaCat(e), Math.round(e.quota) + '% del venduto', e.perc != null ? 'margine ' + fmtNum(e.perc) + '%' : ''].filter(Boolean).join(' · ') : `nessuna vendita · in negozio ${fmtEuro(r2(e.merce))} di merce`
  })), d.lista[0].imp) : '<div class="empty">Nessuna vendita scansionata in questo periodo.</div>';
  html += `<div class="faint small">Dalla più venduta alla meno venduta. Contano le vendite scansionate al banco. Tocca una categoria per vedere i suoi prodotti.</div>`;
  return {
    title: 'Vendite e grafici', html, back: '#cruscotto', tab: 'home',
    mount: b => {
      const svg = b.querySelector('svg.grafico'), info = b.querySelector('#vcInfo'); if (!svg) return;
      svg.addEventListener('click', e => {
        const r = e.target.closest('[data-i]'); if (!r) return;
        const p = and.punti[+r.dataset.i];
        svg.querySelectorAll('.ch-bar.on').forEach(x => x.classList.remove('on'));
        const bar = svg.querySelector(`.ch-bar[data-i="${r.dataset.i}"]`); if (bar) bar.classList.add('on');
        info.innerHTML = `<b>${esc(nomePunto(p, and.mesi))}</b>: ${fmtEuro(p.val)}`;
      });
    }
  };
};
routes.categoria = arg => {
  const nome = arg || SENZA_CAT, d = venditeCategorie(VC.periodo), e = d.lista.find(x => x.nome === nome);
  if (nome === ELIMINATI) {
    const voci = e ? [...e.prodotti.values()].filter(x => x.imp > 0).sort((x, y) => y.imp - x.imp) : [];
    let html = `<div class="chips">${PERIODI_CRU.map(([k, l]) => `<button class="chip ${VC.periodo === k ? 'on' : ''}" type="button" data-act="vc-periodo" data-f="${k}">${l}</button>`).join('')}</div>
      <div class="notice"><span>Vendite scansionate di prodotti che poi sono stati eliminati dal catalogo.</span></div>`;
    html += voci.length ? `<div class="list">${voci.map(x => `<div class="item"><div class="main"><div class="name">${esc(nomeVendita(x.v))}</div><div class="sub">${x.v.sfuso ? fmtKg(r3(x.qta)) : fmtNum(r3(x.qta)) + ' pz'}</div></div><span class="prezzo">${fmtEuro(r2(x.imp))}</span></div>`).join('')}</div>` : '<div class="empty">Nessuna vendita in questo periodo.</div>';
    return { title: nome, html, back: '#categorie', tab: 'home' };
  }
  const prodotti = [...S.prodotti.values()].filter(p => (catDi(p) || SENZA_CAT) === nome);
  const venduti = e ? [...e.prodotti.entries()].map(([pid, x]) => ({ p: prodotto(pid), ...x })).filter(x => x.p && x.imp > 0).sort((a, b) => b.imp - a.imp) : [];
  const conVendite = new Set(venduti.map(x => x.p.id));
  const fermi = prodotti.filter(p => !conVendite.has(p.id) && giacenza(p.id) > 0).map(p => ({ p, g: giacenza(p.id), val: (costoUnita(p) || 0) * giacenza(p.id) })).sort((a, b) => b.val - a.val);
  let html = `<div class="chips">${PERIODI_CRU.map(([k, l]) => `<button class="chip ${VC.periodo === k ? 'on' : ''}" type="button" data-act="vc-periodo" data-f="${k}">${l}</button>`).join('')}</div>
    <div class="stats" style="grid-template-columns:1fr 1fr"><div class="stat green"><b class="euro">${fmtEuro(e ? e.imp : 0)}</b><span>Venduto · ${e ? Math.round(e.quota) : 0}% del totale</span></div>
      <div class="stat"><b class="euro">${e && e.perc != null ? fmtNum(e.perc) + '%' : '–'}</b><span>Margine</span></div></div>`;
  html += `<div class="section-title"><h2>I più venduti</h2><span class="count">${venduti.length}</span></div>`;
  html += venduti.length ? barreHTML(venduti.slice(0, 15).map(x => ({ nome: x.p.nome, valore: r2(x.imp), href: '#prodotto/' + encodeURIComponent(x.p.id), sotto: fq(x.p, r3(x.qta)) })), venduti[0].imp) : '<div class="empty">Nessuna vendita in questo periodo.</div>';
  if (venduti.length > 15) html += `<div class="faint small">E altri ${venduti.length - 15} prodotti venduti meno.</div>`;
  if (venduti.length > 3) html += `<div class="section-title"><h2>I meno venduti</h2></div><div class="list">${venduti.slice(-3).reverse().map(x => `<a class="item" href="#prodotto/${encodeURIComponent(x.p.id)}"><div class="main"><div class="name">${esc(x.p.nome)}</div><div class="sub">${fq(x.p, r3(x.qta))}</div></div><span class="prezzo">${fmtEuro(r2(x.imp))}</span></a>`).join('')}</div>`;
  if (fermi.length) html += `<div class="section-title"><h2>In negozio ma non venduti</h2><span class="count">${fermi.length}</span></div><div class="list">${fermi.slice(0, 10).map(x => `<a class="item" href="#prodotto/${encodeURIComponent(x.p.id)}"><div class="main"><div class="name">${esc(x.p.nome)}</div><div class="sub">in negozio ${fq(x.p, x.g)}</div></div><span class="prezzo">${x.val ? fmtEuro(r2(x.val)) : ''}</span></a>`).join('')}</div>
    <div class="faint small">Nessuna vendita nel periodo scelto. Valore al prezzo d'acquisto.</div>`;
  html += `<button class="btn block" type="button" data-act="cat-vedi" data-c="${esc(nome)}">Vedi i ${prodotti.length} prodotti nel Catalogo</button>`;
  if (nome !== SENZA_CAT) html += `<div class="card tight"><label class="check"><input type="checkbox" data-act="cat-solo-uscite" data-c="${esc(nome)}" ${catSoloUscite().has(nome) ? 'checked' : ''}> <span><b>Solo uscite</b><br><span class="faint small">Non si registrano arrivi e inventario: al banco si scansionano solo le vendite con le quantità.</span></span></label></div>`;
  return { title: nome, html, back: '#categorie', tab: 'home' };
};

/* =========================================================
   SINCRONIZZAZIONE tra i dispositivi del negozio (Firebase)
   - ogni modifica entra in una coda salvata sul dispositivo e parte appena c'è internet
   - sul server ogni record è un documento; si mandano solo i campi cambiati
   - la quantità di una confezione è la somma dei contributi dei dispositivi: ognuno scrive
     solo il suo (campo q_<numero del dispositivo>, sempre il totale, mai un "aggiungi"),
     così due vendite in contemporanea dallo stesso sacco non si perdono e un invio
     ripetuto dopo una risposta persa non conta due volte
   - si scarica solo quello che è cambiato dall'ultima volta (più 15 secondi di margine)
   ========================================================= */
const SYNC_CONF = { apiKey: 'AIzaSyBj_vigsG7m3jQg3MaRSBTwoKkXcPB3HKk', projectId: 'magazzino-spesa-sfusa-69c90', email: 'laspesasfusa@gmail.com' };   // dati pubblici del progetto Firebase: a proteggere i dati sono password e regole
const SYNC_STORES = ['fornitori', 'prodotti', 'lotti', 'ordini', 'sprechi', 'vendite', 'chiusure', 'fatture', 'spese', 'pacchi'];
const SYNC_META = ['settings', 'etiPosizione', 'riordinoTolti', 'etiCoda'];
const syncConf = () => ({ ...SYNC_CONF, ...(S.meta.syncConf || {}) });
const syncPronta = () => !!(syncConf().apiKey && syncConf().projectId);
function syncAttiva() { return !!(S.meta.syncAuth && S.meta.syncAuth.refreshToken); }
let SYNC = { stato: 'spento', msg: '', ultimo: null, corre: false, ancora: false, timer: null, presto: null, ridisegna: false, dispositivi: null };
const nomiFs = c => `projects/${c.projectId}/databases/(default)/documents`;
const docId = (st, id) => encodeURIComponent(st + '~' + id);
const campo = k => /^[A-Za-z_][A-Za-z_0-9]*$/.test(k) ? k : '`' + k.replace(/[`\\]/g, m => '\\' + m) + '`';
const tsMs = t => { const m = Date.parse(t); return isNaN(m) ? 0 : m; };

async function accedi(email, password) {
  const c = syncConf();
  let r;
  try {
    r = await fetch(`${c.authUrl || 'https://identitytoolkit.googleapis.com/v1'}/accounts:signInWithPassword?key=${encodeURIComponent(c.apiKey)}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
  } catch (e) { throw new Error('Serve internet per collegare il dispositivo'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = (j.error && j.error.message) || '';
    if (/INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND|INVALID_EMAIL|MISSING_PASSWORD/.test(m)) throw new Error('Email o password sbagliate');
    if (/TOO_MANY_ATTEMPTS/.test(m)) throw new Error('Troppi tentativi: riprova tra qualche minuto');
    if (/OPERATION_NOT_ALLOWED|PASSWORD_LOGIN_DISABLED/.test(m)) throw new Error('Su Firebase l\'accesso con email e password non è attivo');
    if (/API.?KEY/i.test(m)) throw new Error('La chiave del progetto (apiKey) non è giusta');
    throw new Error('Accesso non riuscito' + (m ? ': ' + m : ''));
  }
  return { idToken: j.idToken, refreshToken: j.refreshToken, exp: Date.now() + (+j.expiresIn || 3600) * 1000, email: (j.email || email).toLowerCase(), uid: j.localId || null };
}
/* il "biglietto" di accesso dura un'ora: si rinnova da solo, senza chiedere niente */
async function tokenValido() {
  const a = S.meta.syncAuth; if (!a) throw new Error('Dispositivo non collegato');
  if (a.idToken && a.exp - 120000 > Date.now()) return a.idToken;
  const c = syncConf();
  const r = await fetch(`${c.tokenUrl || 'https://securetoken.googleapis.com/v1'}/token?key=${encodeURIComponent(c.apiKey)}`,
    { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(a.refreshToken) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(r.status >= 400 && r.status < 500 ? 'Accesso scaduto: ricollega questo dispositivo in Impostazioni' : 'Il server non risponde');
    e.accesso = r.status >= 400 && r.status < 500; throw e;
  }
  const n = { ...a, idToken: j.id_token, refreshToken: j.refresh_token || a.refreshToken, exp: Date.now() + (+j.expires_in || 3600) * 1000, uid: j.user_id || a.uid || null };
  await setMeta('syncAuth', n);
  return n.idToken;
}
async function chiamaFs(path, body, method = 'POST', riprova = true) {
  const c = syncConf(), t = await tokenValido();
  const r = await fetch(`${c.firestoreUrl || 'https://firestore.googleapis.com/v1'}/${nomiFs(c)}${path}`,
    { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 404 && method === 'GET') return null;
  if (r.status === 401 && riprova) {   // biglietto non più valido: lo rinnovo e riprovo una volta
    await setMeta('syncAuth', { ...S.meta.syncAuth, exp: 0 });
    return chiamaFs(path, body, method, false);
  }
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    const m = (j && j.error && j.error.message) || r.statusText || String(r.status);
    throw new Error(r.status === 403 ? 'Il server non accetta questo utente: controlla l\'email nelle regole di Firestore'
      : /does not exist|NOT_FOUND/i.test(m) ? 'Su Firebase manca il database Firestore' : 'Errore del server: ' + m);
  }
  return j;
}
/* --- invio: la coda raggruppata per record, al massimo 400 record per volta --- */
function scrittura(x, nb) {
  const fields = { st: { stringValue: x.st }, rid: { stringValue: String(x.id) }, del: { booleanValue: !!x.del } };
  const mask = ['st', 'rid', 'del'];
  if (!x.del) for (const [k, v] of Object.entries(x.set)) { fields['f_' + k] = { stringValue: JSON.stringify(v ?? null) }; mask.push(campo('f_' + k)); }
  if (!x.del && x.mio !== undefined) { const f = 'q_' + (S.meta.syncSlot || 0); fields[f] = { doubleValue: x.mio }; mask.push(f); }
  return { update: { name: `${nb}/dati/${docId(x.st, x.id)}`, fields }, updateMask: { fieldPaths: mask }, updateTransforms: [{ fieldPath: 'srv', setToServerValue: 'REQUEST_TIME' }] };
}
async function invia() {
  const voci = [...S.coda.values()].sort((a, b) => a.k - b.k);
  if (!voci.length) return 0;
  const per = new Map();
  for (const e of voci) {
    const key = e.st + '~' + e.id;
    let x = per.get(key);
    if (!x) { x = { st: e.st, id: e.id, set: {}, dq: 0, del: false, keys: [] }; per.set(key, x); }
    x.keys.push(e.k);
    if (e.del) { x.del = true; x.set = {}; x.dq = 0; }
    else { x.del = false; Object.assign(x.set, e.set || {}); x.dq = r3(x.dq + (e.dq || 0)); }
  }
  const tutti = [...per.values()], nb = nomiFs(syncConf());
  // confezioni: il mio contributo totale = quello già confermato dal server + le differenze in coda
  for (const x of tutti) if (x.st === 'lotti' && !x.del && x.dq) { const l = S.lotti.get(x.id); x.mio = r3(((l && l._mio) || 0) + x.dq); }
  for (let i = 0; i < tutti.length; i += 400) {
    const parte = tutti.slice(i, i + 400);
    await chiamaFs(':commit', { writes: parte.map(x => scrittura(x, nb)) });
    const ks = parte.flatMap(x => x.keys);
    const conf = parte.filter(x => x.mio !== undefined && S.lotti.has(x.id)).map(x => { const n = { ...S.lotti.get(x.id), _mio: x.mio }; S.lotti.set(x.id, n); return n; });
    ks.forEach(k => S.coda.delete(k));
    await new Promise((res, rej) => {
      const t = db.transaction(['coda', 'lotti'], 'readwrite');
      const c = t.objectStore('coda'); ks.forEach(k => c.delete(k));
      const l = t.objectStore('lotti'); conf.forEach(n => l.put(n));
      t.oncomplete = res; t.onerror = () => rej(t.error);
    });
    mostraStato();
  }
  return tutti.length;
}
/* --- ricezione --- */
function leggiDoc(d) {
  const f = d.fields || {};
  const st = f.st && f.st.stringValue, rid = f.rid && f.rid.stringValue;
  if (!st || rid == null) return null;
  const rec = {};
  for (const [k, v] of Object.entries(f)) if (k.startsWith('f_') && v.stringValue != null) { try { rec[k.slice(2)] = JSON.parse(v.stringValue); } catch (e) { } }
  if (st === 'lotti') {
    let q = 0;
    for (const [k, v] of Object.entries(f)) if (/^q_\d+$/.test(k)) q += +(v.doubleValue ?? v.integerValue ?? 0);
    rec.quantita = r3(q);
    const mio = f['q_' + (S.meta.syncSlot || 0)];
    rec._mio = mio ? r3(+(mio.doubleValue ?? mio.integerValue ?? 0)) : 0;
  }
  return { st, id: rec.id !== undefined ? rec.id : rid, del: !!(f.del && f.del.booleanValue), rec, srv: f.srv && f.srv.timestampValue };
}
const firma = o => JSON.stringify(Object.keys(o).filter(k => o[k] != null).sort().map(k => [k, o[k]]));
async function applica(recs) {
  const inCoda = new Set([...S.coda.values()].map(e => e.st + '~' + e.id));
  const ops = new Map(); let n = 0;
  const op = (st, f) => { if (!ops.has(st)) ops.set(st, []); ops.get(st).push(f); };
  for (const r of recs) {
    if (r.st === 'sys') { if (r.id === 'dispositivi') SYNC.dispositivi = Object.values(r.rec).filter(x => x && x.nome); continue; }
    if (inCoda.has(r.st + '~' + r.id)) continue;      // ho modifiche mie non ancora partite: lo riprendo dopo l'invio
    if (r.st === 'meta') {
      if (!SYNC_META.includes(r.id) || r.del) continue;
      const v = r.rec.value;
      if (JSON.stringify(S.meta[r.id] ?? null) === JSON.stringify(v ?? null)) continue;
      S.meta[r.id] = v; op('meta', s => s.put({ key: r.id, value: v })); n++; continue;
    }
    if (!SYNC_STORES.includes(r.st)) continue;
    const cur = S[r.st].get(r.id);
    if (r.del) { if (cur) { S[r.st].delete(r.id); op(r.st, s => s.delete(r.id)); n++; } continue; }
    const rec = { ...r.rec, id: r.id };
    if (cur && firma(cur) === firma(rec)) continue;
    S[r.st].set(r.id, rec); op(r.st, s => s.put(rec)); n++;
  }
  for (const [st, fs] of ops) await tx(st, s => fs.forEach(f => f(s)));
  if (ops.has('prodotti')) rebuildCodeIndex();
  return n;
}
async function ricevi() {
  const LIM = 300;
  // un dispositivo con la versione vecchia salta gli archivi che non conosce: con quelli nuovi si riscarica tutto, una volta
  const archivi = SYNC_STORES.join(','), tutto = S.meta.syncArchivi !== archivi;
  const da = S.meta.syncDa && !tutto ? new Date(tsMs(S.meta.syncDa) - 15000).toISOString() : '1970-01-01T00:00:00Z';
  let cursore = null, max = S.meta.syncDa || null, n = 0;
  // prima una domanda da una lettura sola: c'è qualcosa di più recente dell'ultima volta?
  // (senza, dopo un invio grosso si rileggevano a ogni giro tutti i documenti degli ultimi 15 secondi)
  if (!tutto && S.meta.syncDa) {
    const ult = ((await chiamaFs(':runQuery', { structuredQuery: { from: [{ collectionId: 'dati' }], orderBy: [{ field: { fieldPath: 'srv' }, direction: 'DESCENDING' }], limit: 1 } })) || []).filter(x => x.document);
    if (!ult.length || tsMs(ult[0].document.fields.srv.timestampValue) <= tsMs(S.meta.syncDa)) return 0;
  }
  for (;;) {
    const q = {
      from: [{ collectionId: 'dati' }],
      where: { fieldFilter: { field: { fieldPath: 'srv' }, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: da } } },
      orderBy: [{ field: { fieldPath: 'srv' }, direction: 'ASCENDING' }, { field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      limit: LIM
    };
    if (cursore) q.startAt = { values: [{ timestampValue: cursore.srv }, { referenceValue: cursore.name }], before: false };
    const docs = ((await chiamaFs(':runQuery', { structuredQuery: q })) || []).filter(x => x.document).map(x => x.document);
    const recs = docs.map(leggiDoc).filter(Boolean);
    n += await applica(recs);
    for (const r of recs) if (r.srv && (!max || tsMs(r.srv) > tsMs(max))) max = r.srv;
    if (docs.length < LIM) break;
    const ul = docs[docs.length - 1]; cursore = { srv: ul.fields.srv.timestampValue, name: ul.name };
  }
  if (max && max !== S.meta.syncDa) await setMeta('syncDa', max);
  if (tutto) await setMeta('syncArchivi', archivi);
  return n;
}
/* --- il giro: prima mando, poi ricevo --- */
async function giro() {
  if (!syncAttiva()) return;
  if (SYNC.corre) { SYNC.ancora = true; return; }
  SYNC.corre = true;
  try {
    if (navigator.onLine === false) { SYNC.stato = 'offline'; return; }
    let volte = 0;
    do {
      SYNC.ancora = false;
      await invia();
      const n = await ricevi();
      SYNC.stato = 'ok'; SYNC.msg = ''; SYNC.ultimo = Date.now();
      if (n || SYNC.ridisegna) aggiornaVista();
    } while (SYNC.ancora && ++volte < 3);
    await caricaRegole();   // regole dei punti (dalla 1.38.0): al massimo ogni 5 minuti
    inviaSpeseClienti();
    pubblicaVetrina().catch(e => console.warn('vetrina', e));
  } catch (e) {
    SYNC.stato = e.accesso ? 'accesso' : e instanceof TypeError ? 'offline' : 'errore';
    SYNC.msg = e.message;
  } finally { SYNC.corre = false; mostraStato(); }
}
function syncPresto() { if (!syncAttiva()) return; clearTimeout(SYNC.presto); SYNC.presto = setTimeout(giro, 1200); mostraStato(); }
function avviaSync() {
  clearInterval(SYNC.timer);
  if (!syncAttiva()) { SYNC.stato = 'spento'; return; }
  SYNC.timer = setInterval(() => { if (!document.hidden) giro(); }, 20000);
  giro();
}
window.addEventListener('online', () => giro());
document.addEventListener('visibilitychange', () => { if (!document.hidden) giro(); });
/* arrivano modifiche dagli altri: si ridisegna, ma non mentre si scrive in un modulo */
function aggiornaVista() {
  aggiornaBadge();
  const ae = document.activeElement;
  if (modal.open || ['prodotto', 'fornitore', 'impostazioni', 'chiusura', 'regole'].includes(current.name) || (current.name === 'pacco' && !String(current.arg || '').includes('/')) || (ae && ae.matches && ae.matches('input,textarea,select'))) { SYNC.ridisegna = true; return; }
  render();
}
function testoStato() {
  const n = S.coda.size, attesa = n ? ` · ${n === 1 ? '1 modifica' : n + ' modifiche'} da inviare` : '';
  switch (SYNC.stato) {
    case 'ok': return `Sincronizzato alle ${fmtOra(SYNC.ultimo)}${attesa}`;
    case 'offline': return `Senza internet${attesa}. Si sincronizza appena torna.`;
    case 'accesso': return 'Accesso scaduto: ricollega questo dispositivo in Impostazioni';
    case 'errore': return `Sincronizzazione non riuscita: ${SYNC.msg}${attesa}`;
    default: return syncAttiva() ? `Sincronizzo…${attesa}` : '';
  }
}
const classeStato = () => 'sync-stato ' + (SYNC.stato === 'ok' ? 'ok' : SYNC.stato === 'errore' || SYNC.stato === 'accesso' ? 'err' : '');
function mostraStato() {
  const c = document.getElementById('chipSync'); if (c) c.outerHTML = chipSync();   // Impostazioni (dalla 1.41.0)
  const el = document.getElementById('syncStato'); if (!el) return;
  el.textContent = testoStato();
  el.className = classeStato();
}
/* --- collegare un dispositivo --- */
async function registraDispositivo(nome) {
  const d = await chiamaFs('/dati/' + docId('sys', 'dispositivi'), null, 'GET');
  const usati = new Set();
  if (d && d.fields) for (const k of Object.keys(d.fields)) if (/^f_\d+$/.test(k)) usati.add(+k.slice(2));
  let slot = S.meta.syncSlot;
  if (!slot) { const liberi = []; for (let i = 10; i < 100; i++) if (!usati.has(i)) liberi.push(i); slot = liberi[Math.floor(Math.random() * liberi.length)] || 99; }
  await chiamaFs(':commit', { writes: [scrittura({ st: 'sys', id: 'dispositivi', set: { [slot]: { nome, dal: todayISO() } } }, nomiFs(syncConf()))] });
  await setMeta('syncSlot', slot);
}
/* Impostazioni › Collegamento (dalla 1.41.0; prima la carta «Più dispositivi insieme») */
function pagCollegamento() {
  const t = 'Collegamento';
  if (!syncPronta()) return { title: t, html: '<div class="imp"><p class="imp-testo">Per usare telefono e tablet insieme, con gli stessi dati. Non è ancora configurato per il negozio.</p></div>' };
  if (!syncAttiva()) return { title: t, html: `<div class="imp">
    <p class="imp-testo">Collega questo dispositivo al negozio: vendite, arrivi, scadenze e prodotti saranno uguali su tutti i dispositivi collegati, anche se si lavora insieme. Serve internet solo per collegarlo; dopo funziona anche senza e si aggiorna appena torna la rete.</p>
    <div class="imp-grp imp-campi">
      <label class="field">Email del negozio<input type="email" id="syEmail" autocomplete="username" value="${esc(syncConf().email || '')}"></label>
      <label class="field">Password<input type="password" id="syPw" autocomplete="current-password"></label>
      <label class="field">Nome di questo dispositivo<input type="text" id="syNome" value="${/tablet|ipad/i.test(navigator.userAgent) || (Math.min(screen.width, screen.height) >= 600) ? 'Tablet' : 'Telefono'}"></label>
    </div>
    <div class="imp-azioni"><button class="imp-pill primo grande" type="button" data-act="sync-collega">Collega</button></div></div>` };
  const disp = SYNC.dispositivi && SYNC.dispositivi.length ? SYNC.dispositivi.map(d => esc(d.nome)).join(', ') : '';
  return { title: t, html: `<div class="imp">
    <div class="imp-grp imp-statobox"><div id="syncStato" class="${classeStato()}">${esc(testoStato())}</div></div>
    <p class="imp-testo">Vendite, arrivi, scadenze e prodotti uguali su tutti i dispositivi del negozio.</p>
    <div class="imp-grp">${kvImp('Questo dispositivo', esc(S.meta.syncDev || ''))}${kvImp('Account', esc(S.meta.syncAuth.email || ''))}${disp ? kvImp('Collegati', disp) : ''}</div>
    <div class="imp-azioni"><button class="imp-pill primo grande" type="button" data-act="sync-ora">${svgI('sync')}Sincronizza</button><button class="imp-pill danger grande" type="button" data-act="sync-scollega">Scollega</button></div></div>` };
}

/* =========================================================
   NOTIFICHE DELLE SCADENZE (dalla 1.19.0)
   - ogni telefono collegato può riceverle: si iscrive alle notifiche di Chrome e lascia il suo indirizzo su Firebase
   - le chiavi per firmare le notifiche le crea il primo telefono e stanno su Firebase (le legge solo l'account del negozio)
   - ogni mattina il programma «notifiche/scadenze.mjs» (GitHub Actions) legge le scadenze e manda la notifica agli iscritti
   ========================================================= */
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const daB64u = t => { t = t.replace(/-/g, '+').replace(/_/g, '/'); while (t.length % 4) t += '='; return Uint8Array.from(atob(t), c => c.charCodeAt(0)); };
const pushPossibili = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const campoFs = d => k => { const v = d && d.fields && d.fields['f_' + k]; try { return v && v.stringValue != null ? JSON.parse(v.stringValue) : null; } catch (e) { return null; } };
async function chiaviNotifiche() {
  const leggi = async () => campoFs(await chiamaFs('/dati/' + docId('sys', 'vapid'), null, 'GET'))('pub');
  let pub = await leggi(); if (pub) return pub;
  // il primo telefono crea la coppia di chiavi (la parte privata resta su Firebase, per il programma che manda le notifiche)
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  pub = b64u(await crypto.subtle.exportKey('raw', k.publicKey));
  const priv = (await crypto.subtle.exportKey('jwk', k.privateKey)).d;
  try {
    await chiamaFs(':commit', { writes: [{ ...scrittura({ st: 'sys', id: 'vapid', set: { pub, priv } }, nomiFs(syncConf())), currentDocument: { exists: false } }] });
  } catch (e) { const gia = await leggi(); if (gia) return gia; throw e; }   // un altro telefono le ha create nello stesso momento
  return pub;
}
async function salvaIscrizione(sub) {
  const slot = String(S.meta.syncSlot || 0);
  await chiamaFs(':commit', { writes: [scrittura({ st: 'push', id: slot, set: { sub: sub.toJSON(), nome: S.meta.syncDev || 'Dispositivo', dal: todayISO() } }, nomiFs(syncConf()))] });
  await setMeta('pushIscritto', sub.endpoint);
}
async function attivaNotifiche() {
  if (!pushPossibili()) throw new Error('Su questo telefono le notifiche dell\'app non sono possibili');
  if (!syncAttiva()) throw new Error('Prima collega il telefono: Impostazioni › Collegamento');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifiche non permesse: si attivano dalle impostazioni di Chrome (Impostazioni sito → Notifiche)');
  const pub = await chiaviNotifiche();
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && sub.options && sub.options.applicationServerKey && b64u(sub.options.applicationServerKey) !== pub) { await sub.unsubscribe(); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: daB64u(pub) });
  await salvaIscrizione(sub);
}
async function disattivaNotifiche() {
  try { const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch (e) { }
  if (syncAttiva()) await chiamaFs(':commit', { writes: [scrittura({ st: 'push', id: String(S.meta.syncSlot || 0), del: true }, nomiFs(syncConf()))] });
  await setMeta('pushIscritto', null);
}
/* all'avvio: se Chrome ha cambiato l'indirizzo delle notifiche, lo si aggiorna su Firebase */
async function controllaIscrizione() {
  if (!S.meta.pushIscritto || !syncAttiva() || !pushPossibili()) return;
  if (Notification.permission !== 'granted') { await disattivaNotifiche(); return; }
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: daB64u(await chiaviNotifiche()) });
  if (sub.endpoint !== S.meta.pushIscritto) await salvaIscrizione(sub);
}
/* Impostazioni › Notifiche (dalla 1.41.0): l'interruttore è anche nella riga della pagina principale */
function statoNotifiche() {
  if (!pushPossibili()) return { st: 'Non possibili su questo telefono', cls: '' };
  if (!syncAttiva()) return { st: 'Prima collega il telefono', cls: 'warn' };
  if (Notification.permission === 'denied') return { st: 'Bloccate in Chrome', cls: 'err' };
  return { st: S.meta.pushIscritto ? 'Scadenze ogni mattina alle 8' : 'Spente', cls: '', interruttore: true, on: !!S.meta.pushIscritto };
}
const interruttoreNotifiche = on => `<span class="imp-switch"><input type="checkbox" data-act="push-cambia" aria-label="Notifiche delle scadenze su questo telefono"${on ? ' checked' : ''}><span></span></span>`;
function pagNotifiche() {
  const n = statoNotifiche();
  let corpo;
  if (!pushPossibili()) corpo = '<p class="imp-nota">Su questo telefono (o browser) le notifiche dell\'app non sono possibili.</p>';
  else if (!syncAttiva()) corpo = '<p class="imp-nota">Prima collega questo telefono: <a href="#impostazioni/collegamento">Impostazioni › Collegamento</a>.</p>';
  else if (Notification.permission === 'denied') corpo = '<div class="notice"><span>Le notifiche sono bloccate in Chrome. Per sbloccarle: tieni premuta l\'icona dell\'app → Informazioni app → Notifiche, oppure in Chrome Impostazioni sito → Notifiche.</span></div>';
  else corpo = `<div class="imp-grp"><label class="imp-riga"><span class="imp-tx"><span class="imp-tt">Su questo telefono</span><span class="imp-st">${n.on ? 'Attive' : 'Spente'}</span></span>${interruttoreNotifiche(n.on)}</label></div>
    ${n.on ? '<div class="imp-azioni"><button class="imp-pill grande" type="button" data-act="push-prova">Prova</button></div><p class="imp-nota">«Prova» mostra adesso la notifica di stamattina.</p>' : ''}`;
  return { title: 'Notifiche', html: `<div class="imp"><p class="imp-testo">Ogni mattina alle 8, su questo telefono: cosa è scaduto, cosa scade oggi e nei prossimi giorni (i rossi delle Scadenze). Se non scade niente, nessuna notifica.</p>${corpo}</div>` };
}
/* foglio Google collegato (dalla 1.20.0): lo script sta in foglio/Magazzino.gs e si incolla una volta nel foglio */
function pagFoglio() {
  return { title: 'Foglio Google', html: `<div class="imp">
    <p class="imp-testo">Un Foglio Google nell'account del negozio, collegato all'app nei due sensi: i <b>listini</b> (prezzi, nomi, codici, note, prodotti nuovi) si cambiano anche dal foglio e arrivano qui; <b>magazzino, scadenze e riepilogo</b> del mese si aggiornano da soli. Si prepara una volta, dal PC.</p>
    <div class="imp-grp imp-campi"><ol class="passi">
      <li>Entra in Google con l'account del negozio e apri <b>sheets.new</b> (un foglio nuovo). Dagli un nome.</li>
      <li>Menu <b>Estensioni → Apps Script</b>: cancella quello che c'è, incolla il codice (qui sotto) e premi <b>Salva</b>.</li>
      <li>Torna al foglio e ricarica la pagina: compare il menu <b>Magazzino</b>. Scegli <b>Collega all'app…</b> e dai il permesso (se Google dice «app non verificata»: Avanzate → Vai a…; è il vostro script).</li>
      <li>Di nuovo <b>Magazzino → Collega all'app…</b>, scrivi la password del negozio: in un paio di minuti compaiono i fogli.</li>
    </ol></div>
    <div class="imp-sez">Codice</div>
    <div class="imp-grp">
      <div class="imp-riga"><span class="imp-tx"><span class="imp-tt">Completo</span><span class="imp-st">Dal PC</span></span><button class="imp-pill" type="button" data-act="foglio-copia">Copia</button><a class="imp-pill" href="foglio/Magazzino.gs" target="_blank" rel="noopener">Apri</a></div>
      <div class="imp-riga"><span class="imp-tx"><span class="imp-tt">Breve</span><span class="imp-st">Dal tablet o dal telefono</span></span><button class="imp-pill" type="button" data-act="foglio-copia" data-breve="1">Copia</button></div>
    </div>
    <p class="imp-nota">Il codice breve sono tre righe che scaricano quello completo dall'app: si incolla senza errori anche dal tablet e si aggiorna da solo. Nel menu del foglio la voce è «Magazzino → Collega il foglio».</p>
    <p class="imp-nota">Il foglio si aggiorna ogni 10 minuti (o subito dal menu Magazzino). I fogli nascosti «_dati» e «_coda» servono allo script: non cancellarli.</p>
  </div>` };
}
/* =========================================================
   IMPOSTAZIONI (dalla 1.41.0): una pagina corta, a gruppi di righe. Ogni riga dice il valore di adesso
   e apre la sua pagina (#impostazioni/<nome>); i pulsanti dicono con una parola cosa fanno.
   Fino alla 1.40.0 erano 14 carte una sotto l'altra.
   ========================================================= */
let persistito = null;
const II = {
  nuvola: '<path d="M7 18a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.4 1.5A3.8 3.8 0 0 1 17.5 18M12 12v8M9 15l3-3 3 3"/>',
  persone: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c.8-3.5 3.2-5 6-5s5.2 1.5 6 5M16 4.5a3.5 3.5 0 0 1 0 7M18 15c1.6.6 2.6 2.2 3 5"/>',
  stella: '<path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z"/>',
  etichetta: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.2"/>',
  lucchetto: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  calendario: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  carrello: '<path d="M4 5h2l2 11h10l2-8H7"/><circle cx="9" cy="19.5" r="1.2"/><circle cx="17" cy="19.5" r="1.2"/>',
  uscita: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  sacco: '<path d="M6 8h12l-1.5 12h-9zM9 8V6a3 3 0 0 1 6 0v2"/>',
  catalogo: '<path d="M5 4h11l3 3v13H5zM9 9h7M9 13h7M9 17h4"/>',
  codici: '<path d="M4 7V5h3M17 5h3v2M20 17v2h-3M7 19H4v-2M8 9v6M11 9v6M14 9v6M17 9v6"/>',
  messaggio: '<path d="M4 5h16v11H9l-5 4z"/>',
  sync: '<path d="M4 12a8 8 0 0 1 13.7-5.6L20 9M20 4v5h-5M20 12a8 8 0 0 1-13.7 5.6L4 15M4 20v-5h5"/>',
  campana: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0"/>',
  lettore: '<path d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3M7 9v6M10 9v6M13 9v6M16 9v6"/>',
  scarica: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  foglio: '<rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M4 9.5h16M4 15h16M10 9.5v11"/>',
  scudo: '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  ripristina: '<path d="M4 12a8 8 0 1 0 2.3-5.7L4 8.6M4 4v4.6h4.6M12 8v4l3 2"/>',
  meno: '<path d="M5 12h14"/>',
  piu: '<path d="M5 12h14M12 5v14"/>'
};
const svgI = k => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${II[k]}</svg>`;
const FRECCIA = '<svg class="imp-freccia" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const kvImp = (k, v) => `<div class="imp-riga imp-kv"><span>${k}</span><b>${v}</b></div>`;
const plur = (n, uno, tanti) => `${n} ${n === 1 ? uno : tanti}`;
/* una riga: { href | act, ico, col, tt, st, stCls, stId, destra }; con «destra» (un pulsante o un interruttore) solo il testo porta alla pagina */
function rigaImp(o) {
  const corpo = `<span class="imp-ico ${o.col}">${svgI(o.ico)}</span><span class="imp-tx"><span class="imp-tt">${o.tt}</span>${o.st != null ? `<span class="imp-st ${o.stCls || ''}"${o.stId ? ` id="${o.stId}"` : ''}>${o.st}</span>` : ''}</span>`;
  if ('destra' in o) return `<div class="imp-riga">${o.href ? `<a class="imp-vai" href="${o.href}">${corpo}</a>` : `<span class="imp-vai">${corpo}</span>`}${o.destra}</div>`;
  if (o.act) return `<button class="imp-riga" type="button" data-act="${o.act}">${corpo}${FRECCIA}</button>`;
  return `<a class="imp-riga" href="${o.href}">${corpo}${FRECCIA}</a>`;
}
/* numero con − e + (il campo si può anche scrivere); ogni tocco salva subito */
const passoImp = (id, attr, val, { min = 0, max = '', etichetta = '' } = {}) => `<span class="imp-passi">`
  + `<button class="imp-passo" type="button" data-act="imp-passo" data-for="${id}" data-d="-1" aria-label="Meno">${svgI('meno')}</button>`
  + `<input type="number" inputmode="numeric" id="${id}" ${attr} min="${min}"${max !== '' ? ` max="${max}"` : ''} value="${val}" aria-label="${esc(etichetta)}">`
  + `<button class="imp-passo" type="button" data-act="imp-passo" data-for="${id}" data-d="1" aria-label="Più">${svgI('piu')}</button></span>`;
const giorniBackup = () => { const lb = S.meta.lastBackup; return lb ? -daysUntil(lb.slice(0, 10)) : null; };
function chipSync() {
  if (!syncPronta()) return '';
  if (!syncAttiva()) return '<a class="imp-chip warn" id="chipSync" href="#impostazioni/collegamento"><i></i>Non collegato</a>';
  const [c, t] = SYNC.stato === 'ok' ? ['ok', 'Sincronizzato ' + fmtOra(SYNC.ultimo)] : SYNC.stato === 'offline' ? ['warn', 'Senza internet']
    : SYNC.stato === 'errore' || SYNC.stato === 'accesso' ? ['err', 'Non sincronizzato'] : ['', 'Sincronizzo…'];
  return `<a class="imp-chip ${c}" id="chipSync" href="#impostazioni/collegamento"><i></i>${t}${S.coda.size ? ` · ${S.coda.size} da inviare` : ''}</a>`;
}
function chipBackup() {
  const gg = giorniBackup();
  const [c, t] = gg == null ? ['err', 'Nessun backup'] : gg >= 3 ? ['err', `Backup ${gg} giorni fa`] : gg === 0 ? ['ok', 'Backup fatto oggi'] : ['', gg === 1 ? 'Backup ieri' : `Backup ${gg} giorni fa`];
  return `<a class="imp-chip ${c}" href="#impostazioni/backup"><i></i>${t}</a>`;
}
const quandoVetrina = () => { const q = S.meta.vetrinaQuando; if (!q) return ''; const d = todayISO(new Date(q)); return (d === todayISO() ? 'oggi' : 'il ' + fmtDate(d)) + ' alle ' + fmtOra(q); };
const testoRegole = R => `${plur(R.ppe.tutti, 'punto', 'punti')} per euro · buono ${euroTondi(R.valoreBuonoCent)} ogni ${R.sogliaBuono}`;

function paginaImpostazioni() {
  const s = settings(), R = Punti.REGOLE, gg = giorniBackup(), lb = S.meta.lastBackup, oggi = todayISO(), conf = confTessere();
  const perId = id => id ? prodotto(id) : null;
  const pS = perId((conf.settimanali || {})[Punti.util.lunedi(oggi)]), pD = perId((conf.dolciMese || {})[oggi.slice(0, 7)]);
  const mancano = [!pS && 'settimana', !pD && 'dolce'].filter(Boolean);
  const v = calcolaVetrina(), nV = v.ultimi.length + v.salvali.length + v.bottega.length;
  const su = [...catSoloUscite()].filter(c => c && c !== SENZA_CAT), fs = [...regolaSU().forn].map(id => fornitore(id)).filter(Boolean).map(f => f.nome);
  const nomiSU = [...su, ...fs];
  const no = statoNotifiche(), tardi = gg == null || gg >= 3;
  const bkSt = gg == null ? 'Mai fatto · da fare oggi' : gg === 0 ? 'Fatto oggi' : `Ultimo il ${fmtDate(lb.slice(0, 10))}${gg >= 3 ? ' · da fare oggi' : ''}`;
  const coll = !syncPronta() ? ['Non configurato', ''] : !syncAttiva() ? ['Non collegato', 'warn'] : [`«${esc(S.meta.syncDev || 'Dispositivo')}» · collegato al negozio`, ''];
  return `<div class="imp">
    <div class="imp-chips">${chipSync()}${chipBackup()}</div>

    <div class="imp-sez">Oggi</div>
    <div class="imp-grp">${rigaImp({ href: '#impostazioni/backup', ico: 'nuvola', col: tardi ? 'rosso' : 'verde', tt: 'Backup su Drive', st: bkSt, stCls: tardi ? 'err' : '', destra: '<button class="imp-pill primo" type="button" data-act="backup">Backup</button>' })}</div>

    <div class="imp-sez">App clienti</div>
    <div class="imp-grp">
      ${syncAttiva() ? rigaImp({ href: '#impostazioni/iscritti', ico: 'persone', col: 'blu', tt: 'Iscritti', st: esc(testoIscritti(S.meta.clientiApp)), stId: 'stIscritti' }) : ''}
      ${rigaImp({ href: '#impostazioni/prodotti', ico: 'stella', col: 'aran', tt: 'Prodotti del mese', st: mancano.length ? 'Da scegliere: ' + mancano.join(' e ') : `${esc(pS.nome)} · ${esc(pD.nome)}`, stCls: mancano.length ? 'warn' : '' })}
      ${rigaImp({ href: '#impostazioni/vetrina', ico: 'etichetta', col: 'aran', tt: 'Vetrina', st: `${plur(nV, 'prodotto', 'prodotti')} · ${S.meta.vetrinaQuando ? 'aggiornata ' + quandoVetrina() : 'non ancora pubblicata'}` })}
      ${rigaImp({ act: 'regole-apri', ico: 'lucchetto', col: 'viola', tt: 'Regole dei punti', st: testoRegole(R) })}
    </div>

    <div class="imp-sez">Negozio</div>
    <div class="imp-grp">
      ${rigaImp({ href: '#impostazioni/avvisi', ico: 'calendario', col: 'verde', tt: 'Avvisi di scadenza', st: `Secchi ${s.soglie.preferibilmente.join(' · ')} · freschi ${s.soglie.entro.join(' · ')}` })}
      ${rigaImp({ href: '#impostazioni/riordino', ico: 'carrello', col: 'verde', tt: 'Da ordinare', st: s.scortaMin ? `Quando ne restano ${plur(s.scortaMin, 'pezzo', 'pezzi')}` : 'Mai da solo' })}
      ${rigaImp({ href: '#impostazioni/solouscite', ico: 'uscita', col: 'verde', tt: 'Solo uscite', st: !nomiSU.length ? 'Nessuna' : nomiSU.length <= 2 ? esc(nomiSU.join(' · ')) : `${plur(su.length, 'categoria', 'categorie')} · ${plur(fs.length, 'fornitore', 'fornitori')}` })}
      ${rigaImp({ href: '#impostazioni/sfuso', ico: 'sacco', col: 'verde', tt: 'Sfuso', st: `Sacco finito sotto il ${s.avanzoSfuso}%` })}
      ${rigaImp({ href: '#impostazioni/catalogo', ico: 'catalogo', col: 'verde', tt: 'Catalogo', st: `${plur(S.prodotti.size, 'prodotto', 'prodotti')} · ${plur(S.fornitori.size, 'fornitore', 'fornitori')}` })}
      ${rigaImp({ href: '#etichette', ico: 'codici', col: 'verde', tt: 'Etichette', st: 'Codici a barre da stampare' })}
      ${rigaImp({ href: '#impostazioni/nome', ico: 'messaggio', col: 'verde', tt: 'Nome nei messaggi', st: esc(s.negozio) })}
    </div>

    <div class="imp-sez">Questo telefono</div>
    <div class="imp-grp">
      ${rigaImp({ href: '#impostazioni/collegamento', ico: 'sync', col: 'blu', tt: 'Collegamento', st: coll[0], stCls: coll[1] })}
      ${no.interruttore ? rigaImp({ href: '#impostazioni/notifiche', ico: 'campana', col: 'blu', tt: 'Notifiche', st: no.st, destra: interruttoreNotifiche(no.on) })
        : rigaImp({ href: '#impostazioni/notifiche', ico: 'campana', col: 'blu', tt: 'Notifiche', st: no.st, stCls: no.cls })}
      ${rigaImp({ href: '#impostazioni/lettore', ico: 'lettore', col: 'blu', tt: 'Lettore', st: `Ultimo codice: <span id="diagCodice">${esc(ultimoCodice || 'nessuno')}</span>`, destra: '<button class="imp-pill" type="button" data-act="camera">Prova</button>' })}
      ${rigaImp({ ico: 'scarica', col: 'blu', tt: 'App sul telefono', st: `Versione ${VERSIONE} · dati protetti: <span id="persist">${persistito == null ? '…' : persistito ? 'sì' : 'no'}</span>`, destra: installPrompt ? '<button class="imp-pill" type="button" data-act="installa">Installa</button>' : '' })}
    </div>

    <div class="imp-sez">Una volta sola</div>
    <div class="imp-grp">
      ${rigaImp({ href: '#impostazioni/foglio', ico: 'foglio', col: 'grigio', tt: 'Foglio Google', st: 'Listini e riepilogo del mese' })}
      ${syncAttiva() ? rigaImp({ href: '#impostazioni/sicurezza', ico: 'scudo', col: 'grigio', tt: 'Sicurezza', st: 'Regole di Firebase da copiare' }) : ''}
      ${rigaImp({ href: '#impostazioni/backup', ico: 'ripristina', col: 'grigio', tt: 'Ripristina', st: 'Sostituisce i dati con un backup' })}
    </div>
  </div>`;
}

/* --- le pagine delle righe --- */
function pagBackup() {
  const lb = S.meta.lastBackup;
  return { title: 'Backup', html: `<div class="imp">
    <p class="imp-testo">${syncAttiva() ? 'I dati sono anche sugli altri dispositivi collegati, ma il backup resta la copia di sicurezza.' : 'I dati stanno solo su questo telefono.'} Il backup crea un file: nel menu che si apre scegli <b>Drive</b>, poi in alto l'<b>account del negozio</b> e la cartella. Fallo ogni giorno a fine lavoro.</p>
    <div class="imp-grp">${kvImp('Ultimo backup', lb ? fmtDate(lb.slice(0, 10)) : 'mai')}</div>
    <div class="imp-azioni"><button class="imp-pill primo grande" type="button" data-act="backup">${svgI('nuvola')}Backup</button><button class="imp-pill danger grande" type="button" data-act="ripristina">Ripristina</button></div>
    <p class="imp-nota">«Ripristina» sostituisce tutti i dati di questo telefono con quelli di un file di backup.${syncAttiva() ? ' Con più dispositivi collegati non si usa: i dati arrivano dagli altri.' : ''}</p>
  </div>` };
}
function pagAvvisi() {
  const s = settings(), col = ['#B3261E', '#C9661A', '#D4B000'], nomi = ['Rosso', 'Arancione', 'Giallo'];
  const gruppo = (t, titolo) => `<div class="imp-sez">${titolo}</div><div class="imp-grp">${s.soglie[t].map((v, i) => `<div class="imp-riga"><span class="imp-pallino" style="background:${col[i]}"></span><span class="imp-tx"><span class="imp-tt">${nomi[i]}</span></span>${passoImp(`sg_${t}_${i}`, `data-soglia="${t}|${i}"`, v, { etichetta: `${titolo}, ${nomi[i].toLowerCase()}: giorni` })}</div>`).join('')}</div>`;
  return { title: 'Avvisi di scadenza', html: `<div class="imp" data-auto>
    <p class="imp-testo">Quanti giorni prima della scadenza il prodotto diventa rosso, arancione e giallo. Secchi e conserve sono quelli «da consumarsi preferibilmente entro», freschi quelli «da consumarsi entro».</p>
    ${gruppo('preferibilmente', 'Secchi e conserve')}${gruppo('entro', 'Freschi')}
    <p class="imp-nota salva-stato" aria-live="polite">Si salva da solo. I numeri sono giorni.</p>
  </div>` };
}
function pagRiordino() {
  return { title: 'Da ordinare', html: `<div class="imp" data-auto>
    <p class="imp-testo">Un prodotto a pezzi va da solo in «Da ordinare» quando ne restano:</p>
    <div class="imp-grp"><div class="imp-riga"><span class="imp-tx"><span class="imp-tt">Pezzi</span></span>${passoImp('sScorta', '', settings().scortaMin, { etichetta: 'Pezzi rimasti per andare in «Da ordinare»' })}</div></div>
    <p class="imp-nota">Vale per tutti i prodotti a pezzi; nella scheda di un prodotto si può scrivere un numero diverso. 0 = mai da solo.</p>
    <p class="imp-nota salva-stato" aria-live="polite">Si salva da solo.</p>
  </div>` };
}
function pagSoloUscite() {
  const su = catSoloUscite(), tutte = [...new Set([...categorieUsate(), ...su])].filter(c => c && c !== SENZA_CAT).sort((a, b) => (su.has(b) - su.has(a)) || a.localeCompare(b, 'it'));
  const fs = regolaSU().forn, lista = [...S.fornitori.values()].filter(f => fs.has(f.id)).sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
  const sw = (attr, on, nome) => `<label class="imp-riga basso"><span class="imp-tx"><span class="imp-tt">${esc(nome)}</span></span><span class="imp-switch"><input type="checkbox" ${attr}${on ? ' checked' : ''}><span></span></span></label>`;
  return { title: 'Solo uscite', html: `<div class="imp">
    <p class="imp-testo">Frutta e verdura e i prodotti di nostra produzione: per queste categorie non si registrano arrivi e inventario, al banco si scansionano e si scrive la quantità. Niente scadenze, niente «non risultava in negozio», niente ordini automatici.</p>
    <div class="imp-sez">Categorie</div>
    ${tutte.length ? `<div class="imp-grp">${tutte.map(c => sw(`data-act="cat-solo-uscite" data-c="${esc(c)}"`, su.has(c), c)).join('')}</div>` : '<p class="imp-nota">Nessuna categoria.</p>'}
    <div class="imp-sez">Fornitori</div>
    ${lista.length ? `<div class="imp-grp">${lista.map(f => sw(`data-act="forn-solo-uscite" data-f="${esc(f.id)}"`, true, f.nome)).join('')}</div>` : ''}
    <p class="imp-nota">${lista.length ? '' : 'Nessuno. '}Per aggiungere un fornitore (es. Nostra produzione): nella sua scheda spunta «Solo uscite».</p>
  </div>` };
}
function pagSfuso() {
  return { title: 'Sfuso', html: `<div class="imp" data-auto>
    <p class="imp-testo">Quando al sacco più vecchio resta meno di questa parte (polvere, pesate), l'app lo considera finito e passa al sacco dopo.</p>
    <div class="imp-grp"><div class="imp-riga"><span class="imp-tx"><span class="imp-tt">Avanzo del sacco</span><span class="imp-st">in %, da 0 a 30</span></span>${passoImp('sAvanzo', '', settings().avanzoSfuso, { max: 30, etichetta: 'Avanzo del sacco, in %' })}</div></div>
    <p class="imp-nota salva-stato" aria-live="polite">Si salva da solo.</p>
  </div>` };
}
function pagCatalogo() {
  return { title: 'Catalogo', html: `<div class="imp">
    <div class="imp-grp">${kvImp('Prodotti', S.prodotti.size)}${kvImp('Fornitori', S.fornitori.size)}${kvImp('Con codice a barre', [...S.prodotti.values()].filter(p => (p.codici || []).length).length)}${kvImp('Confezioni in negozio', lottiAttivi().length)}</div>
    <div class="imp-azioni"><button class="imp-pill grande" type="button" data-act="import-catalogo">Importa</button></div>
    <p class="imp-nota">«Importa» carica il catalogo dai listini (un file dell'app): aggiunge solo prodotti e fornitori che non ci sono già.</p>
  </div>` };
}
function pagNome() {
  return { title: 'Nome nei messaggi', html: `<div class="imp" data-auto>
    <div class="imp-grp imp-campi"><label class="field">Nome del negozio nei messaggi<input type="text" id="sNeg" value="${esc(settings().negozio)}"></label></div>
    <p class="imp-nota salva-stato" aria-live="polite">Si salva da solo.</p>
  </div>` };
}
function pagLettore() {
  return { title: 'Lettore', html: `<div class="imp">
    <p class="imp-testo">Scansiona un codice qualsiasi stando su questa pagina: qui sotto vedi cosa arriva al telefono.</p>
    <div class="imp-grp">${kvImp('Ultimo codice letto', `<span id="diagCodice">${esc(ultimoCodice || 'nessuno')}</span>`)}<div class="imp-riga imp-kv imp-alto"><span>Tasti ricevuti</span><b id="diagTasti" class="imp-mono">${esc(tastiRicevuti.join(' ') || '—')}</b></div></div>
    <div class="imp-azioni"><button class="imp-pill grande" type="button" data-act="camera">${svgI('lettore')}Prova</button></div>
    <p class="imp-nota">«Prova» apre la fotocamera.</p>
  </div>` };
}
const PAG_IMP = {
  backup: pagBackup, iscritti: pagIscritti, prodotti: pagProdottiMese, vetrina: pagVetrina, avvisi: pagAvvisi, riordino: pagRiordino,
  solouscite: pagSoloUscite, sfuso: pagSfuso, catalogo: pagCatalogo, nome: pagNome, collegamento: pagCollegamento, notifiche: pagNotifiche,
  lettore: pagLettore, foglio: pagFoglio, sicurezza: pagSicurezza
};
routes.impostazioni = arg => {
  const pag = arg && Object.prototype.hasOwnProperty.call(PAG_IMP, arg) ? PAG_IMP[arg]() : null;
  const r = pag || { title: 'Impostazioni', html: paginaImpostazioni(), mount: () => { if (syncAttiva()) setTimeout(() => aggiornaNumeriApp(), 0); } };
  return {
    title: r.title, html: r.html, back: pag ? '#impostazioni' : '#home',
    onScan: code => { const el = $('#diagCodice'); if (el) el.textContent = code; toast('Lettura riuscita: ' + code); },
    mount: b => {
      if (b.querySelector('[data-auto]')) autoSalva(b, () => leggiImpostazioni(b));
      if ($('#persist') && navigator.storage && navigator.storage.persisted) navigator.storage.persisted().then(v => { persistito = v; const el = $('#persist'); if (el) el.textContent = v ? 'sì' : 'no'; });
      if (r.mount) r.mount(b);
    }
  };
};
async function faiBackup(prima = '') {
  const data = { app: 'spesasfusa-magazzino', versione: 2, esportato: new Date().toISOString(), impostazioni: S.meta.settings || {} };
  for (const s of DATI) data[s] = [...S[s].values()];
  // Chrome su Android condivide solo alcuni tipi di file: il testo sì, il .json no.
  // Il backup è salvato come .txt (dentro c'è lo stesso contenuto) così si può scegliere Drive, l'account e la cartella.
  const nome = `magazzino-backup-${todayISO()}.txt`;
  const testo = JSON.stringify(data);
  const file = new File([testo], nome, { type: 'text/plain' });
  let puoCondividere = false;
  try { puoCondividere = !!(navigator.canShare && navigator.canShare({ files: [file] })); } catch (e) { }
  if (puoCondividere) {
    try {
      await navigator.share({ files: [file], title: 'Backup magazzino' });
      await setMeta('lastBackup', todayISO());
      render(); toast(prima + 'Backup inviato. Controlla che sia finito su Drive, nell\'account del negozio.'); return;
    } catch (e) {
      if (e && e.name === 'AbortError') { toast(prima + 'Il backup invece è stato annullato: il file non è andato su Drive.', { err: true }); return; }
    }
  }
  scaricaFile(testo, nome);
  await setMeta('lastBackup', todayISO());
  render();
  openModal(`${mhead('Backup salvato nei Download')}
    <p>Questo telefono non mi permette di aprire il menu per scegliere Drive, quindi il file <b>${esc(nome)}</b> è nella cartella <b>Download</b>.</p>
    <p class="muted small">Per metterlo su Drive: apri l'app <b>Drive</b> → scegli l'account del negozio → pulsante <b>+</b> → <b>Carica</b> → cartella Download → il file.</p>
    <button class="btn primary block" type="button" data-act="close-modal">Ho capito</button>`);
}
function scaricaFile(testo, nome) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([testo], { type: 'text/plain' })); a.download = nome;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
let fileMode = null;
$('#fileInput').addEventListener('change', async e => {
  const files = [...(e.target.files || [])]; e.target.value = '';
  e.target.multiple = false; e.target.accept = '.txt,.json,text/plain,application/json';
  if (!files.length) return;
  if (fileMode === 'fatture') { await importaFatture(files); return; }
  const f = files[0];
  let data;
  try { data = JSON.parse(await f.text()); } catch (err) { toast('Il file non è leggibile', { err: true }); return; }
  try {
    if (fileMode === 'catalogo') {
      if (data.app !== 'spesasfusa-catalogo' || !Array.isArray(data.prodotti)) throw new Error('Questo file non è un catalogo dell\'app');
      const fs = (data.fornitori || []).filter(x => !S.fornitori.has(x.id)).map(x => ({ id: x.id, nome: x.nome, daNominare: !!x.daNominare, metodo: x.metodo || '', telefono: x.telefono || '', email: x.email || '', sito: x.sito || '', note: x.note || '' }));
      const ps = data.prodotti.filter(x => !S.prodotti.has(x.id)).map(x => ({ id: x.id, nome: maiuscolo(x.nome), fornitoreId: x.fornitoreId || '', categoria: x.categoria || '', formato: maiuscolo(x.formato || ''), prezzoAcquisto: x.prezzoAcquisto ?? null, iva: x.iva ?? null, prezzoVendita: x.prezzoVendita ?? null, prezzoManuale: null, ricarico: x.ricarico || 50, codici: x.codici || (x.barcode ? [x.barcode] : []), tipoScadenza: x.tipoScadenza || 'preferibilmente', note: x.note || '', origine: x.origine || '' }));
      await saveMany('fornitori', fs); await saveMany('prodotti', ps);
      toast(`Catalogo caricato: ${ps.length} prodotti, ${fs.length} fornitori`);
    } else if (fileMode === 'ripristina') {
      if (data.app !== 'spesasfusa-magazzino') throw new Error('Questo file non è un backup dell\'app');
      const vecchio = !data.vendite && S.vendite.size ? ' Attenzione: è di una versione precedente e non contiene le vendite al banco.' : '';
      if (!(await confirmBox(`Il backup è del ${fmtDate((data.esportato || '').slice(0, 10))}. Sostituisco tutti i dati di questo telefono?${vecchio}`, { ok: 'Ripristina', danger: true }))) return;
      for (const s of DATI) { await tx(s, st => st.clear()); await tx(s, st => (data[s] || []).forEach(o => st.put(o))); }
      await setMeta('settings', data.impostazioni || {});
      await loadAll(); rebuildCodeIndex();
      if (!data.sprechi) { await setMeta('sprechiMigrati', false); await migraSprechi(); }
      toast('Dati ripristinati');
    }
    render();
  } catch (err) { toast(err.message, { err: true }); }
});

/* =========================================================
   Annulla l'ultima modifica / Rifai
   ========================================================= */
const valoreAttuale = x => x.store === 'meta' ? { id: x.id, value: S.meta[x.id] } : S[x.store].get(x.id);
async function applicaVersioni(v, quale) {
  ANN.applico = true;
  try {
    const per = new Map();
    for (const x of v.voci.values()) { if (!per.has(x.store)) per.set(x.store, { su: [], via: [] }); const g = per.get(x.store), o = x[quale];
      if (x.store === 'meta') await setMeta(x.id, o ? copia(o.value) : undefined);
      else if (o) g.su.push(copia(o)); else if (S[x.store].has(x.id)) g.via.push(x.id); }
    for (const [st, g] of per) { if (st === 'meta') continue; if (g.su.length) await saveMany(st, g.su); if (g.via.length) await removeMany(st, g.via); }
  } finally { ANN.applico = false; }
}
function descriviVoce(v) {
  const voci = [...v.voci.values()], di = st => voci.find(x => x.store === st), nome = x => {
    const o = x.dopo || x.prima || {}; if (x.store === 'prodotti' || x.store === 'fornitori') return o.nome || '';
    const p = o.prodottoId && prodotto(o.prodottoId); return p ? p.nome : ''; };
  const con = (t, x) => t + (x && nome(x) ? ' · ' + nome(x) : '');
  if (di('vendite')) { const x = di('vendite'); return con(x.prima && !x.dopo ? 'vendita tolta' : x.prima ? 'vendita cambiata' : x.dopo && x.dopo.tipo === 'reso' ? 'reso' : 'vendita', x); }
  if (di('sprechi')) { const x = di('sprechi'), o = x.dopo || x.prima || {}; return con(isCucina(o) ? (x.prima && !x.dopo ? 'cucina, tolto' : 'cucina') : 'spreco', x); }
  if (di('lotti')) { const x = di('lotti'); return con(!x.prima ? 'confezione aggiunta' : !x.dopo ? 'confezione tolta' : 'confezione cambiata', x); }
  if (di('ordini')) return 'ordine cambiato';
  if (di('chiusure')) return 'incasso del giorno';
  if (di('prodotti')) { const n = voci.filter(x => x.store === 'prodotti').length, x = di('prodotti'); return n > 1 ? `${n} prodotti` : con(!x.prima ? 'prodotto nuovo' : !x.dopo ? 'prodotto eliminato' : 'scheda', x); }
  if (di('fornitori')) return con('fornitore', di('fornitori'));
  if (di('meta')) return 'impostazioni';
  return 'ultima modifica';
}
async function annullaUltimo() {
  if (paginaSalva) await paginaSalva();     // quello che si sta scrivendo entra prima nella lista
  const v = ANN.pila.pop(); aggiornaUndo();
  if (!v) { toast('Niente da annullare'); return; }
  const dopoAncora = [...v.voci.values()].some(x => JSON.stringify(valoreAttuale(x) ?? null) !== JSON.stringify(x.dopo ?? null));
  if (dopoAncora && !(await confirmBox('Dopo questa modifica è cambiato ancora qualcosa (forse dall\'altro dispositivo). Rimetto lo stesso com\'era prima?', { ok: 'Rimetti com\'era', title: 'Annulla' }))) { ANN.pila.push(v); aggiornaUndo(); return; }
  await applicaVersioni(v, 'prima');
  ANN.rifare = v;
  render(); aggiornaUndo();
  setTimeout(() => toast(`Annullato: ${descriviVoce(v)}`, { action: { label: 'Rifai', run: rifaiUltimo } }), 60);
}
async function rifaiUltimo() {
  const v = ANN.rifare; if (!v) return;
  ANN.rifare = null;
  await applicaVersioni(v, 'dopo');
  ANN.pila.push(v);
  render(); aggiornaUndo();
  setTimeout(() => toast(`Rifatto: ${descriviVoce(v)}`), 60);
}

/* =========================================================
   Azioni (pulsanti)
   ========================================================= */
const A = {};

/* =========================================================
   TESSERE CLIENTI (dalla 1.34.0): l'app «La Spesa Sfusa per te»
   - al Banco, in Vendita, la tessera (LSS + 8 caratteri, QR o codice a barre) apre la spesa del cliente
   - le vendite scansionate dopo hanno i campi `spesa` (id) e `tessera` (codice, dalla 1.35.0); la spesa si chiude con
     «Fine spesa», con un'altra tessera o dopo 5 minuti senza scansioni; alla chiusura le righe ricevono `buonoSpesa`
   - al Banco la spesa resta raggruppata: aperta nella carta in cima, chiusa come un blocco solo in «Prima» (dalla 1.35.0)
   - le righe (importo, «Fatto in bottega», scadenza della confezione, pane, dolce del mese, prodotto della settimana)
     vanno su Firebase in clienti/{tessera}/spese/{id}; i punti li calcola punti.js, lo stesso file dell'app clienti
   - ogni correzione a una spesa chiusa (quantità, peso, riga annullata, codice collegato, «Annulla») la rimanda
     ricalcolata; se non restano righe, la spesa si toglie da Firebase (dalla 1.35.0)
   - le spese da mandare restano sul dispositivo (meta speseClienti) finché Firebase non le ha prese
   - vetrina per l'app clienti in vetrina/oggi e foto dei prodotti in vetrinaFoto/{id} (dalla 1.35.0)
   - i clienti leggono solo la loro scheda, la vetrina e le foto: il magazzino («dati») resta solo del negozio
   ========================================================= */
const SPESA_MS = 5 * 60 * 1000;
const codiceTessera = c => { const x = String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return /^LSS[A-Z0-9]{8}$/.test(x) ? x : null; };
const leggibileTessera = c => c.replace(/^LSS(.{4})(.{4})$/, 'LSS $1 $2');
const confTessere = () => S.meta.settings || {};
/* tessere di prova (dalla 1.46.0): prendono i punti da subito, anche prima della partenza; le sceglie il negozio nelle Regole dei punti */
const provaTessera = codice => !!codice && (confTessere().tessereProva || []).includes(codice);
const testoPartenza = () => { const d = Punti.partenza(); return d ? (d.slice(8) === '01' ? '1° ' + MESI[+d.slice(5, 7) - 1] : fmtDate(d)) : ''; };
function eBottega(p) { const f = p && S.fornitori.get(p.fornitoreId); return !!f && (RE_NOSTRA.test(f.nome || '') || f.metodo === 'interno'); }
/* la vendita appartiene alla spesa aperta (e la tiene viva altri 5 minuti) */
function spesaPerVendita() {
  const s = S.meta.spesaCliente;
  if (!s || Date.now() - s.ultimo >= SPESA_MS) return null;
  setMeta('spesaCliente', { ...s, ultimo: Date.now() });
  return { id: s.id, codice: s.codice };
}
/* una riga della spesa come la vuole punti.js */
function rigaPunti(v) {
  const p = prodotto(v.prodottoId), imp = importo(v), conf = confTessere();
  const scad = (v.prelievi || []).map(x => S.lotti.get(x.lottoId)).filter(l => l && l.scadenza).map(l => l.scadenza).sort();
  const bott = eBottega(p);
  const r = { nome: nomeVendita(v), importoCent: imp == null ? 0 : Math.round(imp * 100), bottega: bott, scadenza: scad[0] || null,
    pane: bott && /\bPANE\b/i.test(p.nome || ''), dolceDelMese: !!p && p.id === (conf.dolciMese || {})[v.data.slice(0, 7)],
    prodottoSettimana: !!p && p.id === (conf.settimanali || {})[Punti.util.lunedi(v.data)] };
  if (imp == null) r.senzaPrezzo = true;
  return r;
}
const venditeSpesa = id => [...S.vendite.values()].filter(v => v.spesa === id && v.tipo === 'vendita' && v.qta > 0).sort((a, b) => a.creato - b.creato);
/* l'ora in cui è cominciata una spesa (la prima riga): le regole dei punti sono quelle di quel momento (dalla 1.38.0) */
const inizioSpesa = vs => vs.length ? Math.min(...vs.map(v => v.creato || Date.now())) : Date.now();
const euroTondi = cent => fmtEuro(cent / 100).replace(',00', '');
/* il premio di una riga, scritto per chi è in cassa */
function premioRiga(v) {
  if (!v.spesa || v.tipo !== 'vendita') return '';
  const cod = v.tessera || (S.meta.spesaCliente && S.meta.spesaCliente.id === v.spesa ? S.meta.spesaCliente.codice : null);
  if (!Punti.attiva(v.data, provaTessera(cod))) return ` <span class="premio no">punti dal ${esc(testoPartenza())}</span>`;   // prima della partenza (dalla 1.46.0)
  const r = rigaPunti(v), cat = Punti.categoria(r, v.data, Punti.regoleAl(inizioSpesa(venditeSpesa(v.spesa)))), x = cat.ppe;
  const t = ['×' + x + ({ ultimi: ' ultimi giorni', salvali: ' Salvali tu', bottega: ' bottega', tutti: '' })[cat.tipo]];
  if (r.prodottoSettimana) t.push('prodotto della settimana');
  if (r.dolceDelMese) t.push('dolce del mese');
  if (r.pane) t.push('pane');
  if (r.senzaPrezzo) return ' <span class="premio no">senza prezzo: 0 punti</span>';
  return ' ' + t.map((s, i) => `<span class="premio ${i === 0 ? 'x' + ({ ultimi: 4, salvali: 3, bottega: 2, tutti: 1 })[cat.tipo] : 'm'}">${esc(s)}</span>`).join(' ');
}

async function apriSpesa(codice) {
  const prima = S.meta.spesaCliente;
  if (prima && prima.codice === codice && Date.now() - prima.ultimo < SPESA_MS) {
    await setMeta('spesaCliente', { ...prima, ultimo: Date.now() }); render(); toast('Spesa già aperta per questa tessera'); return;
  }
  if (prima) await chiudiSpesa(Date.now() - prima.ultimo >= SPESA_MS ? 'tempo' : 'nuova tessera');
  const s = { id: uid('sc'), codice, aperta: Date.now(), ultimo: Date.now(), data: todayISO(), buono: null, scheda: null, stato: syncAttiva() ? 'carico' : 'scollegato' };
  BANCO.modo = 'vendita'; clearTimeout(BANCO.timer);
  await setMeta('spesaCliente', s);
  render();
  toast(`Tessera ${leggibileTessera(codice)}: spesa aperta`);
  if (syncAttiva()) caricaScheda(s.id, codice);
}
/* la scheda del cliente: punti del mese e buoni da usare */
async function caricaScheda(id, codice) {
  let scheda = null, stato = 'ok';
  try {
    const d = await chiamaFs('/clienti/' + codice, null, 'GET');
    const lista = d ? ((await chiamaFs('/clienti/' + codice + '/spese?pageSize=300', null, 'GET')) || {}).documents || [] : [];
    const doc = d ? daFsObj(d.fields) : {};
    const cliente = { iscrittoIl: doc.iscrittoIl || null, amiche: doc.amiche || [], spese: lista.map(x => daFsObj(x.fields)), prova: provaTessera(codice) };
    const oggi = todayISO(), m = Punti.mese(cliente, oggi);
    scheda = { nuova: !d, nelBarattolo: m.nelBarattolo, buoni: Punti.buoni(cliente, oggi).filter(b => b.stato === 'da usare') };
  } catch (e) { stato = 'errore'; console.warn('scheda cliente', e); }
  const s = S.meta.spesaCliente;
  if (!s || s.id !== id) return;
  await setMeta('spesaCliente', { ...s, scheda, stato });
  if (current.name === 'banco') render();
}
async function chiudiSpesa(motivo = 'fine') {
  const s = S.meta.spesaCliente; if (!s) return;
  await setMeta('spesaCliente', null);
  const vs = venditeSpesa(s.id);
  if (!vs.length) { toast('Spesa chiusa senza prodotti: nessun punto'); if (current.name === 'banco') render(); return; }
  // il buono e la tessera restano scritti sulle righe: servono per ricalcolare la spesa se poi si corregge
  const daSegnare = vs.filter(v => (v.buonoSpesa || null) !== (s.buono || null) || v.tessera !== s.codice);
  if (daSegnare.length) await saveMany('vendite', daSegnare.map(v => ({ ...v, tessera: s.codice, buonoSpesa: s.buono || null })));
  const c = Punti.puntiSpesa({ data: s.data, quando: inizioSpesa(vs), righe: vs.map(rigaPunti), buonoUsato: s.buono || null }, provaTessera(s.codice));
  await segnaSpesaCliente(s.id, s.codice, s.data);
  toast(`${motivo === 'tempo' ? 'Spesa chiusa dopo 5 minuti senza scansioni' : 'Spesa chiusa'}: ${c.attesa ? `tessera ${leggibileTessera(s.codice)}, i punti partono il ${testoPartenza()}` : `${c.punti} punti alla tessera ${leggibileTessera(s.codice)}`}`, { ms: 6000 });
  if (current.name === 'banco') render();
}
/* una spesa chiusa da mandare (o rimandare ricalcolata): una voce sola per spesa, l'ultima vince */
async function segnaSpesaCliente(id, codice, data) {   // (1.36.0: prima si chiamava segnaSpesa e copriva quella dei Pagamenti)
  if (S.meta.spesaCliente && S.meta.spesaCliente.id === id) return;   // aperta: parte alla chiusura
  const lista = (S.meta.speseClienti || []).filter(x => (x.id || (x.spesa && x.spesa.id)) !== id);
  await setMeta('speseClienti', [...lista, { codice, id, data, v: Date.now() }]);
  clearTimeout(segnaSpesaCliente.t); segnaSpesaCliente.t = setTimeout(inviaSpeseClienti, 1500);
}
/* chiamata da save/saveMany/remove/removeMany: una riga di una spesa chiusa è cambiata */
function venditeToccate(coppie) {
  try {
    for (const [a, b] of coppie) {
      const r = b || a; if (!r || !r.spesa) continue;
      const cod = (b && b.tessera) || (a && a.tessera); if (!cod) continue;   // spese della 1.34.0 senza tessera sulle righe: non si ricalcolano
      if (S.meta.spesaCliente && S.meta.spesaCliente.id === r.spesa) continue;
      segnaSpesaCliente(r.spesa, cod, r.data);
    }
  } catch (e) { console.warn('spese dei clienti', e); }
}
/* --- valori di Firestore (le schede dei clienti usano i tipi veri, non il JSON di «dati») --- */
const fsVal = v => v === null || v === undefined ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v }
  : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : typeof v === 'string' ? { stringValue: v }
  : Array.isArray(v) ? { arrayValue: { values: v.map(fsVal) } } : { mapValue: { fields: fsObj(v) } };
const fsObj = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, fsVal(v)]));
const daFsVal = x => !x ? null : 'nullValue' in x ? null : 'booleanValue' in x ? x.booleanValue : 'integerValue' in x ? Number(x.integerValue) : 'doubleValue' in x ? x.doubleValue
  : 'stringValue' in x ? x.stringValue : 'timestampValue' in x ? x.timestampValue : 'arrayValue' in x ? (x.arrayValue.values || []).map(daFsVal) : 'mapValue' in x ? daFsObj(x.mapValue.fields) : null;
const daFsObj = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, daFsVal(v)]));
const nuovoCodiceAmica = () => { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', a = new Uint32Array(5); crypto.getRandomValues(a); return 'AMI' + [...a].map(x => A[x % 32]).join(''); };

let inviandoSC = false;
async function inviaSpeseClienti() {
  if (inviandoSC || !syncAttiva() || !(S.meta.speseClienti || []).length) return;
  inviandoSC = true;
  let tuttoOk = false;
  try {
    for (const voce of [...S.meta.speseClienti]) {
      if (voce.spesa) await scriviSpesaCliente(voce);   // voce della 1.34.0, con la spesa già pronta
      else await rimandaSpesa(voce);
      const chiave = voce.id || voce.spesa.id;
      await setMeta('speseClienti', (S.meta.speseClienti || []).filter(x => !((x.id || (x.spesa && x.spesa.id)) === chiave && (x.v || 0) === (voce.v || 0))));
    }
    tuttoOk = true;
  } catch (e) { console.warn('spese dei clienti: riprovo al prossimo giro', e); }
  finally {
    inviandoSC = false; if (current.name === 'impostazioni') render();
    // arrivata un'altra spesa (o una correzione) mentre si mandava: parte subito, senza aspettare il giro (dalla 1.37.0)
    if (tuttoOk && (S.meta.speseClienti || []).length) setTimeout(inviaSpeseClienti, 300);
  }
}
/* la scheda del cliente è cambiata: l'app sul suo telefono lo vede con una lettura sola e rilegge le spese (dalla 1.37.0) */
async function segnaSchedaCambiata(codice) {
  try { await chiamaFs('/clienti/' + codice + '?updateMask.fieldPaths=aggiornato&currentDocument.exists=true', { fields: fsObj({ aggiornato: new Date().toISOString() }) }, 'PATCH'); }
  catch (e) { /* scheda che non c'è: niente da segnare */ }
}
/* la spesa com'è adesso sul dispositivo: se non ha più righe si toglie dalla scheda del cliente */
async function rimandaSpesa({ codice, id, data }) {
  const vs = venditeSpesa(id);
  if (!vs.length) { await chiamaFs('/clienti/' + codice + '/spese/' + id, null, 'DELETE'); await segnaSchedaCambiata(codice); return; }
  const buono = (vs.find(v => v.buonoSpesa) || {}).buonoSpesa || null;
  const spesa = { id, data: vs[0].data || data, quando: inizioSpesa(vs), righe: vs.map(rigaPunti), buonoUsato: buono };
  const c = Punti.puntiSpesa(spesa, provaTessera(codice));
  await scriviSpesaCliente({ codice, spesa: { ...spesa, punti: c.punti, totaleCent: c.totaleCent, chiusa: new Date().toISOString(), dispositivo: S.meta.syncDev || '' } });
}
async function scriviSpesaCliente({ codice, spesa }) {
  const base = '/clienti/' + codice;
  let d = await chiamaFs(base, null, 'GET');
  if (!d) {   // iscrizione fatta senza internet: la scheda la crea il negozio
    await chiamaFs(base, { fields: fsObj({ iscrittoIl: spesa.data, codiceAmica: nuovoCodiceAmica(), creataDalNegozio: true }) }, 'PATCH');
    d = await chiamaFs(base, null, 'GET');
  }
  await chiamaFs(base + '/spese/' + spesa.id, { fields: fsObj(spesa) }, 'PATCH');
  // «Porta un'amica»: alla prima spesa di chi si è iscritto con un codice amica, 30 punti a chi l'ha invitato e 20 a lei
  const sch = daFsObj(d && d.fields);
  if (sch.invitatoDa && !sch.amicaPremiata) {
    const trovati = ((await chiamaFs(':runQuery', { structuredQuery: { from: [{ collectionId: 'clienti' }], where: { fieldFilter: { field: { fieldPath: 'codiceAmica' }, op: 'EQUAL', value: { stringValue: sch.invitatoDa } } }, limit: 2 } })) || []).filter(x => x.document);
    const am = trovati.length === 1 && !trovati[0].document.name.endsWith('/' + codice) ? trovati[0].document : null;
    if (am) {
      const sa = daFsObj(am.fields), lista = sa.amiche || [];
      if (!lista.some(a => a.ruolo === 'invita' && a.codice === codice))
        await chiamaFs('/' + am.name.split('/documents/')[1] + '?updateMask.fieldPaths=amiche', { fields: fsObj({ amiche: [...lista, { data: spesa.data, ruolo: 'invita', codice }] }) }, 'PATCH');
    }
    await chiamaFs(base + '?updateMask.fieldPaths=amiche&updateMask.fieldPaths=amicaPremiata', { fields: fsObj({ amiche: [...(sch.amiche || []), ...(am ? [{ data: spesa.data, ruolo: 'invitata' }] : [])], amicaPremiata: true }) }, 'PATCH');
    if (am) await segnaSchedaCambiata(am.name.split('/').pop());
  }
  await segnaSchedaCambiata(codice);
}
/* la spesa aperta, in cima al Banco, con le sue righe; l'ultimo prodotto con − e + (dalla 1.42.0) */
function cartaSpesa(ultimoId = null) {
  const s = S.meta.spesaCliente; if (!s) return '';
  const vs = venditeSpesa(s.id), prova = provaTessera(s.codice), c = Punti.puntiSpesa({ data: s.data, quando: inizioSpesa(vs), righe: vs.map(rigaPunti), buonoUsato: s.buono }, prova), R = Punti.REGOLE;
  const sch = s.scheda, buoni = sch ? sch.buoni : [];
  const info = s.stato === 'carico' ? 'Leggo la scheda del cliente…' : s.stato === 'scollegato' ? 'Dispositivo non collegato: i punti partono quando lo colleghi'
    : s.stato === 'errore' ? 'Scheda non letta (internet?): i punti si scrivono lo stesso' : sch.nuova ? 'Tessera nuova: la scheda si crea con questa spesa'
    : `Nel barattolo ${sch.nelBarattolo} punti`;
  const partenza = c.attesa ? `<div class="bn-sp-nota"><b>I punti partono il ${esc(testoPartenza())}</b>: questa spesa si registra, ma dà 0 punti.</div>`
    : prova && !Punti.attiva(s.data, false) ? '<div class="bn-sp-nota"><b>Tessera di prova</b>: prende i punti da subito.</div>' : '';   // dalla 1.46.0
  const valB = b => euroTondi((b && b.valoreCent) || R.valoreBuonoCent);
  const buono = s.buono ? `<div class="bn-buono usato"><span><b>Buono da ${valB(buoni.find(b => b.id === s.buono))} usato</b>: batti lo sconto in cassa. In questa spesa si tolgono ${R.puntiTolti} punti.</span><button class="bn-pill" type="button" data-act="spesa-buono-togli">Togli</button></div>`
    : buoni.length ? (c.totaleCent >= R.spesaMinimaBuonoCent ? `<div class="bn-buono"><span><b>Buono da ${valB(buoni[0])}</b> da usare: la spesa supera ${euroTondi(R.spesaMinimaBuonoCent)}${buoni.length > 1 ? ` (ne ha ${buoni.length})` : ''}</span><button class="bn-pill scuro" type="button" data-act="spesa-buono">Buono</button></div>`
      : `<div class="bn-sp-nota">Ha un buono da ${valB(buoni[0])}: si usa da ${euroTondi(R.spesaMinimaBuonoCent)} di spesa.</div>`) : '';
  const righe = [...vs].reverse().map(v => v.id === ultimoId ? rigaUltimaSpesa(v) : rigaVendita(v)).join('');
  return `<section class="bn-spesa" aria-label="Spesa del cliente">
    <div class="bn-sp-testa"><span class="bn-sp-ico">${svgB(ICO_TESSERA, 22)}</span><span class="bn-tx"><span class="bn-lab">Spesa con la tessera</span><span class="bn-sp-cod">${esc(leggibileTessera(s.codice))}</span></span><span class="bn-sp-punti"><b>${c.punti}</b><span>punti</span></span></div>
    <div class="bn-sp-info"><b>${vs.length === 1 ? '1 riga' : vs.length + ' righe'} · ${fmtEuro(c.totaleCent / 100)}</b> <span>${esc(info)}</span></div>
    ${partenza}${buono}
    ${righe ? `<div class="bn-sp-righe">${righe}</div>` : '<div class="bn-sp-vuota">Scansiona i prodotti del cliente.</div>'}
    <div class="bn-sp-fine"><button class="bn-chiudi" type="button" data-act="spesa-fine">${svgB(ICO_OK, 22)}Chiudi</button><div class="bn-sp-nota">Si chiude da sola con un'altra tessera o dopo 5 minuti senza scansioni.</div></div></section>`;
}
/* una spesa chiusa, nell'elenco del Banco: un blocco solo che si apre */
function datiSpesaChiusa(vs) {
  const ord = [...vs].sort((a, b) => b.creato - a.creato), valide = vs.filter(v => v.tipo === 'vendita' && v.qta > 0);
  const buono = (vs.find(v => v.buonoSpesa) || {}).buonoSpesa || null, cod = (vs.find(v => v.tessera) || {}).tessera;
  const tot = vs.reduce((t, v) => t + (importo(v) || 0), 0), inizio = Math.min(...vs.map(v => v.creato));
  const c = Punti.puntiSpesa({ data: vs[0].data, quando: inizio, righe: valide.map(rigaPunti), buonoUsato: buono }, provaTessera(cod));
  return { ord, valide, buono, cod, c, tot, inizio };
}
/* la spesa appena chiusa, in alto al Banco finché non si scansiona il prodotto dopo (dalla 1.35.1) */
function cartaSpesaChiusa(id, vs) {
  const { ord, valide, buono, cod, c, tot } = datiSpesaChiusa(vs);
  return `<section class="bn-spesa chiusa" aria-label="Spesa chiusa">
    <div class="bn-sp-testa"><span class="bn-sp-ico">${svgB(ICO_OK, 22)}</span><span class="bn-tx"><span class="bn-lab">Spesa chiusa · tessera</span><span class="bn-sp-cod">${cod ? esc(leggibileTessera(cod)) : '–'}</span></span><span class="bn-sp-punti"><b>${c.punti}</b><span>punti</span></span></div>
    <div class="bn-sp-info"><b>${valide.length === 1 ? '1 riga' : valide.length + ' righe'} · ${fmtEuro(tot)}</b>${buono ? ' <span>buono usato</span>' : ''}</div>
    <div class="bn-sp-righe">${ord.map(v => rigaVendita(v)).join('')}</div>
    <div class="bn-sp-nota">Per correggere tocca una riga: i punti del cliente si rimandano da soli. Al prodotto dopo, la spesa passa in «Prima».</div></section>`;
}
function bloccoSpesa(id, vs, dentroTessera = false) {
  const { ord, valide, buono, cod, c, tot, inizio } = datiSpesaChiusa(vs);
  return `<details class="spesa-blocco"><summary><span class="sb-main"><span class="sb-tit">${dentroTessera ? 'Spesa delle ' + fmtOra(inizio) : cod ? 'Tessera ' + esc(leggibileTessera(cod)) : 'Spesa con la tessera'}</span>
    <span class="sb-sub">${fmtOra(inizio)} · ${valide.length === 1 ? '1 riga' : valide.length + ' righe'} · ${fmtEuro(tot)}${buono ? ' · buono usato' : ''}</span></span><span class="sb-punti"><b>${c.punti}</b> punti</span></summary>
    <div class="list">${ord.map(v => rigaVendita(v)).join('')}</div></details>`;
}
/* l'elenco «Prima» del Banco: le righe delle spese con la tessera restano insieme */
function elencoBanco(resto, tutte, vend = true, salta = null) {
  const aperta = vend && S.meta.spesaCliente ? S.meta.spesaCliente.id : null, visti = new Set(), out = [];
  for (const v of resto) {
    if (v.spesa && (v.spesa === aperta || v.spesa === salta)) continue;   // sono nella carta della spesa aperta (o di quella appena chiusa)
    if (v.spesa) { if (!visti.has(v.spesa)) { visti.add(v.spesa); out.push(bloccoSpesa(v.spesa, tutte.filter(x => x.spesa === v.spesa))); } }
    else out.push(rigaVendita(v));
  }
  return out;
}
setInterval(() => { const s = S.meta && S.meta.spesaCliente; if (s && Date.now() - s.ultimo >= SPESA_MS) inCoda(() => chiudiSpesa('tempo')); }, 15000);
A['spesa-fine'] = () => inCoda(() => chiudiSpesa('fine'));
A['spesa-buono'] = async () => { const s = S.meta.spesaCliente; if (!s || !s.scheda || !s.scheda.buoni.length) return; await setMeta('spesaCliente', { ...s, buono: s.scheda.buoni[0].id, ultimo: Date.now() }); render(); toast(`Buono usato: batti lo sconto di ${euroTondi(s.scheda.buoni[0].valoreCent || Punti.REGOLE.valoreBuonoCent)} in cassa`); };
A['spesa-buono-togli'] = async () => { const s = S.meta.spesaCliente; if (!s) return; await setMeta('spesaCliente', { ...s, buono: null, ultimo: Date.now() }); render(); };

/* --- vetrina per l'app clienti (dalla 1.35.0): missioni, ultimi giorni ×4, «Salvali tu» ×3, «Nostra produzione» ×2 ---
   Si pubblica su Firebase in vetrina/oggi dopo ogni giro di sincronizzazione, solo se è cambiata (o ogni 6 ore). */
function calcolaVetrina() {
  const oggi = todayISO(), conf = confTessere(), lun = Punti.util.lunedi(oggi), mese = oggi.slice(0, 7), RV = Punti.REGOLE;   // le regole di adesso (dalla 1.38.0 si cambiano)
  const voce = (p, extra = {}) => { const pr = prezzoVendita(p); return { id: p.id, nome: p.nome, prezzoCent: pr == null ? null : Math.round(pr * 100), unita: isSfuso(p) ? (inLitri(p) ? 'l' : 'kg') : 'pz', categoria: catDi(p) || '', foto: p.fotoVetrina || null, ...extra }; };
  // la confezione che scade prima, tra quelle non scadute e non «gestite» (in sconto, in vista, usate in laboratorio: dalla 1.37.0 non vanno in vetrina)
  const lottoDi = p => lottiFEFO(p.id).find(x => x.scadenza && x.scadenza >= oggi && !x.gestito) || null;
  const giorniDi = p => { const l = lottoDi(p); return l ? Punti.util.giorniTra(oggi, l.scadenza) : null; };
  const scadeDi = p => { const l = lottoDi(p); return l ? l.scadenza : null; };
  const ultimi = [], salvali = [], bottega = [];
  for (const p of S.prodotti.values()) {
    if (prezzoVendita(p) == null) continue;
    // il gruppo è la regola che dà più punti, come alla cassa; in vetrina solo se dà più di «tutti i prodotti»
    const g = giorniDi(p), cat = Punti.categoria({ bottega: eBottega(p), scadenza: scadeDi(p) }, oggi, RV);
    if (cat.ppe <= RV.ppe.tutti) continue;
    if (cat.tipo === 'ultimi') ultimi.push(voce(p, { giorni: g, scade: scadeDi(p), ppe: cat.ppe }));
    else if (cat.tipo === 'salvali') salvali.push(voce(p, { giorni: g, scade: scadeDi(p), ppe: cat.ppe }));
    else if (cat.tipo === 'bottega') bottega.push(voce(p, { ppe: cat.ppe }));
  }
  const perGiorni = (a, b) => a.giorni - b.giorni || a.nome.localeCompare(b.nome, 'it');
  ultimi.sort(perGiorni); salvali.sort(perGiorni); bottega.sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
  const missioni = [], R = Punti.REGOLE.missioni, mi = id => R.find(x => x.id === id);
  const ps = prodotto((conf.settimanali || {})[lun]);
  if (ps) missioni.push({ tipo: 'settimana', titolo: mi('settimana').titolo, testo: mi('settimana').testo, punti: mi('settimana').punti, prodotti: [voce(ps, { giorni: giorniDi(ps), scade: scadeDi(ps) })] });
  const dm = prodotto((conf.dolciMese || {})[mese]);
  if (dm) missioni.push({ tipo: 'dolce', titolo: mi('dolce').titolo, testo: mi('dolce').testo, punti: mi('dolce').punti, prodotti: [voce(dm)] });
  const pani = [...S.prodotti.values()].filter(p => eBottega(p) && /\bPANE\b/i.test(p.nome || '') && prezzoVendita(p) != null).sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
  if (pani.length) missioni.push({ tipo: 'pane', titolo: mi('pane').titolo, testo: mi('pane').testo, punti: mi('pane').punti, prodotti: pani.map(p => voce(p)) });
  return { giorno: oggi, missioni, ultimi, salvali, bottega };
}
let vetrinaTentata = 0;
async function pubblicaVetrina({ forza = false } = {}) {
  if (!syncAttiva()) return false;
  const attesa = 10000 - (Date.now() - vetrinaTentata);   // 1.37.0: al massimo ogni 10 secondi (prima 2 minuti); si scrive solo se è cambiata
  if (!forza && attesa > 0) { if (!pubblicaVetrina.t) pubblicaVetrina.t = setTimeout(() => { pubblicaVetrina.t = null; pubblicaVetrina().catch(e => console.warn('vetrina', e)); }, attesa); return false; }
  vetrinaTentata = Date.now();
  const v = calcolaVetrina(), firma = JSON.stringify(v);
  if (!forza && firma === S.meta.vetrinaFirma && Date.now() - (S.meta.vetrinaQuando || 0) < 6 * 3600000) return false;
  await chiamaFs('/vetrina/oggi', { fields: fsObj({ ...v, aggiornato: new Date().toISOString() }) }, 'PATCH');
  await setMeta('vetrinaFirma', firma); await setMeta('vetrinaQuando', Date.now());
  return true;
}
A['vetrina-ora'] = async () => {
  try { await pubblicaVetrina({ forza: true }); toast('Vetrina aggiornata nell\'app dei clienti'); render(); }
  catch (e) { toast('Vetrina non aggiornata: ' + e.message, { err: true }); }
};
/* --- foto del prodotto per la vetrina (dalla 1.35.0): una foto sola, rimpicciolita sul telefono, in vetrinaFoto/{id} --- */
function rimpicciolisci(file, lato = 800) {
  return new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, lato / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      let q = 0.82, d = c.toDataURL('image/jpeg', q);
      while (d.length > 700000 && q > 0.4) { q -= 0.12; d = c.toDataURL('image/jpeg', q); }
      ok(d);
    };
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error('immagine non leggibile')); };
    img.src = url;
  });
}
function cardFotoVetrina(p) {
  return `<div class="card" id="pFotoCard"><h3>Foto per l'app clienti</h3>
    <div class="foto-vetrina" id="pFoto">${p.fotoVetrina ? '<span class="faint small">Carico la foto…</span>' : '<span class="faint small">Nessuna foto: nell\'app compare un\'icona.</span>'}</div>
    <div class="btn-grid" style="grid-template-columns:1fr 1fr"><label class="btn" style="cursor:pointer">${p.fotoVetrina ? 'Cambia foto' : 'Scatta o scegli'}<input type="file" accept="image/*" id="pFotoFile" hidden></label>
      <button class="btn" type="button" data-act="foto-togli" data-id="${esc(p.id)}" ${p.fotoVetrina ? '' : 'disabled'}>Togli</button></div>
    <div class="faint small">La foto va su Firebase e compare nelle Promozioni dell'app quando il prodotto è in vetrina. Serve internet.</div></div>`;
}
async function montaFotoVetrina(b, p) {
  const box = b.querySelector('#pFoto'), inp = b.querySelector('#pFotoFile');
  if (box && p.fotoVetrina && syncAttiva()) {
    try { const d = await chiamaFs('/vetrinaFoto/' + p.id, null, 'GET'); const f = d && daFsObj(d.fields); if (f && f.dataUrl && box.isConnected) box.innerHTML = `<img src="${f.dataUrl}" alt="Foto di ${esc(p.nome)}">`; }
    catch (e) { if (box.isConnected) box.innerHTML = '<span class="faint small">Foto non letta (internet?)</span>'; }
  }
  if (inp) inp.onchange = async () => {
    const f = inp.files && inp.files[0]; if (!f) return;
    if (!syncAttiva()) { toast('Collega il dispositivo per caricare la foto', { err: true }); return; }
    try {
      toast('Carico la foto…');
      const dataUrl = await rimpicciolisci(f), ora = Date.now();
      await chiamaFs('/vetrinaFoto/' + p.id, { fields: fsObj({ dataUrl, aggiornato: ora }) }, 'PATCH');
      await save('prodotti', { ...prodotto(p.id), fotoVetrina: ora });
      toast('Foto salvata'); render();
    } catch (e) { toast('Foto non salvata: ' + e.message, { err: true }); }
  };
}
A['foto-togli'] = async el => {
  const p = prodotto(el.dataset.id); if (!p) return;
  if (!(await confirmBox('Tolgo la foto di questo prodotto dall\'app dei clienti?', { ok: 'Togli', danger: true }))) return;
  try { if (syncAttiva()) await chiamaFs('/vetrinaFoto/' + p.id, null, 'DELETE'); await save('prodotti', { ...prodotto(p.id), fotoVetrina: null }); toast('Foto tolta'); render(); }
  catch (e) { toast('Foto non tolta: ' + e.message, { err: true }); }
};
/* Impostazioni: prodotto della settimana, dolce del mese, vetrina */
/* ---------- Regole dei punti (dalla 1.38.0) ----------
   Le cambia il negozio da Impostazioni › Regole dei punti, con un PIN uguale per tutti i telefoni (in dati/sys~pinRegole,
   solo l'impronta SHA-256 con il sale). Ogni cambio è una versione in regole/punti con l'ora d'inizio: vale da subito,
   e le spese già fatte restano con le regole di prima (punti.js). Le leggono il Magazzino e l'app clienti. */
let regoleLette = 0, REG_SBLOCCO = 0, pinSbagliati = 0, pinFermoFino = 0;
function applicaRegole() { const r = S.meta.regolePunti || {}; Punti.impostaRegole(r.versioni || []); Punti.impostaAvvio(r.avvio); }   // avvio: dalla 1.46.0
async function caricaRegole(forza = false) {
  if (!syncAttiva() || (!forza && Date.now() - regoleLette < 300000)) return;
  regoleLette = Date.now();
  try {
    const d = await chiamaFs('/regole/punti', null, 'GET'), f = d ? daFsObj(d.fields) : {};
    const versioni = f.versioni || [], avvio = f.avvio || null, prima = S.meta.regolePunti || {};
    if (JSON.stringify([versioni, avvio]) !== JSON.stringify([prima.versioni || [], prima.avvio || null])) {
      await setMeta('regolePunti', { versioni, avvio, letto: Date.now() }); applicaRegole(); aggiornaVista();
    }
  } catch (e) { regoleLette = 0; console.warn('regole dei punti', e); }
}
const esaPin = async (pin, sale) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sale + ':' + pin)))].map(x => x.toString(16).padStart(2, '0')).join('');
async function leggiPin() { const d = await chiamaFs('/dati/sys~pinRegole', null, 'GET'); return d ? daFsObj(d.fields) : null; }
async function scriviPin(pin) {
  const a = new Uint8Array(16); crypto.getRandomValues(a);
  const sale = [...a].map(x => x.toString(16).padStart(2, '0')).join('');
  await chiamaFs('/dati/sys~pinRegole', { fields: fsObj({ sale, hash: await esaPin(pin, sale), aggiornato: new Date().toISOString(), dispositivo: S.meta.syncDev || '' }) }, 'PATCH');
}
const dataOra = ms => new Date(ms).toLocaleString('it-IT', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const NOMI_REGOLE = [
  ['ppe.tutti', 'Tutti i prodotti (punti per euro)'], ['ppe.bottega', 'Fatto in bottega (punti per euro)'], ['ppe.salvali', '«Salvali tu» (punti per euro)'], ['ppe.ultimi', 'Ultimi giorni (punti per euro)'],
  ['giorniSalvali', '«Salvali tu»: scade entro (giorni)'], ['giorniUltimi', 'Ultimi giorni: scade entro (giorni)'],
  ['sogliaBuono', 'Punti per un buono'], ['valoreBuonoCent', 'Valore del buono', 'euro'], ['spesaMinimaBuonoCent', 'Spesa minima per usarlo', 'euro'], ['puntiTolti', 'Punti tolti nella spesa con il buono'],
  ['giornoAvviso', 'Avviso «ti mancano…» dal giorno'], ['iscrizione', 'Benvenuto (iscrizione)'], ['amicaChiInvita', 'Amica: a chi invita'], ['amicaInvitata', 'Amica: all’amica'],
  ['m.settimana.punti', 'Prodotto della settimana: punti'], ['m.settimana.serve', 'Prodotto della settimana: settimane'], ['m.pane.punti', 'Pane della settimana: punti'], ['m.pane.serve', 'Pane: giorni nella settimana'], ['m.dolce.punti', 'Dolce del mese: punti']
];
const valoreRegola = (R, k) => { const p = k.split('.'); if (p[0] === 'm') return (R.missioni.find(x => x.id === p[1]) || {})[p[2]]; return p.length === 2 ? R[p[0]][p[1]] : R[k]; };
const mostraRegola = (R, [k, , tipo]) => tipo === 'euro' ? euroTondi(valoreRegola(R, k)) : String(valoreRegola(R, k));
const differenzeRegole = (a, b) => NOMI_REGOLE.filter(([k]) => valoreRegola(a, k) !== valoreRegola(b, k)).map(n => `${n[1]}: ${mostraRegola(a, n)} → ${mostraRegola(b, n)}`);
routes.regole = () => {
  const titolo = 'Regole dei punti';
  if (!syncAttiva()) return { title: titolo, back: '#impostazioni', html: '<div class="card"><p>Per le regole dei punti il dispositivo deve essere collegato (Impostazioni › Collegamento).</p></div>' };
  if (Date.now() > REG_SBLOCCO) { setTimeout(() => vai('#impostazioni'), 0); return { title: titolo, html: '' }; }
  const R = Punti.REGOLE, m = id => R.missioni.find(x => x.id === id), L = Punti.LIMITI;
  const n = (id, et, val, lim, { suff = '', step = 1, nota = '' } = {}) => `<label class="field">${et}<span style="display:flex;gap:8px;align-items:center"><input type="number" inputmode="decimal" id="${id}" value="${val}" min="${lim[0]}" max="${lim[1]}" step="${step}" style="max-width:130px">${suff ? `<span class="faint">${suff}</span>` : ''}</span>${nota ? `<span class="hint">${nota}</span>` : ''}</label>`;
  const vers = Punti.versioni().slice().reverse(), doc = ((S.meta.regolePunti || {}).versioni || []).slice().reverse();
  return { title: titolo, back: '#impostazioni', onScan: aggiungiProva, html: `${cartaPartenza()}
    <div class="notice"><span class="spacer">Ogni cambio vale <b>da subito</b>, per le spese da adesso. Le spese già fatte restano con le regole di prima. L'app dei clienti lo vede entro un minuto.</span></div>
    <div class="card"><h2>Punti per ogni euro</h2>
      ${n('rTutti', 'Tutti i prodotti', R.ppe.tutti, L['ppe.tutti'])}${n('rBott', 'Fatto in bottega (fornitore «Nostra produzione»)', R.ppe.bottega, L['ppe.bottega'])}
      ${n('rSalv', '«Salvali tu»', R.ppe.salvali, L['ppe.salvali'])}${n('rUlt', 'Ultimi giorni', R.ppe.ultimi, L['ppe.ultimi'])}
      <div class="faint small">Se a un prodotto valgono due regole, vale quella che dà più punti.</div></div>
    <div class="card"><h2>Scadenze</h2>
      ${n('rGS', '«Salvali tu»: la confezione scade entro', R.giorniSalvali, L.giorniSalvali, { suff: 'giorni' })}
      ${n('rGU', 'Ultimi giorni: la confezione scade entro', R.giorniUltimi, L.giorniUltimi, { suff: 'giorni', nota: 'Deve essere meno dei giorni di «Salvali tu».' })}</div>
    <div class="card"><h2>Il buono</h2>
      ${n('rSoglia', 'Punti nel mese per un buono', R.sogliaBuono, L.sogliaBuono, { suff: 'punti' })}
      ${n('rValore', 'Valore del buono', R.valoreBuonoCent / 100, [L.valoreBuonoCent[0] / 100, L.valoreBuonoCent[1] / 100], { suff: '€', step: 0.5 })}
      ${n('rMinimo', 'Si usa su una spesa di almeno', R.spesaMinimaBuonoCent / 100, [0, L.spesaMinimaBuonoCent[1] / 100], { suff: '€', step: 1 })}
      ${n('rTolti', 'Nella spesa con il buono si tolgono', R.puntiTolti, L.puntiTolti, { suff: 'punti' })}
      ${n('rAvviso', 'Avviso «ti mancano… punti» dal giorno del mese', R.giornoAvviso, L.giornoAvviso)}</div>
    <div class="card"><h2>Punti regalo</h2>
      ${n('rIscr', 'Benvenuto, quando ci si iscrive', R.iscrizione, L.iscrizione, { suff: 'punti' })}
      ${n('rAmA', '«Porta un’amica»: a chi invita', R.amicaChiInvita, L.amicaChiInvita, { suff: 'punti' })}
      ${n('rAmB', '«Porta un’amica»: all’amica, alla prima spesa', R.amicaInvitata, L.amicaInvitata, { suff: 'punti' })}</div>
    <div class="card"><h2>Missioni del mese</h2>
      ${n('rMsP', 'Prodotto della settimana: punti', m('settimana').punti, L['missioni.punti'], { suff: 'punti' })}${n('rMsN', 'comprato in quante settimane del mese', m('settimana').serve, L['missioni.serve.settimana'], { suff: 'settimane' })}
      ${n('rMpP', 'Pane della settimana: punti', m('pane').punti, L['missioni.punti'], { suff: 'punti' })}${n('rMpN', 'comprato in quanti giorni della stessa settimana', m('pane').serve, L['missioni.serve.pane'], { suff: 'giorni' })}
      ${n('rMdP', 'Dolce del mese: punti', m('dolce').punti, L['missioni.punti'], { suff: 'punti' })}</div>
    <div class="card">
      <button class="btn primary block" type="button" data-act="regole-salva">Salva</button>
      <button class="btn block" type="button" data-act="regole-partenza">Iniziali</button>
      <button class="btn block" type="button" data-act="regole-pin">PIN</button></div>
    <div class="card"><h2>Cambi fatti</h2>${vers.length ? `<div class="list">${vers.map((v, i) => `<div class="item"><div class="main"><div class="name">${esc(dataOra(v.dal))}</div><div class="sub">${esc((doc[i] && doc[i].nota) || '')}${doc[i] && doc[i].dispositivo ? ' · ' + esc(doc[i].dispositivo) : ''}</div></div></div>`).join('')}</div>` : '<div class="faint small">Nessun cambio: sono le regole di partenza.</div>'}</div>` };
};
/* PARTENZA DEI PUNTI (dalla 1.46.0): prima di quel giorno le tessere non prendono punti (punti.js), tranne le tessere di prova.
   Il giorno sta in regole/punti → avvio.dal (lo leggono anche le app); le tessere di prova nelle impostazioni del negozio
   (tessereProva) e nella scheda della tessera (prova: true), così l'app del cliente lo sa senza vedere gli altri codici.
   Passato il giorno di partenza il riquadro non c'è più. */
function cartaPartenza() {
  const dal = Punti.partenza();
  if (!dal || todayISO() >= dal) return '';
  const lista = confTessere().tessereProva || [];
  return `<div class="card"><h2>Partenza dei punti</h2>
    <p class="muted small">Fino al ${esc(testoPartenza())} le spese con la tessera si registrano ma danno 0 punti e non contano per le missioni. Il benvenuto e «Porta un'amica» arrivano il ${esc(testoPartenza())}. Le tessere di prova prendono i punti da subito. Dal ${esc(testoPartenza())} questo riquadro sparisce.</p>
    <label class="field">I punti partono il<input type="date" id="rPartenza" value="${esc(dal)}" min="${todayISO()}"></label>
    <button class="btn block" type="button" data-act="avvio-salva">Salva</button>
    <h3 style="margin:14px 0 4px">Tessere di prova</h3>
    ${lista.length ? `<div class="list">${lista.map(c => `<div class="item"><div class="main"><div class="name mono">${esc(leggibileTessera(c))}</div><div class="sub">punti da subito</div></div><button class="btn small" type="button" data-act="avvio-togli" data-c="${esc(c)}">Togli</button></div>`).join('')}</div>` : '<div class="faint small">Nessuna: scansiona una tessera o tocca «Aggiungi».</div>'}
    <button class="btn block" type="button" data-act="avvio-aggiungi">Aggiungi</button></div>`;
}
const regoleAperte = () => { if (Date.now() > REG_SBLOCCO) { toast('Riapri le regole con il PIN', { err: true }); vai('#impostazioni'); return false; } return true; };
/* segna (o toglie) «prova» nella scheda della tessera; false se la tessera non c'è */
async function scriviProvaScheda(codice, prova) {
  if (!await chiamaFs('/clienti/' + codice, null, 'GET')) return false;
  await chiamaFs('/clienti/' + codice + '?updateMask.fieldPaths=prova&currentDocument.exists=true', { fields: fsObj({ prova }) }, 'PATCH');
  await segnaSchedaCambiata(codice);   // l'app del cliente rilegge la scheda
  return true;
}
async function aggiungiProva(testo) {
  if (!regoleAperte()) return;
  const cod = codiceTessera(testo);
  if (!cod) { toast('Non è una tessera: il codice è LSS e 8 tra lettere e numeri', { err: true }); return; }
  const lista = confTessere().tessereProva || [];
  if (lista.includes(cod)) { toast('È già una tessera di prova'); return; }
  try {
    if (!await scriviProvaScheda(cod, true)) { toast(`Tessera ${leggibileTessera(cod)} non trovata: deve essere già iscritta`, { err: true }); return; }
  } catch (e) { toast('Tessera non aggiunta: ' + e.message, { err: true }); return; }
  await setMeta('settings', { ...(S.meta.settings || {}), tessereProva: [...lista, cod] });
  toast(`Tessera di prova: ${leggibileTessera(cod)}`); render();
}
A['avvio-aggiungi'] = () => {
  if (!regoleAperte()) return;
  openModal(`${mhead('Tessera di prova')}<form id="fProva" class="stack"><label class="field">Codice della tessera<input id="provaCod" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="LSS XXXX XXXX" required></label>
    <div class="faint small">Oppure scansiona la tessera adesso.</div><button class="btn primary block" type="submit">Aggiungi</button></form>`, b => {
    const i = b.querySelector('#provaCod'); i.focus();
    b.querySelector('#fProva').onsubmit = e => { e.preventDefault(); const v = i.value; closeModal(); aggiungiProva(v); };
  }, { onScan: Object.assign(code => { closeModal(); aggiungiProva(code); }, { accettaTessera: true }) });
};
A['avvio-togli'] = async el => {
  if (!regoleAperte()) return;
  const cod = el.dataset.c;
  if (!await confirmBox(`Tolgo la tessera ${leggibileTessera(cod)} dalle prove? Fino alla partenza non prenderà più punti.`, { ok: 'Togli', danger: true })) return;
  try { await scriviProvaScheda(cod, false); } catch (e) { toast('Tessera non tolta: ' + e.message, { err: true }); return; }   // tessera che non c'è più: si toglie solo dall'elenco
  await setMeta('settings', { ...(S.meta.settings || {}), tessereProva: (confTessere().tessereProva || []).filter(x => x !== cod) });
  toast('Tolta dalle prove'); render();
};
A['avvio-salva'] = async () => {
  if (!regoleAperte()) return;
  const v = ($('#rPartenza') || {}).value || '';
  if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return toast('Scrivi una data', { err: true });
  if (v === Punti.partenza()) return toast('Nessun cambio da salvare');
  const testo = v ? `I punti partono il ${fmtDate(v)}.` : 'I punti partono da subito, per tutti.';
  if (!await confirmBox(testo + (v && v <= todayISO() ? ' È oggi o prima: da adesso tutte le tessere prendono i punti.' : ''), { ok: 'Salva', title: 'Cambiare la partenza?' })) return;
  try {
    await chiamaFs('/regole/punti?updateMask.fieldPaths=avvio&updateMask.fieldPaths=aggiornato', { fields: fsObj({ avvio: { dal: v }, aggiornato: new Date().toISOString() }) }, 'PATCH');
    await setMeta('regolePunti', { ...(S.meta.regolePunti || {}), avvio: { dal: v }, letto: Date.now() }); applicaRegole(); regoleLette = Date.now();
    toast('Partenza salvata'); render(true);
  } catch (e) { toast('Partenza non salvata: ' + e.message, { err: true }); }
};
function leggiModuloRegole() {
  const v = id => Number(String(($('#' + id) || {}).value || '').replace(',', '.'));
  return Punti.completaRegole({
    ppe: { tutti: v('rTutti'), bottega: v('rBott'), salvali: v('rSalv'), ultimi: v('rUlt') }, giorniSalvali: v('rGS'), giorniUltimi: v('rGU'),
    sogliaBuono: v('rSoglia'), valoreBuonoCent: Math.round(v('rValore') * 100), spesaMinimaBuonoCent: Math.round(v('rMinimo') * 100), puntiTolti: v('rTolti'), giornoAvviso: v('rAvviso'),
    iscrizione: v('rIscr'), amicaChiInvita: v('rAmA'), amicaInvitata: v('rAmB'),
    missioni: [{ id: 'settimana', punti: v('rMsP'), serve: v('rMsN') }, { id: 'pane', punti: v('rMpP'), serve: v('rMpN') }, { id: 'dolce', punti: v('rMdP'), serve: 1 }]
  });
}
async function salvaRegole(valori, nota) {
  try {
    const d = await chiamaFs('/regole/punti', null, 'GET'), f = d ? daFsObj(d.fields) : {};
    const versioni = f.versioni || [];
    const pulite = JSON.parse(JSON.stringify(valori)); pulite.missioni = pulite.missioni.map(({ id, punti, serve }) => ({ id, punti, serve }));
    versioni.push({ dal: Date.now(), valori: pulite, dispositivo: S.meta.syncDev || '', nota });
    // solo versioni e aggiornato: la partenza dei punti (avvio) resta com'è (dalla 1.46.0)
    await chiamaFs('/regole/punti?updateMask.fieldPaths=versioni&updateMask.fieldPaths=aggiornato', { fields: fsObj({ versioni, aggiornato: new Date().toISOString() }) }, 'PATCH');
    await setMeta('regolePunti', { versioni, avvio: f.avvio || null, letto: Date.now() }); applicaRegole(); regoleLette = Date.now();
    vetrinaTentata = 0; pubblicaVetrina({ forza: true }).catch(e => console.warn('vetrina', e));
    toast('Regole salvate: valgono da subito'); render(true);
  } catch (e) { toast('Regole non salvate: ' + e.message, { err: true }); }
}
A['regole-salva'] = async () => {
  if (Date.now() > REG_SBLOCCO) { toast('Riapri le regole con il PIN', { err: true }); return vai('#impostazioni'); }
  const nuove = leggiModuloRegole(), diff = differenzeRegole(Punti.REGOLE, nuove);
  if (!diff.length) return toast('Nessun cambio da salvare');
  if (!await confirmBox(diff.join(' · ') + '. Valgono da subito per le spese da adesso.', { ok: 'Salva', title: 'Cambiare le regole?' })) return;
  await salvaRegole(nuove, diff.join(' · '));
};
A['regole-partenza'] = async () => {
  if (Date.now() > REG_SBLOCCO) return vai('#impostazioni');
  const diff = differenzeRegole(Punti.REGOLE, Punti.BASE);
  if (!diff.length) return toast('Sono già le regole di partenza');
  if (!await confirmBox(diff.join(' · ') + '.', { ok: 'Torna a quelle', title: 'Tornare alle regole di partenza?' })) return;
  await salvaRegole(Punti.BASE, 'Regole di partenza: ' + diff.join(' · '));
};
A['regole-apri'] = async () => {
  if (!syncAttiva()) return toast('Prima collega il dispositivo (Impostazioni › Collegamento)', { err: true });
  if (Date.now() < REG_SBLOCCO) return vai('#regole');
  let pin;
  try { pin = await leggiPin(); } catch (e) { return toast('Per le regole serve internet: ' + e.message, { err: true }); }
  if (!pin) return finestraNuovoPin(false);
  openModal(`${mhead('Regole dei punti')}<form id="fPin" class="stack"><label class="field">PIN<input type="password" inputmode="numeric" autocomplete="off" id="pinIn" required></label>
    <div class="faint small" id="pinErr" aria-live="polite"></div><button class="btn primary block" type="submit">Apri</button>
    <button class="btn block" type="button" data-act="regole-pin-perso">Dimenticato?</button></form>`, b => {
    const inp = b.querySelector('#pinIn'), err = b.querySelector('#pinErr'); inp.focus();
    b.querySelector('#fPin').onsubmit = async e => {
      e.preventDefault();
      if (Date.now() < pinFermoFino) { err.textContent = 'Troppi tentativi: riprova tra qualche secondo.'; return; }
      if (await esaPin(inp.value.trim(), pin.sale) === pin.hash) { pinSbagliati = 0; REG_SBLOCCO = Date.now() + 10 * 60000; closeModal(); vai('#regole'); }
      else { pinSbagliati++; if (pinSbagliati >= 5) { pinFermoFino = Date.now() + 30000; pinSbagliati = 0; } err.textContent = 'PIN sbagliato.'; inp.value = ''; inp.focus(); }
    };
  });
};
function finestraNuovoPin(cambio) {
  openModal(`${mhead(cambio ? 'Nuovo PIN' : 'Scegli il PIN delle regole')}<form id="fPinN" class="stack">
    <p class="muted small">${cambio ? '' : 'Serve per aprire le regole dei punti da qualsiasi telefono del negozio. '}Da 4 a 8 cifre.</p>
    <label class="field">PIN<input type="password" inputmode="numeric" autocomplete="new-password" id="pin1" required></label>
    <label class="field">Scrivilo di nuovo<input type="password" inputmode="numeric" autocomplete="new-password" id="pin2" required></label>
    <div class="faint small" id="pinErr" aria-live="polite"></div><button class="btn primary block" type="submit">Salva</button></form>`, b => {
    b.querySelector('#pin1').focus();
    b.querySelector('#fPinN').onsubmit = async e => {
      e.preventDefault();
      const p1 = b.querySelector('#pin1').value.trim(), p2 = b.querySelector('#pin2').value.trim(), err = b.querySelector('#pinErr');
      if (!/^\d{4,8}$/.test(p1)) { err.textContent = 'Solo cifre, da 4 a 8.'; return; }
      if (p1 !== p2) { err.textContent = 'I due PIN non sono uguali.'; return; }
      try { await scriviPin(p1); } catch (x) { err.textContent = 'PIN non salvato: ' + x.message; return; }
      REG_SBLOCCO = Date.now() + 10 * 60000; closeModal(); toast('PIN salvato'); vai('#regole');
    };
  });
}
A['regole-pin'] = () => { if (Date.now() > REG_SBLOCCO) return vai('#impostazioni'); finestraNuovoPin(true); };
A['regole-pin-perso'] = () => {
  const email = (S.meta.syncAuth || {}).email || '';
  openModal(`${mhead('PIN dimenticato')}<form id="fPinP" class="stack"><p class="muted small">Scrivi la password dell'account del negozio (${esc(email)}), poi scegli un PIN nuovo.</p>
    <label class="field">Password<input type="password" id="pwN" required autocomplete="current-password"></label>
    <div class="faint small" id="pinErr" aria-live="polite"></div><button class="btn primary block" type="submit">Continua</button></form>`, b => {
    b.querySelector('#pwN').focus();
    b.querySelector('#fPinP').onsubmit = async e => {
      e.preventDefault();
      try { await accedi(email, b.querySelector('#pwN').value); } catch (x) { b.querySelector('#pinErr').textContent = x.message; return; }
      finestraNuovoPin(true);
    };
  });
};

/* ---------- Sicurezza di Firebase (dalla 1.38.0): regole che riconoscono il negozio dal codice (UID) del suo account ---------- */
function uidNegozio() {
  const a = S.meta.syncAuth; if (!a) return null;
  let u = a.uid;
  if (!u) try { const p = JSON.parse(atob(String(a.idToken).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); u = p.user_id || p.sub; } catch (e) { u = null; }
  return u && /^[A-Za-z0-9_-]{6,128}$/.test(u) ? u : null;
}
function regoleFirestore(uid) {
  return `rules_version = '2';
// Regole di Firestore del progetto ${syncConf().projectId} (Magazzino, Foglio Google, Lavoro e app clienti).
// Fatte dal Magazzino ${VERSIONE} il ${todayISO()}. Si incollano nella console di Firebase: Firestore Database → Regole → Pubblica.
service cloud.firestore {
  match /databases/{database}/documents {

    // IL NEGOZIO: solo l'account del negozio (${(S.meta.syncAuth || {}).email || 'laspesasfusa@gmail.com'}), riconosciuto dal suo codice UID, legge e scrive tutto.
    match /{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == '${uid}';
    }

    // I CLIENTI (app «La Spesa Sfusa per te»): senza password si vede solo la scheda di una tessera,
    // conoscendone il codice. Niente elenchi delle tessere, niente magazzino.
    match /clienti/{codice} {
      allow get: if codice.matches('LSS[A-Z0-9]{8}');
      // l'iscrizione: una volta sola, senza punti (le spese e i punti li scrive solo il negozio)
      allow create: if codice.matches('LSS[A-Z0-9]{8}')
        && request.resource.data.keys().hasOnly(['iscrittoIl', 'codiceAmica', 'invitatoDa'])
        && request.resource.data.iscrittoIl is string
        && request.resource.data.iscrittoIl.matches('[0-9]{4}-[0-9]{2}-[0-9]{2}')
        && request.resource.data.codiceAmica is string
        && request.resource.data.codiceAmica.matches('AMI[A-Z0-9]{5}')
        && (!('invitatoDa' in request.resource.data)
            || (request.resource.data.invitatoDa is string && request.resource.data.invitatoDa.matches('AMI[A-Z0-9]{5}')));

      // «installata»: l'app aperta dalla sua icona lo segna una volta (solo questi due campi, solo a vero)
      allow update: if codice.matches('LSS[A-Z0-9]{8}')
        && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['installata', 'installataIl'])
        && request.resource.data.installata == true
        && request.resource.data.installataIl is string
        && request.resource.data.installataIl.matches('[0-9]{4}-[0-9]{2}-[0-9]{2}');

      // le spese della tessera (le scrive il Magazzino)
      match /spese/{spesa} {
        allow read: if codice.matches('LSS[A-Z0-9]{8}');
      }
    }

    // LA VETRINA (Promozioni) e le foto dei prodotti: le scrive il Magazzino, le leggono tutti, una alla volta
    match /vetrina/{doc} {
      allow get: if true;
    }
    match /vetrinaFoto/{prodotto} {
      allow get: if true;
    }

    // LE REGOLE DEI PUNTI: le cambia il negozio (Magazzino › Impostazioni › Regole dei punti, con il PIN), le leggono le app
    match /regole/{doc} {
      allow get: if true;
    }
  }
}
`;
}
function pagSicurezza() {
  if (!syncAttiva()) return { title: 'Sicurezza', html: '<div class="imp"><p class="imp-testo">Prima collega il dispositivo (Impostazioni › Collegamento).</p></div>' };
  const uid = uidNegozio();
  return { title: 'Sicurezza', html: `<div class="imp">
    <p class="imp-testo">Le regole di Firebase decidono chi legge e scrive i dati. Queste riconoscono il negozio dal codice del suo account, non solo dall'email, e lasciano ai clienti solo la loro tessera, la vetrina e le regole dei punti.</p>
    <div class="imp-grp">${kvImp('Account', esc((S.meta.syncAuth || {}).email || ''))}${kvImp('Codice (UID)', uid ? esc(uid) : 'non letto: ricollega il dispositivo')}</div>
    ${uid ? `<div class="imp-azioni"><button class="imp-pill grande" type="button" data-act="regole-fs-copia">Copia</button></div>
    <p class="imp-nota">«Copia» copia le regole. Poi, nella console di Firebase: Firestore Database › Regole › cancella tutto › incolla › Pubblica.</p>` : ''}
  </div>` };
}
A['regole-fs-copia'] = async () => {
  const uid = uidNegozio(); if (!uid) return;
  const t = regoleFirestore(uid);
  try { await navigator.clipboard.writeText(t); toast('Regole copiate: incollale nella console di Firebase', { ms: 6000 }); }
  catch (e) { openModal(`${mhead('Regole di Firebase')}<p class="muted small">Tieni premuto sul testo › Seleziona tutto › Copia.</p><textarea readonly style="width:100%;min-height:55vh;font-family:monospace;font-size:12px">${esc(t)}</textarea>`); }
};

/* ---------- app clienti: iscritti e installati (dalla 1.40.0) ----------
   L'elenco delle tessere su Firebase (clienti/), letto al massimo ogni 10 minuti e tenuto sul telefono.
   «installata» la scrive l'app clienti 1.4.0 quando è aperta dalla sua icona (serve la regola nuova di Firebase). */
let clientiAppInLettura = null;
async function leggiClientiApp(forza = false) {
  const c = S.meta.clientiApp;
  if (!syncAttiva() || (!forza && c && Date.now() - c.letto < 600000)) return c || null;
  if (clientiAppInLettura) return clientiAppInLettura;
  clientiAppInLettura = (async () => {
    const lista = []; let token = '';
    do {
      const j = await chiamaFs('/clienti?pageSize=300&mask.fieldPaths=iscrittoIl&mask.fieldPaths=installata&mask.fieldPaths=installataIl' + (token ? '&pageToken=' + encodeURIComponent(token) : ''), null, 'GET');
      for (const d of (j && j.documents) || []) {
        const f = daFsObj(d.fields || {});
        lista.push({ codice: d.name.split('/').pop(), iscrittoIl: f.iscrittoIl || null, installata: !!f.installata, installataIl: f.installataIl || null });
      }
      token = j && j.nextPageToken;
    } while (token);
    const v = { lista, letto: Date.now() }; await setMeta('clientiApp', v); return v;
  })().finally(() => { clientiAppInLettura = null; });
  return clientiAppInLettura;
}
function numeriClientiApp(c, mese = todayISO().slice(0, 7), giorno = todayISO()) {
  const lista = (c && c.lista) || [], conSpesa = new Set();
  for (const v of S.vendite.values()) if (v.tessera && v.tipo === 'vendita' && v.qta > 0) conSpesa.add(v.tessera);
  const nel = (x, k, pre) => (x[k] || '').startsWith(pre);
  return {
    iscritti: lista.length, installati: lista.filter(x => x.installata).length, conSpesa: lista.filter(x => conSpesa.has(x.codice)).length,
    iscrittiMese: lista.filter(x => nel(x, 'iscrittoIl', mese)).length, installatiMese: lista.filter(x => nel(x, 'installataIl', mese)).length,
    iscrittiGiorno: lista.filter(x => x.iscrittoIl === giorno).length, installatiGiorno: lista.filter(x => x.installataIl === giorno).length
  };
}
function htmlClientiApp(c) {
  if (!c) return '<p class="imp-nota">Leggo gli iscritti…</p>';
  const n = numeriClientiApp(c);
  return `<div class="stats" style="grid-template-columns:1fr 1fr"><div class="stat green"><b>${n.iscritti}</b><span>iscritti${n.iscrittiMese ? ` · ${n.iscrittiMese} questo mese` : ''}</span></div>
      <div class="stat"><b>${n.installati}</b><span>con l'app installata${n.iscritti ? ` · ${Math.round(n.installati / n.iscritti * 100)}%` : ''}</span></div></div>
    <div class="imp-grp" style="margin-top:12px">${kvImp('Nuovi oggi', `${n.iscrittiGiorno} iscritti · ${n.installatiGiorno} installata`)}${kvImp('Con almeno una spesa', `${n.conSpesa} su ${n.iscritti}`)}</div>
    <p class="imp-nota">Letti alle ${fmtOra(c.letto)}. «Installata» conta chi apre l'app dalla sua icona, dalla versione 1.4.0 dell'app e con le regole di Firebase nuove (Impostazioni › Sicurezza › Copia).</p>
    <div class="imp-azioni"><button class="imp-pill grande" type="button" data-act="clienti-app-aggiorna">Aggiorna</button></div>`;
}
const testoIscritti = c => { if (!c) return 'Leggo…'; const n = numeriClientiApp(c); return `${n.iscritti} · ${n.installati} con l'app installata`; };
function htmlIscrittiChiusura(giorno = todayISO()) {
  const c = S.meta.clientiApp;
  if (!c) return '<div class="faint small">App clienti: leggo gli iscritti…</div>';
  const n = numeriClientiApp(c, giorno.slice(0, 7), giorno);
  return `<dl class="kv"><dt>App clienti oggi</dt><dd>${n.iscrittiGiorno} ${n.iscrittiGiorno === 1 ? 'nuovo iscritto' : 'nuovi iscritti'} · ${n.installatiGiorno} installata</dd><dt>Iscritti in tutto</dt><dd>${n.iscritti} · ${n.installati} con l'app installata</dd></dl>`;
}
function htmlIscrittiMese(mese) {
  const c = S.meta.clientiApp;
  if (!c) return '<div class="faint small">App clienti: leggo gli iscritti…</div>';
  const n = numeriClientiApp(c, mese);
  return `<div class="stat"><b>${n.iscrittiMese}</b><span>${n.iscrittiMese === 1 ? 'Nuovo iscritto' : 'Nuovi iscritti'} all'app nel mese</span></div>
    <div class="stat"><b>${n.installatiMese}</b><span>Hanno installato l'app nel mese</span></div>`;
}
function pagIscritti() {
  if (!syncAttiva()) return { title: 'Iscritti', html: '<div class="imp"><p class="imp-testo">Per vedere gli iscritti il dispositivo deve essere collegato (Impostazioni › Collegamento).</p></div>' };
  return { title: 'Iscritti', html: `<div class="imp"><div id="cardApp">${htmlClientiApp(S.meta.clientiApp)}</div></div>`, mount: () => setTimeout(() => aggiornaNumeriApp(), 0) };
}
async function aggiornaNumeriApp(forza = false) {
  try { await leggiClientiApp(forza); }
  catch (e) {
    const el = $('#cardApp'); if (el && !S.meta.clientiApp) el.innerHTML = `<p class="imp-nota">Non riesco a leggere gli iscritti: ${esc(e.message)}</p>`;
    const st = $('#stIscritti'); if (st && !S.meta.clientiApp) st.textContent = 'Non letti';
    if (forza) toast('Iscritti non letti: ' + e.message, { err: true }); return;
  }
  const el = $('#cardApp'); if (el) el.innerHTML = htmlClientiApp(S.meta.clientiApp);
  const st = $('#stIscritti'); if (st) st.textContent = testoIscritti(S.meta.clientiApp);
  const ch = $('#chIscritti'); if (ch) ch.innerHTML = htmlIscrittiChiusura();
  const cs = $('#cassaIscritti'); if (cs) cs.innerHTML = htmlIscrittiMese(cs.dataset.m);
  if (forza) toast('Numeri aggiornati');
}
A['clienti-app-aggiorna'] = () => aggiornaNumeriApp(true);

function pagProdottiMese() {
  const conf = confTessere(), oggi = todayISO(), lun = Punti.util.lunedi(oggi), lun2 = Punti.util.lunedi(piuGiorni(7)), mese = oggi.slice(0, 7), dopo = Punti.util.lunedi(piuGiorni(35)).slice(0, 7);
  const nomeP = id => { const p = id && prodotto(id); return p ? esc(p.nome) : '<span class="imp-da">da scegliere</span>'; };
  const nomeMese = m => { const t = MESI[+m.slice(5) - 1]; return t[0].toUpperCase() + t.slice(1); };
  const riga = (et, val, act, k) => `<div class="imp-riga"><span class="imp-tx"><span class="imp-st">${et}</span><span class="imp-tt">${val}</span></span><button class="imp-pill" type="button" data-act="${act}" data-k="${k}">Scegli</button></div>`;
  const nInvio = (S.meta.speseClienti || []).length;
  return { title: 'Prodotti del mese', html: `<div class="imp">
    <div class="imp-sez">Prodotto della settimana</div>
    <div class="imp-grp">${riga('Dal ' + fmtDate(lun), nomeP((conf.settimanali || {})[lun]), 'tess-sett', lun)}${riga('Dal ' + fmtDate(lun2), nomeP((conf.settimanali || {})[lun2]), 'tess-sett', lun2)}</div>
    <div class="imp-sez">Dolce del mese</div>
    <div class="imp-grp">${riga(nomeMese(mese), nomeP((conf.dolciMese || {})[mese]), 'tess-dolce', mese)}${dopo !== mese ? riga(nomeMese(dopo), nomeP((conf.dolciMese || {})[dopo]), 'tess-dolce', dopo) : ''}</div>
    <p class="imp-testo">Al Banco, in Vendita, la tessera dell'app «La Spesa Sfusa per te» apre la spesa del cliente: i prodotti scansionati dopo gli danno i punti. La spesa si chiude con «Fine spesa», con un'altra tessera o dopo 5 minuti senza scansioni. Danno ${Punti.REGOLE.ppe.bottega} punti per euro i prodotti di «Nostra produzione»; la missione del pane vale per quelli con «pane» nel nome.</p>
    <p class="imp-nota">${nInvio ? `Spese dei clienti da mandare a Firebase: ${nInvio} (partono appena c'è internet)` : 'Tutte le spese dei clienti sono su Firebase.'}</p>
  </div>` };
}
function pagVetrina() {
  const v = calcolaVetrina(), R = Punti.REGOLE, n = v.ultimi.length + v.salvali.length + v.bottega.length;
  return { title: 'Vetrina', html: `<div class="imp">
    <p class="imp-testo">I prodotti che l'app dei clienti mostra in «Promozioni». Oggi: ${plur(n, 'prodotto', 'prodotti')}.</p>
    <div class="imp-grp">${kvImp('Missioni', v.missioni.length)}${kvImp(`Ultimi giorni (×${R.ppe.ultimi})`, v.ultimi.length)}${kvImp(`«Salvali tu» (×${R.ppe.salvali})`, v.salvali.length)}${kvImp(`Di bottega (×${R.ppe.bottega})`, v.bottega.length)}${kvImp('Pubblicata', S.meta.vetrinaQuando ? quandoVetrina() : 'non ancora')}</div>
    <div class="imp-azioni"><button class="imp-pill grande" type="button" data-act="vetrina-ora"${syncAttiva() ? '' : ' disabled'}>Aggiorna</button></div>
    <p class="imp-nota">Si aggiorna da sola dopo ogni sincronizzazione.</p>
  </div>` };
}
A['tess-sett'] = el => pickerModal({ title: 'Prodotto della settimana', intro: (() => { const m = Punti.REGOLE.missioni.find(x => x.id === 'settimana') || {}; return `<div class="faint small">Dal ${fmtDate(el.dataset.k)}: chi lo compra in ${m.serve} settimane del mese prende ${m.punti} punti.</div>`; })(),
  onPick: async p => { const st = S.meta.settings || {}; await setMeta('settings', { ...st, settimanali: { ...(st.settimanali || {}), [el.dataset.k]: p.id } }); render(); toast('Prodotto della settimana: ' + p.nome); } });
A['tess-dolce'] = el => pickerModal({ title: 'Dolce del mese', intro: `<div class="faint small">Chi lo compra nel mese prende ${(Punti.REGOLE.missioni.find(x => x.id === 'dolce') || {}).punti} punti.</div>`,
  onPick: async p => { const st = S.meta.settings || {}; await setMeta('settings', { ...st, dolciMese: { ...(st.dolciMese || {}), [el.dataset.k]: p.id } }); render(); toast('Dolce del mese: ' + p.nome); } });

A['annulla-ultimo'] = () => annullaUltimo().catch(e => toast('Non riesco ad annullare: ' + e.message, { err: true }));
/* fatture */
A['fatture-carica'] = () => { const i = $('#fileInput'); i.accept = '.xml,.p7m,.zip,application/xml,text/xml,application/zip,application/pkcs7-mime'; i.multiple = true; fileMode = 'fatture'; i.click(); };
A['fatture-tutte'] = () => { FAT.tutte = true; render(); };
A['spesa-nuova'] = () => spesaModal(null);
A['spesa-mod'] = el => spesaModal(el.dataset.id);
A['fa-pag-scad'] = el => { const fa = S.fatture.get(el.dataset.id); if (fa) scadenzaFatturaModal(fa); };
A['fa-pag-fatto'] = async el => {
  const fa = S.fatture.get(el.dataset.id); if (!fa) return;
  await save('fatture', { ...fa, pagamenti: [{ modalita: '', scadenza: fa.data, importo: fa.totale, pagata: todayISO() }] });
  render();
};
A['cru-storico'] = el => vai(el.dataset.h);   // tutto il riquadro scuro del Cruscotto (dalla 1.42.1)
A['cru-periodo'] = el => { CRU = VC.periodo = el.dataset.f; render(); };
A['cassa-nuova'] = el => cassaModal(null, el.dataset.m);
A['vc-periodo'] = el => { VC.periodo = CRU = el.dataset.f; render(); };
A['vc-serie'] = el => { VC.serie = el.dataset.s; render(); };
/* toccando il numero dei pezzi si scrive quanti (dalla 1.33.1), invece di tanti + */
A['banco-qta-scrivi'] = el => {
  const v = S.vendite.get(el.dataset.id); if (!v) return;
  let q = '';
  const draw = b => { b.querySelector('#bqVal').textContent = q || String(v.qta); b.querySelector('#bqOk').disabled = !(parseInt(q, 10) > 0); };
  openModal(`${mhead('Quanti pezzi?')}
    <div class="peso-prod"><b>${esc(nomeVendita(v))}</b></div>
    <div class="peso-display" aria-live="polite"><span id="bqVal">${fmtNum(v.qta)}</span><small>pz</small></div>
    <div class="keypad">${['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(k => `<button type="button" data-k="${k}">${k}</button>`).join('')}<button type="button" data-k="back" aria-label="Cancella">⌫</button><button type="button" data-k="0">0</button><button type="button" class="ok" id="bqOk" disabled>OK</button></div>`, b => {
    b.querySelector('.keypad').addEventListener('click', async e => {
      const k = e.target.closest('[data-k]');
      if (k) { const x = k.dataset.k; q = x === 'back' ? q.slice(0, -1) : (q + x).replace(/^0+/, '').slice(0, 4); draw(b); return; }
      if (e.target.closest('#bqOk')) { const n = parseInt(q, 10); if (!(n > 0)) return; closeModal(); const w = S.vendite.get(v.id); if (w && n !== w.qta) await inCoda(() => cambiaQta(w.id, n - w.qta)); }
    });
    draw(b);
  });
};
A['forn-solo-uscite'] = async el => {
  const id = el.dataset.f, on = el.checked, fs = regolaSU().forn, f = fornitore(id);
  if (on) fs.add(id); else fs.delete(id);
  await setMeta('settings', { ...(S.meta.settings || {}), fornSoloUscite: [...fs] });
  if (on) await togliAutoSoloUscite();
  aggiornaBadge();
  toast(on ? `${f ? f.nome : ''}: solo uscite, niente arrivi e inventario` : `${f ? f.nome : ''}: di nuovo con arrivi e inventario`);
};
A.entrate = async el => {
  const m = el.dataset.m === 'app' ? 'app' : 'cassa'; if (m === entrate()) return;
  await setMeta('settings', { ...(S.meta.settings || {}), entrate: m });
  VC.serie = m;   // anche il grafico parte da quello scelto
  render();
};
A['cat-solo-uscite'] = async el => {
  const c = el.dataset.c, on = el.checked, su = catSoloUscite();
  if (on) su.add(c); else su.delete(c);
  await setMeta('settings', { ...(S.meta.settings || {}), catSoloUscite: [...su] });
  if (on) await togliAutoSoloUscite();
  aggiornaBadge();
  toast(on ? `${c}: solo uscite, niente arrivi e inventario` : `${c}: di nuovo con arrivi e inventario`);
};
A['cat-vedi'] = el => { CAT = { ...catVuoto(), cat: el.dataset.c, tieni: true }; location.hash = '#catalogo'; };
A['cat-categoria'] = () => { const ids = [...(CAT.sel || [])].filter(id => S.prodotti.has(id)); if (!ids.length) { toast('Scegli prima i prodotti', { err: true }); return; } categoriaModal(ids); };
A['cassa-mod'] = el => cassaModal(el.dataset.d);
A['fv-nuovo'] = () => fvNuovoModal();
A['fv-prezzo'] = el => { const p = prodotto(el.dataset.id); if (p) fvPrezzoModal(p); };
A['fv-eti'] = el => { const p = prodotto(el.dataset.id); if (p) stampaModal([p.id], { copie: { [p.id]: 1 } }); };
A['fv-eti-tutte'] = () => { const ids = prodottiFV().map(p => p.id); if (ids.length) stampaModal(ids); };
A['listini-excel'] = () => listiniExcel().catch(e => toast('Non riesco a preparare il file: ' + e.message, { err: true }));
A['listino-excel'] = el => listiniExcel(el.dataset.id).catch(e => toast('Non riesco a preparare il file: ' + e.message, { err: true }));
A['riep-excel'] = el => riepilogoExcel(el.dataset.m).catch(e => toast('Non riesco a preparare il file: ' + e.message, { err: true }));
A['pag-segna'] = async el => {
  if (el.dataset.s) { await segnaSpesa(el.dataset.s); return; }
  const fa = S.fatture.get(el.dataset.f); if (!fa) return;
  const i = +el.dataset.i;
  await save('fatture', { ...fa, pagamenti: fa.pagamenti.map((p, k) => k === i ? { ...p, pagata: p.pagata ? null : todayISO() } : p) });
  render();
};
A['fa-stato'] = async el => {
  const fa = S.fatture.get(el.dataset.id); if (!fa) return;
  const ok = fa.stato !== 'controllata';
  await save('fatture', { ...fa, stato: ok ? 'controllata' : 'nuova', controllata: ok ? todayISO() : null });
  if (ok) { NAV.poi = () => toast('Fattura controllata'); vaiSu('#fatture'); } else render();
};
A['fa-elimina'] = async el => {
  const fa = S.fatture.get(el.dataset.id); if (!fa) return;
  if (!(await confirmBox(`Elimino la fattura n. ${fa.numero} di ${nomeFornFattura(fa)}? Se serve, si ricarica dal file.`, { ok: 'Elimina', danger: true }))) return;
  await remove('fatture', fa.id); vaiSu('#fatture');
};
A['fa-forn'] = async el => {
  const fa = S.fatture.get(el.dataset.id), fid = $('#faForn').value; if (!fa) return;
  if (!fid) { toast('Scegli il fornitore', { err: true }); return; }
  await collegaFornitoreFattura(fa, fid); render();
};
A['fa-forn-nuovo'] = async el => {
  const fa = S.fatture.get(el.dataset.id); if (!fa) return;
  const f = { id: uid('f'), nome: fa.fornitore.nome, daNominare: false, metodo: '', telefono: '', email: '', sito: '', note: '', piva: fa.fornitore.piva };
  await save('fornitori', f); await collegaFornitoreFattura(fa, f.id); toast('Fornitore creato: ' + f.nome); render();
};
const rigaDa = el => { const fa = S.fatture.get(el.dataset.f); return fa ? { fa, r: fa.righe[+el.dataset.i] } : {}; };
const serveFornitore = fa => { if (fa.fornitoreId) return true; toast('Prima scegli di quale fornitore è la fattura (in alto)', { err: true }); return false; };
A['fr-si'] = async el => { const { fa, r } = rigaDa(el); if (!r || !serveFornitore(fa)) return; await ricordaRiga(fa, r, el.dataset.p); render(); };
A['fr-no'] = async el => { const { fa, r } = rigaDa(el); if (!r || !serveFornitore(fa)) return; await ricordaRiga(fa, r, '-'); render(); };
A['fr-collega'] = el => {
  const { fa, r } = rigaDa(el); if (!r || !serveFornitore(fa)) return;
  const q0 = norm(r.descrizione).split(' ').filter(w => w.length > 2).slice(0, 2).join(' ');
  pickerModal({
    title: 'Quale prodotto è?', q0, fornitoreId: fa.fornitoreId, nomeNuovo: r.descrizione,
    intro: `<div class="faint">Riga della fattura: <b>${esc(r.descrizione)}</b>. Lo ricordo per le prossime fatture di questo fornitore.</div>`,
    onPick: async p => { await ricordaRiga(fa, r, p.id); render(); }
  });
};
A['fr-prezzo'] = async el => {
  const { fa, r } = rigaDa(el); if (!r) return;
  const e = esameRiga(fa, r); if (!e.p || e.prezzo == null) return;
  if (e.strano && !(await confirmBox(`Il nuovo prezzo (${fmtEuro(e.prezzo)}) è molto diverso da quello di prima (${fmtEuro(e.prima)}): forse in fattura c'è il prezzo di una confezione da più pezzi. Lo aggiorno lo stesso?`, { ok: 'Aggiorna' }))) return;
  const c = await aggiornaPrezzoRiga(fa, e); render(); avvisoCassa([c]);
};
A['fa-prezzi'] = async el => {
  const fa = S.fatture.get(el.dataset.id); if (!fa) return;
  const cambi = [];
  for (const e of statoFattura(fa).es) if (e.cambia && !e.strano) cambi.push(await aggiornaPrezzoRiga(fa, e));
  render(); avvisoCassa(cambi);
};
/* sincronizzazione */
A['sync-collega'] = async el => {
  const email = $('#syEmail').value.trim().toLowerCase(), pw = $('#syPw').value, nome = ($('#syNome').value || '').trim() || 'Dispositivo';
  if (!email || !pw) { toast('Scrivi email e password', { err: true }); return; }
  el.disabled = true; el.textContent = 'Collego…';
  try {
    const auth = await accedi(email, pw);
    await setMeta('syncAuth', auth);
    // sul server ci sono già i dati del negozio?
    const prova = ((await chiamaFs(':runQuery', { structuredQuery: { from: [{ collectionId: 'dati' }], limit: 3 } })) || [])
      .filter(x => x.document).map(x => leggiDoc(x.document)).filter(r => r && r.st !== 'sys');
    const vuoto = !prova.length;
    const locali = SYNC_STORES.reduce((t, st) => t + S[st].size, 0);
    if (!vuoto && locali) {
      const ok = await confirmBox('Sul server ci sono già i dati del negozio. Questo dispositivo ha dei dati suoi: li sostituisco con quelli del negozio? Prima ne salvo una copia nella cartella Download.', { ok: 'Usa i dati del negozio', danger: true });
      if (!ok) { await setMeta('syncAuth', null); render(); return; }
      const copia = { app: 'spesasfusa-magazzino', versione: 2, esportato: new Date().toISOString(), impostazioni: S.meta.settings || {} };
      for (const st of DATI) copia[st] = [...S[st].values()];
      scaricaFile(JSON.stringify(copia), `magazzino-prima-del-collegamento-${todayISO()}.txt`);
      for (const st of SYNC_STORES) { S[st] = new Map(); await tx(st, x => x.clear()); }
      rebuildCodeIndex();
    }
    await registraDispositivo(nome);
    await setMeta('syncDev', nome);
    await setMeta('syncDa', null);
    if (vuoto) {   // primo dispositivo: manda tutto quello che ha
      const pulite = [...S.lotti.values()].filter(l => l._mio !== undefined).map(l => { const n = { ...l }; delete n._mio; S.lotti.set(n.id, n); return n; });
      if (pulite.length) await tx('lotti', x => pulite.forEach(n => x.put(n)));
      const voci = [];
      for (const st of SYNC_STORES) for (const o of S[st].values()) voci.push(...codaPer(st, [[undefined, o]]));
      for (const k of SYNC_META) if (S.meta[k] !== undefined) voci.push(voceCoda({ st: 'meta', id: k, set: { value: S.meta[k] } }));
      voci.forEach(e => S.coda.set(e.k, e));
      await tx('coda', x => voci.forEach(e => x.put(e)));
    }
    toast(vuoto ? 'Collegato: mando i dati del negozio al server' : 'Collegato: scarico i dati del negozio', { ms: 5000 });
    SYNC.stato = 'via';
    render(); avviaSync();
  } catch (e) {
    if (!S.meta.syncDev) await setMeta('syncAuth', null);
    toast(e.message, { err: true });
    if (document.contains(el)) { el.disabled = false; el.textContent = 'Collega'; }
  }
};
A['foglio-copia'] = async el => {
  const file = 'foglio/' + (el.dataset.breve ? 'avvio.gs' : 'Magazzino.gs');
  try {
    const r = await fetch(file, { cache: 'no-store' }); if (!r.ok) throw new Error(r.status);
    await navigator.clipboard.writeText(await r.text());
    toast(el.dataset.breve ? 'Codice breve copiato: incollalo in Apps Script' : 'Codice copiato: incollalo in Apps Script');
  } catch (e) { window.open(file, '_blank'); toast('Si apre il codice: selezionalo tutto e copialo', { ms: 6000 }); }
};
A['push-cambia'] = async el => {
  if (el.checked) { el.disabled = true; try { await attivaNotifiche(); toast('Notifiche attive: ogni mattina le scadenze'); } catch (e) { toast(e.message, { err: true }); } }
  else { try { await disattivaNotifiche(); toast('Notifiche disattivate su questo telefono'); } catch (e) { toast(e.message, { err: true }); } }
  render();
};
A['imp-passo'] = el => {
  const i = document.getElementById(el.dataset.for); if (!i) return;
  const min = i.min !== '' ? +i.min : -Infinity, max = i.max !== '' ? +i.max : Infinity;
  const v = Math.min(max, Math.max(min, (parseInt(i.value, 10) || 0) + +el.dataset.d));
  if (String(v) === i.value) return;
  i.value = v; i.dispatchEvent(new Event('change', { bubbles: true }));
};
/* stesso testo della notifica del mattino: copia di testoScadenze in notifiche/scadenze.mjs (se cambi qui, cambia anche là) */
function testoNotifica(voci) {
  if (!voci.length) return null;
  voci = voci.slice().sort((a, b) => a.d - b.d || a.nome.localeCompare(b.nome, 'it'));
  const corto = n => { n = String(n || '').replace(/\s+/g, ' ').trim() || 'Senza nome'; return n.length > 26 ? n.slice(0, 25).trimEnd() + '…' : n; };
  const gruppi = [[voci.filter(v => v.d < 0), n => n === 1 ? 'Scaduto' : 'Scaduti', false], [voci.filter(v => v.d === 0), () => 'Oggi', false],
    [voci.filter(v => v.d === 1), () => 'Domani', false], [voci.filter(v => v.d > 1), () => 'Prossimi giorni', true]].filter(g => g[0].length);
  const riga = ([vv, et, gg]) => {
    let t = et(vv.length) + ': ', n = 0;
    for (const v of vv) { const pezzo = (n ? ', ' : '') + corto(v.nome) + (gg ? ` (${v.d} gg)` : ''); if (n && (t + pezzo).length > 64) break; t += pezzo; n++; }
    return t + (vv.length > n ? ` e altri ${vv.length - n}` : '');
  };
  const scad = voci.filter(v => v.d < 0).length, oggi = voci.filter(v => v.d === 0).length, presto = voci.length - scad - oggi;
  const conta = [scad ? `${scad} scadut${scad === 1 ? 'o' : 'i'}` : '', oggi ? `${oggi} oggi` : '', presto ? `${presto} a breve` : ''].filter(Boolean).join(', ');
  return { title: 'Scadenze: ' + conta, body: gruppi.map(riga).join('\n'), n: voci.length };
}
function vociScadenze() {
  const per = new Map();
  for (const l of S.lotti.values()) {
    if (l.stato !== 'attivo' || !l.scadenza || l.gestito || !(l.quantita > 0)) continue;
    const p = S.prodotti.get(l.prodottoId); if (!p) continue;
    const d = daysUntil(l.scadenza), s = soglie(p.tipoScadenza === 'entro' ? 'entro' : 'preferibilmente');
    if (d <= s[0] && (!per.has(l.prodottoId) || d < per.get(l.prodottoId).d)) per.set(l.prodottoId, { nome: p.nome, d });
  }
  return [...per.values()];
}
A['push-prova'] = async () => {
  try {
    const reg = await navigator.serviceWorker.ready;
    const t = testoNotifica(vociScadenze()) || { title: 'Scadenze: niente da segnalare', body: 'Oggi non scade niente. Quando c\'è qualcosa, la notifica arriva ogni mattina verso le 8.' };
    await reg.showNotification(t.title, { body: t.body, icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', lang: 'it', tag: 'scadenze', renotify: true, data: { url: '#scadenze/urgenti' } });
    toast('Così arriva ogni mattina verso le 8');
  } catch (e) { toast('Non riesco a mostrare la notifica: ' + e.message, { err: true }); }
};
A['sync-ora'] = async () => { await giro(); if (SYNC.stato === 'ok') toast('Sincronizzato'); else toast(testoStato(), { err: true }); render(); };
A['sync-scollega'] = async () => {
  const n = S.coda.size;
  if (!(await confirmBox(`Scollego questo dispositivo? I dati restano qui, ma non si aggiornano più con gli altri dispositivi.${n ? ` Attenzione: ${n === 1 ? '1 modifica non è ancora partita' : n + ' modifiche non sono ancora partite'}, gli altri non le riceveranno.` : ''}`, { ok: 'Scollega', danger: true }))) return;
  clearInterval(SYNC.timer);
  if (S.meta.pushIscritto) { try { await disattivaNotifiche(); } catch (e) { await setMeta('pushIscritto', null); } }
  for (const k of ['syncAuth', 'syncDa', 'syncDev']) await setMeta(k, null);
  S.coda.clear(); await tx('coda', x => x.clear());
  SYNC.stato = 'spento'; toast('Dispositivo scollegato'); render();
};
A['close-modal'] = () => closeModal();
A['close-modal-link'] = el => { closeModal(); vai(el.getAttribute('href')); };
A.back = () => torna();
A.camera = () => openCamera();
A['scrivi-codice'] = () => scriviCodice();
A.backup = () => faiBackup();
A.ripristina = () => {
  if (syncAttiva()) { toast('Con più dispositivi collegati non si ripristina un backup: i dati arrivano dagli altri. Prima scollega questo dispositivo.', { err: true, ms: 6000 }); return; }
  fileMode = 'ripristina'; $('#fileInput').click();
};
A['import-catalogo'] = () => { fileMode = 'catalogo'; $('#fileInput').click(); };
A.installa = async () => { if (!installPrompt) return; installPrompt.prompt(); try { await installPrompt.userChoice; } catch (e) { } installPrompt = null; render(); };
A['sr-carico'] = el => { closeModal(); const p = prodotto(el.dataset.id); if (!p) return; if (soloUscite(p)) { avvisoSoloUscite(p); return; } CS = caricoPer(p, 'arrivo'); location.hash = '#carico/keep'; if (current.name === 'carico') render(); };
A['sr-inventario'] = el => { closeModal(); const p = prodotto(el.dataset.id); if (!p) return; if (soloUscite(p)) { avvisoSoloUscite(p); return; } CS = caricoPer(p, 'inventario'); location.hash = '#carico/inventario'; if (current.name === 'carico') render(); };
A['sr-cucina'] = el => { closeModal(); const p = prodotto(el.dataset.id); if (p) setTimeout(() => cucinaScegli(p), 60); };
A['sr-ordina'] = async el => { closeModal(); await aggiungiOrdine(el.dataset.id); render(); };
/* arrivo merce */
A.modo = el => { const m = el.dataset.m; if (CS.modo === m) return; CS = cambiaModo(m); NAV.sost = true; location.replace(m === 'inventario' ? '#carico/inventario' : '#carico'); render(); };   // cambiare Arrivo/Inventario non è una pagina in più
/* da Arrivo a Inventario (e ritorno) senza perdere il prodotto aperto né la scadenza già scritta */
function cambiaModo(m) {
  const p = CS.pid ? prodotto(CS.pid) : null;
  if (!p) return nuovoCarico(m);
  const c = caricoPer(p, m);
  c.scad = CS.scad; c.senza = CS.senza; c.field = CS.senza ? 'qta' : CS.field;
  return c;
}
A['carico-cerca'] = () => pickerModal({ title: 'Cerca il prodotto', onPick: p => { if (soloUscite(p)) { avvisoSoloUscite(p); return; } CS = caricoPer(p, CS.modo); render(); } });
A.unita = el => { const u = el.dataset.u; if (CS.unita === u) return; CS.unita = u; CS.qta = u === 'sacchi' || u === 'pz' ? '1' : ''; CS.field = 'qta'; CS.qtaFresh = true; render(); };
A['carico-annulla'] = () => { CS = nuovoCarico(CS.modo); render(); };
A['carico-salva'] = () => salvaCarico();
A['kp-field'] = el => { CS.field = el.dataset.f; if (CS.field === 'qta') CS.qtaFresh = true; render(); };
A.kp = el => {
  const k = el.dataset.k;
  if (CS.field === 'qta') {
    const kg = CS.unita === 'kg';
    if (k === 'back') CS.qta = CS.qtaFresh ? '' : CS.qta.slice(0, -1);
    else if (k === ',') {
      if (!kg) return;
      const base = CS.qtaFresh ? '' : CS.qta;
      if (!base.includes(',')) CS.qta = (base || '0') + ',';
    } else {
      let v = (CS.qtaFresh ? '' : CS.qta) + k;
      if (kg) { const [i, d = null] = v.split(','); v = i.replace(/^0+(?=\d)/, '').slice(0, 4) + (d !== null ? ',' + d.slice(0, 3) : ''); }
      else v = v.replace(/^0+(?=\d)/, '').slice(0, 4);
      CS.qta = v;
    }
    CS.qtaFresh = false;
  } else {
    if (CS.senza || k === ',') return;
    if (k === 'back') CS.scad = CS.scad.slice(0, -1);
    else if (CS.scad.length < 8) CS.scad += k;
  }
  render();
};
A['qta-'] = () => { CS.qta = String(Math.max(1, (parseInt(CS.qta, 10) || 1) - 1)); render(); };
A['qta+'] = () => { CS.qta = String((parseInt(CS.qta, 10) || 0) + 1); render(); };
A['lotto-annulla'] = el => annullaLotto(el.dataset.id);
/* scadenze */
A['sz-filtro'] = el => { SZ.filtro = el.dataset.f; SZ.q = ''; render(); };   // un filtro toglie la ricerca (dalla 1.47.0)
async function condividiTesto(t, cosa) {
  if (navigator.share) {
    try { await navigator.share({ text: t }); return; }
    catch (e) { if (e && e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(t); toast(`${cosa} copiato: incollalo dove vuoi`); }
  catch (e) { toast('Non riesco né a condividere né a copiare', { err: true }); }
}
A['sz-condividi'] = () => condividiTesto(testoScadenze(), 'Elenco');
A['lot-gestito'] = async el => {
  const l = S.lotti.get(el.dataset.id); if (!l) return;
  if (l.gestito) { await save('lotti', { ...l, gestito: false, nota: '' }); render(); return; }
  openModal(`${mhead('Cosa avete fatto?')}<div class="stack">
    ${['Messo in sconto', 'Messo in vista', 'Usato in laboratorio'].map(t => `<button class="btn block" type="button" data-n="${esc(t)}">${esc(t)}</button>`).join('')}
    <label class="field">Altro<input type="text" id="gAltro" placeholder="scrivi cosa"></label>
    <button class="btn primary block" type="button" data-n="">Salva</button></div>`, b => {
    $$('[data-n]', b).forEach(x => x.onclick = async () => {
      const nota = x.dataset.n || b.querySelector('#gAltro').value.trim() || 'gestito';
      await save('lotti', { ...l, gestito: true, nota }); closeModal(); render();
    });
  });
};
A['lot-esaurito'] = async el => {
  const l = S.lotti.get(el.dataset.id); if (!l) return;
  await save('lotti', { ...l, stato: 'esaurito', chiuso: todayISO() });
  toast('Segnato come esaurito', { action: { label: 'Annulla', run: async () => { await save('lotti', l); render(); } } }); render();
};
A['lot-buttato'] = el => { const l = S.lotti.get(el.dataset.id); if (l) sprecoModal({ lot: l }); };
A['lot-modifica'] = el => {
  const l = S.lotti.get(el.dataset.id); if (!l) return;
  const p = prodotto(l.prodottoId);
  const [y, m, d] = (l.scadenza || '--').split('-');
  /* dalla 1.47.0 le righe non hanno pulsanti: qui ci sono Esaurito, Buttato e, per le righe di oggi, Togli ed Etichette */
  const diOggi = l.arrivo === todayISO() && ['arrivo', 'inventario'].includes(l.origine || 'arrivo');
  const eti = diOggi && p && !p.sfuso && (codiceNegozio(p) || !(p.codici || []).length);
  openModal(`${mhead('Modifica')}<div class="faint">${esc(p ? p.nome : '')}${l.arrivo ? ' · arrivato ' + fmtDate(l.arrivo) : ''}</div>
    ${isSfuso(p) ? `<label class="field">${inLitri(p) ? 'Litri' : 'Kg'} in negozio <span class="hint">con la virgola, es. 2,5</span><input type="text" inputmode="decimal" id="mQ" value="${fmtNum(r3(l.quantita))}"></label>` : `<label class="field">Quantità in negozio<input type="number" inputmode="numeric" id="mQ" value="${l.quantita}" min="1"></label>`}
    <label class="field">Scadenza <span class="hint">6 cifre, es. 280527 · 4 cifre = solo mese e anno</span><input type="text" inputmode="numeric" id="mS" value="${l.scadenza ? d + m + y.slice(2) : ''}" ${l.scadenza ? '' : 'disabled'}></label>
    <div class="date-preview" id="mPrev"></div>
    <label class="check"><input type="checkbox" id="mSenza" ${l.scadenza ? '' : 'checked'}> Senza scadenza</label>
    <button class="btn primary block" type="button" id="mOk">Salva</button>
    ${l.stato === 'attivo' || eti ? `<div class="imp-azioni" style="margin-top:0">${l.stato === 'attivo' ? '<button class="imp-pill" type="button" id="mEsa">Esaurito</button><button class="imp-pill danger" type="button" id="mBut">Buttato</button>' : ''}${eti ? '<button class="imp-pill" type="button" id="mEti">Etichette</button>' : ''}</div>` : ''}
    <button class="btn danger block" type="button" id="mDel">${diOggi ? 'Togli' : 'Elimina'}</button>
    ${diOggi ? `<div class="faint small" style="text-align:center">Togli: la riga sparisce come se non fosse ${l.origine === 'inventario' ? 'stata contata' : 'arrivata'}. Non conta come spreco.</div>` : ''}`, b => {
    const pid = l.id;
    const esa = b.querySelector('#mEsa'), but = b.querySelector('#mBut'), et = b.querySelector('#mEti');
    if (esa) esa.onclick = () => { closeModal(); A['lot-esaurito']({ dataset: { id: pid } }); };
    if (but) but.onclick = () => { const x = S.lotti.get(pid); if (x) sprecoModal({ lot: x }); };
    if (et) et.onclick = () => { closeModal(); A['lot-etichette']({ dataset: { id: pid } }); };
    const iS = b.querySelector('#mS'), cb = b.querySelector('#mSenza'), pv = b.querySelector('#mPrev');
    const prev = () => { if (cb.checked) { pv.textContent = ''; return; } const r = parseScadenza(iS.value); pv.textContent = r ? fmtDateLong(r.iso) + ' · ' + relDays(daysUntil(r.iso)) : (iS.value.replace(/\D/g, '').length >= 4 ? 'Data non valida' : ''); pv.classList.toggle('err', !r); };
    iS.addEventListener('input', prev); iS.addEventListener('focus', () => iS.select());
    cb.addEventListener('change', () => { iS.disabled = cb.checked; prev(); if (!cb.checked) iS.focus(); }); prev();
    b.querySelector('#mOk').onclick = async () => {
      const q = isSfuso(p) ? r3(parseNum(b.querySelector('#mQ').value)) : parseInt(b.querySelector('#mQ').value, 10);
      if (!q || q <= 0 || (!isSfuso(p) && q < 1)) { toast('Quantità non valida', { err: true }); return; }
      let scad = null;
      if (!cb.checked) { const r = parseScadenza(iS.value); if (!r) { toast('Data non valida: 6 cifre, es. 280527', { err: true }); return; } scad = r.iso; }
      let extra = {};
      if (l.ordineId && q !== l.quantita) {
        const o = S.ordini.get(l.ordineId);
        const prima = l.ordineQta ?? l.quantita, dopo = isSfuso(p) && p.pesoSacco ? r3(q / p.pesoSacco) : q;
        if (o) await save('ordini', { ...o, righe: o.righe.map(r => r.prodottoId === l.prodottoId ? { ...r, ricevuto: Math.max(0, r3((r.ricevuto || 0) + dopo - prima)) } : r) });
        extra = { ordineQta: dopo };
      }
      if (q !== l.quantita) extra.sacchi = null;
      await save('lotti', { ...l, ...extra, quantita: q, scadenza: scad }); closeModal(); toast('Modificato'); render();
    };
    b.querySelector('#mDel').onclick = async () => { closeModal(); if (diOggi || await confirmBox('Elimino questa riga? Non conta come spreco.', { ok: 'Elimina', danger: true })) annullaLotto(l.id); };
  });
};
/* ordini già inviati e chiusi */
A['ord-riga-mod'] = el => {
  const o = S.ordini.get(el.dataset.o); if (!o) return;
  const r = o.righe.find(x => x.prodottoId === el.dataset.p); if (!r) return;
  const p = prodotto(r.prodottoId);
  openModal(`${mhead('Modifica riga dell\'ordine')}<div class="faint">${esc(p ? p.nome : '')}</div>
    <div class="btn-grid" style="grid-template-columns:1fr 1fr">
      <label class="field">Ordinati<input type="number" inputmode="numeric" id="oQ" min="0" value="${r.qta}"></label>
      <label class="field">Arrivati<input type="number" inputmode="numeric" id="oR" min="0" value="${r.ricevuto || 0}"></label></div>
    <button class="btn primary block" type="button" id="oOk">Salva</button>
    <button class="btn danger block" type="button" id="oDel">Togli</button>`, b => {
    b.querySelector('#oOk').onclick = async () => {
      const q = Math.max(0, parseInt(b.querySelector('#oQ').value, 10) || 0), ric = Math.max(0, parseInt(b.querySelector('#oR').value, 10) || 0);
      await save('ordini', { ...o, righe: o.righe.map(x => x.prodottoId === r.prodottoId ? { ...x, qta: q, ricevuto: ric } : x) }); closeModal(); toast('Modificato'); render();
    };
    b.querySelector('#oDel').onclick = async () => { await save('ordini', { ...o, righe: o.righe.filter(x => x.prodottoId !== r.prodottoId) }); closeModal(); toast('Tolto dall\'ordine'); render(); };
  });
};
A['ord-riapri'] = async el => {
  const o = S.ordini.get(el.dataset.o); if (!o) return;
  const aperto = ordineAperto(o.fornitoreId);
  if (aperto && aperto.id !== o.id) {
    const righe = aperto.righe.map(r => ({ ...r }));
    for (const r of o.righe) { const g = righe.find(x => x.prodottoId === r.prodottoId); if (g) g.qta += r.qta; else righe.push({ prodottoId: r.prodottoId, qta: r.qta, ricevuto: 0 }); }
    await save('ordini', { ...aperto, righe }); await remove('ordini', o.id);
  } else await save('ordini', { ...o, stato: 'aperto', inviato: null, chiuso: null });
  toast('Ordine riaperto: lo trovi in "Da ordinare"'); render();
};
A['ord-riapri-chiuso'] = async el => { const o = S.ordini.get(el.dataset.o); if (!o) return; await save('ordini', { ...o, stato: 'inviato', chiuso: null }); toast('Ordine di nuovo "in arrivo"'); render(); };
A['ord-elimina'] = async el => { const o = S.ordini.get(el.dataset.o); if (!o) return; if (await confirmBox(`Elimino l'ordine a ${nomeForn(o.fornitoreId)}?`, { ok: 'Elimina', danger: true })) { await remove('ordini', o.id); toast('Ordine eliminato'); render(); } };
/* sprechi: modifica */
A['spreco-mod'] = el => {
  const r = S.sprechi.get(el.dataset.id); if (!r) return;
  const p = prodotto(r.prodottoId);
  let motivo = r.motivo;
  const standard = MOTIVI.includes(motivo);
  const [y, m, d] = r.data.split('-');
  openModal(`${mhead('Modifica spreco')}<div class="faint">${esc(p ? p.nome : '')}</div>
    <label class="field">Quantità ${r.lottoId ? '<span class="hint">viene da una scadenza: per cambiarla annulla lo spreco e registralo di nuovo</span>' : ''}<input type="${isSfuso(p) ? 'text' : 'number'}" inputmode="${isSfuso(p) ? 'decimal' : 'numeric'}" id="eQ" min="1" value="${isSfuso(p) ? fmtNum(r.qta) : r.qta}" ${r.lottoId ? 'disabled' : ''}></label>
    <label class="field">Data <span class="hint">6 cifre, es. 051026</span><input type="text" inputmode="numeric" id="eD" value="${d + m + y.slice(2)}"></label>
    <div class="field" style="font-weight:600">Perché<div class="chips" id="eMot">${MOTIVI.map(x => `<button type="button" class="chip ${(standard ? x === motivo : x === 'Altro') ? 'on' : ''}" data-m="${x}">${x}</button>`).join('')}</div>
      <input type="text" id="eAltro" value="${standard ? '' : esc(motivo)}" placeholder="Scrivi il motivo" ${standard ? 'hidden' : ''}></div>
    <button class="btn primary block" type="button" id="eOk">Salva</button>
    <button class="btn danger block" type="button" id="eDel">Elimina</button>`, b => {
    let scelto = standard ? motivo : 'Altro';
    const altro = b.querySelector('#eAltro');
    $$('#eMot [data-m]', b).forEach(c => c.onclick = () => { scelto = c.dataset.m; $$('#eMot [data-m]', b).forEach(x => x.classList.toggle('on', x === c)); altro.hidden = scelto !== 'Altro'; });
    b.querySelector('#eOk').onclick = async () => {
      const dt = parseScadenza(b.querySelector('#eD').value);
      if (!dt) { toast('Data non valida', { err: true }); return; }
      const q = r.lottoId ? r.qta : isSfuso(p) ? Math.max(0.001, r3(parseNum(b.querySelector('#eQ').value) || 0)) : Math.max(1, parseInt(b.querySelector('#eQ').value, 10) || 1);
      await save('sprechi', { ...r, qta: q, data: dt.iso, motivo: scelto === 'Altro' ? (altro.value.trim() || 'Altro') : scelto });
      closeModal(); toast('Modificato'); render();
    };
    b.querySelector('#eDel').onclick = async () => { closeModal(); if (await confirmBox('Elimino questo spreco? Se veniva da una scadenza, il prodotto torna in elenco.', { ok: 'Elimina', danger: true })) annullaSpreco(r.id); };
  });
};
/* sprechi */
A['sp-periodo'] = el => { SPF = el.dataset.f; render(); };
A['spreco-nuovo'] = () => pickerModal({ title: 'Cosa avete buttato?', onPick: p => sprecoModal({ prod: p }) });
A['spreco-annulla'] = async el => { if (await confirmBox('Annullo questo spreco? Se veniva da una scadenza, il prodotto torna in elenco.', { ok: 'Annulla lo spreco' })) annullaSpreco(el.dataset.id); };
A['sp-condividi'] = () => condividiTesto(testoSprechi(), 'Elenco');
/* ordini */
A['ord-cerca'] = () => pickerModal({ title: 'Aggiungi all\'ordine', onPick: async p => { await aggiungiOrdine(p.id); render(); } });
/* dalla 1.47.0: schede degli Ordini, «Aggiungi: cerca o scansiona», ordini chiusi in una finestra, In arrivo in Arrivi */
A['ord-tab'] = el => { const t = el.dataset.t; if (ORD.tab === t) return; ORD.tab = t; ORD.q = ''; NAV.sost = true; location.replace(t === 'da' ? '#ordini' : '#ordini/' + t); };
A['ord-agg'] = async el => { await aggiungiOrdine(el.dataset.id); ORD.q = ''; render(); };
A['ord-chiuso'] = el => {
  const o = S.ordini.get(el.dataset.o); if (!o) return;
  openModal(`${mhead(nomeForn(o.fornitoreId))}<div class="faint">inviato ${fmtDate(o.inviato)} · chiuso ${fmtDate(o.chiuso)}</div>
    <div class="bn-lista">${o.righe.map(r => { const p = prodotto(r.prodottoId); return `<div class="bn-riga sp-fermo"><span class="bn-tx"><span class="bn-nm">${esc(p ? p.nome : '?')}</span></span>${progressoRiga(r)}</div>`; }).join('')}</div>
    <div class="imp-azioni"><button class="imp-pill" type="button" id="ocRiapri">Riapri</button><button class="imp-pill danger" type="button" id="ocDel">Elimina</button></div>
    <div class="faint small" style="text-align:center">Riapri: l'ordine torna in «In arrivo».</div>`, b => {
    b.querySelector('#ocRiapri').onclick = async () => { closeModal(); await save('ordini', { ...o, stato: 'inviato', chiuso: null }); toast('Ordine di nuovo in «In arrivo»'); render(); };
    b.querySelector('#ocDel').onclick = async () => { closeModal(); if (await confirmBox(`Elimino l'ordine a ${nomeForn(o.fornitoreId)}?`, { ok: 'Elimina', danger: true })) { await remove('ordini', o.id); toast('Ordine eliminato'); render(); } };
  });
};
A['ar-apri'] = el => { const p = prodotto(el.dataset.id); if (!p) return; if (soloUscite(p)) { avvisoSoloUscite(p); return; } CS = caricoPer(p, 'arrivo'); render(); window.scrollTo(0, 0); };
const cambiaRiga = async (el, fn) => {
  const o = S.ordini.get(el.dataset.o); if (!o) return;
  const righe = o.righe.map(r => r.prodottoId === el.dataset.p ? fn(r) : r).filter(Boolean);
  await save('ordini', { ...o, righe }); render();
};
A['riga-'] = el => cambiaRiga(el, r => ({ ...r, qta: Math.max(0, r.qta - 1) }));
A['riga+'] = el => cambiaRiga(el, r => ({ ...r, qta: r.qta + 1 }));
A['riga-del'] = async el => { await segnaTolto(el.dataset.p, true); return cambiaRiga(el, () => null); };
A['ord-invia'] = el => { const o = S.ordini.get(el.dataset.o); if (!o) return; if (!o.righe.some(r => r.qta > 0)) { toast('Non c\'è niente da ordinare', { err: true }); return; } inviaOrdineModal(o); };
A['ord-chiudi'] = async el => {
  const o = S.ordini.get(el.dataset.o); if (!o) return;
  const mancano = o.righe.filter(r => (r.ricevuto || 0) < r.qta).length;
  if (mancano && !(await confirmBox(`Mancano ancora ${mancano} prodotti. Chiudo lo stesso l'ordine?`, { ok: 'Chiudi ordine' }))) return;
  await save('ordini', { ...o, stato: 'chiuso', chiuso: todayISO() }); toast('Ordine chiuso'); render();
};
/* catalogo */
A['cr-filtro'] = el => { CR.filtro = el.dataset.f; CR.limite = 40; render(); };
A['cr-altri'] = () => { CR.limite += 60; $('#crList').innerHTML = crRigheHTML(); };
A['cat-altri'] = () => { CAT.limite += 100; $('#catList').innerHTML = catListHTML(); };
/* Catalogo (dalla 1.45.0): apertura, categorie, filtri */
A['cat-apertura'] = () => { CAT = catVuoto(); const i = $('#catQ'); if (i) i.value = ''; aggiornaCat(); };
A['cat-tutti'] = () => { CAT.tutti = true; CAT.limite = 60; aggiornaCat(); };
A['cat-apri'] = el => { CAT.cat = el.dataset.c; CAT.limite = 60; aggiornaCat(); };
A['cat-problema'] = el => { CAT.problema = el.dataset.p; CAT.limite = 60; aggiornaCat(); };
A['cat-togli'] = el => { const k = el.dataset.k; CAT[k] = k === 'tutti' ? false : ''; CAT.limite = 60; aggiornaCat(); };
A['cat-filtro'] = el => { const k = el.dataset.k; CAT[k] = !CAT[k]; CAT.limite = 60; aggiornaCat(); };
A['nuovo-prodotto'] = () => nuovoProdottoModal({ fornitoreId: CAT.forn, onDone: p => { location.hash = '#prodotto/' + encodeURIComponent(p.id); } });
let PSTATO = null;
/* scheda prodotto: legge i campi adesso; il salvataggio vero (con le domande quando diventa sfuso) viene dopo */
function leggiScheda(id, b, stato) {
  const p = prodotto(id), q = sel => b.querySelector(sel);
  if (!p || !q('#pNome') || current.name !== 'prodotto' || current.arg !== id) return null;
  if (stato && stato.attesaDama) return null;   // c'è la domanda sul prezzo della dama: si salva dopo la risposta
  const v = sel => (q(sel) ? q(sel).value : '');
  const nome = maiuscolo(v('#pNome').replace(/\s+/g, ' ').trim()); if (!nome) return { errore: 'Il nome non può essere vuoto: non salvato' };
  const sfuso = q('#pSfuso').checked, saccoTxt = v('#pSacco').trim(), sacco = parseNum(saccoTxt);
  const unita = sfuso ? v('#pUnita') : p.unita, fp = { sfuso, unita }, f = isSfuso(fp) ? UNITA[unitaDi(fp)].f : 1, pesato = isSfuso(fp);
  const manTxt = v('#pMan').trim(), manRaw = manTxt ? parseNum(manTxt) : null;
  if (manTxt && manRaw == null) return { errore: 'Il prezzo a mano non è un numero: non salvato' };
  const acqTxt = v('#pAcq').trim(), acq = acqTxt ? parseNum(acqTxt) : null;
  if (acqTxt && acq == null) return { errore: 'Il prezzo d\'acquisto non è un numero: non salvato' };
  const scTxt = v('#pScorta').trim(), sc = scTxt ? parseNum(scTxt) : null;
  if (scTxt && !(sc >= 0)) return { errore: 'La scorta minima non è un numero valido: non salvato' };
  if (pesato && saccoTxt && !(sacco > 0)) return { errore: `${inLitri(fp) ? 'I litri della dama o tanica non sono' : 'Il peso del sacco non è'} un numero valido: non salvato` };
  const akg = !pesato && v('#pAcqKg') === '1', pzTxt = v('#pPesoPz').trim(), pz = pzTxt ? parseNum(pzTxt) : null;
  if (akg && pzTxt && !(pz > 0)) return { errore: 'Il peso di un pezzo non è un numero valido: non salvato' };
  const cat = categoriaScelta(b, 'pCat');
  const dati = {
    nome, fornitoreId: v('#pForn'), formato: maiuscolo(v('#pFormato').trim()), categoria: cat == null ? p.categoria : cat, catAuto: cat == null || cat === catDi(p) ? (p.catAuto ?? null) : null, tipoScadenza: v('#pTipo'),
    prezzoAcquisto: acq, iva: parseNum(v('#pIva')), ricarico: +v('#pRic'),
    prezzoManuale: manRaw != null ? Math.round(manRaw / f * 10000) / 10000 : null, note: v('#pNote').trim(),
    scortaMin: sc == null ? null : (pesato ? r3(sc) : Math.round(sc)),
    sfuso, unita, pesoSacco: pesato && sacco > 0 ? sacco : (sfuso ? null : p.pesoSacco ?? null),
    acquistoKg: akg ? true : null, pesoPezzo: akg && pz > 0 ? pz : (akg ? null : p.pesoPezzo ?? null)
  };
  return { salva: () => salvaScheda(id, dati, { sacco, manRaw, fp, f, stato }) };
}
async function salvaScheda(id, dati, { sacco, manRaw, fp, f, stato }) {
  const p = prodotto(id); if (!p) return false;
  const quiDentro = () => current.name === 'prodotto' && current.arg === id && $('#pNome');
  let confezioni = [];
  if (isSfuso(dati) && !stato.eraSfuso && !stato.chiesto && sacco > 0) {
    // diventa sfuso: i prezzi del listino possono essere per il sacco intero, le confezioni contate a pezzi
    const intero = inLitri(fp) ? `la ${nomeSacco({ ...p, ...dati })} intera` : 'il sacco intero';
    if (dati.prezzoAcquisto != null || manRaw != null) {
      const quali = [dati.prezzoAcquisto != null ? 'acquisto ' + fmtEuro(dati.prezzoAcquisto) : '', manRaw != null ? 'a mano ' + fmtEuro(manRaw) : ''].filter(Boolean).join(', ');
      const perSacco = await sceltaBox(`I prezzi scritti (${quali}) sono per ${intero} da ${fmtSf(fp, sacco)}?`, { si: `Sì: li divido per ${fmtNum(sacco)}`, no: 'No, sono già giusti', title: 'Prezzi' });
      if (perSacco === null) return false;
      if (perSacco) {
        if (dati.prezzoAcquisto != null) dati.prezzoAcquisto = Math.round(dati.prezzoAcquisto / sacco * 10000) / 10000;
        if (manRaw != null) dati.prezzoManuale = Math.round(manRaw / sacco * 100) / 100;
        if (quiDentro()) {
          if (dati.prezzoAcquisto != null) $('#pAcq').value = fmtNum(dati.prezzoAcquisto);
          if (dati.prezzoManuale != null) $('#pMan').value = fmtNum(Math.round(dati.prezzoManuale * f * 100) / 100);
          $('#pAcq').dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
    }
    const att = lottiAttivi().filter(l => l.prodottoId === id);
    if (att.length) {
      const n = att.reduce((t, l) => t + (+l.quantita || 0), 0);
      const sacchi = await sceltaBox(`In negozio risultano ${fmtNum(n)} confezioni di questo prodotto. Sono ${nomeSacco(fp, 2)} da ${fmtSf(fp, sacco)}?`, { si: `Sì: diventano ${fmtSf(fp, n * sacco)}`, no: `No, sono già ${nomeBase(fp)}`, title: `Quantità in ${nomeBase(fp)}` });
      if (sacchi === null) return false;
      if (sacchi) confezioni = att.map(l => ({ ...l, quantita: r3(l.quantita * sacco), sacchi: l.quantita }));
    }
    stato.chiesto = true;
  }
  const cur = prodotto(id); if (!cur) return false;
  const cambiato = Object.keys(dati).some(k => JSON.stringify(cur[k] ?? null) !== JSON.stringify(dati[k] ?? null));
  if (!cambiato && !confezioni.length) return true;
  await save('prodotti', { ...cur, ...dati });
  if (confezioni.length) await saveMany('lotti', confezioni);
  if (isSfuso(dati) !== isSfuso(cur) && !confezioni.length && lottiAttivi().some(l => l.prodottoId === id)) toast(`Le quantità erano in ${isSfuso(cur) ? nomeBase(cur) : 'pezzi'}: controllale nelle confezioni`, { ms: 5000 });
  if (quiDentro()) {
    // si aggiorna solo quello che dipende dai dati salvati: i campi restano come li si sta scrivendo
    const np = prodotto(id), t = $('#pTitolo'), so = $('#pSotto'), g = $('#pGiac'), l = $('#pLotti');
    if (t) t.textContent = dati.nome;
    if (so) so.textContent = nomeForn(dati.fornitoreId) + (dati.formato ? ' · ' + dati.formato : '');
    if (cur.sfuso !== dati.sfuso || cur.unita !== dati.unita || confezioni.length) {
      if (g) g.textContent = fq(np, giacenza(id));
      if (l) l.innerHTML = lottiScheda(np);
      aggiornaCodici();
    }
  }
  return true;
}
/* prodotto senza codice (sfuso o a pezzi): lo crea l'app e apre subito le etichette */
A['p-crea-codice'] = async el => {
  if (paginaSalva) await paginaSalva();
  const p = prodotto(el.dataset.id); if (!p) return;
  if ((p.codici || []).length) { aggiornaCodici(); return; }
  await creaCodiceEStampa(p, null, dopoScelto(document, 'pDopo'));
};
A['eti-dopo'] = el => {
  const v = el.dataset.dopo;
  $$('[data-dopo]', el.parentElement).forEach(x => { x.classList.toggle('on', x === el); x.setAttribute('aria-pressed', x === el); });
  setMeta('etiDopoCodice', v);
};
A['p-stampa-eti'] = el => { const p = prodotto(el.dataset.id); if (p) stampaModal([p.id], { copie: { [p.id]: copieIniziali(p) } }); };
/* etichette */
A['eti-tutte'] = () => { ETI.tolte = new Set(); render(); };
A['eti-nessuna'] = () => { ETI.tolte = new Set(prodottiEtichette().map(p => p.id)); render(); };
A['eti-copie'] = el => { const id = el.dataset.id; ETI.copie.set(id, Math.max(1, Math.min(MAX_COPIE, copieDi(id) + +el.dataset.d))); ETI.tolte.delete(id); render(); };
A['eti-nuovo'] = () => pickerModal({ title: 'Quale prodotto non ha il codice a barre?', intro: `<div class="faint">L'app gli crea un codice e fa le etichette da attaccare.</div>${sceltaDopoCodice('pkDopo')}`, onPick: p => {
  if ((p.codici || []).length && !p.sfuso && !codiceNegozio(p)) { toast(`${p.nome} ha già il codice ${codiceEtichetta(p)}: l'etichetta non serve`, { err: true }); return; }
  creaCodiceEStampa(p);
} });
A['eti-insieme'] = () => { if (ETI.scelti.size) location.hash = '#etichette/' + [...ETI.scelti].map(encodeURIComponent).join(','); };
A['eti-in-coda'] = async () => {
  const ps = etiScelte();
  if (!ps.length) { toast('Spunta almeno un\'etichetta', { err: true }); return; }
  await mettiInCoda(Object.fromEntries(ps.map(p => [p.id, copieDi(p.id)])));
  const n = ps.reduce((t, p) => t + copieDi(p.id), 0);
  ETI.tolte = new Set(); ETI.copie = new Map();
  NAV.poi = () => toastCoda(n);
  torna();   // si torna alla scelta del fornitore (o alla sua scheda) per preparare il prossimo
};
A['coda-copie'] = async el => { const id = el.dataset.id; await mettiInCoda({ [id]: Math.max(1, inCodaEti(id) + +el.dataset.d) }); render(); };
A['coda-togli'] = async el => {
  const id = el.dataset.id, n = inCodaEti(id), p = prodotto(id);
  await mettiInCoda({ [id]: 0 }); render();
  toast(`Tolta: ${p ? p.nome : ''}`, { action: { label: 'Annulla', run: async () => { await mettiInCoda({ [id]: n }); render(); } } });
};
A['coda-svuota'] = async () => {
  const c = etiCoda(); if (!c.righe.length) return;
  if (!(await confirmBox(`Tolgo tutte le ${nCoda()} etichette dai fogli da stampare?`, { ok: 'Svuota', danger: true }))) return;
  await setMeta('etiCoda', { righe: [], stampate: null, quando: null }); render();
  toast('Fogli da stampare vuoti', { action: { label: 'Annulla', run: async () => { await setMeta('etiCoda', c); render(); } } });
};
A['coda-stampa'] = () => {
  const r = righeCoda(); if (!r.length) return;
  stampaModal(r.map(x => x.id), { titolo: 'Fogli da stampare', copie: Object.fromEntries(r.map(x => [x.id, x.n])), daCoda: true });
};
A['coda-ok'] = async () => {
  const c = etiCoda(), st = c.stampate || {};
  await setMeta('etiCoda', { righe: c.righe.map(r => ({ id: r.id, n: r.n - (st[r.id] || 0) })).filter(r => r.n > 0), stampate: null, quando: null });
  render(); toast('Tolte dai fogli da stampare');
};
A['coda-tieni'] = async () => { const c = etiCoda(); await setMeta('etiCoda', { ...c, stampate: null, quando: null }); render(); };
A['eti-stampa'] = () => {
  const ps = etiScelte();
  if (!ps.length) { toast('Spunta almeno un\'etichetta', { err: true }); return; }
  stampaModal(ps.map(p => p.id), { copie: Object.fromEntries(ps.map(p => [p.id, copieDi(p.id)])) });
};
/* arrivo di un prodotto senza codice del produttore: le etichette per i pezzi arrivati */
A['lot-etichette'] = async el => {
  const l = S.lotti.get(el.dataset.id), p = l && prodotto(l.prodottoId); if (!p) return;
  const q = Math.max(1, Math.min(MAX_COPIE, Math.round(+l.quantita || 1)));
  if (!(p.codici || []).length) await creaCodiceEStampa(p, q);
  else stampaModal([p.id], { titolo: 'Etichette per l\'arrivo', copie: { [p.id]: q } });
};
A['p-codice-del'] = async el => { const p = prodotto(current.arg); if (!p) return; await save('prodotti', { ...p, codici: (p.codici || []).filter(c => c !== el.dataset.c) }); aggiornaCodici(); };
A['p-elimina'] = async el => {
  const p = prodotto(el.dataset.id); if (!p) return;
  const g = giacenza(p.id);
  if (!(await confirmBox(`Elimino "${p.nome}" dal catalogo?${g ? ` In negozio risultano ancora ${fq(p, g)}: escono dal magazzino.` : ''}`, { ok: 'Elimina', danger: true }))) return;
  const prima = await eliminaProdotti([p.id]);
  torna(() => toastAnnulla(`Eliminato: ${p.nome}`, prima));   // si torna all'elenco da cui si era arrivati; l'avviso dopo il cambio pagina
};
/* eliminare in blocco: prodotti, le loro confezioni in negozio e le righe negli ordini da fare.
   Si tiene la versione di prima di tutto, così «Annulla» rimette ogni cosa com'era. */
async function eliminaProdotti(ids) {
  const set = new Set(ids.filter(id => S.prodotti.has(id)));
  const prima = {
    prodotti: [...set].map(id => S.prodotti.get(id)),
    lotti: lottiAttivi().filter(l => set.has(l.prodottoId)),
    ordini: [...S.ordini.values()].filter(o => o.stato === 'aperto' && o.righe.some(r => set.has(r.prodottoId))),
    fornitori: []
  };
  await removeMany('prodotti', [...set]);
  if (prima.lotti.length) await saveMany('lotti', prima.lotti.map(l => ({ ...l, stato: 'eliminato', chiuso: todayISO() })));
  if (prima.ordini.length) await saveMany('ordini', prima.ordini.map(o => ({ ...o, righe: o.righe.filter(r => !set.has(r.prodottoId)) })));
  return prima;
}
async function eliminaFornitori(ids, conProdotti) {
  const set = new Set(ids.filter(id => S.fornitori.has(id)));
  const prodIds = [...S.prodotti.values()].filter(p => set.has(p.fornitoreId)).map(p => p.id);
  const forn = [...set].map(id => S.fornitori.get(id));
  let prima = { prodotti: [], lotti: [], ordini: [], fornitori: forn };
  if (prodIds.length && conProdotti) prima = { ...(await eliminaProdotti(prodIds)), fornitori: forn };
  else if (prodIds.length) { prima.prodotti = prodIds.map(id => S.prodotti.get(id)); await saveMany('prodotti', prima.prodotti.map(p => ({ ...p, fornitoreId: '' }))); }
  const bozze = [...S.ordini.values()].filter(o => o.stato === 'aperto' && set.has(o.fornitoreId));
  for (const o of bozze) if (!prima.ordini.some(x => x.id === o.id)) prima.ordini.push(o);
  if (bozze.length) await removeMany('ordini', bozze.map(o => o.id));
  await removeMany('fornitori', [...set]);
  return prima;
}
async function rimetti(prima) { for (const st of ['fornitori', 'prodotti', 'lotti', 'ordini']) if (prima[st] && prima[st].length) await saveMany(st, prima[st]); }
function toastAnnulla(msg, prima) {
  toast(msg, { action: { label: 'Annulla', run: async () => { await rimetti(prima); toast('Rimesso tutto com\'era'); render(); } } });
}
/* chiede cosa fare dei prodotti dei fornitori da eliminare; null = annullato */
async function chiediFornitori(ids) {
  const n = ids.length, k = [...S.prodotti.values()].filter(p => ids.includes(p.fornitoreId)).length;
  const chi = n === 1 ? `il fornitore "${fornitore(ids[0]).nome}"` : `${n} fornitori`;
  if (!k) return (await confirmBox(`Elimino ${chi}?`, { ok: 'Elimina', danger: true })) ? false : null;
  return sceltaBox(`Elimino ${chi}. ${n === 1 ? 'Ha' : 'Hanno'} ${k === 1 ? '1 prodotto' : k + ' prodotti'} nel catalogo: cosa ne faccio?`,
    { si: `Elimina anche ${k === 1 ? 'il prodotto' : 'i ' + k + ' prodotti'}`, no: 'Tieni i prodotti, senza fornitore', title: 'Elimina fornitori' });
}
A['cat-sel'] = () => { CAT.sel = new Set(); render(); };
A['cat-sel-fine'] = () => { CAT.sel = null; render(); };
A['cat-sel-tutti'] = () => { CAT.sel = new Set(filtroCat(Infinity).items.map(p => p.id)); render(); };
A['cat-sel-nessuno'] = () => { CAT.sel = new Set(); render(); };
A['cat-elimina'] = async () => {
  const ids = [...(CAT.sel || [])].filter(id => S.prodotti.has(id)); if (!ids.length) return;
  const conMerce = ids.filter(id => giacenza(id) > 0).length;
  if (!(await confirmBox(`Elimino ${ids.length === 1 ? '1 prodotto' : ids.length + ' prodotti'} dal catalogo?${conMerce ? ` ${conMerce === 1 ? '1 ha' : conMerce + ' hanno'} ancora merce in negozio: esce dal magazzino.` : ''}`, { ok: 'Elimina', danger: true }))) return;
  const prima = await eliminaProdotti(ids);
  CAT.sel = null; render();
  toastAnnulla(`Eliminati ${ids.length === 1 ? '1 prodotto' : ids.length + ' prodotti'}`, prima);
};
A['for-sel'] = () => { FSEL = new Set(); render(); };
A['for-sel-fine'] = () => { FSEL = null; render(); };
A['for-sel-tutti'] = () => { FSEL = new Set(S.fornitori.keys()); render(); };
A['for-sel-nessuno'] = () => { FSEL = new Set(); render(); };
A['for-elimina'] = async () => {
  const ids = [...(FSEL || [])].filter(id => S.fornitori.has(id)); if (!ids.length) return;
  const con = await chiediFornitori(ids); if (con === null) return;
  const prima = await eliminaFornitori(ids, con);
  FSEL = null; render();
  toastAnnulla(`Eliminati ${ids.length === 1 ? '1 fornitore' : ids.length + ' fornitori'}${con && prima.prodotti.length ? ` e ${prima.prodotti.length} prodotti` : ''}`, prima);
};
A['nuovo-fornitore'] = async () => {
  const f = { id: uid('f'), nome: 'Nuovo fornitore', daNominare: false, metodo: '', telefono: '', email: '', sito: '', note: '' };
  await save('fornitori', f); location.hash = '#fornitore/' + encodeURIComponent(f.id);
};
function leggiFornitore(id, b) {
  const q = sel => b.querySelector(sel); if (!q('#fNome') || current.name !== 'fornitore' || current.arg !== id) return null;
  const nome = q('#fNome').value.trim(); if (!nome) return { errore: 'Il nome non può essere vuoto: non salvato' };
  let piva = q('#fPiva').value.replace(/\s/g, '').toUpperCase(); if (/^\d{11}$/.test(piva)) piva = 'IT' + piva;
  const dati = { nome, piva, metodo: q('#fMet').value, telefono: q('#fTel').value.trim(), email: q('#fMail').value.trim(), sito: q('#fSito').value.trim(), note: q('#fNote').value.trim() };
  return { salva: async () => {
    const f = fornitore(id); if (!f) return false;
    const nuovo = { ...f, ...dati, daNominare: f.daNominare && /^da nominare/i.test(nome) };
    if (JSON.stringify(nuovo) === JSON.stringify(f)) return true;
    await save('fornitori', nuovo); return true;
  } };
}
A['f-elimina'] = async el => {
  const f = fornitore(el.dataset.id); if (!f) return;
  const con = await chiediFornitori([f.id]); if (con === null) return;
  const prima = await eliminaFornitori([f.id], con);
  NAV.poi = () => toastAnnulla(`Eliminato: ${f.nome}`, prima);
  vaiSu('#fornitori');
};
/* impostazioni */
function leggiImpostazioni(b) {
  if (current.name !== 'impostazioni') return null;
  const q = x => b.querySelector(x), num = x => parseInt(q(x).value, 10);
  if (!q('[data-soglia]') && !q('#sNeg') && !q('#sAvanzo') && !q('#sScorta')) return null;
  const s0 = settings(), nuovo = { ...(S.meta.settings || {}) };
  if (q('[data-soglia]')) {
    const soglie = JSON.parse(JSON.stringify(s0.soglie));
    b.querySelectorAll('[data-soglia]').forEach(i => { const [t, k] = i.dataset.soglia.split('|'); soglie[t][+k] = Math.max(0, parseInt(i.value, 10) || 0); });
    for (const t in soglie) soglie[t].sort((x, y) => x - y);
    nuovo.soglie = soglie;
  }
  if (q('#sNeg')) nuovo.negozio = q('#sNeg').value.trim() || DEFAULT_SETTINGS.negozio;
  if (q('#sAvanzo')) { const av = num('#sAvanzo'); nuovo.avanzoSfuso = isNaN(av) ? DEFAULT_SETTINGS.avanzoSfuso : Math.min(30, Math.max(0, av)); }
  if (q('#sScorta')) { const sc = num('#sScorta'); nuovo.scortaMin = isNaN(sc) ? s0.scortaMin : Math.max(0, sc); }
  return { salva: async () => { if (JSON.stringify(nuovo) === JSON.stringify(S.meta.settings || {})) return true; await setMeta('settings', nuovo); aggiornaBadge(); return true; } };
}
/* banco */
A['banco-modo'] = el => { BANCO.modo = el.dataset.m; clearTimeout(BANCO.timer); if (modoBreve(BANCO.modo)) BANCO.timer = setTimeout(scadeModo, 60000); if (BANCO.modo === 'cucina') BANCO.toccato = Date.now(); render(); };
A['cucina-qta'] = el => inCoda(async () => { const r = S.sprechi.get(el.dataset.id); if (r) await qtaCucina(r.id, r3(r.qta + +el.dataset.d)); });
A['cucina-peso'] = el => { const r = S.sprechi.get(el.dataset.id), p = r && prodotto(r.prodottoId); if (p) cucinaPeso(p, r); };
A['cucina-mod'] = el => cucinaModal(el.dataset.id);
A['cucina-annulla'] = () => inCoda(async () => { const u = ultimaCucina(); if (u) await annullaCucina(u.id); });
A['cucina-nuovo'] = () => pickerModal({ title: 'Cosa avete preso per la cucina?', onPick: cucinaScegli });
A['cucina-banco'] = () => { BANCO.modo = 'cucina'; BANCO.toccato = Date.now(); location.hash = '#banco'; };
A['banco-senza'] = () => senzaCodiceModal();
A['banco-annulla'] = () => inCoda(async () => { const u = ultimaRiga(); if (u) await annullaRiga(u.id); });
A['banco-qta'] = el => { const id = el.dataset.id, d = +el.dataset.d; return inCoda(() => cambiaQta(id, d)); };
A['banco-tutte'] = () => { BANCO.tutte = true; render(); };
A['banco-peso'] = el => {
  const v = S.vendite.get(el.dataset.id); if (!v) return;
  const p = prodotto(v.prodottoId); if (!p) return;
  pesoModal(p, { titolo: inLitri(p) ? 'Cambia i ml' : 'Cambia il peso', ok: 'Salva', iniziale: v.qta, onOk: kg => inCoda(() => cambiaQta(v.id, r3(kg - v.qta))) });
};
A['banco-annulla-riga'] = el => { const id = el.dataset.id; closeModal(); return inCoda(() => annullaRiga(id)); };
A['vendita-apri'] = el => {
  const v = S.vendite.get(el.dataset.id); if (!v) return;
  const p = prodotto(v.prodottoId), imp = importo(v);
  openModal(`${mhead(v.tipo === 'reso' ? 'Reso del cliente' : 'Vendita')}
    <div><b>${esc(nomeVendita(v))}</b><div class="faint">${fmtDate(v.data)} alle ${fmtOra(v.creato)} · ${v.sfuso ? fmtKg(v.qta) : fmtNum(v.qta) + ' pz'}${imp != null ? ' · ' + fmtEuro(imp) : ''}</div></div>
    ${v.prodottoId ? `<div class="faint small">${esc(infoLotti(v) || 'Nessuna confezione toccata')}${mancaVisibile(v) ? ` · ${fq(p, v.mancanti)} non risultavano in negozio` : ''}</div>` : '<div class="notice orange"><span>Codice da sistemare: collegalo a un prodotto e il magazzino si aggiorna.</span></div>'}
    <div class="stack">
      ${v.prodottoId ? '' : `<button class="btn primary block" type="button" data-act="ds-collega" data-c="${esc(v.codice)}">Collega</button>`}
      ${p ? `<a class="btn block" href="#prodotto/${encodeURIComponent(p.id)}" data-act="close-modal-link">Scheda</a>` : ''}
      <button class="btn danger block" type="button" data-act="banco-annulla-riga" data-id="${esc(v.id)}">Annulla</button>
    </div>`);
};
A['ds-apri'] = () => daSistemareModal();
A['ds-collega'] = el => { const c = el.dataset.c; collegaCodice(c, () => inCoda(sistemaEAvvisa)); };
A['ds-elimina'] = async el => {
  const c = el.dataset.c, vs = daSistemare().filter(v => v.codice === c);
  closeModal();
  if (!(await confirmBox(`Elimino ${vs.length === 1 ? 'la vendita' : `le ${vs.length} vendite`} con il codice ${c}? Il magazzino non cambia.`, { ok: 'Elimina', danger: true }))) return;
  for (const v of vs) await remove('vendite', v.id);
  toast('Eliminate'); render();
};
/* chiusura */
A['ch-lista'] = el => {
  const righe = venditeDel(todayISO()), carico = el.dataset.l === 'carico';
  const sel = carico ? righe.filter(v => v.tipo === 'vendita' && mancaVisibile(v)) : righe.filter(v => v.prodottoId && prezzoRiga(v) == null);
  const m = new Map(); for (const v of sel) m.set(v.prodottoId, (m.get(v.prodottoId) || 0) + (carico ? v.mancanti : v.qta));
  openModal(`${mhead(carico ? 'Venduti senza carico' : 'Prodotti senza prezzo')}
    <p class="muted small" style="margin:0">${carico ? 'Questi pezzi sono stati venduti ma non risultavano in negozio: probabilmente l\'arrivo non è stato registrato. Registralo in Arrivi.' : 'Questi prodotti non hanno un prezzo nell\'app. Aggiungilo nella scheda: così contano nel confronto con la cassa.'}</p>
    <div class="list">${[...m.entries()].map(([pid, q]) => { const p = prodotto(pid); return `<a class="item" href="#prodotto/${encodeURIComponent(pid)}" data-act="close-modal-link"><div class="main"><div class="name">${esc(p ? p.nome : '?')}</div><div class="sub">${fq(p, q)}</div></div><span class="chev">›</span></a>`; }).join('')}</div>`);
};
A['ch-chiudi'] = async () => {
  const d = datiChiusura();
  if (CH.incasso.trim() && d.inc == null) { toast('L\'incasso non è un numero valido', { err: true }); return; }
  if (d.inc == null && !(await confirmBox('Non hai scritto l\'incasso della cassa. Faccio solo il backup?', { ok: 'Solo backup' }))) return;
  if (CH.frutta.trim() && d.fr == null) { toast('La frutta e verdura non è un numero valido', { err: true }); return; }
  if (d.inc != null) { await salvaChiusura(d); render(); }
  await faiBackup(d.inc != null ? 'Incasso salvato. ' : '');
};

document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const h = A[el.dataset.act];
  if (!h) return;
  if (el.type === 'checkbox') {   // la spunta cambia da sola (niente preventDefault); poi l'azione legge el.checked
    if (el.dataset.act === 'senza') { CS.senza = el.checked; if (CS.senza) CS.field = 'qta'; else CS.field = 'scad'; render(); return; }
    try { await h(el, e); } catch (err) { console.error(err); toast('Qualcosa non ha funzionato: ' + err.message, { err: true }); }
    return;
  }
  e.preventDefault();
  try { await h(el, e); } catch (err) { console.error(err); toast('Qualcosa non ha funzionato: ' + err.message, { err: true }); }
  if (el.tagName === 'BUTTON' && document.contains(el)) el.blur();
});
A.senza = () => { };

/* =========================================================
   Avvio
   ========================================================= */
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; if (['home', 'impostazioni'].includes(current.name)) render(); });
/* =========================================================
   PACCHI REGALO (dalla 1.43.0): gli ordini dei pacchi di Natale, promemoria per il negozio.
   - un ordine ha uno o più pacchi diversi; ogni pacco ha quanti uguali, un budget e il contenuto (di UN pacco)
   - «Conferma»: i prodotti escono dal magazzino (contenuto × quanti). «Modifica» li rimette e si può cambiare
   - «Pronto»: l'ordine va nell'Archivio. «Riapri» lo riporta fra i confermati
   - «Pagato»: diventa fatturato del giorno (vendite con origine 'pacco', senza confezioni: il magazzino l'ha già scalato
     la conferma). Se il budget è diverso dalla somma dei prodotti, la differenza è una riga a parte, così il fatturato
     è quello che paga il cliente. Il Banco non mostra queste vendite.
   - CONFEZIONE (dalla 1.44.0): un prezzo per pacco che paga il cliente. Con il budget si sceglie ogni volta se sta
     «Nel budget» (i prodotti hanno meno spazio) o «In più» (il cliente paga budget + confezione); senza budget si
     aggiunge al prezzo. Finché non si sceglie, «Conferma» e «Pagato» non vanno. Nel fatturato è una riga a parte.
   ========================================================= */
const ICO_PACCO = '<rect x="3.5" y="8" width="17" height="4" rx="1"/><path d="M5 12v8h14v-8M12 8v12M12 8C10 4 6 4 6 6.5S9.5 8 12 8zM12 8c2-4 6-4 6-1.5S14.5 8 12 8z"/>';
const ICO_CASA = '<path d="M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-5h4v5"/>';
const ICO_TEL = '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z"/>';
const ICO_MSG = '<path d="M4 20l1.4-4.2A8 8 0 1 1 8.3 18.6z"/>';
const ICO_PIU = '<path d="M12 5v14M5 12h14"/>';
const ICO_MENO = '<path d="M5 12h14"/>';
const STATI_PK = { bozza: 'Da fare', confermato: 'Confermato', pronto: 'Pronto', ritirato: 'Ritirato' };
/* dalla 1.48.0: dopo «Pronto» c'è «Ritirato» (ritiro in negozio) o «Consegnato» (a domicilio); in Archivio vanno solo questi */
const nomeFine = o => o.consegna === 'domicilio' ? 'Consegnato' : 'Ritirato';
let PK = { filtro: 'tutti', q: '' };
const normPk = o => ({ consegna: 'ritiro', giorno: '', fascia: '', indirizzo: '', note: '', telefono: '', nome: '', stato: 'bozza', ...o,
  tipi: (o.tipi || []).map(t => ({ quanti: 1, budget: null, confezione: null, confezioneDove: null, ...t, righe: t.righe || [] })), pagamento: { stato: 'da', acconto: null, come: '', il: null, ...(o.pagamento || {}) } });
const pacchiTutti = () => [...S.pacchi.values()].map(normPk);
const pk = id => { const o = id && S.pacchi.get(id); return o ? normPk(o) : null; };
const pkCorrente = () => current.name === 'pacco' ? pk(String(current.arg || '').split('/')[0]) : null;
const tipoVuoto = n => ({ id: uid('t'), nome: n > 1 ? `Pacco ${n}` : 'Pacco', quanti: 1, budget: null, confezione: null, confezioneDove: null, righe: [] });
const euroPk = n => Number.isInteger(+n) ? `${n} €` : fmtEuro(n);
const numPk = n => Number.isInteger(+n) ? String(+n) : (+n).toFixed(2).replace('.', ',');   // importo nella casella: 20, 12,50
const prezzoRigaPk = r => r.prezzo ?? (prodotto(r.prodottoId) ? prezzoVendita(prodotto(r.prodottoId)) : null);
const compostoTipo = t => centesimi(t.righe.reduce((s, r) => s + (prezzoRigaPk(r) || 0) * r.qta, 0));
const haBudget = t => t.budget != null && t.budget !== '' && !isNaN(t.budget);
/* la confezione (dalla 1.44.0): prezzo per un pacco; dove = 'budget' | 'piu' | null (da scegliere). Senza budget: sempre in più */
const confTipo = t => +t.confezione > 0 ? centesimi(+t.confezione) : 0;
const doveConf = t => !confTipo(t) ? null : !haBudget(t) ? 'piu' : ['budget', 'piu'].includes(t.confezioneDove) ? t.confezioneDove : null;
const confDaScegliere = t => confTipo(t) > 0 && doveConf(t) == null;
const spesoTipo = t => centesimi(compostoTipo(t) + (doveConf(t) === 'budget' ? confTipo(t) : 0));   // quello che occupa il budget
const prezzoTipo = t => centesimi((haBudget(t) ? +t.budget : compostoTipo(t)) + (doveConf(t) === 'piu' ? confTipo(t) : 0));   // quanto paga il cliente per un pacco
const totalePacco = o => centesimi(o.tipi.reduce((s, t) => s + prezzoTipo(t) * (+t.quanti || 0), 0) + (+o.costoConsegna || 0));
const pagatoPacco = o => o.pagamento.stato === 'pagato' ? totalePacco(o) : o.pagamento.stato === 'acconto' ? (+o.pagamento.acconto || 0) : 0;
const restaPacco = o => Math.max(0, centesimi(totalePacco(o) - pagatoPacco(o)));
const nPacchi = o => o.tipi.reduce((s, t) => s + (+t.quanti || 0), 0);
const sommaPacchi = a => a.reduce((s, o) => s + nPacchi(o), 0);
const inArchivio = o => o.stato === 'ritirato';
const ordinePk = (a, b) => (a.giorno || '9999').localeCompare(b.giorno || '9999') || String(a.fascia || '').localeCompare(String(b.fascia || '')) || a.creato - b.creato;
const testoPacchi = n => n === 1 ? '1 pacco' : n + ' pacchi';
function riassuntoPk(o) {
  const ts = o.tipi.filter(t => +t.quanti > 0);
  if (!ts.length) return 'Nessun pacco';
  if (ts.length === 1) { const t = ts[0]; return `${testoPacchi(+t.quanti)}${+t.quanti > 1 && prezzoTipo(t) ? ' × ' + euroPk(prezzoTipo(t)) : ''} · ${fmtEuro(totalePacco(o))}`; }
  return `${testoPacchi(nPacchi(o))} · ${ts.length} tipi · ${fmtEuro(totalePacco(o))}`;
}
const consegnaPk = o => (o.consegna === 'domicilio' ? 'A domicilio' : 'Ritiro in negozio') + (o.fascia ? ' · ' + o.fascia : '');
function giornoPk(d, corto = false) {
  if (!d) return 'Senza giorno';
  const n = daysUntil(d), x = isoToDate(d), s = `${GIORNI_SETT[x.getDay()]} ${x.getDate()} ${MESI[x.getMonth()]}`;
  if (corto) return n === 0 ? 'Oggi' : n === 1 ? 'Domani' : n < 0 ? 'In ritardo' : s;
  return n === 0 ? 'Oggi · ' + s : n === 1 ? 'Domani · ' + s : s;
}
const pillStato = o => `<span class="pk-pill ${o.stato}">${o.stato === 'ritirato' ? nomeFine(o) + (o.ritiratoIl ? ' ' + fmtDate(todayISO(new Date(o.ritiratoIl))).slice(0, 5) : '') : STATI_PK[o.stato] || ''}</span>`;
const pillPag = o => o.pagamento.stato === 'pagato' ? '<span class="pk-pill pagato">Pagato</span>'
  : o.pagamento.stato === 'acconto' ? `<span class="pk-pill acconto">Acconto${+o.pagamento.acconto ? ' ' + euroPk(+o.pagamento.acconto) : ''}</span>` : '<span class="pk-pill dapagare">Da pagare</span>';
function telPk(t) {
  let x = String(t || '').replace(/[^\d+]/g, '');
  if (x.startsWith('+')) x = x.slice(1); else if (x.startsWith('00')) x = x.slice(2); else if (/^3\d{8,9}$/.test(x) || /^0\d{5,10}$/.test(x)) x = '39' + x;
  return x.length >= 8 ? x : '';
}
function messaggioPk(o) {
  const nome = (o.nome || '').split(' ')[0], quando = o.giorno ? `${giornoPk(o.giorno, true).toLowerCase().replace('in ritardo', 'appena puoi')}${o.fascia ? ' alle ' + o.fascia : ''}` : '';
  const pacco = nPacchi(o) > 1 ? 'i tuoi pacchi regalo sono pronti' : 'il tuo pacco regalo è pronto';
  const dove = o.consegna === 'domicilio' ? (quando ? `: te li portiamo ${quando}` : ': ti scriviamo quando passiamo') : (quando ? `: ti aspettiamo ${quando}` : ': passa quando vuoi');
  return `Ciao${nome ? ' ' + nome : ''}, ${pacco}${dove}. ${settings().negozio || 'La Spesa Sfusa'}`;
}
function rigaPk(o) {
  const dom = o.consegna === 'domicilio';
  return `<a class="pk-riga" href="#pacco/${esc(o.id)}" data-cerca="${esc(norm((o.nome || '') + ' ' + (o.telefono || '') + ' ' + (o.telefono || '').replace(/\D/g, '')))}">
    <span class="pk-r-ico ${dom ? 'casa' : ''}">${svgB(dom ? ICO_CASA : ICO_PACCO, 22)}</span>
    <span class="bn-tx"><span class="bn-nm">${esc(o.nome || 'Senza nome')}</span><span class="bn-sb">${esc(riassuntoPk(o))}</span><span class="bn-sb">${esc(consegnaPk(o))}</span></span>
    <span class="pk-r-st">${pillStato(o)}${pillPag(o)}</span></a>`;
}
/* la carta in Home: si vede subito cosa c'è da preparare, cosa esce oggi e domani, quanto resta da incassare */
function cartaPacchiHome() {
  const tutti = pacchiTutti(), attivi = tutti.filter(o => !inArchivio(o)), domani = piuGiorni(1), oggi = todayISO();
  const daFare = attivi.filter(o => o.stato === 'bozza'), conf = attivi.filter(o => o.stato === 'confermato');
  const prossimi = attivi.filter(o => o.giorno && o.giorno <= domani).sort(ordinePk), inc = centesimi(tutti.reduce((s, o) => s + restaPacco(o), 0));
  return `<a class="pk-home" href="#pacchi">
    <div class="pk-hm-top"><span class="pk-hm-ico">${svgB(ICO_PACCO, 26)}</span><span class="pk-hm-tit"><b>Pacchi regalo</b><small>${attivi.length ? (attivi.length === 1 ? '1 ordine aperto' : attivi.length + ' ordini aperti') : 'Nessun ordine aperto'}</small></span>${FRECCIA_B}</div>
    <div class="pk-hm-num"><span><b>${sommaPacchi(daFare)}</b><small>da fare</small></span><span><b>${sommaPacchi(conf)}</b><small>confermati</small></span><span><b>${euroG(inc)}</b><small>da incassare</small></span></div>
    ${prossimi.length ? `<div class="pk-hm-pross">${prossimi.slice(0, 3).map(o => `<span class="${o.giorno < oggi ? 'ritardo' : ''}"><b>${esc(giornoPk(o.giorno, true))}${o.fascia ? ' ' + esc(o.fascia) : ''}</b>${esc(o.nome || 'Senza nome')} · ${o.consegna === 'domicilio' ? 'domicilio' : 'ritiro'} · ${esc(STATI_PK[o.stato].toLowerCase())}</span>`).join('')}${prossimi.length > 3 ? `<span><b>+${prossimi.length - 3}</b>altri fra oggi e domani</span>` : ''}</div>` : ''}
  </a>`;
}
routes.pacchi = arg => {
  const archivio = arg === 'archivio', tutti = pacchiTutti(), attivi = tutti.filter(o => !inArchivio(o)), arch = tutti.filter(inArchivio);
  let html = '', elenco;
  if (archivio) {
    html += `<div class="pk-info">${svgB(ICO_PACCO, 20)}<span>Qui ci sono i pacchi ritirati e consegnati. Tocca un ordine e «Riapri» per riportarlo fra i pronti.</span></div>`;
    elenco = arch.sort((a, b) => ordinePk(b, a));
  } else {
    const daFare = attivi.filter(o => o.stato === 'bozza'), conf = attivi.filter(o => o.stato === 'confermato'), pronti = attivi.filter(o => o.stato === 'pronto');
    const inc = centesimi(tutti.reduce((s, o) => s + restaPacco(o), 0)), ord = centesimi(tutti.reduce((s, o) => s + totalePacco(o), 0));
    html += `<section class="pk-hero">
      <div class="pk-h-top"><span>Pacchi regalo · Natale</span>${svgB(ICO_PACCO, 26)}</div>
      <div class="pk-h-stat">
        <button type="button" data-act="pk-filtro" data-f="bozza" class="${PK.filtro === 'bozza' ? 'on' : ''}"><b>${sommaPacchi(daFare)}</b><small>da fare</small></button>
        <button type="button" data-act="pk-filtro" data-f="confermato" class="${PK.filtro === 'confermato' ? 'on' : ''}"><b>${sommaPacchi(conf)}</b><small>confermati</small></button>
        <button type="button" data-act="pk-filtro" data-f="pronto" class="${PK.filtro === 'pronto' ? 'on' : ''}"><b>${sommaPacchi(pronti)}</b><small>da ritirare</small></button></div>
      <div class="pk-h-piede"><span><small>Ordinato</small><b>${euroG(ord, true)}</b></span><button type="button" data-act="pk-filtro" data-f="dapagare" class="${PK.filtro === 'dapagare' ? 'on' : ''}"><small>Da incassare</small><b>${euroG(inc, true)}</b></button></div>
    </section>
    <div class="pk-barra"><label class="pk-cerca">${svgB(ICO_CERCA, 20)}<input type="search" id="pkCerca" placeholder="Cerca nome o telefono" autocomplete="off" aria-label="Cerca nome o telefono"></label>
      <button class="bn-pill pk-nuovo" type="button" data-act="pk-nuovo">${svgB(ICO_PIU, 18)}Nuovo</button></div>
    <div class="pk-filtri" role="group" aria-label="Quali ordini">${[['tutti', 'Tutti'], ['bozza', 'Da fare'], ['confermato', 'Confermati'], ['pronto', 'Pronti'], ['dapagare', 'Da pagare']].map(([k, l]) =>
      `<button type="button" data-act="pk-filtro" data-f="${k}" class="${PK.filtro === k ? 'on' : ''}" aria-pressed="${PK.filtro === k}">${l}</button>`).join('')}</div>`;
    elenco = (PK.filtro === 'dapagare' ? tutti.filter(o => restaPacco(o) > 0) : attivi.filter(o => PK.filtro === 'tutti' || o.stato === PK.filtro)).sort(ordinePk);
  }
  if (!elenco.length) html += `<div class="df-niente">${!tutti.length ? 'Ancora nessun ordine. Tocca «Nuovo» per il primo.' : archivio ? 'L\'archivio è vuoto: un ordine arriva qui quando tocchi «Ritirato» o «Consegnato».' : 'Nessun ordine qui.'}</div>`;
  else {
    const gruppi = new Map(); for (const o of elenco) { const k = o.giorno || ''; if (!gruppi.has(k)) gruppi.set(k, []); gruppi.get(k).push(o); }
    for (const [g, os] of gruppi) html += `<div class="pk-giorno"><div class="bn-sez ${g && g < todayISO() && !archivio ? 'pk-ritardo' : ''}">${esc(g && g < todayISO() && !archivio ? 'In ritardo · ' + giornoPk(g) : giornoPk(g))} · ${os.length}</div><div class="bn-lista">${os.map(rigaPk).join('')}</div></div>`;
  }
  if (!archivio) html += `<a class="pk-archivio" href="#pacchi/archivio">${svgB('<path d="M4 7h16v4H4zM6 11v8h12v-8M10 15h4"/>', 22)}<span>Archivio</span><b>${arch.length}</b>${FRECCIA_B}</a>`;
  return { title: archivio ? 'Archivio pacchi' : 'Pacchi regalo', html: `<div class="pk">${html}</div>`, back: archivio ? '#pacchi' : '#home', tab: 'home',
    mount: b => {
      const i = b.querySelector('#pkCerca'); if (!i) return;
      const filtra = () => {
        PK.q = i.value; const q = norm(i.value);
        b.querySelectorAll('.pk-riga').forEach(r => { r.hidden = !!q && !r.dataset.cerca.includes(q); });
        b.querySelectorAll('.pk-giorno').forEach(g => { g.hidden = !g.querySelector('.pk-riga:not([hidden])'); });
      };
      i.value = PK.q || ''; i.addEventListener('input', filtra); if (PK.q) filtra();
    } };
};
routes.pacco = arg => {
  const [id, tipoId, sez, rid] = String(arg || '').split('/'), o = pk(id);
  if (!o) return { title: 'Pacchi regalo', back: '#pacchi', tab: 'home', html: '<div class="df-niente">Questo ordine non c\'è più.</div>' };
  if (tipoId && sez === 'mix') { const t = o.tipi.find(x => x.id === tipoId); if (t) return mixPk(o, t, t.righe.find(x => x.id === rid && x.mix)); }
  return tipoId ? componiPk(o, tipoId) : schedaPk(o);
};
function infoTipo(t) {
  const n = t.righe.length, dv = doveConf(t), cf = confTipo(t), prod = n === 1 ? '1 prodotto' : n + ' prodotti';
  const base = dv === 'budget' ? (n ? prod + ' + confezione' : 'Solo confezione') : n ? prod : 'Ancora vuoto';
  return `${base}${n || dv === 'budget' ? ' · ' + fmtEuro(spesoTipo(t)) : ''}${haBudget(t) ? ' di ' + euroPk(+t.budget) : ''}${dv === 'piu' ? ' · confezione +' + fmtEuro(cf) : ''}`;
}
/* la riga sotto «Nel budget / In più»: cosa paga il cliente, o che bisogna scegliere */
function msgConf(t) {
  const cf = confTipo(t), dv = doveConf(t);
  if (!cf) return { t: '', err: false };
  if (!dv) return { t: `Confezione ${fmtEuro(cf)}: è nel budget o in più? Tocca uno dei due.`, err: true };
  if (!haBudget(t)) return { t: `Senza budget la confezione si aggiunge: ${fmtEuro(prezzoTipo(t))} a pacco.`, err: false };
  return { t: dv === 'budget' ? `Il cliente paga ${fmtEuro(prezzoTipo(t))} a pacco: per i prodotti restano ${fmtEuro(centesimi(+t.budget - cf))}.` : `Il cliente paga ${fmtEuro(prezzoTipo(t))} a pacco: ${euroPk(+t.budget)} + ${fmtEuro(cf)} di confezione.`, err: false };
}
function barraTipo(t) {
  const on = haBudget(t) && +t.budget > 0, c = spesoTipo(t), b = +t.budget || 0;
  return `<div class="pk-barra-b" data-bar="${esc(t.id)}" ${on ? '' : 'hidden'}><i class="${on && c > b ? 'oltre' : ''}" style="width:${on ? Math.min(100, c / b * 100).toFixed(1) : 0}%"></i></div>`;
}
function tipoPk(o, t) {
  const bozza = o.stato === 'bozza', b = haBudget(t) ? +t.budget : null, cf = confTipo(t), dv = t.confezioneDove, m = msgConf(t);
  return `<div class="pk-tipo" data-t="${esc(t.id)}">
    <div class="pk-tp-riga"><input class="pk-tp-nome" type="text" data-k="nome" value="${esc(t.nome)}" aria-label="Nome del pacco" autocomplete="off">
      <label class="pk-tp-n"><span>×</span><input type="number" inputmode="numeric" min="1" step="1" data-k="quanti" value="${+t.quanti || 1}" aria-label="Quanti pacchi uguali" ${bozza ? '' : 'disabled'}></label></div>
    <div class="pk-importi">
      <label class="pk-imp"><span>Budget</span><input type="text" inputmode="decimal" data-k="budget" value="${b != null ? esc(numPk(b)) : ''}" placeholder="–" aria-label="Budget per pacco" autocomplete="off"><b>€</b></label>
      <label class="pk-imp"><span>Confezione</span><input type="text" inputmode="decimal" data-k="confezione" value="${cf ? esc(numPk(cf)) : ''}" placeholder="–" aria-label="Confezione per pacco" autocomplete="off"><b>€</b></label></div>
    <div class="pk-seg conf ${confDaScegliere(t) ? 'scegli' : ''}" role="group" aria-label="Confezione" data-conf="${esc(t.id)}" ${b != null ? '' : 'hidden'}>${[['budget', 'Nel budget'], ['piu', 'In più']].map(([k, l]) =>
      `<button type="button" data-act="pk-conf-dove" data-t="${esc(t.id)}" data-v="${k}" class="${dv === k ? 'on' : ''}" aria-pressed="${dv === k}">${l}</button>`).join('')}</div>
    <div class="pk-conf-msg ${m.err ? 'err' : ''}" data-confmsg="${esc(t.id)}" ${m.t ? '' : 'hidden'}>${esc(m.t)}</div>
    ${barraTipo(t)}
    <div class="pk-tp-giu"><span class="pk-tp-info" data-tot="t-${esc(t.id)}">${esc(infoTipo(t))}</span>
      ${bozza && o.tipi.length > 1 ? `<button class="pk-togli" type="button" data-act="pk-tipo-togli" data-t="${esc(t.id)}">Togli</button>` : ''}
      <a class="bn-pill ${bozza ? 'pk-scuro' : ''}" href="#pacco/${esc(o.id)}/${esc(t.id)}">${bozza ? 'Componi' : 'Vedi'}</a></div>
  </div>`;
}
function azioniPk(o) {
  const vuoto = !o.tipi.some(t => t.righe.length);
  if (o.stato === 'bozza') return `<button class="pk-az primo" type="button" data-act="pk-conferma" ${vuoto ? 'disabled' : ''}>${svgB(ICO_OK, 22)}Conferma</button>
    <div class="pk-t-nota">${vuoto ? 'Prima componi i pacchi: «Componi», poi scansiona i prodotti.' : 'Con «Conferma» i prodotti escono dal magazzino.'}</div>`;
  if (o.stato === 'confermato') return `<div class="pk-az-due"><button class="pk-az primo" type="button" data-act="pk-pronto">${svgB(ICO_PACCO, 22)}Pronto</button><button class="pk-az" type="button" data-act="pk-modifica">Modifica</button></div>
    <div class="pk-t-nota">«Pronto» quando è preparato: resta fra gli aperti finché non è ${o.consegna === 'domicilio' ? 'consegnato' : 'ritirato'}. «Modifica» rimette i prodotti in magazzino.</div>`;
  if (o.stato === 'pronto') return `<div class="pk-az-due"><button class="pk-az primo" type="button" data-act="pk-ritirato">${svgB(ICO_OK, 22)}${nomeFine(o)}</button><button class="pk-az" type="button" data-act="pk-riapri">Riapri</button></div>
    <div class="pk-t-nota">«${nomeFine(o)}» lo mette in archivio. «Riapri» lo riporta fra i confermati.</div>`;
  return `<button class="pk-az" type="button" data-act="pk-riapri">Riapri</button><div class="pk-t-nota">È nell'archivio: ${nomeFine(o).toLowerCase()}${o.ritiratoIl ? ' il ' + fmtDate(todayISO(new Date(o.ritiratoIl))) : ''}. «Riapri» lo riporta fra i pronti.</div>`;
}
function schedaPk(o) {
  const bozza = o.stato === 'bozza', dom = o.consegna === 'domicilio', pg = o.pagamento, iStato = ['bozza', 'confermato', 'pronto', 'ritirato'].indexOf(o.stato);
  const quando = t => t ? `${fmtDate(todayISO(new Date(t)))}` : '';
  const passi = [['Ordinato', o.creato], ['Confermato', o.confermatoIl], ['Pronto', o.prontoIl], [nomeFine(o), o.ritiratoIl]];
  const manca = o.tipi.reduce((s, t) => s + t.righe.filter(r => r.mancanti > 0).length, 0);
  let html = `<section class="pk-testa">
    <div class="pk-t-lab">${pillStato(o)}${pillPag(o)}</div>
    <h2 id="pkTitolo">${esc(o.nome || 'Nuovo ordine')}</h2>
    <div class="pk-t-sub" data-tot="sub">${esc(riassuntoPk(o))}</div>
    <ol class="pk-passi">${passi.map(([l, t], i) => `<li class="${i < iStato ? 'fatto' : i === iStato ? 'qui' : ''}"><i></i><b>${l}</b><small>${quando(t)}</small></li>`).join('')}</ol>
    ${azioniPk(o)}
  </section>`;
  if (manca) html += `<div class="bn-manca"><b>${manca === 1 ? '1 prodotto non risultava' : manca + ' prodotti non risultavano'} in negozio alla conferma.</b> Forse manca un arrivo: registralo in Arrivi.</div>`;
  html += `<div class="pk-form" data-auto>
    <section class="pk-card"><span class="gr-lab">Cliente</span>
      <label class="field">Nome o azienda<input type="text" id="pkNome" value="${esc(o.nome)}" autocomplete="off"></label>
      <label class="field">Telefono<input type="tel" id="pkTel" value="${esc(o.telefono)}" autocomplete="off"></label>
      <div class="pk-tasti"><button class="bn-pill" type="button" data-act="pk-chiama">${svgB(ICO_TEL, 18)}Chiama</button><button class="bn-pill" type="button" data-act="pk-avvisa">${svgB(ICO_MSG, 18)}Avvisa</button></div>
      <label class="pk-check"><input type="checkbox" id="pkFatt" ${o.fattura ? 'checked' : ''}><span>Vuole la fattura <small>(dati nelle note)</small></span></label>
    </section>
    <section class="pk-card"><div class="pk-c-testa"><span class="gr-lab">Pacchi · <span data-tot="n">${nPacchi(o)}</span></span><b data-tot="ordine">${fmtEuro(totalePacco(o))}</b></div>
      ${o.tipi.map(t => tipoPk(o, t)).join('')}
      ${bozza ? `<button class="bn-pill largo" type="button" data-act="pk-tipo-nuovo">${svgB(ICO_PIU, 18)}Aggiungi</button><div class="pk-nota">«Aggiungi» per un altro pacco diverso nello stesso ordine.</div>` : ''}
    </section>
    <section class="pk-card"><span class="gr-lab">Consegna</span>
      <div class="pk-seg" role="group" aria-label="Consegna">${[['ritiro', 'Ritiro'], ['domicilio', 'Domicilio']].map(([k, l]) => `<button type="button" data-act="pk-consegna" data-v="${k}" class="${o.consegna === k ? 'on' : ''}" aria-pressed="${o.consegna === k}">${l}</button>`).join('')}</div>
      <div class="pk-due"><label class="field">Giorno<input type="date" id="pkGiorno" value="${esc(o.giorno)}"></label><label class="field">Ora<input type="text" id="pkFascia" value="${esc(o.fascia)}" placeholder="17:30 o 15–17" autocomplete="off"></label></div>
      ${dom ? `<label class="field">Indirizzo<input type="text" id="pkInd" value="${esc(o.indirizzo)}" autocomplete="off"></label>
      <label class="field">Costo della consegna<input type="text" inputmode="decimal" id="pkCosto" value="${o.costoConsegna ? esc(fmtNum(o.costoConsegna)) : ''}" placeholder="gratis"></label>` : ''}
    </section>
    <section class="pk-card"><div class="pk-c-testa"><span class="gr-lab">Pagamento</span><b data-tot="resta">${pg.stato === 'pagato' ? 'Pagato' : 'Resta ' + fmtEuro(restaPacco(o))}</b></div>
      <div class="pk-seg tre" role="group" aria-label="Pagamento">${[['da', 'Da pagare'], ['acconto', 'Acconto'], ['pagato', 'Pagato']].map(([k, l]) => `<button type="button" data-act="pk-pag" data-v="${k}" class="${pg.stato === k ? 'on ' + k : ''}" aria-pressed="${pg.stato === k}">${l}</button>`).join('')}</div>
      ${pg.stato === 'acconto' ? `<label class="field">Già pagati<input type="text" inputmode="decimal" id="pkAcconto" value="${+pg.acconto ? esc(fmtNum(pg.acconto)) : ''}" placeholder="0,00"></label>` : ''}
      ${pg.stato !== 'da' ? `<div class="pk-seg piccolo" role="group" aria-label="Come">${['Contanti', 'Carta', 'Bonifico'].map(c => `<button type="button" data-act="pk-come" data-v="${c}" class="${pg.come === c ? 'on' : ''}" aria-pressed="${pg.come === c}">${c}</button>`).join('')}</div>` : ''}
      <div class="pk-nota">${pg.stato === 'pagato' ? `Nel fatturato del ${fmtDate(pg.il)}: ${fmtEuro(totalePacco(o))}.` : `Totale ${fmtEuro(totalePacco(o))}. Con «Pagato» entra nel fatturato del giorno.`}</div>
    </section>
    <section class="pk-card"><span class="gr-lab">Note</span>
      <textarea id="pkNote" rows="3" placeholder="Colori della confezione, allergie, chi lo riceve, dati per la fattura…" aria-label="Note">${esc(o.note)}</textarea>
      <div class="salva-stato faint small"></div>
    </section>
  </div>
  <button class="pk-elimina" type="button" data-act="pk-elimina">Elimina</button>`;
  return { title: 'Pacco regalo', html: `<div class="pk">${html}</div>`, back: '#pacchi', tab: 'home', nome: o.nome || 'Nuovo ordine',
    mount: b => {
      autoSalva(b, () => leggiPk(o.id, b));
      if (PK.nuovo === o.id) { PK.nuovo = null; const n = b.querySelector('#pkNome'); if (n) n.focus(); }   // il cursore sul nome solo appena creato (1.43.1: prima tornava su a ogni tocco finché il nome era vuoto)
    } };
}
function leggiPk(id, b) {
  const o = pk(id); if (!o) return null;
  const n = { ...o, tipi: o.tipi.map(t => ({ ...t })), pagamento: { ...o.pagamento } };
  const val = s => { const e = b.querySelector(s); return e ? e.value : null; };
  for (const [s, k] of [['#pkNome', 'nome'], ['#pkTel', 'telefono'], ['#pkGiorno', 'giorno'], ['#pkFascia', 'fascia'], ['#pkInd', 'indirizzo'], ['#pkNote', 'note']]) { const x = val(s); if (x != null) n[k] = x.trim(); }
  const f = b.querySelector('#pkFatt'); if (f) n.fattura = f.checked;
  const c = val('#pkCosto');
  if (c != null) { if (!c.trim()) n.costoConsegna = null; else { const e = parseEuro(c); if (e == null) return { errore: 'Costo della consegna: scrivi un importo' }; n.costoConsegna = e; } }
  const a = val('#pkAcconto');
  if (a != null) { if (!a.trim()) n.pagamento.acconto = null; else { const e = parseEuro(a); if (e == null) return { errore: 'Già pagati: scrivi un importo' }; n.pagamento.acconto = e; } }
  for (const t of n.tipi) {
    const el = [...b.querySelectorAll('.pk-tipo')].find(x => x.dataset.t === t.id); if (!el) continue;
    const nm = el.querySelector('[data-k="nome"]'); if (nm && nm.value.trim()) t.nome = nm.value.trim();
    const q = el.querySelector('[data-k="quanti"]');
    if (q && !q.disabled) { const x = parseInt(q.value, 10); if (!(x >= 1)) return { errore: 'Quanti pacchi: almeno 1' }; t.quanti = x; }
    const bu = el.querySelector('[data-k="budget"]');
    if (bu) { if (bu.value.trim()) { const x = parseEuro(bu.value); if (x == null || x < 0) return { errore: 'Budget: scrivi un importo' }; t.budget = x > 0 ? x : null; } else t.budget = null; }
    const cf = el.querySelector('[data-k="confezione"]');
    if (cf) { if (cf.value.trim()) { const x = parseEuro(cf.value); if (x == null || x < 0) return { errore: 'Confezione: scrivi un importo' }; t.confezione = x > 0 ? x : null; } else t.confezione = null; }
  }
  if (JSON.stringify(n) === JSON.stringify(o)) return null;
  return { salva: async () => { n.aggiornato = Date.now(); await salvaPk(n); aggiornaTotPk(b, n); } };
}
/* dopo il salvataggio automatico: si aggiornano i numeri senza ridisegnare (il cursore resta dov'è) */
function aggiornaTotPk(b, o) {
  const metti = (s, t) => b.querySelectorAll(s).forEach(e => { e.textContent = t; });
  metti('#pkTitolo', o.nome || 'Nuovo ordine'); metti('[data-tot="sub"]', riassuntoPk(o)); metti('[data-tot="ordine"]', fmtEuro(totalePacco(o)));
  metti('[data-tot="n"]', String(nPacchi(o))); metti('[data-tot="resta"]', o.pagamento.stato === 'pagato' ? 'Pagato' : 'Resta ' + fmtEuro(restaPacco(o)));
  for (const t of o.tipi) {
    metti(`[data-tot="t-${t.id}"]`, infoTipo(t));
    // budget e confezione scritti a mano: barra, «Nel budget / In più» e la riga sotto, senza ridisegnare (dalla 1.44.0)
    const on = haBudget(t) && +t.budget > 0, c = spesoTipo(t), m = msgConf(t);
    b.querySelectorAll(`[data-bar="${t.id}"]`).forEach(e => { e.hidden = !on; const i = e.querySelector('i'); if (i) { i.style.width = (on ? Math.min(100, c / +t.budget * 100) : 0).toFixed(1) + '%'; i.classList.toggle('oltre', on && c > +t.budget); } });
    b.querySelectorAll(`[data-conf="${t.id}"]`).forEach(e => { e.hidden = !haBudget(t); e.classList.toggle('scegli', confDaScegliere(t)); });
    b.querySelectorAll(`[data-confmsg="${t.id}"]`).forEach(e => { e.hidden = !m.t; e.textContent = m.t; e.classList.toggle('err', m.err); });
  }
}
const salvaPkOra = () => paginaSalva && current.name === 'pacco' ? paginaSalva() : Promise.resolve();
async function salvaPk(o) { await save('pacchi', o); await fatturatoPk(o); }
/* il fatturato del pacco: le righe che dovrebbero esserci; si riscrivono solo se cambiano */
function righeFatturato(o) {
  const out = [];
  for (const t of o.tipi) {
    const q = +t.quanti || 0; if (!q) continue;
    for (const r of t.righe) {
      if (!r.mix) { out.push({ prodottoId: r.prodottoId || null, nome: r.nome, qta: r3(r.qta * q), prezzo: prezzoRigaPk(r), sfuso: !!r.sfuso }); continue; }
      const nb = r3(r.qta * q);   // barattoli in tutto
      for (const i of r.ingredienti || []) out.push({ prodottoId: i.prodottoId || null, nome: i.nome, qta: r3(i.qta * nb), prezzo: i.prezzo, sfuso: !!i.sfuso });
      if (+r.barattolo) out.push({ prodottoId: null, nome: `Barattolo «${r.nome}»`, qta: nb, prezzo: centesimi(+r.barattolo) });
      const d = centesimi(prezzoMix(r) - calcoloMix(r)); if (Math.abs(d) >= 0.01) out.push({ prodottoId: null, nome: `«${r.nome}»: differenza di prezzo`, qta: nb, prezzo: d });
    }
    if (confTipo(t) && doveConf(t)) out.push({ prodottoId: null, nome: `Confezione pacchi regalo «${t.nome}»`, qta: q, prezzo: confTipo(t) });
    if (haBudget(t)) { const d = centesimi((+t.budget - spesoTipo(t)) * q); if (Math.abs(d) >= 0.01) out.push({ prodottoId: null, nome: `Pacchi regalo «${t.nome}»: differenza dal budget`, qta: 1, prezzo: d }); }
  }
  if (+o.costoConsegna) out.push({ prodottoId: null, nome: 'Consegna pacchi regalo', qta: 1, prezzo: +o.costoConsegna });
  return out;
}
async function fatturatoPk(o) {
  const pagato = o.pagamento.stato === 'pagato', data = o.pagamento.il || todayISO();
  const vecchie = [...S.vendite.values()].filter(v => v.pacco === o.id), voglio = pagato ? righeFatturato(o) : [];
  const firma = a => a.map(x => [x.prodottoId, x.nome, x.qta, x.prezzo, x.data || data].join('|')).sort().join('\n');
  if (firma(vecchie) === firma(voglio)) return;
  for (const v of vecchie) await remove('vendite', v.id);
  if (!voglio.length) return;
  const ora = Date.now();
  await saveMany('vendite', voglio.map(x => ({ id: uid('v'), tipo: 'vendita', data, creato: ora, aggiornato: ora, prodottoId: x.prodottoId, nome: x.nome, codice: null,
    qta: x.qta, prezzo: x.prezzo, ...(x.sfuso ? { sfuso: true } : {}), prelievi: [], mancanti: 0, origine: 'pacco', pacco: o.id })));
}
/* MIX (dalla 1.49.0): un barattolo fatto di ingredienti pesati (es. frutta secca). Nel pacco è UNA riga:
   { mix: true, nome, qta: barattoli per pacco, ingredienti: [{ id, prodottoId, nome, qta, prezzo, sfuso }], barattolo, prezzo, manuale }.
   Il prezzo è la somma (grammi × prezzo al kg di ogni ingrediente, più il barattolo vuoto) se non è scritto a mano.
   Con «Conferma» escono gli ingredienti; nel fatturato contano gli ingredienti, il barattolo e l'eventuale differenza di prezzo. */
const ICO_MIX = '<path d="M7 3.5h10v3H7zM6.5 6.5h11l-.8 13a1.5 1.5 0 0 1-1.5 1.4H8.8a1.5 1.5 0 0 1-1.5-1.4z"/><circle cx="10" cy="13" r="1.1"/><circle cx="14" cy="15.5" r="1.1"/><circle cx="13.5" cy="11" r="1"/>';
const NOME_MIX = 'MIX FRUTTA SECCA';
const calcoloMix = r => centesimi((r.ingredienti || []).reduce((s, i) => s + (i.prezzo || 0) * i.qta, 0) + (+r.barattolo || 0));
const prezzoMix = r => r.manuale && r.prezzo != null ? centesimi(r.prezzo) : calcoloMix(r);
const pesoMix = r => r3((r.ingredienti || []).filter(i => i.sfuso).reduce((s, i) => s + i.qta, 0));
const fmtG = kg => kg < 1 ? `${Math.round(kg * 1000)} g` : fmtKg(kg);
const qtaIng = i => i.sfuso ? fmtG(i.qta) : fmtNum(i.qta) + ' pz';
/* tutti i prelievi di un ordine, anche quelli degli ingredienti dei Mix (per rimettere la merce) */
const prelieviPk = o => o.tipi.flatMap(t => t.righe.flatMap(r => r.mix ? (r.ingredienti || []).map(i => i.prelievi || []) : [r.prelievi || []])).filter(x => x.length);
const mixCorrente = () => { const { o, t } = tipoCorrente(), rid = String(current.arg || '').split('/')[3]; return { o, t, r: t && t.righe.find(x => x.id === rid && x.mix) }; };
const hrefMix = (o, t, r) => `#pacco/${encodeURIComponent(o.id)}/${encodeURIComponent(t.id)}/mix/${encodeURIComponent(r.id)}`;
async function cambiaMix(fn) {   // cambia il Mix aperto e ricalcola il prezzo (se non è scritto a mano)
  const { r } = mixCorrente(); if (!r) return;
  await cambiaRighe(righe => righe.map(x => { if (x.id !== r.id) return x; const n = fn({ ...x, ingredienti: (x.ingredienti || []).map(i => ({ ...i })) }); return n ? { ...n, prezzo: prezzoMix(n) } : x; }));
}
function rigaMix(t, r, bozza) {
  const o = pkCorrente(), q = +t.quanti || 1, g = pesoMix(r), ing = r.ingredienti || [];
  const det = [...ing.map(i => `${i.nome.toLowerCase()} ${qtaIng(i)}`), +r.barattolo ? 'barattolo' : ''].filter(Boolean).join(' · ');
  const sub = [`${g ? fmtG(g) + ': ' : ''}${det || 'ancora vuoto'}`, q > 1 ? `in tutto ${fmtNum(r3(r.qta * q))} barattoli` : '', r.mancanti > 0 ? `${r.mancanti === 1 ? '1 ingrediente non risultava' : r.mancanti + ' ingredienti non risultavano'} in negozio` : ''].filter(Boolean).join(' · ');
  const vai2 = o ? hrefMix(o, t, r) : '#pacchi';
  return `<div class="pk-cm-riga mx-riga"><span class="bn-tx"><span class="bn-nm">${esc(r.nome)}<span class="mx-tag">mix</span></span><span class="bn-sb">${esc(sub)}</span></span><b class="pk-cm-pr">${fmtEuro(centesimi(prezzoMix(r) * r.qta))}</b>
    <span class="pk-cm-ctl"><a class="bn-pill" href="${vai2}">${bozza ? 'Cambia' : 'Vedi'}</a>${bozza ? `<button class="pk-x" type="button" data-act="pk-c-togli" data-r="${esc(r.id)}" aria-label="Togli">×</button>` : ''}</span></div>`;
}
const COLORI_MIX = ['#E8C26B', '#C98B4A', '#8E5A3B', '#D9A55B', '#A86F3C', '#6E4A2E', '#F0D9A8'];
function mixPk(o, t, r) {
  const back = `#pacco/${encodeURIComponent(o.id)}/${encodeURIComponent(t.id)}`;
  if (!r) return { title: 'Mix', back, tab: 'home', html: '<div class="df-niente">Questo mix non c\'è più.</div>' };
  const bozza = o.stato === 'bozza', calc = calcoloMix(r), pr = prezzoMix(r), g = pesoMix(r), ing = r.ingredienti || [], q = +t.quanti || 1;
  const parti = [...ing.map(i => (i.prezzo || 0) * i.qta), ...(+r.barattolo ? [+r.barattolo] : [])], tot = parti.reduce((s, v) => s + v, 0);
  let html = `<section class="mx-hero">
    <div class="mx-lab"><span>Mix · ${r.qta === 1 ? '1 barattolo' : fmtNum(r.qta) + ' barattoli'}</span><span>${esc(o.nome || 'Senza nome')} · ${esc(t.nome)}</span></div>
    <button type="button" class="mx-num" data-act="mx-prezzo" ${bozza ? '' : 'disabled'} aria-label="Scrivi il prezzo a mano"><b>${fmtEuro(pr)}</b>${g ? `<span>${fmtG(g)}</span>` : ''}</button>
    ${tot > 0 ? `<div class="mx-barra" aria-hidden="true">${parti.map((v, k) => `<i style="width:${(v / tot * 100).toFixed(1)}%;background:${k === ing.length ? 'rgba(251,243,228,.35)' : COLORI_MIX[k % COLORI_MIX.length]}"></i>`).join('')}</div>` : ''}
    <div class="mx-sub">${ing.length ? `${ing.length === 1 ? '1 ingrediente' : ing.length + ' ingredienti'}${+r.barattolo ? ' + barattolo' : ''}` : 'Ancora vuoto'} · ${r.manuale ? `prezzo scritto a mano (calcolato ${fmtEuro(calc)})` : 'il prezzo si fa da solo'}</div>
    ${r.manuale && bozza ? '<button class="bn-pill bianco mx-calc" type="button" data-act="mx-calcola">Calcola</button>' : ''}
  </section>
  <label class="mx-campo"><span>Nome</span><input type="text" id="mxNome" value="${esc(r.nome)}" autocomplete="off" autocapitalize="characters" data-maiusc ${bozza ? '' : 'disabled'}></label>`;
  if (bozza) html += `<div class="bn-azioni quattro">
    <button class="bn-az scan" type="button" data-act="camera">${svgB(ICO_SCAN_B, 22)}<span>Scansiona</span></button>
    <button class="bn-az" type="button" data-act="mx-cerca">${svgB(ICO_CERCA, 22)}<span>Cerca</span></button>
    <button class="bn-az" type="button" data-act="scrivi-codice">${svgB(ICO_TASTI, 22)}<span>Scrivi</span></button>
    <button class="bn-az" type="button" data-act="mx-annulla" ${ing.length ? '' : 'disabled'}>${svgB(ICO_UNDO, 22)}<span>Annulla</span></button></div>`;
  html += ing.length ? `<div class="bn-sez">Nel barattolo · ${ing.length}</div><div class="bn-lista">${[...ing].sort((a, b) => (b.agg || 0) - (a.agg || 0)).map(i => {
    const p = prodotto(i.prodottoId), al = p && i.prezzo != null ? `${fmtEuro(perUnita(p, i.prezzo))}${alKg(p)}` : 'prezzo non impostato';
    const ctl = !bozza ? '' : i.sfuso ? `<span class="pk-cm-ctl"><button class="bn-pill" type="button" data-act="mx-peso" data-i="${esc(i.id)}">Cambia</button><button class="pk-x" type="button" data-act="mx-togli" data-i="${esc(i.id)}" aria-label="Togli">×</button></span>`
      : `<div class="bn-qta piccolo" role="group" aria-label="Quantità"><button type="button" data-act="mx-qta" data-d="-1" data-i="${esc(i.id)}" aria-label="Togli un pezzo">${svgB(ICO_MENO, 20)}</button><b class="bn-qta-n">${fmtNum(i.qta)}</b><button type="button" data-act="mx-qta" data-d="1" data-i="${esc(i.id)}" aria-label="Aggiungi un pezzo">${svgB(ICO_PIU, 20)}</button></div>`;
    return `<div class="pk-cm-riga"><span class="bn-tx"><span class="bn-nm">${esc(p ? p.nome : i.nome)}</span><span class="bn-sb">${esc(qtaIng(i) + ' · ' + al)}</span></span><b class="pk-cm-pr">${i.prezzo == null ? '–' : fmtEuro(centesimi(i.prezzo * i.qta))}</b>${ctl}</div>`;
  }).join('')}</div>` : invitoScan('Scansiona il primo ingrediente', 'Poi scrivi i grammi che hai messo nel barattolo. Senza codice: «Cerca».');
  html += `<label class="mx-campo"><span>Barattolo vuoto</span><input type="text" inputmode="decimal" id="mxBar" value="${r.barattolo != null && r.barattolo !== '' ? esc(numPk(r.barattolo)) : ''}" placeholder="es. 1,50" autocomplete="off" ${bozza ? '' : 'disabled'}><b>€</b></label>
    <div class="faint small mx-nota">Il prezzo è la somma: grammi × prezzo al kg di ogni ingrediente, più il barattolo. Toccalo per scriverlo a mano. Con «Conferma» del pacco escono dal magazzino gli ingredienti${q > 1 ? ` (×${fmtNum(q)} pacchi)` : ''}.</div>
    <button class="pk-az primo" type="button" data-act="mx-fatto">${svgB(ICO_OK, 22)}Fatto</button>`;
  return {
    title: 'Mix', html: `<div class="pk">${html}</div>`, back, tab: 'home', nome: r.nome, onScan: scanMix,
    mount: b => {
      const nm = b.querySelector('#mxNome'), br = b.querySelector('#mxBar');
      if (nm) nm.addEventListener('change', () => { const v = nm.value.trim().toUpperCase() || NOME_MIX; inCoda(() => cambiaMix(x => ({ ...x, nome: v }))); });
      if (br) br.addEventListener('change', () => {
        const v = br.value.trim() === '' ? null : parseEuro(br.value);
        if (br.value.trim() !== '' && v == null) { toast('Scrivi il prezzo del barattolo, es. 1,50', { err: true }); return; }
        inCoda(async () => { await setMeta('settings', { ...(S.meta.settings || {}), barattoloMix: v }); await cambiaMix(x => ({ ...x, barattolo: v })); });
      });
    }
  };
}
function sceltoMix(p) {
  const { o } = mixCorrente();
  if (o && o.stato !== 'bozza') { toast('Confermato: per cambiarlo tocca «Modifica» nella scheda', { err: true }); return; }
  if (isSfuso(p)) pesoModal(p, { titolo: `${p.nome}: quanto nel mix?`, veloci: [50, 100, 150, 200], onOk: kg => inCoda(() => aggiungiMix(p, kg)) });
  else inCoda(() => aggiungiMix(p, 1));
}
function scanMix(code) { const p = byCode(code); if (p) sceltoMix(p); else collegaCodice(code, sceltoMix); }
function aggiungiMix(p, d) {
  if (!(d > 0)) return;
  const ora = Date.now();
  return cambiaMix(x => {
    const i0 = x.ingredienti.find(i => i.prodottoId === p.id);
    if (i0) { i0.qta = r3(i0.qta + d); i0.agg = ora; i0.ultimo = d; }
    else x.ingredienti.push({ id: uid('i'), prodottoId: p.id, nome: p.nome, qta: r3(d), prezzo: prezzoVendita(p), ...(isSfuso(p) ? { sfuso: true } : {}), agg: ora, ultimo: d });
    return x;
  });
}
A['pk-mix'] = () => inCoda(async () => {
  const { o, t } = tipoCorrente(); if (!o || !t) return;
  if (o.stato !== 'bozza') { toast('Confermato: per cambiarlo tocca «Modifica» nella scheda', { err: true }); return; }
  const bar = (S.meta.settings || {}).barattoloMix ?? null, id = uid('r');
  await salvaPk({ ...o, tipi: o.tipi.map(x => x.id === t.id ? { ...x, righe: [...x.righe, { id, mix: true, nome: NOME_MIX, qta: 1, ingredienti: [], barattolo: bar, prezzo: centesimi(+bar || 0), manuale: false, agg: Date.now() }] } : x), aggiornato: Date.now() });
  vai(hrefMix(o, t, { id }));
});
A['mx-cerca'] = () => pickerModal({ title: 'Cerca l\'ingrediente', intro: 'L\'ingrediente entra nel mix: poi scrivi i grammi.', onPick: sceltoMix });
A['mx-annulla'] = () => inCoda(() => cambiaMix(x => {
  const u = x.ingredienti.slice().sort((a, b) => (b.agg || 0) - (a.agg || 0))[0]; if (!u) return null;
  const tolto = u.ultimo && r3(u.qta - u.ultimo) > 0 ? u.ultimo : u.qta;
  toast(`Tolto dal mix: ${qtaIng({ ...u, qta: tolto })} ${u.nome}`);
  return { ...x, ingredienti: tolto < u.qta ? x.ingredienti.map(i => i.id === u.id ? { ...i, qta: r3(i.qta - tolto), ultimo: null, agg: (i.agg || 1) - 1 } : i) : x.ingredienti.filter(i => i.id !== u.id) };
}));
A['mx-togli'] = el => inCoda(() => cambiaMix(x => ({ ...x, ingredienti: x.ingredienti.filter(i => i.id !== el.dataset.i) })));
A['mx-qta'] = el => inCoda(() => cambiaMix(x => {
  const i = x.ingredienti.find(y => y.id === el.dataset.i); if (!i) return null;
  const nq = r3(i.qta + (+el.dataset.d));
  return { ...x, ingredienti: nq < 1 ? x.ingredienti.filter(y => y.id !== i.id) : x.ingredienti.map(y => y.id === i.id ? { ...y, qta: nq, ultimo: null } : y) };
}));
A['mx-peso'] = el => {
  const { r } = mixCorrente(), i = r && (r.ingredienti || []).find(x => x.id === el.dataset.i), p = i && prodotto(i.prodottoId); if (!p) return;
  pesoModal(p, { titolo: `${p.nome}: quanto nel mix?`, ok: 'Cambia', iniziale: i.qta, veloci: [50, 100, 150, 200], onOk: kg => inCoda(() => cambiaMix(x => ({ ...x, ingredienti: x.ingredienti.map(y => y.id === i.id ? { ...y, qta: r3(kg), ultimo: null } : y) }))) });
};
A['mx-prezzo'] = () => {
  const { r } = mixCorrente(); if (!r) return;
  openModal(`${mhead('Prezzo del mix')}
    <label class="field">Prezzo di un barattolo € <span class="hint">calcolato: ${fmtEuro(calcoloMix(r))}</span><input type="text" inputmode="decimal" id="mxPr" value="${esc(numPk(prezzoMix(r)))}" autocomplete="off"></label>
    <div class="btn-grid" style="grid-template-columns:1fr 1fr"><button class="btn primary" type="button" id="mxOk">Salva</button><button class="btn" type="button" id="mxCalc">Calcola</button></div>
    <div class="faint small" style="text-align:center">«Calcola» torna al prezzo fatto dagli ingredienti.</div>`, b => {
    const i = b.querySelector('#mxPr'); setTimeout(() => { i.focus(); i.select(); }, 50);
    b.querySelector('#mxOk').onclick = () => { const v = parseEuro(i.value); if (v == null) { toast('Scrivi il prezzo, es. 8,50', { err: true }); return; } closeModal(); inCoda(() => cambiaMix(x => ({ ...x, manuale: true, prezzo: centesimi(v) }))); };
    b.querySelector('#mxCalc').onclick = () => { closeModal(); inCoda(() => cambiaMix(x => ({ ...x, manuale: false }))); };
  });
};
A['mx-calcola'] = () => inCoda(() => cambiaMix(x => ({ ...x, manuale: false })));
A['mx-fatto'] = () => inCoda(async () => {
  const { o, t, r } = mixCorrente(); if (!o || !t) { vai('#pacchi'); return; }
  if (r && !(r.ingredienti || []).length && o.stato === 'bozza') { await salvaPk({ ...o, tipi: o.tipi.map(x => x.id === t.id ? { ...x, righe: x.righe.filter(y => y.id !== r.id) } : x), aggiornato: Date.now() }); toast('Mix vuoto: tolto dal pacco'); }
  vai(`#pacco/${encodeURIComponent(o.id)}/${encodeURIComponent(t.id)}`);
});
/* COMPONI: come il Banco, ma ogni prodotto scansionato entra in UN pacco (il magazzino si muove solo con «Conferma») */
function componiPk(o, tipoId) {
  const t = o.tipi.find(x => x.id === tipoId);
  if (!t) return { title: 'Componi', back: '#pacco/' + o.id, tab: 'home', html: '<div class="df-niente">Questo pacco non c\'è più.</div>' };
  const bozza = o.stato === 'bozza', comp = spesoTipo(t), b = haBudget(t) ? +t.budget : null, n = t.righe.length, q = +t.quanti || 1, cf = confTipo(t), dv = doveConf(t);
  const righe = [...t.righe].sort((x, y) => (y.agg || 0) - (x.agg || 0));
  let html = `<section class="pk-comp">
    <div class="pk-cm-lab"><span>${esc(o.nome || 'Senza nome')}</span><span>${esc(t.nome)} · ×${q}</span></div>
    <div class="pk-cm-num"><b>${euroG(comp, true)}</b>${b ? `<span>di ${euroPk(b)}</span>` : ''}</div>
    ${b ? `<div class="pk-cm-barra"><i class="${comp > b ? 'oltre' : ''}" style="width:${Math.min(100, b ? comp / b * 100 : 0).toFixed(1)}%"></i></div>` : ''}
    <div class="pk-cm-sub">${b ? (comp > b ? `Oltre di ${fmtEuro(centesimi(comp - b))}` : comp === b ? 'Budget giusto' : `Mancano ${fmtEuro(centesimi(b - comp))}`) + ' · ' : ''}${n === 1 ? '1 prodotto' : n + ' prodotti'}${!cf ? '' : dv === 'budget' ? ` · confezione ${fmtEuro(cf)} compresa` : dv === 'piu' ? ` · confezione +${fmtEuro(cf)}` : ` · confezione ${fmtEuro(cf)}: scegli nella scheda`}${q > 1 ? ` · ordine ${euroG(centesimi(prezzoTipo(t) * q), true)}` : ''}</div>
  </section>`;
  html += `<div class="pk-info">${svgB(bozza ? ICO_PACCO : ICO_OK, 20)}<span>${bozza ? `Componi <b>un</b> pacco: con «Conferma» il magazzino scala tutto${q > 1 ? ' ×' + q : ''}.` : 'Confermato: per cambiarlo tocca «Modifica» nella scheda.'}</span></div>`;
  if (bozza) html += azioniComp(!!n) + `<button class="mx-apri" type="button" data-act="pk-mix">${svgB(ICO_MIX, 24)}Mix</button>`;
  html += n ? `<div class="bn-sez">Nel pacco · ${n}</div><div class="bn-lista">${righe.map(r => rigaComp(t, r, bozza)).join('')}</div>`
    : invitoScan('Scansiona il primo prodotto', 'Tocca «Scansiona» o usa il lettore. Senza codice: «Cerca».');
  html += `<button class="pk-az primo" type="button" data-act="pk-fatto">${svgB(ICO_OK, 22)}Fatto</button>`;
  return { title: 'Componi', html: `<div class="pk">${html}</div>`, back: '#pacco/' + o.id, tab: 'home', nome: `${o.nome || 'Pacco'} · ${t.nome}`, onScan: scanPk };
}
/* i pulsanti di Componi (dalla 1.44.0): «Scansiona» apre la fotocamera, il prodotto letto entra nel pacco */
const azioniComp = attivo => `<div class="bn-azioni quattro">
  <button class="bn-az scan" type="button" data-act="camera">${svgB(ICO_SCAN_B, 22)}<span>Scansiona</span></button>
  <button class="bn-az" type="button" data-act="pk-c-cerca">${svgB(ICO_CERCA, 22)}<span>Cerca</span></button>
  <button class="bn-az" type="button" data-act="scrivi-codice">${svgB(ICO_TASTI, 22)}<span>Scrivi</span></button>
  <button class="bn-az" type="button" data-act="pk-c-annulla" ${attivo ? '' : 'disabled'}>${svgB(ICO_UNDO, 22)}<span>Annulla</span></button></div>`;
function rigaComp(t, r, bozza) {
  if (r.mix) return rigaMix(t, r, bozza);
  const p = prodotto(r.prodottoId), pr = prezzoRigaPk(r), imp = pr == null ? null : centesimi(pr * r.qta), q = +t.quanti || 1;
  const qt = x => r.sfuso ? (p ? fmtSf(p, x) : fmtKg(x)) : fmtNum(x) + ' pz';
  const sub = [r.sfuso ? 'sfuso · ' + qt(r.qta) : qt(r.qta), q > 1 ? `in tutto ${qt(r3(r.qta * q))}` : '', r.mancanti > 0 ? `${qt(r.mancanti)} non risultavano in negozio` : ''].filter(Boolean).join(' · ');
  const ctl = !bozza ? '' : r.sfuso ? `<span class="pk-cm-ctl"><button class="bn-pill" type="button" data-act="pk-c-peso" data-r="${esc(r.id)}">Cambia</button><button class="pk-x" type="button" data-act="pk-c-togli" data-r="${esc(r.id)}" aria-label="Togli">×</button></span>`
    : `<div class="bn-qta piccolo" role="group" aria-label="Quantità"><button type="button" data-act="pk-c-qta" data-d="-1" data-r="${esc(r.id)}" aria-label="${r.qta > 1 ? 'Togli un pezzo' : 'Togli dal pacco'}">${svgB(ICO_MENO, 20)}</button><b class="bn-qta-n">${fmtNum(r.qta)}</b><button type="button" data-act="pk-c-qta" data-d="1" data-r="${esc(r.id)}" aria-label="Aggiungi un pezzo">${svgB(ICO_PIU, 20)}</button></div>`;
  return `<div class="pk-cm-riga"><span class="bn-tx"><span class="bn-nm">${esc(p ? p.nome : (r.nome || 'Prodotto eliminato'))}</span><span class="bn-sb">${esc(sub)}</span></span><b class="pk-cm-pr">${imp == null ? '–' : fmtEuro(imp)}</b>${ctl}</div>`;
}
const tipoCorrente = () => { const o = pkCorrente(), tid = String(current.arg || '').split('/')[1]; return o && tid ? { o, t: o.tipi.find(x => x.id === tid) } : {}; };
async function cambiaRighe(fn) {
  const { o, t } = tipoCorrente(); if (!o || !t) return;
  if (o.stato !== 'bozza') { toast('Confermato: per cambiarlo tocca «Modifica» nella scheda', { err: true }); return; }
  const righe = fn(t.righe.map(r => ({ ...r })));
  if (!righe) return;
  await salvaPk({ ...o, tipi: o.tipi.map(x => x.id === t.id ? { ...x, righe } : x), aggiornato: Date.now() });
  render();
}
function aggiungiPk(p, kg = null) {
  const sf = isSfuso(p), d = sf ? r3(kg) : 1, ora = Date.now();
  if (!(d > 0)) return;
  return cambiaRighe(righe => {
    const r0 = righe.find(r => r.prodottoId === p.id);
    if (r0) { r0.qta = r3(r0.qta + d); r0.agg = ora; r0.ultimo = d; }
    else righe.push({ id: uid('r'), prodottoId: p.id, nome: p.nome, qta: d, prezzo: prezzoVendita(p), ...(sf ? { sfuso: true } : {}), agg: ora, ultimo: d });
    return righe;
  });
}
const sceltoPk = p => {
  const { o } = tipoCorrente();
  if (o && o.stato !== 'bozza') { toast('Confermato: per cambiarlo tocca «Modifica» nella scheda', { err: true }); return; }
  if (isSfuso(p)) pesoModal(p, { titolo: `${p.nome}: quanto nel pacco?`, onOk: kg => inCoda(() => aggiungiPk(p, kg)) });
  else inCoda(() => aggiungiPk(p));
};
function scanPk(code) { const p = byCode(code); if (p) sceltoPk(p); else collegaCodice(code, sceltoPk); }
A['pk-c-cerca'] = () => pickerModal({ title: 'Cerca il prodotto', intro: 'Il prodotto entra nel pacco.', onPick: sceltoPk });
A['pk-c-annulla'] = () => inCoda(() => cambiaRighe(righe => {
  const u = righe.slice().sort((a, b) => (b.agg || 0) - (a.agg || 0))[0]; if (!u) return null;
  const tolto = u.ultimo && r3(u.qta - u.ultimo) > 0 ? u.ultimo : u.qta;
  toast(`Tolto dal pacco: ${u.sfuso ? fmtKg(tolto) : fmtNum(tolto) + ' ×'} ${u.nome}`);
  return tolto < u.qta ? righe.map(r => r.id === u.id ? { ...r, qta: r3(r.qta - tolto), ultimo: null, agg: (r.agg || 1) - 1 } : r) : righe.filter(r => r.id !== u.id);
}));
A['pk-c-qta'] = el => inCoda(() => cambiaRighe(righe => {
  const r = righe.find(x => x.id === el.dataset.r); if (!r) return null;
  const nq = r3(r.qta + (+el.dataset.d));
  if (nq < 1) { toast('Tolto dal pacco: ' + r.nome); return righe.filter(x => x.id !== r.id); }
  r.qta = nq; r.ultimo = null; return righe;
}));
A['pk-c-togli'] = el => inCoda(() => cambiaRighe(righe => { const r = righe.find(x => x.id === el.dataset.r); if (r) toast('Tolto dal pacco: ' + r.nome); return righe.filter(x => x.id !== el.dataset.r); }));
A['pk-c-peso'] = el => {
  const { t } = tipoCorrente(), r = t && t.righe.find(x => x.id === el.dataset.r), p = r && prodotto(r.prodottoId); if (!p) return;
  pesoModal(p, { titolo: `${p.nome}: quanto nel pacco?`, ok: 'Cambia', iniziale: r.qta, onOk: kg => inCoda(() => cambiaRighe(rr => rr.map(x => x.id === r.id ? { ...x, qta: r3(kg), ultimo: null } : x))) });
};
A['pk-fatto'] = () => { const o = pkCorrente(); vai(o ? '#pacco/' + o.id : '#pacchi'); };
A['pk-nuovo'] = async () => {
  const ora = Date.now(), o = { id: uid('pk'), creato: ora, aggiornato: ora, nome: '', telefono: '', fattura: false, tipi: [tipoVuoto(1)], consegna: 'ritiro', giorno: '', fascia: '', indirizzo: '',
    costoConsegna: null, pagamento: { stato: 'da', acconto: null, come: '', il: null }, note: '', stato: 'bozza' };
  await save('pacchi', o); PK.nuovo = o.id; vai('#pacco/' + o.id);
};
A['pk-filtro'] = el => { const f = el.dataset.f; PK.filtro = PK.filtro === f && f !== 'tutti' ? 'tutti' : f; if (current.arg === 'archivio') vai('#pacchi'); else render(); };
/* le azioni della scheda: prima si salva quello che è stato appena scritto */
const azionePk = fn => () => inCoda(async () => { await salvaPkOra(); const o = pkCorrente(); if (o) await fn(o); });
A['pk-conf-dove'] = el => inCoda(async () => {   // «Nel budget» / «In più»; toccato di nuovo, si toglie la scelta
  await salvaPkOra(); const o = pkCorrente(); if (!o) return;
  const v = el.dataset.v;
  await salvaPk({ ...o, tipi: o.tipi.map(t => t.id === el.dataset.t ? { ...t, confezioneDove: t.confezioneDove === v ? null : v } : t), aggiornato: Date.now() }); render();
});
const tipoDaScegliere = o => o.tipi.find(t => +t.quanti > 0 && confDaScegliere(t));
const avvisoConf = t => toast(`«${t.nome}»: la confezione è nel budget o in più? Sceglilo nella scheda`, { err: true });
A['pk-tipo-nuovo'] = azionePk(async o => { if (o.stato !== 'bozza') return; await salvaPk({ ...o, tipi: [...o.tipi, tipoVuoto(o.tipi.length + 1)], aggiornato: Date.now() }); render(); });
A['pk-tipo-togli'] = el => inCoda(async () => {
  await salvaPkOra(); const o = pkCorrente(); if (!o || o.stato !== 'bozza' || o.tipi.length < 2) return;
  const t = o.tipi.find(x => x.id === el.dataset.t); if (!t) return;
  if (t.righe.length && !(await confirmBox(`Tolgo «${t.nome}» con i suoi ${t.righe.length === 1 ? 'prodotto' : t.righe.length + ' prodotti'} dall'ordine?`, { ok: 'Togli', danger: true }))) return;
  await salvaPk({ ...o, tipi: o.tipi.filter(x => x.id !== t.id), aggiornato: Date.now() }); render();
});
A['pk-consegna'] = el => inCoda(async () => { await salvaPkOra(); const o = pkCorrente(); if (!o || o.consegna === el.dataset.v) return; await salvaPk({ ...o, consegna: el.dataset.v, aggiornato: Date.now() }); render(); });
A['pk-come'] = el => inCoda(async () => { await salvaPkOra(); const o = pkCorrente(); if (!o) return; await salvaPk({ ...o, pagamento: { ...o.pagamento, come: o.pagamento.come === el.dataset.v ? '' : el.dataset.v }, aggiornato: Date.now() }); render(); });
A['pk-pag'] = el => inCoda(async () => {
  await salvaPkOra(); const o = pkCorrente(), st = el.dataset.v; if (!o || o.pagamento.stato === st) return;
  if (st === 'pagato') { const ds = tipoDaScegliere(o); if (ds) { avvisoConf(ds); return; } }
  const n = { ...o, pagamento: { ...o.pagamento, stato: st, il: st === 'pagato' ? todayISO() : null }, aggiornato: Date.now() };
  await salvaPk(n);
  toast(st === 'pagato' ? `Pagato: ${fmtEuro(totalePacco(n))} nel fatturato di oggi` : o.pagamento.stato === 'pagato' ? 'Tolto dal fatturato' : st === 'acconto' ? 'Scrivi quanto ha già pagato' : 'Da pagare');
  render();
});
A['pk-conferma'] = azionePk(async o => {
  if (o.stato !== 'bozza') return;
  if (!o.tipi.some(t => t.righe.length)) { toast('Il pacco è vuoto: tocca «Componi»', { err: true }); return; }
  const ds = tipoDaScegliere(o); if (ds) { avvisoConf(ds); return; }
  let manca = 0;
  const tipi = [];
  for (const t of o.tipi) {
    const righe = [];
    for (const r of t.righe) {
      if (r.mix) {   // dalla 1.49.0: escono gli ingredienti, ognuno con i suoi prelievi
        const ingredienti = []; let mi = 0;
        for (const i of r.ingredienti || []) {
          const qq = r3(i.qta * r.qta * (+t.quanti || 0));
          const x = i.prodottoId && prodotto(i.prodottoId) && qq > 0 ? await preleva(i.prodottoId, qq) : { prelievi: [], mancanti: 0 };
          if (x.mancanti > 0) { manca++; mi++; }
          ingredienti.push({ ...i, prelievi: x.prelievi, mancanti: x.mancanti });
        }
        righe.push({ ...r, ingredienti, mancanti: mi }); continue;
      }
      const q = r3(r.qta * (+t.quanti || 0));
      const x = r.prodottoId && prodotto(r.prodottoId) && q > 0 ? await preleva(r.prodottoId, q) : { prelievi: [], mancanti: 0 };
      if (x.mancanti > 0) manca++;
      righe.push({ ...r, prelievi: x.prelievi, mancanti: x.mancanti });
    }
    tipi.push({ ...t, righe });
  }
  await salvaPk({ ...o, tipi, stato: 'confermato', confermatoIl: Date.now(), aggiornato: Date.now() });
  toast(manca ? `Confermato. ${manca === 1 ? '1 prodotto non risultava' : manca + ' prodotti non risultavano'} in negozio` : 'Confermato: i prodotti sono usciti dal magazzino', { err: !!manca });
  render();
});
A['pk-modifica'] = azionePk(async o => {
  if (o.stato === 'bozza') return;
  for (const pr of prelieviPk(o)) await muovi(pr, 1);
  await salvaPk({ ...o, stato: 'bozza', confermatoIl: null, prontoIl: null, ritiratoIl: null, aggiornato: Date.now(), tipi: o.tipi.map(t => ({ ...t, righe: t.righe.map(({ prelievi, mancanti, ...r }) => r.mix ? { ...r, ingredienti: (r.ingredienti || []).map(({ prelievi: _p, mancanti: _m, ...i }) => i) } : r) })) });
  toast('I prodotti sono tornati in magazzino: ora puoi cambiare i pacchi'); render();
});
A['pk-pronto'] = azionePk(async o => {
  if (o.stato !== 'confermato') return;
  await salvaPk({ ...o, stato: 'pronto', prontoIl: Date.now(), aggiornato: Date.now() });
  toast(`Pronto: resta fra gli aperti finché non è ${o.consegna === 'domicilio' ? 'consegnato' : 'ritirato'}`, { action: { label: 'Avvisa', run: () => A['pk-avvisa']() } }); render();
});
/* dalla 1.48.0: Ritirato (o Consegnato) manda in archivio; se c'è ancora da incassare lo chiede prima */
A['pk-ritirato'] = azionePk(async o => {
  if (o.stato !== 'pronto') return;
  const resta = restaPacco(o), fine = nomeFine(o);
  if (resta > 0 && !await confirmBox(`Restano da incassare ${fmtEuro(resta)}. Lo segno ${fine.toLowerCase()} lo stesso? Resterà fra i «Da pagare» finché non tocchi «Pagato».`, { ok: fine, title: `${o.nome || 'Il cliente'} non ha ancora pagato` })) return;
  await salvaPk({ ...o, stato: 'ritirato', ritiratoIl: Date.now(), aggiornato: Date.now() });
  toast(`${fine}: è nell'archivio`); render();
});
A['pk-riapri'] = azionePk(async o => {
  if (o.stato === 'ritirato') { await salvaPk({ ...o, stato: 'pronto', ritiratoIl: null, aggiornato: Date.now() }); toast('Di nuovo fra i pronti'); render(); return; }
  if (o.stato !== 'pronto') return; await salvaPk({ ...o, stato: 'confermato', prontoIl: null, aggiornato: Date.now() }); toast('Di nuovo fra i confermati'); render();
});
const telAdesso = () => { const i = $('#pkTel'), o = pkCorrente(); return telPk(i ? i.value : o && o.telefono); };
A['pk-chiama'] = () => { const t = telAdesso(); if (!t) { toast('Scrivi il telefono del cliente', { err: true }); return; } location.href = 'tel:+' + t; };
A['pk-avvisa'] = () => {
  const t = telAdesso(), o = pkCorrente(); if (!o) return;
  if (!t) { toast('Scrivi il telefono del cliente', { err: true }); return; }
  window.open(`https://wa.me/${t}?text=${encodeURIComponent(messaggioPk({ ...o, nome: ($('#pkNome') || {}).value ?? o.nome }))}`, '_blank', 'noopener');
};
A['pk-elimina'] = async () => {
  await salvaPkOra(); const o = pkCorrente(); if (!o) return;
  const conf = o.stato !== 'bozza', pag = [...S.vendite.values()].some(v => v.pacco === o.id);
  if (!(await confirmBox(`Elimino l'ordine di ${o.nome || 'senza nome'}?${conf ? ' I prodotti tornano in magazzino.' : ''}${pag ? ' Esce anche dal fatturato.' : ''}`, { ok: 'Elimina', danger: true }))) return;
  await inCoda(async () => {
    if (conf) for (const pr of prelieviPk(o)) await muovi(pr, 1);
    for (const v of [...S.vendite.values()].filter(v => v.pacco === o.id)) await remove('vendite', v.id);
    await remove('pacchi', o.id);
  });
  toast('Ordine eliminato'); vaiSu('#pacchi');
};
async function init() {
  try { db = await openDB(); await loadAll(); applicaRegole(); }
  catch (e) { $('#view').innerHTML = `<div class="notice red">Non riesco ad aprire i dati sul telefono: ${esc(e.message)}</div>`; return; }
  rebuildCodeIndex();
  try { await migraSprechi(); } catch (e) { }
  route(true);
  avviaSync();
  setTimeout(function primoControllo() {
    if (syncAttiva() && !SYNC.ultimo && SYNC.stato !== 'offline' && SYNC.stato !== 'errore' && SYNC.stato !== 'accesso' && (primoControllo.n = (primoControllo.n || 0) + 1) < 30) { setTimeout(primoControllo, 1000); return; }
    // sistemazioni dei dati, una dopo l'altra: categorie del catalogo, maiuscolo, categorie che mancano
    const aggiorna = n => { if (n && ['categorie', 'categoria', 'catalogo', 'cruscotto', 'fornitore', 'frutta', 'etichette'].includes(current.name)) render(); };
    categorieDalCatalogo().then(aggiorna).catch(e => console.error(e))
      .then(() => nomiMaiuscoli()).then(aggiorna).catch(e => console.error(e))
      .then(() => iveMancanti()).then(aggiorna).catch(e => console.error(e))
      .then(() => soloUsciteNostra()).then(aggiorna).catch(e => console.error(e))
      .finally(() => controlloScorte().catch(e => console.error(e)));
  }, 1200);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persisted().then(p => { persistito = p; if (!p) navigator.storage.persist().then(v => { persistito = v; }); });
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    if (navigator.serviceWorker.controller) {
      let ricaricato = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (ricaricato) return;
        if (CS.pid || modal.open) { toast('È pronta una nuova versione dell\'app', { action: { label: 'Aggiorna', run: () => location.reload() } }); return; }
        ricaricato = true; location.reload();
      });
    }
    navigator.serviceWorker.register('sw.js').then(reg => {
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (w) w.addEventListener('statechange', () => { if (w.state === 'activated' && navigator.serviceWorker.controller) toast('È pronta una nuova versione dell\'app', { action: { label: 'Aggiorna', run: () => location.reload() } }); });
      });
    }).catch(() => { });
  }
  setTimeout(() => controllaIscrizione().catch(() => { }), 4000);
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.vai) location.hash = e.data.vai; });
  window.__app = { S, onScan, parseScadenza, save, VERSIONE, giro, SYNC: () => SYNC, setMeta, categorieDalCatalogo, ANN, salvaOra: () => paginaSalva ? paginaSalva() : Promise.resolve(), T: { fogliListini, copieIniziali, htmlEtichetta, nuovoProdottoModal, costoUnita, qtaRiga, arrivatoNellApp, testoOrdine, controlloScorte, CS: () => CS, soloUscite } };
}
init();
})();
