#!/usr/bin/env bash
# Package a prepared Sadeem Live rootfs container into a bootable UEFI Live ISO
# with the calm Libadwaita Sadeem GRUB2 graphical theme embedded natively.
# Modeled directly on the Container-native ISO contract v0.1.0 (ublue-os/titanoboa).
set -exo pipefail

dnf install -y squashfs-tools xorriso python3-pyyaml mtools dosfstools isomd5sum

mkdir -p \
    /work \
    /work/iso-root \
    /work/iso-root/boot/grub2 \
    /work/iso-root/images/pxeboot \
    /work/iso-root/LiveOS
cd /work

# 1. Compress container rootfs into LiveOS/squashfs.img
mksquashfs /rootfs /work/iso-root/LiveOS/squashfs.img \
    -all-root -noappend -e sysroot -e ostree -comp zstd -Xcompression-level 19

iso_config_file=/rootfs/usr/lib/bootc-image-builder/iso.yaml
if [[ ! -f "$iso_config_file" ]]; then
    echo >&2 "ERROR: Missing /usr/lib/bootc-image-builder/iso.yaml"
    exit 1
fi

iso_label=$(python3 -c 'import sys, yaml; print(yaml.safe_load(open(sys.argv[1]))["label"])' "$iso_config_file")

# 2. Copy kernel & live initramfs (select highest version deterministically if >1 kernel dir exists)
KDIR=$(find /rootfs/usr/lib/modules -mindepth 1 -maxdepth 1 -type d | sort -V | tail -n 1)
if [[ -z "$KDIR" || ! -f "$KDIR/vmlinuz" || ! -f "$KDIR/initramfs.img" ]]; then
    echo >&2 "ERROR: Missing kernel or live initramfs under /rootfs/usr/lib/modules"
    exit 1
fi
cp -av "$KDIR/initramfs.img" /work/iso-root/images/pxeboot/initrd.img
cp -av "$KDIR/vmlinuz" /work/iso-root/images/pxeboot/vmlinuz

# 3. Copy EFI directory & Sadeem GRUB2 graphical theme into ISO root
cp -avT /rootfs/boot/efi/EFI /work/EFI

if [[ -d /rootfs/usr/share/grub/themes/sadeem ]]; then
    mkdir -p /work/iso-root/boot/grub2/themes
    cp -avT /rootfs/usr/share/grub/themes/sadeem /work/iso-root/boot/grub2/themes/sadeem
fi

# 4. Generate graphical grub.cfg using the Sadeem Live theme
python3 - "$iso_config_file" /work/iso-root/boot/grub2/themes/sadeem /work/grub.cfg <<'PY'
import glob, os, sys, yaml

cfg_path, theme_dir, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
cfg = yaml.safe_load(open(cfg_path, encoding="utf-8"))
label = str(cfg["label"])
g2 = cfg.get("grub2") or {}
timeout = int(g2.get("timeout", 10))
default = str(g2.get("default", 0))

lines = [
    f"set timeout={timeout}",
    f'set default="{default}"',
    "set menu_auto_hide=false",
    "",
    "function load_video {",
    "  insmod all_video",
    "}",
    "",
    "load_video",
    "set gfxmode=auto",
    "set gfxpayload=keep",
    "insmod gzio",
    "insmod part_gpt",
    "insmod chain",
    "insmod gfxterm",
    "insmod png",
    "terminal_output gfxterm",
    "",
    f"search --no-floppy --set=root -l '{label}'",
]

if os.path.isdir(theme_dir):
    for pf2 in sorted(glob.glob(os.path.join(theme_dir, "*.pf2"))):
        lines.append(f"loadfont /boot/grub2/themes/sadeem/{os.path.basename(pf2)}")
    if os.path.isfile(os.path.join(theme_dir, "theme-live.txt")):
        lines.append("set theme=/boot/grub2/themes/sadeem/theme-live.txt")
    elif os.path.isfile(os.path.join(theme_dir, "theme.txt")):
        lines.append("set theme=/boot/grub2/themes/sadeem/theme.txt")

for entry in g2.get("entries") or []:
    name = str(entry["name"]).replace("'", "'\\''")
    linux = str(entry["linux"])
    initrd = entry.get("initrd")
    lines.append("")
    lines.append(f"menuentry '{name}' {{")
    lines.append(f"  linux {linux}")
    if initrd:
        lines.append(f"  initrd {initrd}")
    lines.append("}")

with open(out_path, "w", encoding="utf-8") as f:
    f.write("\n".join(lines) + "\n")
PY

for dir in /work/EFI/* /work/iso-root/boot/grub2; do
    [[ -d "$dir" ]] || continue
    cp -f /work/grub.cfg "${dir}/grub.cfg"
done

cp -avT /work/EFI /work/iso-root/EFI

# 5. Build UEFI boot image & hybrid ISO
truncate -s 100M /work/uefi.img
mkfs.fat -F32 /work/uefi.img
mcopy -v -i /work/uefi.img -s /work/EFI ::

OUT_ISO="/output/${ISO_OUTPUT_NAME:-sadeem-45.iso}"
xorriso -as mkisofs \
    -R \
    -V "${iso_label}" \
    -partition_offset 16 \
    -appended_part_as_gpt \
    -append_partition 2 C12A7328-F81F-11D2-BA4B-00A0C93EC93B /work/uefi.img \
    -iso_mbr_part_type EBD0A0A2-B9E5-4433-87C0-68B6B72699C7 \
    -e --interval:appended_partition_2:all:: \
    -no-emul-boot \
    -iso-level 3 \
    -o "${OUT_ISO}" \
    /work/iso-root

implantisomd5 "${OUT_ISO}" || true
ls -lh "${OUT_ISO}"
