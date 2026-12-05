import { AbstractMesh, GizmoManager, ImportMeshAsync, Scene, TransformNode, Vector3, MeshBuilder } from '@babylonjs/core';
import { GaussianSplattingMesh } from '@babylonjs/core/Meshes/GaussianSplatting/gaussianSplattingMesh';
import type { IEditableObject, PropertyMetadata } from '../ui/PropertyMetadata';
import { PropertyType } from '../ui/PropertyMetadata';

export class CreateSplat implements IEditableObject {
    private _splatUrl: string;
    private _mesh: AbstractMesh;
    private _boundingBox: AbstractMesh | null = null;
    private _propertyChangeCallbacks: ((key: string, value: any) => void)[] = [];
    private _scene: Scene;
    private _gizmoManager: GizmoManager;
    private _isUpdating = false;

    public set position(position: Vector3) {
        this._mesh.position = position;
    }

    public get mesh() {
        return this._mesh;
    }

    private constructor(splatUrl: string, gizmoManager: GizmoManager, scene: Scene, mesh: GaussianSplattingMesh, parent?: TransformNode) {
        this._splatUrl = splatUrl;
        this._scene = scene;
        this._gizmoManager = gizmoManager;
        this._mesh = mesh;

        // Set parent if provided
        if (parent) {
            this._mesh.parent = parent;
        }

        // Create invisible bounding box for easier selection
        this._createBoundingBoxHelper();

        // Make mesh attachable to gizmo manager
        gizmoManager.attachableMeshes?.push(this._mesh);

        // Store metadata for serialization
        this._mesh.metadata = {
            splatUrl: this._splatUrl,
            editableObject: this, // Store reference to this object
        };

        // Clean up
        this._mesh.onDisposeObservable.add(() => {
            // Detach if currently attached
            if (gizmoManager.attachedMesh === this._mesh) {
                gizmoManager.attachToMesh(null);
            }
            const index = gizmoManager.attachableMeshes?.indexOf(this._mesh);
            if (index !== undefined && index !== -1) {
                gizmoManager.attachableMeshes?.splice(index, 1);
            }
            // Dispose bounding box helper
            if (this._boundingBox) {
                this._boundingBox.dispose();
                this._boundingBox = null;
            }
        });

        // Watch for scaling changes via gizmo to update UI
        this._mesh.onAfterWorldMatrixUpdateObservable.add(() => {
            this._notifyPropertyChanged("scale", this._mesh.scaling.x);
        });
    }

    /**
     * Create an invisible bounding box helper for easier selection of the splat.
     * Since Gaussian splats are point clouds, they're difficult to pick/select.
     * This creates a larger, invisible box mesh that serves as a collider.
     */
    private _createBoundingBoxHelper(): void {
        // Dispose existing bounding box if any
        if (this._boundingBox) {
            this._boundingBox.dispose();
        }

        // Force update the world matrix and bounding info for the splat mesh
        this._mesh.computeWorldMatrix(true);
        
        // For Gaussian splats, we might need to check if bounding info exists
        let boundingInfo = this._mesh.getBoundingInfo();
        
        // If bounding info doesn't exist or is invalid, try to compute it
        if (!boundingInfo || boundingInfo.boundingBox.extendSize.length() < 0.01) {
            console.warn("Bounding info is invalid or too small, attempting to recompute...");
            // Force geometry update
            if ((this._mesh as any).updateVerticesData) {
                (this._mesh as any).synchronizeInstances();
            }
            this._mesh.computeWorldMatrix(true);
            boundingInfo = this._mesh.getBoundingInfo();
        }
        
        // Use the unscaled size - when parented to the mesh, it will inherit the mesh's scale
        const size = boundingInfo.boundingBox.extendSize.scale(2);

        // Ensure size is valid (not zero or near-zero)
        const minSize = 0.5;
        const actualSize = new Vector3(
            Math.max(size.x, minSize),
            Math.max(size.y, minSize),
            Math.max(size.z, minSize)
        );

        // Create a box mesh that matches the splat's bounding box
        this._boundingBox = MeshBuilder.CreateBox(
            "splatBoundingHelper",
            {
                width: actualSize.x,
                height: actualSize.y,
                depth: actualSize.z,
            },
            this._scene
        );

        // Make it invisible but pickable
        // Using visibility = 0 instead of isVisible = false keeps it pickable
        this._boundingBox.visibility = 0;
        this._boundingBox.isPickable = true;

        // Optional: Set visibility = 0.2 to see the bounding box during development (semi-transparent)
        // this._boundingBox.visibility = 0.2;

        // Parent it to the splat mesh so it moves with it
        this._boundingBox.parent = this._mesh;

        // The bounding box should be centered at the geometry's local center
        // Use the minimum and maximum points to calculate the local center
        const min = boundingInfo.boundingBox.minimum;
        const max = boundingInfo.boundingBox.maximum;
        const localCenter = min.add(max).scale(0.5);
        
        this._boundingBox.position = localCenter;

        // Metadata to identify this as a helper
        this._boundingBox.metadata = {
            isSplatBoundingHelper: true,
            splatMesh: this._mesh,
        };
    }

