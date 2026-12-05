export const UIPanelTheme = {
    Dark: 'dark',
    Light: 'light',
    Transparent: 'transparent',
} as const;

export type UIPanelTheme = typeof UIPanelTheme[keyof typeof UIPanelTheme];

export const UIPanelThemeValues: UIPanelTheme[] = [
    UIPanelTheme.Dark,
    UIPanelTheme.Light,
    UIPanelTheme.Transparent,
];

export type UIPanelGlassStyle = {
    tint: {
        r: number;
        g: number;
        b: number;
        a: number;
    };
    backgroundScale: number;
    blurSoftness: number;
    noiseAmount: number;
    highlightStrength: number;
    borderStrength: number;
    innerGlowStrength: number;
    shadowStrength: number;
    readabilityStrength: number;
};

export type UIPanelPalette = {
    usesFrostedGlass: boolean;
    panelBackground: string;
    panelBackgroundSolid: string;
    panelBorder: string;
    panelThickness: number;
    panelShadowColor: string;
    panelShadowBlur: number;
    panelShadowOffsetY: number;
    panelHeaderBackground: string;
    textPrimary: string;
    textSecondary: string;
    textOutlineColor: string;
    textOutlineWidth: number;
    overlayBackground: string;
    inputBackground: string;
    accentButtonBackground: string;
    accentButtonHoverBackground: string;
    accentButtonText: string;
    accentButtonThickness: number;
    buttonCornerRadius: number;
    successButtonBackground: string;
    successButtonHoverBackground: string;
    successButtonText: string;
    neutralButtonBackground: string;
    neutralButtonHoverBackground: string;
    neutralButtonText: string;
    neutralButtonBorder: string;
    neutralButtonThickness: number;
    activeButtonBackground: string;
    activeButtonBorder: string;
    disabledButtonBackground: string;
    tooltipBackground: string;
    tooltipBorder: string;
    scrollBarColor: string;
    scrollBarBackground: string;
    frostedGlass: UIPanelGlassStyle | null;
};

const DARK_PANEL_PALETTE: UIPanelPalette = {
    usesFrostedGlass: false,
    panelBackground: 'rgba(0, 0, 17, 0.92)',
    panelBackgroundSolid: 'rgba(0,0,40,0.92)',
    panelBorder: 'rgba(0,204,204,0.28)',
    panelThickness: 1,
    panelShadowColor: 'rgba(0,0,40,0.35)',
    panelShadowBlur: 18,
    panelShadowOffsetY: 6,
    panelHeaderBackground: 'rgba(10,10,58,0.95)',
    textPrimary: '#ffffff',
    textSecondary: '#b8b8cc',
    textOutlineColor: 'rgba(0,0,40,0.50)',
    textOutlineWidth: 4,
    overlayBackground: 'rgba(0,0,40,0.30)',
    inputBackground: 'rgba(13,13,59,0.90)',
    accentButtonBackground: 'rgba(0,153,153,0.95)',
    accentButtonHoverBackground: 'rgba(0,204,204,0.98)',
    accentButtonText: '#ffffff',
    accentButtonThickness: 1,
    buttonCornerRadius: 18,
    successButtonBackground: 'rgba(0,230,118,0.92)',
    successButtonHoverBackground: 'rgba(0,255,130,0.96)',
    successButtonText: '#000028',
    neutralButtonBackground: 'rgba(20,20,80,0.88)',
    neutralButtonHoverBackground: 'rgba(27,27,82,0.94)',
    neutralButtonText: '#ffffff',
    neutralButtonBorder: 'rgba(0,204,204,0.35)',
    neutralButtonThickness: 1,
    activeButtonBackground: 'rgba(0,204,204,0.88)',
    activeButtonBorder: '#ffffff',
    disabledButtonBackground: 'rgba(20,20,80,0.46)',
    tooltipBackground: 'rgba(10,10,58,0.95)',
    tooltipBorder: 'rgba(0,204,204,0.35)',
    scrollBarColor: 'rgba(0,204,204,0.35)',
    scrollBarBackground: 'rgba(0,0,40,0.80)',
    frostedGlass: null,
};

