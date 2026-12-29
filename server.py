"""실행: python3 server.py  →  http://127.0.0.1:8796"""
import json
import os
import re
import secrets
import threading
import time
from contextlib import contextmanager
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import agents
import game
import guests

HERE = Path(__file__).resolve().parent
PORT = int(os.environ.get("FACTORY_PORT", "8796"))
FILES = {"/": ("index.html", "text/html"), "/draw.js": ("draw.js", "text/javascript"),
         "/game.js": ("game.js", "text/javascript"), "/air.js": ("air.js", "text/javascript"), "/sound.js": ("sound.js", "text/javascript"),
         "/story.js": ("story.js", "text/javascript"), "/paint.js": ("paint.js", "text/javascript"),
         **{f"/{d}/{p.name}": (f"{d}/{p.name}", "image/webp") for d in ("faces", "art", "map") for p in sorted((HERE / "web" / d).glob("[a-z]*.webp"))}}  # 인물과 장면 그림
lock = threading.Lock()     # 게임 상태를 읽고 고칠 때 잡는다
line = guests.AiLine()      # AI는 한 번에 한 명만 부른다 (PC 한 대를 나눠 쓴다). 발표자가 맨 앞이다
seats = guests.Seats()      # 도메인으로 들어온 방문자들의 판
G = {}                      # 발표자가 이 맥에서 하는 게임
MAX_BODY = 4096             # 요청 본문의 최대 크기. 가장 긴 것이 200자 질문이다


@contextmanager
def turn(g, kind="live", until=None):
    """이 안에서 시킨 말은 모두 그 판의 에이전트 기록(trace)에 남는다. AI를 부를 차례를 기다린다. kind: live 화면에서 기다리는 말, back 뒤에서 쓰는 일지와 총평, prep 미리 만드는 첫 대사."""
    with line.turn("guest" if g["seat"] else "boss", kind, until) as mine:
        agents.turn.log = g["trace"] if kind != "prep" or agents.ready else None  # 미리 만들다 만 대본은 쓰이지 않으니 적지 않는다
        try:
            yield mine
        finally:
            agents.turn.log = None


def current(g):
    """아직 하고 있는 판인가. 새로 시작했거나 치워진 판이면 거짓."""
    return g is (seats.game(g["seat"]) if g["seat"] else G)


def new_game(day_no=1, now=None, seat=None, past=None):
    """새 하루를 시작한다. now를 주면 전날 끝난 상태에서 이어 간다. seat는 방문자의 자리이고, 없으면 발표자의 판이다.
    past는 지난 날들의 에이전트 기록이다."""
    global G
    day = game.open_day(day_no, now)
    g = {"seat": seat, "day": day, "now": now or dict(day["start"]),
         "lines": {},      # 부서장별 첫 대사 (미리 만들어 둔다)
         "heard": [],      # 공장장이 실제로 들은 첫 대사
         "questions": [],  # 질문과 답
         "trace": [], "past": past or {},  # 에이전트 기록: 오늘 것과 {날: 기록}
         "reviews": [],    # 지시안 검토. 한 번에 {promise, mode, mode_name, opinions: [부서장별 판단], meeting: [회의에서 한 말]}
         "result": None, "timeline": None, "record": None,
         "talks": {},      # 저녁 면접. 지원자별 {pitch, questions}
         "advice": None, "hired": None,
         "ranked": None,   # 방문자가 순위표에 올린 별명
         "week": None, "farewell": None,  # 마지막 날의 심사 결과와 총평
         "fired": None,     # 오늘 저녁 내보낸 직원 {id, name, wage, text, ...}
         "tomorrow": None,  # 돌발 사건 에이전트가 고른 내일 아침의 사건
         "started": datetime.now().strftime("%Y%m%d_%H%M%S")}
    if seat:
        seats.put(seat, g)
    else:
        G = g
    return g


def first_line(g, key, kind="live"):
    """부서장의 첫 대사. 미리 만들어 둔 것이 있으면 그것을 주고, 없으면 지금 만든다."""
    if key in g["lines"]:  # 줄을 서지 않는다
        return g["lines"][key]
    with turn(g, kind):
        if key in g["lines"]:
            return g["lines"][key]
        line = agents.opinion(g["day"], key, g["now"]["stock"])
        if line["source"] == "ai":  # 대본은 담아 두지 않는다. AI가 돌아오면 AI 대사가 나오게
            g["lines"][key] = line
        return line


def prepare(g):
    """공장장이 걸어가는 동안 세 부서장의 첫 대사를 미리 만들어 둔다."""
    for key in g["day"]["agents"]:
        if current(g) and not g["result"]:  # 그사이 새 게임이 시작됐으면 그만둔다
            first_line(g, key, "prep")


def background(job, *args):
    threading.Thread(target=job, args=args, daemon=True).start()


def has_heard(g, key):
    return any(h["key"] == key for h in g["heard"])


PUBLIC = ("id", "name", "job", "look", "claim", "wage")  # 화면에 보여도 되는 이력서. 약점은 넣지 않는다


def evening(g):
    """정산이 끝난 저녁에만 지원자가 온다."""
    return game.candidates(g["day"]["day"]) if g["result"] and not g["result"]["lost"] else []


def talk_of(g, who):
    return g["talks"].get(who, {"pitch": None, "questions": []})


