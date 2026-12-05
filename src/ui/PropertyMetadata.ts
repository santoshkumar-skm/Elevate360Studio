/**
 * Property metadata system for defining editable properties on objects
 */

export const PropertyType = {
    String: "string",
    Number: "number",
    Boolean: "boolean",
    Color: "color",
    Slider: "slider",
    NavigationOptions: "navigationOptions",
    Copyable: "copyable",
} as const;

export type PropertyType = typeof PropertyType[keyof typeof PropertyType];

export interface PropertyMetadata {
    name: string;           // Display name in UI
    key: string;            // Property key on the object
    type: PropertyType;     // Type of control to render
    min?: number;           // For number/slider types
    max?: number;           // For number/slider types
    step?: number;          // For number/slider types
    options?: string[];     // For dropdown/select types (future)
    readonly?: boolean;     // Whether the property is read-only
    browsable?: boolean;    // Whether to show a browse button (for asset URLs)
    browseAssetType?: 'image' | 'video' | 'environment' | '3dmodel' | 'splat' | 'all'; // Type of assets to browse
}

/**
 * Interface for objects that can be edited in the properties panel
 */
export interface IEditableObject {
    /**
     * Get the metadata for all editable properties
     */
    getEditableProperties(): PropertyMetadata[];

    /**
     * Get the current value of a property
     */
    getPropertyValue(key: string): any;

    /**
     * Set a property value
     */
    setPropertyValue(key: string, value: any): void;

    /**
     * Optional: Called when the object is selected
     */
    onSelected?(): void;

    /**
     * Optional: Called when the object is deselected
     */
    onDeselected?(): void;

    /**
     * Optional: Subscribe to property changes to update the UI
     * Returns an unsubscribe function
     */
    onPropertyChanged?(callback: (key: string, value: any) => void): () => void;

    /**
     * Optional: Subscribe to layout changes (properties list itself changed) so
     * the panel can tear down and re-render all property controls.
     * Returns an unsubscribe function.
     */
    onLayoutChanged?(callback: () => void): () => void;
}

/**
 * Helper to check if an object is editable
 */
export function isEditableObject(obj: any): obj is IEditableObject {
    return obj && typeof obj.getEditableProperties === 'function';
}
