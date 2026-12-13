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
SYSTEMD_SERVICE="wrong-notebook"
mkdir -p logs

# 本项目已注册 systemd 服务时（scripts/systemd.sh install），启停统一走 systemctl，
# 避免 serve.sh 与 systemd 互相抢端口（杀掉后 Restart=on-failure 会立刻拉起 → EADDRINUSE）
use_systemd() {
  systemctl list-unit-files 2>/dev/null | grep -q "^${SYSTEMD_SERVICE}.service"
}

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
  if use_systemd; then
    systemctl start "$SYSTEMD_SERVICE"
    systemctl status "$SYSTEMD_SERVICE" --no-pager | head -3 || true
    echo "[serve.sh] 已通过 systemd 启动: http://localhost:$PORT （日志: logs/systemd.log）"
    return
  fi
  free_port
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

# 释放端口上的残留进程（历史遗留的孤儿 next-server）。
# fuser/lsof 在精简环境（如 WSL）可能不存在，逐级回退到 ss 解析 /proc。
free_port() {
  local pids=""
  if command -v fuser >/dev/null 2>&1; then
    pids=$(fuser "$PORT"/tcp 2>/dev/null | tr -d ' ' || true)
  fi
  if [ -z "$pids" ] && command -v lsof >/dev/null 2>&1; then
    pids=$(lsof -t -i ":$PORT" 2>/dev/null | tr '\n' ' ' || true)
  fi
  if [ -z "$pids" ]; then
    pids=$(ss -tlnp 2>/dev/null | grep ":$PORT " | grep -oP 'pid=\K[0-9]+' | sort -u | tr '\n' ' ' || true)
  fi
  pids=$(echo "$pids" | tr ' ' '\n' | grep -E '^[0-9]+$' | sort -u || true)
  if [ -n "$pids" ]; then
    echo "[serve.sh] 端口 $PORT 被以下进程占用，正在释放: $(echo $pids)"
    kill $pids 2>/dev/null || true
    sleep 2
    # 仍在监听则强杀
    local still
    still=$(ss -tlnp 2>/dev/null | grep ":$PORT " | grep -oP 'pid=\K[0-9]+' | sort -u | tr '\n' ' ' || true)
    if [ -n "$still" ]; then
      echo "[serve.sh] 未退出，强制停止: $(echo $still)"
      kill -9 $still 2>/dev/null || true
      sleep 1
    fi
  fi
}

do_stop() {
  if use_systemd; then
    systemctl stop "$SYSTEMD_SERVICE" || true
    echo "[serve.sh] 已通过 systemd 停止"
    return
  fi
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
    # 无论 PID 文件是否有效，都清理端口上的孤儿进程（next-server 子进程可能脱离进程组）
    free_port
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
  restart)
    if use_systemd; then
      # systemd 模式：先构建（systemd 只负责拉起现有产物），再原子性重启
      do_build
      systemctl restart "$SYSTEMD_SERVICE"
      systemctl status "$SYSTEMD_SERVICE" --no-pager | head -3 || true
      echo "[serve.sh] 已通过 systemd 重启: http://localhost:$PORT （日志: logs/systemd.log）"
    else
      do_stop; do_start
    fi
    ;;
  status)
    if use_systemd; then
      systemctl status "$SYSTEMD_SERVICE" --no-pager || true
    elif is_running; then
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
