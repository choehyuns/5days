#!/bin/zsh
# 더블클릭하면 게임이 켜지고 브라우저가 열린다. PC 주소가 바뀌면 아래 한 줄만 고친다.
export OLLAMA_URL=http://192.168.40.44:11434
export FACTORY_MODEL=qwen3:30b-a3b-instruct-2507-q4_K_M
cd "$(dirname "$0")"
(sleep 1; open http://127.0.0.1:8796) &
exec python3 server.py
