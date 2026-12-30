import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBrowserClient } from '../browser-client.js';
import { createBrowserBroker } from '../browser.js';

test('browser client forwards page-scoped commands, never a live browser object', async () => {
  const calls: unknown[] = [];
  const client = createBrowserClient({ async browser(command) {
    calls.push(command);
    const op = (command as { op: string }).op;
    return op === 'newPage' ? 2 : op === 'title' ? 'Saved' : null;
  } });
  const page = await client.newPage();
  await page.goto('https://example.com/');
  assert.equal(await page.title(), 'Saved');
  assert.equal(await page.textContent('h1'), null);
  await page.close();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    { op: 'newPage' }, { op: 'goto', page: 2, value: 'https://example.com/' },
    { op: 'title', page: 2 }, { op: 'textContent', page: 2, value: 'h1' }, { op: 'close', page: 2 },
  ]);
});

test('browser options refuse IPs, wildcards, URLs, bad limits and localhost', () => {
  for (const host of ['127.0.0.1', '127.1', '[::1]', 'localhost', 'x.localhost',
    'example.com:123', 'https://example.com', '*.example.com', '10.0.0.0/8']) {
    assert.throws(() => createBrowserBroker({ allowHosts: [host] }), /exact public/);
  }
  assert.throws(() => createBrowserBroker({ maxPages: -1 }), /maxPages/);
  assert.throws(() => createBrowserBroker({ timeoutMs: Infinity }), /timeoutMs/);
});

test('browser broker validates the wire, limits requests and closes without launching Chromium', async () => {
  const broker = createBrowserBroker({});
  await assert.rejects(broker.request(null), /invalid browser request/);
  await assert.rejects(broker.request({ op: 'title', page: 1 }), /unknown browser page/);
  for (let i = 2; i < 512; i++) await assert.rejects(broker.request({}), /unknown browser page/);
  await assert.rejects(broker.request({ op: 'newPage' }), /command limit/);
  await Promise.all([broker.close(), broker.close()]);
  await assert.rejects(broker.request({ op: 'newPage' }), /closed/);
});

const executablePath = process.env.BP_TEST_CHROMIUM;
test('Chromium static fixture has no direct navigation, script execution, or arbitrary RPC', {
  skip: !executablePath, timeout: 45000,
}, async t => {
  const broker = createBrowserBroker({ executablePath, maxPages: 1 });
  t.after(() => broker.close());
  const browser = createBrowserClient({ browser: broker.request });
  const page = await browser.newPage();
  await assert.rejects(browser.newPage(), /page limit/);
  await page.setContent('<title>Invoice</title><h1>Ready</h1><script>document.title="ran"</script>');
  assert.equal(await page.title(), 'Invoice');
  assert.equal(await page.textContent('h1'), 'Ready');
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'https://example.com/']) {
    await assert.rejects(page.goto(url), /denied/);
  }
  await assert.rejects(broker.request({ op: 'evaluate', page: 1 }), /unknown browser operation/);
  await page.close();
  await assert.rejects(page.title(), /unknown browser page/);
});

const target = process.env.BP_TEST_BROWSER_HTTPS;
test('Chromium retrieves a live HTTPS page through the pinned proxy only', {
  skip: !executablePath || !target, timeout: 45000,
}, async t => {
  const url = new URL(target!);
  const broker = createBrowserBroker({ executablePath, allowHosts: [url.hostname] });
  t.after(() => broker.close());
  const page = await createBrowserClient({ browser: broker.request }).newPage();
  for (const blocked of ['https://127.0.0.1/', 'https://denied.invalid/', 'http://' + url.host,
    'https://' + url.hostname + ':123', 'https://x:y@' + url.hostname]) {
    await assert.rejects(page.goto(blocked), /denied/);
  }
  await assert.rejects(page.setContent('<title>fixture</title>'), /offline mode/);
  await page.goto(target!);
  assert((await page.title()).length > 0);
});
