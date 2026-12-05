import { PhotoDome, Scene, VideoDome, VideoTexture } from '@babylonjs/core';
import type { IEditableObject, PropertyMetadata } from '../ui/PropertyMetadata';
import { PropertyType } from '../ui/PropertyMetadata';

export type DomeType = 'photo' | 'video';

export interface CreateDomeOptions {
    url: string;
    type?: DomeType; // Optional explicit type override
    size?: number;
    resolution?: number;
    clickToPlay?: boolean;
    autoPlay?: boolean;
    loop?: boolean;
    rotation?: number;
}

export class CreateDome implements IEditableObject {
    private _dome: PhotoDome | VideoDome;
    private _type: DomeType;
    private _url: string;
    private _size: number;
    private _resolution: number;
    private _clickToPlay: boolean;
    private _autoPlay: boolean;
    private _loop: boolean;
    private _rotation: number;
    private _propertyChangeCallbacks: ((key: string, value: any) => void)[] = [];
    private _scene: Scene;
    public _pendingAssetType?: DomeType; // Used by PropertiesPanel to hint the asset type

    public get dome() {
        return this._dome;
    }

    public get mesh() {
        return this._dome.mesh;
    }

    public get type() {
        return this._type;
    }

    public get url() {
        return this._url;
    }

    public get size() {
        return this._size;
    }

    public get resolution() {
        return this._resolution;
    }

    public get clickToPlay() {
        return this._clickToPlay;
    }

    public get autoPlay() {
        return this._autoPlay;
    }

    public get loop() {
        return this._loop;
    }

    public get rotation() {
        return this._rotation;
    }

    private constructor(
        dome: PhotoDome | VideoDome,
        type: DomeType,
        url: string,
        options: CreateDomeOptions,
        scene: Scene
    ) {
        this._dome = dome;
        this._type = type;
        this._url = url;
        this._size = options.size ?? 10;
        this._resolution = options.resolution ?? 32;
        this._clickToPlay = options.clickToPlay ?? true;
        this._autoPlay = options.autoPlay ?? false;
        this._loop = options.loop ?? true;
        this._rotation = options.rotation ?? 0;
        this._scene = scene;

        // Apply rotation to the dome mesh
        this._dome.mesh.rotation.y = (this._rotation * Math.PI) / 180;

        // Make dome pickable if it's a video with clickToPlay enabled
        // Otherwise keep it non-pickable to avoid interfering with scene interactions
        this._updateMeshPickability();
    }

    private static isVideoFile(url: string): boolean {
        const videoExtensions = ['.mp4', '.webm', '.ogg', '.mov', '.avi', '.mkv'];
        const lowerUrl = url.toLowerCase();
        return videoExtensions.some(ext => lowerUrl.endsWith(ext));
    }

    public static async create(scene: Scene, options: CreateDomeOptions): Promise<CreateDome> {
        // Use explicit type if provided, otherwise auto-detect from URL
        const type: DomeType = options.type ?? (this.isVideoFile(options.url) ? 'video' : 'photo');
        const isVideo = type === 'video';

        const domeOptions = {
            resolution: options.resolution ?? 32,
            size: options.size ?? 10,
            clickToPlay: options.clickToPlay ?? true,
            autoPlay: options.autoPlay ?? false,
            loop: options.loop ?? true,
            faceForward: false,
        };

        let dome: PhotoDome | VideoDome;

        const domeName = `Dome_${Date.now()}`;
        if (isVideo) {
            dome = new VideoDome(
                domeName,
                options.url,
                domeOptions,
                scene
            );
        } else {
            dome = new PhotoDome(
                domeName,
                options.url,
                domeOptions,
                scene
            );
        }

        return new CreateDome(dome, type, options.url, options, scene);
    }

    public dispose(): void {
        // Dispose dome
        this._dome.dispose(false, true);
    }

    public serialize(): {
        type: DomeType;
        url: string;
        size: number;
        resolution: number;
        clickToPlay: boolean;
        autoPlay: boolean;
        loop: boolean;
        rotation: number;
    } {
        return {
            type: this._type,
            url: this._url,
            size: this._size,
            resolution: this._resolution,
            clickToPlay: this._clickToPlay,
            autoPlay: this._autoPlay,
            loop: this._loop,
            rotation: this._rotation,
        };
    }

