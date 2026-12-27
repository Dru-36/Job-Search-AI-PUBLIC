// Draws the app icon (magnifier with a check mark) and the menu-bar template icon. No third-party artwork.
// Output: assets/icon.icns, assets/trayTemplate.png, assets/trayTemplate@2x.png, and the web icons in src/app
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const assets = path.join(here, "..", "assets");
mkdirSync(assets, { recursive: true });

// Signed distance helpers (1024 unit space).
const segDist = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
};
const roundRect = (px, py, x0, y0, x1, y1, r) => {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const qx = Math.abs(px - cx) - ((x1 - x0) / 2 - r), qy = Math.abs(py - cy) - ((y1 - y0) / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const glyphSd = (x, y) => {
  const ring = Math.abs(Math.hypot(x - 460, y - 440) - 200) - 34;
  const handle = segDist(x, y, 610, 590, 790, 770) - 48;
  const check = Math.min(segDist(x, y, 372, 445, 440, 513), segDist(x, y, 440, 513, 560, 372)) - 30;
  return Math.min(ring, handle, check);
};

// Renders a 1024 RGBA buffer. withBackground=false gives a black glyph on transparent (tray template).
function render(withBackground, fullBleed = false) {
  const N = 1024, SS = 2, buf = Buffer.alloc(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sj = 0; sj < SS; sj++) for (let si = 0; si < SS; si++) {
      const x = i + (si + 0.5) / SS, y = j + (sj + 0.5) / SS;
      const gc = Math.max(0, Math.min(1, 0.5 - glyphSd(x, y)));
      if (withBackground) {
        const bc = fullBleed ? 1 : Math.max(0, Math.min(1, 0.5 - roundRect(x, y, 100, 100, 924, 924, 185)));
        // One hue (257, the app's accent) from lighter to darker, on an eased curve so neither end shows a hard stop.
        const u = Math.max(0, Math.min(1, (y - 100) / 824)), t = u * u * (3 - 2 * u);
        const br = 45 - 40 * t, bg = 122 - 48 * t, bb = 218 - 58 * t;
        const pa = bc;
        r += (br * (1 - gc) + 255 * gc) * pa; g += (bg * (1 - gc) + 255 * gc) * pa; b += (bb * (1 - gc) + 255 * gc) * pa; a += pa;
      } else {
        a += gc;
      }
    }
    const o = (j * N + i) * 4, n = SS * SS;
    if (withBackground) {
      const aa = a / n;
      buf[o] = aa ? r / n / aa : 0; buf[o + 1] = aa ? g / n / aa : 0; buf[o + 2] = aa ? b / n / aa : 0; buf[o + 3] = Math.round(aa * 255);
    } else buf[o + 3] = Math.round((a / n) * 255);
  }
  return buf;
}

function downscale(buf, from, to) {
  const f = from / to, out = Buffer.alloc(to * to * 4);
  for (let j = 0; j < to; j++) for (let i = 0; i < to; i++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let dj = 0; dj < f; dj++) for (let di = 0; di < f; di++) {
      const o = ((j * f + dj) * from + i * f + di) * 4, al = buf[o + 3];
      r += buf[o] * al; g += buf[o + 1] * al; b += buf[o + 2] * al; a += al;
    }
    const o = (j * to + i) * 4;
    out[o] = a ? r / a : 0; out[o + 1] = a ? g / a : 0; out[o + 2] = a ? b / a : 0; out[o + 3] = Math.round(a / (f * f));
  }
  return out;
}

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function png(rgba, size) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const big = render(true);
const iconset = path.join(assets, "icon.iconset");
rmSync(iconset, { recursive: true, force: true });
mkdirSync(iconset);
for (const s of [16, 32, 128, 256, 512]) {
  writeFileSync(path.join(iconset, `icon_${s}x${s}.png`), png(downscale(big, 1024, s), s));
  writeFileSync(path.join(iconset, `icon_${s}x${s}@2x.png`), png(downscale(big, 1024, s * 2), s * 2));
}
execFileSync("iconutil", ["-c", "icns", iconset, "-o", path.join(assets, "icon.icns")]);
rmSync(iconset, { recursive: true, force: true });

const tray = render(false);
writeFileSync(path.join(assets, "trayTemplate@2x.png"), png(downscale(tray, 1024, 32), 32));
writeFileSync(path.join(assets, "trayTemplate.png"), png(downscale(tray, 1024, 16), 16));
// The same mark for the browser tab, the sidebar and a phone's home screen (iOS rounds the corners itself).
const web = path.join(here, "..", "..", "src", "app");
writeFileSync(path.join(web, "icon.png"), png(downscale(big, 1024, 512), 512));
writeFileSync(path.join(web, "_shell", "mark.png"), png(downscale(big, 1024, 64), 64));
writeFileSync(path.join(web, "apple-icon.png"), png(downscale(render(true, true), 1024, 256), 256));
console.log("wrote assets/icon.icns, the tray icons and the web icons");
