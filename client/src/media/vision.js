// Lazy loaders for the two on-device MediaPipe models.
//  - Selfie segmenter: per-pixel person/background confidence (background removal)
//  - Face landmarker: 478 3D face landmarks incl. iris centres (gaze correction, auto-framing)
// Models are served from /mediapipe (downloaded at install time) with a CDN fallback.
import { FilesetResolver, ImageSegmenter, FaceLandmarker } from '@mediapipe/tasks-vision';

const LOCAL = '/mediapipe';
const CDN_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm';
const MODELS = {
  segmenter: ['selfie_segmenter.tflite', 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite'],
  face: ['face_landmarker.task', 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'],
};

async function exists(url) {
  try { const r = await fetch(url, { method: 'HEAD' }); return r.ok && !(r.headers.get('content-type') || '').includes('text/html'); } catch { return false; }
}

let filesetPromise;
function fileset() {
  return (filesetPromise ??= (async () => {
    const local = await exists(`${LOCAL}/wasm/vision_wasm_internal.wasm`);
    return FilesetResolver.forVisionTasks(local ? `${LOCAL}/wasm` : CDN_WASM);
  })());
}

async function modelPath(key) {
  const [file, cdn] = MODELS[key];
  return (await exists(`${LOCAL}/${file}`)) ? `${LOCAL}/${file}` : cdn;
}

/** Try the GPU delegate first, then CPU (e.g. when WebGL is blocklisted). */
async function create(factory, key, options) {
  const fs = await fileset();
  const modelAssetPath = await modelPath(key);
  for (const delegate of ['GPU', 'CPU']) {
    try {
      return await factory.createFromOptions(fs, { ...options, baseOptions: { modelAssetPath, delegate } });
    } catch (err) {
      if (delegate === 'CPU') throw err;
      console.warn(`[vision] ${key}: GPU delegate unavailable, falling back to CPU`, err);
    }
  }
}

let segmenterPromise, facePromise;
export const loadSegmenter = () => (segmenterPromise ??= create(ImageSegmenter, 'segmenter', {
  runningMode: 'VIDEO', outputCategoryMask: false, outputConfidenceMasks: true,
}).catch((e) => { segmenterPromise = null; throw e; }));

export const loadFaceLandmarker = () => (facePromise ??= create(FaceLandmarker, 'face', {
  runningMode: 'VIDEO', numFaces: 1, minFaceDetectionConfidence: 0.5, minTrackingConfidence: 0.5,
  outputFaceBlendshapes: false, outputFacialTransformationMatrixes: false,
}).catch((e) => { facePromise = null; throw e; }));
