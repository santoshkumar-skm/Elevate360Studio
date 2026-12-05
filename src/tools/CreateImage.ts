import { GizmoManager, Material, Mesh, Scene, SixDofDragBehavior, StandardMaterial, Texture, TransformNode, Vector3 } from '@babylonjs/core';
import type { IEditableObject, PropertyMetadata } from '../ui/PropertyMetadata';
import { PropertyType } from '../ui/PropertyMetadata';
import { createRoundedPlane } from './RoundedPlane';

export class CreateImage implements IEditableObject {
    private _imageUrl: string;
    private _mesh: Mesh;
    private _texture: Texture;
    private _material: StandardMaterial;
    private _dragBehavior: SixDofDragBehavior | null = null;
    private _propertyChangeCallbacks: ((key: string, value: any) => void)[] = [];
    private _scene: Scene;
    private _gizmoManager: GizmoManager;
    private _width: number = 1;
    private _height: number = 1;

    public set position(position: Vector3) {
        this._mesh.position = position;
    }

    public get mesh() {
        return this._mesh;
    }

    public get texture() {
        return this._texture;
    }

    private constructor(imageUrl: string, gizmoManager: GizmoManager, scene: Scene, parent?: TransformNode) {
        this._imageUrl = imageUrl;
        this._scene = scene;
        this._gizmoManager = gizmoManager;

        // Image Texture
        this._texture = new Texture(this._imageUrl, scene);
        this._texture.hasAlpha = true;

        // Mesh with rounded corners
        this._mesh = createRoundedPlane("ImagePlane", { 
            width: 1, 
            height: 1, 
            radius: 0.05 
        }, scene);

        // Set parent if provided
        if (parent) {
            this._mesh.parent = parent;
        }

        // Material
        this._material = new StandardMaterial("ImageMaterial", scene);
        this._material.emissiveTexture = this._texture;
        this._material.opacityTexture = this._texture;
        this._material.transparencyMode = Material.MATERIAL_ALPHABLEND;
        this._material.disableLighting = true;
        this._material.backFaceCulling = false;
        this._mesh.material = this._material;

        const sixDofDragBehavior = new SixDofDragBehavior();
        sixDofDragBehavior.rotateDraggedObject = true;
        sixDofDragBehavior.rotateAroundYOnly = true;
        sixDofDragBehavior.faceCameraOnDragStart = false;
        this._mesh.addBehavior(sixDofDragBehavior);
        this._dragBehavior = sixDofDragBehavior;

        // Make mesh attachable to gizmo manager
        gizmoManager.attachableMeshes?.push(this._mesh);

        // Store metadata for serialization
        this._mesh.metadata = {
            imageUrl: this._imageUrl,
            editableObject: this, // Store reference to this object
        };

        // Clean up
        this._mesh.onDisposeObservable.add(() => {
            // Remove and detach behavior to avoid dangling references
            if (this._dragBehavior) {
                try {
                    this._mesh.removeBehavior(this._dragBehavior);
                } catch (e) {
                    // ignore if already removed
                }
                this._dragBehavior = null;
            }

            // Detach if currently attached
            if (gizmoManager.attachedMesh === this._mesh) {
                gizmoManager.attachToMesh(null);
            }
            const index = gizmoManager.attachableMeshes?.indexOf(this._mesh);
            if (index !== undefined && index !== -1) {
                gizmoManager.attachableMeshes?.splice(index, 1);
            }

            this._texture.dispose();
            this._material.dispose();
        });
        
        // Watch for scaling changes via gizmo to update UI
        this._mesh.onAfterWorldMatrixUpdateObservable.add(() => {
            this._notifyPropertyChanged("width", this._mesh.scaling.x);
            this._notifyPropertyChanged("height", this._mesh.scaling.y);
        });
    }