def view(g):
    """브라우저로 보내는 내용. 속사정, 불량률, 대본, 위약금은 여기에 넣지 않는다."""
    d = g["day"]
    return {"day": d["day"], "title": d["title"], "story": d["story"],
            "now": {k: g["now"][k] for k in ("cash", "stock", "trust", "fatigue")}, "owned": g["now"].get("owned", []),
            "invest": {k: {x: v[x] for x in ("name", "desc", "cost")} for k, v in d.get("invest", {}).items()},
            "event": d.get("event"),
            "hard": bool(g["now"].get("hard")), "debt": game.debt_of(g["now"]), "limits": {k: game.HARD[k] for k in ("trust", "fatigue", "upkeep")},
            "days": [{"day": h["day"], "mode": h["mode_name"], "night": "잔업" in h["mode_name"], "short": "못 채웠다" in h["trust_reason"],
                      "against": len(h["against"])} for h in g["now"].get("history", [])],  # 이야기 장면이 지난 결정을 기억하는 데 쓴다
            "start_hour": d["hours"]["start"], "broken": d["broken"],
            "order": {k: d["order"][k] for k in ("qty", "price", "material")},
            "modes": {k: {x: m[x] for x in ("name", "desc", "capacity", "cost")} for k, m in d["modes"].items()},
            "agents": {k: {x: a[x] for x in ("name", "motto", "hint")} for k, a in d["agents"].items()},
            "deal": d.get("deal"), "heard": g["heard"], "questions": g["questions"],
            "questions_left": game.MAX_QUESTIONS - sum(q["counted"] for q in g["questions"]),
            "reviews": g["reviews"], "reviews_left": game.MAX_REVIEWS - len(g["reviews"]),
            "result": g["result"], "timeline": g["timeline"], "record": g["record"],
            "week": g["week"] and {**g["week"], "scores": [{k: x[k] for k in ("key", "name", "look", "score", "text", "source", "unknown")} for x in g["week"]["scores"]],
                                    "ending": [{k: x[k] for k in ("id", "name", "look", "place", "title", "scene", "cause", "view", "text", "source", "unknown")} for x in g["week"]["ending"]]},
            "farewell": g["farewell"],
            "staff": [{**{k: p[k] for k in PUBLIC}, "catch": p["catch"]} for p in game.crew(g["now"].get("staff", []))],  # 약점은 함께 일해 봐야 안다
            "candidates": [{**{k: p[k] for k in PUBLIC}, **talk_of(g, p["id"])} for p in evening(g)],
            "interview_left": game.MAX_INTERVIEWS - sum(q["by"] == "boss" for t in g["talks"].values() for q in t["questions"]),
            "advice": g["advice"], "hired": g["hired"], "fired": g["fired"],
            "tonight": g["result"] and {k: tonight(g)[k] for k in ("cash", "stock", "trust", "fatigue")}, "leave_fatigue": game.LEAVE_FATIGUE,
            "store": None if "final" in d else game.STORE,
            "next_day": bool(g["result"]) and not g["result"]["lost"] and game.has_day(d["day"] + 1),
            "ai": agents.MODEL, "ai_ready": agents.ready, "ai_warming": agents.warming, "guest": bool(g["seat"]), "ranks": True, "ranked": g["ranked"]}


def save(g):
    """플레이 기록을 남긴다. 저장에 실패해도 게임은 계속한다. 방문자의 기록은 남기지 않는다."""
    if g["seat"]:
        return
    log = {k: g[k] for k in ("started", "now", "heard", "questions", "reviews", "result", "record", "week", "farewell", "talks", "advice", "hired", "fired", "tomorrow", "trace")}
    log.update(day=g["day"]["day"], deal=g["day"].get("deal"), ai=agents.MODEL)
    try:
        folder = HERE / "plays"
        folder.mkdir(exist_ok=True)
        (folder / f"play_{g['started']}_day{log['day']}.json").write_text(
            json.dumps(log, ensure_ascii=False, indent=2), encoding="utf-8")
    except OSError as e:
        print(f"플레이 기록을 저장하지 못했습니다: {e}", flush=True)


def agent_key(g, body):
    key = body.get("agent")
    if not isinstance(key, str) or key not in g["day"]["agents"]:
        raise ValueError("없는 부서입니다.")
    return key


def talk(g, body):
    """부서장에게 말을 건다."""
    key = agent_key(g, body)
    line = first_line(g, key)
    with lock:
        if not has_heard(g, key):
            g["heard"].append({"key": key, "name": g["day"]["agents"][key]["name"], **line})


def ask(g, body):
    """말을 들은 부서장에게 질문한다. 하루에 MAX_QUESTIONS번까지."""
    key, q = agent_key(g, body), body.get("question")
    if not isinstance(q, str) or not q.strip():
        raise ValueError("질문을 적어 주세요.")
    q = q.strip()[:200]

    def check():
        if g["result"]:
            raise ValueError("이미 지시를 내렸습니다.")
        if not has_heard(g, key):
            raise ValueError("먼저 그 부서장에게 말을 걸어 주세요.")
        if sum(x["counted"] for x in g["questions"]) >= game.MAX_QUESTIONS:
            raise ValueError("오늘 질문을 모두 썼습니다.")

    with lock:
        check()
        heard = list(g["heard"])
    with turn(g):
        reply = agents.answer(g["day"], key, q, heard)
    with lock:
        check()
        if reply.get("deal"):  # 새로 합의하면 앞의 합의를 대신한다
            g["day"]["deal"] = reply["deal"]
        g["questions"].append({"key": key, "name": g["day"]["agents"][key]["name"], "question": q, **reply})


