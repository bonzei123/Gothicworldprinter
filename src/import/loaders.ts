import { DoubleSide, Group, Mesh, MeshStandardMaterial } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
const gltfLoader = new GLTFLoader()
const objLoader = new OBJLoader()
const stlLoader = new STLLoader()

/** Formats the browser Three.js loaders handle directly (after optional ZenKit convert). */
export type BrowserMeshFormat = 'gltf' | 'glb' | 'obj' | 'stl'

const atlasMaterial = () =>
  new MeshStandardMaterial({
    color: '#9aa392',
    roughness: 0.82,
    metalness: 0.04,
    side: DoubleSide,
  })

function ensureMaterials(root: Group) {
  root.traverse((child) => {
    if (child instanceof Mesh) {
      child.castShadow = true
      child.receiveShadow = true
      child.frustumCulled = false
      if (child.geometry && !child.geometry.attributes.normal) {
        child.geometry.computeVertexNormals()
      }
      // Replace bare OBJ/loader defaults so Gothic winding + dark atlas stay visible.
      child.material = atlasMaterial()
    }
  })
}

export async function loadMeshFromUrl(
  url: string,
  format: BrowserMeshFormat,
): Promise<Group> {
  if (format === 'gltf' || format === 'glb') {
    const gltf = await gltfLoader.loadAsync(url)
    const root = new Group()
    root.name = 'gltf-root'
    root.add(gltf.scene)
    ensureMaterials(root)
    return root
  }

  if (format === 'obj') {
    const obj = await objLoader.loadAsync(url)
    const root = obj instanceof Group ? obj : new Group().add(obj)
    root.name = 'obj-root'
    ensureMaterials(root)
    return root
  }

  // STL
  const geometry = await stlLoader.loadAsync(url)
  geometry.computeVertexNormals()
  const mesh = new Mesh(
    geometry,
    new MeshStandardMaterial({
      color: '#7a8174',
      roughness: 0.9,
      metalness: 0.02,
      flatShading: false,
    }),
  )
  mesh.castShadow = true
  mesh.receiveShadow = true
  const root = new Group()
  root.name = 'stl-root'
  root.add(mesh)
  return root
}
