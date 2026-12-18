// Drives the built extension through realistic student forms and saves screenshots.
// Usage: node scripts/screenshots.mjs [outputDir]
// Set INTELLIFILL_BROWSER_PATH to a Playwright Chromium build if the bundled one is missing.
import { chromium } from '@playwright/test';
import { mkdtemp, cp, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const out = resolve(process.argv[2] ?? 'test-results/screenshots');
await mkdir(out, { recursive: true });
const pages = {
  '/internship': 'tests/fixtures/internship.html',
  '/hackathon': 'tests/fixtures/gform.html',
  '/questions': 'tests/fixtures/question-form.html',
};
const server = createServer(async (request, response) => {
  const file = pages[new URL(request.url ?? '/', 'http://x').pathname];
  response.setHeader('Content-Type', 'text/html');
  response.end(file ? await readFile(resolve(file)) : 'not found');
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}`;

const directory = await mkdtemp(join(tmpdir(), 'intellifill-shots-'));
const extension = join(directory, 'extension');
await cp(resolve('.output/chrome-mv3'), extension, { recursive: true });
const manifestPath = join(extension, 'manifest.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
manifest.host_permissions = ['http://127.0.0.1/*'];
manifest.content_scripts[0].matches = ['http://127.0.0.1/*'];
await writeFile(manifestPath, JSON.stringify(manifest));

const context = await chromium.launchPersistentContext(join(directory, 'profile'), {
  channel: 'chromium',
  executablePath: process.env.INTELLIFILL_BROWSER_PATH,
  headless: true,
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const shot = async (page, name, fullPage = false) => {
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(out, `${name}.png`), fullPage });
  console.log(`      saved ${name}.png`);
};
/** Press the panel's Done button (the panel lives in a closed shadow root). */
async function closePanel(page) {
  const box = await page.locator('[data-intellifill-panel]').boundingBox();
  await page.mouse.click(box.x + box.width - 40, box.y + box.height - 30);
  await page.locator('[data-intellifill-panel]').waitFor({ state: 'detached' });
}
async function clickPrompt(page) {
  const prompt = page.locator('[data-intellifill-autofill]');
  await prompt.waitFor({ state: 'visible', timeout: 10_000 });
  const box = await prompt.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 28);
  await page.locator('[data-intellifill-panel]').waitFor({ state: 'visible', timeout: 30_000 });
}

try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const workerUrl = new URL(worker.url());
  const origin = `${workerUrl.protocol}//${workerUrl.host}`;
  const dashboard = await context.newPage();
  await dashboard.goto(`${origin}/dashboard.html`);
  await dashboard.waitForFunction(() => Boolean(globalThis.chrome?.runtime?.id));
  // Seed a sample student vault through the same RPC the dashboard uses.
  await dashboard.evaluate(async () => {
    const rpc = async (action, ...args) => {
      const result = await chrome.runtime.sendMessage({ channel: 'intellifill-ui', action, args });
      if (!result.ok) throw new Error(result.error);
      return result.value;
    };
    const snapshot = await rpc('create', '');
    const entry = (category, label, values) => ({
      id: crypto.randomUUID(),
      category,
      label,
      values,
      description: '',
      aliases: [],
      tags: [],
      profileIds: [],
      sensitivity: 'normal',
      format: '',
      isDefault: true,
      updatedAt: Date.now(),
    });
    snapshot.data.onboardingComplete = true;
    snapshot.data.entries.push(
      entry('personal', 'Personal information', {
        firstName: 'Aarav',
        lastName: 'Sharma',
        birthDate: '2004-08-15',
        nationality: 'Indian',
      }),
      entry('contact', 'Contact information', {
        email: 'aarav.sharma@example.com',
        collegeEmail: 'aarav.s@college.example.edu',
        phone: '+919876543210',
      }),
      entry('address', 'Home address', {
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        postalCode: '411001',
      }),
      entry('education', 'B.Tech', {
        institution: 'Example Institute of Technology',
        degree: 'B.Tech',
        specialisation: 'Computer Science and Engineering',
        graduationDate: '2027-05-31',
        cgpa: '8.7',
      }),
      entry('links', 'Profiles', {
        githubUrl: 'https://github.com/aarav-example',
        linkedinUrl: 'https://www.linkedin.com/in/aarav-example',
      }),
    );
    await rpc('save', snapshot);
  });
  await dashboard.reload();
  await dashboard.getByRole('button', { name: 'Personal Vault', exact: true }).click();
  await shot(dashboard, '01-vault');

  // 1. Internship form: one click.
  const internship = await context.newPage();
  await internship.goto(`${base}/internship`);
  await internship.locator('[data-intellifill-autofill]').waitFor({ state: 'visible', timeout: 10_000 });
  await shot(internship, '02-internship-prompt');
  const started = Date.now();
  await clickPrompt(internship);
  const elapsed = Date.now() - started;
  await shot(internship, '03-internship-filled');
  await shot(internship, '03b-internship-filled-fullpage', true);
  const values = await internship.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('input:not([type=file]),select,textarea')].map((el) => [el.id, el.value]),
    ),
  );
  const expected = {
    fn: 'Aarav Sharma',
    dob: '2004-08-15',
    mob: '+919876543210',
    pem: 'aarav.sharma@example.com',
    cem: 'aarav.s@college.example.edu',
    city: 'Pune',
    country: 'IN',
    col: 'Example Institute of Technology',
    deg: 'B.Tech',
    br: 'Computer Science and Engineering',
    yog: '2027',
    cg: '8.7',
    li: 'https://www.linkedin.com/in/aarav-example',
    gh: 'https://github.com/aarav-example',
  };
  for (const [id, want] of Object.entries(expected))
    check(
      `internship #${id}`,
      values[id] === want,
      values[id] === want ? '' : `got "${values[id]}", want "${want}"`,
    );
  check('internship autofill time', elapsed < 8000, `${elapsed} ms`);

  // 2. User completes what was missing; IntelliFill learns it.
  await closePanel(internship);
  // Real keyboard input, as a person would type it.
  await internship.locator('#gender').focus();
  await internship.keyboard.press('ArrowDown');
  await internship.locator('#why').click();
  await internship.keyboard.type(
    'I enjoy building developer tools and want to learn how your team ships reliable software at scale.',
  );
  await internship.keyboard.press('Tab');
  const toast = internship.locator('[data-intellifill-saved]');
  const learned = await toast.waitFor({ state: 'visible', timeout: 5000 }).then(
    () => true,
    () => false,
  );
  check('learned typed answers (toast shown)', learned);
  await shot(internship, '04-internship-learned');

  // 3. Same site again: everything, including learned answers, in one click.
  const again = await context.newPage();
  await again.goto(`${base}/internship`);
  await clickPrompt(again);
  await shot(again, '05-internship-second-visit', true);
  check(
    'second visit fills gender',
    (await again.inputValue('#gender')) === 'M',
    await again.inputValue('#gender'),
  );
  check(
    'second visit fills "why us"',
    (await again.inputValue('#why')).startsWith('I enjoy building'),
    (await again.inputValue('#why')).slice(0, 30),
  );
  check('never submits', (await again.locator('body').getAttribute('data-submitted')) !== 'true');

  // 4. Question-style job form.
  const questions = await context.newPage();
  await questions.goto(`${base}/questions`);
  await clickPrompt(questions);
  await shot(questions, '06-question-form');
  check('question form name', (await questions.inputValue('#q-name')) === 'Aarav Sharma');
  check('question form email', (await questions.inputValue('#q-email')) === 'aarav.sharma@example.com');

  // 5. Google-Forms-style hackathon form.
  const gform = await context.newPage();
  await gform.goto(`${base}/hackathon`);
  await clickPrompt(gform);
  await shot(gform, '07-gform-filled', true);
  const texts = await gform.locator('input[type=text]').evaluateAll((els) => els.map((el) => el.value));
  check('gform full name', texts[0] === 'Aarav Sharma', texts[0]);
  check('gform email', texts[1] === 'aarav.sharma@example.com', texts[1]);
  check('gform college', texts[2] === 'Example Institute of Technology', texts[2]);
  check('gform whatsapp', texts[3] === '+919876543210', texts[3]);
  check('gform github', texts[4] === 'https://github.com/aarav-example', texts[4]);
  // Learn a div-radio answer, then expect it next time.
  await closePanel(gform);
  await gform.locator('[role=radio][data-value="3rd year"]').click();
  await gform.locator('[role=listbox]').click();
  await gform.locator('[role=option][data-value="M"]').click();
  await gform.waitForTimeout(800);
  const gform2 = await context.newPage();
  await gform2.goto(`${base}/hackathon`);
  await clickPrompt(gform2);
  const year = await gform2
    .locator('[role=radio][aria-checked=true]')
    .getAttribute('data-value')
    .catch(() => null);
  check('gform radio learned and refilled', year === '3rd year', String(year));
  const size = await gform2.locator('[role=option][aria-selected=true]').getAttribute('data-value');
  check('gform dropdown learned and refilled', size === 'M', String(size));
  await shot(gform2, '08-gform-second-visit', true);
} finally {
  await context.close();
  server.close();
  await rm(directory, { recursive: true, force: true });
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${out}`);
  process.exitCode = failed.length ? 1 : 0;
}
