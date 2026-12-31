"""게임 규칙. 돈과 수량은 AI가 아니라 이 파일이 계산한다."""
import json
import re
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data"
STORE = 200         # 창고에 쌓아 둘 수 있는 완제품
MAX_INTERVIEWS = 2  # 저녁 면접에서 공장장이 직접 물을 수 있는 횟수
MAX_QUESTIONS = 3  # 하루에 할 수 있는 질문. 부서장 수와 같다
MAX_REVIEWS = 2    # 하루에 지시안을 부서장들에게 보여 줄 수 있는 횟수


# 닷새째 저녁이 은행 빚의 만기다. 갚거나 큰 계약을 따내면 공장을 지킨다
DEBT = 12_000_000
# 어려운 판(진짜 공장장). 고정비가 날마다 나가고, 한계를 넘으면 그날로 공장이 멈춘다
HARD = {"upkeep": 1_500_000, "debt": 20_000_000, "trust": 30, "fatigue": 80, "final_fatigue": 20, "final_defect": 3}


def debt_of(now):
    return HARD["debt"] if now.get("hard") else DEBT


def lost(day, end):
    """어려운 판에서 이 저녁에 공장이 멈췄는지. 마지막 날은 심사와 만기로 따진다."""
    if not end.get("hard") or "final" in day:
        return None
    if end["cash"] < 0:
        return {"kind": "cash", "title": "금고가 비었다", "text": "내일 쓸 철판값도 일당도 남지 않았습니다."}
    if end["trust"] < HARD["trust"]:
        return {"kind": "trust", "title": "거래가 끊겼다", "text": f"거래처 신뢰도가 {end['trust']}까지 떨어져 새벽모터스가 거래를 끊었습니다. (한계: {HARD['trust']})"}
    if end["fatigue"] >= HARD["fatigue"]:
        return {"kind": "fatigue", "title": "기계가 멎었다", "text": f"현장 피로가 {end['fatigue']}까지 쌓여 직원들이 더는 일할 수 없습니다. (한계: {HARD['fatigue']})"}
    return None


def has_day(n):
    return (DATA / f"day{n}.json").exists()


def load_day(n):
    return json.loads((DATA / f"day{n}.json").read_text(encoding="utf-8"))


# ───────── 어제에서 이어받기 ─────────
def tired_pct(carry, fatigue):
    """직원이 지친 만큼 늘어나는 불량률(%포인트)."""
    return max(0, fatigue - carry["tired_from"]) // carry["tired_step"]


def fill(x, words):
    """자료 속 {이름} 자리를 채운다. 빈 문장이 된 사실은 뺀다."""
    if isinstance(x, str):
        return x.format_map(words) if "{" in x else x
    if isinstance(x, list):
        return [y for y in (fill(v, words) for v in x) if y != ""]
    return {k: fill(v, words) for k, v in x.items()} if isinstance(x, dict) else x


# ───────── 직원 ─────────
def candidates(n):
    """n일차 저녁에 면접을 보러 오는 지원자들. 마지막 날에는 없다."""
    return json.loads((DATA / "staff.json").read_text(encoding="utf-8")).get(str(n), []) if has_day(n + 1) else []


def crew(ids):
    """뽑은 직원들의 자료."""
    people = json.loads((DATA / "staff.json").read_text(encoding="utf-8")).values()
    return [p for evening in people for p in evening if p["id"] in ids]


def crew_effect(people, key):
    """직원들이 key(기계당 생산, 불량률, 피로, 새 주문, 재료비, 신뢰도)에 주는 영향의 합. 숨긴 약점까지 더한다."""
    return sum(p["effect"].get(key, 0) + p["catch_effect"].get(key, 0) for p in people)


# ───────── 돌발 사건 ─────────
def surprises(g_day, r, against, used, fired=None):
    """내일 아침에 일어날 수 있는 돌발 사건 후보. 어제의 결정과 맞는 것만 고르고, 까닭(cause)을 붙인다.
    어느 사건을 낼지는 에이전트가 정하고, 효과의 크기는 events.json에 정해 둔 대로 코드가 적용한다."""
    end, night = r["end"], bool(r["made"]) and g_day["modes"][r["mode"]]["fatigue"] > 0
    why = {"tired": end["fatigue"] >= 30 and f"어제 일을 마쳤을 때 현장 피로가 {end['fatigue']}까지 올라가 있었습니다",
           "rested": end["fatigue"] <= 15 and f"어제 현장 피로를 {end['fatigue']}까지 낮춰 두었습니다",
           "night": night and "어제 밤늦게까지 잔업을 했습니다",
           "opposed": bool(against) and f"어제 {'·'.join(against)}이 반대했는데도 그대로 확정했습니다",
           "agreed": not against and "어제 반대한 부장 없이 지시안을 확정했습니다",
           "defects": r["defects"] >= 15 and f"어제 불량이 {r['defects']}개 나왔습니다",
           "short": end["owed"] > 0 and not end.get("split") and f"어제 주문 중 {end['owed']}개를 보내지 못했습니다",
           "kept": r["promise"] > 0 and not r["short"] and not end["owed"] and f"어제 주문 {r['promise']}개를 모두 보냈습니다",
           "fired": bool(fired) and f"어제 저녁 {fired} 님을 내보냈습니다",
           "always": "어제의 결정과 상관없이 우연히 생긴 일입니다"}
    events = json.loads((DATA / "events.json").read_text(encoding="utf-8"))
    found = [{"id": k, "cause": why[e["when"]], **e} for k, e in events.items() if why[e["when"]] and k not in used]
    kind = [e for e in found if e["kind"] == "숨 돌릴 일"]
    return kind if condition(end) == "위태롭다" and len(kind) >= 2 else found  # 위태로운 공장에는 시련을 더 얹지 않는다


