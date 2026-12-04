// Points d'intérêt, vallées de référence et webcams.
// Coordonnées : OpenStreetMap (Nominatim). Altitudes : OSM / IGN.

export const SITES = [
  {
    id: 'donon',
    name: 'Donon',
    lat: 48.5126, lon: 7.1645, alt: 1009,
    valleys: ['sarrebourg', 'bruche', 'molsheim'],
    chart: ['grandfontaine', 'bruche'],
    view3d: 'bruche',
    note: 'Vue à 360° : plateau lorrain, vallée de la Bruche, plaine d’Alsace au loin.',
  },
  {
    id: 'mutzig',
    name: 'Rocher de Mutzig',
    lat: 48.5494, lon: 7.2398, alt: 1009,
    valleys: ['molsheim', 'bruche', 'wasselonne'],
    chart: ['lutzelhouse', 'bruche'],
    view3d: 'bruche',
    note: 'Point culminant des Vosges du Nord, belle vue sur la plaine et la Bruche.',
  },
  {
    id: 'dabo',
    name: 'Rocher de Dabo',
    lat: 48.6490, lon: 7.2456, alt: 664, labelLeft: true,
    valleys: ['sarrebourg', 'wasselonne'],
    chart: ['sarrebourg'],
    view3d: 'dabo',
    note: 'Belvédère sur le plateau lorrain et le massif du Dabo.',
  },
  {
    id: 'valsberg',
    name: 'Col du Valsberg',
    lat: 48.6511, lon: 7.2943, alt: 650, labelRight: true,
    valleys: ['wasselonne', 'sarrebourg'],
    chart: ['wasselonne'],
    view3d: 'dabo',
    note: 'Col entre Dabo et Obersteigen, vue sur la Mossig et la plaine.',
  },
  {
    id: 'hautbarr',
    name: 'Château du Haut-Barr',
    lat: 48.7247, lon: 7.3383, alt: 460,
    valleys: ['saverne', 'kochersberg'],
    view3d: 'zorn',
    note: '« Œil de l’Alsace » : la mer de nuages doit rester sous ~430 m.',
  },
  {
    id: 'chateau-lutzelbourg',
    name: 'Château de Lutzelbourg',
    lat: 48.7327, lon: 7.2538, alt: 322,
    valleys: ['lutzelbourg', 'saverne'],
    chart: ['lutzelbourg'],
    view3d: 'zorn',
    note: 'Ruines sur un promontoire au-dessus de la vallée de la Zorn : la mer de nuages doit rester sous ~300 m.',
  },
  {
    id: 'hohneck',
    name: 'Hohneck',
    lat: 48.0376, lon: 7.0163, alt: 1363,
    valleys: ['munster', 'labresse', 'gerardmer'],
    chart: ['munster', 'labresse', 'gerardmer'],
    view3d: 'hohneck',
    note: 'Sommet des Hautes-Vosges : vallée de Munster et plaine d’Alsace à l’est, lacs de Gérardmer et La Bresse à l’ouest.',
  },
];

// Vallées prises en compte dans le score : celles du graphique du lieu, sinon ses vallées de référence.
export const scoreValleys = (s) => (s.chart?.length ? s.chart : s.valleys);

