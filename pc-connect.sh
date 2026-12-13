#!/bin/sh
# pc-connect.sh — one-shot: prepare this PC for the audit tunnel and
# hold a reverse SSH tunnel to the VPS relay (boobs2). Safe to re-run.
# The PC initiates outbound; the VPS side binds 127.0.0.1:2222 only.
# Prompts (sudo/VPS password) are typed on THIS machine's keyboard.
# Dry-run: HL_PC_CONNECT_DRY=1 sh pc-connect.sh
set -u
PUBKEY='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFIdNrINUqjWnIZTRwt+zSOoGzzoU7Yu4Ukp7fr4VVAL pc-audit@workspace'
VPS='root@5.180.182.164'
SUDO=''; [ "$(id -u)" != 0 ] && SUDO='sudo'
say() { printf '%s\n' "$*"; }

command -v ssh >/dev/null || { say "ERROR: ssh client missing on this PC" >&2; exit 1; }

say "== enabling sshd =="
$SUDO systemctl enable --now sshd 2>/dev/null || $SUDO systemctl enable --now ssh 2>/dev/null || true
$SUDO systemctl is-active sshd >/dev/null 2>&1 || $SUDO systemctl is-active ssh >/dev/null 2>&1 \
  && say "sshd: active" || say "WARNING: sshd not confirmed active (tunnel target port 22)"

say "== installing audit public key for user=$(id -un) (+root) =="
install_key() { # $1 = home dir
  mkdir -p "$1/.ssh"; chmod 700 "$1/.ssh"
  touch "$1/.ssh/authorized_keys"
  grep -q 'pc-audit@workspace' "$1/.ssh/authorized_keys" 2>/dev/null || printf '%s\n' "$PUBKEY" >> "$1/.ssh/authorized_keys"
  chmod 600 "$1/.ssh/authorized_keys"
}
install_key "$HOME"
if [ "$(id -u)" != 0 ]; then
  $SUDO mkdir -p /root/.ssh && $SUDO chmod 700 /root/.ssh
  $SUDO sh -c "grep -q pc-audit@workspace /root/.ssh/authorized_keys 2>/dev/null || printf '%s\n' '$PUBKEY' >> /root/.ssh/authorized_keys"
  $SUDO chmod 600 /root/.ssh/authorized_keys 2>/dev/null || true
fi

say "READY user=$(id -un) host=$(hostname)"
ip -4 -br addr 2>/dev/null | grep -v '^lo' | head -2 || hostname -I 2>/dev/null

if [ "${HL_PC_CONNECT_DRY:-}" = 1 ]; then
  say "dry-run: would exec: ssh -R 127.0.0.1:2222:127.0.0.1:22 -N $VPS"
  exit 0
fi

say "== opening tunnel to VPS (type the VPS password when asked; leave running) =="
while true; do
  ssh -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 \
      -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes \
      -R 127.0.0.1:2222:127.0.0.1:22 -N "$VPS" </dev/tty
  say "tunnel dropped (rc=$?), retrying in 5s — Ctrl-C to stop"
  sleep 5
done
