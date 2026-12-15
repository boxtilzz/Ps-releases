#!/bin/sh
# setup-fedora-lab-host.sh — turn the fresh Fedora Server PC into the lab host:
# working Cockpit admin elevation, KVM/libvirt VM provisioning, PS5-root
# serving storage, agent SSH access, and a persistent WireGuard tunnel to
# the lab VPS (agent reachability without LAN exposure).
#
# Run ON the PC, as root (or with working sudo):
#     sudo sh setup-fedora-lab-host.sh [LAB_USER]
# LAB_USER defaults to $SUDO_USER, else the invoking user. Must already exist
# (the user created at install time).
#
# If sudo itself refuses your password in a terminal too, you are probably
# faillock-locked or the install-time user was created without admin rights.
# Unlock paths (pick one, then re-run this script):
#   * wait ~10 min for faillock auto-unlock, then retry;
#   * boot the Rescue USB -> chroot the installed system ->
#       faillock --user <you> --reset
#       usermod -aG wheel <you>
#     (this script also does both, idempotently, when run as root)
#
# Idempotent: safe to re-run. Secrets: none embedded except PUBLIC keys
# (agent SSH pubkey; VPS WireGuard pubkey). The PC's WireGuard private key
# is generated on-PC at /etc/wireguard/lab-pc.key (mode 600) and never
# leaves the machine; the script prints only the PUBLIC key — paste it
# back to the agent so the VPS peer can be added and the tunnel completes.
set -eu

AGENT_SSH_PUBKEY="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJ01s31PwqMxeX3GThS4FwBWV+8LA8ST5mXq0JC6tOnz agent-lab-pc"
VPS_WG_PUBKEY="yGUA4zceanD0eNhLgP7DBFtWQTJQ3SgFESx2AIWXGE8="
VPS_WG_ENDPOINT="5.180.182.164:51820"
LAB_WG_ADDR="10.77.99.2/32"
LAB_WG_NET="10.77.99.0/24"

fail() { echo "SETUP-FAIL: $*" >&2; echo "HOW: fix the above, then re-run (script is idempotent)" >&2; exit 1; }
say() { echo "==> $*"; }

# --- privilege and identity ---------------------------------------------------
if [ "$(id -u)" != "0" ]; then
  echo "not root — re-executing via sudo (if sudo refuses your password, see the unlock paths in this script's header)"
  exec sudo -E sh "$0" "$@"
fi
LAB_USER="${1:-${SUDO_USER:-}}"
[ -n "$LAB_USER" ] || fail "no LAB_USER (not in sudo, no argument); HOW: sudo sh setup-fedora-lab-host.sh <your-username>"
id "$LAB_USER" >/dev/null 2>&1 || fail "user '$LAB_USER' does not exist; HOW: pass the install-time username"
HOME_DIR=$(getent passwd "$LAB_USER" | cut -d: -f6)
[ -n "$HOME_DIR" ] && [ -d "$HOME_DIR" ] || fail "no home dir for $LAB_USER"
[ -r /etc/os-release ] && grep -q '^ID=fedora$' /etc/os-release \
  || fail "not Fedora (/etc/os-release ID != fedora); HOW: this script targets the Fedora Server lab host only"

say "lab user: $LAB_USER (home $HOME_DIR)"
systemctl is-active firewalld >/dev/null 2>&1 || systemctl enable --now firewalld \
  || fail "firewalld failed to start"

# --- 1. admin elevation: faillock reset + wheel/libvirt groups ----------------
if command -v faillock >/dev/null 2>&1; then
  faillock --user "$LAB_USER" --reset 2>/dev/null || true
  echo "faillock entries for $LAB_USER after reset:"
  faillock --user "$LAB_USER" || true
fi
for g in wheel libvirt kvm; do
  getent group "$g" >/dev/null || { echo "group $g missing — creating"; groupadd "$g"; }
  usermod -aG "$g" "$LAB_USER" || fail "usermod -aG $g $LAB_USER failed"
done
echo "groups now: $(id -nG "$LAB_USER")"
say "elevation fixed (wheel + faillock reset). $LAB_USER must log out/in (or re-login to Cockpit) for group membership; sudo itself works immediately."

# --- 2. packages: cockpit + machines, libvirt/KVM, wg, nbd serving -----------
PKGS="cockpit cockpit-machines cockpit-storaged libvirt-daemon-kvm qemu-kvm virtiofsd wireguard-tools nbdkit qemu-utils"
say "installing: $PKGS"
dnf install -y $PKGS || fail "dnf install failed; HOW: check network/dnf, then re-run"
# intentional word-split of the fixed list above