def review(g, body):
    """상황판에 지시안을 올려 부서장들에게 보여 준다. 하루에 MAX_REVIEWS번까지."""
    promise, mode, invest, stockpile = body.get("promise"), body.get("mode"), body.get("invest"), body.get("stockpile", False)
    with lock:
        if g["result"]:
            raise ValueError("이미 지시를 내렸습니다.")
        missing = [a["name"] for k, a in g["day"]["agents"].items() if not has_heard(g, k)]
        if missing:
            raise ValueError("아직 말을 듣지 않은 부서장이 있습니다: " + ", ".join(missing))
        if len(g["reviews"]) >= game.MAX_REVIEWS:
            raise ValueError("오늘은 더 보여 줄 수 없습니다. 마지막 지시안으로 확정해 주세요.")
        game.check_plan(g["day"], promise, mode, invest, stockpile)
        g["reviews"].append({"promise": promise, "mode": mode, "mode_name": g["day"]["modes"][mode]["name"], "invest": invest, "stockpile": stockpile,
                             "invest_name": g["day"]["invest"][invest]["name"] if invest else None, "opinions": [], "meeting": []})


def opine(g, body):
    """지금 올라온 지시안을 다음 부서장 한 명이 판단한다. 앞사람의 판단을 함께 받는다."""
    names = g["day"]["agents"]
    with lock:
        if g["result"] or not g["reviews"] or len(g["reviews"][-1]["opinions"]) >= len(names):
            raise ValueError("지금은 들을 판단이 없습니다.")
        plan = g["reviews"][-1]
        earlier = list(plan["opinions"])
        key = list(names)[len(earlier)]
        told = any(q["key"] == key and q["revealed"] for q in g["questions"])
    with turn(g):
        said = agents.review(g["day"], key, plan["promise"], plan["mode"], g["now"]["stock"], earlier, told, plan["invest"], plan["stockpile"])
    with lock:
        if len(plan["opinions"]) == len(earlier):  # 같은 요청이 두 번 와도 한 번만 담는다
            plan["opinions"].append({"key": key, "name": names[key]["name"], **said})


def stances(plan):
    """부장마다 마지막 판단. 회의에서 바뀌었으면 바뀐 것이다."""
    return {o["name"]: o["stance"] for o in plan["opinions"] + plan["meeting"]}


def opposed(g):
    """확정한 지시안에 끝까지 반대한 부장들."""
    return [name for name, stance in stances(g["reviews"][-1]).items() if stance == "반대"]


def debate(g, body):
    """부장 회의. 판단이 갈렸을 때 한 번 부를 때마다 한 명씩 맞선다. 결론은 공장장이 낸다."""
    names = g["day"]["agents"]
    with lock:
        plan = g["reviews"][-1] if g["reviews"] else None
        if g["result"] or not plan or len(plan["opinions"]) < len(names) or len(plan["meeting"]) >= len(names):
            raise ValueError("지금은 회의를 열 수 없습니다.")
        if len({o["stance"] for o in plan["opinions"]}) < 2:
            raise ValueError("부장들의 의견이 같아 회의를 열지 않습니다.")
        said = list(plan["meeting"])
        key = list(names)[len(said)]
        told = any(q["key"] == key and q["revealed"] for q in g["questions"])
    with turn(g):
        out = agents.rebut(g["day"], key, plan["promise"], plan["mode"], g["now"]["stock"], plan["opinions"], said, told, plan["invest"], plan["stockpile"])
    with lock:
        if len(plan["meeting"]) == len(said) and not g["result"]:
            plan["meeting"].append({"key": key, "name": names[key]["name"], **out})


def decide(g, body):
    """마지막으로 보여 준 지시안을 확정한다. 정산은 바로 끝나고, 일지는 화면에서 하루가 흘러가는 동안 쓴다."""
    with lock:
        if g["result"]:
            raise ValueError("이미 지시를 내렸습니다.")
        if not g["reviews"]:
            raise ValueError("먼저 지시안을 부서장들에게 보여 주세요.")
        plan = g["reviews"][-1]
        result = game.settle(g["day"], g["now"], plan["promise"], plan["mode"], plan["invest"], plan["stockpile"])
        g["timeline"] = game.timeline(g["day"], result)
        g["result"] = result
        g["week"] = weigh(g)
    save(g)
    background(write_record, g)


def write_record(g):
    until = time.monotonic() + guests.FINALE if g["week"] else None  # 글마다 따로 기다리면 마지막 날은 몇 분이 쌓인다
    with turn(g, "back", until):
        text = agents.record(g["day"], g["result"], opposed(g))
    with lock:
        g["record"] = text
    save(g)
    if g["week"]:
        for row in g["week"]["scores"]:
            if not row["text"]:
                with turn(g, "back", until):
                    said = agents.grade(row)
                with lock:
                    row.update({k: said[k] for k in ("text", "source", "unknown")})
        with turn(g, "back", until):
            text = agents.farewell(g["day"], g["now"].get("history", []) + [summary(g)], g["week"])
        with lock:
            g["farewell"] = text
        save(g)
        for cut in g["week"]["ending"]:
            if not cut["text"]:
                with turn(g, "back", until):
                    said = agents.later(cut)
                with lock:
                    cut.update({k: said[k] for k in ("text", "source", "unknown")})
        save(g)
    if foresee(g, "back"):
        save(g)