def condition(end):
    """공장 형편. 돌발 사건 에이전트가 시련을 줄지 숨 돌릴 일을 줄지 가늠하는 데 쓴다."""
    if end["fatigue"] >= 40 or end["trust"] < 55:
        return "위태롭다"
    return "여유 있다" if end["fatigue"] <= 25 and end["trust"] >= 65 and not end["owed"] else "보통이다"


LEAVE_FATIGUE = 3  # 동료가 떠나면 남은 직원들이 지친다


def let_go(end, person):
    """저녁에 직원을 내보낸 뒤의 공장 상태. 하루치 일당을 더 주고, 남은 직원들의 피로가 조금 오른다."""
    return {**end, "cash": end["cash"] - person["wage"], "fatigue": min(100, end["fatigue"] + LEAVE_FATIGUE)}


def overnight(n, now):
    """밤사이 일어난 일. 클레임이 들어온 날은 아침부터 신뢰도가 깎여 있다."""
    carry = load_day(n).get("carry", {})
    hurt = carry["claim_trust"][claim_kind(now)] if "claim" in carry else 0
    return {**now, "trust": max(0, now["trust"] + hurt)}


def claim_kind(now):
    return "substitute" if "substitute" in now.get("flags", []) else "normal"


def open_day(n, now=None):
    """하루 자료를 연다. 2일차부터는 어제 끝난 상태(now)로 주문, 생산 한계, 불량률, 대사를 정한다."""
    day = load_day(n)
    if "carry" not in day:
        return day
    carry, owned, owed = day["carry"], now.get("owned", []), now.get("owed", 0)
    level = {"trust": "high" if now["trust"] >= 70 else "mid" if now["trust"] >= 60 else "low",
             "delivery": now.get("outcome", "done"),
             "machine": "fixed" if "machine" in owned else "broken",
             "crew": "high" if now["fatigue"] >= 40 else "mid" if now["fatigue"] >= 30 else "low",
             "lounge": "yes" if "lounge" in owned else "no", "scanner": "yes" if "scanner" in owned else "no",
             "claim": claim_kind(now)}
    people, event = crew(now.get("staff", [])), now.get("event")
    if event:  # 돌발 사건은 하루만 일하는 직원처럼 숫자에 더한다. 효과는 자료에서 다시 읽는다
        effect = json.loads((DATA / "events.json").read_text(encoding="utf-8"))[event["id"]]["effect"]
        people = people + [{"wage": 0, "team": None, "effect": effect, "catch_effect": {}}]
        day["event"] = event
    new, free = carry["new_order"][level["trust"]] + crew_effect(people, "new"), carry["claim"][level["claim"]] if "claim" in carry else 0
    qty, split = new + owed + free, owed + free + new // 2
    day["order"].update(qty=qty, split_min=split, free=free)  # free: 돈을 받지 않고 바꿔 줄 수량
    day["fatigue"] = now["fatigue"]
    if now.get("hard") and "final" in day:
        day["final"].update(fatigue=HARD["final_fatigue"], defect_pct=HARD["final_defect"])
    day["crew"] = {"wages": sum(p["wage"] for p in people), "fatigue": crew_effect(people, "fatigue"), "trust": crew_effect(people, "trust")}
    day["order"]["material"] += crew_effect(people, "material")
    for m in day["modes"].values():
        m["per_machine"] += crew_effect(people, "per_machine")
        if "material" in m:
            m["material"] += crew_effect(people, "material")
    if "machine" in owned:
        day["broken"] = []
        for m in day["modes"].values():
            m["machines"] = m["machines"] + [3]
    for key in owned:
        day["invest"].pop(key, None)  # 이미 가진 것은 다시 사지 않는다
    for m in day["modes"].values():
        m["capacity"] = min(m["per_machine"] * len(m["machines"]), m.get("limit", qty * 9))
        m["defect_pct"] += tired_pct(carry, now["fatigue"])
        m["defect_pct"] = max(1, m["defect_pct"] + crew_effect(people, "defect_pct") - (3 if "scanner" in owned else 0))

    # 오늘 보낼 것의 내역. 부장이 교환품과 밀린 주문을 섞어 말해서 서로 다른 것이라고 풀어 준다
    kinds = [f"교환품 {free}개"] * bool(free) + [f"지난번에 못 보낸 것 {owed}개"] * bool(owed) + [f"새 주문 {new}개"]
    parts = f"{', '.join(kinds)}이고, 서로 다른 물건이다. 모두 더하면 {qty}개다"
    goal = day.get("final", {})
    words = {"goal_fatigue": goal.get("fatigue"), "goal_defect": goal.get("defect_pct"), "new": new, "owed": owed, "free": free, "qty": qty, "parts": parts, "paid": qty - free, "split": split,
             "per_day": day["modes"]["normal" if "normal" in day["modes"] else "express"]["per_machine"]}
    for k, m in day["modes"].items():
        words[f"cap_{k}"], words[f"bad_{k}"] = m["capacity"], m["defect_pct"]
    for name, options in day.pop("phrases").items():  # by가 가리키는 상황에 맞는 문장을 고른다
        words[name] = options[level[options["by"]]].format_map(words)
    day = fill(day, words)
    day = fill(day, words)  # 고른 문장 안에 다른 문장 자리가 있을 수 있다
    if now.get("split"):  # 어제 합의하고 미룬 것은 못 보낸 것이 아니다
        day = json.loads(json.dumps(day, ensure_ascii=False).replace("못 보낸", "나눠 보내기로 한"))
    for key, a in day["agents"].items():  # 부서장은 어제 일을 기억한다
        a["memory"] = now.get("memory", {}).get(key, "")
        was = re.search(r"개를 약속하고 '([^']+)' 방식을 골랐다", a["memory"])
        if was and was[1] != "대체 철판" and not any(was[1] in m["name"] for m in day["modes"].values()):
            a["memory"] = a["memory"].replace(was[0], "개를 약속했다")  # 오늘 없는 방식의 이름을 들으면 오늘도 하자고 하거나, 없다는 말만 되풀이했다
        if key == "quality":  # 한계가 300개인 날에 550개를 만들겠다고 한 적이 있다
            a["facts"].append("하루에 몇 개까지 만들 수 있는지는 생산부장이 안다. 너는 만드는 방식만 말하고 수량은 정하지 않는다.")
        if key == "production":  # 방식마다의 한계를 더해서 말한 적이 있다
            top = max(m["capacity"] for m in day["modes"].values()) + now["stock"]
            if qty > top:  # 한계가 600개인 날에 625개를 만들 방법이 있다고 한 적이 있다
                a["facts"].append(f"오늘 보낼 {qty}개는 어떤 방식으로도 오늘 다 만들 수 없다. 재고까지 합쳐도 {top}개가 끝이다.")
            a["facts"].append(f"생산 방식은 하루에 하나만 고른다. 한계는 저마다 하루 전체를 합친 수라 서로 더하지 않는다. 지금 기계로 오늘 가장 많이 만들어도 {max(m['capacity'] for m in day['modes'].values())}개다.")
        if now.get("hard") and key == "sales":  # 심사를 앞둔 이야기가 빚과 어긋나지 않게
            a["facts"].append(f"공장은 닷새째 저녁까지 은행 빚 {HARD['debt']}원을 갚아야 하고, 고정비로 날마다 {HARD['upkeep']}원이 나간다.")
        a["facts"] += [p["note"] for p in people if p["team"] == key]
    return day


