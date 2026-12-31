"use strict";
// 게임 진행. 서버가 준 상태(S)를 화면에 옮기고, 공장장을 움직이고, 대화와 지시를 서버로 보낸다.
// 돈과 수량은 여기서 계산하지 않는다. 하루 장면도 서버가 준 표(S.timeline)를 보여 줄 뿐이다.

const $ = id => document.getElementById(id);
const won = n => (n || 0).toLocaleString("ko-KR") + "원";
const sign = n => (n > 0 ? "+" : "") + n;
const pause = ms => new Promise(done => setTimeout(done, ms));
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;  // 움직임 줄이기 설정
const phone = matchMedia("(max-width: 720px)");
const ctx = $("cv").getContext("2d");

// 평소 자리와 지시안을 볼 때 모이는 자리. 칸 (x, y)의 방향은 draw.js에 적혀 있다
const HOME = {sales: {x: 2, y: 4, dir: "down", sit: true}, production: {x: 17, y: 5, dir: "down"}, quality: {x: 12, y: 7, dir: "down", pose: "work"}};
const MEET = {sales: {x: 4, y: 1}, production: {x: 6, y: 2}, quality: {x: 7, y: 1}};
const mover = (x, y, dir) => ({x, y, fx: x, fy: y, dir, to: null, path: [], t: 0, walked: 0, goal: null});  // fx, fy는 걷는 중의 자리
const NPCS = {};
for (const k in HOME) NPCS[k] = mover(HOME[k].x, HOME[k].y, HOME[k].dir);
const WORKERS = [{x: 13, y: 2, dir: "left"}, {x: 16, y: 2, dir: "left"}];
const RECORDER = {x: 2, y: 7, dir: "up"};  // 일지를 쓰는 기록 담당
const BOARD = [{x: 5, y: 0}, {x: 6, y: 0}];  // 상황판 앞자리
const START = {x: 9, y: 13};
// 이름 없는 배경 직원. 정산과 상관없으니 이름도 숫자도 붙이지 않는다
const EXTRAS = [{x: 5, y: 9, dir: "down", sit: true, look: "office1"}, {x: 7, y: 9, dir: "down", sit: true, look: "office3"}, {x: 5, y: 12, dir: "up", sit: true, look: "office2"}, {x: 7, y: 12, dir: "up", sit: true, look: "office4"},
  {x: 4, y: 14, dir: "down", sit: true, look: "guide"}, {x: 6, y: 14, dir: "down", sit: true, look: "guide2"}, {x: 14, y: 13, dir: "down", look: "packer"}];
const ROUTES = [{look: "porter", box: true, stops: [{x: 16, y: 13}, {x: 18, y: 5}]}, {look: "runner", office: true, stops: [{x: 1, y: 9}, {x: 9, y: 7}, {x: 6, y: 3}, {x: 9, y: 11}]}];  // 걸어 다니는 두 사람: 상자 나르기, 사무실 심부름
// 직원 명부에 적는 원래 있던 사람들 [그림, 이름, 직무, 하는 일]. 부장 셋은 서버 자료에서 가져온다
const LEADERS = [["boss", "나", "공장장", "부장들의 말을 듣고 작업지시서를 확정한다"]];
const OFFICERS = [["hr", "인사담당", "인사", "저녁에 지원자를 면접하고 한 명을 추천한다"], ["recorder", "기록 담당", "기록", "하루가 끝나면 공장 일지를 쓴다"]];
const CREW = [["office1", "사무직원 5명", "사무", "주문과 서류를 처리한다"], ["guide", "안내 직원 2명", "안내", "손님과 전화를 받는다"], ["worker", "현장 직원 4명", "생산", "기계를 돌리고 포장하고 나른다"]];
const CHATS = {  // 배경 직원의 혼잣말. 화면에 미리 써 둔 말이고, 게임 정보는 담지 않는다
  fine: ["좋은 아침", "점심 뭐 먹지", "커피 한 잔 할까", "좋아, 해 보자", "음, 음음~", "화분에 물 줘야지", "펜이 어디 갔지"],
  tired: ["하암…", "어깨가 뻐근해", "커피가 부족해", "조금만 쉬고 싶다", "눈이 감기네"]};
const SPEED = 96;  // 1초에 걷는 거리(점)
const KEYS = {ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1], ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0]};  // 화면에서 누른 쪽
const STANCE_CLASS = {"찬성": "yes", "조건부": "cond", "반대": "no", "확정": "yes", "계약": "yes", "불발": "no", "추천": "yes", "합격": "yes", "불합격": "no", "채용": "yes"};  // 도장 모양
const WORKSHOP = ["mechanic", "inspector", "safety", "driver"];  // 작업장 자리에 먼저 앉는 직원. 나머지는 사무실

const promised = () => Math.min(Number($("promise").value), S.order.qty);  // 눈금은 10개씩, 끝은 주문 수량에 맞춘다
let S = null;        // 서버가 준 게임 상태
let mode = "load";   // load → intro → walk ⇄ talk / decide ⇄ review → scene → end → (저녁) walk ⇄ talk / list / panel(인사담당 면접)
let evening = false; // 정산이 끝난 저녁, 지원자를 만나는 중
let scene = null;    // 하루 장면 재생 정보
let talkKey = null;  // 지금 대화하는 부서장이나 지원자
let speaking = null; // 지금 대화창에서 말하는 사람 (이름표 색이 바뀐다)
let shown = null;    // 대화창에 크게 보이는 질문과 답
let typing = null;   // 한 글자씩 찍는 중이면 {timer, text, done}
let token = 0;       // 대화 순번. 창을 닫으면 올라가서, 늦게 온 답이 엉뚱한 창에 나오지 않는다
let busy = false;    // 지시안 보내기·확정·다시 하기를 두 번 누르지 않게
let watching = false;
let hurry = false;   // 인사담당 면접 장면을 건너뛰는 중
let fresh = null;    // 오늘 아침 처음 출근한 직원의 id (약점을 처음 알게 되는 날)
let tapped = null;   // 짧게 눌러 한 칸만 가는 키
const keys = [];     // 지금 누르고 있는 방향키
const me = mover(START.x, START.y, "up");
const walkers = ROUTES.map((q, i) => ({...mover(q.stops[0].x, q.stops[0].y, "down"), ...q, next: 1, rest: 1 + i * 2}));
const cam = {x: 0, y: 0, k: 1};  // 보이는 곳의 왼쪽 위(점)와 확대 배수
const W = {time: 0, still, night: 0, running: [], broken: [], repairing: false, beltOn: false, boxes: [], pallet: 0, bin: 0, truckX: TRUCK.x, truckLoad: 0,
           sky: "맑음", hour: 8.5, tired: false, owned: [], people: [], marks: [], seats: [], floats: [], say: null, chat: null, hot: undefined};

// ───────── 서버 ─────────
async function api(path, body) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 90000);
  try {
    const r = await fetch("/api/" + path, body === undefined ? {signal: stop.signal}
      : {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body), signal: stop.signal});
    const j = await r.json();
    if (r.status === 410) setTimeout(() => location.reload(), 3000);  // 오래 쉬어 치워진 판. 새 판으로 들어간다
    if (!r.ok) throw Error(j.error || "요청이 실패했습니다.");
    S = j;
    say("");
    return true;
  } catch (e) {
    const lost = e instanceof TypeError || e.name === "AbortError" || e instanceof SyntaxError;
    say(!lost ? e.message : S && !S.guest ? "서버와 연결이 끊겼습니다. start.command를 다시 실행한 뒤 계속하세요." : "서버와 연결이 끊겼습니다. 잠시 뒤에 다시 해 보세요.");
    if (!lost && S) await fetch("/api/state").then(r => r.ok ? r.json() : S).then(j => { S = j; }).catch(() => {});
    return false;
  } finally {
    clearTimeout(timer);
    drawStatus();
  }
}
function say(text) {
  $("msg").textContent = text;
  $("msg").hidden = !text;
  clearTimeout(say.timer);
  if (text) say.timer = setTimeout(() => { $("msg").hidden = true; }, 8000);
}

// ───────── 화면 글자 ─────────
function el(tag, text, cls) { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; }
function tags(x) {  // AI가 지은 말인지 대본인지, 자료에 없는 숫자가 있었는지
  const b = el("span");
  b.append(el("span", x.source === "ai" ? "AI" : "대본", "tag" + (x.source === "ai" ? "" : " script")));
  if (x.unknown.length) b.append(el("span", "확인 안 된 숫자: " + x.unknown.join(", "), "tag warn"));
  return b;
}
const stamp = (word, press) => { if (press) setTimeout(() => thud(word), 90); return seal(word, press); };
// 도장이 찍히는 순간: 소리와 함께 창이 살짝 울린다
function thud(word) {
  sfx("stamp");
  if (word === "채용") sfx("hire");
  if (word === "계약") sfx("win");
  if (word === "불발") sfx("lose");
  if (still) return;
  $("wrap").classList.remove("thud"); void $("wrap").offsetWidth; $("wrap").classList.add("thud");
}
const seal = (word, press) => el("span", word, `stamp ${STANCE_CLASS[word]}${press ? " press" : ""}`);
function approval(table, plan, confirmed) {  // 결재란: 부서장 셋과 공장장의 도장
  const names = el("tr"), marks = el("tr"), side = el("th", "결재", "side");
  side.rowSpan = 2;
  names.append(side);
  for (const k in S.agents) {
    const said = plan && finalSay(plan, k), cell = el("td");
    if (said) cell.append(stamp(said.stance));
    names.append(el("th", S.agents[k].name));
    marks.append(cell);
  }
  const mine = el("td");
  if (confirmed) mine.append(stamp("확정", confirmed === "now"));
  names.append(el("th", "공장장"));
  marks.append(mine);
  table.replaceChildren(names, marks);
}
const heard = key => S.heard.some(h => h.key === key);
const allHeard = () => Object.keys(S.agents).every(heard);
const lastPlan = () => S.reviews[S.reviews.length - 1];
const dealText = d => `거래처와 합의: 오늘 ${d.today}개 이상, 나머지는 내일 오전까지`;
const dealStep = () => Math.min(Math.ceil(S.deal.today / 10) * 10, S.order.qty);  // 눈금이 10개씩이라 올려서 맞춘다
function drawDeal() {  // 약속 수량을 움직일 때마다 합의를 지키는지 알려 준다
  const d = S.deal, n = promised();
  $("deal").hidden = !d;
  if (!d) return;
  const kept = n >= d.today;
  $("deal").className = kept ? "" : "off";
  $("dealText").textContent = dealText(d) + ". " + (n === S.order.qty ? "" : kept ? `${S.order.qty - n}개는 내일 보냅니다.` : "지금 안은 합의보다 적습니다.");
  $("dealBtn").hidden = n === dealStep();
}
function setPromise(n) { $("promise").value = n; $("promiseOut").textContent = promised() + "개"; drawDeal(); }
const planText = p => `${p.promise}개 약속, ${p.mode_name}${p.stockpile ? " + 재고" : ""}${p.invest_name ? ", " + p.invest_name : ""}`;
const planDone = p => p.opinions.length >= Object.keys(S.agents).length;
const finalSay = (p, key) => p.meeting.find(o => o.key === key) || p.opinions.find(o => o.key === key);  // 회의에서 바꿨으면 바꾼 판단
const lastSays = p => p ? Object.keys(S.agents).map(k => finalSay(p, k)).filter(Boolean) : [];
const against = () => lastSays(lastPlan()).filter(o => o.stance === "반대").map(o => o.name);
const canMeet = p => p && planDone(p) && p.meeting.length < p.opinions.length && new Set(p.opinions.map(o => o.stance)).size > 1;

const staffOf = () => S.staff || [];
const applicants = () => S.candidates || [];
const visitors = () => applicants().slice(0, STOOLS.length).map((c, i) => ({key: c.id, ...STOOLS[i]}));
const applicant = key => applicants().find(c => c.id === key);
const personOf = key => key === "hr" ? {name: "인사담당", motto: "지원자와 이야기하고 한 명을 추천한다", look: "hr"} : S.agents[key] ? {...S.agents[key], look: key} : applicant(key) ? {...applicant(key), motto: applicant(key).job, hint: "물어볼 만한 것: 전에 하던 일, 약한 점"} : staffOf().find(s => s.id === key);

function drawStatus() {
  if (!S) return;
  const now = (mode === "end" || mode === "finale" || (mode === "story" && S.result) || evening) && S.result ? (evening && S.tonight) || S.result.end : S.now;
  $("dayNo").textContent = `${S.day}일차${evening ? " 저녁" : ""}. ${S.title}`;
  $("cash").textContent = won(now.cash);
  $("owe").textContent = S.debt ? `갚을 돈 ${man(S.debt)} 원` : "";  // 이전 서버에는 빚이 없다
  $("owe").classList.toggle("ok", now.cash >= S.debt);
  $("status").replaceChildren(...[["box", "재고", now.stock + "개"], ["trust", "신뢰도", now.trust], ["tired", "피로", now.fatigue], ["order", "주문", S.order.qty + "개"], ["ask", evening ? "면접 질문" : "질문", (evening ? S.interview_left ?? 0 : S.questions_left) + "번"]]
    .map(([i, a, b]) => { const d = el("div"), pic = el("canvas"); drawIcon(pic, i); d.append(pic, el("dt", a), el("dd", b)); return d; }));
  const left = Object.keys(S.agents).filter(k => !heard(k)).map(k => S.agents[k].name);
  $("questText").textContent =
    mode === "story" ? "이야기 장면입니다. 고른 말은 뒤의 이야기만 바꾸고, 돈과 점수는 그대로입니다." :
    mode === "finale" ? "석 달 뒤" + (spotTitle ? ": " + spotTitle : "") :
    mode === "panel" ? "인사담당이 지원자를 한 사람씩 면접합니다." :
    evening ? (S.hired ? `${applicant(S.hired).name} 님을 뽑았습니다. 내일부터 함께 일합니다.` : "저녁이라 부장들은 퇴근했습니다. 사무실에 온 지원자를 만나 한 명까지 뽑을 수 있습니다.") :
    mode === "end" ? (S.week ? "닷새가 모두 끝났습니다." : "하루가 끝났습니다.") :
    mode === "review" ? "부서장들이 상황판 앞에 모여 작업지시서를 살펴봅니다." :
    left.length ? `할 일: 부서장의 말을 듣자 (남은 사람: ${left.join(", ")})` :
    S.reviews.length ? `할 일: 상황판에서 작업지시서를 고치거나 확정하자` :
    `할 일: 뒤쪽 벽의 상황판에서 작업지시서를 쓰자`;
  $("ai").textContent = S.ai_ready ? "AI 연결됨" : S.ai_warming ? "AI 깨우는 중 (1분쯤), 그동안 대본" : "AI 꺼짐, 대본으로 진행";
  $("ai").title = "모델: " + S.ai;
  showViews();
  $("quest").hidden = mode === "scene";
  $("sceneHud").hidden = mode !== "scene";
  $("skip").hidden = mode !== "scene";
  $("goBoard").hidden = evening || mode === "story" || mode === "scene" || mode === "finale";
  $("goRoster").hidden = mode === "story" || mode === "scene" || mode === "panel" || mode === "finale";
  $("goRoster").disabled = mode !== "walk" && mode !== "talk";
  $("goBoard").disabled = mode !== "walk" && mode !== "talk";
  $("toList").hidden = !evening || mode === "panel"; $("goNext").hidden = !evening || mode === "panel";
  $("toList").disabled = $("goNext").disabled = mode !== "walk";
}

