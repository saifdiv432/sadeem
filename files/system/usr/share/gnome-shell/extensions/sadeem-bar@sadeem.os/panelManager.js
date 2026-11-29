// panelManager.js - Snapshot-ordered 4-slot relocation, unified sadeem-bar-sys-btn, BoxPointer positioning & destroy pruning
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const SKIP_LEFT_KEYS = new Set([
    'activities',
    'appMenu',
]);

export function classifyPanelKey(key, inLeftBox) {
    if (SKIP_LEFT_KEYS.has(key))
        return null;
    if (key === 'sadeem-menu' || inLeftBox)
        return 'start';
    if (key === 'dateMenu')
        return 'date';
    if (key === 'quickSettings')
        return 'quickSettings';
    return 'tray';
}

export class PanelManager {
    constructor(onRelocationChanged = null, onMenuStateChanged = null) {
        this._onRelocationChanged = onRelocationChanged;
        this._onMenuStateChanged = onMenuStateChanged;
        this._relocated = [];
        this._panelHidden = false;
        this._savedPanelVisible = true;
        this._savedPanelAffectsStruts = true;
        this._panelVisibleGuardId = 0;
        this._panelSignals = [];
        this._pendingAddIdleIds = new Set();
        this._regionsIdleId = 0;
        this._restoring = false;
        this._targets = null;
        this._layoutMode = 'islands';
        this._position = 'bottom';
        this._startSpecs = {
            startIconSize: 26,
            buttonWidth: 48,
            buttonHeight: 48,
            buttonSize: 48,
            sysPillHeight: 44,
            sysIconSize: 17,
            sysFontSize: 13.2,
        };
        this._innerRadius = 17;
        this._appliedSpecsSig = '';
        this._startButtonVisible = true;
        this._dynamicRightSeq = 0;
    }

    get hasSadeemMenu() {
        return this._relocated.some((r) => r.key === 'sadeem-menu' && !r.actor?.is_destroyed?.());
    }

