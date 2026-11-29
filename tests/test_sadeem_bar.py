#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Automated Test Suite for Sadeem Bar (sadeem-bar@sadeem.os) — Phase 1:
1. metadata.json validity & GNOME 48-51 shell-version compatibility.
2. GSettings schema org.sadeem.bar strict compilation, copy parity, defaults & ranges.
3. GJS ESM syntax check for all JS modules + live GJS execution of barUtils.js
   + lifecycle/cleanup contract checks (enable/disable, addChrome/removeChrome, restore).
4. Sadeem System ("sadeem-system") Settings page integration, CLI --page=bar,
   live Gio.Settings binding & reset button, and 10-language i18n parity.
5. Non-destructive Phase 1 check: dash-to-panel preserved and recipe compiles schemas.
"""

import importlib.machinery
import importlib.util
import json
import os
import shutil
import subprocess
import tempfile
import time
import unittest
import xml.etree.ElementTree as ET

import gi

gi.require_version("Gio", "2.0")
gi.require_version("GLib", "2.0")
gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, Gio, GLib, Gtk  # noqa: E402

Adw.init()

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
EXT_DIR = os.path.join(
    REPO_ROOT,
    "files/system/usr/share/gnome-shell/extensions/sadeem-bar@sadeem.os",
)
SYS_SCHEMA = os.path.join(
    REPO_ROOT,
    "files/system/usr/share/glib-2.0/schemas/org.sadeem.bar.gschema.xml",
)
EXT_SCHEMA = os.path.join(EXT_DIR, "schemas/org.sadeem.bar.gschema.xml")
SADEEM_SYSTEM_PATH = os.path.join(REPO_ROOT, "files/system/usr/bin/sadeem-system")


def _load_sadeem_system():
    loader = importlib.machinery.SourceFileLoader("sadeem_system_bar_test_mod", SADEEM_SYSTEM_PATH)
    spec = importlib.util.spec_from_loader("sadeem_system_bar_test_mod", loader)
    mod = importlib.util.module_from_spec(spec)
    loader.exec_module(mod)
    return mod


def _gjs_env():
    env = os.environ.copy()
    typelib_paths = "/usr/lib64/mutter-51:/usr/lib64/gnome-shell"
    env["GI_TYPELIB_PATH"] = typelib_paths + (
        ":" + env["GI_TYPELIB_PATH"] if env.get("GI_TYPELIB_PATH") else ""
    )
    env["LD_LIBRARY_PATH"] = typelib_paths + (
        ":" + env["LD_LIBRARY_PATH"] if env.get("LD_LIBRARY_PATH") else ""
    )
    return env


class TestSadeemBar(unittest.TestCase):
    def test_metadata_and_extension_files(self):
        meta_path = os.path.join(EXT_DIR, "metadata.json")
        self.assertTrue(os.path.isfile(meta_path))
        with open(meta_path, "r", encoding="utf-8") as f:
            meta = json.load(f)

        self.assertEqual(meta.get("uuid"), "sadeem-bar@sadeem.os")
        self.assertEqual(meta.get("settings-schema"), "org.sadeem.bar")
        for ver in ("48", "49", "50", "51"):
            self.assertIn(ver, meta.get("shell-version", []))

        for fname in (
            "extension.js",
            "panelManager.js",
            "barContainer.js",
            "appIcons.js",
            "windowPreviews.js",
            "intellihide.js",
            "barUtils.js",
            "stylesheet.css",
            "schemas/org.sadeem.bar.gschema.xml",
        ):
            self.assertTrue(os.path.isfile(os.path.join(EXT_DIR, fname)), f"Missing {fname}")

    def test_gschema_compilation_defaults_and_choices(self):
        self.assertTrue(os.path.isfile(SYS_SCHEMA))
        self.assertTrue(os.path.isfile(EXT_SCHEMA))
        with open(SYS_SCHEMA, "r", encoding="utf-8") as f1, open(EXT_SCHEMA, "r", encoding="utf-8") as f2:
            sys_xml = f1.read()
            ext_xml = f2.read()
        self.assertEqual(sys_xml, ext_xml, "System and extension schema copies must match verbatim")

        root = ET.fromstring(sys_xml)
        schema_el = root.find("./schema[@id='org.sadeem.bar']")
        self.assertIsNotNone(schema_el)

        res = subprocess.run(
            ["glib-compile-schemas", "--strict", "--dry-run", os.path.dirname(EXT_SCHEMA)],
            capture_output=True,
            text=True,
            timeout=10,
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        with tempfile.TemporaryDirectory(prefix="sadeem_bar_schema_") as tmp:
            tmp_xml = os.path.join(tmp, "org.sadeem.bar.gschema.xml")
            shutil.copyfile(SYS_SCHEMA, tmp_xml)
            comp = subprocess.run(["glib-compile-schemas", "--strict", tmp], capture_output=True, text=True)
            self.assertEqual(comp.returncode, 0, comp.stderr)

            src = Gio.SettingsSchemaSource.new_from_directory(tmp, Gio.SettingsSchemaSource.get_default(), False)
            schema = src.lookup("org.sadeem.bar", True)
            self.assertIsNotNone(schema)
            backend = Gio.memory_settings_backend_new()
            gs = Gio.Settings.new_full(schema, backend, None)

            self.assertEqual(gs.get_string("layout-mode"), "islands")
            self.assertEqual(gs.get_string("position"), "bottom")
            self.assertTrue(gs.get_boolean("floating"))
            self.assertEqual(gs.get_int("floating-margin"), 8)
            self.assertEqual(gs.get_string("corner-radius-preset"), "pill")
            self.assertEqual(gs.get_int("corner-radius-custom"), 14)
            self.assertEqual(gs.get_int("icon-size"), 36)
            self.assertAlmostEqual(gs.get_double("opacity"), 0.88, places=2)
            self.assertEqual(gs.get_string("indicator-style"), "dashes")
            self.assertTrue(gs.get_boolean("show-apps-button"))
            self.assertTrue(gs.get_boolean("show-trash"))
            self.assertFalse(gs.get_boolean("show-desktop"))
            # Phase 2/3 reserved keys
            self.assertEqual(gs.get_string("visibility-mode"), "always")
            self.assertEqual(gs.get_string("click-action"), "cycle-or-minimize")
            self.assertEqual(gs.get_string("middle-click-action"), "new-window")
            self.assertEqual(gs.get_string("scroll-action"), "cycle-windows")
            self.assertTrue(gs.get_boolean("dynamic-opacity"))
            self.assertTrue(gs.get_boolean("window-previews"))
            self.assertFalse(gs.get_boolean("isolate-workspaces"))
            self.assertEqual(gs.get_string("multi-monitor-mode"), "primary")
            self.assertFalse(gs.get_boolean("isolate-monitors"))

    def test_js_esm_syntax_lifecycle_and_live_bar_utils(self):
        has_gjs = shutil.which("gjs") is not None
        js_files = (
            "extension.js",
            "panelManager.js",
            "barContainer.js",
            "appIcons.js",
            "windowPreviews.js",
            "intellihide.js",
            "barUtils.js",
        )

        for fname in js_files:
            fpath = os.path.join(EXT_DIR, fname)
            with open(fpath, "r", encoding="utf-8") as f:
                code = f.read()
            self.assertNotIn("vertical: true", code, f"Deprecated St.BoxLayout vertical property in {fname}")
            if has_gjs:
                r = subprocess.run(["gjs", "-m", fpath], capture_output=True, text=True, env=_gjs_env(), timeout=10)
                self.assertNotIn("SyntaxError", r.stderr, f"GJS SyntaxError in {fname}: {r.stderr}")

        with open(os.path.join(EXT_DIR, "extension.js"), "r", encoding="utf-8") as f:
            ext_src = f.read()
        self.assertIn("enable()", ext_src)
        self.assertIn("disable()", ext_src)
        self.assertIn("restore()", ext_src)
        self.assertIn("updateVisualStyle()", ext_src)
        self.assertIn("updateIconSizes()", ext_src)
        self.assertIn("updateIndicators()", ext_src)
        self.assertIn("Main.overview.dash.hide()", ext_src)
        self.assertIn("Main.overview.dash.show()", ext_src)
        self.assertIn("syncIconGeometries", ext_src)
        self.assertIn("updateSystemVisualSpecs", ext_src)
        self.assertIn("IntellihideController", ext_src)
        self.assertIn("visibility-mode", ext_src)
        self.assertIn("dynamic-opacity", ext_src)
        self.assertIn("isolate-workspaces", ext_src)
        self.assertIn("WindowPreviewPopup", ext_src)
        self.assertIn("_reconcileSecondaryBars", ext_src)
        self.assertIn("_destroySecondaryBars", ext_src)
        self.assertIn("multi-monitor-mode", ext_src)
        self.assertIn("isolate-monitors", ext_src)
        self.assertIn("window-previews", ext_src)
        self.assertIn("monitors-changed", ext_src)
        self.assertIn("refreshMonitorIsolation", ext_src)
        mm_block = ext_src.split("connectKey('multi-monitor-mode'", 1)[1].split("connectKey('isolate-monitors'", 1)[0]
        self.assertIn("refreshMonitorIsolation", mm_block)
        self.assertIn("hideTooltip", ext_src)
        self.assertIn("setStartButtonVisible", ext_src)
        self.assertIn("updateOpacityOnly", ext_src)
        show_apps_block = ext_src.split("connectKey('show-apps-button'", 1)[1].split("connectKey('show-trash'", 1)[0]
        self.assertIn("updateLayout()", show_apps_block)

        with open(os.path.join(EXT_DIR, "panelManager.js"), "r", encoding="utf-8") as f:
            pm_src = f.read()
        self.assertIn("dateMenu", pm_src)
        self.assertIn("quickSettings", pm_src)
        self.assertIn("sadeem-menu", pm_src)
        self.assertIn("_leftBox", pm_src)
        self.assertIn("_centerBox", pm_src)
        self.assertIn("classifyPanelKey", pm_src)
        self.assertIn("_collectSnapshotItems", pm_src)
        self.assertIn("_pruneDestroyed", pm_src)
        self.assertIn("a.origIndex - b.origIndex", pm_src)
        self.assertIn("_arrowSide", pm_src)
        self.assertIn("_userArrowSide", pm_src)
        self.assertIn("setStartButtonVisible", pm_src)
        self.assertIn("overrideAnchor", pm_src)
        self.assertIn("savedYAlign", pm_src)
        self.assertIn("savedIndYAlign", pm_src)
        self.assertIn("updateSystemVisualSpecs", pm_src)
        self.assertIn("sadeem-bar-sys-pill", pm_src)
        self.assertIn("sadeem-bar-sys-pill-hover", pm_src)
        self.assertIn("sadeem-bar-sys-pill-active", pm_src)
        self.assertIn("sadeem-bar-start-pill", pm_src)
        self.assertIn("sadeem-bar-start-pill-hover", pm_src)
        self.assertIn("sadeem-bar-start-pill-active", pm_src)
        self.assertIn("_syncPillVisibility", pm_src)
        self.assertIn("indVisSigId", pm_src)
        self.assertIn("_suppressInnerTrackHover", pm_src)
        self.assertIn("savedTrackHoverActors", pm_src)
        self.assertIn("wasHiddenByBar", pm_src)
        self.assertIn("primaryMonitor?.inFullscreen", pm_src)
        self.assertIn("spacing: 6px;", pm_src)
        self.assertIn("_appliedSpecsSig", pm_src)
        self.assertIn("hasOpenMenus", pm_src)
        self.assertIn("Clutter.ActorAlign.CENTER", pm_src)
        self.assertNotIn("updateArrowSide", pm_src)
        self.assertNotIn("setArrowSide", pm_src)
        self.assertNotIn("removeChrome(panelBox)", pm_src)
        self.assertNotIn("addChrome(panelBox", pm_src)
        self.assertIn("affectsStruts", pm_src)
        self.assertIn("GLib.idle_add", pm_src)
        self.assertIn("900 +", pm_src)
        self.assertIn("10000", pm_src)
        self.assertIn("trayExtContainer", pm_src)
        self.assertIn("dateContainer", pm_src)
        self.assertIn("quickSettingsContainer", pm_src)
        self.assertIn("restore()", pm_src)
        self.assertIn("insert_child_at_index", pm_src)

        with open(os.path.join(EXT_DIR, "appIcons.js"), "r", encoding="utf-8") as f:
            ai_src = f.read()
        self.assertIn("import Mtk from 'gi://Mtk'", ai_src)
        self.assertIn("Mtk.Rectangle", ai_src)
        self.assertIn("set_icon_geometry", ai_src)
        self.assertIn("syncIconGeometries", ai_src)
        self.assertIn("_winGeomCache", ai_src)
        self.assertIn("_lastIndSig", ai_src)
        self.assertIn("_indUpdateIdleId", ai_src)
        self.assertIn("normAction === 'new-window'", ai_src)
        self.assertIn("if (this._isolateWorkspaces)", ai_src)
        self.assertIn("moveFavoriteToPos", ai_src)
        self.assertIn("targetPos === srcIdx", ai_src)
        self.assertIn("Main.panel?.menuManager", ai_src)
        self.assertIn("notify::allocation", ai_src)
        self.assertIn("hideTooltip()", ai_src)
        self.assertIn("250", ai_src)
        self.assertIn("window-removed", ai_src)
        self.assertIn("get_user_time", ai_src)
        self.assertIn("Meta.WindowType.NORMAL", ai_src)
        self.assertIn("sadeem-bar-tooltip", ai_src)
        self.assertIn("sadeem-bar-ind-top-pad", ai_src)
        self.assertIn("updateButtonRadii", ai_src)
        self.assertIn("resolveClickAction", ai_src)
        self.assertIn("resolveMiddleClickAction", ai_src)
        self.assertIn("active-workspace-changed", ai_src)
        self.assertIn("isolate-workspaces", ai_src)
        self.assertIn("scroll-event", ai_src)
        self.assertIn("list_actions", ai_src)
        self.assertIn("updateAppsButtonVisibility", ai_src)
        self.assertIn("!this._hasSadeemMenu", ai_src)
        self.assertIn("Main.activateWindow", ai_src)
        self.assertIn("updateIndicators()", ai_src)
        self.assertIn("updateIconSizes()", ai_src)
        self.assertIn("_windowPreviews", ai_src)
        self.assertIn("_monitorIndex", ai_src)
        self.assertIn("_isolateMonitors", ai_src)
        self.assertIn("window-entered-monitor", ai_src)
        self.assertIn("window-left-monitor", ai_src)
        self.assertIn("scheduleShow", ai_src)
        self.assertIn("scheduleHide", ai_src)
        self.assertIn("toggleImmediate", ai_src)
        self.assertIn("hideImmediate", ai_src)
        self.assertIn("_isMonitorIsolationActive", ai_src)
        self.assertIn("wins.length > 0 || isStarting", ai_src)
        self.assertIn("this._settings.get_string('multi-monitor-mode') === 'all'", ai_src)
        self.assertIn("shouldClearWin", ai_src)
        rebuild_block = ai_src.split("_rebuildIcons(appsList", 1)[1].split("updateIndicators()", 1)[0]
        self.assertIn("this._windowPreviews?.hideImmediate?.()", rebuild_block)
        self.assertIn("open-state-changed", ai_src)

        with open(os.path.join(EXT_DIR, "windowPreviews.js"), "r", encoding="utf-8") as f:
            wp_src = f.read()
        self.assertIn("WindowPreviewPopup", wp_src)
        self.assertIn("Clutter.Clone", wp_src)
        self.assertIn("destroy_all_children", wp_src)
        self.assertIn("Pango.EllipsizeMode.END", wp_src)
        self.assertIn("Main.activateWindow", wp_src)
        self.assertIn("computePreviewCloneSize", wp_src)
        self.assertIn("sadeem-bar-preview-popup", wp_src)
        self.assertIn("sadeem-bar-preview-card-focused", wp_src)
        self.assertIn("const card = new St.BoxLayout(", wp_src)
        self.assertIn("closeBtn.contains?.(src)", wp_src)
        self.assertIn("this._currentWindows.filter((w) => w && w !== win)", wp_src)
        self.assertIn("x: targetX,", wp_src)
        self.assertIn("y: targetY,", wp_src)
        self.assertIn("this._cardsBox.ease({", wp_src)
        self.assertIn("_animateHide()", wp_src)
        anim_hide_fn = wp_src.split("_animateHide()", 1)[1].split("scheduleShow(", 1)[0]
        anim_pre, anim_oncomplete = anim_hide_fn.split("onComplete:", 1)
        self.assertNotIn("this._currentWindows = []", anim_pre)
        self.assertIn("this._currentWindows = []", anim_oncomplete)
        self.assertIn("this._activeBtn = null", anim_oncomplete)
        self.assertIn("const delayMs = this._isOpen ? 45 : 260;", wp_src)
        self.assertIn("240", wp_src)
        self.assertIn("get isOpen()", wp_src)
        open_menu_fn = ai_src.split("_openContextMenu(", 1)[1].split("menu.toggle();", 1)[0]
        self.assertIn("this._clearMenus()", open_menu_fn)

        with open(os.path.join(EXT_DIR, "barContainer.js"), "r", encoding="utf-8") as f:
            bc_src = f.read()
        self.assertIn("new St.Bin(", bc_src)
        self.assertIn("this._chrome.set_child(this._rootRow)", bc_src)
        self.assertIn("this._chrome.x_align = Clutter.ActorAlign.FILL;", bc_src)
        self.assertNotIn("this._chrome.x_align = Clutter.ActorAlign.CENTER", bc_src)
        self.assertIn("this._rootRow.x_align = Clutter.ActorAlign.CENTER;", bc_src)
        self.assertNotIn("notify::allocation", bc_src)
        self.assertNotIn("_rootRow?.get_position", bc_src)
        self.assertIn("get_preferred_width(-1)", bc_src)
        self.assertIn("Math.round((c.monWidth - width) / 2)", bc_src)
        self.assertIn("padding: 0 8px;", bc_src)
        self.assertIn("updateOpacityOnly()", bc_src)
        self.assertIn("_lastRegionState", bc_src)
        self.assertIn("_cachedRestingRect", bc_src)
        self.assertIn("queue_relayout()", bc_src)
        self.assertIn("_watchSystemChildVisibility", bc_src)
        self.assertIn("_startHiddenWithAnchor", bc_src)
        self.assertIn("computeSurfaceBorderCss", bc_src)
        self.assertIn("max-width:", bc_src)
        self.assertIn("_sysSep1", bc_src)
        self.assertIn("_sysSep2", bc_src)
        self.assertIn("trayExtContainer", bc_src)
        self.assertIn("dateContainer", bc_src)
        self.assertIn("quickSettingsContainer", bc_src)
        self.assertIn("addChrome", bc_src)
        self.assertIn("removeChrome", bc_src)
        self.assertIn("affectsStruts: true", bc_src)
        self.assertIn("_applyVisualStyle()", bc_src)
        self.assertIn("_isAlive()", bc_src)
        self.assertIn("_chromeDestroyId", bc_src)
        self.assertIn("this._chrome.connect('destroy'", bc_src)
        self.assertIn("if (!this._isAlive())", bc_src)
        self.assertIn("_getMonitor()", bc_src)
        self.assertIn("_isPrimary", bc_src)
        self.assertIn("_sharedUnredirectRefCount", bc_src)
        self.assertIn("_setUnredirectInhibited", bc_src)
        self.assertIn("global.compositor.disable_unredirect()", bc_src)
        self.assertIn("global.compositor.enable_unredirect()", bc_src)
        self.assertIn("queue_redraw", bc_src)
        vis_fn = bc_src.split("setVisibilityMode(", 1)[1].split("setHiddenState(", 1)[0]
        self.assertIn("_setUnredirectInhibited(false)", vis_fn)
        hide_fn = bc_src.split("setHiddenState(", 1)[1].split("setWindowNear(", 1)[0]
        self.assertIn("_setUnredirectInhibited(true)", hide_fn)
        self.assertIn("_setUnredirectInhibited(false)", hide_fn)
        destroy_fn = bc_src.split("destroy()", 1)[1]
        self.assertIn("_setUnredirectInhibited(false)", destroy_fn)
        self.assertIn("setVisibilityMode", bc_src)
        self.assertIn("setHiddenState", bc_src)
        self.assertIn("setWindowNear", bc_src)
        self.assertIn("getRestingBarRect", bc_src)
        self.assertIn("padding-bottom:", bc_src)
        self.assertIn("padding-top:", bc_src)

        with open(os.path.join(EXT_DIR, "intellihide.js"), "r", encoding="utf-8") as f:
            ih_src = f.read()
        self.assertIn("isWindowMaximized", ih_src)
        self.assertIn("IntellihideController", ih_src)
        self.assertIn("_isAlive()", ih_src)
        self.assertIn("_triggerDestroyId", ih_src)
        self.assertIn("this._trigger.connect('destroy'", ih_src)
        self.assertIn("if (!this._isAlive()", ih_src)
        self.assertIn("monitorIndex", ih_src)
        self.assertIn("this._windowPreviews?.isOpen", ih_src)
        self.assertIn("sadeemBarEdgeTrigger", ih_src)
        self.assertIn("_isPointerInRevealBand", ih_src)
        self.assertIn("Boolean(mon?.inFullscreen)", ih_src)
        self.assertIn("Boolean(mon.inFullscreen)", ih_src)
        self.assertIn("(!this._currentHidden && this._isPointerInRevealBand())", ih_src)
        self.assertIn("if (py < mon.y || py > mon.y + mon.height)", ih_src)
        self.assertIn("in-fullscreen-changed", ih_src)
        self.assertIn("_isPointerInBarZone", ih_src)
        self.assertIn("_pointerPollId", ih_src)
        self.assertIn("_revealedUntilUs", ih_src)
        self.assertIn("global.get_pointer", ih_src)
        self.assertIn("_syncTriggerState", ih_src)
        self.assertIn("_triggerRestoreTimerId", ih_src)
        self.assertIn("200", ih_src)
        self.assertIn("autohide", ih_src)
        self.assertIn("dodge-maximized", ih_src)
        self.assertIn("dodge-active", ih_src)
        self.assertIn("affectsStruts: false", ih_src)
        self.assertIn("300", ih_src)
        self.assertIn("400000", ih_src)
        self.assertIn("150", ih_src)
        self.assertIn("doesRectOverlapBar", ih_src)

        with open(os.path.join(EXT_DIR, "stylesheet.css"), "r", encoding="utf-8") as f:
            css_src = f.read()
        self.assertNotIn("transition-duration: 120ms;", css_src)
        self.assertNotIn("icon-size: 22px;", css_src)
        self.assertNotIn("height: 30px;", css_src)
        self.assertNotIn("min-height: 30px;", css_src)
        self.assertIn(".sadeem-bar-start-slot .sadeem-bar-start-pill", css_src)
        self.assertIn(".sadeem-bar-start-pill-hover", css_src)
        self.assertIn(".sadeem-bar-start-pill-active", css_src)
        self.assertIn(".sadeem-bar-start-slot .panel-button", css_src)
        self.assertIn(".sadeem-bar-system-tray .sadeem-bar-sys-pill", css_src)
        self.assertIn(".sadeem-bar-tray-ext .sadeem-bar-sys-pill", css_src)
        self.assertIn(".sadeem-bar-system-tray .sadeem-bar-sys-pill.sadeem-bar-sys-pill-hover", css_src)
        self.assertIn(".sadeem-bar-system-tray .sadeem-bar-sys-pill.sadeem-bar-sys-pill-active", css_src)
        self.assertIn(".sadeem-bar-island .sadeem-bar-system-tray .sadeem-bar-sys-pill .panel-button", css_src)
        self.assertIn("background-gradient-direction: none;", css_src)
        self.assertIn(".sadeem-bar-qs-slot .panel-button StBoxLayout", css_src)
        self.assertIn(".sadeem-bar-system-tray .panel-status-indicators-box", css_src)
        self.assertIn(".sadeem-bar-system-tray .panel-button.screen-recording-indicator", css_src)
        self.assertIn(".sadeem-bar-system-tray .sadeem-bar-sys-pill .clock", css_src)
        self.assertIn(".sadeem-bar-ind-top-pad", css_src)
        self.assertIn("spacing: 6px;", css_src)
        self.assertIn("transition-duration: 150ms;", css_src)
        self.assertIn("#c01c28", css_src)
        self.assertIn("box-shadow: none;", css_src)
        self.assertIn(".sadeem-bar-dark .sadeem-bar-ind-focused", css_src)
        self.assertIn("#e04f70", css_src)
        self.assertIn(".sadeem-bar-sys-sep", css_src)
        self.assertIn(".sadeem-bar-tooltip", css_src)
        self.assertIn("icon-size: 16px;", css_src)

        if has_gjs:
            utils_uri = "file://" + os.path.abspath(os.path.join(EXT_DIR, "barUtils.js"))
            test_js = f"""
