"""Prove della partenza dei punti (Magazzino 1.46.0 + app clienti 1.5.0) con un Firestore finto condiviso.
Uso: python3 -I partenza_146.py   (Magazzino su 127.0.0.1:8765, app clienti su 127.0.0.1:8766)"""
import sys, json, asyncio, hashlib
import pathlib; sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from firestore_finto import Finto, s, i, b, arr, mp, da
from playwright.async_api import async_playwright

MAG, CLI, OUT = 'http://127.0.0.1:8765/', 'http://127.0.0.1:8766/', (sys.argv[1] if len(sys.argv) > 1 else '/tmp')
ok, ko = [], []
def check(nome, cond, info=''):
    (ok if cond else ko).append(nome)
    print(('OK  ' if cond else 'NO  ') + nome + ('' if cond else '  → ' + str(info)[:400]))

F = Finto()
F.metti('dati/sys~pinRegole', {'sale': s('salefinto'), 'hash': s(hashlib.sha256(b'salefinto:1234').hexdigest())})
for cod, isc in [('LSSAAAA1111', '2026-12-01'), ('LSSBBBB2222', '2026-12-02'), ('LSSCCCC3333', '2026-12-02')]:
    F.metti('clienti/' + cod, {'iscrittoIl': s(isc), 'codiceAmica': s('AMI' + cod[3:8])})
F.metti('clienti/LSSAAAA1111/spese/s1', {'data': s('2026-12-02'), 'righe': arr(mp(nome=s('Pasta'), importoCent=i(4000))), 'punti': i(40), 'totaleCent': i(4000)})
F.metti('vetrina/oggi', {'giorno': s('2026-12-04'), 'ultimi': arr(), 'salvali': arr(), 'bottega': arr(), 'missioni': arr()})

