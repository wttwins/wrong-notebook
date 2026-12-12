#!/usr/bin/env bash
# systemd 服务管理：把项目注册为系统级 systemd 服务，并支持开机自启
# 用法:
#   scripts/systemd.sh install    安装/更新 unit 文件并 enable 开机自启（不启动）
#   scripts/systemd.sh uninstall  停止服务并卸载 unit
#   scripts/systemd.sh start|stop|restart|status   等价于 systemctl 操作
#   scripts/systemd.sh enable|disable   开机自启开关
# 说明:
#   - 服务运行用户/组取自当前项目目录属主（通常为 longzhe）
#   - node 路径在 install 时自动探测（nvm 安装的 node 不会出现在 systemd 环境中，需绝对路径）
#   - 日志输出到 logs/systemd.log（而非 journald），与项目 logs/ 目录约定一致
set -euo pipefail
cd "$(dirname "$0")/.."
PROJECT_DIR="$(pwd)"
SERVICE_NAME="wrong-notebook"
UNIT_FILE="/etc/systemd/system/${SERVICE_NAME}.service"
PORT=3999

resolve_owner() {
  stat -c '%U:%G' "$PROJECT_DIR"
}

resolve_node() {
  # Next 16 要求 Node >= 20.9。sudo/systemd 环境的 PATH 可能指向过旧的系统 node
  # （实测 /usr/bin/node 为 v12，会导致 restart 后服务起不来），
  # 因此优先扫描 nvm 安装目录，PATH 里的 node 只作兜底且必须通过版本校验。
  # 可用 NODE_BIN=/path/to/node 显式指定。
  local node_bin v major
  if [ -n "${NODE_BIN:-}" ]; then
    [ -x "$NODE_BIN" ] || { echo "[systemd.sh] NODE_BIN=$NODE_BIN 不可执行" >&2; exit 1; }
    echo "$NODE_BIN"; return
  fi
  local candidates found="" node_bin v major
  candidates=$(ls -1dv "$HOME"/.nvm/versions/node/*/bin/node /home/*/.nvm/versions/node/*/bin/node 2>/dev/null || true)
  candidates="$candidates $(which node 2>/dev/null || true)"
  # 遍历取最后一个（即最新）的合格版本
  for node_bin in $candidates; do
    v="$("$node_bin" --version 2>/dev/null || true)"
    major="${v#v}"; major="${major%%.*}"
    if [ "${major:-0}" -ge 20 ]; then
      found="$node_bin"
    fi
  done
  if [ -n "$found" ]; then
    echo "$found"; return
  fi
  echo "[systemd.sh] 未找到 Node >= 20.9（Next 16 要求），请先 nvm use 后重试，或 NODE_BIN=/path/to/node bash scripts/systemd.sh install" >&2
  exit 1
}

do_install() {
  local owner node_bin
  owner="$(resolve_owner)"
  node_bin="$(resolve_node)"

  if [ ! -f .next/BUILD_ID ]; then
    echo "[systemd.sh] 尚未构建 (.next/BUILD_ID 不存在)，先执行 npm run build..."
    npm run build
  fi

  mkdir -p logs
  echo "[systemd.sh] 写入 unit: $UNIT_FILE (运行用户 $owner, node $node_bin)"
  cat > "$UNIT_FILE" <<EOF
[Unit]
Description=Smart Wrong Notebook (Next.js)
After=network.target

[Service]
Type=simple
User=${owner%%:*}
Group=${owner##*:}
WorkingDirectory=$PROJECT_DIR
Environment=NODE_ENV=production
Environment=PORT=$PORT
ExecStartPre=$node_bin -e "require('fs').accessSync('$PROJECT_DIR/.next/BUILD_ID')"
ExecStart=$node_bin $PROJECT_DIR/node_modules/next/dist/bin/next start -H 0.0.0.0 -p $PORT
# Next 16 的 next-server 偶发不响应 SIGTERM（journal 实测 restart 卡满默认 90s 超时后才被 SIGKILL），
# 缩短为 10s：给优雅退出一个机会，超时就强杀（web 服务无状态，强杀无害）
TimeoutStopSec=10s
Restart=on-failure
RestartSec=5s
StandardOutput=append:$PROJECT_DIR/logs/systemd.log
StandardError=append:$PROJECT_DIR/logs/systemd.log

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  systemctl enable "$SERVICE_NAME"
  echo "[systemd.sh] 已安装并设置开机自启。启动服务: sudo systemctl start $SERVICE_NAME"
}

do_uninstall() {
  systemctl stop "$SERVICE_NAME" 2>/dev/null || true
  systemctl disable "$SERVICE_NAME" 2>/dev/null || true
  rm -f "$UNIT_FILE"
  systemctl daemon-reload
  echo "[systemd.sh] 已卸载 $SERVICE_NAME 服务"
}

case "${1:-}" in
  install)  do_install ;;
  uninstall) do_uninstall ;;
  start|stop|restart|enable|disable)
    systemctl "$1" "$SERVICE_NAME"
    ;;
  status)
    systemctl status "$SERVICE_NAME" --no-pager || true
    ;;
  *)
    echo "用法: scripts/systemd.sh {install|uninstall|start|stop|restart|status|enable|disable}"
    exit 1
    ;;
esac