    hasOpenMenus() {
        this._pruneDestroyed();
        return this._relocated.some((r) => Boolean(r?.ind?.menu?.isOpen));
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
            try {
                if (typeof Main.layoutManager?._queueUpdateRegions === 'function')
                    Main.layoutManager._queueUpdateRegions();
            } catch (_e) {}
            return GLib.SOURCE_REMOVE;
        });
    }

    _findTrackedPanelRecord(panelBox) {
        const lm = Main.layoutManager;
        if (!lm || !panelBox)
            return null;
        if (typeof lm._findChrome === 'function') {
            try {
                const rec = lm._findChrome(panelBox);
                if (rec)
                    return rec;
            } catch (_e) {}
        }
        if (typeof lm._findActor === 'function' && Array.isArray(lm._trackedActors)) {
            try {
                const idx = lm._findActor(panelBox);
                if (idx >= 0)
                    return lm._trackedActors[idx] || null;
            } catch (_e) {}
        }
        if (Array.isArray(lm._trackedActors))
            return lm._trackedActors.find((r) => r?.actor === panelBox) || null;
        return null;
    }

    _disconnectSignals() {
        if (this._panelVisibleGuardId && Main.layoutManager?.panelBox) {
            try {
                Main.layoutManager.panelBox.disconnect(this._panelVisibleGuardId);
            } catch (_e) {}
            this._panelVisibleGuardId = 0;
        }
        for (const item of this._panelSignals) {
            try {
                if (item.obj && item.id)
                    item.obj.disconnect(item.id);
            } catch (_e) {}
        }
        this._panelSignals = [];
    }

    _cancelPendingAddIdles() {
        for (const id of this._pendingAddIdleIds) {
            try {
                GLib.source_remove(id);
            } catch (_e) {}
        }
        this._pendingAddIdleIds.clear();
    }

    _disconnectRecordSignals(rec) {
        if (!rec)
            return;
        if (rec.repositionIdleId) {
            try {
                GLib.source_remove(rec.repositionIdleId);
            } catch (_e) {}
            rec.repositionIdleId = 0;
        }
        if (rec.destroySigId && rec.actor && !rec.actor.is_destroyed?.()) {
            try {
                rec.actor.disconnect(rec.destroySigId);
            } catch (_e) {}
        }
        rec.destroySigId = 0;
        if (rec.menuOpenSigId && rec.ind?.menu) {
            try {
                rec.ind.menu.disconnect(rec.menuOpenSigId);
            } catch (_e) {}
        }
        rec.menuOpenSigId = 0;
        if (rec.actorVisSigId && rec.actor && !rec.actor.is_destroyed?.()) {
            try {
                rec.actor.disconnect(rec.actorVisSigId);
            } catch (_e) {}
        }
        rec.actorVisSigId = 0;
        if (rec.indVisSigId && rec.ind && !rec.ind.is_destroyed?.() && typeof rec.ind.disconnect === 'function') {
            try {
                rec.ind.disconnect(rec.indVisSigId);
            } catch (_e) {}
        }
        rec.indVisSigId = 0;
        if (rec.pill && !rec.pill.is_destroyed?.()) {
            for (const sid of [rec.pillHoverSigId, rec.pillPressSigId]) {
                if (sid) {
                    try {
                        rec.pill.disconnect(sid);
                    } catch (_e) {}
                }
            }
        }
        rec.pillHoverSigId = 0;
        rec.pillPressSigId = 0;
    }

    _pruneDestroyed() {
        if (this._relocated.length === 0)
            return false;
        let pruned = false;
        const alive = [];
        for (const rec of this._relocated) {
            if (!rec?.actor || rec.actor.is_destroyed?.()) {
                this._disconnectRecordSignals(rec);
                pruned = true;
            } else {
                alive.push(rec);
            }
        }
        this._relocated = alive;
        return pruned;
    }

    _syncPillVisibility(rec) {
        if (!rec?.pill || rec.pill.is_destroyed?.())
            return;
        const visible = Boolean(
            rec.actor &&
            !rec.actor.is_destroyed?.() &&
            rec.actor.visible &&
            (!rec.ind || (!rec.ind.is_destroyed?.() && rec.ind.visible !== false))
        );
        rec.pill.visible = visible;
    }

    _suppressInnerTrackHover(rec) {
        if (!rec)
            return;
        if (!rec.savedTrackHoverActors)
            rec.savedTrackHoverActors = [];
        const targets = new Set();
        const collectHoverTargets = (node) => {
            if (!node || node.is_destroyed?.())
                return;
            if (
                node === rec.actor ||
                node === rec.ind ||
                node instanceof St.Button ||
                node.has_style_class_name?.('panel-button') ||
                node.has_style_class_name?.('sadeem-menu-panel-button')
            ) {
                targets.add(node);
            }
            for (const ch of node.get_children?.() || [])
                collectHoverTargets(ch);
        };
        collectHoverTargets(rec.actor);
        if (rec.ind && !rec.ind.is_destroyed?.())
            collectHoverTargets(rec.ind);
        for (const target of targets) {
            if ('track_hover' in target) {
                if (!rec.savedTrackHoverActors.some((e) => e.actor === target))
                    rec.savedTrackHoverActors.push({ actor: target, origTrackHover: target.track_hover });
                target.track_hover = false;
                try {
                    target.hover = false;
                } catch (_e) {}
            }
        }
    }

    _isScreencastIndicator(recOrActor, ind = null, key = null) {
        const actor = recOrActor?.actor || recOrActor;
        const indicator = ind || recOrActor?.ind;
        const k = key || recOrActor?.key;
        if (k === 'screenRecording' || k === 'screenSharing')
            return true;
        for (const obj of [actor, indicator]) {
            if (!obj || typeof obj.has_style_class_name !== 'function')
                continue;
            if (obj.has_style_class_name('screencast-indicator') ||
                obj.has_style_class_name('screen-recording-indicator') ||
                obj.has_style_class_name('screen-sharing-indicator'))
                return true;
        }
        return false;
    }

    _findFirstInteractiveButton(root) {
        if (!root || root.is_destroyed?.())
            return null;
        if (root instanceof St.Button || root.has_style_class_name?.('panel-button'))
            return root;
        for (const ch of root.get_children?.() || []) {
            const found = this._findFirstInteractiveButton(ch);
            if (found)
                return found;
        }
        return null;
    }

    _resolveSystemButton(rec) {
        if (!rec)
            return null;
        if (rec.ind?.container === rec.actor && typeof rec.ind?.add_style_class_name === 'function')
            return rec.ind;
        const foundChildBtn = this._findFirstInteractiveButton(rec.actor);
        if (foundChildBtn)
            return foundChildBtn;
        if (rec.ind && typeof rec.ind.add_style_class_name === 'function')
            return rec.ind;
        return rec.actor;
    }

    _applyMenuArrowSide(recOrInd, arrowSide, saveOriginal, key = null) {
        const indicator = recOrInd?.ind || recOrInd;
        const recKey = key || recOrInd?.key || null;
        const savedMenuRef = recOrInd?.savedMenu || null;
        const menu = indicator?.menu;
        if (!menu)
            return null;

        const bp = menu._boxPointer;
        const saved = saveOriginal ? {
            arrowSide: ('_arrowSide' in menu) ? menu._arrowSide : undefined,
            arrowAlignment: ('_arrowAlignment' in menu) ? menu._arrowAlignment : undefined,
            bpArrowSide: (bp && '_arrowSide' in bp) ? bp._arrowSide : undefined,
            bpUserArrowSide: (bp && '_userArrowSide' in bp) ? bp._userArrowSide : undefined,
        } : savedMenuRef;

        if ('_arrowSide' in menu)
            menu._arrowSide = arrowSide;

        // Center QuickSettings over its button in Archipelago mode; align Sadeem Menu start edge to its button
        if (recKey === 'quickSettings' && '_arrowAlignment' in menu) {
            if (this._layoutMode === 'islands')
                menu._arrowAlignment = 0.5;
            else if (saved?.arrowAlignment !== undefined)
                menu._arrowAlignment = saved.arrowAlignment;
        } else if (recKey === 'sadeem-menu' && '_arrowAlignment' in menu) {
            menu._arrowAlignment = 0.0;
        }

        if (bp) {
            if ('_arrowSide' in bp)
                bp._arrowSide = arrowSide;
            if ('_userArrowSide' in bp)
                bp._userArrowSide = arrowSide;
            try {
                bp.queue_relayout?.();
            } catch (_e) {}
        }
        return saved;
    }

    _restoreMenuArrowSide(indicator, saved) {
        const menu = indicator?.menu;
        if (!menu || !saved)
            return;
        const bp = menu._boxPointer;
        if (saved.arrowSide !== undefined && '_arrowSide' in menu)
            menu._arrowSide = saved.arrowSide;
        if (saved.arrowAlignment !== undefined && '_arrowAlignment' in menu)
            menu._arrowAlignment = saved.arrowAlignment;
        if (bp) {
            if (saved.bpArrowSide !== undefined && '_arrowSide' in bp)
                bp._arrowSide = saved.bpArrowSide;
            if (saved.bpUserArrowSide !== undefined && '_userArrowSide' in bp)
                bp._userArrowSide = saved.bpUserArrowSide;
            try {
                bp.setPosition?.(menu.sourceActor, saved.arrowAlignment ?? 0.5);
                bp.queue_relayout?.();
            } catch (_e) {}
        }
    }

    _syncOpenMenuPosition(rec) {
        const menu = rec?.ind?.menu;
        const bp = menu?._boxPointer;
        if (!menu || !bp)
            return;
        const arrowSide = this._position === 'top' ? St.Side.TOP : St.Side.BOTTOM;
        this._applyMenuArrowSide(rec, arrowSide, false);

        const applyPos = () => {
            if (!rec?.actor || rec.actor.is_destroyed?.() || this._restoring)
                return;
            const anchor = (rec.overrideAnchor && !rec.overrideAnchor.is_destroyed?.() && rec.overrideAnchor.mapped)
                ? rec.overrideAnchor
                : rec.actor;
            if (anchor && !anchor.is_destroyed?.() && anchor.mapped) {
                try {
                    bp.setPosition?.(anchor, menu._arrowAlignment ?? 0.0);
                    bp.queue_relayout?.();
                } catch (_e) {}
            }
        };

        applyPos();

        // Sadeem Menu applies geometry inside its own open-state handler, so re-anchor after its first layout tick
        if (rec.key === 'sadeem-menu') {
            if (rec.repositionIdleId) {
                try {
                    GLib.source_remove(rec.repositionIdleId);
                } catch (_e) {}
                rec.repositionIdleId = 0;
            }
            rec.repositionIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                rec.repositionIdleId = 0;
                if (menu.isOpen)
                    applyPos();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _collectIconsRecursive(actor, out = []) {
        if (!actor || actor.is_destroyed?.())
            return out;
        if (actor instanceof St.Icon)
            out.push({ icon: actor, origSize: actor.icon_size });
        const children = actor.get_children?.() || [];
        for (const child of children)
            this._collectIconsRecursive(child, out);
        return out;
    }

    _collectLabelsRecursive(actor, out = []) {
        if (!actor || actor.is_destroyed?.())
            return out;
        if (actor instanceof St.Label) {
            out.push({
                label: actor,
                origStyle: actor.get_style?.() || '',
                origVisible: actor.visible,
            });
        }
        const children = actor.get_children?.() || [];
        for (const child of children)
            this._collectLabelsRecursive(child, out);
        return out;
    }

    _collectIndicatorBoxesRecursive(actor, out = []) {
        if (!actor || actor.is_destroyed?.())
            return out;
        if (actor instanceof St.BoxLayout && (
            actor.has_style_class_name?.('panel-status-indicators-box') ||
            actor.has_style_class_name?.('panel-status-menu-box') ||
            actor.has_style_class_name?.('quick-settings-system-indicator')
        )) {
            out.push({ box: actor, origStyle: actor.get_style?.() || '' });
        }
        const children = actor.get_children?.() || [];
        for (const child of children)
            this._collectIndicatorBoxesRecursive(child, out);
        return out;
    }

    _applyStartSpecsToRecord(rec) {
        if (!rec || rec.group !== 'start' || !rec.actor || rec.actor.is_destroyed?.())
            return;
        const specs = this._startSpecs;
        const btnSize = Math.max(32, Math.round(Number(specs.buttonSize || specs.buttonWidth) || 48));
        const innerRadius = Math.max(0, Math.round(Number(this._innerRadius) || 17));
        if (!rec.savedIcons)
            rec.savedIcons = this._collectIconsRecursive(rec.actor);
        if (specs.startIconSize > 0) {
            for (const item of rec.savedIcons) {
                try {
                    if (item.icon && !item.icon.is_destroyed?.())
                        item.icon.icon_size = specs.startIconSize;
                } catch (_e) {}
            }
        }
        // Collapse any empty St.Label inside sadeem-menu button that pushes the S icon off-center
        if (!rec.savedLabels)
            rec.savedLabels = this._collectLabelsRecursive(rec.actor);
        for (const item of rec.savedLabels) {
            try {
                if (item.label && !item.label.is_destroyed?.() && (item.label.get_text?.() || '').trim() === '') {
                    item.label.visible = false;
                    item.wasHiddenByBar = true;
                }
            } catch (_e) {}
        }

        this._suppressInnerTrackHover(rec);
        const startZeroCss = 'padding: 0px; margin: 0px; -natural-hpadding: 0px; -minimum-hpadding: 0px;';
        if (rec.ind && rec.ind !== rec.actor && !rec.ind.is_destroyed?.()) {
            if (rec.savedIndStyle === undefined)
                rec.savedIndStyle = rec.ind.get_style?.() || '';
            try {
                rec.ind.set_style(startZeroCss);
            } catch (_e) {}
        }

        if (!this._startButtonVisible) {
            if (!rec.savedHiddenState) {
                rec.savedHiddenState = {
                    opacity: rec.actor.opacity,
                    reactive: rec.actor.reactive,
                    canFocus: rec.actor.can_focus,
                };
            }
            rec.actor.opacity = 0;
            rec.actor.reactive = false;
            rec.actor.can_focus = false;
            rec.actor.set_style('width: 0px; min-width: 0px; max-width: 0px; padding: 0px; margin: 0px;');
            if (rec.pill && !rec.pill.is_destroyed?.()) {
                rec.pill.opacity = 0;
                rec.pill.reactive = false;
                rec.pill.can_focus = false;
                rec.pill.set_style('width: 0px; min-width: 0px; max-width: 0px; height: 0px; padding: 0px; margin: 0px;');
            }
            rec.overrideAnchor = this._targets?.appsIsland || null;
        } else {
            if (rec.savedHiddenState) {
                rec.actor.opacity = rec.savedHiddenState.opacity;
                rec.actor.reactive = rec.savedHiddenState.reactive;
                rec.actor.can_focus = rec.savedHiddenState.canFocus;
                rec.savedHiddenState = null;
            }
            rec.actor.set_style(startZeroCss);
            if (rec.pill && !rec.pill.is_destroyed?.()) {
                rec.pill.opacity = 255;
                rec.pill.reactive = true;
                rec.pill.set_style(
                    `width: ${btnSize}px; height: ${btnSize}px; border-radius: ${innerRadius}px; padding: 0px; margin: 0px;`
                );
                rec.overrideAnchor = rec.pill;
            } else {
                rec.overrideAnchor = null;
                rec.actor.set_style(
                    `width: ${btnSize}px; height: ${btnSize}px; border-radius: ${innerRadius}px; ${startZeroCss}`
                );
            }
        }
    }

    _applySystemSpecsToRecord(rec) {
        if (!rec || rec.group === 'start' || !rec.actor || rec.actor.is_destroyed?.())
            return;
        const specs = this._startSpecs;
        const pillH = Math.max(32, Math.round(Number(specs.sysPillHeight) || 44));

        if (rec.pill && !rec.pill.is_destroyed?.()) {
            this._suppressInnerTrackHover(rec);
            try {
                rec.pill.set_style(`min-height: ${pillH}px; height: ${pillH}px;`);
            } catch (_e) {}
        } else {
            const btn = this._resolveSystemButton(rec);
            if (btn && !btn.is_destroyed?.()) {
                rec.sysBtn = btn;
                if (rec.savedBtnStyle === undefined) {
                    rec.savedBtnStyle = btn.get_style?.() || '';
                    rec.savedBtnTrackHover = ('track_hover' in btn) ? btn.track_hover : undefined;
                    rec.savedBtnYAlign = ('y_align' in btn) ? btn.y_align : undefined;
                }
                if ('y_align' in btn)
                    btn.y_align = Clutter.ActorAlign.CENTER;
                try {
                    btn.set_style(`min-height: ${pillH}px; height: ${pillH}px;`);
                } catch (_e) {}
            }
        }

        if (!rec.savedIcons)
            rec.savedIcons = this._collectIconsRecursive(rec.actor);
        if (specs.sysIconSize > 0) {
            for (const item of rec.savedIcons) {
                try {
                    if (item.icon && !item.icon.is_destroyed?.())
                        item.icon.icon_size = specs.sysIconSize;
                } catch (_e) {}
            }
        }

        if (!rec.savedLabels)
            rec.savedLabels = this._collectLabelsRecursive(rec.actor);
        if (specs.sysFontSize > 0) {
            for (const item of rec.savedLabels) {
                try {
                    if (item.label && !item.label.is_destroyed?.())
                        item.label.set_style(`font-size: ${specs.sysFontSize}px;`);
                } catch (_e) {}
            }
        }

        if (rec.key === 'quickSettings') {
            if (!rec.savedIndBoxes)
                rec.savedIndBoxes = this._collectIndicatorBoxesRecursive(rec.actor);
            for (const item of rec.savedIndBoxes) {
                try {
                    if (item.box && !item.box.is_destroyed?.())
                        item.box.set_style('spacing: 6px;');
                } catch (_e) {}
            }
        }
    }

    _restoreRecordVisualState(rec) {
        if (!rec || !rec.actor || rec.actor.is_destroyed?.())
            return;
        if (rec.savedHiddenState) {
            rec.actor.opacity = rec.savedHiddenState.opacity;
            rec.actor.reactive = rec.savedHiddenState.reactive;
            rec.actor.can_focus = rec.savedHiddenState.canFocus;
            rec.savedHiddenState = null;
        }
        rec.overrideAnchor = null;
        if (rec.savedActorStyle !== undefined) {
            try {
                rec.actor.set_style(rec.savedActorStyle || null);
            } catch (_e) {}
        }
        if (rec.savedIndStyle !== undefined && rec.ind && rec.ind !== rec.actor && !rec.ind.is_destroyed?.()) {
            try {
                rec.ind.set_style(rec.savedIndStyle || null);
            } catch (_e) {}
        }
        if (rec.savedTrackHoverActors) {
            for (const entry of rec.savedTrackHoverActors) {
                try {
                    if (entry.actor && !entry.actor.is_destroyed?.() && 'track_hover' in entry.actor)
                        entry.actor.track_hover = entry.origTrackHover;
                } catch (_e) {}
            }
            rec.savedTrackHoverActors = null;
        }
        if (rec.sysBtn && !rec.sysBtn.is_destroyed?.()) {
            if (rec.savedBtnTrackHover !== undefined && 'track_hover' in rec.sysBtn)
                rec.sysBtn.track_hover = rec.savedBtnTrackHover;
            if (rec.savedBtnYAlign !== undefined && 'y_align' in rec.sysBtn)
                rec.sysBtn.y_align = rec.savedBtnYAlign;
            if (rec.savedBtnStyle !== undefined) {
                try {
                    rec.sysBtn.set_style(rec.savedBtnStyle || null);
                } catch (_e) {}
            }
        }
        if (rec.savedIcons) {
            for (const item of rec.savedIcons) {
                try {
                    if (item.icon && !item.icon.is_destroyed?.())
                        item.icon.icon_size = item.origSize;
                } catch (_e) {}
            }
        }
        if (rec.savedLabels) {
            for (const item of rec.savedLabels) {
                try {
                    if (item.label && !item.label.is_destroyed?.()) {
                        item.label.set_style(item.origStyle || null);
                        if (item.wasHiddenByBar && item.origVisible !== undefined)
                            item.label.visible = item.origVisible;
                    }
                } catch (_e) {}
            }
        }
        if (rec.savedIndBoxes) {
            for (const item of rec.savedIndBoxes) {
                try {
                    if (item.box && !item.box.is_destroyed?.())
                        item.box.set_style(item.origStyle || null);
                } catch (_e) {}
            }
        }
    }

    updateSystemVisualSpecs(specsOrSize, innerRadius = null) {
        if (specsOrSize && typeof specsOrSize === 'object') {
            this._startSpecs = {
                ...this._startSpecs,
                ...specsOrSize,
            };
        } else if (Number(specsOrSize) > 0) {
            this._startSpecs.startIconSize = Number(specsOrSize);
        }
        if (innerRadius !== null && innerRadius !== undefined)
            this._innerRadius = Number(innerRadius);

        const s = this._startSpecs;
        const nextSig = `${s.sysPillHeight}:${s.sysIconSize}:${s.sysFontSize}:${s.startIconSize}:${s.buttonSize}:${this._innerRadius}`;
        if (nextSig === this._appliedSpecsSig)
            return;
        this._appliedSpecsSig = nextSig;

        this._pruneDestroyed();
        for (const rec of this._relocated) {
            if (rec.group === 'start')
                this._applyStartSpecsToRecord(rec);
            else
                this._applySystemSpecsToRecord(rec);
        }
    }

    updateStartIconSizes(specsOrSize, innerRadius = null) {
        this.updateSystemVisualSpecs(specsOrSize, innerRadius);
    }

    setStartButtonVisible(visible) {
        this._startButtonVisible = Boolean(visible);
        this._pruneDestroyed();
        for (const rec of this._relocated) {
            if (rec.group === 'start')
                this._applyStartSpecsToRecord(rec);
        }
    }

    _findKeyForActor(actor) {
        const statusArea = Main.panel?.statusArea;
        if (!statusArea)
            return null;
        for (const [k, ind] of Object.entries(statusArea)) {
            if ((ind?.container || ind) === actor)
                return { key: k, ind };
        }
        return null;
    }

    _targetForGroup(group, targets) {
        if (!targets)
            return null;
        if (group === 'start')
            return targets.startContainer || null;
        if (group === 'date')
            return targets.dateContainer || null;
        if (group === 'quickSettings')
            return targets.quickSettingsContainer || null;
        return targets.trayExtContainer || null;
    }

    _collectSnapshotItems() {
        const statusArea = Main.panel?.statusArea;
        if (!statusArea || !Main.panel)
            return [];

        const leftBox = Main.panel._leftBox;
        const centerBox = Main.panel._centerBox;
        const rightBox = Main.panel._rightBox;

        // Snapshot exact original indices across ALL panel boxes BEFORE removing anything
        const snapshots = [];
        const seen = new Set();

        for (const box of [leftBox, centerBox, rightBox]) {
            if (!box || typeof box.get_children !== 'function')
                continue;
            const children = box.get_children();
            for (let idx = 0; idx < children.length; idx++) {
                const actor = children[idx];
                if (!actor || seen.has(actor))
                    continue;
                const match = this._findKeyForActor(actor);
                if (!match)
                    continue;
                const group = classifyPanelKey(match.key, box === leftBox);
                if (!group)
                    continue;
                seen.add(actor);
                const origParent = (match.key === 'dateMenu' && centerBox) ? centerBox : box;
                const origIndex = match.key === 'quickSettings' ? 10000 : idx;
                snapshots.push({
                    key: match.key,
                    ind: match.ind,
                    actor,
                    group,
                    origParent,
                    origIndex,
                });
            }
        }
        return snapshots;
    }

    _moveSnapshotItem(item, targetContainer) {
        if (!targetContainer || !item.actor || item.actor.is_destroyed?.())
            return;
        const currentParent = item.actor.get_parent?.();
        if (!currentParent || currentParent === targetContainer)
            return;

        const arrowSide = this._position === 'top' ? St.Side.TOP : St.Side.BOTTOM;
        const savedMenu = this._applyMenuArrowSide(item.ind, arrowSide, true, item.key);
        const savedIcons = this._collectIconsRecursive(item.actor);
        const savedActorStyle = item.group === 'start' ? (item.actor.get_style?.() || '') : undefined;

        const savedYAlign = item.actor.y_align;
        const savedXAlign = item.actor.x_align;
        item.actor.y_align = Clutter.ActorAlign.CENTER;

        let savedIndYAlign;
        let savedIndXAlign;
        if (item.ind && item.ind !== item.actor) {
            if ('y_align' in item.ind) {
                savedIndYAlign = item.ind.y_align;
                item.ind.y_align = Clutter.ActorAlign.CENTER;
            }
            if ('x_align' in item.ind)
                savedIndXAlign = item.ind.x_align;
        }

        currentParent.remove_child(item.actor);

        const isStart = item.group === 'start';
        const isSystemSlot = item.group !== 'start';
        const isScreencast = isSystemSlot && this._isScreencastIndicator(item.actor, item.ind, item.key);
        let pill = null;
        if (isStart) {
            const startBtnSize = Math.max(32, Math.round(Number(this._startSpecs.buttonSize || this._startSpecs.buttonWidth) || 48));
            const startRadius = Math.max(0, Math.round(Number(this._innerRadius) || 17));
            item.actor.x_align = Clutter.ActorAlign.CENTER;
            if (item.ind && item.ind !== item.actor && 'x_align' in item.ind)
                item.ind.x_align = Clutter.ActorAlign.CENTER;
            pill = new St.Bin({
                style_class: 'sadeem-bar-start-pill',
                style: `width: ${startBtnSize}px; height: ${startBtnSize}px; border-radius: ${startRadius}px; padding: 0px; margin: 0px;`,
                reactive: true,
                track_hover: true,
                can_focus: false,
                y_align: Clutter.ActorAlign.CENTER,
                x_align: Clutter.ActorAlign.CENTER,
                visible: item.actor.visible !== false,
            });
            pill.set_child(item.actor);
            targetContainer.add_child(pill);
        } else if (isSystemSlot && !isScreencast) {
            const pillH = Math.max(32, Math.round(Number(this._startSpecs.sysPillHeight) || 44));
            item.actor.x_align = Clutter.ActorAlign.CENTER;
            if (item.ind && item.ind !== item.actor && 'x_align' in item.ind)
                item.ind.x_align = Clutter.ActorAlign.CENTER;
            pill = new St.Bin({
                style_class: 'sadeem-bar-sys-pill',
                style: `min-height: ${pillH}px; height: ${pillH}px;`,
                reactive: true,
                track_hover: true,
                can_focus: false,
                y_align: Clutter.ActorAlign.CENTER,
                x_align: Clutter.ActorAlign.CENTER,
                visible: item.actor.visible !== false,
            });
            pill.set_child(item.actor);
            targetContainer.add_child(pill);
        } else {
            targetContainer.add_child(item.actor);
        }

        const rec = {
            key: item.key,
            ind: item.ind,
            actor: item.actor,
            pill,
            sysBtn: null,
            group: item.group,
            origParent: item.origParent,
            origIndex: item.origIndex,
            savedMenu,
            savedIcons,
            savedLabels: null,
            savedIndBoxes: null,
            savedTrackHoverActors: null,
            savedActorStyle,
            savedIndStyle: undefined,
            savedBtnStyle: undefined,
            savedBtnTrackHover: undefined,
            savedBtnYAlign: undefined,
            savedHiddenState: null,
            overrideAnchor: null,
            savedYAlign,
            savedXAlign,
            savedIndYAlign,
            savedIndXAlign,
            destroySigId: 0,
            menuOpenSigId: 0,
            actorVisSigId: 0,
            indVisSigId: 0,
            pillHoverSigId: 0,
            pillPressSigId: 0,
            repositionIdleId: 0,
        };

        const hoverCls = isStart ? 'sadeem-bar-start-pill-hover' : 'sadeem-bar-sys-pill-hover';
        const activeCls = isStart ? 'sadeem-bar-start-pill-active' : 'sadeem-bar-sys-pill-active';

        if (pill) {
            this._syncPillVisibility(rec);
            rec.pillHoverSigId = pill.connect('notify::hover', () => {
                if (pill.hover)
                    pill.add_style_class_name(hoverCls);
                else
                    pill.remove_style_class_name(hoverCls);
            });
            rec.pillPressSigId = pill.connect('button-press-event', (_p, event) => {
                if ((event.get_button?.() || 1) === 1 && event.get_source?.() === pill) {
                    item.ind?.menu?.toggle?.();
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            });
            rec.actorVisSigId = item.actor.connect('notify::visible', () => this._syncPillVisibility(rec));
            if (item.ind && item.ind !== item.actor && typeof item.ind.connect === 'function')
                rec.indVisSigId = item.ind.connect('notify::visible', () => this._syncPillVisibility(rec));
        }

        rec.destroySigId = item.actor.connect('destroy', () => {
            rec.destroySigId = 0;
            this._disconnectRecordSignals(rec);
            if (rec.pill && !rec.pill.is_destroyed?.()) {
                try {
                    rec.pill.set_child(null);
                    rec.pill.get_parent()?.remove_child(rec.pill);
                    rec.pill.destroy();
                } catch (_e) {}
                rec.pill = null;
            }
            const idx = this._relocated.indexOf(rec);
            if (idx >= 0)
                this._relocated.splice(idx, 1);
            if (!this._restoring && typeof this._onRelocationChanged === 'function')
                this._onRelocationChanged();
        });

        if (item.ind?.menu) {
            if (rec.pill && item.ind.menu.isOpen)
                rec.pill.add_style_class_name(activeCls);
            rec.menuOpenSigId = item.ind.menu.connect('open-state-changed', (_m, isOpen) => {
                if (rec.pill && !rec.pill.is_destroyed?.()) {
                    if (isOpen)
                        rec.pill.add_style_class_name(activeCls);
                    else
                        rec.pill.remove_style_class_name(activeCls);
                }
                if (isOpen && !this._restoring)
                    this._syncOpenMenuPosition(rec);
                if (!this._restoring && typeof this._onMenuStateChanged === 'function')
                    this._onMenuStateChanged(Boolean(isOpen));
            });
        }

        if (rec.group === 'start')
            this._applyStartSpecsToRecord(rec);
        else
            this._applySystemSpecsToRecord(rec);
        this._relocated.push(rec);
    }

    _watchPanelBoxes() {
        if (this._panelSignals.length > 0 || !Main.panel)
            return;

        const boxes = [
            [Main.panel._leftBox, true],
            [Main.panel._centerBox, false],
            [Main.panel._rightBox, false],
        ];
        for (const [box, isLeft] of boxes) {
            if (!box)
                continue;
            const sigId = box.connect('child-added', (_b, child) => {
                if (this._restoring || !this._panelHidden || !child)
                    return;
                let idleId = 0;
                idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    this._pendingAddIdleIds.delete(idleId);
                    if (this._restoring || !this._panelHidden || !this._targets)
                        return GLib.SOURCE_REMOVE;
                    if (child.is_destroyed?.() || child.get_parent?.() !== box)
                        return GLib.SOURCE_REMOVE;
                    this._pruneDestroyed();
                    if (this._relocated.some((r) => r.actor === child))
                        return GLib.SOURCE_REMOVE;

                    const match = this._findKeyForActor(child);
                    if (!match)
                        return GLib.SOURCE_REMOVE;
                    const group = classifyPanelKey(match.key, isLeft);
                    if (!group)
                        return GLib.SOURCE_REMOVE;

                    const origParent = (match.key === 'dateMenu' && Main.panel._centerBox)
                        ? Main.panel._centerBox
                        : box;
                    let origIndex;
                    if (match.key === 'quickSettings') {
                        origIndex = 10000;
                    } else if (origParent === Main.panel._rightBox) {
                        origIndex = 900 + this._dynamicRightSeq++;
                    } else {
                        const siblings = box.get_children();
                        origIndex = Math.max(0, siblings.indexOf(child));
                    }

                    const target = this._targetForGroup(group, this._targets);
                    if (target) {
                        this._moveSnapshotItem({
                            key: match.key,
                            ind: match.ind,
                            actor: child,
                            group,
                            origParent,
                            origIndex,
                        }, target);
                        if (typeof this._onRelocationChanged === 'function')
                            this._onRelocationChanged();
                    }
                    return GLib.SOURCE_REMOVE;
                });
                this._pendingAddIdleIds.add(idleId);
            });
            this._panelSignals.push({ obj: box, id: sigId });
        }
    }

    applyMode(layoutMode, position, targets, startSpecs = null, innerRadius = null) {
        this._pruneDestroyed();
        this._layoutMode = layoutMode || 'islands';
        this._position = position === 'top' ? 'top' : 'bottom';
        this._targets = targets;
        if (startSpecs || innerRadius !== null)
            this.updateSystemVisualSpecs(startSpecs, innerRadius);

        if (layoutMode === 'dock') {
            this.restore();
            return;
        }

        const panelBox = Main.layoutManager?.panelBox;
        if (!this._panelHidden && panelBox) {
            this._savedPanelVisible = panelBox.visible || Boolean(Main.layoutManager?.primaryMonitor?.inFullscreen);
            const tracked = this._findTrackedPanelRecord(panelBox);
            if (tracked && 'affectsStruts' in tracked) {
                this._savedPanelAffectsStruts = tracked.affectsStruts;
                tracked.affectsStruts = false;
            }
            panelBox.hide();
            panelBox.set_height(0);
            this._panelHidden = true;

            if (!this._panelVisibleGuardId) {
                this._panelVisibleGuardId = panelBox.connect('notify::visible', () => {
                    if (!this._restoring && this._panelHidden && panelBox.visible) {
                        panelBox.hide();
                        panelBox.set_height(0);
                    }
                });
            }
        }

        // Update arrow sides, alignment, visual specs & containers for already-relocated items
        const arrowSide = this._position === 'top' ? St.Side.TOP : St.Side.BOTTOM;
        for (const rec of this._relocated) {
            this._applyMenuArrowSide(rec, arrowSide, false);
            if (rec.group === 'start')
                this._applyStartSpecsToRecord(rec);
            else
                this._applySystemSpecsToRecord(rec);
            const target = this._targetForGroup(rec.group, targets);
            const hostNode = rec.pill || rec.actor;
            if (target && hostNode.get_parent() !== target) {
                try {
                    hostNode.get_parent()?.remove_child(hostNode);
                    target.add_child(hostNode);
                } catch (_e) {}
            }
        }

        // Snapshot all items currently in Main.panel before moving any
        const snapshots = this._collectSnapshotItems();
        for (const item of snapshots) {
            if (this._relocated.some((r) => r.actor === item.actor))
                continue;
            const target = this._targetForGroup(item.group, targets);
            if (target)
                this._moveSnapshotItem(item, target);
        }

        this._watchPanelBoxes();
        this._scheduleRegionUpdate();
    }

    restore() {
        this._restoring = true;
        try {
            this._cancelPendingAddIdles();
            if (this._regionsIdleId) {
                try {
                    GLib.source_remove(this._regionsIdleId);
                } catch (_e) {}
                this._regionsIdleId = 0;
            }
            this._disconnectSignals();
            this._pruneDestroyed();

            // Group relocated items by origParent and restore strictly in ascending origIndex order
            const byParent = new Map();
            for (const rec of this._relocated) {
                const parent = (rec.key === 'dateMenu' && Main.panel?._centerBox)
                    ? Main.panel._centerBox
                    : rec.origParent;
                if (!byParent.has(parent))
                    byParent.set(parent, []);
                byParent.get(parent).push(rec);
            }
            for (const [origParent, list] of byParent.entries()) {
                list.sort((a, b) => a.origIndex - b.origIndex);
                for (const rec of list) {
                    try {
                        this._disconnectRecordSignals(rec);
                        if (!rec.actor || rec.actor.is_destroyed?.())
                            continue;
                        if (rec.pill && !rec.pill.is_destroyed?.()) {
                            rec.pill.set_child(null);
                            rec.pill.get_parent()?.remove_child(rec.pill);
                            rec.pill.destroy();
                            rec.pill = null;
                        } else {
                            rec.actor.get_parent()?.remove_child(rec.actor);
                        }
                        this._restoreMenuArrowSide(rec.ind, rec.savedMenu);
                        this._restoreRecordVisualState(rec);
                        rec.actor.y_align = rec.savedYAlign;
                        rec.actor.x_align = rec.savedXAlign;
                        if (rec.ind && rec.ind !== rec.actor) {
                            if (rec.savedIndYAlign !== undefined && 'y_align' in rec.ind)
                                rec.ind.y_align = rec.savedIndYAlign;
                            if (rec.savedIndXAlign !== undefined && 'x_align' in rec.ind)
                                rec.ind.x_align = rec.savedIndXAlign;
                        }
                        if (origParent && !origParent.is_destroyed?.()) {
                            const idx = Math.max(0, Math.min(rec.origIndex, origParent.get_n_children()));
                            origParent.insert_child_at_index(rec.actor, idx);
                        }
                    } catch (_e) {}
                }
            }
            this._relocated = [];
            this._dynamicRightSeq = 0;
            this._targets = null;

            const panelBox = Main.layoutManager?.panelBox;
            if (this._panelHidden && panelBox) {
                panelBox.set_height(-1);
                panelBox.visible = this._savedPanelVisible;
                const tracked = this._findTrackedPanelRecord(panelBox);
                if (tracked && 'affectsStruts' in tracked)
                    tracked.affectsStruts = this._savedPanelAffectsStruts;
                this._panelHidden = false;
                this._scheduleRegionUpdate();
            }
        } finally {
            this._restoring = false;
        }
    }
}
