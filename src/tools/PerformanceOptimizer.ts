import { AbstractMesh, Scene } from '@babylonjs/core';

interface HeavyOperationState {
    depth: number;
    originalHardwareScalingLevel: number;
    originalSkipPointerMovePicking: boolean;
}

export interface ModelPerformanceStats {
    meshCount: number;
    materialCount: number;
    totalVertices: number;
}

export class PerformanceOptimizer {
    private static heavyOperationStates = new WeakMap<Scene, HeavyOperationState>();

    public static beginHeavyOperation(scene: Scene): () => void {
        const existingState = this.heavyOperationStates.get(scene);

        if (existingState) {
            existingState.depth += 1;
            return () => this.endHeavyOperation(scene);
        }

        const engine = scene.getEngine();
        const originalHardwareScalingLevel = engine.getHardwareScalingLevel();
        const originalSkipPointerMovePicking = scene.skipPointerMovePicking;
        const boostedHardwareScaling = Math.min(2.25, Math.max(1.25, originalHardwareScalingLevel * 1.35));

        scene.skipPointerMovePicking = true;
        if (boostedHardwareScaling > originalHardwareScalingLevel) {
            engine.setHardwareScalingLevel(boostedHardwareScaling);
        }

        this.heavyOperationStates.set(scene, {
            depth: 1,
            originalHardwareScalingLevel,
            originalSkipPointerMovePicking,
        });

        return () => this.endHeavyOperation(scene);
    }

    private static endHeavyOperation(scene: Scene): void {
        const state = this.heavyOperationStates.get(scene);
        if (!state) {
            return;
        }

        state.depth -= 1;
        if (state.depth > 0) {
            return;
        }

        const engine = scene.getEngine();
        scene.skipPointerMovePicking = state.originalSkipPointerMovePicking;
        engine.setHardwareScalingLevel(state.originalHardwareScalingLevel);
        this.heavyOperationStates.delete(scene);
    }

    public static optimizeImportedModel(rootMesh: AbstractMesh, scene: Scene): ModelPerformanceStats {
        const modelMeshes = [rootMesh, ...rootMesh.getChildMeshes()];
        const materials = new Set<typeof rootMesh.material>();
        let totalVertices = 0;

        for (const mesh of modelMeshes) {
            mesh.checkCollisions = false;
            mesh.receiveShadows = false;
            mesh.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_BOUNDINGSPHERE_ONLY;

            totalVertices += mesh.getTotalVertices();

            if (mesh.material) {
                materials.add(mesh.material);
            }
        }

        for (const material of materials) {
            if (material && !material.isFrozen) {
                material.freeze();
            }
        }

        if (modelMeshes.length >= 120 || totalVertices >= 1_200_000) {
            scene.createOrUpdateSelectionOctree();
        }

        return {
            meshCount: modelMeshes.length,
            materialCount: materials.size,
            totalVertices,
        };
    }

    public static setupAdaptiveScaling(scene: Scene, getTargetFps: () => number): () => void {
        const engine = scene.getEngine();
        let smoothedFps = 60;
        let frameCounter = 0;

        const observer = scene.onAfterRenderObservable.add(() => {
            frameCounter += 1;
            if (frameCounter % 30 !== 0) {
                return;
            }

            const currentFps = engine.getFps();
            smoothedFps = (smoothedFps * 0.85) + (currentFps * 0.15);

            const targetFps = getTargetFps();
            const currentHardwareScalingLevel = engine.getHardwareScalingLevel();

            if (smoothedFps < targetFps * 0.88 && currentHardwareScalingLevel < 2.25) {
                engine.setHardwareScalingLevel(Math.min(2.25, currentHardwareScalingLevel + 0.1));
                return;
            }

            if (smoothedFps > targetFps * 1.08 && currentHardwareScalingLevel > 1) {
                engine.setHardwareScalingLevel(Math.max(1, currentHardwareScalingLevel - 0.1));
            }
        });

        return () => {
            scene.onAfterRenderObservable.remove(observer);
        };
    }
}