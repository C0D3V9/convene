// Copies the MediaPipe WASM runtime out of node_modules and downloads the two
// on-device models used by the AI pipeline, so the app works without a CDN.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(root, 'public', 'mediapipe');
fs.mkdirSync(path.join(pub, 'wasm'), { recursive: true });

const wasmSrc = path.join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
for (const f of fs.readdirSync(wasmSrc)) fs.copyFileSync(path.join(wasmSrc, f), path.join(pub, 'wasm', f));
console.log('✓ MediaPipe wasm runtime copied');

const models = {
  'selfie_segmenter.tflite': 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
  'face_landmarker.task': 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
};
for (const [name, url] of Object.entries(models)) {
  const dest = path.join(pub, name);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1000) { console.log(`✓ ${name} (cached)`); continue; }
  const res = await fetch(url);
  if (!res.ok) { console.warn(`! could not download ${name} (${res.status}); the app will fall back to the CDN at runtime`); continue; }
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  console.log(`✓ ${name} (${(fs.statSync(dest).size / 1e6).toFixed(1)} MB)`);
}
