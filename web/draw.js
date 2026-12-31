"use strict";
// 도트 공장. 외부 이미지 없이 전부 코드로 찍는다. 이 파일은 계산을 하지 않고, 받은 상태(w)를 그리기만 한다.
// 2:1로 비스듬히 내려다본다. 칸 (x, y)에서 x는 화면 오른쪽 아래, y는 왼쪽 아래로 간다. 모든 좌표는 정수 점이다.

const COLS = 20, ROWS = 18, SPLIT = 11, HW = 16, HH = 8;      // 방 크기(칸)와 한 칸의 절반 폭·높이(점)
const WORLD = {w: 960, h: 540}, OX = 448, OY = 132;  // 그림 전체 크기와 방의 맨 위 모서리
const ROOM = {x: OX - ROWS * HW, y: OY - 46, w: (COLS + ROWS) * HW, h: (COLS + ROWS) * HH + 50};
const isoX = (x, y) => OX + (x - y) * HW, isoY = (x, y) => OY + (x + y) * HH;
const WALL = 42, LINE = "#2f2a3d";

// ───────── 점 찍기 도구 ─────────
function dot(c, x, y, w, h, color) { c.fillStyle = color; c.fillRect(x, y, w, h); }
function blob(c, cx, cy, rx, ry, color) {  // 계단이 살아 있는 타원
  c.fillStyle = color;
  for (let y = -ry; y <= ry; y++) { const w = Math.round(rx * Math.sqrt(Math.max(0, 1 - (y * y) / ((ry + 0.4) * (ry + 0.4))))); c.fillRect(cx - w, cy + y, w * 2 + 1, 1); }
}
// 육면체. x·y·z는 놓인 자리, w·d는 가로세로(칸), h는 높이(점). tone = [윗면, 왼쪽 면, 오른쪽 면, 모서리 빛]
function cube(c, x, y, z, w, d, h, tone) {
  const nx = Math.round((x - y) * HW), ny = Math.round((x + y) * HH) - z - h, W = Math.round(w * HW), D = Math.round(d * HW), s = nx - D + W;
  for (let px = nx - D; px < nx + W; px++) {
    const up = ny + (px < nx ? (nx - 1 - px) >> 1 : (px - nx) >> 1);
    const low = px < s ? ny + (D >> 1) + ((px - nx + D) >> 1) : ny + (W >> 1) + ((nx + W - 1 - px) >> 1);
    if (low > up) dot(c, px, up, 1, low - up, tone[0]);
    if (h > 0) { dot(c, px, low, 1, h, px < s ? tone[1] : tone[2]); if (tone[3]) dot(c, px, low, 1, 1, tone[3]); }
  }
}
const flat = (c, x, y, z, w, d, color) => cube(c, x, y, z, w, d, 0, [color]);
// 왼쪽 아래를 보는 면(y가 일정)에 붙는 네모. u는 오른쪽으로, v는 아래로
function onL(c, x, y, z, u, v, w, h, color) {
  const x0 = Math.round((x - y) * HW), y0 = Math.round((x + y) * HH) - z;
  for (let i = 0; i < w; i++) dot(c, x0 + u + i, y0 + ((u + i) >> 1) + v, 1, h, color);
}
// 오른쪽 아래를 보는 면(x가 일정)에 붙는 네모
function onR(c, x, y, z, u, v, w, h, color) {
  const x0 = Math.round((x - y) * HW), y0 = Math.round((x + y) * HH) - z;
  for (let i = 0; i < w; i++) dot(c, x0 + u + i, y0 - 1 - ((u + i) >> 1) + v, 1, h, color);
}
const noise = n => { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); };  // 늘 같은 무늬가 나오는 가짜 난수

// ───────── 곱게 다듬기 ─────────
// 큰 점으로 찍은 그림을 두 배로 촘촘하게 다시 만든다. 계단을 반으로 깎고, 위에서 드는 빛과 아래 그늘, 재질의 결을 점 하나씩 얹는다.
const FINE = 2;
const grain = (x, y) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263); n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 4294967296; };
const smoothGrain = (x, y) => { const a = Math.floor(x), b = Math.floor(y), u = x - a, v = y - b, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v); return (grain(a, b) * (1 - s) + grain(a + 1, b) * s) * (1 - t) + (grain(a, b + 1) * (1 - s) + grain(a + 1, b + 1) * s) * t; };
function doubled(img) {  // 비스듬한 계단을 반으로 깎으며 두 배로 키운다
  const w = img.width, h = img.height, src = new Uint32Array(img.getContext("2d").getImageData(0, 0, w, h).data.buffer), out = new Uint32Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, p = src[i], a = y ? src[i - w] : p, b = x < w - 1 ? src[i + 1] : p, c = x ? src[i - 1] : p, d = y < h - 1 ? src[i + w] : p, o = y * 4 * w + x * 2;
    out[o] = c === a && c !== d && a !== b ? a : p; out[o + 1] = a === b && a !== c && b !== d ? b : p;
    out[o + 2 * w] = d === c && d !== b && c !== a ? c : p; out[o + 2 * w + 1] = b === d && b !== a && d !== c ? d : p;
  }
  return {w: w * 2, h: h * 2, px: out};
}
const pack3 = (r, g, b, a) => (a << 24 | Math.max(0, Math.min(255, b)) << 16 | Math.max(0, Math.min(255, g)) << 8 | Math.max(0, Math.min(255, r))) >>> 0;
function canvasOf(w, h, px) {
  const out = document.createElement("canvas"); out.width = w; out.height = h;
  out.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(px.buffer), w, h), 0, 0);
  return out;
}
const INK = 0xff3d2a2f;  // LINE과 같은 빛깔
function finish(img) {
  const {w, h, px} = doubled(img), out = new Uint32Array(px);
  const at = (x, y) => x < 0 || y < 0 || x >= w || y >= h ? 0 : px[y * w + x];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, p = px[i], al = p >>> 24;
    if (!al) continue;
    const up = at(x, y - 1), dn = at(x, y + 1), lf = at(x - 1, y), rt = at(x + 1, y);
    if (p === INK) {  // 바깥선은 곁의 빛깔을 머금게 한다. 위쪽 선은 옅게
      const q = [dn, up, lf, rt].find(v => v >>> 24 && v !== INK);
      if (q) { const bright = Math.max(q & 255, q >> 8 & 255, q >> 16 & 255), k = (q === dn ? 0.34 : 0.22) * Math.min(1, 210 / bright); out[i] = pack3(47 + ((q & 255) - 47) * k | 0, 42 + ((q >> 8 & 255) - 42) * k * 0.86 | 0, 61 + ((q >> 16 & 255) - 61) * k * 0.86 | 0, al); }
      continue;
    }
    let r = p & 255, g = p >> 8 & 255, b = p >> 16 & 255, m = 1, warm = 0;
    if (up === INK || !(up >>> 24)) { m += 0.13; warm = 8; } else if (up !== p && lum(up) < lum(p) - 18) m -= 0.1;  // 위가 트이면 빛, 덮이면 그늘
    if (dn === INK || !(dn >>> 24)) { m -= 0.16; warm -= 6; }
    if (lf === INK) m += 0.05;
    if (rt === INK) m -= 0.09;
    const green = g > r * 1.15 && g > b * 1.32, wood = r > g * 1.12 && g > b * 1.2 && r > 110 && r < 235;
    m += (grain(x, y) - 0.5) * (green ? 0.2 : 0.035);
    if (green) m += (smoothGrain(x / 2.2, y / 1.7) - 0.5) * 0.36;
    else if (wood) m += (smoothGrain(x / 7 + y / 9, y / 1.3 - x / 2.6) - 0.5) * 0.12;
    out[i] = pack3(r * m + warm | 0, g * m + warm * 0.6 | 0, b * m - warm * 0.4 | 0, al);
  }
  return canvasOf(w, h, out);
}
const lum = p => p >>> 24 ? (p & 255) * 0.3 + (p >> 8 & 255) * 0.59 + (p >> 16 & 255) * 0.11 : 0;

// 한 번 그린 그림은 담아 두고 다시 쓴다. 바깥에는 진한 선을 자동으로 두른다
const cache = new Map();
function sprite(key, w, h, ax, ay, paint, line = LINE) {
  let s = cache.get(key);
  if (s) return s;
  const img = document.createElement("canvas");
  img.width = w; img.height = h;
  const c = img.getContext("2d", {willReadFrequently: true});
  c.translate(ax, ay);
  paint(c);
  if (line) {
    const data = c.getImageData(0, 0, w, h), a = data.data, solid = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) solid[i] = a[i * 4 + 3] > 0;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = line;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!solid[i] && ((x && solid[i - 1]) || (x < w - 1 && solid[i + 1]) || (y && solid[i - w]) || (y < h - 1 && solid[i + w]))) c.fillRect(x, y, 1, 1);
    }
  }
  s = {img, ax, ay, hd: null};
  cache.set(key, s);
  return s;
}
function stampAt(c, s, x, y, flip) {
  const pic = c.fine ? s.hd = s.hd || finish(s.img) : s.img, w = s.img.width, h = s.img.height;
  if (!flip) return c.drawImage(pic, x - s.ax, y - s.ay, w, h);
  c.save(); c.translate(x, y); c.scale(-1, 1); c.drawImage(pic, -s.ax, -s.ay, w, h); c.restore();
}

// ───────── 작은 숫자와 아이콘 ─────────
const DIGITS = {0: "0110100110011001100110010110", 1: "0010011000100010001000100111", 2: "0110100100010010010010001111", 3: "1110000100010110000100011110", 4: "0010011010101010111100100010",
  5: "1111100011100001000110010110", 6: "0110100010001110100110010110", 7: "1111000100010010001001000100", 8: "0110100110010110100110010110", 9: "0110100110010111000100010110",
  "%": "1001100100100010010010011001", "+": "0000000001000100111001000100", "-": "0000000000000000111000000000"};
function number(text, color) {  // 4 × 7칸 숫자를 두 배로 키워 진한 선을 두른다
  return sprite("n" + text + color, text.length * 10 + 4, 18, 2, 2, c => {
    [...text].forEach((ch, i) => { const m = DIGITS[ch]; if (m) for (let k = 0; k < 28; k++) if (m[k] === "1") dot(c, i * 10 + (k % 4) * 2, (k >> 2) * 2, 2, 2, k < 12 ? shade(color, 1.18) : color); });
  });
}
const ICONS = {
  box(c) { dot(c, 1, 3, 12, 9, "#d99a55"); dot(c, 1, 3, 12, 3, "#f0c284"); dot(c, 6, 3, 2, 9, "#fff0c9"); dot(c, 9, 9, 3, 2, "#fff7e2"); },
  bad(c) { ICONS.box(c); for (let i = 0; i < 6; i++) { dot(c, 4 + i, 5 + i, 2, 1, "#d9382c"); dot(c, 9 - i, 5 + i, 2, 1, "#d9382c"); } },
  coin(c) { blob(c, 7, 7, 5, 5, "#f2b52b"); blob(c, 6, 6, 3, 3, "#ffe07a"); dot(c, 6, 4, 2, 6, "#c97d16"); },
  trust(c) { dot(c, 1, 5, 5, 5, "#46639a"); dot(c, 9, 5, 5, 5, "#e08a3c"); dot(c, 4, 6, 7, 4, "#f4c69e"); dot(c, 6, 7, 1, 3, "#c98a62"); dot(c, 8, 8, 1, 2, "#c98a62"); },
  tired(c) { blob(c, 7, 8, 4, 4, "#58b6e6"); dot(c, 6, 2, 3, 3, "#58b6e6"); dot(c, 7, 1, 1, 1, "#58b6e6"); dot(c, 5, 7, 2, 3, "#d8f3ff"); },
  order(c) { dot(c, 2, 1, 10, 12, "#fffdf2"); dot(c, 5, 0, 4, 3, "#5fa88d"); for (let i = 0; i < 3; i++) dot(c, 4, 5 + i * 2, 6 - i, 1, "#7b8a83"); },
  ask(c) { dot(c, 1, 2, 12, 8, "#ffffff"); dot(c, 3, 10, 3, 2, "#ffffff"); dot(c, 6, 3, 3, 1, "#1f5c45"); dot(c, 8, 4, 1, 2, "#1f5c45"); dot(c, 7, 6, 1, 1, "#1f5c45"); dot(c, 7, 8, 1, 1, "#1f5c45"); },
  gear(c) { for (const [x, y, w, h] of [[5, 0, 3, 13], [0, 5, 13, 3], [2, 2, 9, 9]]) dot(c, x, y, w, h, "#ffc83a"); dot(c, 3, 3, 7, 3, "#ffe58a"); dot(c, 5, 5, 3, 3, "#8a5a14"); },
  bulb(c) { blob(c, 7, 5, 4, 4, "#ffe066"); dot(c, 5, 3, 2, 2, "#fffbe0"); dot(c, 5, 10, 5, 3, "#8b98a0"); },
};
const icon = name => sprite("i" + name, 17, 16, 1, 1, ICONS[name]);
function drawIcon(canvas, name) { const s = icon(name); canvas.width = s.img.width; canvas.height = s.img.height; canvas.getContext("2d").drawImage(s.img, 0, 0); }

// 떠오르는 숫자 한 벌: 아이콘과 숫자에 두 점짜리 진한 선을 둘러 무엇과 겹쳐도 읽힌다
function floater(name, text, color) {
  const inner = sprite("f1" + name + text + color, 26 + text.length * 10, 24, 3, 4, c => { c.drawImage(icon(name).img, 0, 0); const n = number(text, color); c.drawImage(n.img, 18, 0); }, null);
  return sprite("f2" + name + text + color, inner.img.width, inner.img.height, Math.round(inner.img.width / 2), 20, c => c.drawImage(inner.img, -Math.round(inner.img.width / 2), -20));
}

