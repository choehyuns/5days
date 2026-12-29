"use strict";
// 「닷새」의 이야기. 아침과 저녁에 나오는 짧은 장면이고, 내가 내린 결정에 따라 말이 갈린다.
// 여기 있는 말은 모두 미리 써 둔 대본이다. AI가 지은 말에는 화면에 AI 표시가 붙고, 이 장면에는 붙지 않는다.
// 돈과 수량, 판단에는 영향을 주지 않는다. 서버가 준 상태(S)를 읽기만 한다.
//
// 한 줄 = [누가, 말, 표정, {to: [x, y], alone, cg}]. 누가가 ""이면 아무도 말하지 않는 설명이다. to는 말하기 전에 걸어갈 자리, alone은 이때부터 부장들이 없다는 뜻,
// cg는 화면 가득 보여 줄 그림(null이면 걷는다). {ask, key, opts: [[단추, 값, 이어지는 줄들]]}은 내가 고르는 말이다. 고른 값은 뒤의 장면과 마지막 저녁에 다시 나온다.
// 줄거리: 사장님은 작년에 갈라진 브래킷 하나 때문에 사천 개를 모두 거둬들이며 빚을 졌고, 닷새째 저녁이 그 만기다. 불량 철판을 판 한빛금속의 차도진은 이 공장이 키운 제자다.
// 장면을 잇는 물건: 사장님의 도장(손잡이의 닳은 자국 셋), 은행 편지, 마덕구의 "셋째"(3호기), 권미선의 서랍 속 브래킷, 조태식의 첫 주문서, 이솔의 달걀 두 개, 차도진의 검은 우산.

const CAST = {
  sales: {name: "조태식", role: "영업부장"}, production: {name: "마덕구", role: "생산부장"}, quality: {name: "권미선", role: "품질부장"},
  owner: {name: "박만석", role: "사장님"}, hr: {name: "인사담당", role: "저녁 면접"},
  rival: {name: "차도진", role: "한빛금속 본부장"}, rookie: {name: "이솔", role: "막내 직원, 석 달째"},
};
const FACE = {"찬성": "smile", "조건부": "", "반대": "angry"};  // 결재할 때의 얼굴
const EMOTE = {smile: "♪", angry: "!!", sad: "…", shock: "!"};

const lateNight = s => !!s.timeline && s.timeline.at(-1).night;           // 오늘 밤까지 일했는지
const dayOf = (s, n) => (s.days || []).find(d => d.day === n) || {};      // 지난날의 기록. 없으면 빈 것
const fixed3 = s => !s.broken.length || s.result?.invest === "machine" || s.result?.mode === "repair";

const man = n => Math.ceil((n ?? 12000000) / 10000).toLocaleString("ko-KR") + "만";     // 12,000,000 → 1,200만
const picks = {  // 이야기에서 고른 말. 새로고침해도 남고, 처음부터 다시 하면 지운다
  key: "5days-picks",
  all() { try { return JSON.parse(sessionStorage.getItem(this.key)) || {}; } catch { return this.mem || {}; } },
  set(k, v) { this.mem = {...this.all(), [k]: v}; try { sessionStorage.setItem(this.key, JSON.stringify(this.mem)); } catch { /* 이번 화면에서만 기억한다 */ } },
  clear() { this.mem = {}; try { sessionStorage.removeItem(this.key); } catch { /* 기억한 것이 없다 */ } },
};
const chose = k => picks.all()[k];
const VISITORS = {owner: "사장님", rival: "차도진", rookie: "이솔"};  // 이야기에만 나오는 사람. 처음 말할 때 들어온다
// 큰 그림. 받지 못하면(다시 켜지 않은 이전 서버) 그림 없이 공장을 보여 준다
const CG = {el: null, show(name) {
  const box = $("cg"); this.now = name || null;
  if (!box) return;
  if (!name) { box.classList.remove("on"); return; }
  const im = new Image();
  im.onload = () => { if (this.now === name && tale) { box.style.backgroundImage = `url("${im.src}")`; box.classList.add("on"); } };
  im.src = `/art/${name}.webp`;
}};

