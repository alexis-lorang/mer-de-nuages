#!/usr/bin/env python3
"""Calage d'une webcam panoramique de sommet sur le relief, puis carte des altitudes vues par chaque pixel.

    python3 tools/webcam-calibration.py hohneck            # carte à partir du calage enregistré dans CAMS
    python3 tools/webcam-calibration.py hohneck --fit      # recale la projection sur la ligne de crête de l'image de référence
    python3 tools/webcam-calibration.py hohneck --search   # cherche aussi la position de la caméra (quelques minutes)

Dépendances : numpy, scipy, pillow (pip install numpy scipy pillow). Réseau : data.geopf.fr (relief large, mis en cache
dans tools/.cache/) et l'archive de la webcam (image de référence).

Méthode
- Relief : grille fine de la vue 3D (data/<zone>/terrain.bin, 25 m) complétée par une grille large de 70 km à 100 m
  (RGE ALTI, IGN) pour les crêtes lointaines. Courbure de la Terre et réfraction (k = 0,13) comprises.
- Projection du panorama (image « mega », 6966 × 1670) : x = (az − az0)·fx ; y = y0 + ta·sin az + tb·cos az − fy·el
  (az : azimut dans la grille Lambert 93, el : hauteur angulaire, en degrés ; ta, tb : inclinaison de l'horizon).
- Calage : la ligne de crête de l'image (plus forte baisse de luminosité sous le ciel, dans les secteurs où elle est nette)
  est ajustée à la ligne de crête calculée (moindres carrés robustes). La position de la caméra est choisie pour que
  les crêtes proches (moins de 4 km) tombent sur les contours de l'image.
- Carte : pour chaque case de `step` pixels, l'altitude du relief touché par le rayon (65535 au-dessus de l'horizon ;
  au-delà de 34 km, l'altitude du rayon). Une mer de nuages dont le dessus est à h cache exactement les cases < h.
"""
import argparse, io, json, math, os, sys, urllib.request
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.optimize import least_squares

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, 'tools', '.cache')

CAMS = {
    'hohneck': {
        'zone': 'hohneck',
        'id': 'hotel-hohneck_hohneck',
        'reference': 'https://skol-webcams-archives.s3.fr-par.scw.cloud/archives/hotel-hohneck_hohneck/mega/2026/12/04/hotel-hohneck_hohneck-20261204T103400Z.jpg',
        'size': (6966, 1670),
        # Sommet (config.js) et décalage de la caméra trouvé par --search (m, Lambert 93 ; altitude absolue).
        'summit': (7.0163, 48.0376),
        'offset': (-80.0, -25.0),
        'z': 1368.0,
        # Projection trouvée par --fit : az0, fx, y0, ta, tb (fy = fx).
        'proj': [102.293, 47.647, 457.2, 10.051, -64.645],
        # Secteurs (x de l'image) où la ligne de crête se détache nettement sur le ciel.
        'sky_x': [(2200, 3500), (4800, 6960)],
        'sky_y': (470, 620),
        'step': 5,
    },
}

# ---------- Projection Lambert 93 (comme js/l93.js) ----------
A, E, RAD = 6378137, math.sqrt(0.00669438002290), math.pi / 180
_t = lambda p: math.tan(math.pi / 4 - p / 2) / ((1 - E * math.sin(p)) / (1 + E * math.sin(p))) ** (E / 2)
_m = lambda p: math.cos(p) / math.sqrt(1 - E * E * math.sin(p) ** 2)
P1, P2, P0, L0 = 44 * RAD, 49 * RAD, 46.5 * RAD, 3 * RAD
N = (math.log(_m(P1)) - math.log(_m(P2))) / (math.log(_t(P1)) - math.log(_t(P2)))
F = _m(P1) / (N * _t(P1) ** N)
R0 = A * F * _t(P0) ** N

def l93(lon, lat):
    r = A * F * _t(lat * RAD) ** N
    th = N * (lon * RAD - L0)
    return 700000 + r * math.sin(th), 6600000 + R0 - r * math.cos(th)

# ---------- Relief ----------
def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'Cloud-Chaser/1.0 (calage webcam)'})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()

