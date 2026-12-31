#!/usr/bin/env bash
# Prepare a Sadeem 45 container image as a full Live Desktop + Offline Installer rootfs
# adhering to the Container-native ISO contract v0.1.0 (ublue-os/titanoboa).
set -exo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BASE_IMAGE="${1:-ghcr.io/saifdiv432/sadeem:45}"

# Ensure /root real target exists and bwrap/podman can write user namespaces
mkdir -p "$(realpath /root)"
mount -o remount,rw /proc/sys 2>/dev/null || true

# 1. Pull the exact target Sadeem OCI image into containers-storage for offline installation
podman pull "${BASE_IMAGE}"

# 2. Install dracut-live and regenerate initramfs with live squashfs overlay support
dnf install -y dracut-live jq
kernel="$(kernel-install list --json pretty | jq -r '.[] | select(.has_kernel == true) | .version' | head -n 1)"
if [ -z "${kernel}" ] || [ "${kernel}" = "null" ]; then
    kernel="$(find /usr/lib/modules -maxdepth 1 -mindepth 1 -type d -printf '%f\n' | sort -V | tail -n 1)"
fi
DRACUT_NO_XATTR=1 dracut -v --force --zstd --reproducible --no-hostonly \
    --add "dmsquash-live dmsquash-live-autooverlay" \
    "/usr/lib/modules/${kernel}/initramfs.img" "${kernel}"

# 3. Install livesys-scripts and configure automatic GNOME Live session login (liveuser)
dnf install -y livesys-scripts
if [ -f /etc/sysconfig/livesys ]; then
    sed -i 's/^livesys_session=.*/livesys_session=gnome/' /etc/sysconfig/livesys
else
    mkdir -p /etc/sysconfig
    echo "livesys_session=gnome" > /etc/sysconfig/livesys
fi
systemctl enable livesys.service livesys-late.service

# 4. Install Anaconda Live WebUI installer + storage backends
dnf install -y --allowerasing anaconda-live libblockdev-btrfs libblockdev-lvm libblockdev-dm
mkdir -p /var/lib/rpm-state

# Install Sadeem Anaconda profile
mkdir -p /etc/anaconda/profile.d /usr/share/anaconda/post-scripts
install -m 0644 "${SCRIPT_DIR}/sadeem-anaconda.conf" /etc/anaconda/profile.d/sadeem.conf

# Configure offline OSTree container Kickstart + signed post-install origin + GRUB theme
cat <<EOF >> /usr/share/anaconda/interactive-defaults.ks

# Preserve any existing Fedora/derivative EFI boot dir before deployment instead of deleting it
%pre-install --erroronfail
if [ -d /mnt/sysroot/boot/efi/EFI/fedora ]; then
    backup_dir="/mnt/sysroot/boot/efi/EFI/fedora.sadeem-backup-\$(date +%Y%m%d%H%M%S)"
    if [ -f /mnt/sysroot/boot/efi/EFI/fedora/grub.cfg ] || [ -f /mnt/sysroot/boot/efi/EFI/fedora/grubx64.efi ]; then
        mv -f /mnt/sysroot/boot/efi/EFI/fedora "\$backup_dir"
    else
        rmdir /mnt/sysroot/boot/efi/EFI/fedora 2>/dev/null || mv -f /mnt/sysroot/boot/efi/EFI/fedora "\$backup_dir"
    fi
fi
%end

ostreecontainer --url=${BASE_IMAGE} --transport=containers-storage --no-signature-verification

