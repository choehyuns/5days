"use strict";
// 도트 공장. 배경(web/map)과 사람은 같은 굵기의 도트로 줄인 그림이고, 움직임과 날씨와 빛은 여기서 그린다. draw.js와 air.js 다음에 읽는다.
// 배경 그림은 도트 공장과 같은 자리에 그려져 있다. 그래서 도트 물건의 윤곽(sprite)을 틀로 삼아 배경에서 그 물건만 오려 내고, 사람 앞에 다시 얹어 가려지게 한다.
// 그림을 받지 못하면(PAINT.ready가 거짓) draw.js가 코드로 그린 공장이 나온다.
const PX = 2, CELL = {w: 48, h: 80, across: 4}, TALL = 40;  // 배경 한 점의 촘촘함, 사람 그림 한 칸의 크기, 사람 키(점)
const WHO = ["boss", "sales", "production", "quality", "recorder", "hr", "client", "owner", "rival", "rookie", "mechanic", "clerk", "inspector", "seller", "buyer", "safety", "cook", "driver", "worker", "guide", "guide2", "office1", "office2", "office3", "office4", "packer", "runner", "porter"];
const PAINT = {ready: false, out: 2, img: {}, then: []};
const OLD = {x: 440, y: 180, w: 320, h: 130};  // 낡은 휴게실·고장 기계 그림이 배경의 어디인지(점)
function picture(name) {  // 받은 그림. 아직 없으면 받기 시작하고 null
  let p = PAINT.img[name];
  if (!p) { p = PAINT.img[name] = new Image(); p.onload = () => { p.ok = true; if (!PAINT.ready && ["day", "people", "goods", "old"].every(n => (PAINT.img[n] || {}).ok)) { PAINT.ready = true; PAINT.then.forEach(f => f()); } }; p.src = `/map/${name}.webp?v=7`; }
  return p.ok ? p : null;
}
if (typeof Image !== "undefined") ["day", "people", "goods", "old", "night"].forEach(picture);

// ───────── 오려 내기 ─────────
const cuts_ = new Map();
function trim(c, W, H) {  // 틀의 계단은 굵어서 물건 바깥의 바닥이 몇 점씩 딸려 온다. 네 방향에서 들어가며 물건의 짙은 테두리를 만날 때까지(여섯 점 안쪽) 지운다
  let d; try { d = c.getImageData(0, 0, W, H); } catch { return; }
  const p = d.data, was = new Uint8Array(W * H), DEEP = 6; for (let i = 0; i < W * H; i++) was[i] = p[i * 4 + 3] > 127 ? 1 : 0;
  const dark = i => p[i * 4] * 3 + p[i * 4 + 1] * 6 + p[i * 4 + 2] < 720;
  const scan = (from, step, n) => { for (let q = 0; q < n; q++) { const i = from + step * q; if (!was[i] || (q && was[i - step])) continue; let t = 0; while (t <= DEEP && q + t < n && was[i + step * t] && !dark(i + step * t)) t++; if (t <= DEEP && q + t < n && was[i + step * t]) for (let e = 0; e < t; e++) p[(i + step * e) * 4 + 3] = 0; } };
  for (let x = 0; x < W; x++) { scan(x, W, H); scan(x + W * (H - 1), -W, H); }
  for (let y = 0; y < H; y++) { scan(y * W, 1, W); scan(y * W + W - 1, -1, W); }
  c.globalCompositeOperation = "source-over"; c.putImageData(d, 0, 0);
}
function cut(from, area, s, x, y, key) {  // 배경 from에서 윤곽 s가 (x, y)에 놓였을 때 덮는 만큼
  const id = `${from}|${key}|${x},${y}`;
  let k = cuts_.get(id);
  if (k) return k;
  const im = picture(from); if (!im) return null;
  k = document.createElement("canvas"); k.width = Math.ceil(s.img.width * PX); k.height = Math.ceil(s.img.height * PX);
  const c = k.getContext("2d"); c.imageSmoothingEnabled = false;
  for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) c.drawImage(s.img, dx, dy, s.img.width * PX, s.img.height * PX);  // 틀보다 한 점 넓게 오린 뒤 다듬는다
  c.globalCompositeOperation = "source-in";
  const a = area || {x: 0, y: 0, w: WORLD.w, h: WORLD.h}, z = im.width / a.w;
  c.drawImage(im, (x - s.ax - a.x) * z, (y - s.ay - a.y) * z, s.img.width * z, s.img.height * z, 0, 0, s.img.width * PX, s.img.height * PX);
  trim(c, k.width, k.height);
  cuts_.set(id, k);
  return k;
}
const layCut = (c, k, s, x, y, flip) => { if (!k) return; if (!flip) return c.drawImage(k, x - s.ax, y - s.ay, s.img.width, s.img.height); c.save(); c.translate(x, y); c.scale(-1, 1); c.drawImage(k, -s.ax, -s.ay, s.img.width, s.img.height); c.restore(); };
const skyDay = w => snowy(w) ? "snow" : w.sky === "비" || w.sky === "흐림" ? "rain" : "day", skyNight = w => snowy(w) ? "nsnow" : "night";
function layers(w, old) {  // 지금 겹쳐 그릴 배경들 [이름, 진하기]. 해가 지는 동안에는 낮과 밤을 겹친다
  const d = old ? "old" : picture(skyDay(w)) ? skyDay(w) : "day", n = old ? "oldnight" : picture(skyNight(w)) ? skyNight(w) : "night", k = Math.max(0, Math.min(1, w.night));
  if (k < 0.02 || !picture(n)) return [[d, 1]];
  return k > 0.98 ? [[n, 1]] : [[d, 1], [n, k]];
}
function relief(c, w, s, x, y, key, old) {  // 물건 하나를 배경에서 오려 제자리에 얹는다
  for (const [name, k] of layers(w, old)) { c.globalAlpha = k; layCut(c, cut(name, old ? OLD : null, s, x, y, key), s, x, y); }
  c.globalAlpha = 1;
}

