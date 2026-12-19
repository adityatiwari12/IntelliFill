import { test, expect, chromium } from '@playwright/test';
import { mkdtemp, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('encrypted vault, approved autofill and undo in a real Chromium extension', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'intellifill-e2e-'));
  const extension = join(directory, 'extension');
  await cp(resolve('.output/chrome-mv3'), extension, { recursive: true });
  const manifestPath = join(extension, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  // Restrict the test extension to the local fixture.
  manifest.host_permissions = ['http://127.0.0.1/*'];
  manifest.content_scripts[0].matches = ['http://127.0.0.1/*'];
  await writeFile(manifestPath, JSON.stringify(manifest));
  const fixture = await readFile(resolve('tests/fixtures/application.html'));
  const questions = await readFile(resolve('tests/fixtures/question-form.html'));
  // A second port is a different origin: it stands in for a job board embedding its form on a careers page.
  const boardServer = createServer((_, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end(questions);
  });
  await new Promise<void>((resolve) => boardServer.listen(0, '127.0.0.1', resolve));
  const board = boardServer.address();
  if (!board || typeof board === 'string') throw new Error('Test server failed');
  const careers = `<!doctype html><title>Careers</title><h1>Join us</h1>
    <iframe id="board" src="http://127.0.0.1:${board.port}/questions" style="width:100%;height:1400px;border:0"></iframe>`;
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end(
      request.url?.startsWith('/questions')
        ? questions
        : request.url?.startsWith('/careers')
          ? careers
          : fixture,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server failed');
  const context = await chromium.launchPersistentContext(join(directory, 'profile'), {
    channel: 'chromium',
    executablePath: process.env.INTELLIFILL_BROWSER_PATH,
    headless: true,
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      '--enable-unsafe-extension-debugging',
    ],
  });
  try {
    const serviceWorker =
      context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 15_000 }));
    const extensionUrl = new URL(serviceWorker.url());
    const origin = `${extensionUrl.protocol}//${extensionUrl.host}`;
    const dashboard = await context.newPage();
    dashboard.setDefaultTimeout(12_000);
    await dashboard.goto(`${origin}/dashboard.html`);
    console.log('Extension dashboard loaded');
    await dashboard.getByRole('button', { name: 'Get started' }).click();
    await dashboard.getByLabel('First name', { exact: true }).fill('Ada');
    await dashboard.getByLabel('Last name', { exact: true }).fill('Lovelace');
    await dashboard.getByLabel('Email', { exact: true }).fill('ada@example.test');
    await dashboard.getByLabel('GitHub URL', { exact: true }).fill('https://github.com/example');
    await dashboard.getByRole('button', { name: 'Save and continue' }).click();
    await expect(dashboard.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
    console.log('Vault created');
    await dashboard.getByRole('button', { name: 'Personal Vault', exact: true }).click();
    await expect(dashboard.getByLabel('First name', { exact: true })).toHaveValue('Ada');
    await expect(dashboard.getByLabel('Email', { exact: true })).toHaveValue('ada@example.test');
    const webpage = await context.newPage();
    await webpage.goto(`http://127.0.0.1:${address.port}/`);
    // Learning works on a fresh form without pressing Autofill first.
    await expect(webpage.locator('[data-intellifill-autofill]')).toBeVisible();
    await webpage.locator('#college-email').click();
    await webpage.keyboard.type('ada@college.example.edu');
    await webpage.keyboard.press('Tab');
    await webpage.keyboard.type('+919876543210');
    await webpage.keyboard.press('Tab');
    await expect(webpage.locator('[data-intellifill-saved]')).toBeVisible();
    await expect(dashboard.getByLabel('College email', { exact: true })).toHaveValue(
      'ada@college.example.edu',
    );
    await expect(dashboard.getByLabel('Email', { exact: true })).toHaveValue('ada@example.test');
    await expect(dashboard.getByLabel('Phone number', { exact: true })).toHaveValue('+919876543210');
    await webpage.reload();
    console.log('Learned without a scan');
    const tabId = await serviceWorker.evaluate(async (port) => {
      const api = (
        globalThis as unknown as {
          chrome: { tabs: { query: (query: object) => Promise<{ url?: string; id?: number }[]> } };
        }
      ).chrome;
      const tabs = await api.tabs.query({});
      return tabs.find((tab) => tab.url?.includes(`127.0.0.1:${port}`))?.id;
    }, address.port);
    const review = await context.newPage();
    await review.goto(`${origin}/review.html?tab=${tabId}`);
    console.log('Review loaded for tab', tabId);
    await expect(review.getByRole('button', { name: /Fill [1-9]\d* selected fields/ })).toBeEnabled({
      timeout: 10_000,
    });
    const semanticStart = Date.now();
    await review.getByRole('button', { name: 'Find more matches' }).click();
    await expect(
      review.getByText('Additional matching complete. Review the suggested values below.'),
    ).toBeVisible({ timeout: 95_000 });
    console.log(`Local semantic matching completed in ${Date.now() - semanticStart} ms`);
    await review.getByRole('button', { name: /Fill [1-9]\d* selected fields/ }).click();
    await expect(webpage.locator('#first')).toHaveValue('Ada');
    await expect(webpage.locator('#last')).toHaveValue('Lovelace');
    await expect(webpage.locator('#email')).toHaveValue('ada@example.test');
    await expect(webpage.locator('#hidden')).toHaveValue('');
    await expect(webpage.locator('#password')).toHaveValue('');
    await expect(webpage.locator('#existing')).toHaveValue('Existing value');
    await expect(webpage.locator('body')).not.toHaveAttribute('data-submitted', 'true');
    await review.getByRole('button', { name: 'Undo last fill' }).click();
    await expect(webpage.locator('#first')).toHaveValue('');
    await expect(webpage.locator('#email')).toHaveValue('');
    await webpage.getByRole('button', { name: 'Add experience field' }).click();
    await review.getByRole('button', { name: 'Scan current form' }).click();
    await expect(review.getByText('Job title', { exact: true })).toBeVisible();
    await webpage.locator('#school').fill('Example University');
    await webpage.locator('#password').fill('do-not-learn');
    await webpage.locator('#password').blur();
    await expect(dashboard.getByLabel('Institution', { exact: true })).toHaveValue('Example University');
    const nextApplication = await context.newPage();
    await nextApplication.goto(`http://127.0.0.1:${address.port}/`);
    const prompt = nextApplication.locator('[data-intellifill-autofill]');
    await expect(prompt).toBeVisible();
    await expect(nextApplication.locator('#first')).toHaveValue('');
    const bounds = await prompt.boundingBox();
    if (!bounds) throw new Error('Autofill prompt was not visible');
    await nextApplication.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height - 28);
    await expect(nextApplication.locator('#first')).toHaveValue('Ada');
    await expect(nextApplication.locator('#school')).toHaveValue('Example University');
    await expect(nextApplication.locator('#email')).toHaveValue('ada@example.test');
    await expect(nextApplication.locator('#college-email')).toHaveValue('ada@college.example.edu');
    await expect(nextApplication.locator('#password')).toHaveValue('');
    // Review panel opens with the first field that needs attention focused; editing it fills the page.
    await expect(nextApplication.locator('[data-intellifill-panel]')).toBeVisible();
    await expect(nextApplication.locator('[data-intellifill-autofill]')).toHaveCount(0);
    await nextApplication.keyboard.type('01012028');
    await nextApplication.keyboard.press('Tab');
    await expect(nextApplication.locator('input[name="graduationDate"]')).toHaveValue('2028-01-01');
    await expect(nextApplication.locator('body')).not.toHaveAttribute('data-submitted', 'true');
    // Conversational application form: question-style labels and a plain-text email box.
    // A stored resume is attached to upload fields on its own.
    const uploadDocument = async (name: string) => {
      await dashboard.getByRole('button', { name: 'Documents', exact: true }).click();
      await dashboard.locator('input[type="file"]').setInputFiles({
        name,
        mimeType: 'application/pdf',
        buffer: Buffer.from(`%PDF-1.4 ${name}`),
      });
      await expect(dashboard.getByText(name, { exact: true })).toBeVisible();
    };
    await uploadDocument('Ada_Lovelace_Resume.pdf');
    const attachedName = (frame: { locator: (selector: string) => import('@playwright/test').Locator }) =>
      frame.locator('#q-resume').evaluate((input: HTMLInputElement) => input.files?.[0]?.name ?? '');
    const questionForm = await context.newPage();
    await questionForm.goto(`http://127.0.0.1:${address.port}/questions`);
    const questionPrompt = questionForm.locator('[data-intellifill-autofill]');
    await expect(questionPrompt).toBeVisible();
    const questionBounds = await questionPrompt.boundingBox();
    if (!questionBounds) throw new Error('Autofill prompt was not visible');
    await questionForm.mouse.click(
      questionBounds.x + questionBounds.width / 2,
      questionBounds.y + questionBounds.height - 28,
    );
    await expect(questionForm.locator('#q-name')).toHaveValue('Ada Lovelace');
    await expect(questionForm.locator('#q-email')).toHaveValue('ada@example.test');
    await expect(questionForm.locator('#q-phone')).toHaveValue('+919876543210');
    await expect(questionForm.locator('body')).not.toHaveAttribute('data-submitted', 'true');
    await expect.poll(() => attachedName(questionForm)).toBe('Ada_Lovelace_Resume.pdf');
    console.log('Question-style form filled');
    // Form embedded from another site: the top page offers autofill, fills the frame and reviews it.
    const careersPage = await context.newPage();
    await careersPage.goto(`http://127.0.0.1:${address.port}/careers`);
    const embedded = careersPage.frameLocator('#board');
    const careersPrompt = careersPage.locator('[data-intellifill-autofill]');
    await expect(careersPrompt).toBeVisible();
    const careersBounds = await careersPrompt.boundingBox();
    if (!careersBounds) throw new Error('Autofill prompt was not visible');
    await careersPage.mouse.click(
      careersBounds.x + careersBounds.width / 2,
      careersBounds.y + careersBounds.height - 28,
    );
    await expect(embedded.locator('#q-name')).toHaveValue('Ada Lovelace');
    await expect(embedded.locator('#q-email')).toHaveValue('ada@example.test');
    await expect(embedded.locator('#q-phone')).toHaveValue('+919876543210');
    await expect(careersPage.locator('[data-intellifill-panel]')).toBeVisible();
    // Typing in the top-page panel writes into the embedded form.
    await careersPage.keyboard.type('Notice period 30 days');
    await careersPage.keyboard.press('Tab');
    await expect(embedded.locator('#q-notes')).toHaveValue('Notice period 30 days');
    await expect.poll(() => attachedName(embedded)).toBe('Ada_Lovelace_Resume.pdf');
    console.log('Embedded cross-origin form filled');
    // With two resumes IntelliFill does not guess: the review panel asks which one to attach.
    await uploadDocument('Ada_Lovelace_Resume_Data.pdf');
    const secondForm = await context.newPage();
    await secondForm.goto(`http://127.0.0.1:${address.port}/questions`);
    const secondPrompt = secondForm.locator('[data-intellifill-autofill]');
    await expect(secondPrompt).toBeVisible();
    const secondBounds = await secondPrompt.boundingBox();
    if (!secondBounds) throw new Error('Autofill prompt was not visible');
    await secondForm.mouse.click(
      secondBounds.x + secondBounds.width / 2,
      secondBounds.y + secondBounds.height - 28,
    );
    await expect(secondForm.locator('#q-name')).toHaveValue('Ada Lovelace');
    await expect(secondForm.locator('[data-intellifill-panel]')).toBeVisible();
    expect(await attachedName(secondForm)).toBe('');
    // The panel lives in a closed shadow root: reach its chip by keyboard, reading focus from the accessibility tree.
    const cdp = await context.newCDPSession(secondForm);
    const focusedName = async () => {
      const { nodes } = (await cdp.send('Accessibility.getFullAXTree')) as {
        nodes: Array<{
          role?: { value?: string };
          name?: { value?: string };
          properties?: Array<{ name: string; value: { value: unknown } }>;
        }>;
      };
      const node = nodes.find(
        (item) =>
          item.role?.value !== 'RootWebArea' &&
          item.properties?.some((prop) => prop.name === 'focused' && prop.value.value === true),
      );
      return String(node?.name?.value ?? '');
    };
    let reached = false;
    for (let step = 0; step < 40 && !reached; step++) {
      await secondForm.keyboard.press('Tab');
      reached = (await focusedName()) === 'Ada_Lovelace_Resume_Data.pdf';
    }
    expect(reached).toBe(true);
    await secondForm.keyboard.press('Enter');
    await expect.poll(() => attachedName(secondForm)).toBe('Ada_Lovelace_Resume_Data.pdf');
    // The choice is remembered for this site.
    const thirdForm = await context.newPage();
    await thirdForm.goto(`http://127.0.0.1:${address.port}/questions`);
    const thirdPrompt = thirdForm.locator('[data-intellifill-autofill]');
    await expect(thirdPrompt).toBeVisible();
    const thirdBounds = await thirdPrompt.boundingBox();
    if (!thirdBounds) throw new Error('Autofill prompt was not visible');
    await thirdForm.mouse.click(
      thirdBounds.x + thirdBounds.width / 2,
      thirdBounds.y + thirdBounds.height - 28,
    );
    await expect.poll(() => attachedName(thirdForm)).toBe('Ada_Lovelace_Resume_Data.pdf');
    console.log('Resume attached; chosen resume remembered for the site');
    await dashboard.reload();
    await expect(dashboard.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
    await dashboard.getByRole('button', { name: 'Personal Vault', exact: true }).click();
    await expect(dashboard.getByLabel('Institution', { exact: true })).toHaveValue('Example University');
    await dashboard.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(dashboard.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
  } finally {
    await context.close();
    server.close();
    boardServer.close();
    await rm(directory, { recursive: true, force: true });
  }
});
