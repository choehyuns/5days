"""여럿이 함께 접속할 때 필요한 것: AI 순서 줄, 방문자 자리, 요청 수 제한.

발표자는 이 맥에서 http://127.0.0.1:8796 으로 들어온 사람이고, 방문자는 도메인(Cloudflare Tunnel)으로 들어온 사람이다.
방문자의 판은 메모리에만 있다. 파일로 남기지 않는다.
닷새를 끝낸 방문자가 스스로 올린 별명과 점수만 ranks/guests.json에 남는다(server.enlist)."""
import secrets
import threading
import time
from collections import deque
from contextlib import contextmanager

import agents

MAX_SEATS = 30          # 방문자 판의 최대 수
IDLE = 30 * 60          # 이만큼 쉰 판은 치운다 (초)
IDLE_UNTOUCHED = 5 * 60  # 들어오기만 하고 아무것도 하지 않은 판
IDLE_WHEN_FULL = 10 * 60  # 자리가 꽉 찼을 때는 이만큼만 쉬어도 새 사람에게 내준다
SEATS_PER_IP = 20       # 같은 인터넷 주소에서 10분 동안 새로 만들 수 있는 판
CALLS_PER_IP = 600      # 같은 인터넷 주소에서 1분 동안 보낼 수 있는 요청 (화면은 일지를 기다릴 때 1.5초마다 묻는다)
ACTS_PER_SEAT = 40      # 한 판에서 1분 동안 할 수 있는 행동
NEWS_PER_SEAT = 6       # 한 판에서 1분 동안 다시 시작할 수 있는 횟수
AT_ONCE = 4             # 한 판에서 동시에 처리하는 행동

# AI를 부르는 순서. 숫자가 작을수록 먼저다. 기다리는 한도(초)를 넘을 것 같으면 대본으로 간다. None은 끝까지 기다린다
RANKS = {("boss", "live"): (0, None), ("boss", "back"): (1, None), ("boss", "prep"): (1, None),
         ("guest", "live"): (2, 15), ("guest", "back"): (3, 45), ("guest", "prep"): (4, 60)}


FINALE = 60  # 방문자의 마지막 날 글(일지, 성적표, 총평, 결말)을 줄에서 기다려 가며 쓰는 시간의 한도(초). 넘으면 AI가 비어 있을 때만 부르고, 아니면 대본으로 간다


class AiLine:
    """AI PC는 한 대라 한 번에 한 명만 부른다. 급한 순서, 그다음 온 순서로 부른다."""

    def __init__(self):
        self.cond = threading.Condition()
        self.waiting, self.busy, self.count = [], False, 0
        self.pace = 4.0  # 한 차례에 걸리는 시간의 최근 평균(초)

    def take(self, rank, limit):
        """차례가 오면 True. 한도 안에 올 것 같지 않거나 한도를 넘기면 False."""
        with self.cond:
            ahead = sum(r <= rank for r, _ in self.waiting) + self.busy
            if limit is not None and ahead * self.pace > limit:
                return False
            self.count += 1
            me = (rank, self.count)
            self.waiting.append(me)
            ok = self.cond.wait_for(lambda: not self.busy and min(self.waiting) == me, limit)
            self.waiting.remove(me)
            if ok:
                self.busy = True
            self.cond.notify_all()
            return ok

    def leave(self, spent):
        with self.cond:
            self.busy = False
            if spent > 0.3:  # AI를 부르지 않고 지나간 차례는 셈하지 않는다
                self.pace += (spent - self.pace) * 0.2
            self.cond.notify_all()

    @contextmanager
    def turn(self, who, kind, until=None):
        """until은 여러 말을 이어서 쓸 때 모두 합친 마감 시각이다. 방문자에게만 쓴다. 차례를 얻지 못했으면 이 안에서 시킨 말은 모두 대본으로 나온다."""
        rank, limit = RANKS[who, kind]
        if until is not None and limit is not None:
            limit = max(0, min(limit, until - time.monotonic()))
        mine = self.take(rank, limit)
        start = time.monotonic()
        agents.turn.skip = not mine
        try:
            yield mine
        finally:
            agents.turn.skip = False
            if mine:
                self.leave(time.monotonic() - start)


