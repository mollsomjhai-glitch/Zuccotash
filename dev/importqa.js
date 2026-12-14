const { chromium } = require('playwright');
const files = ['test.mid','test.musicxml','test.mxl','test.mscx','test.mscz'];
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = [];
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2500);
  for (const f of files) {
    errs.length = 0;
    await p.setInputFiles('#fileInput, input[type=file]', '/tmp/fixtures/' + f);
    await p.waitForTimeout(2200);
    const r = await p.evaluate(() => ({
      title: document.querySelector('#pieceTitle').textContent.trim(),
      meta: document.querySelector('#pieceMeta').textContent.trim(),
      status: document.querySelector('#sheetStatus').textContent.trim(),
      total: document.querySelector('#timeTotal').textContent.trim(),
      osmd: !!document.querySelector('#osmd svg'),
      toast: document.querySelector('#toast')?.textContent.trim() || '',
    }));
    console.log(f, JSON.stringify(r), errs.length ? 'ERR:' + errs.join(' | ') : 'clean');
  }
  await p.screenshot({ path: '/tmp/shot-mscz.png', fullPage: false });
  await b.close();
})();
