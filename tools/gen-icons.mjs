import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function roundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function rot(px, py, cx, cy, deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const x = px - cx, y = py - cy;
  return [cx + x * c - y * s, cy + x * s + y * c];
}

// Geometric spade SDF centered around (0,0)
function inSpade(x, y) {
  const sx = x * 1.38;
  const sy = (y - 0.02) * 1.38;
  const a = sx * sx + sy * sy - 0.56;
  const invHeart = a * a * a - sx * sx * (sy * -1) * (sy * -1) * (sy * -1) * 1.1;
  const stem = Math.abs(sx) < 0.14 + Math.max(0, sy - 0.1) * 0.45 && sy > 0.08 && sy < 0.72;
  return invHeart < 0 || stem;
}

// Crisp geometric diamond SDF
function inDiamond(x, y, s) {
  return Math.abs(x) + Math.abs(y) < s;
}

function renderPNG(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const bg = [0x2d, 0x52, 0x43];
  const bgDark = [0x1c, 0x35, 0x2b];
  const ivory = [0xfb, 0xf9, 0xf4];
  const linen = [0xea, 0xe4, 0xd7];
  const border = [0xc9, 0xc0, 0xae];
  const ink = [0x22, 0x20, 0x1d];
  const crimson = [0xb8, 0x32, 0x27];
  const gold = [0xd9, 0xa8, 0x4e];
  const chipRim = [0x38, 0x57, 0x4a];

  const ss = 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const rad = Math.hypot(u - 0.5, v - 0.5);
          const t = Math.min(1, rad / 0.74);
          let col = [
            bg[0] + (bgDark[0] - bg[0]) * t * 0.6,
            bg[1] + (bgDark[1] - bg[1]) * t * 0.6,
            bg[2] + (bgDark[2] - bg[2]) * t * 0.6
          ];

          // Subtle table oval ring
          const od = Math.hypot((u - 0.5) / 0.44, (v - 0.5) / 0.40);
          if (Math.abs(od - 1) < 0.018) col = [col[0] + 18, col[1] + 22, col[2] + 14];

          // Left tilted hole card (Pocket A♦)
          const [lx, ly] = rot(u, v, 0.39, 0.46, -16);
          const dL = roundedRect(lx, ly, 0.39, 0.46, 0.19, 0.27, 0.038);
          if (dL < 0) {
            col = dL > -0.011 ? border : linen;
            if (inDiamond(lx - 0.39, ly - 0.46, 0.09)) col = crimson;
            if (inDiamond(lx - 0.28, ly - 0.28, 0.032)) col = crimson;
          }

          // Right tilted hole card (Pocket A♠)
          const [rx, ry] = rot(u, v, 0.58, 0.44, 12);
          const dSh = roundedRect(rx - 0.014, ry - 0.018, 0.58, 0.44, 0.19, 0.27, 0.038);
          if (dSh < 0 && roundedRect(rx, ry, 0.58, 0.44, 0.19, 0.27, 0.038) >= 0) {
            col = [col[0] * 0.58, col[1] * 0.58, col[2] * 0.58];
          }
          const dR = roundedRect(rx, ry, 0.58, 0.44, 0.19, 0.27, 0.038);
          if (dR < 0) {
            col = dR > -0.011 ? border : ivory;
            if (inSpade((rx - 0.58) / 0.16, (ry - 0.45) / 0.16)) col = ink;
            if (inDiamond(rx - 0.47, ry - 0.26, 0.025)) col = gold;
          }

          // Signature minimalist poker chip overlapping bottom-center
          const cx = u - 0.50, cy = v - 0.76;
          const cd = Math.hypot(cx, cy);
          if (cd < 0.145) {
            const ang = Math.atan2(cy, cx);
            const stripe = ((Math.round((ang + Math.PI) / (Math.PI / 4))) % 2 === 0);
            if (cd > 0.128) col = [0x1c, 0x26, 0x21];
            else if (cd > 0.095) col = stripe ? ivory : crimson;
            else if (cd > 0.082) col = gold;
            else col = chipRim;
          }

          rAcc += Math.min(255, Math.max(0, col[0]));
          gAcc += Math.min(255, Math.max(0, col[1]));
          bAcc += Math.min(255, Math.max(0, col[2]));
        }
      }
      const off = y * (size * 3 + 1) + 1 + x * 3;
      raw[off] = Math.round(rAcc / (ss * ss));
      raw[off + 1] = Math.round(gAcc / (ss * ss));
      raw[off + 2] = Math.round(bAcc / (ss * ss));
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  writeFileSync(`icons/app-${n}.png`, renderPNG(n));
}
console.log('Generated texas-holdem icons: 180, 192, 512');