// 지금 화면에 있는 사람의 자리. 말풍선을 띄우거나 비출 때 쓴다
function placeOf(key) {
  const extra = actors.find(a => a.key === key);
  if (extra) return {x: extra.fx, y: extra.fy, name: extra.name};
  if (NPCS[key]) return evening ? null : {x: NPCS[key].fx, y: NPCS[key].fy, name: S.agents[key].name};
  if (key === "hr") return {...HR, name: "인사담당"};
  const v = visitors().find(p => p.key === key);
  return v ? {...v, name: applicant(key).name} : null;
}
// 이름표와 말풍선. 한글이 또렷하도록 그림 위에 글자로 올린다. key가 있는 이름표는 눌러서 말을 걸 수 있다
function drawLabels() {
  const list = [], live = mode === "walk" || mode === "talk";
  const add = (text, x, y, up, cls, key, source) => list.push({text, x: Math.round((isoX(x, y) - cam.x) * cam.k), y: Math.round((isoY(x, y) + HH - up - cam.y) * cam.k), cls: cls + (live && key !== undefined && key === W.hot ? " hot" : ""), key, source});
  const at = W.say && placeOf(W.say.who), talking = at ? W.say.who : null;  // 한마디 하는 동안은 이름표 자리에 말풍선이 나온다
  const newbie = s => s.id === fresh && s.catch;
  if (!evening && !(tale && tale.alone)) for (const k in NPCS) if (k !== talking) add(S.agents[k].name, NPCS[k].fx, NPCS[k].fy, HOME[k].sit ? 47 : 45, k === speaking ? "on" : W.marks.some(m => m.key === k) ? "new" : "", k);
  if (live || mode === "scene") add("나", me.fx, me.fy, 45, "me");  // 공장장이 어디 있는지 늘 보이게
  if (evening) {
    visitors().forEach(p => { const c = applicant(p.key); if (p.key !== talking) add(c.name + (S.hired === c.id ? " (채용)" : ""), p.x, p.y, 47, c.id === speaking || S.hired === c.id ? "on" : c.pitch || S.hired ? "" : "new", c.id); });
    add("인사담당", HR.x, HR.y, 47, speaking === "hr" ? "on" : "soft");
  } else if (!crewGone()) for (const s of seated()) if (!phone.matches || newbie(s)) add(newbie(s) ? `${s.name}: 약점이 드러남` : s.name, s.x, s.y, (s.sit ? 47 : 44) + (s.look === "cook" ? 7 : 0), s.id === speaking ? "on" : newbie(s) ? "bad" : "soft", s.id);
  for (const a of actors) add(a.name, a.fx, a.fy, 45, a.key === speaking ? "on" : "");
  if (tale && tale.mood && speaking && placeOf(speaking)) { const p = placeOf(speaking); add(EMOTE[tale.mood], p.x, p.y, 63, "emo " + tale.mood); }
  for (const no of W.broken) add(no + "호기 " + (W.repairing ? "수리 중" : "고장"), MACHINES[no].x + 1, MACHINES[no].y + 1, 62, "bad");
  if (mode === "walk" && !evening) add("상황판", 6, 0, 52, W.marks.some(m => !m.key) ? "new" : "", null);
  if (W.chat && !talking && (live || mode === "scene" || mode === "intro")) add(W.chat.text, W.chat.x, W.chat.y, W.chat.up, "chat");
  if (at) add(at.name + (W.say.text ? ": " + W.say.text : " …"), at.x, at.y, 47, "say", undefined, W.say.source);
  const same = list.map(l => l.text + l.x + "," + l.y + l.cls).join("|");
  if (same === drawLabels.last) return;
  drawLabels.last = same;
  const spans = list.map(l => {
    const s = el("span", l.text, l.cls);
    if (l.source) s.append(el("small", l.source === "ai" ? "AI" : "대본"));
    s.style.left = l.x + "px"; s.style.top = l.y + "px";
    return s;
  });
  $("labels").replaceChildren(...spans);
  drawLabels.boxes = list.map((l, i) => ({key: l.key, x: l.x - spans[i].offsetWidth / 2, y: l.y - spans[i].offsetHeight, w: spans[i].offsetWidth, h: spans[i].offsetHeight})).filter(b => b.key !== undefined).reverse();
  for (const bubble of $("labels").querySelectorAll(".say, .chat")) {  // 긴 말풍선이 그림 밖으로 잘리지 않게 안쪽으로 민다
    const half = bubble.offsetWidth / 2 + 6, wide = $("stage").clientWidth;
    bubble.style.left = Math.max(half, Math.min(wide - half, bubble.offsetLeft)) + "px";
    bubble.style.top = Math.max(bubble.offsetHeight + 6, bubble.offsetTop) + "px";
  }
}
drawLabels.boxes = [];

// ───────── 걷기 ─────────
const blocked = new Set();
function furnish() {  // 가구가 놓인 칸은 지나갈 수 없다
  blocked.clear();
  const fill = (x, y, w, d) => { for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) blocked.add((x + i) + "," + (y + j)); };
  for (const [name, x, y] of [...FIXED, ...(W.owned.includes("lounge") ? REST.lounge : REST.old)]) fill(x, y, THINGS[name].w, THINGS[name].d);
  for (const no in MACHINES) fill(MACHINES[no].x, MACHINES[no].y, 2, 2);
  fill(BELT.x1, BELT.y, BELT.x2 - BELT.x1 + 1, 1); fill(PALLET.x, PALLET.y, 2, 2);
  for (const p of [...WORKERS, RECORDER, HR, ...EXTRAS, ...STOOLS, ...seated()]) fill(p.x, p.y, 1, 1);
}
function seated() {  // 뽑은 직원을 네 자리에 앉힌다
  if (seated.of === S.staff) return seated.list;
  const free = SEATS.map(s => ({...s}));
  seated.of = S.staff;
  return seated.list = staffOf().slice(0, 4).map(s => {
    const shop = WORKSHOP.includes(s.look), i = Math.max(0, free.findIndex(f => !f.sit === shop));
    return {...s, ...free.splice(i, 1)[0]};
  });
}
function free(x, y, ghost) {
  if (!inRoom(x, y) || blocked.has(x + "," + y)) return false;
  if (!ghost && !evening) for (const k in NPCS) if (NPCS[k].x === x && NPCS[k].y === y) return false;
  return true;
}

// 지금 자리에서 걸어갈 수 있는 가장 가까운 목표 칸까지의 길 (너비 우선 탐색)
function findPath(who, goals, ghost) {
  const id = (x, y) => y * COLS + x, from = new Map([[id(who.x, who.y), null]]), queue = [{x: who.x, y: who.y}];
  while (queue.length) {
    const p = queue.shift();
    if (goals.some(g => g.x === p.x && g.y === p.y)) {
      const path = [];
      for (let q = p; from.get(id(q.x, q.y)); q = from.get(id(q.x, q.y))) path.unshift(q);
      return path;
    }
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const n = {x: p.x + dx, y: p.y + dy};
      if ((free(n.x, n.y, ghost) || (ghost && goals.some(g => g.x === n.x && g.y === n.y))) && !from.has(id(n.x, n.y))) { from.set(id(n.x, n.y), p); queue.push(n); }
    }
  }
  return null;
}
const around = p => [[0, 1], [0, -1], [-1, 0], [1, 0]].map(([dx, dy]) => ({x: p.x + dx, y: p.y + dy})).filter(n => free(n.x, n.y));
// 화면에서 어느 쪽 비스듬한 방향인지. 곧장 위아래·좌우로 갈 때는 지금 보던 좌우를 지킨다
function dirTo(a, b, now = "down") {
  const sx = (b.x - a.x) - (b.y - a.y), sy = (b.x - a.x) + (b.y - a.y), east = sx ? sx > 0 : now === "right" || now === "up";
  const south = sy ? sy > 0 : now === "down" || now === "right";
  return south ? (east ? "right" : "down") : (east ? "up" : "left");
}
function advance(o, dt) {  // 한 걸음 나아간다. 다 왔으면 true
  const dx = o.to.x - o.x, dy = o.to.y - o.y, long = Math.hypot((dx - dy) * HW, (dx + dy) * HH);
  o.t = Math.min(1, o.t + SPEED * dt / long);
  o.walked += SPEED * dt;
  o.fx = o.x + dx * o.t; o.fy = o.y + dy * o.t;
  if (o.t < 1) return false;
  o.x = o.fx = o.to.x; o.y = o.fy = o.to.y; o.to = null; o.t = 0;
  return true;
}
const stepOf = o => o.to ? [1, 0, 2, 0][Math.floor(o.walked / 7) % 4] : 0;

// 바로 옆에 말을 걸 사람이나 상황판이 있는지
function nearby() {
  if (!evening && BOARD.some(b => b.x === me.x && b.y === me.y)) return {type: "board", x: me.x, y: me.y - 1};
  const near = folk();
  let found = null;
  for (const n of near) if (Math.abs(n.x - me.x) + Math.abs(n.y - me.y) === 1 && (!found || (me.goal ? me.goal === n.key : dirTo(me, n) === me.dir))) found = n;
  return found;
}
function interact() {
  const t = nearby();
  if (!t || mode !== "walk" || me.to) return;
  me.dir = dirTo(me, t); me.goal = null;
  open(t.key || null);
}
const folk = () => evening ? visitors() : [...Object.keys(NPCS).map(k => ({key: k, x: NPCS[k].x, y: NPCS[k].y})), ...seated().map(s => ({key: s.id, x: s.x, y: s.y}))];
const byNumber = n => evening ? applicants()[n - 1]?.id : Object.keys(S.agents)[n - 1] || null;  // 숫자키 1~3은 사람, 4는 상황판
// 걸어가지 않고 바로 연다. 사람을 누르거나 숫자키, key가 null이면 상황판. 다른 사람과 대화하던 중에도 된다
function open(key) {
  if (key === undefined || (evening && !key)) return;
  if (mode === "talk") {
    if (key === talkKey) return;
    closeTalk();
  }
  me.path = []; me.goal = null;
  if (!key) openDecide(); else if (S.agents[key]) openTalk(key); else if (applicant(key)) openMeet(key); else openStaff(key);
}
function goTo(goals, goal) {
  const path = findPath(me, goals);
  if (path) { me.path = path; me.goal = goal; setView(null); cam.follow = true; }
}
// 화면의 한 점에 누를 수 있는 것이 있는지. 사람이면 그 사람, 벽의 상황판이면 null, 없으면 undefined
function pick(px, py) {
  const lx = (px - cam.x) * cam.k, ly = (py - cam.y) * cam.k, tag = drawLabels.boxes.find(b => lx >= b.x - 4 && lx <= b.x + b.w + 4 && ly >= b.y - 4 && ly <= b.y + b.h + 4);
  if (tag) return tag.key;
  const hit = folk().sort((a, b) => b.x + b.y - a.x - a.y).find(p => Math.abs(px - isoX(p.x, p.y)) < 12 && py < isoY(p.x, p.y) + 11 && py > isoY(p.x, p.y) - 36);
  if (hit) return hit.key;
  const u = px - OX, v = py - OY - u / 2;
  return !evening && u > 56 && u < 136 && v > -WALL && v < -8 ? null : undefined;
}
// 사람이나 상황판을 누르면 바로 열고, 빈 바닥이면 걸어간다
// 누른 것. 면담 중에 아직 들을 말이 남았으면 상황판도 빈 곳으로 본다. 넓은 상황판이 잘못 눌려 대화가 닫히지 않게 한다
const touched = (px, py) => { const hit = pick(px, py); return hit === null && mode === "talk" && !evening && !allHeard() ? undefined : hit; };
function clickAt(px, py) {
  if (mode !== "walk" && mode !== "talk") return;
  const hit = touched(px, py);
  if (hit !== undefined) return open(hit);
  if (mode === "talk") return;  // 대화 중에는 걷지 않는다
  const a = (px - OX) / HW, b = (py - OY) / HH, x = Math.floor((a + b) / 2), y = Math.floor((b - a) / 2);
  goTo(free(x, y) ? [{x, y}] : around({x, y}), null);
}
function pressed() {  // 누르고 있는 키를 합쳐 화면 방향으로 바꾼 뒤, 갈 수 있는 칸을 고른다. 막히면 옆으로 미끄러진다
  let sx = 0, sy = 0;
  for (const k of keys.length ? keys : tapped ? [tapped] : []) { sx += KEYS[k][0]; sy += KEYS[k][1]; }
  sx = Math.sign(sx); sy = Math.sign(sy);
  if (!sx && !sy) return null;
  if (sx && sy) return [sx === sy ? [sx, 0] : [0, sy]];  // 두 키를 함께 누르면 비스듬한 한 칸
  const [d, a, b] = sx ? [[sx, -sx], [sx, 0], [0, -sx]] : [[sy, sy], [sy, 0], [0, sy]];
  return [d, a, b];
}
function walk(dt) {
  if (!me.to) {
    const want = pressed();
    tapped = null;
    if (want) {
      me.path = []; me.goal = null;
      if (!cam.follow || cam.hold || cam.view) { setView(null); cam.follow = true; }
      const ok = ([dx, dy]) => free(me.x + dx, me.y + dy) && (!dx || !dy || (free(me.x + dx, me.y) && free(me.x, me.y + dy)));  // 모서리를 뚫고 가지 않는다
      const go = want.find(ok);
      me.dir = dirTo(me, {x: me.x + (go || want[0])[0], y: me.y + (go || want[0])[1]}, me.dir);
      if (go) me.to = {x: me.x + go[0], y: me.y + go[1]};
    } else if (me.path.length) {
      me.to = me.path.shift();
      me.dir = dirTo(me, me.to);
      if (!free(me.to.x, me.to.y)) { me.to = null; me.path = []; }
    } else if (me.goal) { interact(); me.goal = null; }
  }
  if (me.to) advance(me, dt);
  if (mode !== "walk") return;  // 방금 대화나 상황판이 열렸다
  const t = me.to ? null : nearby();
  $("actBtn").hidden = !t;
  if (t) $("actBtn").textContent = t.type === "board" ? "상황판 보기 (스페이스)" : `${personOf(t.key).name}에게 말 걸기 (스페이스)`;
}

// 부서장들을 상황판 앞으로 모으거나(on) 제자리로 돌려보낸다. jump면 걷지 않고 바로 옮긴다.
function gather(on, jump) {
  for (const k in NPCS) {
    const n = NPCS[k], p = on ? MEET[k] : HOME[k];
    n.face = on ? "up" : HOME[k].dir;
    if (n.to) { n.x = n.to.x; n.y = n.to.y; n.fx = n.x; n.fy = n.y; n.to = null; n.t = 0; }
    n.path = (!jump && !still && findPath(n, [p], true)) || [];
    if (!n.path.length) { Object.assign(n, mover(p.x, p.y, n.face), {face: n.face}); }
  }
}
function moveNpcs(dt) {
  for (const k in NPCS) {
    const n = NPCS[k];
    if (!n.to && n.path.length) { n.to = n.path.shift(); n.dir = dirTo(n, n.to); }
    if (n.to && advance(n, dt) && !n.path.length) n.dir = n.face;
  }
}

