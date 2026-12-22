// Renders the app icon (same design as icons/icon.svg) to PNG without
// dependencies: node tools/make-icons.js
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const BG = [0x1f, 0x4e, 0x79];
const FG = [255, 255, 255];

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function distSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// Shape in 512-unit space. `full` = background fills the whole square (maskable).
function sample(u, v, full, scale) {
  const inRounded = (() => {
    if (full) return true;
    const r = 112;
    const cx = Math.min(Math.max(u, r), 512 - r), cy = Math.min(Math.max(v, r), 512 - r);
    return Math.hypot(u - cx, v - cy) <= r;
  })();
  if (!inRounded) return null;
  // maskable icons need the motif inside the central 80% safe zone
  const s = scale, c = 256;
  const U = c + (u - c) / s, V = c + (v - c) / s;
  const ring = Math.abs(Math.hypot(U - 256, V - 256) - 150) <= 18;
  const hands = distSeg(U, V, 256, 160, 256, 260) <= 18 || distSeg(U, V, 256, 260, 320, 308) <= 18;
  return ring || hands ? FG : BG;
}

function render(size, { full = false, scale = 1 } = {}) {
  const SS = 4;
  return png(size, (x, y) => {
    let r = 0, g = 0, b = 0, a = 0;
    for (let i = 0; i < SS; i++) for (let j = 0; j < SS; j++) {
      const u = ((x + (i + 0.5) / SS) / size) * 512;
      const v = ((y + (j + 0.5) / SS) / size) * 512;
      const col = sample(u, v, full, scale);
      if (col) { r += col[0]; g += col[1]; b += col[2]; a += 255; }
    }
    const n = SS * SS;
    return a ? [Math.round(r / (a / 255)), Math.round(g / (a / 255)), Math.round(b / (a / 255)), Math.round(a / n)] : [0, 0, 0, 0];
  });
}

writeFileSync('icons/icon-192.png', render(192));
writeFileSync('icons/icon-512.png', render(512));
writeFileSync('icons/icon-maskable-512.png', render(512, { full: true, scale: 0.75 }));
console.log('icons written');
