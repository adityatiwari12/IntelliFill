import { env, pipeline } from '@huggingface/transformers';
import Dexie, { type Table } from 'dexie';

class EmbeddingCache extends Dexie {
  embeddings!: Table<{ id: string; vector: number[] }, string>;
  constructor() {
    super('intellifill-public-embeddings');
    this.version(1).stores({ embeddings: 'id' });
  }
}
const cache = new EmbeddingCache();
type FeatureExtractor = (
  text: string[],
  options: { pooling: 'mean'; normalize: true },
) => Promise<{ tolist(): unknown }>;
const createExtractor = pipeline as unknown as (
  task: 'feature-extraction',
  model: string,
  options: { dtype: 'q8'; device: 'wasm'; local_files_only: true },
) => Promise<FeatureExtractor>;
let extractor: Promise<FeatureExtractor> | undefined;
const revision = 'minilm-q8-751bff3';
self.onmessage = async (
  event: MessageEvent<{
    inputs: { text: string; canonical: boolean }[];
    modelPath: string;
    wasmPath: string;
  }>,
) => {
  try {
    const { inputs, modelPath, wasmPath } = event.data;
    env.allowLocalModels = true;
    env.allowRemoteModels = false;
    env.localModelPath = modelPath;
    env.useBrowserCache = false;
    if (env.backends.onnx.wasm) {
      env.backends.onnx.wasm.wasmPaths = wasmPath;
      env.backends.onnx.wasm.numThreads = 1;
      env.backends.onnx.wasm.proxy = false;
    }
    const results: number[][] = [];
    for (let start = 0; start < inputs.length; start += 4) {
      const batch = inputs.slice(start, start + 4);
      const vectors = await Promise.all(
        batch.map((input) =>
          input.canonical
            ? cache.embeddings.get(`${revision}:${input.text}`).then((record) => record?.vector)
            : undefined,
        ),
      );
      const missing = batch.map((input, index) => ({ input, index })).filter(({ index }) => !vectors[index]);
      if (missing.length) {
        extractor ??= createExtractor('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
          dtype: 'q8',
          device: 'wasm',
          local_files_only: true,
        });
        const model = await extractor;
        const output = await model(
          missing.map(({ input }) => input.text),
          { pooling: 'mean', normalize: true },
        );
        const embeddings = output.tolist() as number[][];
        for (let i = 0; i < missing.length; i++) {
          const item = missing[i]!,
            vector = embeddings[i]!;
          vectors[item.index] = vector;
          if (item.input.canonical)
            await cache.embeddings.put({ id: `${revision}:${item.input.text}`, vector });
        }
      }
      results.push(...vectors.map((vector) => vector ?? []));
    }
    self.postMessage({ ok: true, value: results });
  } catch {
    self.postMessage({ ok: false, error: 'Bundled semantic model failed; rules remain available.' });
  }
};
