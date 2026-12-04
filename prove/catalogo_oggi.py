"""Inventario del Catalogo di oggi: dati finti, pagine aperte nel browser, screenshot e misure.
Uso: python3 -I catalogo_oggi.py <url> <cartella screenshot>"""
import sys, json, asyncio
from playwright.async_api import async_playwright
URL, OUT = sys.argv[1], sys.argv[2]

SEED = """async () => {
  const a = window.__app, ora = Date.now(), oggi = new Date();
  const g = n => { const d = new Date(oggi); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const forn = [['fA','Alce Nero','email'],['fB','Probios','whatsapp'],['fC','Mulino Marino','telefono'],['fD','Nostra produzione','interno'],['fE','Ortofrutta Piceno','whatsapp'],['fX','Foglio 7','']];
  for (const [id, nome, metodo] of forn) await a.save('fornitori', { id, nome, metodo, ...(id === 'fX' ? { daNominare: true } : {}), creato: ora, aggiornato: ora });
  const P = [
    ['p1','SPAGHETTI INTEGRALI 500 G','fA','Pasta','500 g',2.9,'8001'],['p2','PENNE DI FARRO 500 G','fA','Pasta','500 g',3.4,'8002'],
    ['p3','PASSATA DI POMODORO','fA','Conserve e sughi','700 g',2.6,'8003'],['p4','CECI SECCHI','fB','Legumi','sfuso',null,null,'kg',6.8],
    ['p5','LENTICCHIE ROSSE','fB','Legumi','sfuso',null,null,'kg',5.9],['p6','RISO BASMATI','fB','Riso e cereali','sfuso',null,null,'kg',4.9],
    ['p7','FARINA TIPO 1','fC','Farine, lieviti e preparati','1 kg',2.5,'8007'],['p8','FARINA DI SEGALE','fC','Farine, lieviti e preparati','1 kg',null,'8008'],
    ['p9','PANE DI SEMOLA','fD','Nostra produzione','',4.0,'2000001'],['p10','BISCOTTI ALLE MANDORLE','fD','Nostra produzione','300 g',6.5,'2000002'],
    ['p11','MELE FUJI','fE','Frutta e verdura','',null,'2100001','kg',3.2],['p12','ARANCE TAROCCO','fE','Frutta e verdura','',null,'2100002','kg',2.4],
    ['p13','MANDORLE PELATE','fB','Frutta secca e semi','sfuso',null,null,'kg',24],['p14','OLIO EXTRAVERGINE 1 L','fA','Olio, aceto e condimenti','1 l',13.9,'8014'],
    ['p15','MIELE MILLEFIORI','fX','','500 g',7.8,'8015'],['p16','TÈ VERDE','fB','','100 g',4.2,null],
  ];
  for (const [id, nome, fornitoreId, categoria, formato, pr, cod, sf, prk] of P) {
    const p = { id, nome, fornitoreId, categoria, formato, codici: cod ? [cod] : [], creato: ora, aggiornato: ora, iva: id === 'p14' ? 22 : 10 };
    if (sf) { p.sfuso = true; p.unita = sf; p.prezzoManuale = prk; } else { p.unita = 'pz'; if (pr != null) p.prezzoManuale = pr; }
    if (id === 'p16') p.catAuto = true;
    await a.save('prodotti', p);
  }
  let i = 0;
  for (const [pid, q, s] of [['p1',12,g(200)],['p2',8,g(150)],['p3',6,g(20)],['p4',4.2,g(90)],['p7',10,g(60)],['p9',5,g(1)],['p10',9,g(12)],['p13',1.1,g(40)],['p14',3,g(300)]])
    await a.save('lotti', { id: 'l' + (++i), prodottoId: pid, quantita: q, scadenza: s, stato: 'attivo', creato: ora, aggiornato: ora });
}"""

async def main():
    async with async_playwright() as pw:
        br = await pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, service_workers='block')
        pg = await ctx.new_page()
        await pg.route(lambda u: 'googleapis' in u or 'firebase' in u or 'gstatic' in u, lambda r: r.abort())
        await pg.goto(URL + '#home'); await pg.wait_for_function('window.__app && window.__app.S')
        await pg.evaluate(SEED); await pg.reload(); await pg.wait_for_function('window.__app && window.__app.S && window.__app.S.prodotti.size === 16')
        # la barra in alto e quella in basso sono fisse: per la foto intera si mettono in fondo alla pagina
        for h, nome in [('#catalogo', 'catalogo'), ('#fornitori', 'fornitori'), ('#frutta', 'frutta')]:
            await pg.goto(URL + h); await pg.wait_for_timeout(700)
            alt = await pg.evaluate('document.documentElement.scrollHeight')
            info = await pg.evaluate("""() => { const v = document.querySelector('#view');
              return { bottoni: [...v.querySelectorAll('button, a.btn, a.card, select, input, label.check')].map(e => (e.tagName + ' ' + (e.innerText || e.placeholder || e.value || '').trim().replace(/\\s+/g, ' ')).slice(0, 70)),
                       righe: v.querySelectorAll('.list .item').length }; }""")
            print(nome, 'altezza', alt, json.dumps(info, ensure_ascii=False))
            primo = await pg.evaluate("(() => { const e = document.querySelector('#view .list .item'); return e ? Math.round(e.getBoundingClientRect().top) : null; })()")
            print(nome, 'primo elemento della lista a', primo, 'px dall\'alto')
            await pg.screenshot(path=f'{OUT}/oggi_{nome}.png', full_page=False)
            await pg.evaluate("(() => { document.querySelectorAll('body *').forEach(e => { const c = getComputedStyle(e).position; if (c === 'fixed' || c === 'sticky') e.style.position = 'static'; }); const t = document.querySelector('#toast'); if (t) t.hidden = true; })()")
            await pg.screenshot(path=f'{OUT}/oggi_{nome}_intera.png', full_page=True)
        await br.close()
asyncio.run(main())
