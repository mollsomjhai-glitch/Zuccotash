const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle' });
  await p.waitForTimeout(3000);
  const dump = async (tag) => {
    const r = await p.evaluate(() => {
      const out = [];
      document.querySelectorAll('#osmd *').forEach(el => {
        const id = el.id || '', cls = el.getAttribute('class') || '';
        if (/cursor/i.test(id) || /cursor/i.test(cls)) {
          out.push({ tag: el.tagName, id, cls, style: el.getAttribute('style'), fill: el.getAttribute('fill'), rect: el.getBoundingClientRect().toJSON() });
        }
      });
      return out;
    });
    console.log(tag, JSON.stringify(r, null, 1));
  };
  await dump('idle');
  await p.click('#btnPlay');
  await p.waitForTimeout(1200);
  await dump('playing');
  await b.close();
})();
