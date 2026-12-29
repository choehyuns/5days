"use strict";
// 풍경의 숨: 날씨, 햇빛, 구름, 불빛, 새. 그림일 뿐이고 정산과는 상관없다. draw.js 다음에 읽는다.
// w.sky는 "맑음" "비" "흐림" "눈" "갠 눈" "봄", w.hour는 지금 몇 시인지(그림자와 빛깔).
const SKIES = {1: "맑음", 2: "비", 3: "흐림", 4: "눈", 5: "갠 눈"};
const snowy = w => w.sky === "눈" || w.sky === "갠 눈", gloomy = w => w.sky === "비" || w.sky === "흐림" || w.sky === "눈";
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const mixTo = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));

// 방 바깥만 칠하도록 자른다. 방은 지붕을 걷어 낸 모습이라 안에는 비가 오지 않는다
function outside(c, cam) {
  c.beginPath();
  c.rect(cam.x, cam.y, c.canvas.width / (c.out || FINE), c.canvas.height / (c.out || FINE));
  const p = [[0, 0, WALL + 6], [COLS + 0.3, 0, WALL + 6], [COLS + 0.3, 0, 0], [COLS + 0.3, ROWS + 0.3, 0], [0, ROWS + 0.3, 0], [0, ROWS + 0.3, WALL + 6]];
  p.forEach(([x, y, z], i) => c[i ? "lineTo" : "moveTo"](isoX(x, y), isoY(x, y) - z));
  c.closePath();
  c.clip("evenodd");
}

// 창으로 들어온 햇빛이 바닥에 눕는 자리. side "R"은 오른쪽 뒷벽(아침), "L"은 왼쪽 뒷벽(늦은 오후)
const beams = {};
function beam(side) {
  if (beams[side]) return beams[side];
  const img = document.createElement("canvas"); img.width = WORLD.w; img.height = WORLD.h;
  const c = img.getContext("2d"), data = c.createImageData(WORLD.w, WORLD.h), a = data.data, reach = 7.5;
  const wins = (side === "R" ? [14, 150, 192, 234, 276] : [8, 52, 96, 140, 184].map(u => ROWS * HW - u - 34)).map(u => [u / HW, (u + 34) / HW]);
  for (let py = OY; py < WORLD.h; py++) for (let px = 0; px < WORLD.w; px++) {
    const p = (px - OX) / HW, q = (py - OY) / HH, x = (p + q) / 2, y = (q - p) / 2;
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
    const far = side === "R" ? y : x, along = (side === "R" ? x : y) - far * 0.42;
    if (far > reach) continue;
    const w = wins.find(([l, r]) => along > l && along < r);
    if (!w || Math.abs(along - (w[0] + w[1]) / 2) < 0.07) continue;  // 창살 그림자
    const k = (1 - far / reach) * 16;
    if (k * 1.25 <= BAYER[(py & 3) * 4 + (px & 3)]) continue;  // 멀어질수록 성기게 찍는다
    const i = (py * WORLD.w + px) * 4; a[i] = 255; a[i + 1] = 232; a[i + 2] = 160; a[i + 3] = 255;
  }
  c.putImageData(data, 0, 0);
  return beams[side] = img;
}
function sunOf(w) {  // 시각에 따른 햇빛: [오른쪽 창, 왼쪽 창]의 세기
  if (w.night > 0.4 || gloomy(w)) return [0, 0];
  const h = w.hour;
  return [Math.max(0, Math.min(1, (12.5 - h) / 3)) * 0.42, Math.max(0, Math.min(1, (h - 13.5) / 2.5)) * 0.46];
}
function drawBeams(c, w) {
  const [r, l] = sunOf(w);
  c.save(); c.globalCompositeOperation = "soft-light";
  if (r > 0.02) { c.globalAlpha = r * 2; c.drawImage(beam("R"), 0, 0); }
  if (l > 0.02) { c.globalAlpha = l * 2; c.drawImage(beam("L"), 0, 0); }
  c.restore();
}