// ───────── 1. 안 움직이는 배경: 하늘, 마당, 바닥, 벽 ─────────
const WOOD = ["#b67f50", "#ae774a", "#bd8859"], HALL = ["#c3bfb4", "#b5b1a6"], STEEL = ["#cfdcd4", "#c6d4cc"], GRASS = ["#8fcb6b", "#86c263"], ROAD = ["#a9b4b8", "#a2adb2"];
const inRoom = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS;
function paintSky(c, night, look) {
  const grey = ["비", "흐림", "눈"].includes(look), band = night ? ["#1b2a50", "#22335c", "#2c3f6e", "#3a4f80"] : grey ? ["#93a8b8", "#a3b8c6", "#b5c8d3", "#c8d8df"] : ["#6cc5e6", "#84d3ec", "#9adff2", "#bdeef6"];
  dot(c, 0, 0, WORLD.w, WORLD.h, band[2]);
  for (let y = 0; y < 230; y++) for (let x = 0; x < WORLD.w; x += 1) {  // 하늘은 점을 섞어 네 빛깔로 번지게 한다
    const v = y / 230 * 3, k = Math.floor(v), up = (v - k) * 16 > [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5][(y & 3) * 4 + (x & 3)];
    if (k + up !== 2) dot(c, x, y, 1, 1, band[Math.min(3, k + (up ? 1 : 0))]);
  }
  for (let i = 0; i < 50; i++) {  // 멀리 보이는 동네
    const x = i * 22 + Math.floor(noise(i) * 8), h = 26 + Math.floor(noise(i + 40) * 58), y = 250 - h;
    dot(c, x, y, 18, 260, night ? "#38507f" : "#b6ebf6");
    for (let k = 0; k < h / 9; k++) for (let j = 0; j < 3; j++) if (noise(i * 31 + k * 7 + j) > 0.45) dot(c, x + 3 + j * 5, y + 4 + k * 9, 3, 4, night ? "#ffe08a" : "#d3f5fb");
  }
  for (let i = 0; i < 34; i++) {  // 가까운 동네 한 겹 더
    const x = i * 32 - 6 + Math.floor(noise(i + 200) * 12), h = 14 + Math.floor(noise(i + 240) * 34), y = 262 - h, w = 20 + Math.floor(noise(i + 260) * 9);
    dot(c, x, y, w, 260, night ? "#2f456f" : "#98d6dd"); dot(c, x, y, w, 2, night ? "#40578a" : "#c4ecee");
    for (let k = 0; k < h / 8; k++) for (let j = 0; j < 4; j++) if (noise(i * 17 + k * 5 + j) > 0.5) dot(c, x + 3 + j * 5, y + 5 + k * 8, 2, 3, night ? "#ffd06a" : "#c4ecee");
  }
  if (night) for (let i = 0; i < 60; i++) dot(c, Math.floor(noise(i) * WORLD.w), Math.floor(noise(i + 99) * 150), 1, 1, "#fff6cf");
}
function paintGround(c, look) {
  const snow = look === "눈" || look === "갠 눈", wet = look === "비", turf = snow ? ["#f0f6fa", "#edf4f9", "#f7fbfd", "#f4f9fc"] : wet ? ["#78b45c", "#70a956", "#82bd63", "#66a050"] : look === "봄" ? ["#9bd672", "#90cf69", "#a6df7b", "#86c660"] : ["#8fcb6b", "#86c263", "#98d373", "#7cb95b"];
  const lane = snow ? ["#d6e0e7", "#d2dde5"] : wet ? ["#8794a0", "#7f8c99"] : ROAD;
  c.save(); c.translate(OX, OY);
  for (let y = 0; y < 46; y++) for (let x = 0; x < 46; x++) {
    if (inRoom(x, y)) continue;
    const road = x >= COLS && x < COLS + 7, path = y >= ROWS && x >= 8 && x < 10, edge = y === ROWS && x < COLS, k = noise(x * 13 + y * 7);
    flat(c, x, y, 0, 1, 1, road ? lane[(x + y) & 1] : path || edge ? (snow ? (k > 0.5 ? "#f0eee4" : "#e6e6e0") : k > 0.5 ? "#e6dcc0" : "#ddd2b4") : turf[(noise(Math.floor(x / 3) * 7 + Math.floor(y / 3) * 19) > 0.55 ? 2 : 0) + ((x + y) & 1)]);
    if (wet && k > 0.8 && (road || path || edge)) { const px = (x - y) * HW, py = (x + y) * HH + 8; blob(c, px, py, 7, 2, "#a9c3d6"); blob(c, px - 2, py, 3, 1, "#dcecf5"); }  // 물웅덩이
    const sx = (x - y) * HW, sy = (x + y) * HH;
    if (!road && !path && !edge) for (let i = 0; i < 4; i++) {
      const gx = sx - 9 + Math.floor(noise(x * 5 + y * 11 + i) * 18), gy = sy + 5 + Math.floor(noise(x + y * 3 + i * 9) * 6);
      if (snow) { if (i < 2) dot(c, gx, gy, 2 + i, 1, i ? "#ffffff" : "#d9e6ef"); if (i > 2 && noise(x * 3 + y * 17) > 0.8) { dot(c, gx, gy - 2, 1, 4, "#a58a5c"); dot(c, gx + 2, gy - 1, 1, 3, "#bfa371"); } continue; }
      dot(c, gx, gy, 1, 2, wet ? "#578f42" : "#6fae50"); if (i < 2) dot(c, gx + 2, gy + 1, 1, 1, "#a9e08a"); if (noise(x * 3 + y * 17 + i) > (look === "봄" ? 0.7 : 0.86)) dot(c, gx, gy - 1, 2, 2, ["#ffffff", "#ffd84d", "#ff9eb0"][i % 3]);
    } else if (k > 0.7) dot(c, sx - 4, sy + 6, 3, 1, road ? "#949fa5" : "#cbbf9f");
  }
  for (let i = 0; i < 3; i++) flat(c, COLS + 0.4 + i * 1.9, 2.5, 0, 1.2, 0.12, "#ffffff");   // 트럭 자리
  for (let i = 0; i < 3; i++) flat(c, COLS + 0.4 + i * 1.9, 5.5, 0, 1.2, 0.12, "#ffffff");
  for (let y = 0; y < 46; y++) flat(c, COLS + 6.8, y, 0, 0.2, 1, "#eef2ec");
  c.restore();
}
function paintFloor(c) {
  c.save(); c.translate(OX, OY);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const sx = (x - y) * HW, sy = (x + y) * HH, office = x < SPLIT, hall = x > 3 && x < SPLIT - 1 && y > 13;
    if (hall) {  // 현관: 돌바닥
      flat(c, x, y, 0, 1, 1, HALL[(x + y) & 1]); flat(c, x + 0.25, y + 0.25, 0, 0.5, 0.5, HALL[(x + y + 1) & 1]);
    } else if (office) {  // 마루: 널빤지마다 색이 조금씩 다르다
      for (let i = 0; i < 4; i++) flat(c, x, y + i / 4, 0, 1, 0.25, WOOD[Math.floor(noise(x * 3 + y * 17 + i * 5) * 3)]);
      for (let i = 0; i < 16; i += 2) dot(c, sx + i, sy + (i >> 1), 2, 1, "#94623c");
      for (let i = 0; i < 4; i++) { const u = noise(x * 7 + y * 3 + i * 11) * 0.6; flat(c, x + u, y + i / 4 + 0.07, 0, 0.26, 0.11, i % 2 ? "#9f6b41" : "#c69465"); }  // 촘촘한 벽돌 무늬
      if ((x + y) % 2) for (let i = 0; i < 8; i += 2) dot(c, sx - 2 - i, sy + 1 + (i >> 1), 2, 1, "#9d6a42");
    } else {
      flat(c, x, y, 0, 1, 1, STEEL[(x + y) & 1]);
      for (let i = 0; i < 16; i += 2) dot(c, sx + i, sy + (i >> 1), 2, 1, "#b2c3ba");
      flat(c, x + 0.08, y + 0.08, 0, 0.84, 0.84, (x + y) & 1 ? "#d9e4dd" : "#cedad3"); flat(c, x + 0.14, y + 0.14, 0, 0.78, 0.78, STEEL[(x + y) & 1]);
      for (const [a, b] of [[0.2, 0.2], [0.72, 0.2], [0.2, 0.72], [0.72, 0.72]]) flat(c, x + a, y + b, 0, 0.09, 0.09, "#aebfb6");
      for (let i = 0; i < 3; i++) flat(c, x + 0.36 + i * 0.1, y + 0.36, 0, 0.05, 0.28, "#bccac2");
      if (noise(x * 9 + y) > 0.55) dot(c, sx - 5 + Math.floor(noise(x + y * 5) * 9), sy + 5, 3, 1, "#b8c8c0");
    }
  }
  // 작업장 안전선과 통로
  flat(c, SPLIT, 0, 0, 0.18, ROWS, "#8f6a45");
  for (const [x, y, w, d] of [[11.3, 4.12, 8.2, 0.12], [11.3, 5.9, 8.2, 0.12]]) flat(c, x, y, 0, w, d, "#f4bd2f");
  for (let i = 0; i < 4; i++) flat(c, 19.1, 2.2 + i * 0.7, 0, 0.7, 0.3, i % 2 ? "#3b3f4c" : "#f4bd2f");  // 출하문 앞 줄무늬
  for (let y = 14; y < ROWS; y++) flat(c, 3.9, y, 0, 0.12, 1, "#8f6a45");
  flat(c, 4, 13.9, 0, 6, 0.12, "#8f6a45");
  flat(c, 7.9, 16.6, 0, 2.2, 1.2, "#3d7f6b"); flat(c, 8.05, 16.75, 0, 1.9, 0.9, "#4f9e8d");  // 현관 깔개
  flat(c, 6.7, 3.8, 0, 3.1, 3.1, "#3f8a78"); flat(c, 6.85, 3.95, 0, 2.8, 2.8, "#5fb09d"); flat(c, 7, 4.1, 0, 2.5, 2.5, "#54a491");  // 쉬는 곳 융단
  c.restore();
}
function paintWalls(c, night) {
  c.save(); c.translate(OX, OY);
  const cream = "#f8f1da", creamR = "#eadfc2", green = "#5fb395", greenR = "#4c9c80";
  // 두께
  cube(c, -0.35, -0.35, 0, COLS + 0.35, 0.35, WALL, ["#fffdf0", cream, "#d8ccac", "#ffffff"]);
  cube(c, -0.35, -0.35, 0, 0.35, ROWS + 0.35, WALL, ["#fffdf0", "#d8ccac", creamR, "#ffffff"]);
  // 오른쪽 뒷벽 (y = 0)
  const W = COLS * HW, D = ROWS * HW;
  onL(c, 0, 0, WALL, 0, 0, W, WALL, cream); onL(c, 0, 0, WALL, 0, 30, W, 12, green); onL(c, 0, 0, WALL, 0, 29, W, 1, "#ffffff"); onL(c, 0, 0, WALL, 0, 40, W, 2, "#3b7f69");
  onR(c, 0, ROWS, WALL, 0, 0, D, WALL, creamR); onR(c, 0, ROWS, WALL, 0, 30, D, 12, greenR); onR(c, 0, ROWS, WALL, 0, 29, D, 1, "#fffbe6"); onR(c, 0, ROWS, WALL, 0, 40, D, 2, "#336f5b");
  for (const [k, q] of [[2, "#fffdf0"], [3, "#cfc29d"]]) { onL(c, 0, 0, WALL, 0, k, W, 1, q); onR(c, 0, ROWS, WALL, 0, k, D, 1, q); }
  const sky = night ? ["#2b3f70", "#3a5288"] : ["#a4e4f5", "#d9f6fc"];
  const winL = (u, w) => { onL(c, 0, 0, WALL, u - 1, 5, w + 2, 21, "#8fa39a"); onL(c, 0, 0, WALL, u, 6, w, 19, "#ffffff"); for (let i = 0; i < 2; i++) { const p = (w - 6) / 2; onL(c, 0, 0, WALL, u + 2 + i * (p + 2), 8, p, 15, sky[0]); onL(c, 0, 0, WALL, u + 4 + i * (p + 2), 8, 3, 15, sky[1]); for (let k = 0; k < 4; k++) onL(c, 0, 0, WALL, u + 2 + i * (p + 2), 8 + k * 2, p, 1, night ? "#50669a" : "#f4faf6"); } onL(c, 0, 0, WALL, u - 1, 26, w + 2, 2, "#d9cda9"); };
  const winR = (u, w) => { onR(c, 0, ROWS, WALL, u - 1, 5, w + 2, 21, "#8a9a90"); onR(c, 0, ROWS, WALL, u, 6, w, 19, "#f4f4ea"); for (let i = 0; i < 2; i++) { const p = (w - 6) / 2; onR(c, 0, ROWS, WALL, u + 2 + i * (p + 2), 8, p, 15, sky[0]); for (let k = 0; k < 5; k++) onR(c, 0, ROWS, WALL, u + 2 + i * (p + 2), 9 + k * 3, p, 1, night ? "#50669a" : "#eefaf8"); } onR(c, 0, ROWS, WALL, u - 1, 26, w + 2, 2, "#c9bb95"); };
  for (const u of [14, 150, 192, 234, 276]) winL(u, 34);
  for (const u of [8, 52, 96, 140, 184]) winR(u, 34);
  // 기둥
  for (const u of [0, 142, 314]) { onL(c, 0, 0, WALL, u, 0, 6, WALL, "#e9dfc3"); onL(c, 0, 0, WALL, u, 0, 1, WALL, "#ffffff"); }
  // 상황판: 벽에 걸린 흰 판
  onL(c, 0, 0, WALL, 58, 2, 76, 28, "#4d5f66"); onL(c, 0, 0, WALL, 60, 4, 72, 24, "#ffffff"); onL(c, 0, 0, WALL, 60, 25, 72, 3, "#e3ece8");
  for (let i = 0; i < 4; i++) onL(c, 0, 0, WALL, 64, 8 + i * 4, 26 - (i % 2) * 7, 1, "#9db4ad");
  for (let i = 0; i < 7; i++) onL(c, 0, 0, WALL, 97 + i * 4, 20 - [2, 4, 3, 7, 6, 10, 12][i], 3, [2, 4, 3, 7, 6, 10, 12][i], i === 6 ? "#e2553f" : "#4fa58e");
  onL(c, 0, 0, WALL, 95, 20, 32, 1, "#4d5f66"); onL(c, 0, 0, WALL, 64, 31, 30, 2, "#c9b27a"); onL(c, 0, 0, WALL, 67, 30, 5, 1, "#de4433"); onL(c, 0, 0, WALL, 76, 30, 5, 1, "#2f78ae");
  // 벽시계와 액자, 배전함
  onR(c, 0, ROWS, WALL, 262, 7, 14, 15, "#6b4a33"); onR(c, 0, ROWS, WALL, 264, 9, 10, 11, "#fff6d8"); onR(c, 0, ROWS, WALL, 267, 12, 4, 5, "#e2553f");
  onL(c, 0, 0, WALL, 136, 14, 5, 12, "#de4433"); onL(c, 0, 0, WALL, 137, 12, 2, 2, "#3b3f4c");
  c.restore();
}

// ───────── 2. 가구와 기계 ─────────
const T3 = (a, b, d, e) => [a, b, d, e];
const DESK = T3("#e9c48d", "#b57f4b", "#9a683a", "#f8dfb4"), GREY = T3("#dfe6e6", "#a9b5b9", "#8c999f", "#f4f8f8"), DARK = T3("#5b6475", "#3d4454", "#313746", "#7d889a"), WHITE = T3("#ffffff", "#dbe3e1", "#c0cbc9", "#ffffff");
const LEAF = ["#3f9a4d", "#5cb95f", "#86d672"];
function leaves(c, x, y, r, seed) { for (let i = 0; i < r * 5; i++) { const a = noise(seed + i) * 6.3, d = Math.sqrt(noise(seed + i + 50)) * r, k = LEAF[Math.min(2, Math.floor((1 - Math.sin(a) * d / r) * 1.4))]; dot(c, Math.round(x + Math.cos(a) * d) - 1, Math.round(y + Math.sin(a) * d * 0.9) - 1, 3, 2, k); } }
function monitor(c, x, y, z, face) {  // face: 화면이 보이는 쪽(true) 아니면 뒷모습
  cube(c, x + 0.3, y + 0.38, z, 0.4, 0.22, 2, DARK);
  cube(c, x + 0.12, y + 0.42, z + 2, 0.76, 0.14, 12, DARK);
  if (face) { onL(c, x + 0.12, y + 0.56, z + 14, 1, 1, 10, 9, "#173a5e"); onL(c, x + 0.12, y + 0.56, z + 14, 2, 2, 8, 7, "#6cc4f5"); onL(c, x + 0.12, y + 0.56, z + 14, 3, 3, 5, 1, "#ffffff"); onL(c, x + 0.12, y + 0.56, z + 14, 3, 5, 3, 1, "#ffffff"); }
  else { onL(c, x + 0.12, y + 0.56, z + 14, 4, 3, 4, 4, "#525c6e"); }
}
function papers(c, x, y, z) { flat(c, x, y, z, 0.36, 0.3, "#ffffff"); flat(c, x + 0.08, y + 0.08, z + 1, 0.34, 0.28, "#f1f5ff"); const sx = Math.round((x - y) * HW), sy = Math.round((x + y) * HH) - z; dot(c, sx - 1, sy + 2, 4, 1, "#8d9ab0"); dot(c, sx, sy + 4, 4, 1, "#8d9ab0"); }
function desk(c, back, extra) {  // 2 × 1 책상. back: 앉은 사람이 뒤쪽(위)에 있다
  cube(c, 0.06, 0.08, 0, 0.55, 0.84, 11, DESK); cube(c, 1.39, 0.08, 0, 0.55, 0.84, 11, DESK);
  onL(c, 0.61, 0.5, 10, 0, 0, 13, 9, "#5d4030");
  cube(c, 0, 0, 11, 2, 1, 2, DESK);
  for (let i = 0; i < 3; i++) { onL(c, 0.06, 0.92, 11, 1, 2 + i * 3, 7, 2, "#cf9a62"); onL(c, 0.06, 0.92, 11, 4, 2 + i * 3, 2, 1, "#5d4030"); }
  flat(c, 0.12, 0.12, 13, 1.1, 0.76, "#3f8f73"); flat(c, 0.2, 0.18, 13, 0.95, 0.62, "#4ca284");
  if (back) { cube(c, 0.25, 0.1, 13, 0.7, 0.24, 1, T3("#f0f2ee", "#aab2b4", "#959ea2")); monitor(c, 0.1, 0.24, 13, false); }
  else { monitor(c, 0.1, -0.12, 13, true); cube(c, 0.25, 0.62, 13, 0.7, 0.24, 1, T3("#f0f2ee", "#aab2b4", "#959ea2")); }
  if (extra === "books") { cube(c, 1.45, 0.15, 13, 0.4, 0.3, 3, T3("#ff9d76", "#d9673f", "#b84e2c")); cube(c, 1.45, 0.15, 16, 0.4, 0.3, 3, T3("#7fc4f0", "#4a8fc4", "#3a75a5")); papers(c, 1.35, 0.55, 13); }
  else if (extra === "phone") { cube(c, 1.45, 0.3, 13, 0.34, 0.34, 3, T3("#e8584a", "#b83a30", "#972c25")); papers(c, 1.3, 0.62, 13); }
  else if (extra === "cup") { cube(c, 1.6, 0.4, 13, 0.18, 0.18, 4, WHITE); papers(c, 1.25, 0.3, 13); }
  else papers(c, 1.4, 0.35, 13);
}
function chair(c, back) {  // 등받이가 보이는 의자(back)는 사람 앞에, 아니면 뒤에 그린다
  if (!back) { dot(c, -1, 9, 2, 5, "#3d4454"); dot(c, -5, 13, 11, 1, "#313746"); dot(c, -5, 14, 2, 1, "#313746"); dot(c, 4, 14, 2, 1, "#313746"); }
  cube(c, 0.22, 0.22, 6, 0.56, 0.56, 2, DARK);
}
const SEATC = T3("#6b7588", "#4a5263", "#3a4150", "#8a95a8");
function chairBack(c, front) { if (front) cube(c, 0.18, 0.1, 7, 0.64, 0.15, 17, SEATC); else { cube(c, 0.18, 0.76, 7, 0.64, 0.15, 14, SEATC); onL(c, 0.18, 0.91, 21, 3, 3, 4, 7, "#59637a"); } }
// 앉는 의자 한 벌. 앞을 보는 사람은 등받이가 뒤에(under), 등을 보이는 사람은 앞에(over) 온다
function drawChair(c, dir, x, y, over) {
  const front = dir === "down" || dir === "right", flip = dir === "right";
  if (over) { if (!front) stampAt(c, sprite("chairback", 44, 48, 22, 32, k => { k.translate(0, -HH); chairBack(k, false); }), x, y, flip); }
  else stampAt(c, sprite("chair" + front, 44, 48, 22, 32, k => { k.translate(0, -HH); chair(k, !front); if (front) chairBack(k, true); }), x, y, flip);
}

