// Generates the Android launcher icons from resources/icon.svg
// Usage: node scripts/generate-icons.mjs   (run from the app folder)
import sharp from 'sharp';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SOURCE = 'resources/icon.svg';
const RES = 'android/app/src/main/res';
const BACKGROUND = '#000000';
// density -> scale factor (mdpi = 1)
const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };

const roundMask = (size) =>
  Buffer.from(`<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}"/></svg>`);

for (const [density, scale] of Object.entries(DENSITIES)) {
  const dir = path.join(RES, `mipmap-${density}`);
  mkdirSync(dir, { recursive: true });

  // Legacy icons (pre Android 8): 48dp, logo fills the square
  const legacy = Math.round(48 * scale);
  const square = await sharp(SOURCE, { density: 300 }).resize(legacy, legacy, { fit: 'contain', background: BACKGROUND }).png().toBuffer();
  await sharp(square).toFile(path.join(dir, 'ic_launcher.png'));
  await sharp(square)
    .composite([{ input: roundMask(legacy), blend: 'dest-in' }])
    .png()
    .toFile(path.join(dir, 'ic_launcher_round.png'));

  // Adaptive icon foreground: 108dp canvas, logo inside the 66dp safe zone
  const canvas = Math.round(108 * scale);
  const logo = Math.round(canvas * 0.66);
  const inner = await sharp(SOURCE, { density: 300 }).resize(logo, logo, { fit: 'contain', background: BACKGROUND }).png().toBuffer();
  await sharp({ create: { width: canvas, height: canvas, channels: 4, background: BACKGROUND } })
    .composite([{ input: inner, gravity: 'center' }])
    .png()
    .toFile(path.join(dir, 'ic_launcher_foreground.png'));
}

writeFileSync(
  path.join(RES, 'values/ic_launcher_background.xml'),
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${BACKGROUND}</color>\n</resources>\n`,
);
console.log('Android icons generated');
