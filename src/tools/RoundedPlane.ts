import { Mesh, Scene, VertexData } from '@babylonjs/core';

export interface RoundedPlaneOptions {
    width: number;
    height: number;
    radius?: number;
    segments?: number;
}

/**
 * Creates a plane mesh with rounded corners
 */
export function createRoundedPlane(name: string, options: RoundedPlaneOptions, scene: Scene): Mesh {
    const width = options.width;
    const height = options.height;
    const radius = Math.min(options.radius ?? 0.05, Math.min(width, height) / 2);
    const segments = options.segments ?? 8;

    const positions: number[] = [];
    const indices: number[] = [];
    const uvs: number[] = [];

    const halfWidth = width / 2;
    const halfHeight = height / 2;

    // Helper to add vertex
    let vertexIndex = 0;
    const addVertex = (x: number, y: number, u: number, v: number) => {
        positions.push(x, y, 0);
        uvs.push(u, v);
        return vertexIndex++;
    };

    // Create corner vertices
    const corners = [
        { x: halfWidth - radius, y: halfHeight - radius, startAngle: 0 },           // Top-right
        { x: -halfWidth + radius, y: halfHeight - radius, startAngle: Math.PI / 2 }, // Top-left
        { x: -halfWidth + radius, y: -halfHeight + radius, startAngle: Math.PI },    // Bottom-left
        { x: halfWidth - radius, y: -halfHeight + radius, startAngle: 3 * Math.PI / 2 }, // Bottom-right
    ];

    const centerIndex = addVertex(0, 0, 0.5, 0.5); // Center vertex

    // Generate vertices for each corner arc
    const cornerVertices: number[][] = [];
    corners.forEach((corner) => {
        const verts: number[] = [];
        for (let i = 0; i <= segments; i++) {
            const angle = corner.startAngle + (i / segments) * (Math.PI / 2);
            const x = corner.x + Math.cos(angle) * radius;
            const y = corner.y + Math.sin(angle) * radius;
            const u = (x + halfWidth) / width;
            const v = (y + halfHeight) / height;
            verts.push(addVertex(x, y, u, v));
        }
        cornerVertices.push(verts);
    });

    // Create triangles
    // Connect center to all corner vertices
    for (let i = 0; i < 4; i++) {
        const currentCorner = cornerVertices[i];
        const nextCorner = cornerVertices[(i + 1) % 4];
        
        // Triangles from center to corner arc
        for (let j = 0; j < currentCorner.length - 1; j++) {
            indices.push(centerIndex, currentCorner[j], currentCorner[j + 1]);
        }
        
        // Connect last vertex of current corner to first vertex of next corner
        indices.push(centerIndex, currentCorner[currentCorner.length - 1], nextCorner[0]);
    }

    const normals: number[] = [];
    for (let i = 0; i < positions.length / 3; i++) {
        normals.push(0, 0, 1); // All normals pointing forward
    }

    const vertexData = new VertexData();
    vertexData.positions = positions;
    vertexData.indices = indices;
    vertexData.uvs = uvs;
    vertexData.normals = normals;

    const mesh = new Mesh(name, scene);
    vertexData.applyToMesh(mesh);

    return mesh;
}

/**
 * Update an existing rounded plane mesh with new dimensions
 */
export function updateRoundedPlane(mesh: Mesh, options: RoundedPlaneOptions): void {
    const width = options.width;
    const height = options.height;
    const radius = Math.min(options.radius ?? 0.05, Math.min(width, height) / 2);
    const segments = options.segments ?? 8;

    const positions: number[] = [];
    const uvs: number[] = [];

    const halfWidth = width / 2;
    const halfHeight = height / 2;

    let vertexIndex = 0;
    const addVertex = (x: number, y: number, u: number, v: number) => {
        positions.push(x, y, 0);
        uvs.push(u, v);
        return vertexIndex++;
    };

    const corners = [
        { x: halfWidth - radius, y: halfHeight - radius, startAngle: 0 },
        { x: -halfWidth + radius, y: halfHeight - radius, startAngle: Math.PI / 2 },
        { x: -halfWidth + radius, y: -halfHeight + radius, startAngle: Math.PI },
        { x: halfWidth - radius, y: -halfHeight + radius, startAngle: 3 * Math.PI / 2 },
    ];

    addVertex(0, 0, 0.5, 0.5); // Center

    corners.forEach((corner) => {
        for (let i = 0; i <= segments; i++) {
            const angle = corner.startAngle + (i / segments) * (Math.PI / 2);
            const x = corner.x + Math.cos(angle) * radius;
            const y = corner.y + Math.sin(angle) * radius;
            const u = (x + halfWidth) / width;
            const v = (y + halfHeight) / height;
            addVertex(x, y, u, v);
        }
    });

    mesh.updateVerticesData('position', positions);
    mesh.updateVerticesData('uv', uvs);
    mesh.refreshBoundingInfo();
}