const THINGS = {
  machine: {w: 2, d: 2, tall: 62, paint(c, v) {
    const dead = v === "dead", body = dead ? T3("#d4d8d6", "#a7afae", "#8b9493", "#eef1f0") : T3("#fff7df", "#3fa287", "#2f836d", "#9fe0cb");
    cube(c, 0.04, 0.04, 0, 1.92, 1.92, 5, T3("#59637a", "#3d4454", "#313746", "#f4bd2f"));
    cube(c, 0.14, 0.14, 5, 1.72, 1.72, 27, body);
    // 앞(왼쪽) 면: 누르는 자리
    onL(c, 0.14, 1.86, 32, 3, 5, 18, 17, "#25313d"); onL(c, 0.14, 1.86, 32, 4, 6, 16, 15, "#3b4c5a"); onL(c, 0.14, 1.86, 32, 4, 18, 16, 3, "#9fb0b6");
    onL(c, 0.14, 1.86, 32, 22, 6, 4, 4, dead ? "#7e8786" : "#f4bd2f"); onL(c, 0.14, 1.86, 32, 22, 12, 4, 8, dead ? "#929b9a" : "#2f836d");
    // 오른쪽 면: 조작반
    onR(c, 1.86, 1.86, 32, 4, 4, 18, 18, "#f3f0e2"); onR(c, 1.86, 1.86, 32, 6, 6, 9, 7, "#173a44"); for (let i = 0; i < 6; i++) onR(c, 1.86, 1.86, 32, 6 + (i % 3) * 3, 15 + (i > 2 ? 3 : 0), 2, 2, ["#e2553f", "#f4bd2f", "#4fa58e", "#8d9ab0", "#8d9ab0", "#5b9fd0"][i]); onR(c, 1.86, 1.86, 32, 17, 7, 3, 10, "#c9d3cf");
    // 위: 실린더 둘과 관
    for (const [x, y] of [[0.35, 0.4], [0.95, 0.4]]) { cube(c, x, y, 32, 0.45, 0.45, 13, T3("#ffffff", "#c3d0d4", "#97a7ae", "#ffffff")); cube(c, x - 0.05, y - 0.05, 45, 0.55, 0.55, 2, DARK); }
    cube(c, 0.4, 1.15, 32, 1.1, 0.4, 5, dead ? GREY : T3("#ffd76a", "#dfa02a", "#bd8420", "#fff0b5"));
    cube(c, 1.55, 0.45, 32, 0.14, 0.14, 10, DARK);
  }},
  belt: {w: 1, d: 1, tall: 14, paint(c) {
    cube(c, 0.1, 0.18, 0, 0.14, 0.64, 7, DARK); cube(c, 0.7, 0.18, 0, 0.14, 0.64, 7, DARK);
    cube(c, 0, 0.1, 6, 1, 0.8, 4, T3("#7b8796", "#e8eeee", "#a9b5b9", "#ffffff")); flat(c, 0, 0.22, 10, 1, 0.56, "#4a5364");
  }, line: null},
  pallet: {w: 2, d: 2, tall: 8, paint(c) {
    for (let i = 0; i < 3; i++) cube(c, 0.1, 0.1 + i * 0.8, 0, 1.8, 0.2, 3, T3("#d9a765", "#a87540", "#8f6033"));
    for (let i = 0; i < 6; i++) cube(c, 0.06 + i * 0.32, 0.08, 3, 0.26, 1.84, 2, T3("#efc68c", "#c6904f", "#a87540"));
  }},
  bin: {w: 1, d: 1, tall: 14, paint(c) { cube(c, 0.1, 0.1, 0, 0.8, 0.8, 12, T3("#7d2f2a", "#e2553f", "#bd3e2c", "#ff9583")); flat(c, 0.2, 0.2, 10, 0.6, 0.6, "#5e2420"); onL(c, 0.1, 0.9, 12, 3, 4, 6, 4, "#ffffff"); }},
  bench: {w: 2, d: 1, tall: 30, paint(c, v) {  // 작업대. v = 검사대 / 공구
    cube(c, 0.05, 0.1, 0, 0.2, 0.8, 11, DARK); cube(c, 1.75, 0.1, 0, 0.2, 0.8, 11, DARK); cube(c, 0.1, 0.15, 3, 1.8, 0.7, 2, GREY);
    cube(c, 0, 0, 11, 2, 1, 3, v === "lab" ? WHITE : T3("#9fc0d8", "#5c86a6", "#47708f", "#d2e6f2"));
    if (v === "lab") {
      cube(c, 0.18, 0.3, 14, 0.4, 0.4, 2, DARK); cube(c, 0.3, 0.32, 16, 0.12, 0.16, 11, DARK); cube(c, 0.26, 0.4, 20, 0.2, 0.3, 6, T3("#ffffff", "#c3d0d4", "#97a7ae"));
      cube(c, 0.85, 0.25, 14, 0.7, 0.5, 2, T3("#72c9ae", "#3f9a80", "#2f7f69")); for (let i = 0; i < 4; i++) flat(c, 0.92 + (i % 2) * 0.3, 0.32 + (i >> 1) * 0.2, 16, 0.16, 0.1, "#fff7df"); papers(c, 1.6, 0.4, 14);
    } else if (v === "tool") {
      cube(c, 0.15, 0.25, 14, 0.55, 0.4, 6, T3("#f0685a", "#c43f33", "#a13027", "#ffb0a4")); cube(c, 0.3, 0.4, 20, 0.25, 0.1, 2, DARK);
      cube(c, 0.95, 0.3, 14, 0.3, 0.3, 5, GREY); flat(c, 1.35, 0.25, 14, 0.4, 0.12, "#59637a"); flat(c, 1.35, 0.5, 14, 0.45, 0.1, "#f4bd2f"); flat(c, 1.4, 0.7, 14, 0.3, 0.1, "#59637a");
    } else {
      cube(c, 0.2, 0.2, 14, 0.5, 0.5, 7, T3("#efc68c", "#c6904f", "#a87540")); cube(c, 1, 0.2, 14, 0.35, 0.35, 5, T3("#ffd76a", "#dfa02a", "#bd8420")); papers(c, 1.45, 0.45, 14);
    }
  }},
  shelf: {w: 1, d: 2, tall: 46, paint(c, v) {  // 왼쪽 벽에 붙은 책장
    cube(c, 0.02, 0, 0, 0.5, 2, 32, T3("#e9c48d", "#a8733f", "#c48e52", "#f8dfb4"));
    for (let r = 0; r < 3; r++) {
      onR(c, 0.52, 2, 32, 2, 3 + r * 10, 28, 8, "#6d4727");
      for (let i = 0, u = 3; u < 28; i++) { const w = 2 + Math.floor(noise(i + r * 9 + v * 31) * 2), h = 5 + Math.floor(noise(i * 3 + r + v) * 3); onR(c, 0.52, 2, 32, u, 11 + r * 10 - h, Math.min(w, 29 - u), h, ["#e2553f", "#3f86bd", "#4fa58e", "#f4bd2f", "#fff7df", "#8e6bbf"][Math.floor(noise(i * 7 + r * 3 + v * 5) * 6)]); u += w; }
    }
    if (v) { cube(c, 0.12, 1.2, 32, 0.3, 0.3, 6, T3("#ffd76a", "#dfa02a", "#bd8420")); cube(c, 0.17, 1.25, 38, 0.2, 0.2, 5, T3("#fff0b5", "#f4bd2f", "#dfa02a")); }  // 상패
    else { cube(c, 0.1, 0.4, 32, 0.34, 0.34, 6, T3("#e98f5a", "#c56a38", "#a85528")); leaves(c, -1, -27, 7, 4); }
  }},
  vending: {w: 1, d: 1, tall: 48, paint(c) {
    cube(c, 0.05, 0.05, 0, 0.75, 0.9, 36, T3("#ff9583", "#b83a30", "#e2553f", "#ffc2b6"));
    onR(c, 0.8, 0.95, 36, 2, 3, 10, 18, "#fff7df"); for (let i = 0; i < 9; i++) onR(c, 0.8, 0.95, 36, 3 + (i % 3) * 3, 4 + Math.floor(i / 3) * 6, 2, 4, ["#4fa58e", "#f4bd2f", "#3f86bd", "#e2553f", "#8e6bbf"][i % 5]); onR(c, 0.8, 0.95, 36, 3, 26, 8, 4, "#5e2420");
  }},
  cooler: {w: 1, d: 1, tall: 40, paint(c) { cube(c, 0.15, 0.25, 0, 0.5, 0.5, 18, WHITE); cube(c, 0.2, 0.3, 18, 0.4, 0.4, 11, T3("#d4f3ff", "#7fcdf0", "#58b0dc", "#ffffff")); onR(c, 0.65, 0.75, 18, 1, 5, 2, 3, "#e2553f"); onR(c, 0.65, 0.75, 18, 5, 5, 2, 3, "#3f86bd"); }},
  plant: {w: 1, d: 1, tall: 40, paint(c, v) { cube(c, 0.28, 0.28, 0, 0.44, 0.44, 9, T3("#8a5a34", "#e98f5a", "#c56a38", "#ffc79f")); leaves(c, 0, -14 - v * 3, 9 + v, 11 + v * 9); leaves(c, -3, -20 - v * 3, 5, 71 + v); }},
  cabinet: {w: 1, d: 1, tall: 24, paint(c, v) {  // 사무실과 작업장 사이 낮은 칸막이장
    cube(c, 0.2, 0, 0, 0.6, 1, 11, v === 1 ? T3("#fffdf0", "#c9d6d1", "#e4ece8", "#ffffff") : T3("#fffdf0", "#c9d6d1", "#e4ece8", "#ffffff"));
    for (let i = 0; i < 2; i++) { onR(c, 0.8, 1, 11, 2 + i * 7, 2, 5, 7, "#a9bab3"); onR(c, 0.8, 1, 11, 3 + i * 7, 5, 3, 1, "#ffffff"); }
    if (v === 1) { cube(c, 0.32, 0.1, 11, 0.36, 0.8, 3, T3("#7a5232", "#e9c48d", "#c6904f")); for (let i = 0; i < 4; i++) leaves(c, 5 - i * 3, -12 + i * 2, 3, i * 17 + 3); }
    else if (v === 2) for (let i = 0; i < 5; i++) cube(c, 0.32, 0.08 + i * 0.17, 11, 0.34, 0.13, 6, [T3("#a8d5f5", "#5b9fd0", "#4a86b4"), T3("#ffc2b6", "#e2796a", "#c05c4e")][i % 2]);
  }},
  coil: {w: 1, d: 1, tall: 18, paint(c) {  // 철판 두루마리
    blob(c, 0, 5, 12, 7, "#7f8e9a"); blob(c, 0, 1, 12, 7, "#b6c3cb"); blob(c, 0, 0, 12, 7, "#e2eaee"); blob(c, 0, 0, 9, 5, "#a9b7c0"); blob(c, 0, 0, 8, 4, "#d4dee3"); blob(c, 0, 0, 5, 3, "#8b9aa5"); blob(c, 0, 1, 4, 2, "#4a5364");
    dot(c, -12, 1, 6, 2, "#f4bd2f"); dot(c, 7, 1, 6, 2, "#f4bd2f"); dot(c, -11, 3, 4, 5, "#d99b1f"); dot(c, 8, 3, 4, 5, "#d99b1f");
  }},
  crates: {w: 1, d: 1, tall: 34, paint(c, v) { cube(c, 0.08, 0.08, 0, 0.84, 0.84, 12, BOXT[0]); onL(c, 0.08, 0.92, 12, 5, 0, 3, 7, "#fff0c9"); if (v) { cube(c, 0.14, 0.14, 12, 0.7, 0.7, 10, BOXT[1]); onL(c, 0.14, 0.84, 22, 4, 0, 3, 6, "#fff0c9"); } }},
  drum: {w: 1, d: 1, tall: 28, paint(c, v) { const k = v ? ["#7cc0ee", "#3f86bd", "#2f6c9c"] : ["#ffd76a", "#dfa02a", "#bd8420"]; dot(c, -8, -8, 17, 16, k[1]); dot(c, 3, -8, 6, 17, k[2]); blob(c, 0, 8, 8, 4, k[1]); dot(c, 3, 8, 5, 2, k[2]); dot(c, -8, -2, 17, 1, k[2]); dot(c, -8, 4, 17, 1, k[2]); blob(c, 0, -9, 8, 4, k[0]); blob(c, 0, -9, 6, 2, k[1]); dot(c, -5, -9, 2, 1, LINE); }},
  sheets: {w: 1, d: 2, tall: 16, paint(c) { cube(c, 0.1, 0.1, 0, 0.8, 1.8, 3, T3("#d9a765", "#a87540", "#8f6033")); for (let i = 0; i < 4; i++) cube(c, 0.08, 0.05 + (i % 2) * 0.04, 3 + i * 2, 0.84, 1.8, 2, T3("#dfe8ec", "#9aa9b2", "#7f8e9a", "#ffffff")); }},
  forklift: {w: 2, d: 1, tall: 40, paint(c) {
    for (const [x, y] of [[0.35, 0.95], [1.1, 0.95]]) { const sx = Math.round((x - y) * HW), sy = Math.round((x + y) * HH); blob(c, sx, sy - 3, 4, 4, "#313746"); blob(c, sx, sy - 3, 1, 1, "#c9d3cf"); }
    cube(c, 0.1, 0.1, 4, 1.15, 0.8, 11, T3("#ffd76a", "#f4ae25", "#cf8c18", "#fff0b5")); cube(c, 0.12, 0.15, 15, 0.4, 0.7, 6, DARK);
    for (const [x, y] of [[0.15, 0.85], [1.05, 0.85], [1.05, 0.15]]) cube(c, x, y - 0.1, 15, 0.1, 0.1, 16, DARK); cube(c, 0.1, 0.1, 31, 1.1, 0.8, 2, T3("#59637a", "#3d4454", "#313746"));
    cube(c, 1.3, 0.2, 1, 0.1, 0.6, 24, DARK); cube(c, 1.4, 0.2, 1, 0.55, 0.14, 2, GREY); cube(c, 1.4, 0.64, 1, 0.55, 0.14, 2, GREY);
  }},
  toolcart: {w: 1, d: 1, tall: 26, paint(c) { cube(c, 0.12, 0.2, 2, 0.76, 0.6, 14, T3("#ff9583", "#e2553f", "#b83a30", "#ffc2b6")); for (let i = 0; i < 3; i++) { onL(c, 0.12, 0.8, 16, 1, 2 + i * 4, 10, 3, "#c43f33"); onL(c, 0.12, 0.8, 16, 4, 3 + i * 4, 4, 1, "#ffe066"); } cube(c, 0.25, 0.3, 16, 0.2, 0.3, 3, GREY); cube(c, 0.55, 0.35, 16, 0.12, 0.12, 6, T3("#ffd76a", "#dfa02a", "#bd8420")); }},
  cones: {w: 1, d: 1, tall: 22, paint(c) { for (const [x, y] of [[0.15, 0.2], [0.55, 0.5]]) { cube(c, x, y, 0, 0.34, 0.34, 2, T3("#ff9a5c", "#e8742c", "#c45a1c")); cube(c, x + 0.07, y + 0.07, 2, 0.2, 0.2, 5, T3("#ff9a5c", "#e8742c", "#c45a1c")); cube(c, x + 0.08, y + 0.08, 7, 0.18, 0.18, 3, WHITE); cube(c, x + 0.11, y + 0.11, 10, 0.12, 0.12, 4, T3("#ff9a5c", "#e8742c", "#c45a1c")); } }},
  sofa: {w: 2, d: 1, tall: 26, paint(c) { const k = T3("#ff9d76", "#d9673f", "#b84e2c", "#ffc7ae"); cube(c, 0, 0, 0, 2, 0.35, 17, k); cube(c, 0, 0.35, 0, 0.25, 0.6, 12, k); cube(c, 0.25, 0.35, 0, 1.5, 0.6, 8, k); onL(c, 0.25, 0.95, 8, 11, 0, 1, 7, "#b84e2c"); cube(c, 1.75, 0.35, 0, 0.25, 0.6, 12, k); }},
  oldbench: {w: 2, d: 1, tall: 14, paint(c) { cube(c, 0.1, 0.3, 0, 0.12, 0.4, 7, DARK); cube(c, 1.75, 0.3, 0, 0.12, 0.4, 7, DARK); cube(c, 0, 0.2, 7, 1.95, 0.55, 2, T3("#c9b79a", "#9c8a6e", "#83735a")); }},
  table: {w: 1, d: 1, tall: 18, paint(c, v) { cube(c, 0.4, 0.4, 0, 0.2, 0.2, 7, DARK); cube(c, 0.08, 0.08, 7, 0.84, 0.84, 2, v ? T3("#c9b79a", "#9c8a6e", "#83735a") : T3("#ffffff", "#c9d6d1", "#a9bab3")); if (!v) { cube(c, 0.25, 0.3, 9, 0.16, 0.16, 3, T3("#ffffff", "#e2553f", "#bd3e2c")); papers(c, 0.6, 0.45, 9); } }},
  stool: {w: 1, d: 1, tall: 16, paint(c, v) { cube(c, 0.3, 0.3, 0, 0.12, 0.12, 6, DARK); cube(c, 0.62, 0.3, 0, 0.12, 0.12, 6, DARK); cube(c, 0.3, 0.62, 0, 0.12, 0.12, 6, DARK); cube(c, 0.62, 0.62, 0, 0.12, 0.12, 6, DARK); cube(c, 0.22, 0.22, 6, 0.56, 0.56, 2, T3("#7fc4f0", "#4a8fc4", "#3a75a5", "#c5e6fb")); if (v) cube(c, 0.22, 0.16, 8, 0.56, 0.1, 10, T3("#7fc4f0", "#4a8fc4", "#3a75a5", "#c5e6fb")); }},
  toolwall: {w: 1, d: 1, tall: 40, paint(c, v) { cube(c, 0.05, 0.02, 0, 0.9, 0.4, 26, v ? T3("#a8d5f5", "#5b9fd0", "#4a86b4", "#e0f2fc") : T3("#ffd76a", "#dfa02a", "#bd8420", "#fff0b5")); for (let i = 0; i < 4; i++) { onL(c, 0.05, 0.42, 26, 2, 3 + i * 6, 11, 4, v ? "#7fbde4" : "#f4bd2f"); onL(c, 0.05, 0.42, 26, 6, 4 + i * 6, 3, 1, LINE); } }},
  desk: {w: 2, d: 1, tall: 34, paint(c, v) { desk(c, v[0] === "b", v.slice(2)); }},
  counter: {w: 4, d: 2, tall: 34, paint(c) {  // ㄴ자 안내 데스크. 두 사람이 안쪽에 앉는다
    const k = T3("#ffffff", "#f3ead2", "#d5c9a8", "#ffffff");
    cube(c, 3.5, 0.1, 0, 0.5, 1.3, 14, k); cube(c, 0, 1.35, 0, 4, 0.5, 14, k);
    onL(c, 0, 1.85, 14, 2, 4, 60, 6, "#5fb395"); for (let i = 0; i < 4; i++) onL(c, 0, 1.85, 14, 5 + i * 15, 6, 8, 2, "#e8f7ef"); onL(c, 0, 1.85, 14, 0, 12, 64, 2, "#b5a67f"); onR(c, 4, 1.85, 14, 2, 4, 24, 6, "#4c9c80"); onR(c, 4, 1.85, 14, 0, 12, 28, 2, "#a3956f");
    monitor(c, 0.9, 1.05, 14, false); monitor(c, 2.7, 1.05, 14, false); papers(c, 0.35, 1.4, 14); papers(c, 2.15, 1.42, 14); cube(c, 3.65, 0.35, 14, 0.2, 0.2, 5, T3("#ffd76a", "#dfa02a", "#bd8420")); leaves(c, 48, 21, 4, 23);
  }},
  lowshelf: {w: 1, d: 1, tall: 26, paint(c, v) {  // 왼쪽 벽을 따라 놓는 낮은 책장
    cube(c, 0.04, 0, 0, 0.5, 1, 13, T3("#fffdf0", "#c9d6d1", "#e4ece8", "#ffffff"));
    onR(c, 0.54, 1, 13, 2, 2, 12, 9, "#7d8d88"); for (let i = 0; i < 5; i++) onR(c, 0.54, 1, 13, 2 + i * 2, 4 + Math.floor(noise(i + v * 9) * 3), 2, 7 - Math.floor(noise(i + v * 9) * 3), ["#e2553f", "#3f86bd", "#4fa58e", "#f4bd2f", "#8e6bbf"][(i + v) % 5]);
    if (v % 3 === 0) { cube(c, 0.15, 0.3, 13, 0.3, 0.4, 4, T3("#e98f5a", "#c56a38", "#a85528")); leaves(c, -3, -13, 5, v * 5 + 7); }
    else if (v % 3 === 1) for (let i = 0; i < 4; i++) cube(c, 0.12, 0.1 + i * 0.2, 13, 0.34, 0.16, 7, [T3("#ffc2b6", "#e2796a", "#c05c4e"), T3("#a8d5f5", "#5b9fd0", "#4a86b4")][i % 2]);
    else { cube(c, 0.14, 0.2, 13, 0.32, 0.6, 5, BOXT[0]); }
  }},
  hrdesk: {w: 1, d: 2, tall: 30, paint(c) {  // 면접 책상. 오른쪽 아래를 보고 앉는다
    cube(c, 0.08, 0.06, 0, 0.84, 0.3, 11, DESK); cube(c, 0.08, 1.64, 0, 0.84, 0.3, 11, DESK); onR(c, 0.75, 1.64, 11, 0, 0, 21, 9, "#5d4030");
    cube(c, 0, 0, 11, 1, 2, 2, DESK); flat(c, 0.12, 0.75, 13, 0.76, 1.05, "#3f8f73"); flat(c, 0.2, 0.83, 13, 0.6, 0.9, "#4ca284");
    papers(c, 0.35, 1, 13); papers(c, 0.4, 1.4, 13); cube(c, 0.55, 0.2, 13, 0.18, 0.18, 4, WHITE); cube(c, 0.2, 0.15, 13, 0.24, 0.4, 5, T3("#a8d5f5", "#5b9fd0", "#4a86b4"));
  }},
  copier: {w: 1, d: 1, tall: 30, paint(c) { cube(c, 0.1, 0.1, 0, 0.8, 0.8, 15, T3("#ffffff", "#dfe7e6", "#b9c6c6", "#ffffff")); cube(c, 0.12, 0.12, 15, 0.76, 0.6, 5, DARK); onL(c, 0.1, 0.9, 15, 2, 3, 9, 3, "#8c999f"); onL(c, 0.1, 0.9, 15, 2, 9, 9, 1, "#8c999f"); onR(c, 0.9, 0.9, 15, 2, 4, 5, 3, "#6cc4f5"); }},
  bossdesk: {w: 3, d: 1, tall: 36, paint(c) {  // 공장장 책상은 셋 폭으로 크게
    const k = T3("#b9764a", "#8a4f2d", "#703e22", "#dda177"); cube(c, 0.05, 0.05, 0, 0.85, 0.9, 14, k); cube(c, 2.1, 0.05, 0, 0.85, 0.9, 14, k); onL(c, 0.9, 0.5, 13, 0, 0, 20, 11, "#432416"); cube(c, -0.02, -0.04, 14, 3.04, 1.08, 2, k);
    for (const u of [0.05, 2.1]) for (let i = 0; i < 3; i++) { onL(c, u, 0.95, 14, 2, 2 + i * 4, 10, 3, "#a3623a"); onL(c, u, 0.95, 14, 6, 3 + i * 4, 2, 1, "#f4bd2f"); }
    flat(c, 0.9, 0.12, 16, 1.2, 0.72, "#2f7f69"); flat(c, 1, 0.2, 16, 1, 0.56, "#3f9a80"); papers(c, 1.2, 0.3, 16); cube(c, 0.95, 0.8, 16, 0.9, 0.12, 4, T3("#fff0b5", "#f4bd2f", "#dfa02a"));
    cube(c, 0.2, 0.3, 16, 0.12, 0.12, 9, DARK); cube(c, 0.1, 0.22, 25, 0.34, 0.34, 4, T3("#72c9ae", "#3f9a80", "#2f7f69")); monitor(c, 2, -0.02, 16, false); cube(c, 0.45, 0.55, 16, 0.3, 0.3, 4, T3("#7fc4f0", "#4a8fc4", "#3a75a5"));
  }},
  bosschair: {w: 1, d: 1, tall: 30, paint(c) { chair(c); cube(c, 0.16, 0.1, 7, 0.68, 0.18, 17, T3("#a3623a", "#8a4f2d", "#703e22", "#dda177")); }},
  boxesOld: {w: 1, d: 1, tall: 30, paint(c) { cube(c, 0.05, 0.1, 0, 0.7, 0.8, 11, BOXT[2]); cube(c, 0.15, 0.2, 11, 0.55, 0.55, 8, BOXT[0]); }},
  tv: {w: 1, d: 1, tall: 40, paint(c) { cube(c, 0.1, 0.05, 0, 0.5, 0.9, 10, WHITE); cube(c, 0.3, 0.08, 11, 0.12, 0.84, 17, DARK); onR(c, 0.42, 0.92, 28, 1, 2, 11, 12, "#6cc4f5"); onR(c, 0.42, 0.92, 28, 3, 5, 5, 5, "#ffe066"); }},
};
const BOXT = [T3("#f3c98d", "#d39a55", "#b57f42", "#ffe3b6"), T3("#ecbd7c", "#c88d49", "#a97337", "#fbd9a6"), T3("#f9d7a2", "#dba766", "#bd8a4e", "#ffecc8")];