%post --erroronfail
# Switch deployed image origin to signed GHCR registry so automatic updates work seamlessly
updated_origins=0
for origin in /ostree/deploy/*/deploy/*.origin; do
    [ -f "\$origin" ] || continue
    sed -i 's|container-image-reference=.*|container-image-reference=ostree-image-signed:docker://${BASE_IMAGE}|' "\$origin"
    grep -q "container-image-reference=ostree-image-signed:docker://${BASE_IMAGE}" "\$origin"
    updated_origins=\$((updated_origins + 1))
done
if [ "\$updated_origins" -lt 1 ]; then
    echo "ERROR: No OSTree *.origin file updated to ${BASE_IMAGE}" >&2
    exit 1
fi
systemctl disable flatpak-add-fedora-repos.service 2>/dev/null || true
if [ -x /usr/libexec/sadeem-grub-theme-setup ]; then
    /usr/libexec/sadeem-grub-theme-setup || true
fi
%end
EOF

# 5. Brand liveinst.desktop ("Install Sadeem 45") & pin to Live desktop/favorites
if [ -f /usr/share/icons/hicolor/scalable/apps/sadeem-logo.svg ]; then
    for dest in \
        /usr/share/icons/hicolor/48x48/apps/org.fedoraproject.AnacondaInstaller.svg \
        /usr/share/icons/hicolor/scalable/apps/org.fedoraproject.AnacondaInstaller.svg; do
        mkdir -p "$(dirname "$dest")"
        cp -f /usr/share/icons/hicolor/scalable/apps/sadeem-logo.svg "$dest"
    done
fi

for live_desk in /usr/share/applications/liveinst.desktop /usr/share/applications/anaconda.desktop; do
    if [ -f "$live_desk" ]; then
        sed -i 's|^Name=.*|Name=Install Sadeem 45|' "$live_desk"
        grep -q '^Name\[ar\]=' "$live_desk" \
            && sed -i 's|^Name\[ar\]=.*|Name[ar]=تثبيت سديم 45|' "$live_desk" \
            || sed -i '/^Name=/a Name[ar]=تثبيت سديم 45' "$live_desk"
        sed -i 's|^Icon=.*|Icon=sadeem-logo|' "$live_desk"
    fi
done

# Pin installer icon on Live session dock/panel and disable stock GNOME welcome dialog
cat <<'EOF' > /usr/share/glib-2.0/schemas/zz-99-sadeem-live.gschema.override
[org.gnome.shell]
welcome-dialog-last-shown-version='4294967295'
favorite-apps=['liveinst.desktop', 'org.mozilla.firefox.desktop', 'org.gnome.Nautilus.desktop', 'org.sadeem.System.desktop', 'org.sadeem.Welcome.desktop']
EOF
glib-compile-schemas /usr/share/glib-2.0/schemas

# Auto-launch liveinst when booted with sadeem.autoinstall=1
install -m 0755 "${SCRIPT_DIR}/sadeem-live-autostart.sh" /usr/libexec/sadeem-live-autostart
mkdir -p /etc/xdg/autostart
cat <<'EOF' > /etc/xdg/autostart/org.sadeem.LiveAutostart.desktop
[Desktop Entry]
Type=Application
Name=Sadeem Live Session Helper
Exec=/usr/libexec/sadeem-live-autostart
X-GNOME-Autostart-enabled=true
NoDisplay=true
EOF

# 6. Disable background services that must not run while booted from a Live USB
for svc in \
    sadeem-flatpak-setup.service \
    sadeem-flatpak-setup.timer \
    sadeem-flatpak-update.timer \
    sadeem-grub-theme.service \
    rpm-ostree-countme.service \
    rpm-ostreed-automatic.timer; do
    systemctl disable "$svc" 2>/dev/null || true
done

for usvc in \
    sadeem-init-sandbox.service \
    sadeem-housekeeping.timer \
    sadeem-store-check.timer; do
    systemctl --global disable "$usvc" 2>/dev/null || true
done

# 7. Mount a larger tmpfs on /var/tmp so offline OSTree deployment has ample RAM workspace
rm -rf /var/tmp || true
mkdir -p /var/tmp
cat <<'EOF' > /etc/systemd/system/var-tmp.mount
[Unit]
Description=Larger tmpfs for /var/tmp on Sadeem Live USB

[Mount]
What=tmpfs
Where=/var/tmp
Type=tmpfs
Options=size=50%,nr_inodes=1m

[Install]
WantedBy=local-fs.target
EOF
systemctl enable var-tmp.mount

# 8. Compile Sadeem GRUB2 theme PF2 fonts & install UEFI boot binaries required for ISO build
if [ -x /usr/libexec/sadeem-grub-theme-setup ]; then
    /usr/libexec/sadeem-grub-theme-setup --fonts-only || true
fi

dnf install -y grub2-efi-x64-cdboot xorriso isomd5sum
mkdir -p /boot/efi
cp -av /usr/lib/efi/*/*/EFI /boot/efi/
if [ -f /boot/efi/EFI/fedora/grubx64.efi ] && [ -d /boot/efi/EFI/BOOT ]; then
    cp -v /boot/efi/EFI/fedora/grubx64.efi /boot/efi/EFI/BOOT/fbx64.efi || true
fi

rm -f /etc/localtime
systemd-firstboot --timezone UTC || true

# 9. Embed iso.yaml contract file
mkdir -p /usr/lib/bootc-image-builder
install -m 0644 "${SCRIPT_DIR}/iso.yaml" /usr/lib/bootc-image-builder/iso.yaml

dnf clean all || true
