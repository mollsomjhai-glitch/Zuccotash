const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle' });
  await p.waitForTimeout(3000);
  const r = await p.evaluate(() => {
    const pts = [[180, 560], [180, 600], [180, 650], [180, 690]];
    return pts.map(([x, y]) => {
      const el = document.elementFromPoint(x, y);
      if (!el) return { x, y, none: true };
      const cs = getComputedStyle(el);
      return { x, y, tag: el.tagName, id: el.id, cls: el.getAttribute('class'), fill: el.getAttribute('fill'), op: el.getAttribute('opacity'), bg: cs.fill, filter: el.getAttribute('filter') };
    });
  });
  console.log(JSON.stringify(r, null, 1));
  await b.close();
})();
