import { chromium } from "@playwright/test";
import path from "node:path";
import { pathToFileURL } from "node:url";

const out = "C:/Users/Marcelo Moura/.gemini/antigravity/brain/37403fef-60a3-497d-aa53-70620036c1bc/scratch";
const url = pathToFileURL(path.resolve("landing/index.html")).href;
const mode = process.argv[2] || "desktop";
const browser = await chromium.launch();
const ctx = await browser.newContext(
  mode === "mobile"
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
    : { viewport: { width: 1440, height: 900 } }
);
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => { if (["error", "warning"].includes(m.type())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on("pageerror", (e) => errors.push("[pageerror] " + e.message));
page.on("requestfailed", (r) => errors.push("[reqfail] " + r.url()));
await page.goto(url, { waitUntil: "load" });
await page.waitForTimeout(2200);

const total = await page.evaluate(() => document.documentElement.scrollHeight);
console.log("pageHeight", total);
const vh = mode === "mobile" ? 844 : 900;
// rolagem gradual para disparar observers
for (let y = 0; y < total; y += Math.round(vh * 0.6)) { await page.evaluate((v) => window.scrollTo(0, v), y); await page.waitForTimeout(140); }
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(600);

const marks = process.argv[3] ? process.argv[3].split(",") : ["inicio", "showcase", "proposta", "camadas", "plataforma", "modulos", "crm", "erp", "ia", "nichos", "seguranca", "planos", "faq", "contato"];
for (const id of marks) {
  await page.evaluate((i) => { const el = document.getElementById(i); window.scrollTo(0, i === "inicio" ? 0 : el.getBoundingClientRect().top + window.scrollY - 70); }, id);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/${mode}-${id}.png` });
}
// overflow horizontal?
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
console.log("horizontalOverflow", overflow);
console.log(errors.length ? errors.join("\n") : "sem erros de console");
await browser.close();

