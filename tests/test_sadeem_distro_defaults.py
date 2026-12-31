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
        common_path = os.path.join(REPO_ROOT, "recipes/common.yml")
        with open(recipe_path, "r", encoding="utf-8") as f:
            recipe_top = f.read()
        with open(common_path, "r", encoding="utf-8") as f:
            recipe_common = f.read()
        recipe = recipe_top + "\n" + recipe_common

        self.assertIn("from-file: common.yml", recipe_top)
        self.assertIn("glib-compile-schemas /usr/share/glib-2.0/schemas", recipe)
        self.assertIn("extensions/*/schemas", recipe)
        self.assertIn("dconf update", recipe)
        self.assertNotIn("arcmenu", recipe.lower())
        self.assertNotIn("dash-to-panel", recipe.lower())

        for pkg in (
            "sadeem-atomic-tools-1.0.11-1.noarch.rpm",
            "sadeem-system-2.1.11-1.noarch.rpm",
            "sadeem-store-1.2.8-1.noarch.rpm",
            "sadeem-video-1.0.7-1.noarch.rpm",
            "sadeem-video-editor-1.0.6-1.noarch.rpm",
            "sadeem-gallery-1.0.6-1.noarch.rpm",
            "sadeem-capture-1.0.6-1.noarch.rpm",
            "sadeem-paint-1.3.4-1.x86_64.rpm",
            "sadeem-downloader-1.0.4-1.x86_64.rpm",
            "sadeem-ai-manager-1.0.7-1.noarch.rpm",
            "sadeem-bar-1.2.6-1.noarch.rpm",
            "sadeem-menu-1.2.13-1.noarch.rpm",
            "rumman-1.1.3-1.noarch.rpm",
            "rumman-gnome-helper-1.1.3-1.noarch.rpm",
        ):
            self.assertIn(pkg, recipe)

        self.assertIn("- onnxruntime", recipe)
        self.assertIn("- yt-dlp", recipe)
        self.assertIn("sadeem-downloader.service", recipe)
        for model_file in (
            "ormbg-1024-fp16.onnx",
            "lama-inpainting.onnx",
            "realesrgan-x4v3.onnx",
            "depth-anything-v2-small-q8.onnx",
            "mobilesam-encoder.onnx",
            "mobilesam-decoder.onnx",
        ):
            self.assertIn(model_file, recipe)

        for rumman_dep in ("- qpdf", "- pngquant", "- pandoc"):
            self.assertIn(rumman_dep, recipe)

        # Firefox stays pre-installed from base image and gnome-text-editor ships as offline RPM
        self.assertIn("- gnome-text-editor", recipe)
        self.assertNotIn("- firefox\n", recipe)
        self.assertNotIn("- firefox-langpacks\n", recipe)

        self.assertIn("sadeem-store-check.timer", recipe)
        for removed_systemd in (
            "files/systemd/user/sadeem-updater-check.service",
            "files/systemd/user/sadeem-updater-check.timer",
            "files/systemd/user/timers.target.wants/sadeem-updater-check.timer",
        ):
            self.assertFalse(os.path.exists(os.path.join(REPO_ROOT, removed_systemd)), f"Legacy timer left: {removed_systemd}")

        self.assertIn("org.gnome.Settings.desktop", recipe)
        self.assertIn("gnome-wifi-panel.desktop", recipe)
        self.assertIn("gnome-bluetooth-panel.desktop", recipe)
        self.assertIn("gnome-power-panel.desktop", recipe)
        self.assertIn("gnome-display-panel.desktop", recipe)
        self.assertIn("NoDisplay=true", recipe)
        self.assertIn("/usr/bin/sadeem-system", recipe)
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


