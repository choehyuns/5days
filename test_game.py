"""실행: python3 -m unittest -v"""
import http.client
import json
import re
import tempfile
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import MagicMock, patch

import agents
import game
import guests
import server

CHECK = agents.check  # 시험에서 바꿔 끼우기 전의 것
D = game.load_day(1)
NOW = D["start"]
YES = '{"stance": "찬성", "text": "좋습니다."}'
DIARY = '{"result": "약속한 수량을 모두 보냈다.", "view": "공장장은 약속을 중요하게 여긴다."}'


def ai_on(test, **ask):
    """AI가 켜져 있는 것처럼 꾸민다. 실제로는 아무 데도 연결하지 않는다."""
    agents.ready = True
    for p in (patch("agents.check", return_value=True), patch("agents.ask_llm", **ask)):
        p.start()
        test.addCleanup(p.stop)


class Settle(unittest.TestCase):
    def check(self, promise, mode, **want):
        r = game.settle(D, NOW, promise, mode)
        self.assertEqual({k: r[k] for k in want}, want)
        return r

    def test_전량_수리(self):  # 460/0.92 = 500개 생산
        self.check(500, "repair", made=500, defects=40, delivered=500, short=0, profit=3_200_000, trust_change=10)

    def test_무리한_약속(self):  # 300개 중 294개 양품 + 재고 40
        self.check(500, "normal", made=300, delivered=334, short=166, penalty=1_660_000, profit=1_720_000, trust_change=-18)

    def test_일부_약속(self):
        self.check(300, "normal", made=266, delivered=300, short=0, profit=3_074_000, trust_change=3)

    def test_잔업_400개(self):
        self.check(400, "overtime", made=379, defects=19, delivered=400, extra=300_000, profit=3_531_000, fatigue_change=15)

    def test_거절이면_비용도_없다(self):
        r = self.check(0, "repair", made=0, extra=0, profit=0, trust_change=-15, fatigue_change=0)
        self.assertEqual(r["end"]["stock"], 40)

    def test_세_방식은_장점이_다르다(self):
        """정상은 피로가 없고, 잔업은 돈이 가장 많고, 수리는 신뢰가 가장 오른다."""
        best = {mode: max((game.settle(D, NOW, p, mode) for p in range(501)), key=lambda r: r["profit"]) for mode in D["modes"]}
        self.assertEqual({k: r["profit"] for k, r in best.items()}, {"normal": 3_380_000, "overtime": 3_700_000, "repair": 3_200_000})
        self.assertEqual(best["normal"]["fatigue_change"], 0)
        self.assertEqual(max(best, key=lambda k: best[k]["profit"]), "overtime")
        self.assertEqual(max(best, key=lambda k: best[k]["trust_change"]), "repair")

    def test_모든_결정에서_수량과_돈이_맞는다(self):
        o = D["order"]
        for mode, m in D["modes"].items():
            for p in range(o["qty"] + 1):
                r = game.settle(D, NOW, p, mode)
                # 수량: 만든 만큼만, 약속 = 납품 + 부족, 창고에 들어온 것 = 나간 것 + 남은 것
                self.assertLessEqual(r["made"], m["capacity"])
                self.assertEqual(r["delivered"] + r["short"], p)
                self.assertEqual(NOW["stock"] + r["made"] - r["defects"], r["delivered"] + r["end"]["stock"])
                self.assertEqual(r["defects"], r["made"] - r["made"] * (100 - m["defect_pct"]) // 100)
                if r["short"]:
                    self.assertEqual(r["made"], m["capacity"])
                # 돈: 항목을 따로 다시 계산해도 같다
                self.assertEqual(r["sales"], r["delivered"] * o["price"])
                self.assertEqual(r["material"], r["made"] * o["material"])
                self.assertEqual(r["penalty"], r["short"] * o["penalty"])
                self.assertEqual(r["extra"], m["cost"] if r["made"] else 0)
                self.assertEqual(r["profit"], r["sales"] - r["material"] - r["extra"] - r["penalty"])
                self.assertEqual(r["end"]["cash"], NOW["cash"] + r["profit"])
                self.assertTrue(0 <= r["end"]["trust"] <= 100 and 0 <= r["end"]["fatigue"] <= 100)

    def test_전날_상태를_이어받는다(self):
        r = game.settle(D, {"cash": 0, "stock": 500, "trust": 95, "fatigue": 90}, 500, "repair")
        self.assertEqual((r["made"], r["extra"], r["end"]["cash"], r["end"]["trust"]), (0, 0, 10_000_000, 100))

    def test_잘못된_입력(self):
        for p, m in [(-1, "normal"), (501, "normal"), ("300", "normal"), (True, "normal"), (None, "normal"),
                     (1, "x"), (1, None), (1, ["normal"]), (1, {})]:
            with self.assertRaises(ValueError):
                game.settle(D, NOW, p, m)

    def test_내일_예고는_숫자를_약속하지_않는다(self):
        for mode in D["modes"]:
            for p in (0, 100, 300, 500):
                self.assertEqual(agents.numbers(game.settle(D, NOW, p, mode)["forecast"]), set())


def evening(promise, mode):
    """1일차를 이렇게 끝냈을 때 2일차 아침에 넘어오는 상태."""
    return game.settle(D, NOW, promise, mode)["end"]


class DayTwo(unittest.TestCase):
    PASTS = [(500, "repair"), (420, "overtime"), (334, "normal"), (500, "normal"), (100, "normal"), (0, "normal")]

    def test_어제의_결정이_오늘_주문이_된다(self):
        want = {(500, "repair"): 500, (420, "overtime"): 430, (334, "normal"): 516, (500, "normal"): 366, (100, "normal"): 600, (0, "normal"): 200}
        for past, qty in want.items():
            self.assertEqual(game.open_day(2, evening(*past))["order"]["qty"], qty, past)

    def test_고친_3호기는_오늘도_돌고_안_고치면_멈춰_있다(self):
        fixed, broken = game.open_day(2, evening(500, "repair")), game.open_day(2, evening(420, "overtime"))
        self.assertEqual((fixed["broken"], fixed["modes"]["normal"]["capacity"], "machine" in fixed["invest"]), ([], 450, False))
        self.assertEqual((broken["broken"], broken["modes"]["normal"]["capacity"], "machine" in broken["invest"]), ([3], 300, True))
        self.assertEqual(game.plan_mode(broken, "normal", "machine")["capacity"], 450)

    def test_지치면_불량이_늘고_투자하면_줄어든다(self):
        tired, fresh = game.open_day(2, evening(500, "repair")), game.open_day(2, evening(334, "normal"))
        bad = lambda d, invest=None: [game.plan_mode(d, m, invest)["defect_pct"] for m in d["modes"]]
        self.assertEqual((bad(tired), bad(fresh)), ([6, 7, 10], [1, 2, 5]))
        self.assertEqual((bad(tired, "lounge"), bad(tired, "scanner")), ([2, 3, 6], [3, 4, 7]))

    def test_빈칸이_남지_않고_부서장이_어제를_기억한다(self):
        for past in self.PASTS:
            d = game.open_day(2, {**evening(*past), "memory": {"sales": "어제 일"}})
            text = json.dumps({k: d[k] for k in ("story", "agents")}, ensure_ascii=False)
            self.assertNotRegex(text, r"\{[a-z_]+\}")
            self.assertNotIn('""]', text)
            self.assertEqual((d["agents"]["sales"]["memory"], d["agents"]["quality"]["memory"]), ("어제 일", ""))

    def test_모든_결정에서_수량과_돈이_맞고_장면과_같다(self):
        for past in self.PASTS:
            now = evening(*past)
            d = game.open_day(2, now)
            o = d["order"]
            for invest in [None, *d["invest"]]:
                for mode in d["modes"]:
                    m = game.plan_mode(d, mode, invest)
                    for p in range(0, o["qty"] + 1, 7):
                        r = game.settle(d, now, p, mode, invest)
                        cost = d["invest"][invest]["cost"] if invest else 0
                        self.assertLessEqual(r["made"], m["capacity"])
                        self.assertEqual(now["stock"] + r["made"] - r["defects"], r["delivered"] + r["end"]["stock"])
                        self.assertEqual(r["profit"], r["delivered"] * 20000 - r["made"] * 11000 - r["extra"] - r["short"] * 10000 - cost)
                        self.assertEqual(r["end"]["fatigue"] - now["fatigue"], r["fatigue_change"])
                        self.assertEqual(r["end"]["owned"], now["owned"] + ([invest] if invest else []))
                        self.assertEqual(game.timeline(d, r)[-1]["made"], r["made"])

    def test_한_가지_답이_모든_면에서_최고는_아니다(self):
        """어제가 어땠든, 오늘 돈·신뢰·피로가 모두 최고인 결정은 없다."""
        for past in self.PASTS[:4]:
            now = evening(*past)
            d = game.open_day(2, now)
            all_r = [game.settle(d, now, p, m, i) for p in range(d["order"]["qty"] + 1) for m in d["modes"] for i in [None, *d["invest"]]]
            top = (max(r["profit"] for r in all_r), max(r["end"]["trust"] for r in all_r), min(r["end"]["fatigue"] for r in all_r))
            self.assertFalse(any((r["profit"], r["end"]["trust"], r["end"]["fatigue"]) == top for r in all_r), past)

    def test_부장마다_바라는_투자가_달라_판단이_갈린다(self):
        d = game.open_day(2, evening(420, "overtime"))
        say = lambda invest: [agents.script_review(d, k, 380, "overtime", 0, invest)["stance"] for k in d["agents"]]
        self.assertEqual(say("lounge"), ["조건부", "조건부", "반대"])
        self.assertEqual(say("scanner"), ["조건부", "반대", "조건부"])
        facts = {k: " ".join(agents.check_plan(d, k, 380, "overtime", 0, "lounge")) for k in d["agents"]}
        self.assertIn("네 부탁을 들어주었다", facts["production"])
        self.assertIn("네가 바라던 '자동 검사 장비'에는 투자하지 않는다", facts["quality"])

    def test_없는_투자는_거절한다(self):
        d = game.open_day(2, evening(500, "repair"))
        for bad in ("machine", "x", 3, ["lounge"]):  # 3호기는 어제 고쳐서 다시 살 수 없다
            with self.assertRaises(ValueError):
                game.settle(d, evening(500, "repair"), 100, "normal", bad)
        with self.assertRaises(ValueError):
            game.settle(D, NOW, 100, "normal", "lounge")


def state(trust=70, fatigue=20, owned=(), owed=0, flags=(), outcome="done", cash=15_000_000):
    return {"cash": cash, "stock": 0, "trust": trust, "fatigue": fatigue, "owned": list(owned), "owed": owed,
            "outcome": outcome, "flags": list(flags), "memory": {}}


class LaterDays(unittest.TestCase):
    """3~5일차: 재료 한도, 무상 교환, 심사."""

    def test_어떤_상태로_열어도_빈칸이_남지_않는다(self):
        for n in (2, 3, 4, 5):
            for trust in (40, 65, 80):
                for fatigue in (0, 35, 80):
                    for owned in ([], ["machine"], ["lounge"], ["scanner"], ["machine", "lounge", "scanner"]):
                        for flags in ([], ["substitute"]):
                            for outcome, owed in (("done", 0), ("owed", 120), ("refused", 0)):
                                day = game.open_day(n, state(trust, fatigue, owned, owed, flags, outcome))
                                text = json.dumps({k: v for k, v in day.items() if k != "carry"}, ensure_ascii=False)
                                self.assertNotRegex(text, r'\{[a-z_]+\}')

    def test_대체_철판을_쓰는지_분명히_알려_준다(self):
        day = game.open_day(3, state())
        for mode, words in (("express", "대체 철판은 쓰지 않고"), ("substitute", "대체 철판을 쓴다")):
            self.assertIn(words, " ".join(agents.check_plan(day, "quality", 200, mode, 0)))

    def test_쉬는_방식을_잔업이라고_하지_않는다(self):
        for n, mode in ((2, "rest"), (3, "stock"), (5, "rest")):
            said = " ".join(agents.check_plan(game.open_day(n, state()), "production", 100, mode, 0))
            self.assertIn("잔업 없이", said)

    def test_피로_문장은_신뢰도가_아니라_피로로_고른다(self):
        def said(trust, fatigue):
            return json.dumps(game.open_day(2, state(trust, fatigue))["agents"]["production"], ensure_ascii=False)
        self.assertNotEqual(said(80, 0), said(80, 60))

    def test_철판이_모자라면_기계를_늘려도_한도까지만(self):
        day = game.open_day(3, state(owned=["machine"]))
        self.assertEqual(day["modes"]["stock"]["capacity"], 250)
        day = game.open_day(3, state())
        r = game.settle(day, state(), day["order"]["qty"], "stock", "machine")
        self.assertLessEqual(r["made"], 250)

    def test_대체_철판은_다음_날_클레임으로_돌아온다(self):
        now = state()
        day = game.open_day(3, now)
        end = game.settle(day, now, 200, "substitute")["end"]
        self.assertIn("substitute", end["flags"])
        bad, good = game.overnight(4, end), game.overnight(4, state(trust=end["trust"]))
        self.assertEqual(good["trust"] - bad["trust"], 10)
        self.assertEqual((game.open_day(4, bad)["order"]["free"], game.open_day(4, good)["order"]["free"]), (120, 30))

    def test_교환품은_돈을_받지_않는다(self):
        now = state(flags=["substitute"])
        day = game.open_day(4, now)
        price, free = day["order"]["price"], day["order"]["free"]
        r = game.settle(day, now, 200, "normal")
        self.assertEqual(r["sales"], (r["delivered"] - free) * price)
        self.assertEqual(game.settle(day, now, 60, "normal")["sales"], 0)

    def test_심사는_기준_셋을_모두_넘어야_한다(self):
        now = state(fatigue=0, owned=["scanner"])
        day = game.open_day(5, now)
        r = game.settle(day, now, day["order"]["split_min"], "normal")
        self.assertTrue(game.judge_week(day, r)["contract"])
        r = game.settle(day, now, day["order"]["split_min"] - 1, "normal")
        week = game.judge_week(day, r)
        self.assertEqual([c["ok"] for c in week["checks"]], [False, True, True])
        self.assertFalse(week["contract"])

    def test_모든_지시안에_대본_판단이_있다(self):
        for n in (2, 3, 4, 5):
            for now in (state(), state(40, 60, ["machine"], 90, ["substitute"], "owed"), state(90, 0, ["lounge", "scanner"])):
                now = game.overnight(n, now)
                day = game.open_day(n, now)
                for key in day["agents"]:
                    for mode in day["modes"]:
                        for promise in (0, day["order"]["split_min"], day["order"]["qty"]):
                            for invest in [None, *day["invest"]]:
                                said = agents.script_review_invest(day, key, promise, game.plan_mode(day, mode, invest), now["stock"], invest)
                                self.assertIn(said["stance"], ("찬성", "조건부", "반대"))
                                self.assertTrue(said["text"])


EVENTS = json.loads((game.DATA / "events.json").read_text(encoding="utf-8"))


class Stockpile(unittest.TestCase):
    """남는 시간에 재고 만들기."""

    def test_약속을_채운_뒤에만_더_만들고_돈과_수량이_맞는다(self):
        for n in (1, 2, 3, 4):
            now = {**D["start"]} if n == 1 else state()
            d = game.open_day(n, now)
            for mode in d["modes"]:
                m = game.plan_mode(d, mode)
                for q in range(0, d["order"]["qty"] + 1, 10):
                    a, b = game.settle(d, now, q, mode), game.settle(d, now, q, mode, None, True)
                    self.assertGreaterEqual(b["made"], a["made"])
                    self.assertLessEqual(b["made"], m["capacity"])
                    self.assertEqual((b["delivered"], b["sales"], b["penalty"]), (a["delivered"], a["sales"], a["penalty"]))
                    self.assertEqual(now["stock"] + b["made"] - b["defects"], b["delivered"] + b["end"]["stock"])
                    self.assertLessEqual(b["end"]["stock"], max(game.STORE, now["stock"] - q) + 1)
                    self.assertEqual(game.timeline(d, b)[-1]["made"], b["made"])

    def test_쌓은_재고는_다음_날_덜_만들고도_보낼_수_있다(self):
        r = game.settle(D, NOW, 200, "normal", None, True)
        self.assertEqual(r["end"]["stock"], 134)  # 재고 40 + 양품 294 - 납품 200
        now = {**r["end"], "memory": {}}
        d = game.open_day(2, now)
        q = d["modes"]["rest"]["capacity"] + 100
        self.assertEqual(game.settle(d, now, q, "rest")["short"], 0)

    def test_마지막_날에는_쌓을_수_없고_값은_참거짓만_받는다(self):
        with self.assertRaises(ValueError):
            game.settle(game.open_day(5, state()), state(), 100, "normal", None, True)
        with self.assertRaises(ValueError):
            game.settle(D, NOW, 100, "normal", None, "yes")

    def test_생산부장과_일지가_재고를_안다(self):
        self.assertIn("재고를 더 만든다", " ".join(agents.check_plan(D, "production", 200, "normal", 40, None, True)))
        self.assertNotIn("재고를 더", " ".join(agents.check_plan(D, "quality", 200, "normal", 40, None, True)))
        ai_on(self, return_value="좋은 하루였습니다.")
        agents.record(D, game.settle(D, NOW, 200, "normal", None, True), [])
        self.assertIn("창고에 134개가 남았다", agents.ask_llm.call_args[0][1])

    def test_심사가_온다는_소식을_미리_알린다(self):
        now = state()
        self.assertIn("심사", game.settle(game.open_day(2, now), now, 200, "normal")["forecast"])
        self.assertIn("심사", game.open_day(4, now)["story"])


class Words(unittest.TestCase):
    def test_잔업을_안_했으면_밤늦게_퇴근했다고_하지_않는다(self):
        now = {**state(), "staff": ["mechanic"]}  # 잔업이 없어도 피로가 5 오른다
        d = game.open_day(2, now)
        self.assertNotIn("밤늦게", game.settle(d, now, 200, "normal")["forecast"])
        self.assertIn("밤늦게", game.settle(D, NOW, 400, "overtime")["forecast"])

    def test_일지에는_약속을_못_지킨_날이라고_분명히_준다(self):
        ai_on(self, return_value="좋은 하루였습니다.")
        r = game.settle(D, NOW, 500, "normal")
        agents.record(D, r, [])
        self.assertIn(f"약속을 지키지 못했다. 약속한 500개 가운데 {r['delivered']}개만", agents.ask_llm.call_args[0][1])
        agents.record(D, game.settle(D, NOW, 300, "normal"), [])
        self.assertNotIn("약속을 지키지 못했다", agents.ask_llm.call_args[0][1])

    def test_일지에는_주문의_내역을_풀어서_준다(self):
        now = {**state(flags=["substitute"]), "event": {"id": "referral", **{k: EVENTS["referral"][k] for k in ("name", "about", "effect_text")}}}
        d = game.open_day(4, now)
        ai_on(self, return_value="좋은 하루였습니다.")
        agents.ask_llm.return_value = DIARY
        out = agents.record(d, game.settle(d, now, 200, "normal"), [])
        said = " ".join(agents.ask_llm.call_args[0])
        self.assertNotIn("교환", said)  # 교환품은 AI에게 말하지 않고 코드가 쓴다
        self.assertEqual(out["text"], "약속한 수량을 모두 보냈다. 보낸 200개 가운데 120개는 돈을 받지 않는 교환품이었다. 공장장은 약속을 중요하게 여긴다.")
        self.assertIn("이미 들어 있으니", said)
        self.assertNotIn("50개 늘었", said)


class Surprise(unittest.TestCase):
    """돌발 사건: 후보와 효과는 코드가, 고르기와 이야기는 에이전트가 맡는다."""

    def options(self, promise=500, mode="repair", against=("생산부장",), used=()):
        return game.surprises(D, game.settle(D, NOW, promise, mode), list(against), used)

    def test_후보는_어제의_결정과_맞는_것만_나온다(self):
        ids = lambda *a, **k: {o["id"] for o in self.options(*a, **k)}
        self.assertTrue({"noise", "recheck", "grumble"} <= ids(400, "overtime"))
        self.assertFalse({"snack", "tidy"} & ids(400, "overtime"))
        self.assertEqual(ids(), {"referral", "cat", "neighbor"})  # 피로 45로 위태로우면 시련은 나오지 않는다
        self.assertTrue({"tidy", "fewer"} <= ids(334, "normal", ()))
        self.assertNotIn("cat", ids(used=["cat"]))

    def test_어떤_결정에도_후보가_둘_이상_있다(self):
        for used in ([], ["damp", "absent"], ["cat", "referral"]):
            for promise in (0, 100, 334, 400, 500):
                for mode in D["modes"]:
                    for against in ((), ("영업부장",)):
                        self.assertGreaterEqual(len(self.options(promise, mode, against, used)), 2, (used, promise, mode, against))

    def test_효과는_적힌_대로만_숫자를_바꾼다(self):
        for n in (2, 3, 4):
            plain = game.open_day(n, state())
            for key, e in EVENTS.items():
                d = game.open_day(n, {**state(), "event": {"id": key, **{k: e[k] for k in ("name", "about", "effect_text")}}})
                fx = e["effect"]
                self.assertEqual(d["order"]["qty"] - plain["order"]["qty"], fx.get("new", 0), (n, key))
                self.assertEqual(d["crew"]["fatigue"], fx.get("fatigue", 0))
                self.assertEqual(d["crew"]["wages"], 0)
                for k, m in d["modes"].items():
                    self.assertEqual(m["per_machine"] - plain["modes"][k]["per_machine"], fx.get("per_machine", 0))
                    self.assertEqual(m["defect_pct"], max(1, plain["modes"][k]["defect_pct"] + fx.get("defect_pct", 0)))

    def test_적힌_효과와_자료의_숫자가_맞는다(self):
        for key, e in EVENTS.items():
            (amount,) = e["effect"].values()
            self.assertIn(str(abs(amount)), e["effect_text"], key)

    def test_돌발_사건이_있어도_한_가지_답이_최고는_아니다(self):
        for n in (2, 3, 4):
            for key in EVENTS:
                now = {**state(), "event": {"id": key, "name": "", "about": "", "effect_text": ""}}
                d = game.open_day(n, now)
                ends = [(r["profit"], r["trust_change"], -r["fatigue_change"]) for m in d["modes"] for i in (None, *d["invest"])
                        for q in range(0, d["order"]["qty"] + 1, 10) for r in [game.settle(d, now, q, m, i)]]
                best = tuple(max(x[i] for x in ends) for i in range(3))
                self.assertNotIn(best, ends, (n, key))

    def test_에이전트는_후보에_있는_것만_고른다(self):
        opts = self.options()
        ai_on(self, return_value='{"id": "ghost", "why": "공장장님이 정했습니다.", "text": "유령이 나왔습니다."}')
        out = agents.surprise(opts, "1일차", "위태롭다")
        self.assertEqual((out["source"], agents.ask_llm.call_count), ("script", 2))
        self.assertEqual(next(o for o in opts if o["id"] == out["id"])["kind"], "숨 돌릴 일")

    def test_반말로_끝난_문장은_존댓말로_고친다(self):
        self.assertEqual(agents.polite("상자가 놓여 있다. 직원들이 확인한다. 비가 왔다. 물을 닦는다. 우연이다."),
                         "상자가 놓여 있습니다. 직원들이 확인합니다. 비가 왔습니다. 물을 닦습니다. 우연입니다.")
        self.assertEqual(agents.polite("기계가 돕니다. 괜찮습니다."), "기계가 돕니다. 괜찮습니다.")

    def test_이야기에_없는_숫자가_있으면_써_둔_장면으로_바꾸고_고른_것은_지킨다(self):
        ai_on(self, return_value='{"id": "noise", "why": "공장장님이 7777번 돌렸습니다.", "text": "기계가 9999번 덜컹거립니다."}')
        out = agents.surprise(self.options(400, "overtime"), "1일차", "보통이다")
        self.assertEqual((out["id"], out["text"], out["why"]), ("noise", EVENTS["noise"]["script"], "어제 밤늦게까지 잔업을 했습니다."))

    def test_부장들은_돌발_사건을_안다(self):
        day = game.open_day(2, {**state(), "event": {"id": "cat", **{k: EVENTS["cat"][k] for k in ("name", "about", "effect_text")}}})
        ai_on(self, return_value="알겠습니다.")
        agents.opinion(day, "sales")
        self.assertIn("길고양이", agents.ask_llm.call_args[0][0])


class Timeline(unittest.TestCase):
    def test_장면의_마지막_숫자는_정산과_같다(self):
        for mode, m in D["modes"].items():
            for p in range(0, D["order"]["qty"] + 1):
                r = game.settle(D, NOW, p, mode)
                steps = game.timeline(D, r)
                self.assertEqual((steps[-1]["made"], steps[-1]["defects"]), (r["made"], r["defects"]))
                for a, b in zip(steps, steps[1:]):  # 숫자는 줄어들지 않는다
                    self.assertLessEqual(a["made"], b["made"])
                    self.assertLessEqual(a["defects"], b["defects"])
                if r["made"]:
                    self.assertEqual(steps[-1]["hour"], m["end_hour"])

    def test_수리가_끝나야_3호기가_돌고_그때부터_빨라진다(self):
        steps = game.timeline(D, game.settle(D, NOW, 500, "repair"))
        self.assertEqual([s["machines"] for s in steps[:3]], [[1, 2], [1, 2], [1, 2, 3]])
        self.assertEqual([s["hour"] for s in steps if s["night"]], [18, 19, 20, 21])
        per_hour = [b["made"] - a["made"] for a, b in zip(steps, steps[1:])]
        self.assertLess(per_hour[0], per_hour[-1])  # 기계 2대일 때보다 3대일 때 한 시간에 더 만든다

    def test_정상_가동은_밤이_없다(self):
        steps = game.timeline(D, game.settle(D, NOW, 300, "normal"))
        self.assertEqual(len(steps), 9)
        self.assertFalse(any(s["night"] or 3 in s["machines"] for s in steps))

    def test_만들_것이_없으면_기계가_쉰다(self):
        self.assertEqual(game.timeline(D, game.settle(D, NOW, 40, "repair"))[0]["machines"], [])

    def test_장면_속_한마디(self):
        steps = game.timeline(D, game.settle(D, NOW, 500, "overtime"))
        self.assertEqual([s["say"]["who"] for s in steps if s["say"]], ["quality", "production"])
        self.assertEqual(steps[-1]["ship_say"], D["shouts"]["ship_short"])
        self.assertIsNone(game.timeline(D, game.settle(D, NOW, 0, "normal"))[-1]["ship_say"])


class Numbers(unittest.TestCase):
    def test_만_단위도_같은_숫자로_본다(self):
        self.assertEqual(agents.numbers("2만 원, 180만 원, 5%"), agents.numbers("20,000원 1800000원 5.0"))
        self.assertNotEqual(agents.numbers("2만"), agents.numbers("2"))

    def test_만과_천이_섞여도_읽는다(self):
        known = agents.numbers("오늘 손익 3,231,000원")
        for text in ("323만 1,000원", "323만 1천 원", "323만1천원", "3,231,000원"):
            self.assertEqual(agents.unknown_numbers(text, known), [], text)
        self.assertEqual(agents.unknown_numbers("323만 5천 원", known), ["3235000"])

    def test_붙어_있어도_각자_자료에_있으면_통과(self):
        self.assertEqual(agents.unknown_numbers("30만 3호기", agents.numbers("30만 원, 3호기")), [])


class Agents(unittest.TestCase):
    def test_없는_숫자는_다시_시킨다(self):
        ai_on(self, side_effect=["777개 됩니다", "300개가 한계입니다"])
        r = agents.opinion(D, "production")
        self.assertEqual((agents.ask_llm.call_count, r["text"], r["unknown"], r["source"]), (2, "300개가 한계입니다", [], "ai"))

    def test_또_틀리면_표시한다(self):
        ai_on(self, return_value="777개 됩니다")
        self.assertEqual(agents.opinion(D, "production")["unknown"], ["777"])

    def test_질문에만_있던_숫자를_말하면_잡힌다(self):
        ai_on(self, return_value="네, 450개까지 됩니다.")
        r = agents.answer(D, "production", "450개까지 됩니까?", [])
        self.assertEqual(r["unknown"], ["450"])

    def test_AI가_실패하면_대본이고_다시_부르지_않는다(self):
        ai_on(self, side_effect=OSError("꺼짐"))
        self.assertEqual(agents.opinion(D, "sales")["source"], "script")
        self.assertEqual(agents.opinion(D, "quality")["text"], D["agents"]["quality"]["script"])
        self.assertEqual((agents.ask_llm.call_count, agents.ready), (1, False))

    def test_AI_PC가_대답하지_않으면_부르지도_않는다(self):
        ai_on(self, return_value="네")
        agents.check.return_value = False
        self.assertEqual(agents.opinion(D, "sales")["source"], "script")
        self.assertEqual((agents.ask_llm.call_count, agents.ready), (0, False))

    def test_속사정은_질문할_때만_준다(self):
        ai_on(self, return_value="네")
        for key, a in D["agents"].items():
            agents.opinion(D, key)
            self.assertNotIn(a["secret"], "".join(agents.ask_llm.call_args[0][:2]))
            agents.answer(D, key, "괜찮습니까?", [])
            self.assertIn(a["secret"], agents.ask_llm.call_args[0][0])

    def test_부서장은_남의_사실을_받지_않는다(self):
        ai_on(self, return_value=YES)
        agents.answer(D, "sales", "괜찮습니까?", [])
        asked = ["".join(agents.ask_llm.call_args[0][:2])]
        agents.review(D, "sales", 500, "repair", 40, [], True)
        asked.append("".join(agents.ask_llm.call_args[0][:2]))
        for other in ("production", "quality"):
            for fact in D["agents"][other]["facts"] + [D["agents"][other]["secret"]]:
                self.assertNotIn(fact, asked[0])
                self.assertNotIn(fact, asked[1])

    def test_질문에는_들은_말이_함께_간다(self):
        ai_on(self, return_value="네")
        agents.answer(D, "sales", "정말입니까?", [{"name": "생산부장", "text": "300개가 한계입니다"}])
        self.assertIn("생산부장: 300개가 한계입니다", agents.ask_llm.call_args[0][1])

    def test_대본_답은_핵심어로_고르고_모르면_횟수를_쓰지_않는다(self):
        agents.ready = False
        sales = D["agents"]["sales"]
        a = agents.answer(D, "sales", "거래처 사정은 어떻습니까?", [])
        self.assertEqual((a["text"], a["counted"], a["revealed"], a["source"]), (sales["script_answers"][0]["text"], True, True, "script"))
        b = agents.answer(D, "sales", "위약금은 얼마죠?", [])
        self.assertEqual((b["text"], b["revealed"]), (sales["script_answers"][1]["text"], False))
        c = agents.answer(D, "sales", "점심 뭐 먹죠?", [])
        self.assertEqual((c["text"], c["counted"]), ("그건 제가 잘 모릅니다.", False))

    def test_일지는_정산된_숫자와_반대한_사람을_받는다(self):
        r = game.settle(D, NOW, 500, "normal")
        ai_on(self, return_value='{"result": "334개를 납품했다.", "view": "약속을 중시한다."}')
        self.assertEqual(agents.record(D, r, ["생산부장"])["unknown"], [])
        self.assertIn("3호기는 고치지 않아", agents.ask_llm.call_args[0][1])
        self.assertIn("생산부장이 반대했지만", agents.ask_llm.call_args[0][1])
        agents.ask_llm.return_value = '{"result": "999개를 납품했다.", "view": "약속을 중시한다."}'
        self.assertEqual(agents.record(D, r, [])["unknown"], ["999"])


class Hiring(unittest.TestCase):
    def open(self, *staff):
        now = {**state(), "staff": list(staff)}
        return now, game.open_day(2, now)

    def test_직원의_효과와_약점은_코드가_계산한다(self):
        now, day = self.open()
        with_now, with_day = self.open("mechanic", "clerk", "buyer", "seller")
        for a, b in zip(day["modes"].values(), with_day["modes"].values()):
            self.assertEqual(b["per_machine"] - a["per_machine"], 20)
            self.assertEqual(b["defect_pct"] - a["defect_pct"], 1)  # 구매 담당의 약점
        self.assertEqual(with_day["order"]["material"] - day["order"]["material"], -1000)
        self.assertEqual(with_day["order"]["qty"] - day["order"]["qty"], 60)
        a, b = game.settle(day, now, 200, "normal"), game.settle(with_day, with_now, 200, "normal")
        self.assertEqual(b["wages"], 150_000 + 80_000 + 90_000 + 100_000)
        self.assertEqual(b["profit"], b["sales"] - b["material"] - b["extra"] - b["penalty"] - b["wages"])
        self.assertEqual((a["fatigue_change"], b["fatigue_change"]), (0, 0))  # 기사 +5, 총무 -5
        self.assertEqual(b["trust_change"] - a["trust_change"], -3)
        self.assertEqual(b["end"]["staff"], ["mechanic", "clerk", "buyer", "seller"])

    def test_이력서에_적은_효과와_자료가_맞는다(self):
        seen = set()
        for n in range(1, 5):
            people = game.candidates(n)
            self.assertEqual(len(people), 2)
            for p in people:
                self.assertNotIn(p["id"], seen)
                seen.add(p["id"])
                self.assertEqual(len(p["effect"]), 1)
                number = str(abs(next(iter(p["effect"].values()))))
                self.assertIn(number, p["claim"])
                self.assertEqual(bool(p["catch"]), bool(p["catch_effect"]))
                self.assertEqual(agents.unknown_numbers(p["pitch"], agents.numbers(p["resume"] + p["claim"])), [])
        self.assertEqual(game.candidates(5), [])

    def test_자기소개와_인사담당에게는_약점을_주지_않는다(self):
        p = game.candidates(1)[0]
        ai_on(self, return_value="열심히 하겠습니다.")
        agents.pitch(p)
        agents.probe(p, "열심히 하겠습니다.", "상황")
        for call in agents.ask_llm.call_args_list:
            self.assertNotIn(p["secret"], str(call))
        agents.reply(p, "단점은요?")
        self.assertIn(p["secret"], str(agents.ask_llm.call_args))


class Foreign(unittest.TestCase):
    def test_앞사람을_부르지_않으면_한_번만_다시_시킨다(self):
        ai_on(self, side_effect=["안 됩니다.", "영업부장님, 그건 안 됩니다.", "안 됩니다.", "그래도 안 됩니다."])
        for want in ("영업부장님, 그건 안 됩니다.", "그래도 안 됩니다."):
            self.assertEqual(agents.speak("", "", {"text": "대본"}, "", call=["영업부장"])["text"], want)

    def test_끝에_붙은_숫자만_지운다(self):
        ai_on(self, side_effect=["열심히 하겠습니다.  \n100000", "모두 300개입니다."])
        self.assertEqual(agents.speak("", "", {"text": "대본"}, "")["text"], "열심히 하겠습니다.")
        self.assertEqual(agents.speak("", "", {"text": "대본"}, "300개")["text"], "모두 300개입니다.")

    def test_총평이_빠뜨린_말이_있으면_대본으로_간다(self):
        now = {**state(), "history": []}
        day = game.open_day(5, now)
        r = game.settle(day, now, day["order"]["qty"], "normal")
        week = game.judge_week(day, r)
        h = [{"day": 5, "promise": 500, "mode_name": "정상 가동", "invest_name": None, "trust_reason": "약속을 지켰다", "profit": 500_000, "against": []}]
        h = [{**h[0], "day": 4, "profit": -30_000}] + h
        good = "다섯째 날에는 500,000원을 버셨습니다. 넷째 날에는 30,000원 손해를 보셨습니다."
        copied = "다섯째 날에는 500,000원을 버셨습니다. 넷째 날에는 수리비가 커서 남은 것이 없었습니다."
        ai_on(self, side_effect=[json.dumps({"text": t}, ensure_ascii=False) for t in (copied, good, copied, copied)])
        failed = "·".join(c["name"] for c in week["checks"] if not c["ok"])
        ending = f" 마지막 심사에서는 {failed} 기준을 넘지 못해 큰 계약을 놓쳤습니다. 수고하셨습니다, {week['title']}님."
        self.assertEqual(agents.farewell(day, h, week)["text"], good + ending)
        said = agents.farewell(day, h, week)
        self.assertEqual(said["source"], "script")
        self.assertTrue(said["text"].endswith(ending))

    def test_너무_길면_한_번만_다시_시킨다(self):
        ai_on(self, side_effect=["가" * 300, "짧게 말합니다.", "나" * 300, "다" * 300])
        self.assertEqual(agents.speak("", "", {"text": "대본"}, "")["text"], "짧게 말합니다.")
        self.assertEqual(agents.speak("", "", {"text": "대본"}, "")["text"], "다" * 300)

    def test_자주_섞이는_한자말은_고쳐서_살린다(self):
        ai_on(self, return_value="오늘之内로 끝내겠습니다.")
        out = agents.opinion(D, "production")
        self.assertEqual((out["text"], out["source"], agents.ask_llm.call_count), ("오늘 안에 끝내겠습니다.", "ai", 1))

    def test_한자가_섞이면_다시_시키고_또_섞이면_대본으로_간다(self):
        ai_on(self, side_effect=["오늘完成 보냅니다.", "오늘 안에 보냅니다.", "完成", "完成"])
        self.assertEqual(agents.speak("", "", {"text": "대본"}, "")["text"], "오늘 안에 보냅니다.")
        self.assertEqual(agents.speak("", "", {"text": "대본"}, "")["source"], "script")


class Review(unittest.TestCase):
    def test_JSON_판단을_읽는다(self):
        self.assertEqual(agents.read_judgement('{"stance": "반대", "text": " 안 됩니다. "}'), {"stance": "반대", "text": "안 됩니다."})
        for bad in ("안 됩니다", "[]", '{"stance": "글쎄", "text": "음"}', '{"stance": "찬성"}', '{"stance": "찬성", "text": 3}', '{"stance": "찬성", "text": ""}'):
            self.assertIsNone(agents.read_judgement(bad), bad)

    def test_형식이_틀리면_다시_시키고_또_틀리면_대본(self):
        ai_on(self, side_effect=["반대합니다", '{"stance": "반대", "text": "500개는 무리입니다."}'])
        r = agents.review(D, "production", 500, "normal", 40, [], False)
        self.assertEqual((r["stance"], r["source"], agents.ask_llm.call_count), ("반대", "ai", 2))
        agents.ask_llm.side_effect = ["반대합니다", "반대라니까요"]
        r = agents.review(D, "production", 500, "normal", 40, [], False)
        self.assertEqual((r["source"], r["stance"], agents.ready), ("script", "반대", True))  # 형식 문제는 AI를 끄지 않는다

    def test_판단에도_숫자_검사를_한다(self):
        ai_on(self, return_value='{"stance": "찬성", "text": "777개도 됩니다."}')
        self.assertEqual(agents.review(D, "sales", 500, "repair", 40, [], False)["unknown"], ["777"])

    def test_확인된_사실은_자기_부서_것만_받는다(self):
        facts = {k: " ".join(agents.check_plan(D, k, 500, "normal", 40)) for k in D["agents"]}
        self.assertIn("전부 약속", facts["sales"])
        self.assertIn("최대 340개라서, 약속한 500개를 만들 수 없다", facts["production"])
        self.assertNotIn("340", facts["sales"] + facts["quality"])
        self.assertNotIn("%", "".join(facts.values()))  # 속사정인 불량률은 새지 않는다
        self.assertIn("주문의 84%", agents.check_plan(D, "sales", 420, "overtime", 40)[0])

    def test_앞사람의_판단을_받고_속사정은_털어놓은_사람만_받는다(self):
        ai_on(self, return_value=YES)
        earlier = [{"name": "영업부장", "stance": "찬성", "text": "전부 받읍시다."}]
        agents.review(D, "production", 500, "repair", 40, earlier, False)
        system, user = agents.ask_llm.call_args[0][:2]
        self.assertIn("- 영업부장 [찬성]: 전부 받읍시다.", user)
        self.assertIn("500개 약속", user)
        self.assertNotIn(D["agents"]["production"]["secret"], system + user)
        agents.review(D, "production", 500, "repair", 40, earlier, True)
        self.assertIn(D["agents"]["production"]["secret"], agents.ask_llm.call_args[0][0])
        self.assertEqual(agents.ask_llm.call_args[1]["schema"], agents.JUDGEMENT)

    def test_대본_판단은_지시안에_따라_달라진다(self):
        def stances(promise, mode):
            return [agents.script_review(D, k, promise, mode, 40)["stance"] for k in D["agents"]]
        self.assertEqual(stances(500, "repair"), ["찬성", "반대", "반대"])
        self.assertEqual(stances(400, "overtime"), ["조건부", "조건부", "조건부"])
        self.assertEqual(stances(300, "normal"), ["조건부", "찬성", "찬성"])
        self.assertEqual(stances(500, "normal"), ["찬성", "반대", "찬성"])
        self.assertEqual(stances(100, "normal"), ["반대", "찬성", "찬성"])
        for k in D["agents"]:  # 대본 판단은 속사정의 숫자를 말하지 않는다
            for mode in D["modes"]:
                self.assertEqual(agents.numbers(agents.script_review(D, k, 500, mode, 40)["text"]), set())


class Server(unittest.TestCase):
    """요청 한 판을 차례로 해 본다. AI는 가짜 응답, 기록은 임시 폴더."""

    def setUp(self):
        ai_on(self, return_value=YES)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        for p in (patch("server.HERE", Path(self.tmp.name)), patch("server.background", lambda job, *a: job(*a))):
            p.start()
            self.addCleanup(p.stop)
        self.g = server.new_game()

    def hear_all(self):
        for key in D["agents"]:
            server.talk(self.g, {"agent": key})

    def show(self, promise, mode):
        server.review(self.g, {"promise": promise, "mode": mode})
        for _ in D["agents"]:
            server.opine(self.g, {})

    def test_속사정과_불량률은_브라우저로_가지_않는다(self):
        self.hear_all()
        self.show(500, "repair")
        sent = json.dumps(server.view(self.g), ensure_ascii=False)
        for a in D["agents"].values():
            for hidden in [a["secret"], a["script"], a["goal"]] + [x["text"] for x in a["script_answers"]]:
                self.assertNotIn(hidden, sent)
        for hidden in ("defect_pct", "penalty", "split_min", "script_answers", "shouts"):
            self.assertNotIn(hidden, sent)

    def test_첫_대사는_한_번만_만든다(self):
        server.prepare(self.g)
        self.hear_all()
        server.talk(self.g, {"agent": "sales"})
        self.assertEqual(agents.ask_llm.call_count, 3)
        self.assertEqual([h["key"] for h in self.g["heard"]], list(D["agents"]))

    def test_다_듣기_전에는_지시안을_보여_줄_수_없다(self):
        server.talk(self.g, {"agent": "sales"})
        with self.assertRaises(ValueError):
            server.review(self.g, {"promise": 300, "mode": "normal"})

    def test_검토_없이는_확정할_수_없다(self):
        self.hear_all()
        with self.assertRaises(ValueError):
            server.decide(self.g, {})

    def test_질문은_두_번까지_들은_사람에게만(self):
        with self.assertRaises(ValueError):
            server.ask(self.g, {"agent": "sales", "question": "왜요?"})
        self.hear_all()
        for _ in range(game.MAX_QUESTIONS):
            server.ask(self.g, {"agent": "sales", "question": "왜요?"})
        with self.assertRaises(ValueError):
            server.ask(self.g, {"agent": "sales", "question": "왜요?"})
        self.assertEqual(server.view(self.g)["questions_left"], 0)

    def test_문자열이_아닌_입력은_거절한다(self):
        self.hear_all()
        for action, body in [(server.talk, {"agent": ["sales"]}), (server.talk, {"agent": {}}), (server.talk, {}),
                             (server.ask, {"agent": "sales", "question": 5}), (server.ask, {"agent": "sales", "question": ["왜"]}),
                             (server.ask, {"agent": 1, "question": "왜"}), (server.ask, {"agent": "sales", "question": "  "}),
                             (server.review, {"promise": 300, "mode": ["normal"]}), (server.review, {"promise": 300, "mode": None}),
                             (server.review, {"promise": "300", "mode": "normal"}), (server.review, {})]:
            with self.assertRaises(ValueError, msg=body):
                action(self.g, body)
        self.assertEqual((self.g["questions"], self.g["reviews"]), ([], []))

    def test_검토는_차례로_말하고_앞사람_말을_받는다(self):
        self.hear_all()
        server.ask(self.g, {"agent": "quality", "question": "불량률은요?"})
        server.review(self.g, {"promise": 400, "mode": "overtime"})
        server.opine(self.g, {})
        self.assertIn("(네가 처음 말한다)", agents.ask_llm.call_args[0][1])
        self.assertEqual(len(server.view(self.g)["reviews"][0]["opinions"]), 1)  # 한 명 말할 때마다 화면에 나온다
        server.opine(self.g, {})
        self.assertIn("- 영업부장 [찬성]: 좋습니다.", agents.ask_llm.call_args[0][1])
        self.assertNotIn(D["agents"]["production"]["secret"], agents.ask_llm.call_args[0][0])
        server.opine(self.g, {})  # 품질부장은 질문으로 속사정을 꺼냈다
        self.assertIn(D["agents"]["quality"]["secret"], agents.ask_llm.call_args[0][0])
        self.assertEqual([o["key"] for o in self.g["reviews"][0]["opinions"]], list(D["agents"]))
        with self.assertRaises(ValueError):
            server.opine(self.g, {})

    def test_지시안은_두_번까지_보여_주고_마지막_안으로_확정한다(self):
        self.hear_all()
        self.show(500, "repair")
        self.show(400, "overtime")
        with self.assertRaises(ValueError):
            server.review(self.g, {"promise": 300, "mode": "normal"})
        self.assertEqual(server.view(self.g)["reviews_left"], 0)
        server.decide(self.g, {"promise": 0, "mode": "normal"})  # 요청에 딴 값을 넣어도 마지막으로 보여 준 안이 확정된다
        v = server.view(self.g)
        self.assertEqual(v["result"], game.settle(D, NOW, 400, "overtime"))
        self.assertEqual(v["timeline"][-1]["made"], v["result"]["made"])
        saved = json.loads(next((Path(self.tmp.name) / "plays").glob("play_*_day1.json")).read_text(encoding="utf-8"))
        self.assertEqual((saved["result"]["profit"], len(saved["heard"]), len(saved["reviews"])), (3_531_000, 3, 2))
        self.assertEqual(len(saved["reviews"][1]["opinions"]), 3)
        for action in (server.decide, server.opine):  # 두 번 지시할 수 없다
            with self.assertRaises(ValueError):
                action(self.g, {})
        self.assertTrue(v["next_day"])

    def test_반대를_무릅쓰면_일지_담당이_안다(self):
        agents.ask_llm.return_value = '{"stance": "반대", "text": "안 됩니다."}'
        self.hear_all()
        self.show(500, "repair")
        server.decide(self.g, {})
        self.assertTrue(any("영업부장·생산부장·품질부장이 반대했지만" in c[0][1] for c in agents.ask_llm.call_args_list))

    def test_검토_도중에도_확정할_수_있다(self):
        self.hear_all()
        server.review(self.g, {"promise": 300, "mode": "normal"})
        server.opine(self.g, {})
        server.decide(self.g, {})
        self.assertEqual(self.g["result"]["promise"], 300)

    def test_AI가_꺼져_있어도_끝까지_간다(self):
        agents.ready = False
        self.hear_all()
        server.ask(self.g, {"agent": "quality", "question": "잔업하면 불량률은요?"})
        server.ask(self.g, {"agent": "quality", "question": "오늘 날씨는요?"})
        self.show(500, "repair")
        server.decide(self.g, {})
        v = server.view(self.g)
        said = v["heard"] + v["questions"] + v["reviews"][0]["opinions"] + [v["record"]]
        self.assertEqual({x["source"] for x in said}, {"script"})
        self.assertEqual(v["questions_left"], game.MAX_QUESTIONS - 1)  # 모른다고 한 질문은 세지 않는다
        self.assertEqual([o["stance"] for o in v["reviews"][0]["opinions"]], ["찬성", "반대", "반대"])
        self.assertIn("생산부장·품질부장의 반대", v["record"]["text"])
        self.assertEqual(agents.ask_llm.call_count, 0)

    def test_이틀을_이어서_한다(self):
        agents.ask_llm.return_value = '{"stance": "반대", "text": "안 됩니다."}'
        self.hear_all()
        self.show(420, "overtime")
        server.decide(self.g, {})
        server.next_day(self.g, {})
        g = server.G
        v = server.view(g)
        self.assertEqual((v["day"], v["now"]["cash"], v["order"]["qty"], list(v["invest"])), (2, 13_700_000, 430, ["machine", "lounge", "scanner"]))
        sent = json.dumps(v, ensure_ascii=False)
        for a in g["day"]["agents"].values():
            self.assertNotIn(a["secret"], sent)
            self.assertNotIn(a["memory"], sent)
        self.assertNotIn("defect_pct", sent)
        for key in v["agents"]:
            server.talk(g, {"agent": key})
        self.assertIn("너는 반대했지만 공장장은 그대로 밀어붙였다", agents.ask_llm.call_args[0][0])  # 어제 일을 기억한다
        server.review(g, {"promise": 380, "mode": "overtime", "invest": "lounge"})
        for _ in v["agents"]:
            server.opine(g, {})
        server.decide(g, {})
        self.assertEqual(g["result"], game.settle(g["day"], g["now"], 380, "overtime", "lounge"))
        self.assertTrue(server.view(g)["next_day"])
        server.again(g, {})
        self.assertEqual((server.G["day"]["day"], server.G["now"]["cash"]), (2, 13_700_000))
        server.again(server.G, {"day": 1})
        self.assertEqual((server.G["day"]["day"], server.G["now"]), (1, NOW))

    def finish_day(self):
        self.hear_all()
        self.show(300, "normal")
        server.decide(self.g, {})

    def test_인사담당이_지원자에게_묻고_추천하면_뽑는다(self):
        with self.assertRaises(ValueError):
            server.meet(self.g, {"id": "mechanic"})  # 정산 전에는 지원자가 없다
        self.finish_day()
        v = server.view(self.g)
        self.assertEqual([c["id"] for c in v["candidates"]], ["mechanic", "clerk"])
        for p in game.candidates(1):
            self.assertNotIn(p["secret"], json.dumps(v, ensure_ascii=False))
            self.assertNotIn("catch", v["candidates"][0])
        agents.ask_llm.return_value = "그렇습니다."
        server.advise(self.g, {})
        server.advise(self.g, {})
        self.assertIsNone(self.g["advice"])
        agents.ask_llm.return_value = '{"text": "오하나를 권합니다.", "pick": "오하나"}'
        server.advise(self.g, {})
        v = server.view(self.g)
        self.assertEqual(v["advice"]["pick"], "오하나")
        self.assertEqual([[q["by"] for q in c["questions"]] for c in v["candidates"]], [["hr"], ["hr"]])
        self.assertEqual(v["interview_left"], 2)  # 인사담당의 질문은 공장장의 횟수를 쓰지 않는다
        server.hire(self.g, {"id": "mechanic"})
        with self.assertRaises(ValueError):
            server.hire(self.g, {"id": "clerk"})
        with patch("builtins.print"):
            server.new_game()
            server.resume()
        self.assertEqual(server.G["hired"], "mechanic")
        server.next_day(server.G, {})
        v = server.view(server.G)
        self.assertEqual([(s["id"], bool(s["catch"])) for s in v["staff"]], [("mechanic", True)])
        self.assertEqual(server.G["day"]["modes"]["normal"]["per_machine"], 170)

    def test_저녁에_한_명을_내보내면_다음_날부터_없다(self):
        with self.assertRaises(ValueError):  # 낮에는 안 된다
            server.dismiss(self.g, {"id": "mechanic"})
        self.hear_all()
        self.show(420, "overtime")
        server.decide(self.g, {})
        with self.assertRaises(ValueError):  # 아직 함께 일하지 않는 사람
            server.dismiss(self.g, {"id": "mechanic"})
        server.hire(self.g, {"id": "mechanic"})
        server.next_day(self.g, {})
        g = server.G
        for key in g["day"]["agents"]:
            server.talk(g, {"agent": key})
        server.review(g, {"promise": 200, "mode": "normal"})
        for _ in g["day"]["agents"]:
            server.opine(g, {})
        server.decide(g, {})
        end = dict(g["result"]["end"])
        server.dismiss(g, {"id": "mechanic"})
        with self.assertRaises(ValueError):  # 하루에 한 명만
            server.dismiss(g, {"id": "mechanic"})
        v = server.view(g)
        self.assertEqual((v["tonight"]["cash"], v["tonight"]["fatigue"]), (end["cash"] - 150000, end["fatigue"] + game.LEAVE_FATIGUE))
        self.assertEqual(g["result"]["end"], end)  # 정산표는 그대로다
        with patch("builtins.print"):
            server.new_game()
            server.resume()
        self.assertEqual(server.view(server.G), v)
        server.next_day(server.G, {})
        g = server.G
        self.assertEqual((g["now"]["staff"], g["day"]["crew"]["wages"]), ([], 0))
        self.assertEqual((g["now"]["cash"], g["now"]["fatigue"]), (v["tonight"]["cash"], v["tonight"]["fatigue"]))
        self.assertIn("강민규 님을 내보냈다", g["day"]["agents"]["production"]["memory"])

    def test_내보내면_돌발_사건_후보가_생긴다(self):
        r = game.settle(D, NOW, 400, "overtime")
        ids = lambda fired: {o["id"] for o in game.surprises(D, r, [], [], fired)}
        self.assertEqual(ids("강민규") - ids(None), {"desk"})

    def test_면접_질문은_저녁마다_두_번(self):
        self.finish_day()
        server.interview(self.g, {"id": "mechanic", "question": "단점은요?"})
        server.interview(self.g, {"id": "clerk", "question": "단점은요?"})
        with self.assertRaises(ValueError):
            server.interview(self.g, {"id": "clerk", "question": "또요?"})
        with self.assertRaises(ValueError):
            server.hire(self.g, {"id": "없는 사람"})

    def test_닷새를_이어서_끝내면_심사와_총평이_나온다(self):
        agents.ask_llm.return_value = '{"stance": "조건부", "text": "생각해 보시죠."}'
        for n in range(1, 6):
            g = server.G
            self.assertEqual(g["day"]["day"], n)
            for key in g["day"]["agents"]:
                server.talk(g, {"agent": key})
            order, modes = g["day"]["order"], g["day"]["modes"]
            server.review(g, {"promise": order["split_min"], "mode": "normal" if "normal" in modes else "express"})
            for _ in g["day"]["agents"]:
                server.opine(g, {})
            server.decide(g, {})
            v = server.view(g)
            self.assertEqual((v["next_day"], bool(v["week"])), (n < 5, n == 5))
            if n < 5:
                server.next_day(g, {})
        self.assertEqual(len(v["week"]["checks"]), 3)
        rows = v["week"]["scores"]
        self.assertEqual([x["key"] for x in rows], ["sales", "production", "quality", "client"])
        self.assertTrue(all(1 <= x["score"] <= 10 and x["text"] for x in rows))
        self.assertEqual(v["week"]["total"], sum(x["score"] for x in rows))
        self.assertTrue(v["farewell"]["text"])
        self.assertEqual([x["id"] for x in v["week"]["ending"]], ["client", "floor", "parts", "deal"])
        self.assertTrue(all(x["text"] and "mood" not in x for x in v["week"]["ending"]))
        self.assertEqual(sorted(server.trace(g)["days"]), [1, 2, 3, 4, 5])  # 지난 날의 기록도 함께 본다
        self.assertEqual([h["day"] for h in g["now"]["history"]], [1, 2, 3, 4])
        seen = server.view(g)["days"]  # 이야기 장면이 지난 결정을 기억한다
        self.assertEqual([d["day"] for d in seen], [1, 2, 3, 4])
        self.assertEqual({k for d in seen for k in d}, {"day", "mode", "night", "short", "against"})
        self.assertTrue(all(d["night"] == ("잔업" in d["mode"]) for d in seen))
        with patch("builtins.print"):
            server.new_game()
            server.resume()
        self.assertEqual((server.view(server.G)["week"], server.G["farewell"]), (v["week"], v["farewell"]))

    def test_서버를_껐다_켜도_끝낸_곳에서_이어_간다(self):
        self.hear_all()
        self.show(420, "overtime")
        server.decide(self.g, {})
        before = server.view(self.g)
        with patch("builtins.print"):
            server.new_game()
            server.resume()
            self.assertEqual(server.view(server.G), before)
            server.next_day(server.G, {})
            self.assertEqual(server.G["day"]["order"]["qty"], 430)
            self.assertIn("약속한 420개를 모두 보내 약속을 지켰다. 너는 찬성했다.", server.G["day"]["agents"]["sales"]["memory"])
            next((Path(self.tmp.name) / "plays").glob("*.json")).write_text("깨진 기록", encoding="utf-8")
            server.resume()
        self.assertEqual((server.G["day"]["day"], server.G["result"]), (1, None))

    def test_돌발_사건이_다음_날_아침에_나오고_다시_켜도_그대로다(self):
        self.hear_all()
        self.show(420, "overtime")
        agents.ask_llm.return_value = '{"id": "noise", "why": "공장장님이 어제 밤늦게까지 잔업을 시키셨습니다.", "text": "기계에서 덜컹거리는 소리가 납니다."}'
        server.decide(self.g, {})
        with patch("builtins.print"):
            server.new_game()
            server.resume()
        calls = agents.ask_llm.call_count
        with patch("server.prepare"):
            server.next_day(server.G, {})
        self.assertEqual(agents.ask_llm.call_count, calls)  # 저녁에 골라 둔 것을 쓴다
        v = server.view(server.G)
        self.assertEqual((v["event"]["id"], v["event"]["source"]), ("noise", "ai"))
        self.assertEqual(server.G["now"]["events"], ["noise"])
        server.again(server.G, {})
        self.assertEqual(server.view(server.G)["event"], v["event"])  # 같은 날을 다시 해도 같은 아침이다
        server.again(server.G, {"day": 1})
        self.assertIsNone(server.view(server.G)["event"])

    def test_기록_저장이_실패해도_일지는_나온다(self):
        self.hear_all()
        self.show(300, "normal")
        agents.ask_llm.return_value = DIARY
        with patch("pathlib.Path.write_text", side_effect=OSError("디스크 가득")), patch("builtins.print"):
            server.decide(self.g, {})
        self.assertEqual(server.view(self.g)["record"]["source"], "ai")

    def test_다시_하면_처음_상태로(self):
        self.hear_all()
        self.show(300, "normal")
        server.decide(self.g, {})
        server.again(self.g, {})
        v = server.view(server.G)
        self.assertEqual((v["heard"], v["reviews"], v["result"], v["now"]), ([], [], None, NOW))


class Story(unittest.TestCase):
    """이야기 장면의 대본. 화면 코드(web/story.js)에 있으니 글만 읽어 확인한다."""
    text = (Path(__file__).parent / "web" / "story.js").read_text(encoding="utf-8")

    def test_every_day_has_a_morning_and_an_evening(self):
        for n in range(1, 6):
            self.assertIn(f"  am{n}: {{", self.text)
            self.assertIn(f"  pm{n}: {{", self.text)

    def test_the_story_does_not_give_away_what_must_be_asked(self):
        """물어야 나오는 속사정(300개, 피로 30, 불량률)은 이야기에서 먼저 말하지 않는다."""
        lines = re.findall(r'\["(?:sales|production|quality|owner|hr|rival|rookie|)", "([^"]*)"', self.text)
        self.assertGreater(len(lines), 80)
        for line in lines:
            self.assertNotRegex(line, r"\d+\s*(개|%|퍼센트|만 원)|불량률|성적서|삼백")

    def test_장면_그림과_얼굴이_모두_있고_남는_파일이_없다(self):
        web = Path(__file__).parent / "web"
        files = lambda d: {p.stem for p in (web / d).glob("[a-z]*.webp")}
        self.assertEqual(set(re.findall(r'cg: (?:w\.saved \? )?"(\w+)"', self.text)) | set(re.findall(r'cg: w\.saved \? "\w+" : "(\w+)"', self.text)), files("art"))
        drawn = re.search(r"const DRAWN = \[(.*?)\]", (web / "draw.js").read_text(encoding="utf-8"))[1]
        self.assertEqual(set(re.findall(r'"(\w+)"', drawn)), files("faces"))
        for who in ("rival", "rookie"):
            self.assertIn(f"{who}: {{name", self.text)

    def test_고른_말은_모두_뒤에서_다시_쓰인다(self):
        asked = set(re.findall(r'key: "(\w+)", opts', self.text))
        self.assertEqual(asked, {"letter", "card", "sol", "cha"})
        for key in asked - {"card"}:  # 명함은 그 자리의 대답만 바꾼다
            self.assertIn(f'chose("{key}")', self.text)


class Hard(unittest.TestCase):
    """진짜 공장장(어려운 판)과 닷새째의 빚."""
    setUp, hear_all, show = Server.setUp, Server.hear_all, Server.show

    def start(self, **more):
        return {**game.load_day(1)["start"], "hard": True, **more}

    def test_고정비가_날마다_나가고_쉬운_판에는_없다(self):
        d = game.open_day(1)
        easy, hard = game.settle(d, d["start"], 300, "normal"), game.settle(d, self.start(), 300, "normal")
        self.assertEqual(easy["profit"] - hard["profit"], game.HARD["upkeep"])
        self.assertEqual((easy["upkeep"], easy["lost"], "hard" in easy["end"]), (0, None, False))
        self.assertTrue(hard["end"]["hard"])

    def test_한계를_넘으면_그날로_멈춘다(self):
        d = game.open_day(1)
        for more, plan, kind in (({"cash": 0}, (0, "normal"), "cash"), ({"trust": 40}, (0, "normal"), "trust"), ({"fatigue": 65}, (400, "overtime"), "fatigue")):
            with self.subTest(kind):
                self.assertEqual(game.settle(d, self.start(**more), *plan)["lost"]["kind"], kind)
                self.assertIsNone(game.settle(d, {**d["start"], **more}, *plan)["lost"])  # 쉬운 판은 멈추지 않는다
        self.assertIsNone(game.settle(d, self.start(fatigue=game.HARD["fatigue"] - 16), 380, "overtime")["lost"])

    def test_마지막_날은_멈추지_않고_빚과_심사로_따진다(self):
        d = game.open_day(5, {**self.start(cash=100_000), "outcome": "done"})
        r = game.settle(d, self.start(cash=100_000, trust=20), 0, "normal")
        self.assertIsNone(r["lost"])
        w = game.judge_week(d, r)
        self.assertEqual((w["saved"], w["paid"], w["contract"], w["title"]), (False, False, False, "공장을 떠나보낸 공장장"))
        cuts = game.ending(d, r, [{"day": 5, "made": 0, "defects": 0, "trust_reason": r["trust_reason"]}], w)
        self.assertEqual(cuts[0]["title"], "낯선 간판")
        self.assertEqual(cuts[3]["title"], "작은 사무실")

    def test_빚은_돈으로_갚거나_계약으로_미룬다(self):
        d = game.open_day(5, {**self.start(), "outcome": "done"})
        base = {"promise": d["order"]["split_min"], "delivered": 1, "short": 0, "mode": "rest", "invest": None}
        for cash, tired, want in ((game.HARD["debt"], 90, (True, True, False)), (0, 0, (False, True, True)), (game.HARD["debt"] - 1, 90, (False, False, False))):
            w = game.judge_week(d, {**base, "end": self.start(cash=cash, fatigue=tired)})
            self.assertEqual((w["paid"], w["saved"], w["contract"]), want)

    def test_합격선이_높아지고_부장들도_그대로_말한다(self):
        for now, tired, bad in ((self.start(), 20, 3), (game.load_day(1)["start"], 30, 4)):
            d = game.open_day(5, {**now, "outcome": "done"})
            self.assertEqual((d["final"]["fatigue"], d["final"]["defect_pct"]), (tired, bad))
            self.assertIn(f"피로가 {tired} 이하", d["agents"]["production"]["secret"])
            self.assertIn(f"불량률 {bad}% 이하", d["agents"]["quality"]["secret"])

    def test_난이도를_고르고_다시_해도_이어진다(self):
        self.assertFalse(server.view(self.g)["hard"])
        server.again(self.g, {"day": 1, "hard": True})
        self.assertTrue(server.view(server.G)["hard"])
        self.assertEqual(server.view(server.G)["debt"], game.HARD["debt"])
        for body in ({}, {"day": 1}):
            server.again(server.G, body)
            self.assertTrue(server.G["now"]["hard"])
        server.again(server.G, {"day": 1, "hard": False})
        self.assertFalse(server.view(server.G)["hard"])
        for bad in ("yes", 1, None):
            with self.assertRaises(ValueError):
                server.again(server.G, {"day": 1, "hard": bad})

    def test_멈추면_면접도_다음_날도_없고_그날_아침부터_다시_한다(self):
        server.again(self.g, {"day": 1, "hard": True})
        self.g = server.G
        self.g["now"]["trust"] = 40
        self.hear_all()
        self.show(0, "normal")
        server.decide(self.g, {})
        v = server.view(self.g)
        self.assertEqual((v["result"]["lost"]["kind"], v["next_day"], v["candidates"]), ("trust", False, []))
        self.assertIsNone(server.foresee(self.g))
        with self.assertRaises(ValueError):
            server.next_day(self.g, {})
        server.again(self.g, {})
        self.assertEqual((server.G["now"]["trust"], server.G["now"]["hard"], server.G["result"]), (40, True, None))

    def test_뻔한_방법으로는_어려운_판을_이기지_못한다(self):
        """늘 전부 약속하거나, 늘 안전하게만 하거나, 늘 거절하면 공장을 잃는다."""
        first = lambda d: next(iter(d["modes"]))
        last = lambda d: list(d["modes"])[-1]
        for name, plan in (("전부", lambda d: (d["order"]["qty"], last(d))), ("최소", lambda d: (d["order"]["split_min"], first(d))), ("거절", lambda d: (0, first(d)))):
            now, week = self.start(), None
            for n in range(1, 6):
                now = game.overnight(n, now) if n > 1 else now
                d = game.open_day(n, now if n > 1 else None)
                r = game.settle(d, now, *plan(d))
                now = r["end"]
                if r["lost"]:
                    break
            self.assertTrue(r["lost"] or not game.judge_week(d, r)["saved"], name)

    def test_잘하면_빚도_갚고_계약도_딸_수_있다(self):
        now = self.start()
        for n, (promise, mode, invest, stock, hired) in enumerate(((500, "repair", None, True, "clerk"), (290, "rest", "lounge", True, None), (440, "express", None, False, "buyer"), (560, "overtime", None, False, None), (540, "overtime", "scanner", False, None)), 1):
            now = game.overnight(n, now) if n > 1 else now
            d = game.open_day(n, now if n > 1 else None)
            r = game.settle(d, now, promise, mode, invest, stock)
            self.assertIsNone(r["lost"])
            now = {**r["end"], "staff": r["end"]["staff"] + ([hired] if hired else [])}
        w = game.judge_week(d, r)
        self.assertEqual((w["contract"], w["paid"], w["title"]), (True, True, "빚도 갚고 계약도 따낸 공장장"))


class Meeting(unittest.TestCase):
    """부장 회의와 에이전트 기록."""
    setUp, hear_all = Server.setUp, Server.hear_all

    def split(self):
        """영업은 찬성, 생산은 조건부, 품질은 반대하게 한다."""
        self.hear_all()
        server.review(self.g, {"promise": 500, "mode": "repair"})
        for stance in ("찬성", "조건부", "반대"):
            agents.ask_llm.return_value = f'{{"stance": "{stance}", "text": "영업부장님, 생산부장님, 제 생각은 이렇습니다."}}'
            server.opine(self.g, {})

    def test_의견이_갈려야_열리고_한_사람이_한_번씩만_말한다(self):
        self.hear_all()
        server.review(self.g, {"promise": 500, "mode": "repair"})
        with self.assertRaises(ValueError):  # 판단이 끝나기 전
            server.debate(self.g, {})
        for _ in range(3):
            server.opine(self.g, {})
        with self.assertRaises(ValueError):  # 모두 찬성
            server.debate(self.g, {})
        server.again(self.g, {})
        self.g = server.G
        self.split()
        for _ in range(3):
            server.debate(self.g, {})
        self.assertEqual([x["key"] for x in self.g["reviews"][0]["meeting"]], ["sales", "production", "quality"])
        with self.assertRaises(ValueError):
            server.debate(self.g, {})

    def test_상대는_판단이_가장_다른_사람이고_한_걸음만_움직인다(self):
        self.split()
        agents.ask_llm.return_value = '{"stance": "반대", "text": "품질부장님, 알겠습니다."}'  # 찬성에서 반대로 두 걸음은 받지 않는다
        server.debate(self.g, {})
        said = self.g["reviews"][0]["meeting"][0]
        self.assertEqual((said["to"], said["stance"], said["source"]), ("품질부장", "찬성", "script"))
        agents.ask_llm.return_value = '{"stance": "조건부", "text": "영업부장님, 그 말씀은 받아들이겠습니다."}'
        server.debate(self.g, {})
        server.debate(self.g, {})
        last = self.g["reviews"][0]["meeting"][2]
        self.assertEqual((last["to"], last["before"], last["stance"]), ("영업부장", "반대", "조건부"))
        self.assertEqual(server.opposed(self.g), [])  # 회의에서 물러섰으면 끝까지 반대한 것이 아니다
        server.decide(self.g, {})
        self.assertEqual(server.summary(self.g)["against"], [])
        self.assertIn("너는 조건을 달고 따랐다", server.remember(self.g)["quality"])

    def test_회의에서도_남의_속사정은_받지_않는다(self):
        self.split()
        for _ in range(3):
            server.debate(self.g, {})
        for call in agents.ask_llm.call_args_list[-6:]:
            for a in D["agents"].values():
                self.assertNotIn(a["secret"], call[0][0] + call[0][1])

    def test_기록은_정산이_끝나야_보이고_받은_것과_걸린_것이_남는다(self):
        self.hear_all()
        agents.ask_llm.side_effect = ["777개 됩니다.", "모르겠습니다."]
        server.ask(self.g, {"agent": "quality", "question": "몇 개 됩니까?"})
        agents.ask_llm.side_effect = None
        server.review(self.g, {"promise": 300, "mode": "normal"})
        self.assertEqual(server.trace(self.g)["days"], {})
        server.decide(self.g, {})
        rows = server.trace(self.g)["days"][1]
        row = next(x for x in rows if x["job"] == "질문에 답하기")
        self.assertEqual([t["problem"] for t in row["tries"]], ["자료에 없는 숫자: 777", None])
        self.assertIn(D["agents"]["quality"]["secret"], [x["text"] for x in row["given"]])
        self.assertIn("공장 일지", [x["job"] for x in rows])
        saved = json.loads(next((Path(self.tmp.name) / "plays").glob("*.json")).read_text(encoding="utf-8"))
        self.assertEqual(saved["trace"], self.g["trace"])

    def test_오늘_온_지원자의_약점은_기록에서도_가린다(self):
        self.hear_all()
        server.review(self.g, {"promise": 300, "mode": "normal"})
        server.decide(self.g, {})
        p = game.candidates(1)[0]
        server.interview(self.g, {"id": p["id"], "question": "약점은요?"})
        self.assertNotIn(p["secret"], json.dumps(server.trace(self.g), ensure_ascii=False))
        with patch("server.prepare"):
            server.next_day(self.g, {})
        self.assertIn(p["secret"], json.dumps(server.trace(server.G), ensure_ascii=False))


class Advice(unittest.TestCase):
    def test_글에서_권하는_사람과_고른_사람이_다르면_다시_시킨다(self):
        people = game.candidates(2)
        a, b = people[0]["name"], people[1]["name"]
        talks = {p["id"]: ["자기소개: 안녕하세요."] for p in people}
        wrong = json.dumps({"pick": a, "text": f"{a} 씨는 꼼꼼합니다. 따라서 {b} 씨가 더 도움이 됩니다."}, ensure_ascii=False)
        right = json.dumps({"pick": a, "text": f"{a} 씨를 추천합니다. {b} 씨는 도움이 되기 어렵습니다."}, ensure_ascii=False)
        ai_on(self, side_effect=[wrong, right])
        out = agents.advise(people, talks, "현장 피로 20.")
        self.assertEqual((out["pick"], out["source"], agents.ask_llm.call_count), (a, "ai", 2))
        agents.ask_llm.side_effect = [json.dumps({"pick": a, "text": f"{a} 씨는 꼼꼼합니다."}, ensure_ascii=False)]
        self.assertTrue(agents.advise(people, talks, "현장 피로 20.")["text"].endswith(f"저는 {a} 지원자를 추천합니다."))

    def test_급송하는_안에는_대체_철판이_아니라고_알려_준다(self):
        d = game.open_day(3, state())
        for key in d["agents"]:
            self.assertIn("늘 쓰던 철판만 쓴다", agents.plan_text(d, key, 200, "express", 0, None, False))
            self.assertNotIn("늘 쓰던 철판만 쓴다", agents.plan_text(d, key, 200, "substitute", 0, None, False))

    def test_투자할_것이_없는_날에는_부탁을_들어준_것이_없다고_알린다(self):
        d = game.open_day(5, state(owned=["machine", "lounge", "scanner"]))
        self.assertIn("들어준 것은 없다", " ".join(agents.check_plan(d, "production", 100, "overtime", 0)))
        self.assertNotIn("투자", " ".join(agents.check_plan(d, "sales", 100, "overtime", 0)))

    def test_4일차_내역은_더하면_주문과_같고_섞이지_않게_준다(self):
        d = game.open_day(4, state(flags=["substitute"], owed=73, outcome="owed", trust=34))
        self.assertIn("교환품 120개, 지난번에 못 보낸 것 73개, 새 주문 200개이고", d["agents"]["sales"]["facts"][0])
        self.assertIn(f"모두 더하면 {120 + 73 + 200}개다", d["agents"]["sales"]["facts"][0])
        self.assertNotIn("못 보낸", game.open_day(4, state())["agents"]["sales"]["facts"][0])

    def test_회의에서_내놓을_조건은_자기_입장과_맞다(self):
        d = game.open_day(4, state())
        qty = d["order"]["qty"]
        self.assertIn("아래로 줄이면", agents.offer(d, "production", qty, "inspect", 0, "반대")[0])
        self.assertIn("잔업 없는", agents.offer(d, "production", 100, "overtime", 0, "반대")[0])
        self.assertIn("검사 가동", agents.offer(d, "quality", 100, "normal", 0, "조건부")[0])
        self.assertIn(f"모자란 {qty - 200}개", agents.offer(d, "sales", 200, "normal", 0, "조건부")[0])


class Ending(unittest.TestCase):
    def cuts(self, promise=300, mode="normal", **k):
        now = {**state(**k), "flags": list(k.get("flags", ()))}
        d = game.open_day(5, now)
        r = game.settle(d, now, min(promise, d["order"]["qty"]), mode)
        history = [{"day": 5, "made": r["made"], "defects": r["defects"], "trust_reason": r["trust_reason"]}]
        return {c["id"]: c for c in game.ending(d, r, history, game.judge_week(d, r))}

    def test_결정에_따라_장면이_달라진다(self):
        good = self.cuts(trust=80, fatigue=5, owned=["machine"])
        bad = self.cuts(promise=999, mode="overtime", trust=30, fatigue=80, flags=["substitute"])
        self.assertEqual([good[k]["title"] for k in good], ["먼저 걸려 오는 전화", "다섯 시의 퇴근", "비어 있는 불량품 통", "큰별중공업의 트럭"])
        self.assertEqual([bad[k]["title"] for k in bad], ["뜸해진 전화", "비어 가는 자리", "창고 구석의 상자", "다시 온 심사 안내문"])
        self.assertIn("현장", bad["deal"]["cause"])

    def test_투자한_것만_까닭에_나온다(self):
        self.assertIn("휴게실", self.cuts(owned=["lounge"])["floor"]["cause"])
        self.assertNotIn("휴게실", self.cuts()["floor"]["cause"])


class Visitors(unittest.TestCase):
    """도메인으로 여럿이 들어온 것처럼 실제 서버에 요청을 보낸다. AI는 가짜 응답."""
    TUNNEL = {"Host": "game.example.com", "Cf-Connecting-Ip": "203.0.113.5", "X-Forwarded-Proto": "https"}

    def setUp(self):
        ai_on(self, return_value=YES)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        (Path(self.tmp.name) / "web").symlink_to(Path(server.__file__).resolve().parent / "web")
        self.web = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        self.port = self.web.server_address[1]
        for p in (patch("server.HERE", Path(self.tmp.name)), patch("server.background", lambda job, *a: job(*a)), patch("server.PORT", self.port),
                  patch("server.seats", guests.Seats()), patch("server.line", guests.AiLine()), patch("builtins.print")):
            p.start()
            self.addCleanup(p.stop)
        threading.Thread(target=self.web.serve_forever, args=(0.01,), daemon=True).start()
        self.addCleanup(self.web.server_close)
        self.addCleanup(self.web.shutdown)
        self.boss = server.new_game()

    def call(self, path, body=None, cookie=None, raw=None, **headers):
        """(상태 번호, 내용, 새 쿠키, 응답 머리글)"""
        head = {k: v for k, v in {**self.TUNNEL, **headers}.items() if v}
        if cookie:
            head["Cookie"] = "seat=" + cookie
        data = raw if raw is not None else None if body is None else json.dumps(body)
        if data is not None:
            head.setdefault("Content-Type", "application/json")
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request("GET" if data is None else "POST", path, data, head)
        r = c.getresponse()
        text, new = r.read().decode(), r.getheader("Set-Cookie") or ""
        c.close()
        return r.status, json.loads(text) if text[:1] == "{" else text, new.split(";")[0].removeprefix("seat="), dict(r.getheaders())

    def enter(self, **headers):
        code, state, cookie, _ = self.call("/api/state", **headers)
        self.assertEqual((code, state["guest"]), (200, True))
        return cookie

    def test_방문자마다_판이_다르다(self):
        a, b = self.enter(), self.enter()
        self.assertNotEqual(a, b)
        self.call("/api/talk", {"agent": "sales"}, a)
        self.assertEqual([len(self.call("/api/state", cookie=c)[1]["heard"]) for c in (a, b)], [1, 0])
        self.assertEqual(self.boss["heard"], [])  # 발표자의 판도 그대로다

    def test_발표자의_판은_이_맥에서만_보인다(self):
        server.talk(self.boss, {"agent": "sales"})
        local = dict.fromkeys(self.TUNNEL) | {"Host": f"127.0.0.1:{self.port}"}
        code, state, cookie, _ = self.call("/api/state", **local)
        self.assertEqual((code, state["guest"], len(state["heard"]), cookie), (200, False, 1, ""))
        for fake in ({"Host": f"127.0.0.1:{self.port}"}, dict.fromkeys(self.TUNNEL) | {"Host": "evil.example.com"}):  # 주소만 흉내 내도 방문자다
            state = self.call("/api/state", **fake)[1]
            self.assertEqual((state["guest"], state["heard"]), (True, []))

    def test_전달된_흔적이_하나라도_있으면_Host가_이_맥이어도_방문자다(self):
        server.talk(self.boss, {"agent": "sales"})
        clean, here = dict.fromkeys(self.TUNNEL), f"127.0.0.1:{self.port}"
        for name in ("Cf-Connecting-Ip", "CF-RAY", "cf-visitor", "Cdn-Loop", "X-Forwarded-For", "X-Forwarded-Proto", "X-Forwarded-Host", "X-Real-Ip", "Forwarded", "Via", "True-Client-Ip"):
            state = self.call("/api/state", **{**clean, "Host": here, name: "1"})[1]
            self.assertEqual((name, state["guest"], state["heard"]), (name, True, []))
            self.assertEqual(self.call("/api/new", {"day": 1}, **{**clean, "Host": here, name: "1"})[0], 410)  # 발표자 판을 건드리지 못한다
        for host in ("127.0.0.1", "localhost", f"127.0.0.1:{self.port + 1}", f"127.0.0.1:{self.port}.evil.com", f"127.0.0.1:{self.port}, x", " ", f"[::1]:{self.port}"):
            self.assertTrue(self.call("/api/state", **{**clean, "Host": host})[1]["guest"], host)
        for hosts in ((), (here, here), (here, "game.example.com")):  # Host가 없거나 둘 이상
            c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
            c.putrequest("GET", "/api/state", skip_host=True)
            for h in hosts:
                c.putheader("Host", h)
            c.endheaders()
            self.assertTrue(json.loads(c.getresponse().read())["guest"], hosts)
            c.close()
        self.assertIs(server.G, self.boss)
        self.assertEqual(len(self.boss["heard"]), 1)

    def test_방문자의_다음_날과_다시_하기는_자기_판만_바꾼다(self):
        a = self.enter()
        for key in D["agents"]:
            self.call("/api/talk", {"agent": key}, a)
        self.call("/api/review", {"promise": 300, "mode": "normal"}, a)
        for _ in D["agents"]:
            self.call("/api/opine", {}, a)
        self.assertTrue(self.call("/api/decide", {}, a)[1]["result"])
        self.assertEqual(self.call("/api/next", {}, a)[1]["day"], 2)
        self.assertIs(server.G, self.boss)
        self.assertEqual(self.call("/api/new", {"day": 1}, a)[1]["day"], 1)
        self.assertIs(server.G, self.boss)
        self.assertFalse((Path(self.tmp.name) / "plays").exists())  # 방문자의 기록은 남기지 않는다

    def test_쿠키가_없거나_모르는_값이면_행동할_수_없다(self):
        for cookie in (None, "x", "../plays"):
            self.assertEqual(self.call("/api/talk", {"agent": "sales"}, cookie)[0], 410)
        self.assertEqual(self.boss["heard"], [])

    def test_쿠키는_추측할_수_없고_스크립트가_읽지_못한다(self):
        _, _, cookie, head = self.call("/api/state")
        self.assertGreaterEqual(len(cookie), 32)
        for word in ("HttpOnly", "SameSite=Lax", "Secure"):
            self.assertIn(word, head["Set-Cookie"])

    def test_자리가_차면_거절하고_오래_쉰_자리는_내준다(self):
        with patch("guests.MAX_SEATS", 2):
            a, b = self.enter(), self.enter()
            code, said, _, _ = self.call("/api/state")
            self.assertEqual((code, "자리가 모두 찼습니다" in said["error"]), (503, True))
            server.seats.all[a].update(played=True, seen=time.monotonic() - guests.IDLE_WHEN_FULL - 1)
            self.enter()
            self.assertEqual((self.call("/api/talk", {"agent": "sales"}, a)[0], self.call("/api/talk", {"agent": "sales"}, b)[0]), (410, 200))

    def test_오래_쉰_판은_사라진다(self):
        a = self.enter()
        server.seats.all[a]["seen"] -= guests.IDLE_UNTOUCHED + 1
        self.assertEqual(self.call("/api/talk", {"agent": "sales"}, a)[0], 410)

    def test_다시_하기와_새_판을_되풀이하면_막는다(self):
        a = self.enter()
        codes = [self.call("/api/new", {}, a)[0] for _ in range(guests.NEWS_PER_SEAT + 1)]
        self.assertEqual((set(codes[:-1]), codes[-1]), ({200}, 429))
        with patch.object(server.seats.opens, "most", 3):
            self.assertEqual([self.call("/api/state")[0] for _ in range(3)], [200, 200, 429])
            self.assertEqual(self.call("/api/state", **{"Cf-Connecting-Ip": "203.0.113.9"})[0], 200)  # 다른 사람은 들어온다

    def test_다른_터널로_와도_방문자를_주소별로_센다(self):
        other = {"Cf-Connecting-Ip": None, "Host": "name.ngrok-free.app"}
        with patch.object(server.seats.calls, "most", 1):
            codes = [self.call("/", **other, **{"X-Forwarded-For": ip})[0] for ip in ("203.0.113.1", "203.0.113.2", "9.9.9.9, 203.0.113.1")]
        self.assertEqual(codes, [200, 200, 429])  # 방문자가 앞에 써넣은 값은 믿지 않는다
        self.assertTrue(self.call("/api/state", **other, **{"X-Forwarded-For": "203.0.113.3"})[1]["guest"])

    def test_방문자의_재고_쌓기도_참_거짓만_받는다(self):
        a = self.enter()
        for key in D["agents"]:
            self.call("/api/talk", {"agent": key}, a)
        for bad in (1, "true", None, [], {}):
            self.assertEqual(self.call("/api/review", {"promise": 300, "mode": "normal", "stockpile": bad}, a)[0], 400)
        self.assertEqual(self.call("/api/state", cookie=a)[1]["reviews"], [])
        self.assertTrue(self.call("/api/review", {"promise": 300, "mode": "normal", "stockpile": True}, a)[1]["reviews"][0]["stockpile"])

    def test_요청이_너무_많으면_막는다(self):
        with patch.object(server.seats.calls, "most", 2):
            self.assertEqual([self.call("/")[0] for _ in range(3)], [200, 200, 429])

    def test_이상한_본문은_읽지_않고_내부_정보도_주지_않는다(self):
        a = self.enter()
        for raw, head, code in [("x" * 5000, {}, 413), ("{", {}, 400), ("[]", {}, 400), ("[" * 4000, {}, 400), ("{}", {"Content-Type": "text/plain"}, 415), ("{}", {"Content-Length": "-1"}, 413), ("{}", {"Content-Length": "abc"}, 400)]:
            got, said, _, sent = self.call("/api/talk", raw=raw, cookie=a, **head)
            self.assertEqual((got, sent["Server"].strip()), (code, "factory"))
            self.assertNotRegex(said["error"], "[A-Za-z]{6}")
        with patch.dict(server.ACTIONS, {"/api/talk": lambda g, b: 1 / 0}):
            code, said, _, _ = self.call("/api/talk", {}, a)
        self.assertEqual((code, "Zero" in said["error"]), (500, False))

    def test_조각으로_나눠_보낸_본문도_읽는다(self):
        a = self.enter()
        body = b'{"agent": "sales"}'
        for data, code in ((body, 200), (b"x" * 5000, 413)):
            c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
            c.request("POST", "/api/talk", iter([data[:5], data[5:]]), {**self.TUNNEL, "Content-Type": "application/json", "Cookie": "seat=" + a}, encode_chunked=True)
            self.assertEqual(c.getresponse().status, code)
            c.close()

    def test_AI를_깨우는_동안은_꺼짐과_구별해_알린다(self):
        with patch("agents.ready", False), patch("agents.warming", True):
            state = self.call("/api/state")[1]
        self.assertEqual((state["ai_ready"], state["ai_warming"]), (False, True))

    def test_AI_PC가_한_번_대답하지_않아도_다시_묻는다(self):
        ok = MagicMock()
        with patch("urllib.request.urlopen", side_effect=[OSError("끊김"), ok]):
            self.assertTrue(CHECK())
        with patch("urllib.request.urlopen", side_effect=OSError("끊김")) as asked:
            self.assertFalse(CHECK())
        self.assertEqual(asked.call_count, 2)

    def test_만화풍_공장에_쓰는_그림이_모두_있다(self):
        web = Path(__file__).parent / "web"
        paint = (web / "paint.js").read_text(encoding="utf-8")
        need = set(re.findall(r'"(day|snow|night|nsnow|rain|goods|old|oldnight|people)"', paint)) | {"day", "people"}
        self.assertLessEqual(need, {p.stem for p in (web / "map").glob("[a-z]*.webp")})
        who = re.search(r"const WHO = \[(.*?)\]", paint, re.S)[1]
        names = re.findall(r'"(\w+)"', who)
        self.assertEqual((len(names), len(set(names))), (28, 28))
        self.assertIn('src="/paint.js"', (web / "index.html").read_text(encoding="utf-8"))

    def test_웹으로_나가는_파일은_정해_둔_것뿐이다(self):
        for path in ("/", "/?from=chat", "/game.js", "/draw.js", "/air.js", "/sound.js", "/story.js", "/paint.js"):
            self.assertEqual(self.call(path)[0], 200)
        for path in ("/faces/sales.webp", "/art/gate.webp", "/map/day.webp", "/map/people.webp"):
            c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
            c.request("GET", path, headers=self.TUNNEL)
            r = c.getresponse()
            self.assertEqual((r.status, r.headers["Content-Type"], "max-age" in r.headers["Cache-Control"]), (200, "image/webp", True))
            c.close()
        for path in ("/server.py", "/start.command", "/plays/", "/._game.js", "/../server.py", "/%2e%2e/server.py", "/web/game.js", "/data/day1.json", "/faces/", "/faces/../server.py", "/art/none.webp"):
            self.assertEqual(self.call(path)[0], 404)

    def test_AI_PC의_주소는_화면으로_가지_않는다(self):
        a = self.enter()
        server.seats.game(a)["lines"].clear()
        with patch("agents.OLLAMA_URL", "http://192.168.0.9:11434"), patch("agents.ask_llm", side_effect=OSError("http://192.168.0.9:11434 연결 실패")):
            code, state, _, _ = self.call("/api/talk", {"agent": "sales"}, a)
        self.assertEqual((code, state["heard"][0]["source"]), (200, "script"))
        self.assertNotIn("192.168", json.dumps(state))


class Ranking(unittest.TestCase):
    """순위표. 이 맥에서 끝낸 판만 모은다."""
    setUp, call, enter, TUNNEL = Visitors.setUp, Visitors.call, Visitors.enter, Visitors.TUNNEL

    def put(self, started, day=5, name=None, **week):
        folder = Path(self.tmp.name) / "plays"
        folder.mkdir(exist_ok=True)
        w = {"title": "유형", "contract": False, "earned": 100, "total": 20, "scores": [{"name": "영업부장", "score": 7, "fact": "비밀"}], **week}
        (folder / (name or f"play_{started}_day{day}.json")).write_text(json.dumps({"started": started, "day": day, "week": w if day == 5 else None}), encoding="utf-8")

    def test_합계와_번_돈으로_순위를_매긴다(self):
        self.put("20261220_100000", total=20, earned=100)
        self.put("20261220_110000", total=30, earned=50)
        self.put("20261220_120000", total=20, earned=300)
        self.put("20261220_130000", total=20, earned=300)
        self.put("20261220_140000", day=4)
        self.put("20261220_150000", total=None, scores=[], earned=999)
        self.boss["started"] = "20261220_100000"
        rows = server.ranking()["rows"]
        self.assertEqual([(r["rank"], r["started"][9:11]) for r in rows], [(1, "11"), (2, "12"), (2, "13"), (4, "10"), (None, "15")])
        self.assertEqual([r["started"][9:11] for r in rows if r["mine"]], ["10"])

    def test_깨진_기록과_숨은_파일은_건너뛴다(self):
        self.put("20261220_100000")
        self.put("20261220_110000", name="._play_20261220_110000_day5.json")
        self.put("엉뚱한 시각", name="play_x_day5.json")
        folder = Path(self.tmp.name) / "plays"
        (folder / "play_a_day5.json").write_text("{", encoding="utf-8")
        (folder / "play_b_day5.json").write_text("[]", encoding="utf-8")
        self.assertEqual(len(server.ranking()["rows"]), 1)

    def test_기록이_없으면_빈_표(self):
        self.assertEqual(server.ranking(), {"rows": []})

    LOCAL = {"Cf-Connecting-Ip": None, "X-Forwarded-Proto": None}

    def here(self, path, body=None):
        return self.call(path, body, **{"Host": f"127.0.0.1:{self.port}", **self.LOCAL})

    def finish(self, total=30, earned=500):
        """닷새를 끝낸 방문자 한 명."""
        cookie = self.enter()
        server.seats.game(cookie)["week"] = {"title": "유형", "why": "", "checks": [], "contract": True, "trust": 1, "fatigue": 1, "earned": earned, "total": total, "ending": [],
                                             "scores": [{"key": "sales", "name": "영업부장", "look": "sales", "score": 7, "fact": "비밀", "text": "네", "source": "ai", "unknown": []}]}
        return cookie

    def test_방문자는_스스로_올린_것만_순위에_들어간다(self):
        self.put("20261220_100000", total=20)
        cookie = self.finish()
        code, got, _, _ = self.call("/api/ranking", cookie=cookie)
        self.assertEqual((code, [r["nick"] for r in got["rows"]]), (200, ["발표자"]))
        code, state, _, _ = self.call("/api/enlist", {"nick": "  김  반장 "}, cookie=cookie)
        self.assertEqual((code, state["ranked"]), (200, "김 반장"))
        got = self.call("/api/ranking", cookie=cookie)[1]
        self.assertEqual([(r["rank"], r["nick"], r["mine"]) for r in got["rows"]], [(1, "김 반장", True), (2, "발표자", False)])
        for hidden in ("비밀", cookie, '"id"', "started"):
            self.assertNotIn(hidden, json.dumps(got, ensure_ascii=False))
        saved = (Path(self.tmp.name) / "ranks" / "guests.json").read_text(encoding="utf-8")
        for hidden in ("비밀", cookie, "203.0.113.5"):  # 자리 값과 인터넷 주소는 파일에 남지 않는다
            self.assertNotIn(hidden, saved)
        other = self.call("/api/ranking", cookie=self.enter())[1]
        self.assertEqual([r["mine"] for r in other["rows"]], [False, False])

    def test_끝내지_않았거나_별명이_이상하면_올리지_못한다(self):
        self.assertEqual(self.call("/api/enlist", {"nick": "가"}, cookie=self.enter())[0], 400)
        cookie = self.finish()
        for nick in (None, 3, "", "   ", "열한글자가넘는긴별명임", "<b>가</b>", "a@b.c", "01012345678", "010-1234567", "발 표자", "\u202e가", "http://x"):
            self.assertEqual(self.call("/api/enlist", {"nick": nick}, cookie=cookie)[0], 400, nick)
        self.assertEqual(self.here("/api/enlist", {"nick": "가"})[0], 400)
        self.assertFalse((Path(self.tmp.name) / "ranks").exists())

    def test_한_사람은_가장_좋은_점수_하나만_남는다(self):
        cookie = self.finish(total=30)
        for total, nick, want in ((30, "가", (30, "가")), (25, "나", (30, "나")), (35, "다", (35, "다"))):
            g = server.seats.game(cookie)
            g["week"]["total"] = total
            self.assertEqual(self.call("/api/enlist", {"nick": nick}, cookie=cookie)[0], 200)
            rows = server.guest_ranks()
            self.assertEqual([(r["total"], r["nick"]) for r in rows], [want])

    def test_발표자만_지울_수_있다(self):
        cookie = self.finish()
        self.call("/api/enlist", {"nick": "가"}, cookie=cookie)
        rows = self.here("/api/ranking")[1]["rows"]
        self.assertEqual(self.call("/api/delist", {"id": rows[0]["id"]}, cookie=cookie)[0], 404)
        self.assertEqual(len(server.guest_ranks()), 1)
        self.assertEqual([self.here("/api/delist", {"id": rows[0]["id"]})[0] for _ in range(2)], [200, 400])
        self.assertEqual(server.guest_ranks(), [])

    def test_순위가_넘치면_낮은_점수부터_빠지고_깨진_파일은_덮어쓰지_않는다(self):
        with patch("server.MAX_GUEST_RANKS", 2):
            for total in (10, 30, 20):
                self.call("/api/enlist", {"nick": str(total)}, cookie=self.finish(total=total))
        self.assertEqual([r["total"] for r in server.guest_ranks()], [30, 20])
        file = Path(self.tmp.name) / "ranks" / "guests.json"
        file.write_text("{깨짐", encoding="utf-8")
        self.assertEqual(self.here("/api/ranking")[0], 200)
        self.assertNotEqual(self.call("/api/enlist", {"nick": "가"}, cookie=self.finish())[0], 200)
        self.assertEqual(file.read_text(encoding="utf-8"), "{깨짐")


class Deal(unittest.TestCase):
    """나눠 보내기 합의. 거래처의 답은 코드가 정하고, 합의는 판단·정산·다음 날까지 이어진다."""
    def day(self, n=1, ask=None, **now):
        d = game.open_day(n, {**state(), **now})
        if ask:
            d["deal"] = agents.answer(d, "sales", ask, [])["deal"]
        return d

    def test_질문에서_오늘_보낼_수량을_읽는다(self):
        for q, want in {"400개 생산한다고 하면 200개는 오늘 주고 200개는 내일 줘도 되는지 물어봐": 200, "오늘 300개, 내일 200개로 나눠 보내도 됩니까?": 300,
                        "350개만 먼저 보내고 나머지는 내일 보내면 안 될까?": 350, "150개는 내일 보내도 되나요": 350, "절반만 보내도 돼?": 250, "나눠서 보내도 됩니까?": 0,
                        "500개 중에 오늘은 400개만 보내고 싶은데 양해 구해줘": 400, "오늘 1,000개 보내고 나머지는 내일": 0,
                        "거래처 사정은 어때요?": None, "내일 주문은 어떨까요?": None, "오늘 500개 만들면 직원들이 내일 힘들까?": None}.items():
            self.assertEqual(game.split_request(D, q), want, q)

    def test_최소_수량보다_적으면_거절하고_다른_수량을_내놓는다(self):
        low, ok = game.negotiate(D, "200개는 오늘 주고 200개는 내일 줘도 돼?"), game.negotiate(D, "오늘 350개, 나머지는 내일")
        self.assertEqual(low[0], {"today": 300, "later": 200, "asked": 200, "ok": False})
        self.assertEqual(ok[0], {"today": 350, "later": 150, "asked": 350, "ok": True})
        self.assertIn("거절", low[1])

    def test_AI가_없는_허락을_지어내면_받지_않는다(self):
        ai_on(self, return_value='{"text": "공장장님, 거래처에서도 200개는 괜찮답니다. 300개도 좋고요."}')
        a = agents.answer(D, "sales", "200개는 오늘 주고 200개는 내일 줘도 돼?", [])
        self.assertEqual((a["source"], a["deal"]["today"]), ("script", 300))
        agents.ask_llm.return_value = '{"text": "200개는 너무 적답니다. 오늘 300개는 와야 한답니다."}'
        self.assertEqual(agents.answer(D, "sales", "200개는 오늘 주고 200개는 내일 줘도 돼?", [])["source"], "ai")

    def test_거절을_전하는_말은_받아_준다(self):
        for text in ("오늘 200개만 보내면 안 된다고 거절했습니다. 300개 이상이면 됩니다.", "200개는 불가능하답니다. 300개는 와야 합니다."):
            with self.subTest(text):
                ai_on(self, return_value=json.dumps({"text": text}, ensure_ascii=False))
                self.assertEqual(agents.answer(D, "sales", "오늘 200개만 보내고 나머지는 내일 보내도 돼?", [])["source"], "ai")

    def test_거래처_사정으로_들은_허락도_합의가_된다(self):
        a = agents.answer(D, "sales", "거래처 사정은 어떻습니까?", [])
        self.assertEqual(a["deal"]["today"], 300)
        self.assertNotIn("deal", agents.answer(D, "sales", "위약금은 얼마죠?", []))
        self.assertNotIn("deal", agents.answer(self.day(ask="오늘 400개, 나머지는 내일 보내도 됩니까?"), "sales", "거래처 사정은 어떻습니까?", []))  # 먼저 한 합의를 덮어쓰지 않는다
        for n in (2, 3, 4):
            d = self.day(n)
            self.assertEqual(agents.answer(d, "sales", "거래처 사정은 어떻습니까?", [])["deal"]["today"], d["order"]["split_min"])
        self.assertIsNone(agents.answer(self.day(5), "sales", "심사 기준이 뭡니까?", []).get("deal"))

    def test_다른_부장에게_물으면_합의가_생기지_않는다(self):
        self.assertNotIn("deal", agents.answer(D, "production", "오늘 300개, 내일 200개로 나눠 보내도 됩니까?", []))

    def test_합의를_지키면_신뢰가_더_오르고_어기면_내린다(self):
        d = self.day(ask="오늘 350개, 나머지는 내일 보내도 됩니까?")
        got = {p: game.settle(d, NOW, p, "overtime") for p in (0, 340, 350, 500)}
        self.assertEqual([got[p]["trust_change"] for p in (0, 340, 350)], [-15, -5, 6])
        self.assertEqual([got[p]["split"] for p in (0, 340, 350, 500)], [False, False, True, False])
        self.assertEqual(game.settle(D, NOW, 350, "overtime")["trust_change"], 3)  # 합의 없이 줄인 것보다 낫다
        late = game.settle(d, NOW, 400, "normal")
        self.assertEqual((late["short"] > 0, late["split"], late["trust_change"] < 0), (True, False, True))  # 합의해도 약속을 못 채우면 그대로 어긴 것이다

    def test_영업부장은_합의를_지키는지로_판단한다(self):
        d = self.day(ask="오늘 350개, 나머지는 내일 보내도 됩니까?")
        self.assertEqual([agents.script_review(d, "sales", p, "overtime", 40)["stance"] for p in (350, 340, 500)], ["찬성", "반대", "찬성"])
        self.assertIn("합의를 지킨다", agents.check_plan(d, "sales", 350, "overtime", 40)[0])
        self.assertIn("합의해 내일 보낸다", agents.plan_text(d, "production", 350, "overtime", 40, None, False))
        self.assertNotIn("합의", agents.check_plan(D, "sales", 350, "overtime", 40)[0])

    def test_다음_날에는_나눠_보내기로_한_주문이_온다(self):
        end = game.settle(self.day(ask="오늘 300개, 나머지는 내일 보내도 됩니까?"), NOW, 300, "normal")["end"]
        self.assertEqual((end["owed"], end["split"]), (200, True))
        for n in (2, 3, 4, 5):
            text = json.dumps(game.open_day(n, {**end, "memory": {}}), ensure_ascii=False)
            self.assertIn("나눠 보내기로 한", text)
            self.assertNotIn("못 보낸", text)
        self.assertIn("못 보낸", json.dumps(game.open_day(2, {**end, "split": False}), ensure_ascii=False))

    def test_마지막_날에는_나눠_보내지_못한다(self):
        a = agents.answer(self.day(5), "sales", "일부는 내일 보내도 됩니까?", [])
        self.assertIsNone(a["deal"])
        self.assertIn("안 된답니다", a["text"])

    def test_합의는_화면과_기록에_남고_새_판에서_사라진다(self):
        with tempfile.TemporaryDirectory() as tmp, patch("server.HERE", Path(tmp)), patch("server.background", lambda job, *a: job(*a)), patch("builtins.print"):
            g = server.new_game()
            for k in D["agents"]:
                server.talk(g, {"agent": k})
            server.ask(g, {"agent": "sales", "question": "오늘 300개, 나머지는 내일 보내도 됩니까?"})
            self.assertEqual(server.view(g)["deal"]["today"], 300)
            server.review(g, {"promise": 300, "mode": "normal"})
            for _ in range(3):
                server.opine(g, {})
            server.decide(g, {})
            self.assertTrue(g["result"]["split"])
            self.assertIn("거래처와 합의해", server.remember(g)["sales"])
            server.new_game()
            server.resume()
            self.assertEqual((server.G["day"]["deal"]["today"], server.G["result"]["trust_change"]), (300, 6))
            server.next_day(server.G, {})
            self.assertIsNone(server.view(server.G)["deal"])
            self.assertIn("나눠 보내기로 한 200개", server.G["day"]["story"])


class FiveDays(unittest.TestCase):
    """닷새를 이어서 돌리다 찾은 것."""
    def test_어떤_경우에도_불량이_음수가_되거나_만든_것보다_많이_보내지_않는다(self):
        for n in (2, 3, 4, 5):
            for fatigue in (0, 14, 31, 45, 80):
                for owned in ([], ["scanner"], ["machine", "scanner"]):
                    for staff in ([], ["inspector"]):
                        now = {**state(fatigue=fatigue, owned=owned), "staff": staff}
                        d = game.open_day(n, now)
                        for mode in d["modes"]:
                            for invest in (None, *d.get("invest", {})):
                                self.assertGreaterEqual(game.plan_mode(d, mode, invest)["defect_pct"], 1)
                                r = game.settle(d, now, d["order"]["qty"], mode, invest)
                                self.assertGreaterEqual(r["defects"], 0)
                                self.assertLessEqual(r["delivered"], now["stock"] + r["made"])

    def test_오늘_없는_방식의_이름은_기억에서_뺀다(self):
        said = "어제 공장장은 430개를 약속하고 '{}' 방식을 골랐다. 공장은 약속을 지켰다."
        for n, mode, kept in ((5, "검사 가동", False), (5, "정상 가동", True), (3, "잔업", True), (4, "철판 급송", False), (4, "대체 철판", True)):
            memory = game.open_day(n, {**state(), "memory": {"sales": said.format(mode)}})["agents"]["sales"]["memory"]
            self.assertEqual(mode in memory, kept, (n, mode))
            self.assertIn("430개를 약속", memory)

    def test_만들_수_없는_수량에_생산부장이_찬성하면_다시_시킨다(self):
        d = game.open_day(4, state(owed=200, outcome="owed"))
        ai_on(self, side_effect=['{"stance": "찬성", "text": "좋습니다."}', '{"stance": "반대", "text": "그만큼은 못 만듭니다."}'])
        self.assertEqual(agents.review(d, "production", 400, "inspect", 0, [], False)["stance"], "반대")
        self.assertIn("만들 수 없다", agents.ask_llm.call_args[0][1])
        agents.ask_llm.side_effect = None
        agents.ask_llm.return_value = '{"stance": "찬성", "text": "좋습니다."}'
        out = agents.review(d, "production", 400, "inspect", 0, [], False)
        self.assertEqual((out["stance"], out["source"]), ("반대", "script"))
        self.assertEqual(agents.review(d, "production", 100, "inspect", 0, [], False)["stance"], "찬성")  # 만들 수 있으면 판단에 손대지 않는다

    def test_잔업이_없는_안에_잔업을_까닭으로_반대하면_다시_시킨다(self):
        d = game.open_day(5, state(owned=["machine", "lounge", "scanner"]))
        no, ok = '{"stance": "반대", "text": "잔업 없이 끝내야 합니다."}', '{"stance": "찬성", "text": "제시간에 끝나니 좋습니다."}'
        for key in ("production", "quality"):
            ai_on(self, side_effect=[no, ok, no, '{"stance": "반대", "text": "기계가 걱정입니다."}'])
            self.assertEqual(agents.review(d, key, 260, "normal", 0, [], False)["stance"], "찬성")
            self.assertEqual(agents.review(d, key, 260, "overtime", 0, [], False)["stance"], "반대")  # 잔업이 있으면 그대로 둔다
            self.assertEqual(agents.review(d, key, 260, "normal", 0, [], False)["stance"], "반대")  # 다른 까닭의 반대도 그대로 둔다

    def test_사실과_어긋난_답은_두_번까지_다시_시킨다(self):
        d = game.open_day(5, state(owned=["machine", "lounge", "scanner"]))
        no = '{"stance": "반대", "text": "잔업 없이 끝내야 합니다."}'
        ai_on(self, side_effect=[no, no, '{"stance": "찬성", "text": "좋습니다."}', no, no, no])
        first, second = (agents.review(d, "production", 260, "normal", 0, [], False) for _ in range(2))
        self.assertEqual([(x["stance"], x["source"]) for x in (first, second)], [("찬성", "ai"), ("찬성", "script")])

    def test_영어_낱말이_섞이면_다시_시킨다(self):
        ai_on(self, side_effect=["불량을 further 줄입니다.", "불량을 더 줄입니다."])
        self.assertEqual(agents.speak("", "", {"text": "대본"}, "")["text"], "불량을 더 줄입니다.")

    def test_품질부장은_첫_대사에서_수량을_말하지_않는다(self):
        d = game.open_day(4, {**state(owed=200, outcome="owed"), "flags": []})
        ai_on(self, side_effect=['{"text": "550개를 만들겠습니다."}', '{"text": "천천히 만드시죠."}', f'{{"text": "{d["order"]["free"]}개가 돌아왔습니다."}}', "580개를 만드시죠."])
        self.assertEqual(agents.opinion(d, "quality")["text"], "천천히 만드시죠.")
        self.assertEqual(agents.opinion(d, "quality")["source"], "ai")
        self.assertEqual(agents.opinion(d, "sales")["text"], "580개를 만드시죠.")

    def test_피로가_낮은데_이미_지쳤다고_하면_다시_시킨다(self):
        for fatigue, want in ((5, "찬성"), (45, "반대")):
            d = game.open_day(5, state(fatigue=fatigue, owned=["machine"]))
            ai_on(self, side_effect=['{"stance": "반대", "text": "직원 피로는 이미 한계입니다."}', '{"stance": "찬성", "text": "좋습니다."}'])
            self.assertEqual(agents.review(d, "production", 260, "overtime", 0, [], False)["stance"], want)

    def test_다_못_만드는_날에_만들_방법이_있다고_하면_다시_시킨다(self):
        d = game.open_day(3, state(owed=200, owned=["machine"]))
        qty, top = d["order"]["qty"], max(m["capacity"] for m in d["modes"].values())
        self.assertGreater(qty, top)
        self.assertIn(f"{qty}개는 어떤 방식으로도", " ".join(d["agents"]["production"]["facts"]))
        for text, off in ((f"오늘 {qty}개를 만들 수 있는 방법은 급송 후 잔업뿐입니다.", True), (f"{qty}개를 완료해야 하며, 잔업으로 가동해야만 가능합니다.", True),
                          (f"{qty}개는 불가능합니다. 잔업하면 {top}개까지 만들 수 있습니다.", False), (f"오늘 {qty}개를 다 만들 수는 없습니다.", False)):
            self.assertEqual(bool(agents.off_total(d, 0, text)), off, text)
        ai_on(self, side_effect=[f'{{"text": "{qty}개를 만들 수 있는 방법은 잔업뿐입니다."}}', f'{{"text": "{qty}개는 무리입니다."}}'])
        self.assertEqual(agents.opinion(d, "production")["text"], f"{qty}개는 무리입니다.")

    def test_잔업_없이는_못_채우는데_된다고_하면_다시_시킨다(self):
        d = game.open_day(2, state(owed=200))
        early = agents.by_five(d, 0, None)
        for text, off in (("잔업 없이도 약속한 수량은 충족할 수 있습니다.", True), ("잔업 없이 충분히 됩니다.", True), ("잔업 없이는 만들 수 없습니다.", False), ("잔업 없는 방식으로 바꾸면 따르겠습니다.", False)):
            self.assertEqual(bool(agents.off_fact(d, "production", early + 1, 999, text, None, early)), off, text)
            self.assertIsNone(agents.off_fact(d, "production", early, 999, text, None, early))
        self.assertGreater(agents.by_five(d, 0, "machine"), early)  # 오늘 고친 기계도 셈한다

    def test_불량률이_바뀐_까닭을_투자라고_하면_다시_시킨다(self):
        d = game.open_day(2, {**state(), "event": {"id": "tidy", "about": "직원들이 작업대를 정리했다", "effect_text": "오늘 불량률이 1%포인트 줄어듭니다"}})
        for text, off in (("오늘 3호기 완전 수리 투자를 통해 불량률이 1%포인트 줄어든 점을 감안하면", True), ("오늘의 투자로 불량률이 1%포인트 줄었습니다.", True),
                          ("불량률이 1%포인트 줄어든 것은 총무의 근무표 조정 덕분입니다.", True), ("직원들이 작업대를 정리해 불량률이 1%포인트 줄었습니다. 투자는 장비로 해 주세요.", False)):
            self.assertEqual(bool(agents.off_fact(d, "sales", 200, 300, text)), off, text)
        d.pop("event")
        self.assertIsNone(agents.off_fact(d, "sales", 200, 300, "오늘의 투자로 불량률이 1%포인트 줄었습니다."))
        self.assertIn("투자나 다른 직원 때문이 아니다", agents.morning_news({"event": {"id": "tidy", "about": "가", "effect_text": "나"}}))
        self.assertEqual(agents.plain("중요하게 여깁니다."), "중요하게 여긴다.")

    def test_어제_일과_지시문을_틀리게_옮기면_다시_시킨다(self):
        d = game.open_day(5, state(owned=["machine"], owed=200))
        self.assertIsNone(agents.off_fact(d, "sales", 200, 300, "어제는 위약금이 없었습니다."))
        d["agents"]["sales"]["memory"] = "공장은 약속보다 45개 모자라게 보내 약속을 어겼다."
        for text, off in (("어제 못 채웠지만, 그때도 위약금이 발생하지 않았습니다.", True), ("어제 위약금을 냈습니다. 오늘은 위약금 없이 가겠습니다.", False), ("네가 바라던 투자가 없습니다.", True), ("제가 바라던 투자가 없습니다.", False)):
            self.assertEqual(bool(agents.off_fact(d, "sales", 200, 300, text)), off, text)

    def test_일지가_만든_수와_보낸_수를_섞으면_다시_시킨다(self):
        now = state(owned=["machine", "scanner"], owed=200, outcome="owed"); d = game.open_day(4, now)
        r = game.settle(d, now, d["modes"]["normal"]["capacity"] + 30, "normal"); n = r["delivered"]
        self.assertNotEqual(r["made"], n)
        good = f'{{"result": "{n}개를 보냈다.", "view": "쉬는 것을 중요하게 여긴다."}}'
        for bad in (f"{n}개만 생산되었다.", f"실수로 {n}개를 보냈다."):
            ai_on(self, side_effect=[f'{{"result": "{bad}", "view": "쉰다."}}', good])
            self.assertIn(f"{n}개를 보냈다.", agents.record(d, r, [])["text"])

    def test_만들_수_없는_수량을_된다고_장담하면_다시_시킨다(self):
        d = game.open_day(5, state())
        for text, off in (("729개는 충분히 가능합니다.", True), ("490개를 완성할 수 있는 가능성이 있습니다.", True), ("오늘 490개를 확실히 완성할 수 있다는 점에서 좋습니다.", True), ("잔업 없이 제시간에 완료 가능합니다.", True), ("현장의 현실과 맞아떨어집니다.", True), ("완료 불가능합니다.", False), ("완성할 수 있다는 말씀은 틀립니다.", False), ("거래처와의 약속이 먼저입니다.", False), ("그 수량은 불가능합니다.", False)):
            self.assertEqual(bool(agents.off_fact(d, "sales", 500, 300, text)), off, text)
            self.assertIsNone(agents.off_fact(d, "sales", 200, 300, text))

    def test_하루_어긴_것을_한_번도_못_지켰다고_하지_않는다(self):
        row = {"key": "client", "name": "담당자", "look": "client", "cares": "약속", "score": 4, "script": "대본", "fact": "닷새 가운데 하루만 약속한 수량을 못 채웠고, 나머지 날은 지켰다."}
        ai_on(self, side_effect=['{"text": "한 번도 채우지 못했습니다."}', '{"text": "하루를 어기셔서 섭섭합니다."}'])
        self.assertEqual(agents.grade(row)["text"], "하루를 어기셔서 섭섭합니다.")

    def test_yesterday_way_and_client_words(self):
        """어제의 생산 방식을 바꿔 말하거나, 거래처가 하지 않은 말을 지어내면 다시 시킨다."""
        def day(was):
            memory = f"어제 공장장은 430개를 약속하고 '{was}' 방식을 골랐다."
            return {"agents": {k: {"memory": memory} for k in ("sales", "production", "quality")}, "fatigue": 40}
        for was, text, off in (
                ("정상 가동", "영업부장님, 어제 430개를 모두 보내셨던 것은 여유 가동으로 가능한 일이셨습니다.", True),
                ("정상 가동", "어제 430개를 모두 보내셨던 것은 여유 가동이었음을 기억해 주시기 바랍니다.", True),
                ("정상 가동", "어제처럼 잔업으로 가시죠.", True),
                ("정상 가동", "검사 가동은 어제 이미 했고, 오늘은 정상 가동으로 해야 합니다.", True),
                ("정상 가동", "오늘은 어제와 마찬가지로 정상 가동 방식이 좋겠습니다.", False),
                ("정상 가동", "어제는 잔업 없이 잘 끝났습니다.", False),
                ("정상 가동", "어제 약속한 200개를 오늘 잔업으로 완료했으면 합니다.", False),
                ("정상 가동", "어제 약속한 300개는 정상 가동으로 처리했고, 오늘 200개는 여유 가동으로 보내는 게 맞습니다.", False),
                ("긴급 수리 + 잔업", "어제 375개를 잔업으로 처리해 모두 보냈습니다.", False),
                ("대체 철판", "어제 대체 철판으로 만든 브래킷이 갈라졌습니다.", False)):
            self.assertEqual(bool(agents.off_fact(day(was), "quality", 400, 500, text)), off, text)
        self.assertIsNone(agents.off_fact({"agents": {"quality": {}}}, "quality", 300, 500, "어제 여유 가동으로 만들었습니다."))
        for text, off in (("오늘 새벽모터스 담당자가 430개 이상 보내면 검사도 안 하겠다고 말씀하셨습니다.", True),
                          ("거래처가 나머지는 내일 오전까지 받아 준다고 했습니다.", False), ("거래처에 보내기 전에 검사를 꼼꼼히 해 주세요.", False)):
            self.assertEqual(bool(agents.off_fact(day("정상 가동"), "sales", 430, 500, text)), off, text)

    def test_저녁_피로는_정산과_같고_넘지_않는데_넘는다고_하면_다시_시킨다(self):
        for n in (2, 3, 4, 5):
            for fatigue, staff in ((5, ["clerk"]), (45, ["cook", "safety"]), (95, [])):
                now = {**state(fatigue=fatigue), "staff": staff}
                d = game.open_day(n, now)
                for mode in d["modes"]:
                    for invest in (None, *d.get("invest", {})):
                        self.assertEqual(game.evening_fatigue(d, mode, invest), game.settle(d, now, 100, mode, invest)["end"]["fatigue"], (n, mode, invest))
        d = game.open_day(5, state(fatigue=5))
        self.assertIn("넘지 않는다", agents.off_fact(d, "production", 100, 300, "현장 피로가 30을 넘을 겁니다.", 20))
        self.assertIsNone(agents.off_fact(d, "production", 100, 300, "현장 피로가 30을 넘을 겁니다.", 35))
        self.assertIsNone(agents.off_fact(d, "sales", 500, 300, "합의한 약속은 문제없이 지켜질 것 같습니다."))

    def test_앞사람의_말을_되풀이하면_한_번_다시_시킨다(self):
        same = "영업부장님, 직원들의 피로가 누적된 상황에서 잔업을 강행하는 것은 생산성에 나쁩니다. 휴게실이 먼저입니다."
        ai_on(self, side_effect=[same, "영업부장님, 불량률이 오릅니다."])
        out = agents.speak("", "", {"text": "대본"}, "", call=["영업부장"], before=[same])
        self.assertEqual(out["text"], "영업부장님, 불량률이 오릅니다.")

    def test_이름_뒤의_일본어_호칭은_고쳐서_살린다(self):
        ai_on(self, return_value="한복순さん을 추천합니다.")
        self.assertEqual(agents.speak("", "", {"text": "대본"}, "")["text"], "한복순 님을 추천합니다.")

    def test_이름_뒤의_일본어_조사도_고쳐서_살린다(self):
        ai_on(self, return_value="오하나 님は 꼼꼼하고, 강민규 씨は 빠릅니다.")
        self.assertEqual(agents.speak("", "", {"text": "대본"}, "")["text"], "오하나 님은 꼼꼼하고, 강민규 씨는 빠릅니다.")

    def test_절반을_넘겼는데_안_된다고_하면_다시_시킨다(self):
        d = game.open_day(5, state())
        q, bad = d["order"]["qty"], "이 안은 주문의 절반 이상을 약속하지 않으므로 반대합니다."
        self.assertIn("절반 이상이다", agents.off_fact(d, "sales", q - 58, q, bad))
        self.assertIsNone(agents.off_fact(d, "sales", q // 3, q, bad))

    def test_양해를_구한_수량까지_오늘_보낸다고_하면_다시_시킨다(self):
        d = game.open_day(5, state())
        q = d["order"]["qty"]
        bad = "나머지 58개는 거래처에 미리 양해를 구해두고 오늘 전부 보내겠습니다."
        self.assertIn("양해만", agents.off_fact(d, "sales", q - 58, q, bad))
        self.assertIsNone(agents.off_fact(d, "sales", q - 58, q, "약속한 것은 오늘 전부 보내고, 나머지 58개는 미리 양해를 구하겠습니다."))
        self.assertIn("양해만", agents.off_fact(d, "sales", q - 58, q, "모자란 58개는 미리 양해를 구해두고, 오늘까지 완료하겠습니다."))
        self.assertIsNone(agents.off_fact(d, "sales", q - 58, q, "나머지 58개는 양해를 구해두고 오늘은 보내지 않겠습니다."))
        self.assertIn("넘지 않는다", agents.off_fact(d, "production", q, q, "30 이하를 유지해야 하는데, 그 조건을 넘기기 때문에 반대합니다.", after=20))

    def test_일지의_말끝을_맞춘다(self):
        self.assertEqual(agents.plain("405개를 보냈으며, 보낸 수량은 405개입니다. 이익입니다. 97개는 보내지 못했습니다. 태도를 보입니다."), "405개를 보냈으며, 보낸 수량은 405개이다. 이익이다. 97개는 보내지 못했다. 태도를 보인다.")

    def test_피로가_낮은데_높다고_하면_추천을_받지_않는다(self):
        people = [{"id": x, "name": n, "job": "일", "wage": 1, "claim": "", "catch": ""} for x, n in (("a", "서지안"), ("b", "임도현"))]
        ai_on(self, return_value='{"pick": "서지안", "text": "현장 피로가 높은 상황이라 서지안 지원자를 추천합니다."}')
        self.assertEqual(agents.advise(people, {"a": [], "b": []}, "현장 피로 11, 낮은 편이다.")["source"], "script")
        self.assertEqual(agents.advise(people, {"a": [], "b": []}, "현장 피로 40, 높은 편이다.")["source"], "ai")

    def test_피로를_낮추지_않는_사람을_피로_때문에_추천하면_다시_시킨다(self):
        people = game.candidates(2)
        bad = "윤세라 지원자는 불량률을 1%포인트 낮춘 실적이 있으며, 공장의 현장 피로를 낮추는 데 직접적인 도움이 됩니다."
        self.assertIn("낮추지는 않는다", agents.off_claim(people, "윤세라", bad))
        self.assertIsNone(agents.off_claim(people, "윤세라", "윤세라 지원자는 불량률을 1%포인트 낮춥니다. 다만 현장 피로를 낮추는 데는 도움이 되지 않습니다."))
        one = game.candidates(1)
        self.assertIsNone(agents.off_claim(one, "오하나", "오하나 지원자는 현장 피로를 낮추는 데 도움이 됩니다."))
        self.assertIsNone(agents.off_claim(one, "강민규", "오하나 지원자는 현장 피로를 낮추는 데 도움이 됩니다만, 강민규 지원자가 더 급합니다."))

    def test_대체_철판을_쓰지_않는_안에서_섞어_쓰자고_하면_다시_시킨다(self):
        d = game.open_day(3, state())
        express, sub = game.plan_mode(d, "express"), game.plan_mode(d, "substitute")
        bad = "나머지 50개는 거래처에 양해를 구하고 대체 철판으로 대응하는 방식으로 진행해도 될까요?"
        self.assertIn("섞을 수 없다", agents.off_steel(d, express, bad))
        self.assertIsNone(agents.off_steel(d, sub, bad))
        self.assertIsNotNone(agents.off_steel(d, express, "나머지를 늘 쓰던 철판으로만 만들 수 없다면, 대체 철판을 써서라도 보내야 합니다."))
        for ok in ("대체 철판을 쓰지 않으니 마음이 놓입니다.", "대체 철판 대신 늘 쓰던 철판을 쓰니 좋습니다."):
            self.assertIsNone(agents.off_steel(d, express, ok))
        d = game.open_day(4, state())
        self.assertIsNone(agents.off_steel(d, game.plan_mode(d, "normal"), "어제 대체 철판을 사용한 탓에 상자가 돌아왔습니다."))

    def test_피로를_낮추는_지원자가_없으면_피로를_건네지_않는다(self):
        ai_on(self, return_value='{"pick": "없음", "text": "이번에는 어렵습니다."}')
        r = {"result": {"defects": 5, "made": 100, "end": {"fatigue": 45, "trust": 50, "owed": 0}}}
        for day, told in ((2, False), (1, True)):
            people = game.candidates(day)
            agents.advise(people, {p["id"]: [] for p in people}, server.situation(r))
            sent = str(agents.ask_llm.call_args[0][0])
            self.assertEqual("피로" in sent, told)
            self.assertIn("신뢰도를 높이는 것", sent)
        self.assertIn("낮추지는 않는다", agents.off_claim(game.candidates(2), "윤세라", "윤세라 씨는 피로 감소에 직접 기여합니다."))

    def test_답이_한_번_늦으면_그_말만_대본으로_하고_두_번_이어지면_AI를_끈다(self):
        agents.late = False
        ai_on(self, side_effect=[TimeoutError(), "좋습니다.", TimeoutError(), TimeoutError()])
        got = [(agents.speak("", "", {"text": "대본"}, "")["source"], agents.ready) for _ in range(4)]
        self.assertEqual(got, [("script", True), ("ai", True), ("script", True), ("script", False)])

    def test_잔업_없이_못_채우는_주문을_정상_가동으로_된다고_하면_다시_시킨다(self):
        d = game.open_day(2, state(trust=75, owned=["machine"]))
        d["order"]["qty"] = 550
        self.assertIn("끝이다", agents.off_day_shift(d, 0, "550개는 정상 가동으로도 충분히 처리할 수 있지만, 잔업은 피해야 합니다."))
        for ok in ("550개는 정상 가동으로는 다 만들 수 없습니다.", "잔업하면 550개를 만들 수 있습니다.", "정상 가동으로 450개까지 가능합니다."):
            self.assertIsNone(agents.off_day_shift(d, 0, ok))
        d["order"]["qty"] = 300
        self.assertIsNone(agents.off_day_shift(d, 0, "300개는 정상 가동으로 충분히 처리할 수 있습니다."))

    def test_4일차_영업부장은_돈을_받는_수량을_안다(self):
        d = game.open_day(4, state(owed=52, outcome="owed"))
        self.assertIn(f"나머지 {d['order']['qty'] - d['order']['free']}개는", " ".join(d["agents"]["sales"]["facts"]))

    def test_아침_회의에서_직원들이_퇴근했다고_하면_다시_시킨다(self):
        d = game.open_day(3, state())
        for bad in ("직원들이 이미 근무를 마쳤고, 잔업은 불가능합니다.", "직원들이 이미 다 끝났습니다."):
            self.assertIn("아침", agents.off_fact(d, "production", 400, 450, bad))
        self.assertIsNone(agents.off_fact(d, "production", 400, 450, "제시간에 퇴근하는 것만 지켜 주시면 됩니다."))

    def test_절반을_반값이라고_하면_고쳐서_살린다(self):
        ai_on(self, return_value="오늘은 반값 이상 보내면 된다고 했습니다.")
        self.assertEqual(agents.speak("", "", {"text": "대본"}, "")["text"], "오늘은 절반 이상 보내면 된다고 했습니다.")

    def test_만들_수_없는_수량이면_다른_부장도_장담하지_않게_한다(self):
        d = game.open_day(4, state(owed=200, outcome="owed"))
        for key in ("sales", "quality"):
            self.assertIn("장담하지 않는다", " ".join(agents.check_plan(d, key, 430, "inspect", 0)))
            self.assertNotIn("장담하지 않는다", " ".join(agents.check_plan(d, key, 200, "inspect", 0)))

    def test_약속하지_않은_수량을_만들라는_뜻으로_읽히지_않는다(self):
        d = game.open_day(5, state())
        self.assertNotIn(str(d["order"]["qty"]), agents.plan_text(d, "production", 260, "normal", 0, None, False))
        self.assertIn("모자란", agents.plan_text(d, "sales", 260, "normal", 0, None, False))


class Queue(unittest.TestCase):
    def test_until_caps_only_guests(self):
        """마지막 날의 글은 모두 합친 마감 시각을 넘겨 기다리지 않는다. 줄이 비어 있으면 AI를 쓰고, 발표자는 마감이 없다."""
        import time
        line, past, got = guests.AiLine(), time.monotonic() - 1, []
        with line.turn("guest", "back", past) as mine:
            self.assertTrue(mine)
        with line.turn("boss", "live"):
            with line.turn("guest", "back", past) as mine:
                self.assertFalse(mine)

            def boss():
                with line.turn("boss", "back", past) as mine:
                    got.append(mine)
            t = threading.Thread(target=boss)
            t.start()
            time.sleep(0.1)
            self.assertEqual(got, [])
        t.join(5)
        self.assertEqual(got, [True])

    def test_발표자가_먼저고_그다음은_급한_순서다(self):
        line, order = guests.AiLine(), []

        def job(who, kind, name):
            with line.turn(who, kind):
                order.append(name)

        self.assertTrue(line.take(0, None))  # 누가 AI를 쓰는 중
        jobs = []
        for args in (("guest", "prep", "미리"), ("guest", "back", "일지"), ("guest", "live", "방문자1"), ("guest", "live", "방문자2"), ("boss", "live", "발표자")):
            jobs.append(threading.Thread(target=job, args=args))
            jobs[-1].start()
            while len(line.waiting) < len(jobs):
                time.sleep(0.001)
        line.leave(0)
        for j in jobs:
            j.join(5)
        self.assertEqual(order, ["발표자", "방문자1", "방문자2", "일지", "미리"])

    def test_오래_걸릴_줄이면_기다리지_않고_대본으로_간다(self):
        ai_on(self, return_value="안녕하십니까.")
        line = guests.AiLine()
        line.take(0, None)
        line.pace = 20
        with line.turn("guest", "live") as mine:
            said = agents.opinion(D, "sales")
        self.assertEqual((mine, said["source"], agents.ask_llm.called), (False, "script", False))
        line.leave(0)
        with line.turn("guest", "live") as mine:
            self.assertEqual((mine, agents.opinion(D, "sales")["source"]), (True, "ai"))

    def test_기다리다_한도를_넘겨도_줄이_막히지_않는다(self):
        line = guests.AiLine()
        line.take(0, None)
        line.pace = 0
        self.assertFalse(line.take(2, 0.01))
        self.assertEqual(line.waiting, [])
        line.leave(0)
        self.assertTrue(line.take(2, 0.01))


if __name__ == "__main__":
    unittest.main()
