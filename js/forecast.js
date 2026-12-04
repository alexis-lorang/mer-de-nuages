// Récupération Open-Meteo + calcul de l'indice "mer de nuages".
import { SITES, VALLEYS, MODELS, VIEWS3D, scoreValleys } from './config.js?v=64';
import { toL93 } from './l93.js?v=64';

const LEVELS = [1000, 975, 950, 925, 900, 850, 800, 700];
const WIND_LEVELS = [950, 925, 900, 850];
// Niveaux d'altitude supplémentaires pour le graphique des nuages (jusqu'à ~12 km).
const HIGH_LEVELS = [600, 500, 400, 300, 250, 200];
const SURFACE = ['cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high', 'visibility', 'temperature_2m', 'relative_humidity_2m', 'dew_point_2m', 'wind_speed_10m'];
// Météo au lieu (affichage seulement).
const WEATHER = ['weather_code', 'precipitation', 'cloud_cover', 'wind_gusts_10m', 'wind_direction_10m'];
const DAILY = ['sunrise', 'sunset', 'weather_code', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_sum', 'wind_speed_10m_max', 'wind_gusts_10m_max'];
const ALL_MODELS = MODELS.consensus.ids;
const CACHE_KEY = 'mdn-forecast-v11';
const CACHE_TTL = 30 * 60 * 1000;

function hourlyVars() {
  const v = [...SURFACE, ...WEATHER];
  for (const p of LEVELS) v.push(`cloud_cover_${p}hPa`, `temperature_${p}hPa`, `relative_humidity_${p}hPa`, `geopotential_height_${p}hPa`);
  for (const p of WIND_LEVELS) v.push(`wind_speed_${p}hPa`);
  for (const p of HIGH_LEVELS) v.push(`cloud_cover_${p}hPa`, `geopotential_height_${p}hPa`);
  return v;
}

function locations() {
  return [
    ...SITES.map((s) => ({ key: s.id, lat: s.lat, lon: s.lon })),
    ...Object.entries(VALLEYS).map(([k, v]) => ({ key: k, lat: v.lat, lon: v.lon })),
  ];
}

export async function fetchForecast({ force = false } = {}) {
  if (!force) {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY));
      if (c && Date.now() - c.at < CACHE_TTL) return c;
    } catch { /* cache indisponible */ }
  }
  const locs = locations();
  // Une requête par modèle (une requête unique dépasse le délai du serveur),
  // puis fusion avec des clés suffixées par le modèle.
  let perModel;
  try {
    perModel = await Promise.all(ALL_MODELS.map((m) => fetchModel(locs, m)));
  } catch (e) {
    // Service indisponible : on garde les dernières prévisions connues, même anciennes.
    const old = staleCache();
    if (old) return { ...old, stale: true };
    throw e;
  }
  const raw = {};
  locs.forEach((l, i) => {
    const loc = { elevation: perModel[0][i].elevation, hourly: { time: perModel[0][i].hourly.time }, daily: { time: perModel[0][i].daily.time } };
    ALL_MODELS.forEach((m, k) => {
      for (const part of ['hourly', 'daily']) {
        for (const [key, v] of Object.entries(perModel[k][i][part])) if (key !== 'time') loc[part][`${key}_${m}`] = v;
      }
    });
    raw[l.key] = loc;
  });
  const data = { at: Date.now(), raw };
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
    // Anciennes versions du cache : inutiles une fois la nouvelle enregistrée (place limitée).
    for (const k of ['mdn-forecast-v2', 'mdn-forecast-v3', 'mdn-forecast-v4', 'mdn-forecast-v5', 'mdn-forecast-v6', 'mdn-forecast-v7', 'mdn-forecast-v8', 'mdn-forecast-v9', 'mdn-forecast-v10']) localStorage.removeItem(k);
  } catch { /* quota */ }
  return data;
}