// Fonds de vallée / plaines où se forment les stratus et brouillards.
export const VALLEYS = {
  sarrebourg:  { name: 'Plateau lorrain (Sarrebourg)', lat: 48.735, lon: 7.055 },
  bruche:      { name: 'Vallée de la Bruche (Schirmeck)', lat: 48.483, lon: 7.220 },
  molsheim:    { name: 'Plaine d’Alsace (Molsheim)', lat: 48.540, lon: 7.495 },
  wasselonne:  { name: 'Mossig (Wasselonne)', lat: 48.637, lon: 7.448 },
  saverne:     { name: 'Saverne / Zorn', lat: 48.742, lon: 7.365 },
  kochersberg: { name: 'Plaine (Kochersberg)', lat: 48.690, lon: 7.560 },
  grandfontaine: { name: 'Haute Bruche (Grandfontaine)', lat: 48.4933, lon: 7.1617 },
  lutzelhouse: { name: 'Vallée de la Bruche (Lutzelhouse)', lat: 48.5196, lon: 7.2880 },
  lutzelbourg: { name: 'Vallée de la Zorn (Lutzelbourg)', lat: 48.7352, lon: 7.2504 },
  // Villages supplémentaires de la vue 3D (hauteur de la couche le long de la vallée).
  rothau:      { name: 'Vallée de la Bruche (Rothau)', lat: 48.4567, lon: 7.2067 },
  wisches:     { name: 'Vallée de la Bruche (Wisches)', lat: 48.5086, lon: 7.2689 },
  urmatt:      { name: 'Vallée de la Bruche (Urmatt)', lat: 48.5272, lon: 7.3233 },
  haegen:      { name: 'Piémont de Saverne (Haegen)', lat: 48.7145, lon: 7.3400 },
  reinhardsmunster: { name: 'Vallée de la Mossel (Reinhardsmunster)', lat: 48.6766, lon: 7.3178 },
  obersteigen: { name: 'Haute Mossig (Obersteigen)', lat: 48.6419, lon: 7.3086 },
  dabovillage: { name: 'Pays de Dabo (Dabo)', lat: 48.6536, lon: 7.2368 },
  munster:     { name: 'Vallée de Munster (Munster)', lat: 48.0409, lon: 7.1372 },
  labresse:    { name: 'Vallée de la Moselotte (La Bresse)', lat: 48.0066, lon: 6.8767 },
  gerardmer:   { name: 'Lac de Gérardmer (Gérardmer)', lat: 48.0706, lon: 6.8777 },
  metzeral:    { name: 'Vallée de la Fecht (Metzeral)', lat: 48.0129, lon: 7.0712 },
  mittlach:    { name: 'Vallée de la Wormsa (Mittlach)', lat: 48.0037, lon: 7.0312 },
  xonrupt:     { name: 'Vallée de la Vologne (Xonrupt-Longemer)', lat: 48.0813, lon: 6.9267 },
  wildenstein: { name: 'Haute Thur (Wildenstein)', lat: 47.9781, lon: 6.9614 },
  otterswiller: { name: 'Piémont de Saverne (Otterswiller)', lat: 48.7273, lon: 7.3756 },
};

// Vues 3D : relief préparé par `node tools/build-terrain.mjs <zone>` (dossier data/<zone>/),
// villages dont les prévisions donnent la hauteur de la couche, sommets repérés.
export const VIEWS3D = {
  bruche: {
    name: 'Vallée de la Bruche',
    data: 'data/bruche',
    points: ['grandfontaine', 'rothau', 'bruche', 'wisches', 'lutzelhouse', 'urmatt'],
    sites: ['donon', 'mutzig'],
    camera: [9000, 6500, -7500], // depuis l'aval (nord-est), vers le Donon
  },
  dabo: {
    name: 'Dabo, Geissfels et Valsberg',
    data: 'data/dabo',
    points: ['dabovillage', 'reinhardsmunster', 'obersteigen'],
    sites: ['dabo', 'valsberg'],
    landmarks: [{ name: 'Geissfels', lat: 48.6737, lon: 7.2941 }],
    camera: [6500, 4200, 3800], // depuis le sud-est (haute Mossig), vers Dabo
  },
  hohneck: {
    name: 'Hohneck',
    data: 'data/hohneck',
    points: ['munster', 'metzeral', 'mittlach', 'wildenstein', 'labresse', 'gerardmer', 'xonrupt'],
    sites: ['hohneck'],
    camera: [11000, 7500, 3000], // depuis la vallée de Munster (est), vers le Hohneck
  },
  zorn: {
    name: 'Haut-Barr et Lutzelbourg',
    data: 'data/zorn',
    points: ['lutzelbourg', 'saverne', 'haegen', 'otterswiller'],
    sites: ['hautbarr', 'chateau-lutzelbourg'],
    camera: [6500, 3800, 5500], // depuis le sud-est, vers la vallée de la Zorn
  },
};

