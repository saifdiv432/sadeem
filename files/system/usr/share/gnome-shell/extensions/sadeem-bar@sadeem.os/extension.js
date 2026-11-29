// extension.js - GNOME 48-51 ESM entrypoint with Phase 3 Window Previews & Multi-Monitor support
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { AppIconsBar } from './appIcons.js';
import { BarContainer } from './barContainer.js';
import {
    computeBarGeometrySpecs,
    computeEffectivePosition,
    computeInnerButtonRadius,
} from './barUtils.js';
import { IntellihideController } from './intellihide.js';
import { PanelManager } from './panelManager.js';
import { WindowPreviewPopup } from './windowPreviews.js';

export default class SadeemBarExtension extends Extension {
    _visualSpecs() {
        const iconSize = this._settings.get_int('icon-size');
        const preset = this._settings.get_string('corner-radius-preset');
        const customRad = this._settings.get_int('corner-radius-custom');
        const layoutMode = this._settings.get_string('layout-mode');
        const floating = this._settings.get_boolean('floating');
        const specs = computeBarGeometrySpecs(iconSize, preset);
        const innerRadius = computeInnerButtonRadius(
            preset,
            customRad,
            layoutMode,
            floating,
            specs.barHeight,
            specs.buttonSize,
        );
        return { specs, innerRadius };
    }

    _forEachBar(cb) {
        cb({
            barContainer: this._barContainer,
            appIcons: this._appIcons,
            windowPreviews: this._windowPreviews,
            intellihide: this._intellihide,
            isPrimary: true,
        });
        for (const sec of this._secondaryBars || [])
            cb(sec);
    }

    _destroySecondaryBars() {
        for (const sec of this._secondaryBars || []) {
            try {
                sec.intellihide?.destroy?.();
            } catch (_e) {}
            try {
                sec.appIcons?.destroy?.();
            } catch (_e) {}
            try {
                sec.windowPreviews?.destroy?.();
            } catch (_e) {}
            try {
                sec.barContainer?.destroy?.();
            } catch (_e) {}
        }
        this._secondaryBars = [];
    }

    _reconcileSecondaryBars() {
        this._destroySecondaryBars();
        if (!this._settings)
            return;

        const multiMode = this._settings.get_string('multi-monitor-mode');
        const monitors = Main.layoutManager?.monitors || [];
        const primaryIdx = Main.layoutManager?.primaryIndex ?? 0;

        if (multiMode !== 'all' || monitors.length <= 1)
            return;

        for (let i = 0; i < monitors.length; i++) {
            if (i === primaryIdx || !monitors[i])
                continue;

            let secIntellihide = null;
            const secPreview = new WindowPreviewPopup({
                settings: this._settings,
                onStateChanged: (isOpen) => secIntellihide?.onMenuStateChanged?.(isOpen),
            });
            let secApps = null;
            const secBar = new BarContainer(
                this._settings,
                () => secApps?.syncIconGeometries?.(),
                { monitorIndex: i, isPrimary: false },
            );
            secApps = new AppIconsBar(
                this._settings,
                secBar.appsContainer,
                (isOpen) => secIntellihide?.onMenuStateChanged?.(isOpen),
                { windowPreviews: secPreview, monitorIndex: i, isPrimary: false },
            );
            secIntellihide = new IntellihideController({
                settings: this._settings,
                barContainer: secBar,
                panelManager: null,
                appIcons: secApps,
                windowPreviews: secPreview,
                monitorIndex: i,
            });

            secApps.updateButtonRadii();
            secApps.updateAppsButtonVisibility(false);
            secApps.updateIndicators();
            secBar.updateLayout();
            secApps.syncIconGeometries();
            secIntellihide.update(true);

            this._secondaryBars.push({
                monitorIndex: i,
                barContainer: secBar,
                appIcons: secApps,
                windowPreviews: secPreview,
                intellihide: secIntellihide,
                isPrimary: false,
            });
        }
    }

