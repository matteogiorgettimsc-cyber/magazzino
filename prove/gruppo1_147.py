"""Arrivi, Scadenze, Sprechi e Ordini dalla 1.47.0: prove nel browser con dati finti (niente Firebase).
Uso: python3 -I prove/gruppo1_147.py <url del sito> <cartella per gli screenshot>"""
import sys, json, asyncio, re
from playwright.async_api import async_playwright
URL, OUT = sys.argv[1], sys.argv[2]

SEED = """async () => {
  const a = window.__app, ora = Date.now(), oggi = new Date();
  const g = n => { const d = new Date(oggi); d.setDate(d.getDate() + n); const z = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };
  const forn = [['fA','Alce Nero','email'],['fB','Probios','whatsapp'],['fC','Mulino Marino','telefono']];
  for (const [id, nome, metodo] of forn) await a.save('fornitori', { id, nome, metodo, telefono: metodo === 'whatsapp' ? '3331234567' : '', email: metodo === 'email' ? 'ordini@esempio.it' : '', creato: ora, aggiornato: ora });
  const P = [
    ['p1','SPAGHETTI INTEGRALI 500 G','fA','Pasta','500 g',2.9,'8001'],['p2','PENNE DI FARRO 500 G','fA','Pasta','500 g',3.4,'8002'],
    ['p3','PASSATA DI POMODORO','fA','Conserve e sughi','700 g',2.6,'8003'],['p4','CECI SECCHI','fB','Legumi','sfuso',null,null,'kg',6.8],
    ['p5','LENTICCHIE ROSSE','fB','Legumi','sfuso',null,null,'kg',5.9],['p6','RISO BASMATI','fB','Riso e cereali','sfuso',null,null,'kg',4.9],
    ['p7','FARINA TIPO 1','fC','Farine, lieviti e preparati','1 kg',2.5,'8007'],['p8','FARINA DI SEGALE','fC','Farine, lieviti e preparati','1 kg',2.8,'8008'],
    ['p10','YOGURT INTERO 500 G','fA','Latte e yogurt','500 g',3.2,'8010'],['p13','MANDORLE PELATE','fB','Frutta secca e semi','sfuso',null,null,'kg',24],
    ['p14','OLIO EXTRAVERGINE 1 L','fA','Olio, aceto e condimenti','1 l',13.9,'8014'],['p15','TOFU AL NATURALE','fA','Freschi','250 g',2.9,'8015'],
  ];
  for (const [id, nome, fornitoreId, categoria, formato, pr, cod, sf, prk] of P) {
    const p = { id, nome, fornitoreId, categoria, formato, codici: cod ? [cod] : [], creato: ora, aggiornato: ora, iva: 10, prezzoAcquisto: pr ? Math.round(pr * 55) / 100 : (prk ? Math.round(prk * 55) / 100 : null) };
    if (sf) { p.sfuso = true; p.unita = sf; p.prezzoManuale = prk; p.pesoSacco = id === 'p4' ? 5 : id === 'p6' ? 10 : null; } else { p.unita = 'pz'; if (pr != null) p.prezzoManuale = pr; }
    if (['p10','p15'].includes(id)) p.tipoScadenza = 'entro';
    await a.save('prodotti', p);
  }
  let i = 0;
  const L = [['p1',12,g(200),'arrivo',g(-20)],['p2',2,g(150),'arrivo',g(-30)],['p3',6,g(20),'arrivo',g(-10)],['p4',4.2,g(90),'arrivo',g(-12)],
    ['p5',1.5,g(-3),'arrivo',g(-60)],['p7',10,g(60),'arrivo',g(-5)],['p8',1,g(45),'arrivo',g(-40)],['p10',4,g(1),'arrivo',g(-6)],['p15',3,g(4),'arrivo',g(-5)],
    ['p13',1.1,g(40),'arrivo',g(-25)],['p14',3,g(300),'arrivo',g(-25)],['p10',6,g(9),'arrivo',g(0)],['p7',12,g(120),'arrivo',g(0)],['p14',2,g(400),'inventario',g(0)],['p3',2,g(-1),'arrivo',g(-40)]];
  for (const [pid, q, s, origine, arrivo] of L) {
    const l = { id: 'l' + (++i), prodottoId: pid, quantita: q, scadenza: s, stato: 'attivo', gestito: false, nota: '', origine, arrivo, creato: ora - (20 - i) * 60000, aggiornato: ora, sprechi: [] };
    if (pid === 'p3' && s === g(20)) { l.gestito = true; l.nota = 'Messo in vista'; }
    await a.save('lotti', l);
  }
  await a.save('ordini', { id: 'o1', fornitoreId: 'fA', stato: 'aperto', righe: [{ prodottoId: 'p2', qta: 6, ricevuto: 0, auto: true }, { prodottoId: 'p15', qta: 4, ricevuto: 0 }], creato: ora, inviato: null, chiuso: null });
  await a.save('ordini', { id: 'o2', fornitoreId: 'fB', stato: 'aperto', righe: [{ prodottoId: 'p4', qta: 2, ricevuto: 0 }, { prodottoId: 'p13', qta: 1, ricevuto: 0, auto: true }], creato: ora, inviato: null, chiuso: null });
  await a.save('ordini', { id: 'o3', fornitoreId: 'fC', stato: 'inviato', righe: [{ prodottoId: 'p7', qta: 12, ricevuto: 12 }, { prodottoId: 'p8', qta: 6, ricevuto: 0 }], creato: ora, inviato: g(-2), chiuso: null });
  await a.save('ordini', { id: 'o4', fornitoreId: 'fA', stato: 'chiuso', righe: [{ prodottoId: 'p1', qta: 12, ricevuto: 12 }, { prodottoId: 'p14', qta: 3, ricevuto: 3 }], creato: ora, inviato: g(-21), chiuso: g(-20) });
  const SP = [['p5',0.8,g(0),'Scaduto'],['p10',2,g(0),'Scaduto'],['p15',1,g(0),'Rovinato'],['p1',1,g(-400),'Consumo interno'],['p8',3,g(-400),'Reso al fornitore']];
  let k = 0;
  for (const [pid, qta, data, motivo] of SP) { const p = a.S.prodotti.get(pid); await a.save('sprechi', { id: 's' + (++k), prodottoId: pid, qta, data, motivo, lottoId: null, scadenza: null, prezzoAcquisto: p.prezzoAcquisto, creato: ora - k * 1000 }); }
}"""