function setMode(next) {
  mode = next;
  keys.length = 0; tapped = null;
  me.path = []; me.goal = null;
  if (next !== "walk" && next !== "talk") setView(null);
  if (next !== "walk") $("actBtn").hidden = true;
  if (next === "walk" && document.activeElement) document.activeElement.blur();
  drawStatus();
  tuneIn();
}
// 지금 장면에 맞는 음악. 석 달 뒤는 따로 둔다
function tuneIn() {
  music(mode === "title" ? "title" : mode === "finale" ? "after" : mode === "scene" ? "work" : mode === "decide" || mode === "review" ? "meet" : evening || (mode === "story" && S.result) || mode === "end" || mode === "list" || mode === "panel" ? "night" : mode === "load" ? "" : "day");
}
const reveal = id => { if (phone.matches) $(id).scrollIntoView({block: "nearest"}); };  // 휴대폰에서는 창이 그림 아래에 있다

// ───────── 대화창 (부서장과의 대화, 지시안 검토에 함께 쓴다) ─────────
// 창 높이는 정해져 있다. 말이 길면 글자를 조금씩 줄여 담고, 그래도 넘치면 창 안에서 넘겨 본다. 휴대폰에서는 창이 아래로 늘어난다
function fitSay(text) {
  const p = $("dText"), now = p.textContent;
  p.style.fontSize = "";
  if (phone.matches || $("dialog").hidden) return;
  p.textContent = text;
  for (let size = parseFloat(getComputedStyle(p).fontSize); size > 14.5 && p.scrollHeight > p.clientHeight + 1;) p.style.fontSize = (size -= 0.5) + "px";
  p.textContent = now;
}
let sayWide = 0;  // 얼굴 그림이 늦게 뜨거나 창 크기가 바뀌면 글 칸의 너비가 달라진다. 그때 다시 맞춘다
new ResizeObserver(() => {
  const p = $("dText");
  if (p.clientWidth === sayWide || $("dialog").hidden) return;
  sayWide = p.clientWidth;
  fitSay(typing ? typing.text : p.textContent);
}).observe($("dText"));
function typeOut(text, done) {
  const p = $("dText");
  p.className = "";
  fitSay(text);
  if (still) { p.textContent = text; return done(); }
  let i = 0;
  p.textContent = "";
  typing = {text, done, timer: setInterval(() => {
    p.textContent = text.slice(0, ++i);
    if (i % 2) sfx.talk(speaking || "boss", text[i - 1]);
    if (i >= text.length) finishTyping();
  }, 28)};
}
function finishTyping() {
  if (!typing) return;
  clearInterval(typing.timer);
  const {text, done} = typing;
  $("dText").textContent = text;
  typing = null;
  done();
  if (!typing && $("dText").textContent === text) fitSay(text);  // 말이 끝난 뒤 위에 줄이 더 붙기도 한다
}
function showSpeaker(key) {
  speaking = key;
  const p = personOf(key);
  $("dName").textContent = CAST[key] && S.agents[key] ? `${p.name} ${CAST[key].name}` : p.name;
  $("dMotto").textContent = p.motto || p.job;
  drawFace($("face"), p.look);
  $("dialog").hidden = false;
}
function thinking(text) {
  $("dText").style.fontSize = "";
  $("dTags").replaceChildren();
  $("dStamp").hidden = true;
  $("dText").textContent = text;
  $("dText").className = "wait";
}
function buttons(...ids) {  // 대화창 아래에 보일 단추
  for (const id of ["dAsk", "dHire", "dNext", "dBye", "dBack", "dSkip", "dMeet", "dOk", "dMore", "dEnd"]) $(id).hidden = !ids.includes(id);
  $("dForm").hidden = true;
  const next = nextKey();
  $("dNext").textContent = next ? `${personOf(next).name}에게` : "상황판으로";
  $("dNext").className = next || !allHeard() || evening ? "" : "go";
}
const nextKey = () => {  // 다음에 말을 들을 부서장. 다 들었으면 null. 면접에서는 다른 지원자에게 언제나 넘어갈 수 있다
  const all = evening ? visitors().map(v => v.key) : Object.keys(S.agents), i = all.indexOf(talkKey), rest = [...all.slice(i + 1), ...all.slice(0, Math.max(0, i))];
  return rest.find(k => evening ? !applicant(k).pitch : !heard(k)) || (evening && rest[0]) || null;
};
function closeDialog() {
  if (typing) { clearInterval(typing.timer); typing = null; }
  token++;
  speaking = null;
  $("dialog").hidden = true;
}
// 이 부서장에게 전에 한 질문과 답. 새로고침하거나 다시 찾아와도 볼 수 있다.
const asked = key => applicant(key) ? applicant(key).questions || [] : S.questions.filter(q => q.key === key);
function past(key) {
  const list = asked(key).filter(q => q !== shown);
  $("dPast").hidden = !list.length;
  $("dPast").replaceChildren(...list.flatMap(q => {
    const a = el("p", q.text);
    a.append(tags(q));
    return [el("p", (q.by === "hr" ? "인사담당: " : "공장장: ") + q.question, "q"), a];
  }));
}

async function openTalk(key) {
  setMode("talk");
  talkKey = key; shown = null;
  const my = ++token;
  if (!HOME[key].sit) NPCS[key].dir = dirTo(NPCS[key], me);  // 공장장 쪽을 본다. 앉은 사람은 그대로 앉아 있다
  showSpeaker(key);
  $("dAsked").textContent = "";
  $("dQ").placeholder = S.agents[key].hint;
  past(key);
  thinking("…");
  buttons("dBye", ...(nextKey() ? ["dNext"] : []));  // 말을 기다리는 동안에도 다음 사람에게 갈 수 있다
  reveal("dialog");
  const ok = await api("talk", {agent: key});
  if (my !== token) return;  // 기다리다 물러났다
  const line = S.heard.find(h => h.key === key);
  if (!ok || !line) return closeTalk();
  $("dTags").replaceChildren(tags(line));
  typeOut(line.text, choices);
}
function choices() {
  saidAt = performance.now();
  past(talkKey);
  const c = applicant(talkKey), left = c ? S.interview_left ?? 0 : S.questions_left;
  buttons("dAsk", "dBye", ...(c ? ["dHire"] : []), ...(!c || nextKey() ? ["dNext"] : []));
  $("dAsk").textContent = `질문하기 (${left}번 남음)`;
  $("dAsk").disabled = left < 1 || (c ? !!S.hired : !!S.result);
  if (c) { $("dHire").textContent = S.hired ? "오늘은 이미 뽑았습니다" : `채용하기 (일당 ${won(c.wage)})`; $("dHire").disabled = !!S.hired; }
  ($("dAsk").disabled ? $("dBye") : $("dAsk")).focus({preventScroll: true});
}
function closeTalk() {
  if (NPCS[talkKey]) NPCS[talkKey].dir = NPCS[talkKey].face;  // 하던 일로 돌아간다
  closeDialog();
  setMode("walk");
}

$("dAsk").onclick = () => { buttons(); $("dForm").hidden = false; $("dQ").value = ""; $("dQ").focus({preventScroll: true}); };
$("dCancel").onclick = choices;
$("dBye").onclick = closeTalk;
$("dNext").onclick = () => open(nextKey());
$("dForm").onsubmit = async e => {
  e.preventDefault();
  const q = $("dQ").value.trim(), key = talkKey, before = asked(key).length;
  if (!q) return;
  const my = ++token;
  shown = null;
  past(key);
  $("dAsked").textContent = "공장장: " + q;
  thinking("생각하는 중…");
  buttons("dBye", ...(applicant(key) && !nextKey() ? [] : ["dNext"]));  // 기다리는 동안에도 물러나거나 다음 사람에게 갈 수 있다. 답은 다시 말을 걸면 볼 수 있다
  const ok = await (applicant(key) ? api("interview", {id: key, question: q}) : api("ask", {agent: key, question: q}));
  if (my !== token) return;
  if (!ok || asked(key).length <= before) { $("dText").textContent = "(대답을 듣지 못했습니다.)"; return choices(); }
  shown = asked(key)[asked(key).length - 1];
  if (shown.counted === false) $("dAsked").textContent += " (질문 횟수는 쓰지 않았습니다)";
  $("dTags").replaceChildren(tags(shown));
  const deal = shown.deal, said = $("dAsked").textContent;
  if (deal) setPromise(dealStep());  // 상황판에도 바로 적어 둔다
  typeOut(shown.text, () => { if (deal) $("dAsked").textContent = `${said}\n${dealText(deal)}. 상황판에 적어 두었습니다.`; choices(); });
};
// 대화 중에는 단추를 찾지 않아도 화면 아무 데나 누르면 다음으로 넘어간다. 말이 나오는 중이면 먼저 말을 끝까지 보여 준다
let saidAt = 0;  // 말이 끝난 때. 두 번 빠르게 눌러 다음 사람까지 넘어가는 일을 막는다
let goOn = null;  // 읽을 시간을 주며 기다리는 동안, 누르면 곧바로 다음 사람으로 넘어가게 하는 함수
const linger = ms => new Promise(done => { const go = () => { if (goOn === go) goOn = null; clearTimeout(t); done(); }, t = setTimeout(go, ms); goOn = go; });
function pressOn() {
  if ($("dialog").hidden) return;
  if (typing) return finishTyping();
  if (goOn) return goOn();
  if (!$("dMore").hidden && !$("dMore").disabled) return $("dMore").click();
  // 면담에서는 부장의 말이 끝난 뒤에만 다음 사람(다 들었으면 상황판)으로 간다. 말을 기다리거나 질문을 쓰는 동안에는 그대로 두고, 지원자 앞에서는 뽑을지 정해야 하니 넘기지 않는다
  if (mode === "talk" && !applicant(talkKey) && !$("dAsk").hidden && !$("dNext").hidden && performance.now() - saidAt > 400) $("dNext").click();
}
$("wrap").addEventListener("click", e => {
  if (e.target.closest("button, input, a, label, form, .panel") || performance.now() - (cam.dragged || -999) < 80) return;
  if (mode === "talk" && !e.target.closest("#dialog")) return pick2(e) === undefined ? pressOn() : undefined;  // 면담 중에 다른 사람을 누르면 그 사람에게 간다
  if (String(getSelection())) return;  // 글자를 끌어 고르는 중
  pressOn();
});
const pick2 = e => { const b = $("cv").getBoundingClientRect(); return touched((e.clientX - b.left) / b.width * cam.w + cam.x, (e.clientY - b.top) / b.height * cam.h + cam.y); };

// ───────── 상황판: 들은 말, 알아낸 것, 지시안 ─────────
function setupBoard() {
  const o = S.order, last = lastPlan();
  $("promise").max = Math.ceil(o.qty / 10) * 10;
  setPromise(last ? last.promise : S.deal ? dealStep() : o.qty);  // 영업부장이 원하는 수량에서 시작한다. 합의했으면 그 수량에서
  $("modes").querySelectorAll("label").forEach(x => x.remove());
  for (const [k, m] of Object.entries(S.modes)) {  // 생산 방식은 미리 골라 두지 않는다
    const l = el("label", null, "pick"), r = el("input");
    r.type = "radio"; r.name = "mode"; r.value = k; r.checked = !!last && last.mode === k;
    l.append(r, el("b", m.name), el("span", `최대 ${m.capacity}개`), el("small", m.desc), el("span", m.cost ? "+" + won(m.cost) : "추가 비용 없음", "sub"));
    $("modes").append(l);
  }
  $("stockRow").hidden = !S.store;  // 마지막 날에는 쌓아 둘 까닭이 없다
  $("stockpile").checked = !!(last && last.stockpile);
  $("stockHint").textContent = `창고에 ${S.store}개까지, 재료비 먼저 냄`;
  // 오늘의 투자 (2일차부터). 처음에는 '하지 않음'이 골라져 있다
  $("invests").hidden = !Object.keys(S.invest).length;
  $("investDone").hidden = !$("invests").hidden || !S.owned.length;  // 다 사서 고를 것이 없는 날
  $("invests").querySelectorAll("label").forEach(x => x.remove());
  for (const [k, v] of [["", {name: "투자하지 않음", desc: "", cost: 0}], ...Object.entries(S.invest)]) {
    const l = el("label", null, "pick line"), r = el("input");
    r.type = "radio"; r.name = "invest"; r.value = k; r.checked = k === ((last && last.invest) || "");
    l.append(r, el("b", v.name));
    if (v.cost) l.append(el("small", v.desc), el("span", won(v.cost)));
    $("invests").append(l);
  }
}
function drawBoard() {
  const o = S.order, last = lastPlan();
  $("bTitle").textContent = last ? `${S.reviews.length}번째 안: ${planText(last)}` : `${S.title}`;
  approval($("approval"), last);
  $("cards").replaceChildren(...Object.keys(S.agents).map(key => {
    const row = el("div", null, "op"), face = el("canvas"), body = el("div"), who = el("div", null, "who"), line = S.heard.find(h => h.key === key);
    const said = last && last.opinions.find(x => x.key === key), reply = last && last.meeting.find(x => x.key === key);
    drawFace(face, key, last ? FACE[(finalSay(last, key) || {}).stance] : "");
    body.append(who);
    who.append(el("b", S.agents[key].name));
    if (said) {  // 지시안에 대한 판단이 있으면 그것을 보이고, 아침에 들은 말은 접어 둔다
      const now = finalSay(last, key).stance;
      who.append(el("b", now === said.stance ? now : `${said.stance} → ${now}`, "st-" + STANCE_CLASS[now]), tags(said));
      const more = el("button", "아침에 들은 말", "more"), old = el("p", line.text, "morning");
      more.type = "button"; more.setAttribute("aria-expanded", "false"); old.hidden = true;
      more.onclick = () => { old.hidden = !old.hidden; more.setAttribute("aria-expanded", String(!old.hidden)); pack(); };
      who.append(more);
      body.append(el("p", said.text), old);
      if (reply) { const p = el("div", null, "reply"); p.append(el("small", `회의에서 ${reply.to}에게`), reply.text); body.append(p); }
    } else { who.append(tags(line)); body.append(el("p", line.text)); }
    for (const q of S.questions.filter(q => q.key === key && q.counted)) {  // 질문으로 알아낸 것
      const note = el("div", null, "learned");
      note.append(el("small", "질문: " + q.question), q.text);
      body.append(note);
    }
    row.append(face, body);
    return row;
  }));
  drawDeal();
  $("bOrder").textContent = `주문 ${o.qty}개, 재고 ${S.now.stock}개. 개당 납품가 ${won(o.price)}, 재료비 ${won(o.material)}` + (S.event ? `\n돌발 사건: ${S.event.effect_text.split(". ")[0]}` : "");
  const half = last && !planDone(last);
  $("showBtn").textContent = half ? "검토 이어서 듣기" : `부서장들에게 보여 주기 (${S.reviews_left}번 남음)`;
  $("showBtn").disabled = !half && S.reviews_left < 1;
  $("okBtn").hidden = !last;
  $("meetBtn").hidden = !canMeet(last);
  $("meetBtn").textContent = last && last.meeting.length ? "부장 회의 이어서 듣기" : "부장 회의 열기";
  if (last) $("okBtn").textContent = `이 안으로 확정 (${last.promise}개, ${last.mode_name}${last.stockpile ? " + 재고" : ""})`;  // 투자까지 적은 전체 내용은 제목 줄에 있다
  $("bHint").textContent = !last ? "확정하려면 먼저 지시안을 보여 줘야 합니다." : "";
  pack();
}
// 작업지시서가 칸을 넘치면 글자와 줄 간격을 줄인다. 날마다 항목 수와 말 길이가 달라서 화면에 나온 뒤에 잰다.
function pack() {
  for (const box of document.querySelectorAll(".plan, #cards")) {
    box.classList.remove("tight");
    box.classList.toggle("tight", box.scrollHeight > box.clientHeight);
  }
}
function openDecide() {
  if (!allHeard()) return say("아직 말을 듣지 않은 부서장이 있습니다. 세 사람의 말을 모두 듣고 지시하세요.");
  setMode("decide");
  $("decide").hidden = false;
  drawBoard();
  reveal("decide");
  for (const box of [$("decide"), ...document.querySelectorAll(".plan, #cards")]) box.scrollTop = 0;
}
$("promise").oninput = () => { $("promiseOut").textContent = promised() + "개"; drawDeal(); };
$("dealBtn").onclick = () => setPromise(dealStep());
$("decideBack").onclick = () => { $("decide").hidden = true; gather(false); setMode("walk"); };

