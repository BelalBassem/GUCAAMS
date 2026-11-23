import * as THREE from 'three'
import { lightingAt } from './campusTime.js'

// The GUC gate in three.js, for the sign-in pages (CampusGateScene.jsx).
// Plain shapes and canvas-drawn signs, no model files. It renders only while
// something moves (a tween, the pointer drift), so an idle sign-in page costs
// nothing.
//
// const gate = createGateScene(canvas)
// gate.setHour(h) · gate.setMood(mood) · gate.setView('gate' | 'booth')
// await gate.enter()   open the gate and walk through it
// await gate.leave()   walk back out and close it
// gate.skip() · gate.setPointer(x, y) · gate.resize() · gate.dispose()

const FONT = '"Geist Variable", Geist, ui-sans-serif, sans-serif'
// Light intensities from the design, scaled for three's physical light units.
const LIGHT = Math.PI

const easeOut = (t) => 1 - (1 - t) ** 3
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)
const smooth = (t) => t * t * (3 - 2 * t)
function easeBounce(t) {
  const n = 7.5625
  const d = 2.75
  if (t < 1 / d) return n * t * t
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375
  return n * (t -= 2.625 / d) * t + 0.984375
}

// Booth window colours: [glass, glow, light intensity].
const BOOTH = {
  idle: [0x1b1d22, 0x000000, 0],
  typing: [0xffc98a, 0xffc98a, 1.1],
  error: [0xe0533f, 0xe0533f, 1.4],
  locked: [0xe0533f, 0xe0533f, 1.4],
  ok: [0x6fcf97, 0x6fcf97, 1.3],
}

