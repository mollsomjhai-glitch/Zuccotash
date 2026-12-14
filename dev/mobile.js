const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch();
  for (const [w, h, name] of [[390, 844, 'phone'], [820, 1180, 'tablet']]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: w < 500, hasTouch: w < 500 });
    const p = await ctx.newPage();
    const errs = [];
    p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
    await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle' });
    await p.waitForTimeout(3200);
    const r = await p.evaluate(() => {
      const de = document.documentElement;
      const over = de.scrollWidth > de.clientWidth + 1;
      const box = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; };
      return { overflow: over, scrollW: de.scrollWidth, clientW: de.clientWidth,
        sheet: box('.sheet-panel, #paperScroll'), stage: box('#stageSvg'), transport: box('.transport'), topbar: box('.topbar') };
    });
    console.log(name, JSON.stringify(r), errs.length ? 'ERR ' + errs.join(' | ') : 'clean');
    await p.screenshot({ path: `/tmp/shot-${name}.png` });
    await ctx.close();
  }
  await b.close();
})();