// 「부서장들에게 보여 주기」: 지시안을 서버에 올리고, 세 사람의 판단을 차례로 듣는다
$("showBtn").onclick = async () => {
  if (busy) return;
  if (lastPlan() && !planDone(lastPlan())) return hearPlan();
  const picked = document.querySelector("[name=mode]:checked");
  if (!picked) return say("생산 방식을 골라 주세요.");
  busy = true;
  const ok = await api("review", {promise: promised(), mode: picked.value, invest: (document.querySelector("[name=invest]:checked") || {}).value || null, stockpile: !$("stockRow").hidden && $("stockpile").checked});
  busy = false;
  if (ok) hearPlan(); else drawBoard();
};
async function hearPlan() {
  const my = ++token, order = Object.keys(S.agents);
  let plan = lastPlan();
  $("decide").hidden = true;
  setMode("review");
  gather(true);  // 세 사람이 상황판 앞으로 걸어온다
  $("dPast").hidden = true;
  $("dAsked").textContent = `지시안: ${planText(plan)}`;
  buttons("dBack");
  let call = api("opine", {});  // 서버는 한 번에 한 사람의 판단을 돌려준다
  for (let n = plan.opinions.length; n < order.length; n++) {
    showSpeaker(order[n]);
    thinking(`${S.agents[order[n]].name}이 지시안을 살펴보는 중…`);
    if (n === plan.opinions.length) reveal("dialog");
    const ok = await call;
    if (my !== token) return;
    const said = lastPlan().opinions[n];
    if (!ok || !said) return openBoardAgain();  // 실패해도 상황판에서 이어 듣거나 확정할 수 있다
    $("dTags").replaceChildren(tags(said));
    await new Promise(done => typeOut(said.text, done));
    if (my !== token) return;
    drawFace($("face"), order[n], FACE[said.stance]);
    $("dStamp").replaceChildren(stamp(said.stance, true));  // 말을 마치고 결재 도장을 찍는다
    $("dStamp").hidden = false;
    call = n + 1 < order.length ? api("opine", {}) : null;  // 읽는 동안 다음 사람이 생각한다
    await linger(2000 + said.text.length * 60);  // 긴 말일수록 오래 보여 준다
    if (my !== token) return;
  }
  if (canMeet(plan = lastPlan())) buttons("dBack", "dMeet");
  $("dBack").focus({preventScroll: true});
}
// 부장 회의: 판단이 갈렸을 때 한 번씩 맞서고, 결론은 공장장이 낸다
async function holdMeeting() {
  if (busy || !canMeet(lastPlan())) return;
  const my = ++token, order = Object.keys(S.agents);
  $("decide").hidden = true;
  setMode("review");
  gather(true);
  $("dPast").hidden = true;
  buttons("dBack");
  let call = api("debate", {});
  for (let n = lastPlan().meeting.length; n < order.length; n++) {
    showSpeaker(order[n]);
    $("dAsked").textContent = "부장 회의";
    thinking("맞설 말을 고르는 중…");
    const ok = await call;
    if (my !== token) return;
    const said = lastPlan().meeting[n];
    if (!ok || !said) return openBoardAgain();
    $("dAsked").textContent = `부장 회의: ${said.to}에게`;
    $("dTags").replaceChildren(tags(said));
    await new Promise(done => typeOut(said.text, done));
    if (my !== token) return;
    drawFace($("face"), order[n], FACE[said.stance]);
    $("dStamp").replaceChildren(stamp(said.stance, true));
    $("dStamp").hidden = false;
    $("dAsked").textContent = `부장 회의: ${said.to}에게 (${said.stance === said.before ? "판단을 지켰다" : `${said.before}에서 ${said.stance}${said.stance === "조건부" ? "로" : "으로"} 바꿨다`})`;
    call = n + 1 < order.length ? api("debate", {}) : null;
    await linger(2000 + said.text.length * 60);
    if (my !== token) return;
  }
  // 결론은 공장장의 몫이다
  speaking = null;
  $("dName").textContent = "나"; $("dMotto").textContent = "공장장"; drawFace($("face"), "boss");
  $("dTags").replaceChildren(); $("dStamp").hidden = true; $("dText").className = "";
  $("dAsked").textContent = `지시안: ${planText(lastPlan())}`;
  $("dText").textContent = `${lastSays(lastPlan()).map(o => `${o.name} ${o.stance}`).join(", ")}. 결론은 공장장인 내가 낸다.`;
  fitSay($("dText").textContent);
  buttons("dBack", "dOk");
  $("dBack").focus({preventScroll: true});
}
$("dMeet").onclick = $("meetBtn").onclick = holdMeeting;
$("dOk").onclick = () => { if (busy) return; openBoardAgain(); $("okBtn").click(); };
function openBoardAgain() {
  closeDialog();
  openDecide();
}
$("dBack").onclick = openBoardAgain;

// 「확정」: 마지막으로 보여 준 지시안으로 하루를 시작한다
$("okBtn").onclick = async () => {
  if (busy) return;
  busy = true;
  approval($("approval"), lastPlan(), "now");  // 공장장의 마지막 도장
  $("decide").scrollTop = 0;
  await pause(1100);
  const ok = await api("decide", {});
  busy = false;
  if (!S.result) return drawBoard();
  $("decide").hidden = true;
  gather(false);
  (ok ? startScene : showEnd)();
};

// ───────── 하루 장면 ─────────
// 서버가 준 시간표를 차례로 보여 준다. 여기서 정하는 것은 재생 속도와 상자 그림뿐이다.
const worn = () => S.now.fatigue >= 40;  // 아침부터 지쳐 있는 직원
const palletBoxes = qty => Math.min(16, Math.ceil(qty / 35));
const binBoxes = qty => Math.min(4, Math.ceil(qty / 10));

function startScene() {
  const n = S.timeline.length;
  scene = {t0: performance.now(), stepMs: still ? 450 : Math.max(1500, Math.min(2400, 22000 / n)), shipMs: still ? 900 : 4500,
           lastBox: 0, count: 0, told: 0, ready: S.now.stock};
  W.boxes = [];
  W.owned = S.owned.concat(S.result.invest || []);  // 오늘 산 것도 바로 보인다
  W.floats = [];
  furnish();
  setMode("scene");
  reveal("sceneHud");
  watchRecord();
}

function hud(clock, made, bad, ship, note) {
  const set = (id, v) => { if ($(id).textContent !== String(v)) $(id).textContent = v; };
  set("clock", clock); set("hMade", made); set("hBad", bad); set("hShip", ship); set("note", note);
}

// 떠오르는 숫자. 서버가 준 시간표에서 그 시간에 늘어난 만큼만 보여 준다
const float = (name, n, x, y, z, color) => {
  sfx(name === "coin" ? "coin" : name === "bad" ? "bad" : "made");
  if (still) W.floats = W.floats.filter(f => f.icon !== name);  // 움직임을 줄이면 떠오르지 않으니 하나씩만 보인다
  W.floats.push({icon: name, text: typeof n === "string" ? n : "+" + n, x, y, z, born: performance.now(), age: 0, color: color || (name === "bad" ? "#ff6b57" : name === "coin" ? "#ffc83a" : "#ffffff")});
};
// 뽑은 직원이 하는 일(claim)에 적힌 숫자를 그대로 꺼낸다. 예: 「현장 피로 수치를 매일 5씩 낮춘다」 → 피로 -5
const WORDS = [["피로", "tired"], ["불량", "bad"], ["신뢰도", "trust"], ["재료비", "coin"], ["주문", "order"]];
function effectOf(s) {
  const m = /(\d+)(%?)/.exec(s.claim);
  return m && {icon: (WORDS.find(([w]) => s.claim.includes(w)) || ["", "box"])[1], text: (/낮춘|깎|줄인/.test(s.claim) ? "-" : "+") + m[1] + m[2]};
}
function tell(i) {
  for (; scene.told < i; scene.told++) {
    const s = scene.told % 2 ? seated()[scene.told >> 1] : null, e = s && effectOf(s);  // 직원마다 하루에 한 번
    if (e) float(e.icon, e.text, s.x + (s.sit ? 1.3 : 0), s.y - (s.sit ? 1.3 : 0), s.sit ? 28 : 64, "#8df0b4");  // 앉은 직원은 화면 위로 잘리지 않게 옆에
    const b = S.timeline[scene.told], a = S.timeline[scene.told - 1] || {made: 0, defects: 0};
    if (b.made > a.made) float("box", b.made - a.made, WORKERS[scene.told % 2].x, WORKERS[scene.told % 2].y, scene.told % 2 ? 62 : 48);
    if (b.defects > a.defects) float("bad", b.defects - a.defects, HOME.quality.x, HOME.quality.y, 62);
  }
}

function playScene(now) {
  const r = S.result, steps = S.timeline, t = Math.max(0, now - scene.t0), i = Math.floor(t / scene.stepMs);
  if (i < steps.length) {
    const b = steps[i], a = steps[i - 1] || {hour: S.start_hour, made: 0, defects: 0}, f = (t % scene.stepMs) / scene.stepMs;
    const made = Math.floor(a.made + (b.made - a.made) * f), bad = Math.floor(a.defects + (b.defects - a.defects) * f);
    const hour = a.hour + (b.hour - a.hour) * f;
    W.hour = hour;
    if (W.running.length && Math.floor(now / 90) % 8 === 4) sfx("press");
    if (W.repairing && Math.floor(now / 420) % 3 === 0) sfx("spark");
    scene.ready = Math.max(scene.ready, S.now.stock + made - bad);  // 납품 가능 수는 줄어들지 않게 보여 준다
    W.running = b.machines; W.repairing = b.repairing; W.beltOn = b.machines.length > 0; W.tired = b.night || worn(); W.say = b.say;
    W.broken = b.repairing || !b.machines.some(n => S.broken.includes(n)) ? S.broken : [];
    W.night = still ? Number(b.night) : Math.max(0, Math.min(1, W.night + (b.night ? 0.02 : -0.02)));
    W.pallet = palletBoxes(scene.ready); W.bin = binBoxes(bad);
    tell(i);
    if (W.beltOn && !still && now - scene.lastBox > 840 / b.machines.length) {  // 상자 그림 (개수는 위 숫자가 정확하다)
      scene.lastBox = now;
      const k = r.defects ? Math.max(2, Math.round(r.made / r.defects / 4)) : 0, no = b.machines[scene.count % b.machines.length];
      W.boxes.push({x: MACHINES[no].x + 0.8, bad: k > 0 && scene.count % k === k - 1});
      scene.count++;
    }
    const note = steps.slice(0, i + 1).map(s => s.note).filter(Boolean).pop() || "";
    hud(`${String(Math.floor(hour)).padStart(2, "0")}:${String(Math.floor(hour % 1 * 6) * 10).padStart(2, "0")}`, made, bad,
        `납품 가능 ${scene.ready}개 / 약속 ${r.promise}개`, note);
  } else {
    const p = (t - steps.length * scene.stepMs) / scene.shipMs, last = steps[steps.length - 1];
    W.running = []; W.beltOn = false; W.boxes = []; W.repairing = false; W.say = last.ship_say;
    W.broken = last.machines.some(n => S.broken.includes(n)) ? [] : S.broken;
    W.pallet = palletBoxes(p < 0.3 ? S.now.stock + r.made - r.defects : r.end.stock); W.bin = binBoxes(r.defects);
    W.truckLoad = p < 0.3 ? 0 : Math.min(12, Math.ceil(r.delivered / 42));
    W.truckX = TRUCK.x + Math.pow(Math.max(0, p - 0.45) / 0.55, 2) * 16;
    tell(steps.length);
    W.hour = last.hour;
    if (p >= 0.45 && !scene.left) { scene.left = true; sfx("truck"); }
    if (p >= 0.3 && !scene.sold) { scene.sold = true; if (r.delivered) float("box", r.delivered, 21.5, 4, 40); if (r.sales) float("coin", r.sales, HOME.sales.x, HOME.sales.y, 62); }
    hud(`${String(last.hour).padStart(2, "0")}:00`, r.made, r.defects, `납품 ${r.delivered}개 · 부족 ${r.short}개 (약속 ${r.promise}개)`,
        r.promise ? (r.short ? "트럭이 약속보다 적게 싣고 떠납니다." : "트럭이 약속한 수량을 싣고 떠납니다.") : "주문을 거절해 트럭이 빈 채로 돌아갑니다.");
    if (p >= 1) showEnd();
  }
}
$("skip").onclick = () => { if (mode === "scene") showEnd(); else if (mode === "panel") { hurry = true; if (typing) { clearInterval(typing.timer); typing = null; } $("dialog").hidden = true; speaking = null; openList(); } };
$("dSkip").onclick = () => tale ? endTale(true) : $("skip").click();

const cuts = () => (S.week && S.week.ending) || [];
const scores = () => (S.week && S.week.scores) || [];
const writing = () => S.result && (!S.record || (S.week && (!S.farewell || scores().some(x => !x.text) || cuts().some(x => !x.text))));  // 아직 쓰고 있는지 (마지막 날은 성적표와 총평까지)
// 일지는 장면이 흐르는 동안 서버에서 쓰고 있다. 다 됐는지 가끔 물어본다.
async function watchRecord() {
  if (watching) return;
  watching = true;
  for (let i = 0; i < 240 && writing(); i++) {
    await pause(1500);
    const j = await fetch("/api/state").then(r => r.json()).catch(() => null);
    if (j && j.result && j.day === S.day && writing()) {
      Object.assign(S, {record: j.record, next_day: j.next_day, farewell: j.farewell, week: j.week});
      if (mode === "end") { drawEnd(); drawWeek(); }  // 일지가 먼저 나오고 총평은 나중에 나온다
    }
  }
  watching = false;
  if (mode === "end") { drawEnd(); drawWeek(); }
}