def foresee(g, kind="live"):
    """돌발 사건 에이전트가 내일 아침의 사건을 고른다. 저녁에 미리 해 두고, 아직이면 다음 날로 넘어갈 때 한다."""
    n = g["day"]["day"] + 1
    if g["result"]["lost"] or not game.has_day(n) or not game.load_day(n).get("surprise"):
        return None
    with turn(g, kind):
        if not g["tomorrow"]:
            options = game.surprises(g["day"], g["result"], opposed(g), g["now"].get("events", []), g["fired"] and g["fired"]["name"])
            story = "\n".join(f"{h['day']}일차: {h['promise']}개 약속, {h['mode_name']}. {h['trust_reason']}." +
                              (f" {'·'.join(h['against'])}은 반대했다." if h["against"] else "") for h in g["now"].get("history", []) + [summary(g)])
            said = agents.surprise(options, story, game.condition(g["result"]["end"]))
            card = next(o for o in options if o["id"] == said["id"])
            g["tomorrow"] = {**{k: card[k] for k in ("id", "name", "kind", "about", "effect_text")}, **{k: said[k] for k in ("text", "why", "source")}}
        return g["tomorrow"]


def weigh(g):
    """마지막 날이면 심사 결과와 성적표를 만든다."""
    if "final" not in g["day"]:
        return None
    history, week = g["now"].get("history", []) + [summary(g)], game.judge_week(g["day"], g["result"])
    return {**week, **game.score_week(g["day"], g["result"], history), "ending": game.ending(g["day"], g["result"], history, week)}


def summary(g):
    """하루를 한 줄로 줄인 기록. 마지막 날 총평에 쓴다."""
    r = g["result"]
    return {"day": g["day"]["day"], **{k: r[k] for k in ("promise", "mode_name", "invest_name", "trust_reason", "profit", "made", "defects")},
            "against": opposed(g)}


def again(g, body):
    """같은 날을 같은 아침 상태에서 다시 한다. day에 1을 주면 1일차 처음부터 다시 한다. 이때 hard로 난이도를 고르고, 없으면 하던 난이도 그대로 한다."""
    if body.get("day") == 1:
        hard = body.get("hard", bool(g["now"].get("hard")))
        if type(hard) is not bool:
            raise ValueError("난이도를 골라 주세요.")
        new = new_game(1, {**game.load_day(1)["start"], "hard": True} if hard else None, g["seat"])
        if g["day"]["day"] == 1 and not g["heard"]:  # 아직 아무 말도 듣지 않았으면 미리 만들어 둔 첫 대사를 그대로 쓴다
            new["lines"].update(g["lines"])
        return background(prepare, new)
    background(prepare, new_game(g["day"]["day"], g["now"], g["seat"], g["past"]))


def remember(g):
    """부서장마다 어제 일을 한두 문장으로 남긴다. 다음 날 그 부서장의 프롬프트에만 들어간다."""
    r, plan = g["result"], g["reviews"][-1]
    kept = ("주문을 거절했다" if not r["promise"] else f"약속보다 {r['short']}개 모자라게 보내 약속을 어겼다" if r["short"] else
            f"약속한 {r['promise']}개를 모두 보내 약속을 지켰다")
    if r.get("split"):
        kept += f". 나머지 {r['end']['owed']}개는 거래처와 합의해 오늘 보내기로 했다"
    what = f"어제 공장장은 {r['promise']}개를 약속하고 '{r['mode_name']}' 방식을 골랐다. 공장은 {kept}."
    said = {o["key"]: o["stance"] for o in plan["opinions"] + plan["meeting"]}
    felt = {"찬성": "너는 찬성했다.", "조건부": "너는 조건을 달고 따랐다.", "반대": "너는 반대했지만 공장장은 그대로 밀어붙였다."}
    left = f" 어제 저녁 공장장은 {g['fired']['job']} {g['fired']['name']} 님을 내보냈다." if g["fired"] else ""
    fined = f" 모자란 만큼 위약금 {r['penalty'] // 10000}만 원을 냈다." if r.get("penalty") else ""  # 약속을 어기고도 위약금이 없었다고 한 적이 있다. 위약금은 영업부장만 안다
    return {k: f"{what}{fined if k == 'sales' else ''} {felt.get(said.get(k), '')}".strip() + left for k in g["day"]["agents"]}


def applicant(g, body):
    p = next((p for p in evening(g) if p["id"] == body.get("id")), None)
    if not p:
        raise ValueError("오늘 온 지원자가 아닙니다.")
    if g["hired"]:
        raise ValueError("오늘 채용은 끝났습니다.")
    return p


def introduce(g, p):
    """자기소개를 아직 안 했으면 시킨다."""
    if talk_of(g, p["id"])["pitch"]:
        return
    with turn(g):
        said = agents.pitch(p)
    with lock:
        g["talks"].setdefault(p["id"], {"pitch": said, "questions": []})


def meet(g, body):
    """지원자의 자기소개를 듣는다."""
    introduce(g, applicant(g, body))


def interview(g, body):
    """공장장이 지원자에게 직접 묻는다. 저녁마다 MAX_INTERVIEWS번까지."""
    p, q = applicant(g, body), body.get("question")
    if not isinstance(q, str) or not q.strip():
        raise ValueError("질문을 적어 주세요.")

    def check():
        if sum(x["by"] == "boss" for t in g["talks"].values() for x in t["questions"]) >= game.MAX_INTERVIEWS:
            raise ValueError("오늘 면접 질문을 모두 썼습니다.")

    check()
    introduce(g, p)
    q = q.strip()[:200]
    with turn(g):
        said = agents.reply(p, q)
    with lock:
        check()
        g["talks"][p["id"]]["questions"].append({"by": "boss", "question": q, **said})