class Relief:
    def __init__(self, zone, cx, cy, radius=35000, res=100):
        d = os.path.join(ROOT, 'data', zone)
        self.meta = json.load(open(os.path.join(d, 'meta.json')))
        m = self.meta
        self.fine = np.fromfile(os.path.join(d, 'terrain.bin'), dtype='<u2').reshape(m['ny'], m['nx']).astype(np.float32) / 10
        n = int(2 * radius / res) + 1
        self.wx0, self.wy0, self.wres = cx - radius, cy + radius, res
        os.makedirs(CACHE, exist_ok=True)
        f = os.path.join(CACHE, f'{zone}-wide-{radius}-{res}.bil')
        if not os.path.exists(f):
            bb = f'{cx - radius - res / 2:.2f},{cy - radius - res / 2:.2f},{cx + radius + res / 2:.2f},{cy + radius + res / 2:.2f}'
            url = ('https://data.geopf.fr/wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap'
                   '&LAYERS=ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES&STYLES=&CRS=EPSG:2154'
                   f'&BBOX={bb}&WIDTH={n}&HEIGHT={n}&FORMAT=image/x-bil;bits=32')
            open(f, 'wb').write(get(url))
        w = np.fromfile(f, dtype='<f4').reshape(n, n)
        self.wide = np.where((w > -500) & (w < 9000), w, np.nan)

    @staticmethod
    def _bil(G, fi, fj):
        n0, n1 = G.shape
        ok = (fi >= 0) & (fj >= 0) & (fi < n0 - 1) & (fj < n1 - 1)
        i0 = np.clip(fi.astype(int), 0, n0 - 2); j0 = np.clip(fj.astype(int), 0, n1 - 2)
        di, dj = fi - i0, fj - j0
        v = (G[i0, j0] * (1 - dj) + G[i0, j0 + 1] * dj) * (1 - di) + (G[i0 + 1, j0] * (1 - dj) + G[i0 + 1, j0 + 1] * dj) * di
        return np.where(ok, v, np.nan)

    def height(self, x, y):
        b, res = self.meta['bbox'], self.meta['res']
        h = self._bil(self.fine, (b['maxY'] - y) / res, (x - b['minX']) / res)
        hw = self._bil(self.wide, (self.wy0 - y) / self.wres, (x - self.wx0) / self.wres)
        return np.where(np.isnan(h), hw, h)

R = np.concatenate([np.arange(20, 3000, 5), np.arange(3000, 12000, 20), np.arange(12000, 34000, 60)]).astype(float)
CURV = R * R * (1 - 0.13) / (2 * 6371000)

def profile(rel, cx, cy, cz, az):
    """Hauteur angulaire (°) et altitude du relief le long de chaque azimut (°), aux distances R."""
    a = np.radians(az)[:, None]
    h = rel.height(cx + R[None, :] * np.sin(a), cy + R[None, :] * np.cos(a))
    ang = np.degrees(np.arctan2(h - cz - CURV[None, :], R[None, :]))
    return np.where(np.isnan(ang), -90, ang), h

def project(q, az, el):
    az0, fx, y0, ta, tb = q[:5]
    fy = q[5] if len(q) > 5 else fx
    return (az - az0) * fx, y0 + ta * np.sin(np.radians(az)) + tb * np.cos(np.radians(az)) - fy * el

# ---------- Calage ----------
def image_skyline(img, cam):
    L = gaussian_filter(np.asarray(img.convert('L'), dtype=float), 1.2)
    gy = np.gradient(L, axis=0)
    y0, y1 = cam['sky_y']
    xs = np.concatenate([np.arange(a, b, 6) for a, b in cam['sky_x']])
    k = np.argmin(gy[y0:y1, xs], axis=0)
    strength = -gy[y0 + k, xs]
    keep = strength > 10
    return xs[keep], (y0 + k)[keep].astype(float)

def fit_projection(rel, pos, xs, ys, q0):
    AZ = np.arange(95, 260, 0.05)
    ang, _ = profile(rel, *pos, AZ)
    sky = ang.max(axis=1)
    def resid(q):
        az = q[0] + xs / q[1]
        return project(q, az, np.interp(az, AZ, sky))[1] - ys
    r = least_squares(resid, q0, loss='soft_l1', f_scale=3)
    return r.x, float(np.median(np.abs(r.fun)))

def near_ridges(rel, pos, step=0.05, hmin=900):
    az = np.arange(95, 260, step)
    ang, h = profile(rel, *pos, az)
    rm = np.maximum.accumulate(ang, axis=1)
    vis = np.zeros_like(ang, bool); vis[:, 0] = True; vis[:, 1:] = ang[:, 1:] > rm[:, :-1]
    rr, cc = np.nonzero(vis)
    same = rr[1:] == rr[:-1]
    u, v, row = cc[:-1][same], cc[1:][same], rr[:-1][same]
    m = (R[v] - R[u] > 250) & (R[v] / R[u] > 1.25) & (h[row, u] > hmin) & (R[u] < 4000)
    return az[row[m]], ang[row[m], u[m]]