async function fetchModel(locs, model, attempt = 1) {
  const params = new URLSearchParams({
    latitude: locs.map((l) => l.lat).join(','),
    longitude: locs.map((l) => l.lon).join(','),
    hourly: hourlyVars().join(','),
    daily: DAILY.join(','),
    models: model,
    forecast_days: '7',
    timezone: 'Europe/Paris',
  });
  // Délai maximal : en cas de surcharge, Open-Meteo peut laisser une requête en suspens plusieurs minutes.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = JSON.parse(await res.text());
    if (json.error) throw new Error(json.reason);
    return Array.isArray(json) ? json : [json];
  } catch (e) {
    if (e.name === 'AbortError') e = new Error('délai dépassé');
    // Nouvel essai après une pause croissante (le service est parfois surchargé quelques secondes).
    if (attempt < 4) {
      await new Promise((r) => setTimeout(r, 1500 * 2 ** (attempt - 1)));
      return fetchModel(locs, model, attempt + 1);
    }
    throw new Error(`Open-Meteo (${model}) : ${e.message}`);
  } finally {
    clearTimeout(timer);
  }
}

// Dernières prévisions connues, quel que soit leur âge (affichées en attendant les nouvelles).
export function staleCache() {
  // Un cache plus ancien peut ne pas contenir un lieu ajouté depuis : ce lieu s'affichera sans données.
  for (const key of [CACHE_KEY, 'mdn-forecast-v10']) {
    try {
      const c = JSON.parse(localStorage.getItem(key));
      if (c?.raw) return c;
    } catch { /* cache illisible */ }
  }
  return null;
}

// ---------- Profils verticaux ----------

const pick = (obj, name, model) => obj[`${name}_${model}`] ?? obj[name];

function buildProfiles(loc, model) {
  const h = loc.hourly;
  const n = h.time.length;
  const ground = loc.elevation ?? 0;
  const out = [];
  for (let i = 0; i < n; i++) {
    const levels = [];
    for (const p of LEVELS) {
      const z = pick(h, `geopotential_height_${p}hPa`, model)?.[i];
      const cc = pick(h, `cloud_cover_${p}hPa`, model)?.[i];
      const t = pick(h, `temperature_${p}hPa`, model)?.[i];
      if (z == null || cc == null || t == null) continue;
      levels.push({
        p, z, cc, t,
        rh: pick(h, `relative_humidity_${p}hPa`, model)?.[i],
        ws: WIND_LEVELS.includes(p) ? pick(h, `wind_speed_${p}hPa`, model)?.[i] : null,
      });
    }
    levels.sort((a, b) => a.z - b.z);
    const sfc = {};
    for (const k of SURFACE) sfc[k] = pick(h, k, model)?.[i];
    out.push(levels.length ? { levels, sfc, ground } : null);
  }
  // Brouillard (visibilité) retenu seulement s'il dure : une heure isolée est souvent un artefact du modèle.
  const vis = pick(h, 'visibility', model) ?? [];
  out.forEach((o, i) => {
    if (!o || vis[i] == null) return;
    o.sfc.fogVis = Math.max(vis[i], Math.min(vis[i - 1] ?? Infinity, vis[i + 1] ?? Infinity));
  });
  return out;
}

function interp(levels, z, key) {
  const pts = levels.filter((l) => l[key] != null);
  if (!pts.length) return null;
  if (z <= pts[0].z) return pts[0][key];
  for (let i = 1; i < pts.length; i++) {
    if (z <= pts[i].z) {
      const a = pts[i - 1], b = pts[i];
      return a[key] + ((z - a.z) / (b.z - a.z)) * (b[key] - a[key]);
    }
  }
  return pts[pts.length - 1][key];
}

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const round1 = (x) => (x == null || Number.isNaN(x) ? null : Math.round(x * 10) / 10);

// Point de rosée (formule de Magnus).
function dewPoint(t, rh) {
  if (t == null || rh == null || rh <= 0) return null;
  const g = Math.log(rh / 100) + (17.62 * t) / (243.12 + t);
  return (243.12 * g) / (17.62 - g);
}
const lerp01 = (x, x0, x1) => clamp((x - x0) / (x1 - x0), 0, 1);