async def main():
    async with async_playwright() as pw:
        br = await pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await br.new_context(viewport={'width': 390, 'height': 844}, service_workers='block')
        errori = []
        await ctx.route(lambda u: 'firestore.googleapis.com' in u or 'securetoken.googleapis.com' in u, F.gestisci)
        await ctx.route(lambda u: 'identitytoolkit' in u or 'fonts.g' in u, lambda r: r.abort())
        cli, mag = await ctx.new_page(), await ctx.new_page()
        for p in (cli, mag): p.on('pageerror', lambda e: errori.append(str(e)))
        txt = lambda p, sel: p.locator(sel).first.inner_text()

        # ---------- app clienti: la tessera A, prima di diventare di prova ----------
        await cli.goto(CLI + '#recupero'); await cli.wait_for_selector('form[data-form=recupero]')
        await cli.fill('input[name=codice]', 'LSS AAAA 1111'); await cli.click('form[data-form=recupero] button[type=submit]')
        await cli.wait_for_selector('.barattolo'); await cli.wait_for_timeout(800)
        t = await txt(cli, '#vista')
        check('cliente A: «I punti partono il 1° gennaio»', 'I punti partono il 1° gennaio' in t, t[:300])
        check('cliente A: barattolo a 0', (await txt(cli, '.chip-punti')).strip() == '0 punti')
        await cli.click('.movimenti summary')
        check('cliente A: la spesa di dicembre a 0, «i punti partono…»', 'i punti partono il 1° gennaio' in await txt(cli, '.movimenti') and (await txt(cli, '.movimenti .p')).strip() == '0', await txt(cli, '.movimenti'))
        await cli.goto(CLI + '#missioni'); await cli.wait_for_timeout(300)
        check('cliente A: «Le missioni partono il 1° gennaio»', 'Le missioni partono il 1° gennaio' in await txt(cli, '#vista'))
        await cli.goto(CLI + '#per-te'); await cli.wait_for_selector('.barattolo'); await cli.click('[data-az=aggiorna]'); await cli.wait_for_timeout(1500)
        await cli.goto(CLI + '#promozioni'); await cli.wait_for_timeout(300)
        check('cliente A: «Le promozioni partono il 1° gennaio»', 'Le promozioni partono il 1° gennaio' in await txt(cli, '#vista'), (await txt(cli, '#vista'))[:300])
        await cli.screenshot(path=OUT + '/146_cliente_attesa.png')

        # ---------- app clienti nuova: benvenuto e iscrizione ----------
        ctx2 = await br.new_context(viewport={'width': 390, 'height': 844}, service_workers='block')   # un altro telefono
        await ctx2.route(lambda u: 'firestore.googleapis.com' in u, F.gestisci)
        nuovo = await ctx2.new_page(); nuovo.on('pageerror', lambda e: errori.append(str(e)))
        await nuovo.goto(CLI + '#benvenuto'); await nuovo.wait_for_selector('.vetrinetta')
        await nuovo.wait_for_timeout(500)
        check('benvenuto: «I punti partono il 1° gennaio…» e i 10 punti di benvenuto', 'I punti partono il 1° gennaio' in await txt(nuovo, '#vista') and '10 punti di benvenuto' in await txt(nuovo, '#vista'))
        await nuovo.click('[data-az=iscriviti]'); await nuovo.wait_for_timeout(400)
        check('iscrizione: «i tuoi 10 punti arrivano il 1° gennaio»', 'arrivano il 1° gennaio' in await txt(nuovo, '#avvisino'), await txt(nuovo, '#avvisino'))
        await nuovo.wait_for_timeout(1500)
        nuovi = [p for p in F.doc if p.startswith('clienti/') and p.count('/') == 1 and p not in ('clienti/LSSAAAA1111', 'clienti/LSSBBBB2222', 'clienti/LSSCCCC3333')]
        check('iscrizione: la scheda arriva su Firebase', len(nuovi) == 1, nuovi)
        await ctx2.close()

        # ---------- Magazzino collegato al Firestore finto ----------
        await mag.goto(MAG + '#home'); await mag.wait_for_function('window.__app && window.__app.S')
        check('Magazzino 1.46.0 o successivo', tuple(map(int, (await mag.evaluate('window.__app.VERSIONE')).split('.'))) >= (1, 46, 0))
        await mag.evaluate("""async () => { const a = window.__app, ora = Date.now();
          await a.setMeta('syncAuth', { email: 'laspesasfusa@gmail.com', refreshToken: 'rt', idToken: 'tok', exp: Date.now() + 36e5, uid: 'UIDNEGOZIO1' });
          await a.save('fornitori', { id: 'fA', nome: 'Alce Nero', metodo: 'email', creato: ora, aggiornato: ora });
          await a.save('prodotti', { id: 'pP', nome: 'PASTA DI FARRO', fornitoreId: 'fA', categoria: 'Pasta', unita: 'pz', prezzoManuale: 10, codici: ['8001234500001'], creato: ora, aggiornato: ora }); }""")
        await mag.reload(); await mag.wait_for_function('window.__app && window.__app.S && window.__app.S.prodotti.size === 1'); await mag.wait_for_timeout(1500)
        async def toast(): return (await mag.locator('#toast').inner_text()).replace('\xa0', ' ') if await mag.locator('#toast').is_visible() else ''
        async def conferma(): await mag.locator('#modal [data-x=ok]').click(); await mag.wait_for_timeout(600)
        async def apri_regole():
            await mag.goto(MAG + '#impostazioni'); await mag.wait_for_timeout(500)
            await mag.locator('[data-act="regole-apri"]').first.click(); await mag.wait_for_timeout(800)
            if await mag.locator('#pinIn').is_visible():   # il PIN vale 10 minuti
                await mag.fill('#pinIn', '1234'); await mag.locator('#fPin button[type=submit]').click(); await mag.wait_for_timeout(800)
        await apri_regole()
        t = await txt(mag, '#view')
        check('Regole: riquadro «Partenza dei punti» con il 1° gennaio 2027', 'Partenza dei punti' in t and await mag.input_value('#rPartenza') == '2027-01-01', t[:300])
        # tessera che non esiste
        await mag.click('[data-act="avvio-aggiungi"]'); await mag.fill('#provaCod', 'LSS ZZZZ 9999'); await mag.locator('#fProva button[type=submit]').click(); await mag.wait_for_timeout(800)
        check('Aggiungi una tessera che non c\'è: «non trovata», niente salvato', 'non trovata' in await toast() and not (await mag.evaluate("(window.__app.S.meta.settings || {}).tessereProva || []")), await toast())
        # tessera A di prova, scritta a mano
        await mag.click('[data-act="avvio-aggiungi"]'); await mag.fill('#provaCod', 'lss aaaa 1111'); await mag.locator('#fProva button[type=submit]').click(); await mag.wait_for_timeout(1000)
        check('A di prova: «prova» nella scheda e nell\'elenco', da(F.doc['clienti/LSSAAAA1111'].get('prova')) is True and await mag.evaluate("window.__app.S.meta.settings.tessereProva") == ['LSSAAAA1111'] and 'LSS AAAA 1111' in await txt(mag, '#view'))
        check('A di prova: la scheda segnata «aggiornato» per l\'app', 'aggiornato' in F.doc['clienti/LSSAAAA1111'])
        # tessera C scansionata e poi tolta
        await mag.evaluate("window.__app.onScan('LSSCCCC3333')"); await mag.wait_for_timeout(1000)
        check('C scansionata nelle Regole: diventa di prova', da(F.doc['clienti/LSSCCCC3333'].get('prova')) is True and 'LSSCCCC3333' in await mag.evaluate("window.__app.S.meta.settings.tessereProva"))
        await mag.locator('[data-act="avvio-togli"][data-c="LSSCCCC3333"]').click(); await conferma()
        check('C tolta: «prova» falso e fuori dall\'elenco', da(F.doc['clienti/LSSCCCC3333'].get('prova')) is False and await mag.evaluate("window.__app.S.meta.settings.tessereProva") == ['LSSAAAA1111'])

        # ---------- app clienti: A ora è di prova ----------
        await cli.goto(CLI + '#per-te'); await cli.wait_for_selector('.barattolo')
        await cli.click('[data-az=aggiorna]'); await cli.wait_for_timeout(1500)
        t = await txt(cli, '#vista')
        check('cliente A di prova: niente avviso, 50 punti (10 benvenuto + 40 spesa)', 'I punti partono' not in t and (await txt(cli, '.chip-punti')).strip() == '50 punti', (await txt(cli, '.chip-punti'), t[:200]))
        await cli.goto(CLI + '#tessera'); await cli.wait_for_timeout(300)
        check('cliente A: «Tessera di prova» nella tessera', 'Tessera di prova' in await txt(cli, '#vista'))
        await cli.goto(CLI + '#per-te'); await cli.wait_for_timeout(300)
        await cli.screenshot(path=OUT + '/146_cliente_prova.png')

        # ---------- Banco: B (non di prova) e A (di prova) ----------
        await mag.goto(MAG + '#banco'); await mag.wait_for_timeout(500)
        await mag.evaluate("window.__app.onScan('LSSBBBB2222')"); await mag.wait_for_timeout(1200)
        await mag.evaluate("window.__app.onScan('8001234500001')"); await mag.wait_for_timeout(800)
        t = await txt(mag, '.bn-spesa')
        check('Banco, B: «I punti partono il 1° gennaio», 0 punti', 'I punti partono il 1° gennaio' in t and (await txt(mag, '.bn-sp-punti b')).strip() == '0', t[:300])
        check('Banco, B: la riga dice «punti dal 1° gennaio»', 'punti dal 1° gennaio' in t)
        await mag.screenshot(path=OUT + '/146_banco_attesa.png')
        await mag.click('[data-act="spesa-fine"]'); await mag.wait_for_timeout(500)
        check('Banco, B chiusa: toast «i punti partono il 1° gennaio»', 'i punti partono il 1° gennaio' in await toast(), await toast())
        await mag.wait_for_timeout(2500)
        sb = [p for p in F.doc if p.startswith('clienti/LSSBBBB2222/spese/')]
        check('B: la spesa arriva su Firebase con 0 punti', len(sb) == 1 and da(F.doc[sb[0]]['punti']) == 0, [(p, da(F.doc[p].get('punti'))) for p in sb])
        await mag.evaluate("window.__app.onScan('LSSAAAA1111')"); await mag.wait_for_timeout(1200)
        await mag.evaluate("window.__app.onScan('8001234500001')"); await mag.wait_for_timeout(800)
        t = await txt(mag, '.bn-spesa')
        check('Banco, A di prova: «Tessera di prova», 10 punti', 'Tessera di prova' in t and (await txt(mag, '.bn-sp-punti b')).strip() == '10', t[:300])
        await mag.click('[data-act="spesa-fine"]'); await mag.wait_for_timeout(3000)
        sa = [p for p in F.doc if p.startswith('clienti/LSSAAAA1111/spese/') and not p.endswith('/s1')]
        check('A: la spesa arriva su Firebase con 10 punti', len(sa) == 1 and da(F.doc[sa[0]]['punti']) == 10, [(p, da(F.doc[p].get('punti'))) for p in sa])
        await cli.click('[data-az=aggiorna]'); await cli.wait_for_timeout(1500)
        check('cliente A: 60 punti dopo la spesa di prova', (await txt(cli, '.chip-punti')).strip() == '60 punti', await txt(cli, '.chip-punti'))

        # ---------- Regole: le versioni e la partenza non si cancellano a vicenda ----------
        await apri_regole()
        await mag.fill('#rTutti', '2'); await mag.click('[data-act="regole-salva"]'); await mag.wait_for_timeout(300); await conferma(); await mag.wait_for_timeout(500)
        rp = F.doc.get('regole/punti', {})
        check('Regole salvate: una versione, la partenza non c\'è ancora', len(da(rp.get('versioni')) or []) == 1 and 'avvio' not in rp)
        await mag.fill('#rPartenza', '2026-12-20'); await mag.click('[data-act="avvio-salva"]'); await mag.wait_for_timeout(300); await conferma(); await mag.wait_for_timeout(500)
        rp = F.doc['regole/punti']
        check('Partenza salvata (20/12): la versione resta', da(rp['avvio']) == {'dal': '2026-12-20'} and len(da(rp['versioni'])) == 1, da(rp.get('avvio')))
        await mag.fill('#rTutti', '1'); await mag.click('[data-act="regole-salva"]'); await mag.wait_for_timeout(300); await conferma(); await mag.wait_for_timeout(500)
        rp = F.doc['regole/punti']
        check('Regole salvate di nuovo: la partenza resta', da(rp.get('avvio')) == {'dal': '2026-12-20'} and len(da(rp['versioni'])) == 2, rp.keys())
        await cli.click('[data-az=aggiorna]'); await cli.wait_for_timeout(1500)
        await cli.goto(CLI + '#recupero'); await cli.fill('input[name=codice]', 'LSSBBBB2222'); await cli.click('form[data-form=recupero] button[type=submit]'); await cli.wait_for_selector('.barattolo'); await cli.wait_for_timeout(500)
        check('cliente B: l\'app legge la nuova partenza (20 dicembre)', 'I punti partono il 20 dicembre' in await txt(cli, '#vista'), (await txt(cli, '#vista'))[:200])
        # partenza passata: il riquadro sparisce, tutti prendono i punti
        await mag.fill('#rPartenza', '2026-12-01'); await mag.click('[data-act="avvio-salva"]'); await mag.wait_for_timeout(300); await conferma(); await mag.wait_for_timeout(600)
        check('partenza passata: niente riquadro «Partenza dei punti»', 'Partenza dei punti' not in await txt(mag, '#view'))
        await cli.click('[data-az=aggiorna]'); await cli.wait_for_timeout(1500)
        check('cliente B dopo la partenza: niente avviso, 10 benvenuto + 10 spesa', 'I punti partono' not in await txt(cli, '#vista') and (await txt(cli, '.chip-punti')).strip() == '20 punti', await txt(cli, '.chip-punti'))

        check('nessun errore JavaScript', not errori, errori)
        print(f'\n{len(ok)} su {len(ok) + len(ko)}')
        await br.close()
        sys.exit(1 if ko else 0)
asyncio.run(main())
