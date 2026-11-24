const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

async function makeIcon() {
  const browserPath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    headless: 'new',
    args: ['--no-sandbox']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 256, height: 256 });
  
  const html = `
    <!DOCTYPE html>
    <html>
      <body style="margin:0;padding:0;background:transparent;overflow:hidden;">
        <svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
          <defs>
            <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="#0068ff" />
              <stop offset="60%" stop-color="#0052cc" />
              <stop offset="100%" stop-color="#050b1e" />
            </linearGradient>
            <linearGradient id="gold" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="#ffd700" />
              <stop offset="100%" stop-color="#d4af37" />
            </linearGradient>
          </defs>
          <rect width="256" height="256" rx="56" fill="url(#bg)" />
          <rect width="248" height="248" x="4" y="4" rx="52" fill="none" stroke="url(#gold)" stroke-width="6" opacity="0.8" />
          <text x="128" y="180" font-family="'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="160" font-weight="900" fill="#ffffff" text-anchor="middle">Z</text>
        </svg>
      </body>
    </html>
  `;
  
  await page.setContent(html);
  const assetsDir = path.join(__dirname, '../electron/assets');
  if (!fs.existsSync(assetsDir)) fs.mkdirSync(assetsDir, { recursive: true });
  const outPath = path.join(assetsDir, 'icon.png');
  await page.screenshot({ path: outPath, omitBackground: true });
  console.log('Icon generated at:', outPath);
  await browser.close();
}

makeIcon().catch(e => console.error(e));
