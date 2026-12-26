import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { AppMenu } from 'resource:///org/gnome/shell/ui/appMenu.js';
import { CursorHaloManager } from './cursorHalo.js';
import { CaptureHelperService } from './captureHelper.js';
import { CaptureUI } from './captureUI.js';
import { WindowMenuHelper } from './windowMenuHelper.js';
import { RecordingIndicator } from './recordingIndicator.js';
import { clampPopupAnchorToWorkArea, clampPopupBoxToWorkArea } from './popupClamp.js';

export { clampPopupAnchorToWorkArea, clampPopupBoxToWorkArea };

const UNINSTALL_LABELS = {
    ar: 'إلغاء التثبيت',
    en: 'Uninstall',
    fr: 'Désinstaller',
    es: 'Desinstalar',
    de: 'Deinstallieren',
    tr: 'Kaldır',
    ru: 'Удалить',
    pt: 'Desinstalar',
    it: 'Disinstalla',
    zh: '卸载',
    hi: 'अनइंस्टॉल करें',
    ur: 'ان انسٹال کریں',
    ms: 'Nyahpasang',
    id: 'Copot Pemasangan',
    fa: 'حذف نصب',
    ps: 'لرې کول',
    uz: 'Oʻchirish',
    tk: 'Aýyr',
};

function getUninstallLabel() {
    try {
        const langs = GLib.get_language_names();
        for (const l of langs) {
            const cleaned = l.split('.')[0].split('@')[0].trim().toLowerCase().replace(/-/g, '_');
            if (cleaned === 'prs' || cleaned.startsWith('prs_') || cleaned === 'fa_af' || cleaned.startsWith('fa_af_')) {
                return UNINSTALL_LABELS.fa;
            }
            const code = cleaned.split('_')[0];
            if (UNINSTALL_LABELS[code]) {
                return UNINSTALL_LABELS[code];
            }
        }
    } catch (e) {}
    return 'Uninstall';
}

const CORE_CRITICAL_EXCLUSIONS = new Set([
    'org.gnome.Settings',
    'org.gnome.Nautilus',
    'org.gnome.Software',
    'org.gnome.Shell.Extensions',
    'org.gnome.Ptyxis',
    'gnome-initial-setup',
    'rumman',
]);

function isCoreExcluded(cleanId) {
    if (!cleanId) return true;
    if (cleanId.startsWith('org.sadeem.') || cleanId.startsWith('sadeem-')) return true;
    if (CORE_CRITICAL_EXCLUSIONS.has(cleanId)) return true;
    if (CORE_CRITICAL_EXCLUSIONS.has(cleanId.toLowerCase())) return true;
    return false;
}

export default class SadeemDesktopHelperExtension extends Extension {
    _isSessionLocked() {
        return Boolean(Main.sessionMode?.isLocked);
    }

    _allowScreenshotKeybinding() {
        try {
            if (typeof Main.wm?.allowKeybinding === 'function') {
                Main.wm.allowKeybinding(
                    'show-screenshot-ui',
                    Shell.ActionMode.NORMAL |
                    Shell.ActionMode.OVERVIEW |
                    Shell.ActionMode.POPUP |
                    Shell.ActionMode.UNLOCK_SCREEN
                );
            }
        } catch (_e) {}
    }

