import { browser } from 'wxt/browser';

let worker: Worker | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
browser.runtime.onMessage.addListener((message, sender, respond) => {
  if (
    sender.id !== browser.runtime.id ||
    sender.tab ||
    message?.channel !== 'intellifill-semantic' ||
    !Array.isArray(message.inputs) ||
    message.inputs.length > 128
  )
    return;
  clearTimeout(idle);
  try {
    if (!worker) worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  } catch {
    respond({ ok: false, error: 'Local model could not start. Basic matching remains available.' });
    return;
  }
  const active = worker;
  const timer = setTimeout(() => {
    active.terminate();
    worker = undefined;
    respond({ ok: false, error: 'Local model timed out.' });
  }, 15_000);
  active.onmessage = (event) => {
    clearTimeout(timer);
    respond(event.data);
    idle = setTimeout(() => {
      active.terminate();
      worker = undefined;
    }, 60_000);
  };
  active.onerror = () => {
    clearTimeout(timer);
    active.terminate();
    worker = undefined;
    respond({ ok: false, error: 'Local model failed to load.' });
  };
  active.postMessage({
    inputs: message.inputs,
    modelPath: new URL('/models/', location.href).href,
    wasmPath: new URL('/wasm/', location.href).href,
  });
  return true;
});