// ───────── 정산 ─────────
// 하루가 끝난 공장 모습. 새로고침해서 바로 정산으로 올 때도 쓴다.
function endWorld() {
  const r = S.result, last = S.timeline[S.timeline.length - 1];
  Object.assign(W, {owned: S.owned.concat(r.invest || []), running: [], beltOn: false, boxes: [], repairing: false, night: Number(last.night), hour: last.hour, tired: r.fatigue_change > 0, say: null,
    broken: last.machines.some(n => S.broken.includes(n)) ? [] : S.broken,
    pallet: palletBoxes(r.end.stock), bin: binBoxes(r.defects), truckX: 99, truckLoad: 0, floats: []});
  furnish();
}
function showEnd() {
  scene = null;
  endWorld();
  setMode("end");
  drawEnd();
  $("ending").hidden = false;
  reveal("ending");
  if (writing()) watchRecord();  // 일지를 쓰는 중에 새로고침했어도 이어서 기다린다
  if (S.result.lost && showEnd.lost !== S.day + ":" + S.reviews.length && toTell("lost")) { showEnd.lost = S.day + ":" + S.reviews.length; playTale("lost").then(ok => ok && showEnd()); }
}
function drawEnd() {
  const r = S.result, a = S.agents;
  $("endTitle").textContent = `${S.day}일차 정산: ${r.trust_reason}`;
  approval($("endApproval"), lastPlan(), true);
  const rows = [["약속 / 납품", `${r.promise}개 / ${r.delivered}개`], ["생산 (그중 불량)", `${r.made}개 (${r.defects}개)`], ["부족", `${r.short}개`],
    ["매출", won(r.sales)], ["재료비", won(-r.material)], [`${r.mode_name} 비용`, won(-r.extra)], ["위약금", won(-r.penalty)], ...(r.wages ? [["직원 일당", won(-r.wages)]] : []), ...(r.upkeep ? [["고정비", won(-r.upkeep)]] : []), ...(r.invest ? [["투자: " + r.invest_name, won(-r.invest_cost)]] : []), ["오늘 손익", won(r.profit)],
    ["남은 재고", `${r.end.stock}개`]];
  $("ledger").replaceChildren(...rows.map(([x, y]) => { const t = el("tr", null, x === "오늘 손익" ? "sum" : ""); t.append(el("td", x), el("td", y)); return t; }));
  const lines = [[a.sales.name, `거래처 신뢰도 ${S.now.trust} → ${r.end.trust} (${sign(r.trust_change)})`],
    [a.production.name, `현장 피로 ${S.now.fatigue} → ${r.end.fatigue} (${sign(r.fatigue_change)})`],
    [a.quality.name, `불량 ${r.defects}개를 골라냈다`],
    ["지시안 검토", against().length ? `${against().join(", ")}의 반대를 무릅쓰고 확정` : "반대 없이 확정"]];
  const felt = [r.trust_change, -r.fatigue_change, 0].map(n => n > 0 ? "smile" : n < 0 ? "sad" : "");  // 신뢰가 오르고 피로가 풀리면 웃는다
  $("depts").replaceChildren(...lines.map(([who, text], i) => {
    const li = el("li"), look = ["sales", "production", "quality", "boss"][i], face = el("canvas");
    drawFace(face, look, felt[i] || "");
    li.append(face, el("b", who), el("span", text)); return li;
  }));
  drawFace($("logFace"), "recorder");
  $("log").textContent = S.record ? S.record.text : "기록 담당이 일지를 쓰는 중…";
  $("logTag").replaceChildren(...(S.record ? [tags(S.record)] : []));
  $("forecast").textContent = S.week ? "" : "내일 예고: " + r.forecast;  // 마지막 날에는 내일이 없다
  $("toWeek").hidden = !S.week;
  $("toWeek").textContent = scores().length ? "공장장 성적표 보기" : "닷새 평가 보기";
  $("next").hidden = !S.next_day;
  $("lost").hidden = !r.lost;
  if (r.lost) { $("lost").replaceChildren(el("b", r.lost.title), r.lost.text + " 오늘 아침부터 다시 하면 이어 갈 수 있습니다."); $("forecast").textContent = ""; }
  $("again").className = r.lost ? "go" : "";
  $("toHire").hidden = !applicants().length || !S.next_day;
  $("next").className = $("toHire").hidden ? "go" : "";
  $("again").textContent = `${S.day}일차 다시 하기`;
  $("first").hidden = S.day === 1 || !!S.week;  // 마지막 날에는 닷새 평가에 있다
}

// ───────── 닷새 평가 (마지막 날에만 서버가 week를 준다) ─────────
function drawWeek(press) {
  const w = S.week;
  if (!w) return;
  $("wDay").textContent = `${S.day}일차. ${S.title} 심사 결과`;
  if (press || !$("wStamp").firstChild) $("wStamp").replaceChildren(stamp(w.contract ? "계약" : "불발", press));
  $("wResult").textContent = (w.contract ? "계약을 맺었습니다" : "계약하지 못했습니다") + (w.debt ? w.paid ? ". 빚도 모두 갚았습니다" : w.saved ? ". 은행이 만기를 미뤄 주었습니다" : ". 빚을 갚지 못해 공장이 넘어갔습니다" : "");
  $("wChecks").replaceChildren(...w.checks.map(c => {
    const t = el("tr"), mark = el("td");
    mark.append(stamp(c.ok ? "합격" : "불합격"));
    t.append(el("th", c.name), el("td", c.text), mark);
    return t;
  }));
  $("wSum").replaceChildren(...[["닷새 동안 번 돈", won(w.earned)], ...(w.debt ? [["갚을 돈 / 금고", `${won(w.debt)} / ${won(S.result.end.cash)}`]] : []), ["거래처 신뢰도", w.trust], ["현장 피로", w.fatigue]]
    .map(([a, b]) => { const t = el("tr"); t.append(el("td", a), el("td", b)); return t; }));
  $("wTitle").textContent = w.title;
  drawFace($("wFace"), "boss", w.contract || w.saved || w.paid ? "smile" : "sad");
  drawFace($("wPen"), "recorder", w.contract || w.saved || w.paid ? "smile" : "");
  $("wRanks").hidden = S.guest && !S.ranks;  // 이전 서버에 붙은 화면에서는 방문자에게 감춘다
  $("wRanks").textContent = S.guest && !S.ranked ? "순위표에 올리기" : "순위표";
  $("wWhy").textContent = w.why || "";
  $("wText").textContent = S.farewell ? S.farewell.text : "기록 담당이 총평을 쓰는 중…";
  $("wTag").replaceChildren(...(S.farewell ? [tags(S.farewell)] : []));
}
const openWeek = () => { for (const id of ["ending", "grade"]) $(id).hidden = true; $("week").hidden = false; drawWeek(true); $("week").scrollTop = 0; reveal("week"); if (writing()) watchRecord(); };
$("toWeek").onclick = async () => { if (!busy && await playTale("pm" + S.day)) { showEnd(); toWeek(); } };
const toWeek = () => scores().length ? openGrade() : openWeek();
$("gGo").onclick = openWeek;
// 공장장 성적표: 부서장 셋과 거래처가 매긴 점수가 한 줄씩 나오고, 마지막에 합계가 찍힌다. 점수는 서버가 매긴 것이다
async function openGrade() {
  $("ending").hidden = true;
  const my = ++token, wait = ms => pause(still ? 0 : ms), rows = [];
  $("gRows").replaceChildren(); $("gTotal").replaceChildren(el("span", "합계"), el("b", "…"));
  $("grade").hidden = false; $("grade").scrollTop = 0;
  reveal("grade");
  if (writing()) watchRecord();
  for (const x of scores()) {
    const row = el("li", null, "score"), face = el("canvas"), body = el("div"), text = el("p", "점수를 적는 중…", "wait"), mark = el("div", null, "mark");
    drawFace(face, x.look); face.look = x.look;
    body.append(el("b", x.name), text); row.append(face, body, mark);
    $("gRows").append(row); rows.push([x.key, body, text, mark]);
  }
  for (const [key, body, text, mark] of rows) {
    let x = scores().find(q => q.key === key);
    for (let i = 0; i < 180 && x && !x.text; i++) { await pause(500); if (my !== token) return; x = scores().find(q => q.key === key); }
    await wait(500);
    if (my !== token || !x) return;
    text.textContent = x.text || "(말을 남기지 않았습니다.)"; text.className = "";
    if (x.text) body.firstChild.after(tags({unknown: [], ...x, unknown: x.unknown || []}));
    const bar = el("span", null, "pips"); for (let i = 1; i <= 10; i++) bar.append(el("i", null, i <= x.score ? "full" : ""));
    mark.append(el("b", x.score), bar); mark.classList.add("press");
    const face = body.previousSibling; drawFace(face, face.look, x.score >= 8 ? "smile" : x.score <= 3 ? "angry" : x.score <= 5 ? "sad" : "");  // 매긴 점수가 얼굴에 드러난다
    await wait(900);
    if (my !== token) return;
  }
  $("gTotal").replaceChildren(el("span", "합계"), el("b", S.week.total, "press"), el("span", "점 (40점 만점)"));
}
$("gBack").onclick = () => { token++; $("grade").hidden = true; $("ending").hidden = false; reveal("ending"); };
$("wBack").onclick = () => { $("week").hidden = true; $("ending").hidden = false; reveal("ending"); };
async function restart(path, body = {}, then) {
  if (busy) return;
  busy = true;
  const ok = await api(path, body);
  busy = false;
  if (ok && body.day === 1) told.clear();  // 처음부터 다시 하면 이야기도 처음부터
  if (ok && then) then();
  if (ok) { enter(); if (!S.result && !S.heard.length && !S.reviews.length) dayCard(); }
}
// ───────── 설정: 언제든 다시 시작하기 ─────────
let menuDay = null;  // 다시 시작할 날. null이면 오늘
function menuPage(sure) { $("mMain").hidden = sure; $("mSure").hidden = !sure; $(sure ? "mNo" : "mClose").focus(); }
$("menuBtn").onclick = () => {
  if (!S || $("menu").open) return;
  $("mTales").checked = told.on;
  $("mNow").textContent = `지금은 ${S.day}일차입니다. ` + (S.guest ? "하던 판은 저장되지 않습니다." : "확정한 날의 기록은 다시 시작해도 남습니다.");
  $("mToday").hidden = S.day === 1;
  $("mToday").textContent = `${S.day}일차 아침부터 다시 하기`;
  $("menu").showModal();
  menuPage(false);
};
const sure = day => { menuDay = day; $("mAsk").textContent = day ? "1일차 처음부터 다시 시작할까요? 지금까지 한 날들은 이어서 할 수 없습니다." : `${S.day}일차 아침으로 돌아갈까요? 오늘 들은 말과 정한 것이 지워집니다.`; menuPage(true); };
$("mTales").onchange = () => { told.on = $("mTales").checked; };
$("mFirst").onclick = () => sure(1);
$("mToday").onclick = () => sure(null);
$("mClose").onclick = () => $("menu").close();
$("mNo").onclick = () => menuPage(false);
$("mYes").onclick = async () => {
  $("menu").close();
  if (busy) return say("부장이나 지원자의 답을 기다리는 중입니다. 답이 나온 뒤에 다시 해 주세요.");
  await restart("new", menuDay ? {day: menuDay} : {}, () => { closeDialog(); scene = null; spot = null; hurry = false; });
};
$("again").onclick = () => restart("new");
$("first").onclick = $("wFirst").onclick = () => restart("new", {day: 1});
// 다음 날로. 어젯밤 뽑은 사람이 누구인지 기억해 두었다가 아침에 알린다 (새로고침해도 남게 창에 적어 둔다)
async function nextDay() {
  const hired = S.hired, day = S.day;
  await restart("next", {}, () => { if (S.day === day + 1) remember(hired); });
}
function remember(id) { fresh = id || null; try { sessionStorage.setItem("fresh", S.day + ":" + (id || "")); } catch { /* 저장이 막힌 창에서는 이번 화면에서만 기억한다 */ } }
function recall() { try { const [d, id] = (sessionStorage.getItem("fresh") || "").split(":"); return Number(d) === S.day && staffOf().some(s => s.id === id) ? id : null; } catch { return staffOf().some(s => s.id === fresh) ? fresh : null; } }
$("next").onclick = async () => { if (busy || !await playTale("pm" + S.day)) return; await nextDay(); if (mode === "story" && S.result) showEnd(); };  // 넘어가지 못했으면 생산일보로 돌아온다

// ───────── 석 달 뒤: 닷새의 결정에 따라 달라지는 마지막 장면 ─────────
// 어떤 장면이 나올지와 까닭은 서버(game.ending)가 정한다. 공장의 모습은 view에 맞춰 여기서 그린다
const VIEWS = {truck: {running: [1, 2, 3], beltOn: true, truckX: TRUCK.x, truckLoad: 12, pallet: 12}, empty: {running: [1], truckX: 99, pallet: 1}, day: {running: [1, 2, 3], beltOn: true, pallet: 8},
  night: {running: [1, 2], beltOn: true, night: 1, tired: true, pallet: 3}, bad: {running: [1, 2], beltOn: true, bin: 4, pallet: 5}};
async function openFinale() {
  if (!cuts().length) return;
  $("week").hidden = true;
  setMode("finale");
  if (writing()) watchRecord();
  for (let i = 0; i < cuts().length; i++) if (!await playCut(i)) return;
  // 마지막 한 장: 닷새의 결정을 세어 보여 준다
  const w = S.week;
  Object.assign(W, {running: [1, 2, 3], beltOn: true, truckX: TRUCK.x, truckLoad: 12, night: 0, tired: false, bin: 0, pallet: 8});
  spot = "gate"; spotTitle = w.title; drawStatus();
  $("dName").textContent = "나"; $("dMotto").textContent = w.title; drawFace($("face"), "boss");
  $("dTags").replaceChildren(); $("dText").className = "";
  $("dAsked").textContent = "그리고 나";
  $("dText").textContent = `${w.saved === false ? "간판은 바뀌었지만 도장은 내 주머니에 있다." : w.contract ? "계약서는 액자에 넣어 벽에 걸었다." : "벽에는 다음 심사 날짜가 붙어 있다."} 닷새 동안 내가 고른 것들이 이 공장에 남았다.`;
  fitSay($("dText").textContent);
  buttons("dEnd");
  $("dEnd").focus({preventScroll: true});
}
let spotTitle = "", spot = null;  // 마지막 장면에서 비추는 곳
async function playCut(i) {
  const my = ++token;
  let c = cuts()[i];
  Object.assign(W, {sky: "봄", hour: 11, night: 0, tired: false, broken: [], repairing: false, boxes: [], floats: [], say: null, beltOn: false, bin: 0, truckX: 99, truckLoad: 0, ...VIEWS[c.view]});
  spot = {client: "gate", deal: "gate", floor: "floor", parts: "check"}[c.id];
  spotTitle = c.title; drawStatus();
  $("dName").textContent = c.name; $("dMotto").textContent = c.title; drawFace($("face"), c.look);
  $("dStamp").hidden = true; $("dPast").hidden = true;
  $("dAsked").textContent = `석 달 뒤, ${c.place}. ${c.scene}`;
  $("dialog").hidden = false;
  thinking("…");
  buttons("dMore", "dEnd");
  reveal("dialog");
  $("dMore").focus({preventScroll: true});
  const next = new Promise(done => { $("dMore").onclick = () => typing ? finishTyping() : done(true); $("dEnd").onclick = () => { done(false); closeFinale(); }; });
  (async () => {
    for (let n = 0; n < 120 && !c.text; n++) { await pause(500); if (my !== token) return; c = cuts()[i]; }
    if (my !== token) return;
    if (c.text) $("dTags").replaceChildren(tags(c));
    typeOut(c.text || "(말을 남기지 않았습니다.)", () => { $("dAsked").textContent = `석 달 뒤, ${c.place}. ${c.scene}\n까닭: ${c.cause}.`; });
  })();
  return next;
}
function closeFinale() { closeDialog(); endWorld(); setMode("end"); openWeek(); }
$("wFinale").onclick = openFinale;

