import {
    Color3,
    Color4,
    Constants,
    Effect,
    Matrix,
    Mesh,
    RenderTargetTexture,
    Scene,
    ShaderMaterial,
    StandardMaterial,
    Vector2,
    Vector3,
    type Observer,
} from '@babylonjs/core';
import { createRoundedPlane, updateRoundedPlane } from '../tools/RoundedPlane';

const PANEL_VERTEX = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;

uniform mat4 worldViewProjection;
uniform mat4 world;
uniform mat4 uRttVP;

varying vec2 vUV;
varying vec4 vRttClipPos;

void main() {
    vRttClipPos = uRttVP * world * vec4(position, 1.0);
    vUV = uv;
    gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

const PANEL_FRAGMENT = `
precision highp float;

uniform sampler2D uSceneTexture;
uniform vec2 uTexelSize;
uniform vec2 uMagnifyCenter;
uniform float uBackgroundScale;
uniform float uBlurSoftness;
uniform float uAspectRatio;
uniform vec4 uTint;
uniform float uCornerRadius;
uniform float uNoiseAmount;
uniform float uHighlightStrength;
uniform float uBorderStrength;
uniform float uInnerGlowStrength;
uniform float uShadowStrength;
uniform float uReadabilityStrength;
uniform float uTime;

varying vec2 vUV;
varying vec4 vRttClipPos;

float hash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

float roundedBoxSDF(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec3 sampleBlurred(vec2 uv, vec2 texel) {
    vec3 accum = texture2D(uSceneTexture, uv).rgb * 0.18;
    float weightSum = 0.18;

    const int TAP_COUNT = 24;
    const float GOLDEN_ANGLE = 2.39996323;

    float softnessT = clamp((uBlurSoftness - 0.1) / 1.9, 0.0, 1.0);
    float radiusScale = mix(1.6, 9.8, softnessT);
    float weightFalloff = mix(6.8, 2.8, softnessT);

    for (int i = 0; i < TAP_COUNT; i++) {
        float fi = float(i) + 0.5;
        float r = sqrt(fi / float(TAP_COUNT));
        float theta = fi * GOLDEN_ANGLE;
        vec2 dir = vec2(cos(theta), sin(theta));
        vec2 offset = dir * texel * radiusScale * r;
        float w = exp(-r * r * weightFalloff);
        accum += texture2D(uSceneTexture, uv + offset).rgb * w;
        weightSum += w;
    }

    // Wide low-weight pass softens remaining banding and keeps the blend even.
    vec2 wide = texel * radiusScale * 0.9;
    accum += texture2D(uSceneTexture, uv + vec2(wide.x, 0.0)).rgb * 0.08;
    accum += texture2D(uSceneTexture, uv - vec2(wide.x, 0.0)).rgb * 0.08;
    accum += texture2D(uSceneTexture, uv + vec2(0.0, wide.y)).rgb * 0.08;
    accum += texture2D(uSceneTexture, uv - vec2(0.0, wide.y)).rgb * 0.08;
    weightSum += 0.32;

    return accum / max(weightSum, 0.0001);
}

void main() {
    vec2 screenUV = (vRttClipPos.xy / vRttClipPos.w) * 0.5 + 0.5;
    vec2 magnifyCenter = clamp(uMagnifyCenter, vec2(0.001), vec2(0.999));
    vec2 zoomUV = magnifyCenter + (screenUV - magnifyCenter) / max(0.1, uBackgroundScale);
    zoomUV = clamp(zoomUV, vec2(0.001), vec2(0.999));

    vec3 blurred = sampleBlurred(zoomUV, uTexelSize);

    // Scale X by panel aspect so border width remains visually uniform.
    vec2 p = vec2((vUV.x - 0.5) * uAspectRatio, vUV.y - 0.5);
    float sd = roundedBoxSDF(p, vec2(0.5 * uAspectRatio, 0.5), uCornerRadius);
    float aa = max(fwidth(sd), 0.0012);
    float mask = 1.0 - smoothstep(0.0, aa, sd);

    vec3 color = mix(blurred, uTint.rgb, clamp(uTint.a, 0.0, 1.0));

    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    float targetLuma = (luma > 0.58) ? 0.40 : 0.66;
    color = mix(color, vec3(targetLuma), uReadabilityStrength * 0.20);

    float insideDist = max(-sd, 0.0);

    float borderWidth = 0.0045;
    float borderBand = (1.0 - smoothstep(borderWidth - aa, borderWidth + aa, insideDist)) * mask;

    float innerGlow = exp(-insideDist * 18.0) * uInnerGlowStrength * mask;

    float edgeHighlight = pow(1.0 - clamp(insideDist / 0.10, 0.0, 1.0), 2.0);
    float directional = clamp(0.82 + (0.5 - vUV.y) * 0.22 + (0.5 - vUV.x) * 0.12, 0.45, 1.0);
    float spec = edgeHighlight * directional * uHighlightStrength;

    float depthShadow = smoothstep(0.10, 1.0, vUV.y) * uShadowStrength * 0.026;
    color -= vec3(depthShadow);

    color += vec3(1.0) * borderBand * uBorderStrength * 0.23;
    color += vec3(0.93, 0.96, 0.99) * innerGlow * 0.14;
    color += vec3(1.0) * spec * 0.10;

    float grain = hash(vUV * 1400.0 + uTime * 31.0) * 2.0 - 1.0;
    color += grain * uNoiseAmount * 0.55;

    gl_FragColor = vec4(color, mask * 0.95);
}
`;

let shadersRegistered = false;

function ensureShadersRegistered(): void {
    if (shadersRegistered) {
        return;
    }

    shadersRegistered = true;
    Effect.ShadersStore.frostedGlassPanelVertexShader = PANEL_VERTEX;
    Effect.ShadersStore.frostedGlassPanelFragmentShader = PANEL_FRAGMENT;
}

export interface FrostedGlassPanelOptions {
    width?: number;
    height?: number;
    downsample?: number;
    tint?: Color4;
    cornerRadius?: number;
    noiseAmount?: number;
    blurSoftness?: number;
    highlightStrength?: number;
    borderStrength?: number;
    innerGlowStrength?: number;
    shadowStrength?: number;
    readabilityStrength?: number;
    backgroundScale?: number;
}

type EnableableNode = {
    isEnabled(): boolean;
    setEnabled(value: boolean): void;
};

export class FrostedGlassPanel {
    public readonly mesh: Mesh;

    private readonly _scene: Scene;
    private readonly _panelMaterial: ShaderMaterial;
    private readonly _shadowMesh: Mesh;
    private readonly _shadowMaterial: StandardMaterial;
    private readonly _captureRTT: RenderTargetTexture;
    private _beforeRenderObserver: Observer<Scene> | null = null;

    private _downsample: number;
    private _width: number;
    private _height: number;
    private _cornerRadiusNormalized: number;
    private _tint: Color4;
    private _noiseAmount: number;
    private _blurSoftness: number;
    private _highlightStrength: number;
    private _borderStrength: number;
    private _innerGlowStrength: number;
    private _shadowStrength: number;
    private _readabilityStrength: number;
    private _backgroundScale: number;
    private _estimatedBackgroundLuma = 0.50;
    private _time = 0;
    private _isUpdating = false;
    private _magnifyCenter = new Vector2(0.5, 0.5);
    private _rttVP = Matrix.Identity();

    private static readonly _localOrigin = new Vector3(0, 0, 0);

    private constructor(
        scene: Scene,
        mesh: Mesh,
        shadowMesh: Mesh,
        shadowMaterial: StandardMaterial,
        panelMaterial: ShaderMaterial,
        captureRTT: RenderTargetTexture,
        width: number,
        height: number,
        downsample: number,
        cornerRadiusNormalized: number,
        tint: Color4,
        noiseAmount: number,
        blurSoftness: number,
        highlightStrength: number,
        borderStrength: number,
        innerGlowStrength: number,
        shadowStrength: number,
        readabilityStrength: number,
        backgroundScale: number,
    ) {
        this._scene = scene;
        this.mesh = mesh;
        this._shadowMesh = shadowMesh;
        this._shadowMaterial = shadowMaterial;
        this._panelMaterial = panelMaterial;
        this._captureRTT = captureRTT;

        this._width = width;
        this._height = height;
        this._downsample = downsample;
        this._cornerRadiusNormalized = cornerRadiusNormalized;
        this._tint = tint.clone();
        this._noiseAmount = noiseAmount;
        this._blurSoftness = blurSoftness;
        this._highlightStrength = highlightStrength;
        this._borderStrength = borderStrength;
        this._innerGlowStrength = innerGlowStrength;
        this._shadowStrength = shadowStrength;
        this._readabilityStrength = readabilityStrength;
        this._backgroundScale = backgroundScale;
    }

    public static create(scene: Scene, opts: FrostedGlassPanelOptions = {}): FrostedGlassPanel {
        ensureShadersRegistered();

        const width = opts.width ?? 1.2;
        const height = opts.height ?? 0.6;
        const downsample = Math.max(1, Math.min(8, Math.round(opts.downsample ?? 3)));
        const cornerRadiusNormalized = FrostedGlassPanel._clamp(opts.cornerRadius ?? 0.06, 0, 0.45);
        const cornerRadiusWorld = FrostedGlassPanel._normalizedRadiusToWorld(cornerRadiusNormalized, width, height);
        const tint = opts.tint ?? new Color4(0.78, 0.81, 0.84, 0.18);
        const noiseAmount = FrostedGlassPanel._clamp(opts.noiseAmount ?? 0.02, 0, 0.2);
        const blurSoftness = FrostedGlassPanel._clamp(opts.blurSoftness ?? 1.0, 0.1, 2.0);
        const highlightStrength = FrostedGlassPanel._clamp(opts.highlightStrength ?? 0.52, 0, 1.2);
        const borderStrength = FrostedGlassPanel._clamp(opts.borderStrength ?? 0.7, 0, 1.4);
        const innerGlowStrength = FrostedGlassPanel._clamp(opts.innerGlowStrength ?? 0.58, 0, 1.4);
        const shadowStrength = FrostedGlassPanel._clamp(opts.shadowStrength ?? 0.32, 0, 1.4);
        const readabilityStrength = FrostedGlassPanel._clamp(opts.readabilityStrength ?? 0.56, 0, 1.5);
        const backgroundScale = FrostedGlassPanel._clamp(opts.backgroundScale ?? 1.12, 0.1, 2.0);

        const rttSize = FrostedGlassPanel._getRttSize(scene, downsample);
        const captureRTT = FrostedGlassPanel._createRtt(scene, 'FrostedGlassCapture', rttSize.width, rttSize.height);

        const mesh = createRoundedPlane('FrostedGlassPanel', {
            width,
            height,
            radius: cornerRadiusWorld,
            segments: 16,
        }, scene);
        mesh.isPickable = false;

        const panelMaterial = new ShaderMaterial(
            'FrostedGlassPanelMaterial',
            scene,
            { vertex: 'frostedGlassPanel', fragment: 'frostedGlassPanel' },
            {
                attributes: ['position', 'uv'],
                uniforms: [
                    'worldViewProjection',
                    'world',
                    'uRttVP',
                    'uTexelSize',
                    'uMagnifyCenter',
                    'uBackgroundScale',
                    'uBlurSoftness',
                    'uAspectRatio',
                    'uTint',
                    'uCornerRadius',
                    'uNoiseAmount',
                    'uHighlightStrength',
                    'uBorderStrength',
                    'uInnerGlowStrength',
                    'uShadowStrength',
                    'uReadabilityStrength',
                    'uTime',
                ],
                samplers: ['uSceneTexture'],
                needAlphaBlending: true,
            },
        );
        panelMaterial.backFaceCulling = false;
        panelMaterial.alphaMode = Constants.ALPHA_COMBINE;
        panelMaterial.setTexture('uSceneTexture', captureRTT);

        mesh.material = panelMaterial;

        const shadowMesh = createRoundedPlane('FrostedGlassShadow', {
            width: width * 1.04,
            height: height * 1.07,
            radius: cornerRadiusWorld + Math.min(width, height) * 0.025,
            segments: 14,
        }, scene);
        shadowMesh.parent = mesh;
        shadowMesh.position.z = 0.0035;
        shadowMesh.isPickable = false;

        const shadowMaterial = new StandardMaterial('FrostedGlassShadowMaterial', scene);
        shadowMaterial.disableLighting = true;
        shadowMaterial.emissiveColor = new Color3(0.05, 0.06, 0.07);
        shadowMaterial.alpha = 0.12;
        shadowMaterial.backFaceCulling = false;
        shadowMesh.material = shadowMaterial;

        const panel = new FrostedGlassPanel(
            scene,
            mesh,
            shadowMesh,
            shadowMaterial,
            panelMaterial,
            captureRTT,
            width,
            height,
            downsample,
            cornerRadiusNormalized,
            tint,
            noiseAmount,
            blurSoftness,
            highlightStrength,
            borderStrength,
            innerGlowStrength,
            shadowStrength,
            readabilityStrength,
            backgroundScale,
        );

        panel._applyMaterialUniforms();
        panel._updateReadabilityEstimate();
        panel._beforeRenderObserver = scene.onBeforeRenderObservable.add(() => {
            panel._updateFrame();
        });

        return panel;
    }

    public setTint(tint: Color4): void {
        this._tint = tint.clone();
        this._panelMaterial.setColor4('uTint', this._tint);
        this._updateReadabilityEstimate();
    }

    public setCornerRadius(normalizedRadius: number): void {
        this._cornerRadiusNormalized = FrostedGlassPanel._clamp(normalizedRadius, 0, 0.45);
        const cornerRadius = FrostedGlassPanel._normalizedRadiusToWorld(this._cornerRadiusNormalized, this._width, this._height);

        updateRoundedPlane(this.mesh, {
            width: this._width,
            height: this._height,
            radius: cornerRadius,
            segments: 16,
        });

        updateRoundedPlane(this._shadowMesh, {
            width: this._width * 1.04,
            height: this._height * 1.07,
            radius: cornerRadius + Math.min(this._width, this._height) * 0.025,
            segments: 14,
        });

        this._panelMaterial.setFloat('uCornerRadius', this._cornerRadiusNormalized);
    }

    public setEnabled(enabled: boolean): void {
        this.mesh.setEnabled(enabled);
        if (!enabled && this._beforeRenderObserver) {
            this._scene.onBeforeRenderObservable.remove(this._beforeRenderObserver);
            this._beforeRenderObserver = null;
            return;
        }

        if (enabled && !this._beforeRenderObserver) {
            this._beforeRenderObserver = this._scene.onBeforeRenderObservable.add(() => {
                this._updateFrame();
            });
        }
    }

    public setBackgroundScale(scale: number): void {
        this._backgroundScale = FrostedGlassPanel._clamp(scale, 0.1, 2.0);
        this._panelMaterial.setFloat('uBackgroundScale', this._backgroundScale);
    }

    public setNoiseAmount(amount: number): void {
        this._noiseAmount = FrostedGlassPanel._clamp(amount, 0, 0.2);
        this._panelMaterial.setFloat('uNoiseAmount', this._noiseAmount);
    }

    public setBlurSoftness(softness: number): void {
        this._blurSoftness = FrostedGlassPanel._clamp(softness, 0.1, 2.0);
        this._panelMaterial.setFloat('uBlurSoftness', this._blurSoftness);
    }

    public setHighlightStrength(strength: number): void {
        this._highlightStrength = FrostedGlassPanel._clamp(strength, 0, 1.2);
        this._panelMaterial.setFloat('uHighlightStrength', this._highlightStrength);
    }

    public setBorderStrength(strength: number): void {
        this._borderStrength = FrostedGlassPanel._clamp(strength, 0, 1.4);
        this._panelMaterial.setFloat('uBorderStrength', this._borderStrength);
    }

    public setInnerGlowStrength(strength: number): void {
        this._innerGlowStrength = FrostedGlassPanel._clamp(strength, 0, 1.4);
        this._panelMaterial.setFloat('uInnerGlowStrength', this._innerGlowStrength);
    }

    public setShadowStrength(strength: number): void {
        this._shadowStrength = FrostedGlassPanel._clamp(strength, 0, 1.4);
        this._panelMaterial.setFloat('uShadowStrength', this._shadowStrength);
        this._shadowMaterial.alpha = 0.06 + this._shadowStrength * 0.10;
    }

    public setReadabilityStrength(strength: number): void {
        this._readabilityStrength = FrostedGlassPanel._clamp(strength, 0, 1.5);
        this._panelMaterial.setFloat('uReadabilityStrength', this._readabilityStrength);
        this._updateReadabilityEstimate();
    }

    public setRenderingGroupId(renderingGroupId: number): void {
        this.mesh.renderingGroupId = renderingGroupId;
        this._shadowMesh.renderingGroupId = renderingGroupId;
    }

    public getRecommendedTextColor(): string {
        return this._estimatedBackgroundLuma > 0.58 ? '#1a2532' : '#f7fbff';
    }

    public getReadabilityOverlayColor(): string {
        return this._estimatedBackgroundLuma > 0.58
            ? 'rgba(255,255,255,0.10)'
            : 'rgba(145,156,172,0.12)';
    }

    public getRecommendedInputBackground(): string {
        return this._estimatedBackgroundLuma > 0.58
            ? 'rgba(255,255,255,0.52)'
            : 'rgba(212,221,234,0.20)';
    }

    public dispose(): void {
        if (this._beforeRenderObserver) {
            this._scene.onBeforeRenderObservable.remove(this._beforeRenderObserver);
            this._beforeRenderObserver = null;
        }

        this._panelMaterial.dispose();
        this._shadowMaterial.dispose();
        this._captureRTT.dispose();
        this.mesh.dispose(false, true);
    }

    private _applyMaterialUniforms(): void {
        const texelSize = new Vector2(1 / this._captureRTT.getRenderWidth(), 1 / this._captureRTT.getRenderHeight());
        this._panelMaterial.setVector2('uTexelSize', texelSize);
        this._panelMaterial.setVector2('uMagnifyCenter', this._magnifyCenter);
        this._panelMaterial.setMatrix('uRttVP', this._rttVP);
        this._panelMaterial.setFloat('uBackgroundScale', this._backgroundScale);
        this._panelMaterial.setFloat('uBlurSoftness', this._blurSoftness);
        this._panelMaterial.setFloat('uAspectRatio', this._width / this._height);
        this._panelMaterial.setColor4('uTint', this._tint);
        this._panelMaterial.setFloat('uCornerRadius', this._cornerRadiusNormalized);
        this._panelMaterial.setFloat('uNoiseAmount', this._noiseAmount);
        this._panelMaterial.setFloat('uHighlightStrength', this._highlightStrength);
        this._panelMaterial.setFloat('uBorderStrength', this._borderStrength);
        this._panelMaterial.setFloat('uInnerGlowStrength', this._innerGlowStrength);
        this._panelMaterial.setFloat('uShadowStrength', this._shadowStrength);
        this._panelMaterial.setFloat('uReadabilityStrength', this._readabilityStrength);
        this._panelMaterial.setFloat('uTime', this._time);
        this._shadowMaterial.alpha = 0.06 + this._shadowStrength * 0.10;
    }

    private _updateFrame(): void {
        if (this._isUpdating) {
            return;
        }

        this._isUpdating = true;
        try {
            this._resizeRenderTargetIfNeeded();

            const hiddenNodes: Array<{ node: EnableableNode; wasEnabled: boolean }> = [];
            const hideNode = (node: EnableableNode | null | undefined): void => {
                if (!node) {
                    return;
                }
                const wasEnabled = node.isEnabled();
                if (!wasEnabled) {
                    return;
                }
                node.setEnabled(false);
                hiddenNodes.push({ node, wasEnabled });
            };

            const parentNode = this.mesh.parent as EnableableNode | null;
            if (parentNode) {
                hideNode(parentNode);
            } else {
                hideNode(this.mesh);
                hideNode(this._shadowMesh);
            }

            const activeCamera = this._scene.activeCamera;
            if (activeCamera) {
                this._captureRTT.activeCamera = activeCamera;
            }

            try {
                this._captureRTT.render(false);
            } finally {
                for (let i = hiddenNodes.length - 1; i >= 0; i -= 1) {
                    hiddenNodes[i].node.setEnabled(hiddenNodes[i].wasEnabled);
                }
            }

            this._updateRttProjection();
            this._updateMagnifyCenter();

            const deltaSeconds = this._scene.getEngine().getDeltaTime() * 0.001;
            this._time += deltaSeconds;
            this._panelMaterial.setFloat('uTime', this._time);

            this._updateReadabilityEstimate();
        } finally {
            this._isUpdating = false;
        }
    }

    private _resizeRenderTargetIfNeeded(): void {
        const size = FrostedGlassPanel._getRttSize(this._scene, this._downsample);
        const widthChanged = this._captureRTT.getRenderWidth() !== size.width;
        const heightChanged = this._captureRTT.getRenderHeight() !== size.height;
        if (!widthChanged && !heightChanged) {
            return;
        }

        this._captureRTT.resize(size);
        this._panelMaterial.setVector2('uTexelSize', new Vector2(1 / size.width, 1 / size.height));
    }

    private _updateRttProjection(): void {
        const cam = this._captureRTT.activeCamera || this._scene.activeCamera;
        if (!cam) {
            return;
        }

        cam.getViewMatrix().multiplyToRef(cam.getProjectionMatrix(), this._rttVP);
        this._panelMaterial.setMatrix('uRttVP', this._rttVP);
    }

    private _updateMagnifyCenter(): void {
        const camera = this._captureRTT.activeCamera || this._scene.activeCamera;
        if (!camera) {
            this._magnifyCenter.copyFromFloats(0.5, 0.5);
            this._panelMaterial.setVector2('uMagnifyCenter', this._magnifyCenter);
            return;
        }

        const engine = this._scene.getEngine();
        const renderWidth = Math.max(1, engine.getRenderWidth());
        const renderHeight = Math.max(1, engine.getRenderHeight());
        const viewport = camera.viewport.toGlobal(renderWidth, renderHeight);
        const projected = Vector3.Project(
            FrostedGlassPanel._localOrigin,
            this.mesh.getWorldMatrix(),
            this._rttVP,
            viewport,
        );

        this._magnifyCenter.x = FrostedGlassPanel._clamp(projected.x / renderWidth, 0.001, 0.999);
        this._magnifyCenter.y = FrostedGlassPanel._clamp(projected.y / renderHeight, 0.001, 0.999);
        this._panelMaterial.setVector2('uMagnifyCenter', this._magnifyCenter);
    }

    private _updateReadabilityEstimate(): void {
        const clear = this._scene.clearColor;
        const clearLuma = FrostedGlassPanel._luma(clear.r, clear.g, clear.b);
        const tintLuma = FrostedGlassPanel._luma(this._tint.r, this._tint.g, this._tint.b);
        const mixedLuma = clearLuma * (1 - this._tint.a) + tintLuma * this._tint.a;

        const target = mixedLuma > 0.58 ? 0.42 : 0.64;
        const adapted = mixedLuma + (target - mixedLuma) * (this._readabilityStrength * 0.18);
        this._estimatedBackgroundLuma = this._estimatedBackgroundLuma * 0.90 + adapted * 0.10;
    }

    private static _createRtt(scene: Scene, name: string, width: number, height: number): RenderTargetTexture {
        const texture = new RenderTargetTexture(name, { width, height }, scene, {
            generateMipMaps: false,
            doNotChangeAspectRatio: true,
            type: Constants.TEXTURETYPE_UNSIGNED_BYTE,
            samplingMode: Constants.TEXTURE_BILINEAR_SAMPLINGMODE,
            generateDepthBuffer: true,
            generateStencilBuffer: false,
        });
        texture.clearColor = new Color4(0, 0, 0, 0);
        texture.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
        texture.renderList = null;
        return texture;
    }

    /**
     * Maximum RTT dimension.  Larger is pointless for a heavily-blurred
     * backdrop and would waste GPU time on XR headsets / 4K displays.
     */
    private static readonly _MAX_RTT_DIM = 640;

    private static _getRttSize(scene: Scene, downsample: number): { width: number; height: number } {
        const engine = scene.getEngine();
        let w = Math.max(64, Math.ceil(engine.getRenderWidth() / downsample));
        let h = Math.max(64, Math.ceil(engine.getRenderHeight() / downsample));

        const maxDim = Math.max(w, h);
        if (maxDim > FrostedGlassPanel._MAX_RTT_DIM) {
            const scale = FrostedGlassPanel._MAX_RTT_DIM / maxDim;
            w = Math.max(64, Math.ceil(w * scale));
            h = Math.max(64, Math.ceil(h * scale));
        }

        return { width: w, height: h };
    }

    private static _luma(r: number, g: number, b: number): number {
        return r * 0.2126 + g * 0.7152 + b * 0.0722;
    }

    private static _clamp(value: number, min: number, max: number): number {
        return Math.max(min, Math.min(max, value));
    }

    private static _normalizedRadiusToWorld(normalizedRadius: number, width: number, height: number): number {
        const normalized = FrostedGlassPanel._clamp(normalizedRadius, 0, 1);
        return normalized * Math.min(width, height);
    }
}