def advise(g, body):
    """인사담당에게 맡긴다. 한 번 부를 때마다 지원자 한 명씩 묻고, 다 물었으면 추천한다."""
    people = evening(g)
    if not people or g["hired"] or g["advice"]:
        raise ValueError("지금은 인사담당에게 맡길 일이 없습니다.")
    for p in people:
        if not any(q["by"] == "hr" for q in talk_of(g, p["id"])["questions"]):
            introduce(g, p)
            with turn(g):
                asked = agents.probe(p, g["talks"][p["id"]]["pitch"]["text"], situation(g))
                said = agents.reply(p, asked["text"])
            with lock:
                if not any(q["by"] == "hr" for q in g["talks"][p["id"]]["questions"]):  # 같은 요청이 두 번 와도 한 번만
                    g["talks"][p["id"]]["questions"].append({"by": "hr", "question": asked["text"], "asked_source": asked["source"], **said})
            return
    talks = {p["id"]: [f"자기소개: {g['talks'][p['id']]['pitch']['text']}"] +
             [f"질문: {q['question']}\n답: {q['text']}" for q in g["talks"][p["id"]]["questions"]] for p in people}
    with turn(g):
        said = agents.advise(people, talks, situation(g))
    with lock:
        g["advice"] = said


def situation(g):
    """인사담당이 받는 공장 상황. 저녁 화면에 보이는 것과 같다."""
    r, end = g["result"], g["result"]["end"]
    def level(n, low, high):  # 숫자가 높은지 낮은지는 AI에게 맡기지 않는다
        return "낮은 편이다" if n < low else "보통이다" if n < high else "높은 편이다"
    pct = round(r["defects"] * 100 / r["made"]) if r["made"] else 0
    urgent = [x for x, bad in (("현장 피로를 낮추는 것", end["fatigue"] >= 35), ("거래처 신뢰도를 높이는 것", end["trust"] < 60), ("불량률을 낮추는 것", pct >= 6)) if bad]
    return (f"현장 피로 {end['fatigue']}, {level(end['fatigue'], 20, 35)}. 거래처 신뢰도 {end['trust']}, {level(end['trust'], 60, 75)}. "
            f"오늘 불량률 {pct}%, {level(pct, 3, 6)}. 못 보낸 주문 {end['owed']}개. 피로와 불량률은 낮을수록, 신뢰도는 높을수록 좋다. "
            f"지금 가장 급한 것: {', '.join(urgent) or '크게 급한 것은 없다'}. 못 보낸 주문은 더 만들어야 줄어든다. 새 주문을 더 받는다고 줄지 않는다.")


def hire(g, body):
    """지원자를 뽑는다. 다음 날 아침부터 일한다."""
    with lock:
        g["hired"] = applicant(g, body)["id"]
    save(g)


def tonight(g):
    """저녁에 내보낸 사람까지 셈한 지금 상태."""
    return game.let_go(g["result"]["end"], g["fired"]) if g["fired"] else g["result"]["end"]


def dismiss(g, body):
    """저녁에 함께 일하던 직원 한 명을 내보낸다. 다음 날부터 일당과 효과, 약점이 모두 사라진다."""
    def check():
        if not evening(g):
            raise ValueError("직원은 하루 일을 마친 저녁에만 내보낼 수 있습니다.")
        if g["fired"]:
            raise ValueError("오늘은 이미 한 명을 내보냈습니다.")

    check()
    p = next((p for p in game.crew(g["now"].get("staff", [])) if p["id"] == body.get("id")), None)
    if not p:
        raise ValueError("함께 일하는 직원이 아닙니다.")
    with turn(g):
        said = agents.goodbye(p)
        with lock:
            check()
            g["fired"] = {**{k: p[k] for k in ("id", "name", "job", "look", "wage")}, **{k: said[k] for k in ("text", "source")}}
            g["tomorrow"] = None  # 내일 아침의 돌발 사건은 이 일까지 읽고 다시 고른다
    save(g)
    background(reforesee, g)


def reforesee(g):
    foresee(g, "back")
    save(g)


def next_day(g, body):
    """다음 날 자료(dayN.json)가 있으면 오늘 끝난 상태로 이어 간다."""
    if not g["result"] or not game.has_day(g["day"]["day"] + 1):
        raise ValueError("다음 날이 아직 없습니다.")
    if g["result"]["lost"]:
        raise ValueError("공장이 멈췄습니다. 오늘 아침부터 다시 해야 합니다.")
    n = g["day"]["day"] + 1
    end = {**tonight(g), "staff": [i for i in g["now"].get("staff", []) if i != (g["fired"] or {}).get("id")] + ([g["hired"]] if g["hired"] else []), "memory": remember(g), "history": g["now"].get("history", []) + [summary(g)]}
    event = foresee(g)
    end.update(event=event, events=g["now"].get("events", []) + ([event["id"]] if event else []))
    background(prepare, new_game(n, game.overnight(n, end), g["seat"], {**g["past"], g["day"]["day"]: g["trace"]}))


def trace(g):
    """에이전트 기록. 부장들의 속사정과 불량률이 들어 있어 그날 정산이 끝난 뒤에만 보여 준다.
    오늘 저녁에 온 지원자의 숨긴 약점은 다음 날이 될 때까지 가린다."""
    def shut(e):
        return {**e, "given": [{**x, "text": "아직 비밀입니다. 다음 날이 되면 보입니다."} if x["secret"] else x for x in e["given"]]}
    tonight_only = [shut(e) if e["blind"] == agents.BLIND["candidate"] else e for e in g["trace"]]
    return {"day": g["day"]["day"], "days": {**g["past"], **({g["day"]["day"]: tonight_only} if g["result"] else {})}}