// ───────── 에이전트 기록: 누가 무엇을 받아 무엇을 말했고, 말 검사에서 무엇이 걸렸는지 ─────────
let traces = null, traceDay = null, traceBack = null;
async function openTrace(from) {
  const got = await fetch("/api/trace").then(r => r.ok ? r.json() : null).catch(() => null);
  if (!got) return say("에이전트 기록을 불러오지 못했습니다. 잠시 뒤에 다시 해 보세요.");
  traces = got.days; traceBack = from; traceDay = String(got.day);
  $(from).hidden = true;
  $("trace").hidden = false;
  drawTrace();
  reveal("trace");
}
const caught = e => e.tries.some(t => t.problem);
function drawTrace() {
  const days = Object.keys(traces), all = traces[traceDay] || [], shown = all.filter(e => !$("tOnly").checked || caught(e));
  $("tDays").replaceChildren(...days.map(d => { const b = el("button", d + "일차"); b.setAttribute("aria-pressed", String(d === traceDay)); b.onclick = () => { traceDay = d; drawTrace(); }; return b; }));
  const ai = all.filter(e => e.source === "ai").length;
  $("tSum").textContent = all.length ? `${traceDay}일차에 AI가 ${ai}번 말했고, 코드 검사에 ${all.filter(caught).length}번 걸렸습니다.` + (all.length > ai ? ` 대본은 ${all.length - ai}번 나왔습니다.` : "") : "이 날은 남은 기록이 없습니다.";
  const first = Math.max(0, shown.findIndex(caught));  // 검사에 걸린 것이 있으면 그것부터 보여 준다
  $("tList").replaceChildren(...shown.map((e, i) => {
    const b = el("button"), face = el("canvas"), body = el("span", e.who);
    drawFace(face, e.look);
    body.append(el("small", e.job));
    b.append(face, body, el("em", caught(e) ? "걸림" : e.stance || (e.source === "ai" ? "통과" : "대본"), caught(e) ? "caught" : ""));
    b.onclick = () => { for (const x of $("tList").children) x.setAttribute("aria-pressed", String(x === b)); showTrace(e); };
    b.setAttribute("aria-pressed", String(i === first));
    return b;
  }));
  $("tList").scrollTop = first ? $("tList").children[first].offsetTop - $("tList").offsetTop - 60 : 0;
  if (shown.length) showTrace(shown[first]); else $("tShow").replaceChildren(el("p", all.length ? "이 날은 검사에 걸린 말이 없습니다." : ""));
}
function showTrace(e) {
  const list = el("dl");
  for (const g of e.given) list.append(el("dt", g.label + (g.secret ? " (공장장에게 숨김)" : ""), g.secret ? "secret" : ""), el("dd", g.text, g.secret ? "secret" : ""));
  list.append(el("dt", "일부러 안 준 것", "blind"), el("dd", e.blind, "blind"));
  const tries = e.tries.map((t, i) => {
    const last = i === e.tries.length - 1, box = el("div", null, "try" + (t.problem ? " caught" : ""));
    box.append(el("b", t.problem ? `${i + 1}번째 답: ${t.problem}. ${e.source !== "ai" ? "대본으로 바꿈" : last ? "그대로 내보내고 화면에 표시" : "다시 시킴"}` : `${i + 1}번째 답: 통과`), t.text || "(답이 없음)");
    return box;
  });
  if (!e.tries.length) tries.push(el("div", "AI를 쓸 수 없어 미리 써 둔 말을 내보냈습니다.", "try caught"));
  $("tShow").replaceChildren(el("h3", "1. 받은 자료"), list, el("h3", `2. 한 말과 코드의 검사 (${e.seconds}초)`), ...tries,
    el("h3", "3. 내보낸 말" + (e.stance ? `: ${e.stance}` : e.pick ? `: ${e.pick === "없음" ? "추천 없음" : e.pick + " 추천"}` : "")), el("p", e.text));
  $("tShow").scrollTop = 0;
}
$("tOnly").onchange = drawTrace;
$("tClose").onclick = () => { $("trace").hidden = true; $(traceBack).hidden = false; reveal(traceBack); };
$("toTrace").onclick = () => openTrace("ending");
$("wTrace").onclick = () => openTrace("week");

// ───────── 순위표: 이 맥에서 끝낸 판과, 방문자가 별명을 적어 스스로 올린 판 ─────────
async function drawRanks() {
  const got = await fetch("/api/ranking").then(r => r.ok ? r.json() : null).catch(() => null);
  if (!got) { say("순위표를 불러오지 못했습니다. 잠시 뒤에 다시 해 보세요."); return false; }
  const mine = got.rows.find(x => x.mine), scored = got.rows.filter(x => x.rank).length;
  $("ranksNote").textContent = `닷새를 끝낸 판 ${got.rows.length}개.` + (mine && mine.rank ? ` ${S.guest ? "내 순위는" : "이번 판은"} ${scored}개 가운데 ${mine.rank}위입니다.` : "") + " 진짜 공장장이 견습보다 앞이고, 그 안에서 합계가 높은 순입니다.";
  $("enlist").hidden = !S.guest || !!S.ranked;
  $("ranksRows").replaceChildren(...got.rows.map(x => {
    const t = el("tr", null, x.mine ? "mine" : ""), who = el("td");
    who.append(el("b", (x.nick || "발표자") + (x.mine ? S.guest ? " (나)" : " (이번 판)" : "")), " " + x.title);
    who.append(el("small", x.when + (x.scores.length ? ` · ${x.scores.map(s => `${s.name.split(" ")[0]} ${s.score}`).join(", ")}` : " · 성적표가 없던 때의 판")));
    if (x.guest && !S.guest) {  // 부적절한 별명은 발표자가 지운다. 잘못 누르지 않게 두 번 눌러야 한다
      const no = el("button", "지우기");
      no.type = "button";
      no.onclick = async () => {
        if (!no.dataset.sure) { no.dataset.sure = "1"; no.textContent = `${x.nick}, 정말 지우기`; return; }
        no.disabled = true;
        await api("delist", {id: x.id});
        drawRanks();
      };
      who.append(no);
    }
    if (x.hard === false && x.rank) who.firstChild.after(el("small", " 견습 "));
    t.append(el("td", x.rank ? x.rank + "위" : "없음", "num" + (x.rank ? " big" : "")), el("td", x.rank ? x.total + "점" : "없음", "num"), who, el("td", x.contract ? "계약" : "불발"), el("td", won(x.earned), "num"));
    return t;
  }));
  return true;
}
async function openRanks() {
  if (!await drawRanks() || $("week").hidden) return;
  $("week").hidden = true;
  $("ranks").hidden = false;
  $("ranksBox").scrollTop = 0;
  reveal("ranks");
}
$("enlist").onsubmit = async e => {
  e.preventDefault();
  if (busy) return;
  const nick = $("nick").value.trim();
  if (!nick) return say("별명을 적어 주세요.");
  busy = true;
  const ok = await api("enlist", {nick});
  busy = false;
  if (!ok || !await drawRanks()) return;
  const me = $("ranksRows").querySelector(".mine");
  if (me) me.scrollIntoView({block: "nearest"});
};
$("wRanks").onclick = openRanks;
$("ranksClose").onclick = () => { $("ranks").hidden = true; $("week").hidden = false; reveal("week"); };

// ───────── 저녁 면접과 채용 ─────────
function openEvening() {
  evening = true;
  $("ending").hidden = true;
  furnish();
  Object.assign(W, {night: 1, hour: 20, truckX: 99});
  Object.assign(me, mover(3, 15, "left"));
  setMode("walk");
  if (!S.hired) openList();
}
function openList() {  // 지원자 명단: 서류 한 장에 모아 본다
  setMode("list");
  $("listLeft").textContent = S.hired ? "오늘은 한 명을 뽑았습니다." : `하루에 한 명까지 뽑을 수 있습니다. 질문은 오늘 ${S.interview_left ?? 0}번 남았습니다.`;
  $("listCards").replaceChildren(...applicants().map(c => {
    const card = el("article", null, "card"), face = el("canvas"), body = el("div"), go = el("button", S.hired === c.id ? "채용함" : c.pitch ? "다시 이야기하기" : "만나 보기", "go");
    drawFace(face, c.look);
    body.append(el("b", c.name), el("small", c.job), el("p", c.claim), el("p", `일당 ${won(c.wage)}`, "wage"));
    const last = (c.questions || []).slice(-1)[0];  // 문답 전체는 다시 이야기할 때 대화창에서 본다
    if (last) { const p = el("p", `“${last.text}”`, "said"); p.title = `${last.by === "hr" ? "인사담당" : "공장장"}: ${last.question}`; body.append(p); }
    if (S.hired === c.id || (S.advice && S.advice.pick === c.name)) card.append(stamp(S.hired === c.id ? "채용" : "추천"));
    go.disabled = !!S.hired;
    go.onclick = () => { closeList(); open(c.id); };
    const pickMe = el("button", "채용하기");
    pickMe.disabled = !!S.hired || busy;
    pickMe.onclick = async () => { if (busy || S.hired) return; busy = true; await api("hire", {id: c.id}); busy = false; if (mode === "list") openList(); };
    const acts = el("div", null, "cardActs");
    acts.append(go, pickMe);
    card.append(face, body, acts);
    return card;
  }));
  const said = S.advice;  // 인사담당의 추천
  $("listAdvice").hidden = !said;
  if (said) {
    const face = el("canvas"), body = el("div");
    drawFace(face, "hr", "smile");
    body.append(el("b", "인사담당의 추천 "), said.text, tags({unknown: [], ...said}));
    $("listAdvice").replaceChildren(face, body);
  }
  $("askHr").hidden = !("advice" in S) || !!said || !!S.hired;
  $("askHr").disabled = busy;
  $("askHr").textContent = busy ? "인사담당이 면접하는 중…" : "인사담당에게 맡기기";
  const staff = staffOf();
  $("listStaff").textContent = staff.length ? "지금 함께 일하는 직원: " + staff.map(s => `${s.name}(${s.job})`).join(", ") + "." : "아직 새로 뽑은 직원은 없습니다. 자리는 네 개입니다.";
  const next = S.hired && applicant(S.hired);
  if (next) $("listStaff").textContent += ` ${next.name} 님은 내일 아침부터 출근합니다.`;
  $("list").hidden = false;
  reveal("list");
}
function closeList() { $("list").hidden = true; setMode("walk"); }
async function openMeet(key) {
  setMode("talk");
  talkKey = key; shown = null;
  const my = ++token;
  showSpeaker(key);
  $("dStamp").hidden = true;
  $("dAsked").textContent = "";
  $("dQ").placeholder = personOf(key).hint;
  past(key);
  thinking("…");
  buttons("dBye", ...(nextKey() ? ["dNext"] : []));
  reveal("dialog");
  if (!applicant(key).pitch && !await api("meet", {id: key})) return my === token && closeTalk();
  if (my !== token) return;
  const line = applicant(key).pitch;
  if (!line) return closeTalk();
  $("dTags").replaceChildren(tags(line));
  typeOut(line.text, choices);
}
$("dHire").onclick = async () => {
  const c = applicant(talkKey), my = token;
  if (busy || !c || S.hired) return;
  busy = true;
  const ok = await api("hire", {id: c.id});
  busy = false;
  if (!ok || my !== token) return ok || choices();
  $("dStamp").replaceChildren(stamp("채용", true));
  $("dStamp").hidden = false;
  $("dText").textContent = `${c.name} 님이 내일부터 함께 일합니다.`;
  fitSay($("dText").textContent);
  buttons("dBye");
  drawStatus();
};
function openStaff(key) {  // 일하는 직원: 맡은 일과 나중에 드러난 약점
  const s = personOf(key);
  setMode("talk");
  talkKey = key; shown = null; token++;
  showSpeaker(key);
  $("dStamp").hidden = true; $("dPast").hidden = true; $("dTags").replaceChildren();
  $("dAsked").textContent = `일당 ${won(s.wage)}`;
  $("dText").className = "";
  $("dText").textContent = s.claim + (s.catch ? "\n알고 보니: " + s.catch : "");
  fitSay($("dText").textContent);
  buttons("dBye");
  $("dBye").focus({preventScroll: true});
  reveal("dialog");
}
$("toHire").onclick = async () => { if (!busy && await playTale("pm" + S.day, {meet: true})) openEvening(); };
$("toList").onclick = openList;
$("listClose").onclick = closeList;
// 인사담당에게 맡기기: 서버를 한 번 부를 때마다 지원자 한 명을 면접하고, 마지막에 추천한다.
// 묻고 답하는 동안 다음 면접을 미리 불러 두고, 오간 말을 면접 책상 위에 말풍선으로 보여 준다.
$("askHr").onclick = async () => {
  if (busy) return;
  busy = true; hurry = false;
  closeList(); setMode("panel");
  reveal("stage");
  buttons("dSkip");
  reveal("dialog");
  const my = ++token, seen = new Set(applicants().flatMap(c => (c.questions || []).filter(q => q.by === "hr").map(q => c.id + q.question)));
  // 한 사람의 말을 대화창에 띄운다. 글자를 다 찍고 읽을 시간을 준 뒤 넘어간다
  const speak = async (who, text, source, heardLine) => {
    if (hurry) return;
    showSpeaker(who); $("dPast").hidden = true; $("dStamp").hidden = true;
    $("dAsked").textContent = heardLine || "";
    if (!text) return thinking(who === "hr" ? "지원자에게 물을 말을 고르는 중…" : "생각하는 중…");
    $("dTags").replaceChildren(...(source ? [tags({unknown: [], source})] : []));
    let done = false;
    typeOut(text, () => { done = true; });
    let left = 1300 + text.length * 45; const go = goOn = () => { left = 0; };  // 누르면 기다리지 않고 다음 말로
    while (left > 0 && !hurry) { await pause(100); if (done) left -= 100; }
    if (goOn === go) goOn = null;
  };
  let call = api("advise", {});
  for (let i = 0; i <= applicants().length; i++) {
    await speak("hr", "");
    if (!await call || my !== token || !evening) break;
    const talks = applicants().flatMap(c => (c.questions || []).filter(q => q.by === "hr" && !seen.has(c.id + q.question)).map(q => [c, q])), advice = S.advice;
    call = advice ? null : api("advise", {});
    for (const [c, q] of talks) {
      seen.add(c.id + q.question);
      await speak("hr", q.question, q.asked_source, `${c.name} 지원자에게`);
      await speak(c.id, q.text, q.source, `인사담당: ${q.question}`);
    }
    if (hurry && mode === "list") openList();
    if (advice) { await speak("hr", advice.text, advice.source, "공장장에게 추천"); break; }
  }
  busy = false; if (my === token) { $("dialog").hidden = true; speaking = null; if (typing) { clearInterval(typing.timer); typing = null; } }
  if (my === token && evening && (mode === "panel" || mode === "list")) openList();
};
// ───────── 직원 명부 ─────────
function openRoster() {
  if (mode === "talk") closeTalk();
  if (mode !== "walk") return;
  setMode("roster");
  const rows = staffOf().map(s => {
    const t = el("tr"), pic = el("td"), face = el("canvas"), weak = el("td", s.catch || "아직 드러난 것 없음", s.catch ? "weak" : "none");
    drawFace(face, s.look); pic.append(face);
    t.append(pic, el("th", s.name), el("td", s.job), el("td", s.claim), el("td", won(s.wage), "num"), weak);
    if (S.fired && S.fired.id === s.id) weak.append(el("p", "오늘 떠났습니다", "none"));
    else if (evening && S.tonight && !S.fired) { const b = el("button", "내보내기"); b.onclick = () => askLeave(s); weak.append(b); }
    ["", "", "직무", "하는 일", "일당", "약점"].forEach((n, i) => { if (n) t.children[i].dataset.name = n; });
    return t;
  });
  const head = text => { const t = el("tr", "", "group"), h = el("th", text); h.colSpan = 6; t.append(h); return t; };
  const old = ([look, name, job, does]) => {
    const t = el("tr", null, "old"), pic = el("td"), face = el("canvas"), d = el("td", does);
    drawFace(face, look); pic.append(face); d.colSpan = 3;
    t.append(pic, el("th", name), el("td", job), d);
    t.children[2].dataset.name = "직무"; d.dataset.name = "하는 일";
    return t;
  };
  const chiefs = Object.keys(S.agents).map(k => [k, S.agents[k].name + (CAST[k] ? " " + CAST[k].name : ""), S.agents[k].name.replace("부장", ""), S.agents[k].motto]);
  $("rosterRows").replaceChildren(...(rows.length ? [head(`내가 뽑은 직원 ${rows.length}명`), ...rows] : []), head("공장장과 부장"), ...[...LEADERS, ...chiefs].map(old), head("원래 있던 직원"), ...[...OFFICERS, ...CREW].map(old));
  const next = S.hired && applicant(S.hired);
  $("rosterNote").textContent = (rows.length ? "약점은 함께 일해 봐야 드러납니다." : "아직 새로 뽑은 직원은 없습니다. 하루 일을 마친 저녁에 지원자를 만나 뽑을 수 있습니다.") + (next ? ` ${next.name} 님(${next.job})은 내일 아침부터 출근합니다.` : "");
  $("leave").hidden = !S.fired;
  if (S.fired) sayBye();
  $("roster").hidden = false;
  $("rosterClose").focus({preventScroll: true});
  reveal("roster");
}
// 내보내기는 한 번 더 묻는다. 되돌릴 수 없다
function askLeave(s) {
  const yes = el("button", "내보내기 확정", "go"), no = el("button", "취소"), row = el("div", null, "row");
  const note = el("p", `${s.name} 님을 내보낼까요? 하루치 일당 ${won(s.wage)}을 더 주고, 남은 직원들의 피로가 ${S.leave_fatigue} 오릅니다. 내일부터 이 직원의 효과와 약점이 모두 사라지며, 되돌릴 수 없습니다.`);
  no.onclick = () => { $("leave").hidden = true; $("rosterClose").focus({preventScroll: true}); };
  yes.onclick = async () => {
    if (busy) return;
    busy = true; yes.disabled = no.disabled = $("rosterClose").disabled = true; note.textContent = `${s.name} 님에게 말을 전하고 있습니다…`;
    const ok = await api("dismiss", {id: s.id});
    busy = false; $("rosterClose").disabled = false;
    if (!ok) { $("leave").hidden = true; return; }
    setMode("walk"); openRoster();
  };
  row.append(yes, no);
  $("leave").replaceChildren(note, row);
  $("leave").hidden = false;
  no.focus({preventScroll: true});
}
function sayBye() {
  const f = S.fired, face = el("canvas"), body = el("div"), who = el("b", `${f.name} 님의 마지막 인사`);
  drawFace(face, f.look);
  who.append(el("span", f.source === "ai" ? "AI" : "대본", "tag" + (f.source === "ai" ? "" : " script")));
  body.append(who, el("p", f.text));
  const row = el("div", null, "bye"); row.append(face, body);
  $("leave").replaceChildren(row);
}
function closeRoster() { if (busy) return; $("roster").hidden = true; setMode("walk"); }
$("goRoster").onclick = openRoster;
$("rosterClose").onclick = closeRoster;
$("goNext").onclick = $("listNext").onclick = nextDay;
$("goBoard").onclick = () => { if (mode === "walk" || mode === "talk") open(null); };