// ───────── 붓 ─────────
const puff = (c, x, y, r, color, a = 1) => { c.globalAlpha = a; c.fillStyle = color; c.beginPath(); c.ellipse(x, y, r, r * 0.92, 0, 0, 7); c.fill(); c.globalAlpha = 1; };
const shine = (c, x, y, r, rgb, a) => { const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, `rgba(${rgb},${a})`); g.addColorStop(1, `rgba(${rgb},0)`); c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2); };
const poly = (c, pts, fill, line) => { c.beginPath(); pts.forEach(([x, y], i) => c[i ? "lineTo" : "moveTo"](x, y)); c.closePath(); if (fill) { c.fillStyle = fill; c.fill(); } if (line) { c.strokeStyle = line; c.lineWidth = 0.55; c.lineJoin = "round"; c.stroke(); } };
const at3 = (x, y, z) => [isoX(x, y), isoY(x, y) - z];
const crates = {};
function crate(size, high, bad) {  // 골판지 상자 한 개를 점 하나하나 찍어 둔다. 비스듬한 선이 2:1 계단으로 딱 떨어져 움직여도 깨지지 않는다
  const id = `${size}|${high}|${bad}`; if (crates[id]) return crates[id];
  const a = Math.round(size * HW) * 2, b = a / 2, h = Math.round(high * 2), k = document.createElement("canvas"); k.width = a * 2 + 2; k.height = b * 2 + h + 2;
  const face = (px, py) => {  // 뒤쪽 모서리에서 잰 점이 어느 면인가: 1 윗면, 2 왼쪽, 3 오른쪽, 0 바깥
    const u = ((py + h) / b + px / a) / 2, v = ((py + h) / b - px / a) / 2;
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1) return [1, u, v];
    if (px < 0) { const q = px / a + 1, top = (q + 1) * b - h; return q >= 0 && py >= top && py <= top + h ? [2, q, (py - top) / h] : [0]; }
    const q = 1 - px / a, top = (q + 1) * b - h; return q >= 0 && py >= top && py <= top + h ? [3, q, (py - top) / h] : [0];
  };
  const c = k.getContext("2d"), at = (x, y) => face(x - a - 1 + 0.5, y - h - 1 + 0.5);
  for (let y = 0; y < k.height; y++) for (let x = 0; x < k.width; x++) {
    const [f, u, v] = at(x, y); if (!f) continue;
    const edge = [at(x + 1, y), at(x - 1, y), at(x, y + 1), at(x, y - 1)].map(q => q[0]), tape = f === 1 ? u > 0.4 && u < 0.6 : f === 2 && u > 0.4 && u < 0.6 && v < 0.4;
    c.fillStyle = edge.includes(0) ? "#33221a" : f !== 1 && edge.includes(1) ? "#8a5f38" : f === 2 && edge.includes(3) ? "#8a5f38" : bad && f === 2 && v > 0.45 && v < 0.8 ? "#c8402f" : tape ? (f === 1 ? "#ecd2a0" : "#dcbc86") : f === 1 ? "#d9a765" : f === 2 ? "#c48d50" : "#a06f3f";
    c.fillRect(x, y, 1, 1);
  }
  return crates[id] = {img: k, ax: (a + 1) / 2, ay: (h + 1) / 2};
}
function carton(c, sx, sy, size = 0.5, high = 8, bad = false) {  // (sx, sy)는 상자 바닥의 뒤쪽 모서리
  const s = crate(size, high, bad); c.drawImage(s.img, Math.round(sx) - s.ax, Math.round(sy * 2) / 2 - s.ay, s.img.width / PX, s.img.height / PX);
}
// 의자, 트럭, 검사 장비: 윤곽대로 오려 둔 그림(goods). [그림에서의 자리 x, y, 폭, 높이, 기준점 x, y(점)]
const PARTS = {front: [0, 0, 104, 104, 26, 38], back: [104, 0, 104, 104, 26, 38], rest: [208, 0, 104, 104, 26, 38], truck: [0, 104, 196, 148, 34, 24], side: [196, 104, 196, 148, 34, 24], scan: [312, 0, 64, 108, 18, 38]};
function part(c, w, name, x, y, flip) {
  const [sx, sy, sw, sh, ax, ay] = PARTS[name], im = shaded("goods", w);
  c.save(); c.translate(Math.round(x), Math.round(y * 2) / 2); if (flip) c.scale(-1, 1); c.drawImage(im, sx, sy, sw, sh, -ax, -ay, sw / PX, sh / PX); c.restore();
}
const dusk = {};
function shaded(name, w) {  // 밤에는 불 켜진 실내만큼만 조금 푸르게
  const im = PAINT.img[name];
  if (w.night < 0.5) return im;
  if (dusk[name]) return dusk[name];
  const k = dusk[name] = Object.assign(document.createElement("canvas"), {width: im.width, height: im.height}), c = k.getContext("2d");
  c.drawImage(im, 0, 0); c.globalCompositeOperation = "multiply"; c.fillStyle = name === "people" ? "#f1ecf7" : "#d9d4e6"; c.fillRect(0, 0, im.width, im.height); c.globalCompositeOperation = "destination-in"; c.drawImage(im, 0, 0);
  return k;
}
function seat(c, w, dir, x, y, over) {  // 앞을 보는 사람은 의자가 뒤에, 등을 보이는 사람은 등받이가 앞에 온다
  const front = dir === "down" || dir === "right";
  if (over) { if (!front) part(c, w, "rest", x, y, dir === "left"); } else part(c, w, front ? "front" : "back", x, y, front ? dir === "right" : dir === "left");
}

