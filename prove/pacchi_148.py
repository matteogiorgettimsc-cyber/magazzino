"""Pacchi regalo 1.48.0: Pronto resta fra gli aperti, Ritirato/Consegnato manda in Archivio, avviso se resta da incassare,
pacchi pagati nel Cruscotto. Prove nel browser con dati finti (niente Firebase).
Uso: python3 -I prove/pacchi_148.py <url del sito> <cartella per gli screenshot>"""
import sys, asyncio
from playwright.async_api import async_playwright
URL, OUT = sys.argv[1], sys.argv[2]

SEED = """async () => { const a = window.__app, ora = Date.now();
  const g = n => { const d = new Date(); d.setDate(d.getDate() + n); const z = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };
  for (const [id, nome, cod, pr] of [['pA','PANETTONE ARTIGIANALE','111111',18],['pB','MIELE DI ACACIA','222222',7.5],['pC','TORRONE MORBIDO','333333',6],['pD','OLIO EVO 500 ML','444444',9.9],['pE','CROSTATA ALLE VISCIOLE','555555',12]])
    await a.save('prodotti', { id, nome, codici: [cod], prezzoManuale: pr, unita: 'pz', creato: ora, aggiornato: ora });
  let n = 0;
  const T = (q, b, righe) => ({ id: 't' + (++n), nome: 'Pacco', quanti: q, budget: b, confezione: null, confezioneDove: null, righe: righe.map(([p, k, pr]) => ({ id: 'r' + (++n), prodottoId: p, nome: p, qta: k, prezzo: pr, agg: ora })) });
  const O = (id, nome, stato, giorno, fascia, consegna, pag, tipi) => a.save('pacchi', { id, creato: ora - 5 * 864e5, aggiornato: ora, nome, telefono: '3331112222', fattura: false, tipi, consegna, giorno, fascia, indirizzo: consegna === 'domicilio' ? 'Via Roma 12' : '', costoConsegna: null, pagamento: pag, note: '', stato, confermatoIl: stato !== 'bozza' ? ora - 2 * 864e5 : null, prontoIl: stato === 'pronto' ? ora - 864e5 : null });
  await O('k1', 'Rossi Calzature srl', 'bozza', g(1), '15–17', 'ritiro', { stato: 'acconto', acconto: 200, come: 'contanti', il: g(-3) }, [T(30, 20, [['pB', 1, 7.5], ['pC', 2, 6]])]);
  await O('k2', 'Maria Bianchi', 'pronto', g(-1), '17:30', 'ritiro', { stato: 'da', acconto: null, come: '', il: null }, [T(1, 45, [['pA', 1, 18], ['pE', 1, 12], ['pD', 1, 9.9]])]);
  await O('k3', 'Luca Neri', 'pronto', g(0), '9–12', 'domicilio', { stato: 'da', acconto: null, come: '', il: null }, [T(2, 25, [['pB', 1, 7.5], ['pC', 2, 6]])]);
  await O('k4', 'Studio Verdi', 'confermato', g(2), '10:00', 'ritiro', { stato: 'da', acconto: null, come: '', il: null }, [T(8, 35, [['pA', 1, 18], ['pC', 2, 6]])]);
}"""

esiti = []
def ok(nome, cond, info=''):
    esiti.append(bool(cond)); print(('OK   ' if cond else 'NO   ') + nome + (f'  [{info}]' if not cond and info != '' else ''))

