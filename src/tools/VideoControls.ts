import {
    ActionManager,
    ExecuteCodeAction,
    Mesh,
    MeshBuilder,
    Scene,
    Vector3,
} from '@babylonjs/core';
import {
    AdvancedDynamicTexture,
    Button,
    Control,
    Grid,
    Rectangle,
    Slider,
    TextBlock,
} from '@babylonjs/gui';
import { VideoAutoplayManager } from './VideoAutoplayManager';
import {
    getUIPanelPalette,
    UIPanelThemeManager,
    type UIPanelPalette,
    type UIPanelTheme as UIPanelThemeValue,
} from '../ui/UIPanelTheme';

// Controls auto-hide after this many ms of inactivity
const HIDE_DELAY_MS = 3_000;

// Control bar is 12 % of the video mesh height
const CONTROL_BAR_HEIGHT_RATIO = 0.12;

// Clamp world-space control bar size so very small videos are still interactable,
// while very large videos do not get an oversized controller strip.
const MIN_BAR_HEIGHT_WORLD = 0.085;
const MAX_BAR_HEIGHT_WORLD = 0.28;
const MAX_BAR_HEIGHT_RATIO = 0.32;

// Keep the bar inset from the left/right and slightly above the bottom edge.
const BAR_SIDE_MARGIN_RATIO = 0.025;
const BAR_BOTTOM_PADDING_RATIO = 0.02;
const MIN_BAR_BOTTOM_PADDING_WORLD = 0.006;
const MAX_BAR_BOTTOM_PADDING_WORLD = 0.03;

// Depth offset magnitude from the video plane to avoid z-fighting
const CONTROL_Z_OFFSET = 0.002;

// Internal texture resolution for the control bar
// 2048 × 256 gives crisp text/buttons on most displays and in XR
const TEXTURE_W = 2048;
const TEXTURE_H = 256;

// Column pixel widths that must sum to TEXTURE_W (2048)
// [lpad=14 | play=100 | progress=1510 | time=200 | mute=80 | vol=130 | rpad=14]
const COL_WIDTHS = [14, 100, 1510, 200, 80, 130, 14] as const;

type MeshActions = {
    over: any;
    out: any;
    pick: any;
};

type RegisteredVideo = {
    mesh: Mesh;
    video: HTMLVideoElement;
    width: number;
    height: number;
    actions: MeshActions;
    disposeObserver: any;
};

function formatTime(seconds: number): string {
    if (!isFinite(seconds) || isNaN(seconds)) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
}

class SharedVideoControls {
    private readonly _controlBarMesh: Mesh;
    private readonly _adt: AdvancedDynamicTexture;
    private readonly _scene: Scene;
    private readonly _entries = new Map<number, RegisteredVideo>();
    private _backgroundRect: Rectangle | null = null;
    private _activeEntry: RegisteredVideo | null = null;
    private _activeVideo: HTMLVideoElement | null = null;
    private _themeUnsubscribe: (() => void) | null = null;

    private _playPauseBtn!: Button;
    private _progressSlider!: Slider;
    private _timeText!: TextBlock;
    private _muteBtn!: Button;
    private _volumeSlider!: Slider;

    private _hideTimer: ReturnType<typeof setTimeout> | null = null;
    private _renderObserver: (() => void) | null = null;
    /** Set to true while we programmatically update the slider to avoid feedback */
    private _programmingSlider = false;
    private _disposed = false;

    private readonly _onPlay = () => this._updatePlayPauseButton();
    private readonly _onPause = () => this._updatePlayPauseButton();
    private readonly _onEnded = () => this._updatePlayPauseButton();
    private readonly _onVolumeChange = () => {
        this._updateMuteButton();
        if (!this._activeVideo) return;
        this._programmingSlider = true;
        this._volumeSlider.value = this._activeVideo.muted ? 0 : this._activeVideo.volume;
        this._programmingSlider = false;
    };