    /**
     * Resolve the preferred splat file format
     * Order of preference: .sog, .spz, .splat, .ply
     * Returns the URL with the preferred extension if the file exists
     */
    private static async resolvePreferredFormat(baseUrl: string): Promise<string> {
        if (new URL(baseUrl, document.baseURI).href.startsWith(new URL(import.meta.env.BASE_URL + 'local-media/', document.baseURI).href)) return baseUrl;
        if (new URL(baseUrl, document.baseURI).href.startsWith(new URL(import.meta.env.BASE_URL + 'cloud-media/', document.baseURI).href)) return baseUrl;
        // Remove any existing extension from the base URL
        const urlWithoutExt = baseUrl.replace(/\.(sog|spz|splat|ply)$/i, '');

        // Order of preference
        const extensions = ['.sog', '.spz', '.splat', '.ply'];

        // Try each extension in order
        for (const ext of extensions) {
            const testUrl = urlWithoutExt + ext;
            try {
                // Try to fetch with HEAD request to check if file exists
                const response = await fetch(testUrl, { method: 'HEAD' });
                if (response.ok) {
                    return testUrl;
                }
            } catch (e) {
                // Continue to next extension
            }
        }

        // Fallback to original URL if none found
        return baseUrl;
    }

    public static async create(splatUrl: string, gizmoManager: GizmoManager, scene: Scene, parent?: TransformNode): Promise<CreateSplat> {
        // Resolve the preferred format
        const resolvedUrl = await CreateSplat.resolvePreferredFormat(splatUrl);

        // Load the Gaussian Splat
        const result = await ImportMeshAsync(resolvedUrl, scene);
        
        if (result.meshes.length === 0) {
            throw new Error("Failed to load splat mesh from " + resolvedUrl);
        }
        
        const mesh = result.meshes[0] as GaussianSplattingMesh;

        // Set mesh name for serialization
        mesh.name = 'SplatMesh';

        // Ensure mesh is pickable
        mesh.isPickable = true;

        // Create instance
        const instance = new CreateSplat(resolvedUrl, gizmoManager, scene, mesh, parent);

        // Set initial position at origin with no rotation
        instance._mesh.position = Vector3.Zero();
        instance._mesh.rotation = Vector3.Zero();
        instance._mesh.scaling = new Vector3(0.1, 0.1, 0.1);

        return instance;
    }

    // IEditableObject implementation
    public getEditableProperties(): PropertyMetadata[] {
        return [
            {
                name: "Splat URL",
                key: "splatUrl",
                type: PropertyType.String,
                browsable: true,
                browseAssetType: 'splat',
            },
            {
                name: "Scale",
                key: "scale",
                type: PropertyType.Slider,
                min: 0,
                max: 10,
                step: 0.1,
            },
        ];
    }

    public getPropertyValue(key: string): any {
        switch (key) {
            case "splatUrl":
                return this._splatUrl;
            case "scale":
                return this._mesh.scaling.x;
            default:
                return undefined;
        }
    }

    public setPropertyValue(key: string, value: any): void {
        switch (key) {
            case "splatUrl":
                if (typeof value === "string" && value !== this._splatUrl) {
                    this._updateSplat(value);
                }
                break;
            case "scale":
                if (typeof value === "number") {
                    this._mesh.scaling = new Vector3(value, value, value);
                    this._notifyPropertyChanged("scale", value);
                }
                break;
        }
    }