// 방 안의 물건. 사람은 이 칸에 들어가지 못한다
const FIXED = [
  ["bossdesk", 1, 2], ["bosschair", 2, 1], ["plant", 0, 0, 1], ["plant", 0, 2, 0], ["shelf", 0, 3, 1], ["shelf", 0, 5, 0], ["vending", 0, 7], ["cooler", 0, 8], ["copier", 0, 9], ["lowshelf", 0, 10, 1], ["lowshelf", 0, 11, 3], ["lowshelf", 0, 12, 2], ["lowshelf", 0, 13, 4],
  ["plant", 4, 0, 0], ["cabinet", 9, 0, 1],
  ["desk", 2, 5, "b phone"], ["desk", 4, 5, "b books"], ["desk", 2, 6, "f cup"], ["desk", 4, 6, "f books"],
  ["desk", 5, 10, "b cup"], ["desk", 7, 10, "b phone"], ["desk", 5, 11, "f books"], ["desk", 7, 11, "f cup"],
  ["counter", 4, 14], ["hrdesk", 1, 14], ["plant", 0, 17, 1], ["cabinet", 1, 17, 1], ["cabinet", 2, 17, 2], ["cabinet", 3, 17, 1], ["plant", 4, 17, 0], ["cabinet", 5, 17, 2], ["plant", 6, 17, 1],
  ["cabinet", 10, 0, 2], ["cabinet", 10, 1, 1], ["cabinet", 10, 2, 2], ["cabinet", 10, 5, 1], ["cabinet", 10, 6, 2], ["cabinet", 10, 7, 1], ["cabinet", 10, 10, 2], ["cabinet", 10, 11, 1], ["cabinet", 10, 12, 2], ["cabinet", 10, 14, 1], ["cabinet", 10, 15, 2], ["cabinet", 10, 16, 2], ["plant", 10, 17, 1],
  ["toolwall", 13, 0, 1], ["toolwall", 16, 0, 0], ["drum", 19, 0, 1], ["drum", 19, 1, 0], ["toolwall", 11, 0, 0], ["crates", 14, 0, 1], ["crates", 18, 0, 0],
  ["bench", 12, 8, "lab"], ["bin", 14, 8], ["bench", 16, 8, "tool"], ["bench", 16, 11, "pack"], ["bench", 14, 14, "pack"],
  ["coil", 11, 11], ["coil", 11, 12], ["coil", 12, 12], ["sheets", 11, 6], ["drum", 19, 7, 0], ["drum", 19, 8, 1], ["crates", 19, 10, 1], ["crates", 19, 11, 0], ["crates", 19, 12, 1], ["forklift", 13, 10],
  ["toolcart", 12, 14], ["cones", 18, 14], ["sheets", 11, 14], ["bench", 16, 16, "tool"], ["crates", 11, 17, 1], ["crates", 12, 17, 0], ["crates", 13, 17, 1], ["crates", 14, 17, 0], ["crates", 17, 17, 1], ["crates", 19, 14, 0], ["crates", 19, 15, 1], ["drum", 19, 17, 1], ["drum", 18, 17, 0], ["plant", 19, 6, 0],
];
const REST = {old: [["oldbench", 7, 4], ["boxesOld", 9, 4], ["table", 7, 5, 1], ["table", 8, 5, 1], ["oldbench", 7, 6]], lounge: [["sofa", 7, 4], ["table", 7, 5, 0], ["table", 8, 5, 0], ["plant", 9, 4, 0], ["oldbench", 7, 6]]};
const STOOLS = [{x: 1, y: 12}, {x: 3, y: 12}];  // 면접 온 지원자가 앉는 자리
const HR = {x: 0, y: 15, dir: "right"};         // 인사담당의 면접 책상
const MACHINES = {1: {x: 11, y: 1}, 2: {x: 14, y: 1}, 3: {x: 17, y: 1}};
const BELT = {x1: 11, x2: 17, y: 3}, PALLET = {x: 18, y: 3}, BIN = {x: 14, y: 8}, TRUCK = {x: 20.5, y: 3}, SCAN = 16;
// 뽑은 직원이 앉거나 서서 일하는 네 자리: 사무실 둘, 작업장 둘
const SEATS = [{x: 4, y: 4, dir: "down", sit: true}, {x: 4, y: 7, dir: "up", sit: true}, {x: 16, y: 7, dir: "down"}, {x: 16, y: 10, dir: "down"}];

function thingOf(name, v) {  // 물건의 그림과, 칸의 가운데에 놓는 둥근 물건인지
  const t = THINGS[name], W = (t.w + t.d) * HW + 6, H = (t.w + t.d) * HH + t.tall + 6, center = name === "coil" || name === "drum";
  return {center, s: sprite(name + "|" + v, W + 8, H, t.d * HW + 7, t.tall + 2 + (center ? 8 : 0), k => t.paint(k, v), t.line === null ? null : LINE)};
}
function thing(c, name, x, y, v) {
  const t = THINGS[name], W = (t.w + t.d) * HW + 6, {s, center} = thingOf(name, v);
  if (name !== "belt" && !center) stampAt(c, sprite("shadow" + t.w + t.d, W + 16, (t.w + t.d) * HH + 12, t.d * HW + 8, 3, k => flat(k, 0.1, 0.14, 0, t.w + 0.12, t.d + 0.12, "rgba(38,24,34,.26)"), null), isoX(x, y), isoY(x, y));
  stampAt(c, s, isoX(x, y), isoY(x, y) + (center ? 4 : 0));
}