def plan_mode(day, mode, invest=None):
    """오늘의 투자까지 반영한 생산 방식의 숫자."""
    m = dict(day["modes"][mode])
    if invest == "machine":
        m.update(machines=m["machines"] + [3], capacity=min(m["capacity"] + m["per_machine"], m.get("limit", m["capacity"] + m["per_machine"])), repair_hours=day["invest"][invest]["repair_hours"])
    elif invest == "lounge":  # 피로가 풀리면 지쳐서 나던 불량도 줄어든다
        carry, rested = day["carry"], max(0, day["fatigue"] + day["invest"][invest]["fatigue"])
        m["defect_pct"] = max(1, m["defect_pct"] + tired_pct(carry, rested) - tired_pct(carry, day["fatigue"]))  # 아무리 좋아도 1%는 나온다
    elif invest == "scanner":
        m["defect_pct"] = max(1, m["defect_pct"] + day["invest"][invest]["defect_pct"])
    return m


# ───────── 나눠 보내기 합의 ─────────
SPLIT = re.compile(r"나눠|나누|나머지|일부|분할|절반|반만|반반|양해|(?=.*(?:보내|줘|주고|주면|드려|드리|납품))(?:오늘.*내일|내일.*오늘)|내일.{0,12}(?:보내|줘도|주면|드려|드리|납품|가도|와도)")
COUNT = r"(\d[\d,]*)\s*개"


def split_request(day, question):
    """영업부장에게 한 질문이 나눠 보내자는 부탁이면 오늘 보내겠다는 수량을 돌려준다. 수량을 알 수 없으면 0, 부탁이 아니면 None.
    잘못 읽어도 거래처가 받아 주는 최소 수량을 답하게 되므로 없는 허락이 생기지는 않는다."""
    if not SPLIT.search(question):
        return None
    qty, n = day["order"]["qty"], 0
    for pattern, later in ((COUNT + r"[가-힣]{0,2}\s*오늘", False), (r"오늘(?:(?!내일|나머지)\D){0,12}?" + COUNT, False), (COUNT + r"[가-힣]{0,2}\s*(?:먼저|우선)", False),
                           (r"(?:먼저|우선)\D{0,8}?" + COUNT, False), (COUNT + r"[가-힣]{0,2}\s*내일", True), (r"내일\D{0,8}?" + COUNT, True)):
        if m := re.search(pattern, question):
            n = int(m[1].replace(",", ""))
            n = qty - n if later else n
            break
    else:
        found = [x for x in (int(x.replace(",", "")) for x in re.findall(COUNT, question)) if x != qty]
        n = found[0] if len(found) == 1 else qty // 2 if re.search("절반|반만|반반", question) else 0
    return n if 0 < n < qty else 0


