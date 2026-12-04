#!/usr/bin/env python3
"""Webcam « classique » (objectif grand angle, pas un panorama) calée sur le relief : Champ du Feu, vue du chalet.

    python3 tools/webcam-perspective.py champdufeu --map          # carte des altitudes vues (data/<zone>/webcam-cdf-*.npy)
    python3 tools/webcam-perspective.py champdufeu --fit          # recale l'orientation sur les points de crête de CAM['ridge']
    python3 tools/webcam-perspective.py champdufeu --measure      # mesure les archives (reprend là où elle s'était arrêtée)

Caméra : https://www.skaping.com/le-champ-du-feu/chalet, images toutes les 30 min, archives depuis le 25/11/2025
(skaping.s3.gra.io.cloud.ovh.net/le-champ-du-feu/vue-chalet/AAAA/MM/JJ/hd/HH-MM.jpg, 1920 × 1080).
Seule une trouée entre les arbres montre le lointain : Donon, Petit Donon et la crête du Rocher de Mutzig (14 à 18 km),
avec la vallée de la Bruche à leurs pieds.

Modèle : sténopé + distorsion radiale (k1), lacet / tangage / roulis / focale ajustés sur des points de crête relevés à la
main dans l'image du 4/12/2026 9 h (mer de nuages : les crêtes lointaines se détachent nettement) et sur trois repères
(sommet du Donon, Petit Donon, creux de la crête du Mutzig). Écart résiduel ~1 px. La position de la caméra n'est pas
contrainte par des crêtes aussi lointaines : on la place au point 48,403 N / 7,271 E, 10 m au-dessus du sol (bâtiment),
ce qui suffit pour la mesure (une erreur de 200 m en plan ou de 10 m en hauteur décale l'altitude lue de 5 à 15 m).
Les arbres proches (+20 à 30 m sur le relief) cachent le bas de la vallée : la mesure ne lit que la trouée, au-delà de
2,5 km, et ne couvre que 500 à 960 m environ (au-dessus, les sommets sont noyés : « couvert »).

Mesure : comme tools/webcam-measure.py, marche de « blancheur » médiane selon l'altitude du relief vu.
Résultats : data/<zone>/webcam-cdf-measures.jsonl. Jours vérifiés à l'œil : data/<zone>/webcam-cdf-seas.json.
"""
import argparse, datetime as dt, io, json, math, os, sys, time, urllib.error, urllib.request
import importlib.util
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
from scipy.optimize import least_squares

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, 'tools', '.cache')
_spec = importlib.util.spec_from_file_location('wc', os.path.join(ROOT, 'tools', 'webcam-calibration.py'))
wc = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(wc)

CAMS = {
    'champdufeu': {
        'zone': 'bruche',
        'archive': 'https://skaping.s3.gra.io.cloud.ovh.net/le-champ-du-feu/vue-chalet',
        'first': '2025-11-25',
        'times': ['07-30', '08-00', '08-30', '09-00', '09-30', '10-00', '10-30', '11-00', '11-30'],
        'size': (1920, 1080),
        'site': (7.271, 48.403), 'height': 10.0,
        # lacet (° grille L93), tangage, roulis (°), focale (px), k1
        'q': [320.50438, -5.63468, -0.08999, 960.31563, 0.31396],
        # Crête lointaine relevée dans hd 2026-12-04 09:00 (x, y en px).
        'ridge': [(1000, 455.5), (1015, 452.5), (1028, 452.5), (1070, 461), (1083.5, 456.3), (1090, 458.5), (1107, 460.5),
                  (1128, 462.5), (1280, 461.5), (1300, 459.5), (1310, 457.8), (1330, 457), (1340, 457.5), (1355, 458),
                  (1370, 457.8), (1385, 458.5), (1395, 460), (1410, 461), (1430, 460), (1455, 458.5), (1470, 458)],
        # Repères : (x, y) image -> (az min, az max, 'max' | 'min') sur la ligne de crête calculée.
        'marks': [((1018, 452.5), (322, 325, 'max')), ((1083.5, 456.3), (326.8, 328.5, 'max')), ((1410, 461), (345.5, 348, 'min'))],
        # Fenêtre gardée sur disque et mesurée (x0, y0, x1, y1), pas de la carte (px).
        'crop': (600, 300, 1920, 700), 'step': 2,
        # Trouée : colonnes gardées et bord bas (arbres et forêt proches) en fonction de x.
        'gap_x': (1060, 1470),
        'gap_low': ([1060, 1150, 1200, 1250, 1290, 1300, 1420, 1421, 1470], [470, 479, 483, 487, 494, 488, 488, 466, 466]),
    },
}

# ---------- Relief : 20 m sur ±20 km, 100 m sur ±45 km ----------
def _wms(cx, cy, half, res, path):
    n = int(2 * half / res) + 1
    if not os.path.exists(path):
        bb = f'{cx - half - res / 2:.2f},{cy - half - res / 2:.2f},{cx + half + res / 2:.2f},{cy + half + res / 2:.2f}'
        url = ('https://data.geopf.fr/wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap'
               '&LAYERS=ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES&STYLES=&CRS=EPSG:2154'
               f'&BBOX={bb}&WIDTH={n}&HEIGHT={n}&FORMAT=image/x-bil;bits=32')
        os.makedirs(CACHE, exist_ok=True)
        open(path, 'wb').write(wc.get(url))
    g = np.fromfile(path, dtype='<f4').reshape(n, n)
    return np.where((g > -500) & (g < 9000), g, np.nan), cx - half, cy + half

