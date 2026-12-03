// Projection Lambert 93 (EPSG:2154) : longitude/latitude WGS84 → mètres.
// Utilisée par le script de préparation du relief et par la vue 3D (placement des villages).
const A = 6378137;
const E = Math.sqrt(0.00669438002290); // GRS80
const RAD = Math.PI / 180;
const t = (phi) => Math.tan(Math.PI / 4 - phi / 2) / ((1 - E * Math.sin(phi)) / (1 + E * Math.sin(phi))) ** (E / 2);
const m = (phi) => Math.cos(phi) / Math.sqrt(1 - E * E * Math.sin(phi) ** 2);
const P1 = 44 * RAD, P2 = 49 * RAD, P0 = 46.5 * RAD, L0 = 3 * RAD;
const N = (Math.log(m(P1)) - Math.log(m(P2))) / (Math.log(t(P1)) - Math.log(t(P2)));
const F = m(P1) / (N * t(P1) ** N);
const R0 = A * F * t(P0) ** N;

export function toL93(lon, lat) {
  const r = A * F * t(lat * RAD) ** N;
  const th = N * (lon * RAD - L0);
  return [700000 + r * Math.sin(th), 6600000 + R0 - r * Math.cos(th)];
}
