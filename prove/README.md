# Prove del Magazzino (non fanno parte dell'app)

Prove nel browser con dati finti, fatte con Playwright (Python) e Chrome. Non toccano Firebase vero: dove serve, usano
`firestore_finto.py`, un Firestore in memoria che risponde come l'API REST (documenti, raccolte, updateMask,
currentDocument.exists, documentId, :runQuery con un filtro EQUAL, :commit accettato e ignorato).

Si lanciano con il sito servito in locale (dalla cartella del repository):

    python3 -m http.server 8765 --bind 127.0.0.1          # Magazzino
    python3 -m http.server 8766 --bind 127.0.0.1          # dalla cartella del repository Clienti, solo per partenza_146.py

| File | Cosa prova | Come si lancia |
| --- | --- | --- |
| `pacchi_144.py` | Pacchi regalo: budget e confezione, fatturato, blocchi, «Scansiona» con una fotocamera finta (46 controlli) | `python3 -I prove/pacchi_144.py http://127.0.0.1:8765/ /tmp` |
| `catalogo_oggi.py` | Inventario del Catalogo: dati finti, misure e screenshot (i dati finti li usa anche `catalogo_145.py`) | `python3 -I prove/catalogo_oggi.py http://127.0.0.1:8765/ /tmp` |
| `catalogo_145.py` | Catalogo e Fornitori dalla 1.45.0: categorie, Da sistemare, filtri, ricerca, scelta, indietro (52 controlli) | `python3 -I prove/catalogo_145.py http://127.0.0.1:8765/ /tmp` |
| `partenza_146.py` | Partenza dei punti e tessere di prova, Magazzino e app clienti insieme sul Firestore finto (31 controlli) | `python3 -I prove/partenza_146.py /tmp` |
| `gruppo1_147.py` | Arrivi (con Inventario), Scadenze, Sprechi e Ordini dalla 1.47.0: righe che si toccano, filtri, Gestito, In arrivo, schede degli Ordini, 360 px (85 controlli) | `python3 -I prove/gruppo1_147.py http://127.0.0.1:8765/ /tmp` |
| `pacchi_148.py` | Pacchi 1.48.0: Pronto resta fra gli aperti, Ritirato/Consegnato, conferma se resta da incassare, Archivio, Riapri, pacchi pagati nel Cruscotto, a 390 e 360 px (46 controlli) | `python3 -I prove/pacchi_148.py http://127.0.0.1:8765/ /tmp` |
| `disegno.py` | Guarda una tavola statica del canvas di design (altezza e cosa esce dai lati) | `python3 -I prove/disegno.py file.dc.html 390 /tmp/x.png` |

Servono `pip install playwright` e Chrome in `/usr/bin/google-chrome` (oppure cambia `executable_path`).
Le prove del calcolo dei punti stanno nel repository Clienti: `node --test prove/*.test.js`.
