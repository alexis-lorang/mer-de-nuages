#!/usr/bin/env python3
"""Mesure automatique de la mer de nuages sur les archives de la webcam du Hohneck.

    python3 tools/webcam-measure.py hohneck                 # tout l'historique (reprend là où il s'était arrêté)
    python3 tools/webcam-measure.py hohneck --from 2026-11-01

Pour chaque matin (images vers 7 h 30, 8 h 30 … 11 h 30), l'image est ramenée à la grille de la carte des altitudes
(data/<zone>/webcam-alt.bin, voir webcam-calibration.py). On calcule la « blancheur » médiane (clair et peu coloré) des
cases selon l'altitude du relief qu'elles montrent : une mer de nuages donne une marche nette, blanc sous son dessus,
sombre au-dessus. L'altitude de la marche est la mesure.

Résultats : data/<zone>/webcam-measures.jsonl, une ligne par image :
  top (m), contrast (écart de blancheur), agree (part des classes d'altitude du bon côté), sharp (netteté du relief
  proche : < 1,5 = sommet dans le brouillard), kind : brouillard | mer | douteux | degage.
Limites, vues sur 14 mois : la brume à contre-jour, un objectif couvert de gouttes ou de givre et les jours où la
caméra montre une autre vue donnent des « mer » ou « douteux » à tort. Les jours candidats sont donc à vérifier à l'œil ;
les jours confirmés sont dans data/<zone>/webcam-seas.json.
"""
import argparse, io, json, os, sys, time, urllib.request
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import importlib.util
_spec = importlib.util.spec_from_file_location('wc', os.path.join(ROOT, 'tools', 'webcam-calibration.py'))
wc = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(wc)

UA = {'User-Agent': 'Cloud-Chaser/1.0 (mesure mer de nuages)'}
API = 'https://app.webcam-hd.com/api/webcam'
BINS = np.arange(300, 1400, 20)
TARGETS = [7 * 60 + 30, 8 * 60 + 30, 9 * 60 + 30, 10 * 60 + 30, 11 * 60 + 30]

def get(url, tries=4):
    for a in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                return r.read()
        except Exception:
            if a == tries - 1: raise
            time.sleep(3 * (a + 1))

def distance_map(cam, meta):
    """Distance (m) du relief vu dans chaque case (inf = ciel)."""
    sx, sy = wc.l93(*cam['summit'])
    rel = wc.Relief(cam['zone'], sx, sy)
    pos = (sx + cam['offset'][0], sy + cam['offset'][1], cam['z'])
    q = np.array(cam['proj'])
    S = meta['grid']['step']
    xs = np.arange(0, cam['size'][0], S) + S / 2
    ys = np.arange(0, cam['size'][1], S) + S / 2
    az = q[0] + xs / q[1]
    ang, _ = wc.profile(rel, *pos, az)
    rm = np.maximum.accumulate(ang, axis=1)
    D = np.full((len(ys), len(xs)), np.inf)
    for k in range(len(xs)):
        el = (q[2] + q[3] * np.sin(np.radians(az[k])) + q[4] * np.cos(np.radians(az[k])) - ys) / q[1]
        idx = np.searchsorted(rm[k], el)
        D[:, k] = np.where(idx < len(wc.R), wc.R[np.clip(idx, 0, len(wc.R) - 1)], np.inf)
    return D

class Meter:
    def __init__(self, cam):
        base = os.path.join(ROOT, 'data', cam['zone'], 'webcam')
        self.meta = json.load(open(base + '.json'))
        g = self.meta['grid']
        self.cols, self.rows = g['cols'], g['rows']
        self.alt = np.fromfile(base + '-alt.bin', dtype='<u2').reshape(self.rows, self.cols)
        self.D = distance_map(cam, self.meta)
        self.ground = (self.alt != 65535) & (self.D > 300) & (self.D < 20000)
        self.near = (self.alt != 65535) & (self.D > 150) & (self.D < 3000)

    def measure(self, img):
        a = np.asarray(img.convert('RGB').resize((self.cols, self.rows), Image.BILINEAR), dtype=float)
        W = a.mean(2) - 1.5 * (a.max(2) - a.min(2))          # clair et peu coloré
        idx = np.digitize(self.alt[self.ground].astype(float), BINS) - 1
        w = W[self.ground]
        curve = np.array([np.median(w[idx == k]) if (idx == k).sum() > 30 else np.nan for k in range(len(BINS))])
        k = (BINS >= 460) & (BINS < 1280) & ~np.isnan(curve)  # au-dessus de 1280 m : neige du sommet
        b, v = BINS[k], curve[k]
        best = None
        for i in range(2, len(b) - 2):
            hi, lo = np.median(v[:i]), np.median(v[i:])
            err = np.abs(v[:i] - hi).sum() + np.abs(v[i:] - lo).sum()
            if best is None or err < best[0]: best = (err, i, hi, lo)
        _, i, hi, lo = best
        mid = (hi + lo) / 2
        L = gaussian_filter(a.mean(2), 0.8)
        sharp = float(np.mean(np.hypot(*np.gradient(L))[self.near]))
        r = dict(top=float((b[i - 1] + b[i]) / 2 + 10), white=float(hi), dark=float(lo), contrast=float(hi - lo),
                 agree=float((np.sum(v[:i] > mid) + np.sum(v[i:] < mid)) / len(v)), sharp=sharp)
        r['kind'] = ('brouillard' if sharp < 1.5 else
                     'mer' if r['contrast'] >= 60 and r['agree'] >= 0.85 and r['white'] >= 120 else
                     'douteux' if r['contrast'] >= 30 and r['agree'] >= 0.8 else 'degage')
        return r

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('cam', choices=wc.CAMS)
    ap.add_argument('--from', dest='start', default='')
    a = ap.parse_args()
    cam = wc.CAMS[a.cam]
    meter = Meter(cam)
    out_path = os.path.join(ROOT, 'data', cam['zone'], 'webcam-measures.jsonl')
    done = set()
    if os.path.exists(out_path):
        done = {json.loads(l)['stamp'] for l in open(out_path)}
    dates = sorted(json.loads(get(f"{API}/{cam['id']}/archive-dates?cam={cam['id']}")))
    with open(out_path, 'a') as out:
        for d in dates:
            if d < a.start: continue
            ims = (json.loads(get(f"{API}/{cam['id']}/day/{d}?cam={cam['id']}")) or {}).get('images', [])
            ims = [i for i in ims if i.get('stamp') and i.get('url_1080') and i.get('hour')]
            mins = lambda i: int(i['hour'][:2]) * 60 + int(i['hour'][2:])
            for T in TARGETS:
                c = [i for i in ims if abs(mins(i) - T) <= 20]
                if not c: continue
                im = min(c, key=lambda i: abs(mins(i) - T))
                if im['stamp'] in done: continue
                done.add(im['stamp'])
                r = meter.measure(Image.open(io.BytesIO(get(im['url_1080']))))
                r.update(date=d, hour=im['hour'], stamp=im['stamp'])
                out.write(json.dumps({k: round(v, 2) if isinstance(v, float) else v for k, v in r.items()}) + '\n')
                out.flush()
                time.sleep(0.15)
            print(d, flush=True)

if __name__ == '__main__':
    sys.exit(main())