def edge_score(G, q, az, el):
    x, y = project(q, az, el)
    ok = (x > 0) & (x < G.shape[1] - 1) & (y > 0) & (y < G.shape[0] - 1)
    return float(map_coordinates(G, [y[ok], x[ok]], order=1).mean()) if ok.any() else 0.0

# ---------- Carte des altitudes ----------
def altitude_map(rel, pos, q, size, step):
    W, H = size
    xs = np.arange(0, W, step) + step / 2
    ys = np.arange(0, H, step) + step / 2
    az = q[0] + xs / q[1]
    ang, h = profile(rel, *pos, az)
    rm = np.maximum.accumulate(ang, axis=1)
    out = np.zeros((len(ys), len(xs)), np.uint16)
    fy = q[5] if len(q) > 5 else q[1]
    for k in range(len(xs)):
        el = (q[2] + q[3] * math.sin(math.radians(az[k])) + q[4] * math.cos(math.radians(az[k])) - ys) / fy
        idx = np.searchsorted(rm[k], el)
        hit = idx < len(R)
        ii = np.clip(idx, 0, len(R) - 1)
        far = pos[2] + R[-1] * np.tan(np.radians(el)) - CURV[-1]
        val = np.where(hit, h[k, ii], np.maximum(far, 150))
        out[:, k] = np.where(el >= 0, 65535, np.clip(np.round(val), 0, 65000)).astype(np.uint16)
    return out

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('cam', choices=CAMS)
    ap.add_argument('--fit', action='store_true', help='recaler la projection sur l’image de référence')
    ap.add_argument('--search', action='store_true', help='chercher aussi la position de la caméra')
    a = ap.parse_args()
    cam = CAMS[a.cam]
    sx, sy = l93(*cam['summit'])
    rel = Relief(cam['zone'], sx, sy)
    pos = (sx + cam['offset'][0], sy + cam['offset'][1], cam['z'])
    q = np.array(cam['proj'], float)

    if a.fit or a.search:
        img = Image.open(io.BytesIO(get(cam['reference'])))
        xs, ys = image_skyline(img, cam)
        if a.search:
            L = gaussian_filter(np.asarray(img.convert('L'), dtype=float), 1.5)
            G = gaussian_filter(np.hypot(*np.gradient(L)), 2)
            G /= np.percentile(G, 99)
            best = None
            for dz in (-6, -3, 0, 3, 6):
                for dx in range(-60, 61, 20):
                    for dy in range(-60, 61, 20):
                        p = (pos[0] + dx, pos[1] + dy, pos[2] + dz)
                        qq, med = fit_projection(rel, p, xs, ys, q)
                        if med > 1.6:
                            continue
                        s = edge_score(G, qq, *near_ridges(rel, p))
                        if best is None or s > best[0]:
                            best = (s, p, qq, med)
                print(f'  altitude {pos[2] + dz:.0f} m : meilleur {best[1] if best else "-"}', flush=True)
            _, pos, q, med = best
        else:
            q, med = fit_projection(rel, pos, xs, ys, q)
        print(f'caméra x={pos[0]:.1f} y={pos[1]:.1f} z={pos[2]:.1f} ; projection {np.round(q, 3).tolist()} ; écart médian {med:.2f} px')
        print(f"  offset : ({pos[0] - sx:.1f}, {pos[1] - sy:.1f}), z : {pos[2]:.1f}, proj : {np.round(q, 3).tolist()}")

    m = altitude_map(rel, pos, q, cam['size'], cam['step'])
    out = os.path.join(ROOT, 'data', cam['zone'], 'webcam')
    m.tofile(out + '-alt.bin')
    rows, cols = m.shape
    meta = {
        'cam': cam['id'],
        'image': {'width': cam['size'][0], 'height': cam['size'][1]},
        'grid': {'cols': cols, 'rows': rows, 'step': cam['step']},
        'camera': {'x': round(pos[0], 1), 'y': round(pos[1], 1), 'z': round(pos[2], 1), 'crs': 'EPSG:2154'},
        'projection': {'az0': round(q[0], 4), 'fx': round(q[1], 4), 'y0': round(q[2], 2), 'ta': round(q[3], 2), 'tb': round(q[4], 2)},
        'reference': os.path.basename(cam['reference']),
        'values': 'Uint16, ligne 0 = haut : altitude (m) du relief vu dans la case ; 65535 = au-dessus de l’horizon',
    }
    with open(out + '.json', 'w') as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
        f.write('\n')
    print(f'{out}-alt.bin : {cols} × {rows}')

if __name__ == '__main__':
    sys.exit(main())