    enable() {
        this._settings = this.getSettings();
        this._settingsSignals = [];
        this._overviewSignals = [];
        this._layoutSignals = [];
        this._secondaryBars = [];

        const primaryIdx = Main.layoutManager?.primaryIndex ?? 0;
        this._barContainer = new BarContainer(
            this._settings,
            () => this._appIcons?.syncIconGeometries?.(),
            { monitorIndex: primaryIdx, isPrimary: true },
        );
        this._panelManager = new PanelManager(
            () => {
                this._appIcons?.updateAppsButtonVisibility(this._panelManager.hasSadeemMenu);
                this._panelManager?.setStartButtonVisible(this._settings.get_boolean('show-apps-button'));
                const { specs, innerRadius } = this._visualSpecs();
                this._panelManager?.updateSystemVisualSpecs(specs, innerRadius);
                this._barContainer?.updateLayout();
                this._appIcons?.syncIconGeometries?.();
                this._intellihide?.update();
            },
            (isOpen) => this._intellihide?.onMenuStateChanged?.(isOpen),
        );
        this._windowPreviews = new WindowPreviewPopup({
            settings: this._settings,
            onStateChanged: (isOpen) => this._intellihide?.onMenuStateChanged?.(isOpen),
        });
        this._appIcons = new AppIconsBar(
            this._settings,
            this._barContainer.appsContainer,
            (isOpen) => this._intellihide?.onMenuStateChanged?.(isOpen),
            { windowPreviews: this._windowPreviews, monitorIndex: primaryIdx, isPrimary: true },
        );
        this._intellihide = new IntellihideController({
            settings: this._settings,
            barContainer: this._barContainer,
            panelManager: this._panelManager,
            appIcons: this._appIcons,
            windowPreviews: this._windowPreviews,
            monitorIndex: primaryIdx,
        });

        // Hide default GNOME Overview dash while sadeem-bar is active to avoid duplicate docks
        if (Main.overview?.dash) {
            try {
                Main.overview.dash.hide();
            } catch (_e) {}
        }
        if (Main.overview) {
            const showId = Main.overview.connect('showing', () => {
                this._forEachBar((b) => {
                    b.appIcons?.hideTooltip?.();
                    b.windowPreviews?.hideImmediate?.();
                });
                try {
                    Main.overview?.dash?.hide();
                } catch (_e) {}
            });
            const hiddenId = Main.overview.connect('hidden', () => {
                this._forEachBar((b) => b.appIcons?.syncIconGeometries?.());
            });
            this._overviewSignals.push(
                { obj: Main.overview, id: showId },
                { obj: Main.overview, id: hiddenId },
            );
        }

        if (Main.layoutManager) {
            const monId = Main.layoutManager.connect('monitors-changed', () => {
                const nextPrimaryIdx = Main.layoutManager?.primaryIndex ?? 0;
                if (this._barContainer)
                    this._barContainer._monitorIndex = nextPrimaryIdx;
                if (this._appIcons)
                    this._appIcons._monitorIndex = nextPrimaryIdx;
                if (this._intellihide)
                    this._intellihide._monitorIndex = nextPrimaryIdx;
                this._syncStructure();
                this._reconcileSecondaryBars();
                this._appIcons?.syncIconGeometries?.();
            });
            this._layoutSignals.push({ obj: Main.layoutManager, id: monId });
        }

        const connectKey = (key, handler) => {
            const sigId = this._settings.connect(`changed::${key}`, handler);
            this._settingsSignals.push(sigId);
        };

        // Structural changes (panel relocation, layout alignment & intellihide trigger edge)
        connectKey('layout-mode', () => this._syncStructure());
        connectKey('position', () => this._syncStructure());

        // Fast opacity-only surface update across all bars
        connectKey('opacity', () => {
            this._forEachBar((b) => b.barContainer?.updateOpacityOnly?.());
        });

        // Visual style updates (plus concentric button radii, islandHPad & intellihide geometry)
        for (const k of ['floating', 'floating-margin', 'corner-radius-preset', 'corner-radius-custom']) {
            connectKey(k, () => {
                const { specs, innerRadius } = this._visualSpecs();
                this._panelManager?.updateSystemVisualSpecs(specs, innerRadius);
                this._forEachBar((b) => {
                    b.appIcons?.updateButtonRadii?.();
                    b.barContainer?.updateVisualStyle();
                    b.intellihide?.update();
                });
            });
        }

        // Fast in-place icon size update (app icons + start slot + system tray pills + bar height)
        connectKey('icon-size', () => {
            const { specs, innerRadius } = this._visualSpecs();
            this._panelManager?.updateSystemVisualSpecs(specs, innerRadius);
            this._forEachBar((b) => {
                b.appIcons?.updateIconSizes();
                b.barContainer?.updateVisualStyle();
                b.intellihide?.update();
            });
        });

        // Fast in-place indicator style update
        connectKey('indicator-style', () => {
            this._forEachBar((b) => b.appIcons?.updateIndicators());
        });

        // Lightweight utility toggles (also controls _startSlot anchor when sadeem-menu is relocated)
        connectKey('show-apps-button', () => {
            this._appIcons?.updateAppsButtonVisibility(this._panelManager?.hasSadeemMenu);
            this._panelManager?.setStartButtonVisible(this._settings.get_boolean('show-apps-button'));
            this._barContainer?.updateLayout();
            for (const sec of this._secondaryBars || []) {
                sec.appIcons?.updateAppsButtonVisibility(false);
                sec.barContainer?.updateLayout();
            }
        });
        connectKey('show-trash', () => this._forEachBar((b) => b.appIcons?.updateUtilities()));
        connectKey('show-desktop', () => this._forEachBar((b) => b.appIcons?.updateUtilities()));

        // Phase 2 & 3 live bindings: Intellihide, Dynamic Opacity, Previews & Multi-Monitor
        connectKey('visibility-mode', () => {
            this._forEachBar((b) => b.intellihide?.update(true));
        });
        connectKey('dynamic-opacity', () => {
            this._forEachBar((b) => {
                b.intellihide?.update(true);
                b.barContainer?.updateVisualStyle();
            });
        });
        connectKey('isolate-workspaces', () => {
            this._forEachBar((b) => b.appIcons?.refreshWorkspaceIsolation?.());
        });
        connectKey('window-previews', () => {
            this._forEachBar((b) => b.appIcons?.refreshWindowPreviewsSetting?.());
        });
        connectKey('multi-monitor-mode', () => {
            this._reconcileSecondaryBars();
            this._appIcons?.refreshMonitorIsolation?.();
            this._appIcons?.syncIconGeometries?.();
        });
        connectKey('isolate-monitors', () => {
            this._forEachBar((b) => b.appIcons?.refreshMonitorIsolation?.());
        });
        for (const k of ['click-action', 'middle-click-action', 'scroll-action']) {
            connectKey(k, () => {});
        }

        this._syncStructure();
        this._reconcileSecondaryBars();
        this._appIcons?.syncIconGeometries?.();
    }

