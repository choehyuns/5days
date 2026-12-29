#!/bin/zsh
# 더블클릭하면 게임을 켜고 https://5days.solhyunlab.com 으로 공개한다. 이 창에서 Ctrl+C를 누르거나 창을 닫으면 끝난다.
# 게임이 꺼져 있으면 이 창이 켜고, 끝날 때 함께 끈다. start.command로 이미 켜 두었으면 공개만 하고, 끝나도 게임은 그대로 둔다.
# 발표자는 http://127.0.0.1:8796 에서 한다.
# 127.0.0.1:8796 하나만 내보낸다. Host를 바꾸는 설정(http-host-header)은 넣지 않는다. 방문자를 발표자와 구분하지 못하게 될 수 있다.
state() { curl -s -m 3 http://127.0.0.1:8796/api/state }
if ! state | grep -q '"guest": false'; then
  "${0:A:h}/start.command" &
  game=$!
  trap 'kill $game 2>/dev/null; echo "게임과 공개를 모두 껐습니다."' EXIT
  trap 'exit 130' INT TERM HUP
  echo "게임을 켜는 중입니다. AI가 준비되면 공개합니다(1분쯤)."
  for i in {1..90}; do
    kill -0 $game 2>/dev/null || { echo "게임이 켜지지 않았습니다. 위의 글을 확인하세요."; exit 1 }
    state | grep -q '"ai_ready": true' && break
    sleep 1
  done
  state | grep -q '"ai_ready": true' || echo "AI가 아직 연결되지 않아 대본으로 공개합니다. 연결되면 자동으로 AI로 바뀝니다."
fi
# 공개하는 동안 맥이 잠들지 않게 한다
caffeinate -dis cloudflared tunnel run --url http://127.0.0.1:8796 factory