MAX_GUEST_RANKS = 300  # 순위표에 남기는 방문자의 최대 수. 넘으면 점수가 낮은 것부터 뺀다
NICK = re.compile(r"[가-힣a-zA-Z0-9][가-힣a-zA-Z0-9 _-]{0,9}")
rank_lock = threading.Lock()
RANKED = {}  # {방문자의 자리: 순위표에 올린 번호}. 자리 값은 파일에 남기지 않고 메모리에만 둔다


def guest_ranks():
    """방문자가 스스로 올린 순위. 별명과 점수만 있고 대화나 질문, 인터넷 주소는 없다."""
    try:
        rows = json.loads((HERE / "ranks" / "guests.json").read_text(encoding="utf-8"))
        return [x for x in rows if isinstance(x, dict) and {"id", "nick", "when", "title", "contract", "earned", "total", "scores"} <= x.keys()]
    except FileNotFoundError:
        return []


def save_ranks(rows):
    """쓰다가 멈춰도 앞의 순위가 남도록 새 파일을 다 쓴 뒤에 바꾼다."""
    folder = HERE / "ranks"
    folder.mkdir(exist_ok=True)
    (folder / "guests.new").write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(folder / "guests.new", folder / "guests.json")


def enlist(g, body):
    """닷새를 끝낸 방문자가 별명을 적어 순위표에 올린다. 점수는 서버가 매긴 것을 쓴다. 한 사람은 가장 좋은 점수 하나만 남는다."""
    nick = body.get("nick")
    if not g["seat"]:
        raise ValueError("이 컴퓨터에서 끝낸 판은 저절로 순위표에 들어갑니다.")
    w = g["week"]
    if not w:
        raise ValueError("닷새를 모두 끝낸 뒤에 올릴 수 있습니다.")
    nick = " ".join(nick.split()) if isinstance(nick, str) else ""
    if not NICK.fullmatch(nick):
        raise ValueError("별명은 한글, 영문, 숫자로 10자까지 적어 주세요.")
    if nick.replace(" ", "") == "발표자":
        raise ValueError("이 별명은 쓸 수 없습니다.")
    if sum(c.isdigit() for c in nick) >= 7:
        raise ValueError("전화번호 같은 개인정보는 별명으로 쓸 수 없습니다.")
    row = {"id": secrets.token_hex(6), "nick": nick, "when": datetime.now().strftime("%Y-%m-%d %H:%M"), "title": w["title"], "contract": w["contract"], "hard": bool(g["now"].get("hard")),
           "earned": w["earned"], "total": w["total"], "scores": [{"name": x["name"], "score": x["score"]} for x in w["scores"]]}
    with rank_lock:
        rows = guest_ranks()
        old = next((x for x in rows if x["id"] == RANKED.get(g["seat"])), None)
        if old and (bool(old.get("hard")), old["total"], old["earned"]) > (row["hard"], row["total"], row["earned"]):
            old["nick"] = nick  # 앞의 점수가 더 좋으면 별명만 바꾼다
        else:
            rows = [x for x in rows if x is not old] + [row]
            rows.sort(key=lambda x: (not x.get("hard"), -x["total"], -x["earned"]))
            RANKED[g["seat"]] = row["id"]
        save_ranks(rows[:MAX_GUEST_RANKS])
        g["ranked"] = nick


def delist(g, body):
    """발표자가 방문자의 순위를 지운다."""
    if g["seat"]:
        raise guests.Refuse(404, "없는 주소입니다.")
    with rank_lock:
        rows = guest_ranks()
        left = [x for x in rows if x["id"] != body.get("id")]
        if len(left) == len(rows):
            raise ValueError("이미 지운 순위입니다.")
        save_ranks(left)


def ranking(seat=None):
    """닷새를 끝낸 판의 순위. 이 맥의 판은 plays/의 마지막 날 기록을 읽고, 방문자의 판은 스스로 올린 것만 넣는다. 어려운 판이 먼저고, 그 안에서 합계가 높은 순, 같으면 번 돈이 많은 순.
    성적표가 없던 때의 판은 순위 없이 맨 아래에 둔다. 5일차를 다시 하면 따로 센다."""
    rows = []
    for p in (HERE / "plays").glob("play_*.json"):
        if p.name.startswith("."):
            continue
        try:
            log = json.loads(p.read_text(encoding="utf-8"))
            if w := log.get("week"):
                rows.append({"nick": "발표자", "guest": False, "when": datetime.strptime(log["started"], "%Y%m%d_%H%M%S").strftime("%Y-%m-%d %H:%M"), "started": log["started"],
                             "hard": bool((log.get("now") or {}).get("hard")), "title": str(w["title"]), "contract": bool(w["contract"]), "earned": int(w["earned"]), "total": int(w["total"]) if w.get("total") is not None else None,
                             "scores": [{"name": x["name"], "score": int(x["score"])} for x in w.get("scores", [])]})
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            continue  # 읽지 못하는 기록은 건너뛴다
    try:
        rows += [{"hard": False, **x, "guest": True} for x in guest_ranks()]
    except (OSError, ValueError, TypeError) as e:
        print(f"방문자 순위를 읽지 못했습니다: {type(e).__name__}", flush=True)
    rows.sort(key=lambda x: (x["total"] is None, not x["hard"], -(x["total"] or 0), -x["earned"], x["when"]))
    for i, x in enumerate(rows):
        up = rows[i - 1] if i else None
        x["rank"] = None if x["total"] is None else up["rank"] if up and (up["hard"], up["total"], up["earned"]) == (x["hard"], x["total"], x["earned"]) else i + 1
        x["mine"] = x["guest"] and x["id"] == RANKED.get(seat) if seat else not x["guest"] and bool(G) and x["started"] == G["started"]
    if seat:  # 지울 때 쓰는 번호와 파일 이름은 방문자에게 보내지 않는다
        rows = [{k: v for k, v in x.items() if k not in ("id", "started")} for x in rows]
    return {"rows": rows}


