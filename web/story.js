"use strict";
// 「닷새」의 이야기. 아침과 저녁에 나오는 짧은 장면이고, 내가 내린 결정에 따라 말이 갈린다.
// 여기 있는 말은 모두 미리 써 둔 대본이다. AI가 지은 말에는 화면에 AI 표시가 붙고, 이 장면에는 붙지 않는다.
// 돈과 수량, 판단에는 영향을 주지 않는다. 서버가 준 상태(S)를 읽기만 한다.
//
// 한 줄 = [누가, 말, 표정, {to: [x, y], alone}]. 누가가 ""이면 아무도 말하지 않는 설명이다. to는 말하기 전에 걸어갈 자리, alone은 이때부터 부장들이 없다는 뜻이다.
// 장면을 잇는 물건: 사장님의 도장(손잡이의 닳은 자국 셋), 마덕구의 "셋째"(3호기), 권미선의 서랍 속 브래킷, 조태식의 첫 주문서.

const CAST = {
  sales: {name: "조태식", role: "영업부장"}, production: {name: "마덕구", role: "생산부장"}, quality: {name: "권미선", role: "품질부장"},
  owner: {name: "박만석", role: "사장님"}, hr: {name: "인사담당", role: "저녁 면접"},
};
const FACE = {"찬성": "smile", "조건부": "", "반대": "angry"};  // 결재할 때의 얼굴
const EMOTE = {smile: "♪", angry: "!!", sad: "…", shock: "!"};

const lateNight = s => !!s.timeline && s.timeline.at(-1).night;           // 오늘 밤까지 일했는지
const dayOf = (s, n) => (s.days || []).find(d => d.day === n) || {};      // 지난날의 기록. 없으면 빈 것
const fixed3 = s => !s.broken.length || s.result?.invest === "machine" || s.result?.mode === "repair";