class Refuse(Exception):
    """받아 주지 않는 요청. code는 HTTP 상태 번호."""

    def __init__(self, code, text):
        super().__init__(text)
        self.code = code


class Limit:
    """seconds 동안 most번까지만 받는다. 주소는 메모리에서만 쓰고 곧 지운다."""

    def __init__(self, most, seconds):
        self.most, self.seconds, self.seen = most, seconds, {}

    def hit(self, key, now):
        if len(self.seen) > 2000:
            self.seen = {k: q for k, q in self.seen.items() if q and now - q[-1] < self.seconds}
        q = self.seen.setdefault(key, deque())
        while q and now - q[0] >= self.seconds:
            q.popleft()
        if len(q) >= self.most:
            return False
        q.append(now)
        return True


class Seats:
    """방문자 자리. 추측할 수 없는 값(쿠키)으로 구분한다."""

    def __init__(self):
        self.lock = threading.Lock()
        self.all = {}
        self.calls, self.opens = Limit(CALLS_PER_IP, 60), Limit(SEATS_PER_IP, 600)
        self.acts, self.news = Limit(ACTS_PER_SEAT, 60), Limit(NEWS_PER_SEAT, 60)

    def knock(self, ip):
        """방문자의 모든 요청이 먼저 지나는 곳."""
        with self.lock:
            if not self.calls.hit(ip, time.monotonic()):
                raise Refuse(429, "요청이 너무 많습니다. 1분 뒤에 다시 해 주세요.")

    def find(self, token):
        """쿠키에 맞는 자리가 있으면 그 값을 돌려준다."""
        with self.lock:
            seat = self.all.get(token)
            if not seat:
                return None
            if self._stale(seat, time.monotonic()):
                del self.all[token]
                return None
            seat["seen"] = time.monotonic()
            return token

    def _stale(self, seat, now):
        return not seat["doing"] and now - seat["seen"] > (IDLE if seat["played"] else IDLE_UNTOUCHED)

    def open(self, ip):
        """새 자리를 만든다. 꽉 찼으면 가장 오래 쉰 자리를 치워 본다."""
        with self.lock:
            now = time.monotonic()
            for token in [t for t, s in self.all.items() if self._stale(s, now)]:
                del self.all[token]
            if len(self.all) >= MAX_SEATS:
                resting = [t for t, s in self.all.items() if not s["doing"] and now - s["seen"] > IDLE_WHEN_FULL]
                if not resting:
                    raise Refuse(503, "지금은 자리가 모두 찼습니다. 자리가 나면 자동으로 들어갑니다.")
                del self.all[min(resting, key=lambda t: self.all[t]["seen"])]
            if not self.opens.hit(ip, now):
                raise Refuse(429, "새 판을 너무 많이 만들었습니다. 10분 뒤에 다시 해 주세요.")
            token = secrets.token_urlsafe(24)
            self.all[token] = {"g": None, "seen": now, "played": False, "doing": 0}
            return token

    def game(self, token):
        with self.lock:
            return (self.all.get(token) or {}).get("g")

    def put(self, token, g):
        with self.lock:
            if token in self.all:  # 그사이 치워진 자리면 버린다
                self.all[token]["g"] = g

    @contextmanager
    def acting(self, token, path):
        """행동 하나를 처리하는 동안. 너무 잦거나 한꺼번에 몰리면 거절한다."""
        with self.lock:
            seat, now = self.all.get(token), time.monotonic()
            if not seat:
                raise Refuse(410, "오래 쉬어서 하던 판이 사라졌습니다. 처음부터 다시 시작합니다.")
            if seat["doing"] >= AT_ONCE or not self.acts.hit(token, now) or (path == "/api/new" and not self.news.hit(token, now)):
                raise Refuse(429, "너무 빠릅니다. 잠시 뒤에 다시 해 주세요.")
            seat["doing"] += 1
            seat["played"] = True
        try:
            yield
        finally:
            with self.lock:
                seat["doing"] -= 1
                seat["seen"] = time.monotonic()