    public static async create(imageUrl: string, gizmoManager: GizmoManager, scene: Scene, parent?: TransformNode): Promise<CreateImage> {
        // Create instance
        const instance = new CreateImage(imageUrl, gizmoManager, scene, parent);

        // Wait for texture to be ready
        await new Promise<void>((resolve) => {
            if (instance._texture.isReady()) {
                resolve();
            } else {
                instance._texture.onLoadObservable.addOnce(() => {
                    resolve();
                });
            }
        });

        const size = instance._texture.getSize();

        // Remove old mesh from gizmo manager before disposing
        const oldMeshIndex = instance._gizmoManager.attachableMeshes?.indexOf(instance._mesh);
        if (oldMeshIndex !== undefined && oldMeshIndex !== -1) {
            instance._gizmoManager.attachableMeshes?.splice(oldMeshIndex, 1);
        }
        
        // Remove dispose observable from old mesh before disposing it
        instance._mesh.onDisposeObservable.clear();
        
        // Dispose the temporary square mesh
        instance._mesh.dispose();
        
        // Update stored dimensions
        instance._width = size.width * 0.001;
        instance._height = size.height * 0.001;
        
        // Create new mesh with correct dimensions and rounded corners
        instance._mesh = createRoundedPlane("ImagePlane", { 
            width: instance._width, 
            height: instance._height,
            radius: Math.min(size.width, size.height) * 0.000035 // Proportional corner radius
        }, scene);
        
        // Set parent if provided
        if (parent) {
            instance._mesh.parent = parent;
        }
        
        // Apply material
        instance._mesh.material = instance._material;
        
        // Create new drag behavior for the new mesh
        const sixDofDragBehavior = new SixDofDragBehavior();
        sixDofDragBehavior.rotateDraggedObject = true;
        sixDofDragBehavior.rotateAroundYOnly = true;
        sixDofDragBehavior.faceCameraOnDragStart = false;
        instance._mesh.addBehavior(sixDofDragBehavior);
        instance._dragBehavior = sixDofDragBehavior;
        
        // Add dispose observable to new mesh
        instance._mesh.onDisposeObservable.add(() => {
            if (instance._dragBehavior) {
                try {
                    instance._mesh.removeBehavior(instance._dragBehavior);
                } catch (e) {
                    // ignore if already removed
                }
                instance._dragBehavior = null;
            }
            if (instance._gizmoManager.attachedMesh === instance._mesh) {
                instance._gizmoManager.attachToMesh(null);
            }
            const idx = instance._gizmoManager.attachableMeshes?.indexOf(instance._mesh);
            if (idx !== undefined && idx !== -1) {
                instance._gizmoManager.attachableMeshes?.splice(idx, 1);
            }
            instance._texture.dispose();
            instance._material.dispose();
        });
        
        // Ensure mesh is visible
        instance._mesh.isVisible = true;
        instance._mesh.setEnabled(true);
        
        // Watch for scaling changes via gizmo to update UI
        instance._mesh.onAfterWorldMatrixUpdateObservable.add(() => {
            instance._notifyPropertyChanged("width", instance._mesh.scaling.x);
            instance._notifyPropertyChanged("height", instance._mesh.scaling.y);
        });
        
        // Store metadata
        instance._mesh.metadata = {
            imageUrl: instance._imageUrl,
            editableObject: instance,
        };
        
        // Make mesh attachable to gizmo manager
        instance._gizmoManager.attachableMeshes?.push(instance._mesh);

        instance._mesh.position = new Vector3(0, 0, 0);

        return instance;
    }

    // IEditableObject implementation
    public getEditableProperties(): PropertyMetadata[] {
        return [
            {
                name: "Image URL",
                key: "imageUrl",
                type: PropertyType.String,
                browsable: true,
                browseAssetType: 'image',
            },
            {
                name: "Width",
                key: "width",
                type: PropertyType.Slider,
                min: 0.1,
                max: 10,
                step: 0.1,
            },
            {
                name: "Height",
                key: "height",
                type: PropertyType.Slider,
                min: 0.1,
                max: 10,
                step: 0.1,
            },
        ];
    }

    public getPropertyValue(key: string): any {
        switch (key) {
            case "imageUrl":
                return this._imageUrl;
            case "width":
                return this._mesh.scaling.x;
            case "height":
                return this._mesh.scaling.y;
            default:
                return undefined;
        }
    }

    public setPropertyValue(key: string, value: any): void {
        switch (key) {
            case "imageUrl":
                if (value !== this._imageUrl) {
                    this._imageUrl = value;
                    this._mesh.metadata.imageUrl = value;
                    // Update texture
                    this._texture.dispose();
                    this._texture = new Texture(value, this._scene);
                    this._texture.hasAlpha = true;
                    this._material.emissiveTexture = this._texture;
                    this._material.opacityTexture = this._texture;
                    this._material.markAsDirty(1); // Force material update
                    
                    // Wait for texture to load and recreate mesh with correct dimensions
                    if (this._texture.isReady()) {
                        this._recreateMeshWithDimensions();
                    } else {
                        this._texture.onLoadObservable.addOnce(() => {
                            this._recreateMeshWithDimensions();
                        });
                    }
                    
                    this._notifyPropertyChanged(key, value);
                }
                break;
            case "width":
                this._mesh.scaling.x = value;
                this._notifyPropertyChanged(key, value);
                break;
            case "height":
                this._mesh.scaling.y = value;
                this._notifyPropertyChanged(key, value);
                break;
        }
    }

