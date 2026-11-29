// intellihide.js - Window-aware Intellihide with unified pointer zone, trigger gating & zero idle overhead
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {
    computeEffectivePosition,
    doesRectOverlapBar,
} from './barUtils.js';

export function isWindowMaximized(win) {
    if (!win)
        return false;
    try {
        // Mutter 50/51 uses is_maximized(); keep fallbacks for GNOME 48-49
        if (typeof win.is_maximized === 'function')
            return Boolean(win.is_maximized());
        if (typeof win.get_maximized === 'function')
            return Boolean(win.get_maximized() & (Meta.MaximizeFlags.HORIZONTAL | Meta.MaximizeFlags.VERTICAL));
        return Boolean(win.maximized_horizontally && win.maximized_vertically);
    } catch (_e) {
        return false;
    }
}

export class IntellihideController {
    constructor({ settings, barContainer, panelManager, appIcons, windowPreviews = null, monitorIndex = null }) {
        this._settings = settings;
        this._barContainer = barContainer;
        this._panelManager = panelManager;
        this._appIcons = appIcons;
        this._windowPreviews = windowPreviews || null;
        this._monitorIndex = Number.isInteger(monitorIndex)
            ? monitorIndex
            : (Main.layoutManager?.primaryIndex ?? 0);

        this._signals = [];
        this._wsSignals = new Map();
        this._focusWinSignals = { win: null, ids: [] };
        this._evalTimerId = 0;
        this._leaveGraceTimerId = 0;
        this._pointerPollId = 0;
        this._triggerRestoreTimerId = 0;
        this._revealedUntilUs = 0;
        this._hasEvaluated = false;

        this._visMode = this._settings.get_string('visibility-mode');
        this._dynOpacity = this._settings.get_boolean('dynamic-opacity');
        this._barHovered = false;
        this._triggerHovered = false;
        this._currentHidden = false;
        this._currentNear = false;
        this._triggerDestroyId = 0;
        this._destroyed = false;

        // 3px Wayland-safe edge trigger shown ONLY while bar is hidden so bar clicks are never intercepted
        this._trigger = new St.Widget({
            name: 'sadeemBarEdgeTrigger',
            style_class: 'sadeem-bar-edge-trigger',
            reactive: true,
            track_hover: true,
            opacity: 0,
            visible: false,
        });
        Main.layoutManager?.addChrome(this._trigger, {
            affectsStruts: false,
            trackFullscreen: true,
        });
        this._triggerDestroyId = this._trigger.connect('destroy', () => {
            this._triggerDestroyId = 0;
            this._destroyed = true;
            this._stopPointerPoll();
            this._cancelLeaveGrace();
            this._cancelTriggerRestore();
            if (this._evalTimerId) {
                try {
                    GLib.source_remove(this._evalTimerId);
                } catch (_e) {}
                this._evalTimerId = 0;
            }
            this._trigger = null;
        });

        this._connectSignals();
        this.update(true);
    }

    _isAlive() {
        return !this._destroyed &&
            Boolean(this._trigger && !this._trigger.is_destroyed?.()) &&
            Boolean(this._barContainer && !this._barContainer._destroyed && !this._barContainer.chromeActor?.is_destroyed?.());
    }

    _isIdleDisabled() {
        return this._visMode === 'always' && !this._dynOpacity;
    }

    _connectObj(obj, signal, handler) {
        if (!obj || typeof obj.connect !== 'function')
            return;
        const id = obj.connect(signal, handler);
        this._signals.push({ obj, id });
    }

    _clearFocusWinSignals() {
        const { win, ids } = this._focusWinSignals;
        if (win && ids.length > 0) {
            for (const id of ids) {
                try {
                    win.disconnect(id);
                } catch (_e) {}
            }
        }
        this._focusWinSignals = { win: null, ids: [] };
    }

