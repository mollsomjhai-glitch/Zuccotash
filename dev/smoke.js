const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = [];
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2600);

  const read = () => p.evaluate(() => ({
    t: document.querySelector('#timeNow').textContent.trim(),
    play: document.querySelector('#btnPlay').getAttribute('aria-label') || document.querySelector('#btnPlay').className,
    tempo: document.querySelector('#tempoValue').textContent.trim(),
    badge: document.querySelector('#stageBadge').textContent.trim(),
    title: document.querySelector('#pieceTitle').textContent.trim(),
  }));
  console.log('idle', JSON.stringify(await read()));

  await p.click('#btnPlay'); await p.waitForTimeout(1800);
  console.log('play', JSON.stringify(await read()));
  await p.click('#btnPlay'); await p.waitForTimeout(400);
  console.log('pause', JSON.stringify(await read()));

  await p.click('#tempoUp'); await p.click('#tempoUp');
  console.log('tempo', JSON.stringify(await read()));
  await p.click('#tempoDown'); await p.click('#tempoDown'); await p.click('#tempoDown');

  await p.click('#handL'); await p.waitForTimeout(400);
  console.log('handL off', JSON.stringify(await read()));
  await p.click('#handL');

  // scrub to 75%
  const sc = await p.locator('#scrub').boundingBox();
  await p.mouse.move(sc.x + 20, sc.y + sc.height / 2);
  await p.mouse.down();
  await p.mouse.move(sc.x + sc.width * 0.75, sc.y + sc.height / 2, { steps: 8 });
  await p.mouse.up();
  await p.waitForTimeout(500);
  console.log('scrub', JSON.stringify(await read()));

  await p.keyboard.press('Space'); await p.waitForTimeout(600);
  console.log('space', JSON.stringify(await read()));
  await p.keyboard.press('Space');

  await p.setInputFiles('input[type=file]', '/tmp/fixtures/test.mid');
  await p.waitForTimeout(2000);
  console.log('midi', JSON.stringify(await read()));
  await p.click('#btnDemo'); await p.waitForTimeout(2200);
  console.log('back to demo', JSON.stringify(await read()));

  console.log(errs.length ? 'ERRORS: ' + errs.join(' | ') : 'console clean');
  await b.close();
})();