export function createGateScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap

  const scene = new THREE.Scene()
  scene.fog = new THREE.Fog(0x0d0f14, 28, 80)
  const camera = new THREE.PerspectiveCamera(42, 2, 0.1, 200)
  const VIEWS = {
    gate: { pos: new THREE.Vector3(4.2, 3.1, 22), look: new THREE.Vector3(4.2, 3.6, 0) },
    booth: { pos: new THREE.Vector3(-10.5, 2.7, 11.5), look: new THREE.Vector3(-5.2, 2.0, 2.4) },
    inside: { pos: new THREE.Vector3(0, 2.3, -9), look: new THREE.Vector3(0, 3.2, -32) },
    leaving: { pos: new THREE.Vector3(0, 2.4, 4.5), look: new THREE.Vector3(0, 3, -2) },
  }
  const cam = { pos: VIEWS.gate.pos.clone(), look: VIEWS.gate.look.clone() }
  let view = 'gate'
  const refs = {}
  const disposables = []

  // ---- Tweens: skippable, and the render loop runs only while any is active.
  const tweens = new Set()
  let skipping = false
  const tween = (duration, apply, ease = easeOut) =>
    new Promise((resolve) => {
      if (skipping || duration <= 0) {
        apply(1)
        resolve()
        return
      }
      tweens.add({ start: performance.now(), duration, apply, ease, resolve })
      kick()
    })
  const wait = (ms) => (skipping ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms)))

  // ---- Building blocks
  const track = (thing) => {
    disposables.push(thing)
    return thing
  }
  const std = (color, extra = {}) => track(new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.05, ...extra }))
  const box = (w, h, d, material, x, y, z, cast = true) => {
    const mesh = new THREE.Mesh(track(new THREE.BoxGeometry(w, h, d)), material)
    mesh.position.set(x, y, z)
    mesh.castShadow = cast
    mesh.receiveShadow = true
    scene.add(mesh)
    return mesh
  }
  const canvasTexture = (width, height, draw) => {
    const surface = document.createElement('canvas')
    surface.width = width
    surface.height = height
    draw(surface.getContext('2d'), width, height)
    const texture = track(new THREE.CanvasTexture(surface))
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 4
    return texture
  }
  const label = (width, height, background, color, font, text, y = 0) =>
    canvasTexture(width, height, (g, w, h) => {
      g.fillStyle = background
      g.fillRect(0, 0, w, h)
      g.fillStyle = color
      g.font = font
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      if ('letterSpacing' in g && text.length > 12) g.letterSpacing = '18px'
      g.fillText(text, w / 2, h / 2 + y)
    })
  const glowing = (map, intensity) => track(new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: intensity, roughness: 0.7 }))

  // ---- Lights
  const hemi = new THREE.HemisphereLight(0xdfe6ef, 0x2a2c30, 0.5)
  scene.add(hemi)
  const sun = new THREE.DirectionalLight(0xfff1e0, 1)
  sun.position.set(-18, 26, 14)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 90 })
  scene.add(sun)

  // ---- Ground and the paved path through the gate
  const ground = new THREE.Mesh(track(new THREE.PlaneGeometry(240, 240)), std(0x7d8088))
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  scene.add(ground)
  const paving = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#9da1a8'
    g.fillRect(0, 0, w, h)
    g.strokeStyle = '#7e828a'
    g.lineWidth = 4
    for (let i = 0; i <= 4; i++) {
      g.beginPath()
      g.moveTo(0, i * 64)
      g.lineTo(w, i * 64)
      g.stroke()
    }
    for (let row = 0; row < 4; row++)
      for (let i = 0; i <= 2; i++) {
        const x = i * 128 + (row % 2) * 64
        g.beginPath()
        g.moveTo(x, row * 64)
        g.lineTo(x, row * 64 + 64)
        g.stroke()
      }
  })
  paving.wrapS = paving.wrapT = THREE.RepeatWrapping
  paving.repeat.set(2, 34)
  const path = new THREE.Mesh(track(new THREE.PlaneGeometry(5.4, 76)), std(0xffffff, { map: paving }))
  path.rotation.x = -Math.PI / 2
  path.position.set(0, 0.012, -20)
  path.receiveShadow = true
  scene.add(path)

  // ---- Boundary walls
  const wall = std(0xb3b7bf)
  const cap = std(0x3a3b3f)
  for (const x of [-17.8, 17.8]) {
    box(26, 2.3, 0.6, wall, x, 1.15, 0)
    box(26, 0.18, 0.8, cap, x, 2.38, 0)
  }

  // ---- Pillars, lintel with the university's name, and the GUC crest
  const stone = std(0xc9ccd2)
  const stoneCap = std(0xa9adb5)
  for (const x of [-3.85, 3.85]) {
    box(1.6, 5.8, 1.6, stone, x, 2.9, 0)
    box(2, 0.35, 2, stoneCap, x, 5.95, 0)
  }
  const dark = std(0x222326)
  const signMaterial = glowing(label(1600, 180, '#222326', '#e9eaed', `600 70px ${FONT}`, 'GERMAN UNIVERSITY IN CAIRO', 4), 0.15)
  const lintel = new THREE.Mesh(track(new THREE.BoxGeometry(9.6, 1.15, 1.3)), [dark, dark, dark, dark, signMaterial, dark])
  lintel.position.set(0, 6.65, 0)
  lintel.castShadow = true
  scene.add(lintel)
  const crestDark = std(0x18191b)
  const crestMaterial = glowing(label(400, 220, '#18191b', '#e0622a', `700 140px ${FONT}`, 'GUC', 8), 0.4)
  const crest = new THREE.Mesh(track(new THREE.BoxGeometry(2.4, 1.3, 0.7)), [crestDark, crestDark, crestDark, crestDark, crestMaterial, crestDark])
  crest.position.set(0, 7.85, 0.15)
  crest.castShadow = true
  scene.add(crest)
  refs.signs = [signMaterial, crestMaterial]

  // ---- The two gate leaves, each hinged on its pillar
  const metal = track(new THREE.MeshStandardMaterial({ color: 0x2e2f33, roughness: 0.45, metalness: 0.6 }))
  const emberRail = track(new THREE.MeshStandardMaterial({ color: 0xc2410c, roughness: 0.5, metalness: 0.3, emissive: 0xc2410c, emissiveIntensity: 0.15 }))
  const bar = track(new THREE.BoxGeometry(0.09, 3.7, 0.09))
  const rail = track(new THREE.BoxGeometry(3.05, 0.14, 0.14))
  const midRail = track(new THREE.BoxGeometry(3.05, 0.1, 0.12))
  const leaf = (side) => {
    const group = new THREE.Group()
    group.position.set(side * -3.05, 0, 0)
    const add = (geometry, material, x, y) => {
      const mesh = new THREE.Mesh(geometry, material)
      mesh.position.set(x, y, 0)
      mesh.castShadow = true
      group.add(mesh)
    }
    for (let i = 0; i < 11; i++) add(bar, metal, side * (0.14 + i * 0.28), 2.05)
    add(rail, metal, side * 1.52, 0.35)
    add(rail, metal, side * 1.52, 3.85)
    add(midRail, emberRail, side * 1.52, 2.05)
    scene.add(group)
    return group
  }
  refs.leftLeaf = leaf(1)
  refs.rightLeaf = leaf(-1)
  const setGate = (open) => {
    refs.leftLeaf.rotation.y = 1.75 * open
    refs.rightLeaf.rotation.y = -1.75 * open
  }

  // ---- Padlock, shown for an inactive account
  const lock = new THREE.Group()
  const lockBody = new THREE.Mesh(track(new THREE.BoxGeometry(0.62, 0.52, 0.22)), track(new THREE.MeshStandardMaterial({ color: 0xd89a10, roughness: 0.35, metalness: 0.5, emissive: 0xa87400, emissiveIntensity: 0.35 })))
  lock.add(lockBody)
  const shackle = new THREE.Mesh(track(new THREE.TorusGeometry(0.2, 0.055, 10, 20, Math.PI)), track(new THREE.MeshStandardMaterial({ color: 0x9fa2a9, metalness: 0.9, roughness: 0.3 })))
  shackle.position.y = 0.26
  lock.add(shackle)
  lock.scale.setScalar(1.7)
  lock.position.set(0, 2.05, 0.3)
  lock.visible = false
  scene.add(lock)

  // ---- The security booth, whose window reacts to the form
  box(2.6, 2.9, 2.6, std(0xd9dbdf), -7.6, 1.45, 2.4)
  box(3.2, 0.26, 3.2, dark, -7.6, 3.03, 2.4)
  const boothGlass = track(new THREE.MeshStandardMaterial({ color: 0x1b1d22, emissive: 0x000000, roughness: 0.2 }))
  const boothWindow = new THREE.Mesh(track(new THREE.PlaneGeometry(1.5, 0.95)), boothGlass)
  boothWindow.position.set(-7.6, 1.75, 3.71)
  scene.add(boothWindow)
  const boothSignMaterial = glowing(label(512, 96, '#18191b', '#e9eaed', `600 46px ${FONT}`, 'SECURITY', 2), 0.3)
  const boothSign = new THREE.Mesh(track(new THREE.PlaneGeometry(2.2, 0.42)), boothSignMaterial)
  boothSign.position.set(-7.6, 2.62, 3.72)
  scene.add(boothSign)
  const boothLight = new THREE.PointLight(0xffc98a, 0, 9, 2)
  boothLight.position.set(-7.6, 1.9, 4.6)
  scene.add(boothLight)
  const booth = (mood) => {
    const [glass, glow, intensity] = BOOTH[mood] ?? BOOTH.idle
    boothGlass.color.set(glass)
    boothGlass.emissive.set(glow)
    boothGlass.emissiveIntensity = intensity ? 0.9 : 0
    boothLight.color.set(glow || 0xffc98a)
    boothLight.intensity = intensity * LIGHT * 3
    kick()
  }

  // ---- Campus buildings, lettered like the real ones, with window grids
  const BUILDINGS = [
    { letter: 'A', x: -13, z: -16, w: 8, h: 7, d: 6 },
    { letter: 'B', x: -6.5, z: -28, w: 7, h: 11, d: 7 },
    { letter: 'C', x: 7.5, z: -22, w: 8, h: 13, d: 7 },
    { letter: 'D', x: 15, z: -32, w: 8, h: 9, d: 7 },
    { letter: 'H', x: 0, z: -44, w: 12, h: 6, d: 8 },
  ]
  refs.windows = []
  // A fixed pattern of lit windows, so the campus looks the same on every visit.
  let seed = 7
  const random = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  const plainSide = std(0x9fa3ab)
  for (const b of BUILDINGS) {
    const cols = Math.round(b.w * 1.2)
    const rows = Math.max(2, Math.round(b.h / 1.6))
    const facade = canvasTexture(512, 512, (g, w, h) => {
      g.fillStyle = '#c3c7ce'
      g.fillRect(0, 0, w, h)
      const cw = w / cols
      const rh = h / rows
      g.fillStyle = '#4a4e57'
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) g.fillRect(c * cw + cw * 0.22, r * rh + rh * 0.22, cw * 0.56, rh * 0.5)
    })
    const glow = canvasTexture(512, 512, (g, w, h) => {
      g.fillStyle = '#000'
      g.fillRect(0, 0, w, h)
      const cw = w / cols
      const rh = h / rows
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++)
          if (random() < 0.55) {
            g.fillStyle = random() < 0.2 ? '#ffe7c4' : '#ffc37a'
            g.fillRect(c * cw + cw * 0.22, r * rh + rh * 0.22, cw * 0.56, rh * 0.5)
          }
    })
    const side = track(new THREE.MeshStandardMaterial({ map: facade, emissiveMap: glow, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.9 }))
    const mesh = new THREE.Mesh(track(new THREE.BoxGeometry(b.w, b.h, b.d)), [side, side, plainSide, plainSide, side, side])
    mesh.position.set(b.x, b.h / 2, b.z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    scene.add(mesh)
    refs.windows.push(side)
    const plaque = new THREE.Mesh(track(new THREE.PlaneGeometry(1.4, 1.4)), glowing(label(256, 256, '#18191b', '#e9eaed', `700 170px ${FONT}`, b.letter, 10), 0.25))
    plaque.position.set(b.x, b.h + 0.95, b.z + b.d / 2 - 0.4)
    scene.add(plaque)
    box(1.6, 1.6, 0.2, dark, b.x, b.h + 0.95, b.z + b.d / 2 - 0.52, false)
  }

  // ---- Trees
  const leaves = std(0x3d5222)
  const bark = std(0x4a3f33)
  for (const [x, z, s] of [[-9, -6, 1], [-11, -9, 1.2], [10.5, -8, 1.1], [12.5, -12, 0.9], [-4.5, -19, 0.9], [4, -34, 1], [-16, -26, 1.2], [18, -20, 1]]) {
    const trunk = new THREE.Mesh(track(new THREE.CylinderGeometry(0.12 * s, 0.16 * s, 1.2 * s, 6)), bark)
    trunk.position.set(x, 0.6 * s, z)
    trunk.castShadow = true
    scene.add(trunk)
    const crown = new THREE.Mesh(track(new THREE.ConeGeometry(1.1 * s, 2.6 * s, 7)), leaves)
    crown.position.set(x, 2.4 * s, z)
    crown.castShadow = true
    scene.add(crown)
  }

  // ---- Lamp posts along the path; the nearest four cast real light
  refs.lampHeads = []
  refs.lampLights = []
  const post = std(0x2e2f33)
  const postGeometry = track(new THREE.CylinderGeometry(0.06, 0.08, 3.2, 8))
  const headGeometry = track(new THREE.SphereGeometry(0.2, 12, 10))
  for (const z of [9, 3.5, -5, -12, -19, -26, -33])
    for (const side of [-1, 1]) {
      const x = side * (z > 0 ? 5.6 : 3.4)
      const pole = new THREE.Mesh(postGeometry, post)
      pole.position.set(x, 1.6, z)
      pole.castShadow = true
      scene.add(pole)
      const headMaterial = track(new THREE.MeshStandardMaterial({ color: 0x3a3b3f, emissive: 0xffc98a, emissiveIntensity: 0 }))
      const head = new THREE.Mesh(headGeometry, headMaterial)
      head.position.set(x, 3.3, z)
      scene.add(head)
      refs.lampHeads.push(headMaterial)
      if (z > 0) {
        const light = new THREE.PointLight(0xffc98a, 0, 11, 2)
        light.position.set(x, 3.1, z)
        scene.add(light)
        refs.lampLights.push(light)
      }
    }

  // ---- Render loop: only while something moves
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 }
  let drift = 1
  let running = false
  let frameId = 0
  let lastPointer = 0
  let disposed = false
  function frame(now) {
    for (const t of tweens) {
      const progress = Math.min(1, (now - t.start) / t.duration)
      t.apply(t.ease(progress))
      if (progress >= 1) {
        tweens.delete(t)
        t.resolve()
      }
    }
    pointer.sx += (pointer.x - pointer.sx) * 0.06
    pointer.sy += (pointer.y - pointer.sy) * 0.06
    camera.position.set(cam.pos.x + pointer.sx * 0.9 * drift, cam.pos.y - pointer.sy * 0.35 * drift, cam.pos.z)
    camera.lookAt(cam.look)
    renderer.render(scene, camera)
    const settling = Math.abs(pointer.x - pointer.sx) > 0.002 || Math.abs(pointer.y - pointer.sy) > 0.002
    if (tweens.size || settling || now - lastPointer < 300) frameId = requestAnimationFrame(frame)
    else running = false
  }
  function kick() {
    if (running || disposed) return
    running = true
    frameId = requestAnimationFrame(frame)
  }
  const moveCamera = (to, duration, ease = easeInOut) => {
    const fromPos = cam.pos.clone()
    const fromLook = cam.look.clone()
    return tween(duration, (p) => {
      cam.pos.lerpVectors(fromPos, VIEWS[to].pos, p)
      cam.look.lerpVectors(fromLook, VIEWS[to].look, p)
    }, ease)
  }

  // ---- Public API
  let mood = 'idle'
  const api = {
    setHour(hour) {
      const light = lightingAt(hour)
      const sky = new THREE.Color(light.sky)
      scene.background = sky
      scene.fog.color.copy(sky)
      sun.intensity = light.sun * LIGHT
      hemi.intensity = light.hemi * LIGHT
      const angle = ((hour - 6) / 12) * Math.PI
      sun.position.set(Math.cos(angle) * 26, Math.max(4, Math.sin(angle) * 26), 14)
      sun.color.set(light.sun < 0.7 ? 0xffc9a0 : 0xfff1e0)
      for (const material of refs.windows) material.emissiveIntensity = light.lamps * 1.1
      for (const material of refs.lampHeads) material.emissiveIntensity = light.lamps * 1.1
      for (const lamp of refs.lampLights) lamp.intensity = light.lamps * LIGHT * 4
      for (const material of refs.signs) material.emissiveIntensity = 0.12 + light.lamps * 0.75
      boothSignMaterial.emissiveIntensity = 0.2 + light.lamps * 0.6
      kick()
    },
    setMood(next) {
      if (next === mood) return
      mood = next
      booth(next)
      if (next !== 'locked') lock.visible = false
      if (next === 'error') {
        tween(420, (p) => {
          const k = Math.sin(p * Math.PI * 9) * (1 - p) * 0.06
          refs.leftLeaf.rotation.y = k
          refs.rightLeaf.rotation.y = -k
        }, (t) => t).then(() => setGate(0))
      }
      if (next === 'locked') {
        lock.visible = true
        tween(700, (p) => {
          lock.position.y = 7 - (7 - 2.05) * p
        }, easeBounce)
      }
      kick()
    },
    setView(next, instant = false) {
      if (next === view && !instant) return
      view = next
      if (instant) {
        cam.pos.copy(VIEWS[next].pos)
        cam.look.copy(VIEWS[next].look)
        kick()
        return Promise.resolve()
      }
      return moveCamera(next, 750)
    },
    // Signed in: the window turns green, the gate swings open and the camera
    // walks through it. About 1.5 s; skip() finishes it at once.
    async enter() {
      skipping = false
      lock.visible = false
      booth('ok')
      drift = 0
      await wait(200)
      const opening = tween(650, setGate)
      await wait(350)
      await Promise.all([opening, moveCamera('inside', 820, smooth)])
    },
    // Signed out: from just inside, back out through the gate as it closes.
    async leave() {
      skipping = false
      booth('idle')
      drift = 0
      setGate(1)
      cam.pos.copy(VIEWS.leaving.pos)
      cam.look.copy(VIEWS.leaving.look)
      view = 'gate'
      await Promise.all([moveCamera('gate', 1000), wait(150).then(() => tween(700, (p) => setGate(1 - p), easeInOut))])
      drift = 1
    },
    skip() {
      skipping = true
      for (const t of [...tweens]) {
        t.apply(1)
        tweens.delete(t)
        t.resolve()
      }
      kick()
    },
    setPointer(x, y) {
      pointer.x = x
      pointer.y = y
      lastPointer = performance.now()
      kick()
    },
    resize() {
      const { width, height } = canvas.getBoundingClientRect()
      if (!width || !height) return
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      const narrow = width < 768
      camera.fov = narrow ? 55 : 42
      // Wide screens keep the gate left of the sign-in card; phones centre it.
      VIEWS.gate.pos.x = VIEWS.gate.look.x = narrow ? 0 : 4.2
      if (view === 'gate' && !tweens.size) {
        cam.pos.copy(VIEWS.gate.pos)
        cam.look.copy(VIEWS.gate.look)
      }
      camera.updateProjectionMatrix()
      kick()
    },
    dispose() {
      disposed = true
      cancelAnimationFrame(frameId)
      for (const thing of disposables) thing.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
  return api
}
