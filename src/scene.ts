import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

export class Scene {
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private renderer: THREE.WebGLRenderer
  private controls: OrbitControls
  private cube: THREE.Mesh
  private torus: THREE.Mesh
  private icosahedron: THREE.Mesh
  private animationFrameId: number | null = null
  private readonly onResizeHandler: () => void

  constructor(container: HTMLElement) {
    // Create scene
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x1a1a1a)

    // Create camera
    this.camera = new THREE.PerspectiveCamera(
      75,
      container.clientWidth / container.clientHeight,
      0.1,
      1000
    )
    this.camera.position.z = 5

    // Create renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true })
    this.renderer.setSize(container.clientWidth, container.clientHeight)
    this.renderer.setPixelRatio(window.devicePixelRatio)
    container.appendChild(this.renderer.domElement)

    // Add lighting
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.5)
    this.scene.add(ambientLight)

    const directionalLight = new THREE.DirectionalLight(0xffffff, 1)
    directionalLight.position.set(5, 5, 5)
    this.scene.add(directionalLight)

    // Create objects
    // Cube
    const geometry = new THREE.BoxGeometry()
    const material = new THREE.MeshPhongMaterial({ 
      color: 0x00ff00,
      shininess: 100,
      specular: 0xffffff
    })
    this.cube = new THREE.Mesh(geometry, material)
    this.scene.add(this.cube)

    // Torus
    const torusGeometry = new THREE.TorusGeometry(1, 0.4, 16, 100)
    const torusMaterial = new THREE.MeshPhongMaterial({ 
      color: 0xff0000,
      shininess: 100,
      specular: 0xffffff
    })
    this.torus = new THREE.Mesh(torusGeometry, torusMaterial)
    this.torus.position.x = 3
    this.scene.add(this.torus)

    // Icosahedron
    const icosahedronGeometry = new THREE.IcosahedronGeometry(1, 0)
    const icosahedronMaterial = new THREE.MeshPhongMaterial({ 
      color: 0x0000ff,
      shininess: 100,
      specular: 0xffffff,
      wireframe: true
    })
    this.icosahedron = new THREE.Mesh(icosahedronGeometry, icosahedronMaterial)
    this.icosahedron.position.x = -3
    this.scene.add(this.icosahedron)

    // Add orbit controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.05

    // Handle window resize (stored reference: a fresh bind() here would make
    // the removeEventListener in destroy() a no-op)
    this.onResizeHandler = this.onWindowResize.bind(this)
    window.addEventListener('resize', this.onResizeHandler, false)
  }

  private onWindowResize() {
    const container = this.renderer.domElement.parentElement
    if (container) {
      this.camera.aspect = container.clientWidth / container.clientHeight
      this.camera.updateProjectionMatrix()
      this.renderer.setSize(container.clientWidth, container.clientHeight)
    }
  }

  // Arrow property: requestAnimationFrame(this.animate.bind(this)) allocated a
  // new bound function on every frame.
  public animate = (): void => {
    this.animationFrameId = requestAnimationFrame(this.animate)

    // Update controls
    this.controls.update()

    // Rotate objects
    this.cube.rotation.x += 0.01
    this.cube.rotation.y += 0.01
    
    this.torus.rotation.x += 0.02
    this.torus.rotation.y += 0.02

    // Make the icosahedron bounce
    const time = performance.now() * 0.001
    if (this.icosahedron) {
      this.icosahedron.position.y = Math.sin(time) * 0.5
      this.icosahedron.rotation.x = time
      this.icosahedron.rotation.z = time * 0.5
    }

    this.renderer.render(this.scene, this.camera)
  }

  public destroy() {
    // Stop the loop first: otherwise it keeps rendering disposed objects.
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId)
      this.animationFrameId = null
    }

    window.removeEventListener('resize', this.onResizeHandler)

    // Dispose of controls
    this.controls.dispose()
    
    // Clean up Three.js objects (Mesh/Points/Line all expose geometry + material;
    // materials can be arrays)
    this.scene.traverse((object) => {
      const renderable = object as THREE.Mesh
      if (renderable.geometry) renderable.geometry.dispose()
      const material = renderable.material
      if (Array.isArray(material)) {
        material.forEach((entry) => entry.dispose())
      } else if (material) {
        material.dispose()
      }
    })
    
    this.renderer.dispose()
    
    const canvas = this.renderer.domElement
    canvas.parentElement?.removeChild(canvas)
  }
}