import {{
    computeBarGeometrySpecs,
    computeCornerRadius,
    computeEdgeMargin,
    computeEffectiveOpacity,
    computeEffectivePosition,
    computeIndicatorSpecs,
    computeInnerButtonRadius,
    computeOuterPadding,
    computePreviewCloneSize,
    computeSurfaceBorderCss,
    doesRectOverlapBar,
    resolveClickAction,
    resolveMiddleClickAction,
}} from '{utils_uri}';

function assert(cond, msg) {{
    if (!cond) throw new Error(msg);
}}

assert(computeEffectivePosition('dock', 'top') === 'bottom', 'dock must force bottom');
assert(computeEffectivePosition('islands', 'top') === 'top', 'islands allows top');
assert(computeEffectivePosition('panel', 'top') === 'top', 'panel allows top');

const padIslands = computeOuterPadding('islands', 'bottom', true, 12);
assert(padIslands.bottom === 12 && padIslands.top === 4 && padIslands.left === 0, 'islands bottom floating padding with 4px inner breath');
const padPanel = computeOuterPadding('panel', 'top', true, 10);
assert(padPanel.top === 10 && padPanel.left === 10 && padPanel.right === 10 && padPanel.bottom === 4, 'panel top floating padding with 4px inner breath');
const padDock = computeOuterPadding('dock', 'top', true, 14);
assert(padDock.bottom === 14 && padDock.top === 4, 'dock forces bottom floating padding');
const padSnap = computeOuterPadding('panel', 'bottom', false, 14);
assert(padSnap.bottom === 0 && padSnap.top === 0 && padSnap.left === 0, 'non-floating padding 0');