function drawBox(c, sx, sy, small, bad, kind = 0) {
  const s = sprite(`box${small}${bad}${kind}`, 22, 26, 11, 12, k => {
    const w = small ? 0.42 : 0.5, h = small ? 7 : 8;
    cube(k, 0, 0, 0, w, w, h, BOXT[kind % 3]); onL(k, 0, w, h, 2, 0, 2, 5, "#fff0c9"); if (bad) { onL(k, 0, w, h, 1, 2, 5, 4, "#e2392c"); } else onR(k, w, w, h, 3, 2, 3, 2, "#fff7e2");
  });
  stampAt(c, s, Math.round(sx), Math.round(sy));
}
function drawMachine(c, w, no) {
  const m = MACHINES[no], on = w.running.includes(no), down = w.broken.includes(no), dead = down && !on, x = isoX(m.x, m.y), y = isoY(m.x, m.y);
  thing(c, "machine", m.x, m.y, dead ? "dead" : "ok");
  c.save(); c.translate(x, y);
  const beat = on && !w.still ? [0, 1, 3, 6, 7, 7, 4, 1][Math.floor(w.time / 90 + no * 3) % 8] : 1;
  onL(c, 0.14, 1.86, 32, 9, 6, 6, 2 + beat, "#e8eeee"); onL(c, 0.14, 1.86, 32, 6, 8 + beat, 12, 3, "#ffffff"); onL(c, 0.14, 1.86, 32, 6, 10 + beat, 12, 1, "#8d9ab0");
  onL(c, 0.14, 1.86, 32, 8, 16, 8, 2, on ? (beat > 5 ? "#fff0a0" : "#ff9a3c") : "#6f7c86");
  if (!dead) { const t = w.still ? 0 : Math.floor(w.time / 200); for (let i = 0; i < 7; i++) onR(c, 1.86, 1.86, 32, 7 + i, 9 + [0, -1, 1, -2, 0, 2, 0][(i + t + no) % 7], 1, 1, on ? "#7af0cc" : "#f4bd2f"); }
  else onR(c, 1.86, 1.86, 32, 7, 9, 7, 1, "#ff6b57");
  const blink = w.still || Math.floor(w.time / 500) % 2;
  cube(c, 1.5, 0.4, 42, 0.26, 0.26, 4, dead ? (blink ? T3("#ff8a78", "#ff4a35", "#d9301e") : T3("#a35a50", "#8a4238", "#74342b")) : on ? T3("#a5ffcb", "#35c77b", "#249a5c") : T3("#ffe58a", "#f4bd2f", "#dfa02a"));
  if (dead && !w.repairing) for (let i = 0; i < 6; i++) {  // 고장 연기
    const p = w.still ? i / 6 : (w.time / 2600 + i / 6) % 1, r = 2 + Math.floor(p * 5);
    blob(c, Math.round(4 + Math.sin(i * 2 + p * 4) * 5 + p * 8), Math.round(-26 - p * 30), r, r - 1, p < 0.35 ? "#6f7788" : p < 0.7 ? "#a4acb8" : "#d3d9de");
  }
  if (down && w.repairing) for (let i = 0; i < 14; i++) {  // 수리 불꽃
    const p = w.still ? noise(i) : (w.time / 480 + noise(i)) % 1, a = noise(i + 30) * 6.3;
    dot(c, Math.round(-14 + Math.cos(a) * p * 18), Math.round(4 + Math.sin(a) * p * 10 + p * p * 14), p < 0.4 ? 2 : 1, p < 0.4 ? 2 : 1, p < 0.3 ? "#ffffff" : p < 0.6 ? "#ffe066" : "#ff9a3c");
  }
  c.restore();
}
function drawBelt(c, w, x) {
  thing(c, "belt", x, BELT.y, 0);
  c.save(); c.translate(isoX(x, BELT.y), isoY(x, BELT.y));
  const shift = w.beltOn && !w.still ? Math.floor(w.time / 70) % 8 : 0;
  for (let i = 0; i < 2; i++) flat(c, ((shift + i * 8) % 16) / 16, 0.22, 10, 0.07, 0.56, "#6f7b8c");
  c.restore();
  for (const b of w.boxes) if (Math.floor(b.x) === x) drawBox(c, isoX(b.x, BELT.y + 0.28), isoY(b.x, BELT.y + 0.28) - 10, true, b.bad);
}
function drawStock(c, w) {
  thing(c, "pallet", PALLET.x, PALLET.y, 0);
  const order = [[0, 0], [1, 0], [0, 1], [2, 0], [1, 1], [0, 2], [2, 1], [1, 2], [2, 2]];
  for (let i = 0; i < w.pallet; i++) { const [a, b] = order[i % 9], z = Math.floor(i / 9); drawBox(c, isoX(PALLET.x + 0.15 + a * 0.58, PALLET.y + 0.15 + b * 0.58), isoY(PALLET.x + 0.15 + a * 0.58, PALLET.y + 0.15 + b * 0.58) - 5 - z * 8, false, false, i); }
}
const scannerSprite = () => sprite("scanner", 44, 60, 22, 40, k => { cube(k, 0.3, 0.02, 0, 0.16, 0.12, 26, T3("#a8d5f5", "#5b9fd0", "#4a86b4")); cube(k, 0.3, 0.86, 0, 0.16, 0.12, 26, T3("#a8d5f5", "#5b9fd0", "#4a86b4")); cube(k, 0.12, 0, 26, 0.52, 1, 9, WHITE); onL(k, 0.12, 1, 35, 2, 2, 5, 4, "#173a44"); onR(k, 0.64, 1, 35, 3, 2, 8, 2, "#5b9fd0"); });
function drawScanner(c, w) {
  const s = scannerSprite();
  stampAt(c, s, isoX(SCAN, BELT.y), isoY(SCAN, BELT.y));
  c.save(); c.translate(isoX(SCAN, BELT.y), isoY(SCAN, BELT.y));
  cube(c, 0.5, 0.4, 35, 0.12, 0.12, 3, w.beltOn ? T3("#a5ffcb", "#35c77b", "#249a5c") : T3("#ffe58a", "#f4bd2f", "#dfa02a"));
  if (w.beltOn) { const z = w.still ? 6 : 2 + Math.floor(w.time / 80) % 12; for (let i = 0; i < 12; i++) dot(c, 5 - i, -10 - z + (i >> 1), 1, 1, "#ff5a4a"); }
  c.restore();
}
const truckSprite = load => sprite("truck" + load, 130, 110, 40, 46, k => {
    for (const x of [0.4, 1.3, 3.1]) { const sx = Math.round((x + 0.3 - 1.95) * HW), sy = Math.round((x + 0.3 + 1.95) * HH); blob(k, sx, sy - 4, 5, 5, "#313746"); blob(k, sx, sy - 4, 2, 2, "#c9d3cf"); }
    cube(k, 0, 0.1, 5, 2.6, 1.8, 4, DARK);
    cube(k, 0, 0.1, 9, 2.6, 0.12, 13, WHITE); cube(k, 0, 0.22, 9, 2.6, 1.56, 1, T3("#a9b5b9", "#7f8e9a", "#7f8e9a"));
    for (let i = 0; i < load; i++) { const a = i % 4, b = Math.floor(i / 4) % 3; cube(k, 0.12 + a * 0.6, 0.3 + b * 0.5, 10, 0.52, 0.44, 10, BOXT[i % 3]); }
    cube(k, 2.52, 0.1, 9, 0.12, 1.8, 13, WHITE); cube(k, 0, 1.78, 9, 2.6, 0.12, 9, T3("#ffffff", "#e8eeee", "#c0cbc9", "#ffffff")); onL(k, 0, 1.9, 18, 6, 3, 28, 3, "#4fa58e");
    const cab = T3("#7fd0b8", "#3fa287", "#2f836d", "#bff0e0"); cube(k, 2.75, 0.15, 5, 1.15, 1.7, 13, cab); cube(k, 2.75, 0.2, 18, 0.85, 1.6, 12, cab);
    onL(k, 2.75, 1.8, 30, 2, 2, 9, 8, "#bfeaf8"); onR(k, 3.6, 1.8, 30, 2, 2, 21, 8, "#bfeaf8"); onR(k, 3.6, 1.8, 30, 4, 3, 4, 7, "#ffffff"); onR(k, 3.9, 1.85, 18, 2, 6, 4, 3, "#fff0a0"); onR(k, 3.9, 1.85, 18, 21, 6, 4, 3, "#fff0a0"); onR(k, 3.9, 1.85, 18, 8, 7, 11, 3, "#313746");
  });
function drawTruck(c, w) {
  if (w.truckX > COLS + 12) return;
  const s = truckSprite(w.truckLoad);
  const x = Math.round(isoX(w.truckX, TRUCK.y)), y = Math.round(isoY(w.truckX, TRUCK.y)), hop = w.truckX > TRUCK.x && !w.still ? Math.floor(w.time / 90) % 2 : 0;
  stampAt(c, s, x, y - hop);
  if (w.truckX > TRUCK.x && !w.still) for (let i = 0; i < 4; i++) { const p = (w.time / 700 + i / 4) % 1; blob(c, Math.round(x - 8 - p * 18), Math.round(y + 14 - p * 12), 2 + Math.floor(p * 4), 1 + Math.floor(p * 3), p < 0.5 ? "#c9d3d8" : "#e4ebee"); }
}
const lowOf = along => sprite("low" + along, 44, 40, 20, 16, k => along === "x" ? cube(k, 0, 0, 0, 1, 0.25, 8, T3("#fffdf0", "#f0e6ca", "#d8ccac", "#ffffff")) : cube(k, 0, 0, 0, 0.25, 1, 8, T3("#fffdf0", "#d8ccac", "#eadfc2", "#ffffff")), null);
function lowWall(c, x, y, along) {  // 앞쪽의 낮은 벽 한 칸
  const s = lowOf(along);
  stampAt(c, s, isoX(x, y), isoY(x, y));
}
function tree(c, x, y, v, w) {
  const snow = snowy(w), spring = w.sky === "봄", s = sprite("tree" + v + (snow ? "s" : spring ? "p" : ""), 48, 66, 24, 52, k => { dot(k, -2, -10, 5, 12, "#8a5a34"); dot(k, 1, -10, 2, 12, "#6d4727"); for (const [a, b, r, q] of [[0, -20, 15, 1], [-4, -30, 12, 2], [3, -38, 8, 3]]) leaves(k, a, b, r, v * 40 + q * 13);
    if (snow) for (const [a, b, r] of [[0, -25, 11], [-4, -35, 9], [3, -42, 6]]) for (let i = 0; i < r * 4; i++) dot(k, a + Math.round((noise(i + r) - 0.5) * r * 2), b + Math.round((noise(i + 31) - 0.6) * r * 0.9), 3, 2, i % 4 ? "#ffffff" : "#dcebf4");
    if (spring) for (const [a, b, r] of [[0, -20, 14], [-4, -30, 11], [3, -38, 7]]) for (let i = 0; i < r * 7; i++) { const g = noise(i + r) * 6.3, d = Math.sqrt(noise(i + 31)) * r; dot(k, a + Math.round(Math.cos(g) * d), b + Math.round(Math.sin(g) * d * 0.9), 3, 2, ["#ffb3cb", "#ffc9da", "#ff9dbb", "#ffe3ec"][i % 4]); }
  });
  // 바람에 흔들린다: 위로 갈수록 한 점씩 밀린다
  const px = isoX(x, y) - s.ax, py = isoY(x, y) + 8 - s.ay, gust = w.sky === "비" || w.sky === "흐림" ? 1.7 : 0.9, lean = w.still ? 0 : Math.sin(w.time / 900 * gust + x * 0.7 + y * 0.4) * gust;
  for (const [top, h, k] of [[0, 16, 1], [16, 14, 0.6], [30, 36, 0]]) c.drawImage(s.img, 0, top, 48, h, px + Math.round(lean * k), py + top, 48, h);
}
function hedge(c, x, y, look) { const snow = look === "눈" || look === "갠 눈"; stampAt(c, sprite("hedge" + snow, 44, 40, 20, 18, k => { cube(k, 0.1, 0.1, 0, 0.9, 0.9, 11, snow ? T3("#ffffff", "#5fa968", "#4b935a", "#e4f0f4") : T3("#86d672", "#4aa655", "#3a8a46", "#a9e892")); for (let i = 0; i < 12; i++) dot(k, -12 + Math.floor(noise(i) * 24), -4 + Math.floor(noise(i + 9) * 14), 2, 1, i % 2 ? "#5cb95f" : "#a9e892"); }), isoX(x, y), isoY(x, y)); }