// Webcams panoramiques au sommet, calées sur le relief (tools/webcam-calibration.py) : on y mesure l'altitude
// réelle du dessus de la mer de nuages. `valley` : village dont la couche prévue sert de comparaison.
export const SUMMIT_CAMS = {
  hohneck: {
    id: 'hotel-hohneck_hohneck',
    name: 'Hôtel du Hohneck',
    page: 'https://app.webcam-hd.com/hotel-hohneck/hohneck',
    live: 'https://app.webcam-hd.com/api/webcam-image/panorama/hotel-hohneck_hohneck/small_hotel-hohneck_hohneck.jpg?config=398',
    data: 'data/hohneck/webcam',
    valley: 'munster',
    // Position de départ du panorama (0–1) : la vallée de Munster.
    start: 0.18,
  },
};

// Webcams Windy (images publiques, timelapse intégrable).
export const WEBCAMS = [
  { id: 1516695655, name: 'Donon (depuis Grandfontaine)', lat: 48.5065, lon: 7.1476 },
  { id: 1668335952, name: 'Dabo › Sud-est', lat: 48.6519, lon: 7.2902 },
  { id: 1516695520, name: 'Tour du Champ du Feu (1099 m)', lat: 48.3930, lon: 7.2698 },
  { id: 1759304403, name: 'Steinbourg › Sud-est', lat: 48.7557, lon: 7.4228 },
  { id: 1615707346, name: 'Aérodrome de Sarrebourg-Buhl', lat: 48.7175, lon: 7.0739 },
  { id: 1688133480, name: 'Ottrott › Sud', lat: 48.4336, lon: 7.4010 },
  { id: 1611407513, name: 'Col de la Charbonnière', lat: 48.3834, lon: 7.2574 },
  { id: 1607109002, name: 'Col de Steige', lat: 48.3638, lon: 7.1998 },
  { id: 1607108427, name: 'Col de Saales', lat: 48.3492, lon: 7.1117 },
  { id: 1607107793, name: 'Col du Hantz', lat: 48.4024, lon: 7.0900 },
  { id: 1607110298, name: 'Col d’Urbeis', lat: 48.3328, lon: 7.1948 },
  { id: 1793893763, name: 'Stutzheim-Offenheim › Ouest', lat: 48.6286, lon: 7.6250 },
];

export const webcamImage = (id, kind = 'current') =>
  `https://imgproxy.windy.com/_/preview/plain/${kind}/${id}/original.jpg?v=2&t=${Math.floor(Date.now() / 300000)}`;
export const webcamPlayer = (id) =>
  `https://webcams.windy.com/webcams/public/embed/player/${id}/day`;

export const meteoblueMeteogram = (s) => {
  const loc = `${s.lat.toFixed(4)}N${s.lon.toFixed(4)}E${s.alt}_Europe%2FParis`;
  return `https://www.meteoblue.com/fr/meteo/widget/meteogram/${loc}?geoloc=fixed&temperature_units=CELSIUS&windspeed_units=KILOMETER_PER_HOUR&precipitation_units=MILLIMETER&forecast_days=5&layout=bright&autowidth=auto`;
};
export const meteobluePage = (s) =>
  `https://www.meteoblue.com/fr/meteo/semaine/${s.lat.toFixed(4)}N${s.lon.toFixed(4)}E${s.alt}_Europe%2FParis`;

export const MODELS = {
  consensus: { label: 'Consensus ICON + Météo-France', ids: ['icon_seamless', 'meteofrance_seamless'] },
  icon_seamless: { label: 'ICON (DWD)', ids: ['icon_seamless'] },
  meteofrance_seamless: { label: 'AROME / ARPEGE (Météo-France)', ids: ['meteofrance_seamless'] },
};