const TALES = {
  am1: {when: "첫째 날 새벽 6시 50분", where: "공장 정문", far: true, lines: s => [
    ["", "박만석 사장님이 수술실로 들어가던 시각에, 나는 이 문 앞에 서 있었다.", "", {cg: "gate"}],
    ["", "하루 전 사장님은 병실에서 열쇠 꾸러미를 내밀며 딱 한마디만 하셨다.\n「닷새만 맡아 주게.」"],
    ["", "왜 하필 닷새인지는, 책상 위의 봉투를 뜯고서야 알았다.", "", {cg: "desk"}],
    ["", `은행에서 온 편지였다.\n「대출금 ${man(s.debt)} 원. 만기일은 닷새 뒤 저녁.\n갚지 못하면 공장과 땅을 처분합니다.」`],
    ["", "그 밑에 사장님 글씨가 두 줄 있었다.\n「도장은 세 사람 말을 다 듣고 찍게.\n편지는 아직 아무도 모르네.」"],
    ["sales", "새로 오신 공장장님이시죠? 영업부장 조태식입니다! 인사는 조금 있다가 하고, 전화 한 통만… 아, 끊겼네.", "smile", {cg: null}],
    ["production", "마덕구요. 생산 맡고 있습니다. 새벽에 셋째가 섰습니다.", "sad", {to: [5, 1]}],
    ["sales", "3호기가? 하필 오늘? 새벽모터스가 급하다고 난리인데!", "shock"],
    ["production", "된다고 한 건 아니지?", "angry"],
    ["sales", "…아직은 안 했어. 공장장님 오시면 여쭤본다고 했지.", "sad"],
    ["quality", "품질부장 권미선입니다. 놀라지 마세요. 두 분은 아침마다 저러세요. 저게 인사예요.", "smile"],
    ["quality", "그 도장, 손잡이에 닳은 자국이 세 개 있죠? 사장님은 찍기 전에 꼭 세 사람한테 물어보셨거든요."],
    ["rookie", "저, 저도 인사드려도 됩니까! 막내 이솔입니다! 들어온 지 석 달 됐습니다!", "smile"],
    ["production", "넌 가서 셋째 옆에 있어. 혼자 두면 삐친다.", "", {to: [16, 5]}],
    ["", "주머니 속 편지가 자꾸 손에 닿았다. 닷새. 세 사람은 아직 웃고 있었다."],
  ]},
  pm1: {when: "첫째 날 저녁", where: "불 꺼지는 사무실", lines: (s, meet) => [
    ...(lateNight(s) ? [
      ["", "밤 아홉 시가 넘어 기계가 멎었다. 마 부장이 난로 위에 냄비를 올렸다.", "", {cg: "ramen"}],
      ["production", "라면 먹고들 가. 공장장님도 앉으십시오. 사람 수대로 끓였습니다."],
      ["rookie", "부장님, 제 것에만 달걀이 두 개인데요?", "shock"],
      ["production", "…잘못 넣었어. 먹어.", "angry"],
    ] : [
      ["production", "제시간에 불을 끄는 게 얼마 만인지 모르겠습니다. 다들 집에 가라니까 서로 눈치만 봅니다.", "smile"],
      ["rookie", "저 해 지기 전에 집에 가는 거 입사하고 처음이에요. 밖이 이렇게 생겼었네요.", "smile"],
    ]),
    s.result.short ? ["sales", "새벽모터스에 전화했습니다. 못 채웠다고요. 한참 말이 없더니 알았다고만 하네요.", "sad", {cg: null}]
      : !s.result.promise ? ["sales", "트럭을 빈 채로 보냈습니다. 기사님이 짐칸을 두 번 보시더라고요.", "sad", {cg: null}]
      : s.result.promise < s.order.qty ? ["sales", "덜 보낸 만큼은 미리 말해 뒀습니다. 미리 말하면 욕을 덜 먹습니다. 안 먹는 건 아니고요.", "smile", {cg: null}]
      : ["sales", "약속한 거 다 나갔습니다! 담당자가 전화를 두 번 했어요. 한 번은 고맙다고, 한 번은 잘못 눌러서.", "smile", {cg: null}],
    fixed3(s) ? ["production", "셋째가 다시 돕니다. 사장님하고 둘이 들여놓은 놈입니다. 열아홉 해 됐습니다.", "smile"]
      : ["production", "셋째는 오늘도 서 있습니다. 사장님하고 둘이 들여놓은 놈인데. 열아홉 해 됐습니다.", "sad"],
    ["sales", "그런데 아까 은행에서 전화가 왔었습니다. 사장님 찾으시길래 편찮으시다고 했더니, 그럼 됐다고 끊던데요."],
    ["quality", "은행이 왜요?"],
    {ask: "세 사람이 나를 본다. 주머니 속 편지를…", key: "letter", opts: [
      ["꺼내 보여 준다", "told", [
        ["", `아무도 말이 없었다. 조 부장이 편지를 두 번 읽고, 뒷장에 뭐가 더 있나 뒤집어 보았다.`],
        ["production", "…닷새면 짧은 건 아닙니다. 셋째 들여올 땐 사흘 남기고 돈을 구했습니다."],
        ["quality", "알려 주셔서 고마워요. 모르고 있다가 당하는 게 제일 싫거든요."],
      ]],
      ["아직은 넣어 둔다", "hid", [
        ["", "별일 아니라고 했다. 조 부장은 웃으며 넘어갔고, 권 부장은 웃지 않았다."],
        ["quality", "…네. 별일 아니면 좋겠네요.", "sad"],
      ]]]},
    meet && ["hr", "공장장님, 지원자 두 분이 기다리세요. 사장님도 면접은 늘 저녁에 보셨어요. 배고플 때 본모습이 나온다고요.", "smile"],
  ]},
  am2: {when: "둘째 날 아침, 비", where: "공장 사무실", lines: s => [
    ["", "우산꽂이에 젖은 우산 세 개가 먼저 와 있었다. 그 옆에 처음 보는 검은 우산이 하나 더 있었다."],
    s.now.fatigue >= 35 ? ["production", "다들 오긴 왔는데 눈을 뜬 사람이 몇 안 됩니다. 저도 셈에서 빼 주십시오.", "sad"]
      : dayOf(s, 1).night ? ["production", "다들 제시간에 왔습니다. 어제 늦게 갔는데도요.", "smile"]
      : ["production", "다들 제시간에 왔습니다. 어제 일찍 보낸 덕입니다.", "smile"],
    ["rival", "비가 많이 오네요. 한빛금속 본부장 차도진입니다. 새 공장장님이 오셨다기에.", "smile"],
    ["production", "…네가 여기를 어디라고 와.", "angry"],
    ["rival", "마 부장님은 여전하시네요. 3호기 소리도 여전하고요.", ""],
    ["", "세 사람의 얼굴이 한꺼번에 굳었다. 이 사람은 우리 기계 소리를 알고 있었다."],
    ["rival", "길게 말하지 않겠습니다. 저희가 이 공장을 사겠습니다. 은행 일도 저희가 정리해 드리고요."],
    chose("letter") === "hid" ? ["sales", "은행 일이라니요? …공장장님, 이 사람이 지금 무슨 말을 하는 겁니까?", "shock"]
      : ["sales", "우리 은행 일을 그쪽이 어떻게 압니까?", "angry"],
    ["rival", "이 동네에서 돈 얘기는 비보다 빨리 샙니다. 직원들도 데려가겠습니다. 필요한 만큼은요."],
    ["quality", "필요한 만큼이 몇 명인데요?", "angry"],
    ["rival", "…숫자는 계약서에 적겠습니다.", "sad"],
    {ask: "차도진이 명함을 내민다.", key: "card", opts: [
      ["명함을 받아 둔다", "took", [["rival", "현명하십니다. 닷새째 저녁에 다시 오겠습니다. 그때는 우산이 필요 없으면 좋겠군요.", "smile"], ["production", "…받으셨습니까.", "sad"]]],
      ["돌려준다", "gave", [["rival", "사장님하고 똑같으시네요. 그분도 제 명함을 안 받으셨습니다.", "sad"], ["production", "우산 가져가. 젖는다.", ""]]]]},
    chose("letter") === "hid" && ["quality", "편지가 있었군요. 어제 제가 여쭤봤을 때 말씀해 주셨으면 좋았을 텐데요.", "sad"],
    ["sales", "오늘은 번 돈으로 뭘 좀 들여놓을 수 있습니다. 갚을 돈도 모아야 하고요. 셋이 갖고 싶은 게 다 다릅니다. 각오하십시오."],
  ]},
  pm2: {when: "둘째 날 저녁, 비", where: "젖은 앞마당이 보이는 창가", lines: s => [
    s.result.invest === "lounge" ? ["production", "새 소파에 제일 먼저 누가 앉았는지 아십니까? 조 부장입니다. 신발도 안 벗고.", "smile"]
      : s.result.invest === "scanner" ? ["quality", "새 검사 장비가 제 눈보다 좋네요. 인정하기 싫지만요.", "smile"]
      : s.result.invest === "machine" ? ["production", "셋째 속을 다 갈았습니다. 소리가 젊어졌습니다. 저만 늙었습니다.", "smile"]
      : ["quality", "아무것도 안 사신 것도 결정이에요. 갚을 날이 있으니까요.", ""],
    s.result.short ? ["sales", "오늘 못 보낸 상자 앞에서 한참 서 있었습니다. 사과 전화는 할수록 느는 게 아니더라고요.", "sad"]
      : ["sales", "비 오는데도 트럭이 나갔습니다. 기사님이 경적을 짧게 두 번 울려 주셨어요. 잘했다는 뜻입니다.", "smile"],
    ["", "불을 끄려는데 마 부장이 의자를 끌어다 앉았다. 이 사람이 먼저 앉는 것은 처음 보았다."],
    ["production", "차도진이 얘기를 해야겠습니다. 그놈, 여기서 일했습니다. 제 밑에서 칠 년."],
    ["production", "셋째를 처음 돌린 날 사장님하고 저하고 그놈, 셋이 있었습니다. 울더군요. 스물둘짜리가.", "sad"],
    ["sales", "그런데 왜 나갔답니까? 저 오기 전 일이라 아무도 말을 안 해 줘서요."],
    ["production", "공장을 키우자고 했습니다. 싼 철판으로 많이 찍자고. 사장님은 안 된다고 했고, 나는… 가만히 있었습니다."],
    ["production", "그때 한마디만 거들었으면. 어느 쪽이든.", "sad"],
    ["sales", "…이거 보여 드렸던가요? 새벽모터스 첫 주문서입니다. 브래킷 열두 개. 제가 여기 와서 처음 딴 겁니다."],
    ["production", "그 열두 개를 사장님이 새벽에 직접 싣고 가셨지.", "smile"],
    ["sales", "늦을까 봐요. 겨우 열두 개였는데.", "sad"],
    lateNight(s) && ["production", `${dayOf(s, 1).night ? "오늘도" : "오늘은"} 늦었습니다. 저 친구들 우산 없으면 제 것 주고 가겠습니다.`, "sad"],
  ]},
  am3: {when: "셋째 날 아침, 바람", where: "공장 사무실", far: true, lines: s => [
    ["", "전화벨이 세 번 울리기 전에 조 부장이 받았다. 이번에는 넉살이 없었다."],
    ["sales", "고속도로에서 우리 철판 실은 트럭이 섰답니다. 기사님은 괜찮으시대요. 그것부터 물어봤습니다.", "shock"],
    ["production", "사람 괜찮으면 됐다. 창고에 철판 얼마 없는데.", "sad", {to: [5, 1]}],
    ["sales", "그런데 십 분 만에 다른 데서 전화가 왔습니다. 대체 철판을 바로 주겠답니다. 값도 쌉니다."],
    ["production", "십 분 만에? 어디서."],
    ["sales", "…한빛금속이요.", "sad"],
    ["quality", "공장장님. 제 서랍 좀 봐 주세요.", "angry"],
    ["", "권 부장이 서랍을 열었다. 흰 천 위에 갈라진 브래킷이 하나 놓여 있었다.", "", {cg: "drawer"}],
    ["quality", "작년 가을에 돌아온 거예요. 정비소에서 차를 들어 올리다가 이게 갈라졌어요. 사람은 안 다쳤어요. 한 뼘 차이로요.", "sad"],
    ["quality", "그때도 철판이 모자라서 급하게 받았어요. 한빛 것이었고, 검사 도장은 제가 찍었어요."],
    ["quality", "사장님은 그 철판으로 만든 사천 개를 전부 거둬들이셨어요. 안 갈라진 것까지 다요. 그 돈이 어디서 났겠어요?", "sad"],
    ["", "주머니 속 편지가 다시 손에 닿았다. 빚이 왜 생겼는지, 이제 알았다."],
    ["production", "나도 처음 듣는 얘기요. 왜 말을 안 했어.", "sad", {cg: null}],
    ["quality", "사장님이 하지 말라고 하셨어요. 제가 못 견딜까 봐.", "sad"],
    ["production", dayOf(s, 2).night ? (dayOf(s, 1).night ? "…오늘 뭘로 만들지는 공장장님이 정하십시오. 이틀 내리 늦은 것도 생각해 주십시오." : "…오늘 뭘로 만들지는 공장장님이 정하십시오. 어제 다들 늦게 간 것도 생각해 주십시오.") : "…오늘 뭘로 만들지는 공장장님이 정하십시오. 우리는 물어보시는 것에 답하겠습니다."],
  ]},
  pm3: {when: "셋째 날 저녁", where: "공장장 책상", lines: s => [
    s.result.mode === "substitute" ? ["quality", "오늘 나간 상자마다 날짜를 적어 뒀어요. 돌아오면 바로 알아보려고요.", "sad"]
      : ["quality", "오늘은 서랍을 한 번도 안 열었어요. 작년 뒤로 처음이에요.", "smile"],
    s.result.mode === "substitute" && ["production", "아무 일 없을 수도 있어. …없어야지.", "sad"],
    s.result.mode?.startsWith("express") && ["sales", "급송 기사님이 사장님 성함을 아시던데요. 옛날에 여기서 일하셨답니다.", "smile"],
    s.result.mode?.startsWith("express") && ["production", "…그 녀석, 아직도 운전하나. 밥은 먹고 다닌대?", "smile"],
    s.result.mode === "stock" && ["production", "있는 만큼만 만들고 끝냈습니다. 욕심 안 부리는 날도 있어야 합니다.", "smile"],
    ["rookie", "공장장님, 저… 드릴 말씀이 있습니다.", "sad"],
    ["rookie", "한빛금속에서 연락이 왔습니다. 월급을 지금의 한 배 반 주겠대요. 닷새 뒤엔 어차피 여기 없어질 거라면서요.", "sad"],
    {ask: "이솔이 작업모를 만지작거린다.", key: "sol", opts: [
      ["가도 원망하지 않겠다고 한다", "free", [["rookie", "…붙잡으실 줄 알았어요.", "shock"], ["rookie", "마 부장님도 똑같이 말씀하셨어요. 가라고. 그러고는 도시락에 달걀을 또 두 개 넣어 놓으셨더라고요.", "sad"]]],
      ["닷새만 같이 버텨 달라고 한다", "stay", [["rookie", "닷새요? 이제 이틀 남았는데요.", ""], ["rookie", "…이틀이면 할 수 있습니다. 이틀은 셀 수 있으니까요.", "smile"]]]]},
    ["", "다들 나간 뒤에 책상 위 전화가 울렸다. 병원이었다.", "", {alone: true, cg: "hospital"}],
    ["owner", "날세. 셋이 아직도 싸우나?"],
    ["", "아침마다 싸운다고 했더니 전화기 너머에서 웃다가 기침을 하셨다."],
    ["owner", "그럼 됐네. 조용해지면 그때 전화하게. 그건 큰일 난 거니까.", "smile"],
    ["", "사천 개 얘기를 들었다고 했다. 전화기가 한참 조용했다."],
    ["owner", "…안 갈라진 것도 다 거둬들인 건 바보짓이라고들 했지. 그런데 자네, 어느 게 갈라질지 아는 사람이 있던가?"],
    ["owner", "공장은 잃어도 되네. 그건 내 것이니까. 자네 도장은 자네 것이고. 잘 자게."],
  ]},
  am4: {when: "넷째 날 아침, 눈", where: "공장 앞마당", far: true, lines: s => [
    ["", "눈 위에 바퀴 자국이 하나 나 있었다. 나간 자국이 아니라 들어온 자국이었다.", "", {cg: "boxes"}],
    ["quality", "새벽모터스에서 상자가 돌아왔어요. 제가 먼저 열어 봤습니다. 변명은 안 할게요. 지금 세고 있어요.", "sad"],
    ...(dayOf(s, 3).mode === "대체 철판" ? [
      ["quality", "제가 적어 둔 날짜가 있더라고요. 어제 그 철판이에요. …작년하고 똑같이 갈라졌어요.", "sad", {cg: null}],
      ["production", "찍자고 한 사람도 만든 사람도 여기 다 있습니다. 혼자 쥐고 있지 마십시오.", "angry", {to: [5, 1]}],
    ] : [
      ["sales", "담당자가 화를 안 내더라고요. 그게 더 무섭습니다.", "sad", {cg: null}],
      ["production", "권 부장 탓 아닙니다. 만든 건 접니다.", "angry", {to: [5, 1]}],
    ]),
    ["quality", "내보낸 건 저예요."],
    ["sales", "가져다준 건 접니다. …셋이 이러고 서 있으면 상자가 줄어듭니까?"],
    ["rookie", "저도 있습니다! 장갑 네 켤레 가져왔습니다!", "smile"],
    chose("sol") === "free" ? ["production", "넌 간다며.", "shock"] : ["production", "이틀은 셀 수 있다더니.", "smile"],
    chose("sol") === "free" ? ["rookie", "생각해 봤는데요, 거긴 달걀을 안 넣어 줄 것 같아서요.", "smile"] : ["rookie", "이제 하루 남았습니다. 어제보다 쉽습니다.", "smile"],
    ["sales", "그리고 공장장님, 내일 큰별중공업이 심사를 옵니다. 일 년짜리 계약입니다. 그 계약서가 있으면 은행이 만기를 미뤄 준답니다. 제가 어제 가서 확인했습니다."],
    ["production", "넥타이까지 매고 어딜 가나 했더니.", "smile"],
    ["quality", `그럼 길이 두 개네요. 내일 저녁까지 ${man(s.debt)} 원을 모으거나, 심사를 붙거나.`],
  ]},
  pm4: {when: "넷째 날 저녁, 눈", where: "심사 전날의 사무실", lines: s => [
    s.result.mode === "inspect" ? ["quality", "하나하나 다 봤어요. 눈은 침침한데 기분은 좋네요.", "smile"]
      : ["quality", "다 보지는 못했어요. 오늘 나간 것들이 거기 잘 있어 줬으면 좋겠어요.", "sad"],
    s.result.end.fatigue > 30 ? ["production", "내일 심사라고 다들 안 가고 비질을 합니다. 말려도 듣지를 않습니다. 저러다 내일 졸 텐데.", "sad"]
      : ["production", "다들 보냈습니다. 내일은 세수만 하고 오라고 했습니다.", "smile"],
    ["", s.result.end.cash >= s.debt ? "금고를 열어 세어 보았다. 갚을 돈은 이미 넘었다. 그런데도 손이 떨렸다." : `금고를 열어 세어 보았다. ${man(s.debt - s.result.end.cash)} 원이 모자랐다.`],
    ["", "문을 잠그러 나갔더니 눈 속에 검은 우산이 서 있었다."],
    ["rival", "내일이네요. 재촉하러 온 건 아닙니다. 3호기 소리가 들리길래.", "sad"],
    ["production", "들어와서 듣든가."],
    ["rival", "…사천 개를 다 거둬들였다는 얘기, 오늘 처음 들었습니다. 그 철판은 제가 팔았습니다. 괜찮은 물건인 줄 알았어요.", "sad"],
    ["quality", "저도 괜찮은 물건인 줄 알고 도장 찍었어요.", "sad"],
    {ask: "차도진이 나를 본다.", key: "cha", opts: [
      ["내일 와서 직접 보라고 한다", "invite", [["rival", "심사 날에요? 제가 와도 됩니까.", "shock"], ["production", "올 거면 빈손으로 와. 명함 말고.", ""]]],
      ["돌아가 달라고 한다", "leave", [["rival", "네. 그게 맞죠.", "sad"], ["", "우산 자국이 정문까지 한 줄로 이어졌다. 마 부장이 오래 보고 있었다."]]]]},
    ["sales", "내일 떨어지고 돈도 모자라면 어떻게 되느냐고, 아무도 안 물어보십니까?", "sad"],
    ["quality", "사장님이 그러셨어요. 지는 건 괜찮은데 모르고 지는 건 안 된다고. 내일도 저희 셋한테 다 물어보세요.", "smile"],
  ]},
  am5: {when: "다섯째 날 아침, 갠 하늘", where: "공장 사무실", lines: s => [
    ["", "눈이 그쳤다. 앞마당은 누가 벌써 쓸어 놓았다. 달력의 오늘 날짜에는 빨간 동그라미가 있었다."],
    ["production", "저는 아닙니다."],
    ["sales", "저도 아닙니다. 저는 넥타이 매느라."],
    ["quality", "…저예요. 손님들이 미끄러지면 안 되잖아요.", "smile"],
    ["rookie", "저도 했습니다! 정문은 제가 했습니다! 새벽 다섯 시에요!", "smile"],
    ["production", "누가 새벽에 나오래.", "angry"],
    ["sales", "심사단 차 들어옵니다! 공장장님, 제 넥타이 똑바릅니까?", "shock"],
    ["production", "삐뚤어졌다. 이리 와 봐.", "smile", {to: [5, 3]}],
    ["quality", "저희가 심사 기준을 하나씩 주워들었어요. 그런데 셋이 들은 게 다 달라요. 세 사람한테 다 가 보셔야 해요."],
    ["", `오늘 저녁 은행 문이 닫히기 전까지다. ${s.now.cash >= s.debt ? "금고에 돈은 있다. 오늘 잃지만 않으면 된다." : `모자란 돈은 ${man(s.debt - s.now.cash)} 원. 아니면 계약서 한 장.`}`],
    ["production", "오늘이 닷새째입니다. 하던 대로 하십시오."],
  ]},
  pm5: {when: "다섯째 날 저녁", where: "공장 사무실", cast: ["owner"], lines: s => { const w = s.week, all = [...(s.days || []).map(d => d.against), ...s.reviews.slice(-1).map(p => (p.meeting?.length === 3 ? p.meeting : p.opinions).filter(o => o.stance === "반대").length)].some(n => n > 0); return [
    w.contract ? ["sales", "됐습니다! 공장장님, 됐어요! 심사단이 계약서에 이름을 쓰고 펜까지 두고 갔습니다!", "smile"]
      : ["sales", "이번에는 안 됐습니다. 그래도 달력에 다음 심사 날짜를 적어 놓고 가더라고요.", "sad"],
    w.contract ? ["production", "펜은 돌려줘야지.", "smile"] : ["production", "심사는 또 있습니다. 셋째도 처음엔 세 번 만에 돌았습니다."],
    ["", w.paid ? "은행 창구에 돈을 밀어 넣었다. 직원이 두 번 세고 도장을 찍었다. 편지는 돌려받지 않았다."
      : w.saved ? "은행 직원이 큰별중공업 계약서를 오래 읽었다. 그러고는 만기일에 줄을 긋고 일 년 뒤 날짜를 적었다."
      : `은행 문이 닫혔다. ${man(w.debt - s.result.end.cash)} 원이 모자랐다.`, "", {cg: w.saved ? "desk" : "sold"}],
    ["", "공장으로 돌아오니 문이 열려 있었다. 목도리를 두른 사장님이 의자에 앉아 계셨다.", "", {cg: null}],
    ["production", "병원에서 나와도 된답니까?", "shock"],
    ["owner", "안 된다더군. 조용해서 왔네. 셋이 안 싸우는 줄 알고.", "smile"],
    ...(w.saved ? [
      ["rival", chose("cha") === "invite" ? "빈손으로 왔습니다. 계약서는 안 가져왔고요." : "명함을 돌려받으러 왔습니다. 이제 쓸 데가 없으실 것 같아서.", "sad"],
      ["owner", "도진이구나. 셋째 소리 들으러 왔나. 저놈 요새 숨이 좀 차. 자네가 봐 주면 좋겠는데.", "smile"],
      ["rival", "…네, 사장님.", "sad"],
    ] : [
      ["rival", "약속대로 왔습니다. 계약서입니다. 직원은 한 명도 빼지 않고 적었습니다. 제가 할 수 있는 건 거기까지입니다.", "sad"],
      ["owner", "그거면 됐네. 간판은 바뀌어도 셋째는 그대로 돌리게. 저놈은 옮기면 죽어.", "sad"],
      ["production", "…사장님.", "sad"],
    ]),
    ["", "사장님은 닷새 치 작업지시서를 한 장씩 넘겨 보셨다. 오래 걸렸다."],
    all ? ["owner", "반대 도장이 있는데도 찍은 날이 있구먼. 묻고 나서 찍었으면 됐네. 안 묻고 찍는 게 문제지."]
      : ["owner", "마지막 도장 옆에 반대가 하나도 없네? 내가 있을 땐 드문 일인데.", "shock"],
    chose("letter") === "told" ? ["quality", "공장장님은 첫날에 편지를 보여 주셨어요. 사장님은 일 년을 숨기셨고요.", "smile"]
      : ["quality", "편지 숨기는 건 두 분이 똑같으시네요. 다음부터는 그러지 마세요.", ""],
    ["owner", "내가 졌네. 도장은 가져가게. 손잡이에 자국이 하나 늘었어. 그건 내 것이 아닐세."],
    ["quality", "넷이네요. 이제.", "smile"],
    ["rookie", "저도 하나 낼 수 있습니까?", "smile"],
    ["production", "넌 달걀부터 하나로 줄여.", "smile"],
    w.saved ? ["owner", "석 달쯤 지나서 밥이나 먹으러 오게. 마 부장이 끓이는 걸로.", "smile"]
      : ["owner", "공장은 넘어가도 자네가 물어본 건 남네. 석 달 뒤에 와 보게. 뭐가 남았는지.", "smile"],
  ]; }},
  // 어려운 판에서 닷새를 못 채우고 멈춘 저녁
  lost: {when: "멈춘 저녁", where: "불 꺼진 공장", lines: s => [
    ...({
      cash: [["", "금고를 열었다. 동전 몇 개가 굴러 나왔다.", "", {cg: "sold"}], ["sales", "철판값이 밀렸답니다. 내일부터는 현금이 아니면 안 준다고…", "sad", {cg: null}], ["production", "일당은 제 것부터 빼십시오. 그래도 모자랍니까.", "sad"]],
      trust: [["", "저녁 내내 전화가 한 통도 오지 않았다.", "", {cg: "sold"}], ["sales", "새벽모터스가 거래를 끊겠답니다. 열두 개 때부터였는데. …제가 가서 빌어 보겠습니다.", "sad", {cg: null}], ["quality", "오늘은 가지 마세요. 우리가 뭘 어겼는지부터 알아야죠.", "sad"]],
      fatigue: [["", "여덟 시가 조금 넘어서 기계가 하나씩 멎었다. 고장이 아니었다. 돌릴 사람이 없었다.", "", {cg: "sold"}], ["rookie", "저는… 더 할 수 있습니다. 할 수 있는데, 손이 안 쥐어집니다.", "sad", {cg: null}], ["production", "그만. 불 꺼. 이건 제가 끕니다.", "angry"]],
    })[s.result.lost.kind],
    ["", "정문 앞에 검은 우산이 서 있었다. 비도 눈도 오지 않는 밤이었다."],
    ["rival", "닷새까지 갈 줄 알았습니다. 진심입니다.", "sad"],
    ["", "도장은 아직 내 손에 있다. 오늘 아침으로 돌아가, 세 사람에게 다시 물어볼 수 있다면."],
  ]},
};
const SPOT = {sales: [3, 1], production: [5, 1], quality: [8, 2], owner: [8, 0], rival: [8, 4], rookie: [4, 3], me: [6, 4]};  // 상황판 앞 넓은 자리. 가구가 있으면 가까운 빈 칸