// ───────── 3. 사람 ─────────
// 머리가 큰 2등신. 앞모습은 왼쪽 아래를, 뒷모습은 왼쪽 위를 보고 그린 뒤 반대쪽은 뒤집는다
const LOOKS = {
  boss:       {skin: "#f8cda6", hair: "#4a3226", top: "#3f7fc4", low: "#2f629c", legs: "#3c4763", hat: "#ffc93a", vest: "#ff8f3a", style: "short"},
  sales:      {skin: "#f8cda6", hair: "#33262a", top: "#3d5fae", low: "#2c4788", legs: "#2f3b63", tie: "#e2392c", style: "slick"},
  production: {skin: "#eab48a", hair: "#a7a29c", top: "#ef8a34", low: "#c66a1e", legs: "#5a6172", hat: "#f7faf6", band: "#3fa287", style: "short", brow: "#8b857f", stout: true},
  quality:    {skin: "#fbd7b8", hair: "#8a5636", top: "#ffffff", low: "#cfdde2", legs: "#4b8f86", coat: true, glasses: true, style: "bun"},
  recorder:   {skin: "#f8cda6", hair: "#57413a", top: "#8e6bbf", low: "#70519c", legs: "#4a4468", style: "bob", collar: true},
  worker:     {skin: "#f3c096", hair: "#3b2c25", top: "#5aa9c9", low: "#4288a6", legs: "#3f5571", hat: "#ffffff", style: "short"},
  hr:         {skin: "#fbd7b8", hair: "#2f2a3a", top: "#a83f55", low: "#862f43", legs: "#3a3448", style: "long", collar: true},
  client:     {skin: "#eebf97", hair: "#8d9199", top: "#43506e", low: "#323c55", legs: "#2f3648", tie: "#3fa287", style: "slick", glasses: true},
  owner:      {skin: "#f3c9a4", hair: "#e9e6df", top: "#8a6a50", low: "#6d523d", legs: "#4a4440", style: "short", scarf: "#c94f3f", brow: "#cfcac0"},
  rival:      {skin: "#f8cda6", hair: "#23222c", top: "#4a4856", low: "#35333f", legs: "#2b2a35", tie: "#6b4a8f", style: "slick"},
  rookie:     {skin: "#fbd7b8", hair: "#2b2629", top: "#8fc3e6", low: "#6aa3cc", legs: "#4a6a8f", cap: "#f4f6f8", style: "bob"},
  // 이름 없는 배경 직원
  guide:      {skin: "#fbd7b8", hair: "#b5693a", top: "#2f9c8a", low: "#237b6d", legs: "#2f4a58", style: "pony", scarf: "#ffd23f"},
  office1:    {skin: "#f3c096", hair: "#e0a83c", top: "#e8584a", low: "#bd3e34", legs: "#46526e", style: "curly"},
  office2:    {skin: "#f8cda6", hair: "#2b2a35", top: "#7cc043", low: "#5e9a2f", legs: "#4a4a5e", style: "spiky"},
  guide2:     {skin: "#f3c096", hair: "#3a2b3f", top: "#2f9c8a", low: "#237b6d", legs: "#2f4a58", style: "bob", scarf: "#ff9d76"},
  office3:    {skin: "#fbd7b8", hair: "#7b3b2e", top: "#f2a7c0", low: "#d17f9c", legs: "#5b4a78", style: "long"},
  office4:    {skin: "#eab48a", hair: "#4b3a30", top: "#5b86d6", low: "#4468b3", legs: "#3a4058", style: "slick", glasses: true, tie: "#ffd23f"},
  runner:     {skin: "#fbd7b8", hair: "#d8733a", top: "#fff3d0", low: "#dccb9c", legs: "#7a4a78", style: "bun", collar: true},
  packer:     {skin: "#e8ad80", hair: "#5a3a28", top: "#f0c23c", low: "#c99a22", legs: "#3f5571", straps: "#4a78b8", style: "pony"},
  porter:     {skin: "#f3c096", hair: "#33262a", top: "#e07b9c", low: "#b85c7c", legs: "#4a5874", cap: "#3f86bd", style: "short"},
  // 뽑을 수 있는 직원
  mechanic:   {skin: "#eab48a", hair: "#2f2624", top: "#59637a", low: "#434b5e", legs: "#39404f", band2: "#e2392c", style: "spiky", straps: "#3b5c9a"},
  clerk:      {skin: "#fbd7b8", hair: "#a9623a", top: "#ffe9a8", low: "#e3c778", legs: "#a34b5e", style: "bob", glasses: true, collar: true},
  inspector:  {skin: "#f3c096", hair: "#2f3140", top: "#e8f3f0", low: "#bcd2cc", legs: "#51618a", coat: true, style: "long"},
  seller:     {skin: "#f8cda6", hair: "#c98a35", top: "#d9527a", low: "#b03a5f", legs: "#3a3f5c", tie: "#ffe066", style: "spiky"},
  buyer:      {skin: "#eab48a", hair: "#5a4436", top: "#4c9a5a", low: "#397a45", legs: "#6a5a45", style: "slick", glasses: true, beard: true},
  safety:     {skin: "#f3c096", hair: "#4a3226", top: "#ffd23f", low: "#d9a71f", legs: "#3c4763", hat: "#58b85c", vest: "#ff6f3a", style: "short"},
  cook:       {skin: "#fbd7b8", hair: "#7a4a30", top: "#ffffff", low: "#d9e2e2", legs: "#5b7fa8", chef: true, style: "bun", apron: "#ff9d76"},
  driver:     {skin: "#e8ad80", hair: "#3b2c25", top: "#8a5a34", low: "#6d4727", legs: "#3f5571", cap: "#e2553f", style: "short", beard: true},
};
const shade = (hex, k) => "#" + [1, 3, 5].map(i => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * k))).toString(16).padStart(2, "0")).join("");
// pose: stand, work, sit(앉아서 손을 움직임), stretch(앉아서 기지개), carry(상자 들기). line은 바깥선 색
function person(look, back, pose, step, line = LINE) {
  return sprite(`p${look}${back}${pose}${step}${line}`, 46, 74, 23, 58, c => {
    const L = LOOKS[look], h2 = shade(L.hair, 0.72), h3 = shade(L.hair, 1.4), sk2 = shade(L.skin, 0.84), legs2 = shade(L.legs, 0.8), low2 = shade(L.low, 0.82), shoe = "#3a2f36";
    const doze = pose === "doze", sit = pose === "sit" || pose === "stretch" || doze, wide = L.stout ? 1 : 0, long = L.coat && !sit ? 3 : 0, reach = pose === "stretch";
    // 다리
    if (!sit) {
      const a = step === 1 ? 2 : 0, b = step === 2 ? 2 : 0;
      dot(c, -5, -8, 5, 7 - a, L.legs); dot(c, 1, -8, 5, 7 - b, legs2); dot(c, 0, -7, 1, 5, shade(L.legs, 0.6));
      dot(c, -7, -2 - a, 7, 2, shoe); dot(c, 0, -2 - b, 6, 2, "#2c242c");
    } else if (!back) {  // 앉은 다리: 무릎이 앞으로 나오고 정강이가 내려간다
      dot(c, 0, -5, 7, 4, legs2); dot(c, 0, -1, 4, 6, legs2); dot(c, -1, 5, 5, 2, "#2c242c");
      dot(c, -7, -5, 7, 5, L.legs); dot(c, -8, 0, 5, 7, L.legs); dot(c, -3, 0, 1, 6, shade(L.legs, 0.6)); dot(c, -10, 7, 7, 2, shoe);
    } else dot(c, -6, -5, 13, 3, legs2);
    c.save(); c.translate(0, sit ? 4 : step && pose !== "work" ? -1 : 0);
    // 몸통: 오른쪽은 그늘, 아래는 허리선
    const B = -19;
    dot(c, -6 - wide, B, 13 + wide * 2, 11 + long, L.top); dot(c, 3, B, 4 + wide, 11 + long, L.low); dot(c, -6 - wide, B + 10 + long, 13 + wide * 2, 1, low2);
    if (L.vest) {
      if (back) { dot(c, -6, B, 13, 9, L.vest); dot(c, -6, B + 5, 13, 1, "#fff7df"); }
      else { dot(c, -6, B, 4, 9, L.vest); dot(c, 3, B, 4, 9, shade(L.vest, 0.85)); dot(c, -6, B + 5, 4, 1, "#fff7df"); dot(c, 3, B + 5, 4, 1, "#fff7df"); }
    }
    if (L.straps) { dot(c, -4, B, 2, 6, L.straps); dot(c, 3, B, 2, 6, shade(L.straps, 0.85)); dot(c, -5, B + 5, 11, 6, L.straps); if (!back) { dot(c, -4, B + 5, 1, 1, "#ffe066"); dot(c, 3, B + 5, 1, 1, "#ffe066"); } }
    if (!back) {
      if (L.tie) { dot(c, -4, B, 6, 2, "#ffffff"); dot(c, -3, B + 2, 4, 2, "#ffffff"); dot(c, -2, B + 1, 2, 8, L.tie); dot(c, -5, B + 1, 1, 4, low2); dot(c, 2, B + 1, 1, 4, low2); }
      if (L.coat) { dot(c, -4, B, 5, 3, "#5fb09d"); dot(c, -3, B + 3, 3, 2, "#5fb09d"); dot(c, -2, B + 5, 1, 9, "#a9bcc2"); dot(c, 2, B + 6, 3, 3, "#ffffff"); dot(c, 2, B + 6, 3, 1, "#e2553f"); }
      if (L.apron) { dot(c, -5, B + 3, 10, 8, L.apron); dot(c, -3, B + 6, 5, 2, "#fff0e4"); }
      if (L.scarf) { dot(c, -4, B, 6, 2, L.scarf); dot(c, -2, B + 2, 3, 3, L.scarf); dot(c, -2, B + 4, 1, 2, shade(L.scarf, 0.8)); }
      if (L.collar) { dot(c, -4, B, 6, 2, "#ffffff"); dot(c, -2, B + 2, 2, 1, "#ffffff"); dot(c, -2, B + 4, 1, 6, low2); }
      if (look === "production") { dot(c, -2, B, 1, 10, "#a9561a"); dot(c, 2, B + 4, 3, 2, "#fff7df"); }
    }
    // 팔: 몸통과 닿는 곳에 진한 선을 넣어 또렷하게
    const move = pose === "work" || sit || pose === "carry", hand = pose === "carry" ? 0 : step ? 1 : 0, sw = pose === "stand" && step ? (step === 1 ? 1 : -1) : 0;
    if (!reach) {
      const l = -9 - wide, q = 7 + wide;
      dot(c, l + 3, B + 2, 1, 7, low2); dot(c, q - 1, B + 2, 1, 7, low2);
      if (move && !back) {
        dot(c, l, B + 1, 3, 6, L.top); dot(c, l + 1, B + 6 + hand, 6, 3, L.top); dot(c, l + 6, B + 6 + hand, 3, 3, L.skin);
        dot(c, q, B + 1, 3, 6, L.low); dot(c, q - 4, B + 7 - hand, 6, 3, L.low); dot(c, q - 6, B + 7 - hand, 3, 3, sk2);
      } else {
        const up = move ? 2 : 0;
        dot(c, l, B + 1 + sw, 3, 8 - up, L.top); dot(c, l, B + 9 + sw - up - (move ? hand : 0), 3, 2, L.skin);
        dot(c, q, B + 1 - sw, 3, 8 - up, L.low); dot(c, q, B + 9 - sw - up - (move ? 1 - hand : 0), 3, 2, sk2);
      }
    }
    // 머리
    const hy = doze ? -35 : -37;
    dot(c, -3, hy + 17, 7, 2, sk2);
    if (L.style === "long" && !back) { dot(c, -9, hy + 6, 4, 15, L.hair); dot(c, 5, hy + 6, 5, 15, h2); }
    if (L.style === "pony") { dot(c, back ? -2 : 8, hy + 4, 5, 14, h2); dot(c, back ? -2 : 8, hy + 4, 3, 12, L.hair); }
    dot(c, -6, hy + 1, 13, 17, L.skin); dot(c, -8, hy + 3, 17, 13, L.skin); dot(c, -9, hy + 6, 19, 7, L.skin); dot(c, 6, hy + 6, 4, 7, sk2); dot(c, 5, hy + 13, 4, 3, sk2); dot(c, -5, hy + 17, 11, 1, sk2);
    if (back) {
      dot(c, -6, hy, 13, 16, L.hair); dot(c, -8, hy + 2, 17, 12, L.hair); dot(c, -9, hy + 4, 19, 8, L.hair); dot(c, 4, hy + 2, 5, 12, h2); dot(c, 5, hy + 4, 5, 8, h2); dot(c, -5, hy + 1, 7, 1, h3); dot(c, -7, hy + 3, 4, 2, h3);
      if (L.style === "bob") { dot(c, -9, hy + 8, 19, 9, L.hair); dot(c, 5, hy + 8, 5, 9, h2); }
      if (L.style === "long") { dot(c, -8, hy + 10, 17, 11, L.hair); dot(c, 4, hy + 10, 5, 11, h2); }
      if (L.style === "pony") { dot(c, -2, hy + 5, 5, 15, h2); dot(c, -2, hy + 5, 3, 14, L.hair); dot(c, -2, hy + 5, 5, 2, "#e2553f"); }
    } else {
      dot(c, -6, hy, 13, 6, L.hair); dot(c, -8, hy + 2, 17, 5, L.hair); dot(c, -9, hy + 4, 19, 3, L.hair); dot(c, 6, hy + 4, 4, 7, h2); dot(c, -5, hy + 1, 7, 1, h3); dot(c, -7, hy + 3, 4, 1, h3);
      if (L.style === "short") { dot(c, -9, hy + 7, 1, 3, L.hair); dot(c, -7, hy + 7, 3, 1, L.hair); dot(c, -2, hy + 7, 4, 1, L.hair); dot(c, 3, hy + 7, 4, 2, L.hair); }
      if (L.style === "slick") { dot(c, -9, hy + 7, 2, 3, L.hair); dot(c, -2, hy + 7, 9, 1, L.hair); dot(c, 2, hy + 8, 5, 1, L.hair); dot(c, -4, hy - 1, 9, 1, L.hair); dot(c, -3, hy + 3, 1, 4, h3); }
      if (L.style === "spiky") { for (let i = 0; i < 4; i++) dot(c, -8 + i * 4, hy + 7, 2, 2 - (i & 1), L.hair); dot(c, -9, hy + 7, 1, 3, L.hair); }
      if (L.style === "curly") { for (const x of [-9, -4, 1]) dot(c, x, hy + 6, 4, 2, L.hair); dot(c, -10, hy + 5, 3, 6, L.hair); }
      if (["bun", "bob", "pony", "long"].includes(L.style)) { dot(c, -7, hy + 7, 5, 1, L.hair); dot(c, -7, hy + 8, 3, 1, L.hair); dot(c, 1, hy + 7, 6, 1, L.hair); dot(c, -9, hy + 7, 2, L.style === "bob" ? 9 : L.style === "long" ? 13 : 5, L.hair); dot(c, 7, hy + 7, 3, L.style === "bob" ? 10 : L.style === "long" ? 14 : 6, h2); }
      // 얼굴: 크고 또렷한 눈, 볼, 입
      if (doze) { dot(c, -6, hy + 11, 4, 1, "#2b1d28"); dot(c, 1, hy + 11, 4, 1, "#2b1d28"); dot(c, -2, hy + 15, 2, 1, "#b0483c"); }
      else if (reach) { dot(c, -6, hy + 11, 4, 1, "#2b1d28"); dot(c, 1, hy + 11, 4, 1, "#2b1d28"); dot(c, -2, hy + 13, 3, 3, "#8e3b33"); }
      else {
        for (const x of [-5, 2]) { dot(c, x, hy + 9, 2, 4, "#2b1d28"); dot(c, x, hy + 9, 1, 1, "#ffffff"); }
        dot(c, -2, hy + 15, 3, 1, "#b0483c");
      }
      dot(c, -8, hy + 13, 2, 1, "#f59a86"); dot(c, 4, hy + 13, 2, 1, "#ef8d79");
      if (L.brow) { dot(c, -6, hy + 7, 3, 1, L.brow); dot(c, 1, hy + 7, 3, 1, L.brow); dot(c, -4, hy + 14, 7, 1, L.brow); }
      if (L.beard) { dot(c, -7, hy + 14, 2, 2, L.hair); dot(c, -5, hy + 14, 9, 3, L.hair); dot(c, 4, hy + 13, 3, 3, h2); dot(c, -2, hy + 15, 3, 1, "#c9695a"); }
      if (L.glasses) for (const x of [-7, 0]) { dot(c, x, hy + 8, 6, 1, "#3b4a66"); dot(c, x, hy + 13, 6, 1, "#3b4a66"); dot(c, x, hy + 8, 1, 6, "#3b4a66"); dot(c, x + 5, hy + 8, 1, 6, "#3b4a66"); dot(c, 6, hy + 10, 3, 1, "#3b4a66"); }
    }
    if (L.style === "spiky") for (const [x, h] of [[-8, 1], [-5, 3], [-1, 3], [3, 3], [6, 1]]) { dot(c, x, hy - h + 1, 3, h, x > 4 ? h2 : L.hair); dot(c, x, hy - h, 2, 1, x > 4 ? h2 : L.hair); }
    if (L.style === "curly") { for (const [x, y] of [[-8, 0], [-4, -2], [1, -2], [5, 0], [8, 4], [-11, 4]]) { dot(c, x, hy + y, 4, 4, x > 3 ? h2 : L.hair); dot(c, x, hy + y, 2, 1, h3); } }
    if (L.style === "bun" && !L.chef) { dot(c, -3, hy - 5, 8, 6, L.hair); dot(c, -2, hy - 6, 6, 1, L.hair); dot(c, 3, hy - 5, 2, 5, h2); dot(c, -2, hy - 5, 3, 1, h3); }
    if (L.band2) { dot(c, -9, hy + 5, 19, 2, L.band2); dot(c, 6, hy + 5, 4, 2, shade(L.band2, 0.8)); }
    if (L.hat) {  // 안전모
      dot(c, -5, hy - 4, 11, 2, L.hat); dot(c, -7, hy - 2, 15, 7, L.hat); dot(c, -8, hy, 17, 5, L.hat); dot(c, 4, hy - 3, 4, 8, shade(L.hat, 0.84)); dot(c, -4, hy - 3, 4, 2, "#ffffff"); dot(c, -1, hy - 5, 3, 9, shade(L.hat, 0.93));
      if (L.band) dot(c, -8, hy + 2, 17, 2, L.band);
      dot(c, back ? -9 : -12, hy + 5, back ? 19 : 22, 2, L.hat); dot(c, back ? -9 : -12, hy + 6, back ? 19 : 22, 1, shade(L.hat, 0.78));
    }
    if (L.cap) { dot(c, -6, hy - 2, 13, 2, L.cap); dot(c, -8, hy, 17, 6, L.cap); dot(c, 4, hy - 1, 5, 7, shade(L.cap, 0.82)); dot(c, -5, hy - 1, 5, 1, shade(L.cap, 1.25)); if (!back) dot(c, -13, hy + 5, 13, 2, shade(L.cap, 0.75)); }
    if (L.chef) { dot(c, -7, hy - 2, 15, 7, "#ffffff"); dot(c, -8, hy - 8, 17, 7, "#ffffff"); dot(c, 4, hy - 8, 5, 13, "#dbe5e6"); dot(c, -7, hy + 3, 15, 1, "#c9d6d8"); }
    if (reach) {  // 깍지를 끼고 머리 위로 쭉
      dot(c, -12, hy + 3, 3, 14, L.top); dot(c, -11, hy - 3, 3, 7, L.top); dot(c, -9, hy - 7, 3, 5, L.top); dot(c, -7, hy - 9, 7, 3, L.skin); dot(c, -9, hy + 16, 4, 5, L.top);
      dot(c, 10, hy + 3, 3, 14, L.low); dot(c, 9, hy - 3, 3, 7, L.low); dot(c, 7, hy - 7, 3, 5, L.low); dot(c, 0, hy - 9, 8, 3, sk2); dot(c, 6, hy + 16, 5, 5, L.low);
    }
    c.restore();
  }, line);
}
const VIEW = {down: [false, false], right: [false, true], left: [true, false], up: [true, true]};  // 방향 → [뒷모습, 뒤집기]
const HOT = "#ff7a00";  // 마우스를 올린 사람의 바깥선
function drawPerson(c, p, w) {
  const [back, flip] = VIEW[p.dir] || VIEW.down, x = Math.round(isoX(p.x, p.y)), y = Math.round(isoY(p.x, p.y)) + HH, step = p.step || 0, line = p.key !== undefined && p.key === w.hot ? HOT : LINE;
  const top = p.sit ? y - 6 : y;
  if (p.sit) {
    if (p.sit !== "stool") drawChair(c, p.dir, x, y);
    stampAt(c, person(p.look, back, p.pose === "stretch" || p.pose === "doze" ? p.pose : "sit", p.pose === "doze" ? 0 : step, line), x, y - 6, flip);
    if (p.sit !== "stool") drawChair(c, p.dir, x, y, true);
  } else {
    blob(c, x, y, 9, 4, p.x < SPLIT ? (p.x > 3.5 && p.y > 13.5 ? "#96928a" : "#8a5a38") : "#9fb0a8");
    if (p.box && back) drawBox(c, x + (flip ? 5 : -5), y - 20, false, false, 0);
    stampAt(c, person(p.look, back, p.box ? "carry" : p.pose || "stand", step, line), x, y, flip);
    if (p.box && !back) drawBox(c, x + (flip ? 4 : -4), y - 14, false, false, 0);
  }
  if (p.pose === "doze") for (let i = 0; i < 2; i++) { const q = w.still ? i : (w.time / 1400 + i / 2) % 1 + i * 0.01, a = x + 12 + Math.floor(q * 6), b = top - 38 - Math.floor(q * 12); dot(c, a, b, 5, 1, "#3b5c9a"); dot(c, a + 3, b + 1, 1, 1, "#3b5c9a"); dot(c, a + 2, b + 2, 1, 1, "#3b5c9a"); dot(c, a + 1, b + 3, 1, 1, "#3b5c9a"); dot(c, a, b + 4, 5, 1, "#3b5c9a"); }  // 졸 때 떠오르는 z
  if (p.tired && (w.still || Math.floor(w.time / 700 + p.x) % 3)) { dot(c, x + 11, top - 31, 3, 4, "#58b6e6"); dot(c, x + 12, top - 33, 1, 2, "#58b6e6"); dot(c, x + 11, top - 30, 1, 2, "#d8f3ff"); }
  if (p.keen) {  // 의욕이 오른 사람: 작은 톱니바퀴 셋이 머리 둘레를 돈다
    const g = sprite("tinygear", 11, 11, 5, 5, k => { dot(k, -1, -4, 3, 9, "#ffc83a"); dot(k, -4, -1, 9, 3, "#ffc83a"); dot(k, -3, -3, 7, 7, "#ffd95e"); dot(k, -1, -1, 3, 3, "#b0701a"); });
    for (let i = 0; i < 3; i++) { const a = (w.still ? 0 : w.time / 620) + i * 2.09; stampAt(c, g, x + Math.round(Math.cos(a) * 17), top - 44 + Math.round(Math.sin(a) * 5)); }
  }
}

