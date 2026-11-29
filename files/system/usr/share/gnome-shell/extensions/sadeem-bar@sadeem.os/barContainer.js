// barContainer.js - Full-width St.Bin chrome wrapper (struts in all modes), inner _rootRow centering & separator tracking
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {
    computeBarGeometrySpecs,
    computeCornerRadius,
    computeEdgeMargin,
    computeEffectiveOpacity,
    computeEffectivePosition,
    computeInnerButtonRadius,
    computeOuterPadding,
    computeSurfaceBorderCss,
} from './barUtils.js';

export {
    computeBarGeometrySpecs,
    computeCornerRadius,
    computeEdgeMargin,
    computeEffectiveOpacity,
    computeEffectivePosition,
    computeInnerButtonRadius,
    computeOuterPadding,
    computeSurfaceBorderCss,
};

let _sharedUnredirectRefCount = 0;

export class BarContainer {
    constructor(settings, onGeometryChanged = null, options = {}) {
        this._settings = settings;
        this._onGeometryChanged = onGeometryChanged;
        const primaryIdx = Main.layoutManager?.primaryIndex ?? 0;
        this._monitorIndex = Number.isInteger(options?.monitorIndex) ? options.monitorIndex : primaryIdx;
        this._isPrimary = options?.isPrimary !== undefined
            ? Boolean(options.isPrimary)
            : (this._monitorIndex === primaryIdx);
        this._signals = [];
        this._sysChildVisSignals = new Map();
        this._regionsIdleId = 0;
        this._startHiddenWithAnchor = false;
        this._visibilityMode = 'always';
        this._isBarHidden = false;
        this._isWindowNear = false;
        this._unredirectInhibited = false;
        this._outerHeight = 56;
        this._cachedRestingRect = null;
        this._cachedStyleCtx = null;
        this._lastRegionState = null;
        this._lastScrollUs = 0;
        this._chromeDestroyId = 0;
        this._destroyed = false;

        this._ifaceSettings = null;
        try {
            this._ifaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        } catch (_e) {}

        // Outer full-width edge-flush St.Bin chrome wrapper: MUST stay FILL in all 3 modes so Mutter measures struts reliably
        this._chrome = new St.Bin({
            name: 'sadeemBarOuterWrapper',
            style_class: 'sadeem-bar-outer',
            reactive: false,
            can_focus: false,
            y_align: Clutter.ActorAlign.FILL,
            x_align: Clutter.ActorAlign.FILL,
        });

        this._rootRow = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-row',
            reactive: false,
            x_expand: false,
            x_align: Clutter.ActorAlign.CENTER,
            y_expand: false,
        });

        this._appsIsland = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-island sadeem-bar-apps-island',
            reactive: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._startSlot = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-start-slot',
            reactive: true,
            clip_to_allocation: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._iconsHost = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-icons-host',
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._appsIsland.add_child(this._startSlot);
        this._appsIsland.add_child(this._iconsHost);

        this._panelSpacer = new St.Widget({
            x_expand: false,
            reactive: true,
        });

        this._systemIsland = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-island sadeem-bar-system-island',
            reactive: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        // 3 ordered sub-slots inside _systemIsland with clean vertical dividers between populated visible slots
        this._trayExtBox = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-system-tray sadeem-bar-tray-ext',
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._sysSep1 = new St.Widget({
            style_class: 'sadeem-bar-sys-sep',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._dateSlot = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-system-tray sadeem-bar-date-slot',
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._sysSep2 = new St.Widget({
            style_class: 'sadeem-bar-sys-sep',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._quickSettingsSlot = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-system-tray sadeem-bar-qs-slot',
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._systemIsland.add_child(this._trayExtBox);
        this._systemIsland.add_child(this._sysSep1);
        this._systemIsland.add_child(this._dateSlot);
        this._systemIsland.add_child(this._sysSep2);
        this._systemIsland.add_child(this._quickSettingsSlot);

        this._rootRow.add_child(this._appsIsland);
        this._rootRow.add_child(this._panelSpacer);
        this._rootRow.add_child(this._systemIsland);
        this._chrome.set_child(this._rootRow);

        Main.layoutManager.addChrome(this._chrome, {
            affectsStruts: true,
            trackFullscreen: true,
        });

        this._bindSignals();
    }

    get startContainer() {
        return this._startSlot;
    }

    get appsContainer() {
        return this._iconsHost;
    }

    get rootRowActor() {
        return this._rootRow;
    }

    get appsIslandActor() {
        return this._appsIsland;
    }

    get systemIslandActor() {
        return this._systemIsland;
    }

    get trayExtContainer() {
        return this._trayExtBox;
    }

    get dateContainer() {
        return this._dateSlot;
    }

    get quickSettingsContainer() {
        return this._quickSettingsSlot;
    }

    get panelTargets() {
        return {
            startContainer: this._startSlot,
            appsIsland: this._appsIsland,
            trayExtContainer: this._trayExtBox,
            dateContainer: this._dateSlot,
            quickSettingsContainer: this._quickSettingsSlot,
        };
    }

    get chromeActor() {
        return this._chrome;
    }

    _isAlive() {
        return !this._destroyed &&
            Boolean(this._chrome && !this._chrome.is_destroyed?.()) &&
            Boolean(this._rootRow && !this._rootRow.is_destroyed?.()) &&
            Boolean(this._appsIsland && !this._appsIsland.is_destroyed?.()) &&
            Boolean(this._systemIsland && !this._systemIsland.is_destroyed?.());
    }

    _getMonitor() {
        const lm = Main.layoutManager;
        if (!lm)
            return null;
        if (Array.isArray(lm.monitors) && this._monitorIndex >= 0 && this._monitorIndex < lm.monitors.length)
            return lm.monitors[this._monitorIndex] || lm.primaryMonitor;
        return lm.primaryMonitor || null;
    }

    _watchSystemChildVisibility(child) {
        if (!child || child.is_destroyed?.() || this._sysChildVisSignals.has(child))
            return;
        const visId = child.connect('notify::visible', () => this._syncSystemSeparators());
        this._sysChildVisSignals.set(child, visId);
    }

    _unwatchSystemChildVisibility(child) {
        const visId = this._sysChildVisSignals.get(child);
        if (visId && child && !child.is_destroyed?.()) {
            try {
                child.disconnect(visId);
            } catch (_e) {}
        }
        this._sysChildVisSignals.delete(child);
    }

    _bindSignals() {
        if (Main.layoutManager) {
            const monId = Main.layoutManager.connect('monitors-changed', () => this.updateLayout());
            this._signals.push({ obj: Main.layoutManager, id: monId });
        }
        if (this._ifaceSettings) {
            const csId = this._ifaceSettings.connect('changed::color-scheme', () => this._applyVisualStyle());
            this._signals.push({ obj: this._ifaceSettings, id: csId });
        }
        if (global.stage) {
            const dirId = global.stage.connect('notify::text-direction', () => this.updateLayout());
            this._signals.push({ obj: global.stage, id: dirId });
        }
        // Switch workspaces when scrolling over empty bar area or apps island (system island untouched for volume scroll)
        for (const scrollActor of [this._panelSpacer, this._appsIsland]) {
            const scId = scrollActor.connect('scroll-event', (_a, event) => this._onBarScroll(event));
            this._signals.push({ obj: scrollActor, id: scId });
        }
        for (const slot of [this._trayExtBox, this._dateSlot, this._quickSettingsSlot]) {
            for (const ch of slot.get_children?.() || [])
                this._watchSystemChildVisibility(ch);
            const addId = slot.connect('child-added', (_box, child) => {
                this._watchSystemChildVisibility(child);
                this._syncSystemSeparators();
            });
            const remId = slot.connect('child-removed', (_box, child) => {
                this._unwatchSystemChildVisibility(child);
                this._syncSystemSeparators();
            });
            this._signals.push({ obj: slot, id: addId }, { obj: slot, id: remId });
        }
        if (this._chrome) {
            this._chromeDestroyId = this._chrome.connect('destroy', () => {
                this._chromeDestroyId = 0;
                this._destroyed = true;
                if (this._regionsIdleId) {
                    try {
                        GLib.source_remove(this._regionsIdleId);
                    } catch (_e) {}
                    this._regionsIdleId = 0;
                }
                this._setUnredirectInhibited(false);
                this._chrome = null;
            });
        }
    }

    _hasVisibleChildren(box) {
        if (!box || box.is_destroyed?.())
            return false;
        const children = box.get_children?.() || [];
        return children.some((c) => c && !c.is_destroyed?.() && c.visible !== false);
    }

    _syncSystemSeparators() {
        if (!this._isAlive())
            return;
        const hasTray = this._hasVisibleChildren(this._trayExtBox);
        const hasDate = this._hasVisibleChildren(this._dateSlot);
        const hasQs = this._hasVisibleChildren(this._quickSettingsSlot);

        this._sysSep1.visible = hasTray && (hasDate || hasQs);
        this._sysSep2.visible = hasDate && hasQs;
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

    _scheduleRegionUpdate() {
        if (this._regionsIdleId) {
            try {
                GLib.source_remove(this._regionsIdleId);
            } catch (_e) {}
            this._regionsIdleId = 0;
        }
        this._regionsIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._regionsIdleId = 0;
            if (!this._isAlive())
                return GLib.SOURCE_REMOVE;

            const tracked = this._findChromeRecord();
            const affectsStruts = tracked && 'affectsStruts' in tracked ? Boolean(tracked.affectsStruts) : true;
            const [cx, cy] = this._chrome.get_position?.() || [0, 0];
            const [cw, ch] = this._chrome.get_size?.() || [0, 0];
            const prev = this._lastRegionState;
            const changed = !prev ||
                prev.x !== cx ||
                prev.y !== cy ||
                prev.width !== cw ||
                prev.height !== ch ||
                prev.affectsStruts !== affectsStruts;

            if (changed) {
                this._lastRegionState = { x: cx, y: cy, width: cw, height: ch, affectsStruts };
                try {
                    if (typeof Main.layoutManager?._queueUpdateRegions === 'function')
                        Main.layoutManager._queueUpdateRegions();
                } catch (_e) {}
            }
            if (typeof this._onGeometryChanged === 'function') {
                try {
                    this._onGeometryChanged();
                } catch (_e) {}
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _applySurfaceStylesOnly() {
        if (!this._isAlive() || !this._cachedStyleCtx)
            return;
        const c = this._cachedStyleCtx;
        const opacity = this._settings.get_double('opacity');
        const dynamicOpacity = this._settings.get_boolean('dynamic-opacity');
        const effectiveOpacity = computeEffectiveOpacity(opacity, dynamicOpacity, this._isWindowNear);
        const alpha = effectiveOpacity.toFixed(2);
        const bgColor = c.dark
            ? `rgba(30, 30, 34, ${alpha})`
            : `rgba(247, 247, 250, ${alpha})`;

        if (c.layoutMode === 'panel') {
            this._appsIsland.set_style(
                `background-color: transparent; border: none; box-shadow: none; padding: 0; border-radius: 0px; ${c.appsSpacingCss}`
            );
            this._systemIsland.set_style(
                'background-color: transparent; border: none; box-shadow: none; padding: 0; border-radius: 0px;'
            );
            this._rootRow.set_style(
                `background-color: ${bgColor}; ` +
                `${c.surfaceBorderCss} ` +
                `${c.shadowCss} ` +
                `${c.panelMaxWidthCss}` +
                `color: ${c.textColor}; ` +
                `height: ${c.barHeight}px; ` +
                `padding: 0 ${c.islandHPad}px;`
            );
        } else {
            this._rootRow.set_style(
                `background-color: transparent; border: none; box-shadow: none; padding: 0; ` +
                `spacing: 12px; height: ${c.barHeight}px; max-width: ${c.maxRowWidth}px;`
            );
            const baseIsland =
                `background-color: ${bgColor}; ` +
                `${c.surfaceBorderCss} ` +
                `${c.shadowCss} ` +
                `color: ${c.textColor}; ` +
                `height: ${c.barHeight}px;`;
            this._appsIsland.set_style(`${baseIsland} padding: 0 ${c.islandHPad}px; ${c.appsSpacingCss}`);
            this._systemIsland.set_style(`${baseIsland} padding: 0 8px;`);
        }
    }

    updateOpacityOnly() {
        if (!this._isAlive())
            return;
        if (!this._cachedStyleCtx) {
            this._applyVisualStyle();
            return;
        }
        this._applySurfaceStylesOnly();
    }

    _applyVisualStyle() {
        if (!this._isAlive())
            return;

        const layoutMode = this._settings.get_string('layout-mode');
        const position = computeEffectivePosition(layoutMode, this._settings.get_string('position'));
        const floating = this._settings.get_boolean('floating');
        const floatingMargin = this._settings.get_int('floating-margin');
        const cornerPreset = this._settings.get_string('corner-radius-preset');
        const cornerCustom = this._settings.get_int('corner-radius-custom');
        const iconSize = this._settings.get_int('icon-size');

        const { barHeight, islandHPad } = computeBarGeometrySpecs(iconSize, cornerPreset);
        const pad = computeOuterPadding(layoutMode, position, floating, floatingMargin);
        const radiusPx = computeCornerRadius(cornerPreset, cornerCustom, layoutMode, barHeight);

        this._chrome.set_style(
            `padding-top: ${pad.top}px; ` +
            `padding-bottom: ${pad.bottom}px; ` +
            `padding-left: ${pad.left}px; ` +
            `padding-right: ${pad.right}px;`
        );

        const dark = this._isDarkMode();
        const borderColor = dark
            ? 'rgba(255, 255, 255, 0.08)'
            : 'rgba(0, 0, 0, 0.08)';
        const textColor = dark ? '#f8fafc' : '#0f172a';
        const shadowCss = floating
            ? (dark
                ? 'box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07), 0 8px 24px rgba(0, 0, 0, 0.38), 0 2px 6px rgba(0, 0, 0, 0.24);'
                : 'box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.75), 0 6px 20px rgba(0, 0, 0, 0.10), 0 1px 4px rgba(0, 0, 0, 0.06);')
            : 'box-shadow: none;';
        const surfaceBorderCss = computeSurfaceBorderCss(
            layoutMode,
            position,
            floating,
            radiusPx,
            borderColor,
            barHeight,
        );

        const mon = this._getMonitor();
        const maxRowWidth = mon ? Math.max(320, mon.width - 16) : 1920;

        for (const actor of [this._rootRow, this._appsIsland, this._systemIsland]) {
            actor.remove_style_class_name('sadeem-bar-dark');
            actor.remove_style_class_name('sadeem-bar-light');
            actor.add_style_class_name(dark ? 'sadeem-bar-dark' : 'sadeem-bar-light');
        }

        const appsSpacingCss = (!this._startSlot.visible || this._startHiddenWithAnchor)
            ? 'spacing: 0px; '
            : 'spacing: 5px; ';
        const panelMaxWidthCss = floating && mon ? `max-width: ${maxRowWidth}px; ` : '';

        this._cachedStyleCtx = {
            layoutMode,
            dark,
            textColor,
            shadowCss,
            surfaceBorderCss,
            barHeight,
            islandHPad,
            maxRowWidth,
            panelMaxWidthCss,
            appsSpacingCss,
        };
        this._applySurfaceStylesOnly();

        this._syncSystemSeparators();
        this._positionChrome(layoutMode, position, floating, barHeight, pad);
        this._scheduleRegionUpdate();
    }

    _positionChrome(layoutMode, position, floating, barHeight, pad) {
        if (!this._isAlive())
            return;
        const mon = this._getMonitor();
        if (!mon)
            return;

        const borderPx = floating ? 2 : 1;
        const outerHeight = barHeight + borderPx + pad.top + pad.bottom;
        this._outerHeight = outerHeight;
        const posY = position === 'top'
            ? mon.y
            : mon.y + mon.height - outerHeight;

        this._chrome.set_position(mon.x, posY);
        this._chrome.set_size(mon.width, outerHeight);
        this._chrome.queue_relayout();

        this._cachedRestingRect = {
            monX: mon.x,
            monY: mon.y,
            monWidth: mon.width,
            monHeight: mon.height,
            y: posY,
            height: outerHeight,
            padLeft: pad.left,
            padRight: pad.right,
            layoutMode,
            position,
        };
    }

    _onBarScroll(event) {
        if (this._destroyed || this._settings.get_string('scroll-action') === 'none')
            return Clutter.EVENT_PROPAGATE;

        const dir = event.get_scroll_direction?.();
        let delta = 0;
        if (dir === Clutter.ScrollDirection.UP || dir === Clutter.ScrollDirection.LEFT) {
            delta = -1;
        } else if (dir === Clutter.ScrollDirection.DOWN || dir === Clutter.ScrollDirection.RIGHT) {
            delta = 1;
        } else if (dir === Clutter.ScrollDirection.SMOOTH) {
            const [, dy] = event.get_scroll_delta?.() || [0, 0];
            if (Math.abs(dy) >= 0.05)
                delta = dy > 0 ? 1 : -1;
        }
        if (delta === 0)
            return Clutter.EVENT_PROPAGATE;

        const nowUs = GLib.get_monotonic_time();
        if (nowUs - this._lastScrollUs < 120000)
            return Clutter.EVENT_STOP;
        this._lastScrollUs = nowUs;

        const wsMgr = global.workspace_manager;
        if (!wsMgr)
            return Clutter.EVENT_PROPAGATE;
        const cur = wsMgr.get_active_workspace_index();
        const count = wsMgr.get_n_workspaces();
        const nextIdx = Math.max(0, Math.min(count - 1, cur + delta));
        if (nextIdx !== cur)
            wsMgr.get_workspace_by_index(nextIdx)?.activate(global.get_current_time?.() || 0);
        return Clutter.EVENT_STOP;
    }

    _findChromeRecord() {
        const lm = Main.layoutManager;
        if (!lm || !this._chrome)
            return null;
        if (typeof lm._findChrome === 'function') {
            try {
                const rec = lm._findChrome(this._chrome);
                if (rec)
                    return rec;
            } catch (_e) {}
        }
        if (typeof lm._findActor === 'function' && Array.isArray(lm._trackedActors)) {
            try {
                const idx = lm._findActor(this._chrome);
                if (idx >= 0)
                    return lm._trackedActors[idx] || null;
            } catch (_e) {}
        }
        if (Array.isArray(lm._trackedActors))
            return lm._trackedActors.find((r) => r?.actor === this._chrome) || null;
        return null;
    }

    _setUnredirectInhibited(inhibit) {
        const want = Boolean(inhibit);
        if (want === this._unredirectInhibited)
            return;
        try {
            if (want) {
                if (_sharedUnredirectRefCount === 0) {
                    if (typeof global.compositor?.disable_unredirect === 'function')
                        global.compositor.disable_unredirect();
                    else if (typeof Meta.disable_unredirect_for_display === 'function')
                        Meta.disable_unredirect_for_display(global.display);
                }
                _sharedUnredirectRefCount += 1;
                this._unredirectInhibited = true;
            } else {
                _sharedUnredirectRefCount = Math.max(0, _sharedUnredirectRefCount - 1);
                if (_sharedUnredirectRefCount === 0) {
                    if (typeof global.compositor?.enable_unredirect === 'function')
                        global.compositor.enable_unredirect();
                    else if (typeof Meta.enable_unredirect_for_display === 'function')
                        Meta.enable_unredirect_for_display(global.display);
                }
                this._unredirectInhibited = false;
            }
        } catch (_e) {
            this._unredirectInhibited = false;
        }
    }

    setVisibilityMode(visMode) {
        if (!this._isAlive())
            return;
        this._visibilityMode = visMode || 'always';
        const wantsStruts = this._visibilityMode === 'always';

        const tracked = this._findChromeRecord();
        if (tracked && 'affectsStruts' in tracked && tracked.affectsStruts !== wantsStruts) {
            tracked.affectsStruts = wantsStruts;
            this._scheduleRegionUpdate();
        }

        if (wantsStruts) {
            this._isBarHidden = false;
            this._rootRow.remove_all_transitions?.();
            this._rootRow.visible = true;
            this._rootRow.translation_y = 0;
            this._rootRow.opacity = 255;
            this._setUnredirectInhibited(false);
        } else if (!this._isBarHidden) {
            this._setUnredirectInhibited(true);
        }
    }

    setHiddenState(hidden) {
        if (!this._isAlive())
            return;
        const nextHidden = Boolean(hidden) && this._visibilityMode !== 'always';
        if (nextHidden === this._isBarHidden)
            return;
        this._isBarHidden = nextHidden;

        const layoutMode = this._settings.get_string('layout-mode');
        const position = computeEffectivePosition(layoutMode, this._settings.get_string('position'));
        const slideDist = Math.max(48, this._outerHeight + 8);
        const targetY = position === 'top' ? -slideDist : slideDist;

        this._rootRow.remove_all_transitions?.();
        if (nextHidden) {
            this._rootRow.ease({
                translation_y: targetY,
                opacity: 0,
                duration: 180,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => {
                    if (!this._isAlive())
                        return;
                    if (this._isBarHidden) {
                        this._rootRow.visible = false;
                        this._setUnredirectInhibited(false);
                    }
                },
            });
        } else {
            if (this._visibilityMode !== 'always' && !this._isBarHidden)
                this._setUnredirectInhibited(true);
            this._rootRow.visible = true;
            this._rootRow.ease({
                translation_y: 0,
                opacity: 255,
                duration: 180,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => {
                    if (!this._isAlive())
                        return;
                    if (!this._isBarHidden)
                        this._chrome?.queue_redraw?.();
                },
            });
        }
    }

    setWindowNear(isNear) {
        const nextNear = Boolean(isNear);
        if (nextNear === this._isWindowNear || !this._isAlive())
            return;
        this._isWindowNear = nextNear;
        this.updateOpacityOnly();
    }

    getRestingBarRect() {
        if (!this._isAlive())
            return null;
        const mon = this._getMonitor();
        if (!mon)
            return null;
        if (!this._cachedRestingRect)
            this._applyVisualStyle();
        const c = this._cachedRestingRect;
        if (!c)
            return null;

        let width;
        let x;
        if (c.layoutMode === 'panel') {
            width = Math.max(1, Math.round(c.monWidth - c.padLeft - (c.padRight || 0)));
            x = Math.round(c.monX + c.padLeft);
        } else {
            let natWidth = 0;
            if (typeof this._rootRow?.get_preferred_width === 'function') {
                try {
                    const [, prefW] = this._rootRow.get_preferred_width(-1);
                    if (Number.isFinite(prefW) && prefW > 0)
                        natWidth = prefW;
                } catch (_e) {}
            }
            if (natWidth <= 0 && this._rootRow?.visible) {
                const [rowW] = this._rootRow?.get_size?.() || [0, 0];
                if (Number.isFinite(rowW) && rowW > 0)
                    natWidth = rowW;
            }
            width = Math.min(c.monWidth, Math.round(natWidth > 0 ? natWidth : c.monWidth));
            x = Math.round(c.monX + Math.round((c.monWidth - width) / 2));
        }

        return {
            x,
            y: Math.round(c.y),
            width,
            height: Math.round(c.height),
            monX: c.monX,
            monY: c.monY,
            monWidth: c.monWidth,
            monHeight: c.monHeight,
            position: c.position,
        };
    }

    updateVisualStyle() {
        this._applyVisualStyle();
    }

    updateLayout() {
        if (!this._isAlive())
            return;

        const layoutMode = this._settings.get_string('layout-mode');
        const showApps = this._settings.get_boolean('show-apps-button');
        const hasStartChildren = this._startSlot.get_n_children() > 0;

        // Keep outer chrome FILL in ALL layout modes so Mutter always assigns struts across monitor width
        this._chrome.x_align = Clutter.ActorAlign.FILL;

        if (layoutMode === 'panel') {
            this._rootRow.x_align = Clutter.ActorAlign.FILL;
            this._rootRow.x_expand = true;
            this._panelSpacer.visible = true;
            this._panelSpacer.x_expand = true;
            this._systemIsland.visible = this._isPrimary;
        } else if (layoutMode === 'dock') {
            this._rootRow.x_align = Clutter.ActorAlign.CENTER;
            this._rootRow.x_expand = false;
            this._panelSpacer.visible = false;
            this._panelSpacer.x_expand = false;
            this._systemIsland.visible = false;
        } else {
            // 'islands': centered dual islands inside full-width outer chrome (apps only on secondary monitors)
            this._rootRow.x_align = Clutter.ActorAlign.CENTER;
            this._rootRow.x_expand = false;
            this._panelSpacer.visible = false;
            this._panelSpacer.x_expand = false;
            this._systemIsland.visible = this._isPrimary;
        }

        if (!this._isPrimary || layoutMode === 'dock' || !hasStartChildren) {
            this._startHiddenWithAnchor = false;
            this._startSlot.visible = false;
            this._startSlot.set_style('');
        } else if (showApps) {
            this._startHiddenWithAnchor = false;
            this._startSlot.visible = true;
            this._startSlot.set_style('');
        } else {
            // Collapse _startSlot to 0px while keeping it mapped so sadeem-menu opens from the bar on Super key
            this._startHiddenWithAnchor = true;
            this._startSlot.visible = true;
            this._startSlot.set_style('width: 0px; min-width: 0px; padding: 0px; margin: 0px;');
        }

        this._applyVisualStyle();
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        this._setUnredirectInhibited(false);

        if (this._regionsIdleId) {
            try {
                GLib.source_remove(this._regionsIdleId);
            } catch (_e) {}
            this._regionsIdleId = 0;
        }

        for (const child of [...this._sysChildVisSignals.keys()])
            this._unwatchSystemChildVisibility(child);
        this._sysChildVisSignals.clear();

        for (const item of this._signals) {
            try {
                if (item.obj && item.id)
                    item.obj.disconnect(item.id);
            } catch (_e) {}
        }
        this._signals = [];

        if (this._chrome) {
            if (this._chromeDestroyId && !this._chrome.is_destroyed?.()) {
                try {
                    this._chrome.disconnect(this._chromeDestroyId);
                } catch (_e) {}
            }
            this._chromeDestroyId = 0;
            try {
                Main.layoutManager?.removeChrome(this._chrome);
            } catch (_e) {}
            try {
                if (!this._chrome.is_destroyed?.())
                    this._chrome.destroy();
            } catch (_e) {}
            this._chrome = null;
        }
        this._ifaceSettings = null;
    }
}