esiti = []
def ok(nome, cond, info=''):
    esiti.append((nome, bool(cond)))
    print(('OK   ' if cond else 'NO   ') + nome + (f'  [{info}]' if info and not cond else ''))

async def pagina(br, larg=390):
    ctx = await br.new_context(viewport={'width': larg, 'height': 844}, device_scale_factor=2, service_workers='block')
    pg = await ctx.new_page()
    errori = []
    pg.on('pageerror', lambda e: errori.append(str(e)))
    await pg.route(lambda u: 'googleapis' in u or 'firebase' in u or 'gstatic' in u, lambda r: r.abort())
    await pg.goto(URL + '#home'); await pg.wait_for_function('window.__app && window.__app.S')
    await pg.evaluate(SEED); await pg.reload(); await pg.wait_for_function('window.__app && window.__app.S && window.__app.S.prodotti.size === 12')
    return ctx, pg, errori

async def vai(pg, h, t=600):
    await pg.evaluate(f"location.hash = '{h}'"); await pg.wait_for_timeout(t)

txt = lambda pg, s: pg.evaluate(f"(() => {{ const e = document.querySelector({json.dumps(s)}); return e ? e.innerText.replace(/\\s+/g, ' ').trim() : null; }})()")
conta = lambda pg, s: pg.evaluate(f"document.querySelectorAll({json.dumps(s)}).length")
largo = lambda pg: pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
async def foto(pg, nome):
    await pg.evaluate("(() => { const t = document.querySelector('#toast'); if (t) t.hidden = true; })()")
    await pg.screenshot(path=f'{OUT}/g147_{nome}.png', full_page=True)

