#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Distro-level defaults & integration tests for Sadeem OS.
Verifies:
1. Sadeem defaults (dconf & gschema override) enable sadeem-bar@sadeem.os and sadeem-menu@sadeem.os
   and cleanly exclude legacy ArcMenu / dash-to-panel references.
2. recipes/recipe.yml compiles schemas, runs dconf update, preserves core identity/third-party tools,
   and references the standalone RPM packages cleanly.
3. Remaining distro scripts (sadeem-welcome, sadeem-colors, sadeem-accent-watcher) and
   sadeem-desktop-helper@sadeem.os remain intact.
"""

import os
import subprocess
import unittest

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


class TestSadeemDistroDefaults(unittest.TestCase):
    def test_distro_defaults_replace_arcmenu_and_dash_to_panel(self):
        recipe_path = os.path.join(REPO_ROOT, "recipes/recipe.yml")
        with open(recipe_path, "r", encoding="utf-8") as f:
            recipe = f.read()

        self.assertIn("glib-compile-schemas /usr/share/glib-2.0/schemas", recipe)
        self.assertIn("extensions/*/schemas", recipe)
        self.assertIn("dconf update", recipe)
        self.assertNotIn("arcmenu", recipe.lower())
        self.assertNotIn("dash-to-panel", recipe.lower())

        for pkg in (
            "sadeem-atomic-tools-1.0.1-1.noarch.rpm",
            "sadeem-system-2.1.4-1.noarch.rpm",
            "sadeem-store-1.0.8-1.noarch.rpm",
            "sadeem-bar-1.1.8-1.noarch.rpm",
            "sadeem-menu-1.1.10-1.noarch.rpm",
        ):
            self.assertIn(pkg, recipe)

        self.assertIn("sadeem-store-check.timer", recipe)
        for removed_systemd in (
            "files/systemd/user/sadeem-updater-check.service",
            "files/systemd/user/sadeem-updater-check.timer",
            "files/systemd/user/timers.target.wants/sadeem-updater-check.timer",
        ):
            self.assertFalse(os.path.exists(os.path.join(REPO_ROOT, removed_systemd)), f"Legacy timer left: {removed_systemd}")

        self.assertIn("org.gnome.Settings.desktop", recipe)
        self.assertIn("NoDisplay=true", recipe)
        self.assertIn("Exec=/usr/bin/sadeem-system", recipe)
        self.assertIn("DBusActivatable=false", recipe)
        self.assertNotIn("- gnome-control-center", recipe)

        self.assertIn("- gnome-software", recipe)
        self.assertIn("- gnome-software-rpm-ostree", recipe)
        self.assertNotIn("install-external-apps.sh", recipe)
        self.assertNotIn("/usr/bin/zapfast", recipe)
        self.assertNotIn("/usr/bin/misterdownloadmanager", recipe)

        for cfg_rel in (
            "files/system/etc/dconf/db/local.d/01-sadeem-defaults",
            "files/system/usr/share/glib-2.0/schemas/zz-99-sadeem-wallpaper.gschema.override",
        ):
            with open(os.path.join(REPO_ROOT, cfg_rel), "r", encoding="utf-8") as f:
                content = f.read()
            self.assertIn("'sadeem-bar@sadeem.os'", content)
            self.assertIn("'sadeem-menu@sadeem.os'", content)
            self.assertNotIn("dash-to-panel", content.lower())
            self.assertNotIn("arcmenu", content.lower())

        with open(os.path.join(REPO_ROOT, "files/system/etc/dconf/db/local.d/02-sadeem-extensions"), "r", encoding="utf-8") as f:
            ext_dconf = f.read()
        self.assertNotIn("dash-to-panel", ext_dconf.lower())
        self.assertNotIn("arcmenu", ext_dconf.lower())

        self.assertFalse(os.path.exists(os.path.join(REPO_ROOT, "files/system/usr/share/glib-2.0/schemas/gschemas.compiled")))
        self.assertFalse(os.path.exists(os.path.join(REPO_ROOT, "files/system/usr/share/gnome-shell/extensions/dash-to-panel@jderose9.github.com")))
        self.assertFalse(os.path.exists(os.path.join(REPO_ROOT, "files/system/usr/share/gnome-shell/extensions/arcmenu@arcmenu.com")))

    def test_distro_identity_and_excluded_components_preserved(self):
        with open(os.path.join(REPO_ROOT, "files/system/usr/bin/sadeem-accent-watcher"), "r", encoding="utf-8") as f:
            watcher = f.read()
        self.assertIn("migration-v6.done", watcher)
        self.assertIn('NEW_BAR="sadeem-bar@sadeem.os"', watcher)
        res_b = subprocess.run(
            ["bash", "-n", os.path.join(REPO_ROOT, "files/system/usr/bin/sadeem-accent-watcher")],
            capture_output=True,
            text=True,
        )
        self.assertEqual(res_b.returncode, 0, res_b.stderr)

        helper_ext = os.path.join(
            REPO_ROOT,
            "files/system/usr/share/gnome-shell/extensions/sadeem-desktop-helper@sadeem.os/extension.js",
        )
        with open(helper_ext, "r", encoding="utf-8") as f:
            self.assertNotIn("arcmenu", f.read().lower())

        for rel in (
            "files/system/usr/bin/sadeem-welcome",
            "files/system/usr/bin/sadeem-colors",
            "files/system/usr/share/sadeem/default-flatpaks.json",
            "files/system/usr/share/gnome-shell/extensions/adwaita-lock-clock@saifeldin.osama/metadata.json",
            "files/system/usr/share/gnome-shell/extensions/clipboard-indicator@tudmotu.com/metadata.json",
            "files/system/usr/share/gnome-shell/extensions/emoji-copy@felipeftn/metadata.json",
        ):
            self.assertTrue(os.path.exists(os.path.join(REPO_ROOT, rel)), f"Excluded file missing: {rel}")

        for removed_rel in (
            "files/scripts/install-external-apps.sh",
            "files/system/usr/bin/zapfast",
            "files/system/usr/share/zapfast",
            "files/system/usr/share/misterdownloadmanager",
            "files/system/usr/share/applications/zapfast.desktop",
            "files/system/usr/share/applications/misterdownloadmanager.desktop",
        ):
            self.assertFalse(os.path.exists(os.path.join(REPO_ROOT, removed_rel)), f"Legacy app file still present: {removed_rel}")


    def test_adwaita_lock_clock_disposal_and_timer_safety(self):
        ext_path = os.path.join(
            REPO_ROOT,
            "files/system/usr/share/gnome-shell/extensions/adwaita-lock-clock@saifeldin.osama/extension.js",
        )
        with open(ext_path, "r", encoding="utf-8") as f:
            src = f.read()

        self.assertIn("_isWidgetAlive(", src)
        self.assertIn("is_destroyed", src)
        self.assertIn("_clearLockUiRefs()", src)
        self.assertIn("_cancelAlignIdle()", src)
        self.assertIn("_weatherGeneration", src)
        self.assertIn("clockBox.connect('destroy'", src)

        date_fn = src.split("_updateDateUI()", 1)[1].split("_httpGetJson(", 1)[0]
        self.assertIn("_isWidgetAlive(this._lblWeekday)", date_fn)
        self.assertIn("_isWidgetAlive(this._lblGregorian)", date_fn)
        self.assertIn("_isWidgetAlive(this._lblSecondaryDate)", date_fn)
        self.assertIn("_isWidgetAlive(this._calRow)", date_fn)

        weather_fn = src.split("_updateWeatherUI()", 1)[1].split("_getMoonPhaseKey(", 1)[0]
        self.assertIn("_isWidgetAlive(this._lblCurrentTemp)", weather_fn)
        self.assertIn("_isWidgetAlive(this._yesterdayRow)", weather_fn)


if __name__ == "__main__":
    unittest.main()