const specs = computeBarGeometrySpecs(36, 'pill');
assert(specs.iconSize === 36 && specs.buttonWidth === 48 && specs.buttonHeight === 48 && specs.buttonSize === 48 && specs.barHeight === 54, 'bar geometry specs 36px mismatch');
assert(specs.sysPillHeight === 44 && specs.sysIconSize === 17 && specs.sysFontSize === 13.2, 'system pill specs 36px mismatch');
assert(specs.utilIconSize === 22 && specs.startIconSize === 26 && specs.islandHPad === 12, 'util/start/pad 36px pill mismatch');

const specsSmall = computeBarGeometrySpecs(24, 'gnome');
assert(specsSmall.iconSize === 24 && specsSmall.buttonSize === 36 && specsSmall.barHeight === 44, 'bar geometry specs 24px mismatch');
assert(specsSmall.sysPillHeight === 34 && specsSmall.sysIconSize === 16 && specsSmall.sysFontSize === 12.5, 'system pill specs 24px mismatch');
assert(specsSmall.utilIconSize === 15 && specsSmall.startIconSize === 17 && specsSmall.islandHPad === 8, 'util/start/pad 24px gnome mismatch');

assert(computeInnerButtonRadius('sharp', 14, 'islands', true, 54, 48) === 6, 'inner sharp radius must be 6');
assert(computeInnerButtonRadius('gnome', 14, 'islands', true, 54, 48) === 11, 'inner gnome radius must be 11');
assert(computeInnerButtonRadius('pill', 14, 'islands', true, 54, 48) === 17, 'inner pill radius 48*0.36 must be 17');
assert(computeInnerButtonRadius('custom', 20, 'islands', true, 54, 48) === 16, 'inner custom 20-4 must be 16');

