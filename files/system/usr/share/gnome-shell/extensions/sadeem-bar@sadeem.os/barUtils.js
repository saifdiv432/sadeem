// barUtils.js - Pure geometry, effective position, padding, concentric radii, intellihide & interaction helpers

export function computeEffectivePosition(layoutMode, position) {
    if (layoutMode === 'dock')
        return 'bottom';
    return position === 'top' ? 'top' : 'bottom';
}

export function computeBarGeometrySpecs(iconSize, cornerPreset = 'pill') {
    const clampedIcon = Math.max(24, Math.min(56, Math.round(Number(iconSize) || 36)));
    const buttonSize = clampedIcon + 12;
    const barHeight = Math.max(44, clampedIcon + 18);
    const sysPillHeight = Math.max(32, barHeight - 10);
    const sysIconSize = Math.max(16, Math.min(20, Math.round(15 + (clampedIcon - 24) * 0.15)));
    const sysFontSize = Math.max(12.5, Math.min(14.5, Number((12.5 + (clampedIcon - 24) * 0.06).toFixed(1))));
    const utilIconSize = Math.round(clampedIcon * 0.62);
    const startIconSize = Math.round(clampedIcon * 0.72);
    const islandHPad = cornerPreset === 'pill' ? 12 : 8;

    return {
        iconSize: clampedIcon,
        buttonWidth: buttonSize,
        buttonHeight: buttonSize,
        buttonSize,
        barHeight,
        sysPillHeight,
        sysIconSize,
        sysFontSize,
        utilIconSize,
        startIconSize,
        islandHPad,
    };
}

export function computeCornerRadius(preset, customVal, layoutMode, barHeight = 54) {
    const h = Math.max(44, Math.round(Number(barHeight) || 54));
    if (preset === 'sharp')
        return 0;
    if (preset === 'gnome')
        return 16;
    if (preset === 'pill')
        return layoutMode === 'panel' ? 18 : Math.round(h / 2);
    if (preset === 'custom')
        return Math.max(0, Math.min(32, Math.round(Number(customVal) || 0)));
    return layoutMode === 'panel' ? 18 : Math.round(h / 2);
}

export function computeInnerButtonRadius(preset, customVal, layoutMode, floating, barHeight, buttonSize) {
    const h = Math.max(44, Math.round(Number(barHeight) || 54));
    const b = Math.max(32, Math.round(Number(buttonSize) || 48));
    const outerR = computeCornerRadius(preset, customVal, layoutMode, h);

    if (preset === 'sharp')
        return 6;
    if (preset === 'gnome')
        return 11;
    if (preset === 'pill')
        return Math.round(b * 0.36);
    if (preset === 'custom')
        return Math.max(6, Math.min(Math.round(b / 2), outerR - 4));
    return Math.round(b * 0.36);
}

export function computeEdgeMargin(floating, floatingMargin) {
    if (!floating)
        return 0;
    return Math.max(0, Math.min(24, Math.round(Number(floatingMargin) || 0)));
}

export function computeOuterPadding(layoutMode, position, floating, floatingMargin) {
    const effPos = computeEffectivePosition(layoutMode, position);
    const margin = computeEdgeMargin(floating, floatingMargin);
    // Add 4px breathing space on the window-facing edge when floating so shadows are not clipped
    const innerBreath = floating ? 4 : 0;
    return {
        top: effPos === 'top' ? margin : innerBreath,
        bottom: effPos === 'bottom' ? margin : innerBreath,
        left: layoutMode === 'panel' ? margin : 0,
        right: layoutMode === 'panel' ? margin : 0,
    };
}

export function computeEffectiveOpacity(baseOpacity, dynamicOpacity, isWindowNear) {
    const base = Math.max(0.25, Math.min(1.0, Number(baseOpacity) || 0.88));
    if (dynamicOpacity && isWindowNear)
        return Math.max(base, 0.96);
    return base;
}

