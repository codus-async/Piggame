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
  const rolling = page.waitForFunction(() => document.querySelector('.pig-dice-stage')?.getAttribute('aria-busy') === 'true');
  await page.getByRole('button', { name: /roll/i }).first().click();
  await rolling;
  await page.waitForTimeout(125);
  await page.locator('.pig-dice-stage').screenshot({ path: 'playwright-bounce-check.png' });
  await page.waitForFunction(() => document.querySelector('.pig-dice-stage')?.getAttribute('aria-busy') === 'false');
  console.log('mid-roll interaction completed');
} finally {
  await browser.close();
}