// ───────── 사람 ─────────
const inPlate = s => s.x === SEATS[0].x && s.y === SEATS[0].y;  // 이 의자는 배경 그림에 이미 있다
function paintPerson(c, p, w) {
  const [back, flip] = VIEW[p.dir] || VIEW.down, x = Math.round(isoX(p.x, p.y)), y = Math.round(isoY(p.x, p.y)) + HH, no = Math.max(0, WHO.indexOf(p.look)), step = p.step || 0, walking = !p.sit && !p.pose && step > 0;
  const im = shaded("people", w), wide = TALL * CELL.w / CELL.h, sx = (no % CELL.across * 4 + (back ? 2 : 0) + (walking ? 1 : 0)) * CELL.w, sy = Math.floor(no / CELL.across) * CELL.h;
  const breath = w.still ? 0 : 0, bob = walking ? -1 : p.pose || p.sit ? (step ? -1 : 0) : 0, hot = p.key !== undefined && p.key === w.hot;
  let top = y - TALL;
  const slice = (from, to, dy, dh) => c.drawImage(im, sx, sy + CELL.h * from, CELL.w, CELL.h * (to - from), -wide / 2, dy, wide, dh);
  if (!p.sit) { c.fillStyle = "rgba(30,18,40,.26)"; c.beginPath(); c.ellipse(x + 1, y, 8, 3.2, 0, 0, 7); c.fill(); }
  else if (p.sit !== "stool" && !inPlate(p)) seat(c, w, p.dir, x, y);
  if (p.box && back) carton(c, x + (flip ? 5 : -5), y - 24, 0.55, 8);
  c.save(); c.translate(x, 0); if (flip) c.scale(-1, 1);
  const lay = () => {
    if (!p.sit) return slice(0, 1, y - TALL + 1 + bob, TALL);
    const up = TALL * 0.7, low = y - 7 + (p.pose === "stretch" ? -2 : 0);
    if (!back) slice(0.8, 1, low, p.sit === "stool" ? 8 : 7);  // 앉으면 다리가 앞으로 접혀 짧아 보인다
    if (p.pose === "doze") { c.save(); c.translate(0, low); c.rotate(0.1); slice(0, 0.7, -up + 1, up); c.restore(); } else slice(0, 0.7, low - up + bob - breath, up + breath);
    top = low - up;
  };
  if (hot) { c.shadowColor = HOT; c.shadowBlur = 3.2 * PAINT.out; lay(); lay(); }
  lay(); c.restore();
  if (p.box && !back) carton(c, x + (flip ? 4 : -4), y - 20 + bob, 0.55, 8);
  if (p.sit && p.sit !== "stool") seat(c, w, p.dir, x, y, true);
  if (p.pose === "doze") { c.fillStyle = "#3b5c9a"; for (let i = 0; i < 2; i++) { const q = w.still ? i / 2 : (w.time / 1400 + i / 2) % 1; c.globalAlpha = 1 - q * 0.7; c.font = `800 ${6 + q * 4}px sans-serif`; c.fillText("z", x + 9 + q * 6, top + 6 - q * 12); } c.globalAlpha = 1; }
  if (p.tired && (w.still || Math.floor(w.time / 700 + p.x) % 3)) { c.fillStyle = "#6cc3ee"; c.strokeStyle = "#2f6f9c"; c.lineWidth = 0.4; c.beginPath(); c.moveTo(x + 10, top + 4); c.quadraticCurveTo(x + 13.4, top + 9.5, x + 10, top + 10); c.quadraticCurveTo(x + 6.8, top + 9.5, x + 10, top + 4); c.fill(); c.stroke(); }
  if (p.keen) for (let i = 0; i < 3; i++) {  // 의욕이 오른 사람: 작은 톱니바퀴 셋이 머리 둘레를 돈다
    const a = (w.still ? 0 : w.time / 620) + i * 2.09; c.save(); c.translate(x + Math.cos(a) * 15, top + 3 + Math.sin(a) * 4.5); c.rotate(a * 1.5); c.fillStyle = "#ffc83a"; for (let t = 0; t < 4; t++) { c.rotate(Math.PI / 4); c.fillRect(-0.9, -4, 1.8, 8); } c.beginPath(); c.arc(0, 0, 2.9, 0, 7); c.fill(); c.fillStyle = "#a8620c"; c.beginPath(); c.arc(0, 0, 1.2, 0, 7); c.fill(); c.restore();
  }
}