    constructor(scene: Scene) {
        this._scene = scene;

        // Shared control bar plane reused across all videos in the scene.
        // It is re-parented to whichever video is currently active.
        this._controlBarMesh = MeshBuilder.CreatePlane(
            `VideoControlBar-Shared-${scene.uniqueId}`,
            { width: 1, height: 1, sideOrientation: Mesh.DOUBLESIDE },
            scene,
        );
        // Hidden and non-pickable by default so it does not interfere with
        // gizmo selection or scene interaction while not in use.
        this._controlBarMesh.isPickable = false;
        this._controlBarMesh.isVisible = false;

        this._adt = AdvancedDynamicTexture.CreateForMesh(
            this._controlBarMesh,
            TEXTURE_W,
            TEXTURE_H,
            /* generateMipMaps */ false,
        );

        this._buildGUI();

        this._themeUnsubscribe = UIPanelThemeManager.subscribe((theme) => {
            this._applyTheme(theme);
        });

        this._setupControlBarInteraction();
        this._startProgressUpdater();
    }

    public register(videoMesh: Mesh, video: HTMLVideoElement, meshWidth: number, meshHeight: number): void {
        if (this._disposed) return;

        const existing = this._entries.get(videoMesh.uniqueId);
        if (existing) {
            existing.video = video;
            existing.width = meshWidth;
            existing.height = meshHeight;
            if (this._activeEntry?.mesh.uniqueId === videoMesh.uniqueId) {
                this._activateEntry(existing);
            }
            return;
        }

        if (!videoMesh.actionManager) {
            videoMesh.actionManager = new ActionManager(this._scene);
        }

        const overAction = videoMesh.actionManager.registerAction(
            new ExecuteCodeAction(ActionManager.OnPointerOverTrigger, () => {
                const entry = this._entries.get(videoMesh.uniqueId);
                if (!entry) return;
                this._activateEntry(entry);
                this._show();
            }),
        );
        const outAction = videoMesh.actionManager.registerAction(
            new ExecuteCodeAction(ActionManager.OnPointerOutTrigger, () => {
                if (this._activeEntry?.mesh.uniqueId === videoMesh.uniqueId) {
                    this._scheduleHide();
                }
            }),
        );
        const pickAction = videoMesh.actionManager.registerAction(
            new ExecuteCodeAction(ActionManager.OnPickTrigger, () => {
                const entry = this._entries.get(videoMesh.uniqueId);
                if (!entry) return;
                this._activateEntry(entry);
                this._show();
            }),
        );

        const disposeObserver = videoMesh.onDisposeObservable.add(() => {
            this.unregister(videoMesh);
        });

        this._entries.set(videoMesh.uniqueId, {
            mesh: videoMesh,
            video,
            width: meshWidth,
            height: meshHeight,
            actions: {
                over: overAction,
                out: outAction,
                pick: pickAction,
            },
            disposeObserver,
        });
    }

    public unregister(videoMesh: Mesh): void {
        const entry = this._entries.get(videoMesh.uniqueId);
        if (!entry) return;

        const actionManager = entry.mesh.actionManager;
        if (actionManager) {
            if (entry.actions.over) actionManager.unregisterAction(entry.actions.over);
            if (entry.actions.out) actionManager.unregisterAction(entry.actions.out);
            if (entry.actions.pick) actionManager.unregisterAction(entry.actions.pick);
        }

        if (entry.disposeObserver) {
            entry.mesh.onDisposeObservable.remove(entry.disposeObserver);
        }

        if (this._activeEntry?.mesh.uniqueId === videoMesh.uniqueId) {
            this._hide();
            this._activeEntry = null;
            this._clearActiveVideoListeners();
            this._updatePlayPauseButton();
            this._updateMuteButton();
        }

        this._entries.delete(videoMesh.uniqueId);
    }

    public hasRegistrations(): boolean {
        return this._entries.size > 0;
    }

    // ── GUI construction ────────────────────────────────────────────────────