class TestPhase1AuditSadeemRepoFixes(unittest.TestCase):
    def _repo_path(self, rel: str):
        from pathlib import Path

        return Path(REPO_ROOT) / rel

    def _load_welcome_module(self):
        import importlib.machinery
        import importlib.util

        welcome_path = self._repo_path("files/system/usr/bin/sadeem-welcome")
        loader = importlib.machinery.SourceFileLoader("sadeem_welcome_mod", str(welcome_path))
        spec = importlib.util.spec_from_loader(loader.name, loader)
        module = importlib.util.module_from_spec(spec)
        loader.exec_module(module)
        return module

    def test_stale_removed_app_references_cleaned(self):
        import json

        policies_path = self._repo_path("files/system/usr/lib64/firefox/distribution/policies.json")
        policies = json.loads(policies_path.read_text(encoding="utf-8"))
        self.assertNotIn("misterdownloadmanager", json.dumps(policies).lower())
        self.assertNotIn("mister", json.dumps(policies).lower())
        self.assertIn("sadeem-downloader@sadeem.os", policies.get("policies", {}).get("ExtensionSettings", {}))

        for rel_mime in (
            "files/system/etc/xdg/mimeapps.list",
            "files/system/usr/share/applications/mimeapps.list",
        ):
            mimeapps_text = self._repo_path(rel_mime).read_text(encoding="utf-8")
            self.assertNotIn("misterdownloadmanager", mimeapps_text.lower())
            self.assertIn("application/vnd.appimage=it.mijorus.gearlever.desktop", mimeapps_text)
            self.assertIn("application/x-iso9660-appimage=it.mijorus.gearlever.desktop", mimeapps_text)

        welcome_text = self._repo_path("files/system/usr/bin/sadeem-welcome").read_text(encoding="utf-8")
        lower_welcome = welcome_text.lower()
        for stale in ("zapfast", "misterdownloadmanager", "arcmenu", "dash to dock"):
            self.assertNotIn(stale, lower_welcome)

    def test_welcome_translations_complete_and_consistent(self):
        welcome = self._load_welcome_module()
        expected_langs = {"en", "ar", "fr", "es", "de", "tr", "ru", "pt", "it", "zh", "hi", "ur", "ms", "id", "fa", "ps", "uz", "tk"}
        self.assertEqual(set(welcome.WELCOME_TRANSLATIONS.keys()), expected_langs)
        en_keys = set(welcome.WELCOME_TRANSLATIONS["en"].keys())
        self.assertGreaterEqual(len(en_keys), 100)
        for lang, entries in welcome.WELCOME_TRANSLATIONS.items():
            self.assertEqual(set(entries.keys()), en_keys, f"Mismatch in locale {lang}")
            for val in entries.values():
                self.assertNotIn("ZapFast", val)
                self.assertNotIn("Mister", val)
                self.assertNotIn("Sadeem System", val)

    def test_accent_watcher_hardened_and_valid_bash(self):
        import subprocess

        watcher_path = self._repo_path("files/system/usr/bin/sadeem-accent-watcher")
        src = watcher_path.read_text(encoding="utf-8")
        self.assertNotIn("'''$", src)
        self.assertNotIn('"""$', src)
        self.assertNotIn("/tmp/sadeem-colors-last\n", src)
        self.assertIn("sys.stdin", src)
        self.assertIn("XDG_RUNTIME_DIR", src)
        self.assertIn("_sadeem_update_ext_list", src)

        res = subprocess.run(["bash", "-n", str(watcher_path)], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr)

    def test_welcome_autostart_guard_and_subprocesses(self):
        import os
        from unittest import mock

        welcome = self._load_welcome_module()
        welcome_src = self._repo_path("files/system/usr/bin/sadeem-welcome").read_text(encoding="utf-8")
        self.assertIn("stdin=subprocess.DEVNULL", welcome_src)
        self.assertIn('["flatpak", "info", "--", app_id]', welcome_src)
        self.assertIn('["flatpak", "install", "-y", "--system", "flathub", "--", app_id]', welcome_src)

        with mock.patch.object(welcome, "is_autostart_disabled", return_value=False):
            with mock.patch.dict(os.environ, {"XDG_SESSION_CLASS": "greeter", "USER": "saifeldin"}, clear=False):
                self.assertTrue(welcome.should_skip_autostart())
            with mock.patch.dict(os.environ, {"XDG_SESSION_CLASS": "user", "USER": "gdm"}, clear=False):
                self.assertTrue(welcome.should_skip_autostart())
            with mock.patch.dict(os.environ, {"XDG_SESSION_CLASS": "user", "USER": "saifeldin"}, clear=False):
                self.assertFalse(welcome.should_skip_autostart())

        with mock.patch.object(welcome, "is_autostart_disabled", return_value=True):
            with mock.patch.dict(os.environ, {"XDG_SESSION_CLASS": "user", "USER": "saifeldin"}, clear=False):
                self.assertTrue(welcome.should_skip_autostart())

    def test_welcome_window_destroy_guards(self):
        welcome = self._load_welcome_module()
        if welcome.Gtk.init_check() is False:
            self.skipTest("GTK display unavailable")
        win = welcome.WelcomeWindow()
        try:
            self.assertFalse(win._destroyed)
            win._on_destroy()
            self.assertTrue(win._destroyed)
            self.assertFalse(win._flatpak_monitoring)
            self.assertIs(win._scroll_to_slide_one(), False)
            self.assertIs(win._apply_flatpak_update({}), False)
            btn = welcome.Gtk.Button()
            self.assertIs(win._enable_retry_btn(btn), False)
        finally:
            win.destroy()

    def test_gnome_extension_async_and_timer_guards(self):
        ext_dir = self._repo_path("files/system/usr/share/gnome-shell/extensions/sadeem-desktop-helper@sadeem.os")
        capture_ui = (ext_dir / "captureUI.js").read_text(encoding="utf-8")
        capture_helper = (ext_dir / "captureHelper.js").read_text(encoding="utf-8")

        self.assertIn("_openSeq", capture_ui)
        self.assertIn("_windowShotTimerId", capture_ui)
        self.assertIn("GLib.source_remove(this._windowShotTimerId)", capture_ui)
        self.assertNotIn("ArcMenu", capture_ui)
        self.assertNotIn("Dash-to-Dock", capture_ui)

        self.assertIn("_windowCaptureTimerId", capture_helper)
        self.assertIn("GLib.source_remove(this._windowCaptureTimerId)", capture_helper)

    def test_capture_ui_selection_move_resize_gnome51_safe(self):
        capture_ui = self._repo_path(
            "files/system/usr/share/gnome-shell/extensions/sadeem-desktop-helper@sadeem.os/captureUI.js"
        ).read_text(encoding="utf-8")

        # Clutter.Event.get_click_count() was removed in GNOME 51 and previously broke moving selections
        self.assertNotIn("get_click_count", capture_ui)
        self.assertIn("_hitTestSelection(", capture_ui)
        self.assertIn("_lastSelectionClick", capture_ui)
        self.assertIn("Clutter.CursorType.GRABBING", capture_ui)
        self.assertIn("Clutter.CursorType.MOVE", capture_ui)
        self.assertIn("Clutter.CursorType.NS_RESIZE", capture_ui)
        self.assertIn("Clutter.CursorType.EW_RESIZE", capture_ui)
        for handle in ("'TL'", "'TR'", "'BL'", "'BR'", "'N'", "'S'", "'W'", "'E'"):
            self.assertIn(handle, capture_ui)
        self.assertIn("Clutter.KEY_Left", capture_ui)
        self.assertIn("Clutter.KEY_Right", capture_ui)
        self.assertIn("Clutter.KEY_Up", capture_ui)
        self.assertIn("Clutter.KEY_Down", capture_ui)

        # Verify valid JS module syntax and execute _hitTestSelection behavior via GJS
        import json
        import tempfile

        hit_start = capture_ui.index("_hitTestSelection(x, y) {")
        hit_end = capture_ui.index("\n    _updateSelectionHoverCursor(", hit_start)
        hit_method = capture_ui[hit_start:hit_end]
        harness = (
            "const Clutter = { CursorType: {\n"
            "  NWSE_RESIZE: 'NWSE', NESW_RESIZE: 'NESW',\n"
            "  NS_RESIZE: 'NS', EW_RESIZE: 'EW', MOVE: 'MOVE'\n"
            "} };\n"
            "class Harness {\n"
            "  constructor(rect) { this._selectionRect = rect; }\n"
            f"  {hit_method}\n"
            "}\n"
            "const h = new Harness({ x: 100, y: 100, width: 200, height: 150 });\n"
            "const small = new Harness({ x: 50, y: 50, width: 24, height: 24 });\n"
            "print(JSON.stringify({\n"
            "  center: h._hitTestSelection(200, 175),\n"
            "  tl: h._hitTestSelection(102, 102),\n"
            "  br: h._hitTestSelection(298, 248),\n"
            "  north: h._hitTestSelection(200, 101),\n"
            "  east: h._hitTestSelection(299, 175),\n"
            "  outside: h._hitTestSelection(50, 50),\n"
            "  smallCenter: small._hitTestSelection(62, 62),\n"
            "}));\n"
        )
        with tempfile.NamedTemporaryFile("w", suffix=".mjs", encoding="utf-8") as tmp:
            tmp.write(harness)
            tmp.flush()
            res = subprocess.run(["gjs", "-m", tmp.name], capture_output=True, text=True, check=True)
        out = json.loads(res.stdout)
        self.assertEqual(out["center"], {"type": "move", "handle": None, "cursor": "MOVE"})
        self.assertEqual(out["tl"], {"type": "resize", "handle": "TL", "cursor": "NWSE"})
        self.assertEqual(out["br"], {"type": "resize", "handle": "BR", "cursor": "NWSE"})
        self.assertEqual(out["north"], {"type": "resize", "handle": "N", "cursor": "NS"})
        self.assertEqual(out["east"], {"type": "resize", "handle": "E", "cursor": "EW"})
        self.assertIsNone(out["outside"])
        self.assertEqual(out["smallCenter"], {"type": "move", "handle": None, "cursor": "MOVE"})