// ───────── 시작과 새로고침 ─────────
// 서버 상태를 보고 알맞은 화면으로 들어간다. 새로고침해도 하던 곳에서 이어진다.
const skyToday = () => S.event && /비가/.test(S.event.text + S.event.name) ? "비" : SKIES[S.day] || "맑음";  // 사건 이야기에 비가 나오면 그림도 비로 맞춘다
const ORDINAL = ["", "첫째", "둘째", "셋째", "넷째", "다섯째"];
// 큰 도트 글씨: 작게 쓴 글자를 점으로 바꿔 두께를 준다
function bigText(canvas, text, size, face = "#fffdf2", side = "#c96a1e") {
  const c = canvas.getContext("2d", {willReadFrequently: true}), font = `900 ${size}px "Apple SD Gothic Neo","Malgun Gothic",sans-serif`;
  c.font = font; const w = Math.ceil(c.measureText(text).width) + 10, h = Math.ceil(size * 1.3) + 8;
  canvas.width = w; canvas.height = h;
  c.font = font; c.textBaseline = "top"; c.fillStyle = "#000"; c.fillText(text, 4, 4);
  const a = c.getImageData(0, 0, w, h).data, on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && a[(y * w + x) * 4 + 3] > 110;
  c.clearRect(0, 0, w, h);
  const all = (dx, dy, color) => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y)) dot(c, x + dx, y + dy, 1, 1, color); };
  for (let k = 0; k < 6; k++) for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) all(dx, dy + k, LINE);  // 진한 테두리
  for (let k = 4; k > 0; k--) all(0, k, side);
  all(0, 0, face);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y) && !on(x, y - 1)) dot(c, x, y, 1, 1, "#ffffff");
}
// 첫 화면: 돌아가는 공장 위에 제목을 띄운다. 뒤에서는 하루가 천천히 흘러간다
function openTitle() {
  for (const id of ["intro", "decide", "ending", "grade", "week", "dialog", "list", "roster", "trace", "ranks"]) $(id).hidden = true;
  document.body.classList.add("onTitle");
  bigText($("logo"), "닷새", 46, "#ffe27a", "#d9702a");
  const begun = S.day > 1 || S.heard.length || S.reviews.length || S.result;
  $("tGo").textContent = begun ? `${S.day}일차 이어서 하기` : "공장 문 열기";
  $("levels").hidden = !!begun || S.hard === undefined; $("tGo").hidden = !$("levels").hidden;  // 새 판이면 난이도부터 고른다. 이전 서버에는 난이도가 없다
  if (S.limits) $("lvHardText").textContent = `날마다 고정비 ${won(S.limits.upkeep)}이 나갑니다. 돈이 떨어지거나, 거래처를 잃거나, 직원들이 쓰러지면 그날로 끝입니다. 닷새 안에 빚 2,000만 원을 갚거나 큰 계약을 따내세요.`;
  $("tPips").replaceChildren(...[1, 2, 3, 4, 5].map(d => el("i", null, d < S.day || (d === S.day && S.result) ? "done" : d === S.day ? "now" : "")));
  $("tPips").setAttribute("aria-label", `닷새 가운데 ${S.day}일차`);
  $("title").hidden = false;
  fit();
  Object.assign(W, {sky: skyToday(), running: [1, 2, 3], broken: [], repairing: false, beltOn: true, owned: S.owned, pallet: 7, bin: 0, truckX: TRUCK.x, truckLoad: 6, floats: [], say: null, tired: false});
  furnish(); gather(false, true);
  setMode("title");
  openTitle.t0 = performance.now(); openTitle.box = 0;
  ($("levels").hidden ? $("tGo") : $("lvHard")).focus({preventScroll: true});
}
const chooseLevel = async hard => { if (busy) return; if (S.hard !== hard) { busy = true; const ok = await api("new", {day: 1, hard}); busy = false; if (!ok) return; } $("tGo").onclick(); };
$("lvHard").onclick = () => chooseLevel(true);
$("lvEasy").onclick = () => chooseLevel(false);
function playTitle(now) {
  const p = still ? 0.3 : ((now - openTitle.t0) / 52000 + 0.08) % 1;  // 52초에 하루
  W.hour = 6 + p * 17;
  W.night = Math.max(0, Math.min(1, (W.hour - 18.6) / 1.2)) * Math.max(0, Math.min(1, (23 - W.hour) / 0.8));
  if (!still && now - openTitle.box > 620) { openTitle.box = now; W.boxes.push({x: MACHINES[1 + Math.floor(now / 620) % 3].x + 0.8, bad: false}); }
}
$("tGo").onclick = () => {
  $("title").hidden = true; document.body.classList.remove("onTitle"); fit();
  W.boxes = []; mode = "load";
  const fresh = !S.heard.length && !S.reviews.length && !S.result;
  if (fresh && S.day === 1) told.clear();
  enter();
  if (fresh) dayCard();
};
// 새 날이 열릴 때 잠깐 나오는 장
function dayCard() {
  if (still) return;
  bigText($("cardText"), `${ORDINAL[S.day] || S.day + "일"} 날`, 34);
  $("cardSub").textContent = S.title;
  const card = $("dayCard");
  card.hidden = true; void card.offsetWidth; card.hidden = false;
  sfx("day");
  if (S.event) { const bad = S.event.kind === "시련"; setTimeout(() => sfx(bad ? "alarm" : "bell"), 2100); }
  clearTimeout(dayCard.timer); dayCard.timer = setTimeout(() => { card.hidden = true; }, 2400);
}
$("dayCard").onclick = () => { $("dayCard").hidden = true; };
function drawSound() { $("soundBtn").textContent = sound.on ? "소리 켜짐" : "소리 꺼짐"; $("soundBtn").setAttribute("aria-pressed", String(sound.on)); $("mVolume").value = Math.round(sound.level * 100); }
$("soundBtn").onclick = () => { sound.set(sound.on ? 0 : 0.7); drawSound(); };
$("mVolume").oninput = () => { sound.set(Number($("mVolume").value) / 100); drawSound(); };
addEventListener("click", e => { const b = e.target.closest && e.target.closest("button"); if (b) sfx(b.classList.contains("go") || b.id === "goBoard" ? "paper" : "click"); }, true);
drawSound();
function enter() {
  for (const id of ["intro", "decide", "ending", "grade", "week", "dialog", "list", "roster", "trace", "ranks"]) $(id).hidden = true;
  endTale(false);
  token++;
  speaking = null; evening = false; seated.of = null; fresh = recall(); cam.set = false; W.chat = null; W.hot = undefined;
  Object.assign(me, mover(START.x, START.y, "up"));
  Object.assign(W, {sky: skyToday(), hour: 8.5, night: 0, running: Object.keys(MACHINES).map(Number).filter(n => !S.broken.includes(n)), broken: S.broken, repairing: false,
    beltOn: false, boxes: [], pallet: palletBoxes(S.now.stock), bin: 0, truckX: TRUCK.x, truckLoad: 0, tired: worn(), say: null, owned: S.owned, floats: []});
  furnish();
  gather(false, true);
  setupBoard();
  if (S.result) return showEnd();
  if (S.reviews.length) {  // 지시안을 보여 준 뒤였다면 상황판 앞에서 이어 간다
    Object.assign(me, mover(BOARD[0].x, BOARD[0].y, "up"));
    gather(true, true);
    return openDecide();
  }
  if (S.heard.length) return setMode("walk");
  $("iTitle").textContent = `${S.day}일차. ${S.title}`;
  $("iStory").textContent = S.story;
  $("iAsk").textContent = S.questions_left;
  $("iDebt").hidden = !S.debt;
  if (S.debt) $("iDebt").textContent = (S.day === 5 ? "오늘 저녁이 " : `${5 - S.day}일 뒤 저녁이 `) + `은행 빚 ${won(S.debt)}의 만기입니다. 갚거나 큰 계약을 따내면 공장을 지킵니다.` + (S.hard ? ` 신뢰도가 ${S.limits.trust} 아래로 떨어지거나 피로가 ${S.limits.fatigue}이 되면 그날로 공장이 멈춥니다.` : "");
  const newbie = staffOf().find(s => s.id === fresh);  // 어제 뽑은 직원의 첫 출근
  $("iNew").hidden = !newbie;
  if (newbie) {
    const face = el("canvas"), body = el("div");
    drawFace(face, newbie.look);
    body.append(el("b", `${newbie.name} 님이 첫 출근을 했습니다`), el("p", `${newbie.job}. ${newbie.claim}. 일당 ${won(newbie.wage)}`));
    if (newbie.catch) body.append(el("p", "알고 보니: " + newbie.catch, "weak"));
    $("iNew").replaceChildren(face, body);
  }
  $("iEvent").hidden = !S.event;
  if (S.event) {  // 돌발 사건: 이야기와 까닭은 에이전트가, 효과는 코드가 정했다
    const e = S.event, h = el("h3", "돌발 사건: " + e.name);
    h.append(el("span", e.source === "ai" ? "AI" : "대본", "tag" + (e.source === "ai" ? "" : " script")));
    $("iEvent").className = e.kind === "시련" ? "" : "good";
    $("iEvent").replaceChildren(h, el("p", e.text), el("p", "왜 생겼나: " + e.why, "why"), el("p", e.effect_text + ".", "does"));
  }
  $("intro").classList.toggle("busy", !!newbie && !!S.event);  // 알릴 것이 둘이면 좁혀서 단추까지 한눈에 보이게
  $("iHelp").hidden = S.day > 1;  // 하는 법은 첫날만 알려 준다
  $("iGuest").hidden = !S.guest;
  $("iRanks").hidden = !S.ranks;
  const show = () => { $("intro").hidden = false; setMode("intro"); $("iGo").focus({preventScroll: true}); };
  if (toTell("am" + S.day)) playTale("am" + S.day, {wait: 2100}).then(ok => ok && show()); else show();
}
$("iGo").onclick = () => { $("intro").hidden = true; setMode("walk"); };

// ───────── 입력 ─────────
addEventListener("keydown", e => {
  if ($("menu").open) return;  // 설정이 열려 있으면 뒤의 게임은 움직이지 않는다
  const inText = e.target.tagName === "INPUT" && e.target.type === "text";
  const press = e.code === "Space" || e.code === "Enter";
  if (press && e.repeat && e.target.tagName === "BUTTON") return e.preventDefault();  // 키를 누르고 있어도 단추가 연달아 눌리지 않게
  if (tale) {  // 이야기: 스페이스와 엔터는 다음, Esc는 건너뛰기
    if (e.code === "Escape") endTale(true);
    else if (press && !e.repeat && !$("dialog").hidden && e.target.id !== "dSkip") { tale.step(); e.preventDefault(); }
    return;
  }
  if (mode === "talk" || mode === "review") {
    if (e.code === "Escape") (mode === "talk" ? closeTalk : openBoardAgain)();
    else if (mode === "talk" && !inText && /^Digit[1-4]$/.test(e.code) && !e.repeat) open(byNumber(Number(e.code[5])));
    else if ((typing || goOn) && !inText && press) { pressOn(); e.preventDefault(); }
    return;
  }
  if (mode === "decide" && e.code === "Escape") return $("decideBack").click();
  if (mode === "list" && e.code === "Escape") return closeList();
  if (mode === "roster" && e.code === "Escape") return closeRoster();
  if (!$("trace").hidden && e.code === "Escape") return $("tClose").click();
  if (!$("ranks").hidden && e.code === "Escape") return $("ranksClose").click();
  if (mode !== "walk" || e.metaKey || e.ctrlKey || e.altKey) return;
  if (KEYS[e.code]) {
    if (!keys.includes(e.code)) keys.push(e.code);
    tapped = e.code;
    e.preventDefault();
  } else if (/^Digit[1-4]$/.test(e.code)) {
    if (!e.repeat) open(byNumber(Number(e.code[5])));
  } else if (press || e.code === "KeyE") {
    if (!e.repeat) interact();
    e.preventDefault();
  }
});
addEventListener("keyup", e => { const i = keys.indexOf(e.code); if (i >= 0) keys.splice(i, 1); });
addEventListener("blur", () => { keys.length = 0; });
$("cv").addEventListener("click", e => {
  if (performance.now() - (cam.dragged || -999) < 80) return;  // 방금 끌었다
  const box = $("cv").getBoundingClientRect();
  clickAt((e.clientX - box.left) / box.width * cam.w + cam.x, (e.clientY - box.top) / box.height * cam.h + cam.y);
});
$("cv").addEventListener("mousemove", e => {
  if (grab && grab.moved) return;
  // 누를 수 있는 것 위에서는 손가락 모양과 주황 테두리
  const box = $("cv").getBoundingClientRect();
  W.hot = mode === "walk" || mode === "talk" ? pick((e.clientX - box.left) / box.width * cam.w + cam.x, (e.clientY - box.top) / box.height * cam.h + cam.y) : undefined;
  $("cv").style.cursor = W.hot !== undefined ? "pointer" : "";
});
$("cv").addEventListener("mouseleave", () => { W.hot = undefined; });
$("actBtn").onclick = interact;

