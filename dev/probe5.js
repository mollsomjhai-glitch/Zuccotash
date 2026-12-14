const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  for (const [w,h,tag] of [[390,844,'phone'],[1440,900,'desk']]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: w<500 });
    const p = await ctx.newPage();
    await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle' });
    await p.waitForTimeout(2600);
    const r = await p.evaluate(() => {
      const svg = document.querySelector('#stageSvg');
      const b = svg.getBoundingClientRect();
      const vb = svg.getAttribute('viewBox').split(' ').map(Number);
      return { par: svg.getAttribute('preserveAspectRatio'), vb, box: [Math.round(b.width), Math.round(b.height)], scaleX: b.width/vb[2], scaleY: b.height/vb[3] };
    });
    console.log(tag, JSON.stringify(r));
    await ctx.close();
  }
  await b.close();
})();