const TALES = {
  am1: {when: "첫째 날 아침 7시 40분", where: "공장 사무실", far: true, lines: () => [
    ["", "사장님이 수술을 받으러 가신 날 아침, 공장 열쇠와 낡은 도장 하나가 내 앞으로 왔다."],
    ["", "봉투 안의 쪽지는 두 줄이었다.\n「닷새만 맡아 주게. 도장은 세 사람 말을 다 듣고 찍고.」"],
    ["sales", "새로 오신 공장장님이시죠? 영업부장 조태식입니다! 인사는 조금 있다가 하고, 전화 한 통만… 아, 끊겼네.", "smile"],
    ["production", "마덕구요. 생산 맡고 있습니다. 새벽에 셋째가 섰습니다.", "sad", {to: [5, 1]}],
    ["sales", "3호기가? 하필 오늘? 새벽모터스가 급하다고 난리인데!", "shock"],
    ["production", "된다고 한 건 아니지?", "angry"],
    ["sales", "…아직은 안 했어. 공장장님 오시면 여쭤본다고 했지.", "sad"],
    ["quality", "품질부장 권미선입니다. 놀라지 마세요. 두 분은 아침마다 저러세요. 저게 인사예요.", "smile"],
    ["quality", "그 도장, 손잡이에 닳은 자국이 세 개 있죠? 사장님은 찍기 전에 꼭 세 사람한테 물어보셨거든요."],
    ["production", "셋째는 제가 보고 있겠습니다. 정하시면 부르십시오.", "", {to: [16, 5]}],
  ]},
  pm1: {when: "첫째 날 저녁", where: "불 꺼지는 사무실", lines: (s, meet) => [
    ...(lateNight(s) ? [
      ["", "밤 아홉 시가 넘어 기계가 멎었다. 마 부장이 사무실로 냄비를 들고 왔다."],
      ["production", "라면 먹고들 가. 공장장님도 앉으십시오. 사람 수대로 끓였습니다."],
    ] : [
      ["production", "제시간에 불을 끄는 게 얼마 만인지 모르겠습니다. 다들 집에 가라니까 서로 눈치만 봅니다.", "smile"],
    ]),
    s.result.short ? ["sales", "새벽모터스에 전화했습니다. 못 채웠다고요. 한참 말이 없더니 알았다고만 하네요.", "sad"]
      : !s.result.promise ? ["sales", "트럭을 빈 채로 보냈습니다. 기사님이 짐칸을 두 번 보시더라고요.", "sad"]
      : s.result.promise < s.order.qty ? ["sales", "덜 보낸 만큼은 미리 말해 뒀습니다. 미리 말하면 욕을 덜 먹습니다. 안 먹는 건 아니고요.", "smile"]
      : ["sales", "약속한 거 다 나갔습니다! 담당자가 전화를 두 번 했어요. 한 번은 고맙다고, 한 번은 잘못 눌러서.", "smile"],
    fixed3(s) ? ["production", "셋째가 다시 돕니다. 사장님하고 둘이 들여놓은 놈입니다. 열아홉 해 됐습니다.", "smile"]
      : ["production", "셋째는 오늘도 서 있습니다. 사장님하고 둘이 들여놓은 놈인데. 열아홉 해 됐습니다.", "sad"],
    ["quality", "저는 오늘 골라낸 것만 세다 갑니다. 아, 이건 아니에요. 이 갈라진 브래킷은 제 서랍에 있던 거예요."],
    ["quality", "왜 갖고 있느냐고요? 며칠 뒤에 말씀드릴게요. 오늘은 다들 피곤하니까요.", "sad"],
    meet && ["hr", "지원자 두 분이 기다리세요. 사장님도 면접은 늘 저녁에 보셨어요. 배고플 때 본모습이 나온다고요.", "smile"],
  ]},
  am2: {when: "둘째 날 아침, 비", where: "공장 사무실", lines: s => [
    ["", "우산꽂이에 젖은 우산 세 개가 먼저 와 있었다. 부장 셋이 오늘은 제일 일찍 왔다."],
    s.now.fatigue >= 35 ? ["production", "다들 오긴 왔는데 눈을 뜬 사람이 몇 안 됩니다. 저도 셈에서 빼 주십시오.", "sad"]
      : dayOf(s, 1).night ? ["production", "다들 제시간에 왔습니다. 어제 늦게 갔는데도요.", "smile"]
      : ["production", "다들 제시간에 왔습니다. 어제 일찍 보낸 덕입니다.", "smile"],
    ["sales", "사장님이 병원에서 전화하셨습니다! 공장은 어떠냐고는 안 물으시고, 마 부장 밥은 먹었느냐고 물으시던데요.", "smile"],
    ["production", "…먹었다고 해."],
    ["quality", "안 드셨잖아요. 제가 봤어요."],
    ["production", "그러니까 먹었다고 하라고.", "angry"],
    ["sales", "공장장님, 어제 번 돈으로 뭘 좀 들여놓을 수 있습니다. 셋이 갖고 싶은 게 다 다릅니다. 각오하십시오.", "smile"],
  ]},
  pm2: {when: "둘째 날 저녁, 비", where: "젖은 앞마당이 보이는 창가", lines: s => [
    s.result.invest === "lounge" ? ["production", "새 소파에 제일 먼저 누가 앉았는지 아십니까? 조 부장입니다. 신발도 안 벗고.", "smile"]
      : s.result.invest === "scanner" ? ["quality", "새 검사 장비가 제 눈보다 좋네요. 인정하기 싫지만요.", "smile"]
      : s.result.invest === "machine" ? ["production", "셋째 속을 다 갈았습니다. 소리가 젊어졌습니다. 저만 늙었습니다.", "smile"]
      : ["quality", "아무것도 안 사신 것도 결정이에요. 아무도 뭐라고 안 할 거예요. 저 두 분은 빼고요.", "smile"],
    s.result.short ? ["sales", "오늘 못 보낸 상자 앞에서 한참 서 있었습니다. 사과 전화는 할수록 느는 게 아니더라고요.", "sad"]
      : ["sales", "비 오는데도 트럭이 제때 나갔습니다. 기사님이 경적을 짧게 두 번 울려 주셨어요. 잘했다는 뜻입니다.", "smile"],
    ["sales", "이거 보여 드렸던가요? 새벽모터스 첫 주문서입니다. 브래킷 열두 개. 제가 여기 와서 처음 딴 겁니다."],
    ["production", "그 열두 개를 사장님이 새벽에 직접 싣고 가셨지."],
    ["sales", "늦을까 봐요. 약속한 게 겨우 열두 개였는데.", "sad"],
    lateNight(s) && ["production", `${dayOf(s, 1).night ? "오늘도" : "오늘은"} 늦었습니다. 저 친구들 우산 없으면 제 것 주고 가겠습니다.`, "sad"],
  ]},
  am3: {when: "셋째 날 아침, 바람", where: "공장 사무실", far: true, lines: s => [
    ["", "전화벨이 세 번 울리기 전에 조 부장이 받았다. 이번에는 넉살이 없었다."],
    ["sales", "고속도로에서 우리 철판 실은 트럭이 섰답니다. 기사님은 괜찮으시대요. 그것부터 물어봤습니다.", "shock"],
    ["production", "사람 괜찮으면 됐다. 창고에 철판 얼마 없는데.", "sad", {to: [5, 1]}],
    ["sales", "아는 데서 대체 철판을 바로 주겠다고는 하는데…"],
    ["quality", "공장장님.", "angry"],
    ["quality", "제 서랍에 있던 브래킷, 기억하시죠? 오늘은 왜 갖고 있는지 물어보셔도 돼요.", "sad"],
    ["production", dayOf(s, 2).night ? (dayOf(s, 1).night ? "그리고 이틀 내리 늦었습니다. 그것도 생각해 주십시오." : "그리고 어제 다들 늦게 갔습니다. 그것도 생각해 주십시오.") : "저는 저 친구 말부터 들어 보시라고 하겠습니다."],
  ]},
  pm3: {when: "셋째 날 저녁", where: "공장장 책상", lines: s => [
    s.result.mode === "substitute" ? ["quality", "오늘 나간 상자마다 날짜를 적어 뒀어요. 돌아오면 바로 알아보려고요.", "sad"]
      : ["quality", "오늘은 서랍을 한 번도 안 열었어요. 작년 뒤로 처음이에요.", "smile"],
    s.result.mode === "substitute" && ["production", "아무 일 없을 수도 있어. …없어야지.", "sad"],
    s.result.mode?.startsWith("express") && ["sales", "급송 기사님이 사장님 성함을 아시던데요. 옛날에 여기서 일하셨답니다.", "smile"],
    s.result.mode?.startsWith("express") && ["production", "…그 녀석, 아직도 운전하나. 밥은 먹고 다닌대?", "smile"],
    s.result.mode === "stock" && ["production", "있는 만큼만 만들고 끝냈습니다. 욕심 안 부리는 날도 있어야 합니다.", "smile"],
    ["", "다들 나간 뒤에 책상 위 전화가 울렸다. 병원이었다.", "", {alone: true}],
    ["owner", "날세. 셋이 아직도 싸우나?"],
    ["", "아침마다 싸운다고 했더니 전화기 너머에서 웃다가 기침을 하셨다."],
    ["owner", "그럼 됐네. 조용해지면 그때 전화하게. 그건 큰일 난 거니까.", "smile"],
  ]},
  am4: {when: "넷째 날 아침, 눈", where: "공장 사무실", far: true, lines: s => [
    ["", "눈 위에 바퀴 자국이 하나 나 있었다. 나간 자국이 아니라 들어온 자국이었다."],
    ["quality", "새벽모터스에서 상자가 돌아왔어요. 제가 먼저 열어 봤습니다. 변명은 안 할게요. 지금 세고 있어요.", "sad"],
    dayOf(s, 3).mode === "대체 철판" ? ["quality", "제가 적어 둔 날짜가 있더라고요. 안 적을걸 그랬어요.", "sad"]
      : ["sales", "담당자가 화를 안 내더라고요. 그게 더 무섭습니다.", "sad"],
    ["production", "권 부장 탓 아닙니다. 만든 건 접니다.", "angry", {to: [5, 1]}],
    ["quality", "내보낸 건 저예요."],
    ["sales", "가져다준 건 접니다. …셋이 이러고 서 있으면 상자가 줄어듭니까?"],
    ["production", "그럼 같이 고칩시다. 장갑 어디 있어.", "smile"],
    ["sales", "공장장님, 내일은 큰별중공업이 심사를 옵니다. 넥타이를 세 개 가져왔습니다. 이따 골라 주십시오.", "smile"],
  ]},
  pm4: {when: "넷째 날 저녁, 눈", where: "심사 전날의 사무실", lines: s => [
    s.result.mode === "inspect" ? ["quality", "하나하나 다 봤어요. 눈은 침침한데 기분은 좋네요.", "smile"]
      : ["quality", "다 보지는 못했어요. 오늘 나간 것들이 거기 잘 있어 줬으면 좋겠어요.", "sad"],
    s.result.end.fatigue > 30 ? ["production", "내일 심사라고 다들 안 가고 비질을 합니다. 말려도 듣지를 않습니다. 저러다 내일 졸 텐데.", "sad"]
      : ["production", "다들 보냈습니다. 내일은 세수만 하고 오라고 했습니다.", "smile"],
    ["sales", "내일 떨어지면 어떻게 되느냐고 안 물어보십니까?", "sad"],
    ["production", "떨어지면 떨어지는 거지. 새벽모터스는 어디 가나."],
    ["quality", "사장님이 그러셨어요. 지는 건 괜찮은데 모르고 지는 건 안 된다고. 내일도 저희 셋한테 다 물어보세요.", "smile"],
  ]},
  am5: {when: "다섯째 날 아침, 갠 하늘", where: "공장 사무실", lines: () => [
    ["", "눈이 그쳤다. 앞마당은 누가 벌써 쓸어 놓았다."],
    ["production", "저는 아닙니다."],
    ["sales", "저도 아닙니다. 저는 넥타이 매느라."],
    ["quality", "…저예요. 손님들이 미끄러지면 안 되잖아요.", "smile"],
    ["sales", "심사단 차 들어옵니다! 공장장님, 제 넥타이 똑바릅니까?", "shock"],
    ["production", "삐뚤어졌다. 이리 와 봐.", "smile", {to: [5, 3]}],
    ["quality", "저희가 심사 기준을 하나씩 주워들었어요. 그런데 셋이 들은 게 다 달라요. 세 사람한테 다 가 보셔야 해요."],
    ["production", "오늘이 닷새째입니다. 하던 대로 하십시오."],
  ]},
  pm5: {when: "다섯째 날 저녁", where: "공장 사무실", cast: ["owner"], lines: s => [
    s.week.contract ? ["sales", "됐습니다! 공장장님, 됐어요! 심사단이 계약서에 이름을 쓰고 펜까지 두고 갔습니다!", "smile"]
      : ["sales", "이번에는 안 됐습니다. 그래도 달력에 다음 심사 날짜를 적어 놓고 가더라고요.", "sad"],
    s.week.contract ? ["production", "펜은 돌려줘야지.", "smile"] : ["production", "그럼 다음에 또 하면 됩니다. 셋째도 처음엔 세 번 만에 돌았습니다."],
    ["", "문이 열리고 목도리를 두른 사장님이 들어오셨다. 부장 셋이 동시에 일어났다."],
    ["production", "병원에서 나와도 된답니까?", "shock"],
    ["owner", "안 된다더군. 조용해서 왔네. 셋이 안 싸우는 줄 알고.", "smile"],
    ["", "사장님은 닷새 치 작업지시서를 한 장씩 넘겨 보셨다. 오래 걸렸다."],
    [...(s.days || []).map(d => d.against), ...s.reviews.slice(-1).map(p => (p.meeting?.length === 3 ? p.meeting : p.opinions).filter(o => o.stance === "반대").length)].some(n => n > 0)
      ? ["owner", "반대 도장이 있는데도 찍은 날이 있구먼. 묻고 나서 찍었으면 됐네. 안 묻고 찍는 게 문제지."]
      : ["owner", "마지막 도장 옆에 반대가 하나도 없네? 내가 있을 땐 드문 일인데.", "shock"],
    ["owner", "도장은 가져가게. 손잡이에 자국이 하나 늘었어. 그건 내 것이 아닐세."],
    ["quality", "넷이네요. 이제.", "smile"],
    ["owner", "석 달쯤 지나서 밥이나 먹으러 오게. 마 부장이 끓이는 걸로.", "smile"],
  ]},
};
const SPOT = {sales: [3, 1], production: [5, 1], quality: [8, 2], owner: [8, 0], me: [6, 4]};  // 상황판 앞 넓은 자리. 가구가 있으면 가까운 빈 칸