    private _recreateMeshWithDimensions(): void {
        const size = this._texture.getSize();
        if (size.width > 0 && size.height > 0) {
            // Store old mesh properties
            const oldPosition = this._mesh.position.clone();
            const oldRotation = this._mesh.rotation.clone();
            const oldParent = this._mesh.parent;
            const wasAttached = this._gizmoManager.attachedMesh === this._mesh;
            
            // Remove old mesh from gizmo manager
            const index = this._gizmoManager.attachableMeshes?.indexOf(this._mesh);
            if (index !== undefined && index !== -1) {
                this._gizmoManager.attachableMeshes?.splice(index, 1);
            }
            if (wasAttached) {
                this._gizmoManager.attachToMesh(null);
            }
            
            // Clear dispose observable to prevent disposing shared resources
            this._mesh.onDisposeObservable.clear();
            
            // Dispose old mesh
            this._mesh.dispose();
            
            // Update stored dimensions
            this._width = size.width * 0.001;
            this._height = size.height * 0.001;
            
            // Create new mesh with correct dimensions
            this._mesh = createRoundedPlane("ImagePlane", { 
                width: this._width, 
                height: this._height,
                radius: Math.min(size.width, size.height) * 0.000035
            }, this._scene);
            
            // Restore mesh properties
            this._mesh.position = oldPosition;
            this._mesh.rotation = oldRotation;
            this._mesh.parent = oldParent;
            this._mesh.scaling.set(1, 1, 1); // Reset scaling to 1x1x1 for new asset
            this._mesh.material = this._material;
            this._material.markAsDirty(1); // Force material rebind
            
            // Create new drag behavior for the new mesh
            const sixDofDragBehavior = new SixDofDragBehavior();
            sixDofDragBehavior.rotateDraggedObject = true;
            sixDofDragBehavior.rotateAroundYOnly = true;
            sixDofDragBehavior.faceCameraOnDragStart = false;
            this._mesh.addBehavior(sixDofDragBehavior);
            this._dragBehavior = sixDofDragBehavior;
            
            // Add dispose observable to new mesh
            this._mesh.onDisposeObservable.add(() => {
                if (this._dragBehavior) {
                    try {
                        this._mesh.removeBehavior(this._dragBehavior);
                    } catch (e) {
                        // ignore if already removed
                    }
                    this._dragBehavior = null;
                }
                if (this._gizmoManager.attachedMesh === this._mesh) {
                    this._gizmoManager.attachToMesh(null);
                }
                const idx = this._gizmoManager.attachableMeshes?.indexOf(this._mesh);
                if (idx !== undefined && idx !== -1) {
                    this._gizmoManager.attachableMeshes?.splice(idx, 1);
                }
                this._texture.dispose();
                this._material.dispose();
            });
            
            // Ensure mesh is visible
            this._mesh.isVisible = true;
            this._mesh.setEnabled(true);
            
            // Watch for scaling changes via gizmo to update UI
            this._mesh.onAfterWorldMatrixUpdateObservable.add(() => {
                this._notifyPropertyChanged("width", this._mesh.scaling.x);
                this._notifyPropertyChanged("height", this._mesh.scaling.y);
            });
            
            // Restore metadata
            this._mesh.metadata = {
                imageUrl: this._imageUrl,
                editableObject: this,
            };
            
            // Re-add to gizmo manager
            this._gizmoManager.attachableMeshes?.push(this._mesh);
            if (wasAttached) {
                this._gizmoManager.attachToMesh(this._mesh);
            }
            
            // Notify UI of scale reset
            this._notifyPropertyChanged("width", 1);
            this._notifyPropertyChanged("height", 1);
        }
    }

    public onPropertyChanged(callback: (key: string, value: any) => void): () => void {
        this._propertyChangeCallbacks.push(callback);
        return () => {
            const index = this._propertyChangeCallbacks.indexOf(callback);
            if (index > -1) {
                this._propertyChangeCallbacks.splice(index, 1);
            }
        };
    }

    private _notifyPropertyChanged(key: string, value: any): void {
        for (const callback of this._propertyChangeCallbacks) {
            callback(key, value);
        }
    }
}
