import { Engine, Scene, type EngineOptions, type SceneOptions } from "@babylonjs/core";
import { Inspector } from "@babylonjs/inspector";
import React, { useEffect, useRef } from "react";

interface SceneComponentProps extends React.HTMLAttributes<HTMLCanvasElement> {
    antialias?: boolean;
    engineOptions?: EngineOptions;
    adaptToDeviceRatio?: boolean;
    sceneOptions?: SceneOptions;
    onRender?: (scene: Scene) => void;
    onSceneReady: (scene: Scene) => void;
}

const SceneComponent: React.FC<SceneComponentProps> = (props) => {
    const reactCanvas = useRef<HTMLCanvasElement | null>(null);
    const { antialias, engineOptions, adaptToDeviceRatio, sceneOptions, onRender, onSceneReady, ...rest } = props;

    useEffect(() => {
        const { current: canvas } = reactCanvas;
        if (!canvas) return;

        const engine = new Engine(canvas, antialias, engineOptions, adaptToDeviceRatio);
        const scene = new Scene(engine, sceneOptions);

        // Show inspector only in development mode
        if (import.meta.env.DEV || import.meta.env.MODE === 'development') {
            Inspector.Show(scene, {
                embedMode: true,
            });
        }

        if (scene.isReady()) {
            onSceneReady(scene);
        } else {
            scene.onReadyObservable.addOnce(() => onSceneReady(scene));
        }

        engine.runRenderLoop(() => {
            scene.render();
            if (onRender) onRender(scene);
        });

        const resizeObserver = new ResizeObserver(() => {
            engine.resize();
        });
        resizeObserver.observe(canvas);

        return () => {
            if (import.meta.env.DEV || import.meta.env.MODE === 'development') {
                Inspector.Hide();
            }
            resizeObserver.disconnect();
            engine.stopRenderLoop();
            scene.dispose();
            engine.dispose();
        };

    }, [antialias, engineOptions, adaptToDeviceRatio, sceneOptions, onRender, onSceneReady]);

    return (
        <canvas ref={reactCanvas} {...rest } />
    );
}

// Wrap with React.memo to prevent re-renders when parent state changes
// Only re-render if props actually change
// Custom comparison to ensure stable props don't cause re-renders
export default React.memo(SceneComponent, (prevProps, nextProps) => {
    // Return true if props are equal (skip re-render)
    // Return false if props changed (re-render)
    return (
        prevProps.antialias === nextProps.antialias &&
        prevProps.engineOptions === nextProps.engineOptions &&
        prevProps.adaptToDeviceRatio === nextProps.adaptToDeviceRatio &&
        prevProps.sceneOptions === nextProps.sceneOptions &&
        prevProps.onRender === nextProps.onRender &&
        prevProps.onSceneReady === nextProps.onSceneReady &&
        prevProps.id === nextProps.id
    );
});