const floatCss = computeSurfaceBorderCss('islands', 'bottom', true, 16, 'rgba(255,255,255,0.08)', 54);
assert(floatCss.includes('border-radius: 16px;') && floatCss.includes('border: 1px solid rgba(255,255,255,0.08);'), 'floating border css mismatch');
const panelBotCss = computeSurfaceBorderCss('panel', 'bottom', false, 18, 'rgba(255,255,255,0.08)', 54);
assert(panelBotCss.includes('border-radius: 0px;') && panelBotCss.includes('border-top: 1px solid') && panelBotCss.includes('border-bottom-width: 0px;'), 'non-floating panel bottom border css mismatch');
const panelTopCss = computeSurfaceBorderCss('panel', 'top', false, 18, 'rgba(255,255,255,0.08)', 54);
assert(panelTopCss.includes('border-radius: 0px;') && panelTopCss.includes('border-bottom: 1px solid') && panelTopCss.includes('border-top-width: 0px;'), 'non-floating panel top border css mismatch');
const islandBotFlat = computeSurfaceBorderCss('islands', 'bottom', false, 999, 'rgba(255,255,255,0.08)', 54);
assert(islandBotFlat.includes('border-radius: 27px 27px 0px 0px;') && islandBotFlat.includes('border-bottom-width: 0px;'), 'non-floating islands bottom flat css mismatch');
const islandTopFlat = computeSurfaceBorderCss('islands', 'top', false, 999, 'rgba(255,255,255,0.08)', 54);
assert(islandTopFlat.includes('border-radius: 0px 0px 27px 27px;') && islandTopFlat.includes('border-top-width: 0px;'), 'non-floating islands top flat css mismatch');

