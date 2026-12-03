#!/usr/bin/env bash
# 生产模式 后台启动/停止 服务
# 用法:
#   scripts/serve.sh start    先 build，再后台启动（端口 3999）
#   scripts/serve.sh stop     停止后台服务
#   scripts/serve.sh restart  重启（stop + start）
#   scripts/serve.sh status   查看运行状态
set -euo pipefail
cd "$(dirname "$0")/.."

PORT=3999
PID_FILE="logs/server.pid"
LOG_FILE="logs/server.log"
mkdir -p logs

is_running() {
  [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null
}

do_build() {
  echo "[serve.sh] 开始构建 (npm run build)..."
  npm run build
}

# 启动（进程组方式）：setsid 让 next start 及其 fork 出的 next-server 子进程
# 处于同一进程组，stop/restart 时可整组 kill，避免只杀 npx 包装进程导致子进程残留占端口
do_start() {
  if is_running; then
    echo "[serve.sh] 服务已在运行 (PID $(cat "$PID_FILE"))，如需重启请用 restart"
    exit 0
  fi
  free_port
  do_build
  echo "[serve.sh] 后台启动: http://localhost:$PORT （日志: $LOG_FILE）"
  setsid nohup npx next start -H 0.0.0.0 -p "$PORT" >> "$LOG_FILE" 2>&1 &
  echo $! > "$PID_FILE"
  sleep 2
  if is_running; then
    echo "[serve.sh] 启动成功 (PID $(cat "$PID_FILE"))"
  else
    echo "[serve.sh] 启动失败，请查看 $LOG_FILE"
    tail -20 "$LOG_FILE" || true
    exit 1
  fi
}

# 释放端口上的残留进程（历史遗留的孤儿 next-server）
free_port() {
  local pids
  pids=$(fuser "$PORT"/tcp 2>/dev/null || true)
  if [ -n "$pids" ]; then
    echo "[serve.sh] 端口 $PORT 被以下进程占用，正在释放: $pids"
    fuser -k "$PORT"/tcp 2>/dev/null || true
    sleep 2
  fi
}

do_stop() {
  if is_running; then
    local pid
    pid=$(cat "$PID_FILE")
    echo "[serve.sh] 停止服务 (进程组 $pid)..."
    kill -- -"$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true
    for _ in $(seq 1 10); do
      is_running || break
      sleep 1
    done
    if is_running; then
      echo "[serve.sh] 未正常退出，强制停止..."
      kill -9 -- -"$pid" 2>/dev/null || kill -9 "$pid" 2>/dev/null || true
    fi
    rm -f "$PID_FILE"
    echo "[serve.sh] 已停止"
  else
    rm -f "$PID_FILE"
    # PID 文件失效但端口仍被残留进程占用时（历史孤儿进程），一并清理
    free_port
    echo "[serve.sh] 服务未在运行"
  fi
}

case "${1:-}" in
  start)   do_start ;;
  stop)    do_stop ;;
  restart) do_stop; do_start ;;
  status)
    if is_running; then
      echo "[serve.sh] 运行中 (PID $(cat "$PID_FILE"))，端口 $PORT"
    else
      echo "[serve.sh] 未运行"
    fi
    ;;
  *)
    echo "用法: scripts/serve.sh {start|stop|restart|status}"
    exit 1
    ;;
esac