    enable() {
        this._signals = [];
        this._hookedMenus = new Map();
        this._cursorRetryId = 0;
        this._interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        this._allowScreenshotKeybinding();

        // 1. Setup cursor anchoring for clipboard and emoji menus (user session only)
        if (!this._isSessionLocked())
            this._setupCursorPopups();

        if (Main.extensionManager) {
            const extSig = Main.extensionManager.connect('extension-state-changed', () => {
                if (!this._isSessionLocked())
                    this._setupCursorPopups();
            });
            this._signals.push({ obj: Main.extensionManager, id: extSig });
        }

        if (Main.sessionMode && typeof Main.sessionMode.connect === 'function') {
            const modeSig = Main.sessionMode.connect('updated', () => {
                this._allowScreenshotKeybinding();
                const locked = this._isSessionLocked();
                if (this._captureUI && typeof this._captureUI.syncLockState === 'function') {
                    this._captureUI.syncLockState();
                }
                if (locked && this._captureUI?._isOpen &&
                    this._captureUI._mode === 'window') {
                    this._captureUI.close();
                } else if (!locked) {
                    this._setupCursorPopups();
                    if (!this._layeredPackages || this._layeredPackages.size === 0)
                        this._queryLayeredPackagesAsync();
                }
            });
            this._signals.push({ obj: Main.sessionMode, id: modeSig });
        }

        // 4. Layered packages async cache
        this._layeredPackages = new Set();
        if (!this._isSessionLocked())
            this._queryLayeredPackagesAsync();

        // 5. Hook AppMenu for context menu "Uninstall" option
        try {
            this._hookAppMenu();
        } catch (err) {
            console.error('[SadeemDesktopHelper] _hookAppMenu error: ' + err);
        }

        // 6. Hook Quick Settings / Print screenshot entry to launch CaptureUI
        this._hookQuickSettingsScreenshot();

        // 7. Wayland screen capture bridge, cursor halo, recording indicator, capture UI, and window menu capture
        this._cursorHalo = new CursorHaloManager();
        this._cursorHalo.enable();

        this._recordingIndicator = new RecordingIndicator();
        this._recordingIndicator.enable();

        this._captureUI = new CaptureUI(null, this._cursorHalo, this._recordingIndicator);

        this._captureHelper = new CaptureHelperService(this._cursorHalo, this._recordingIndicator, this._captureUI);
        this._captureHelper.enable();

        this._captureUI._captureHelper = this._captureHelper;
        this._recordingIndicator.setCaptureUI(this._captureUI);
        this._recordingIndicator._captureHelper = this._captureHelper;

        this._windowMenuHelper = new WindowMenuHelper(this._captureUI);
        try {
            this._windowMenuHelper.enable();
        } catch (err) {
            console.error('[SadeemDesktopHelper] _windowMenuHelper.enable error: ' + err);
        }
    }

    disable() {
        // Disconnect all registered signals
        if (this._signals) {
            for (const sig of this._signals) {
                try {
                    sig.obj.disconnect(sig.id);
                } catch (e) {
                    // Ignore already disconnected signals
                }
            }
            this._signals = [];
        }

        // Disconnect queued cursor retry timer
        if (this._cursorRetryId) {
            try {
                GLib.source_remove(this._cursorRetryId);
            } catch (e) {}
            this._cursorRetryId = 0;
        }

        // Restore hooked indicator menus
        if (this._hookedMenus) {
            for (const [menu, originalOpen] of this._hookedMenus.entries()) {
                try {
                    if (menu._sadeemClampIdleId) {
                        GLib.source_remove(menu._sadeemClampIdleId);
                        menu._sadeemClampIdleId = 0;
                    }
                    if (menu._sadeemAllocSigId && menu._sadeemAllocTarget) {
                        try {
                            menu._sadeemAllocTarget.disconnect(menu._sadeemAllocSigId);
                        } catch (_e) {}
                        menu._sadeemAllocSigId = 0;
                        menu._sadeemAllocTarget = null;
                    }
                    menu.open = originalOpen;
                    if (menu._sadeemIndicator) {
                        menu.sourceActor = menu._sadeemIndicator;
                        delete menu._sadeemIndicator;
                    }
                } catch (e) {
                    // Ignore errors during cleanup
                }
            }
            this._hookedMenus.clear();
        }

        // Restore AppMenu.prototype.open
        if (this._origAppMenuOpen) {
            AppMenu.prototype.open = this._origAppMenuOpen;
            this._origAppMenuOpen = null;
        }

        // Restore Main.screenshotUI.open
        if (this._origScreenshotUIOpen && Main.screenshotUI) {
            Main.screenshotUI.open = this._origScreenshotUIOpen;
            this._origScreenshotUIOpen = null;
        }

        this._layeredPackages = null;

        // 5. Disable Capture UI, Capture Helper, Recording Indicator, Cursor Halo, and Window Menu
        if (this._captureUI) {
            this._captureUI.destroy();
            this._captureUI = null;
        }

        if (this._windowMenuHelper) {
            this._windowMenuHelper.disable();
            this._windowMenuHelper = null;
        }

        if (this._captureHelper) {
            this._captureHelper.disable();
            this._captureHelper = null;
        }

        if (this._recordingIndicator) {
            this._recordingIndicator.disable();
            this._recordingIndicator = null;
        }

        if (this._cursorHalo) {
            this._cursorHalo.disable();
            this._cursorHalo = null;
        }

        this._interfaceSettings = null;
    }