// ───────── 4. 한 장면 ─────────
const scenes = {};  // 날씨와 낮밤마다 한 번 그려 두는 배경
let nightLight = null;
const scenery = (night, look) => scenes[night + look] = scenes[night + look] || backdrop(night, look);
function backdrop(night, look) {
  const base = document.createElement("canvas");
  base.width = WORLD.w; base.height = WORLD.h;
  let c = base.getContext("2d", {willReadFrequently: true});
  paintSky(c, night, look); paintGround(c, look); paintFloor(c);
  c.save(); c.translate(OX, OY);  // 벽 아래가 은은하게 어둡다
  for (const [d, a] of [[1.5, 0.05], [0.9, 0.07], [0.4, 0.1]]) { c.globalAlpha = a; flat(c, 0, 0, 0, COLS, d, "#3a2440"); flat(c, 0, 0, 0, d, ROWS, "#3a2440"); }
  c.globalAlpha = 1; c.restore();
  const img = weave(base, look), wall = document.createElement("canvas");
  wall.width = WORLD.w; wall.height = WORLD.h;
  paintWalls(wall.getContext("2d", {willReadFrequently: true}), night);
  c = img.getContext("2d"); c.fine = true; c.scale(FINE, FINE); c.imageSmoothingEnabled = false;
  c.drawImage(finish(wall), 0, 0, WORLD.w, WORLD.h);
  for (let i = ROWS; i < 44; i++) hedge(c, 0, i, look);
  for (let i = COLS + 7; i < 44; i++) hedge(c, i, 0, look);
  return img;
}
// 바닥의 결: 마루에는 나뭇결, 작업장에는 긁힌 자국과 얼룩, 마당에는 풀잎 하나하나
function weave(base, look) {
  const {w, h, px} = doubled(base), out = new Uint32Array(px), snow = look === "눈" || look === "갠 눈", wet = look === "비";
  for (let py = 0; py < h; py++) for (let qx = 0; qx < w; qx++) {
    const p = (qx / 2 - OX) / HW, q = (py / 2 - OY) / HH, x = (p + q) / 2, y = (q - p) / 2;
    if (y < 0 && x < COLS || x < 0 && y < ROWS || q < 0) continue;
    const i = py * w + qx, v = px[i]; let m = 1, r = v & 255, g = v >> 8 & 255, b = v >> 16 & 255;
    if (inRoom(x, y)) {
      const hall = x > 4 && x < SPLIT - 1 && y > 14;
      if (x < SPLIT && !hall && r > g * 1.15) {  // 마루
        const board = Math.floor(y * 4), t = smoothGrain(x * 2.4 + grain(board, 7) * 40, y * 34), knot = smoothGrain(x * 1.6 + board * 3.1, y * 8);
        m += (t - 0.5) * 0.24 + (smoothGrain(x * 0.7, y * 0.7) - 0.5) * 0.12; if (knot > 0.86) m -= 0.13;
        const seam = y * 4 - board; if (seam < 0.09) m -= 0.17; else if (seam < 0.2) m += 0.07;
      } else if (r > 150 && Math.abs(r - b) < 40) {  // 돌과 철판
        m += (smoothGrain(x * 1.3, y * 1.3) - 0.5) * 0.13 + (grain(qx, py) - 0.5) * 0.05;
        const scratch = smoothGrain(x * 1.1 + 50, y * 22); if (scratch > 0.84) m += 0.07; else if (scratch < 0.13) m -= 0.08;
        const oil = smoothGrain(x * 0.55 + 9, y * 0.55 + 4); if (x > SPLIT && oil > 0.7) m -= (oil - 0.7) * 0.55;
      } else m += (grain(qx, py) - 0.5) * 0.09 + ((qx + py) & 1 ? 0.025 : -0.025);  // 융단의 올
    } else if (g > r * 1.04 && g > b * 1.15) {  // 풀밭: 넓은 얼룩 위에 잔 얼룩
      const t = smoothGrain(x * 0.62, y * 0.62), f = smoothGrain(x * 3.1 + 20, y * 3.1);
      m += (t - 0.5) * 0.42 + (f - 0.5) * 0.24 + (grain(qx, py) - 0.5) * 0.12;
      if (t < 0.42) { r *= 0.86; b *= 1.02; } else if (t > 0.62) { r *= 1.1; b *= 0.9; }
    } else m += (smoothGrain(x * 1.7, y * 1.7) - 0.5) * (snow ? 0.06 : 0.15) + (grain(qx, py) - 0.5) * (snow ? 0.03 : 0.11);  // 길과 눈
    out[i] = pack3(r * m | 0, g * m | 0, b * m | 0, 255);
  }
  if (!snow) for (let n = 0; n < 52000; n++) {  // 풀잎. 아래로 갈수록 앞에 그린다
    const py = Math.floor(n / 52000 * (h - 8)) + 6, qx = 2 + Math.floor(grain(n, 3) * (w - 4)), p = (qx / 2 - OX) / HW, q = (py / 2 - OY) / HH, x = (p + q) / 2, y = (q - p) / 2;
    if (q < 0 || x < 0 || y < 0 || inRoom(x, y) || inRoom(x - 0.35, y) || inRoom(x, y - 0.35)) continue;
    const v = px[py * w + qx], r = v & 255, g = v >> 8 & 255, b = v >> 16 & 255;
    if (!(g > r * 1.04 && g > b * 1.15)) continue;
    const t = smoothGrain(x * 0.62, y * 0.62), long = 2 + Math.floor(grain(n, 5) * (t > 0.5 ? 5 : 3)), lean = grain(n, 9) > 0.5 ? 1 : -1, tone = 0.66 + grain(n, 11) * 0.62 + (t - 0.5) * 0.3;
    for (let k = 0; k < long; k++) { const z = tone + k * 0.055, xx = qx + (k > 2 ? lean : 0); out[(py - k) * w + xx] = pack3(r * z * (tone > 1 ? 1.08 : 0.9) | 0, g * z | 0, b * z * 0.84 | 0, 255); }
    if (k9(n) && look !== "비") for (const [a, e] of [[0, 0], [1, 0], [0, -1], [1, -1]]) out[(py - long + e) * w + qx + a] = [0xffffffff, 0xff4dd8ff, 0xffb09eff, 0xffe8b0c8][n & 3];
  }
  return canvasOf(w, h, out);
}
const k9 = n => grain(n, 21) > 0.985;
// 가구와 기계가 바닥에 드리우는 그늘. 창 쪽에서 빛이 들어 오른쪽 아래로 눕고, 바닥에 닿은 곳은 더 짙다
const shadeOf = {};
function shades(lounge) {
  if (shadeOf[lounge]) return shadeOf[lounge];
  const img = document.createElement("canvas"); img.width = WORLD.w * FINE; img.height = WORLD.h * FINE;
  const c = img.getContext("2d"); c.scale(FINE, FINE);
  const path = pts => { c.beginPath(); pts.forEach(([x, y], i) => c[i ? "lineTo" : "moveTo"](isoX(x, y), isoY(x, y))); c.closePath(); };
  path([[0, 0], [COLS, 0], [COLS, ROWS], [0, ROWS]]); c.clip();
  const all = [...FIXED, ...(lounge ? REST.lounge : REST.old)].map(([name, x, y]) => ({x, y, w: THINGS[name].w, d: THINGS[name].d, tall: /shelf|book|vend|locker|plant/i.test(name) ? 1 : 0.55}));
  for (const no in MACHINES) all.push({...MACHINES[no], w: 2, d: 2, tall: 1.1});
  all.push({x: BELT.x1, y: BELT.y, w: BELT.x2 - BELT.x1 + 1, d: 1, tall: 0.4}, {...PALLET, w: 2, d: 2, tall: 0.4});
  c.fillStyle = "#2a1a3c";
  for (const [grow, alpha] of [[1, 0.1], [0.72, 0.09], [0.42, 0.1]]) { c.globalAlpha = 1; const one = document.createElement("canvas"); one.width = img.width; one.height = img.height; const k = one.getContext("2d"); k.scale(FINE, FINE); k.fillStyle = "#2a1a3c";
    for (const {x, y, w, d, tall} of all) { const s = tall * grow; k.beginPath(); [[x, y + d], [x, y], [x + w, y], [x + w + s, y + s * 0.35], [x + w + s, y + d + s * 0.35], [x + s, y + d + s * 0.35]].forEach(([p, q], i) => k[i ? "lineTo" : "moveTo"](isoX(p, q), isoY(p, q))); k.closePath(); k.fill(); }
    c.globalAlpha = alpha; c.drawImage(one, 0, 0, WORLD.w, WORLD.h); }
  c.globalAlpha = 0.2; for (const {x, y, w, d} of all) { const g = 0.09; path([[x - g, y - g], [x + w + g, y - g], [x + w + g, y + d + g], [x - g, y + d + g]]); c.fill(); }
  return shadeOf[lounge] = img;
}
let lampLight = null;
function makeNight(more = []) {  // 밤: 푸른 판 위에 등불 자리만 밝게 계단으로 도려낸 뒤 곱한다
  const img = document.createElement("canvas");
  img.width = WORLD.w; img.height = WORLD.h;
  const c = img.getContext("2d");
  dot(c, 0, 0, WORLD.w, WORLD.h, "#7f8fc8");
  const lamps = [[2.5, 2.5], [4, 6], [8, 5], [0.4, 13.6], [2, 11], [2.5, 13.5], [7, 11], [7, 15], [13, 3], [16, 3], [18.5, 4], [13, 8.5], [17, 9], [22, 4.5], [14, 13], [17, 15], ...more];
  for (const [r, color] of [[86, "#8d9bcd"], [77, "#9fabd3"], [68, "#b4bad6"], [59, "#cccbd6"], [50, "#e2dace"], [41, "#f8e9ca"]]) for (const [x, y] of lamps) blob(c, isoX(x, y), isoY(x, y), r, r >> 1, color);
  return img;
}
function drawWorld(c, w, cam) {
  c.fine = true; c.imageSmoothingEnabled = false;
  c.setTransform(FINE, 0, 0, FINE, -cam.x * FINE, -cam.y * FINE);
  c.drawImage(scenery(w.night > 0.5, w.sky), 0, 0, WORLD.w, WORLD.h);
  c.save(); outside(c, cam); drawSkyLife(c, w, cam); c.restore();
  c.drawImage(shades(w.owned.includes("lounge")), 0, 0, WORLD.w, WORLD.h);
  drawBeams(c, w);
  if (w.hot === null) {  // 상황판에 마우스를 올렸을 때
    c.save(); c.translate(OX, OY);
    for (const [u, v, a, b] of [[56, 0, 80, 2], [56, 30, 80, 2], [56, 0, 2, 32], [134, 0, 2, 32]]) onL(c, 0, 0, WALL, u, v, a, b, "#ff8a1f");
    c.restore();
  }
  const list = [];  // 가운데 칸의 x + y가 작은 것부터 그린다
  const add = (key, paint) => list.push([key, paint]);
  const put = ([name, x, y, v = 0]) => add(x + y + (THINGS[name].w + THINGS[name].d) / 2 + (name === "counter" ? 0.1 : 0), () => thing(c, name, x, y, v));
  FIXED.forEach(put);
  (w.owned.includes("lounge") ? REST.lounge : REST.old).forEach(put);
  for (const s of STOOLS) add(s.x + s.y + 0.9, () => thing(c, "stool", s.x, s.y, 1));
  for (const no in MACHINES) add(MACHINES[no].x + MACHINES[no].y + 2, () => drawMachine(c, w, Number(no)));
  for (let x = BELT.x1; x <= BELT.x2; x++) add(x + BELT.y + 1, () => drawBelt(c, w, x));
  if (w.owned.includes("scanner")) add(SCAN + BELT.y + 1.05, () => drawScanner(c, w));
  add(PALLET.x + PALLET.y + 2, () => drawStock(c, w));
  add(BIN.x + BIN.y + 1.01, () => { for (let i = 0; i < w.bin; i++) drawBox(c, isoX(BIN.x, BIN.y) + (i % 2 ? 4 : -4), isoY(BIN.x, BIN.y) - 1 - (i >> 1) * 5, true, true); });
  for (const s of w.seats) if (s.sit && !s.taken) add(s.x + s.y + 1, () => { const x = isoX(s.x, s.y), y = isoY(s.x, s.y) + HH; drawChair(c, s.dir, x, y); drawChair(c, s.dir, x, y, true); });
  for (const p of w.people) add(p.x + p.y + 1.02, () => drawPerson(c, p, w));
  for (let x = 0; x < COLS; x++) if (x !== 8 && x !== 9) add(x + ROWS + 0.6, () => lowWall(c, x, ROWS, "x"));
  for (let y = 0; y < ROWS; y++) if (y !== 3 && y !== 4) add(COLS + y + 0.6, () => lowWall(c, COLS, y, "y"));
  add(w.truckX + TRUCK.y + 3, () => drawTruck(c, w));
  for (const [x, y, v] of [[3, 24, 1], [13, 23, 2], [18, 23, 3], [28, 2, 1], [28, 8, 2], [27, 14, 3], [5, 27, 2], [0, 29, 3], [15, 28, 1], [3, 34, 1], [11, 30, 3], [32, 4, 2], [30, 10, 1], [35, 2, 3]]) add(x + y + 1, () => tree(c, x, y, v, w));
  for (const m of w.marks) add(m.x + m.y - 0.5, () => {  // 가 봐야 할 곳: 바닥에서 깜빡이는 마름모
    const k = w.still ? 1 : [0, 1, 2, 1][Math.floor(w.time / 220) % 4], x = isoX(m.x, m.y), y = isoY(m.x, m.y) + 8;
    for (let i = 0; i <= 12 + k; i++) { const h = (12 + k - i) >> 1; for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) dot(c, x + sx * i, y + sy * h, 1, 1, "#ff8a1f"); }
  });
  list.sort((a, b) => a[0] - b[0]).forEach(([, paint]) => paint());
  if (w.night > 0) {
    nightLight = nightLight || makeNight();
    if (w.lamp) lampLight = lampLight || makeNight([[4, 2], [6.5, 2.5], [8.5, 1.5]]);  // 이야기 장면에서는 상황판 앞 등을 켠다
    c.save(); c.globalCompositeOperation = "multiply"; c.globalAlpha = Math.round(w.night * 4) / 4; c.drawImage(w.lamp ? lampLight : nightLight, 0, 0); c.restore();
  }
  drawTone(c, w, cam);
  drawAir(c, w, cam);
  drawGlow(c, w);
  for (const f of w.floats) {  // 떠오르는 숫자
    const pic = floater(f.icon, f.text, f.color), half = Math.round(pic.img.width / 2) + 2, right = cam.x + c.canvas.width / (c.out || FINE);
    let x = Math.round(isoX(f.x, f.y));
    if (x > cam.x - 10 && x < right + 10) x = Math.max(cam.x + half, Math.min(right - half, x));  // 화면 가장자리에서 숫자가 잘리지 않게
    const y = Math.round(isoY(f.x, f.y) - f.z - (w.still ? 0 : f.age * 16));
    stampAt(c, pic, x, y);
  }
}

