// World map registration for ECharts from Natural Earth (world-atlas TopoJSON,
// bundled — no network needed). Country names in data are matched leniently.
import { feature } from 'topojson-client';

let ready = null;
const ALIASES = {
  'united states': 'United States of America', usa: 'United States of America', us: 'United States of America', 'u.s.': 'United States of America', america: 'United States of America',
  uk: 'United Kingdom', 'great britain': 'United Kingdom', britain: 'United Kingdom', england: 'United Kingdom',
  russia: 'Russia', 'russian federation': 'Russia', 'south korea': 'South Korea', korea: 'South Korea', 'republic of korea': 'South Korea',
  'north korea': 'North Korea', 'czech republic': 'Czechia', 'ivory coast': "Côte d'Ivoire", "cote d'ivoire": "Côte d'Ivoire",
  'democratic republic of the congo': 'Dem. Rep. Congo', drc: 'Dem. Rep. Congo', 'congo': 'Congo', uae: 'United Arab Emirates',
  'bosnia and herzegovina': 'Bosnia and Herz.', 'dominican republic': 'Dominican Rep.', 'central african republic': 'Central African Rep.',
  'south sudan': 'S. Sudan', 'eswatini': 'eSwatini', swaziland: 'eSwatini', 'north macedonia': 'Macedonia', burma: 'Myanmar',
};

export async function ensureWorldMap(echarts) {
  return (ready ??= (async () => {
    const topo = (await import('world-atlas/countries-110m.json')).default;
    const geo = feature(topo, topo.objects.countries);
    geo.features = geo.features.filter((f) => f.properties.name !== 'Antarctica');
    echarts.registerMap('world', geo);
    const names = new Map(geo.features.map((f) => [f.properties.name.toLowerCase(), f.properties.name]));
    return names;
  })());
}

/** Map a free-form country label to the map's feature name (or null). */
export function matchCountry(names, label) {
  if (!label) return null;
  const k = String(label).trim().toLowerCase();
  if (ALIASES[k]) return ALIASES[k];
  if (names.has(k)) return names.get(k);
  for (const [lk, v] of names) if (lk.startsWith(k) || k.startsWith(lk)) return v;
  return null;
}
