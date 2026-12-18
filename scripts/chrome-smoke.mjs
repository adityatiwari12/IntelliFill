import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const fixture = await readFile(resolve('tests/fixtures/application.html'));
const server = createServer((_request, response) => {
  response.setHeader('Content-Type', 'text/html');
  response.end(fixture);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({
  executablePath:
    process.env.INTELLIFILL_BROWSER_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-unsafe-extension-debugging'],
  ignoreDefaultArgs: ['--disable-extensions', '--no-startup-window'],
});

try {
  const cdp = await browser.newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: resolve('.output/chrome-mv3') });
  const installed = await cdp.send('Extensions.getExtensions');
  assert(installed.extensions.some((extension) => extension.id === id && extension.enabled));
  const origin = `chrome-extension://${id}`;
  let sequence = 0;
  async function attach(targetId) {
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: false });
    return async function evaluate(expression) {
      const messageId = ++sequence;
      const result = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          cdp.off('Target.receivedMessageFromTarget', listener);
          reject(new Error('Chrome evaluation timed out'));
        }, 100_000);
        function listener(event) {
          if (event.sessionId !== sessionId) return;
          const message = JSON.parse(event.message);
          if (message.id !== messageId) return;
          clearTimeout(timer);
          cdp.off('Target.receivedMessageFromTarget', listener);
          if (message.error || message.result?.exceptionDetails)
            reject(new Error(JSON.stringify(message.error ?? message.result.exceptionDetails)));
          else resolve(message.result.result.value);
        }
        cdp.on('Target.receivedMessageFromTarget', listener);
      });
      await cdp.send('Target.sendMessageToTarget', {
        sessionId,
        message: JSON.stringify({
          id: messageId,
          method: 'Runtime.evaluate',
          params: { expression, awaitPromise: true, returnByValue: true },
        }),
      });
      return result;
    };
  }
  const dashboard = await cdp.send('Target.createTarget', { url: `${origin}/dashboard.html` });
  const evaluate = await attach(dashboard.targetId);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await evaluate('Boolean(globalThis.chrome?.runtime?.id)')) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert(
    await evaluate('Boolean(globalThis.chrome?.runtime?.id)'),
    'Dashboard extension context failed to load',
  );
  const rpc = async (action, ...args) => {
    const result = await evaluate(
      `chrome.runtime.sendMessage(${JSON.stringify({ channel: 'intellifill-ui', action, args })})`,
    );
    assert(result.ok, result.error);
    return result.value;
  };
  const snapshot = await rpc('create', 'local chrome smoke password');
  snapshot.data.onboardingComplete = true;
  snapshot.data.entries.push({
    id: 'chrome-smoke-contact',
    category: 'contact',
    label: 'Test contact',
    values: { email: 'smoke@example.test' },
    description: '',
    aliases: [],
    tags: [],
    profileIds: [],
    sensitivity: 'normal',
    format: '',
    isDefault: true,
    updatedAt: Date.now(),
  });
  await rpc('save', snapshot);
  const webpage = await cdp.send('Target.createTarget', { url });
  const evaluatePage = await attach(webpage.targetId);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await evaluatePage('Boolean(document.querySelector("#email"))')) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert(await evaluatePage('Boolean(document.querySelector("#email"))'), 'Fixture failed to load');
  const tabs = await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] });
  const target = tabs.targetInfos.find((info) => info.url === url);
  assert(target, 'Fixture tab not found');
  await cdp.send('Extensions.triggerAction', { id, targetId: target.targetId });
  const tabId = await evaluate(
    `chrome.tabs.query({}).then(tabs => tabs.find(tab => tab.url === ${JSON.stringify(url)})?.id)`,
  );
  assert(Number.isInteger(tabId), 'Toolbar invocation should grant temporary access');
  const scan = await rpc('scan', tabId);
  const email = scan.fields.find((item) => item.field.name === 'email' && item.field.type === 'email');
  assert.equal(email.status, 'ready');
  const started = performance.now();
  await rpc('semantic', scan.id);
  console.log(`Chrome local semantic matching: ${Math.round(performance.now() - started)} ms`);
  const result = await rpc('fill', scan.id, [
    {
      fieldId: email.field.id,
      entryId: email.candidates[0].entryId,
      key: email.candidates[0].key,
      overwrite: false,
      sensitiveConfirmed: false,
      remember: false,
    },
  ]);
  assert.equal(result[0].ok, true);
  assert.equal(await evaluatePage('document.querySelector("#email").value'), 'smoke@example.test');
  assert.equal(await evaluatePage('document.querySelector("#hidden").value'), '');
  assert.equal(await evaluatePage('document.querySelector("#existing").value'), 'Existing value');
  await rpc('undo', tabId);
  assert.equal(await evaluatePage('document.querySelector("#email").value'), '');
  // Passwordless local vault: it stays available on this device.
  assert.equal((await rpc('status')).unlocked, true);
  console.log(
    'Chrome production manifest, toolbar-granted access, local matching, approved fill and undo passed.',
  );
} finally {
  await browser.close();
  server.close();
}
