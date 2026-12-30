"""역할 8개의 Agent. 말과 판단만 하고 계산은 하지 않는다."""
import difflib
import json
import os
import re
import threading
import time
import urllib.request

import game

OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434")
MODEL = os.environ.get("FACTORY_MODEL", "gemma3:4b")
STANCES = ("찬성", "조건부", "반대")
# 검토의 답 형식. 말을 먼저 쓰고 그 말에 맞는 판단을 고르게 한다
JUDGEMENT = {"type": "object", "required": ["text", "stance"],
             "properties": {"text": {"type": "string"}, "stance": {"type": "string", "enum": list(STANCES)}}}
SAY = {"type": "object", "required": ["text"], "properties": {"text": {"type": "string"}}}
UNITS = {"억": 100_000_000, "만": 10_000, "천": 1_000, "백": 100}
ready = False    # AI를 쓸 수 있는가. 꺼져 있으면 기다리지 않고 바로 대본으로 간다
late = False     # 바로 앞의 답이 너무 늦었는가. 한 번은 봐주고, 연달아 두 번이면 AI가 꺼진 것으로 본다
warming = False  # 켜자마자 모델을 메모리에 올리는 중
turn = threading.local()  # skip이 참이면 이 요청은 AI 차례를 얻지 못했다(guests.AiLine). 기다리지 않고 대본으로 간다


# ───────── AI 연결 ─────────
def check():
    """AI PC가 대답하는지 확인한다. 무선망이 잠깐 끊겨도 대본으로 넘어가지 않게 2초씩 두 번 묻는다."""
    for _ in range(2):
        try:
            with urllib.request.urlopen(f"{OLLAMA_URL}/api/version", timeout=2):
                return True
        except Exception:
            pass
    return False


def wake():
    """AI PC가 대답하고 모델이 메모리에 올라왔는지 실제로 한마디 시켜서 확인한다. 큰 모델은 1분쯤 걸린다."""
    try:
        if check():
            ask_llm("한국어로 답한다.", "안녕", timeout=180)
            return True
    except Exception:
        pass
    return False


def watch():
    """뒤에서 도는 감시. AI가 끊겨 있으면 10초마다 확인하고, 실제로 대답했을 때만 다시 AI를 쓴다."""
    global ready
    while True:
        time.sleep(10)
        if not ready and not warming:
            ready = wake()


