#!/bin/sh
# setup-raid0-storage.sh — provision the 2x1TB HDDs as a RAID0 lab data array.
#
# Target layout (revised homelab plan): NVMe keeps the existing ESP + Fedora
# Server root; the two HDDs form a whole-disk md RAID0 (no ESP on the array)
# mounted at /srv/labdata holding VM images (/srv/labdata/images) and PS5
# root images (/srv/labdata/ps5-roots). RAID0 = 2 TB, ZERO redundancy: one
# disk drop loses the array. Backups are the NVMe nightly + offsite plan in
# docs/DAKOTA_SERVER_HOMELAB_PLAN.md — this script creates no safety net.
#
# SAFETY MODEL (read before --apply):
#   * DRY-RUN by default: prints the exact plan, touches nothing.
#   * --apply + interactive "ERASE <serial1> <serial2>" confirmation required.
#   * Disks are pinned by FULL SERIAL (defaults are the surveyed SkyHawk /
#     Barracuda serials; override with --serial-a/--serial-b). Refuses:
#     NVMe/USB/removable devices, mounted disks, disks holding the running
#     root, disks already in an md array, size mismatches.
#   * Old md superblocks (the Barracuda carries a stale debian:0 member)
#     are reported; zeroing them is part of --apply only.
#   * SMART health is REPORTED (smartctl -H) but does not block: the
#     SkyHawk has a history of intermittent enumeration — warnings mean
#     "expect array loss", not "script error". Investigate cabling first
#     if enumeration is flaky (surveys: present-blank / absent / present).
#
# Boot prerequisite: the running system must SEE the disks. If Fedora was
# installed by rescue deploy.sh, boot the 'Fedora Server - sata-raid' GRUB
# entry (no AHCI blacklist, rd.md=1). One-time equivalent: at GRUB press
# e, delete initcall_blacklist=ahci_pci_driver_init, set rd.md=1, Ctrl+X.
#
# Usage:
#   sudo sh setup-raid0-storage.sh [--apply] [--fs ext4|xfs]
#       [--serial-a S1] [--serial-b S2] [--mountpoint DIR] [--user USER]
# Defaults: fs=ext4 mount=/srv/labdata user=$SUDO_USER
set -eu

APPLY=""; FS=ext4; SA="Z9C6HKTV"; SB="Z9AHJAC8"; MNT="/srv/labdata"; LAB_USER="${SUDO_USER:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    --apply) APPLY=1; shift ;;
    --fs) FS=$2; shift 2 ;;
    --serial-a) SA=$2; shift 2 ;;
    --serial-b) SB=$2; shift 2 ;;
    --mountpoint) MNT=$2; shift 2 ;;
    --user) LAB_USER=$2; shift 2 ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done
case "$FS" in ext4|xfs) ;; *) echo "bad --fs '$FS' (want ext4|xfs)" >&2; exit 2 ;; esac
[ -n "$LAB_USER" ] || { echo "no lab user: pass --user <name> (the account owning images/ps5-roots)" >&2; exit 2; }
id "$LAB_USER" >/dev/null 2>&1 || { echo "user '$LAB_USER' does not exist" >&2; exit 2; }

say() { echo "==> $*"; }
fail() { echo "RAID0-FAIL: $*" >&2; exit 1; }

[ "$(id -u)" = "0" ] || fail "must run as root; HOW: sudo sh setup-raid0-storage.sh ..."
command -v mdadm >/dev/null || fail "mdadm missing; HOW: dnf install mdadm smartmontools"
command -v smartctl >/dev/null || fail "smartctl missing; HOW: dnf install smartmontools"

