import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import map from './campusGeometry.json'
import { buildings, campusWing, placesOnFloor } from './campusFloors.js'

const STOREY = 3.9
const HUB = [-120, 133]
const footprints = new Map(map.buildings.map(([, name, height, rings]) => [name === 'Admissions Office' ? 'admission' : name, { height, rings }]))

// North-up positions within the mapped wings, estimated from the marked aerial views.
const verticalFeatures = {
  B2: [.22,.5], B3: [.52,.5], B4: [.64,.6], B5: [.7,.5],
  C1: [.35,.35], C2: [.75,.32,.3,.72], C3: [.35,.75], C4: [.65,.38],
  C5: [.43,.2,.22,.65], C6: [.35,.35,.7,.45], C7: [.52,.64],
  D1: [.58,.16], D3: [.62,.24], D4: [.52,.55], D5: [.72,.45], D7: [.72,.42],
}
const liftFeatures = { C3: [.45,.25], C6: [.38,.48] }
const entrances = {
  B1: [0,.45,1,.6], B2: [.6,0,.7,1], B3: [0,.5,1,.5], B4: [.54,0,.62,1],
  B5: [0,.5,1,.5], B7: [1,.57], C1: [0,.3,1,.5], C2: [.65,0,1,.5,.62,1],
  C3: [0,.56,1,.45], C4: [.54,1], C5: [1,.42], C6: [.64,0], C7: [1,.72],
  D1: [1,.48], D2: [.6,0,.6,1], D3: [0,.5], D4: [.65,1], D5: [.55,1], D6: [1,.72], D7: [.66,0],
}

function bounds(points) {
  const x = points.map((point) => point[0])
  const z = points.map((point) => point[1])
  return [Math.min(...x), Math.min(...z), Math.max(...x), Math.max(...z)]
}

function center(points) {
  const [x0, z0, x1, z1] = bounds(points)
  return [(x0 + x1) / 2, (z0 + z1) / 2]
}

function pointInRing(x, z, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[j]
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside
  }
  return inside
}

function insideRings(x, z, rings) {
  return pointInRing(x, z, rings[0]) && !rings.slice(1).some((ring) => pointInRing(x, z, ring))
}

// Find a usable rectangle within each wing (and within its half for A2/A6).
function roomEnvelope(rings, section) {
  const [x0, z0, x1, z1] = bounds(rings[0])
  const mid = (z0 + z1) / 2
  const north = section === 'A6' ? mid : z0
  const south = section === 'A2' ? mid : z1
  const size = 15
  const dx = (x1 - x0) / size, dz = (south - north) / size
  const grid = Array.from({ length: size }, (_, r) => Array.from({ length: size }, (_, c) =>
    [0.02, .5, .98].every((px) => [0.02, .5, .98].every((pz) => insideRings(x0 + (c + px) * dx, north + (r + pz) * dz, rings)))))
  let best = [0, 0, 0, 0], score = 0
  for (let r = 0; r < size; r++) {
    const possible = Array(size).fill(true)
    for (let end = r; end < size; end++) {
      let start = 0
      for (let c = 0; c < size; c++) {
        possible[c] &&= grid[end][c]
        if (!possible[c]) start = c + 1
        const current = (end - r + 1) * (c - start + 1)
        if (current > score) {
          best = [start, r, c + 1, end + 1]
          score = current
        }
      }
    }
  }
  return [x0 + best[0] * dx, north + best[1] * dz, x0 + best[2] * dx, north + best[3] * dz]
}

function outline(rings) {
  const path = (ring, target) => {
    ring.forEach(([x, z], i) => i ? target.lineTo(x, -z) : target.moveTo(x, -z))
    target.closePath()
    return target
  }
  const shape = path(rings[0], new THREE.Shape())
  shape.holes = rings.slice(1).map((ring) => path(ring, new THREE.Path()))
  return shape
}