    _findStatusIndicator(statusArea, exactKeys, keyword) {
        for (const key of exactKeys) {
            if (statusArea[key]?.menu) {
                return statusArea[key];
            }
        }
        const kw = keyword.toLowerCase();
        for (const [key, ind] of Object.entries(statusArea)) {
            if (!ind?.menu) continue;
            const hay = `${key} ${ind.constructor?.name || ''} ${ind.accessible_name || ''}`.toLowerCase();
            if (hay.includes(kw)) {
                return ind;
            }
        }
        return null;
    }

    _setupCursorPopups(retryCount = 0) {
        try {
            if (this._isSessionLocked()) return;
            if (!Main.panel || !Main.panel.statusArea) return;

            const statusArea = Main.panel.statusArea;
            // emoji-copy@felipeftn self-manages cursor clamping and dynamic expansion in its own extension.js
            // so only one authority controls its anchor; sadeem-desktop-helper manages clipboardIndicator.
            const clipInd = this._findStatusIndicator(
                statusArea,
                ['clipboardIndicator', 'clipboard-indicator@tudmotu.com'],
                'clipboard'
            );

            if (clipInd && clipInd.menu && !this._hookedMenus.has(clipInd.menu)) {
                this._hookMenuToCursor(clipInd, clipInd.menu);
            }

            if (!clipInd && retryCount < 12 && !this._cursorRetryId) {
                this._cursorRetryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
                    this._cursorRetryId = 0;
                    this._setupCursorPopups(retryCount + 1);
                    return GLib.SOURCE_REMOVE;
                });
            }
        } catch (e) {
            console.error('[SadeemDesktopHelper] Error setting up cursor popups: ' + e);
        }
    }

    _getMonitorIndexAtPoint(px, py) {
        const monitors = Main.layoutManager?.monitors || [];
        for (let i = 0; i < monitors.length; i++) {
            const m = monitors[i];
            if (px >= m.x && px < m.x + m.width && py >= m.y && py < m.y + m.height) {
                return i;
            }
        }
        return Main.layoutManager?.primaryIndex ?? 0;
    }

    _shouldAnchorMenuToCursor(indicator, menu) {
        // Explicit panel-button click keeps the panel anchor if indicator's cursor setting is off;
        // keyboard shortcut / cursor actor or Sadeem cursor-mode defaults anchor cleanly to cursor.
        if (menu.sourceActor && menu.sourceActor !== indicator) {
            return true;
        }
        try {
            const schemaSource = Gio.SettingsSchemaSource.get_default();
            const clipSettings = indicator?.extension?.settings || indicator?._settings;
            if (clipSettings) {
                return clipSettings.get_boolean('open-at-cursor');
            }
            if (schemaSource?.lookup('org.gnome.shell.extensions.clipboard-indicator', true)) {
                return new Gio.Settings({ schema_id: 'org.gnome.shell.extensions.clipboard-indicator' })
                    .get_boolean('open-at-cursor');
            }
        } catch (_e) {}
        return true;
    }

    _hookMenuToCursor(indicator, menu) {
        const originalOpen = menu.open;
        const helper = this;
        menu._sadeemIndicator = indicator;
        this._hookedMenus.set(menu, originalOpen);

        const clearPendingClamp = (m) => {
            if (m._sadeemClampIdleId) {
                try {
                    GLib.source_remove(m._sadeemClampIdleId);
                } catch (_e) {}
                m._sadeemClampIdleId = 0;
            }
            if (m._sadeemAllocSigId && m._sadeemAllocTarget) {
                try {
                    m._sadeemAllocTarget.disconnect(m._sadeemAllocSigId);
                } catch (_e) {}
                m._sadeemAllocSigId = 0;
                m._sadeemAllocTarget = null;
            }
        };

        menu.open = function(animate) {
            if (helper._isSessionLocked()) {
                return originalOpen.call(this, animate);
            }
            let workArea = null;
            const useCursor = helper._shouldAnchorMenuToCursor(indicator, this);

            try {
                if (useCursor && global.get_pointer && Main.layoutManager?.dummyCursor) {
                    const [px, py] = global.get_pointer();
                    const monIdx = helper._getMonitorIndexAtPoint(px, py);
                    workArea = Main.layoutManager.getWorkAreaForMonitor(monIdx);

                    let menuW = 360;
                    let menuH = 440;
                    try {
                        const actor = this.actor || this._boxPointer;
                        if (actor) {
                            const [, natW] = actor.get_preferred_width(-1);
                            const [, natH] = actor.get_preferred_height(-1);
                            if (natW > 50) menuW = Math.max(natW, 360);
                            if (natH > 50) menuH = Math.max(natH, 440);
                        }
                    } catch (_e) {}

                    const bp = this._boxPointer;
                    const arrowSide =
                        bp?._userArrowSide ??
                        bp?._arrowSide ??
                        St.Side.BOTTOM;
                    const arrowAlignment =
                        bp?._sourceAlignment ??
                        this._arrowAlignment ??
                        0.5;
                    const anchor = clampPopupAnchorToWorkArea(
                        px,
                        py,
                        menuW,
                        menuH,
                        workArea,
                        arrowSide,
                        12,
                        arrowAlignment
                    );

                    Main.layoutManager.dummyCursor.set_position(anchor.x, anchor.y);
                    this.sourceActor = Main.layoutManager.dummyCursor;
                }
            } catch (err) {
                console.error('[SadeemDesktopHelper] Error anchoring to cursor: ' + err);
            }

            const result = originalOpen.call(this, animate);

            if (useCursor && workArea) {
                clearPendingClamp(this);
                const targetWa = workArea;
                const applyDummyCursorClamp = () => {
                    try {
                        if (!this.isOpen || !this._boxPointer) {
                            return;
                        }
                        const box = this._boxPointer;
                        let [bx, by] = box.get_transformed_position();
                        let [bw, bh] = box.get_transformed_size();
                        if (bw <= 0 || bh <= 0) {
                            const alloc = box.get_allocation_box();
                            bx = alloc.x1;
                            by = alloc.y1;
                            bw = alloc.x2 - alloc.x1;
                            bh = alloc.y2 - alloc.y1;
                        }
                        if (bw <= 0 || bh <= 0) {
                            return;
                        }
                        const clamped = clampPopupBoxToWorkArea(bx, by, bw, bh, targetWa, 12);
                        const dx = clamped.x - bx;
                        const dy = clamped.y - by;
                        if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) {
                            const cursor = Main.layoutManager?.dummyCursor;
                            if (cursor) {
                                const [curX, curY] = cursor.get_position();
                                const nextX = Math.max(
                                    targetWa.x,
                                    Math.min(Math.round(curX + dx), targetWa.x + targetWa.width)
                                );
                                const nextY = Math.max(
                                    targetWa.y,
                                    Math.min(Math.round(curY + dy), targetWa.y + targetWa.height)
                                );
                                cursor.set_position(nextX, nextY);
                                this.sourceActor = cursor;
                            }
                            const alignment = box._sourceAlignment ?? this._arrowAlignment ?? 0.5;
                            if (typeof box.setPosition === 'function' && this.sourceActor) {
                                box.setPosition(this.sourceActor, alignment);
                            }
                        }
                    } catch (_e) {}
                };

                if (this._boxPointer) {
                    this._sadeemAllocTarget = this._boxPointer;
                    this._sadeemAllocSigId = this._boxPointer.connect('notify::allocation', () => {
                        if (this._sadeemAllocSigId && this._sadeemAllocTarget) {
                            try {
                                this._sadeemAllocTarget.disconnect(this._sadeemAllocSigId);
                            } catch (_e) {}
                            this._sadeemAllocSigId = 0;
                            this._sadeemAllocTarget = null;
                        }
                        applyDummyCursorClamp();
                    });
                }

                this._sadeemClampIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                    this._sadeemClampIdleId = 0;
                    applyDummyCursorClamp();
                    return GLib.SOURCE_REMOVE;
                });
            }

            return result;
        };
    }

    _hookAppMenu() {
        if (!AppMenu?.prototype?.open) return;
        if (!this._origAppMenuOpen) {
            this._origAppMenuOpen = AppMenu.prototype.open;
            const self = this;

            AppMenu.prototype.open = function(animate) {
                if (!self._isSessionLocked()) {
                    try {
                        self._injectUninstallerItem(this);
                    } catch (e) {
                        console.error('[SadeemDesktopHelper] Error injecting uninstaller item in AppMenu: ' + e);
                    }
                }
                return self._origAppMenuOpen.call(this, animate);
            };
        }
    }

    _hookQuickSettingsScreenshot() {
        if (this._origScreenshotUIOpen) return;

        if (Main.screenshotUI && Main.screenshotUI.open) {
            this._origScreenshotUIOpen = Main.screenshotUI.open;
            const self = this;
            Main.screenshotUI.open = async function(mode) {
                try {
                    if (Main.panel?.closeQuickSettings) {
                        Main.panel.closeQuickSettings();
                    } else if (Main.panel?.statusArea?.quickSettings?.menu) {
                        Main.panel.statusArea.quickSettings.menu.close(BoxPointer.PopupAnimation.NONE);
                    }
                } catch (e) {}

                if (self._captureUI) {
                    const isVideoReq = mode === 'video' || mode === '--video' || mode === 'screencast' || mode === 1;
                    if (self._isSessionLocked() && isVideoReq) {
                        return;
                    }
                    const safeMode = (mode === 'screen' || mode === 'window' || mode === 'selection') ? mode : 'selection';
                    const safeMedia = (!self._isSessionLocked() && isVideoReq) ? 'video' : 'photo';
                    self._captureUI.open(safeMode, safeMedia);
                    return;
                }

                if (self._isSessionLocked()) {
                    return;
                }
                return self._origScreenshotUIOpen.call(this, mode);
            };
        }
    }

    _queryLayeredPackagesAsync() {
        if (this._isSessionLocked()) return;
        try {
            const proc = new Gio.Subprocess({
                argv: ['rpm-ostree', 'status', '--json'],
                flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
            });
            proc.init(null);
            proc.communicate_utf8_async(null, null, (obj, res) => {
                try {
                    const [ok, stdout] = obj.communicate_utf8_finish(res);
                    if (ok && stdout) {
                        const data = JSON.parse(stdout);
                        const deployments = data?.deployments || [];
                        if (deployments.length > 0) {
                            const req = deployments[0]['requested-packages'] || [];
                            const layered = deployments[0]['layered-packages'] || [];
                            this._layeredPackages = new Set([...req, ...layered]);
                        }
                    }
                } catch (e) {
                    // Silently ignore background status parse error
                }
            });
        } catch (e) {
            // Silently ignore if rpm-ostree is unavailable
        }
    }

    _canUninstallApp(appId) {
        if (!appId) return false;
        try {
            const cleanId = appId.endsWith('.desktop') ? appId.slice(0, -8) : appId;

            // 1. Instant core system exclusions
            if (isCoreExcluded(cleanId)) {
                return false;
            }

            // 2. Instant directory check for Flatpak (system or user)
            const home = GLib.get_home_dir();
            if (GLib.file_test(`/var/lib/flatpak/app/${cleanId}`, GLib.FileTest.IS_DIR) ||
                GLib.file_test(`${home}/.local/share/flatpak/app/${cleanId}`, GLib.FileTest.IS_DIR) ||
                GLib.file_test(`/var/lib/flatpak/exports/share/applications/${cleanId}.desktop`, GLib.FileTest.EXISTS) ||
                GLib.file_test(`${home}/.local/share/flatpak/exports/share/applications/${cleanId}.desktop`, GLib.FileTest.EXISTS)) {
                return true;
            }

            // 3. Instant check for user desktop files
            if (GLib.file_test(`${home}/.local/share/applications/${cleanId}.desktop`, GLib.FileTest.EXISTS)) {
                return true;
            }

            // 4. In-memory check for layered rpm-ostree packages from background query
            if (this._layeredPackages && this._layeredPackages.has(cleanId)) {
                return true;
            }
        } catch (e) {
            console.error('[SadeemDesktopHelper] _canUninstallApp error: ' + e);
        }
        return false;
    }

    _injectUninstallerItem(menu) {
        try {
            const app = menu._app || menu.sourceActor?.app || menu.sourceActor?._app;
            if (!app) return;

            const appId = app.get_id ? app.get_id() : (app.id || '');
            if (!appId) return;

            const canUninstall = this._canUninstallApp(appId);

            if (!canUninstall) {
                if (menu._sadeemUninstallItem) {
                    menu._sadeemUninstallItem.visible = false;
                }
                if (menu._sadeemUninstallSep) {
                    menu._sadeemUninstallSep.visible = false;
                }
                return;
            }

            const labelText = getUninstallLabel();

            if (menu._sadeemUninstallItem) {
                if (menu._sadeemUninstallItem.label) {
                    menu._sadeemUninstallItem.label.text = labelText;
                }
                menu._sadeemUninstallItem.visible = true;
                if (menu._sadeemUninstallSep) {
                    menu._sadeemUninstallSep.visible = true;
                }
                return;
            }

            // Create separator and uninstaller action item
            const sep = new PopupMenu.PopupSeparatorMenuItem();
            menu.addMenuItem(sep);

            const item = menu.addAction(labelText, () => {
                try {
                    if (typeof menu.closeMenus === 'function') {
                        menu.closeMenus();
                    } else {
                        menu.close();
                    }
                } catch (ce) {}
                try {
                    GLib.spawn_command_line_async(`sadeem-uninstaller ${GLib.shell_quote(appId)}`);
                } catch (err) {
                    console.error('[SadeemDesktopHelper] Failed to launch uninstaller: ' + err);
                }
            });

            const trashIcon = new St.Icon({
                icon_name: 'user-trash-symbolic',
                style_class: 'popup-menu-icon',
            });

            try {
                item.insert_child_at_index(trashIcon, 0);
            } catch (e) {
                item.add_child(trashIcon);
            }

            item.add_style_class_name('destructive-action');
            item.style = 'color: #e01b24;';
            trashIcon.style = 'color: #e01b24;';

            menu._sadeemUninstallItem = item;
            menu._sadeemUninstallSep = sep;
        } catch (err) {
            console.error('[SadeemDesktopHelper] Error in _injectUninstallerItem: ' + err);
        }
    }
}