    private _buildGUI(): void {
        // Semi-transparent dark background
        const bg = new Rectangle('vcBG');
        bg.width = 1;
        bg.height = 1;
        bg.background = 'rgba(0,0,40,0.82)';
        bg.color = 'rgba(0,204,204,0.25)';
        bg.thickness = 1;
        bg.cornerRadius = 24;
        bg.shadowColor = 'rgba(0,0,0,0.34)';
        bg.shadowBlur = 12;
        bg.shadowOffsetX = 0;
        bg.shadowOffsetY = 4;
        this._adt.addControl(bg);
        this._backgroundRect = bg;

        // 7-column grid — widths are fractional (0..1) derived from pixel widths
        const grid = new Grid('vcGrid');
        grid.width = 1;
        grid.height = 1;
        for (const w of COL_WIDTHS) {
            grid.addColumnDefinition(w / TEXTURE_W);
        }
        grid.addRowDefinition(1);
        bg.addControl(grid);

        // ── Play / Pause button (col 1) ────────────────────────────────────
        const playBtn = Button.CreateSimpleButton('vcPlay', '▶');
        playBtn.width = '92%';
        playBtn.height = '75%';
        playBtn.color = '#FFFFFF';
        playBtn.fontSize = 52;
        playBtn.fontWeight = 'bold';
        playBtn.thickness = 2;
        playBtn.background = 'rgba(20,20,80,0.88)';
        playBtn.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
        grid.addControl(playBtn, 0, 1);
        this._playPauseBtn = playBtn;

        // ── Progress / seek slider (col 2) ────────────────────────────────
        const progressSlider = new Slider('vcProgress');
        progressSlider.minimum = 0;
        progressSlider.maximum = 1;
        progressSlider.value = 0;
        progressSlider.width = '97%';
        progressSlider.height = '22px';
        progressSlider.color = '#00CCCC';
        progressSlider.background = 'rgba(0,204,204,0.20)';
        progressSlider.thumbColor = '#00CCCC';
        progressSlider.isThumbCircle = true;
        progressSlider.isThumbClamped = true;
        progressSlider.borderColor = '#00000000';
        progressSlider.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
        grid.addControl(progressSlider, 0, 2);
        this._progressSlider = progressSlider;

        // ── Time display (col 3) ───────────────────────────────────────────
        const timeText = new TextBlock('vcTime', '0:00 / 0:00');
        timeText.color = '#FFFFFF';
        timeText.fontSize = 36;
        timeText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
        timeText.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
        grid.addControl(timeText, 0, 3);
        this._timeText = timeText;

        // ── Mute toggle button (col 4) ─────────────────────────────────────
        const muteBtn = Button.CreateSimpleButton('vcMute', '🔊');
        muteBtn.width = '92%';
        muteBtn.height = '75%';
        muteBtn.color = '#FFFFFF';
        muteBtn.fontSize = 44;
        muteBtn.thickness = 2;
        muteBtn.background = 'rgba(20,20,80,0.88)';
        muteBtn.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
        grid.addControl(muteBtn, 0, 4);
        this._muteBtn = muteBtn;

        // ── Volume slider (col 5) ──────────────────────────────────────────
        const volSlider = new Slider('vcVolume');
        volSlider.minimum = 0;
        volSlider.maximum = 1;
        volSlider.value = 1;
        volSlider.width = '92%';
        volSlider.height = '22px';
        volSlider.color = '#FFFFFF';
        volSlider.background = 'rgba(0,204,204,0.20)';
        volSlider.thumbColor = '#FFFFFF';
        volSlider.isThumbCircle = true;
        volSlider.isThumbClamped = true;
        volSlider.borderColor = '#00000000';
        volSlider.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
        grid.addControl(volSlider, 0, 5);
        this._volumeSlider = volSlider;

        // ── Wire interactions ──────────────────────────────────────────────

        playBtn.onPointerUpObservable.add(() => {
            this._togglePlayPause();
            this._scheduleHide();
        });

        progressSlider.onValueChangedObservable.add((value) => {
            if (this._programmingSlider) return;
            const video = this._activeVideo;
            if (!video) return;
            const dur = video.duration;
            if (!isFinite(dur) || dur <= 0) return;
            const newTime = value * dur;
            // Only seek if the change is significant to avoid excessive seeks while dragging
            if (Math.abs(newTime - video.currentTime) > 0.25) {
                video.currentTime = newTime;
            }
            this._scheduleHide();
        });

        muteBtn.onPointerUpObservable.add(() => {
            const video = this._activeVideo;
            if (!video) return;
            video.muted = !video.muted;
            this._updateMuteButton();
            this._scheduleHide();
        });

        volSlider.onValueChangedObservable.add((value) => {
            if (this._programmingSlider) return;
            const video = this._activeVideo;
            if (!video) return;
            video.volume = value;
            if (value > 0) video.muted = false;
            this._updateMuteButton();
            this._scheduleHide();
        });
    }