// ───────── 기계와 물건 ─────────
function paintMachine(c, w, no) {
  const m = MACHINES[no], on = w.running.includes(no), down = w.broken.includes(no), dead = down && !on, x = isoX(m.x, m.y), y = isoY(m.x, m.y), t = w.still ? 0 : w.time;
  if (dead) relief(c, w, thingOf("machine", "ok").s, x, y, "machine", true);
  else { const s = thingOf("machine", "ok").s; relief(c, w, s, x, y, "machine"); }
  const beat = Math.floor(t / 90 + no * 3) % 8, lamp = [x + 17.5, y - 29];
  if (on) { c.save(); c.globalCompositeOperation = "lighter"; shine(c, x - 14, y + 5, 15, "255,150,60", beat > 3 && beat < 6 ? 0.55 : 0.2); shine(c, ...lamp, 8, "90,255,150", 0.6); c.restore(); }
  if (dead && (w.still || Math.floor(t / 500) % 2)) { c.save(); c.globalCompositeOperation = "lighter"; shine(c, ...lamp, 12, "255,60,40", 0.85); c.restore(); }
  if (dead && !w.repairing) for (let i = 0; i < 6; i++) { const p = w.still ? i / 6 : (t / 2600 + i / 6) % 1; puff(c, x + 2 + Math.sin(i * 2 + p * 4) * 5 + p * 8, y - 28 - p * 32, 2 + p * 6, p < 0.4 ? "#5f6675" : "#9aa2ae", (1 - p) * 0.6); }
  if (down && w.repairing) for (let i = 0; i < 16; i++) { const p = w.still ? noise(i) : (t / 480 + noise(i)) % 1, a = noise(i + 30) * 6.3; puff(c, x - 14 + Math.cos(a) * p * 18, y + 4 + Math.sin(a) * p * 10 + p * p * 14, p < 0.4 ? 0.9 : 0.5, p < 0.3 ? "#ffffff" : p < 0.6 ? "#ffe066" : "#ff9a3c"); }
  if (on && !w.still) {
    for (let i = 0; i < 4; i++) { const p = (t / 1700 + i / 4 + no * 0.3) % 1; puff(c, x + 14 + p * 9 + Math.sin(i * 3 + p * 6) * 3, y - 34 - p * 24, 1.6 + p * 5, "#ffffff", (1 - p) * 0.55); }
    if (beat === 4 || beat === 5) for (let i = 0; i < 6; i++) puff(c, x - 15 + noise(i + no) * 13 + (beat - 4) * (i - 2) * 3, y + 8 + noise(i + 9) * 5 + (beat - 4) * 4, 0.6, i % 2 ? "#ffe066" : "#ffffff");
  }
}
function paintTruck(c, w) {
  if (w.truckX > COLS + 12) return;
  const x = isoX(w.truckX, TRUCK.y), y = isoY(w.truckX, TRUCK.y), go = w.truckX > TRUCK.x && !w.still, hop = go ? (Math.sin(w.time / 45) > 0.6 ? 0.5 : 0) : 0, X = w.truckX, Y = TRUCK.y;
  poly(c, [at3(X - 0.1, Y + 0.2, 0), at3(X + 4, Y + 0.2, 0), at3(X + 4.1, Y + 2.3, 0), at3(X, Y + 2.3, 0)], "rgba(20,16,34,.3)");
  part(c, w, "truck", x, y - hop);
  const load = []; for (let i = 0; i < w.truckLoad; i++) load.push([0.12 + i % 4 * 0.6, 0.3 + Math.floor(i / 4) % 3 * 0.5]);
  for (const [a, b] of load.sort((p, q) => p[0] + p[1] - q[0] - q[1])) { const [sx, sy] = at3(X + a, Y + b, 11); carton(c, sx, sy - hop, 0.5, 9); }
  if (w.truckLoad) part(c, w, "side", x, y - hop);
  if (w.night > 0.3) { c.fillStyle = `rgba(24,20,66,${0.3 * w.night})`; c.save(); c.globalCompositeOperation = "source-over"; c.restore(); }
  if (go) for (let i = 0; i < 5; i++) { const p = (w.time / 700 + i / 5) % 1; puff(c, x - 8 - p * 18, y + 12 - p * 12, 1.6 + p * 4, "#c9d0d6", (1 - p) * 0.55); }
}

