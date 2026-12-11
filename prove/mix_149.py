"""Il Mix nei pacchi regalo (1.49.0): ingredienti pesati, prezzo calcolato o scritto a mano, Conferma, Modifica, Pagato, Elimina.
Prove nel browser con dati finti (niente Firebase). Uso: python3 -I prove/mix_149.py <url del sito> <cartella per gli screenshot>"""
import sys, asyncio
from playwright.async_api import async_playwright
URL, OUT = sys.argv[1], sys.argv[2]

SEED = """async () => { const a = window.__app, ora = Date.now();
  const g = n => { const d = new Date(); d.setDate(d.getDate() + n); const z = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };
  for (const [id, nome, cod, pr] of [['m1','MANDORLE PELATE','7001',24],['m2','NOCI SGUSCIATE','7002',22],['m3','UVETTA SULTANINA','7003',9]])
    await a.save('prodotti', { id, nome, codici: [cod], prezzoManuale: pr, prezzoAcquisto: Math.round(pr * 55) / 100, sfuso: true, unita: 'kg', categoria: 'Frutta secca e semi', creato: ora, aggiornato: ora });
  await a.save('prodotti', { id: 'm4', nome: 'MIELE MILLEFIORI 250 G', codici: ['7004'], prezzoManuale: 5.2, unita: 'pz', creato: ora, aggiornato: ora });
  let i = 0;
  for (const pid of ['m1', 'm2', 'm3']) await a.save('lotti', { id: 'L' + (++i), prodottoId: pid, quantita: 2, scadenza: g(120), stato: 'attivo', gestito: false, nota: '', origine: 'arrivo', arrivo: g(-5), creato: ora, aggiornato: ora, sprechi: [] });
  await a.save('lotti', { id: 'L9', prodottoId: 'm4', quantita: 20, scadenza: g(300), stato: 'attivo', gestito: false, nota: '', origine: 'arrivo', arrivo: g(-5), creato: ora, aggiornato: ora, sprechi: [] });
  await a.save('pacchi', { id: 'k1', creato: ora, aggiornato: ora, nome: 'Studio Verdi', telefono: '3331112222', fattura: false, consegna: 'ritiro', giorno: g(2), fascia: '10:00', indirizzo: '', costoConsegna: null,
    pagamento: { stato: 'da', acconto: null, come: '', il: null }, note: '', stato: 'bozza', tipi: [{ id: 't1', nome: 'Pacco', quanti: 8, budget: 35, confezione: null, confezioneDove: null, righe: [] }] });
}"""

esiti = []
def ok(nome, cond, info=''):
    esiti.append(bool(cond)); print(('OK   ' if cond else 'NO   ') + nome + (f'  [{info}]' if not cond and info != '' else ''))

