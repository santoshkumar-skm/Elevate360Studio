type TransformVectorLike = {
    x: number;
    y: number;
    z: number;
    copyFrom?: (other: TransformVectorLike) => void;
    clone?: () => TransformVectorLike;
};

type TransformQuaternionLike = {
    x: number;
    y: number;
    z: number;
    w: number;
    copyFrom?: (other: TransformQuaternionLike) => void;
    clone?: () => TransformQuaternionLike;
};

type TransformSnapshot = {
    position: TransformVectorLike | null;
    rotation: TransformVectorLike | null;
    rotationQuaternion: TransformQuaternionLike | null;
    scaling: TransformVectorLike | null;
};

type TransformLockState = {
    locked: boolean;
    snapshot: TransformSnapshot | null;
    observer: any | null;
    isRestoring: boolean;
};

type TransformTarget = {
    position?: TransformVectorLike | null;
    rotation?: TransformVectorLike | null;
    rotationQuaternion?: TransformQuaternionLike | null;
    scaling?: TransformVectorLike | null;
    metadata?: Record<string, any> | null;
    onAfterWorldMatrixUpdateObservable?: {
        add: (callback: () => void) => any;
        remove: (observer: any) => void;
    } | null;
    /** Babylon meshes expose attached behaviors via getBehaviorByName. */
    getBehaviorByName?: (name: string) => { disableMovement?: boolean } | null;
    /** Babylon meshes expose child meshes. */
    getChildMeshes?: () => Array<{ getBehaviorByName?: (name: string) => { disableMovement?: boolean } | null }>;
};

const TRANSFORM_LOCK_STATE_KEY = "__propertiesPanelTransformLock";
const SNAPSHOT_EPSILON = 0.0001;

function cloneVector3(value: TransformVectorLike | null | undefined): TransformVectorLike | null {
    if (!value) {
        return null;
    }

    if (typeof value.clone === "function") {
        return value.clone();
    }

    return { x: value.x, y: value.y, z: value.z };
}

function cloneQuaternion(value: TransformQuaternionLike | null | undefined): TransformQuaternionLike | null {
    if (!value) {
        return null;
    }

    if (typeof value.clone === "function") {
        return value.clone();
    }

    return { x: value.x, y: value.y, z: value.z, w: value.w };
}

function assignVector3(target: TransformVectorLike | null | undefined, source: TransformVectorLike | null): void {
    if (!target || !source) {
        return;
    }

    if (typeof target.copyFrom === "function") {
        target.copyFrom(source);
        return;
    }

    target.x = source.x;
    target.y = source.y;
    target.z = source.z;
}

function assignQuaternion(target: TransformQuaternionLike | null | undefined, source: TransformQuaternionLike | null): void {
    if (!target || !source) {
        return;
    }

    if (typeof target.copyFrom === "function") {
        target.copyFrom(source);
        return;
    }

    target.x = source.x;
    target.y = source.y;
    target.z = source.z;
    target.w = source.w;
}

function nearlyEqual(left: number | undefined, right: number | undefined): boolean {
    const a = Number(left ?? 0);
    const b = Number(right ?? 0);
    return Math.abs(a - b) <= SNAPSHOT_EPSILON;
}

function vectorsMatch(left: TransformVectorLike | null | undefined, right: TransformVectorLike | null | undefined): boolean {
    if (!left && !right) {
        return true;
    }

    if (!left || !right) {
        return false;
    }

    return nearlyEqual(left.x, right.x) && nearlyEqual(left.y, right.y) && nearlyEqual(left.z, right.z);
}

function quaternionsMatch(left: TransformQuaternionLike | null | undefined, right: TransformQuaternionLike | null | undefined): boolean {
    if (!left && !right) {
        return true;
    }

    if (!left || !right) {
        return false;
    }

    return (
        nearlyEqual(left.x, right.x) &&
        nearlyEqual(left.y, right.y) &&
        nearlyEqual(left.z, right.z) &&
        nearlyEqual(left.w, right.w)
    );
}

function createSnapshot(target: TransformTarget): TransformSnapshot {
    return {
        position: cloneVector3(target.position),
        rotation: cloneVector3(target.rotation),
        rotationQuaternion: cloneQuaternion(target.rotationQuaternion),
        scaling: cloneVector3(target.scaling),
    };
}