assert(computeCornerRadius('sharp', 14, 'islands', 54) === 0, 'sharp must be 0');
assert(computeCornerRadius('gnome', 14, 'islands', 54) === 16, 'gnome must be 16');
assert(computeCornerRadius('pill', 14, 'islands', 54) === 27, 'pill islands 54 must be 27');
assert(computeCornerRadius('pill', 14, 'panel', 54) === 18, 'pill panel must be 18');
assert(computeCornerRadius('custom', 20, 'islands', 54) === 20, 'custom must return 20');
assert(computeCornerRadius('custom', 99, 'islands', 54) === 32, 'custom must clamp at 32');

assert(computeEdgeMargin(false, 12) === 0, 'non-floating margin must be 0');
assert(computeEdgeMargin(true, 10) === 10, 'floating margin must be 10');

const dashes = computeIndicatorSpecs('dashes', 3, true);
assert(dashes.length === 3 && dashes[0].kind === 'dash-wide' && dashes[1].kind === 'dash-short', 'dashes mismatch');
const dots = computeIndicatorSpecs('dot', 6, true);
assert(dots.length === 4 && dots[0].kind === 'dot', 'dot max 4 mismatch');
const line = computeIndicatorSpecs('line', 2, true);
assert(line.length === 1 && line[0].kind === 'line', 'line mismatch');