    _syncStructure() {
        if (!this._settings || !this._barContainer || !this._panelManager || !this._appIcons)
            return;

        const layoutMode = this._settings.get_string('layout-mode');
        const effPos = computeEffectivePosition(layoutMode, this._settings.get_string('position'));
        const { specs, innerRadius } = this._visualSpecs();

        this._panelManager.setStartButtonVisible(this._settings.get_boolean('show-apps-button'));
        this._panelManager.applyMode(
            layoutMode,
            effPos,
            this._barContainer.panelTargets,
            specs,
            innerRadius,
        );
        this._appIcons.updateButtonRadii();
        this._appIcons.updateAppsButtonVisibility(this._panelManager.hasSadeemMenu);
        this._appIcons.updateIndicators();
        this._barContainer.updateLayout();
        this._appIcons.syncIconGeometries();
        this._intellihide?.update(true);

        for (const sec of this._secondaryBars || []) {
            sec.appIcons?.updateButtonRadii();
            sec.appIcons?.updateAppsButtonVisibility(false);
            sec.appIcons?.updateIndicators();
            sec.barContainer?.updateLayout();
            sec.appIcons?.syncIconGeometries();
            sec.intellihide?.update(true);
        }
    }

    disable() {
        for (const item of [...(this._overviewSignals || []), ...(this._layoutSignals || [])]) {
            try {
                if (item.obj && item.id)
                    item.obj.disconnect(item.id);
            } catch (_e) {}
        }
        this._overviewSignals = [];
        this._layoutSignals = [];

        if (Main.overview?.dash) {
            try {
                Main.overview.dash.show();
            } catch (_e) {}
        }

        if (this._settings && this._settingsSignals) {
            for (const sigId of this._settingsSignals) {
                try {
                    this._settings.disconnect(sigId);
                } catch (_e) {}
            }
        }
        this._settingsSignals = [];

        this._destroySecondaryBars();

        if (this._intellihide) {
            this._intellihide.destroy();
            this._intellihide = null;
        }
        if (this._panelManager) {
            this._panelManager.restore();
            this._panelManager = null;
        }
        if (this._appIcons) {
            this._appIcons.destroy();
            this._appIcons = null;
        }
        if (this._windowPreviews) {
            this._windowPreviews.destroy();
            this._windowPreviews = null;
        }
        if (this._barContainer) {
            this._barContainer.destroy();
            this._barContainer = null;
        }
        this._settings = null;
    }
}