let tale = null;     // 지금 보여 주는 장면. {end} 를 부르면 끝난다
let actors = [];     // 이야기에만 나오는 사람 (사장님)
const told = {
  key: "5days-told",
  all() { try { return JSON.parse(sessionStorage.getItem(this.key)) || []; } catch { return this.mem || []; } },
  add(id) { this.mem = [...new Set([...this.all(), id])]; try { sessionStorage.setItem(this.key, JSON.stringify(this.mem)); } catch { /* 이번 화면에서만 기억한다 */ } },
  clear() { this.mem = []; picks.clear(); try { sessionStorage.removeItem(this.key); } catch { /* 기억한 것이 없다 */ } },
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
const crewGone = () => !!tale && (!!tale.alone || (/^(pm[2-5]|lost)/.test(tale.id) && !(tale.id === "pm4" && S.result.end.fatigue > 30)));
function endTale(done) { if (tale) tale.end(!!done); }

// 장면 하나를 끝까지 보여 준다. 끝까지 봤거나 건너뛰었으면 true, 도중에 다시 시작하면 false
function playTale(id, {meet = false, wait = 0} = {}) {
  if (!toTell(id)) return Promise.resolve(true);
  endTale(false);
  if (id !== "lost") told.add(id);
  const t = TALES[id], lines = t.lines(S, meet).filter(Boolean), pm = id.startsWith("pm") || id === "lost", taken = new Set(), my = ++token;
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
      tale = null; clearTimeout(timer); CG.show(null); $("dPicks").hidden = true;
      closeDialog();
      $("dialog").classList.remove("told"); document.body.classList.remove("telling"); $("storyTop").hidden = true; fit();
      $("dMore").textContent = "다음 장면"; $("dMore").onclick = null;
      actors = []; W.lamp = false;
      if (ok) { gather(false, true); if (!pm) Object.assign(me, mover(START.x, START.y, "up")); }
      done(ok);
    };
    const askMe = q => {  // 내가 고르는 말. 고른 뒤에 이어지는 줄을 끼워 넣는다
      speaking = null; tale.mood = ""; tale.asking = true;
      $("dialog").classList.remove("told");
      $("dName").textContent = "나"; $("dMotto").textContent = "공장장"; drawFace($("face"), "boss", "think");
      $("dTags").replaceChildren(); $("dStamp").hidden = true; $("dPast").hidden = true; $("dAsked").textContent = "";
      buttons("dSkip");
      $("dPicks").replaceChildren(...q.opts.map(([label, value, more], n) => {
        const b = el("button", label, n ? "" : "first"); b.type = "button";
        b.onclick = () => { if (typing) finishTyping(); picks.set(q.key, value); tale.asking = false; $("dPicks").hidden = true; lines.splice(i + 1, 0, ...more); step(); };
        return b;
      }));
      $("dPicks").hidden = false; $("dialog").hidden = false;
      typeOut(q.ask, () => {});
      $("dPicks").firstChild.focus({preventScroll: true});
    };
    const step = () => {
      if (tale && tale.asking) return;
      if (typing) return finishTyping();
      if (++i >= lines.length) return end(true);
      if (lines[i].ask) return askMe(lines[i]);
      const [who, text, mood = "", o = {}] = lines[i], c = CAST[who];
      if ("cg" in o) CG.show(o.cg);
      if (VISITORS[who] && !o.cg && CG.now === null && !actors.some(a => a.key === who)) actors.push({key: who, look: who, ...mover(...openSpot(at[who], taken), "down"), name: VISITORS[who]});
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