// Phase 2 pure helpers
assert(Math.abs(computeEffectiveOpacity(0.70, true, true) - 0.96) < 0.001, 'dynamic opacity must bump near windows');
assert(Math.abs(computeEffectiveOpacity(0.98, true, true) - 0.98) < 0.001, 'dynamic opacity must preserve higher base');
assert(Math.abs(computeEffectiveOpacity(0.70, false, true) - 0.70) < 0.001, 'disabled dynamic opacity must keep base');
assert(Math.abs(computeEffectiveOpacity(0.70, true, false) - 0.70) < 0.001, 'no nearby window must keep base');

const barBox = {{ x: 0, y: 1020, width: 1920, height: 60 }};
assert(doesRectOverlapBar({{ x: 100, y: 980, width: 500, height: 45 }}, barBox, 0) === true, 'overlapping rect true');
assert(doesRectOverlapBar({{ x: 100, y: 100, width: 500, height: 800 }}, barBox, 0) === false, 'distant rect false');
assert(doesRectOverlapBar({{ x: 100, y: 100, width: 500, height: 916 }}, barBox, 6) === true, 'margin near rect true');

assert(resolveClickAction('cycle-or-minimize', 0, false) === 'launch', '0 windows always launches');
assert(resolveClickAction('cycle-or-minimize', 1, true) === 'minimize', 'focused single minimizes');
assert(resolveClickAction('cycle-or-minimize', 2, true) === 'cycle', 'focused multi cycles');
assert(resolveClickAction('cycle-or-minimize', 2, false) === 'activate', 'unfocused activates');
assert(resolveClickAction('cycle', 1, true) === 'cycle', 'cycle never minimizes');
assert(resolveClickAction('minimize', 2, true) === 'minimize', 'minimize mode minimizes focused');
assert(resolveClickAction('overview', 2, false) === 'overview', 'overview mode multi triggers overview');
assert(resolveClickAction('previews', 0, false) === 'launch', 'previews with 0 windows launches');
assert(resolveClickAction('previews', 1, false) === 'activate', 'previews unfocused single activates');
assert(resolveClickAction('previews', 1, true) === 'previews', 'previews focused single opens previews');
assert(resolveClickAction('previews', 2, false) === 'previews', 'previews multi opens previews');

const p169 = computePreviewCloneSize(1920, 1080, 220, 132);
assert(p169.width === 220 && p169.height === 124, '16:9 clone should fit width 220x124');
const pSq = computePreviewCloneSize(1000, 1000, 220, 132);
assert(pSq.width === 132 && pSq.height === 132, '1:1 clone should fit height 132x132');
const pZero = computePreviewCloneSize(0, 0, 220, 132);
assert(pZero.width === 220 && pZero.height === 132, 'invalid size fallback returns max bounds');

