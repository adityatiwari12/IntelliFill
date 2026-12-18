import { mkdir, copyFile, access, readFile, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

const root = resolve('public/wasm');
await mkdir(root, { recursive: true });
for (const filename of ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm']) {
  await copyFile(resolve('node_modules/onnxruntime-web/dist', filename), resolve(root, filename));
}
for (const obsolete of [
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm',
]) {
  await unlink(resolve(root, obsolete)).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
}
const model = resolve('public/models/Xenova/all-MiniLM-L6-v2/onnx/model_quantized.onnx');
await access(model);
const digest = createHash('sha256')
  .update(await readFile(model))
  .digest('hex');
if (digest !== 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1') {
  throw new Error('Bundled embedding model failed its SHA-256 integrity check.');
}