export function doesRectOverlapBar(rect, barRect, margin = 0) {
    if (!rect || !barRect)
        return false;
    const m = Math.max(0, Number(margin) || 0);
    return (
        rect.x < (barRect.x + barRect.width + m) &&
        (rect.x + rect.width) > (barRect.x - m) &&
        rect.y < (barRect.y + barRect.height + m) &&
        (rect.y + rect.height) > (barRect.y - m)
    );
}

export function computePreviewCloneSize(winW, winH, maxW = 220, maxH = 132) {
    const mW = Math.max(40, Math.round(Number(maxW) || 220));
    const mH = Math.max(30, Math.round(Number(maxH) || 132));
    const w = Number(winW);
    const h = Number(winH);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0)
        return { width: mW, height: mH };
    const scale = Math.min(mW / w, mH / h, 1);
    return {
        width: Math.max(1, Math.round(w * scale)),
        height: Math.max(1, Math.round(h * scale)),
    };
}

export function resolveClickAction(clickAction, winCount, isAppFocused) {
    const count = Math.max(0, Math.round(Number(winCount) || 0));
    if (count <= 0)
        return 'launch';

    if (clickAction === 'previews')
        return (count === 1 && !isAppFocused) ? 'activate' : 'previews';

    if (clickAction === 'overview')
        return (isAppFocused || count > 1) ? 'overview' : 'activate';

    if (clickAction === 'cycle')
        return isAppFocused ? 'cycle' : 'activate';

    if (clickAction === 'minimize')
        return isAppFocused ? 'minimize' : 'activate';

    // Default 'cycle-or-minimize'
    if (!isAppFocused)
        return 'activate';
    return count === 1 ? 'minimize' : 'cycle';
}

export function resolveMiddleClickAction(middleAction, winCount) {
    const count = Math.max(0, Math.round(Number(winCount) || 0));
    if (middleAction === 'none')
        return 'none';
    if (middleAction === 'close')
        return count > 0 ? 'close' : 'none';
    return 'new-window';
}

export function computeSurfaceBorderCss(layoutMode, position, floating, radiusPx, borderColor, barHeight = 54) {
    const effPos = computeEffectivePosition(layoutMode, position);
    const maxRadius = Math.round(Math.max(44, Number(barHeight) || 54) / 2);
    const r = Math.max(0, Math.min(Math.round(Number(radiusPx) || 0), maxRadius));

    if (floating) {
        return `border-radius: ${r}px; border: 1px solid ${borderColor};`;
    }

    if (layoutMode === 'panel') {
        if (effPos === 'top') {
            return (
                `border-radius: 0px; ` +
                `border-top-width: 0px; border-right-width: 0px; border-left-width: 0px; ` +
                `border-bottom: 1px solid ${borderColor};`
            );
        }
        return (
            `border-radius: 0px; ` +
            `border-right-width: 0px; border-bottom-width: 0px; border-left-width: 0px; ` +
            `border-top: 1px solid ${borderColor};`
        );
    }

    // Flushed edge-attached islands / dock: flat against monitor edge, rounded inward
    if (effPos === 'top') {
        return (
            `border-radius: 0px 0px ${r}px ${r}px; ` +
            `border: 1px solid ${borderColor}; border-top-width: 0px;`
        );
    }
    return (
        `border-radius: ${r}px ${r}px 0px 0px; ` +
        `border: 1px solid ${borderColor}; border-bottom-width: 0px;`
    );
}

export function computeIndicatorSpecs(style, windowCount, isFocused) {
    const count = Math.max(0, Math.min(4, Math.round(Number(windowCount) || 0)));
    if (count <= 0)
        return [];

    if (style === 'line')
        return [{ kind: 'line', focused: Boolean(isFocused) }];

    if (style === 'dot') {
        const dots = [];
        for (let i = 0; i < count; i++)
            dots.push({ kind: 'dot', focused: Boolean(isFocused) && i === 0 });
        return dots;
    }

    // Default 'dashes': wide dash for focused active app, short dashes for open windows up to 4
    const dashes = [];
    for (let i = 0; i < count; i++) {
        const wide = Boolean(isFocused) && i === 0;
        dashes.push({ kind: wide ? 'dash-wide' : 'dash-short', focused: Boolean(isFocused) });
    }
    return dashes;
}