    public static async deserialize(
        scene: Scene,
        data: {
            type: DomeType;
            url: string;
            size: number;
            resolution: number;
            clickToPlay: boolean;
            autoPlay: boolean;
            loop: boolean;
            rotation?: number;
        }
    ): Promise<CreateDome> {
        return await CreateDome.create(scene, {
            url: data.url,
            type: data.type, // Use type from serialized data
            size: data.size,
            resolution: data.resolution,
            clickToPlay: data.clickToPlay,
            autoPlay: data.autoPlay,
            loop: data.loop,
            rotation: data.rotation ?? 0,
        });
    }

    /**
     * Update dome from serialized data without recreating if type matches
     */
    public async updateFromData(data: {
        type: DomeType;
        url: string;
        size: number;
        resolution: number;
        clickToPlay: boolean;
        autoPlay: boolean;
        loop: boolean;
        rotation?: number;
    }): Promise<void> {
        const typeChanged = data.type !== this._type;
        const urlChanged = data.url !== this._url;
        const sizeChanged = data.size !== this._size;

        // Update internal state
        this._pendingAssetType = data.type;
        this._url = data.url;
        this._size = data.size;
        this._resolution = data.resolution;
        this._clickToPlay = data.clickToPlay;
        this._autoPlay = data.autoPlay;
        this._loop = data.loop;
        this._rotation = data.rotation ?? 0;

        // If URL or type changed, recreate/update dome
        if (urlChanged || typeChanged) {
            await this._recreateDome(false);
        } else if (sizeChanged) {
            // Just update size
            const scale = this._size / 10; // Normalize to initial size of 10
            this._dome.mesh.scaling.setAll(scale);
        }

        // Apply rotation
        this._dome.mesh.rotation.y = (this._rotation * Math.PI) / 180;

        // Update video properties if it's a video dome
        if (this._type === 'video' && this._dome instanceof VideoDome) {
            const videoTexture = this._dome.videoTexture as VideoTexture;
            if (videoTexture?.video) {
                videoTexture.video.autoplay = this._autoPlay;
                videoTexture.video.loop = this._loop;
            }
        }
    }

    // IEditableObject implementation
    public getEditableProperties(): PropertyMetadata[] {
        const props: PropertyMetadata[] = [
            {
                name: "URL",
                key: "url",
                type: PropertyType.String,
                readonly: false,
                browsable: true,
                browseAssetType: 'environment',
            },
            {
                name: "Type",
                key: "type",
                type: PropertyType.String,
                readonly: true,
            },
            {
                name: "Size",
                key: "size",
                type: PropertyType.Slider,
                min: 1,
                max: 5000,
                step: 0.5,
                readonly: false,
            },
            {
                name: "Rotation",
                key: "rotation",
                type: PropertyType.Slider,
                min: 0,
                max: 360,
                step: 1,
                readonly: false,
            },
            {
                name: "Auto Play",
                key: "autoPlay",
                type: PropertyType.Boolean,
            },
            {
                name: "Loop",
                key: "loop",
                type: PropertyType.Boolean,
            },
        ];

        return props;
    }

    public getPropertyValue(key: string): any {
        let value: any;
        switch (key) {
            case "url":
                value = this._url;
                break;
            case "type":
                value = this._type;
                break;
            case "size":
                value = this._size;
                break;
            case "rotation":
                value = this._rotation;
                break;
            case "autoPlay":
                if (this._type === 'video' && this._dome instanceof VideoDome) {
                    const videoTexture = this._dome.videoTexture as VideoTexture;
                    value = videoTexture?.video?.autoplay ?? this._autoPlay;
                } else {
                    value = this._autoPlay;
                }
                break;
            case "loop":
                if (this._type === 'video' && this._dome instanceof VideoDome) {
                    const videoTexture = this._dome.videoTexture as VideoTexture;
                    value = videoTexture?.video?.loop ?? this._loop;
                } else {
                    value = this._loop;
                }
                break;
            default:
                value = undefined;
        }
        return value;
    }