// Brouillard de vallée diagnostiqué : air presque saturé au sol, inversion juste au-dessus, vent faible.
// Les couvertures nuageuses par niveau ratent souvent ces couches minces (sous le premier niveau de pression).
// Indice plus faible qu'une couche vue par le modèle : couverture plafonnée à 85. Renvoie la couverture et un sommet.
export function fogEstimate(t2m, td2m, wind10m, levels, ground) {
  if (t2m == null || td2m == null) return { cc: 0, top: null };
  const sat = 1 - lerp01(t2m - td2m, 0.5, 2);
  let tMax = -Infinity, zMax = null;
  for (const l of levels) {
    if (l.z > ground && l.z <= ground + 800 && l.t != null && l.t > tMax) { tMax = l.t; zMax = l.z; }
  }
  const inv = Number.isFinite(tMax) ? lerp01(tMax - t2m, 0.5, 2.5) : 0;
  const calm = 1 - lerp01(wind10m ?? 0, 10, 25);
  const cc = Math.round(85 * sat * inv * calm);
  return { cc, top: cc ? Math.min(ground + 200, zMax ?? Infinity) : null };
}

// Les couvertures par niveau (déduites de l'humidité) et le brouillard diagnostiqué voient de l'air humide
// comme un nuage. Si le modèle lui-même ne prévoit ni nuages bas ni visibilité réduite, on les plafonne.
const NATIVE_LOW = 20, NATIVE_VIS = 5000, HUMID_CAP = 30;
const noNativeLow = (low, vis) => (low ?? 0) < NATIVE_LOW && (vis == null || vis > NATIVE_VIS);

// Calage sur les webcams (Hohneck, Champ du Feu, Grand Brézouard ; voir tools/webcam-perspective.py et le README) :
// 128 images de mer de nuages dont le dessus a été mesuré, ~4 500 images sans mer (dégagé ou sommet dans le brouillard)
// sur ~790 matins.
//
// Dessus de la mer : les couvertures par niveau (925, 900, 850 hPa : 450 m d'écart) le plaçaient ~150 m trop bas.
// La base de la couche stable (inversion ou air presque isotherme : moins de 2 °C/km de refroidissement jusqu'au niveau
// suivant) plus 205 m le place sans biais aux trois endroits, à 40–150 m près en médiane selon le lieu.
const STABLE_LAPSE = 2;      // °C/km
const TOP_ABOVE_BASE = 205;  // m

// Base de la couche stable la plus basse au-dessus du fond de vallée (z d'un niveau du modèle), ou null.
function stableBase(levels, ground) {
  for (let i = 0; i + 1 < levels.length; i++) {
    const a = levels[i], b = levels[i + 1];
    if (a.z <= ground || a.z > 2200) continue;
    if (((a.t - b.t) / (b.z - a.z)) * 1000 < STABLE_LAPSE) return a.z;
  }
  return null;
}

// Probabilité de mer de nuages (régression logistique ajustée sur les webcams). Entrées normalisées :
// écart température / point de rosée à 2 m en vallée (/10 °C), humidité maximale sous la couche stable (/100),
// force de l'inversion (/10 °C) et, pour un sommet, nuage au sommet (/100), vent (/50 km/h), marge entre le dessus
// prévu et le sommet (/300 m). Ajustée avec l'agrégation de computeAll (meilleure vallée par modèle, puis le meilleur
// modèle compte double) et validée d'un massif à l'autre (Hohneck ↔ Champ du Feu).
const SEA_VALLEY = { b0: -1.58, spread: -5.53, rh: 2.92, inv: 5.34 };
const SEA_SITE = { b0: -2.24, spread: -3.28, rh: 3.11, summit: -1.58, inv: 2.07, wind: -0.51, gap: 1.57 };
const sigmoid = (z) => 1 / (1 + Math.exp(-z));

