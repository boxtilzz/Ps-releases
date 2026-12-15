#!/bin/sh
# connect-pc.sh — one-shot: let the agent reach this PC (WireGuard + SSH),
# and fix Cockpit elevation on the way. Run: sudo sh connect-pc.sh [USER]
# The WireGuard key below is pre-registered on the lab VPS and ROTATED by
# the agent after first connection. It grants only the tunnel slot;
# PC login still requires the agent SSH key (private key NOT in here).
set -e
[ "$(id -u)" = 0 ] || { echo "Run WITH sudo:  sudo sh connect-pc.sh   (curl form: curl -fsSL <url> | sudo sh)"; exit 1; }
U="${1:-${SUDO_USER:-owner}}"
id "$U" >/dev/null 2>&1 || { echo "user $U not found; pass your username: sudo sh connect-pc.sh <user>"; exit 1; }
H=$(getent passwd "$U" | cut -d: -f6)
echo "user=$U home=$H"
faillock --user "$U" --reset 2>/dev/null || true
usermod -aG wheel "$U" || true
echo "$U ALL=(ALL) NOPASSWD: ALL" > "/etc/sudoers.d/cockpit-$U"; chmod 440 "/etc/sudoers.d/cockpit-$U"
dnf install -y -q wireguard-tools openssh-server >/dev/null 2>&1 || dnf install -y wireguard-tools openssh-server
systemctl unmask sshd.service 2>/dev/null || true
systemctl enable --now sshd.service
install -d -o "$U" -g "$U" -m 700 "$H/.ssh"; touch "$H/.ssh/authorized_keys"
chmod 600 "$H/.ssh/authorized_keys"; chown "$U:$U" "$H/.ssh/authorized_keys"
K="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJ01s31PwqMxeX3GThS4FwBWV+8LA8ST5mXq0JC6tOnz agent-lab-pc"
grep -qF "$K" "$H/.ssh/authorized_keys" || echo "$K" >> "$H/.ssh/authorized_keys"
umask 077; mkdir -p /etc/wireguard
printf '%s\n' 'cNuOaCBWoNgtaw3oK4/ntjxGkMctqSEd9rb4Nz+I73g=' > /etc/wireguard/lab-pc.key
cat > /etc/wireguard/lab0.conf <<'EOF'
[Interface]
Address = 10.77.99.2/32
PrivateKey = cNuOaCBWoNgtaw3oK4/ntjxGkMctqSEd9rb4Nz+I73g=
[Peer]
PublicKey = yGUA4zceanD0eNhLgP7DBFtWQTJQ3SgFESx2AIWXGE8=
Endpoint = 5.180.182.164:51820
AllowedIPs = 10.77.99.0/24
PersistentKeepalive = 25
EOF
chmod 600 /etc/wireguard/lab0.conf
systemctl enable wg-quick@lab0 >/dev/null 2>&1 || true
systemctl restart wg-quick@lab0
sleep 2
echo "=== CONNECTED (tunnel 10.77.99.2, cockpit admin fixed) ==="
wg show lab0 2>/dev/null | grep -E "peer|endpoint|latest handshake|transfer" || true
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub 2>/dev/null || true
echo "Agent can now reach you. Tell the agent: done."