function getTransformLockState(target: TransformTarget | null | undefined): TransformLockState | null {
    if (!target) {
        return null;
    }

    if (!target.metadata || typeof target.metadata !== "object") {
        target.metadata = {};
    }

    const metadata = target.metadata as Record<string, any>;
    if (!metadata[TRANSFORM_LOCK_STATE_KEY]) {
        metadata[TRANSFORM_LOCK_STATE_KEY] = {
            locked: false,
            snapshot: null,
            observer: null,
            isRestoring: false,
        } satisfies TransformLockState;
    }

    return metadata[TRANSFORM_LOCK_STATE_KEY] as TransformLockState;
}

function restoreSnapshot(target: TransformTarget, snapshot: TransformSnapshot): void {
    assignVector3(target.position, snapshot.position);
    assignVector3(target.rotation, snapshot.rotation);
    assignVector3(target.scaling, snapshot.scaling);

    if (snapshot.rotationQuaternion) {
        if (!target.rotationQuaternion) {
            target.rotationQuaternion = cloneQuaternion(snapshot.rotationQuaternion);
        } else {
            assignQuaternion(target.rotationQuaternion, snapshot.rotationQuaternion);
        }
    } else {
        target.rotationQuaternion = null;
    }
}

function targetMatchesSnapshot(target: TransformTarget, snapshot: TransformSnapshot): boolean {
    return (
        vectorsMatch(target.position, snapshot.position) &&
        vectorsMatch(target.rotation, snapshot.rotation) &&
        vectorsMatch(target.scaling, snapshot.scaling) &&
        quaternionsMatch(target.rotationQuaternion, snapshot.rotationQuaternion)
    );
}

export function ensureTransformLockObserver(target: TransformTarget | null | undefined): void {
    const state = getTransformLockState(target);
    if (!target || !state || state.observer || !target.onAfterWorldMatrixUpdateObservable) {
        return;
    }

    state.observer = target.onAfterWorldMatrixUpdateObservable.add(() => {
        const currentState = getTransformLockState(target);
        if (!currentState?.locked || !currentState.snapshot || currentState.isRestoring) {
            return;
        }

        if (targetMatchesSnapshot(target, currentState.snapshot)) {
            return;
        }

        currentState.isRestoring = true;
        try {
            restoreSnapshot(target, currentState.snapshot);
        } finally {
            currentState.isRestoring = false;
        }
    });
}

export function isTransformLocked(target: TransformTarget | null | undefined): boolean {
    return Boolean(getTransformLockState(target)?.locked);
}

export function setTransformLocked(target: TransformTarget | null | undefined, locked: boolean): boolean {
    const state = getTransformLockState(target);
    if (!target || !state) {
        return false;
    }

    if (locked) {
        ensureTransformLockObserver(target);
        state.snapshot = createSnapshot(target);
    } else {
        state.snapshot = null;
    }

    state.locked = locked;

    // Toggle SixDofDragBehavior.disableMovement on the mesh and all children
    // so VR hand-drag can't move a locked object.
    setSixDofDragDisabled(target, locked);

    return state.locked;
}

/**
 * Enable or disable `disableMovement` on every SixDofDragBehavior attached
 * to the target mesh and its child meshes (for 3D-model sub-mesh drags).
 */
function setSixDofDragDisabled(target: TransformTarget, disabled: boolean): void {
    const behavior = target.getBehaviorByName?.("SixDofDrag");
    if (behavior && "disableMovement" in behavior) {
        behavior.disableMovement = disabled;
    }

    const children = target.getChildMeshes?.() ?? [];
    for (const child of children) {
        const childBehavior = child.getBehaviorByName?.("SixDofDrag");
        if (childBehavior && "disableMovement" in childBehavior) {
            childBehavior.disableMovement = disabled;
        }
    }
}

/**
 * Shared flag: when set to true, the next gizmo-detach (null) must NOT
 * clear the properties panel. Lives here to avoid circular imports between
 * PropertiesPanel and UIManager.
 */
export const suppressNextPanelClear = { value: false };