    public setPropertyValue(key: string, value: any): void {
        switch (key) {
            case "url":
                if (value !== this._url) {
                    this._url = value;
                    // Recreate dome with new URL
                    // Pass true to indicate this is a user-initiated change
                    this._recreateDome(true);
                    this._notifyPropertyChanged(key, value);
                    // Also notify type change since it may have changed
                    this._notifyPropertyChanged("type", this._type);
                }
                break;
            case "size":
                if (value !== this._size) {
                    this._size = value;
                    // Update dome size by scaling the mesh
                    const scale = value / 10; // Normalize to initial size of 10
                    this._dome.mesh.scaling.setAll(scale);
                    this._notifyPropertyChanged(key, value);
                }
                break;
            case "rotation":
                if (value !== this._rotation) {
                    this._rotation = value;
                    // Update dome rotation (convert degrees to radians)
                    this._dome.mesh.rotation.y = (value * Math.PI) / 180;
                    this._notifyPropertyChanged(key, value);
                }
                break;
            case "autoPlay":
                this._autoPlay = value;
                if (this._type === 'video' && this._dome instanceof VideoDome) {
                    const videoTexture = this._dome.videoTexture as VideoTexture;
                    if (videoTexture?.video) {
                        videoTexture.video.autoplay = value;
                    }
                }
                this._notifyPropertyChanged(key, value);
                break;
            case "loop":
                this._loop = value;
                if (this._type === 'video' && this._dome instanceof VideoDome) {
                    const videoTexture = this._dome.videoTexture as VideoTexture;
                    if (videoTexture?.video) {
                        videoTexture.video.loop = value;
                    }
                }
                this._notifyPropertyChanged(key, value);
                break;
        }
    }

    private async _recreateDome(isUserInitiated: boolean = false): Promise<void> {
        // Determine new type - use pending type if set, otherwise auto-detect from URL
        let newType: DomeType;
        if (this._pendingAssetType !== undefined) {
            newType = this._pendingAssetType;
            delete this._pendingAssetType; // Clear the flag after using it
        } else {
            newType = CreateDome.isVideoFile(this._url) ? 'video' : 'photo';
        }

        const typeChanged = newType !== this._type;

        // If type hasn't changed, just update the texture instead of recreating
        if (!typeChanged) {
            this._type = newType;
            this._dome.texture.updateURL(this._url);
            this._updateMeshPickability();
            return;
        }

        // Type changed - need to dispose old dome and create new one
        this._dome.dispose(false, true);
        this._type = newType;

        // When user changes URL (user interaction), we can safely play video immediately
        // Otherwise respect the original clickToPlay and autoPlay settings
        const domeOptions = {
            resolution: this._resolution,
            size: this._size,
            clickToPlay: isUserInitiated ? false : this._clickToPlay,
            autoPlay: isUserInitiated ? true : this._autoPlay,
            loop: this._loop,
            faceForward: false,
        };

        // Create new dome with unique name to avoid conflicts
        const domeName = `Dome_${Date.now()}`;
        if (newType === 'video') {
            this._dome = new VideoDome(
                domeName,
                this._url,
                domeOptions,
                this._scene
            );
        } else {
            this._dome = new PhotoDome(
                domeName,
                this._url,
                domeOptions,
                this._scene
            );
        }

        // Update mesh pickability based on type and settings
        this._updateMeshPickability();
    }

    private _updateMeshPickability(): void {
        // Video domes need to be pickable when clickToPlay is enabled
        // to allow the user to click and start playback
        if (this._type === 'video' && this._dome instanceof VideoDome) {
            const videoTexture = this._dome.videoTexture as VideoTexture;
            if (videoTexture?.video) {
                // Make pickable if video is paused (clickToPlay active)
                this._dome.mesh.isPickable = videoTexture.video.paused;
            } else {
                this._dome.mesh.isPickable = true; // Default to pickable until video loads
            }
        } else {
            // Photo domes don't need to be pickable
            this._dome.mesh.isPickable = false;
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
