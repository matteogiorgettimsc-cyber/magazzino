/* La Spesa Sfusa per te – calcolo dei punti.
   Un solo file, uguale per l'app dei clienti e per il Magazzino.
   Regole approvate da Matteo il 17 e il 19/11/2026 (riepilogo «Le regole dei punti»); benvenuto 10 punti dal 1/12/2026.
   Dal 1/12/2026 (app 1.2.0, Magazzino 1.38.0) le regole si cambiano dal Magazzino («Regole dei punti», con PIN):
   ogni cambio è una versione con la sua ora d'inizio (`dal`, millisecondi) e vale da subito, senza avviso;
   ogni spesa, iscrizione o premio usa le regole in vigore quando è successo, il mese (buono, missioni) quelle di adesso.
   Dal 4/12/2026 (app 1.5.0, Magazzino 1.46.0) i punti partono da un giorno (regole/punti → avvio.dal, di partenza il
   1° gennaio 2027): prima le spese danno 0 punti e non contano per le missioni, benvenuto e «Porta un'amica» arrivano quel
   giorno. Le tessere di prova (scheda con prova: true, le sceglie il negozio) prendono i punti da subito.
   Gli importi sono in centesimi, così i conti non hanno errori di virgola. */
(function (radice, fabbrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabbrica();
  else radice.Punti = fabbrica();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* le regole di partenza: valgono finché nel Magazzino non se ne salvano altre */
  const BASE = {
    ppe: { tutti: 1, bottega: 2, salvali: 3, ultimi: 4 },  // punti per euro
    giorniSalvali: 30,         // «Salvali tu»: scade tra 30 e 11 giorni
    giorniUltimi: 10,          // ultimi giorni: scade tra 10 giorni e oggi
    sogliaBuono: 200,          // punti nel mese per un buono
    valoreBuonoCent: 500,      // 5 €
    spesaMinimaBuonoCent: 4000, // il buono si usa su una spesa di almeno 40 €
    puntiTolti: 5,             // nella spesa con il buono si tolgono 5 punti
    iscrizione: 10,
    amicaChiInvita: 30,
    amicaInvitata: 20,
    giornoAvviso: 25,
    missioni: [
      { id: 'settimana', punti: 20, serve: 4 },
      { id: 'pane', punti: 20, serve: 3 },
      { id: 'dolce', punti: 10, serve: 1 }
    ]
  };

  /* i numeri ammessi per ogni regola (il Magazzino li usa anche per il modulo) */
  const LIMITI = {
    'ppe.tutti': [0, 20], 'ppe.bottega': [0, 20], 'ppe.salvali': [0, 20], 'ppe.ultimi': [0, 20],
    giorniSalvali: [1, 120], giorniUltimi: [0, 60], sogliaBuono: [10, 10000], valoreBuonoCent: [50, 10000],
    spesaMinimaBuonoCent: [0, 100000], puntiTolti: [0, 1000], iscrizione: [0, 1000], amicaChiInvita: [0, 1000],
    amicaInvitata: [0, 1000], giornoAvviso: [1, 28], 'missioni.punti': [0, 1000], 'missioni.serve.settimana': [1, 5],
    'missioni.serve.pane': [1, 7], 'missioni.serve.dolce': [1, 1]
  };
  const intero = (x, [min, max], dif) => { const n = Math.round(Number(x)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dif; };
  const TESTI = {
    settimana: n => ({ titolo: 'Il prodotto della settimana', testo: `Prendi il prodotto della settimana in ${n === 1 ? '1 settimana' : n + ' settimane'} del mese` }),
    pane: n => ({ titolo: 'Il pane della settimana', testo: n === 1 ? 'Prendi il pane una volta nella settimana' : `Prendi il pane in ${n} giorni della stessa settimana` }),
    dolce: () => ({ titolo: 'Assaggia la novità', testo: 'Prendi il dolce del mese' })
  };
  /* una serie di regole completa e nei limiti: quello che manca o è sbagliato prende il valore di partenza */
  function completa(v) {
    v = v || {};
    const p = v.ppe || {};
    const r = {
      ppe: {}, missioni: []
    };
    for (const k of ['tutti', 'bottega', 'salvali', 'ultimi']) r.ppe[k] = intero(p[k], LIMITI['ppe.' + k], BASE.ppe[k]);
    for (const k of ['giorniSalvali', 'giorniUltimi', 'sogliaBuono', 'valoreBuonoCent', 'spesaMinimaBuonoCent', 'puntiTolti', 'iscrizione', 'amicaChiInvita', 'amicaInvitata', 'giornoAvviso']) r[k] = intero(v[k], LIMITI[k], BASE[k]);
    if (r.giorniUltimi >= r.giorniSalvali) r.giorniUltimi = Math.max(0, r.giorniSalvali - 1);
    for (const b of BASE.missioni) {
      const m = (Array.isArray(v.missioni) ? v.missioni : []).find(x => x && x.id === b.id) || {};
      const serve = intero(m.serve, LIMITI['missioni.serve.' + b.id], b.serve);
      r.missioni.push({ id: b.id, punti: intero(m.punti, LIMITI['missioni.punti'], b.punti), serve, ...TESTI[b.id](serve) });
    }
    return Object.freeze(r);
  }
  const BASE_C = completa(BASE);

  /* le versioni salvate dal Magazzino in regole/punti, dalla più vecchia */
  let VERSIONI = [];
  function impostaRegole(versioni) {
    VERSIONI = (Array.isArray(versioni) ? versioni : [])
      .filter(x => x && Number.isFinite(Number(x.dal)) && x.valori)
      .map(x => ({ dal: Number(x.dal), valori: completa(x.valori) }))
      .sort((a, b) => a.dal - b.dal);
  }
  /* ---------- la partenza dei punti ----------
     avvio = { dal: 'AAAA-MM-GG' } da regole/punti; dal '' = nessuna attesa; senza avvio vale il giorno di partenza scritto qui */
  const PARTENZA_BASE = '2027-01-01';
  let PARTENZA = PARTENZA_BASE;
  function impostaAvvio(avvio) {
    if (avvio && typeof avvio.dal === 'string') PARTENZA = /^\d{4}-\d{2}-\d{2}$/.test(avvio.dal) ? avvio.dal : '';
    else PARTENZA = PARTENZA_BASE;
  }
  /* la tessera prende punti quel giorno? (le tessere di prova sempre) */
  const attiva = (giornoX, prova) => !!prova || !PARTENZA || String(giornoX).slice(0, 10) >= PARTENZA;
  /* benvenuto e «Porta un'amica» di prima della partenza arrivano il giorno di partenza */
  const spostaAllaPartenza = (giornoX, prova) => { const g = String(giornoX).slice(0, 10); return attiva(g, prova) ? g : PARTENZA; };

  /* le regole in vigore in un momento (millisecondi) */
  function regoleAl(t) {
    let r = BASE_C;
    for (const v of VERSIONI) { if (v.dal <= t) r = v.valori; else break; }
    return r;
  }

  /* ---------- date: sempre stringhe AAAA-MM-GG, senza ore ---------- */
  const giorno = d => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));
  const aUTC = s => { const [a, m, g] = giorno(s).split('-').map(Number); return Date.UTC(a, m - 1, g); };
  const giorniTra = (da, a) => Math.round((aUTC(a) - aUTC(da)) / 86400000);
  const mese = s => giorno(s).slice(0, 7);
  /* settimana da lunedì a domenica: la chiave è il lunedì */
  const lunedi = s => {
    const t = aUTC(s); const gs = new Date(t).getUTCDay(); // 0 = domenica
    return new Date(t - ((gs + 6) % 7) * 86400000).toISOString().slice(0, 10);
  };
  const fineMese = s => { const [a, m] = mese(s).split('-').map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };
  const fineMeseDopo = s => { const [a, m] = mese(s).split('-').map(Number); return new Date(Date.UTC(a, m + 1, 0)).toISOString().slice(0, 10); };
  /* il momento di un fatto: per una data sola, l'inizio di quel giorno; per una spesa, quando è cominciata (quando, dal Magazzino 1.38.0) */
  const momentoGiorno = s => aUTC(s);
  const momentoSpesa = s => {
    if (Number.isFinite(Number(s.quando)) && s.quando !== null && s.quando !== '') return Number(s.quando);
    const c = s.chiusa ? Date.parse(s.chiusa) : NaN;
    return Number.isFinite(c) && giorno(new Date(c).toISOString()) === giorno(s.data) ? c : aUTC(s.data);
  };
  /* le regole del mese: quelle di adesso per il mese in corso, quelle dell'ultimo giorno per un mese passato */
  const regoleMese = oggi => regoleAl(Math.min(Date.now(), aUTC(fineMese(oggi)) + 86400000 - 1));

  /* ---------- una riga: quale regola e quanti punti per euro ----------
     riga = { nome, importoCent, bottega?, scadenza? (AAAA-MM-GG della confezione venduta) }
     Ogni prodotto conta una volta sola: se valgono due regole, vale la più alta (a pari punti, la scadenza). */
  function categoria(riga, dataSpesa, R) {
    R = R || regoleAl(momentoGiorno(dataSpesa));
    let best = { tipo: 'tutti', ppe: R.ppe.tutti };
    const prova = (tipo, ppe) => { if (ppe >= best.ppe) best = { tipo, ppe }; };
    if (riga.bottega) prova('bottega', R.ppe.bottega);
    if (riga.scadenza) {
      const mancano = giorniTra(dataSpesa, riga.scadenza);
      if (mancano >= 0 && mancano <= R.giorniUltimi) prova('ultimi', R.ppe.ultimi);
      else if (mancano > R.giorniUltimi && mancano <= R.giorniSalvali) prova('salvali', R.ppe.salvali);
    }
    return best;
  }
  const puntiPerEuro = (riga, dataSpesa, R) => categoria(riga, dataSpesa, R).ppe;

  /* ---------- una spesa: per ogni riga prezzo × punti per euro, somma, un solo arrotondamento per difetto ---------- */
  function puntiSpesa(spesa, prova) {
    const R = regoleAl(momentoSpesa(spesa)), att = attiva(spesa.data, prova);   // prima della partenza: 0 punti (tessere di prova escluse)
    let centPunti = 0; // punti × 100
    const righe = spesa.righe.map(r => {
      const c = att ? categoria(r, spesa.data, R) : { tipo: 'attesa', ppe: 0 };
      centPunti += r.importoCent * c.ppe;
      return { ...r, puntiPerEuro: c.ppe, regola: c.tipo, valoreCent: r.importoCent * c.ppe };
    });
    const lordi = Math.floor(centPunti / 100);
    const tolti = att && spesa.buonoUsato ? R.puntiTolti : 0;
    return { righe, totaleCent: spesa.righe.reduce((s, r) => s + r.importoCent, 0), lordi, tolti, punti: Math.max(0, lordi - tolti), attesa: !att };
  }

  /* ---------- missioni del mese ----------
     spese del mese con le righe; settimanali = { 'AAAA-MM-GG (lunedì)': nome del prodotto della settimana } */
  function statoMissioni(speseDelMese, settimanali, R) {
    R = R || regoleAl(Date.now());
    const settimaneProdotto = new Set();
    const giorniPanePerSettimana = new Map();
    let dolce = false;
    for (const s of speseDelMese) {
      const lun = lunedi(s.data);
      for (const r of s.righe) {
        if (r.prodottoSettimana || (settimanali && settimanali[lun] && settimanali[lun] === r.nome)) settimaneProdotto.add(lun);
        if (r.pane) {
          if (!giorniPanePerSettimana.has(lun)) giorniPanePerSettimana.set(lun, new Set());
          giorniPanePerSettimana.get(lun).add(giorno(s.data));
        }
        if (r.dolceDelMese) dolce = true;
      }
    }
    const panePiuAlto = Math.max(0, ...[...giorniPanePerSettimana.values()].map(x => x.size));
    const fatto = { settimana: settimaneProdotto.size, pane: panePiuAlto, dolce: dolce ? 1 : 0 };
    return R.missioni.map(m => {
      const n = Math.min(fatto[m.id], m.serve);
      return { ...m, fatto: n, completa: n >= m.serve };
    });
  }

  /* quando una missione si completa, la data è quella della spesa che la chiude: serve per lo storico */
  function dataCompletamento(speseDelMese, settimanali, idMissione, R) {
    const ordinate = [...speseDelMese].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
    for (let i = 0; i < ordinate.length; i++) {
      const st = statoMissioni(ordinate.slice(0, i + 1), settimanali, R).find(m => m.id === idMissione);
      if (st.completa) return ordinate[i].data;
    }
    return null;
  }

  /* ---------- il mese di un cliente ----------
     cliente = { iscrittoIl, spese: [{ id, data, righe, buonoUsato?, quando? }], amiche: [{ data, ruolo: 'invita'|'invitata' }], prova? }
     oggi = AAAA-MM-GG. Il 1° del mese i punti e le missioni ripartono da zero. Prima della partenza: vedi impostaAvvio. */
  function mese_(cliente, oggi, settimanali) {
    const m = mese(oggi), Rm = regoleMese(oggi), prova = !!cliente.prova;
    const movimenti = [];
    if (cliente.iscrittoIl) {
      const di = spostaAllaPartenza(cliente.iscrittoIl, prova);
      if (mese(di) === m && di <= oggi) movimenti.push({ data: di, tipo: 'iscrizione', titolo: 'Iscrizione', punti: regoleAl(momentoGiorno(di)).iscrizione });
    }
    for (const a of cliente.amiche || []) {
      const da = spostaAllaPartenza(a.data, prova);
      if (mese(da) !== m || da > oggi) continue;
      const Ra = regoleAl(momentoGiorno(da));
      movimenti.push(a.ruolo === 'invita'
        ? { data: da, tipo: 'amica', titolo: 'Hai portato un’amica', punti: Ra.amicaChiInvita }
        : { data: da, tipo: 'amica', titolo: 'Benvenuta: codice di un’amica', punti: Ra.amicaInvitata });
    }
    const speseMese = (cliente.spese || []).filter(s => mese(s.data) === m && giorno(s.data) <= oggi);
    for (const s of speseMese) {
      const c = puntiSpesa(s, prova);
      movimenti.push({ data: giorno(s.data), tipo: 'spesa', titolo: s.buonoUsato ? 'Spesa con il buono' : 'Spesa', punti: c.punti, totaleCent: c.totaleCent, dettaglio: c, attesa: c.attesa });
    }
    const speseMissioni = speseMese.filter(s => attiva(s.data, prova));   // prima della partenza le spese non contano per le missioni
    const missioni = statoMissioni(speseMissioni, settimanali, Rm);
    for (const mi of missioni) {
      if (!mi.completa) continue;
      const d = dataCompletamento(speseMissioni, settimanali, mi.id, Rm);
      movimenti.push({ data: d, tipo: 'missione', titolo: 'Missione: ' + mi.titolo, punti: mi.punti });
    }
    movimenti.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
    const totale = movimenti.reduce((s, x) => s + x.punti, 0);
    const buoni = Math.floor(totale / Rm.sogliaBuono);
    const nelBarattolo = totale - buoni * Rm.sogliaBuono;
    const mancano = Rm.sogliaBuono - nelBarattolo;
    const giornoDelMese = Number(oggi.slice(8, 10));
    return {
      mese: m, oggi, movimenti, missioni, totale, buoniGuadagnati: buoni, nelBarattolo, mancano, soglia: Rm.sogliaBuono,
      fineMese: fineMese(oggi),
      avviso: giornoDelMese >= Rm.giornoAvviso && attiva(oggi, prova) ? { mancano, fineMese: fineMese(oggi) } : null,
      partenza: attiva(oggi, prova) ? null : PARTENZA   // i punti non sono ancora partiti per questa tessera
    };
  }

  /* ---------- buoni di un cliente: quelli guadagnati nei mesi, valgono fino alla fine del mese dopo ---------- */
  function buoni(cliente, oggi, settimanaliPerMese) {
    const mesi = new Set(), prova = !!cliente.prova;
    if (cliente.iscrittoIl) mesi.add(mese(spostaAllaPartenza(cliente.iscrittoIl, prova)));
    for (const s of cliente.spese || []) mesi.add(mese(s.data));
    for (const a of cliente.amiche || []) mesi.add(mese(spostaAllaPartenza(a.data, prova)));
    const elenco = [];
    for (const m of [...mesi].sort()) {
      if (m > mese(oggi)) continue;
      const ultimo = m === mese(oggi) ? oggi : fineMese(m + '-01');
      const r = mese_(cliente, ultimo, settimanaliPerMese), soglia = r.soglia;
      // il buono nasce il giorno della spesa che fa superare 200, 400…
      let somma = 0, n = 0;
      for (const mv of r.movimenti) {
        somma += mv.punti;
        while (somma >= (n + 1) * soglia) { n++; elenco.push({ id: m + '-' + n, guadagnatoIl: mv.data, scade: fineMeseDopo(m + '-01'), valoreCent: regoleMese(ultimo).valoreBuonoCent }); }
      }
    }
    const usati = (cliente.spese || []).filter(s => s.buonoUsato && giorno(s.data) <= oggi).map(s => ({ data: giorno(s.data), id: s.buonoUsato }));
    return elenco.map(b => {
      const uso = usati.find(u => u.id === b.id);
      const stato = uso ? 'usato' : (oggi > b.scade ? 'scaduto' : 'da usare');
      return { ...b, stato, usatoIl: uso ? uso.data : null };
    });
  }

  /* il buono si può usare solo su una spesa di almeno 40 € (regola di adesso), uno per spesa (si controlla in cassa) */
  const buonoUsabile = totaleCent => totaleCent >= regoleAl(Date.now()).spesaMinimaBuonoCent;

  return {
    get REGOLE() { return regoleAl(Date.now()); },   // le regole di adesso
    BASE: BASE_C, LIMITI, completaRegole: completa, impostaRegole, regoleAl, versioni: () => VERSIONI.slice(),
    impostaAvvio, partenza: () => PARTENZA, PARTENZA_BASE, attiva,
    categoria, puntiPerEuro, puntiSpesa, statoMissioni, mese: mese_, buoni, buonoUsabile,
    util: { giorniTra, lunedi, fineMese, fineMeseDopo, mese, momentoSpesa }
  };
});