// ───────── 창 크기에 맞추기 ─────────
// 도트가 뭉개지지 않게 화면 점의 정수배로만 키운다. 방이 다 들어가는 가장 큰 배수를 쓰고, 너무 작아지면 키운 채로 공장장을 따라다닌다.
function fit() {
  document.documentElement.style.setProperty("--q", phone.matches ? 1 : Math.max(1, Math.min(1.4, innerWidth / 1440)).toFixed(3));  // 넓은 창에서는 막대와 이름표 글자도 키운다
  const w = $("stage").clientWidth, h = $("stage").clientHeight, d = devicePixelRatio || 1;
  // 사람 키(41점)가 창 높이의 12%쯤 되는 정수배. 방이 다 안 들어가면 aim()이 볼 곳을 비춘다
  // 그림이 두 배로 촘촘하니 배율은 짝수로 맞춘다. 그래야 도트 하나하나가 화면 점에 딱 맞아 흐려지지 않는다
  const even = v => 2 * Math.max(1, Math.round(v / 2)), cover = 2 * Math.ceil(Math.max(d * w / WORLD.w, d * h / WORLD.h) / 2);
  const k = Math.max(cover, even(phone.matches ? d * Math.min(w / 215, h / 190) : d * innerHeight * 0.125 / 41)) + (document.body.classList.contains("telling") && !phone.matches ? 2 : 0);  // 이야기 장면은 한 단계 가까이
  const cv = $("cv");
  cam.w = Math.min(WORLD.w, Math.ceil(w * d / k)); cam.h = Math.min(WORLD.h, Math.ceil(h * d / k));  // 큰 점으로 센 화면 크기. 그림은 FINE배로 촘촘하다
  PAINT.out = FINE;  // 배경과 사람, 물건을 모두 같은 굵기의 도트로 찍는다
  cv.width = cam.w * PAINT.out; cv.height = cam.h * PAINT.out;
  cam.k = k / d;
  cv.style.width = cam.w * cam.k + "px"; cv.style.height = cam.h * cam.k + "px";
  cam.set = false;
  cam.whole = cam.w >= ROOM.w && cam.h >= ROOM.h - 40;  // 방이 한눈에 다 보이는지
  showViews();
  const box = $("wrap"), p = phone.matches ? 1 : Math.max(1, Math.min(box.clientWidth / 992, box.clientHeight / 600)), root = document.documentElement.style;
  root.setProperty("--p", p.toFixed(3)); root.setProperty("--pw", box.clientWidth / p + "px"); root.setProperty("--ph", box.clientHeight / p + "px");
  if (mode === "decide") pack();
}
addEventListener("resize", fit);
PAINT.then && PAINT.then.push(fit);  // 그림을 다 받으면 만화풍으로 바뀐다
fit();
drawIcon($("coin"), "coin");
document.documentElement.style.setProperty("--ask", `url(${icon("ask").img.toDataURL()})`);
const SPOTS = {main: [530, 236], office: [416, 272], shop: [588, 262], gate: [isoX(20, 5), isoY(20, 5) + 90], check: [isoX(13, 7), isoY(13, 7) + 90], floor: [588, 320]};  // 비추는 곳의 가운데(점): 부장 셋이 다 보이는 자리, 사무실, 작업장
function lookAt() {  // 지금 볼 곳. 말하는 사람이 먼저고, 끌어서 본 자리, 단추로 고른 곳, 걷는 공장장 순서다
  if (mode === "finale" && spot) return phone.matches ? [SPOTS[spot][0] - (spot === "gate" ? 20 : 0), SPOTS[spot][1] - 100] : SPOTS[spot];
  if (mode === "review") return [isoX(6, 1), isoY(6, 1) + 40];  // 상황판 앞에 모인 세 사람
  if (mode === "story" && !speaking) return [isoX(me.fx, me.fy), isoY(me.fx, me.fy)];
  const p = W.say && placeOf(W.say.who) || speaking && placeOf(speaking);
  if (p) return [isoX(p.x, p.y), isoY(p.x, p.y) + ($("dialog").hidden || phone.matches ? 0 : mode === "story" ? 26 : 34)];  // 대화창에 가리지 않게 조금 올려 본다
  if (cam.hold) return cam.hold;
  if (cam.view) return SPOTS[cam.view];
  if (cam.follow) return [isoX(me.fx, me.fy), isoY(me.fx, me.fy)];
  if (mode === "scene") return phone.matches ? [SPOTS.shop[0], SPOTS.shop[1] - 26] : SPOTS.shop;  // 좁은 화면에서는 기계 위 숫자가 단추에 가리지 않게 내려 놓는다
  if (evening) return SPOTS.office;
  if (phone.matches && mode === "walk" && W.marks[0]) return [isoX(W.marks[0].x, W.marks[0].y), isoY(W.marks[0].x, W.marks[0].y)];  // 좁은 화면에서는 다음에 누를 것을 비춘다
  return SPOTS.main;
}
function aim() {
  const cv = $("cv"), [wx, wy] = lookAt();
  const place = (size, a, b, want, limit) => { const free = mode === "finale", lo = free ? 0 : a - 10, hi = free ? limit : b + 6 - size, at = lo >= hi ? (a + b - size) / 2 : Math.max(lo, Math.min(hi, want - size / 2)); return Math.max(0, Math.min(limit - size, at)); };
  const x = place(cam.w, ROOM.x, ROOM.x + ROOM.w, wx, WORLD.w), y = place(cam.h, ROOM.y, ROOM.y + ROOM.h, wy, WORLD.h);
  if (still || !cam.set || cam.hold) { cam.fx = x; cam.fy = y; cam.set = true; } else { cam.fx += (x - cam.fx) * 0.12; cam.fy += (y - cam.fy) * 0.12; }
  cam.x = Math.round(cam.fx); cam.y = Math.round(cam.fy);
}
function showViews() { $("views").hidden = cam.whole || !["walk", "talk", "scene", "panel"].includes(mode); }
function setView(view) {
  cam.view = view; cam.hold = null; cam.follow = false;
  for (const b of $("views").children) b.setAttribute("aria-pressed", String(b.dataset.view === view));
}
for (const b of $("views").children) b.onclick = () => setView(cam.view === b.dataset.view ? null : b.dataset.view);
// 끌어서 보기. 조금이라도 끌었으면 누른 것으로 치지 않는다
let grab = null;
$("cv").addEventListener("pointerdown", e => { if (e.button === 0) grab = {x: e.clientX, y: e.clientY, cx: cam.x + cam.w / 2, cy: cam.y + cam.h / 2, moved: false}; });
addEventListener("pointermove", e => {
  if (!grab || speaking || W.say) return;
  const dx = e.clientX - grab.x, dy = e.clientY - grab.y;
  if (!grab.moved && Math.hypot(dx, dy) < 6) return;
  grab.moved = true; W.hot = undefined;
  setView(null);
  cam.hold = [grab.cx - dx / cam.k, grab.cy - dy / cam.k];
  $("cv").style.cursor = "grabbing";
});
for (const ev of ["pointerup", "pointercancel"]) addEventListener(ev, () => {
  if (!grab) return;
  if (grab.moved) { cam.dragged = performance.now(); $("cv").style.cursor = ""; if (cam.hold) cam.hold = [cam.x + cam.w / 2, cam.y + cam.h / 2]; }
  grab = null;
});

// ───────── 배경 직원 ─────────
function moveWalkers(dt) {
  if (still) return;
  for (const p of walkers) {
    if (p.to) { if (advance(p, dt * 0.55) && !p.path.length) { if ("box" in p) p.box = p.next === 0; p.next = (p.next + 1) % p.stops.length; p.rest = 1.6 + p.next * 0.7; } continue; }
    if (p.path.length) { const n = p.path[0]; if (free(n.x, n.y) && !(me.x === n.x && me.y === n.y)) { p.to = p.path.shift(); p.dir = dirTo(p, p.to); } continue; }
    p.rest -= dt;
    if (p.rest < 0) { p.rest = 1; p.path = findPath(p, [p.stops[p.next]]) || []; }
  }
}
function chatter(now, crowd) {  // 몇 초에 한 번, 한 사람이 혼잣말을 한다
  if (W.chat && now > W.chat.until) W.chat = null;
  chatter.next = chatter.next || now + 4000;
  if (now < chatter.next || !crowd.length) return;
  const words = CHATS[worn() || W.tired ? "tired" : "fine"].filter(t => t !== chatter.last), p = crowd[Math.floor(Math.random() * crowd.length)];
  chatter.last = words[Math.floor(Math.random() * words.length)];
  W.chat = {x: p.x, y: p.y, up: p.sit ? 47 : 44, text: chatter.last, until: now + 2600};
  chatter.next = now + 6500 + Math.random() * 5000;
}

// ───────── 한 장면 그리기 ─────────
let before = performance.now();
function frame(now) {
  requestAnimationFrame(frame);  // 먼저 예약해 두면 한 장면에서 오류가 나도 화면이 멈추지 않는다
  const dt = Math.min(0.05, (now - before) / 1000);
  before = now;
  if (S) {
    if (mode === "walk") walk(dt);
    if (mode === "scene") playScene(now);
    if (mode === "title") playTitle(now);
    moveNpcs(dt);
    W.time = now;
    for (const b of W.boxes) b.x += 2.6 * dt;
    W.boxes = W.boxes.filter(b => b.x < BELT.x2 + 0.9);
    for (const f of W.floats) f.age = Math.max(0, now - f.born) / 1000;
    W.floats = W.floats.filter(f => f.age < 1.4);
    const tick = (n, i) => still ? 0 : Math.floor(now / n + i * 0.7) % 2, closed = evening || mode === "end" || crewGone();
    const agreed = mode === "scene" ? lastSays(lastPlan()).filter(o => o.stance === "찬성").map(o => o.key) : [];  // 찬성한 지시대로 일하는 부장은 의욕이 오른다
    W.people = [{x: me.fx, y: me.fy, look: "boss", dir: me.dir, step: stepOf(me)}];
    if (!evening && !(tale && tale.alone)) for (const k in NPCS) {
      const n = NPCS[k], home = n.x === HOME[k].x && n.y === HOME[k].y && !n.to && !n.path.length, facing = n.dir === HOME[k].dir;
      W.people.push({x: n.fx, y: n.fy, key: k, look: k, dir: n.dir, sit: home && HOME[k].sit && facing, pose: home && facing ? HOME[k].pose : null, step: home && facing && (HOME[k].sit || HOME[k].pose) ? tick(340, 1) : stepOf(n), keen: agreed.includes(k)});
    }
    const stretching = i => !still && Math.floor(now / 1700 + i * 5.3) % 17 === 0;
    const dozing = W.tired && !still && Math.floor(now / 6000) % 3 === 1;  // 지친 날에는 가끔 존다
    if (closed) W.chat = null;
    W.people.push({...HR, look: "hr", sit: true, step: speaking === "hr" ? tick(260, 0) : tick(700, 0)});
    if (!closed) {
      WORKERS.forEach((p, i) => W.people.push({...p, look: "worker", pose: "work", tired: W.tired, step: W.running.length ? tick(W.tired ? 520 : 260, i) : 0}));
      W.people.push({...RECORDER, look: "recorder", sit: true, step: tick(300, 0)});
      seated().forEach((s, i) => W.people.push({x: s.x, y: s.y, key: s.id, look: s.look, dir: s.dir, sit: s.sit, pose: s.sit && stretching(i) ? "stretch" : "work", step: tick(280, i), tired: W.tired || (s.catch && !still && Math.floor(now / 1500 + i * 2) % 5 === 0)}));  // 약점이 있는 직원은 가끔 땀을 흘린다
      const late = W.night > 0.5, crowd = EXTRAS.filter(p => !late || p.look === "packer");  // 밤이 되면 사무실 직원은 퇴근한다
      crowd.forEach((p, i) => W.people.push({...p, pose: p.sit && stretching(i + 4) ? "stretch" : p.dir === "down" && p.look === "office1" && dozing ? "doze" : "work", step: tick(p.look.startsWith("guide") ? 900 : 300, i), tired: W.tired}));
      for (const p of walkers) if (!late || !p.office) W.people.push({x: p.fx, y: p.fy, look: p.look, dir: p.dir, step: stepOf(p), box: p.box, tired: W.tired});
      moveWalkers(dt); chatter(now, crowd);
    }
    for (const a of actors) W.people.push({x: a.fx, y: a.fy, key: a.key, look: a.look, dir: a.dir, step: stepOf(a)});
    if (evening) applicants().slice(0, STOOLS.length).forEach((c, i) => W.people.push({...STOOLS[i], key: c.id, look: c.look, dir: "down", sit: "stool", step: speaking === c.id ? tick(260, i) : 0, keen: S.hired === c.id}));
    W.seats = SEATS.map(s => ({...s, taken: !closed && seated().some(p => p.x === s.x && p.y === s.y)}));
    if (closed) W.seats.push({...RECORDER, sit: true});
    if (closed || W.night > 0.5) for (const p of EXTRAS) if (p.sit) W.seats.push(p);
    if (evening || !(NPCS.sales.x === HOME.sales.x && NPCS.sales.y === HOME.sales.y)) W.seats.push({...HOME.sales, sit: true});
    W.marks = evening || !(mode === "walk" || mode === "intro") ? [] : Object.keys(NPCS).filter(k => !heard(k)).map(k => ({key: k, x: NPCS[k].fx, y: NPCS[k].fy}));
    if (mode === "walk" && !evening && allHeard() && !S.reviews.length) W.marks.push({x: BOARD[0].x, y: BOARD[0].y});
    aim();
    drawWorld(ctx, W, cam);
    drawLabels();
  }
}

function start() { api("state").then(ok => ok ? openTitle() : setTimeout(start, 10000)); }  // 자리가 찼으면 날 때까지 다시 묻는다
start();
requestAnimationFrame(frame);

// AI가 아직 준비되지 않았으면 5초마다 물어, 단추를 누르지 않아도 위쪽 표시를 바꾼다. 하던 화면은 건드리지 않는다
setInterval(async () => {
  if (!S || S.ai_ready || document.hidden) return;
  const now = await fetch("/api/state").then(r => r.ok ? r.json() : null).catch(() => null);
  if (now && !S.ai_ready) { S.ai_ready = now.ai_ready; S.ai_warming = now.ai_warming; drawStatus(); }
}, 5000);
