// Gera os assets otimizados do site a partir das artes originais da MegaDesk.
// Uso (na raiz do repositÃ³rio): node landing/tools/process-assets.mjs
import sharp from "sharp";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const orig = (f) => path.join(root, "assets", "originais", f);
const out = (f) => path.join(root, "assets", "img", f);
fs.mkdirSync(path.join(root, "assets", "img"), { recursive: true });

const FILES = {
  icon: "media_1797967802980_f3ac96ab.jpg", // cubo 1024x1024
  sides: "media_1797967802952_6aba1420.jpg", // banner com formas laterais
  glow: "media_1797967802968_421a208a.jpg", // logo + brilho inferior direito
  reflect: "media_1797967802980_2a61c372.jpg", // logo com reflexo
  big: "media_1797967802993_d0824874.jpg", // logo grande, fundo liso
  hero: "media_1797967803006_3679c2e5.jpg", // arte com "GestÃ£o/AutomaÃ§Ã£o/Vendas/Resultados"
};

/** Converte fundo escuro em transparÃªncia (alpha pela luminÃ¢ncia mÃ¡xima do pixel). */
async function darkToAlpha(file, floor = 22) {
  const { data, info } = await sharp(orig(file)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const rgba = Buffer.alloc(info.width * info.height * 4);
  for (let i = 0, j = 0; i < data.length; i += 3, j += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const m = Math.max(r, g, b);
    const a = Math.max(0, Math.min(1, (m - floor) / (255 - floor)));
    if (a <= 0 || m === 0) {
      rgba[j] = rgba[j + 1] = rgba[j + 2] = rgba[j + 3] = 0;
      continue;
    }
    const k = 255 / m;
    rgba[j] = Math.min(255, Math.round(r * k));
    rgba[j + 1] = Math.min(255, Math.round(g * k));
    rgba[j + 2] = Math.min(255, Math.round(b * k));
    rgba[j + 3] = Math.round(a * 255);
  }
  return sharp(rgba, { raw: { width: info.width, height: info.height, channels: 4 } });
}

// 1) Ãcone transparente (cubo)
{
  const img = await darkToAlpha(FILES.icon, 24);
  await img.clone().resize(768, 768, { kernel: "lanczos3" }).png({ compressionLevel: 9 }).toFile(out("logo-icon.png"));
  await img.clone().resize(512, 512).png().toFile(out("logo-icon-512.png"));
  // favicon / touch icon (com fundo escuro para ficar legÃ­vel)
  const icon = await img.clone().png().toBuffer();
  await sharp({ create: { width: 180, height: 180, channels: 4, background: "#050914" } })
    .composite([{ input: await sharp(icon).resize(136, 136).toBuffer(), gravity: "center" }])
    .png().toFile(out("apple-touch-icon.png"));
  await sharp({ create: { width: 64, height: 64, channels: 4, background: "#050914" } })
    .composite([{ input: await sharp(icon).resize(52, 52).toBuffer(), gravity: "center" }])
    .png().toFile(out("favicon-64.png"));
}

// 2) Logo completa transparente (com tagline) â€” recortada
{
  const img = await darkToAlpha(FILES.big, 40);
  const buf = await img.png().toBuffer();
  const trimmed = await sharp(buf).trim({ threshold: 40 }).toBuffer();
  const meta = await sharp(trimmed).metadata();
  console.log("logo-full trimmed", meta.width, meta.height);
  await sharp(trimmed)
    .resize({ width: 1400, kernel: "lanczos3" })
    .extend({ top: 24, bottom: 24, left: 24, right: 24, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toFile(out("logo-full.png"));
}

// 3) Artes de fundo / destaque (ampliadas 2x e convertidas para WebP)
for (const [name, file] of [["art-hero", FILES.hero], ["art-sides", FILES.sides], ["art-glow", FILES.glow], ["art-reflect", FILES.reflect]]) {
  await sharp(orig(file))
    .resize({ width: 2048, kernel: "lanczos3" })
    .sharpen({ sigma: 0.8 })
    .webp({ quality: 86 })
    .toFile(out(`${name}.webp`));
}

// 4) Imagem de compartilhamento (Open Graph 1200x630)
await sharp(orig(FILES.sides))
  .resize(1200, 630, { fit: "cover", position: "centre", kernel: "lanczos3" })
  .jpeg({ quality: 88 })
  .toFile(out("og-image.jpg"));

console.log("OK â€” assets gerados em", path.join(root, "assets", "img"));