// ───────── 하늘 ─────────
const CLOUD = [[0, 2, 11, 4], [13, -3, 11, 8], [28, -6, 13, 11], [43, -1, 11, 7], [55, 2, 9, 4]];  // 뭉게뭉게 겹친 타원 [x, y, 가로, 세로]
function drawSkyLife(c, w, cam) {
  const night = w.night > 0.5, t = w.still ? 0 : w.time / 1000, grey = gloomy(w);
  const tone = night ? ["#40578a", "#344a7a"] : grey ? ["#c3d0d8", "#a9b9c4"] : ["#ffffff", "#d8f4fb"];
  if (!night && !grey) { blob(c, 838, 38, 15, 15, "#fff3b8"); blob(c, 838, 38, 11, 11, "#ffe27a"); }  // 해
  if (night && !grey) { blob(c, 838, 40, 12, 12, "#fff6cf"); blob(c, 833, 36, 10, 10, "#22335c"); }  // 달
  if (night && !grey && !w.still) for (let i = 0; i < 24; i++) if ((t * 0.7 + noise(i + 7) * 9) % 5 < 0.5) dot(c, Math.floor(noise(i + 300) * WORLD.w), Math.floor(noise(i + 340) * 120), 2, 2, "#fffbe0");
  for (let i = 0; i < (grey ? 14 : 7); i++) {
    const s = 0.7 + noise(i + 11) * 1.1, x = Math.floor((noise(i + 60) * (WORLD.w + 240) + t * (3 + s * 3)) % (WORLD.w + 240)) - 130, y = 16 + Math.floor(noise(i + 80) * 58);
    for (const [a, b, l, h] of CLOUD) blob(c, x + Math.round(a * s), y + Math.round(b * s) + 2, Math.round(l * s), Math.round(h * s), tone[1]);
    for (const [a, b, l, h] of CLOUD) blob(c, x + Math.round(a * s), y + Math.round(b * s), Math.round(l * s), Math.round(h * s) - 1, tone[0]);
  }
  // 멀리 굴뚝의 연기
  for (const cx of [96, 962]) { dot(c, cx, 168, 9, 60, night ? "#2f456f" : "#a3dbe8"); dot(c, cx, 168, 9, 3, "#e2553f"); for (let i = 0; i < 6; i++) { const p = (t / 9 + i / 6) % 1; blob(c, Math.round(cx + 4 + p * 34 + Math.sin(i + p * 5) * 3), Math.round(164 - p * 44), 2 + Math.floor(p * 7), 1 + Math.floor(p * 5), night ? "#4a608f" : p < 0.5 ? "#eefafc" : "#d3f0f7"); } }
  if (!night && !w.still && w.sky !== "비" && w.sky !== "눈") for (let i = 0; i < 4; i++) {  // 지나가는 새
    const p = (t / 26 + 0.02 * i + (i > 2 ? 0.4 : 0)) % 1.3, x = Math.floor(-20 + p * (WORLD.w + 60)), y = Math.floor(96 + i * 7 - Math.sin(p * 6) * 26), up = Math.floor(t * 5 + i) % 2;
    dot(c, x, y, 2, 1, "#4a5a6e"); dot(c, x - 3, y - (up ? 2 : -1), 3, 1, "#4a5a6e"); dot(c, x + 2, y - (up ? 2 : -1), 3, 1, "#4a5a6e");
  }
}

