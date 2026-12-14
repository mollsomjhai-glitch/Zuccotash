const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2500);
  const out = await p.evaluate(() => {
    const svg = document.querySelector('#stageSvg');
    const r = svg.getBoundingClientRect();
    const vb = svg.getAttribute('viewBox').split(' ').map(Number);
    const hands = [...svg.querySelectorAll('g')].filter(g => g.querySelector('path') && g.getAttribute('opacity') !== null);
    const res = { stage: { x: r.x, y: r.y, w: r.width, h: r.height }, vb };
    res.hands = hands.slice(-2).map(g => {
      const paths = [...g.querySelectorAll('path,ellipse')].map(el => {
        const bb = el.getBBox();
        return { t: el.tagName, d: (el.getAttribute('d')||'').slice(0, 20), x: Math.round(bb.x), y: Math.round(bb.y), w: Math.round(bb.width), h: Math.round(bb.height) };
      });
      return { opacity: g.getAttribute('opacity'), paths };
    });
    return res;
  });
  console.log(JSON.stringify(out, null, 1));
  await b.close();
})();
