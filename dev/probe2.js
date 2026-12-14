const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle' });
  await p.waitForTimeout(3000);
  const info = await p.evaluate(() => {
    const svg = document.querySelector('#osmd svg');
    const hits = [];
    svg.querySelectorAll('*').forEach(el => {
      const cs = getComputedStyle(el);
      const f = cs.fill, s = cs.stroke, bg = cs.backgroundColor;
      const g = v => /rgb\(\s*\d+,\s*(1[5-9]\d|2\d\d),\s*\d+\s*\)/.test(v||'');
      if (g(f) || g(s) || g(bg)) {
        hits.push({ tag: el.tagName, id: el.id, cls: el.getAttribute('class'), fill: f, stroke: s, bg, style: el.getAttribute('style'), rect: el.getBoundingClientRect().toJSON() });
      }
    });
    return { count: hits.length, hits: hits.slice(0, 8) };
  });
  console.log(JSON.stringify(info, null, 1));
  await b.close();
})();