async def main():
    async with async_playwright() as pw:
        br = await pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, service_workers='block'); pg = await ctx.new_page()
        err = []; pg.on('pageerror', lambda e: err.append(str(e)))
        await pg.route(lambda u: 'googleapis' in u or 'firebase' in u or 'gstatic' in u, lambda r: r.abort())
        await pg.goto(URL + '#home'); await pg.wait_for_function('window.__app && window.__app.S')
        await pg.evaluate(SEED); await pg.reload(); await pg.wait_for_function('window.__app && window.__app.S && window.__app.S.pacchi.size === 1')
        J = lambda js: pg.evaluate(js)
        mix = lambda: J("(() => { const t = window.__app.S.pacchi.get('k1').tipi[0]; return t.righe.find(r => r.mix) || null; })()")
        stock = lambda pid: J(f"[...window.__app.S.lotti.values()].filter(l => l.prodottoId === '{pid}' && l.stato === 'attivo').reduce((s, l) => s + l.quantita, 0)")
        async def vai(h): await J(f"location.hash = '{h}'"); await pg.wait_for_timeout(600)
        async def pesa(code, g):
            await J(f"window.__app.onScan('{code}')"); await pg.wait_for_timeout(300)
            await pg.click(f'#modalBody [data-g="{g}"]'); await pg.click('#pgOk'); await pg.wait_for_timeout(400)

        ok('versione 1.49.0', await J('window.__app.VERSIONE') == '1.49.0')
        await vai('#pacco/k1/t1')
        ok('Componi: pulsante Mix', (await pg.inner_text('.mx-apri')).strip() == 'Mix')
        await pg.click('.mx-apri'); await pg.wait_for_timeout(700)
        r = await mix()
        ok('Mix: riga nuova nel pacco e pagina del Mix', r is not None and (await J('location.hash')).startswith('#pacco/k1/t1/mix/') and (await pg.inner_text('#viewTitle')) == 'Mix', await J('location.hash'))
        ok('Mix: nome di base', r and r['nome'] == 'MIX FRUTTA SECCA')
        await J("window.__app.onScan('7001')"); await pg.wait_for_timeout(300)
        tit = await pg.inner_text('#modalBody')
        ok('peso: «quanto nel mix?» con 50/100/150/200 g', 'quanto nel mix?' in tit and await pg.locator('#modalBody [data-g]').count() == 4 and await pg.locator('#modalBody [data-g="50"]').count() == 1, tit[:80])
        await pg.click('#modalBody [data-g="100"]'); await pg.click('#pgOk'); await pg.wait_for_timeout(400)
        await pesa('7002', 100); await pesa('7003', 100)
        r = await mix()
        ok('3 ingredienti da 100 g', r and [round(x['qta'], 3) for x in r['ingredienti']] == [0.1, 0.1, 0.1], r and r['ingredienti'])
        await pg.fill('#mxBar', '1,50'); await pg.press('#mxBar', 'Tab'); await pg.wait_for_timeout(500)
        r = await mix()
        ok('prezzo calcolato: 2,40 + 2,20 + 0,90 + 1,50 = 7,00', r and abs(r['prezzo'] - 7.0) < 0.001 and (await pg.inner_text('.mx-num b')).replace('\xa0', ' ') == '7,00 €', r and r['prezzo'])
        ok('peso del mix: 300 g', (await pg.inner_text('.mx-num span')).strip() == '300 g')
        ok('il barattolo si ricorda', await J("window.__app.S.meta.settings.barattoloMix") == 1.5)
        await pg.click('[data-act=mx-annulla]'); await pg.wait_for_timeout(400)
        r = await mix()
        ok('Annulla toglie l\'ultimo ingrediente (6,10 €)', r and len(r['ingredienti']) == 2 and abs(r['prezzo'] - 6.1) < 0.001, r and r['prezzo'])
        await pesa('7003', 100)
        await pg.fill('#mxNome', 'mix natale'); await pg.press('#mxNome', 'Tab'); await pg.wait_for_timeout(400)
        ok('nome cambiato (maiuscolo)', (await mix())['nome'] == 'MIX NATALE')
        # prezzo a mano, poi Calcola, poi di nuovo a mano
        await pg.click('.mx-num'); await pg.wait_for_timeout(300)
        await pg.fill('#mxPr', '8,50'); await pg.click('#mxOk'); await pg.wait_for_timeout(400)
        r = await mix()
        ok('prezzo scritto a mano: 8,50', r['manuale'] and abs(r['prezzo'] - 8.5) < 0.001)
        ok('si vede il calcolato', 'calcolato 7,00' in (await pg.inner_text('.mx-sub')).replace('\xa0', ' '))
        await pg.click('[data-act=mx-calcola]'); await pg.wait_for_timeout(400)
        r = await mix()
        ok('Calcola torna a 7,00', not r['manuale'] and abs(r['prezzo'] - 7.0) < 0.001)
        await pg.click('.mx-num'); await pg.fill('#mxPr', '8,50'); await pg.click('#mxOk'); await pg.wait_for_timeout(400)
        await pg.screenshot(path=f'{OUT}/mix149_mix.png', full_page=True)
        ok('pagina del Mix: niente esce dai lati', await J("document.documentElement.scrollWidth <= window.innerWidth"))
        await pg.click('[data-act=mx-fatto]'); await pg.wait_for_timeout(600)
        ok('Fatto torna a Componi', (await J('location.hash')) == '#pacco/k1/t1')
        riga = (await pg.inner_text('.mx-riga')).replace('\xa0', ' ')
        ok('Componi: una riga sola con gli ingredienti sotto', 'MIX NATALE' in riga and '300 g: mandorle pelate 100 g · noci sgusciate 100 g · uvetta sultanina 100 g · barattolo' in riga and 'in tutto 8 barattoli' in riga and '8,50 €' in riga, riga)
        ok('Componi: il Mix conta nel budget', (await pg.inner_text('.pk-cm-num b')).replace('\xa0', ' ').startswith('8,50'))
        await pg.screenshot(path=f'{OUT}/mix149_componi.png', full_page=True)
        await pg.click('.mx-riga a.bn-pill'); await pg.wait_for_timeout(500)
        ok('Cambia riapre il Mix', (await J('location.hash')).startswith('#pacco/k1/t1/mix/'))
        # Conferma: escono gli ingredienti ×8; Modifica li rimette
        await vai('#pacco/k1')
        await pg.click('[data-act=pk-conferma]'); await pg.wait_for_timeout(700)
        s = [round(await stock(x), 3) for x in ('m1', 'm2', 'm3')]
        ok('Conferma: escono 800 g di ogni ingrediente', s == [1.2, 1.2, 1.2], s)
        await pg.click('[data-act=pk-modifica]'); await pg.wait_for_timeout(700)
        s = [round(await stock(x), 3) for x in ('m1', 'm2', 'm3')]
        ok('Modifica: tornano in magazzino', s == [2, 2, 2], s)
        ok('Modifica: niente prelievi rimasti negli ingredienti', await J("!window.__app.S.pacchi.get('k1').tipi[0].righe.find(r => r.mix).ingredienti.some(i => i.prelievi)"))
        await pg.click('[data-act=pk-conferma]'); await pg.wait_for_timeout(700)
        await pg.click('[data-act=pk-pag][data-v=pagato]'); await pg.wait_for_timeout(700)
        v = await J("[...window.__app.S.vendite.values()].filter(v => v.pacco === 'k1').map(v => [v.nome, Math.round(v.qta * 1000) / 1000, v.prezzo])")
        tot = round(sum(x[1] * x[2] for x in v), 2); tmix = round(sum(x[1] * x[2] for x in v if 'budget' not in x[0]), 2)
        ok('Pagato: ingredienti, barattolo e differenza nel fatturato', len(v) == 6 and any(x[0] == 'Barattolo «MIX NATALE»' and x[1] == 8 and x[2] == 1.5 for x in v) and any('differenza di prezzo' in x[0] and abs(x[2] - 1.5) < 0.001 for x in v), v)
        ok('Pagato: il Mix vale 8 × 8,50 = 68,00', abs(tmix - 68.0) < 0.005, tmix)
        ok('Pagato: col budget il pacco resta 8 × 35,00 = 280,00', abs(tot - 280.0) < 0.005, tot)
        # Elimina: tutto torna in magazzino ed esce dal fatturato
        await pg.click('[data-act=pk-elimina]'); await pg.wait_for_timeout(300); await pg.click('#modalBody [data-x=ok]'); await pg.wait_for_timeout(700)
        s = [round(await stock(x), 3) for x in ('m1', 'm2', 'm3')]
        ok('Elimina: ingredienti tornati e fatturato tolto', s == [2, 2, 2] and await J("![...window.__app.S.vendite.values()].some(v => v.pacco === 'k1')"), s)
        # Mix vuoto: Fatto lo toglie
        await J("window.__app.save('pacchi', { id: 'k2', creato: Date.now(), aggiornato: Date.now(), nome: 'Prova', telefono: '', fattura: false, consegna: 'ritiro', giorno: '', fascia: '', indirizzo: '', costoConsegna: null, pagamento: { stato: 'da', acconto: null, come: '', il: null }, note: '', stato: 'bozza', tipi: [{ id: 't9', nome: 'Pacco', quanti: 1, budget: null, confezione: null, confezioneDove: null, righe: [] }] })")
        await vai('#pacco/k2/t9'); await pg.click('.mx-apri'); await pg.wait_for_timeout(600)
        ok('Mix nuovo: barattolo già scritto (1,50)', (await pg.input_value('#mxBar')) == '1,50')
        await pg.click('[data-act=mx-fatto]'); await pg.wait_for_timeout(600)
        ok('Mix vuoto: Fatto lo toglie dal pacco', await J("window.__app.S.pacchi.get('k2').tipi[0].righe.length") == 0)
        await ctx.close()
        # 360 px
        ctx = await br.new_context(viewport={'width': 360, 'height': 780}, device_scale_factor=2, service_workers='block'); pg = await ctx.new_page()
        J = lambda js: pg.evaluate(js)
        await pg.route(lambda u: 'googleapis' in u or 'firebase' in u or 'gstatic' in u, lambda r: r.abort())
        await pg.goto(URL + '#home'); await pg.wait_for_function('window.__app && window.__app.S')
        await J(SEED); await pg.reload(); await pg.wait_for_function('window.__app && window.__app.S && window.__app.S.pacchi.size === 1')
        await J("location.hash = '#pacco/k1/t1'"); await pg.wait_for_timeout(600); await pg.click('.mx-apri'); await pg.wait_for_timeout(600)
        for code in ('7001', '7002', '7004'):
            await J(f"window.__app.onScan('{code}')"); await pg.wait_for_timeout(300)
            if await pg.locator('#modalBody [data-g="100"]').count(): await pg.click('#modalBody [data-g="100"]'); await pg.click('#pgOk'); await pg.wait_for_timeout(300)
        ok('360 px: un prodotto a pezzi entra con + e −', await pg.locator('[data-act=mx-qta]').count() == 2)
        ok('360 px: pagina del Mix non esce dai lati', await J("document.documentElement.scrollWidth <= window.innerWidth"))
        await pg.click('[data-act=mx-fatto]'); await pg.wait_for_timeout(500)
        ok('360 px: Componi non esce dai lati', await J("document.documentElement.scrollWidth <= window.innerWidth"))
        ok('nessun errore', not err, err)
        await br.close()
    print(f'\n{sum(esiti)} su {len(esiti)} controlli superati')
asyncio.run(main())
