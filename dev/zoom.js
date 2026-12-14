const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await page.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3000);
  await page.click('#btnPlay');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: '/tmp/zoom.png', clip: { x: 20, y: 520, width: 700, height: 300 } });
  await browser.close();
})();