    _watchFocusWindow() {
        this._clearFocusWinSignals();
        if (this._isIdleDisabled())
            return;
        const win = global.display?.focus_window;
        if (!win)
            return;
        const ids = [];
        try {
            ids.push(win.connect('position-changed', () => {
                if (!this._isIdleDisabled())
                    this._scheduleEval();
            }));
            ids.push(win.connect('size-changed', () => {
                if (!this._isIdleDisabled())
                    this._scheduleEval();
            }));
        } catch (_e) {}
        this._focusWinSignals = { win, ids };
    }

    _watchWorkspace(ws) {
        if (!ws || this._wsSignals.has(ws))
            return;
        const addId = ws.connect('window-added', () => this._scheduleEval());
        const remId = ws.connect('window-removed', () => this._scheduleEval());
        this._wsSignals.set(ws, [addId, remId]);
    }

    _unwatchWorkspace(ws) {
        const ids = this._wsSignals.get(ws);
        if (ws && ids) {
            for (const id of ids) {
                try {
                    ws.disconnect(id);
                } catch (_e) {}
            }
        }
        this._wsSignals.delete(ws);
    }

    _getMonitor() {
        const lm = Main.layoutManager;
        if (!lm)
            return null;
        if (Array.isArray(lm.monitors) && this._monitorIndex >= 0 && this._monitorIndex < lm.monitors.length)
            return lm.monitors[this._monitorIndex] || lm.primaryMonitor;
        return lm.primaryMonitor || null;
    }

    _isPointerInRevealBand() {
        if (typeof global.get_pointer !== 'function')
            return false;
        const mon = this._getMonitor();
        if (!mon)
            return false;
        const [px, py] = global.get_pointer();
        if (px < mon.x || px > mon.x + mon.width)
            return false;
        if (py < mon.y || py > mon.y + mon.height)
            return false;
        const barRect = this._barContainer?.getRestingBarRect?.();
        const outerHeight = barRect?.height || 56;
        const effPos = barRect?.position || computeEffectivePosition(
            this._settings.get_string('layout-mode'),
            this._settings.get_string('position'),
        );
        if (effPos === 'top')
            return py <= (mon.y + outerHeight + 14);
        return py >= (mon.y + mon.height - (outerHeight + 14));
    }

    _isPointerInBarZone() {
        return this._isPointerInRevealBand();
    }

    _startPointerPoll() {
        if (!this._isAlive() || this._pointerPollId || this._visMode === 'always' || this._currentHidden)
            return;
        this._pointerPollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
            if (!this._isAlive() || this._visMode === 'always' || this._currentHidden) {
                this._pointerPollId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this._evaluate();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopPointerPoll() {
        if (this._pointerPollId) {
            try {
                GLib.source_remove(this._pointerPollId);
            } catch (_e) {}
            this._pointerPollId = 0;
        }
    }

    _cancelTriggerRestore() {
        if (this._triggerRestoreTimerId) {
            try {
                GLib.source_remove(this._triggerRestoreTimerId);
            } catch (_e) {}
            this._triggerRestoreTimerId = 0;
        }
    }

    _syncTriggerState(immediate = false) {
        if (!this._isAlive()) {
            this._cancelTriggerRestore();
            return;
        }
        const mon = this._getMonitor();
        // Show trigger ONLY when bar is currently hidden in an autohide/dodge mode and monitor is NOT fullscreen
        if (!mon || Boolean(mon.inFullscreen) || this._visMode === 'always' || !this._currentHidden) {
            this._cancelTriggerRestore();
            this._trigger.visible = false;
            return;
        }

        const applyTrigger = () => {
            if (!this._isAlive() || this._visMode === 'always' || !this._currentHidden)
                return;
            const curMon = this._getMonitor();
            if (!curMon || Boolean(curMon.inFullscreen)) {
                this._trigger.visible = false;
                return;
            }
            const layoutMode = this._settings.get_string('layout-mode');
            const effPos = computeEffectivePosition(layoutMode, this._settings.get_string('position'));
            const trigY = effPos === 'top' ? curMon.y : curMon.y + curMon.height - 3;

            this._trigger.set_position(curMon.x, trigY);
            this._trigger.set_size(curMon.width, 3);
            this._trigger.visible = true;
        };

        this._cancelTriggerRestore();
        if (immediate) {
            applyTrigger();
            return;
        }

        // Delay edge trigger reveal by 200ms until 180ms slide-down completes so crossing pointer does not bounce bar back
        this._triggerRestoreTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            this._triggerRestoreTimerId = 0;
            applyTrigger();
            return GLib.SOURCE_REMOVE;
        });
    }

