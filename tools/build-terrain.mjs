// Prépare le relief 3D d'une vallée pour la vue « Mer de nuages en 3D ».
// Relief : IGN LiDAR HD (MNT), repli RGE ALTI ; image : orthophoto IGN. Mêmes services que le
// Générateur Cartes (Livre GR20), mais interrogés en Lambert 93 (mètres réels, pas de déformation).
//
//   node tools/build-terrain.mjs bruche
//   node tools/build-terrain.mjs preview donon   (aperçu de la page d'un lieu : carré centré sur le sommet,
//   assez grand pour contenir les villages de sa vallée ; « preview all » pour tous les lieux)
//
// Sorties dans data/<zone>/ : terrain.bin (altitudes en décimètres, Uint16, ligne 0 = nord),
// ortho.jpg et meta.json. Nécessite ImageMagick (`magick`) pour assembler l'orthophoto.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { toL93 } from '../js/l93.js';
import { SITES, VALLEYS, VIEWS3D } from '../js/config.js';

// ImageMagick 7 (`magick`) ou 6 (`convert`).
const MAGICK = (() => { try { execFileSync('magick', ['-version']); return 'magick'; } catch { return 'convert'; } })();

const AREAS = {
  bruche: {
    name: 'Vallée de la Bruche',
    // Du Donon à Urmatt, de Rothau au Rocher de Mutzig.
    west: 7.12, east: 7.37, south: 48.44, north: 48.575,
    res: 25,        // pas de la grille d'altitude (m)
    oversample: 3,  // sous-échantillons moyennés par pas (lisse le LiDAR)
    orthoWidth: 3072,
  },
  dabo: {
    name: 'Dabo, Geissfels et Valsberg',
    // Du Rocher de Dabo au Geissfels et au Col du Valsberg, avec la haute Mossig.
    west: 7.205, east: 7.345, south: 48.622, north: 48.695,
    res: 15,
    oversample: 3,
    orthoWidth: 3072,
  },
  hohneck: {
    name: 'Hohneck',
    // Centré sur le Hohneck : vallée de Munster, Gérardmer, La Bresse, Wildenstein.
    west: 6.86, east: 7.155, south: 47.965, north: 48.105,
    res: 25,
    oversample: 3,
    orthoWidth: 3584,
  },
  zorn: {
    name: 'Haut-Barr et Lutzelbourg',
    // Vallée de la Zorn, de Lutzelbourg à Saverne, et le Haut-Barr au-dessus de la plaine.
    west: 7.225, east: 7.395, south: 48.698, north: 48.762,
    res: 15,
    oversample: 3,
    orthoWidth: 3072,
  },
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WMS = 'https://data.geopf.fr/wms-r/wms';
const DEM = ['IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93', 'ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES'];
const UA = { 'User-Agent': 'Cloud-Chaser/1.0 (preparation locale du relief)' };

const wmsUrl = (layer, b, w, h, format) => `${WMS}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${layer}&STYLES=&CRS=EPSG:2154`
  + `&BBOX=${b.minX.toFixed(2)},${b.minY.toFixed(2)},${b.maxX.toFixed(2)},${b.maxY.toFixed(2)}&WIDTH=${w}&HEIGHT=${h}&FORMAT=${format}`;

async function get(url, expect) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(120_000) });
      const type = res.headers.get('content-type') || '';
      const buf = Buffer.from(await res.arrayBuffer());
      if (res.ok && type.startsWith(expect)) return buf;
      throw new Error(`HTTP ${res.status} ${type} ${buf.toString('utf8', 0, 200)}`);
    } catch (e) {
      if (attempt >= 4) throw e;
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

/** Échantillons d'altitude sur une grille dont les points sont sur les bords de `b`, ligne 0 = nord. */
async function samples(b, nx, ny) {
  const dx = (b.maxX - b.minX) / (nx - 1);
  const dy = (b.maxY - b.minY) / (ny - 1);
  const out = new Float32Array(nx * ny).fill(NaN);
  const B = 2048;
  for (let j0 = 0; j0 < ny; j0 += B) {
    for (let i0 = 0; i0 < nx; i0 += B) {
      const w = Math.min(B, nx - i0), h = Math.min(B, ny - j0);
      // Pixels WMS centrés : bbox décalée d'un demi-pas.
      const bb = { minX: b.minX + (i0 - 0.5) * dx, maxX: b.minX + (i0 + w - 0.5) * dx, maxY: b.maxY - (j0 - 0.5) * dy, minY: b.maxY - (j0 + h - 0.5) * dy };
      for (const layer of DEM) {
        const buf = await get(wmsUrl(layer, bb, w, h, 'image/x-bil;bits=32'), 'image/x-bil');
        let holes = 0;
        for (let r = 0; r < h; r++) {
          for (let c = 0; c < w; c++) {
            const k = (j0 + r) * nx + i0 + c;
            if (!Number.isNaN(out[k])) continue;
            const v = buf.readFloatLE((r * w + c) * 4);
            if (v > -500 && v < 9000) out[k] = v; else holes++;
          }
        }
        process.stdout.write(`  bloc ${i0},${j0} ${layer.split('.')[0]} : ${holes} trous\n`);
        if (!holes) break;
      }
    }
  }
  return out;
}

async function build(id) {
  const a = AREAS[id];
  if (!a) throw new Error(`Zone inconnue : ${id} (${Object.keys(AREAS).join(', ')})`);
  // Rectangle Lambert 93 englobant les coins, arrondi au pas.
  const corners = [[a.west, a.south], [a.west, a.north], [a.east, a.south], [a.east, a.north]].map(([lo, la]) => toL93(lo, la));
  const r = a.res;
  const b = {
    minX: Math.floor(Math.min(...corners.map((c) => c[0])) / r) * r,
    maxX: Math.ceil(Math.max(...corners.map((c) => c[0])) / r) * r,
    minY: Math.floor(Math.min(...corners.map((c) => c[1])) / r) * r,
    maxY: Math.ceil(Math.max(...corners.map((c) => c[1])) / r) * r,
  };
  await buildBox(path.join(ROOT, 'data', id), { id, name: a.name, res: r, oversample: a.oversample, orthoWidth: a.orthoWidth }, b);
}

// Aperçu d'un lieu : carré centré sur le sommet (le cercle affiché y est inscrit). Rayon : village le plus
// éloigné de sa vue 3D + 2 km (au moins 6 km). Environ 640 points de côté, quel que soit le rayon.
async function buildPreview(siteId) {
  const s = SITES.find((x) => x.id === siteId);
  const v = s && VIEWS3D[s.view3d];
  if (!v) throw new Error(`Lieu sans vue 3D : ${siteId}`);
  const [X, Y] = toL93(s.lon, s.lat);
  const far = Math.max(...v.points.map((k) => { const [x, y] = toL93(VALLEYS[k].lon, VALLEYS[k].lat); return Math.hypot(x - X, y - Y); }));
  const R = Math.ceil(Math.max(6000, far + 2000) / 500) * 500;
  const res = Math.max(15, Math.round((2 * R) / 640 / 5) * 5);
  const half = Math.ceil(R / res) * res;
  const cx = Math.round(X / res) * res, cy = Math.round(Y / res) * res;
  const b = { minX: cx - half, maxX: cx + half, minY: cy - half, maxY: cy + half };
  console.log(`Aperçu ${s.name} : rayon ${R / 1000} km, pas ${res} m`);
  await buildBox(path.join(ROOT, 'data', 'preview', siteId), {
    id: `preview-${siteId}`, name: s.name, res, oversample: 3, orthoWidth: 2560,
    extra: { center: { lat: s.lat, lon: s.lon, x: X, y: Y }, radius: R },
  }, b);
}

async function buildBox(out, a, b) {
  const { id, res: r } = a;
  const nx = (b.maxX - b.minX) / r + 1;
  const ny = (b.maxY - b.minY) / r + 1;
  console.log(`${a.name} : ${((b.maxX - b.minX) / 1000).toFixed(1)} × ${((b.maxY - b.minY) / 1000).toFixed(1)} km, grille ${nx} × ${ny}`);

  // Relief sur-échantillonné puis moyenné autour de chaque point.
  const o = a.oversample, half = (o - 1) / 2, s = r / o;
  const sb = { minX: b.minX - half * s, maxX: b.maxX + half * s, minY: b.minY - half * s, maxY: b.maxY + half * s };
  const snx = (nx - 1) * o + o, sny = (ny - 1) * o + o;
  const raw = await samples(sb, snx, sny);
  const elev = new Float32Array(nx * ny);
  let min = Infinity, max = -Infinity;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      let sum = 0, n = 0;
      for (let dj = 0; dj < o; dj++) for (let di = 0; di < o; di++) {
        const v = raw[(j * o + dj) * snx + i * o + di];
        if (!Number.isNaN(v)) { sum += v; n++; }
      }
      const v = n ? sum / n : NaN;
      elev[j * nx + i] = v;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  const dm = new Uint16Array(nx * ny);
  elev.forEach((v, k) => { dm[k] = Number.isNaN(v) ? Math.round(min * 10) : Math.round(v * 10); });

  await fs.mkdir(out, { recursive: true });
  await fs.writeFile(path.join(out, 'terrain.bin'), Buffer.from(dm.buffer));

  // Orthophoto : tuiles WMS de 2048 px assemblées puis réduites.
  const W = b.maxX - b.minX, H = b.maxY - b.minY;
  const tw = 2048;
  const cols = Math.ceil((a.orthoWidth * 1.3) / tw);
  const px = W / (cols * tw); // m par pixel téléchargé
  const rows = Math.ceil(H / (px * tw));
  const tileH = Math.round(H / rows / px);
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ortho-'));
  const files = [];
  for (let rr = 0; rr < rows; rr++) {
    for (let cc = 0; cc < cols; cc++) {
      const tb = { minX: b.minX + (cc * W) / cols, maxX: b.minX + ((cc + 1) * W) / cols, maxY: b.maxY - (rr * H) / rows, minY: b.maxY - ((rr + 1) * H) / rows };
      const f = path.join(tmp, `t_${rr}_${cc}.jpg`);
      await fs.writeFile(f, await get(wmsUrl('HR.ORTHOIMAGERY.ORTHOPHOTOS', tb, tw, tileH, 'image/jpeg'), 'image/jpeg'));
      files.push(f);
      process.stdout.write(`  ortho ${rr},${cc}\n`);
    }
  }
  const oh = Math.round((a.orthoWidth * H) / W);
  const strips = [];
  for (let rr = 0; rr < rows; rr++) strips.push('(', ...files.slice(rr * cols, (rr + 1) * cols), '+append', ')');
  execFileSync(MAGICK, [...strips, '-append', path.join(tmp, 'all.png')]);
  execFileSync(MAGICK, [path.join(tmp, 'all.png'), '-resize', `${a.orthoWidth}x${oh}!`, '-strip', '-interlace', 'JPEG', '-quality', '82', path.join(out, 'ortho.jpg')]);
  await fs.rm(tmp, { recursive: true, force: true });

  const meta = {
    id, name: a.name, crs: 'EPSG:2154', bbox: b, nx, ny, res: r,
    min: Math.round(min * 10) / 10, max: Math.round(max * 10) / 10,
    ortho: { width: a.orthoWidth, height: oh },
    credits: 'Relief et orthophotographie © IGN – LiDAR HD, BD ORTHO®',
    built: new Date().toISOString().slice(0, 10),
    ...a.extra,
  };
  await fs.writeFile(path.join(out, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
  console.log(`Altitudes ${meta.min} → ${meta.max} m. Écrit dans ${path.relative(ROOT, out)}/`);
}

if (process.argv[2] === 'preview') {
  const ids = process.argv[3] === 'all' || !process.argv[3] ? SITES.filter((s) => VIEWS3D[s.view3d]).map((s) => s.id) : [process.argv[3]];
  for (const id of ids) await buildPreview(id);
} else await build(process.argv[2] || 'bruche');