const LIGHT_PANEL_PALETTE: UIPanelPalette = {
    usesFrostedGlass: false,
    panelBackground: 'rgba(255,255,255,0.90)',
    panelBackgroundSolid: 'rgba(255,255,255,0.90)',
    panelBorder: 'rgba(0,110,147,0.58)',
    panelThickness: 2,
    panelShadowColor: 'rgba(0,0,0,0.18)',
    panelShadowBlur: 16,
    panelShadowOffsetY: 5,
    panelHeaderBackground: 'rgba(239,240,241,0.94)',
    textPrimary: '#000a14',
    textSecondary: '#006e93',
    textOutlineColor: 'rgba(255,255,255,0.42)',
    textOutlineWidth: 3,
    overlayBackground: 'rgba(255,255,255,0.18)',
    inputBackground: 'rgba(235,247,248,0.90)',
    accentButtonBackground: 'rgba(0,110,147,0.92)',
    accentButtonHoverBackground: 'rgba(25,98,105,0.96)',
    accentButtonText: '#ffffff',
    accentButtonThickness: 2,
    buttonCornerRadius: 18,
    successButtonBackground: 'rgba(44,133,0,0.92)',
    successButtonHoverBackground: 'rgba(39,117,0,0.96)',
    successButtonText: '#ffffff',
    neutralButtonBackground: 'rgba(239,240,241,0.92)',
    neutralButtonHoverBackground: 'rgba(226,228,230,0.96)',
    neutralButtonText: '#000a14',
    neutralButtonBorder: 'rgba(0,110,147,0.44)',
    neutralButtonThickness: 2,
    activeButtonBackground: 'rgba(0,94,102,0.82)',
    activeButtonBorder: '#ffffff',
    disabledButtonBackground: 'rgba(216,218,221,0.62)',
    tooltipBackground: 'rgba(239,240,241,0.92)',
    tooltipBorder: 'rgba(0,110,147,0.44)',
    scrollBarColor: 'rgba(146,151,155,0.84)',
    scrollBarBackground: 'rgba(207,210,213,0.82)',
    frostedGlass: null,
};

const TRANSPARENT_PANEL_PALETTE: UIPanelPalette = {
    usesFrostedGlass: true,
    panelBackground: 'rgba(255, 255, 255, 0)',
    panelBackgroundSolid: 'rgba(255, 255, 255, 0)',
    panelBorder: 'rgba(255, 255, 255, 0.77)',
    panelThickness: 1,
    panelShadowColor: 'rgba(255, 255, 255, 0.69)',
    panelShadowBlur: 16,
    panelShadowOffsetY: 4,
    panelHeaderBackground: 'rgba(228,239,255,0.16)',
    textPrimary: '#F3F8FF',
    textSecondary: '#D5E4F8',
    textOutlineColor: 'rgba(5,10,18,0.82)',
    textOutlineWidth: 3,
    overlayBackground: 'rgba(255, 255, 255, 0.84)',
    inputBackground: 'rgba(230,240,255,0.18)',
    accentButtonBackground: 'rgba(255, 255, 255, 0.13)',
    accentButtonHoverBackground: 'rgba(255, 255, 255, 0)',
    accentButtonText: '#F7FAFF',
    accentButtonThickness: 1,
    buttonCornerRadius: 14,
    successButtonBackground: 'rgba(255, 255, 255, 0)',
    successButtonHoverBackground: 'rgba(255, 255, 255, 0)',
    successButtonText: '#082113',
    neutralButtonBackground: 'rgba(228,239,255,0.18)',
    neutralButtonHoverBackground: 'rgba(228,239,255,0.26)',
    neutralButtonText: '#F3F8FF',
    neutralButtonBorder: 'rgba(20, 88, 77, 0.51)',
    neutralButtonThickness: 1,
    activeButtonBackground: 'rgba(2, 2, 2, 0.96)',
    activeButtonBorder: 'rgba(243, 248, 255, 0.16)',
    disabledButtonBackground: 'rgba(40,52,74,0.72)',
    tooltipBackground: 'rgba(10,16,28,0.86)',
    tooltipBorder: 'rgba(228,239,255,0.44)',
    scrollBarColor: 'rgba(213,228,248,0.56)',
    scrollBarBackground: 'rgba(9,15,26,0.40)',
    frostedGlass: {
        tint: { r: 0.03, g: 0.07, b: 0.14, a: 0.14 },
        backgroundScale: 1.0,
        blurSoftness: 1.0,
        noiseAmount: 0.004,
        highlightStrength: 0.24,
        borderStrength: 0.15,
        innerGlowStrength: 0.20,
        shadowStrength: 0.10,
        readabilityStrength: 0.90,
    },
};