    private _styleIconButton(button: Button, palette: UIPanelPalette): void {
        button.color = palette.neutralButtonText;
        button.background = palette.neutralButtonBackground;
        button.thickness = palette.neutralButtonThickness;
        button.cornerRadius = palette.buttonCornerRadius;
        button.shadowColor = palette.panelShadowColor;
        button.shadowBlur = Math.max(8, palette.panelShadowBlur - 2);
        button.shadowOffsetX = 0;
        button.shadowOffsetY = Math.max(2, palette.panelShadowOffsetY - 1);

        button.onPointerEnterObservable.clear();
        button.onPointerOutObservable.clear();

        button.onPointerEnterObservable.add(() => {
            button.background = palette.neutralButtonHoverBackground;
        });

        button.onPointerOutObservable.add(() => {
            button.background = palette.neutralButtonBackground;
        });
    }

    private _clamp(value: number, min: number, max: number): number {
        return Math.min(max, Math.max(min, value));
    }

    private _applyResponsiveControlSizing(barWidth: number, barHeight: number): void {
        // Scale visual sizes with physical bar height so controls remain tappable in XR/mobile.
        const heightScale = this._clamp(barHeight / 0.12, 0.72, 1.4);
        const compact = barWidth < 0.95;
        const ultraCompact = barWidth < 0.7;

        this._playPauseBtn.width = compact ? '96%' : '92%';
        this._muteBtn.width = compact ? '96%' : '92%';
        this._progressSlider.width = ultraCompact ? '88%' : compact ? '92%' : '97%';
        this._volumeSlider.width = ultraCompact ? '82%' : compact ? '88%' : '92%';

        this._playPauseBtn.fontSize = Math.round(this._clamp(52 * heightScale, 30, 60));
        this._muteBtn.fontSize = Math.round(this._clamp(44 * heightScale, 26, 52));
        this._timeText.fontSize = Math.round(this._clamp(36 * heightScale, 18, 42));

        const sliderHeightPx = Math.round(this._clamp(22 * heightScale, 14, 30));
        this._progressSlider.height = `${sliderHeightPx}px`;
        this._volumeSlider.height = `${sliderHeightPx}px`;

        // In very narrow layouts prioritize primary playback controls.
        this._timeText.isVisible = !ultraCompact;
        this._volumeSlider.isVisible = barWidth >= 0.55;
    }

    private _computeControlBarLayout(entry: RegisteredVideo): { barWidth: number; barHeight: number; y: number } {
        const targetBarHeight = entry.height * CONTROL_BAR_HEIGHT_RATIO;
        const maxBarHeight = Math.min(MAX_BAR_HEIGHT_WORLD, entry.height * MAX_BAR_HEIGHT_RATIO);
        const minBarHeight = Math.min(MIN_BAR_HEIGHT_WORLD, maxBarHeight);
        const barHeight = this._clamp(targetBarHeight, minBarHeight, maxBarHeight);

        const sideMargin = Math.min(entry.width * BAR_SIDE_MARGIN_RATIO, 0.04);
        const barWidth = this._clamp(entry.width - (sideMargin * 2), entry.width * 0.7, entry.width);

        const bottomPadding = this._clamp(
            entry.height * BAR_BOTTOM_PADDING_RATIO,
            MIN_BAR_BOTTOM_PADDING_WORLD,
            MAX_BAR_BOTTOM_PADDING_WORLD,
        );

        const minY = -(entry.height / 2) + (barHeight / 2);
        const maxY = (entry.height / 2) - (barHeight / 2);
        const y = this._clamp(minY + bottomPadding, minY, maxY);

        return {
            barWidth,
            barHeight,
            y,
        };
    }

    private _applyTheme(theme: UIPanelThemeValue): void {
        const palette = getUIPanelPalette(theme);

        if (this._backgroundRect) {
            this._backgroundRect.background = palette.panelBackgroundSolid;
            this._backgroundRect.color = palette.panelBorder;
            this._backgroundRect.thickness = palette.panelThickness;
            this._backgroundRect.cornerRadius = Math.max(14, palette.buttonCornerRadius);
            this._backgroundRect.shadowColor = palette.panelShadowColor;
            this._backgroundRect.shadowBlur = palette.panelShadowBlur;
            this._backgroundRect.shadowOffsetY = palette.panelShadowOffsetY;
        }

        if (this._timeText) {
            this._timeText.color = palette.textPrimary;
            this._timeText.outlineColor = 'transparent';
            this._timeText.outlineWidth = 0;
        }

        if (this._progressSlider) {
            this._progressSlider.color = palette.accentButtonBackground;
            this._progressSlider.thumbColor = palette.accentButtonBackground;
            this._progressSlider.background = palette.inputBackground;
        }

        if (this._volumeSlider) {
            this._volumeSlider.color = palette.neutralButtonText;
            this._volumeSlider.thumbColor = palette.neutralButtonText;
            this._volumeSlider.background = palette.inputBackground;
        }

        if (this._playPauseBtn) {
            this._styleIconButton(this._playPauseBtn, palette);
        }

        if (this._muteBtn) {
            this._styleIconButton(this._muteBtn, palette);
        }
    }

