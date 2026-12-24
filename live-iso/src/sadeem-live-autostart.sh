#!/usr/bin/env bash
# Runs inside the Live USB GNOME desktop session on login.
set -euo pipefail

# Only operate inside a genuine live session
if [ ! -e /run/initramfs/live ] && [ "$(id -un)" != "liveuser" ]; then
    exit 0
fi

# If the user chose "Install Sadeem 45" directly from the GRUB Live menu,
# launch Anaconda Live Installer immediately.
if grep -qw "sadeem.autoinstall=1" /proc/cmdline 2>/dev/null; then
    if command -v liveinst >/dev/null 2>&1; then
        exec liveinst
    fi
fi

# Otherwise Sadeem Welcome automatically starts in Live Mode with an Install button.
exit 0
