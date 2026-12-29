"use strict";
// 소리. 음원 파일 없이 전부 브라우저가 그 자리에서 만든다. 게임 상태는 읽지 않고, 불러 주는 대로 낼 뿐이다.
// sfx(이름)은 효과음, music(분위기)는 배경 음악을 바꾼다. 브라우저 규칙 때문에 사용자가 처음 누른 뒤부터 소리가 난다.
const {sfx, music, sound} = (() => {
  let ac = null, out, songs, fx, hall, hiss, mood = "", want = "", timer = 0, at = 0, step = 0, level = 0.7;
  const last = {};
  try { const v = parseFloat(localStorage.getItem("5days-sound")); if (v >= 0 && v <= 1) level = v; } catch { /* 저장이 막힌 창에서는 처음 크기로 */ }

  function wake() {
    if (ac) { if (ac.state === "suspended" && !document.hidden) ac.resume(); return; }
    const Kind = window.AudioContext || window.webkitAudioContext;
    if (!Kind) return;
    ac = new Kind();
    out = ac.createGain(); out.gain.value = level;
    const squeeze = ac.createDynamicsCompressor(); squeeze.threshold.value = -16; squeeze.ratio.value = 4;
    out.connect(squeeze); squeeze.connect(ac.destination);
    songs = ac.createGain(); songs.gain.value = 1.25; songs.connect(out);
    fx = ac.createGain(); fx.gain.value = 1.7; fx.connect(out);
    hiss = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = hiss.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const room = ac.createBuffer(2, ac.sampleRate * 1.6, ac.sampleRate);  // 넓은 공장에서 울리는 소리
    for (const k of [0, 1]) { const r = room.getChannelData(k); let soft = 0; for (let i = 0; i < r.length; i++) { soft += (Math.random() * 2 - 1 - soft) * 0.4; r[i] = soft * Math.exp(-i / ac.sampleRate / 0.38); } }
    hall = ac.createConvolver(); hall.buffer = room;
    const wet = ac.createGain(); wet.gain.value = 0.5; hall.connect(wet); wet.connect(songs);
    if (want) { const w = want; want = ""; music(w); }
  }
  const hz = n => 440 * 2 ** ((n - 69) / 12);
  // 한 음. type 파형, n 음높이, t 시작, len 길이, v 크기
  function tone(to, type, freq, t, len, v, {attack = 0.005, bend = 0, low = 0, wet = 0} = {}) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (bend) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * bend), t + len);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    let end = g;
    if (low) { end = ac.createBiquadFilter(); end.type = "lowpass"; end.frequency.value = low; g.connect(end); }
    o.connect(g); end.connect(to);
    if (wet) { const w = ac.createGain(); w.gain.value = wet; end.connect(w); w.connect(hall); }
    o.start(t); o.stop(t + len + 0.02);
  }
  function brush(to, t, len, v, {type = "highpass", freq = 5000, q = 0.7, sweep = 0} = {}) {  // 바람 소리: 솔, 김, 종이, 불꽃
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = hiss; s.loop = true; f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, t + len);
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(f); f.connect(g); g.connect(to); s.start(t, Math.random() * 0.5); s.stop(t + len + 0.02);
  }

  // ───────── 효과음 ─────────
  const FX = {
    click: t => { tone(fx, "square", 660, t, 0.04, 0.05); tone(fx, "square", 990, t + 0.03, 0.05, 0.04); },
    paper: t => { brush(fx, t, 0.16, 0.13, {type: "bandpass", freq: 2600, sweep: 5200}); brush(fx, t + 0.09, 0.12, 0.08, {type: "bandpass", freq: 4200, sweep: 2400}); },
    stamp: t => { tone(fx, "sine", 170, t, 0.2, 0.42, {bend: 0.3}); brush(fx, t, 0.07, 0.4, {type: "lowpass", freq: 1500}); brush(fx, t + 0.12, 0.08, 0.05, {type: "bandpass", freq: 2400}); },
    made: t => { tone(fx, "triangle", 520, t, 0.09, 0.12, {bend: 1.5}); },
    bad: t => { tone(fx, "square", 180, t, 0.16, 0.07, {bend: 0.6}); },
    coin: t => { tone(fx, "square", 988, t, 0.08, 0.08); tone(fx, "square", 1319, t + 0.07, 0.4, 0.08); },
    press: t => { tone(fx, "sine", 78, t, 0.16, 0.11, {bend: 0.55}); brush(fx, t + 0.02, 0.1, 0.035, {freq: 3800}); },
    spark: t => { for (let i = 0; i < 5; i++) brush(fx, t + i * 0.035 + Math.random() * 0.02, 0.03, 0.09, {freq: 6500}); },
    truck: t => { for (let i = 0; i < 26; i++) tone(fx, "sawtooth", 46 + i * 1.7, t + i * 0.09, 0.1, 0.1 * (1 - i / 30), {low: 380}); tone(fx, "square", 392, t + 0.1, 0.13, 0.05); tone(fx, "square", 392, t + 0.3, 0.2, 0.05); },
    alarm: t => { for (let i = 0; i < 3; i++) { tone(fx, "square", 740, t + i * 0.26, 0.12, 0.055); tone(fx, "square", 587, t + i * 0.26 + 0.13, 0.12, 0.055); } },
    bell: t => { for (const [m, v] of [[1, 0.11], [2.01, 0.06], [2.98, 0.06], [4.2, 0.04]]) tone(fx, "sine", 523 * m, t, 1.5, v, {wet: 0.5}); },
    hire: t => [72, 76, 79, 84].forEach((n, i) => tone(fx, "triangle", hz(n), t + i * 0.08, 0.3, 0.16, {wet: 0.3})),
    bye: t => [72, 69, 65, 60].forEach((n, i) => tone(fx, "triangle", hz(n), t + i * 0.18, 0.5, 0.12, {wet: 0.4})),
    win: t => { [[60, 64, 67], [65, 69, 72], [67, 71, 74], [72, 76, 79, 84]].forEach((ch, i) => ch.forEach(n => tone(fx, "sawtooth", hz(n), t + [0, 0.18, 0.36, 0.56][i], i === 3 ? 1.6 : 0.2, 0.07, {low: 2600, wet: 0.4}))); brush(fx, t + 0.56, 1.1, 0.1, {freq: 6000}); },
    lose: t => { [[57, 60, 64], [55, 58, 62], [53, 57, 60]].forEach((ch, i) => ch.forEach(n => tone(fx, "triangle", hz(n), t + i * 0.42, i === 2 ? 1.8 : 0.5, 0.13, {wet: 0.4}))); },
    day: t => { [50, 57, 62, 66, 69].forEach((n, i) => tone(fx, "triangle", hz(n + 12), t + i * 0.09, 1.7, 0.12, {wet: 0.6})); tone(fx, "sine", 73, t, 1.6, 0.2, {bend: 0.8}); },
  };
  const GAP = {click: 0.04, made: 0.05, bad: 0.05, press: 0.09, spark: 0.18, talk: 0.05};
  function sfx(name) {
    if (!ac || ac.state !== "running" || !level) return;
    const t = ac.currentTime;
    if (t - (last[name] || -9) < (GAP[name] || 0.12)) return;
    last[name] = t; FX[name](t + 0.005);
  }
  // 말소리: 사람마다 높이가 다른 짧은 음. 글자가 찍힐 때마다 부른다
  const PITCH = {sales: 208, production: 132, quality: 294, recorder: 247, hr: 262, client: 156, boss: 175, owner: 116};
  sfx.talk = (who, letter) => {
    if (!ac || ac.state !== "running" || !level || !/[가-힣a-zA-Z0-9]/.test(letter)) return;
    const t = ac.currentTime;
    if (t - (last.talk || -9) < 0.055) return;
    last.talk = t;
    const base = PITCH[who] || 180 + [...String(who)].reduce((a, c) => a + c.charCodeAt(0), 0) % 110;
    tone(fx, "square", base * (1 + (letter.charCodeAt(0) % 7) * 0.035), t, 0.055, 0.045, {low: 1500});
  };

  // ───────── 배경 음악 ─────────
  // 한 곡 = 화음 여러 마디와 가락. 가락은 여덟째 음표마다 한 칸이고, 0은 쉬는 자리다
  const SONGS = {
    title: {bpm: 84, chords: [[50, 57, 62, 66, 69], [47, 54, 59, 62, 66], [43, 55, 59, 62, 66], [45, 52, 57, 62, 64]], lead: [78, 0, 0, 81, 0, 83, 81, 0, 78, 0, 74, 0, 76, 0, 0, 0, 74, 0, 0, 78, 0, 81, 78, 0, 76, 0, 0, 73, 0, 0, 0, 0], voice: "bell", pad: 1, pick: 1},
    day: {bpm: 104, chords: [[48, 55, 60, 64], [45, 52, 57, 60], [53, 57, 60, 65], [43, 55, 59, 62]], lead: [0, 0, 79, 0, 76, 0, 72, 74, 0, 0, 76, 0, 72, 0, 69, 0, 0, 0, 77, 0, 76, 0, 72, 69, 0, 71, 0, 74, 0, 0, 0, 0], voice: "wood", pick: 1, tick: 1},
    meet: {bpm: 92, chords: [[45, 52, 57, 60], [41, 53, 57, 60], [50, 53, 57, 62], [40, 52, 56, 59]], lead: [0, 0, 0, 0, 76, 0, 75, 0, 76, 0, 0, 0, 72, 0, 0, 0, 0, 0, 0, 0, 77, 0, 76, 0, 74, 0, 0, 0, 71, 0, 0, 0], voice: "wood", beat: 1, tick: 1},
    work: {bpm: 126, chords: [[50, 57, 62, 65], [46, 53, 58, 62], [48, 55, 60, 64], [45, 52, 57, 61]], lead: [74, 0, 77, 74, 0, 81, 0, 79, 77, 0, 74, 0, 70, 0, 72, 0, 76, 0, 79, 76, 0, 84, 0, 81, 79, 0, 76, 0, 73, 0, 76, 0], voice: "square", beat: 2, pick: 1, tick: 1, clank: 1},
    night: {bpm: 72, chords: [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [48, 55, 59, 64]], lead: [0, 0, 84, 0, 0, 0, 83, 0, 79, 0, 0, 0, 0, 0, 0, 0, 0, 0, 81, 0, 0, 0, 79, 0, 76, 0, 0, 0, 0, 0, 0, 0], voice: "bell", pad: 1},
    after: {bpm: 88, chords: [[53, 60, 65, 69], [55, 59, 62, 67], [52, 55, 59, 64], [45, 57, 60, 64]], lead: [81, 0, 84, 0, 83, 0, 79, 0, 83, 0, 0, 81, 79, 0, 0, 0, 79, 0, 76, 0, 71, 0, 74, 0, 76, 0, 0, 0, 72, 0, 0, 0], voice: "bell", pad: 1, pick: 1},
  };
  function bar(song, i, t, beat) {  // 여덟째 음표 하나
    const chord = song.chords[(i >> 3) % song.chords.length], k = i % 8, round = Math.floor(i / 32), n = song.lead[i % 32];
    if (k === 0) { tone(songs, "triangle", hz(chord[0] - (chord[0] > 47 ? 12 : 0)), t, beat * 3, 0.32, {attack: 0.02, low: 700}); if (song.pad) chord.slice(1).forEach(c => tone(songs, "sawtooth", hz(c), t, beat * 8.4, 0.028, {attack: beat * 2, low: 900, wet: 0.5})); }
    if (song.beat && k === 4) tone(songs, "triangle", hz(chord[1] - 12), t, beat * 1.6, 0.22, {low: 600});
    if (song.pick) { const c = chord[1 + [0, 2, 1, 2, 0, 2, 1, 2][k] % (chord.length - 1)]; tone(songs, "triangle", hz(c + 12), t, beat * 1.8, k % 2 ? 0.035 : 0.055, {wet: 0.3}); }
    if (song.beat) { if (k % 4 === 0 || (song.beat > 1 && k === 6)) tone(songs, "sine", 118, t, 0.16, 0.42, {bend: 0.38}); if (k % 4 === 2) brush(songs, t, 0.09, 0.1, {type: "bandpass", freq: 1900}); }
    if (song.tick) brush(songs, t, 0.03, k % 2 ? 0.022 : 0.04, {freq: 7500});
    if (song.clank && (k === 3 || k === 7)) tone(songs, "square", k === 3 ? 1244 : 932, t, 0.05, 0.022, {wet: 0.5});
    if (n && round % 3 !== 2) {  // 가락은 두 바퀴 부르고 한 바퀴 쉰다
      if (song.voice === "bell") { tone(songs, "sine", hz(n), t, beat * 5, 0.12, {wet: 0.6}); tone(songs, "sine", hz(n) * 3, t, beat * 1.5, 0.022); }
      else if (song.voice === "wood") { tone(songs, "triangle", hz(n), t, beat * 1.7, 0.13, {wet: 0.35}); tone(songs, "sine", hz(n) * 4, t, 0.05, 0.04); }
      else tone(songs, "square", hz(n), t, beat * 1.4, 0.045, {low: 2400, wet: 0.35});
    }
  }
  function turn() {  // 조금 앞서 적어 둔다
    const song = SONGS[mood];
    if (!song || ac.state !== "running") return;
    const beat = 30 / song.bpm;
    if (at < ac.currentTime) at = ac.currentTime + 0.05;
    while (at < ac.currentTime + 0.35) { if (level) bar(song, step, at, beat); step++; at += beat; }
  }
  function music(next) {
    if (next === want) return;
    want = next;
    if (!ac) return;
    const now = ac.currentTime;
    songs.gain.cancelScheduledValues(now); songs.gain.setTargetAtTime(0.0001, now, 0.18);
    clearTimeout(music.wait); clearInterval(timer);
    music.wait = setTimeout(() => { mood = want; step = 0; at = 0; songs.gain.cancelScheduledValues(ac.currentTime); songs.gain.setTargetAtTime(1.25, ac.currentTime, 0.1); timer = setInterval(turn, 90); }, 650);
  }
  const sound = {
    wake,
    get on() { return level > 0; },
    get level() { return level; },
    set(v) { level = Math.max(0, Math.min(1, v)); try { localStorage.setItem("5days-sound", level); } catch { /* 이번 화면에서만 */ } wake(); if (ac) out.gain.setTargetAtTime(level, ac.currentTime, 0.03); },
    get state() { return {mood, want, running: !!ac && ac.state === "running", step}; },
  };
  for (const ev of ["pointerdown", "keydown"]) addEventListener(ev, wake, {capture: true});
  document.addEventListener("visibilitychange", () => { if (ac) document.hidden ? ac.suspend() : ac.resume(); });
  return {sfx, music, sound};
})();