export function normalizeUIPanelTheme(value: unknown): UIPanelTheme {
    if (typeof value !== 'string') {
        return UIPanelTheme.Dark;
    }

    const normalized = value.toLowerCase();
    if (normalized === UIPanelTheme.Dark || normalized === UIPanelTheme.Light || normalized === UIPanelTheme.Transparent) {
        return normalized;
    }

    return UIPanelTheme.Dark;
}

export function formatUIPanelThemeLabel(theme: UIPanelTheme): string {
    if (theme === UIPanelTheme.Transparent) {
        return 'Transparent';
    }
    if (theme === UIPanelTheme.Light) {
        return 'Light';
    }
    return 'Dark';
}

export function usesFrostedGlassUIPanelTheme(theme: UIPanelTheme): boolean {
    return normalizeUIPanelTheme(theme) === UIPanelTheme.Transparent;
}

export function getUIPanelPalette(theme: UIPanelTheme): UIPanelPalette {
    const normalized = normalizeUIPanelTheme(theme);

    if (normalized === UIPanelTheme.Transparent) {
        return TRANSPARENT_PANEL_PALETTE;
    }

    if (normalized === UIPanelTheme.Light) {
        return LIGHT_PANEL_PALETTE;
    }

    return DARK_PANEL_PALETTE;
}

type ThemeListener = (theme: UIPanelTheme) => void;

export class UIPanelThemeManager {
    private static _requestedTheme: UIPanelTheme = UIPanelTheme.Dark;
    private static _activeTheme: UIPanelTheme = UIPanelTheme.Dark;
    private static _listeners = new Set<ThemeListener>();
    private static _vrCompatibilityMode = false;
    private static _mobileCompatibilityMode = false;
    private static _glassZoom: number = 1.0;
    private static _glassZoomListeners = new Set<(zoom: number) => void>();
    private static _blurSoftness: number = 1.0;
    private static _blurSoftnessListeners = new Set<(softness: number) => void>();

    private static _resolveEffectiveTheme(theme: UIPanelTheme): UIPanelTheme {
        return theme;
    }

    public static getTheme(): UIPanelTheme {
        return UIPanelThemeManager._activeTheme;
    }

    public static getRequestedTheme(): UIPanelTheme {
        return UIPanelThemeManager._requestedTheme;
    }

    public static setVRCompatibilityMode(enabled: boolean): void {
        const nextMode = !!enabled;
        if (nextMode === UIPanelThemeManager._vrCompatibilityMode) {
            return;
        }

        UIPanelThemeManager._vrCompatibilityMode = nextMode;
        const nextEffectiveTheme = UIPanelThemeManager._resolveEffectiveTheme(UIPanelThemeManager._requestedTheme);
        if (nextEffectiveTheme === UIPanelThemeManager._activeTheme) {
            return;
        }

        UIPanelThemeManager._activeTheme = nextEffectiveTheme;
        UIPanelThemeManager._listeners.forEach((listener) => {
            listener(nextEffectiveTheme);
        });
    }