async def main():
    async with async_playwright() as pw:
        br = await pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        for larg in (390, 360):
            ctx = await br.new_context(viewport={'width': larg, 'height': 844}, device_scale_factor=2, service_workers='block'); pg = await ctx.new_page()
            err = []; pg.on('pageerror', lambda e: err.append(str(e)))
            await pg.route(lambda u: 'googleapis' in u or 'firebase' in u or 'gstatic' in u, lambda r: r.abort())
            await pg.goto(URL + '#home'); await pg.wait_for_function('window.__app && window.__app.S')
            await pg.evaluate(SEED); await pg.reload(); await pg.wait_for_function('window.__app && window.__app.S && window.__app.S.pacchi.size === 4')
            st = lambda id: pg.evaluate(f"window.__app.S.pacchi.get('{id}').stato")
            async def vai(h): await pg.evaluate(f"location.hash = '{h}'"); await pg.wait_for_timeout(600)
            T = f'[{larg}] '
            await vai('#pacchi')
            ok(T + 'versione 1.48.0 o dopo', tuple(map(int, (await pg.evaluate('window.__app.VERSIONE')).split('.'))) >= (1, 48, 0))
            stat = await pg.evaluate("[...document.querySelectorAll('.pk-h-stat > *')].map(e => e.innerText.replace(/\\s+/g, ' ').trim())")
            ok(T + 'riquadro: da fare, confermati, da ritirare (3 pacchi pronti)', stat == ['30 da fare', '8 confermati', '3 da ritirare'], stat)
            ok(T + 'i pronti restano fra gli aperti', await pg.locator('.pk-riga[href="#pacco/k2"]').count() == 1 and await pg.locator('.pk-riga[href="#pacco/k3"]').count() == 1)
            fil = await pg.evaluate("[...document.querySelectorAll('.pk-filtri button')].map(b => b.innerText.trim())")
            ok(T + 'filtro Pronti', fil == ['Tutti', 'Da fare', 'Confermati', 'Pronti', 'Da pagare'], fil)
            rit = await pg.evaluate("[...document.querySelectorAll('.bn-sez.pk-ritardo')].map(e => e.textContent)")
            ok(T + 'pronto di ieri sotto «In ritardo»', len(rit) == 1 and rit[0].startswith('In ritardo'), rit)
            await pg.click('.pk-h-stat [data-f=pronto]'); await pg.wait_for_timeout(300)
            ok(T + '«da ritirare» filtra i pronti', await pg.locator('.pk-riga').count() == 2)
            ok(T + 'Archivio vuoto (i vecchi pronti non sono ritirati)', (await pg.locator('.pk-archivio b').inner_text()).strip() == '0')
            if larg == 390: await pg.screenshot(path=f'{OUT}/pk148_elenco.png', full_page=True)
            # Ritirato su un pacco non pagato: chiede conferma; Annulla non cambia niente
            await vai('#pacco/k2')
            passi = await pg.evaluate("[...document.querySelectorAll('.pk-passi li b')].map(e => e.innerText)")
            ok(T + '4 passaggi con Ritirato', passi == ['Ordinato', 'Confermato', 'Pronto', 'Ritirato'], passi)
            az = await pg.evaluate("[...document.querySelectorAll('.pk-testa .pk-az')].map(b => b.innerText.trim())")
            ok(T + 'pulsanti Ritirato · Riapri', az == ['Ritirato', 'Riapri'], az)
            ok(T + 'passaggi dentro la carta', await pg.evaluate("(() => { const c = document.querySelector('.pk-testa').getBoundingClientRect(); return [...document.querySelectorAll('.pk-passi li')].every(l => { const r = l.getBoundingClientRect(); return r.left >= c.left && r.right <= c.right; }); })()"))
            if larg == 390: await pg.screenshot(path=f'{OUT}/pk148_pronto.png')
            await pg.click('[data-act=pk-ritirato]'); await pg.wait_for_timeout(300)
            mb = (await pg.inner_text('#modalBody')).replace('\xa0', ' ')
            ok(T + 'non pagato: chiede conferma con quanto resta', 'non ha ancora pagato' in mb and '45,00 €' in mb, mb[:120])
            await pg.click('#modalBody [data-x=no]'); await pg.wait_for_timeout(300)
            ok(T + 'Annulla: resta Pronto', await st('k2') == 'pronto')
            await pg.click('[data-act=pk-ritirato]'); await pg.wait_for_timeout(300)
            await pg.click('#modalBody [data-x=ok]'); await pg.wait_for_timeout(500)
            ok(T + 'confermato: Ritirato, in archivio', await st('k2') == 'ritirato')
            ok(T + 'etichetta «Ritirato gg/mm»', (await pg.inner_text('.pk-t-lab')).startswith('Ritirato '))
            await pg.click('[data-act=pk-riapri]'); await pg.wait_for_timeout(400)
            ok(T + 'Riapri dall\'archivio torna Pronto', await st('k2') == 'pronto')
            # pagato prima: niente finestra; domicilio = Consegnato
            await vai('#pacco/k3')
            await pg.click('[data-act=pk-pag][data-v=pagato]'); await pg.wait_for_timeout(500)
            ok(T + 'Pagato mette il pacco nel fatturato di oggi', await pg.evaluate("[...window.__app.S.vendite.values()].filter(v => v.pacco === 'k3').length") > 0)
            az = await pg.evaluate("[...document.querySelectorAll('.pk-testa .pk-az')].map(b => b.innerText.trim())")
            ok(T + 'a domicilio: Consegnato · Riapri', az == ['Consegnato', 'Riapri'], az)
            await pg.click('[data-act=pk-ritirato]'); await pg.wait_for_timeout(400)
            ok(T + 'pagato: Consegnato senza finestra', await st('k3') == 'ritirato' and await pg.locator('#modal:not([hidden]) [data-x=ok]').count() == 0)
            await vai('#pacchi/archivio')
            ok(T + 'archivio con il consegnato', await pg.locator('.pk-riga[href="#pacco/k3"]').count() == 1 and 'Consegnato' in await pg.inner_text('.pk-riga[href="#pacco/k3"]'))
            # Cruscotto
            await vai('#cruscotto')
            card = await pg.evaluate("(() => { const c = [...document.querySelectorAll('.gr-card')].find(e => e.textContent.includes('Pacchi regalo pagati')); return c ? c.innerText.replace(/\\s+/g, ' ').replace(/\\u00a0/g, ' ') : null; })()")
            ok(T + 'Cruscotto: riquadro dei pacchi pagati con Luca Neri e il totale', card and 'Luca Neri' in card and '1 ordine · 2 pacchi' in card and 'oggi' in card, card)
            await pg.click('.gr-pk-r'); await pg.wait_for_timeout(500)
            ok(T + 'Cruscotto: la riga apre l\'ordine', (await pg.evaluate('location.hash')) == '#pacco/k3')
            if larg == 390:
                await vai('#cruscotto'); await pg.evaluate("document.querySelectorAll('.gr-card').forEach(c => { if (c.textContent.includes('Pacchi regalo pagati')) c.scrollIntoView(); })"); await pg.wait_for_timeout(200)
                await pg.screenshot(path=f'{OUT}/pk148_cruscotto.png')
            ok(T + 'niente esce dai lati', await pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth"))
            ok(T + 'nessun errore', not err, err)
            await ctx.close()
        await br.close()
    print(f'\n{sum(esiti)} su {len(esiti)} controlli superati')
asyncio.run(main())