    private _setupControlBarInteraction(): void {
        this._controlBarMesh.actionManager = new ActionManager(this._scene);

        this._controlBarMesh.actionManager.registerAction(
            new ExecuteCodeAction(ActionManager.OnPointerOverTrigger, () => {
                this._clearHideTimer();
            }),
        );

        this._controlBarMesh.actionManager.registerAction(
            new ExecuteCodeAction(ActionManager.OnPointerOutTrigger, () => {
                this._scheduleHide();
            }),
        );
    }

    private _activateEntry(entry: RegisteredVideo): void {
        this._activeEntry = entry;
        this._setActiveVideo(entry.video);
        this._syncControlBarTransform(entry);
    }

    private _syncControlBarTransform(entry: RegisteredVideo): void {
        const layout = this._computeControlBarLayout(entry);
        let zSign = -1;

        if (this._scene.activeCamera) {
            // Put controls on the side nearest the active camera so they remain visible
            // regardless of mesh winding/orientation history.
            entry.mesh.computeWorldMatrix(true);
            const inverseWorld = entry.mesh.getWorldMatrix().clone();
            inverseWorld.invert();
            const cameraWorldPosition = this._scene.activeCamera.globalPosition || this._scene.activeCamera.position;
            const localCameraPosition = Vector3.TransformCoordinates(cameraWorldPosition, inverseWorld);
            zSign = localCameraPosition.z >= 0 ? 1 : -1;
        }

        this._controlBarMesh.parent = entry.mesh;
        this._controlBarMesh.scaling.set(layout.barWidth, layout.barHeight, 1);
        this._controlBarMesh.position.set(0, layout.y, CONTROL_Z_OFFSET * zSign);
        this._controlBarMesh.rotationQuaternion = null;
        this._controlBarMesh.rotation.set(0, 0, 0);
        this._controlBarMesh.renderingGroupId = entry.mesh.renderingGroupId;

        this._applyResponsiveControlSizing(layout.barWidth, layout.barHeight);
    }

    private _setActiveVideo(video: HTMLVideoElement): void {
        if (this._activeVideo === video) return;

        this._clearActiveVideoListeners();
        this._activeVideo = video;

        video.addEventListener('play', this._onPlay);
        video.addEventListener('pause', this._onPause);
        video.addEventListener('ended', this._onEnded);
        video.addEventListener('volumechange', this._onVolumeChange);

        this._programmingSlider = true;
        this._volumeSlider.value = video.muted ? 0 : video.volume;
        this._programmingSlider = false;

        this._updatePlayPauseButton();
        this._updateMuteButton();
    }

    private _clearActiveVideoListeners(): void {
        if (!this._activeVideo) return;

        this._activeVideo.removeEventListener('play', this._onPlay);
        this._activeVideo.removeEventListener('pause', this._onPause);
        this._activeVideo.removeEventListener('ended', this._onEnded);
        this._activeVideo.removeEventListener('volumechange', this._onVolumeChange);
        this._activeVideo = null;
    }

    // ── Per-frame progress update ───────────────────────────────────────────

    private _startProgressUpdater(): void {
        const update = () => {
            if (this._disposed || !this._controlBarMesh.isVisible || !this._activeVideo) return;

            const dur = this._activeVideo.duration;
            const ct = this._activeVideo.currentTime;

            this._programmingSlider = true;
            if (isFinite(dur) && dur > 0) {
                this._progressSlider.value = ct / dur;
                this._timeText.text = `${formatTime(ct)} / ${formatTime(dur)}`;
            } else {
                // Live stream or duration not yet known
                this._progressSlider.value = 0;
                this._timeText.text = formatTime(ct);
            }
            this._programmingSlider = false;
        };

        this._scene.registerBeforeRender(update);
        this._renderObserver = update;
    }

    // ── Button label helpers ────────────────────────────────────────────────

