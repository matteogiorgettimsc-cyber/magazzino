"""Guarda un artboard statico (.dc.html) in Chrome: altezza del contenuto e screenshot. Uso: disegno.py file.dc.html larghezza out.png"""
import sys, asyncio, pathlib
from playwright.async_api import async_playwright
f, w, out = sys.argv[1], int(sys.argv[2]), sys.argv[3]
async def main():
    async with async_playwright() as pw:
        br = await pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        pg = await br.new_page(viewport={'width': w, 'height': 800}, device_scale_factor=1)
        await pg.route('**/_blob/**', lambda r: r.abort())
        await pg.goto(pathlib.Path(f).resolve().as_uri()); await pg.wait_for_timeout(300)
        h = await pg.evaluate("(() => { const d = document.querySelector('x-dc > div'); return Math.ceil(d.scrollHeight); })()")
        larghi = await pg.evaluate(f"[...document.querySelectorAll('x-dc *')].filter(e => e.getBoundingClientRect().right > {w} + 1 && getComputedStyle(e).overflow !== 'hidden' && !e.closest('.chips')).map(e => e.tagName + '.' + e.className).slice(0, 8)")
        print(f, 'altezza contenuto', h, 'fuori larghezza:', larghi)
        await pg.screenshot(path=out, full_page=True)
        await br.close()
asyncio.run(main())