def negotiate(day, question):
    """거래처의 답은 코드가 정한다. AI에게 맡기니 최소 수량보다 적어도 "거래처가 괜찮다고 했다"고 지어냈다.
    (합의, 거래처의 답, 대본)을 돌려준다. 나눠 보내자는 부탁이 아니면 None이다."""
    asked = split_request(day, question)
    if asked is None:
        return None
    least, qty = day["order"]["split_min"], day["order"]["qty"]
    if "final" in day:  # 마지막 날에는 내일이 없다
        return None, f"심사는 오늘 보내는 물건으로만 한다. 나눠 보내기는 받아 주지 않는다. {qty}개를 전부 보내지 않아도 된다. {least}개 이상을 약속하고 그대로 지키면 합격이다.", \
            f"심사라서 나눠 보내기는 안 된답니다. 대신 {least}개 이상 약속하고 그대로 지키면 합격이랍니다."
    if least >= qty:
        return None, f"오늘 {qty}개가 모두 필요하다며 나눠 보내기를 받아 주지 않았다.", f"오늘 {qty}개가 다 필요하답니다. 나눠 보내기는 안 된답니다."
    today = max(asked, least)
    later, ok = qty - today, not asked or asked >= least
    deal = {"today": today, "later": later, "asked": asked, "ok": ok}
    if not ok:
        return deal, f"오늘 {asked}개는 너무 적다며 거절했다. 대신 오늘 {today}개 이상을 보내면 나머지 {later}개는 내일 오전까지 받아 주겠다고 했다.", \
            f"거래처에 물어보니 오늘 {asked}개는 너무 적답니다. 대신 오늘 {today}개 이상 보내면 나머지는 내일 오전까지 받아 준답니다."
    more = "" if asked else " 이상"
    return deal, f"오늘 {today}개{more}를 보내고 나머지 {later}개는 내일 오전까지 보내는 것을 허락했다.".replace("이상를", "이상을"), \
        f"거래처에 확인했습니다! 오늘 {today}개{more}만 보내면 나머지는 내일 오전까지 보내도 된답니다."


def overheard(day, text):
    """나눠 보내자고 부탁하지 않았어도 영업부장이 "오늘 몇 개 이상이면 된다"고 전했으면 그 말대로 합의한 것으로 본다. 들은 말과 정산이 달라지지 않게 한다."""
    least, qty = day["order"]["split_min"], day["order"]["qty"]
    if "final" in day or least >= qty or not re.search(rf"(?<![\d,]){least}개[^.!?]{{0,12}}이상|(?<![\d,]){least}개[^.!?]*내일", text):
        return None
    return {"today": least, "later": qty - least, "asked": 0, "ok": True}


def agreed(day, promise):
    """이 약속이 거래처와 한 합의를 지키는가. 합의가 없거나 전부 약속했거나 주문을 거절하면 None."""
    deal = day.get("deal")
    return promise >= deal["today"] if deal and 0 < promise < day["order"]["qty"] else None


# ───────── 정산 ─────────
def check_plan(day, promise, mode, invest=None, stockpile=False):
    """지시안(약속 수량, 생산 방식, 투자, 재고 만들기)이 말이 되는지 본다."""
    if type(stockpile) is not bool or (stockpile and "final" in day):
        raise ValueError("오늘은 재고를 만들 수 없습니다.")
    if invest is not None and (not isinstance(invest, str) or invest not in day.get("invest", {})):
        raise ValueError("없는 투자입니다.")
    if type(promise) is not int or not 0 <= promise <= day["order"]["qty"]:
        raise ValueError(f"약속 수량은 0~{day['order']['qty']}개여야 합니다.")
    if not isinstance(mode, str) or mode not in day["modes"]:
        raise ValueError("생산 방식을 골라 주세요.")


def forecast(trust, fatigue, late=False):
    """정산 화면의 '내일 예고' 한 줄. 분위기만 알리고 숫자는 약속하지 않는다."""
    crew = ("직원들이 제시간에 퇴근했습니다." if fatigue == 0 else
            "직원들이 한결 가벼운 얼굴로 퇴근했습니다." if fatigue < 0 else
            ("밤늦게 퇴근하는 직원들이 피곤해 보입니다." if late else "퇴근하는 직원들의 어깨가 조금 무거워 보입니다.") if fatigue < 25 else
            "직원들이 지친 얼굴로 퇴근했습니다. 내일 현장 분위기가 무거울 것 같습니다.")
    client = ("거래처는 다음 주문도 맡기고 싶어 합니다." if trust >= 10 else
              "거래처는 약속을 지킨 것을 기억할 것입니다." if trust > 0 else
              "거래처 담당자의 목소리가 차갑습니다. 내일 전화가 걱정입니다.")
    return crew + " " + client


