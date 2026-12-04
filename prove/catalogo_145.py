"""Prove del Catalogo 1.45.0 nel browser con dati finti. Uso: python3 -I catalogo_145.py <url> <cartella screenshot>"""
import sys, ast, asyncio, pathlib
from playwright.async_api import async_playwright
URL, OUT = sys.argv[1], sys.argv[2]
# gli stessi dati finti dell'inventario
src = (pathlib.Path(__file__).resolve().parent / 'catalogo_oggi.py').read_text()
SEED = next(n.value.value for n in ast.parse(src).body if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'SEED')
ok, ko = [], []
def check(nome, cond, info=''):
    (ok if cond else ko).append(nome)
    print(('OK  ' if cond else 'NO  ') + nome + ('' if cond else '  → ' + str(info)))

async def main():
    async with async_playwright() as pw:
        br = await pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, service_workers='block')
        pg = await ctx.new_page()
        errori = []
        pg.on('pageerror', lambda e: errori.append(str(e)))
        pg.on('console', lambda m: errori.append(m.text) if m.type == 'error' and 'ERR_FAILED' not in m.text else None)
        await pg.route(lambda u: 'googleapis' in u or 'firebase' in u or 'gstatic' in u, lambda r: r.abort())
        await pg.goto(URL + '#home'); await pg.wait_for_function('window.__app && window.__app.S')
        check('versione 1.45.0 o dopo', tuple(map(int, (await pg.evaluate('window.__app.VERSIONE')).split('.'))) >= (1, 45, 0))
        await pg.evaluate(SEED)
        # una confezione di PENNE che scade domani (il PANE è «solo uscite»: niente scorte)
        await pg.evaluate("async () => { const d = new Date(); d.setDate(d.getDate() + 1); await window.__app.save('lotti', { id: 'l99', prodottoId: 'p2', quantita: 2, scadenza: d.toISOString().slice(0, 10), stato: 'attivo', creato: Date.now(), aggiornato: Date.now() }); }")
        await pg.reload(); await pg.wait_for_function('window.__app && window.__app.S && window.__app.S.prodotti.size === 16')
        V = lambda: pg.locator('#view')
        async def testo(sel='#view'): return (await pg.locator(sel).first.inner_text()).replace('\xa0', ' ').replace(' ', ' ')
        async def nomi(): return [t.strip().upper() for t in await pg.locator('#view .ct-riga .ct-nm').all_inner_texts()]
        async def tab_catalogo():   # come sul telefono: barra in basso, Home e poi Catalogo
            await pg.click('.tabbar a[data-tab="home"]'); await pg.wait_for_timeout(400)
            await pg.click('.tabbar a[data-tab="catalogo"]'); await pg.wait_for_timeout(500)

        # --- apertura
        await tab_catalogo()
        t = await testo()
        check('apertura: tre schede Prodotti · Fornitori · Frutta', await pg.locator('#view .segmented a').all_inner_texts() == ['Prodotti', 'Fornitori', 'Frutta'])
        check('apertura: niente Etichette, Listini in Excel, riquadro Frutta', 'Etichette' not in t and 'Excel' not in t and 'Reparto Frutta' not in t, t[:300])
        fix = [x.replace('\n', ' ') for x in await pg.locator('.ct-fix-v').all_inner_texts()]
        check('Da sistemare: 2 categoria, 1 senza prezzo, 1 IVA', fix == ['2 categoria da controllare', '1 senza prezzo', '1 IVA diversa dal fornitore'], fix)
        cats = [x.split('\n')[0] for x in await pg.locator('.ct-cat').all_inner_texts()]
        check('riquadri: Tutti + 8 categorie + Senza categoria, niente Frutta e verdura', cats[0] == 'Tutti i prodotti' and len(cats) == 10 and cats[-1] == 'Senza categoria' and 'Frutta e verdura' not in cats, cats)
        y = await pg.evaluate("document.querySelector('.ct-cat.tutti').getBoundingClientRect().top")
        check('apertura: le categorie si vedono nella prima schermata', y < 700, y)
        await pg.screenshot(path=OUT + '/145_apertura.png')

        # --- una categoria
        await pg.click('.ct-cat[data-c="Legumi"]'); await pg.wait_for_timeout(300)
        check('Legumi: CECI e LENTICCHIE', await nomi() == ['CECI SECCHI', 'LENTICCHIE ROSSE'], await nomi())
        check('Legumi: chip attivo e «2 prodotti · A–Z»', await pg.locator('.ct-chip.on', has_text='Legumi').count() == 1 and '2 PRODOTTI · A–Z' in (await testo('.ct-sez')).upper())
        await pg.click('.ct-chip.on[data-k="cat"]'); await pg.wait_for_timeout(300)
        check('× sulla categoria: di nuovo l\'apertura', await pg.locator('.ct-cat.tutti').count() == 1)

        # --- tutti i prodotti: righe
        await pg.click('.ct-cat.tutti'); await pg.wait_for_timeout(300)
        n = await nomi()
        check('Tutti: 16 righe dalla A alla Z', len(n) == 16 and n == sorted(n, key=lambda x: x.replace('È','E')), n)
        def riga(nome): return pg.locator('.ct-riga', has=pg.locator('.ct-nm', has_text=nome)).first
        async def rt(nome): return (await riga(nome).inner_text()).replace('\xa0', ' ')
        check('PENNE (domani): «scade domani» rossa, 10 pz in negozio', await riga('PENNE').locator('.ct-b.dom', has_text='scade domani').count() == 1 and '10 pz in negozio' in await rt('PENNE'), await rt('PENNE'))
        check('PASSATA (20 giorni): arancione', await riga('PASSATA').locator('.ct-b.vic').count() == 1, await rt('PASSATA'))
        check('BISCOTTI e PANE (solo uscite): niente scorte né scadenza', await riga('PANE DI SEMOLA').locator('.ct-b').count() == 0, await rt('PANE DI SEMOLA'))
        check('SPAGHETTI (200 giorni): scadenza grigia', await riga('SPAGHETTI').locator('.ct-b.sc').count() == 1)
        check('OLIO: «IVA 22%»', await riga('OLIO').locator('.ct-b.red', has_text='IVA 22%').count() == 1)
        check('FARINA DI SEGALE: senza prezzo e «–»', await riga('FARINA DI SEGALE').locator('.ct-b.warn', has_text='senza prezzo').count() == 1 and (await riga('FARINA DI SEGALE').locator('.ct-pr').inner_text()).strip() == '–')
        check('MIELE e TÈ: categoria da controllare', await riga('MIELE').locator('.ct-b.warn', has_text='categoria').count() == 1 and await riga('TÈ VERDE').locator('.ct-b.warn', has_text='categoria').count() == 1)
        check('CECI: 6,80 € al kg, 4,2 kg in negozio, sfuso', '6,80 €' in await rt('CECI') and 'al kg' in await rt('CECI') and '4,2 kg in negozio' in await rt('CECI') and 'Probios · sfuso' in await rt('CECI'), await rt('CECI'))
        tt = await testo()
        check('elenco: niente «a mano» né segno «codice»', 'a mano' not in tt and await pg.locator('.ct-b', has_text='codice').count() == 0)
        await pg.screenshot(path=OUT + '/145_tutti.png')

        # --- ricerca: il cursore resta nella ricerca
        await pg.click('.ct-chip[data-act="cat-apertura"]'); await pg.wait_for_timeout(300)
        await pg.click('#catQ'); await pg.keyboard.type('far', delay=60); await pg.wait_for_timeout(300)
        check('cerca «far»: 3 prodotti', sorted(await nomi()) == ['FARINA DI SEGALE', 'FARINA TIPO 1', 'PENNE DI FARRO 500 G'], await nomi())
        check('cerca: il cursore resta nella ricerca', await pg.evaluate("document.activeElement && document.activeElement.id === 'catQ'"))
        for _ in range(3): await pg.keyboard.press('Backspace')
        await pg.wait_for_timeout(300)
        check('ricerca vuota: di nuovo l\'apertura', await pg.locator('.ct-cat.tutti').count() == 1)

        # --- Da sistemare
        await pg.click('.ct-fix-v[data-p="prezzo"]'); await pg.wait_for_timeout(300)
        check('Senza prezzo: FARINA DI SEGALE', await nomi() == ['FARINA DI SEGALE'] and await pg.locator('.ct-chip.on', has_text='Senza prezzo').count() == 1, await nomi())
        await pg.click('.ct-chip.on[data-k="problema"]'); await pg.wait_for_timeout(300)
        await pg.click('.ct-fix-v[data-p="iva"]'); await pg.wait_for_timeout(300)
        check('IVA diversa: OLIO', await nomi() == ['OLIO EXTRAVERGINE 1 L'], await nomi())
        await pg.click('.ct-chip[data-act="cat-apertura"]'); await pg.wait_for_timeout(300)
        await pg.click('.ct-fix-v[href="#controllacategorie"]'); await pg.wait_for_timeout(500)
        check('categoria da controllare: apre la pagina dei controlli', await pg.evaluate("location.hash") == '#controllacategorie')
        await pg.go_back(); await pg.wait_for_timeout(500)

        # --- filtri
        await pg.select_option('#catF', 'fB'); await pg.wait_for_timeout(300)
        check('Fornitore Probios: 5 prodotti', len(await nomi()) == 5 and await pg.locator('.ct-sel.on').count() == 1, await nomi())
        await pg.click('.ct-chip[data-k="sfuso"]'); await pg.wait_for_timeout(300)
        check('Probios + Sfuso: 4', len(await nomi()) == 4, await nomi())
        await pg.click('.ct-chip[data-k="senzaCodice"]'); await pg.wait_for_timeout(300)
        check('Probios + Sfuso + Senza codice: 4', len(await nomi()) == 4)
        check('fornitore scelto resta scritto nel pulsante', await pg.eval_on_selector('#catF', 'e => e.options[e.selectedIndex].text') == 'Probios')
        await pg.click('.ct-chip[data-act="cat-apertura"]'); await pg.wait_for_timeout(300)
        check('«Categorie» toglie tutti i filtri', await pg.locator('.ct-cat.tutti').count() == 1 and await pg.eval_on_selector('#catF', 'e => e.value') == '')

        # --- scelta per eliminare
        await pg.click('.ct-cat.tutti'); await pg.wait_for_timeout(300)
        await pg.click('[data-act="cat-sel"]'); await pg.wait_for_timeout(300)
        check('Seleziona: righe con la casella', await pg.locator('.ct-riga.sel input[type=checkbox]').count() == 16)
        check('Seleziona: pulsanti Tutti · Nessuno · Categoria', [x.strip() for x in await pg.locator('.ct-sez .ct-pill').all_inner_texts()] == ['Tutti', 'Nessuno', 'Categoria'])
        await pg.click('[data-act="cat-sel-tutti"]'); await pg.wait_for_timeout(300)
        check('Tutti: «Elimina 16 prodotti»', (await pg.locator('#selDel').inner_text()).strip() == 'Elimina 16 prodotti')
        await pg.locator('.ct-riga.sel input').first.uncheck(); await pg.wait_for_timeout(200)
        check('tolta una casella: «Elimina 15 prodotti»', (await pg.locator('#selDel').inner_text()).strip() == 'Elimina 15 prodotti')
        await pg.click('[data-act="cat-sel-fine"]'); await pg.wait_for_timeout(300)
        check('Annulla: elenco normale', await pg.locator('.ct-riga.sel').count() == 0 and len(await nomi()) == 16)

        # --- indietro dalla scheda: l'elenco resta; dalla barra in basso: apertura
        await riga('MIELE').click(); await pg.wait_for_timeout(500)
        check('tocco una riga: si apre la scheda del prodotto', (await pg.evaluate('location.hash')).startswith('#prodotto/'))
        await pg.go_back(); await pg.wait_for_timeout(600)
        check('indietro: resta «Tutti i prodotti»', len(await nomi()) == 16)
        await tab_catalogo()
        check('dalla barra in basso: si riparte dall\'apertura', await pg.locator('.ct-cat.tutti').count() == 1)
        await pg.goto(URL + '#catalogo/fB'); await pg.wait_for_timeout(500)
        check('dal fornitore: i prodotti di Probios', len(await nomi()) == 5 and await pg.eval_on_selector('#catF', 'e => e.value') == 'fB')
        await pg.goto(URL + '#categoria/Legumi'); await pg.wait_for_timeout(500)
        await pg.click('[data-act="cat-vedi"]'); await pg.wait_for_timeout(600)
        check('dal Cruscotto «Vedi i prodotti»: la categoria', await nomi() == ['CECI SECCHI', 'LENTICCHIE ROSSE'], await nomi())

        # --- Fornitori
        await pg.goto(URL + '#fornitori'); await pg.wait_for_timeout(500)
        t = await testo()
        check('Fornitori: schede in cima con Fornitori attiva', (await pg.locator('#view .segmented a.on').inner_text()).strip() == 'Fornitori')
        check('Fornitori: Da nominare · 1 con Foglio 7', 'DA NOMINARE · 1' in t.upper() and 'Foglio 7' in t)
        check('Fornitori: «1 prodotto» e «5 prodotti»', '1 prodotto · nei listini mancava il nome' in t and 'Probios\n5 prodotti · WhatsApp' in t, t)
        check('Fornitori: icona del metodo (WhatsApp verde, Email blu)', await pg.locator('a.imp-riga', has_text='Probios').locator('.imp-ico.verde').count() == 1 and await pg.locator('a.imp-riga', has_text='Alce Nero').locator('.imp-ico.blu').count() == 1)
        check('Fornitori: Listini in Excel con «Scarica»', await pg.locator('.imp-riga', has_text='Listini in Excel').locator('[data-act="listini-excel"]', has_text='Scarica').count() == 1)
        await pg.screenshot(path=OUT + '/145_fornitori.png', full_page=True)
        await pg.click('[data-act="for-sel"]'); await pg.wait_for_timeout(300)
        await pg.click('[data-act="for-sel-tutti"]'); await pg.wait_for_timeout(300)
        check('Fornitori: Seleziona › Tutti = 6', (await pg.locator('#selDel').inner_text()).strip() == 'Elimina 6 fornitori' and await pg.locator('.ct-fsel input:checked').count() == 6)
        await pg.click('[data-act="for-sel-fine"]'); await pg.wait_for_timeout(300)
        await pg.click('.segmented a[href="#frutta"]'); await pg.wait_for_timeout(500)
        check('Frutta: scheda attiva e prodotti di frutta', (await pg.locator('#view .segmented a.on').inner_text()).strip() == 'Frutta' and 'MELE FUJI' in await testo())

        # --- «Altri» con più di 60 prodotti
        await pg.evaluate("""async () => { const ora = Date.now(); for (let i = 1; i <= 60; i++) await window.__app.save('prodotti', { id: 'z' + i, nome: 'ZENZERO ' + String(i).padStart(2, '0'), fornitoreId: 'fB', categoria: 'Spezie', unita: 'pz', prezzoManuale: 3, codici: ['9' + i], creato: ora, aggiornato: ora }); }""")
        await tab_catalogo(); await pg.click('.ct-cat.tutti'); await pg.wait_for_timeout(400)
        check('76 prodotti: prima 60 e «Altri»', len(await nomi()) == 60 and await pg.locator('[data-act="cat-altri"]', has_text='Altri').count() == 1)
        await pg.click('[data-act="cat-altri"]'); await pg.wait_for_timeout(400)
        check('«Altri»: tutti e 76', len(await nomi()) == 76)

        # --- telefono stretto: niente esce dai lati
        await pg.set_viewport_size({'width': 360, 'height': 780})
        for h in ['#catalogo', '#fornitori']:
            await pg.goto(URL + h); await pg.wait_for_timeout(400)
            if h == '#catalogo': await pg.click('.ct-cat.tutti'); await pg.wait_for_timeout(300)
            larg = await pg.evaluate('document.scrollingElement.scrollWidth')
            check(f'{h} a 360 px: niente esce dai lati', larg <= 360, larg)
        # --- altre pagine senza errori
        for h in ['#home', '#banco', '#impostazioni', '#cruscotto', '#pacchi', '#etichette', '#controllacategorie', '#fornitore/fB', '#prodotto/p4', '#frutta']:
            await pg.goto(URL + h); await pg.wait_for_timeout(400)
        check('nessun errore JavaScript', not errori, errori)
        print(f'\n{len(ok)} su {len(ok) + len(ko)}')
        await br.close()
        sys.exit(1 if ko else 0)
asyncio.run(main())
