const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const logs = [];
  page.on('console', m => logs.push(`${m.type()}: ${m.text()}`));
  page.on('pageerror', e => logs.push(`PAGEERROR: ${e.message}`));
  await page.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3500);
  const info = await page.evaluate(() => ({
    status: document.getElementById('sheetStatus').textContent,
    title: document.getElementById('pieceTitle').textContent,
    total: document.getElementById('timeTotal').textContent,
    osmdSvg: !!document.querySelector('#osmd svg'),
    keys: document.querySelectorAll('#keyboard rect').length,
    viewBox: document.getElementById('stageSvg').getAttribute('viewBox'),
  }));
  console.log(JSON.stringify(info, null, 2));
  console.log('--- console ---');
  console.log(logs.slice(0, 30).join('\n'));
  await page.screenshot({ path: '/tmp/shot-desktop.png' });
  // press play and capture a moment with notes down
  await page.click('#btnPlay');
  await page.waitForTimeout(2600);
  await page.screenshot({ path: '/tmp/shot-playing.png' });
  const playing = await page.evaluate(() => ({
    now: document.getElementById('timeNow').textContent,
    pressed: document.querySelectorAll('#stageSvg rect[opacity="0.92"]').length,
  }));
  console.log(JSON.stringify(playing));
  await browser.close();
})();