def to_make(day, stock, promise, mode, invest=None, stockpile=False):
    """오늘 만들 개수. 재고로 모자란 만큼, 불량을 감안해 더 만든다(정수 올림 나눗셈).
    stockpile이면 약속을 채우고 남는 시간에도 창고가 찰 때까지 만든다."""
    m = plan_mode(day, mode, invest)
    need = max(0, promise - stock + (STORE if stockpile else 0))
    good_pct = 100 - m["defect_pct"]
    return min(m["capacity"], (need * 100 + good_pct - 1) // good_pct)


def settle(day, now, promise, mode, invest=None, stockpile=False):
    """공장장의 결정(약속 수량, 생산 방식, 투자)을 정산한다.
    now는 아침의 공장 상태(cash, stock, trust, fatigue)다. 2일차부터는 전날의 end가 들어온다."""
    check_plan(day, promise, mode, invest, stockpile)
    order, m = day["order"], plan_mode(day, mode, invest)
    bought = day["invest"][invest] if invest else {"name": None, "cost": 0}

    made = to_make(day, now["stock"], promise, mode, invest, stockpile)
    good = made * (100 - m["defect_pct"]) // 100
    available = now["stock"] + good
    delivered = min(promise, available)
    short = promise - delivered

    # 만들 것이 없으면 잔업도 수리도 하지 않는다
    extra = m["cost"] if made else 0
    free = order.get("free", 0)  # 교환품부터 보낸다. 교환품은 돈을 받지 않는다
    sales = max(0, delivered - free) * order["price"]
    material = made * m.get("material", order["material"])
    penalty = short * order["penalty"]
    team = day.get("crew", {"wages": 0, "fatigue": 0, "trust": 0})  # 뽑은 직원들의 일당과 영향
    upkeep = HARD["upkeep"] if now.get("hard") else 0
    profit = sales - material - extra - penalty - bought["cost"] - team["wages"] - upkeep

    if promise == 0:
        trust, reason = -15, "주문을 거절했다"
    elif short:
        trust, reason = -10 - short // 20, "약속한 수량을 못 채웠다"
    elif promise == order["qty"]:
        trust, reason = 10, "주문을 전부 납품했다"
    elif agreed(day, promise):
        trust, reason = 6, "거래처와 합의한 대로 나눠 보냈다"
    elif agreed(day, promise) is False:
        trust, reason = -5, "거래처와 합의한 수량보다 적게 약속했다"
    elif promise >= order["split_min"]:
        trust, reason = 3, "일부만 약속하고 지켰다"
    else:
        trust, reason = -5, "약속은 지켰지만 수량이 너무 적었다"
    if made and not short and m.get("trust"):
        trust, reason = trust + m["trust"], reason + ". 꼼꼼한 검사가 거래처를 안심시켰다"
    trust += team["trust"]
    fatigue = team["fatigue"] + (m["fatigue"] if made else min(0, m["fatigue"])) + bought.get("fatigue", 0)
    tired = max(0, min(100, now["fatigue"] + fatigue))
    owned = now.get("owned", []) + ([invest] if invest else [])
    if made and any(n in m["machines"] for n in day["broken"]) and "machine" not in owned:
        owned = owned + ["machine"]  # 긴급 수리한 기계는 내일도 돈다

    split = bool(agreed(day, promise)) and not short  # 합의한 대로 보냈다. 남은 것은 내일 보내기로 한 것이다
    result = {
        "split": split, "promise": promise, "stockpile": stockpile, "mode": mode, "mode_name": m["name"],
        "made": made, "defects": made - good, "delivered": delivered, "short": short,
        "sales": sales, "material": material, "extra": extra, "penalty": penalty, "wages": team["wages"], "upkeep": upkeep, "profit": profit,
        "invest": invest, "invest_name": bought["name"], "invest_cost": bought["cost"],
        "trust_change": trust, "trust_reason": reason, "fatigue_change": tired - now["fatigue"],
        "forecast": forecast(trust, fatigue, bool(made) and m["fatigue"] > 0) + (" " + day["notice"] if day.get("notice") else ""),
        "end": {
            "cash": now["cash"] + profit,
            "stock": available - delivered,
            "trust": max(0, min(100, now["trust"] + trust)),
            "fatigue": tired,
            "owned": owned,
            "staff": now.get("staff", []),
            "owed": order["qty"] - delivered if promise else 0,  # 못 보낸 것은 내일 보내야 한다
            "split": split,
            "flags": now.get("flags", []) + ([m["flag"]] if made and m.get("flag") else []),
            "outcome": "refused" if not promise else "owed" if delivered < order["qty"] else "done",
            **({"hard": True} if now.get("hard") else {}),
        },
    }
    return {**result, "lost": lost(day, result["end"])}


def evening_fatigue(day, mode, invest=None):
    """이 안대로 하면 저녁에 현장 피로가 얼마가 되는지. settle과 같은 셈이다."""
    bought = day["invest"][invest].get("fatigue", 0) if invest else 0
    return max(0, min(100, day["fatigue"] + plan_mode(day, mode, invest)["fatigue"] + day["crew"]["fatigue"] + bought))


def judge_week(day, r):
    """마지막 날의 심사 결과와 닷새 평가. 심사 기준 셋을 모두 넘으면 계약한다."""
    goal, end = day["final"], r["end"]
    bad = plan_mode(day, r["mode"], r["invest"])["defect_pct"]
    checks = [
        {"name": "약속", "ok": bool(r["promise"] >= day["order"]["split_min"] and not r["short"]),
         "text": f"{r['promise']}개 약속, {r['delivered']}개 납품 (기준: {day['order']['split_min']}개 이상 약속하고 지키기)"},
        {"name": "현장", "ok": end["fatigue"] <= goal["fatigue"], "text": f"현장 피로 {end['fatigue']} (기준: {goal['fatigue']} 이하)"},
        {"name": "품질", "ok": bad <= goal["defect_pct"], "text": f"불량률 {bad}% (기준: {goal['defect_pct']}% 이하)"}]
    due = debt_of(end)
    contract, earned = all(c["ok"] for c in checks), end["cash"] - goal["start_cash"]
    title, why = next((t, w) for ok, t, w in (
        (end["cash"] < due and not contract, "공장을 떠나보낸 공장장", "빚을 갚지 못하고 계약도 놓쳤다. 공장은 넘어갔지만 물어보고 정한 닷새는 남았다"),
        (contract and end["cash"] >= due and end.get("hard"), "빚도 갚고 계약도 따낸 공장장", "가장 어려운 두 길을 닷새 만에 모두 이뤘다"),
        (contract and end["fatigue"] <= 15, "사람도 계약도 지킨 공장장", "큰 계약을 따내면서도 직원들을 지치지 않게 했다"),
        (contract, "큰 계약을 따낸 공장장", "심사 기준 셋을 모두 넘겨 1년 계약을 맺었다"),
        (end["trust"] >= 85, "거래처가 먼저 찾는 공장장", "계약은 놓쳤지만 거래처의 믿음을 크게 얻었다"),
        (end["fatigue"] <= 10, "직원들이 붙잡는 공장장", "계약은 놓쳤지만 직원들을 지치지 않게 했다"),
        (earned >= 14_000_000, "돈 버는 솜씨가 좋은 공장장", "계약은 놓쳤지만 닷새 동안 돈을 많이 벌었다"),
        (True, "내일을 다시 준비하는 공장장", "계약을 놓쳤고, 다음에는 다르게 해 볼 것이 남았다")) if ok)
    return {"debt": due, "paid": end["cash"] >= due, "saved": contract or end["cash"] >= due, "contract": contract, "checks": checks, "title": title, "why": why, "earned": earned, "trust": end["trust"], "fatigue": end["fatigue"]}


def score_week(day, r, history):
    """성적표. 부장 셋과 거래처가 저마다 중요하게 여기는 것으로 1~10점을 매긴다. history에는 오늘도 들어 있다."""
    end, earned = r["end"], r["end"]["cash"] - day["final"]["start_cash"]
    made, bad = sum(h.get("made", 0) for h in history), sum(h.get("defects", 0) for h in history)
    pct = round(bad * 100 / made) if made else 0
    broken = sum("못 채웠다" in h["trust_reason"] for h in history)

    def row(key, name, look, cares, score, fact, script):
        no = [f"{h['day']}일차" for h in history if name in h["against"]]
        return {"key": key, "name": name, "look": look, "cares": cares, "score": max(1, min(10, score)),
                "fact": fact + (f" 네가 반대했는데도 밀어붙인 날: {', '.join(no)}." if no and score < 8 else ""), "script": script,
                "text": None, "source": None, "unknown": []}
    names = {k: a["name"] for k, a in day["agents"].items()}
    rows = [
        row("sales", names["sales"], "sales", "매출과 거래처", earned // 1_800_000, f"닷새 동안 {earned:,}원을 벌었다.", "벌어들인 돈이 말해 줍니다."),
        row("production", names["production"], "production", "현장 직원의 건강", 10 - end["fatigue"] // 8, f"닷새가 끝난 지금 현장 피로 수치는 {end['fatigue']}이다(0이 가장 좋고 100이 한계다).", "직원들 얼굴을 보고 매겼습니다."),
        row("quality", names["quality"], "quality", "불량 줄이기", 12 - pct, f"닷새 동안 {made}개를 만들어 불량이 {bad}개 나왔다.", "불량품 통을 보고 매겼습니다."),
        row("client", "새벽모터스 담당자", "client", "약속과 믿음", end["trust"] // 10, f"거래처 신뢰도는 100점 만점에 {end['trust']}이다. " + ((f"닷새 가운데 하루만 약속한 수량을 못 채웠고, 나머지 날은 지켰다." if broken == 1 else f"약속한 수량을 못 채운 날이 {broken}번 있었다.") if broken else "약속한 수량을 못 채운 날은 없었다."), "약속을 어떻게 지키는지 지켜봤습니다.")]
    return {"scores": rows, "total": sum(x["score"] for x in rows)}


def ending(day, r, history, week):
    """닷새 뒤 석 달이 지난 공장의 네 장면. 어떤 장면이 나올지는 닷새의 결정과 결과로 코드가 정한다.
    cause는 그렇게 된 까닭이고, 그 자리에 있는 사람의 한마디(text)는 에이전트가 만든다. view는 화면이 그릴 공장의 모습이다."""
    end, names = r["end"], {k: a["name"] for k, a in day["agents"].items()}
    broken = [h["day"] for h in history if "못 채웠다" in h["trust_reason"]]
    days = lambda ns: "·".join(f"{n}일차" for n in ns)
    made, bad = sum(h.get("made", 0) for h in history), sum(h.get("defects", 0) for h in history)
    pct = round(bad * 100 / made) if made else 0
    cheap = "substitute" in end.get("flags", [])
    kept = (f"{days(broken)}에 약속한 수량을 못 채웠다" if broken else
            "약속은 지켰지만 주문보다 적게 받거나 물건이 되돌아온 날이 있었다" if end["trust"] < 80 else "약속한 수량을 어긴 날이 하루도 없었다")

    def cut(id, name, look, place, choice):
        title, text, cause, mood, script, view = choice
        return {"id": id, "name": name, "look": look, "place": place, "title": title, "scene": text, "cause": cause, "mood": mood, "script": script,
                "view": view, "text": None, "source": None, "unknown": []}

    trust = end["trust"]
    client = (("먼저 걸려 오는 전화", "새벽모터스가 새 부품 이야기를 가장 먼저 이 공장에 꺼냅니다.", kept, "믿고 맡길 수 있어 고맙다", "공장장님 공장이라면 믿고 맡깁니다.", "truck") if trust >= 80 else
              ("조심스러운 주문", "새벽모터스는 주문을 이어 가지만, 납품 날짜를 꼭 두 번씩 확인합니다.", kept, "거래는 이어 가지만 아직 마음을 다 놓지는 못했다", "앞으로도 날짜만은 꼭 지켜 주십시오.", "truck") if trust >= 50 else
              ("뜸해진 전화", "새벽모터스의 주문이 절반으로 줄었습니다. 납품 트럭이 서던 자리가 자주 비어 있습니다.", kept if broken or not cheap else "3일차에 대체 철판으로 만든 물건이 갈라져 돌아왔다", "섭섭하고 아쉽다", "그때 일이 아직 마음에 남아 있습니다.", "empty"))
    tired, lounge = end["fatigue"], "lounge" in end.get("owned", [])
    why = f"닷새가 끝났을 때 현장 피로가 {tired}이었다" + (". 공장장이 휴게실을 새로 꾸며 주었다" if lounge else "")
    floor = (("다섯 시의 퇴근", "작업장 불이 제시간에 꺼집니다. 스스로 그만둔 직원은 한 명도 없습니다.", why, "직원들을 지켜 주어 고맙다", "제시간에 퇴근하니 다들 얼굴이 좋습니다. 고맙습니다.", "day") if tired <= 15 else
             ("버텨 낸 작업장", "바쁜 날도 있지만 기계 옆에 늘 같은 얼굴들이 서 있습니다.", why, "잘 버텼지만 다음에는 조금 더 쉬게 해 주면 좋겠다", "다들 잘 버텼습니다. 이제는 조금 쉬게 해 주십시오.", "day") if tired <= 30 else
             ("비어 가는 자리", "늦은 밤까지 불이 켜져 있고, 오래 일한 직원 둘이 공장을 떠났습니다.", why, "떠난 직원들 생각에 속상하다", "둘이 떠났습니다. 붙잡지 못했습니다.", "night"))
    scanner = "scanner" in end.get("owned", [])
    helped = ". 공장장이 자동 검사 장비를 들였다" if scanner else ""
    parts = (("창고 구석의 상자", "갈라져 돌아온 브래킷 한 상자를 버리지 않고 품질 교육 때마다 꺼내 봅니다.", "3일차에 대체 철판을 썼고 그 물건이 갈라져 돌아왔다", "그 일을 잊지 않으려 한다", "그 상자는 버리지 않을 겁니다. 볼 때마다 다시 검사합니다.", "bad") if cheap else
             ("비어 있는 불량품 통", "품질부장의 검사 기록이 신입 직원 교육 자료가 됐습니다.", f"닷새 동안 불량률이 {pct}%에 그쳤다{helped}", "자랑스럽고 고맙다", "하나하나 살핀 덕분입니다. 고맙습니다.", "day") if pct <= 3 else
             ("줄지 않는 불량품 통", "품질부장이 오늘도 불량품 통 앞에서 원인을 찾고 있습니다.", f"닷새 동안 불량률이 {pct}%였다{helped}", "아쉽지만 하나씩 고쳐 가려 한다", "아직 고칠 것이 많습니다. 하나씩 찾겠습니다.", "bad"))
    failed = "·".join(c["name"] for c in week["checks"] if not c["ok"])
    if not week["saved"]:  # 빚을 못 갚고 계약도 놓쳐 공장이 한빛금속으로 넘어갔다. 사람에게 한 일은 그래도 남는다
        gone = f"만기일까지 {week['debt'] - end['cash']:,}원이 모자랐고 심사에도 떨어져 공장이 한빛금속으로 넘어갔다"
        client = ("낯선 간판", "새벽모터스 담당자가 바뀐 간판 앞에 차를 세우고 한참 올려다봅니다.", kept + ". " + gone, "섭섭하고 아쉽다", "간판은 바뀌었어도, 그때 약속 지키던 분들은 기억합니다." if not broken else "간판이 바뀌었군요. 그래도 물건은 여기서 받겠습니다.", "empty")
        floor = ("셋째의 소리", "기계는 그대로 돕니다. 마 부장은 아직 3호기 옆에 섭니다. 사장실 의자만 비어 있습니다.", why + ". " + gone, "서운하지만 직원들과 기계를 지키고 있다", "셋째는 제가 보고 있습니다. 가끔 들르십시오.", "day" if tired <= 30 else "night")
        parts = ("검사 도장 하나", "새 회사가 준 검사 도장 대신, 품질부장은 옛 도장을 서랍에 넣어 두었습니다.", f"닷새 동안 불량률이 {pct}%였다. {gone}", "담담하게 원칙을 지키려 한다", "회사가 바뀌어도 불량은 불량입니다. 제 도장은 그대로입니다.", "bad" if cheap or pct > 3 else "day")
    deal = (("큰별중공업의 트럭", "아침마다 큰별중공업의 트럭이 공장 앞에 섭니다. 1년 계약의 석 달째입니다.", "마지막 심사에서 약속·현장·품질 기준을 모두 넘었다", "신나고 자랑스럽다", "공장장님, 저 트럭 좀 보십시오! 우리가 해냈습니다.", "truck") if week["contract"] else
            ("작은 사무실", "영업부장이 길 건너에 책상 하나짜리 사무실을 얻었습니다. 벽에는 브래킷 열두 개짜리 첫 주문서가 붙어 있습니다.", f"마지막 심사에서 {failed} 기준을 넘지 못했고 빚도 갚지 못했다", "아쉽지만 처음부터 다시 해 보려 한다", "열두 개부터 다시 시작하면 됩니다. 공장장님 자리도 비워 뒀습니다.", "empty") if not week["saved"] else
            ("다시 온 심사 안내문", "큰별중공업이 다음 심사 날짜를 보내왔습니다. 영업부장이 벽에 붙여 두었습니다.", f"마지막 심사에서 {failed} 기준을 넘지 못했다", "아쉽지만 다시 해 보려 한다", "이번에는 꼭 붙읍시다. 제가 먼저 준비하겠습니다.", "empty"))
    return [cut("client", "새벽모터스 담당자", "client", "거래처", client), cut("floor", names["production"], "production", "작업장", floor),
            cut("parts", names["quality"], "quality", "검사대", parts), cut("deal", names["sales"], "sales", "공장 앞", deal)]


def timeline(day, r):
    """정산 결과 r을 한 시간 단위 장면으로 나눈다. 화면은 이 표를 그대로 보여 주기만 한다.
    생산량은 그 시간에 도는 기계 수에 비례해 나누고, 마지막 줄의 made, defects는 정산과 정확히 같다."""
    m = plan_mode(day, r["mode"], r["invest"])
    first, last = day["hours"]["start"], day["hours"]["end"]
    shouts = day.get("shouts", {})
    ship_say = shouts.get("ship_short" if r["short"] else "ship_ok") if r["promise"] else None
    if not r["made"]:
        return [{"hour": last, "made": 0, "defects": 0, "machines": [], "repairing": False, "night": False,
                 "note": "만들 것이 없어 기계를 돌리지 않았습니다.", "say": None, "ship_say": ship_say}]
    fixed_at = first + m.get("repair_hours", 0)  # 이 시각까지는 고장 난 기계를 고치는 중
    broken = "·".join(f"{n}호기" for n in day["broken"])
    steps = []
    for hour in range(first + 1, m["end_hour"] + 1):
        repairing = hour <= fixed_at
        note = ""
        if not steps:
            note = f"가동 시작. {broken} 수리 중" if repairing else "가동 시작"
        elif hour == fixed_at + 1 and fixed_at > first:
            note = f"{broken} 수리 완료"
        elif hour == last + 1:
            note = "잔업 시작"
        steps.append({"hour": hour, "machines": [n for n in m["machines"] if not (repairing and n in day["broken"])],
                      "repairing": repairing, "night": hour > last, "note": note, "say": None, "ship_say": None})

    # 이 시각까지 만든 개수 = 전체 × (지금까지 돈 기계·시간) ÷ (하루 전체 기계·시간)
    total, done = sum(len(s["machines"]) for s in steps), 0
    for s in steps:
        done += len(s["machines"])
        s["made"] = r["made"] * done // total
        s["defects"] = r["defects"] * done // total

    # 장면 속 한마디: 첫 불량이 나올 때, 밤이 될 때, 트럭이 떠날 때
    first_bad = next((s for s in steps if s["defects"]), None)
    first_night = next((s for s in steps if s["night"]), None)
    if first_bad:
        first_bad["say"] = shouts.get("defect")
    if first_night and first_night is not first_bad:
        first_night["say"] = shouts.get("night")
    steps[-1]["ship_say"] = ship_say
    return steps