class Relief:
    def __init__(self, name, cx, cy):
        self.f, self.fx0, self.fy0 = _wms(cx, cy, 20000, 20, os.path.join(CACHE, f'{name}-20000-20.bil'))
        self.w, self.wx0, self.wy0 = _wms(cx, cy, 45000, 100, os.path.join(CACHE, f'{name}-45000-100.bil'))

    def height(self, x, y):
        h = wc.Relief._bil(self.f, (self.fy0 - y) / 20, (x - self.fx0) / 20)
        hw = wc.Relief._bil(self.w, (self.wy0 - y) / 100, (x - self.wx0) / 100)
        return np.where(np.isnan(h), hw, h)

R = np.concatenate([np.arange(10, 3000, 5), np.arange(3000, 12000, 20), np.arange(12000, 44000, 50)]).astype(float)
CURV = R * R * (1 - 0.13) / (2 * 6371000)

def profile(rel, cx, cy, cz, az):
    a = np.radians(az)[:, None]
    h = rel.height(cx + R[None, :] * np.sin(a), cy + R[None, :] * np.cos(a))
    ang = np.degrees(np.arctan2(h - cz - CURV[None, :], R[None, :]))
    return np.where(np.isnan(ang), -90, ang), h

def rays(q, u, v, size):
    """Azimut (° grille, 180–540) et hauteur angulaire (°) du rayon de chaque pixel (u, v)."""
    yaw, pitch, roll, f, k1 = q
    x = (u - size[0] / 2) / f; y = -(v - size[1] / 2) / f
    r2 = x * x + y * y; x = x * (1 + k1 * r2); y = y * (1 + k1 * r2)
    cr, sr = math.cos(math.radians(roll)), math.sin(math.radians(roll))
    x, y = cr * x - sr * y, sr * x + cr * y
    Y, P = math.radians(yaw), math.radians(pitch)
    fw = np.array([math.sin(Y) * math.cos(P), math.cos(Y) * math.cos(P), math.sin(P)])
    rt = np.array([math.cos(Y), -math.sin(Y), 0.0])
    up = np.array([-math.sin(Y) * math.sin(P), -math.cos(Y) * math.sin(P), math.cos(P)])
    d = fw + x[..., None] * rt + y[..., None] * up
    az = np.degrees(np.arctan2(d[..., 0], d[..., 1])) % 360
    return np.where(az < 180, az + 360, az), np.degrees(np.arctan2(d[..., 2], np.hypot(d[..., 0], d[..., 1])))

def camera(cam, name):
    cx, cy = wc.l93(*cam['site'])
    rel = Relief(name, cx, cy)
    return rel, (cx, cy, float(rel.height(np.array([cx]), np.array([cy]))[0]) + cam['height'])

def fit(cam, rel, pos):
    AZ = np.arange(300, 370, 0.02)
    sky = profile(rel, *pos, AZ % 360)[0].max(1)
    P = np.array(cam['ridge'], float)
    marks = []
    for (u, v), (a0, a1, kind) in cam['marks']:
        m = (AZ >= a0) & (AZ <= a1)
        marks.append((u, v, AZ[m][(np.argmax if kind == 'max' else np.argmin)(sky[m])]))
    def res(q):
        az, el = rays(q, P[:, 0], P[:, 1], cam['size'])
        r = list((el - np.interp(az, AZ, sky)) * q[3] * math.pi / 180)
        for u, v, a in marks:
            r.append((rays(q, np.array([u]), np.array([v]), cam['size'])[0][0] - a) * q[3] * math.pi / 180)
        return np.array(r)
    best = None
    for k0 in (0, 0.1, 0.2, 0.3):
        r = least_squares(res, [*cam['q'][:4], k0], loss='soft_l1', f_scale=1.5,
                          bounds=([cam['q'][0] - 10, -15, -4, 700, -0.1], [cam['q'][0] + 10, 5, 4, 1400, 0.6]))
        if best is None or r.cost < best.cost: best = r
    return best.x, float(np.median(np.abs(best.fun)))

def altitude_map(cam, rel, pos):
    x0, y0, x1, y1 = cam['crop']; S = cam['step']
    U, V = np.meshgrid(np.arange(x0, x1, S) + S / 2, np.arange(y0, y1, S) + S / 2)
    az, el = rays(np.array(cam['q']), U, V, cam['size'])
    A = np.full(U.shape, 65535, np.uint16); D = np.full(U.shape, np.inf, np.float32)
    for j in range(U.shape[1]):
        ang, h = profile(rel, *pos, np.array([az[:, j].mean() % 360]))
        idx = np.searchsorted(np.maximum.accumulate(ang[0]), el[:, j])
        hit = idx < len(R); ii = np.clip(idx, 0, len(R) - 1)
        A[:, j] = np.where(hit, np.clip(np.round(h[0, ii]), 0, 65000), 65535)
        D[:, j] = np.where(hit, R[ii], np.inf)
    return A, D

