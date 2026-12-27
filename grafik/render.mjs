// Renders pfp.png (1000x1000) and banner.png (1500x500) from the html files.
// Run from this folder: node render.mjs   (needs Playwright: npm i -D playwright && npx playwright install chromium)
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const here = dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch();
for (const [file, w, h] of [['pfp', 1000, 1000], ['banner', 1500, 500]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.goto('file://' + join(here, file + '.html'));
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(here, file + '.png'), clip: { x: 0, y: 0, width: w, height: h } });
  await page.close();
}
await browser.close();
console.log('pfp.png and banner.png written');
