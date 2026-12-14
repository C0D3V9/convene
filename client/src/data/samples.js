// Built-in sample datasets (deterministic, generated on demand) so every chart
// type can be demonstrated without hunting for files.
import { buildDataset } from './transform.js';

function rng(seed) { let s = seed; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }

const REGIONS = ['North America', 'Europe', 'Asia Pacific', 'Latin America', 'Middle East & Africa'];
const PRODUCTS = ['Analytics', 'Cloud', 'Devices', 'Services'];
const CHANNELS = ['Direct', 'Partner', 'Online'];

function sales() {
  const r = rng(11);
  const header = ['Date', 'Region', 'Product', 'Channel', 'Units', 'Revenue', 'Cost', 'Satisfaction'];
  const rows = [];
  for (let m = 0; m < 24; m++) {
    const date = new Date(Date.UTC(2024, m, 1)).toISOString().slice(0, 10);
    for (const reg of REGIONS) for (const p of PRODUCTS) {
      const season = 1 + 0.18 * Math.sin((m / 12) * Math.PI * 2);
      const base = { 'North America': 1.4, Europe: 1.15, 'Asia Pacific': 1.3, 'Latin America': 0.6, 'Middle East & Africa': 0.5 }[reg];
      const units = Math.round((120 + r() * 80) * base * season * (1 + m * 0.02));
      const price = { Analytics: 420, Cloud: 310, Devices: 180, Services: 260 }[p];
      const revenue = Math.round(units * price * (0.9 + r() * 0.2));
      // a few deliberate gaps so the cleaning tools have something to do
      const sat = r() < 0.04 ? '' : (3.4 + r() * 1.5).toFixed(2);
      rows.push([date, reg, p, CHANNELS[Math.floor(r() * 3)], units, revenue, Math.round(revenue * (0.55 + r() * 0.15)), sat]);
    }
  }
  return buildDataset({ name: 'Global sales (2024–2025)', source: 'sample', header, rows });
}

const COUNTRIES = [
  ['United States', 'North America', 331, 25.4, 78.5, 3.6], ['Canada', 'North America', 38, 2.1, 82.3, 5.2], ['Mexico', 'North America', 128, 1.4, 75.1, 3.3],
  ['Brazil', 'Latin America', 214, 1.9, 75.9, 8.0], ['Argentina', 'Latin America', 45, 0.63, 76.8, 6.8], ['Chile', 'Latin America', 19, 0.3, 80.2, 8.2], ['Colombia', 'Latin America', 51, 0.34, 77.3, 10.5],
  ['United Kingdom', 'Europe', 67, 3.1, 81.3, 3.7], ['France', 'Europe', 68, 2.8, 82.5, 7.3], ['Germany', 'Europe', 83, 4.1, 81.1, 3.0], ['Italy', 'Europe', 59, 2.0, 83.5, 8.1], ['Spain', 'Europe', 47, 1.4, 83.3, 12.9], ['Poland', 'Europe', 38, 0.69, 77.6, 2.9], ['Sweden', 'Europe', 10, 0.59, 83.0, 7.5], ['Norway', 'Europe', 5.4, 0.58, 83.2, 3.2], ['Netherlands', 'Europe', 17.6, 0.99, 82.0, 3.5],
  ['Russia', 'Europe', 144, 2.2, 73.2, 3.9], ['Turkey', 'Middle East & Africa', 85, 0.9, 77.7, 10.4], ['Saudi Arabia', 'Middle East & Africa', 36, 1.1, 77.6, 5.6], ['Egypt', 'Middle East & Africa', 109, 0.48, 72.1, 7.3], ['Nigeria', 'Middle East & Africa', 213, 0.48, 55.2, 33.3], ['South Africa', 'Middle East & Africa', 60, 0.4, 64.9, 32.9], ['Kenya', 'Middle East & Africa', 54, 0.11, 67.5, 5.7], ['Morocco', 'Middle East & Africa', 37, 0.13, 77.0, 11.8], ['Algeria', 'Middle East & Africa', 45, 0.19, 77.1, 11.6],
  ['China', 'Asia Pacific', 1412, 17.9, 78.6, 5.2], ['India', 'Asia Pacific', 1408, 3.4, 70.8, 7.3], ['Japan', 'Asia Pacific', 125, 4.2, 84.8, 2.6], ['South Korea', 'Asia Pacific', 52, 1.7, 83.7, 2.9], ['Indonesia', 'Asia Pacific', 276, 1.3, 71.9, 5.9], ['Australia', 'Asia Pacific', 26, 1.7, 84.5, 3.7], ['Vietnam', 'Asia Pacific', 98, 0.41, 75.4, 2.3], ['Thailand', 'Asia Pacific', 70, 0.5, 78.7, 1.0], ['Philippines', 'Asia Pacific', 114, 0.4, 72.1, 2.4],
];
function countries() {
  const header = ['Country', 'Region', 'Population (M)', 'GDP (USD T)', 'Life expectancy', 'Unemployment %'];
  return buildDataset({ name: 'World indicators', source: 'sample', header, rows: COUNTRIES });
}

function traffic() {
  const r = rng(5);
  const header = ['Day', 'Hour', 'Visits', 'Signups', 'Bounce rate'];
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const rows = [];
  for (const d of days) for (let h = 0; h < 24; h++) {
    const work = h >= 8 && h <= 18 ? 1 : 0.35;
    const weekend = d === 'Sat' || d === 'Sun' ? 0.55 : 1;
    const visits = Math.round((200 + 900 * work * weekend * (0.6 + Math.sin((h / 24) * Math.PI) * 0.6)) * (0.85 + r() * 0.3));
    rows.push([d, `${String(h).padStart(2, '0')}:00`, visits, Math.round(visits * (0.02 + r() * 0.03)), +(0.3 + r() * 0.35).toFixed(3)]);
  }
  return buildDataset({ name: 'Website traffic by hour', source: 'sample', header, rows });
}

function team() {
  const r = rng(23);
  const header = ['Employee', 'Team', 'Tenure (years)', 'Projects', 'Hours / week', 'Performance score'];
  const teams = ['Design', 'Engineering', 'Sales', 'Operations'];
  const first = ['Alex', 'Bea', 'Chen', 'Dana', 'Eli', 'Fatima', 'Gus', 'Hana', 'Ivo', 'Jun', 'Kai', 'Lena', 'Milo', 'Nia', 'Omar', 'Pia', 'Raj', 'Sara', 'Theo', 'Uma', 'Vik', 'Wen', 'Yara', 'Zoe'];
  const rows = [];
  for (let i = 0; i < 96; i++) {
    const tenure = +(r() * 12).toFixed(1);
    const projects = Math.round(2 + tenure * 0.8 + r() * 6);
    const hours = Math.round(34 + r() * 14);
    rows.push([`${first[i % first.length]} ${String.fromCharCode(65 + Math.floor(i / first.length))}.`, teams[i % 4], tenure, projects, hours, +(55 + tenure * 2.4 + projects * 0.8 + (r() - 0.5) * 18).toFixed(1)]);
  }
  return buildDataset({ name: 'Team performance', source: 'sample', header, rows });
}

export const SAMPLES = [
  { id: 'sales', name: 'Global sales', desc: '480 rows · revenue by region, product and month', make: sales },
  { id: 'countries', name: 'World indicators', desc: '34 countries · population, GDP, life expectancy (for maps)', make: countries },
  { id: 'traffic', name: 'Website traffic', desc: 'Visits by weekday × hour (for heatmaps)', make: traffic },
  { id: 'team', name: 'Team performance', desc: '96 people · tenure vs. performance (for scatter plots)', make: team },
];
