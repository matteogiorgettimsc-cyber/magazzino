"""Prove dei Pacchi regalo 1.44.0 (confezione, budget a casella, pulsante Scansiona) nel browser con dati finti.
Uso: python3 -I pacchi_144.py <url del sito locale> <cartella per gli screenshot>"""
import sys, json, asyncio
from playwright.async_api import async_playwright

URL, SHOT = sys.argv[1], sys.argv[2]
ok, ko = [], []
def check(nome, cond, info=''):
    (ok if cond else ko).append(nome)
    print(('OK  ' if cond else 'NO  ') + nome + ('' if cond else '  → ' + str(info)))

# fotocamera finta: BarcodeDetector legge sempre il codice in window.__codiceFinto, getUserMedia dà un canvas
FINTA = """
window.__codiceFinto = '333333';
window.BarcodeDetector = class { static async getSupportedFormats(){ return ['ean_13','code_128']; } constructor(){} async detect(){ return window.__codiceFinto ? [{ rawValue: window.__codiceFinto }] : []; } };
navigator.mediaDevices.getUserMedia = async () => { const c = document.createElement('canvas'); c.width = 64; c.height = 48; c.getContext('2d').fillRect(0,0,10,10); return c.captureStream(5); };
"""

async def main():
    async with async_playwright() as pw:
        br = await pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await br.new_context(viewport={'width': 360, 'height': 780}, device_scale_factor=2, service_workers='block')
        await ctx.add_init_script(FINTA)
        pg = await ctx.new_page()
        errori = []
        pg.on('pageerror', lambda e: errori.append(str(e)))
        pg.on('console', lambda m: errori.append(m.text) if m.type == 'error' else None)
        await pg.route(lambda u: 'googleapis' in u or 'firebase' in u or 'gstatic' in u, lambda r: r.abort())
        await pg.goto(URL + '#home'); await pg.wait_for_function('window.__app && window.__app.S')
        ver = await pg.evaluate('window.__app.VERSIONE'); check('versione 1.44.0 o dopo', tuple(map(int, ver.split('.'))) >= (1, 44, 0), ver)
        # prodotti finti
        await pg.evaluate("""async () => { const a = window.__app, ora = Date.now();
          for (const [id, nome, cod, pr] of [['pA','PANETTONE','111111',5],['pB','MIELE','222222',3.5],['pC','TORRONE','333333',4]])
            await a.save('prodotti', { id, nome, codici: [cod], prezzoManuale: pr, unita: 'pz', creato: ora, aggiornato: ora }); }""")
        # un ordine «vecchio» (1.43): budget 15 dai pulsanti, senza campi della confezione
        await pg.evaluate("""async () => { const ora = Date.now();
          await window.__app.save('pacchi', { id: 'pkVecchio', creato: ora, aggiornato: ora, nome: 'Vecchio', telefono: '', fattura: false,
            tipi: [{ id: 'tV', nome: 'Pacco', quanti: 2, budget: 15, righe: [{ id: 'r1', prodottoId: 'pB', nome: 'MIELE', qta: 2, prezzo: 3.5, agg: ora }] }],
            consegna: 'ritiro', giorno: '', fascia: '', indirizzo: '', costoConsegna: null, pagamento: { stato: 'da', acconto: null, come: '', il: null }, note: '', stato: 'bozza' }); }""")
        await pg.reload(); await pg.wait_for_function('window.__app && window.__app.S && window.__app.S.prodotti.size === 3')

        async def salva(): await pg.evaluate('window.__app.salvaOra()'); await pg.wait_for_timeout(150)
        async def ordine(id): return await pg.evaluate(f"JSON.parse(JSON.stringify(window.__app.S.pacchi.get('{id}')))")
        async def fatt(id): return await pg.evaluate(f"[...window.__app.S.vendite.values()].filter(v => v.pacco === '{id}').map(v => ({{nome: v.nome, qta: v.qta, prezzo: v.prezzo}}))")
        tot = lambda rr: round(sum(r['qta'] * r['prezzo'] for r in rr), 2)
        async def testo(sel): return (await pg.locator(sel).first.inner_text()).replace('\xa0', ' ').replace('\u202f', ' ').strip()
        async def nascosto(sel): return await pg.locator(sel).first.evaluate('e => e.hidden')
        async def toast(): return (await pg.locator('#toast').inner_text()).strip() if not await nascosto('#toast') else ''

        # --- ordine vecchio: si apre, budget nella casella, conti uguali a prima
        await pg.goto(URL + '#pacco/pkVecchio'); await pg.wait_for_selector('.pk-tipo')
        check('vecchio: niente pulsanti 15/20/30/50', await pg.locator('.pk-budget, [data-act="pk-budget"]').count() == 0)
        check('vecchio: budget 15 nella casella', await pg.locator('[data-k="budget"]').input_value() == '15', await pg.locator('[data-k="budget"]').input_value())
        check('vecchio: confezione vuota', await pg.locator('[data-k="confezione"]').input_value() == '')
        check('vecchio: totale 30,00 €', '30,00' in await testo('[data-tot="ordine"]'), await testo('[data-tot="ordine"]'))
        check('vecchio: Nel budget/In più visibili (c\'è il budget)', not await nascosto('[data-conf="tV"]'))
        check('vecchio: nessun avviso confezione', await nascosto('[data-confmsg="tV"]'))

        # --- ordine nuovo
        await pg.goto(URL + '#pacchi'); await pg.click('[data-act="pk-nuovo"]'); await pg.wait_for_selector('#pkNome')
        idn = await pg.evaluate("location.hash.split('/')[1]")
        await pg.fill('#pkNome', 'Rossi'); await salva()
        o = await ordine(idn); t = o['tipi'][0]; tid = t['id']
        check('nuovo: campi confezione vuoti, nessuna scelta', t.get('confezione') is None and t.get('confezioneDove') is None, t)
        check('nuovo: senza budget «Nel budget/In più» nascosti', await nascosto(f'[data-conf="{tid}"]'))
        check('nuovo: senza budget barra nascosta', await nascosto(f'[data-bar="{tid}"]'))
        await pg.fill('[data-k="budget"]', '20'); await salva()
        check('budget 20 salvato', (await ordine(idn))['tipi'][0]['budget'] == 20)
        check('budget scritto: compaiono Nel budget/In più senza ridisegnare', not await nascosto(f'[data-conf="{tid}"]'))
        check('budget scritto: compare la barra', not await nascosto(f'[data-bar="{tid}"]'))
        await pg.fill('[data-k="confezione"]', '2'); await salva()
        check('confezione 2 salvata', (await ordine(idn))['tipi'][0]['confezione'] == 2)
        check('confezione senza scelta: avviso rosso', not await nascosto(f'[data-confmsg="{tid}"]') and 'nel budget o in più' in await testo(f'[data-confmsg="{tid}"]'), await testo(f'[data-confmsg="{tid}"]'))
        check('confezione senza scelta: riquadro segnato', await pg.locator(f'[data-conf="{tid}"].scegli').count() == 1)
        await pg.screenshot(path=SHOT + '/1_scheda_da_scegliere.png', full_page=True)

        # --- Componi: pulsanti, lettore, fotocamera finta
        await pg.click(f'a[href="#pacco/{idn}/{tid}"]'); await pg.wait_for_selector('.pk-comp')
        nomi = await pg.locator('.bn-azioni .bn-az span').all_inner_texts()
        check('Componi: Scansiona · Cerca · Scrivi · Annulla', nomi == ['Scansiona', 'Cerca', 'Scrivi', 'Annulla'], nomi)
        check('Componi: Scansiona apre la fotocamera', await pg.locator('.bn-az.scan[data-act="camera"]').count() == 1)
        await pg.evaluate("window.__app.onScan('111111')"); await pg.wait_for_timeout(300)
        await pg.evaluate("window.__app.onScan('111111')"); await pg.wait_for_timeout(300)
        await pg.evaluate("window.__app.onScan('222222')"); await pg.wait_for_timeout(300)
        await pg.click('.bn-az.scan'); await pg.wait_for_timeout(1500)
        righe = (await ordine(idn))['tipi'][0]['righe']
        q = {r['prodottoId']: r['qta'] for r in righe}
        check('Componi: lettore + fotocamera → PANETTONE 2, MIELE 1, TORRONE 1', q == {'pA': 2, 'pB': 1, 'pC': 1}, q)
        check('Componi: fotocamera chiusa dopo la lettura', await pg.evaluate("!document.querySelector('#camVideo')"))
        sub = await testo('.pk-cm-sub')
        check('Componi: avviso confezione da scegliere', 'scegli nella scheda' in sub, sub)
        check('Componi: 17,50 € di 20 €', '17,50' in await testo('.pk-cm-num'), await testo('.pk-cm-num'))
        await pg.screenshot(path=SHOT + '/2_componi.png', full_page=True)

        # --- scheda: Conferma e Pagato bloccati finché non si sceglie
        await pg.goto(URL + f'#pacco/{idn}'); await pg.wait_for_selector('.pk-tipo')
        await pg.click('[data-act="pk-conferma"]'); await pg.wait_for_timeout(400)
        check('Conferma bloccata senza scelta', (await ordine(idn))['stato'] == 'bozza' and 'nel budget o in più' in await toast(), await toast())
        await pg.click('[data-act="pk-pag"][data-v="pagato"]'); await pg.wait_for_timeout(400)
        check('Pagato bloccato senza scelta', (await ordine(idn))['pagamento']['stato'] == 'da' and not await fatt(idn))

        # --- Nel budget
        await pg.click(f'[data-act="pk-conf-dove"][data-t="{tid}"][data-v="budget"]'); await pg.wait_for_timeout(400)
        check('Nel budget salvato', (await ordine(idn))['tipi'][0]['confezioneDove'] == 'budget')
        m = await testo(f'[data-confmsg="{tid}"]')
        check('Nel budget: «paga 20,00 €, per i prodotti restano 18,00 €»', '20,00' in m and '18,00' in m, m)
        info = await testo(f'[data-tot="t-{tid}"]')
        check('Nel budget: info «3 prodotti + confezione · 19,50 € di 20 €»', info == '3 prodotti + confezione · 19,50 € di 20 €', info)
        check('Nel budget: totale ordine 20,00 €', '20,00' in await testo('[data-tot="ordine"]'))
        await pg.screenshot(path=SHOT + '/3_scheda_nel_budget.png', full_page=True)
        await pg.fill('.pk-tipo [data-k="quanti"]', '3'); await salva()
        check('×3: totale 60,00 €', '60,00' in await testo('[data-tot="ordine"]'), await testo('[data-tot="ordine"]'))
        await pg.click('[data-act="pk-pag"][data-v="pagato"]'); await pg.wait_for_timeout(500)
        f = await fatt(idn)
        check('Pagato nel budget: fatturato 60,00', tot(f) == 60, f)
        check('Pagato nel budget: riga confezione 3 × 2,00', any(r['nome'].startswith('Confezione pacchi regalo') and r['qta'] == 3 and r['prezzo'] == 2 for r in f), f)
        check('Pagato nel budget: differenza 1,50', any('differenza' in r['nome'] and abs(r['prezzo'] - 1.5) < .001 for r in f), f)

        # --- In più
        await pg.click(f'[data-act="pk-conf-dove"][data-t="{tid}"][data-v="piu"]'); await pg.wait_for_timeout(500)
        f = await fatt(idn)
        check('In più: totale 66,00 €', '66,00' in await testo('[data-tot="ordine"]'), await testo('[data-tot="ordine"]'))
        check('In più: fatturato 66,00 (confezione 6 + differenza 7,50)', tot(f) == 66 and any('differenza' in r['nome'] and abs(r['prezzo'] - 7.5) < .001 for r in f), f)
        info = await testo(f'[data-tot="t-{tid}"]')
        check('In più: info «3 prodotti · 17,50 € di 20 € · confezione +2,00 €»', info == '3 prodotti · 17,50 € di 20 € · confezione +2,00 €', info)
        # toccato di nuovo: torna da scegliere
        await pg.click(f'[data-act="pk-conf-dove"][data-t="{tid}"][data-v="piu"]'); await pg.wait_for_timeout(500)
        f = await fatt(idn)
        check('Tolta la scelta: torna da scegliere', (await ordine(idn))['tipi'][0]['confezioneDove'] is None and await pg.locator(f'[data-conf="{tid}"].scegli').count() == 1)
        check('Tolta la scelta: fatturato 60,00 senza riga confezione', tot(f) == 60 and not any(r['nome'].startswith('Confezione') for r in f), f)
        # senza budget: la confezione si aggiunge
        await pg.fill('[data-k="budget"]', ''); await salva(); await pg.wait_for_timeout(300)
        f = await fatt(idn); m = await testo(f'[data-confmsg="{tid}"]')
        check('Senza budget: Nel budget/In più nascosti, barra nascosta', await nascosto(f'[data-conf="{tid}"]') and await nascosto(f'[data-bar="{tid}"]'))
        check('Senza budget: «si aggiunge: 19,50 € a pacco»', 'si aggiunge' in m and '19,50' in m, m)
        check('Senza budget: totale 58,50 e fatturato 58,50', '58,50' in await testo('[data-tot="ordine"]') and tot(f) == 58.5, (await testo('[data-tot="ordine"]'), f))
        # importi sbagliati
        await pg.fill('[data-k="confezione"]', 'abc'); await salva()
        check('Confezione «abc»: errore e niente salvato', 'Confezione' in await testo('.salva-stato') and (await ordine(idn))['tipi'][0]['confezione'] == 2, await testo('.salva-stato'))
        await pg.fill('[data-k="confezione"]', '1,5'); await salva()
        check('Confezione «1,5» → 1,50', (await ordine(idn))['tipi'][0]['confezione'] == 1.5)
        await pg.fill('[data-k="budget"]', '0'); await salva()
        check('Budget «0» → nessun budget', (await ordine(idn))['tipi'][0]['budget'] is None)

        # --- Conferma con la scelta fatta: i prodotti escono
        await pg.fill('[data-k="budget"]', '25'); await salva()
        await pg.click(f'[data-act="pk-conf-dove"][data-t="{tid}"][data-v="budget"]'); await pg.wait_for_timeout(400)
        await pg.click('[data-act="pk-conferma"]'); await pg.wait_for_timeout(600)
        o = await ordine(idn)
        check('Conferma con la scelta: confermato', o['stato'] == 'confermato', o['stato'])
        f = await fatt(idn)
        check('Fatturato dopo i cambi: 3 × 25 = 75,00', tot(f) == 75, f)
        await pg.screenshot(path=SHOT + '/4_scheda_confermata.png', full_page=True)

        # --- altre pagine senza errori
        for h in ['#pacchi', '#home', '#banco', '#impostazioni', '#cruscotto']:
            await pg.goto(URL + h); await pg.wait_for_timeout(500)
        check('nessun errore JavaScript', not errori, errori)
        print(f'\n{len(ok)} su {len(ok) + len(ko)}')
        await br.close()
        sys.exit(1 if ko else 0)

asyncio.run(main())
