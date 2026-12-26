import { chromium } from 'file:///C:/Users/USER/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs';

const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--no-sandbox', '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
try {
  await page.goto('http://localhost:5174', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.pig-dice-canvas[data-ready="true"]');
  const stage = page.locator('.pig-dice-stage');
  const bounds = await stage.boundingBox();
  if (!bounds) throw new Error('Dice stage is not visible');
  const rolling = page.waitForFunction(() => document.querySelector('.pig-dice-stage')?.getAttribute('aria-busy') === 'true');
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 + 120, bounds.y + bounds.height / 2 - 65, { steps: 3 });
  await page.mouse.up();
  await rolling;
  await page.waitForTimeout(125);
  await stage.screenshot({ path: 'playwright-bounce-check.png' });
  await page.waitForFunction(() => document.querySelector('.pig-dice-stage')?.getAttribute('aria-busy') === 'false');
  console.log('mid-roll interaction completed');
} finally {
  await browser.close();
}