assert(resolveMiddleClickAction('new-window', 0) === 'new-window', 'middle click new-window');
assert(resolveMiddleClickAction('close', 2) === 'close', 'middle click close with windows');
assert(resolveMiddleClickAction('close', 0) === 'none', 'middle click close without windows is none');
assert(resolveMiddleClickAction('none', 2) === 'none', 'middle click none');
print('BAR_UTILS_GJS_OK');
"""
            with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8", delete=False) as tf:
                tf.write(test_js)
                tpath = tf.name
            try:
                res = subprocess.run(["gjs", "-m", tpath], capture_output=True, text=True, env=_gjs_env(), timeout=10)
                self.assertEqual(res.returncode, 0, res.stderr)
                self.assertIn("BAR_UTILS_GJS_OK", res.stdout)
            finally:
                if os.path.exists(tpath):
                    os.unlink(tpath)

    def test_sadeem_system_bar_page_bindings_and_i18n(self):
        mod = _load_sadeem_system()
        self.assertIn("bar", mod.SADEEM_SYSTEM_VALID_TABS)
        tab, _ = mod.parse_sadeem_system_cli_args(["sadeem-system", "--page=bar"])
        self.assertEqual(tab, "bar")

        expected_langs = ("ar", "en", "fr", "es", "de", "tr", "ru", "pt", "it", "zh")
        en_dict = mod.TRANSLATIONS["en"]
        bar_keys = {k for k in en_dict if k.startswith("bar_")} | {"tab_bar"}
        self.assertGreaterEqual(len(bar_keys), 75)
        for lang in expected_langs:
            loc = mod.TRANSLATIONS[lang]
            for k in bar_keys:
                self.assertTrue(isinstance(loc.get(k), str) and loc[k].strip(), f"Missing {lang}.{k}")
        self.assertEqual(mod.TRANSLATIONS["ar"]["bar_mode_islands"], "أرخبيل")
        self.assertEqual(mod.TRANSLATIONS["en"]["bar_mode_islands"], "Archipelago")
        self.assertEqual(mod.TRANSLATIONS["fr"]["bar_mode_islands"], "Archipel")
        self.assertEqual(mod.TRANSLATIONS["es"]["bar_mode_islands"], "Archipiélago")
        self.assertEqual(mod.TRANSLATIONS["de"]["bar_mode_islands"], "Archipel")
        self.assertEqual(mod.TRANSLATIONS["tr"]["bar_mode_islands"], "Takımada")
        self.assertEqual(mod.TRANSLATIONS["ru"]["bar_mode_islands"], "Архипелаг")
        self.assertEqual(mod.TRANSLATIONS["pt"]["bar_mode_islands"], "Arquipélago")
        self.assertEqual(mod.TRANSLATIONS["it"]["bar_mode_islands"], "Arcipelago")
        self.assertEqual(mod.TRANSLATIONS["zh"]["bar_mode_islands"], "群岛")

        with tempfile.TemporaryDirectory(prefix="sadeem_bar_ui_") as tmp:
            shutil.copyfile(SYS_SCHEMA, os.path.join(tmp, "org.sadeem.bar.gschema.xml"))
            comp = subprocess.run(["glib-compile-schemas", "--strict", tmp], capture_output=True, text=True)
            self.assertEqual(comp.returncode, 0, comp.stderr)

            src = Gio.SettingsSchemaSource.new_from_directory(tmp, Gio.SettingsSchemaSource.get_default(), False)
            schema = src.lookup("org.sadeem.bar", True)
            gs = Gio.Settings.new_full(schema, Gio.memory_settings_backend_new(), None)

            app = Adw.Application(
                application_id="org.sadeem.System.TestBarPage",
                flags=Gio.ApplicationFlags.NON_UNIQUE,
            )
            app.register(None)
            win = mod.SadeemSystemWindow(app, initial_tab="updates")
            try:
                page = win.build_bar_page(settings=gs)
                self.assertIsInstance(page, Adw.PreferencesPage)
                w = win._bar_widgets

                # Custom radius row starts hidden/insensitive until 'custom' is chosen
                self.assertFalse(w["corner-radius-custom-row"].get_visible())
                w["corner-radius-preset"].set_selected(3)  # 'custom'
                self.assertEqual(gs.get_string("corner-radius-preset"), "custom")
                self.assertTrue(w["corner-radius-custom-row"].get_visible())

                w["layout-mode"].set_selected(1)  # 'panel'
                self.assertEqual(gs.get_string("layout-mode"), "panel")
                self.assertTrue(w["position"].get_sensitive())
                w["position"].set_selected(1)  # 'top'
                self.assertEqual(gs.get_string("position"), "top")

                # Switching to 'dock' forces bottom display & disables position row
                w["layout-mode"].set_selected(2)  # 'dock'
                self.assertEqual(gs.get_string("layout-mode"), "dock")
                self.assertFalse(w["position"].get_sensitive())
                self.assertEqual(w["position"].get_selected(), 0)
                w["layout-mode"].set_selected(0)  # back to 'islands'
                self.assertTrue(w["position"].get_sensitive())

                # Verify floating-margin row sensitivity follows floating toggle and scroll controllers are disabled on scales
                self.assertTrue(w["floating-margin-row"].get_sensitive())
                for s_key in ("floating-margin", "corner-radius-custom", "icon-size", "opacity"):
                    ctrls = w[s_key].observe_controllers()
                    scroll_ctrls = [
                        ctrls.get_item(i) for i in range(ctrls.get_n_items())
                        if isinstance(ctrls.get_item(i), Gtk.EventControllerScroll)
                    ]
                    self.assertTrue(scroll_ctrls, f"Missing scroll controller check for {s_key}")
                    for sc in scroll_ctrls:
                        self.assertEqual(sc.get_propagation_phase(), Gtk.PropagationPhase.NONE)

                w["floating"].set_active(False)
                self.assertFalse(gs.get_boolean("floating"))
                self.assertFalse(w["floating-margin-row"].get_sensitive())
                w["floating"].set_active(True)
                self.assertTrue(w["floating-margin-row"].get_sensitive())

                # Rapid slider changes should settle cleanly at final value without bounce
                w["floating-margin"].set_value(12)
                w["floating-margin"].set_value(18)
                w["icon-size"].set_value(44)
                w["opacity"].set_value(0.65)
                # Pump GLib main loop past the 60ms slider debounce window
                deadline = time.monotonic() + 0.15
                ctx = GLib.MainContext.default()
                while time.monotonic() < deadline:
                    while ctx.pending():
                        ctx.iteration(False)
                    time.sleep(0.01)
                self.assertEqual(gs.get_int("floating-margin"), 18)
                self.assertEqual(int(round(w["floating-margin"].get_value())), 18)
                self.assertEqual(gs.get_int("icon-size"), 44)
                self.assertAlmostEqual(gs.get_double("opacity"), 0.65, places=2)
                w["show-desktop"].set_active(True)
                self.assertTrue(gs.get_boolean("show-desktop"))

                # Phase 2 Intelligence & Interaction UI bindings
                w["visibility-mode"].set_selected(2)  # 'dodge-maximized'
                self.assertEqual(gs.get_string("visibility-mode"), "dodge-maximized")
                w["dynamic-opacity"].set_active(False)
                self.assertFalse(gs.get_boolean("dynamic-opacity"))
                w["click-action"].set_selected(1)  # 'cycle'
                self.assertEqual(gs.get_string("click-action"), "cycle")
                w["middle-click-action"].set_selected(1)  # 'close'
                self.assertEqual(gs.get_string("middle-click-action"), "close")
                w["scroll-action"].set_selected(1)  # 'switch-workspace'
                self.assertEqual(gs.get_string("scroll-action"), "switch-workspace")
                w["isolate-workspaces"].set_active(True)
                self.assertTrue(gs.get_boolean("isolate-workspaces"))

                # Phase 3 Window Previews & Multi-Monitor UI bindings
                w["click-action"].set_selected(4)  # 'previews'
                self.assertEqual(gs.get_string("click-action"), "previews")
                w["window-previews"].set_active(False)
                self.assertFalse(gs.get_boolean("window-previews"))
                self.assertFalse(w["isolate-monitors"].get_sensitive())
                w["multi-monitor-mode"].set_selected(1)  # 'all'
                self.assertEqual(gs.get_string("multi-monitor-mode"), "all")
                self.assertTrue(w["isolate-monitors"].get_sensitive())
                w["isolate-monitors"].set_active(True)
                self.assertTrue(gs.get_boolean("isolate-monitors"))
                w["multi-monitor-mode"].set_selected(0)  # 'primary'
                self.assertFalse(w["isolate-monitors"].get_sensitive())

                # Restore Sadeem Defaults button resets all Phase 1, 2 & 3 keys cleanly
                w["reset-btn"].emit("clicked")
                self.assertEqual(gs.get_string("layout-mode"), "islands")
                self.assertEqual(gs.get_string("position"), "bottom")
                self.assertTrue(gs.get_boolean("floating"))
                self.assertTrue(w["floating-margin-row"].get_sensitive())
                self.assertEqual(gs.get_int("floating-margin"), 8)
                self.assertEqual(gs.get_string("corner-radius-preset"), "pill")
                self.assertFalse(w["corner-radius-custom-row"].get_visible())
                self.assertEqual(gs.get_int("icon-size"), 36)
                self.assertAlmostEqual(gs.get_double("opacity"), 0.88, places=2)
                self.assertFalse(gs.get_boolean("show-desktop"))
                self.assertEqual(gs.get_string("visibility-mode"), "always")
                self.assertTrue(gs.get_boolean("dynamic-opacity"))
                self.assertEqual(gs.get_string("click-action"), "cycle-or-minimize")
                self.assertEqual(gs.get_string("middle-click-action"), "new-window")
                self.assertEqual(gs.get_string("scroll-action"), "cycle-windows")
                self.assertFalse(gs.get_boolean("isolate-workspaces"))
                self.assertTrue(gs.get_boolean("window-previews"))
                self.assertEqual(gs.get_string("multi-monitor-mode"), "primary")
                self.assertFalse(gs.get_boolean("isolate-monitors"))
                self.assertFalse(w["isolate-monitors"].get_sensitive())
            finally:
                win.destroy()

    def test_sadeem_bar_replaces_dash_to_panel_and_recipe_compiles_schemas(self):
        dtp_dir = os.path.join(
            REPO_ROOT,
            "files/system/usr/share/gnome-shell/extensions/dash-to-panel@jderose9.github.com",
        )
        dtp_schema = os.path.join(
            REPO_ROOT,
            "files/system/usr/share/glib-2.0/schemas/org.gnome.shell.extensions.dash-to-panel.gschema.xml",
        )
        self.assertFalse(os.path.exists(dtp_dir), "dash-to-panel extension directory must be removed")
        self.assertFalse(os.path.exists(dtp_schema), "dash-to-panel gschema file must be removed")

        # Verify no stale gschemas.compiled in repo schema dirs managed by Sadeem Bar
        self.assertFalse(os.path.exists(os.path.join(EXT_DIR, "schemas/gschemas.compiled")))
        self.assertFalse(os.path.exists(os.path.join(REPO_ROOT, "files/system/usr/share/glib-2.0/schemas/gschemas.compiled")))

        for cfg_rel in (
            "files/system/etc/dconf/db/local.d/01-sadeem-defaults",
            "files/system/usr/share/glib-2.0/schemas/zz-99-sadeem-wallpaper.gschema.override",
        ):
            with open(os.path.join(REPO_ROOT, cfg_rel), "r", encoding="utf-8") as f:
                content = f.read()
            self.assertIn("'sadeem-bar@sadeem.os'", content, f"sadeem-bar@sadeem.os missing in {cfg_rel}")
            self.assertNotIn("dash-to-panel", content, f"dash-to-panel must be removed from {cfg_rel}")

        with open(os.path.join(REPO_ROOT, "files/system/etc/dconf/db/local.d/02-sadeem-extensions"), "r", encoding="utf-8") as f:
            self.assertNotIn("dash-to-panel", f.read())

        with open(os.path.join(REPO_ROOT, "files/system/usr/bin/sadeem-accent-watcher"), "r", encoding="utf-8") as f:
            watcher = f.read()
        self.assertIn("migration-v6.done", watcher)
        self.assertIn('NEW_BAR="sadeem-bar@sadeem.os"', watcher)

        with open(os.path.join(REPO_ROOT, "recipes/recipe.yml"), "r", encoding="utf-8") as f:
            recipe = f.read()
        self.assertNotIn("dash-to-panel", recipe)
        self.assertIn("glib-compile-schemas /usr/share/glib-2.0/schemas", recipe)
        self.assertIn("extensions/*/schemas", recipe)


if __name__ == "__main__":
    unittest.main()
