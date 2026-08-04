#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PID_FILE="${PID_FILE:-$ROOT_DIR/run/app.pid}"
LOG_FILE="${LOG_FILE:-$ROOT_DIR/logs/app.log}"
NODE_ENV="${NODE_ENV:-production}"

cd "$ROOT_DIR"

if [[ -f "$PID_FILE" ]]; then
  PID="$(cat "$PID_FILE")"
  if [[ -n "$PID" ]] && kill -0 "$PID" 2>/dev/null; then
    echo "Already running with PID $PID"
    exit 0
  fi
  rm -f "$PID_FILE"
fi

if [[ ! -f ".env" ]]; then
  echo "Missing .env. Copy .env.example to .env and configure it first." >&2
  exit 1
fi

if [[ ! -d "node_modules" ]]; then
  echo "node_modules not found. Running npm ci..."
  npm ci
fi

mkdir -p "$(dirname "$PID_FILE")" "$(dirname "$LOG_FILE")"

echo "Starting GitLab issues plan manager..."
NODE_ENV="$NODE_ENV" nohup node src/server.js >> "$LOG_FILE" 2>&1 &
PID="$!"
echo "$PID" > "$PID_FILE"

sleep 1
if kill -0 "$PID" 2>/dev/null; then
  echo "Started with PID $PID"
  echo "Log: $LOG_FILE"
else
  rm -f "$PID_FILE"
  echo "Failed to start. Check log: $LOG_FILE" >&2
  exit 1
fi