ACTIONS = {"/api/talk": talk, "/api/ask": ask, "/api/review": review, "/api/opine": opine, "/api/debate": debate,
           "/api/decide": decide, "/api/new": again, "/api/next": next_day,
           "/api/meet": meet, "/api/interview": interview, "/api/advise": advise, "/api/hire": hire, "/api/dismiss": dismiss,
           "/api/enlist": enlist, "/api/delist": delist}


def clean(x):
    """AI 연결 오류 글에는 집 안 주소가 섞일 수 있어 화면으로 보내지 않는다."""
    if isinstance(x, dict):
        return {k: clean(v) for k, v in x.items() if k != "error"}
    return [clean(v) for v in x] if isinstance(x, list) else x


class Handler(BaseHTTPRequestHandler):
    timeout = 30             # 말없이 붙잡고 있는 연결은 끊는다
    server_version, sys_version = "factory", ""

    def send(self, code, data, kind="application/json", cookie=None):
        raw = data if isinstance(data, bytes) else json.dumps(data, ensure_ascii=False).encode()
        try:
            self.send_response(code)
            image = kind.startswith("image/")  # 그림은 잘 바뀌지 않으니 하루 동안 다시 받지 않게 한다
            for name, value in (("Content-Type", kind if image else f"{kind}; charset=utf-8"), ("Content-Length", str(len(raw))), ("Cache-Control", "public, max-age=86400" if image else "no-store"),
                                ("X-Content-Type-Options", "nosniff"), ("X-Frame-Options", "DENY"), ("Referrer-Policy", "no-referrer"), ("X-Robots-Tag", "noindex")):
                self.send_header(name, value)
            if cookie:
                safe = "; Secure" if self.headers.get("X-Forwarded-Proto") == "https" else ""
                self.send_header("Set-Cookie", f"seat={cookie}; Path=/; Max-Age=86400; HttpOnly; SameSite=Lax{safe}")
            self.end_headers()
            self.wfile.write(raw)
        except OSError:  # 기다리다 창을 닫은 사람
            self.close_connection = True

    def is_boss(self):
        """이 맥의 브라우저로 직접 들어온 발표자인가. 터널로 온 요청도 127.0.0.1에서 오므로 접속 주소로는 알 수 없다.
        중간에 누가 전달한 흔적이 하나라도 있으면 Host가 무엇이든 방문자다. 애매하면 방문자로 본다."""
        passed = any(k.lower().startswith(("cf-", "x-", "cdn-", "forwarded", "via", "true-client-ip", "ngrok", "tailscale")) for k in self.headers)
        return not passed and self.headers.get_all("Host") in ([f"127.0.0.1:{PORT}"], [f"localhost:{PORT}"])

    def ip(self):
        """요청 수를 셀 때만 쓰는 방문자의 인터넷 주소. 터널이 맨 끝에 덧붙인 값만 믿는다. 어디에도 남기지 않는다."""
        return self.headers.get("Cf-Connecting-Ip") or self.headers.get("X-Forwarded-For", "?").split(",")[-1].strip()

    def seat(self):
        """방문자의 자리. 없으면 None."""
        seats.knock(self.ip())
        for part in self.headers.get("Cookie", "").split(";"):
            name, _, value = part.strip().partition("=")
            if name == "seat" and seats.find(value):
                return value
        return None

    def body(self):
        """본문을 읽는다. 터널은 길이를 적지 않고 조각(chunked)으로 보내기도 한다."""
        big = guests.Refuse(413, "보낸 내용이 너무 깁니다.")
        try:
            if "chunked" in self.headers.get("Transfer-Encoding", "").lower():
                raw = b""
                while size := int(self.rfile.readline(20).split(b";")[0], 16):
                    if size < 0 or len(raw) + size > MAX_BODY:
                        raise big
                    raw += self.rfile.read(size)
                    self.rfile.readline(3)
            else:
                size = int(self.headers.get("Content-Length") or 0)
                if not 0 <= size <= MAX_BODY:
                    raise big
                raw = self.rfile.read(size)
            data = json.loads(raw or b"{}")
        except (ValueError, RecursionError):
            data = None
        if not isinstance(data, dict):
            raise guests.Refuse(400, "잘못된 요청입니다.")
        return data

    def state(self, seat, cookie=None):
        g = seats.game(seat) if seat else G
        if not g:
            raise guests.Refuse(410, "오래 쉬어서 하던 판이 사라졌습니다. 처음부터 다시 시작합니다.")
        with lock:
            data = clean(view(g))
        self.send(200, data, cookie=cookie)

    def answer(self, job):
        try:
            job()
        except guests.Refuse as e:
            self.send(e.code, {"error": str(e)})
        except Exception as e:
            if type(e) is ValueError:  # 게임 규칙에 어긋난 행동. 까닭을 알려 준다
                return self.send(400, {"error": str(e)})
            print(f"서버 오류: {type(e).__name__}: {e}", flush=True)  # 자세한 내용은 터미널에만 남긴다
            self.send(500, {"error": "서버에 문제가 생겼습니다. 잠시 뒤에 다시 해 주세요."})

    def do_GET(self):
        self.answer(self.get)

    def do_POST(self):
        self.answer(self.post)

    def get(self):
        boss, path = self.is_boss(), self.path.split("?")[0]
        seat = None if boss else self.seat()
        if path in FILES:
            name, kind = FILES[path]
            self.send(200, (HERE / "web" / name).read_bytes(), kind)
        elif path == "/api/trace":
            g = G if boss else seats.game(seat)
            if not g:
                raise guests.Refuse(410, "오래 쉬어서 하던 판이 사라졌습니다. 처음부터 다시 시작합니다.")
            with lock:
                data = clean(trace(g))
            self.send(200, data)
        elif path == "/api/ranking":
            if not boss and not seat:
                raise guests.Refuse(410, "오래 쉬어서 하던 판이 사라졌습니다. 처음부터 다시 시작합니다.")
            self.send(200, ranking(seat))
        elif path != "/api/state":
            self.send(404, {"error": "없는 주소입니다."})
        elif boss or seat:
            self.state(seat)
        else:  # 처음 온 방문자에게 새 판을 준다
            seat = seats.open(self.ip())
            g = new_game(seat=seat)
            print(f"방문자가 들어왔습니다. 지금 방문자 판 {len(seats.all)}개.", flush=True)
            self.state(seat, cookie=seat)
            background(prepare, g)

    def post(self):
        boss = self.is_boss()
        seat = None if boss else self.seat()
        # JSON만 받는다 (다른 웹사이트가 몰래 보내는 요청 차단)
        if self.headers.get("Content-Type") != "application/json":
            raise guests.Refuse(415, "JSON 요청만 받습니다.")
        body = self.body()
        if self.path not in ACTIONS:
            raise guests.Refuse(404, "없는 주소입니다.")
        if boss:
            ACTIONS[self.path](G, body)
        else:
            with seats.acting(seat, self.path):
                ACTIONS[self.path](seats.game(seat), body)
        self.state(seat)

    def log_message(self, *a):
        pass