    private _updatePlayPauseButton(): void {
        if (this._disposed) return;
        const tb = this._playPauseBtn.textBlock;
        if (!tb) return;

        if (!this._activeVideo) {
            tb.text = '▶';
            return;
        }

        tb.text = this._activeVideo.paused || this._activeVideo.ended ? '▶' : '⏸';
    }

    private _updateMuteButton(): void {
        if (this._disposed) return;
        const tb = this._muteBtn.textBlock;
        if (!tb) return;

        if (!this._activeVideo) {
            tb.text = '🔇';
            return;
        }

        tb.text = this._activeVideo.muted || this._activeVideo.volume === 0 ? '🔇' : '🔊';
    }

    // ── Playback toggle ─────────────────────────────────────────────────────

    private _togglePlayPause(): void {
        const video = this._activeVideo;
        if (!video) return;

        if (video.paused || video.ended) {
            // Use VideoAutoplayManager so the play attempt is tracked correctly
            VideoAutoplayManager.playVideo(video, /* force */ true).catch(() => {});
        } else {
            video.pause();
        }
    }

    // ── Visibility management ───────────────────────────────────────────────

    private _show(): void {
        if (this._disposed || !this._activeEntry || !this._activeVideo) return;
        this._controlBarMesh.isVisible = true;
        this._controlBarMesh.isPickable = true;
        this._scheduleHide();
    }

    private _hide(): void {
        if (this._disposed) return;
        this._clearHideTimer();
        this._controlBarMesh.isVisible = false;
        this._controlBarMesh.isPickable = false;
    }

    private _clearHideTimer(): void {
        if (this._hideTimer !== null) {
            clearTimeout(this._hideTimer);
            this._hideTimer = null;
        }
    }

    /** Cancel any existing hide timer and start a fresh HIDE_DELAY_MS countdown. */
    private _scheduleHide(): void {
        this._clearHideTimer();
        this._hideTimer = setTimeout(() => this._hide(), HIDE_DELAY_MS);
    }

    public dispose(): void {
        if (this._disposed) return;
        this._disposed = true;

        if (this._themeUnsubscribe) {
            this._themeUnsubscribe();
            this._themeUnsubscribe = null;
        }

        this._clearHideTimer();
        this._hide();

        if (this._renderObserver) {
            this._scene.unregisterBeforeRender(this._renderObserver);
            this._renderObserver = null;
        }

        this._entries.forEach((entry) => {
            const actionManager = entry.mesh.actionManager;
            if (actionManager) {
                if (entry.actions.over) actionManager.unregisterAction(entry.actions.over);
                if (entry.actions.out) actionManager.unregisterAction(entry.actions.out);
                if (entry.actions.pick) actionManager.unregisterAction(entry.actions.pick);
            }
            if (entry.disposeObserver) {
                entry.mesh.onDisposeObservable.remove(entry.disposeObserver);
            }
        });
        this._entries.clear();
        this._activeEntry = null;

        this._clearActiveVideoListeners();

        try {
            this._adt.dispose();
        } catch {
            // ignore repeated dispose
        }

        if (!this._controlBarMesh.isDisposed()) {
            this._controlBarMesh.dispose();
        }
    }
}

/**
 * Lightweight per-video registration handle backed by a shared per-scene
 * control overlay instance. Creating many videos does not create many players.
 */
export class VideoControls {
    private static readonly _sharedByScene = new Map<number, SharedVideoControls>();

    private readonly _sceneId: number;
    private readonly _mesh: Mesh;
    private _disposed = false;

    constructor(
        videoMesh: Mesh,
        video: HTMLVideoElement,
        meshWidth: number,
        meshHeight: number,
        scene: Scene,
    ) {
        this._sceneId = scene.uniqueId;
        this._mesh = videoMesh;

        let shared = VideoControls._sharedByScene.get(this._sceneId);
        if (!shared) {
            shared = new SharedVideoControls(scene);
            VideoControls._sharedByScene.set(this._sceneId, shared);
        }

        shared.register(videoMesh, video, meshWidth, meshHeight);
    }

    public dispose(): void {
        if (this._disposed) return;
        this._disposed = true;

        const shared = VideoControls._sharedByScene.get(this._sceneId);
        if (!shared) return;

        shared.unregister(this._mesh);

        if (!shared.hasRegistrations()) {
            shared.dispose();
            VideoControls._sharedByScene.delete(this._sceneId);
        }
    }
}