    private async _updateSplat(newSplatUrl: string): Promise<void> {
        // Prevent concurrent updates
        if (this._isUpdating) {
            console.warn("_updateSplat already in progress, ignoring duplicate call");
            return;
        }
        this._isUpdating = true;

        try {
            const oldScale = this._mesh.scaling.clone();
            const oldPosition = this._mesh.position.clone();
            const oldRotation = this._mesh.rotation.clone();
            const oldParent = this._mesh.parent;

        // Detach gizmo if attached to this mesh
        if (this._gizmoManager.attachedMesh === this._mesh) {
            this._gizmoManager.attachToMesh(null);
        }

        // Remove old mesh from gizmo manager
        const index = this._gizmoManager.attachableMeshes?.indexOf(this._mesh);
        if (index !== undefined && index !== -1) {
            this._gizmoManager.attachableMeshes?.splice(index, 1);
        }

        // Dispose old bounding box
        if (this._boundingBox) {
            this._boundingBox.dispose();
            this._boundingBox = null;
        }

        // Store reference to old mesh (but don't null out this._mesh yet)
        const oldMesh = this._mesh;

        // Dispose old mesh
        oldMesh.dispose(false, true);

        // Resolve the preferred format
        const resolvedUrl = await CreateSplat.resolvePreferredFormat(newSplatUrl);

        // Load new splat
        const result = await ImportMeshAsync(resolvedUrl, this._scene);
        
        // Get the first mesh (should be the GaussianSplattingMesh)
        if (result.meshes.length === 0) {
            throw new Error("Failed to load splat mesh from " + resolvedUrl);
        }
        
        const mesh = result.meshes[0] as GaussianSplattingMesh;

        // Set parent IMMEDIATELY before doing anything else
        if (oldParent) {
            mesh.parent = oldParent;
        }

        // Set mesh name for serialization
        mesh.name = 'SplatMesh';

        // Apply transforms - preserve position, rotation, and scale from old mesh
        mesh.position = oldPosition;
        mesh.rotation = oldRotation;
        mesh.scaling = oldScale;

        // Ensure mesh is pickable
        mesh.isPickable = true;

        // Update reference
        this._mesh = mesh;
        this._splatUrl = resolvedUrl;

        // Update metadata
        this._mesh.metadata = {
            splatUrl: this._splatUrl,
            editableObject: this,
        };

        // Wait for multiple render frames to ensure bounding info is accurate
        await new Promise(resolve => {
            let frameCount = 0;
            const checkFrame = () => {
                frameCount++;
                if (frameCount >= 3) {
                    this._scene.onAfterRenderObservable.removeCallback(checkFrame);
                    resolve(undefined);
                }
            };
            this._scene.onAfterRenderObservable.add(checkFrame);
        });
        
        // Force one more update before creating bounding box
        this._mesh.computeWorldMatrix(true);
        
        // Create new bounding box helper
        this._createBoundingBoxHelper();

        // Re-add to gizmoManager
        this._gizmoManager.attachableMeshes?.push(this._mesh);
        
        this._notifyPropertyChanged("splatUrl", resolvedUrl);
        } finally {
            this._isUpdating = false;
        }
    }

    private _notifyPropertyChanged(key: string, value: any): void {
        this._propertyChangeCallbacks.forEach(callback => callback(key, value));
    }

    public onPropertyChanged(callback: (key: string, value: any) => void): () => void {
        this._propertyChangeCallbacks.push(callback);
        return () => {
            const index = this._propertyChangeCallbacks.indexOf(callback);
            if (index !== -1) {
                this._propertyChangeCallbacks.splice(index, 1);
            }
        };
    }

    public dispose(): void {
        // Dispose bounding box helper
        if (this._boundingBox) {
            this._boundingBox.dispose();
            this._boundingBox = null;
        }
        // Dispose main mesh
        this._mesh.dispose(false, true);
    }

    /**
     * Serialize to JSON for saving
     */
    public toJSON(): any {
        return {
            type: "splat",
            splatUrl: this._splatUrl,
            position: {
                x: this._mesh.position.x,
                y: this._mesh.position.y,
                z: this._mesh.position.z,
            },
            rotation: {
                x: this._mesh.rotation.x,
                y: this._mesh.rotation.y,
                z: this._mesh.rotation.z,
            },
            scaling: {
                x: this._mesh.scaling.x,
                y: this._mesh.scaling.y,
                z: this._mesh.scaling.z,
            },
        };
    }

    /**
     * Deserialize from JSON
     */
    public static async fromJSON(data: any, gizmoManager: GizmoManager, scene: Scene, parent?: TransformNode): Promise<CreateSplat> {
        const instance = await CreateSplat.create(data.splatUrl, gizmoManager, scene, parent);

        if (data.position) {
            instance._mesh.position = new Vector3(data.position.x, data.position.y, data.position.z);
        }
        if (data.rotation) {
            instance._mesh.rotation = new Vector3(data.rotation.x, data.rotation.y, data.rotation.z);
        }
        if (data.scaling) {
            instance._mesh.scaling = new Vector3(data.scaling.x, data.scaling.y, data.scaling.z);
        }

        return instance;
    }
}