    _connectSignals() {
        const onHoverChanged = () => {
            if (!this._isAlive() || this._visMode === 'always')
                return;
            if (Boolean(this._getMonitor()?.inFullscreen)) {
                this._barHovered = false;
                this._triggerHovered = false;
                this._syncTriggerState(true);
                return;
            }
            const appsH = Boolean(this._barContainer?.appsIslandActor?.hover);
            const sysH = Boolean(this._barContainer?.systemIslandActor?.hover);
            this._barHovered = appsH || sysH;
            this._triggerHovered = Boolean(this._trigger?.hover);

            if (this._barHovered || this._triggerHovered || (!this._currentHidden && this._isPointerInRevealBand())) {
                this._cancelLeaveGrace();
                this._evaluate();
            } else if (!this._currentHidden) {
                this._scheduleLeaveGrace();
            }
        };

        this._connectObj(this._trigger, 'notify::hover', onHoverChanged);
        this._connectObj(this._barContainer?.appsIslandActor, 'notify::hover', onHoverChanged);
        this._connectObj(this._barContainer?.systemIslandActor, 'notify::hover', onHoverChanged);

        if (global.display) {
            this._connectObj(global.display, 'notify::focus-window', () => {
                if (this._isIdleDisabled())
                    return;
                this._watchFocusWindow();
                this._scheduleEval();
            });
            this._connectObj(global.display, 'window-created', () => {
                if (!this._isIdleDisabled())
                    this._scheduleEval();
            });
            this._connectObj(global.display, 'restacked', () => {
                if (!this._isIdleDisabled())
                    this._scheduleEval();
            });
            this._connectObj(global.display, 'in-fullscreen-changed', () => {
                this._evaluate(true);
            });
        }

        if (global.window_manager) {
            this._connectObj(global.window_manager, 'size-change', () => {
                if (!this._isIdleDisabled())
                    this._scheduleEval();
            });
            this._connectObj(global.window_manager, 'minimize', () => {
                if (!this._isIdleDisabled())
                    this._scheduleEval();
            });
            this._connectObj(global.window_manager, 'unminimize', () => {
                if (!this._isIdleDisabled())
                    this._scheduleEval();
            });
        }

        const wsMgr = global.workspace_manager;
        if (wsMgr) {
            const count = wsMgr.get_n_workspaces?.() || 0;
            for (let i = 0; i < count; i++)
                this._watchWorkspace(wsMgr.get_workspace_by_index(i));

            this._connectObj(wsMgr, 'active-workspace-changed', () => {
                if (!this._isIdleDisabled())
                    this._scheduleEval();
            });
            this._connectObj(wsMgr, 'workspace-added', (_m, idx) => {
                this._watchWorkspace(wsMgr.get_workspace_by_index(idx));
                if (!this._isIdleDisabled())
                    this._scheduleEval();
            });
            this._connectObj(wsMgr, 'workspace-removed', () => {
                const active = new Set();
                const n = wsMgr.get_n_workspaces?.() || 0;
                for (let i = 0; i < n; i++)
                    active.add(wsMgr.get_workspace_by_index(i));
                for (const ws of [...this._wsSignals.keys()]) {
                    if (!active.has(ws))
                        this._unwatchWorkspace(ws);
                }
                if (!this._isIdleDisabled())
                    this._scheduleEval();
            });
        }

        if (Main.layoutManager)
            this._connectObj(Main.layoutManager, 'monitors-changed', () => this.update(true));

        if (Main.overview) {
            this._connectObj(Main.overview, 'showing', () => {
                if (!this._isIdleDisabled())
                    this._evaluate();
            });
            this._connectObj(Main.overview, 'hiding', () => {
                if (!this._isIdleDisabled())
                    this._scheduleEval();
            });
            this._connectObj(Main.overview, 'hidden', () => {
                if (!this._isIdleDisabled())
                    this._scheduleEval();
            });
        }

        this._watchFocusWindow();
    }