let tale = null;     // 지금 보여 주는 장면. {end} 를 부르면 끝난다
let actors = [];     // 이야기에만 나오는 사람 (사장님)
const told = {
  key: "5days-told",
  all() { try { return JSON.parse(sessionStorage.getItem(this.key)) || []; } catch { return this.mem || []; } },
  add(id) { this.mem = [...new Set([...this.all(), id])]; try { sessionStorage.setItem(this.key, JSON.stringify(this.mem)); } catch { /* 이번 화면에서만 기억한다 */ } },
  clear() { this.mem = []; try { sessionStorage.removeItem(this.key); } catch { /* 기억한 것이 없다 */ } },
  get on() { try { return localStorage.getItem("5days-story") !== "off"; } catch { return this.want !== false; } },
  set on(v) { this.want = v; try { localStorage.setItem("5days-story", v ? "on" : "off"); } catch { /* 이번 화면에서만 */ } },
};
const toTell = id => told.on && TALES[id] && !told.all().includes(id);

function openSpot([x, y], taken) {  // 가장 가까운 빈 칸
  for (let r = 0; r < 8; r++) for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
    if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
    const id = (x + i) + "," + (y + j);
    if (inRoom(x + i, y + j) && !blocked.has(id) && !taken.has(id)) { taken.add(id); return [x + i, y + j]; }
  }
  return [x, y];
}
// 저녁 장면에서 직원들이 이미 퇴근했는지. 첫날은 같이 라면을 먹고, 지친 넷째 날은 남아서 비질을 한다
const crewGone = () => !!tale && (!!tale.alone || (/^pm[2-5]/.test(tale.id) && !(tale.id === "pm4" && S.result.end.fatigue > 30)));
function endTale(done) { if (tale) tale.end(!!done); }