// Caractéristiques de la vallée communes à la couche et à l'indice.
function valleyState(vp) {
  const lv = vp.levels.filter((l) => l.z > vp.ground - 20);
  const base = stableBase(lv, vp.ground);
  const t2 = vp.sfc.temperature_2m;
  const td = vp.sfc.dew_point_2m ?? dewPoint(t2, vp.sfc.relative_humidity_2m);
  const spread = t2 != null && td != null ? Math.min(t2 - td, 10) : 5;
  const lim = base ?? vp.ground + 500;
  const rh = Math.max(0, ...lv.filter((l) => l.rh != null && l.z <= lim).map((l) => l.rh));
  const tBase = base == null ? null : interp(lv, base, 't');
  return { lv, base, spread, rh, tBase, top: base == null ? null : base + TOP_ABOVE_BASE };
}

// Couche nuageuse basse dans la vallée : probabilité de mer (0–100, « couverture ») et dessus estimé.
function valleyLayer(vp) {
  const v = valleyState(vp);
  let inv = 0;
  if (v.base != null) {
    const up = [200, 400, 600, 800].map((dz) => interp(v.lv, v.base + dz, 't')).filter((t) => t != null);
    if (up.length) inv = clamp(Math.max(...up) - v.tBase, -5, 10);
  }
  const p = sigmoid(SEA_VALLEY.b0 + SEA_VALLEY.spread * v.spread / 10 + SEA_VALLEY.rh * v.rh / 100 + SEA_VALLEY.inv * inv / 10);
  return { seaCC: Math.round(100 * p), top: v.top };
}

function scoreHour(sp, vp, alt) {
  if (!sp || !vp) return null;
  const v = valleyState(vp);
  const { seaCC } = valleyLayer(vp);

  const summitCC = clamp(interp(sp.levels, alt + 20, 'cc') ?? 0, 0, 100);
  let aboveCC = 0;
  for (const l of sp.levels) if (l.z > alt + 200 && l.z < 3300) aboveCC = Math.max(aboveCC, l.cc);
  aboveCC = Math.max(aboveCC, sp.sfc.cloud_cover_mid ?? 0);
  const high = sp.sfc.cloud_cover_high ?? 0;

  // Inversion : air au-dessus du sommet plus chaud que la base de la couche stable en vallée.
  let dT = null;
  if (v.tBase != null) {
    for (const dz of [0, 150, 300, 500]) {
      const tUp = interp(sp.levels, alt + dz, 't');
      if (tUp != null) dT = Math.max(dT ?? -Infinity, tUp - v.tBase);
    }
  }
  const wind = interp(sp.levels, alt, 'ws') ?? sp.sfc.wind_speed_10m ?? 15;
  const gap = v.top == null ? -300 : clamp(alt - v.top, -300, 600);

  const S = SEA_SITE;
  const score = 100 * sigmoid(S.b0 + S.spread * v.spread / 10 + S.rh * v.rh / 100 + S.summit * summitCC / 100
    + S.inv * clamp(dT ?? 0, -5, 10) / 10 + S.wind * Math.min(wind, 60) / 50 + S.gap * gap / 300);

  // Conditions au sommet (profil interpolé à l'altitude du site) et en vallée (2 m).
  const sT = interp(sp.levels, alt, 't');
  const sRH = clamp(interp(sp.levels, alt, 'rh') ?? NaN, 0, 100);
  const vT = vp.sfc.temperature_2m;
  const vRH = vp.sfc.relative_humidity_2m;
  const met = {
    site: { t: round1(sT), rh: Number.isNaN(sRH) ? null : Math.round(sRH), td: round1(dewPoint(sT, sRH)) },
    valley: { t: round1(vT), rh: vRH == null ? null : Math.round(vRH), td: round1(vp.sfc.dew_point_2m ?? dewPoint(vT, vRH)) },
  };

  return {
    met,
    score: Math.round(clamp(score, 0, 100)),
    seaCC, top: v.top == null ? null : Math.round(v.top),
    summitCC: Math.round(summitCC), aboveCC: Math.round(aboveCC), high: Math.round(high),
    dT: dT == null ? null : Math.round(dT * 10) / 10, wind: Math.round(wind),
  };
}