// ───────── 하늘과 날씨와 빛 ─────────
function paintBeams(c, w) {
  const [r, l] = sunOf(w); if (r < 0.02 && l < 0.02) return;
  c.save(); poly(c, [at3(0, 0, 0), at3(COLS, 0, 0), at3(COLS, ROWS, 0), at3(0, ROWS, 0)]); c.clip(); c.globalCompositeOperation = "soft-light";
  for (const [side, k, wins] of [["R", r, [14, 150, 192, 234, 276]], ["L", l, [8, 52, 96, 140, 184].map(u => ROWS * HW - u - 34)]]) if (k > 0.02) for (const u of wins) {
    const a = u / HW, b = (u + 34) / HW, far = 7.5, P = (along, d) => side === "R" ? at3(along + d * 0.42, d, 0) : at3(d, along + d * 0.42, 0), [x0, y0] = P((a + b) / 2, 0), [x1, y1] = P((a + b) / 2, far), g = c.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, `rgba(255,226,150,${Math.min(1, k * 2.1)})`); g.addColorStop(1, "rgba(255,226,150,0)");
    for (const [p, q] of [[a, (a + b) / 2 - 0.06], [(a + b) / 2 + 0.06, b]]) poly(c, [P(p, 0), P(q, 0), P(q, far), P(p, far)], g);
  }
  c.restore();
}
function paintAir(c, w, cam) {
  const t = w.still ? 0 : w.time / 1000, vw = cam.w, vh = cam.h, wrap = (v, size) => ((v % size) + size) % size;
  if (!w.still) { const sun = Math.max(...sunOf(w)); if (sun > 0.1) for (let i = 0; i < 34; i++) { const x = noise(i + 500) * 18, y = noise(i + 540) * 14, k = Math.sin(t * 0.8 + i * 2.1); if (k > 0.1) puff(c, isoX(x, y) + Math.sin(t * 0.3 + i) * 9, isoY(x, y) - 16 - ((t * 3 + i * 7) % 30), 0.5, "#fff3c4", k * 0.8); } }
  c.save(); outside(c, cam);
  if (w.night < 0.5 && !w.still && w.sky !== "비" && w.sky !== "눈") { c.strokeStyle = "#4a5a6e"; c.lineWidth = 0.6; for (let i = 0; i < 4; i++) { const p = (t / 26 + 0.02 * i + (i > 2 ? 0.4 : 0)) % 1.3, x = -20 + p * (WORLD.w + 60), y = 96 + i * 7 - Math.sin(p * 6) * 26, up = Math.sin(t * 9 + i) * 1.6; c.beginPath(); c.moveTo(x - 4, y - up); c.quadraticCurveTo(x - 1.5, y - up - 1, x, y); c.quadraticCurveTo(x + 1.5, y - up - 1, x + 4, y - up); c.stroke(); } }
  if (w.sky === "비") {
    const n = Math.round(vw * vh / 900); c.strokeStyle = "rgba(222,236,246,.5)"; c.lineWidth = 0.45; c.beginPath();
    for (let i = 0; i < n; i++) { const v = 270 + noise(i + 5) * 130, y = cam.y + wrap(noise(i) * vh + t * v, vh), x = cam.x + wrap(noise(i + 1000) * vw - t * v * 0.24, vw), long = 6 + noise(i + 9) * 7; c.moveTo(x, y); c.lineTo(x - long * 0.24, y + long); }
    c.stroke(); c.strokeStyle = "rgba(225,240,250,.65)"; c.lineWidth = 0.4;
    for (let i = 0; i < n / 5; i++) { const q = t * 2.2 + noise(i + 77), p = wrap(q, 1), g = Math.floor(q), x = cam.x + noise(i * 3 + g * 17) * vw, y = Math.max(300, cam.y + noise(i * 7 + g * 31) * vh); if (p < 0.5) { c.globalAlpha = 1 - p * 2; c.beginPath(); c.ellipse(x, y, 1 + p * 6, 0.5 + p * 3, 0, 0, 7); c.stroke(); } }
    c.globalAlpha = 1;
  } else if (w.sky === "눈") for (let i = 0, n = Math.round(vw * vh / 900); i < n; i++) { const v = 22 + noise(i + 5) * 30, y = wrap(noise(i) * vh + t * v, vh), x = wrap(noise(i + 1000) * vw + Math.sin(t * 0.9 + i) * 9 - t * 7, vw); puff(c, cam.x + x, cam.y + y, 0.5 + noise(i + 3) * 1.1, "#ffffff", 0.9); }
  else if (w.sky === "흐림" || w.sky === "봄") { const spring = w.sky === "봄", tint = spring ? ["#ffc1d4", "#ffb0c8", "#ffe0ea"] : ["#d98a3c", "#c9a23a", "#8fb04a"]; for (let i = 0; i < (spring ? 70 : 24); i++) { const y = wrap(noise(i) * vh + t * (spring ? 18 : 15) + Math.sin(t + i) * 8, vh), x = wrap(noise(i + 1000) * vw + t * (spring ? 13 : 46 + noise(i) * 30), vw); c.save(); c.translate(cam.x + x, cam.y + y); c.rotate(t * 2 + i); c.fillStyle = tint[i % 3]; c.beginPath(); c.ellipse(0, 0, 1.7, 0.8, 0, 0, 7); c.fill(); c.restore(); } }
  c.restore();
}
function paintGlow(c, w) {
  if (w.night < 0.3) return;
  c.save(); c.globalCompositeOperation = "lighter"; const k = Math.min(1, w.night);
  for (const no of w.running) { const m = MACHINES[no], f = w.still ? 0 : Math.floor(w.time / 90 + no * 3) % 8; shine(c, isoX(m.x + 0.6, m.y + 2), isoY(m.x + 0.6, m.y + 2) - 12, 40, "255,150,60", (f > 3 && f < 6 ? 0.42 : 0.24) * k); }
  if (w.lamp) shine(c, isoX(6.5, 1.5), isoY(6.5, 1.5) - 14, 80, "255,214,140", 0.34);
  if (w.truckX > TRUCK.x && w.truckX < COLS + 12) shine(c, isoX(w.truckX + 5.4, TRUCK.y + 1), isoY(w.truckX + 5.4, TRUCK.y + 1), 44, "255,233,160", 0.5);
  c.restore();
  if (!w.still && !snowy(w) && w.sky !== "비") for (let i = 0; i < 18; i++) { const t = w.time / 1000, on = Math.sin(t * 1.4 + i * 1.9); if (on > 0.1) { const x = isoX(4 + noise(i) * 18, 21 + noise(i + 20) * 8) + Math.sin(t * 0.7 + i) * 12, y = isoY(4 + noise(i) * 18, 21 + noise(i + 20) * 8) - 10 + Math.cos(t * 0.9 + i * 2) * 7; shine(c, x, y, 5, "214,255,120", on * 0.7); puff(c, x, y, 0.6, "#f6ff9a", on); } }
}