// 장면 하나를 끝까지 보여 준다. 끝까지 봤거나 건너뛰었으면 true, 도중에 다시 시작하면 false
function playTale(id, {meet = false, wait = 0} = {}) {
  if (!toTell(id)) return Promise.resolve(true);
  endTale(false);
  told.add(id);
  const t = TALES[id], lines = t.lines(S, meet).filter(Boolean), pm = id.startsWith("pm"), taken = new Set(), my = ++token;
  setMode("story");
  for (const p of ["ending", "intro", "dialog", "list"]) $(p).hidden = true;
  document.body.classList.add("telling");
  fit();
  $("storyWhen").textContent = t.when; $("storyWhere").textContent = t.where; $("storyTop").hidden = false;
  if (pm) Object.assign(W, {night: 1, hour: 20.5, truckX: 99});
  W.chat = null; W.floats = []; W.lamp = pm;
  const at = t.far ? {...SPOT, production: [16, 5]} : SPOT;  // far: 생산부장이 기계 옆에서 걸어온다
  Object.assign(me, mover(...openSpot(at.me, taken), "up"));
  for (const k in NPCS) { const p = openSpot(at[k], taken); Object.assign(NPCS[k], mover(...p, "down"), {face: "down"}); }
  actors = [];
  const faceAll = who => {  // 모두 말하는 사람 쪽을 본다
    const s = NPCS[who] || actors.find(a => a.key === who);
    if (!s) return;
    for (const k in NPCS) if (k !== who && !NPCS[k].to && !NPCS[k].path.length) NPCS[k].dir = NPCS[k].face = dirTo(NPCS[k], s);
    me.dir = dirTo(me, s);
    if (!s.to && !(s.path || []).length) s.dir = s.face = dirTo(s, me);
  };
  return new Promise(done => {
    let i = -1, timer = 0;
    const end = ok => {
      if (!tale) return;
      tale = null; clearTimeout(timer);
      closeDialog();
      $("dialog").classList.remove("told"); document.body.classList.remove("telling"); $("storyTop").hidden = true; fit();
      $("dMore").textContent = "다음 장면"; $("dMore").onclick = null;
      actors = []; W.lamp = false;
      if (ok) { gather(false, true); if (!pm) Object.assign(me, mover(START.x, START.y, "up")); }
      done(ok);
    };
    const step = () => {
      if (typing) return finishTyping();
      if (++i >= lines.length) return end(true);
      const [who, text, mood = "", o = {}] = lines[i], c = CAST[who];
      if (who === "owner" && t.cast && !actors.length) actors = [{key: "owner", look: "owner", ...mover(...openSpot(at.owner, taken), "down"), name: "사장님"}];
      if (o.to && NPCS[who]) { const g = openSpot(o.to, taken); NPCS[who].path = (!still && findPath(NPCS[who], [{x: g[0], y: g[1]}], true)) || []; if (!NPCS[who].path.length) Object.assign(NPCS[who], mover(...g, "down"), {face: "down"}); }
      tale.mood = mood; if (o.alone) tale.alone = true;
      $("dialog").classList.toggle("told", !who);
      speaking = who || null;
      if (who) { $("dName").textContent = c.name; $("dMotto").textContent = c.role; drawFace($("face"), who, mood); faceAll(who); }
      $("dTags").replaceChildren(); $("dStamp").hidden = true; $("dPast").hidden = true; $("dAsked").textContent = "";
      buttons("dMore", "dSkip");
      $("dMore").textContent = i < lines.length - 1 ? "다음" : "계속";
      $("dMore").onclick = step;
      $("dialog").hidden = false;
      if (i === 0) reveal("stage");
      $("dMore").focus({preventScroll: true});
      if (mood === "shock") thudSoft();
      typeOut(text, () => {});
    };
    tale = {id, end, step, mood: "", my};
    drawStatus();
    timer = setTimeout(step, still ? 0 : wait);
  });
}
const thudSoft = () => sfx("click");