async def main():
    async with async_playwright() as pw:
        br = await pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])

        # ---------- SCADENZE ----------
        ctx, pg, err = await pagina(br)
        await vai(pg, '#scadenze')
        ok('Scadenze: titolo', (await txt(pg, '#viewTitle')) == 'Scadenze')
        chips = await pg.evaluate("[...document.querySelectorAll('#szChips .ct-chip')].map(e => e.innerText.replace(/\\s+/g, ' ').trim())")
        ok('Scadenze: filtri in una riga con i numeri', chips == ['In scadenza 5', 'Urgenti 4', 'Scaduti 2', 'Gestiti 1', 'Tutti 15'], chips)
        ok('Scadenze: 5 confezioni in scadenza', await conta(pg, '.sc-lot') == 5)
        sez = await pg.evaluate("[...document.querySelectorAll('#szList .ct-sez span')].map(e => e.textContent)")
        ok('Scadenze: gruppi per fascia', sez == ['5 confezioni', 'Scaduti', 'Scadono a brevissimo', 'Scadono presto', 'Entro il mese'], sez)
        d0 = await pg.evaluate("(() => { const e = document.querySelector('.sc-dt'); return [e.className, e.innerText.replace(/\\s+/g, ' ')]; })()")
        ok('Scadenze: data colorata a sinistra (scaduto, 3 gg fa)', 'scaduto' in d0[0] and d0[1].endswith('3 gg fa'), d0)
        h = await pg.evaluate("Math.round(document.querySelector('.sc-lot').getBoundingClientRect().height)")
        ok('Scadenze: confezione più bassa (< 125 px, prima 158)', h < 125, h)
        az = await pg.evaluate("[...document.querySelector('.sc-az').querySelectorAll('button')].map(b => b.innerText.trim())")
        ok('Scadenze: Gestito · Esaurito · Buttato in una riga', az == ['Gestito', 'Esaurito', 'Buttato'], az)
        ok('Scadenze: niente esce dai lati', await largo(pg))
        await foto(pg, 'scadenze')
        # Gestito: finestra, scelta, poi spento con un tocco
        await pg.click('.sc-lot:nth-child(1) [data-act=lot-gestito]'); await pg.wait_for_timeout(300)
        ok('Scadenze: Gestito apre «Cosa avete fatto?»', 'Cosa avete fatto?' in (await txt(pg, '#modalBody') or ''))
        await pg.click('#modalBody [data-n="Messo in sconto"]'); await pg.wait_for_timeout(400)
        ok('Scadenze: gestito esce da In scadenza (4)', await conta(pg, '.sc-lot') == 4)
        await pg.click('#szChips [data-f=gestiti]'); await pg.wait_for_timeout(400)
        ok('Scadenze: filtro Gestiti con 2 confezioni', await conta(pg, '.sc-lot') == 2)
        on = await pg.evaluate("[...document.querySelectorAll('.sc-az button.on')].map(b => b.innerText.trim())")
        ok('Scadenze: Gestito acceso (verde) nelle gestite', on == ['Gestito', 'Gestito'], on)
        ok('Scadenze: nota sotto il nome', 'Messo in sconto' in (await txt(pg, '#szList') or ''))
        await pg.click('.sc-lot:nth-child(1) [data-act=lot-gestito].on'); await pg.wait_for_timeout(400)
        ok('Scadenze: Gestito acceso si spegne con un tocco', await conta(pg, '.sc-lot') == 1)
        # ricerca: toglie il filtro acceso; un filtro toglie la ricerca
        await pg.click('#szChips [data-f=inscadenza]'); await pg.wait_for_timeout(300)
        await pg.fill('#szQ', 'yogurt'); await pg.wait_for_timeout(300)
        ok('Scadenze: ricerca «yogurt» trova 2 confezioni', await conta(pg, '.sc-lot') == 2)
        ok('Scadenze: con la ricerca nessun filtro acceso', await conta(pg, '#szChips .ct-chip.on') == 0)
        await pg.click('#szChips [data-f=tutti]'); await pg.wait_for_timeout(300)
        ok('Scadenze: il filtro toglie la ricerca', (await pg.input_value('#szQ')) == '' and await conta(pg, '.sc-lot') == 15)
        # tocco sulla riga: finestra con Esaurito, Buttato, Elimina
        await pg.click('.sc-lot:nth-child(1) .sc-su'); await pg.wait_for_timeout(300)
        mb = await pg.evaluate("[...document.querySelectorAll('#modalBody button')].map(b => b.innerText.trim()).filter(Boolean)")
        ok('Scadenze: la riga apre Modifica con Esaurito, Buttato, Elimina', all(x in mb for x in ['Salva', 'Esaurito', 'Buttato', 'Elimina']), mb)
        await pg.click('#mEsa'); await pg.wait_for_timeout(400)
        ok('Scadenze: Esaurito dalla finestra', await conta(pg, '.sc-lot') == 14)
        await pg.click('.sc-lot:nth-child(1) [data-act=lot-buttato]'); await pg.wait_for_timeout(300)
        ok('Scadenze: Buttato apre «Quanti ne togli?»', 'Quanti ne togli?' in (await txt(pg, '#modalBody') or '') or 'Quanto ne togli?' in (await txt(pg, '#modalBody') or ''))
        ok('Scadenze: nessun errore nella pagina', not err, err)
        await ctx.close()

        # ---------- SPRECHI ----------
        ctx, pg, err = await pagina(br)
        await vai(pg, '#sprechi')
        ok('Sprechi: titolo «Sprechi»', (await txt(pg, '#viewTitle')) == 'Sprechi')
        per = await pg.evaluate("[...document.querySelectorAll('.ct-filtri .ct-chip')].map(e => e.innerText.trim())")
        ok('Sprechi: periodi in una riga', per == ['Mese', 'Scorso', '12 mesi', 'Tutto'], per)
        atteso = await pg.evaluate("(() => { const S = window.__app.S; let t = 0; for (const r of S.sprechi.values()) if (r.data >= new Date().toISOString().slice(0, 8) + '01' && r.motivo !== 'Reso al fornitore') t += r.prezzoAcquisto * r.qta; return t; })()")
        num = (await txt(pg, '.sp-h-num') or '').replace(' ', ' ')
        ok('Sprechi: valore perso del mese', num == f"{atteso:.2f}".replace('.', ',') + ' €', [num, atteso])
        leg = await pg.evaluate("[...document.querySelectorAll('.sp-leg span')].map(e => e.innerText.trim())")
        ok('Sprechi: barra per motivo (Scaduto, Rovinato)', leg == ['Scaduto', 'Rovinato'], leg)
        ok('Sprechi: barra con 2 pezzi', await conta(pg, '.sp-barra i') == 2)
        sub = await txt(pg, '.sp-h-sub')
        ok('Sprechi: quantità buttate', sub and sub.startswith('3 pz · 800 g'), sub)
        az = await pg.evaluate("[...document.querySelectorAll('.sp-az .bn-az')].map(b => b.innerText.trim())")
        ok('Sprechi: Registra · Condividi', az == ['Registra', 'Condividi'], az)
        ok('Sprechi: elenco del mese 3 righe che si toccano', await conta(pg, 'button.bn-riga[data-act=spreco-mod]') == 3)
        ok('Sprechi: niente esce dai lati', await largo(pg))
        await foto(pg, 'sprechi')
        await pg.click('button.bn-riga[data-act=spreco-mod]'); await pg.wait_for_timeout(300)
        mb = await pg.evaluate("[...document.querySelectorAll('#modalBody button')].map(b => b.innerText.trim()).filter(Boolean)")
        ok('Sprechi: la riga apre Modifica con Salva ed Elimina', 'Salva' in mb and 'Elimina' in mb, mb)
        await pg.click('#modalBody [data-act=close-modal]'); await pg.wait_for_timeout(200)
        await pg.click('.ct-filtri [data-f=scorso]'); await pg.wait_for_timeout(300)
        ok('Sprechi: mese scorso vuoto', 'Niente buttato' in (await txt(pg, '.sp-h-sub') or '') and await conta(pg, '.sp-barra') == 0)
        await pg.click('.ct-filtri [data-f=tutto]'); await pg.wait_for_timeout(300)
        leg = await pg.evaluate("[...document.querySelectorAll('.sp-leg span')].map(e => e.innerText.trim())")
        ok('Sprechi: Tutto, il reso al fornitore non è una perdita', leg == ['Scaduto', 'Rovinato', 'Consumo interno'], leg)
        await pg.click('.sp-reg'); await pg.wait_for_timeout(300)
        ok('Sprechi: Registra apre la scelta del prodotto', 'Cosa avete buttato?' in (await txt(pg, '#modalBody') or ''))
        ok('Sprechi: nessun errore nella pagina', not err, err)
        await ctx.close()

        # ---------- ORDINI ----------
        ctx, pg, err = await pagina(br)
        await vai(pg, '#ordini', 900)
        tab = await pg.evaluate("[...document.querySelectorAll('.od-tab button')].map(b => b.innerText.replace(/\\s+/g, ' ').trim())")
        ok('Ordini: tre schede con i numeri', tab == ['Da ordinare 4', 'In arrivo 1', 'Chiusi'], tab)
        ok('Ordini: due fornitori da ordinare', await conta(pg, '.od-forn') == 2)
        tst = await pg.evaluate("[...document.querySelectorAll('.od-testa .od-tt')].map(e => e.innerText.replace(/\\s+/g, ' ').trim())")
        ok('Ordini: intestazione con nome, come si ordina e quanti', tst == ['Alce Nero Email · 2 prodotti', 'Probios WhatsApp · 2 prodotti'], tst)
        ok('Ordini: icona del metodo', await conta(pg, '.od-testa .imp-ico') == 2)
        tot = await pg.evaluate("[...document.querySelectorAll('.od-piede span')].map(e => e.innerText.trim())")
        ok('Ordini: totale sotto ogni ordine', tot == ['10 pz', '3 sacchi'], tot)
        inv = await pg.evaluate("[...document.querySelectorAll('.od-piede button')].map(e => e.innerText.trim())")
        ok('Ordini: pulsante «Invia»', inv == ['Invia', 'Invia'], inv)
        first = await pg.evaluate("Math.round(document.querySelector('.od-riga').getBoundingClientRect().top)")
        ok('Ordini: primo prodotto più in alto (prima 519 px)', first < 400, first)
        ok('Ordini: niente esce dai lati', await largo(pg))
        await foto(pg, 'ordini')
        await pg.click('.od-riga [data-act="riga+"]'); await pg.wait_for_timeout(300)
        q = await pg.evaluate("window.__app.S.ordini.get('o1').righe.find(r => r.prodottoId === 'p2').qta")
        ok('Ordini: + aggiunge 1', q == 7, q)
        await pg.fill('.od-riga input[data-riga="o1|p2"]', '5'); await pg.press('.od-riga input[data-riga="o1|p2"]', 'Tab'); await pg.wait_for_timeout(300)
        q = await pg.evaluate("window.__app.S.ordini.get('o1').righe.find(r => r.prodottoId === 'p2').qta")
        ok('Ordini: quantità scritta a mano', q == 5, q)
        await pg.click('.od-riga [data-act=riga-del][data-p=p15]'); await pg.wait_for_timeout(300)
        ok('Ordini: × toglie il prodotto', await pg.evaluate("!window.__app.S.ordini.get('o1').righe.some(r => r.prodottoId === 'p15')"))
        await pg.fill('#ordQ', 'farina'); await pg.wait_for_timeout(300)
        ok('Ordini: «Aggiungi: cerca» trova 2 farine', await conta(pg, '#ordRis [data-act=ord-agg]') == 2)
        await pg.click('#ordRis [data-act=ord-agg][data-id=p7]'); await pg.wait_for_timeout(400)
        ok('Ordini: aggiunto al prossimo ordine di Mulino Marino', await pg.evaluate("[...window.__app.S.ordini.values()].some(o => o.stato === 'aperto' && o.fornitoreId === 'fC' && o.righe.some(r => r.prodottoId === 'p7' && r.qta === 1))"))
        ok('Ordini: la ricerca si svuota', (await pg.input_value('#ordQ')) == '')
        await pg.evaluate("window.__app.onScan('8001')"); await pg.wait_for_timeout(500)
        ok('Ordini: la scansione aggiunge 1', await pg.evaluate("window.__app.S.ordini.get('o1').righe.some(r => r.prodottoId === 'p1' && r.qta === 1)"))
        await pg.click('.od-forn:nth-of-type(1) [data-act=ord-invia]'); await pg.wait_for_timeout(300)
        mb = await pg.evaluate("[...document.querySelectorAll('#modalBody button')].map(b => b.innerText.trim()).filter(Boolean)")
        ok('Ordini: finestra Invia con pulsanti di una parola', all(x in mb for x in ['Email', 'Copia', 'Condividi', 'Inviato']) and not any(' ' in x for x in mb if x != '×'), mb)
        await pg.click('#modalBody [data-x=fatto]'); await pg.wait_for_timeout(500)
        ok('Ordini: «Inviato» lo manda in In arrivo', await pg.evaluate("window.__app.S.ordini.get('o1').stato") == 'inviato')
        await pg.click('.od-tab [data-t=arrivo]'); await pg.wait_for_timeout(700)
        ok('Ordini: scheda In arrivo (indirizzo #ordini/arrivo)', (await pg.evaluate('location.hash')) == '#ordini/arrivo' and await conta(pg, '.od-forn') == 2)
        ok('Ordini: In arrivo, righe che si toccano', await conta(pg, '.od-forn button.bn-riga[data-act=ord-riga-mod]') == 4)
        pie = await pg.evaluate("[...document.querySelectorAll('.od-forn')[0].querySelectorAll('.od-piede button')].map(b => b.innerText.trim())")
        ok('Ordini: Riapri · Chiudi', pie == ['Riapri', 'Chiudi'], pie)
        await foto(pg, 'ordini_arrivo')
        await pg.click('.od-forn button.bn-riga[data-act=ord-riga-mod]'); await pg.wait_for_timeout(300)
        mb = await pg.evaluate("[...document.querySelectorAll('#modalBody button')].map(b => b.innerText.trim()).filter(Boolean)")
        ok('Ordini: riga In arrivo apre Modifica con Togli', 'Salva' in mb and 'Togli' in mb, mb)
        await pg.click('#modalBody [data-act=close-modal]'); await pg.wait_for_timeout(200)
        await pg.click('.od-tab [data-t=chiusi]'); await pg.wait_for_timeout(700)
        ok('Ordini: scheda Chiusi con 1 ordine', await conta(pg, '[data-act=ord-chiuso]') == 1)
        await pg.click('[data-act=ord-chiuso]'); await pg.wait_for_timeout(300)
        mb = await pg.evaluate("[...document.querySelectorAll('#modalBody button')].map(b => b.innerText.trim()).filter(Boolean)")
        ok('Ordini: ordine chiuso con Riapri ed Elimina', 'Riapri' in mb and 'Elimina' in mb, mb)
        await pg.click('#ocRiapri'); await pg.wait_for_timeout(400)
        ok('Ordini: Riapri lo rimette In arrivo', await pg.evaluate("window.__app.S.ordini.get('o4').stato") == 'inviato')
        await pg.evaluate("history.back()"); await pg.wait_for_timeout(600)
        ok('Ordini: le schede non allungano il «indietro»', not (await pg.evaluate('location.hash')).startswith('#ordini'), await pg.evaluate('location.hash'))
        ok('Ordini: nessun errore nella pagina', not err, err)
        await ctx.close()

        # ---------- ARRIVI ----------
        ctx, pg, err = await pagina(br)
        await vai(pg, '#carico')
        ok('Arrivi: titolo «Arrivi»', (await txt(pg, '#viewTitle')) == 'Arrivi')
        seg = await pg.evaluate("[...document.querySelectorAll('#view .segmented button')].map(b => b.innerText.trim())")
        ok('Arrivi: schede Arrivo · Inventario', seg == ['Arrivo', 'Inventario'], seg)
        az = await pg.evaluate("[...document.querySelectorAll('.ar-scan .bn-az')].map(b => b.innerText.trim())")
        ok('Arrivi: Scansiona · Cerca · Scrivi', az == ['Scansiona', 'Cerca', 'Scrivi'], az)
        ok('Arrivi: In arrivo anche qui', 'Mulino Marino' in (await txt(pg, '.od-forn') or ''))
        prog = await pg.evaluate("[...document.querySelectorAll('.od-forn .od-prog')].map(e => e.innerText.trim())")
        ok('Arrivi: prima i prodotti che mancano', prog == ['0 / 6', '12 / 12 ✓'], prog)
        oggi = await pg.evaluate("[...document.querySelectorAll('.ct-sez')].map(e => [...e.children].map(c => c.textContent.trim()).join(' ')).find(t => t.startsWith('Arrivati oggi'))")
        ok('Arrivi: Arrivati oggi con il totale', oggi == 'Arrivati oggi 2 · 18 pz', oggi)
        ok('Arrivi: righe di oggi senza pulsanti', await conta(pg, '.bn-lista button.bn-riga[data-act=lot-modifica]') == 2 and await conta(pg, '[data-act=lotto-annulla]') == 0)
        ok('Arrivi: niente esce dai lati', await largo(pg))
        await foto(pg, 'arrivi')
        await pg.click('.od-forn [data-act=ar-apri][data-id=p8]'); await pg.wait_for_timeout(400)
        ok('Arrivi: dal tocco in In arrivo si apre il prodotto', 'FARINA DI SEGALE' in (await txt(pg, '.ar-prod .bn-ca-nome') or ''))
        lab = await txt(pg, '.ar-prod .bn-ca-lab')
        ok('Arrivi: etichetta «in ordine 6 · arrivati 0»', lab and 'in ordine 6 · arrivati 0' in lab, lab)
        ok('Arrivi: interruttore Senza scadenza', await conta(pg, '.ar-sw .imp-switch input[data-act=senza]') == 1)
        ok('Arrivi: niente esce dai lati (prodotto aperto)', await largo(pg))
        for k in '280527': await pg.click(f'.keypad [data-k="{k}"]'); await pg.wait_for_timeout(60)
        prev = await txt(pg, '.date-preview')
        ok('Arrivi: tastierino e anteprima della data', prev and '2027' in prev, prev)
        await pg.click('.kp-field[data-f=qta]'); await pg.click('.keypad [data-k="6"]'); await pg.wait_for_timeout(100)
        await foto(pg, 'arrivo_prodotto')
        await pg.click('[data-act=carico-salva]'); await pg.wait_for_timeout(500)
        s = await pg.evaluate("(() => { const ls = [...window.__app.S.lotti.values()].filter(l => l.prodottoId === 'p8' && l.scadenza === '2027-05-28'); const o = window.__app.S.ordini.get('o3'); return [ls.length, ls[0] && ls[0].quantita, o.righe.find(r => r.prodottoId === 'p8').ricevuto]; })()")
        ok('Arrivi: salvato e segnato nell\'ordine', s == [1, 6, 6], s)
        prog = await pg.evaluate("[...document.querySelectorAll('.od-forn .od-prog')].map(e => e.innerText.trim())")
        ok('Arrivi: In arrivo aggiornato (2 su 2)', sorted(prog) == ['12 / 12 ✓', '6 / 6 ✓'] and 'arrivati 2 su 2' in (await txt(pg, '.od-testa') or ''), prog)
        # Senza scadenza con l'interruttore
        await pg.evaluate("window.__app.onScan('8001')"); await pg.wait_for_timeout(400)
        await pg.click('.ar-sw .imp-switch'); await pg.wait_for_timeout(300)
        ok('Arrivi: l\'interruttore spegne la scadenza', await pg.evaluate("document.querySelector('.kp-field[data-f=scad]').disabled") and await pg.evaluate("document.querySelector('.ar-sw input').checked"))
        await pg.click('[data-act=carico-annulla]'); await pg.wait_for_timeout(300)
        # riga di oggi: finestra con Togli (senza conferma) ed Esaurito, Buttato
        n0 = await conta(pg, '.bn-lista button.bn-riga[data-act=lot-modifica]')
        await pg.click('.bn-lista button.bn-riga[data-act=lot-modifica]'); await pg.wait_for_timeout(300)
        mb = await pg.evaluate("[...document.querySelectorAll('#modalBody button')].map(b => b.innerText.trim()).filter(Boolean)")
        ok('Arrivi: la riga di oggi apre Modifica con Togli, Esaurito, Buttato', all(x in mb for x in ['Salva', 'Togli', 'Esaurito', 'Buttato']), mb)
        await pg.click('#mDel'); await pg.wait_for_timeout(500)
        ok('Arrivi: Togli toglie subito la riga', await conta(pg, '.bn-lista button.bn-riga[data-act=lot-modifica]') == n0 - 1)
        await vai(pg, '#carico/inventario')
        ok('Arrivi: Inventario senza In arrivo, con Contati oggi', (await txt(pg, '#viewTitle')) == 'Inventario' and await conta(pg, '.od-forn') == 0 and 'Contati oggi' in (await pg.evaluate("document.querySelector('#view').textContent")))
        ok('Arrivi: nessun errore nella pagina', not err, err)
        await ctx.close()

        # ---------- telefono stretto (360 px) ----------
        ctx, pg, err = await pagina(br, 360)
        for h in ['#carico', '#scadenze', '#sprechi', '#ordini']:
            await vai(pg, h, 700)
            ok(f'360 px: {h} non esce dai lati', await largo(pg))
        await ctx.close()
        await br.close()
    n = sum(1 for _, v in esiti if v)
    print(f'\n{n} su {len(esiti)} controlli superati')
asyncio.run(main())