// 상자는 벨트 칸을 모두 그린 다음에 얹는다. 앞 칸 벨트가 상자를 깎아 먹지 않게. 검사 장비 밑을 지나는 동안에는 장비 뒤로 간다
const boxDepth = (x, w) => w.owned.includes("scanner") && x > SCAN - 1 && x < SCAN + 0.55 ? SCAN + BELT.y + 2.005 : x + BELT.y + 2.015;

// ───────── 한 장면 ─────────
const plainWorld = drawWorld;
drawWorld = function (c, w, cam) {
  if (!PAINT.ready) { c.out = 0; return plainWorld(c, w, cam); }
  const z = PAINT.out; c.out = z; c.fine = false; c.imageSmoothingEnabled = false; cam = {...cam, x: Math.round(cam.x), y: Math.round(cam.y)};
  c.setTransform(z, 0, 0, z, -cam.x * z, -cam.y * z);
  const lounge = w.owned.includes("lounge");
  for (const [name, k] of layers(w)) { c.globalAlpha = k; const im = picture(name), r = im.width / WORLD.w; c.drawImage(im, cam.x * r, cam.y * r, cam.w * r, cam.h * r, cam.x, cam.y, cam.w, cam.h); }
  if (!lounge) { c.save(); poly(c, [at3(6.4, 3.4, 26), at3(10.02, 3.4, 26), at3(10.02, 7.1, 0), at3(9, 7.35, 0), at3(6.4, 7.35, 0)]); c.clip(); for (const [name, k] of layers(w, true)) { c.globalAlpha = k; c.drawImage(picture(name), OLD.x, OLD.y, OLD.w, OLD.h); } c.restore(); }
  c.globalAlpha = 1;
  paintBeams(c, w);
  if (w.hot === null) { const P = (u, v) => [OX + u, OY - WALL + v + u / 2]; c.lineWidth = 1.6; c.strokeStyle = "#ff8a1f"; c.beginPath(); [[56, 0], [136, 0], [136, 33], [56, 33]].forEach(([u, v], i) => c[i ? "lineTo" : "moveTo"](...P(u, v))); c.closePath(); c.stroke(); }  // 상황판에 마우스를 올렸을 때
  const list = [], moving = [];  // 움직이는 것이 차지하는 네모. 그 앞을 가리는 물건만 다시 얹는다
  const add = (key, paint, box) => list.push([key, paint, box]), alive = (key, x0, y0, x1, y1, paint) => { moving.push([x0, y0, x1, y1]); list.push([key, paint]); };
  const still_ = (key, s, x, y, name, old) => add(key, () => relief(c, w, s, x, y, name, old), [x - s.ax, y - s.ay, x - s.ax + s.img.width, y - s.ay + s.img.height]);
  const put = ([name, x, y, v = 0], old) => { const q = thingOf(name, v), t = THINGS[name]; still_(x + y + (t.w + t.d) / 2 + (name === "counter" ? 0.1 : 0), q.s, isoX(x, y), isoY(x, y) + (q.center ? 4 : 0), name + v, old === true); };
  FIXED.forEach(q => put(q));
  if (lounge) REST.lounge.forEach(q => put(q)); else { put(["sofa", 7, 4], true); put(["plant", 9, 4, 0]); put(["table", 7, 5, 0]); put(["table", 8, 5, 0]); put(["oldbench", 7, 6], true); }
  if (!lounge) for (const [n, x, y] of [["plant", 9, 4], ["table", 7, 5], ["table", 8, 5]]) moving.push([isoX(x, y) - 20, isoY(x, y) - 30, isoX(x, y) + 20, isoY(x, y) + 20]);  // 낡은 휴게실 그림에 없는 탁자와 화분은 늘 얹는다
  for (const s of STOOLS) put(["stool", s.x, s.y, 1]);
  for (const no in MACHINES) { const m = MACHINES[no], x = isoX(m.x, m.y), y = isoY(m.x, m.y); alive(m.x + m.y + 2, x - 34, y - 62, x + 34, y + 34, () => paintMachine(c, w, Number(no))); }
  for (let x = BELT.x1; x <= BELT.x2; x++) {
    still_(x + BELT.y + 1, thingOf("belt", 0).s, isoX(x, BELT.y), isoY(x, BELT.y), "belt0");
    for (const b of w.boxes) if (Math.floor(b.x) === x) { const sx = isoX(b.x, BELT.y + 0.28), sy = isoY(b.x, BELT.y + 0.28) - 10; alive(boxDepth(b.x, w), sx - 8, sy - 10, sx + 8, sy + 8, () => carton(c, sx, sy, 0.42, 7, b.bad)); }
  }
  if (w.owned.includes("scanner")) { const x = isoX(SCAN, BELT.y), y = isoY(SCAN, BELT.y); alive(SCAN + BELT.y + 2.01, x - 22, y - 40, x + 22, y + 20, () => { part(c, w, "scan", x, y); if (w.beltOn) { c.save(); c.globalCompositeOperation = "lighter"; const q = w.still ? 6 : 3 + (Math.sin(w.time / 260) + 1) * 5; c.strokeStyle = "rgba(255,80,60,.9)"; c.lineWidth = 0.8; c.beginPath(); c.moveTo(x - 5, y - 4 - q); c.lineTo(x + 6, y - 9 - q); c.stroke(); c.restore(); } }); }
  { const x = isoX(PALLET.x, PALLET.y), y = isoY(PALLET.x, PALLET.y), order = [[0, 0], [1, 0], [0, 1], [2, 0], [1, 1], [0, 2], [2, 1], [1, 2], [2, 2]]; if (w.pallet) alive(PALLET.x + PALLET.y + 2, x - 34, y - 40, x + 34, y + 34, () => { for (let i = 0; i < w.pallet; i++) { const [a, b] = order[i % 9]; carton(c, ...at3(PALLET.x + 0.15 + a * 0.58, PALLET.y + 0.15 + b * 0.58, 5 + Math.floor(i / 9) * 8), 0.5, 8); } }); }
  if (w.bin) { const x = isoX(BIN.x, BIN.y), y = isoY(BIN.x, BIN.y); alive(BIN.x + BIN.y + 1.01, x - 16, y - 24, x + 16, y + 16, () => { for (let i = 0; i < w.bin; i++) carton(c, x + (i % 2 ? 4 : -4), y - 1 - (i >> 1) * 5, 0.4, 6, true); }); }
  for (const s of w.seats) if (s.sit && !s.taken && !inPlate(s)) { const x = isoX(s.x, s.y), y = isoY(s.x, s.y) + HH; alive(s.x + s.y + 1, x - 14, y - 30, x + 14, y + 12, () => { seat(c, w, s.dir, x, y); seat(c, w, s.dir, x, y, true); }); }
  for (const p of w.people) { const x = isoX(p.x, p.y), y = isoY(p.x, p.y) + HH; alive(p.x + p.y + 1.02, x - 14, y - TALL - 4, x + 14, y + (p.sit ? 12 : 5), () => paintPerson(c, p, w)); }
  for (let x = 0; x < COLS; x++) if (x !== 8 && x !== 9) still_(x + ROWS + 0.6, lowOf("x"), isoX(x, ROWS), isoY(x, ROWS), "lowx");
  for (let y = 0; y < ROWS; y++) if (y !== 3 && y !== 4) still_(COLS + y + 0.6, lowOf("y"), isoX(COLS, y), isoY(COLS, y), "lowy");
  if (w.truckX <= COLS + 12) { const x = isoX(w.truckX, TRUCK.y), y = isoY(w.truckX, TRUCK.y); alive(w.truckX + TRUCK.y + 3, x - 40, y - 46, x + 90, y + 64, () => paintTruck(c, w)); }
  for (const m of w.marks) add(m.x + m.y - 0.5, () => {  // 가 봐야 할 곳: 바닥에서 숨 쉬는 마름모
    const k = w.still ? 0.5 : (Math.sin(w.time / 260) + 1) / 2, x = isoX(m.x, m.y), y = isoY(m.x, m.y) + 8, r = 13 + k * 3; c.lineWidth = 1.5; c.strokeStyle = `rgba(255,138,31,${0.95 - k * 0.4})`; c.fillStyle = "rgba(255,170,60,.2)"; c.beginPath(); c.moveTo(x, y - r / 2); c.lineTo(x + r, y); c.lineTo(x, y + r / 2); c.lineTo(x - r, y); c.closePath(); c.fill(); c.stroke();
  });
  const hits = b => moving.some(m => m[0] < b[2] && m[2] > b[0] && m[1] < b[3] && m[3] > b[1]);
  list.sort((a, b) => a[0] - b[0]).forEach(([, paint, box]) => { if (!box || hits(box)) paint(); });
  drawTone(c, w, cam); paintAir(c, w, cam); paintGlow(c, w);
  for (const f of w.floats) {  // 떠오르는 숫자
    const pic = icon(f.icon); c.font = "800 11px 'Apple SD Gothic Neo','Malgun Gothic',sans-serif"; const wide = c.measureText(f.text).width + 16, half = wide / 2 + 2, right = cam.x + cam.w; let x = isoX(f.x, f.y);
    if (x > cam.x - 10 && x < right + 10) x = Math.max(cam.x + half, Math.min(right - half, x));
    const y = isoY(f.x, f.y) - f.z - (w.still ? 0 : f.age * 16); c.globalAlpha = Math.max(0, Math.min(1, (1.4 - f.age) * 3)); c.drawImage(pic.img, x - wide / 2, y - 11, 14, 13); c.lineWidth = 2.6; c.lineJoin = "round"; c.strokeStyle = "#2f2a3d"; c.strokeText(f.text, x - wide / 2 + 16, y); c.fillStyle = f.color; c.fillText(f.text, x - wide / 2 + 16, y); c.globalAlpha = 1;
  }
};
