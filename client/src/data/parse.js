// File import: CSV / TSV (PapaParse), Excel .xlsx/.xls (SheetJS), JSON.
import { buildDataset } from './transform.js';

const MAX_ROWS = 200_000;

export async function parseFile(file, { sheet } = {}) {
  const name = file.name.replace(/\.[^.]+$/, '');
  const ext = file.name.split('.').pop().toLowerCase();
  if (file.size > 50 * 1024 * 1024) throw new Error('That file is larger than 50 MB');
  if (['csv', 'tsv', 'txt'].includes(ext)) return parseCSV(await file.text(), name, file.name);
  if (['xlsx', 'xls', 'xlsm', 'ods'].includes(ext)) return parseExcel(await file.arrayBuffer(), name, file.name, sheet);
  if (ext === 'json' || ext === 'geojson') return parseJSON(await file.text(), name, file.name);
  throw new Error('Unsupported file type. Use CSV, Excel (.xlsx/.xls) or JSON.');
}

export async function parseCSV(text, name, source = 'pasted CSV') {
  const Papa = (await import('papaparse')).default;
  const res = Papa.parse(text.trim(), { skipEmptyLines: 'greedy', dynamicTyping: false });
  if (!res.data.length) throw new Error('The file is empty');
  if (res.errors.length && res.data.length < 2) throw new Error(`Couldn’t read the CSV: ${res.errors[0].message}`);
  const [header, ...rows] = res.data;
  return buildDataset({ name, source, header, rows: rows.slice(0, MAX_ROWS) });
}

/** Returns the sheet names of a workbook, for the sheet picker. */
export async function excelSheets(file) {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', bookSheets: true });
  return wb.SheetNames;
}

async function parseExcel(buf, name, source, sheetName) {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(buf, { type: 'array', cellDates: true });
  const sn = sheetName && wb.SheetNames.includes(sheetName) ? sheetName : wb.SheetNames[0];
  const ws = wb.Sheets[sn];
  if (!ws) throw new Error('The workbook has no sheets');
  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: false });
  if (!aoa.length) throw new Error(`Sheet “${sn}” is empty`);
  const [header, ...rows] = aoa;
  const norm = rows.slice(0, MAX_ROWS).map((r) => r.map((v) => (v instanceof Date ? v.toISOString() : v)));
  return buildDataset({ name: wb.SheetNames.length > 1 ? `${name} · ${sn}` : name, source, header, rows: norm });
}

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length < 20 && prefix.split('.').length < 2) flatten(v, key, out);
    else out[key] = Array.isArray(v) ? v.join(', ') : v;
  }
  return out;
}

export function parseJSON(text, name, source = 'JSON') {
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error(`Invalid JSON: ${e.message}`); }
  // Accept: [ {...} ], { data: [ ... ] }, { anyKey: [ ... ] }, GeoJSON FeatureCollection, [[header],[row]...]
  if (data?.type === 'FeatureCollection') data = data.features.map((f) => f.properties || {});
  if (!Array.isArray(data) && data && typeof data === 'object') {
    const arr = Object.values(data).find((v) => Array.isArray(v) && v.length && typeof v[0] === 'object');
    if (arr) data = arr;
    else data = Object.entries(data).map(([key, value]) => (value && typeof value === 'object' ? { key, ...value } : { key, value }));
  }
  if (!Array.isArray(data) || !data.length) throw new Error('JSON must contain an array of records');
  if (Array.isArray(data[0])) { const [header, ...rows] = data; return buildDataset({ name, source, header, rows }); }
  const records = data.slice(0, MAX_ROWS).map((r) => (r && typeof r === 'object' ? flatten(r) : { value: r }));
  const header = [...new Set(records.flatMap((r) => Object.keys(r)))];
  return buildDataset({ name, source, header, rows: records.map((r) => header.map((h) => r[h] ?? null)) });
}