// ---------- API publique ----------

export function computeAll(data, modelKey) {
  const models = MODELS[modelKey].ids;
  const first = data.raw[SITES.find((s) => data.raw[s.id])?.id];
  const times = first.hourly.time;
  const sunrise = pick(first.daily, 'sunrise', ALL_MODELS[0]);
  const sunset = pick(first.daily, 'sunset', ALL_MODELS[0]);

  const profiles = {};
  for (const m of models) {
    profiles[m] = {};
    for (const [k, loc] of Object.entries(data.raw)) profiles[m][k] = buildProfiles(loc, m);
  }

  // Couche affichée pour chaque lieu : celle de sa vue 3D au droit du sommet (villages de la vallée).
  const series = {};
  const villages = (s) => (VIEWS3D[s.view3d]?.points ?? [])
    .filter((k) => data.raw[k])
    .map((k) => ({ lat: VALLEYS[k].lat, lon: VALLEYS[k].lon, series: (series[k] ??= layerSeries(data, k, modelKey)) }));

  const sites = {};
  for (const s of SITES) {
    const vs = villages(s);
    const hours = times.map((t, i) => {
      const perModel = {};
      for (const m of models) {
        let best = null;
        for (const vk of scoreValleys(s)) {
          const r = scoreHour(profiles[m][s.id]?.[i], profiles[m][vk]?.[i], s.alt);
          if (r && (!best || r.score > best.score)) best = { ...r, valley: vk };
        }
        if (best) perModel[m] = best;
      }
      const vals = Object.values(perModel);
      if (!vals.length) return { time: t, score: null, perModel };
      // Modèles en désaccord : celui qui voit la mer de nuages compte double (pondération du calage).
      const best = vals.reduce((a, r) => (r.score > a.score ? r : a));
      const others = vals.filter((r) => r !== best);
      const avg = Math.round((2 * best.score + others.reduce((a, r) => a + r.score, 0)) / (2 + others.length));
      // Couche affichée : celle du modèle le plus sûr d'en voir une (même règle que layerSeries, donc que la vue 3D).
      const lay = vs.length ? layerAt(vs, s, i) : pickLayer(vals);
      const ref = { ...best, seaCC: lay?.seaCC ?? best.seaCC, top: lay?.top ?? null };
      // Conditions au sommet : moyenne des modèles ; vallée : celle du modèle de référence.
      const mean = (k) => {
        const xs = vals.map((v) => v.met.site[k]).filter((x) => x != null);
        return xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
      };
      const met = { site: { t: mean('t'), rh: mean('rh') == null ? null : Math.round(mean('rh')), td: mean('td') }, valley: ref.met.valley };
      return { time: t, score: avg, perModel, ref, met };
    });
    sites[s.id] = hours;
  }
  return { times, sunrise, sunset, sites, models };
}

function windowIdx(result, from, to) {
  return result.times
    .map((t, i) => ({ t: new Date(t), i }))
    .filter(({ t }) => t >= from && t <= to)
    .map(({ i }) => i);
}

// Fenêtre du matin : lever du soleil -1 h à +2 h.
export const MORNING = { before: 1, after: 2 };
export function morningWindow(result, dayIdx) {
  const sr = new Date(result.sunrise[dayIdx]).getTime();
  return windowIdx(result, new Date(sr - MORNING.before * 3600e3), new Date(sr + MORNING.after * 3600e3));
}

// Fenêtre du soir : coucher du soleil -2 h à +1 h.
export const EVENING = { before: 2, after: 1 };
export function eveningWindow(result, dayIdx) {
  const ss = new Date(result.sunset[dayIdx]).getTime();
  return windowIdx(result, new Date(ss - EVENING.before * 3600e3), new Date(ss + EVENING.after * 3600e3));
}