# ---------- Mesure ----------
BINS = np.arange(500, 1020, 20)

class Meter:
    def __init__(self, cam, A, D):
        x0, y0, x1, y1 = cam['crop']; S = cam['step']
        U, V = np.meshgrid(np.arange(x0, x1, S) + S / 2, np.arange(y0, y1, S) + S / 2)
        self.shape = A.shape
        self.A = A.astype(float)
        g0, g1 = cam['gap_x']
        self.ground = (A < 65000) & (D > 2500) & (D < 25000) & (U >= g0) & (U <= g1) & (V < np.interp(U, *cam['gap_low']))
        self.ridge = (U > g0) & (U < g1) & (V > 440) & (V < 470)

    def measure(self, crop):
        a = np.asarray(crop.convert('RGB').resize(self.shape[::-1], Image.BILINEAR), float)
        W = a.mean(2) - 1.5 * (a.max(2) - a.min(2))
        idx = np.digitize(self.A[self.ground], BINS) - 1
        w = W[self.ground]
        curve = np.array([np.median(w[idx == k]) if (idx == k).sum() > 15 else np.nan for k in range(len(BINS))])
        ok = ~np.isnan(curve); b, v = BINS[ok], curve[ok]
        best = None
        for i in range(2, len(b) - 1):
            hi, lo = np.median(v[:i]), np.median(v[i:])
            err = np.abs(v[:i] - hi).sum() + np.abs(v[i:] - lo).sum()
            if best is None or err < best[0]: best = (err, i, hi, lo)
        _, i, hi, lo = best
        mid = (hi + lo) / 2
        L = gaussian_filter(a.mean(2), 0.8)
        r = dict(top=float((b[i - 1] + b[i]) / 2 + 10), white=float(hi), dark=float(lo), contrast=float(hi - lo),
                 agree=float((np.sum(v[:i] > mid) + np.sum(v[i:] < mid)) / len(v)),
                 sharp=float(np.hypot(*np.gradient(L))[self.ridge].mean()))
        r['kind'] = ('brouillard' if r['sharp'] < 1.5 else
                     'mer' if r['contrast'] >= 60 and r['agree'] >= 0.85 and r['white'] >= 120 else
                     'douteux' if r['contrast'] >= 30 and r['agree'] >= 0.8 else 'degage')
        return r

def fetch(cam, day, hm):
    url = f"{cam['archive']}/{day:%Y/%m/%d}/hd/{hm}.jpg"
    for a in range(4):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'Cloud-Chaser/1.0 (mesure mer de nuages)'})
            with urllib.request.urlopen(req, timeout=60) as r:
                im = Image.open(io.BytesIO(r.read())).convert('RGB')
            return im.resize(cam['size']) if im.size != cam['size'] else im
        except urllib.error.HTTPError as e:
            if e.code in (403, 404): return None
            time.sleep(3 * (a + 1))
        except Exception:
            time.sleep(3 * (a + 1))
    return None

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('cam', choices=CAMS)
    ap.add_argument('--fit', action='store_true')
    ap.add_argument('--map', action='store_true')
    ap.add_argument('--measure', action='store_true')
    ap.add_argument('--from', dest='start', default='')
    a = ap.parse_args()
    cam = CAMS[a.cam]
    rel, pos = camera(cam, a.cam)
    base = os.path.join(ROOT, 'data', cam['zone'], f'webcam-{a.cam}')
    if a.fit:
        q, med = fit(cam, rel, pos)
        print('q =', [round(float(x), 5) for x in q], f'écart médian {med:.2f} px')
        cam['q'] = list(q)
    if a.fit or a.map or not os.path.exists(base + '-alt.npy'):
        A, D = altitude_map(cam, rel, pos)
        np.save(base + '-alt.npy', A); np.save(base + '-dist.npy', D.astype(np.float32))
        print('carte', A.shape)
    if a.measure:
        meter = Meter(cam, np.load(base + '-alt.npy'), np.load(base + '-dist.npy'))
        out_path = base + '-measures.jsonl'
        done = {json.loads(l)['stamp'] for l in open(out_path)} if os.path.exists(out_path) else set()
        day = dt.date.fromisoformat(max(a.start, cam['first']))
        with open(out_path, 'a') as out:
            while day <= dt.date.today():
                for hm in cam['times']:
                    stamp = f'{day}T{hm.replace("-", ":")}'
                    if stamp in done: continue
                    im = fetch(cam, day, hm)
                    if im is None: continue
                    r = meter.measure(im.crop(cam['crop']))
                    r['stamp'] = stamp
                    out.write(json.dumps({k: round(v, 2) if isinstance(v, float) else v for k, v in r.items()}) + '\n')
                    out.flush()
                print(day, flush=True)
                day += dt.timedelta(1)

if __name__ == '__main__':
    sys.exit(main())