    _cancelLeaveGrace() {
        if (this._leaveGraceTimerId) {
            try {
                GLib.source_remove(this._leaveGraceTimerId);
            } catch (_e) {}
            this._leaveGraceTimerId = 0;
        }
    }

    _scheduleLeaveGrace() {
        if (this._leaveGraceTimerId || this._destroyed || this._currentHidden)
            return;
        this._leaveGraceTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            this._leaveGraceTimerId = 0;
            if (!this._destroyed)
                this._evaluate(true);
            return GLib.SOURCE_REMOVE;
        });
    }

    _scheduleEval() {
        if (!this._isAlive() || this._isIdleDisabled() || this._evalTimerId)
            return;
        this._evalTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
            this._evalTimerId = 0;
            if (this._isAlive())
                this._evaluate();
            return GLib.SOURCE_REMOVE;
        });
    }

    _collectInterestingWindows() {
        const ws = global.workspace_manager?.get_active_workspace?.();
        if (!ws)
            return [];
        return ws.list_windows().filter((w) => {
            if (!w || w.minimized || w.is_skip_taskbar?.())
                return false;
            if (w.showing_on_its_workspace?.() === false)
                return false;
            if (typeof w.get_monitor === 'function' && w.get_monitor() !== this._monitorIndex)
                return false;
            const wt = w.get_window_type?.();
            if (wt === Meta.WindowType.DESKTOP || wt === Meta.WindowType.DOCK)
                return false;
            return true;
        });
    }

    _evaluate(allowHideNow = false) {
        if (!this._isAlive())
            return;

        const isInitialEval = !this._hasEvaluated;
        this._hasEvaluated = true;

        if (this._isIdleDisabled()) {
            this._stopPointerPoll();
            this._cancelLeaveGrace();
            if (this._currentNear) {
                this._currentNear = false;
                this._barContainer?.setWindowNear?.(false);
            }
            if (this._currentHidden) {
                this._currentHidden = false;
                this._barContainer?.setHiddenState?.(false);
            }
            this._syncTriggerState(true);
            return;
        }

        const visMode = this._visMode;
        const dynOpacity = this._dynOpacity;
        const barRect = this._barContainer?.getRestingBarRect?.();
        const interesting = this._collectInterestingWindows();

        const hasMaximized = interesting.some((w) => isWindowMaximized(w));
        const isWindowNear = dynOpacity && (
            hasMaximized ||
            Boolean(barRect && interesting.some((w) => doesRectOverlapBar(w.get_frame_rect?.(), barRect, 6)))
        );

        let windowWantsHide = false;
        if (visMode === 'autohide') {
            windowWantsHide = true;
        } else if (visMode === 'dodge-maximized') {
            windowWantsHide = hasMaximized;
        } else if (visMode === 'dodge-active') {
            const focusWin = global.display?.focus_window;
            if (focusWin && interesting.includes(focusWin)) {
                windowWantsHide = isWindowMaximized(focusWin) ||
                    Boolean(barRect && doesRectOverlapBar(focusWin.get_frame_rect?.(), barRect, 0));
            }
        }

        const mon = this._getMonitor();
        const inFullscreen = Boolean(mon?.inFullscreen);
        const overviewOpen = Boolean(Main.overview?.visible);
        const menuOpen = Boolean(
            this._panelManager?.hasOpenMenus?.() ||
            this._appIcons?.hasOpenMenus?.() ||
            this._windowPreviews?.isOpen
        );
        const pointerInBand = visMode !== 'always' && !inFullscreen && (
            this._barHovered ||
            this._triggerHovered ||
            (!this._currentHidden && this._isPointerInRevealBand())
        );
        const nowUs = GLib.get_monotonic_time();
        const inRevealHold = !inFullscreen && !this._currentHidden && (nowUs < this._revealedUntilUs);
        const shouldHide = (visMode !== 'always') && (
            inFullscreen ||
            (windowWantsHide && !overviewOpen && !menuOpen && !pointerInBand && !inRevealHold)
        );

        if (isWindowNear !== this._currentNear) {
            this._currentNear = isWindowNear;
            this._barContainer?.setWindowNear?.(isWindowNear);
        }

        if (!shouldHide)
            this._cancelLeaveGrace();

        if (shouldHide !== this._currentHidden) {
            if (shouldHide) {
                if (!inFullscreen && this._leaveGraceTimerId)
                    return;
                if (!allowHideNow && !inFullscreen) {
                    this._scheduleLeaveGrace();
                    return;
                }
            } else {
                this._revealedUntilUs = nowUs + 400000;
            }
            this._currentHidden = shouldHide;
            this._barContainer?.setHiddenState?.(shouldHide);
            this._syncTriggerState(isInitialEval || inFullscreen);
        } else if (inFullscreen) {
            this._syncTriggerState(true);
        } else if (this._currentHidden && !this._triggerRestoreTimerId && !this._trigger?.visible) {
            this._syncTriggerState(true);
        }

        if (visMode !== 'always' && !this._currentHidden)
            this._startPointerPoll();
        else
            this._stopPointerPoll();
    }

    onMenuStateChanged(isOpen) {
        if (this._destroyed || this._isIdleDisabled())
            return;
        if (isOpen) {
            this._cancelLeaveGrace();
            this._evaluate();
        } else {
            this._scheduleLeaveGrace();
        }
    }

    update(immediate = false) {
        if (this._destroyed)
            return;
        this._visMode = this._settings.get_string('visibility-mode');
        this._dynOpacity = this._settings.get_boolean('dynamic-opacity');
        this._barContainer?.setVisibilityMode?.(this._visMode);
        this._watchFocusWindow();

        if (this._visMode === 'always' || immediate) {
            this._cancelLeaveGrace();
            this._evaluate(immediate);
        } else {
            this._syncTriggerState(true);
            this._scheduleEval();
        }
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        this._stopPointerPoll();
        this._cancelLeaveGrace();
        this._cancelTriggerRestore();
        if (this._evalTimerId) {
            try {
                GLib.source_remove(this._evalTimerId);
            } catch (_e) {}
            this._evalTimerId = 0;
        }

        this._clearFocusWinSignals();

        for (const ws of [...this._wsSignals.keys()])
            this._unwatchWorkspace(ws);
        this._wsSignals.clear();

        for (const item of this._signals) {
            try {
                if (item.obj && item.id)
                    item.obj.disconnect(item.id);
            } catch (_e) {}
        }
        this._signals = [];

        if (this._trigger) {
            if (this._triggerDestroyId && !this._trigger.is_destroyed?.()) {
                try {
                    this._trigger.disconnect(this._triggerDestroyId);
                } catch (_e) {}
            }
            this._triggerDestroyId = 0;
            try {
                Main.layoutManager?.removeChrome(this._trigger);
            } catch (_e) {}
            try {
                if (!this._trigger.is_destroyed?.())
                    this._trigger.destroy();
            } catch (_e) {}
            this._trigger = null;
        }
    }
}
