// Webcam panoramique d'un sommet, calée sur le relief : pour chaque pixel du panorama, l'altitude du terrain
// qu'on y voit (data/<zone>/webcam-alt.bin, préparé par tools/webcam-calibration.py). Une mer de nuages dont le
// dessus est à l'altitude h cache tout ce qui est vu plus bas que h : on teinte ces pixels et on trace leur
// contour, puis on fait glisser h jusqu'à ce que le contour suive le bord des nuages sur l'image.

const API = 'https://app.webcam-hd.com/api/webcam';
const SKY = 65535; // pixel au-dessus de l'horizon : jamais caché

const cache = new Map();
async function json(url) {
  if (!cache.has(url)) {
    cache.set(url, fetch(url).then((r) => {
      if (!r.ok) throw new Error(`webcam : HTTP ${r.status}`);
      return r.json();
    }).catch((e) => { cache.delete(url); throw e; }));
  }
  return cache.get(url);
}

/** Jours archivés (AAAA-MM-JJ), du plus récent au plus ancien. */
export const archiveDates = (cam) => json(`${API}/${cam.id}/archive-dates?cam=${cam.id}`).then((d) => (Array.isArray(d) ? d : []));

/** Images d'un jour : { stamp (Date), hour ("0733"), url (1080 px de haut), mega }. */
export async function dayImages(cam, date) {
  const d = await json(`${API}/${cam.id}/day/${date}?cam=${cam.id}`);
  return (d?.images ?? []).map((im) => ({
    stamp: new Date(im.stamp.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z')),
    hour: `${im.hour.slice(0, 2)}:${im.hour.slice(2)}`,
    url: im.url_1080,
    mega: im.url_mega,
  }));
}

const maps = new Map();
/** Carte des altitudes vues par la webcam : { meta, alt (Uint16Array, ligne par ligne) }. */
export function altitudeMap(cam) {
  if (!maps.has(cam.data)) {
    maps.set(cam.data, Promise.all([
      fetch(`${cam.data}.json`).then((r) => r.json()),
      fetch(`${cam.data}-alt.bin`).then((r) => { if (!r.ok) throw new Error(`carte webcam : HTTP ${r.status}`); return r.arrayBuffer(); }),
    ]).then(([meta, buf]) => ({ meta, alt: new Uint16Array(buf) })).catch((e) => { maps.delete(cam.data); throw e; }));
  }
  return maps.get(cam.data);
}

/**
 * Dessine sur `canvas` (taille de la carte) les reliefs cachés par une couche dont le dessus est à `top` m :
 * voile bleuté dessous, liseré clair au bord (là où le relief sort des nuages).
 */
export function drawMask(canvas, map, top, { veil = true } = {}) {
  const { cols, rows } = map.meta.grid;
  if (canvas.width !== cols) canvas.width = cols;
  if (canvas.height !== rows) canvas.height = rows;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(cols, rows);
  const px = img.data, a = map.alt;
  const under = (k) => a[k] !== SKY && a[k] < top;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const k = r * cols + c;
      if (!under(k)) continue;
      // Bord : un voisin visible (relief au-dessus de la couche, pas le ciel).
      const edge = (c > 0 && !under(k - 1) && a[k - 1] !== SKY) || (c < cols - 1 && !under(k + 1) && a[k + 1] !== SKY)
        || (r > 0 && !under(k - cols) && a[k - cols] !== SKY) || (r < rows - 1 && !under(k + cols) && a[k + cols] !== SKY);
      const o = k * 4;
      if (edge) { px[o] = 255; px[o + 1] = 214; px[o + 2] = 90; px[o + 3] = 255; }
      else if (veil) { px[o] = 70; px[o + 1] = 150; px[o + 2] = 255; px[o + 3] = 105; }
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** Altitude vue à une position relative (0–1) du panorama, ou null pour le ciel. */
export function altitudeAt(map, fx, fy) {
  const { cols, rows } = map.meta.grid;
  const c = Math.min(cols - 1, Math.max(0, Math.floor(fx * cols)));
  const r = Math.min(rows - 1, Math.max(0, Math.floor(fy * rows)));
  const v = map.alt[r * cols + c];
  return v === SKY ? null : v;
}

// ---------- Observations (mémorisées sur l'appareil) ----------

const KEY = 'mdn-observations';
export function observations() {
  try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; }
}
export function saveObservation(o) {
  const list = observations().filter((x) => !(x.cam === o.cam && x.stamp === o.stamp));
  list.push(o);
  list.sort((a, b) => b.stamp.localeCompare(a.stamp));
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* stockage indisponible */ }
  return list;
}
export function deleteObservation(cam, stamp) {
  const list = observations().filter((x) => !(x.cam === cam && x.stamp === stamp));
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* stockage indisponible */ }
  return list;
}