export function createCampusScene(canvas, view, endpoints, onBuilding) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#e9edef')
  scene.add(new THREE.HemisphereLight(0xffffff, 0xaab3bc, 2.2))
  const sun = new THREE.DirectionalLight(0xfff3df, 1.6)
  sun.position.set(-140, 320, -210)
  scene.add(sun)
  const camera = new THREE.OrthographicCamera(-400, 400, 300, -300, 1, 3000)
  const controls = new OrbitControls(camera, canvas)
  controls.maxPolarAngle = Math.PI / 2.04
  controls.minZoom = .7
  controls.maxZoom = 4
  const picks = []
  const materials = new Map()
  const labels = []
  const arrows = []
  const b = view?.building
  const rooms = b ? placesOnFloor(b, view.level) : []
  const active = footprints.get(b)
  const box = (x, z, width, depth, height, y, color) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material(color))
    mesh.position.set(x, y + height / 2, z)
    scene.add(mesh)
    return mesh
  }
  function material(color) {
    if (!materials.has(color)) materials.set(color, new THREE.MeshStandardMaterial({ color, roughness: .88, side: THREE.DoubleSide }))
    return materials.get(color)
  }
  function surface(rings, color, y = 0, height = 0) {
    const shape = outline(rings)
    const geometry = height ? new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false }) : new THREE.ShapeGeometry(shape)
    geometry.rotateX(-Math.PI / 2)
    const mesh = new THREE.Mesh(geometry, material(color))
    mesh.position.y = y
    scene.add(mesh)
    return mesh
  }
  function label(text, x, z, y, width, color = '#24333b') {
    const tag = document.createElement('canvas')
    tag.width = 256
    tag.height = 64
    const ctx = tag.getContext('2d')
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect(0, 0, 256, 64, 12)
    ctx.fill()
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '600 31px system-ui'
    ctx.fillText(text, 128, 32, 236)
    const texture = new THREE.CanvasTexture(tag)
    texture.colorSpace = THREE.SRGBColorSpace
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false }))
    sprite.position.set(x, y, z)
    sprite.scale.set(width, width / 4, 1)
    sprite.renderOrder = 10
    scene.add(sprite)
    labels.push(sprite)
  }
  const hubRing = map.land.find(([kind, ring]) => kind === 'green' && Math.hypot(...center(ring).map((v, i) => v - HUB[i])) < 12)?.[1]
  const selectionColor = (id, building) => {
    const roles = Object.entries(endpoints).filter(([, place]) => place && (id ? place.id === id : campusWing(place.building) === building))
    return roles.length === 2 ? '#ae654a' : roles[0]?.[0] === 'to' ? '#df8055' : roles.length ? '#628998' : null
  }

  function exterior() {
    surface(hubRing ? [map.boundary, hubRing] : [map.boundary], '#a6b69a', -0.24)
    surface([map.boundary], '#899a83', -STOREY - .7, .48)
    for (const [kind, ring] of map.land) {
      const isHub = ring === hubRing
      surface([ring], { green: '#86a889', pitch: '#558670', parking: '#a5aba9' }[kind], isHub ? -STOREY : -.11)
    }
    const streetMatrices = [[], []]
    const transform = new THREE.Object3D()
    for (const [wide, path] of map.paths) {
      for (let i = 1; i < path.length; i++) {
        const [x0, z0] = path[i - 1], [x1, z1] = path[i]
        const length = Math.hypot(x1 - x0, z1 - z0)
        if (length < .1) continue
        const x = (x0 + x1) / 2, z = (z0 + z1) / 2
        const lower = hubRing && pointInRing(x, z, hubRing)
        transform.position.set(x, lower ? -STOREY + .10 : .02, z)
        transform.rotation.y = Math.atan2(x1 - x0, z1 - z0)
        transform.scale.set(wide ? 5 : 1.6, .08, length)
        transform.updateMatrix()
        streetMatrices[Number(wide)].push(transform.matrix.clone())
      }
    }
    for (const [wide, matrices] of streetMatrices.entries()) {
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), material(wide ? '#afb5b1' : '#d9d8c8'), matrices.length)
      matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix))
      scene.add(mesh)
    }
    if (hubRing) {
      const [x0,z0,x1,z1] = bounds(hubRing)
      const landings = [[(x0+x1)/2,z0,0],[x1,(z0+z1)/2,-Math.PI/2]]
      for (let i=1; i<hubRing.length; i++) {
        const [ax,az] = hubRing[i-1], [bx,bz] = hubRing[i]
        const x = (ax+bx)/2, z = (az+bz)/2
        if (landings.some(([lx,lz]) => Math.hypot(x-lx,z-lz) < 7)) continue
        const edge = box(x,z,.4,Math.hypot(bx-ax,bz-az),STOREY,-STOREY,'#b3b59f')
        edge.rotation.y = Math.atan2(bx-ax,bz-az)
      }
      for (const [x,z, angle] of landings) {
        for (let i=0;i<8;i++) {
          const step = box(x + Math.sin(angle)*i*.85, z + Math.cos(angle)*i*.85, 6, 1, .2, -(i+1)*STOREY/8, '#e7decb')
          step.rotation.y = angle
        }
      }
    }
    for (const [, name, height, rings] of map.buildings) {
      const key = name === 'Admissions Office' ? 'admission' : name
      const mesh = surface(rings, selectionColor(null, key) || (name ? '#eee4d0' : '#d4d9d4'), 0, height)
      if (buildings.includes(key)) {
        mesh.userData.building = key
        picks.push(mesh)
      }
      const [x0,z0,x1,z1] = bounds(rings[0])
      const marks = entrances[name] ?? []
      for (let i = 0; i < marks.length; i += 2) {
        const x = x0 + marks[i] * (x1-x0), z = z0 + marks[i+1] * (z1-z0)
        const arrow = new THREE.ArrowHelper(new THREE.Vector3(x0+x1-2*x,0,z0+z1-2*z).normalize(),new THREE.Vector3(x,.8,z),3,0x3d825a,1.2,1.4)
        scene.add(arrow)
        arrows.push(arrow)
      }
      if (['A','B1','C1','D1','G','N','Admissions Office'].includes(name)) {
        label(name.length === 2 && /[BCD]/.test(name) ? name[0] : name === 'Admissions Office' ? 'Admissions' : name, ...center(rings[0]), height + 4, 22)
      }
    }
  }

  function interior() {
    surface(active.rings, view.level < 0 ? '#d5dfe4' : '#e0dccf', -.42, .42)
    const sections = Map.groupBy(rooms, (room) => room.building)
    for (const [section, members] of sections) {
      const [x0,z0,x1,z1] = roomEnvelope(active.rings, section)
      const w = x1-x0, d = z1-z0
      const vertical = b === 'C5' || (!['C2','C4'].includes(b) && d > w)
      const length = vertical ? d : w
      const depth = vertical ? w : d
      const world = (u,v) => vertical ? [x0+v,z0+u] : [x0+u,z0+v]
      const corridor = Math.min(depth*.32, 3.5)
      const bank = (depth-corridor)/2
      const count = Math.ceil(members.length/2)
      const bay = length/count
      const [cx,cz] = world(length/2,depth/2)
      box(cx,cz,vertical ? corridor : length,vertical ? length : corridor,.08,0,'#f5eee0')
      members.forEach((room,i) => {
        const [x,z] = world((Math.floor(i/2)+.5)*bay, i%2 ? depth-bank/2 : bank/2)
        const shade = selectionColor(room.id) || { LAB:'#adc5bd', LECTURE:'#dbc6a7' }[room.type] || '#c6d6da'
        const short = Math.max(.1,bank-.36), long = Math.max(.1,bay-.36)
        box(x,z,vertical ? short : long, vertical ? long : short, 1.08,0,shade)
        label(room.name,x,z,1.45, Math.max(1.6, Math.min(short,long)*.88 + .8), selectionColor(room.id) ? '#a74c31' : '#374952')
      })
    }
    const [x0,z0,x1,z1] = bounds(active.rings[0])
    for (const [kind,positions] of [['Stair',verticalFeatures[b] ?? []],['Lift',liftFeatures[b] ?? []]]) {
      for (let i=0;i<positions.length;i+=2) {
        const x = x0 + (x1-x0)*positions[i], z = z0 + (z1-z0)*positions[i+1]
        if (kind === 'Stair') {
          for (let j=0;j<5;j++) box(x+(j-2)*.33,z,.38,1.7,.22*(j+1),.05,'#588663')
        } else {
          box(x,z,1.8,1.8,1.65,.05,'#f5f8fa')
        }
        label(kind,x,z,2.15,3.2,kind === 'Stair' ? '#365d43' : '#43576a')
      }
    }
  }

  if (active) interior()
  else exterior()
  const target = active ? center(active.rings[0]) : center(map.boundary)
  const extent = active ? bounds(active.rings[0]) : bounds(map.boundary)
  const range = Math.max(extent[2]-extent[0],extent[3]-extent[1])
  let aspect = 1
  function render() { renderer.render(scene,camera) }
  function cameraView(top) {
    controls.target.set(target[0],0,target[1])
    const distance = Math.max(range*1.1,100)
    camera.position.set(target[0]+(top ? 0 : distance*.4),distance*(top ? 1 : .78),target[1]+(top ? .01 : distance*.62))
    camera.zoom = 1
    camera.lookAt(controls.target)
    camera.updateProjectionMatrix()
    controls.update()
    render()
  }
  function resize() {
    const width = canvas.clientWidth, height = canvas.clientHeight
    if (!width || !height) return
    aspect = width/height
    const half = range*(active ? .63 : .57)
    const vertical = half/Math.min(1,aspect)
    camera.left = -vertical*aspect
    camera.right = vertical*aspect
    camera.top = vertical
    camera.bottom = -vertical
    camera.updateProjectionMatrix()
    renderer.setSize(width,height,false)
    render()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  controls.addEventListener('change',render)
  resize()
  cameraView(false)
  const ray = new THREE.Raycaster()
  let pointer
  function start(event) { pointer = [event.clientX,event.clientY] }
  function open(event) {
    if (!pointer || b || Math.hypot(event.clientX-pointer[0],event.clientY-pointer[1]) > 5) return
    const area = canvas.getBoundingClientRect()
    ray.setFromCamera(new THREE.Vector2(2*(event.clientX-area.left)/area.width-1,1-2*(event.clientY-area.top)/area.height),camera)
    const hit = ray.intersectObjects(picks,false)[0]
    if (hit) onBuilding(hit.object.userData.building)
  }
  canvas.addEventListener('pointerdown',start)
  canvas.addEventListener('pointerup',open)
  return {
    cameraView,
    dispose() {
      canvas.removeEventListener('pointerdown',start)
      canvas.removeEventListener('pointerup',open)
      observer.disconnect()
      controls.dispose()
      arrows.forEach((arrow) => {
        scene.remove(arrow)
        arrow.line.material.dispose()
        arrow.cone.material.dispose()
      })
      scene.traverse((object) => {
        object.geometry?.dispose()
        if (object.isInstancedMesh) object.dispose()
      })
      labels.forEach(({ material: mat }) => { mat.map.dispose(); mat.dispose() })
      materials.forEach((mat) => mat.dispose())
      renderer.dispose()
    },
  }
}
