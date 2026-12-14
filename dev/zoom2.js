const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true });
  const p = await ctx.newPage();
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2800);
  await p.screenshot({ path: '/tmp/stage-phone.png', clip: { x: 15, y: 478, width: 360, height: 232 } });
  await b.close();
})();