def resume():
    """마지막으로 끝낸 하루가 있으면 그 정산 화면에서 이어 간다. 서버를 껐다 켜도 다음 날로 갈 수 있다."""
    global G
    logs = sorted(p for p in (HERE / "plays").glob("play_*.json") if not p.name.startswith("."))
    if not logs:
        return
    try:
        log = json.loads(logs[-1].read_text(encoding="utf-8"))
        g = new_game(log["day"], log["now"])
        g.update({k: log[k] for k in ("started", "heard", "questions", "reviews", "record")})
        for plan in g["reviews"]:  # 투자가 없던 때의 기록도 읽는다
            plan.setdefault("invest", None)
            plan.setdefault("invest_name", None)
            plan.setdefault("stockpile", False)
            plan.setdefault("meeting", [])
        g["trace"] = log.get("trace") or []
        g["day"]["deal"] = log.get("deal")  # 합의가 없던 때의 기록도 읽는다
        plan = g["reviews"][-1]
        g["result"] = game.settle(g["day"], g["now"], plan["promise"], plan["mode"], plan["invest"], plan["stockpile"])
        g["timeline"] = game.timeline(g["day"], g["result"])
        g["week"] = weigh(g)
        for row, old in zip((g["week"] or {}).get("scores", []), (log.get("week") or {}).get("scores", [])):
            row.update({k: old[k] for k in ("text", "source", "unknown")})
        for cut, old in zip((g["week"] or {}).get("ending", []), (log.get("week") or {}).get("ending") or [{}] * 4):
            cut.update({k: old.get(k) or v for k, v in (("text", cut["script"]), ("source", "script"), ("unknown", []))})  # 결말이 없던 때의 기록은 써 둔 말로 보여 준다
        g["farewell"] = log.get("farewell")
        g.update(talks=log.get("talks") or {}, advice=log.get("advice"), hired=log.get("hired"), fired=log.get("fired"), tomorrow=log.get("tomorrow"))  # 채용이 없던 때의 기록도 읽는다
        if not g["record"] or (g["week"] and not all(x["text"] for x in g["week"]["scores"])) or (g["week"] and not g["farewell"]):
            background(write_record, g)
        print(f"{log['day']}일차를 마친 곳에서 이어 갑니다.", flush=True)
    except (OSError, ValueError, KeyError, IndexError, TypeError) as e:
        print(f"지난 기록을 읽지 못해 처음부터 시작합니다: {type(e).__name__}", flush=True)
        new_game()


def warm_up(g):
    """큰 모델은 메모리에 올리는 데 1분쯤 걸리므로 켜자마자 미리 부른다.
    그동안 말을 걸면 기다리지 않고 대본이 나온다. 준비가 끝나면 첫 대사를 미리 만든다."""
    agents.warming = True
    agents.ready = agents.wake()
    print("AI 준비 완료. 부서장들이 기다립니다." if agents.ready else
          "AI 연결 실패, 대본으로 진행합니다. 연결되면 자동으로 AI로 돌아옵니다.", flush=True)
    agents.warming = False
    prepare(g)


if __name__ == "__main__":
    print(f"공장 문을 열었습니다: http://127.0.0.1:{PORT}  (AI: {agents.MODEL})", flush=True)
    new_game()
    resume()
    background(warm_up, G)
    background(agents.watch)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
