import { AbstractMesh, Matrix, PickingInfo, Vector3, type Scene } from "@babylonjs/core";
import { Button as BabylonButton } from "@babylonjs/gui";

export class DraggableButton {
    private _button: BabylonButton;
    private _isDragging: boolean = false;
    private _getDomeMesh: () => AbstractMesh | null;
    private _onSpawn: (spawnPos: Vector3) => void | Promise<void>;

    constructor(button: BabylonButton, onSpawn: (spawnPos: Vector3) => void | Promise<void>, getDomeMesh: () => AbstractMesh | null, scene: Scene) {
        this._button = button;
        this._getDomeMesh = getDomeMesh;
        this._onSpawn = onSpawn;

        this._button.onPointerDownObservable.add(() => {
            this._isDragging = true;
        });

        scene.getEngine().getRenderingCanvas()?.addEventListener("pointerup", async (pointerEvent) => {
            if (!this._isDragging) {
                return;
            }
            this._isDragging = false;
            this._button._forcePointerUp();

            const ray = scene.createPickingRay(
                pointerEvent.clientX,
                pointerEvent.clientY,
                Matrix.Identity(),
                scene.activeCamera
            );

            // Try to place the spawned video at the dome mesh by performing a pickWithRay.
            // Temporarily enable dome picking if it is disabled so the pick can hit the mesh.
            let pick: PickingInfo | null = null;
            const domeMesh = this._getDomeMesh();
            if (domeMesh !== null) {
                const prevPickable = domeMesh.isPickable;
                domeMesh.isPickable = true;
                pick = scene.pickWithRay(ray, (m) => m === domeMesh);
                domeMesh.isPickable = prevPickable;
            }

            let spawnPos: Vector3;
            if (pick && pick.hit && pick.pickedMesh === domeMesh && pick.pickedPoint) {
                // Move slightly toward the dome center from the surface to avoid z-fighting
                const toCenter = Vector3.Zero().subtract(pick.pickedPoint).normalize();
                spawnPos = pick.pickedPoint.add(toCenter.scale(0.2));
            } else {
                // Fallback: Position 1 meter in front of the camera along that ray
                spawnPos = ray.origin.add(ray.direction.scale(1.0));
            }

            // Call the spawn callback with the calculated position
            await this._onSpawn(spawnPos);
        });
    }
}

declare module "@babylonjs/gui" {
    interface Button {
        MakeDraggable(onSpawn: (spawnPos: Vector3) => void | Promise<void>, getDomeMesh: () => AbstractMesh | null, scene: Scene): DraggableButton;
    }
}

BabylonButton.prototype.MakeDraggable = function (onSpawn: (spawnPos: Vector3) => void | Promise<void>, getDomeMesh: () => AbstractMesh | null, scene: Scene): DraggableButton {
    const draggableButton = new DraggableButton(this, onSpawn, getDomeMesh, scene);
    return draggableButton;
}