say "enabling services"
systemctl enable --now cockpit.socket || fail "cockpit.socket failed; HOW: journalctl -u cockpit -n 50"
systemctl enable --now virtlibvirtd.service virtlibvirtd-ro.socket virtlibvirtd-admin.socket \
  || systemctl enable --now libvirtd.service \
  || fail "libvirtd failed to start; HOW: journalctl -u virtlibvirtd -n 50"
firewall-cmd --permanent --add-service=cockpit >/dev/null 2>&1 || true
firewall-cmd --reload >/dev/null 2>&1 || true

# --- 3. lab storage layout ------------------------------------------------------
say "creating lab storage (/srv/ps5-roots, /var/lib/lab/images)"
install -d -o "$LAB_USER" -g "$LAB_USER" -m 0755 /srv/ps5-roots /var/lib/lab/images
# PS5 root images are served from /srv/ps5-roots by ps5-bluefin serve-root.sh;
# VM disks live in /var/lib/lab/images (libvirt access via libvirt group).
[ -w "/var/lib/lab/images" ] || fail "/var/lib/lab/images not writable by $LAB_USER after install"

# --- 4. agent SSH access (public key only) ---------------------------------------
say "installing agent SSH public key for $LAB_USER"
install -d -o "$LAB_USER" -g "$LAB_USER" -m 0700 "$HOME_DIR/.ssh"
AK="$HOME_DIR/.ssh/authorized_keys"
touch "$AK"; chmod 0600 "$AK"; chown "$LAB_USER:$LAB_USER" "$AK"
grep -qF "$AGENT_SSH_PUBKEY" "$AK" || echo "$AGENT_SSH_PUBKEY" >> "$AK"
echo "agent key present in $AK"

# --- 5. WireGuard client to lab VPS ----------------------------------------------
say "WireGuard client (lab0 via $VPS_WG_ENDPOINT)"
command -v wg >/dev/null || fail "wg tool missing after install; HOW: dnf install wireguard-tools"
umask 077
WGC=/etc/wireguard/lab-pc.key
[ -f "$WGC" ] || wg genkey > "$WGC"
chmod 0600 "$WGC"
PC_PUBKEY=$(wg pubkey < "$WGC")
cat > /etc/wireguard/lab0.conf <<EOF
[Interface]
Address = $LAB_WG_ADDR
PrivateKey = $(cat "$WGC")

[Peer]
PublicKey = $VPS_WG_PUBKEY
Endpoint = $VPS_WG_ENDPOINT
AllowedIPs = $LAB_WG_NET
PersistentKeepalive = 25
EOF
chmod 0600 /etc/wireguard/lab0.conf
# Never print the private key. Restart is safe/idempotent.
systemctl enable wg-quick@lab0 >/dev/null 2>&1 || true
systemctl restart wg-quick@lab0 || fail "wg-quick@lab0 failed; HOW: journalctl -u wg-quick@lab0 -n 50"
sleep 2
wg show lab0 2>/dev/null | grep -E "interface|listening|peer|endpoint|allowed" || true

# --- verification summary ----------------------------------------------------------
say "verification"
virsh -c qemu:///system version >/dev/null 2>&1 && echo "libvirt system: OK" || echo "libvirt system: CHECK (journalctl -u virtlibvirtd)"
[ -c /dev/kvm ] && echo "kvm device: OK ($(ls -l /dev/kvm | awk '{print $1, $3":"$4}'))" || echo "kvm device: MISSING — check BIOS SVM + kernel modules"
su - "$LAB_USER" -c 'sudo -n true' >/dev/null 2>&1 && echo "user sudo (cached): OK" || echo "user sudo: needs password prompt once (expected right after group change if not in wheel before)"
LANIP=$(hostname -I 2>/dev/null | awk '{print $1}')
echo ""
echo "================================================================"
echo "SETUP DONE. NEXT STEPS:"
echo "1) PASTE THIS PUBLIC KEY to the agent (chat is fine, it's public):"
echo "   PC_WG_PUBKEY=$PC_PUBKEY"
echo "   -> agent adds the VPS peer; tunnel completes without re-running."
echo "2) Cockpit: https://${LANIP:-<pc-lan-ip>}:9090  (log in as $LAB_USER;"
echo "   log out/in once so wheel/libvirt groups apply to the session)."
echo "3) Provision check (no sudo needed once groups apply):"
echo "     virsh -c qemu:///system list --all"
echo "     sudo -v   # should accept your password now (faillock cleared)"
echo "================================================================"