// ───────── 5. 대화창 초상화 (48 × 54점) ─────────
// 그림 얼굴: /faces/이름.webp 한 장에 표정 다섯(무표정, 웃음, 화남, 슬픔, 놀람)이 나란히 있다. 받기 전이거나 없으면 아래의 도트 얼굴을 쓴다
const PORTRAITS = {}, MOODS = ["", "smile", "angry", "sad", "shock"];
const TINT = {sales: "#cfe6f5", production: "#ffe2b8", quality: "#cfeedd"};
function portrait(look) {
  if (!(look in PORTRAITS)) {
    const im = PORTRAITS[look] = new Image();
    im.wait = new Set();
    im.onload = () => { im.ok = true; for (const f of im.wait) f(); im.wait.clear(); };
    im.onerror = () => { im.bad = true; for (const f of im.wait) f(); im.wait.clear(); };
    im.src = `/faces/${look}.webp`;
  }
  return PORTRAITS[look];
}
const DRAWN = ["boss", "sales", "production", "quality", "recorder", "hr", "client", "owner", "rival", "rookie", "mechanic", "clerk", "inspector", "seller", "buyer", "safety", "cook", "driver"];
// 처음 말할 때 얼굴이 늦게 뜨지 않게 켤 때 미리 받아 둔다
if (typeof window !== "undefined" && window.addEventListener && typeof Image !== "undefined") window.addEventListener("load", () => DRAWN.forEach(portrait));
function drawFace(canvas, look, mood = "") {  // mood: "", "smile", "angry", "sad", "shock"
  canvas.dataset.want = look + "/" + mood;
  if (typeof Image !== "undefined" && DRAWN.includes(look) && !portrait(look).bad) {
    const im = portrait(look), put = () => {
      if (canvas.dataset.want !== look + "/" + mood) return;  // 그사이 다른 사람이 말하기 시작했다
      if (im.bad) return drawFace(canvas, look, mood);  // 그림을 못 받으면 도트 얼굴로 그린다
      const n = Math.max(0, MOODS.indexOf(mood)), q = im.height;
      canvas.width = 270; canvas.height = 300; canvas.classList.add("pic");
      const c = canvas.getContext("2d");
      c.drawImage(im, n * q + q * 0.05, 0, q * 0.9, q, 0, 0, 270, 300);
      if (TINT[look]) { c.globalCompositeOperation = "multiply"; c.globalAlpha = 0.18; c.fillStyle = TINT[look]; c.fillRect(0, 0, 270, 300); c.globalCompositeOperation = "source-over"; c.globalAlpha = 1; }
    };
    if (im.ok) return put();
    im.wait.add(put);
    canvas.width = 270; canvas.height = 300; canvas.classList.add("pic");  // 기다리는 동안에는 빈 바탕만 둔다
    const c = canvas.getContext("2d"); c.fillStyle = "#d5e5f0"; c.fillRect(0, 0, 270, 300);
    return;
  }
  canvas.classList.remove("pic");
  const L = LOOKS[look] || LOOKS.worker, w = 48, h = 54;
  canvas.width = w; canvas.height = h;
  const c = canvas.getContext("2d");
  const [b1, b2] = {sales: ["#bfe6f7", "#a5d8ef"], production: ["#ffe7b0", "#ffd98c"], quality: ["#c9f0dd", "#afe3cb"], client: ["#dfe5ee", "#cbd4e2"], owner: ["#f4e3cf", "#ead2b6"], hr: ["#fbdcdc", "#f3c6c8"]}[look] || ["#e6defa", "#d6caf2"];
  dot(c, 0, 0, w, h, b1); for (let y = 0; y < h; y += 6) for (let x = (y / 6 % 2) * 4; x < w; x += 8) dot(c, x, y, 4, 3, b2);
  const s = sprite("face" + look + mood, w + 2, h + 2, 1, 1, k => {
    const sk2 = shade(L.skin, 0.86), sk3 = shade(L.skin, 1.06), h2 = shade(L.hair, 0.72), h3 = shade(L.hair, 1.4), t2 = L.low, t3 = shade(L.top, 0.7);
    if (L.style === "bun") { blob(k, 26, 6, 8, 6, L.hair); dot(k, 21, 2, 6, 2, h3); }
    if (L.style === "pony") { blob(k, 41, 20, 6, 7, h2); dot(k, 38, 20, 8, 20, h2); dot(k, 38, 20, 4, 17, L.hair); dot(k, 37, 16, 3, 5, "#e2553f"); }
    if (L.style === "long") { blob(k, 24, 22, 18, 18, L.hair); dot(k, 6, 22, 36, 28, L.hair); dot(k, 34, 20, 8, 30, h2); }
    if (L.style === "curly") for (const [x, y] of [[10, 12], [17, 6], [26, 5], [35, 8], [40, 15], [8, 20], [41, 23]]) blob(k, x, y, 6, 6, x > 34 ? h2 : L.hair);
    if (L.style === "bob") { blob(k, 24, 24, 17, 18, L.hair); dot(k, 7, 24, 34, 13, L.hair); dot(k, 34, 20, 7, 17, h2); }
    // 어깨와 옷
    blob(k, 24, 53, 21, 11, L.top); dot(k, 3, 50, 42, 6, L.top); blob(k, 36, 54, 9, 9, t2); dot(k, 20, 36, 9, 9, sk2); dot(k, 20, 41, 9, 3, L.skin);
    if (L.tie) { for (let i = 0; i < 6; i++) { dot(k, 17 + i, 42 + i, 3, 3, "#ffffff"); dot(k, 29 - i, 42 + i, 3, 3, "#eef2f4"); } dot(k, 22, 45, 5, 3, L.tie); dot(k, 22, 48, 5, 7, shade(L.tie, 0.86)); dot(k, 22, 48, 2, 7, L.tie); for (let i = 0; i < 9; i++) { dot(k, 13 + i, 43 + i, 3, 3, t3); dot(k, 33 - i, 43 + i, 3, 3, t3); } }
    else if (L.coat) { for (let i = 0; i < 9; i++) dot(k, 16 + i, 42 + i, 17 - i * 2 > 0 ? 17 - i * 2 : 1, 1, "#5fb09d"); for (let i = 0; i < 10; i++) { dot(k, 14 + i, 42 + i, 2, 3, "#aebfc4"); dot(k, 33 - i, 42 + i, 2, 3, "#9db0b6"); } dot(k, 32, 49, 9, 5, "#ffffff"); dot(k, 32, 49, 9, 2, "#3fa287"); }
    else if (L.vest) { dot(k, 9, 46, 8, 9, L.vest); dot(k, 32, 46, 8, 9, shade(L.vest, 0.86)); dot(k, 9, 51, 8, 2, "#fff7df"); dot(k, 32, 51, 8, 2, "#fff7df"); dot(k, 19, 43, 11, 3, "#ffffff"); }
    else if (L.apron) { dot(k, 15, 46, 19, 9, L.apron); dot(k, 16, 43, 3, 4, L.apron); dot(k, 30, 43, 3, 4, L.apron); dot(k, 21, 50, 7, 3, "#fff0e4"); }
    else if (L.straps) { dot(k, 14, 43, 4, 12, L.straps); dot(k, 31, 43, 4, 12, L.straps); dot(k, 14, 50, 21, 5, L.straps); dot(k, 15, 48, 2, 2, "#ffd76a"); dot(k, 32, 48, 2, 2, "#ffd76a"); }
    else { for (let i = 0; i < 5; i++) { dot(k, 17 + i, 42 + i, 5, 2, "#ffffff"); dot(k, 27 - i, 42 + i, 5, 2, "#eef2f4"); } dot(k, 24, 48, 1, 7, t3); if (look === "production") { dot(k, 31, 49, 9, 3, "#fff7df"); dot(k, 9, 52, 8, 2, "#ffe066"); } }
    if (L.scarf && look === "owner") { blob(k, 24, 43, 13, 5, L.scarf); dot(k, 14, 44, 21, 2, shade(L.scarf, 0.8)); dot(k, 28, 45, 6, 10, L.scarf); dot(k, 28, 52, 6, 1, "#ffffff"); }
    // 얼굴
    const fw = L.stout ? 15 : 14;
    dot(k, 24 - fw - 2, 22, 4, 8, sk2); dot(k, 24 + fw - 1, 22, 4, 8, sk2);
    blob(k, 24, 23, fw, 16, L.skin); dot(k, 24 - fw, 16, fw * 2 + 1, 12, L.skin);
    for (let y = 14; y < 38; y++) { const r = Math.round((fw + 0) * Math.sqrt(Math.max(0, 1 - ((y - 23) / 16.4) ** 2))); dot(k, 24 + r - 3, y, 4, 1, sk2); }
    dot(k, 15, 16, 8, 2, sk3);
    // 머리카락
    const top = (color, y0, y1, r) => { for (let y = Math.max(4, y0); y < y1; y++) { const q = Math.round(r * Math.sqrt(Math.max(0, 1 - ((y - 21) / 18) ** 2))); dot(k, 24 - q, y, q * 2 + 1, 1, color); } };
    if (!L.hat && !L.chef && !L.cap) {
      top(L.hair, 3, 13, fw + 2); dot(k, 24 - fw - 2, 12, 5, 9, L.hair); dot(k, 24 + fw - 2, 12, 5, 9, h2); dot(k, 13, 7, 12, 2, h3); dot(k, 16, 5, 6, 1, h3);
      if (L.style === "slick") { for (let i = 0; i < 5; i++) dot(k, 17 + i * 4, 12, 5, 4 - (i >> 1), L.hair); dot(k, 11, 13, 4, 5, L.hair); }
      if (L.style === "spiky") { for (let i = 0; i < 5; i++) { for (let q = 0; q < 5; q++) dot(k, 9 + i * 6 + (q >> 1), 6 - q, 7 - q, 2, i > 3 ? h2 : L.hair); dot(k, 11 + i * 6, 12, 4, 5 - (i % 2) * 2, L.hair); } }
      if (["bun", "bob", "pony", "long", "curly"].includes(L.style)) { for (let i = 0; i < 12; i++) dot(k, 11 + i, 12, 2, 7 - (i >> 1), L.hair); for (let i = 0; i < 14; i++) dot(k, 23 + i, 12, 2, 2 + (i >> 1), i > 9 ? h2 : L.hair); }
      if (L.style === "long") { dot(k, 6, 18, 5, 30, L.hair); dot(k, 38, 18, 4, 30, h2); }
      if (L.style === "bob") { dot(k, 7, 18, 4, 17, L.hair); dot(k, 37, 18, 4, 17, h2); }
      if (L.band2) { dot(k, 9, 12, 31, 4, L.band2); dot(k, 32, 12, 8, 4, shade(L.band2, 0.8)); }
    } else {
      const hat = L.hat || L.cap || "#ffffff"; dot(k, 24 - fw - 1, 14, 4, 9, L.hair); dot(k, 24 + fw - 2, 14, 4, 9, h2);
      if (L.chef) { blob(k, 24, 5, 17, 6, "#ffffff"); dot(k, 11, 6, 27, 9, "#ffffff"); dot(k, 31, 4, 7, 11, "#dbe5e6"); dot(k, 11, 12, 27, 2, "#c9d6d8"); }
      else { top(hat, 1, 13, fw + 2); for (let y = 5; y < 13; y++) { const q = Math.round((fw + 2) * Math.sqrt(Math.max(0, 1 - ((y - 21) / 18) ** 2))); dot(k, 24 + q - 5, y, 6, 1, shade(hat, 0.84)); } dot(k, 15, 5, 9, 2, "#ffffff"); dot(k, 6, 12, 37, 3, shade(hat, 0.92)); dot(k, 6, 14, 37, 1, shade(hat, 0.7)); if (L.band) { dot(k, 9, 9, 31, 3, L.band); dot(k, 21, 4, 7, 4, L.band); } }
    }
    // 눈썹, 눈, 코, 입
    const brow = L.brow || h2;
    const slant = (a, b, c2) => { dot(k, 13, a, 3, 2, brow); dot(k, 15, b, 3, 2, brow); dot(k, 17, c2, 3, 2, brow); dot(k, 32, a, 3, 2, brow); dot(k, 30, b, 3, 2, brow); dot(k, 28, c2, 3, 2, brow); };
    if (mood === "angry") slant(17, 18, 19); else if (mood === "sad") slant(19, 18, 17);
    else { const y = mood === "shock" ? 16 : mood === "smile" ? 18 : 19; dot(k, 14, y, 6, 1, brow); dot(k, 28, y, 6, 1, brow); dot(k, 13, y + 1, 2, 1, brow); dot(k, 33, y + 1, 2, 1, brow); }
    if (mood === "smile") for (const x of [14, 28]) { dot(k, x, 25, 1, 2, "#3a2730"); dot(k, x + 1, 24, 4, 1, "#3a2730"); dot(k, x + 1, 23, 4, 1, "#3a2730"); dot(k, x + 5, 25, 1, 2, "#3a2730"); }
    else if (mood === "shock") for (const x of [14, 28]) { dot(k, x, 21, 6, 8, "#ffffff"); dot(k, x, 20, 6, 1, "#3a2730"); dot(k, x + 2, 23, 3, 4, "#4a3140"); dot(k, x + 2, 23, 1, 1, "#ffffff"); }
    else if (mood === "sad") for (const x of [14, 28]) { dot(k, x, 23, 6, 5, "#ffffff"); dot(k, x, 22, 6, 1, "#3a2730"); dot(k, x + 1, 24, 4, 4, "#4a3140"); dot(k, x + 1, 26, 4, 2, "#7a4d3f"); dot(k, x + 2, 24, 1, 1, "#ffffff"); }
    else for (const x of [14, 28]) { dot(k, x, 22, 6, 6, "#ffffff"); dot(k, x, 21, 6, 1, "#3a2730"); dot(k, x + 1, 22, 4, 6, "#4a3140"); dot(k, x + 1, 25, 4, 3, "#7a4d3f"); dot(k, x + 2, 22, 2, 2, "#ffffff"); }
    dot(k, 24, 27, 1, 3, sk2); dot(k, 23, 29, 2, 1, shade(L.skin, 0.72)); dot(k, 11, 29, 4, 2, "#f7a08c"); dot(k, 33, 29, 4, 2, "#f0937f");
    if (mood === "smile") { dot(k, 10, 28, 6, 3, "#f58d7a"); dot(k, 32, 28, 6, 3, "#ee7f6d"); dot(k, 18, 32, 13, 1, "#8e3b33"); dot(k, 19, 33, 11, 2, "#ffffff"); dot(k, 20, 35, 9, 1, "#c4574a"); dot(k, 21, 36, 7, 1, "#8e3b33"); }
    else if (mood === "angry") { dot(k, 10, 28, 5, 3, "#ee7a62"); dot(k, 33, 28, 5, 3, "#e56f58"); dot(k, 20, 33, 9, 1, "#8e3b33"); dot(k, 18, 34, 2, 2, "#8e3b33"); dot(k, 29, 34, 2, 2, "#8e3b33"); }
    else if (mood === "sad") { dot(k, 21, 34, 7, 1, "#a34a3f"); dot(k, 20, 35, 1, 1, "#a34a3f"); dot(k, 28, 35, 1, 1, "#a34a3f"); }
    else if (mood === "shock") { dot(k, 21, 32, 7, 6, "#7a2f2a"); dot(k, 22, 31, 5, 8, "#7a2f2a"); dot(k, 22, 36, 5, 2, "#d9685a"); dot(k, 37, 15, 2, 2, "#8fd4f5"); dot(k, 36, 17, 4, 4, "#8fd4f5"); dot(k, 36, 17, 1, 2, "#ffffff"); }
    else if (look === "sales" || look === "seller" || look === "cook") { dot(k, 19, 32, 11, 1, "#8e3b33"); dot(k, 20, 33, 9, 2, "#ffffff"); dot(k, 21, 35, 7, 1, "#c4574a"); }
    else { dot(k, 20, 33, 9, 1, "#a34a3f"); dot(k, 19, 32, 1, 1, "#a34a3f"); dot(k, 29, 32, 1, 1, "#a34a3f"); }
    if (look === "production") { dot(k, 17, 30, 7, 2, L.brow); dot(k, 25, 30, 7, 2, L.brow); }
    if (L.beard) { dot(k, 13, 30, 3, 5, L.hair); dot(k, 33, 30, 3, 5, h2); dot(k, 15, 35, 19, 3, L.hair); dot(k, 18, 30, 13, 1, L.hair); }
    if (L.glasses) for (const x of [12, 26]) { dot(k, x, 20, 10, 1, "#3b4a66"); dot(k, x, 29, 10, 1, "#3b4a66"); dot(k, x, 20, 1, 10, "#3b4a66"); dot(k, x + 9, 20, 1, 10, "#3b4a66"); dot(k, 22, 24, 4, 1, "#3b4a66"); }
  });
  stampAt(c, s, 0, 0);
}