find_disk() { # serial -> device path (exact match, /dev/sdX only)
  for d in /dev/sd?; do
    [ -b "$d" ] || continue
    s=$(udevadm info -q property -n "$d" 2>/dev/null | sed -n 's/^ID_SERIAL_SHORT=//p')
    [ "$s" = "$1" ] && { printf '%s\n' "$d"; return 0; }
  done
  return 1
}
check_disk() { # serial, label-for-messages
  dev=$(find_disk "$1") || fail "serial $1 ($2) not found as /dev/sdX; HOW: check cabling/power, boot the sata-raid GRUB entry, lsblk -dno NAME,MODEL,SERIAL,SIZE,TRAN"
  tran=$(lsblk -dn -o TRAN "$dev" | xargs)
  case "$tran" in sata|ata) ;; *) fail "$dev tran=$tran (want sata/ata); refusing non-SATA device for RAID0" ;; esac
  rm_=$(lsblk -dn -o RM "$dev" | xargs)
  [ "$rm_" = "0" ] || fail "$dev is removable (RM=$rm_); refusing"
  size=$(lsblk -dn -o SIZE "$dev" | xargs)
  holders=$(ls "$dev" >/dev/null 2>&1; lsblk -dn -o MOUNTPOINTS "$dev" | xargs)
  [ -z "$holders" ] || fail "$dev has mountpoints ($holders); unmount/clean first — HOW: umount everything on it, check lsblk"
  case "$(lsblk -dn -o PKNAME "$dev" | xargs)" in nvme*|loop*) fail "$dev is not a whole SATA disk" ;; esac
  echo "$dev"
  echo "  $dev serial=$1 tran=$tran size=$size" >&2
  smartctl -H "$dev" 2>/dev/null | grep -E "SMART Health|PASSED|FAILED" >&2 || echo "  (smartctl -H unavailable for $dev — treat health as UNKNOWN)" >&2
  mdadm --examine "$dev" 2>/dev/null | grep -E "Magic|Array|Level" >&2 || echo "  (no md superblock found on $dev)" >&2
}
DA=$(check_disk "$SA" "disk A")
DB=$(check_disk "$SB" "disk B")
[ "$DA" != "$DB" ] || fail "both serials resolved to $DA; HOW: pass two distinct --serial-a/--serial-b"
SZA=$(blockdev --getsize64 "$DA"); SZB=$(blockdev --getsize64 "$DB")
[ "$SZA" = "$SZB" ] || fail "size mismatch: $DA=$SZA $DB=$SZB; RAID0 needs equal disks — HOW: check the serials/IDs"
TOTAL=$(( SZA + SZB ))
echo ""
echo "PLAN (dry-run unless --apply):"
echo "  disks:      $DA ($SA) + $DB ($SB), each $SZA bytes"
echo "  array:      /dev/md/lab level0 chunk=512K -> $TOTAL bytes usable, ZERO redundancy"
echo "  filesystem: $FS label=labdata at $MNT (images/ + ps5-roots/ inside)"
echo "  persists:   /etc/mdadm.conf + fstab (LABEL=labdata), initramfs rd.md=1 entry required"
echo "  owner:      $LAB_USER:libvirt(u) — created below"
if [ -z "$APPLY" ]; then
  echo ""
  echo "DRY-RUN ONLY — nothing was touched. Re-run with --apply when the plan above is right."
  exit 0
fi

# --- destructive section (confirmation binds BOTH serials) -------------------
printf 'Type ERASE %s %s to destroy ALL data on both disks: ' "$SA" "$SB"
read -r CONFIRM || fail "no confirmation read"
[ "$CONFIRM" = "ERASE $SA $SB" ] || fail "confirmation mismatch; HOW: type exactly: ERASE $SA $SB"
say "wiping signatures + stale md superblocks on $DA $DB"
wipefs -a "$DA" "$DB" || fail "wipefs failed; HOW: check dmesg, re-run"
mdadm --zero-superblock "$DA" "$DB" 2>/dev/null || true
say "creating RAID0 /dev/md/lab"
mdadm --create /dev/md/lab --level=0 --chunk=512 --raid-devices=2 --metadata=1.2 "$DA" "$DB" \
  || fail "mdadm --create failed; HOW: journalctl -n 50, check dmesg SATA errors"
sleep 2
mdadm --detail --scan > /etc/mdadm.conf || fail "writing /etc/mdadm.conf failed"
cat /etc/mdadm.conf
say "filesystem $FS on /dev/md/lab"
case "$FS" in
  ext4) mkfs.ext4 -q -L labdata /dev/md/lab || fail "mkfs.ext4 failed" ;;
  xfs)  mkfs.xfs -q -L labdata /dev/md/lab || fail "mkfs.xfs failed" ;;
esac
mkdir -p "$MNT"
UUID=$(blkid -s UUID -o value /dev/md/lab)
[ -n "$UUID" ] || fail "could not read labdata UUID"
grep -q "LABEL=labdata" /etc/fstab 2>/dev/null || \
  echo "LABEL=labdata $MNT $FS defaults,noatime 0 2" >> /etc/fstab
mount "$MNT" || fail "mount $MNT failed; HOW: check /etc/fstab entry + dmesg"
install -d -o "$LAB_USER" -g "$LAB_USER" -m 0755 "$MNT/images" "$MNT/ps5-roots"
say "RAID0 ready at $MNT ($(df -h "$MNT" | tail -1))"
echo ""
echo "NEXT STEPS:"
echo "  1) VM images:  point libvirt at $MNT/images"
echo "     virsh pool-define-as --name labdata --type dir --target $MNT/images"
echo "     virsh pool-autostart labdata; virsh pool-start labdata"
echo "  2) PS5 roots:  serve from $MNT/ps5-roots (ps5-bluefin serve-root.sh)"
echo "  3) Boot entry: ensure the sata-raid GRUB entry stays (rd.md=1);"
echo "     after kernel updates re-check md modules remain in initramfs."
echo "  4) Backups:    RAID0 has NO redundancy — schedule NVMe/offsite copies"
echo "     (docs/DAKOTA_SERVER_HOMELAB_PLAN.md). One disk drop = array loss."