// Météo au lieu, pour un modèle (en consensus : AROME, plus fin sur la France, complété par ICON).
export function siteWeather(data, siteId, modelKey) {
  const models = modelKey === 'consensus' ? ['meteofrance_seamless', 'icon_seamless'] : MODELS[modelKey].ids;
  const loc = data.raw[siteId];
  if (!loc) return { hourly: [], daily: [] };
  const get = (part, name, i) => {
    for (const m of models) {
      const v = pick(loc[part], name, m)?.[i];
      if (v != null) return v;
    }
    return null;
  };
  const hourly = loc.hourly.time.map((time, i) => ({
    time,
    code: get('hourly', 'weather_code', i),
    t: get('hourly', 'temperature_2m', i),
    rh: get('hourly', 'relative_humidity_2m', i),
    precip: get('hourly', 'precipitation', i),
    cc: get('hourly', 'cloud_cover', i),
    wind: get('hourly', 'wind_speed_10m', i),
    gust: get('hourly', 'wind_gusts_10m', i),
    dir: get('hourly', 'wind_direction_10m', i),
  }));
  const daily = loc.daily.time.map((date, i) => ({
    date,
    code: get('daily', 'weather_code', i),
    tmax: get('daily', 'temperature_2m_max', i),
    tmin: get('daily', 'temperature_2m_min', i),
    precip: get('daily', 'precipitation_sum', i),
    wind: get('daily', 'wind_speed_10m_max', i),
    gust: get('daily', 'wind_gusts_10m_max', i),
  }));
  return { hourly, daily };
}

export function bestInWindow(hours, idxs) {
  let best = null;
  for (const i of idxs) {
    const h = hours[i];
    if (h && h.score != null && (!best || h.score > best.score)) best = { ...h, i };
  }
  return best;
}

export function scoreClass(s) {
  if (s == null) return { key: 'na', label: 'Pas de données' };
  if (s >= 65) return { key: 'top', label: 'Très probable' };
  if (s >= 40) return { key: 'good', label: 'Probable' };
  if (s >= 20) return { key: 'maybe', label: 'Possible' };
  return { key: 'low', label: 'Peu probable' };
}

// Index de l'heure la plus proche de maintenant.
export function nowIndex(result) {
  const now = Date.now();
  let best = 0;
  result.times.forEach((t, i) => {
    if (Math.abs(new Date(t).getTime() - now) < Math.abs(new Date(result.times[best]).getTime() - now)) best = i;
  });
  return best;
}

// Couche basse heure par heure au-dessus d'un village (vue 3D) : sommet et couverture, comme pour l'indice
// mais sans limite de sommet. En consensus : moyenne des modèles (sommet : modèles qui voient une couche).
export const LAYER_MIN_CC = 25;

// Couche retenue quand les modèles diffèrent : celle du modèle qui la voit le plus sûrement (probabilité la plus haute),
// pas la moyenne des dessus (une couche à 500 m et une autre à 1 700 m ne font pas une couche à 1 100 m).
// Sur les mers vues aux webcams : biais −10 à +17 m, écart médian 26 à 120 m selon le lieu.
function pickLayer(rs) {
  const ok = rs.filter((r) => r.top != null && r.seaCC >= LAYER_MIN_CC);
  return ok.length ? ok.reduce((a, r) => (r.seaCC > a.seaCC ? r : a)) : null;
}

