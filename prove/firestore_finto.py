"""Un Firestore finto (API REST v1) per le prove nel browser: documenti in memoria, condivisi tra Magazzino e app clienti.
Copre quello che usano le due app: GET di un documento o di una raccolta, PATCH con updateMask e currentDocument.exists,
POST con documentId, DELETE, :runQuery (filtro EQUAL su un campo) e :commit (accettato e ignorato). Più il rinnovo del biglietto."""
import json, re, time
from urllib.parse import urlparse, parse_qs, unquote

PREF = 'projects/finto/databases/(default)/documents'

class Finto:
    def __init__(self):
        self.doc = {}          # percorso → campi (formato Firestore)
        self.log = []

    def metti(self, percorso, campi):
        self.doc[percorso] = json.loads(json.dumps(campi))

    def _risposta(self, percorso):
        return {'name': f'{PREF}/{percorso}', 'fields': self.doc[percorso], 'createTime': '2026-12-01T00:00:00Z', 'updateTime': '2026-12-04T00:00:00Z'}

    async def gestisci(self, route):
        req = route.request
        u = urlparse(req.url)
        if 'securetoken' in u.netloc:
            return await route.fulfill(status=200, content_type='application/json', body=json.dumps({'id_token': 'tok', 'refresh_token': 'rt', 'expires_in': '3600', 'user_id': 'UIDNEGOZIO1'}))
        m = re.search(r'/documents(.*)$', u.path)
        if not m:
            return await route.fulfill(status=404, content_type='application/json', body='{}')
        resto, q, metodo = unquote(m.group(1)), parse_qs(u.query), req.method
        corpo = json.loads(req.post_data) if req.post_data else None
        self.log.append((metodo, resto, u.query))
        ok = lambda d: route.fulfill(status=200, content_type='application/json', body=json.dumps(d))
        if resto == ':commit':
            return await ok({'writeResults': [], 'commitTime': '2026-12-04T00:00:00Z'})
        if resto == ':runQuery':
            sq = corpo.get('structuredQuery', {})
            coll = (sq.get('from') or [{}])[0].get('collectionId')
            ff = (sq.get('where') or {}).get('fieldFilter')
            out = []
            if coll and ff and ff.get('op') == 'EQUAL':
                campo, val = ff['field']['fieldPath'], ff['value']
                for p, f in self.doc.items():
                    parti = p.split('/')
                    if len(parti) == 2 and parti[0] == coll and f.get(campo) == val: out.append({'document': self._risposta(p)})
            return await ok(out or [{'readTime': '2026-12-04T00:00:00Z'}])
        percorso = resto.strip('/')
        parti = percorso.split('/') if percorso else []
        if metodo == 'GET':
            if len(parti) % 2 == 0 and percorso in self.doc: return await ok(self._risposta(percorso))
            if len(parti) % 2 == 1:   # raccolta
                docs = [self._risposta(p) for p in sorted(self.doc) if p.startswith(percorso + '/') and p.count('/') == percorso.count('/') + 1]
                return await ok({'documents': docs} if docs else {})
            return await route.fulfill(status=404, content_type='application/json', body=json.dumps({'error': {'code': 404, 'message': 'NOT_FOUND', 'status': 'NOT_FOUND'}}))
        if metodo == 'DELETE':
            self.doc.pop(percorso, None); return await ok({})
        if metodo == 'POST':   # creazione con documentId
            p = percorso + '/' + q['documentId'][0]
            if p in self.doc: return await route.fulfill(status=409, content_type='application/json', body=json.dumps({'error': {'code': 409, 'message': 'ALREADY_EXISTS'}}))
            self.doc[p] = corpo.get('fields', {}); return await ok(self._risposta(p))
        if metodo == 'PATCH':
            if q.get('currentDocument.exists') == ['true'] and percorso not in self.doc:
                return await route.fulfill(status=404, content_type='application/json', body=json.dumps({'error': {'code': 404, 'message': 'NOT_FOUND: no entity', 'status': 'NOT_FOUND'}}))
            maschera = q.get('updateMask.fieldPaths')
            campi = (corpo or {}).get('fields', {})
            if maschera:
                attuale = self.doc.get(percorso, {})
                for k in maschera:
                    if k in campi: attuale[k] = campi[k]
                    else: attuale.pop(k, None)
                self.doc[percorso] = attuale
            else:
                self.doc[percorso] = campi
            return await ok(self._risposta(percorso))
        return await route.fulfill(status=400, content_type='application/json', body='{}')

def s(v): return {'stringValue': v}
def i(v): return {'integerValue': str(v)}
def b(v): return {'booleanValue': v}
def arr(*xs): return {'arrayValue': {'values': list(xs)}}
def mp(**kw): return {'mapValue': {'fields': kw}}
def da(f):
    """dal formato Firestore a Python"""
    if f is None: return None
    if 'stringValue' in f: return f['stringValue']
    if 'integerValue' in f: return int(f['integerValue'])
    if 'doubleValue' in f: return f['doubleValue']
    if 'booleanValue' in f: return f['booleanValue']
    if 'nullValue' in f: return None
    if 'arrayValue' in f: return [da(x) for x in f['arrayValue'].get('values', [])]
    if 'mapValue' in f: return {k: da(v) for k, v in f['mapValue'].get('fields', {}).items()}
    return None
