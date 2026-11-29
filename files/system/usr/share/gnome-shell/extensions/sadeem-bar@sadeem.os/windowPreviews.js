// windowPreviews.js - Live Clutter.Clone window preview popup with Windows-like glide, independent close & zero background clones
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { computePreviewCloneSize } from './barUtils.js';

function isArabicUi() {
    try {
        if (Clutter.get_default_text_direction() === Clutter.TextDirection.RTL)
            return true;
        const langs = GLib.get_language_names?.() || [];
        return langs.some((l) => typeof l === 'string' && l.toLowerCase().startsWith('ar'));
    } catch (_e) {
        return false;
    }
}

export class WindowPreviewPopup {
    constructor({ settings, onStateChanged = null } = {}) {
        this._settings = settings || null;
        this._onStateChanged = onStateChanged;
        this._signals = [];
        this._showTimerId = 0;
        this._hideTimerId = 0;
        this._isOpen = false;
        this._activeBtn = null;
        this._currentApp = null;
        this._currentWindows = [];
        this._windowsProvider = null;
        this._monitorIndex = 0;
        this._position = 'bottom';
        this._destroyed = false;

        this._ifaceSettings = null;
        try {
            this._ifaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        } catch (_e) {}

        this._cardsBox = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-preview-cards-row',
            reactive: true,
            x_expand: false,
            y_expand: false,
        });

        this._scrollView = new St.ScrollView({
            style_class: 'sadeem-bar-preview-scroll',
            overlay_scrollbars: true,
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.NEVER,
            enable_mouse_scrolling: true,
            x_expand: false,
            y_expand: false,
            child: this._cardsBox,
        });
        this._scrollView.clip_to_allocation = true;

        this._popup = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-preview-popup',
            reactive: true,
            track_hover: true,
            visible: false,
        });
        this._popup.add_child(this._scrollView);

        Main.uiGroup?.add_child(this._popup);
        this._bindSignals();
        this._syncTheme();
    }

    get isOpen() {
        return Boolean(this._isOpen && this._popup && !this._popup.is_destroyed?.() && this._popup.visible);
    }

    _isDarkMode() {
        if (!this._ifaceSettings)
            return true;
        try {
            return this._ifaceSettings.get_string('color-scheme') === 'prefer-dark';
        } catch (_e) {
            return true;
        }
    }

    _syncTheme() {
        if (!this._popup || this._popup.is_destroyed?.())
            return;
        if (this._isDarkMode())
            this._popup.remove_style_class_name('sadeem-bar-preview-popup-light');
        else
            this._popup.add_style_class_name('sadeem-bar-preview-popup-light');
    }

    _bindSignals() {
        if (this._ifaceSettings) {
            const csId = this._ifaceSettings.connect('changed::color-scheme', () => this._syncTheme());
            this._signals.push({ obj: this._ifaceSettings, id: csId });
        }
        const hovId = this._popup.connect('notify::hover', () => {
            if (this._destroyed)
                return;
            if (this._popup.hover) {
                this._cancelHideTimer();
                if (!this._isOpen && this._popup.visible) {
                    this._isOpen = true;
                    this._popup.remove_all_transitions?.();
                    this._popup.ease({
                        opacity: 255,
                        translation_y: 0,
                        duration: 100,
                        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    });
                }
            } else if (!this._activeBtn?.hover) {
                this.scheduleHide();
            }
        });
        const scId = this._scrollView.connect('scroll-event', (_sv, ev) => {
            const hAdj = this._scrollView?.hadjustment;
            if (!hAdj || hAdj.upper <= hAdj.page_size)
                return Clutter.EVENT_PROPAGATE;
            const dir = ev.get_scroll_direction?.();
            let delta = 0;
            if (dir === Clutter.ScrollDirection.UP || dir === Clutter.ScrollDirection.LEFT)
                delta = -72;
            else if (dir === Clutter.ScrollDirection.DOWN || dir === Clutter.ScrollDirection.RIGHT)
                delta = 72;
            else if (dir === Clutter.ScrollDirection.SMOOTH) {
                const [sdx, sdy] = ev.get_scroll_delta?.() || [0, 0];
                delta = (Math.abs(sdy) >= Math.abs(sdx) ? sdy : sdx) * 72;
            }
            if (delta === 0)
                return Clutter.EVENT_PROPAGATE;
            const maxVal = Math.max(hAdj.lower, hAdj.upper - hAdj.page_size);
            hAdj.value = Math.max(hAdj.lower, Math.min(maxVal, hAdj.value + delta));
            return Clutter.EVENT_STOP;
        });
        this._signals.push(
            { obj: this._popup, id: hovId },
            { obj: this._scrollView, id: scId },
        );
    }

    _getMonitor(monitorIndex) {
        const lm = Main.layoutManager;
        if (!lm)
            return null;
        if (Array.isArray(lm.monitors) && monitorIndex >= 0 && monitorIndex < lm.monitors.length)
            return lm.monitors[monitorIndex] || lm.primaryMonitor;
        return lm.primaryMonitor || null;
    }

    _cancelShowTimer() {
        if (this._showTimerId) {
            try {
                GLib.source_remove(this._showTimerId);
            } catch (_e) {}
            this._showTimerId = 0;
        }
    }

    _cancelHideTimer() {
        if (this._hideTimerId) {
            try {
                GLib.source_remove(this._hideTimerId);
            } catch (_e) {}
            this._hideTimerId = 0;
        }
    }

    _notifyState(isOpen) {
        if (typeof this._onStateChanged === 'function') {
            try {
                this._onStateChanged(Boolean(isOpen));
            } catch (_e) {}
        }
    }

    _resolveWindows(windowsOrProvider) {
        try {
            const list = typeof windowsOrProvider === 'function' ? windowsOrProvider() : windowsOrProvider;
            return Array.isArray(list) ? list.filter((w) => w && !w.is_skip_taskbar?.()) : [];
        } catch (_e) {
            return [];
        }
    }

    _closeWindowAndUpdate(win) {
        if (this._destroyed || !win)
            return;
        try {
            const ts = global.get_current_time ? global.get_current_time() : 0;
            win.delete(ts);
        } catch (_e) {}

        const remaining = this._currentWindows.filter((w) => w && w !== win);
        if (remaining.length === 0) {
            this.hideImmediate();
            return;
        }
        this._currentWindows = remaining;
        if (this._activeBtn && this._currentApp && !this._activeBtn.is_destroyed?.() && this._activeBtn.mapped) {
            this._renderAndPosition(this._activeBtn, this._currentApp, remaining, this._monitorIndex, this._position);
        } else {
            this.hideImmediate();
        }
    }

    _buildWindowCard(app, win, focusWin, minLabelText) {
        const isFocused = Boolean(focusWin && win === focusWin);
        // Card container MUST stay St.BoxLayout (never St.Button) so inner close St.Button works independently
        const card = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: isFocused
                ? 'sadeem-bar-preview-card sadeem-bar-preview-card-focused'
                : 'sadeem-bar-preview-card',
            reactive: true,
            track_hover: true,
        });

        // 1. Header: 16px app icon + ellipsized title + independent 24x24 circular close St.Button
        const header = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-preview-header',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const iconSlot = new St.Bin({
            style: 'width: 16px; height: 16px;',
            y_align: Clutter.ActorAlign.CENTER,
            child: app.create_icon_texture(16),
        });

        const rawTitle = win.get_title?.() || app.get_name?.() || '';
        const titleLbl = new St.Label({
            text: String(rawTitle),
            style_class: 'sadeem-bar-preview-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        if (titleLbl.clutter_text)
            titleLbl.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        const closeBtn = new St.Button({
            style_class: 'sadeem-bar-preview-close',
            reactive: true,
            track_hover: true,
            can_focus: true,
            button_mask: St.ButtonMask.ONE,
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({
                icon_name: 'window-close-symbolic',
                icon_size: 14,
                reactive: false,
            }),
        });
        closeBtn.connect('clicked', () => {
            this._closeWindowAndUpdate(win);
        });

        header.add_child(iconSlot);
        header.add_child(titleLbl);
        header.add_child(closeBtn);
        card.add_child(header);

        // 2. Thumbnail slot (max 220x132, centered live Clutter.Clone or clean fallback for minimized)
        const thumbBox = new St.Bin({
            style_class: 'sadeem-bar-preview-thumb',
            style: 'width: 220px; height: 132px;',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const winActor = !win.minimized ? win.get_compositor_private?.() : null;
        const rect = win.get_frame_rect?.();
        const srcW = (rect && rect.width > 0) ? rect.width : (winActor?.width || 0);
        const srcH = (rect && rect.height > 0) ? rect.height : (winActor?.height || 0);

        if (winActor && srcW > 0 && srcH > 0) {
            const sz = computePreviewCloneSize(srcW, srcH, 220, 132);
            const cloneWrap = new St.Bin({
                style: `width: ${sz.width}px; height: ${sz.height}px;`,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                child: new Clutter.Clone({
                    source: winActor,
                    width: sz.width,
                    height: sz.height,
                }),
            });
            cloneWrap.clip_to_allocation = true;
            thumbBox.set_child(cloneWrap);
        } else {
            const fallbackBox = new St.BoxLayout({
                orientation: Clutter.Orientation.VERTICAL,
                style_class: 'sadeem-bar-preview-fallback',
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });
            fallbackBox.add_child(new St.Bin({
                x_align: Clutter.ActorAlign.CENTER,
                child: app.create_icon_texture(56),
            }));
            if (win.minimized) {
                fallbackBox.add_child(new St.Label({
                    text: minLabelText,
                    style_class: 'sadeem-bar-preview-min-badge',
                    x_align: Clutter.ActorAlign.CENTER,
                }));
            }
            thumbBox.set_child(fallbackBox);
        }

        card.add_child(thumbBox);

        const isFromCloseBtn = (ev) => {
            const src = ev.get_source?.();
            return Boolean(src && (src === closeBtn || closeBtn.contains?.(src)));
        };

        card.connect('button-press-event', (_c, ev) => {
            if (isFromCloseBtn(ev))
                return Clutter.EVENT_PROPAGATE;
            if ((ev.get_button?.() || 1) === 2) {
                this._closeWindowAndUpdate(win);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        card.connect('button-release-event', (_c, ev) => {
            if (isFromCloseBtn(ev))
                return Clutter.EVENT_PROPAGATE;
            if ((ev.get_button?.() || 1) === 1) {
                try {
                    Main.activateWindow(win);
                } catch (_e) {}
                this.hideImmediate();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        return card;
    }

    _renderAndPosition(anchorActor, app, windows, monitorIndex, position) {
        if (this._destroyed || !this._popup || !anchorActor || anchorActor.is_destroyed?.() || !anchorActor.mapped) {
            this.hideImmediate();
            return;
        }
        const wins = Array.isArray(windows) ? windows : [];
        if (wins.length === 0) {
            this.hideImmediate();
            return;
        }

        const wasOpen = Boolean(this._isOpen && this._popup.visible);
        let startX = 0;
        let startY = 0;
        if (wasOpen)
            [startX, startY] = this._popup.get_position();

        this._syncTheme();
        this._activeBtn = anchorActor;
        this._currentApp = app;
        this._currentWindows = wins;
        this._monitorIndex = Number.isInteger(monitorIndex) ? monitorIndex : (Main.layoutManager?.primaryIndex ?? 0);
        this._position = position === 'top' ? 'top' : 'bottom';

        this._popup.remove_all_transitions?.();
        this._cardsBox.remove_all_transitions?.();
        this._popup.set_text_direction(Clutter.get_default_text_direction());
        this._cardsBox.destroy_all_children();

        const focusWin = global.display?.focus_window || null;
        const minLabelText = isArabicUi() ? 'مصغّرة' : 'Minimized';
        for (const win of wins)
            this._cardsBox.add_child(this._buildWindowCard(app, win, focusWin, minLabelText));

        const mon = this._getMonitor(this._monitorIndex);
        const needScroll = wins.length > 5;
        this._scrollView.hscrollbar_policy = needScroll ? St.PolicyType.AUTOMATIC : St.PolicyType.NEVER;
        const maxViewportW = mon ? Math.max(280, mon.width - 40) : 1180;
        const capW = Math.min(maxViewportW, 5 * 246);
        if (needScroll)
            this._scrollView.set_style(`max-width: ${capW}px; width: ${capW}px;`);
        else if (mon)
            this._scrollView.set_style(`max-width: ${maxViewportW}px;`);
        else
            this._scrollView.set_style('');

        this._popup.show();
        try {
            Main.uiGroup?.set_child_above_sibling(this._popup, null);
        } catch (_e) {}

        const [, , rawNatW, rawNatH] = this._popup.get_preferred_size();
        const natW = Math.max(240, Math.round(rawNatW));
        const natH = Math.max(160, Math.round(rawNatH));
        const [ax, ay] = anchorActor.get_transformed_position();
        const [aw, ah] = anchorActor.get_transformed_size();

        let targetX = Math.round(ax + (aw - natW) / 2);
        let targetY = this._position === 'top'
            ? Math.round(ay + ah + 8)
            : Math.round(ay - natH - 8);

        if (mon) {
            const minX = mon.x + 8;
            const maxX = Math.max(minX, mon.x + mon.width - natW - 8);
            const minY = mon.y + 8;
            const maxY = Math.max(minY, mon.y + mon.height - natH - 8);
            targetX = Math.max(minX, Math.min(targetX, maxX));
            targetY = Math.max(minY, Math.min(targetY, maxY));
        }

        this._isOpen = true;

        if (wasOpen) {
            // Smooth Windows-like glide + crossfade along the bar on app-to-app handoff
            this._popup.set_position(startX, startY);
            this._popup.opacity = 255;
            this._popup.translation_y = 0;
            this._popup.ease({
                x: targetX,
                y: targetY,
                duration: 180,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
            this._cardsBox.opacity = 130;
            this._cardsBox.ease({
                opacity: 255,
                duration: 140,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        } else {
            this._cardsBox.opacity = 255;
            this._popup.set_position(targetX, targetY);
            this._popup.opacity = 0;
            this._popup.translation_y = this._position === 'top' ? -8 : 8;
            this._popup.ease({
                opacity: 255,
                translation_y: 0,
                duration: 150,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
            this._notifyState(true);
        }
    }

    _animateHide() {
        if (this._destroyed || !this._popup || this._popup.is_destroyed?.())
            return;
        this._isOpen = false;

        this._popup.remove_all_transitions?.();
        const hideOffset = this._position === 'top' ? -6 : 6;
        this._popup.ease({
            opacity: 0,
            translation_y: hideOffset,
            duration: 120,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                if (this._destroyed || this._isOpen)
                    return;
                this._activeBtn = null;
                this._currentApp = null;
                this._currentWindows = [];
                this._windowsProvider = null;
                try {
                    this._popup.hide();
                    this._popup.translation_y = 0;
                    this._cardsBox?.destroy_all_children();
                } catch (_e) {}
                this._notifyState(false);
            },
        });
    }

    scheduleShow(anchorActor, app, windowsOrProvider, monitorIndex = 0, position = 'bottom') {
        if (this._destroyed || !anchorActor || !app)
            return;
        this._cancelHideTimer();

        if (!this._isOpen && this._popup?.visible) {
            // Re-entered during smooth fade-out: recover seamlessly into open glide state
            this._popup.remove_all_transitions?.();
            this._popup.opacity = 255;
            this._popup.translation_y = 0;
            this._isOpen = true;
        }

        if (this._isOpen && this._activeBtn === anchorActor)
            return;

        // 45ms quick stability delay when already open across open apps; 260ms initial hover delay when closed
        const delayMs = this._isOpen ? 45 : 260;
        this._cancelShowTimer();
        this._showTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            this._showTimerId = 0;
            if (this._destroyed || !anchorActor || anchorActor.is_destroyed?.() || !anchorActor.hover || !anchorActor.mapped)
                return GLib.SOURCE_REMOVE;
            this._windowsProvider = typeof windowsOrProvider === 'function' ? windowsOrProvider : null;
            const wins = this._resolveWindows(windowsOrProvider);
            if (wins.length > 0)
                this._renderAndPosition(anchorActor, app, wins, monitorIndex, position);
            return GLib.SOURCE_REMOVE;
        });
    }

    toggleImmediate(anchorActor, app, windowsOrProvider, monitorIndex = 0, position = 'bottom') {
        if (this._destroyed || !anchorActor || !app)
            return;
        if (this._isOpen && this._activeBtn === anchorActor) {
            this.hideImmediate();
            return;
        }
        this._cancelShowTimer();
        this._cancelHideTimer();
        this._windowsProvider = typeof windowsOrProvider === 'function' ? windowsOrProvider : null;
        const wins = this._resolveWindows(windowsOrProvider);
        if (wins.length > 0)
            this._renderAndPosition(anchorActor, app, wins, monitorIndex, position);
        else
            this.hideImmediate();
    }

    scheduleHide() {
        if (this._destroyed)
            return;
        this._cancelShowTimer();
        if (this._hideTimerId || (!this._isOpen && !this._popup?.visible))
            return;
        this._hideTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 240, () => {
            this._hideTimerId = 0;
            if (this._destroyed)
                return GLib.SOURCE_REMOVE;
            if (this._popup?.hover || this._activeBtn?.hover)
                return GLib.SOURCE_REMOVE;
            this._animateHide();
            return GLib.SOURCE_REMOVE;
        });
    }

    hideImmediate() {
        this._cancelShowTimer();
        this._cancelHideTimer();
        const wasReportedOpen = Boolean(this._isOpen || this._popup?.visible);
        this._isOpen = false;
        this._activeBtn = null;
        this._currentApp = null;
        this._currentWindows = [];
        this._windowsProvider = null;

        if (this._popup && !this._popup.is_destroyed?.()) {
            try {
                this._popup.remove_all_transitions?.();
                this._popup.translation_y = 0;
                this._popup.opacity = 255;
                this._popup.hide();
            } catch (_e) {}
        }
        if (this._cardsBox && !this._cardsBox.is_destroyed?.()) {
            try {
                this._cardsBox.remove_all_transitions?.();
                // Immediately release all live Clutter.Clone actors on hide
                this._cardsBox.destroy_all_children();
            } catch (_e) {}
        }
        if (wasReportedOpen)
            this._notifyState(false);
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this.hideImmediate();

        for (const item of this._signals) {
            try {
                if (item.obj && item.id)
                    item.obj.disconnect(item.id);
            } catch (_e) {}
        }
        this._signals = [];

        if (this._popup) {
            try {
                this._popup.destroy();
            } catch (_e) {}
            this._popup = null;
        }
        this._scrollView = null;
        this._cardsBox = null;
        this._ifaceSettings = null;
        this._settings = null;
    }
}