class TestPhase2AuditSadeemRepoFixes(unittest.TestCase):
    def _repo_path(self, rel: str):
        from pathlib import Path

        return Path(REPO_ROOT) / rel

    def test_duplicate_files_systemd_removed(self):
        # sadeem-flatpak-setup and sadeem-init-sandbox live strictly in sadeem-atomic-tools (single source of truth).
        from pathlib import Path as _P
        systemd_dir = _P(REPO_ROOT) / "files" / "systemd"
        self.assertTrue((systemd_dir / "system" / "flatpak-configure-languages.service").is_file())
        self.assertTrue((systemd_dir / "system" / "sadeem-theme-overrides.service").is_file())
        self.assertFalse((systemd_dir / "system" / "sadeem-flatpak-setup.service").exists())
        self.assertFalse((systemd_dir / "user" / "sadeem-init-sandbox.service").exists())
        # Verify none of the boot-time local config services block on network-online.target
        for name in ("flatpak-configure-languages.service", "sadeem-theme-overrides.service"):
            unit_txt = (systemd_dir / "system" / name).read_text(encoding="utf-8")
            self.assertNotIn("network-online.target", unit_txt)
        # Verify shared sadeem-ui tokens, DESIGN.md, and permanent MOK public cert exist
        self.assertTrue((_P(REPO_ROOT) / "DESIGN.md").is_file())
        css_txt = (_P(REPO_ROOT) / "files/system/usr/share/sadeem-ui/sadeem-ui.css").read_text(encoding="utf-8")
        self.assertNotIn("#7a1c33", css_txt.lower())
        self.assertIn("@accent_bg_color", css_txt)
        self.assertTrue((_P(REPO_ROOT) / "files/system/etc/pki/akmods/certs/sadeem-mok.der").is_file())

        # Verify Firefox enterprise policies auto-install the Mozilla-signed Sadeem Downloader XPI
        import json as _json
        for pol_rel in (
            "files/system/usr/lib64/firefox/distribution/policies.json",
            "files/system/etc/firefox/policies/policies.json",
        ):
            pol = _json.loads((_P(REPO_ROOT) / pol_rel).read_text(encoding="utf-8"))
            ext_cfg = pol["policies"]["ExtensionSettings"]["sadeem-downloader@sadeem.os"]
            self.assertEqual(ext_cfg["installation_mode"], "normal_installed")
            self.assertEqual(
                ext_cfg["install_url"],
                "file:///usr/share/sadeem-downloader/sadeem-downloader@sadeem.os.xpi",
            )

        import json
        default_fps = json.loads(self._repo_path("files/system/usr/share/sadeem/default-flatpaks.json").read_text(encoding="utf-8"))
        fp_ids = [a["app_id"] for a in default_fps]
        self.assertEqual(
            fp_ids,
            [
                "it.mijorus.gearlever",
                "io.github.dvlv.boxbuddyrs",
                "com.mattjakeman.ExtensionManager",
                "com.github.tchx84.Flatseal",
                "page.tesk.Refine",
            ],
        )
    def test_mimeapps_files_unified_for_pkg_installer(self):
        xdg_mime = self._repo_path("files/system/etc/xdg/mimeapps.list").read_text(encoding="utf-8")
        usr_mime = self._repo_path("files/system/usr/share/applications/mimeapps.list").read_text(encoding="utf-8")
        self.assertEqual(xdg_mime, usr_mime)
        for mime in (
            "application/x-rpm=sadeem-pkg-installer.desktop",
            "application/vnd.debian.binary-package=sadeem-pkg-installer.desktop",
            "application/x-deb=sadeem-pkg-installer.desktop",
            "application/vnd.flatpak=sadeem-pkg-installer.desktop",
            "application/vnd.flatpak.ref=sadeem-pkg-installer.desktop",
            "application/vnd.appimage=it.mijorus.gearlever.desktop;sadeem-pkg-installer.desktop;",
            "application/x-iso9660-appimage=it.mijorus.gearlever.desktop;sadeem-pkg-installer.desktop;",
            "application/x-bittorrent=org.sadeem.Downloader.desktop",
            "x-scheme-handler/magnet=org.sadeem.Downloader.desktop",
        ):
            self.assertIn(mime, xdg_mime)

    def test_capture_i18n_keys_consistent_across_all_locales(self):
        import json
        import subprocess
        import tempfile

        i18n_src = self._repo_path(
            "files/system/usr/share/gnome-shell/extensions/sadeem-desktop-helper@sadeem.os/captureI18n.js"
        ).read_text(encoding="utf-8")
        start = i18n_src.index("export const SUPPORTED_LANGUAGES")
        end = i18n_src.index("\n};\n", start) + 4
        snippet = i18n_src[start:end] + (
            "\nprint(JSON.stringify({"
            "langs: SUPPORTED_LANGUAGES, "
            "stringsKeys: Object.fromEntries(Object.entries(STRINGS).map(([k, v]) => [k, Object.keys(v).sort()]))"
            "}));\n"
        )
        with tempfile.NamedTemporaryFile("w", suffix=".mjs", encoding="utf-8") as tmp:
            tmp.write(snippet)
            tmp.flush()
            res = subprocess.run(["gjs", "-m", tmp.name], capture_output=True, text=True, check=True)
        payload = json.loads(res.stdout)
        langs = set(payload["langs"])
        expected_18 = {"ar", "en", "fr", "es", "de", "tr", "ru", "pt", "it", "zh", "hi", "ur", "ms", "id", "fa", "ps", "uz", "tk"}
        self.assertEqual(langs, expected_18)
        strings_keys = payload["stringsKeys"]
        self.assertEqual(set(strings_keys.keys()), langs)
        en_keys = strings_keys["en"]
        self.assertTrue(len(en_keys) > 40)
        for lang, keys in strings_keys.items():
            self.assertEqual(keys, en_keys, f"captureI18n.js key mismatch in {lang}")

        # Verify windowMenuHelper.js, flatpak-configure-languages.service, and recipes/common.yml cover all 18 languages
        wm_src = self._repo_path(
            "files/system/usr/share/gnome-shell/extensions/sadeem-desktop-helper@sadeem.os/windowMenuHelper.js"
        ).read_text(encoding="utf-8")
        for lang in expected_18:
            self.assertIn(f"    {lang}:", wm_src, f"windowMenuHelper.js missing {lang}")

        flatpak_lang_svc = self._repo_path(
            "files/systemd/system/flatpak-configure-languages.service"
        ).read_text(encoding="utf-8")
        self.assertIn("ar;en;fr;es;de;tr;ru;pt;it;zh;hi;ur;ms;id;fa;ps;uz;tk", flatpak_lang_svc)
        self.assertNotIn("zh_CN", flatpak_lang_svc)

        common_yml = self._repo_path("recipes/common.yml").read_text(encoding="utf-8")
        for pkg in (
            "langpacks-de", "langpacks-pt_BR", "langpacks-fa",
            "glibc-langpack-ps", "glibc-langpack-uz", "glibc-langpack-tk", "glibc-langpack-fa",
        ):
            self.assertIn(f"- {pkg}", common_yml)

    def test_lock_clock_uses_number_is_finite_for_coordinates(self):
        clock_js = self._repo_path(
            "files/system/usr/share/gnome-shell/extensions/adwaita-lock-clock@saifeldin.osama/extension.js"
        ).read_text(encoding="utf-8")
        self.assertIn("Number.isFinite(lat)", clock_js)
        self.assertIn("Number.isFinite(lon)", clock_js)
        self.assertNotIn("if (geo && geo.success !== false && geo.latitude && geo.longitude)", clock_js)

    def test_branding_script_tmpdir_and_deduplicated_uc_targets(self):
        import subprocess

        script_path = self._repo_path(".github/scripts/customize_iso_branding.sh")
        src = script_path.read_text(encoding="utf-8")
        self.assertIn('mktemp -d -p "${TMPDIR:-$BASE_DIR}"', src)
        self.assertIn("_add_uc_target", src)
        self.assertIn("UC_SEEN", src)
        res = subprocess.run(["bash", "-n", str(script_path)], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr)

    def test_welcome_escape_and_locale_fallback(self):
        import importlib.machinery
        import importlib.util
        import os
        from unittest import mock

        welcome_path = self._repo_path("files/system/usr/bin/sadeem-welcome")
        loader = importlib.machinery.SourceFileLoader("sadeem_welcome_p2", str(welcome_path))
        spec = importlib.util.spec_from_loader(loader.name, loader)
        welcome = importlib.util.module_from_spec(spec)
        loader.exec_module(welcome)

        clean_env = {k: v for k, v in os.environ.items() if k not in ("LC_ALL", "LC_MESSAGES", "LANGUAGE", "LANG")}
        with mock.patch.dict(os.environ, clean_env, clear=True):
            with mock.patch.object(welcome.locale, "getlocale", return_value=("ar_EG", "UTF-8")):
                self.assertEqual(welcome.get_language(), "ar")

        if welcome.Gtk.init_check() is False:
            self.skipTest("GTK display unavailable")
        win = welcome.WelcomeWindow()
        try:
            with mock.patch.object(win, "close") as mock_close:
                self.assertTrue(win._on_key_pressed(None, welcome.Gdk.KEY_Escape, 0, 0))
                mock_close.assert_called_once()
                self.assertFalse(win._on_key_pressed(None, welcome.Gdk.KEY_Return, 0, 0))
        finally:
            win.destroy()

    def test_build_workflow_checks_current_paths(self):
        yml_text = self._repo_path(".github/workflows/build.yml").read_text(encoding="utf-8")
        self.assertNotIn("files/scripts/*.sh", yml_text)
        self.assertIn(".github/scripts/*.sh", yml_text)
        self.assertIn(".github/scripts", yml_text)
        self.assertIn("desktop-file-validate", yml_text)
        self.assertIn("json.load", yml_text)
        self.assertIn("GSK_RENDERER=cairo", yml_text)

    def test_adwaita_lock_clock_styles_schema_and_prefs_i18n(self):
        import json
        import tempfile
        import xml.etree.ElementTree as ET

        ext_dir = self._repo_path("files/system/usr/share/gnome-shell/extensions/adwaita-lock-clock@saifeldin.osama")
        ext_schema = ext_dir / "schemas" / "org.gnome.shell.extensions.adwaita-lock-clock.gschema.xml"
        sys_schema = self._repo_path("files/system/usr/share/glib-2.0/schemas/org.gnome.shell.extensions.adwaita-lock-clock.gschema.xml")

        ext_xml = ext_schema.read_text(encoding="utf-8")
        sys_xml = sys_schema.read_text(encoding="utf-8")
        self.assertEqual(ext_xml, sys_xml, "Extension and system copies of adwaita-lock-clock schema must match")

        res = subprocess.run(
            ["glib-compile-schemas", "--strict", "--dry-run", str(ext_schema.parent)],
            capture_output=True,
            text=True,
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        root = ET.fromstring(ext_xml)
        schema_el = root.find("./schema[@id='org.gnome.shell.extensions.adwaita-lock-clock']")
        self.assertIsNotNone(schema_el)

        expected_keys = {
            "clock-style": (
                "hybrid",
                ["hybrid", "analog-minimal", "analog-cardinal", "analog-full", "gnome", "digital-stacked", "digital-thin", "digital-pill"],
            ),
            "weather-style": ("detailed", ["detailed", "compact", "pill"]),
            "date-style": ("classic", ["classic", "minimal", "badge"]),
            "horizontal-position": ("center", ["center", "left", "right"]),
        }
        for key_name, (default_val, choices) in expected_keys.items():
            key_el = schema_el.find(f"./key[@name='{key_name}']")
            self.assertIsNotNone(key_el, f"Missing schema key: {key_name}")
            self.assertEqual(key_el.attrib.get("type"), "s")
            self.assertEqual(key_el.findtext("default").strip().strip("'"), default_val)
            actual_choices = [c.attrib["value"] for c in key_el.findall("./choices/choice")]
            self.assertEqual(actual_choices, choices, f"Choices mismatch for {key_name}")

        # Verify prefs.js + prefsI18n.js 18-language parity and Adw.ComboRow usage
        prefs_src = (ext_dir / "prefs.js").read_text(encoding="utf-8")
        self.assertIn("Adw.ComboRow", prefs_src)
        for key_name in expected_keys:
            self.assertIn(f"'{key_name}'", prefs_src)

        prefs_i18n_uri = (ext_dir / "prefsI18n.js").resolve().as_uri()
        snippet = (
            f'import * as P from "{prefs_i18n_uri}";\n'
            'print(JSON.stringify({style: P.STYLE_CHOICES_I18N, ui: P.PREFS_STRINGS, supported: P.SUPPORTED_PREFS_LANGUAGES}));\n'
        )
        with tempfile.NamedTemporaryFile("w", suffix=".mjs", encoding="utf-8") as tmp:
            tmp.write(snippet)
            tmp.flush()
            gjs_res = subprocess.run(["gjs", "-m", tmp.name], capture_output=True, text=True, check=True)
        payload = json.loads(gjs_res.stdout)
        expected_18 = {"ar", "en", "fr", "es", "de", "tr", "ru", "pt", "it", "zh", "hi", "ur", "ms", "id", "fa", "ps", "uz", "tk"}
        self.assertEqual(set(payload["supported"]), expected_18)
        i18n_data = payload["style"]
        self.assertEqual(set(i18n_data.keys()), expected_18)
        en_top = set(i18n_data["en"].keys())
        for lang in expected_18:
            self.assertEqual(set(i18n_data[lang].keys()), en_top, f"STYLE_CHOICES_I18N mismatch in {lang}")
            for opt_field, expected_ids in (
                ("clockStyleOptions", expected_keys["clock-style"][1]),
                ("weatherStyleOptions", expected_keys["weather-style"][1]),
                ("dateStyleOptions", expected_keys["date-style"][1]),
                ("horizontalPositionOptions", expected_keys["horizontal-position"][1]),
            ):
                self.assertEqual(list(i18n_data[lang][opt_field].keys()), expected_ids, f"{opt_field} mismatch in {lang}")
        ui_data = payload["ui"]
        self.assertEqual(set(ui_data.keys()), expected_18)
        en_ui = set(ui_data["en"].keys())
        for lang in expected_18:
            self.assertEqual(set(ui_data[lang].keys()), en_ui, f"PREFS_STRINGS mismatch in {lang}")

        # Verify all styles are implemented in extension.js
        ext_js = (ext_dir / "extension.js").read_text(encoding="utf-8")
        for style_id in expected_keys["clock-style"][1]:
            if style_id != "hybrid":
                self.assertIn(f"'{style_id}'", ext_js)
        for key_name in ("weather-style", "date-style", "horizontal-position"):
            self.assertIn(f"'{key_name}'", ext_js)

    def test_desktop_helper_lockscreen_screenshot_safety(self):
        import json

        helper_dir = self._repo_path("files/system/usr/share/gnome-shell/extensions/sadeem-desktop-helper@sadeem.os")
        meta = json.loads((helper_dir / "metadata.json").read_text(encoding="utf-8"))
        self.assertIn("user", meta.get("session-modes", []))
        self.assertIn("unlock-dialog", meta.get("session-modes", []))

        ext_js = (helper_dir / "extension.js").read_text(encoding="utf-8")
        helper_js = (helper_dir / "captureHelper.js").read_text(encoding="utf-8")
        ui_js = (helper_dir / "captureUI.js").read_text(encoding="utf-8")

        self.assertIn("Main.sessionMode?.isLocked", ext_js)
        self.assertIn("Shell.ActionMode.UNLOCK_SCREEN", ext_js)
        self.assertIn("Main.sessionMode?.isLocked", helper_js)
        self.assertIn("Main.sessionMode?.isLocked", ui_js)
        self.assertIn("Shell.ActionMode.UNLOCK_SCREEN", ui_js)

        # Ensure window listing/capture and external app launches stay guarded when locked,
        # while both photo capture and video recording remain available via Sadeem CaptureUI.
        for fn_marker in (
            "_launchBackgroundCommand(argv) {",
            "_showFileInFolder(filePath) {",
            "_openParentFolderFallback(file) {",
            "captureWindowNow(windowId) {",
        ):
            self.assertIn(fn_marker, ui_js)
            body_head = ui_js.split(fn_marker, 1)[1][:120]
            self.assertIn("_isSessionLocked()", body_head, f"Missing lock guard in {fn_marker}")

        # Verify lockscreen photo + video recording are NOT blocked
        start_video_head = ui_js.split("_startVideoRecording() {", 1)[1][:120]
        self.assertNotIn("_isSessionLocked()", start_video_head)
        capture_screen_head = helper_js.split("CaptureScreenAsync(", 1)[1][:160]
        self.assertNotIn("_isSessionLocked()", capture_screen_head)
        capture_area_head = helper_js.split("CaptureAreaAsync(", 1)[1][:160]
        self.assertNotIn("_isSessionLocked()", capture_area_head)

        notif_fn = ui_js.split("_notifyCaptureComplete(", 1)[1].split("_startVideoRecording(", 1)[0]
        self.assertIn("if (!this._isSessionLocked())", notif_fn)
        self.assertGreaterEqual(notif_fn.count("if (this._isSessionLocked()) return;"), 3)

        self.assertIn("if (this._isSessionLocked())", helper_js.split("ListWindows()", 1)[1][:120])
        self.assertIn("if (this._isSessionLocked())", helper_js.split("CaptureWindowAsync(", 1)[1][:160])
        self.assertIn("if (this._isSessionLocked())", helper_js.split("CaptureWindowNow(", 1)[1][:120])

    def test_live_iso_pipeline_calm_grub_theme_and_welcome_live_mode(self):
        import subprocess
        import yaml
        from unittest import mock

        # 1. Sadeem GRUB2 theme assets & installed/live configs
        theme_dir = self._repo_path("files/system/usr/share/grub/themes/sadeem")
        for asset in (
            "background.png",
            "logo.png",
            "theme.txt",
            "theme-live.txt",
            "menu_c.png",
            "menu_nw.png",
            "select_c.png",
            "select_w.png",
            "rail_quiet.png",
            "quiet_select_w.png",
            "progress_bar_c.png",
            "progress_highlight_c.png",
        ):
            self.assertTrue((theme_dir / asset).is_file(), f"Missing GRUB theme asset: {asset}")

        installed_theme = (theme_dir / "theme.txt").read_text(encoding="utf-8")
        self.assertIn("SNAPSHOTS", installed_theme)
        self.assertIn("rail_quiet.png", installed_theme)
        self.assertNotIn("menu_pixmap_style", installed_theme)
        self.assertNotIn("terminal-box:", installed_theme)
        self.assertIn('fg_color = "#9b2944"', installed_theme)
        self.assertNotIn('bar_style = "progress_bar_*.png"', installed_theme)
        live_theme = (theme_dir / "theme-live.txt").read_text(encoding="utf-8")
        self.assertIn("LIVE ENVIRONMENT", live_theme)
        self.assertNotIn("terminal-box:", live_theme)

        # 2. Installed GRUB theme helper & systemd unit
        grub_setup = self._repo_path("files/system/usr/libexec/sadeem-grub-theme-setup")
        grub_unit = self._repo_path("files/system/usr/lib/systemd/system/sadeem-grub-theme.service")
        self.assertTrue(grub_setup.is_file())
        self.assertTrue(grub_unit.is_file())
        setup_src = grub_setup.read_text(encoding="utf-8")
        self.assertIn("set timeout=2", setup_src)
        self.assertIn("set menu_auto_hide=0", setup_src)
        self.assertIn("SADEEM-MANAGED-GRUB-THEME", setup_src)
        self.assertIn("/run/initramfs/live", setup_src)
        self.assertEqual(subprocess.run(["bash", "-n", str(grub_setup)], capture_output=True).returncode, 0)

        # 3. Live ISO pipeline & iso.yaml contract
        iso_yaml = yaml.safe_load(self._repo_path("live-iso/src/iso.yaml").read_text(encoding="utf-8"))
        self.assertEqual(iso_yaml["label"], "Sadeem-45-Live")
        entries = iso_yaml["grub2"]["entries"]
        self.assertEqual(len(entries), 3)
        self.assertIn("Try & Install Sadeem 45", entries[0]["name"])
        self.assertIn("sadeem.autoinstall=1", entries[1]["linux"])
        self.assertIn("nomodeset", entries[2]["linux"])

        for sh_rel in (
            "live-iso/src/build.sh",
            "live-iso/src/build_live_iso.sh",
            "live-iso/src/sadeem-live-autostart.sh",
        ):
            p = self._repo_path(sh_rel)
            res = subprocess.run(["bash", "-n", str(p)], capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, res.stderr)

        live_build_src = self._repo_path("live-iso/src/build.sh").read_text(encoding="utf-8")
        self.assertIn("ostree-image-signed:docker://", live_build_src)
        self.assertIn("dracut-live", live_build_src)
        self.assertIn("livesys_session=gnome", live_build_src)
        self.assertIn("anaconda-live", live_build_src)

        # 4. Workflow YAML valid & builds live ISO by default
        wf = yaml.safe_load(self._repo_path(".github/workflows/build-iso.yml").read_text(encoding="utf-8"))
        self.assertIn("iso", wf["jobs"])

        # 5. sadeem-welcome Live USB mode detection
        import importlib.machinery
        import importlib.util
        w_path = str(self._repo_path("files/system/usr/bin/sadeem-welcome"))
        loader = importlib.machinery.SourceFileLoader("sadeem_welcome_live_test", w_path)
        spec = importlib.util.spec_from_loader(loader.name, loader)
        welcome = importlib.util.module_from_spec(spec)
        loader.exec_module(welcome)
        with mock.patch.dict(os.environ, {"SADEEM_LIVE_TEST": "1"}, clear=False):
            self.assertTrue(welcome.is_live_session())

        # 6. GRUB theme setup remounts read-only /boot rw->ro & OS image ships grub2-tools-extra + fuse-libs
        grub_setup = self._repo_path("files/system/usr/libexec/sadeem-grub-theme-setup").read_text(encoding="utf-8")
        grub_svc = self._repo_path("files/system/usr/lib/systemd/system/sadeem-grub-theme.service").read_text(encoding="utf-8")
        recipe_txt = (
            self._repo_path("recipes/recipe.yml").read_text(encoding="utf-8")
            + "\n"
            + self._repo_path("recipes/common.yml").read_text(encoding="utf-8")
        )
        self.assertIn("mount -o remount,rw /boot", grub_setup)
        self.assertIn("mount -o remount,ro /boot", grub_setup)
        self.assertIn("trap cleanup_boot_mount EXIT", grub_setup)
        self.assertIn("ostree-remount.service", grub_svc)
        for pkg in ("grub2-tools-extra", "fuse-libs", "fuse"):
            self.assertIn(f"- {pkg}", recipe_txt)
        self.assertIn("systemctl mask fedora-atomic-desktop-appstream-cache-refresh.service", recipe_txt)

        # 7. 3-image NVIDIA prebuilt matrix (base + modern NVIDIA + legacy 580xx) with 1 single Live ISO
        nv_mod = yaml.safe_load(self._repo_path("recipes/recipe-nvidia.yml").read_text(encoding="utf-8"))
        nv_580 = yaml.safe_load(self._repo_path("recipes/recipe-nvidia-580xx.yml").read_text(encoding="utf-8"))
        self.assertEqual(nv_mod["name"], "sadeem-nvidia")
        self.assertEqual(nv_580["name"], "sadeem-nvidia-580xx")
        nv_mod_txt = self._repo_path("recipes/recipe-nvidia.yml").read_text(encoding="utf-8")
        nv_580_txt = self._repo_path("recipes/recipe-nvidia-580xx.yml").read_text(encoding="utf-8")
        self.assertIn("from-file: common.yml", nv_mod_txt)
        self.assertIn("akmod-nvidia", nv_mod_txt)
        self.assertIn("--kmod nvidia", nv_mod_txt)
        self.assertIn("from-file: common.yml", nv_580_txt)
        self.assertIn("akmod-nvidia-580xx", nv_580_txt)
        self.assertIn("--kmod nvidia-580xx", nv_580_txt)
        build_wf = yaml.safe_load(self._repo_path(".github/workflows/build.yml").read_text(encoding="utf-8"))
        matrix_recipes = build_wf["jobs"]["bluebuild"]["strategy"]["matrix"]["recipe"]
        self.assertEqual(matrix_recipes, ["recipe.yml", "recipe-nvidia.yml", "recipe-nvidia-580xx.yml"])

    def test_automatic_os_and_flatpak_updates_configured(self):
        import configparser
        import yaml

        # 1. /etc/rpm-ostreed.conf enables staged automatic OS updates
        ostreed_conf_path = self._repo_path("files/system/etc/rpm-ostreed.conf")
        self.assertTrue(ostreed_conf_path.is_file(), "Missing files/system/etc/rpm-ostreed.conf")
        cp = configparser.ConfigParser()
        cp.read(str(ostreed_conf_path), encoding="utf-8")
        self.assertEqual(cp.get("Daemon", "AutomaticUpdatePolicy"), "stage")

        # 2. Flatpak automatic update systemd service & timer exist and are well-formed
        fp_svc_path = self._repo_path("files/systemd/system/sadeem-flatpak-update.service")
        fp_tmr_path = self._repo_path("files/systemd/system/sadeem-flatpak-update.timer")
        self.assertTrue(fp_svc_path.is_file(), "Missing sadeem-flatpak-update.service")
        self.assertTrue(fp_tmr_path.is_file(), "Missing sadeem-flatpak-update.timer")
        fp_svc_txt = fp_svc_path.read_text(encoding="utf-8")
        fp_tmr_txt = fp_tmr_path.read_text(encoding="utf-8")
        self.assertIn("flatpak update --system -y --noninteractive", fp_svc_txt)
        self.assertIn("Type=oneshot", fp_svc_txt)
        self.assertIn("WantedBy=timers.target", fp_tmr_txt)
        self.assertNotIn("network-online.target", fp_tmr_txt)

        # 3. Both timers are enabled in recipes/common.yml
        common = yaml.safe_load(self._repo_path("recipes/common.yml").read_text(encoding="utf-8"))
        systemd_mods = [m for m in common["modules"] if m.get("type") == "systemd"]
        self.assertTrue(systemd_mods)
        sys_enabled = []
        for mod in systemd_mods:
            sys_enabled.extend(mod.get("system", {}).get("enabled", []))
        self.assertIn("rpm-ostreed-automatic.timer", sys_enabled)
        self.assertIn("sadeem-flatpak-update.timer", sys_enabled)

        # 4. Both timers are disabled on Live USB builds, and existing Fedora EFI dir is backed up instead of rm -rf
        live_build_src = self._repo_path("live-iso/src/build.sh").read_text(encoding="utf-8")
        self.assertIn("rpm-ostreed-automatic.timer", live_build_src)
        self.assertIn("sadeem-flatpak-update.timer", live_build_src)
        self.assertNotIn("rm -rf /mnt/sysroot/boot/efi/EFI/fedora", live_build_src)
        self.assertIn("fedora.sadeem-backup-", live_build_src)

    def test_bottles_theme_overrides_restrict_host_filesystem(self):
        svc = self._repo_path("files/systemd/system/sadeem-theme-overrides.service").read_text(encoding="utf-8")
        self.assertNotIn("--filesystem=host", svc)
        for flag in (
            "--nofilesystem=host",
            "--filesystem=xdg-download",
            "--filesystem=xdg-desktop",
            "--filesystem=xdg-documents",
            "--filesystem=~/Games:create",
            "--filesystem=xdg-data/applications",
        ):
            self.assertIn(flag, svc)


if __name__ == "__main__":
    unittest.main()