    public static setTheme(theme: UIPanelTheme): void {
        const nextRequestedTheme = normalizeUIPanelTheme(theme);
        const nextEffectiveTheme = UIPanelThemeManager._resolveEffectiveTheme(nextRequestedTheme);
        const requestedThemeChanged = nextRequestedTheme !== UIPanelThemeManager._requestedTheme;
        const effectiveThemeChanged = nextEffectiveTheme !== UIPanelThemeManager._activeTheme;

        if (!requestedThemeChanged && !effectiveThemeChanged) {
            return;
        }

        UIPanelThemeManager._requestedTheme = nextRequestedTheme;
        if (!effectiveThemeChanged) {
            return;
        }

        UIPanelThemeManager._activeTheme = nextEffectiveTheme;
        UIPanelThemeManager._listeners.forEach((listener) => {
            listener(nextEffectiveTheme);
        });
    }

    public static subscribe(listener: ThemeListener, invokeImmediately = true): () => void {
        UIPanelThemeManager._listeners.add(listener);
        if (invokeImmediately) {
            listener(UIPanelThemeManager._activeTheme);
        }

        return () => {
            UIPanelThemeManager._listeners.delete(listener);
        };
    }

    public static getGlassZoom(): number {
        return UIPanelThemeManager._glassZoom;
    }

    public static setGlassZoom(zoom: number): void {
        const clamped = Math.max(0.1, Math.min(2.0, zoom));
        if (Math.abs(clamped - UIPanelThemeManager._glassZoom) < 0.001) {
            return;
        }
        UIPanelThemeManager._glassZoom = clamped;
        UIPanelThemeManager._glassZoomListeners.forEach((cb) => cb(clamped));
    }

    public static subscribeGlassZoom(callback: (zoom: number) => void, invokeImmediately = true): () => void {
        UIPanelThemeManager._glassZoomListeners.add(callback);
        if (invokeImmediately) {
            callback(UIPanelThemeManager._glassZoom);
        }
        return () => {
            UIPanelThemeManager._glassZoomListeners.delete(callback);
        };
    }

    public static getBlurSoftness(): number {
        return UIPanelThemeManager._blurSoftness;
    }

    public static setBlurSoftness(softness: number): void {
        const clamped = Math.max(0.1, Math.min(2.0, softness));
        if (Math.abs(clamped - UIPanelThemeManager._blurSoftness) < 0.001) {
            return;
        }
        UIPanelThemeManager._blurSoftness = clamped;
        UIPanelThemeManager._blurSoftnessListeners.forEach((cb) => cb(clamped));
    }

    public static subscribeBlurSoftness(callback: (softness: number) => void, invokeImmediately = true): () => void {
        UIPanelThemeManager._blurSoftnessListeners.add(callback);
        if (invokeImmediately) {
            callback(UIPanelThemeManager._blurSoftness);
        }
        return () => {
            UIPanelThemeManager._blurSoftnessListeners.delete(callback);
        };
    }

    public static setMobileCompatibilityMode(enabled: boolean): void {
        const nextMode = !!enabled;
        if (nextMode === UIPanelThemeManager._mobileCompatibilityMode) {
            return;
        }

        UIPanelThemeManager._mobileCompatibilityMode = nextMode;
        const nextEffectiveTheme = UIPanelThemeManager._resolveEffectiveTheme(UIPanelThemeManager._requestedTheme);
        if (nextEffectiveTheme === UIPanelThemeManager._activeTheme) {
            return;
        }

        UIPanelThemeManager._activeTheme = nextEffectiveTheme;
        UIPanelThemeManager._listeners.forEach((listener) => {
            listener(nextEffectiveTheme);
        });
    }

    public static detectAndApplyMobileMode(): void {
        if (typeof navigator === 'undefined' || typeof window === 'undefined') {
            return;
        }

        const isMobile = /Android|iPhone|iPod/i.test(navigator.userAgent)
            || (navigator.maxTouchPoints > 0 && window.matchMedia?.('(max-width: 768px)').matches);

        UIPanelThemeManager.setMobileCompatibilityMode(isMobile);
    }
}