def ask_llm(system, user, schema=None, timeout=20):
    body = {"model": MODEL, "stream": False, "think": False, "keep_alive": "30m",
            "options": {"temperature": 0.5, "num_predict": 300, "num_ctx": 4096},
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}
    if schema:
        body["format"] = schema
    req = urllib.request.Request(f"{OLLAMA_URL}/api/chat", json.dumps(body).encode(),
                                 {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        text = json.loads(r.read())["message"]["content"].strip()
    if not text:
        raise ValueError("AI가 빈 답을 보냈습니다.")
    return text


# ───────── 숫자 검사 ─────────
def _groups(text):
    """글에 나온 숫자를 묶음으로 읽는다. '323만 1,000'이나 '323만 1천'은 한 묶음 [3230000, 1000]이다."""
    groups, last_end, last_unit = [], -9, 1
    for m in re.finditer(r"(\d+(?:,\d{3})*(?:\.\d+)?)(억|만|천|백)?", text):
        unit = UNITS.get(m[2], 1)
        value = float(m[1].replace(",", "")) * unit
        if last_unit >= 10_000 and m.start() - last_end <= 1 and value < last_unit:
            groups[-1].append(value)  # 앞 숫자(만 단위)에 바로 이어지는 작은 숫자
        else:
            groups.append([value])
        last_end, last_unit = m.end(), unit
    return groups


def _name(value):
    return f"{value:.10g}"


def numbers(text):
    """글에 나온 숫자 모음. '2만'과 '20,000'은 같은 숫자로 본다."""
    return {_name(v) for g in _groups(text) for v in (sum(g), *g)}


def unknown_numbers(text, known):
    """text에 나온 숫자 중 자료(known)에 없는 것."""
    return sorted({_name(sum(g)) for g in _groups(text)
                   if _name(sum(g)) not in known and any(_name(v) not in known for v in g)})


# ───────── 말 시키기 ─────────
FOREIGN = re.compile("[\u3040-\u30ff\u4e00-\u9fff]|[a-z]{7,}")  # 일본어와 한자, 영어 낱말


# 역할마다 일부러 알려 주지 않은 것. 에이전트 기록 화면에 보인다
BLIND = {"sales": "생산 능력, 불량률, 직원 사정", "production": "단가, 위약금, 불량률", "quality": "주문 조건, 직원 사정",
         "recorder": "부장들의 속사정", "candidate": "공장 상황, 다른 지원자", "hr": "지원자의 숨긴 약점", "client": "공장 안의 사정", "director": "부장들의 속사정, 내일의 본 사건"}


def card(who, look, job, blind, *given):
    """에이전트 기록 한 장. given은 (이름, 내용) 또는 (이름, 내용, True). True는 공장장에게 숨긴 내용이다."""
    return {"who": who, "look": look, "job": job, "blind": BLIND[blind],
            "given": [{"label": g[0], "text": g[1], "secret": len(g) > 2 and g[2]} for g in given if g[1]]}


def speak(system, user, script, material, read=None, limit=220, schema=None, call=None, card=None, before=()):
    """AI에게 말을 시키고, 무엇을 받아 무엇을 말했고 어느 검사에 걸렸는지 적어 둔다(turn.log)."""
    tries, start = [], time.monotonic()
    out = _speak(system, user, script, material, read, limit, schema, call, tries, before)
    log = getattr(turn, "log", None)
    if log is not None and card:
        log.append({**card, "tries": tries, "source": out["source"], "text": out["text"], "seconds": round(time.monotonic() - start, 1),
                    **{k: out[k] for k in ("stance", "pick") if k in out}})
    return out


def _speak(system, user, script, material, read, limit, schema, call, tries, before):
    """AI에게 말을 시킨다.
    script: AI를 못 쓸 때 대신 내보낼 대본(dict). material: 숫자 검사의 기준이 되는 자료 글.
    read: AI의 답을 dict로 바꾸는 함수. 형식이 틀리면 None을, 사실과 어긋나면 무엇이 틀렸는지 글로 돌려준다(없으면 글 그대로 쓴다).
    자료에 없는 숫자나 틀린 형식이면 한 번 다시 시킨다. 숫자가 또 틀리면 unknown에 담아 화면에 표시하고,
    형식이 또 틀리면 대본으로 간다."""
    global ready, late
    fallback = {**script, "source": "script", "unknown": []}
    if not ready or getattr(turn, "skip", False):
        return fallback
    if not check():
        ready = False
        return fallback

    def note(problem):  # 이 답이 검사에서 어떻게 됐는지
        tries.append({"text": out["text"] if out else raw[:300], "problem": problem})
    known, prompt, out = numbers(material), user, None
    try:
        wrong = None
        for n in range(3):
            if n == 2 and not wrong:  # 사실과 어긋난 답만 세 번째 기회를 준다
                break
            raw = ask_llm(system, prompt, schema=schema or (JUDGEMENT if read else None))
            late = False
            out = read(raw) if read else {"text": raw}
            if isinstance(out, str):  # 형식은 맞지만 사실과 어긋난 답. 무엇이 틀렸는지 알려 주고 다시 시킨다
                wrong, out = out, None
                note(wrong)
                prompt = user + f"\n\n방금 답은 사실과 달랐다. {wrong}. 이 사실에 맞게 정해 준 JSON 형식으로 다시 답해라."
                continue
            if out is None:
                note("정해 준 형식이 아님")
                prompt = user + "\n\n방금 답은 형식이 틀렸다. 정해 준 JSON 형식으로만 다시 답해라."
                continue
            out["text"] = re.sub(r"\s*\n\s*[\d,]+원?\s*$", "", out["text"])  # 끝에 숫자만 덜렁 붙는 버릇을 지운다
            out["text"] = re.sub(r"^공장장,", "공장장님,", out["text"])
            out["text"] = re.sub(r"\s*之内(?:로|에)?", " 안에", out["text"])  # "오늘之内로"를 자주 말한다. 뜻이 분명하니 고쳐서 살린다
            out["text"] = re.sub(r"\s*さん", " 님", out["text"])  # 사람 이름 뒤에 가끔 붙는다
            out["text"] = re.sub(r"님\s*は", "님은", re.sub(r"씨\s*は", "씨는", out["text"]))  # "오하나 님は"라고 해서 추천이 대본으로 바뀐 적이 있다
            out["text"] = out["text"].replace("반값 이상", "절반 이상")  # 수량의 절반을 "반값"이라고 한 적이 있다
            if FOREIGN.search(out["text"]):  # 중국에서 만든 모델이라 가끔 한자가 섞인다
                note("한자나 외국어가 섞임")
                out, prompt = None, user + "\n\n방금 답에 한자나 외국어가 섞였다. 한글로만 다시 말해라."
                continue
            unknown = unknown_numbers(out["text"], known)
            if call and prompt == user and not any(name in out["text"] for name in call):  # 앞사람을 부르지 않으면 한 번만 다시 시킨다
                note("앞사람의 말을 받지 않음")
                prompt = user + f"\n\n방금 답은 앞사람의 말을 받지 않았다. '{call[-1]}님,'으로 시작해 그 말에 대꾸하고 네 판단을 다시 말해라."
                continue
            if prompt == user and any(difflib.SequenceMatcher(None, out["text"], x).ratio() > 0.6 for x in before):
                note("앞사람의 말을 되풀이함")
                prompt = user + "\n\n방금 답은 앞사람이 한 말과 거의 같았다. 네 부서의 사실을 들어 네 말로 다시 말해라."
                continue
            if not unknown and len(out["text"]) > limit and prompt == user:  # 두세 문장이면 150자 안팎이다
                note("너무 긺")
                prompt = user + "\n\n방금 답은 너무 길었다. 핵심만 두 문장으로 다시 말해라."
                continue
            note("자료에 없는 숫자: " + ", ".join(unknown) if unknown else None)
            if not unknown:
                break
            prompt = user + f"\n\n방금 답에 자료에 없는 숫자({', '.join(unknown)})가 있었다. 자료의 숫자만 써서 다시 말해라."
    except Exception as e:  # AI가 없어도 게임은 이어지게 하고, 화면에 '대본'으로 표시한다
        slow = isinstance(e, TimeoutError) or isinstance(getattr(e, "reason", None), TimeoutError)
        if slow and not late and check():  # 답 하나가 20초를 넘겨 그 뒤의 말까지 모두 대본이 된 적이 있다. PC가 대답하면 이 말만 대본으로 한다
            late = True
            tries.append({"text": "", "problem": "답이 너무 늦음"})
            return {**fallback, "error": f"{type(e).__name__}: {e}"}
        ready = late = False
        tries.append({"text": "", "problem": "AI 연결이 끊김"})
        return {**fallback, "error": f"{type(e).__name__}: {e}"}
    if out is None:
        return {**fallback, "error": "형식이 두 번 틀렸습니다."}
    return {**out, "source": "ai", "unknown": unknown}


def _today(day):
    return (day["story"] + "\n" + morning_news(day)).strip()


def _role(agent, story):
    return (f"너는 작은 부품 공장의 {agent['name']}이다. 목표: {agent['goal']} 말투: {agent['tone']}.\n"
            f"오늘 상황: {story}\n" + (f"어제 있었던 일(기억하고 있다가 어울릴 때 한마디 꺼낸다): {agent['memory']}\n" if agent.get("memory") else "") +
            f"네가 아는 사실:\n- " + "\n- ".join(agent["facts"]) +
            "\n규칙: 한국어 존댓말로 두세 문장만, 공장장에게 직접 말한다. 반말은 쓰지 않는다. 네 목표에 맞는 주장을 분명히 한다. "
            "다른 부서의 일이나 네가 모르는 일은 단정하지 않는다. 아는 사실에 없는 숫자는 만들지도 계산하지도 않는다. "
            "이름표나 따옴표, 지문은 쓰지 않는다.")


def known(day, key):
    """부장이 늘 받는 자료. 에이전트 기록에 적는다."""
    agent = day["agents"][key]
    return [("아는 사실", "\n".join(agent["facts"])), ("어제의 기억", agent.get("memory")), ("돌발 사건", morning_news(day).strip())]


DEFECT_EVENTS = {k for k, e in json.loads((game.DATA / "events.json").read_text(encoding="utf-8")).items() if "defect_pct" in e["effect"]}
WRONG_CAUSE = re.compile(r"(?:투자|수리|총무|근무표)[^.]{0,30}불량률[이은을도]?\s*1%포인트|불량률[이은을도]?\s*1%포인트[^.]{0,40}(?:투자|수리|총무|근무표)[^.]{0,12}(?:덕분|때문)")


def morning_news(day):
    """오늘의 돌발 사건을 다른 에이전트에게 알리는 한 줄. AI가 지은 이야기가 아니라 코드가 적용한 효과를 준다."""
    e = day.get("event")
    why = " 이 변화는 이 사건 때문이다. 오늘의 투자나 다른 직원 때문이 아니다." if e and e["id"] in DEFECT_EVENTS else ""  # 회의에서 셋 다 오늘의 투자 덕분이라고 한 적이 있다
    return f"오늘 아침의 돌발 사건: {e['about']}. {e['effect_text']}.{why}\n" if e else ""


# ───────── 1. 첫 대사 ─────────
def opinion(day, key, stock=0):
    """공장장이 다가와 말을 걸었을 때의 첫 대사. 자기 부서의 사실만 알고, 속사정은 받지 않는다."""
    agent = day["agents"][key]
    system = _role(agent, _today(day))
    user = "공장장이 네 자리로 걸어와 말을 걸었다. 오늘 약속할 수량과 생산 방식은 아직 아무것도 정해지지 않았다. 오늘 주문을 어떻게 해야 하는지 네 의견을 말해라."
    if key == "quality":  # 만들 수 없는 수량을 만들겠다고 한 적이 있다
        user += " 몇 개를 만들지는 말하지 말고 어떤 방식으로 만들지만 말한다."
    want = day.get("invest", {}).get(agent.get("wants"))
    if want:  # 바라는 투자를 거꾸로 "필요 없다"고 말하는 일이 있어 한 번 더 짚어 준다
        user += f" 끝에는 오늘의 투자로 '{want['name']}'을 해 달라고 부탁해라."
    read = None
    if key == "quality":
        user += '\nJSON으로만 답한다: {"text": "공장장에게 하는 말"}'

        def read(raw):  # 지시만으로는 "300개와 350개를 합쳐 550개"처럼 수량을 잘못 더하는 말이 줄지 않았다. 돌아온 교환품 수는 말해도 된다
            try:
                text = json.loads(raw)["text"].strip()
            except (ValueError, KeyError, TypeError, AttributeError):
                text = raw
            said = {n for n in re.findall(r"([\d,]+)\s*개(?!월)", text)} - {str(day["order"].get("free", 0))}
            return "몇 개를 만들지는 네가 정할 일이 아니다. 개수는 하나도 말하지 않는다" if said else off_yesterday(day, key, text) or ({"text": text} if text else None)
    if key == "production" and day["order"]["qty"] > (by_five(day, stock, None) if day.get("carry") else max(m["capacity"] for m in day["modes"].values()) + stock):
        user += '\nJSON으로만 답한다: {"text": "공장장에게 하는 말"}'

        def read(raw):
            try:
                text = json.loads(raw)["text"].strip()
            except (ValueError, KeyError, TypeError, AttributeError):
                text = raw
            if re.search(r"잔업[을은]?\s*(?:선택|고를)[^.]{0,4} 수 없", text) and any(m["fatigue"] > 0 for m in day["modes"].values()):
                return "오늘도 잔업을 고를 수 있다. 바라지 않는다면 왜 바라지 않는지를 말한다"
            return off_total(day, stock, text) or off_day_shift(day, stock, text) or off_yesterday(day, key, text) or ({"text": text} if text else None)
    return speak(system, user, {"text": agent["script"]}, system + user, read, schema=SAY if read else None, card=card(agent["name"], key, "첫 대사", key, *known(day, key)))


# ───────── 2. 질문에 답하기 ─────────
def script_answer(agent, question):
    """대본 모드의 답. 질문에 핵심어가 있으면 그 답을, 없으면 모른다고 하고 질문 횟수를 쓰지 않는다."""
    for a in agent["script_answers"]:
        if any(word in question for word in a["words"]):
            return {"text": a["text"], "counted": True, "revealed": a.get("secret", False)}
    return {"text": "그건 제가 잘 모릅니다.", "counted": False, "revealed": False}


def answer(day, key, question, heard):
    """공장장의 질문에 답한다. 이때만 속사정을 받는다. heard는 공장장이 지금까지 들은 부서장들의 말이다.
    질문에만 나온 숫자는 자료로 치지 않는다."""
    agent = day["agents"][key]
    talk = "\n".join(f"{h['name']}: {h['text']}" for h in heard) or "(없음)"
    system = _role(agent, _today(day)) + (
        f"\n먼저 꺼내지 않은 속사정: {agent['secret']}\n공장장의 질문이 이 속사정과 관련 있으면 솔직하게 털어놓는다. "
        "관련 없으면 질문에만 답한다. 모르는 것은 모른다고 한다. "
        "공장장이 새로운 허락이나 약속을 부탁하면, 네가 아는 사실에 없는 것은 되었다고 말하지 않는다. 이 자리에서 정할 수 없다고 솔직하게 말한다.")
    heard_part = f"공장장이 지금까지 들은 말:\n{talk}"
    called = game.negotiate(day, question) if key == "sales" else None
    if called:  # 나눠 보내자는 부탁. 거래처의 답은 코드가 정하고 영업부장은 전하기만 한다
        deal, reply, line = called
        need = day["order"]["split_min"] if not deal else deal["today"]

        def read(raw):  # 거래처의 답에 나온 수량이 들어 있어야 한다. 거절당한 수량을 된다고 말하면 받지 않는다
            try:
                text = json.loads(raw)["text"].strip()
            except (ValueError, KeyError, TypeError, AttributeError):
                return None
            wrong = deal and not deal["ok"] and re.search(rf"{deal['asked']}개[^.!?]{{0,15}}(?:괜찮|(?<!불)가능|(?<!안 )(?:된다|됩니다|된답)|허락(?! *하지)|오케이)", text)
            if "final" in day:  # 전부 보내지 않아도 된다는 답을 듣고도 전부 보내야 한다고 우긴 적이 있다
                wrong = re.search(r"(?:전부|모두|다) (?:보내|납품해|채워)야", text)
            return {"text": text} if _name(need) in numbers(text) and not wrong else None
        user = (f"공장장의 질문: {question}\n\n방금 거래처에 전화해서 들은 답: {reply}\n"
                "이 답을 공장장에게 네 말투로 두 문장 안에 전해라. 거래처의 답을 바꾸거나 보태지 않는다. 공장장이 말한 수량과 거래처가 말한 수량을 섞지 않는다.\n"
                'JSON으로만 답한다: {"text": "공장장에게 하는 말"}')
        out = speak(system, user, {"text": line}, system + user, read, schema=SAY,
                    card=card(agent["name"], key, "거래처와 협의", key, ("공장장의 부탁", question), ("거래처의 답 (코드가 정함)", reply), *known(day, key), ("속사정", agent["secret"], True)))
        return {**out, "counted": True, "revealed": True, "deal": deal}
    script = script_answer(agent, question)
    out = speak(system, f"{heard_part}\n\n공장장의 질문: {question}", {"text": script["text"]}, system + heard_part,
                card=card(agent["name"], key, "질문에 답하기", key, *known(day, key), ("속사정", agent["secret"], True), ("공장장이 들은 다른 말", talk), ("공장장의 질문", question)))
    if key == "sales" and not day.get("deal") and (deal := game.overheard(day, out["text"])):
        out["deal"] = deal
    if out["source"] == "ai":  # AI는 속사정을 받은 채로 답했으므로 꺼낸 것으로 본다
        return {**out, "counted": True, "revealed": True}
    return {**out, "counted": script["counted"], "revealed": script["revealed"]}


# ───────── 3. 지시안 검토 ─────────
def read_judgement(raw):
    """AI가 보낸 JSON에서 판단(stance)과 말(text)을 꺼낸다. 형식이 틀리면 None."""
    try:
        data = json.loads(raw)
        stance, text = data["stance"], data["text"].strip()
    except (ValueError, KeyError, TypeError, AttributeError):
        return None
    return {"stance": stance, "text": text} if stance in STANCES and text else None


def script_review(day, key, promise, mode, stock, invest=None):
    """대본 모드의 판단. 지시안에 따라 규칙으로 정한다."""
    order, m, kept = day["order"], game.plan_mode(day, mode, invest), game.agreed(day, promise)
    if key == "sales" and kept is not None:
        return ({"stance": "찬성", "text": f"거래처와 합의한 대로네요. 내일 보낼 {order['qty'] - promise}개만 잊지 않으시면 됩니다."} if kept else
                {"stance": "반대", "text": f"거래처와 합의한 것은 {day['deal']['today']}개입니다. 이러면 제가 거짓말한 사람이 됩니다."})
    if day.get("carry"):  # 2일차부터는 투자도 본다
        return script_review_invest(day, key, promise, m, stock, invest)
    if key == "sales":
        if promise == order["qty"]:
            return {"stance": "찬성", "text": "전량 약속, 좋습니다! 이대로 가면 거래처가 우리를 다시 볼 겁니다."}
        if promise >= order["split_min"]:
            return {"stance": "조건부", "text": "다 못 받는 건 아쉽습니다. 그래도 미리 양해를 구하면 거래는 지킬 수 있습니다."}
        return {"stance": "반대", "text": "그 수량으로는 거래처 얼굴을 못 봅니다. 더 받으셔야 합니다."}
    if key == "production":
        if promise > m["capacity"] + stock:
            return {"stance": "반대", "text": "그 방식으로는 그 수량을 못 만듭니다. 약속을 줄이든 방식을 바꾸든 하셔야 합니다."}
        if m["fatigue"] >= 25:
            return {"stance": "반대", "text": "수리에 잔업까지 하면 직원들이 못 버팁니다. 저는 반대입니다."}
        if m["fatigue"] > 0:
            return {"stance": "조건부", "text": "잔업은 되긴 합니다. 다만 오늘 하루로 끝내 주십시오."}
        return {"stance": "찬성", "text": "정상 가동이면 현장은 문제없습니다."}
    if m["defect_pct"] <= 2:
        return {"stance": "찬성", "text": "서두르지 않는 계획이라 품질은 지킬 수 있습니다."}
    if m["defect_pct"] <= 5:
        return {"stance": "조건부", "text": "잔업하면 불량이 늘어납니다. 그만큼 덜 나온다고 보고 약속하셔야 합니다."}
    return {"stance": "반대", "text": "수리 직후에 밤까지 돌리면 불량이 가장 많이 나옵니다. 권하지 않습니다."}


def script_review_invest(day, key, promise, m, stock, invest):
    """2일차부터의 대본 판단. 생산·품질부장은 방식마다 정해 둔 생각(mood)을 따르고, 부탁을 들어주면 반대가 누그러진다."""
    order, agent = day["order"], day["agents"][key]
    says, mine = agent["script_review"], bool(invest) and invest == agent["wants"]
    if key == "sales":
        stance = "찬성" if promise >= order["qty"] else "조건부" if promise * 2 >= order["qty"] else "반대"
    elif key == "production" and promise > m["capacity"] + stock:
        return {"stance": "반대", "text": says["못 만듦"]}
    else:
        stance = m["mood"][key]
        if stance == "반대" and mine:
            return {"stance": "조건부", "text": says["조건부"]}
    return {"stance": stance, "text": says[stance] + (" " + says["부탁"] if mine else "")}


def check_plan(day, key, promise, mode, stock, invest=None, stockpile=False):
    """판단에 필요한 사실을 코드가 미리 계산해 준다. 부서마다 자기가 볼 수 있는 것만 받는다."""
    order, m = day["order"]["qty"], game.plan_mode(day, mode, invest)
    fixing = [f"{n}호기" for n in day["broken"] if n in m["machines"]]
    idle = [f"{n}호기" for n in day["broken"] if n not in m["machines"]]
    work = ("밤까지 잔업한다" if m["fatigue"] > 0 else "잔업 없이 제시간에 끝난다") + \
           (f". {'·'.join(fixing)}를 긴급 수리해서 바로 돌린다" if fixing else f". 긴급 수리는 하지 않는다. 고장 난 {'·'.join(idle)}는 고치지 않고 세워 둔다" if idle else ". 긴급 수리는 하지 않는다")
    money = ["오늘은 고를 투자가 남아 있지 않다. 네 부탁을 새로 들어준 것은 없다."] if day.get("carry") and not day.get("invest") and key != "sales" and m["fatigue"] > 0 else []  # 잔업이 없으면 투자를 따질 까닭이 없다. 알려 주니 그것을 핑계로 반대했다
    if day.get("invest"):  # 투자: 네가 바라던 것인지 알려 준다
        items, want = day["invest"], day["agents"][key]["wants"]
        money = [f"공장장이 네 부탁을 들어주었다. 네가 바라던 '{items[want]['name']}'에 오늘 투자한다." if invest == want else
                 (f"오늘은 '{items[invest]['name']}'에 투자한다. " if invest else "오늘은 아무 데도 투자하지 않는다. ") +
                 (f"네가 바라던 '{items[want]['name']}'에는 투자하지 않는다." if want in items else "")]
    if key == "sales":
        if day.get("invest") and invest != want:
            money = []  # 투자가 서운하다고 수량 판단까지 바꾸지 않게, 부탁을 들어줬을 때만 알린다
        if "final" in day:
            money = money + ["전부 보내야만 합격한다고 단정하지 않는다."]
    if key != "production" and promise > m["capacity"] + stock:  # 한계는 모르게 두되, 된다고 장담하지 않게 한다
        money = money + ["이 수량을 오늘 다 만들 수 있는지는 생산부장이 안다. 네가 만들 수 있다고 장담하지 않는다."]
    if key != "sales" and promise < order and m["fatigue"] <= 0 and not game.agreed(day, promise):  # 영업부장의 조건을 따라 말한 적이 있다
        money = money + ["수량을 줄인 것은 공장장이 정했고, 거래처에 양해를 구하는 일은 영업부장이 한다. 네 조건으로 삼지 않는다."]
    if key == "sales":
        if promise >= order:
            return ["주문 수량을 전부 약속하는 안이다. 모자란 것이 없으니 거래처에 양해를 구할 일도 없다. 약속한 수량을 못 채우면 위약금을 문다."] + money
        kept = game.agreed(day, promise)
        if kept is not None:
            return [f"거래처와 이미 합의했다. 오늘 {day['deal']['today']}개 이상을 보내면 나머지는 내일 오전까지 받아 준다. " +
                    (f"이 안은 합의를 지킨다. 남는 {order - promise}개는 내일 보내면 되고, 더 구할 양해는 없다." if kept else f"이 안은 {promise}개라서 합의를 어긴다.")] + money
        half = "절반 이상이다" if promise * 2 >= order else "절반이 안 된다"
        return [f"주문 {order}개 가운데 {promise}개만 약속하는 안이다. 주문보다 {order - promise}개 적고, 주문의 {promise * 100 // order}%다. {half}. 모자란 {order - promise}개는 오늘 보내지 않는다."] + money
    if day.get("carry"):
        work = f"생산 방식은 '{m['name']}'이다. {work}"
        if any(v.get("flag") == "substitute" for v in day["modes"].values()):
            work += ". 대체 철판을 쓴다" if m.get("flag") else ". 대체 철판은 쓰지 않고 늘 쓰던 철판으로만 만든다"
    if key == "production":
        can = m["capacity"] + stock
        return [f"재고까지 합쳐 최대 {can}개라서, 약속한 {promise}개를 만들 수 {'있다' if promise <= can else f'없다. {promise - can}개가 모자란다. 이 방식의 한계라서 오늘 더 만들 방법은 없다'}.", work + "."] + \
               ([f"지금 현장 피로는 {day['fatigue']}로 낮은 편이다."] if day.get("carry") and day["fatigue"] < 20 else []) + \
               ([f"이 안대로 하면 저녁 현장 피로는 {game.evening_fatigue(day, mode, invest)}이 된다. 계산이 끝난 확실한 값이다."] if "final" in day else []) + \
               (["약속한 수량을 채운 뒤에는 남는 시간에 재고를 더 만든다. 끝나는 시각과 직원들의 피로는 그대로다."] if stockpile else []) + money
    return [work + "."] + money


def judge_of(day, key, promise):
    """부장의 판단 기준. 거래처와 합의한 뒤에는 영업부장이 그 합의를 지키는지로 판단한다."""
    kept = game.agreed(day, promise) if key == "sales" else None
    return day["agents"][key]["judge"] if kept is None else "거래처와 한 합의를 지키는지만 본다. " + ("이 안은 합의를 지키므로 찬성." if kept else "이 안은 합의한 수량보다 적으므로 반대.")


def plan_text(day, key, promise, mode, stock, invest, stockpile):
    """상황판의 지시안을 글로. 생산 한계는 생산부장에게만 준다. 다른 부장에게 주니 남의 일까지 판단했다."""
    m = game.plan_mode(day, mode, invest)
    left = day["order"]["qty"] - promise
    plan = ((f"주문 {day['order']['qty']}개 중 {promise}개 약속" if key == "sales" or not left or game.agreed(day, promise) else f"오늘 {promise}개를 보내기로 약속") + (f"(나머지 {left}개는 거래처와 합의해 내일 보낸다)" if game.agreed(day, promise) else f"(모자란 {left}개)" if left and key == "sales" else "") + f", 생산 방식 '{m['name']}'({m['desc']}, " + (f"재고까지 합쳐 최대 {m['capacity'] + stock}개까지 보낼 수 있다, " if key == "production" else "") +
            f"추가 비용 {m['cost']:,}원)" + (f", 오늘의 투자 '{day['invest'][invest]['name']}'" if invest else "") + (", 남는 시간에는 재고를 더 만든다" if stockpile else "") + f". 지금 완제품 재고 {stock}개.")
    if any(v.get("flag") == "substitute" for v in day["modes"].values()) and not m.get("flag"):  # '철판 급송'을 대체 철판으로 착각한다
        plan += " 이 안은 늘 쓰던 철판만 쓴다. 대체 철판은 이 안과 상관없으니 말하지 않는다."
    return plan


TIRED = re.compile(r"피로[^.,]{0,12}(?:이미|한계에|넘었|심각|심한|과도)|이미[^.,]{0,12}(?:한계|과도|지쳐|지친)")
SURE = re.compile(r"충분히 (?:가능|만들|완료|보낼)|(?:무리 없이|문제없이) (?:만들|생산|완료|완성|처리)|(?:완성|완료|달성|만들|생산|처리)할? 수 있(?:습|어|는 가능|으니|을 것|다는 점에서)|(?:처리|완료|달성|생산|납품) 가능(?:합|하니|하므로|하며|하고|해)|현실과도? 맞아")


NO_NIGHT = re.compile(r"잔업 (?:없이|안 하고)도?[^.]{0,30}(?:수 있(?:습|어|으니|고|을 것)|가능(?:합|하니|하므로|하며|하고|해)|충분(?:합|히))")
ALL_DONE = re.compile(r"(?:만들|완료|생산|맞추|맞출|보낼|보내|달성|처리|채우)[^.]{0,12}(?:방법은|수 있(?:는|습|어|으니|고)|가능(?:합|하니|하므로|하며|하고|해)|려면)|야만 가능")


def by_five(day, stock, invest):
    """잔업 없이 오늘 보낼 수 있는 가장 많은 수량. 오늘 하는 투자까지 셈한다."""
    plans = [game.plan_mode(day, k, invest) for k in day["modes"]]
    return max([m["capacity"] for m in plans if m["fatigue"] <= 0] or [0]) + stock


def off_total(day, stock, text):
    """생산부장의 첫 대사가 오늘 다 만들 수 없는 주문을 다 만들 방법이 있다고 하면 무엇이 틀렸는지 돌려준다."""
    qty, top = day["order"]["qty"], max(m["capacity"] for m in day["modes"].values()) + stock
    if qty > top and any(re.search(rf"(?<!\d){qty}개", x) and ALL_DONE.search(x) and not re.search("없|불가|못|무리|안 됩|어렵", x) for x in re.split(r"[.!?]\s*", text)):
        return f"오늘은 어떤 방식으로도 {qty}개를 다 만들 수 없다. 재고까지 합쳐도 {top}개가 끝이다. {qty}개를 만들 방법이 있다고 말하지 않는다"
    return None


def off_day_shift(day, stock, text):
    """잔업 없이는 다 만들 수 없는 주문을 정상 가동으로 다 만든다고 하면 무엇이 틀렸는지 돌려준다. 한계가 510개인데 550개가 된다고 한 적이 있다."""
    qty, top = day["order"]["qty"], max(by_five(day, stock, i) for i in [None, *day.get("invest", {})])
    if qty > top and any(re.search(rf"(?<!\d){qty}개", x) and re.search("정상 가동|여유 가동|잔업 없이", x) and re.search("충분|수 있|가능|됩니다|맞출|채울", x) and not re.search("없습|없어|없으|불가|못|무리|안 됩|어렵|모자|부족", x) for x in re.split(r"[.,!?]\s*", text)):
        return f"잔업 없이는 재고까지 합쳐 {top}개가 끝이다. 정상 가동으로 {qty}개를 다 만들 수 있다고 말하지 않는다"
    return None


WAYS = r"여유 가동|정상 가동|검사 가동|철판 급송|대체 철판|있는 철판만|긴급 수리|잔업(?! ?없|을? 안)"
DID = re.compile(rf"어제(?:처럼|와)[^.,!?]{{0,12}}?({WAYS})|어제(?:(?!오늘|지금)[^.,!?]){{0,40}}?({WAYS})(?:(?!오늘|지금)[^.,!?]){{0,20}}(?:었|았|했|셨|였|처리|완수|완료)|({WAYS})[은는을를]? 어제[^.,!?]{{0,8}}했")
SKIP_CHECK = re.compile(r"(?:담당자|거래처|새벽모터스|심사단|큰별중공업)[^.!?]*검사(?:는|도|를)?\s*(?:안|않|없이|생략|면제|건너)")


USE_SUB = re.compile(r"대체 철판(?:으로|을|를)[^.!?]{0,12}?(?:대응|채우|보충|만들|생산|처리|사용|쓰|쓸|써|활용)[^.,!?]{0,12}")


def off_steel(day, m, text):
    """대체 철판을 쓰지 않는 안인데 섞어 쓰자고 하면 무엇이 틀렸는지 돌려준다. '철판 급송'에서 모자란 50개를 대체 철판으로 만들자고 한 적이 있다."""
    if not any(v.get("flag") == "substitute" for v in day["modes"].values()):  # 다음 날 "어제 대체 철판을 썼다"고 하는 것은 맞는 말이다
        return None
    if m.get("flag") != "substitute" and any(not re.search("않|안 쓰|없|아니|말고|대신|바꾸|바꿔", hit) for hit in USE_SUB.findall(text)):
        return f"이 안의 생산 방식은 '{m['name']}'이고 늘 쓰던 철판만 쓴다. 하루에 두 방식을 섞을 수 없다. 대체 철판 이야기는 빼고 이 안의 수량과 방식만 말한다"
    return None


def yesterday(day, key):
    """어제 고른 생산 방식의 이름. 1일차에는 없다."""
    m = re.search(r"'([^']+)' 방식을 골랐다", day["agents"][key].get("memory") or "")
    return m and m[1]


def off_yesterday(day, key, text):
    """어제의 생산 방식을 다른 이름으로 말하면 무엇이 틀렸는지 돌려준다. '정상 가동'이던 날을 '여유 가동'이었다고 한 적이 있다."""
    was = yesterday(day, key)
    if was and any(not any(w in was for w in hit if w) for hit in DID.findall(text)):
        return f"어제의 생산 방식은 '{was}'이었다. 어제 다른 방식으로 만들었다고 말하지 않는다"
    return None


GONE = re.compile(r"(?:이미|벌써)[^.,!?]{0,8}(?:근무[를가]? ?(?:마쳤|마친|끝났|끝낸|끝난)|일[을이] ?(?:마쳤|끝났)|퇴근했|퇴근한|다 끝났)")


def off_fact(day, key, promise, can, text, after=None, early=None):
    """부장의 말이 코드가 아는 사실과 어긋나면 무엇이 틀렸는지 돌려준다. 의견에는 손대지 않는다."""
    if day.get("carry") and day["fatigue"] < 20 and TIRED.search(text):
        return f"지금 현장 피로는 {day['fatigue']}로 낮은 편이다. 직원들이 이미 지쳤다고 말하지 않는다"
    if GONE.search(text):  # 아침 회의에서 "직원들이 이미 근무를 마쳤다"고 한 적이 있다. 뒷사람도 받아 말했다
        return "지금은 하루를 시작하는 아침이다. 직원들은 이제 일을 시작한다. 이미 근무를 마쳤거나 퇴근했다고 말하지 않는다"
    if re.search(r"네가 (?:바라|부탁)|너의 ", text):  # 지시문의 말을 그대로 옮긴 적이 있다
        return "네 말투로 하는 존댓말이다. 자기를 '네가'라고 부르지 않는다"
    if "약속을 어겼다" in day["agents"][key].get("memory", "") and any("어제" in x and re.search(r"위약금[^.]{0,14}(?:않았|없었|없이|안 냈)", x) for x in re.split(r"[.!?]\s*", text)):
        return "어제는 약속보다 모자라게 보내 위약금을 냈다. 위약금이 없었다고 말하지 않는다"
    if key == "sales" and SKIP_CHECK.search(text):  # 담당자가 "검사도 안 하겠다"고 했다며 지어낸 적이 있다
        return "거래처는 검사를 안 하겠다고 말한 적이 없다. 거래처가 하지 않은 말을 했다고 하지 않는다"
    if key == "sales" and promise < day.get("order", {}).get("qty", 0) and (late_part := re.search(r"양해.{0,30}?(오늘[^.!?]*(?:보내|완료|처리|출하|출고|납품|생산)[^.!?]*)", text)) and not re.search(rf"않|못|약속|{promise}개", late_part[1]):  # 양해를 구한 것까지 오늘 보내겠다고 한 적이 있다
        return f"오늘 보내는 것은 {promise}개뿐이다. 모자란 {day['order']['qty'] - promise}개는 오늘 보내지 않고 거래처에 양해만 구한다"
    if key == "sales" and promise * 2 >= day.get("order", {}).get("qty", 0) and re.search(r"절반 이상[을이]?\s*(?:약속하지|보내지|되지|채우지)[^.]{0,3}(?:않|못)|절반(?:도|이) (?:안|못)", text):
        return f"{promise}개는 주문의 절반 이상이다. 절반이 안 된다고 말하지 않는다"
    if wrong := off_yesterday(day, key, text):
        return wrong
    e = day.get("event")
    if e and e["id"] in DEFECT_EVENTS and WRONG_CAUSE.search(text):
        return f"{e['effect_text']}. 까닭은 오늘 아침의 일이다: {e['about']}. 투자나 다른 직원 때문이라고 말하지 않는다"
    if early is not None and promise > early and NO_NIGHT.search(text):  # 회의에서 자기 조건을 내세우다 한계를 잊은 적이 있다
        return f"잔업 없이는 재고까지 합쳐 {early}개가 끝이라 약속한 {promise}개를 오늘 다 만들 수 없다. 잔업 없이도 된다고 말하지 않는다"
    if key != "production" and promise > can and SURE.search(text):
        return "이 수량을 다 만들 수 있는지는 생산부장이 안다. 네가 만들 수 있다거나 가능하다고 말하지 않는다. 판단은 네 판단 기준대로 한다"
    if after is not None and "final" in day and after <= day["final"]["fatigue"] and re.search(rf"{day['final']['fatigue']}(?:[을를이]?\s*(?:넘|초과)| 이하[^.]{{0,30}}(?:조건|기준)[을를]?\s*(?:넘|어기|못))", text):
        return f"이 안대로 해도 저녁 현장 피로는 {after}라서 {day['final']['fatigue']}을 넘지 않는다"
    return None


def review(day, key, promise, mode, stock, earlier, told, invest=None, stockpile=False):
    """상황판의 지시안을 스스로 판단한다(찬성/조건부/반대).
    earlier는 앞에서 말한 부서장들의 판단, told는 이 부서장이 속사정을 이미 질문으로 털어놓았는지다."""
    agent, plan = day["agents"][key], plan_text(day, key, promise, mode, stock, invest, stockpile)
    checked = "\n- ".join(check_plan(day, key, promise, mode, stock, invest, stockpile))
    before = "\n".join(f"- {e['name']} [{e['stance']}]: {e['text']}" for e in earlier) or "(네가 처음 말한다)"
    system = _role(agent, _today(day))
    if told:
        system += f"\n네가 공장장에게 이미 털어놓은 속사정: {agent['secret']}"
    user = (f"공장장이 상황판에 올린 지시안: {plan}\n확인된 사실:\n- {checked}\n"
            f"앞에서 나온 판단:\n{before}\n\n네 판단 기준: {judge_of(day, key, promise)}\n"
            "이 지시안을 네 판단 기준으로 판단해라. 앞사람을 따라가지 않는다. "
            + (f"말은 앞에서 말한 사람을 부르며 시작한다. 그 사람 말의 한 대목에 맞서거나 맞장구친 다음 네 판단을 말한다. "
               f"예: \"{earlier[-1]['name']}님, 그 말씀은 현장 사정을 모르시는 겁니다.\" \"{earlier[-1]['name']}님 말씀에 저도 같은 생각입니다.\" " if earlier else "") +
            "마음에 들면 찬성, 조건을 달아 따르면 조건부, 받아들일 수 없으면 반대다. "
            "말에는 찬성·조건부 같은 낱말이나 판단 기준을 그대로 옮기지 말고, 회의에서 말하듯 네 말투로 말해라.\n"
            'JSON으로만 답한다: {"text": "공장장에게 하는 말. 짧은 존댓말 한두 문장", "stance": "찬성" 또는 "조건부" 또는 "반대"}')
    script = script_review(day, key, promise, mode, stock, invest)
    agreed = [e["name"] for e in earlier if e["stance"] == "찬성"]
    if script["stance"] == "반대" and agreed:  # 대본도 앞사람과 부딪히는 것이 보이게
        script["text"] = f"{agreed[0]}과는 생각이 다릅니다. " + script["text"]

    m = game.plan_mode(day, mode, invest)
    can, after = m["capacity"] + stock, game.evening_fatigue(day, mode, invest) if day.get("carry") else None

    def read(raw):  # 판단은 Agent의 몫이지만, 만들 수 없는 수량에 생산부장이 된다고 하는 것은 사실이 틀린 것이다
        out = read_judgement(raw)
        if out and key == "production" and promise > can and out["stance"] != "반대":
            return f"약속한 {promise}개는 만들 수 없다. 최대 {can}개다. 판단 기준에 따라 반대해야 한다"
        if out and key != "sales" and promise <= can and m["fatigue"] <= 0 and out["stance"] == "반대" and "잔업" in out["text"]:
            return "이 안은 이미 잔업 없이 제시간에 끝난다. 잔업은 반대하는 까닭이 될 수 없다"
        return ((off_steel(day, m, out["text"]) or off_fact(day, key, promise, can, out["text"], after, by_five(day, stock, invest))) if out else None) or out
    return speak(system, user, script, system + user, read, call=[e["name"] for e in earlier], before=[e["text"] for e in earlier],
                 card=card(agent["name"], key, "지시안 판단", key, ("지시안", plan), ("코드가 확인한 사실", checked.replace("\n- ", "\n")), ("앞사람의 판단", before if earlier else ""),
                           ("판단 기준", judge_of(day, key, promise)), *known(day, key), ("털어놓은 속사정", agent["secret"] if told else "")))


# ───────── 부장 회의 ─────────
def rival(key, opinions, said):
    """회의에서 맞설 상대. 판단이 나와 가장 다른 사람이고, 비기면 아직 지목받지 않은 사람이다."""
    mine = next(o for o in opinions if o["key"] == key)
    apart = [o for o in opinions if o["stance"] != mine["stance"]]
    hit = [x["to"] for x in said]
    return max(apart, key=lambda o: (abs(STANCES.index(o["stance"]) - STANCES.index(mine["stance"])), o["name"] not in hit), default=None)


def offer(day, key, promise, mode, stock, stance, invest=None):
    """회의에서 내놓을 조건 (뜻, 대본 문장). 맡겨 두니 자기 입장과 반대되는 조건을 지어내서 코드가 정한다."""
    order, m = day["order"]["qty"], game.plan_mode(day, mode, invest)
    can, late = m["capacity"] + stock, m["fatigue"] > 0
    if key == "sales":
        if game.agreed(day, promise):
            return f"내일 보낼 {order - promise}개만 꼭 챙겨 주면 거래처는 네가 책임지겠다", f"내일 보낼 {order - promise}개만 꼭 챙겨 주시면 거래처는 제가 책임지겠습니다."
        if promise < order:
            return ("약속을 더 늘려 주면 따르겠다", "약속을 조금만 더 늘려 주시면 따르겠습니다.") if stance == "반대" else \
                   (f"모자란 {order - promise}개는 네가 거래처에 미리 양해를 구하겠다", f"모자란 {order - promise}개는 제가 거래처에 미리 말해 두겠습니다.")
        return "전부 보내기만 하면 다음 주문은 네가 책임지고 따 오겠다", "전부 보내 주시면 다음 주문은 제가 책임지겠습니다."
    if key == "production":
        if promise > can:
            return f"약속을 {can}개 아래로 줄이면 따르겠다", f"약속을 {can}개 아래로 줄여 주시면 따르겠습니다."
        return ("잔업 없는 방식으로 바꾸면 따르겠다", "잔업 없는 방식으로 바꿔 주시면 따르겠습니다.") if late else \
               ("제시간에 퇴근하는 것만 지켜 주면 현장은 네가 책임지겠다", "제시간에 퇴근만 시켜 주시면 현장은 제가 책임지겠습니다.")
    if m.get("flag") == "substitute":
        return "늘 쓰던 철판으로 바꾸면 따르겠다", "늘 쓰던 철판으로 바꿔 주시면 따르겠습니다."
    if late:
        return "잔업 없이 천천히 만드는 방식으로 바꾸면 따르겠다", "잔업 없이 천천히 만들게 해 주시면 따르겠습니다."
    if "inspect" in day["modes"] and mode != "inspect":
        return "하나하나 살피는 '검사 가동'으로 바꾸면 따르겠다", "검사 가동으로 바꿔 주시면 따르겠습니다."
    return "지금처럼 서두르지 않는 것만 지켜 주면 품질은 네가 책임지겠다", "지금처럼 서두르지만 않으면 품질은 제가 책임지겠습니다."


def rebut(day, key, promise, mode, stock, opinions, said, told, invest=None, stockpile=False):
    """부장 회의. 판단이 갈렸을 때 한 번씩 맞선다. 누구에게 맞설지는 코드가 고르고,
    상대의 말을 듣고 자기 판단을 지킬지 한 걸음 물러설지는 Agent가 정한다."""
    agent, foe, mine = day["agents"][key], rival(key, opinions, said), next(o for o in opinions if o["key"] == key)
    if not foe:  # 모두 같은 판단이면 회의가 열리지 않는다
        raise ValueError("의견이 갈리지 않았습니다.")
    a, b = STANCES.index(mine["stance"]), STANCES.index(foe["stance"])
    choices = [mine["stance"], STANCES[a + (1 if b > a else -1)]]  # 상대 쪽으로 한 걸음까지만
    plan = plan_text(day, key, promise, mode, stock, invest, stockpile)
    facts = check_plan(day, key, promise, mode, stock, invest, stockpile)
    if key == "sales":  # 앞에서 한계를 듣고도 "전부 만들 수 있다"고 우긴 적이 있다
        facts.append("몇 개까지 만들 수 있는지는 생산부장이 한 말이 맞다. 너는 거래처와 매출만 근거로 든다.")
        facts.append("거래처가 한 말은 여기 적힌 것이 전부다. 거래처나 담당자가 다른 약속이나 허락을 해 주었다고 말하지 않는다.")
    if was := yesterday(day, key):
        facts.append(f"어제의 생산 방식은 '{was}'이었다.")
    want, line = offer(day, key, promise, mode, stock, mine["stance"], invest)
    first = "\n".join(f"- {o['name']} [{o['stance']}]: {o['text']}" for o in opinions)
    talk = "\n".join(f"- {x['name']}이 {x['to']}에게: {x['text']}" for x in said)
    system = _role(agent, _today(day)) + (f"\n네가 공장장에게 이미 털어놓은 속사정: {agent['secret']}" if told else "")
    user = (f"공장장이 상황판에 올린 지시안: {plan}\n확인된 사실:\n- " + "\n- ".join(facts) + f"\n처음 판단:\n{first}\n" + (f"회의에서 나온 말:\n{talk}\n" if talk else "") +
            f"\n네 판단 기준: {judge_of(day, key, promise)}\n의견이 갈려 부장 회의가 열렸다. 네 처음 판단은 '{mine['stance']}'이다. {foe['name']}에게 맞서라.\n"
            f"짧은 존댓말 두 문장으로 말한다. 첫 문장은 '{foe['name']}님,'으로 시작해 그 사람 말의 한 대목을 짚고, 네가 아는 사실 하나를 들어 맞선다. "
            f"둘째 문장에서는 네 조건을 네 말투로 말한다. 네 조건: {want}. 다른 조건은 만들지 않는다. 처음 판단 때 한 말이나 남이 한 말을 되풀이하지 않는다. "
            f"네 판단 기준에 비추어 생각이 그대로면 '{choices[0]}', 상대의 말을 받아들여 한 걸음 물러서면 '{choices[1]}'을 고른다. 말과 판단의 뜻이 서로 맞아야 한다. "
            "말에는 찬성·조건부 같은 낱말을 쓰지 않는다.\n"
            f'JSON으로만 답한다: {{"text": "{foe["name"]}에게 하는 말", "stance": "{choices[0]}" 또는 "{choices[1]}"}}')

    def read(raw):
        out = read_judgement(raw)
        if not out or out["stance"] not in choices:
            return None
        return off_steel(day, game.plan_mode(day, mode, invest), out["text"]) or off_fact(day, key, promise, game.plan_mode(day, mode, invest)["capacity"] + stock, out["text"], game.evening_fatigue(day, mode, invest) if day.get("carry") else None, by_five(day, stock, invest)) or out

    schema = {**JUDGEMENT, "properties": {"text": {"type": "string"}, "stance": {"type": "string", "enum": choices}}}
    script = {"text": f"{foe['name']}님, 말씀은 알겠습니다. {line}", "stance": mine["stance"]}
    out = speak(system, user, script, system + user, read, schema=schema, call=[foe["name"]], before=[x["text"] for x in said],
                card=card(agent["name"], key, "부장 회의", key, ("맞설 상대 (코드가 고름)", f"{foe['name']} [{foe['stance']}]: {foe['text']}"), ("자기 처음 판단", f"[{mine['stance']}] {mine['text']}"), ("내놓을 조건 (코드가 정함)", want),
                          ("회의에서 나온 말", talk), ("코드가 확인한 사실", "\n".join(facts)), ("판단 기준", judge_of(day, key, promise)), ("아는 사실", "\n".join(agent["facts"])), ("털어놓은 속사정", agent["secret"] if told else "")))
    return {**out, "to": foe["name"], "before": mine["stance"]}


# ───────── 4. 공장 일지 ─────────
def _money(n):
    """손해를 "-120만 원을 벌었다"고 말하지 않게 풀어서 준다."""
    return f"{-n:,}원 손해" if n < 0 else f"{n:,}원 이익"


def _order(day):
    """돌발 사건으로 주문이 바뀐 날, AI가 바뀐 수량을 또 더하지 않도록 일러 준다."""
    return "주문 수량에는 돌발 사건으로 바뀐 것까지 이미 들어 있으니 더하거나 빼지 않는다.\n" if day.get("event") else ""


def plain(text):
    """일지의 말끝을 '-다'로 맞춘다. 한 일지에 '-습니다'와 '-다'를 섞어 쓸 때가 있다."""
    text = re.sub(r"보입니다(?=[.\s]|$)", "보인다", text)
    text = re.sub(r"여깁니다(?=[.\s]|$)", "여긴다", text)
    text = re.sub(r"(?<=[개원%익해])입니다(?=[.\s]|$)", "이다", text)
    text = re.sub(r"(?<=[시각])합니다(?=[.\s]|$)", "한다", text)
    return re.sub(r"([가-힣])습니다(?=[.\s]|$)", lambda m: m[1] + "다" if (ord(m[1]) - 0xAC00) % 28 == 20 else m[0], text)  # 20은 받침 ㅆ


def record(day, r, against):
    """하루가 끝난 뒤 공장 일지를 쓴다. 정산이 끝난 숫자와, 검토에서 반대한 부서장 이름(against)만 받는다."""
    m = game.plan_mode(day, r["mode"], r["invest"])
    idle = [f"{n}호기" for n in day["broken"] if n not in m["machines"] or not r["made"]]
    # 교환품은 AI에게 말하지 않는다. 내역을 주면 수량을 섞거나 적자의 까닭을 지어냈다. 그 문장은 코드가 써서 가운데에 넣는다
    swapped = min(r["delivered"], day["order"].get("free", 0))
    swap = f"보낸 {r['delivered']}개 가운데 {swapped}개는 돈을 받지 않는 교환품이었다." if swapped else ""
    pct = round(r["defects"] * 100 / r["made"]) if r["made"] else 0
    facts = (f"결정: {r['promise']}개 약속, {r['mode_name']}({m['desc']})\n"
             f"지시안 검토: {'·'.join(against) + '이 반대했지만 공장장은 그대로 확정했다' if against else '반대한 부서장 없이 확정했다'}\n"
             f"고장 난 기계: {'·'.join(idle) + '는 고치지 않아 하루 종일 멈춰 있었음. 오늘 돌린 기계는 ' + ('·'.join(f'{n}호기' for n in m['machines']) if r['made'] else '없음') if idle else '수리해서 돌림' if day['broken'] else '없음'}\n"
             + (f"투자: {r['invest_name'] or '하지 않음'}\n" if day.get("carry") else "") +
             (f"오늘 아침의 돌발 사건: {day['event']['about']}.\n" if day.get("event") else "") + _order(day) +
             f"새로 만든 것 {r['made']}개, 그중 불량 {r['defects']}개" + (f"(불량률 {pct}%, {'낮은 편' if pct < 3 else '보통' if pct < 6 else '높은 편'})" if r["made"] else "") + "\n" +
             # 모자란 날에도 "완수했다"고 쓸 때가 있어 결과를 말로 못 박는다
             ("주문을 거절해 아무것도 보내지 않았다.\n" if not r["promise"] else
              f"약속을 지키지 못했다. 약속한 {r['promise']}개 가운데 {r['delivered']}개만 보냈고 {r['short']}개는 보내지 못했다.\n" if r["short"] else f"약속한 {r['promise']}개를 모두 보냈다.\n") +
             (f"나머지 {r['end']['owed']}개는 거래처와 합의해 내일 보낸다.\n" if r.get("split") else "") +
             (f"약속한 수량 말고도 재고를 더 만들어 창고에 {r['end']['stock']}개가 남았다. 다음에 보낼 수 있다.\n" if r.get("stockpile") and r["end"]["stock"] else "") +
             f"오늘 손익: {_money(r['profit'])}\n"
             f"거래처 신뢰도 {r['trust_change']:+d} ({r['trust_reason']})\n현장 피로 {day.get('fatigue', r['end']['fatigue'] - r['fatigue_change'])}에서 {r['end']['fatigue']}(으)로 바뀜")
    # 무엇을 중요하게 여겼는지는 코드가 결정에서 읽어 낸다. 맡겨 두면 약속을 어긴 날에도 "약속을 중시한다"고 평했다
    if r["short"]:
        cares = ("주문을 많이 받아 내는 것" if m["fatigue"] > 0 else "직원들이 쉬는 것" if m["fatigue"] < 0 else
                 "재료비를 아끼는 것" if m.get("flag") == "substitute" else "직원들을 무리시키지 않는 것")
    else:
        cares = ("감당하지 못할 주문은 받지 않는 것" if not r["promise"] else "거래처가 기다리는 수량을 빠짐없이 보내는 것" if r["promise"] == day["order"]["qty"] else
                 "직원들이 쉬는 것" if m["fatigue"] < 0 else "거래처에 미리 솔직하게 말하는 것" if r.get("split") else "지킬 수 있는 만큼만 약속하는 것")
    facts += f"\n오늘의 선택에서 드러난 생각: 공장장은 {cares}을 중요하게 여긴다."
    system = ("너는 공장의 일지를 쓰는 기록 담당이다. 한국어로 쓰고 '-다'로 끝낸다. 비유는 쓰지 않는다. 주어진 숫자만 쓰고 새로 계산하지 않는다. "
              "주어지지 않은 일이나 까닭은 지어내지 않는다. 약속한 수량은 '약속한 수량'이라고만 쓰고 '새 주문'이라고 부르지 않는다.\n"
              "result에는 오늘의 결정과 결과를 두 문장으로 쓴다. 약속한 수량과 보낸 수량, 손익을 넣는다. 무엇 때문인지는 쓰지 않는다.\n"
              "view에는 '오늘의 선택에서 드러난 생각'을 그대로 살려, 공장장이 어떤 사람인지 쉬운 말 한 문장으로 쓴다. 숫자는 쓰지 않는다.")
    script = (f"공장장은 {r['promise']}개를 약속하고 '{r['mode_name']}'을 골랐다. "
              f"{r['delivered']}개를 납품했고 손익은 {r['profit']:,}원이다. {r['trust_reason']}.")
    if against:
        script += f" {'·'.join(against)}의 반대는 듣지 않았다."

    def read(raw):
        try:
            data = json.loads(raw)
            result, view = (" ".join(data[k].split()) for k in ("result", "view"))
        except (ValueError, KeyError, TypeError, AttributeError):
            return None
        if r["made"] != r["delivered"] and re.search(rf"(?<!\d){r['delivered']}개[만를]?\s*(?:새로 |모두 )?(?:생산|만들)", result):  # 만든 수와 보낸 수를 섞은 적이 있다
            return f"새로 만든 것은 {r['made']}개이고 보낸 것은 {r['delivered']}개다. {r['delivered']}개를 만들었다고 쓰지 않는다"
        if "실수" in result:  # 돌발 사건을 모자란 까닭으로 지어낸 적이 있다
            return "수량이 모자란 까닭을 직원의 실수라고 쓰지 않는다. 무엇 때문인지는 쓰지 않는다"
        return {"text": plain(f"{result}\n{view}")} if result and view else None

    schema = {"type": "object", "required": ["result", "view"], "properties": {"result": {"type": "string"}, "view": {"type": "string"}}}
    out = speak(system, facts, {"text": script}, system + facts, read, schema=schema,
                card=card("기록 담당", "recorder", "공장 일지", "recorder", ("정산이 끝난 사실", facts), ("코드가 대신 쓰는 문장", swap)))
    result, _, view = out["text"].partition("\n")
    return {**out, "text": " ".join(x for x in (result, swap, view) if x)}


# ───────── 5. 닷새 총평 ─────────
def farewell(day, history, week):
    """마지막 날이 끝난 뒤 닷새를 돌아보는 총평. 어느 날을 짚을지와 공장장 유형은 코드가 정하고, AI는 말만 한다."""
    def tell(h):  # 총평에 꼭 필요한 것만 준다. 투자나 반대까지 주면 한 문장에 섞어 앞뒤가 안 맞는 말을 했다
        why = h["trust_reason"].split(".")[0]
        kept = ("주문을 거절했다" if not h["promise"] else f"약속한 {h['promise']}개를 다 채우지 못했다" if "못 채웠다" in why else
                f"약속한 {h['promise']}개를 모두 보냈다")
        return f"{h['day']}일차. '{h['mode_name']}' 방식을 골랐다. {kept}. 그날은 {_money(h['profit'])}을 봤다"
    best = max(history, key=lambda h: h["profit"])
    worst = min((h for h in history if h is not best), key=lambda h: h["profit"], default=None)
    failed = "·".join(c["name"] for c in week["checks"] if not c["ok"])
    # 심사 결과는 코드가 말한다. AI에게 맡기니 넘지 못한 기준의 이름을 바꿔 말할 때가 있었다
    verdict = "마지막 심사에서는 기준 셋을 모두 넘어 큰 계약을 맺으셨습니다." if week["contract"] else f"마지막 심사에서는 {failed} 기준을 넘지 못해 큰 계약을 놓쳤습니다."
    system = ("너는 공장의 일지를 써 온 기록 담당이다. 떠나는 공장장에게 직접 말하듯 존댓말로 두 문장을 쓴다. "
              "순서: 가장 많이 번 날, 그다음 가장 적게 벌었거나 손해가 컸던 날. 받은 내용만 말하고 새로운 평가나 까닭을 덧붙이지 않는다. "
              "'첫째 날', '둘째 날', '셋째 날', '넷째 날', '다섯째 날'로 부른다. 주어진 숫자만 쓰고 새로 계산하지 않는다. 인사말은 쓰지 않는다.\n"
              "두 문장 모두 그날의 손익을 숫자로 말한다. JSON으로만 답한다: {\"text\": \"두 문장\"}")
    user = (f"가장 많이 번 날: {tell(best)}.\n" + (f"{'가장 손해가 컸던 날' if worst['profit'] < 0 else '가장 적게 번 날'}: {tell(worst)}.\n" if worst else ""))
    script = f"{best['day']}일차에 {_money(best['profit'])}으로 가장 많이 버셨습니다." + (f" {worst['day']}일차에는 {_money(worst['profit'])}이었습니다." if worst else "")

    def read(raw):  # 말투 예시를 베껴 없는 까닭을 말한 적이 있어, 두 날과 두 손익이 모두 들어 있는지 본다
        try:
            text = json.loads(raw)["text"].strip()
        except (ValueError, KeyError, TypeError, AttributeError):
            return None
        said, order = numbers(text), ("첫째", "둘째", "셋째", "넷째", "다섯째")
        right = all(_name(abs(h["profit"])) in said and (order[h["day"] - 1] in text or f"{h['day']}일차" in text) for h in (best, worst) if h)
        return {"text": text} if text and right else None

    said = speak(system, user, {"text": script}, user, read, limit=400, schema={"type": "object", "required": ["text"], "properties": {"text": {"type": "string"}}}, card=card("기록 담당", "recorder", "닷새 총평", "recorder", ("코드가 고른 두 날", user.strip()), ("코드가 대신 쓰는 문장", verdict)))
    return {**said, "text": f"{said['text']} {verdict} 수고하셨습니다, {week['title']}님."}  # 유형은 코드가 정했으니 맺음말도 코드가 붙인다


# ───────── 6. 저녁 면접 ─────────
# 지원자는 자기 약점을 알고 숨긴다. 인사담당은 약점을 모른 채 스스로 물어보고 추천한다.
# 채용의 효과와 약점은 코드(game.crew_effect)가 계산한다.
def _candidate(p):
    return (f"너는 작은 부품 공장에 {p['job']}로 지원한 {p['name']}이다. 말투: {p['tone']}.\n이력: {p['resume']}\n내세울 점: {p['claim']}.\n"
            "규칙: 한국어 존댓말로 두 문장만 말한다. 주어진 숫자만 쓴다. 이력에 없는 경력은 지어내지 않는다. 이름표나 따옴표는 쓰지 않는다.")


def pitch(p):
    """지원자의 자기소개. 숨긴 약점은 아예 받지 않으므로 새어 나올 수 없다."""
    system = _candidate(p)
    return speak(system, "면접이 시작됐다. 너를 뽑아야 하는 이유를 말해라.", {"text": p["pitch"]}, system,
                 card=card(p["name"], p["look"], "자기소개", "candidate", ("이력", p["resume"]), ("내세울 점", p["claim"])))


def reply(p, question):
    """면접 질문에 답한다. 이때만 약점을 받고, 관련된 질문이면 털어놓는다."""
    system = _candidate(p) + (f"\n숨기고 싶은 점: {p['secret']}\n질문이 약점, 단점, 전 직장, 동료, 문제와 관련 있으면 숨기고 싶은 점을 솔직하게 털어놓는다. "
                              "관련 없으면 질문에만 답한다.")
    return speak(system, f"면접 질문: {question}", {"text": p["answer"]}, system + question,
                 card=card(p["name"], p["look"], "면접에 답하기", "candidate", ("이력", p["resume"]), ("숨기고 싶은 점", p["secret"], True), ("받은 질문", question)))


def _recruiter(situation):
    return ("너는 작은 부품 공장의 인사담당이다. 말투: 침착하고 꼼꼼하다. 이력서에 적힌 것과 지원자가 한 말만 알고, 그 밖의 일은 모른다.\n"
            f"공장 상황: {situation}\n규칙: 한국어 존댓말로 말한다. 주어진 숫자만 쓴다. 듣지 않은 일은 지어내지 않는다.")


def probe(p, said, situation):
    """인사담당이 자기소개를 듣고 스스로 질문을 하나 만든다."""
    system = _recruiter(situation)
    user = (f"지원자 {p['name']}({p['job']}). 이력: {p['resume']}\n자기소개: {said}\n\n"
            "이 사람을 뽑았을 때 생길 수 있는 문제를 알아낼 질문을 한 문장으로 해라. 전 직장에서 겪은 어려움이나 함께 일한 사람들의 평가를 묻는다. 질문만 쓴다.")
    return speak(system, user, {"text": "전 직장에서 함께 일한 분들은 어떤 점을 아쉬워했습니까?"}, system + user,
                 card=card("인사담당", "hr", "질문 만들기", "hr", ("공장 상황", situation), ("이력서", f"{p['name']}({p['job']}). {p['resume']}"), ("자기소개", said)))


EASE = re.compile(r"피로(?: 수치)?[를을]?\s*[^.,]{0,10}(?:낮추|낮춰|낮출|줄이|줄여|줄일|덜어|완화|풀어)[^.,]{0,25}(?:도움|기여|효과|수 있|적합|줍니다)|피로(?:도)? ?(?:감소|저감)[^.,]{0,25}(?:도움|기여|효과|적합)")


def off_claim(people, pick, text):
    """피로를 낮추는 효과가 없는 사람을 피로를 낮춰 준다며 추천하면 무엇이 틀렸는지 돌려준다. 검사원을 그렇게 추천한 적이 있다."""
    p = next((p for p in people if p["name"] == pick), None)
    if not p or "피로" in p["claim"]:
        return None
    for hit in EASE.finditer(text):
        named = max(people, key=lambda x: text.rfind(x["name"], 0, hit.start()))  # 바로 앞에 부른 사람의 이야기다
        if (named is p or named["name"] not in text[:hit.start()]) and not re.search("않|못|없|어렵|부족", hit[0] + re.split("[.,]", text[hit.end():])[0]):
            return f"{pick}의 효과는 '{p['claim']}'이다. 현장 피로를 낮추지는 않는다. 이력서에 적힌 효과로 추천하는 까닭을 말한다"
    return None


def advise(people, talks, situation):
    """인사담당이 면접을 모두 듣고 한 명을 추천하거나 뽑지 말자고 한다. talks는 지원자별로 오간 말."""
    whole = situation
    if not any("피로" in p["claim"] for p in people):  # 피로가 급하다고 알려 주니, 낮추는 사람이 없는데도 낮춰 준다고 지어냈다. 견줄 수 없는 것은 건네지 않는다
        situation = re.sub(r"현장 피로 \d+, [^.]*\. ?", "", situation).replace("피로와 불량률은", "불량률은").replace("현장 피로를 낮추는 것, ", "").replace("지금 가장 급한 것: 현장 피로를 낮추는 것. ", "")
    system, names = _recruiter(situation), [p["name"] for p in people]
    user = "\n\n".join(f"지원자 {p['name']}({p['job']}), 일당 {p['wage']}원. 이력서에 적힌 효과: {p['claim']}\n" + "\n".join(talks[p["id"]]) for p in people)
    user += ("\n\n공장 상황에 누가 더 도움이 되는지 견주어라. 지원자가 털어놓은 약점이 있으면 반드시 짚는다. "
             f'JSON으로만 답한다: {{"pick": {" 또는 ".join(f"{chr(34)}{n}{chr(34)}" for n in names)} 또는 "없음", "text": "pick에 적은 사람을 추천하는 까닭. 공장장에게 하는 존댓말 두 문장"}}')

    def read(raw):
        try:
            data = json.loads(raw)
            text, pick = data["text"].strip(), data["pick"]
        except (ValueError, KeyError, TypeError, AttributeError):
            return None
        if re.search("현장 피로 \\d+, 낮은", whole) and re.search(r"피로[^.,]{0,14}(?:높은|높아|높으|심한|심각)", text):
            return "지금 현장 피로는 낮은 편이다"  # 낮은데 높다고 말한 적이 있다
        if any(re.search(r"못 보낸 주문[^.]{0,20}(?:줄이|줄일|해결|해소|처리)", x) and re.search(r"새 주문|영업", x) and not re.search("않|없|못합", x) for x in re.split(r"[.!?]\s*", text)):
            return "새 주문을 더 받아 와도 못 보낸 주문은 줄지 않는다. 더 만들어야 줄어든다. 지금 가장 급한 것에 맞는 사람을 고른다"
        if wrong := off_claim(people, pick, text):
            return wrong
        # 고른 사람과 다른 사람을 글에서 권할 때가 있었다. 마지막에 "따라서"로 권하는 사람이 고른 사람과 같아야 한다
        last = re.split(r"(?<=[.!?])\s+", text)[-1] if text else ""
        other = [n for n in names if n != pick and n in last]
        if other and pick not in last and re.search("추천|따라서|도움|적합", last) and not re.search("않|어렵|부족|약점|한계|우려|위험|문제|제한", last):
            return None
        if text and not (pick in last and "추천" in last):  # 결론을 빼먹을 때가 있어 코드가 붙인다
            text += " 이번에는 아무도 뽑지 않기를 권합니다." if pick == "없음" else f" 저는 {pick} 지원자를 추천합니다."
        return {"text": text, "pick": pick} if text and pick in names + ["없음"] else None

    safe = next((p for p in people if not p["catch"]), people[0])
    schema = {"type": "object", "properties": {"pick": {"type": "string", "enum": names + ["없음"]}, "text": {"type": "string"}}, "required": ["pick", "text"]}
    return speak(system, user, {"text": f"말씀을 들어 보니 {safe['name']} 지원자가 무난해 보입니다. 마지막 결정은 공장장님이 하시면 됩니다.", "pick": safe["name"]},
                 system + user, read, schema=schema,
                 card=card("인사담당", "hr", "한 명 추천하기", "hr", ("공장 상황", situation), *[(f"{p['name']}의 이력과 말", "\n".join([p["claim"], *talks[p["id"]]])) for p in people]))


def goodbye(p):
    """공장을 떠나는 직원의 마지막 인사. 함께 일하며 드러난 약점을 스스로도 안다."""
    system = (f"너는 작은 부품 공장에서 일하던 {p['job']} {p['name']}이다. 말투: {p['tone']}.\n맡았던 일: {p['claim']}.\n" +
              (f"함께 일하며 드러난 문제: {p['catch']}.\n" if p["catch"] else "일하는 동안 문제는 없었다.\n") +
              "규칙: 한국어 존댓말로 공장장에게 직접 두 문장만 말한다. 숫자는 말하지 않는다. 받은 내용 밖의 일은 지어내지 않는다. 이름표나 따옴표는 쓰지 않는다.")
    user = ("오늘 저녁 공장장이 너를 내보내기로 했다. 너는 이 공장에서 며칠 일했고 내일부터 나오지 않는다. 마지막 인사를 짧고 쉬운 두 문장으로 해라. 비유는 쓰지 않는다.\n" +
            ("첫 문장에서는 네 문제를 스스로 인정하고, 둘째 문장에서는 섭섭한 마음을 말한다. 말투 예시(내용은 베끼지 않는다): \"제가 자주 늦어서 다들 불편하셨을 겁니다. 그래도 이렇게 떠나니 섭섭합니다.\"" if p["catch"] else
             "첫 문장에서는 왜 내보내는지 모르겠다고 하고, 둘째 문장에서는 네가 맡았던 일이 걱정된다고 말한다. 말투 예시(내용은 베끼지 않는다): \"제가 무엇을 잘못했는지 모르겠습니다. 창고 정리는 이제 누가 하실지 걱정입니다.\""))
    return speak(system, user, {"text": "그동안 감사했습니다. 갑작스럽지만 공장장님 뜻이 그러시다면 받아들이겠습니다."}, system + user, limit=110,
                 card=card(p["name"], p["look"], "마지막 인사", "candidate", ("맡았던 일", p["claim"]), ("드러난 문제", p["catch"])))


# ───────── 7. 공장장 성적표 ─────────
def grade(row):
    """마지막 날의 한 줄 평. 점수는 코드(game.score_week)가 이미 매겼고, 왜 그 점수인지 자기 입장에서 말한다."""
    mood, example = (("만족한다. 고맙다고 하거나 칭찬한다", "덕분에 창고가 늘 깔끔했습니다. 고맙습니다, 공장장님.") if row["score"] >= 8 else
                     ("나쁘지 않지만 아쉽다. 아쉬운 점을 말한다", "창고 정리는 나쁘지 않았지만 조금만 더 신경 써 주셨으면 합니다, 공장장님.") if row["score"] >= 5 else
                     ("크게 실망했다. 섭섭함을 말한다. 칭찬하지 않는다", "창고가 이 지경이 되도록 두시다니 정말 섭섭합니다, 공장장님."))
    system = (f"너는 {row['name']}이다. 중요하게 여기는 것: {row['cares']}. 닷새 동안 일한 공장장에게 직접 한마디 한다.\n"
              "규칙: 한국어 존댓말로 짧은 한 문장. 자기 태도가 분명히 드러나게 말한다. 점수는 말하지 않는다. 주어진 숫자만 쓰고 지어내지 않는다.\n"
              f'네 태도: {mood}. 말투 예시(내용은 베끼지 않는다): "{example}"\nJSON으로만 답한다: {{"text": "공장장에게 하는 한마디"}}')

    def read(raw):
        try:
            text = json.loads(raw)["text"].strip()
        except (ValueError, KeyError, TypeError, AttributeError):
            text = raw
        if "하루만" in row["fact"] and re.search(r"한 번도|한 번의 약속도|매번|번번이|날마다", text):  # 하루 어긴 것을 "한 번도 못 채웠다"고 한 적이 있다
            return "약속을 못 채운 날은 하루뿐이고 나머지 날은 지켰다"
        return {"text": text} if text else None
    return speak(system, f"근거: {row['fact']}", {"text": row["script"]}, row["fact"], read, limit=90, schema=SAY,
                 card=card(row["name"], row["look"], "성적표 한 줄 평", "client" if row["key"] == "client" else row["key"], ("코드가 매긴 점수", f"{row['score']}점"), ("근거", row["fact"])))


def later(cut):
    """석 달 뒤의 한마디. 무슨 일이 있었는지는 코드(game.ending)가 정했고, 그 자리에 있는 사람의 말만 만든다."""
    system = (f"너는 {cut['name']}이다. 공장장이 닷새 동안 공장을 맡은 지 석 달이 지났다. 오랜만에 찾아온 공장장에게 직접 한마디 한다.\n"
              f"규칙: 한국어 존댓말로 짧은 두 문장. 숫자는 말하지 않는다. 받은 내용 밖의 일은 지어내지 않는다. 비유와 이름표는 쓰지 않는다.\n네 마음: {cut['mood']}.")
    user = f"석 달 뒤의 모습: {cut['scene']}\n이렇게 된 까닭: {cut['cause']}\n까닭을 짚으며 네 마음을 말해라."
    return speak(system, user, {"text": cut["script"]}, user, limit=110,
                 card=card(cut["name"], cut["look"], "석 달 뒤의 한마디", "client" if cut["look"] == "client" else cut["look"], ("석 달 뒤 (코드가 정함)", cut["scene"]), ("까닭", cut["cause"]), ("마음", cut["mood"])))


def polite(text):
    """문장 끝의 '-다'를 '-습니다'로 바꾼다. 장면을 묘사할 때 자꾸 '있다'로 끝내는 버릇을 고친다."""
    def fix(m):
        ch, end = m[1], (ord(m[1]) - 0xAC00) % 28  # 받침 번호: 4는 ㄴ, 17은 ㅂ, 20은 ㅆ
        return (ch + "습니다" if end == 20 else "습니다" if ch == "는" else chr(ord(ch) + 13) + "니다" if end == 4 else
                "입니다" if ch == "이" else m[0])
    return re.sub(r"([가-힣])다(?=[.!]|$)", fix, text)


# ───────── 8. 돌발 사건 ─────────
# 공장장의 지난 결정을 읽고, 코드가 추려 준 후보 중에서 내일 아침의 작은 사건을 고른다. 효과의 크기는 코드가 정한다.
def surprise(options, story, condition):
    """options는 game.surprises의 후보, story는 어제까지의 결정, condition은 공장 형편. {id, text, why}를 돌려준다."""
    system = ("너는 공장 운영 게임의 사건 감독이다. 공장장이 내린 결정을 읽고, 내일 아침에 벌어질 작은 사건을 후보에서 하나 고른다.\n"
              "고르는 법: 공장 형편이 '여유 있다'면 시련을, '위태롭다'면 숨 돌릴 일을 고른다. '보통이다'면 공장장의 결정과 가장 잘 이어지는 것을 고른다. "
              "같은 종류라면 우연히 생긴 일보다 공장장의 결정 때문에 생긴 일을 고른다.\n"
              "이야기 쓰는 법: 아침에 공장 문을 열었을 때 보이는 장면을 공장장에게 보고하듯 짧은 두 문장으로 말한다. '있다'가 아니라 '있습니다'로 말한다. 고른 후보의 내용만 쓰고, 다른 사고나 물건, 사람 이름, 숫자는 지어내지 않는다. 비유는 쓰지 않는다.\n"
              "까닭 쓰는 법: 공장장의 어떤 결정 때문에 생긴 일인지 한 문장으로 쓴다. 우연히 생긴 일이면 우연이라고 쓴다.\n"
              "모든 문장은 '-습니다'로 끝낸다. 말투 예시(내용은 베끼지 않는다): {\"why\": \"공장장님이 어제 창고 정리를 미루셨기 때문입니다.\", \"text\": \"창고 문이 잘 열리지 않습니다. 직원들이 쌓인 상자를 옮기고 있습니다.\"}")
    listed = "\n".join(f"- {o['id']} ({o['kind']}): {o['about']}. 까닭: {o['cause']}." for o in options)
    user = (f"공장장의 지난 결정:\n{story}\n공장 형편: {condition}\n\n후보:\n{listed}\n\n"
            'JSON으로만 답한다: {"id": "고른 후보", "why": "까닭 한 문장", "text": "아침 장면 두 문장"}')
    ids = {o["id"]: o for o in options}

    def read(raw):
        try:
            data = json.loads(raw)
            pick, text, why = data["id"], polite(data["text"].strip()), polite(data["why"].strip())
        except (ValueError, KeyError, TypeError, AttributeError):
            return None
        formal = bool(text and why) and all(re.search(r"니다[.!]?$", x) for part in (text, why) for x in re.split(r"(?<=[.!])\s+", part))
        return {"id": pick, "text": text, "why": why} if pick in ids and formal else None

    liked = {"여유 있다": "시련", "위태롭다": "숨 돌릴 일"}.get(condition)
    safe = next((o for o in options if o["kind"] == liked and o["when"] != "always"), next((o for o in options if o["kind"] == liked), options[0]))
    script = {"id": safe["id"], "text": safe["script"], "why": safe["cause"] + "."}
    schema = {"type": "object", "required": ["id", "why", "text"],
              "properties": {"id": {"type": "string", "enum": list(ids)}, "why": {"type": "string"}, "text": {"type": "string"}}}
    out = speak(system, user, script, system + user, read, schema=schema,
                card=card("사건 감독", "guide", "내일의 돌발 사건 고르기", "director", ("지난 결정", story), ("공장 형편", condition), ("코드가 추린 후보", listed)))
    if out["source"] == "ai":
        cause = ids[out["id"]]["cause"]
        if ids[out["id"]]["when"] == "fired" and "내보" not in out["why"]:  # 까닭을 다른 결정으로 바꿔 말한 적이 있다
            out["why"] = cause + "."
        if out["unknown"]:  # 이야기 속 숫자가 두 번 틀리면 미리 써 둔 장면을 쓴다. 고른 것은 AI의 뜻대로 둔다
            out.update(text=ids[out["id"]]["script"], unknown=[], source="script")
        if unknown_numbers(out["why"], numbers(user)) or FOREIGN.search(out["why"]) or len(out["why"]) > 120:
            out["why"] = cause + "."
    return out