// Couche au droit d'un point (le sommet d'un lieu) à l'heure i, entre des villages { lat, lon, series }
// (series = layerSeries) : même pondération que la surface nuageuse de la vue 3D (inverse du carré de la distance,
// + 1,8 km). Le dessus est la moyenne pondérée des villages qui ont une couche au-dessus de leur sol ; la probabilité,
// celle de tous les villages (des villages proches dégagés l'abaissent). Arrondi à 10 m : c'est le chiffre affiché par
// le schéma, le tableau et la vue 3D.
export function layerAt(villages, pt, i) {
  const [x0, y0] = toL93(pt.lon, pt.lat);
  let sw = 0, sc = 0, swt = 0, st = 0;
  for (const v of villages) {
    const r = v.series?.[i];
    if (!r || r.seaCC == null) continue;
    const [x, y] = toL93(v.lon, v.lat);
    const w = 1 / ((x - x0) ** 2 + (y - y0) ** 2 + 1800 ** 2);
    sw += w; sc += w * r.seaCC;
    if (r.top != null && r.top > (r.ground ?? -Infinity) + 15) { swt += w; st += w * r.top; }
  }
  if (!swt) return null;
  return { top: Math.round(st / swt / 10) * 10, seaCC: Math.round(sc / sw) };
}
export function layerSeries(data, key, modelKey) {
  const loc = data.raw[key];
  if (!loc) return null;
  const per = MODELS[modelKey].ids.map((m) => buildProfiles(loc, m));
  return loc.hourly.time.map((time, i) => {
    const rs = per.filter((prof) => prof[i]).map((prof) => valleyLayer(prof[i]));
    const lay = pickLayer(rs);
    const cc = lay ? lay.seaCC : rs.length ? Math.round(rs.reduce((a, r) => a + r.seaCC, 0) / rs.length) : null;
    return { time, ground: loc.elevation ?? null, seaCC: cc, top: lay ? Math.round(lay.top) : null };
  });
}

// Couverture nuageuse par altitude, heure par heure, au-dessus d'un point (lieu ou vallée).
// En consensus : moyenne des modèles niveau par niveau.
export function cloudSection(data, key, modelKey) {
  const loc = data.raw[key];
  if (!loc) return [];
  const h = loc.hourly;
  const models = MODELS[modelKey].ids;
  const ground = loc.elevation ?? 0;
  return h.time.map((time, i) => {
    // Brouillard diagnostiqué, moyenné sur les modèles comme les niveaux.
    let fogCC = 0, fogTop = 0, nf = 0;
    for (const m of models) {
      const lv = LEVELS.map((p) => ({ z: pick(h, `geopotential_height_${p}hPa`, m)?.[i], t: pick(h, `temperature_${p}hPa`, m)?.[i] }))
        .filter((l) => l.z != null && l.t != null);
      const t2 = pick(h, 'temperature_2m', m)?.[i];
      if (t2 == null) continue;
      const fe = fogEstimate(t2, pick(h, 'dew_point_2m', m)?.[i] ?? dewPoint(t2, pick(h, 'relative_humidity_2m', m)?.[i]),
        pick(h, 'wind_speed_10m', m)?.[i], lv, ground);
      const capped = noNativeLow(pick(h, 'cloud_cover_low', m)?.[i], pick(h, 'visibility', m)?.[i]);
      fogCC += capped ? Math.min(fe.cc, HUMID_CAP) : fe.cc; fogTop = Math.max(fogTop, fe.top ?? 0); nf++;
    }
    if (nf) fogCC /= nf;
    const levels = [];
    for (const p of [...LEVELS, ...HIGH_LEVELS]) {
      let z = 0, cc = 0, n = 0;
      for (const m of models) {
        const zz = pick(h, `geopotential_height_${p}hPa`, m)?.[i];
        let c = pick(h, `cloud_cover_${p}hPa`, m)?.[i];
        if (zz == null || c == null) continue;
        // Mêmes plafonds que le score pour les nuages bas (jusqu'à ~2 km).
        if (zz < 2000 && noNativeLow(pick(h, 'cloud_cover_low', m)?.[i], pick(h, 'visibility', m)?.[i])) c = Math.min(c, HUMID_CAP);
        z += zz; cc += c; n++;
      }
      if (n) levels.push({ z: z / n, cc: cc / n });
    }
    if (fogCC >= 20 && fogTop > ground) {
      for (const l of levels) if (l.z <= fogTop) l.cc = Math.max(l.cc, fogCC);
      levels.push({ z: ground, cc: fogCC }, { z: fogTop - 20, cc: fogCC });
    }
    levels.sort((a, b) => a.z - b.z);
    return { time, ground, levels };
  });
}