// ───────── 사람과 가구 위에 덧입히는 것 ─────────
function drawAir(c, w, cam) {
  const t = w.still ? 0 : w.time / 1000, vw = c.canvas.width / (c.out || FINE), vh = c.canvas.height / (c.out || FINE);
  const wrap = (v, size) => ((v % size) + size) % size;
  if (!w.still) {
    const [r, l] = sunOf(w), sun = Math.max(r, l);
    if (sun > 0.1) for (let i = 0; i < 34; i++) {  // 햇빛 속의 먼지
      const x = noise(i + 500) * 18, y = noise(i + 540) * 14, k = Math.sin(t * 0.8 + i * 2.1);
      if (k > 0.1) dot(c, Math.round(isoX(x, y) + Math.sin(t * 0.3 + i) * 9), Math.round(isoY(x, y) - 16 - ((t * 3 + i * 7) % 30)), 1, 1, k > 0.7 ? "#fff8d8" : "#ffeeb4");
    }
    for (const no of w.running) {  // 도는 기계의 김
      const m = MACHINES[no], x = isoX(m.x, m.y), y = isoY(m.x, m.y);
      for (let i = 0; i < 4; i++) { const p = (t / 1.7 + i / 4 + no * 0.3) % 1; if (p < 0.85) blob(c, Math.round(x + 13 + p * 9 + Math.sin(i * 3 + p * 6) * 3), Math.round(y - 22 - p * 22), 1 + Math.floor(p * 4), 1 + Math.floor(p * 3), p < 0.4 ? "#ffffff" : "#eaf3f2"); }
      const hit = Math.floor(w.time / 90 + no * 3) % 8;
      if (hit === 4 || hit === 5) for (let i = 0; i < 5; i++) dot(c, Math.round(x - 12 + noise(i + no) * 16 + (hit - 4) * (i - 2) * 3), Math.round(y + 6 + noise(i + 9) * 5 + (hit - 4) * 4), 2, 1, i % 2 ? "#ffe066" : "#ffffff");
    }
  }
  // 바깥의 비, 눈, 안개, 꽃잎
  c.save(); outside(c, cam);
  if (w.sky === "비") {
    c.globalAlpha = 0.2; dot(c, cam.x, cam.y, vw, vh, "#45587a"); c.globalAlpha = 1;
    const n = Math.round(vw * vh / 1300);
    for (let i = 0; i < n; i++) { const v = 250 + noise(i + 5) * 120, y = wrap(noise(i) * vh + t * v, vh), x = wrap(noise(i + 1000) * vw - t * v * 0.28, vw); const long = 5 + Math.floor(noise(i + 9) * 5); for (let k = 0; k < long; k++) dot(c, Math.round(cam.x + x - k * 0.28), Math.round(cam.y + y + k), 1, 1, i % 3 ? "#d3e8f5" : "#a9cbe0"); }
    for (let i = 0; i < n / 3; i++) { const p = wrap(t * 2.4 + noise(i + 77), 1), g = Math.floor(t * 2.4 + noise(i + 77)); const x = cam.x + noise(i * 3 + g * 17) * vw, y = Math.max(300, cam.y + noise(i * 7 + g * 31) * vh); if (p < 0.35) { const r = 1 + Math.floor(p * 9); dot(c, Math.round(x - r), Math.round(y), r * 2 + 1, 1, "#d3e8f5"); } }
  } else if (w.sky === "눈") {
    const n = Math.round(vw * vh / 1100);
    for (let i = 0; i < n; i++) { const v = 22 + noise(i + 5) * 30, y = wrap(noise(i) * vh + t * v, vh), x = wrap(noise(i + 1000) * vw + Math.sin(t * 0.9 + i) * 9 - t * 7, vw), s = i % 5 ? 1 : 2; dot(c, Math.round(cam.x + x), Math.round(cam.y + y), s, s, "#ffffff"); }
  } else if (w.sky === "흐림") {
    c.globalAlpha = 0.16; dot(c, cam.x, cam.y, vw, vh, "#5a6b80"); c.globalAlpha = 1;
    for (let i = 0; i < 22; i++) { const y = wrap(noise(i) * vh + t * 16 + Math.sin(t + i) * 8, vh), x = wrap(noise(i + 1000) * vw + t * (46 + noise(i) * 30), vw); dot(c, Math.round(cam.x + x), Math.round(cam.y + y), Math.floor(t * 4 + i) % 2 ? 3 : 2, 2, ["#d98a3c", "#c9a23a", "#8fb04a"][i % 3]); }
  } else if (w.sky === "봄") {
    for (let i = 0; i < 60; i++) { const y = wrap(noise(i) * vh + t * 18, vh), x = wrap(noise(i + 1000) * vw + Math.sin(t + i) * 14 + t * 13, vw); dot(c, Math.round(cam.x + x), Math.round(cam.y + y), 2, Math.floor(t * 3 + i) % 2 + 1, i % 3 ? "#ffc1d4" : "#ffe0ea"); }
  }
  c.restore();
}
// 하루의 빛깔. 아침은 살구빛, 저녁은 노을빛으로 화면 전체에 옅게 곱한다
function drawTone(c, w, cam) {
  const h = w.hour, stops = [[6, [255, 196, 170], 0.75], [8.5, [255, 232, 204], 0.55], [11, [255, 255, 255], 0], [15, [255, 255, 255], 0], [17, [255, 214, 160], 0.6], [18.5, [255, 170, 130], 0.72], [20, [206, 160, 190], 0.6], [24, [160, 160, 220], 0.4]];
  let i = 0; while (i < stops.length - 2 && h > stops[i + 1][0]) i++;
  const [a, b] = [stops[i], stops[i + 1]], k = Math.max(0, Math.min(1, (h - a[0]) / (b[0] - a[0])));
  let col = mixTo([255, 255, 255], mixTo(a[1], b[1], k), (a[2] + (b[2] - a[2]) * k) * (1 - w.night) * (gloomy(w) ? 0.3 : 1));
  if (gloomy(w) && w.night < 0.5) col = mixTo(col, [196, 212, 230], 0.42);
  if (col.every(v => v > 252)) return;
  c.save(); c.globalCompositeOperation = "multiply"; dot(c, cam.x, cam.y, c.canvas.width / (c.out || FINE), c.canvas.height / (c.out || FINE), `rgb(${col})`); c.restore();
}
// 밤의 불빛은 어둠을 곱한 뒤에 더한다
const glows = {};
function glow(r, color) {
  return glows[r + color] = glows[r + color] || (() => { const img = document.createElement("canvas"); img.width = r * 2 + 1; img.height = r + 1; const c = img.getContext("2d"); c.globalAlpha = 0.17; for (let k = 5; k > 0; k--) blob(c, r, r >> 1, Math.floor(r * k / 5), Math.floor(r * k / 10), color); return img; })();
}
function drawGlow(c, w) {
  if (w.night < 0.3) return;
  c.save(); c.globalCompositeOperation = "lighter"; c.globalAlpha = Math.min(1, w.night);
  const put = (x, y, z, r, color) => { const g = glow(r, color); c.drawImage(g, Math.round(isoX(x, y)) - r, Math.round(isoY(x, y)) - z - (r >> 1)); };
  for (const no of w.running) { const m = MACHINES[no], f = w.still ? 0 : Math.floor(w.time / 90 + no * 3) % 8; put(m.x + 0.6, m.y + 2, 14, f > 3 && f < 6 ? 44 : 34, "#ff9a3c"); }
  for (const no of w.broken) if (!w.running.includes(no) && MACHINES[no] && (w.still || Math.floor(w.time / 500) % 2)) put(MACHINES[no].x + 1.6, MACHINES[no].y + 0.5, 44, 30, "#ff4a35");
  for (const [x, y] of [[388, 186], [420, 201], [355, 250], [387, 265]]) c.drawImage(glow(13, "#4fb8d8"), x - 13, y - 6);  // 켜진 모니터 넷 (그림 위의 점 자리)
  if (w.truckX > TRUCK.x && w.truckX < COLS + 12) put(w.truckX + 5.4, TRUCK.y + 1, 6, 42, "#ffe9a0");
  c.restore();
  if (!w.still && !snowy(w) && w.sky !== "비") for (let i = 0; i < 16; i++) {  // 풀밭의 반딧불
    const t = w.time / 1000, on = Math.sin(t * 1.4 + i * 1.9);
    if (on > 0.2) dot(c, Math.round(isoX(4 + noise(i) * 18, 21 + noise(i + 20) * 8) + Math.sin(t * 0.7 + i) * 12), Math.round(isoY(4 + noise(i) * 18, 21 + noise(i + 20) * 8) - 10 + Math.cos(t * 0.9 + i * 2) * 7), 2, 2, on > 0.7 ? "#f6ff9a" : "#b9d86a");
  }
}
