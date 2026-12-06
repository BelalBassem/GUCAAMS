import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { map, STOREY, footprints, entrances, bounds, center, pointInRing, hubRing } from './campusSite.js'
import { floorLayout } from './campusInterior.js'
import { campusComplex, campusComplexes, campusWing, wingsInComplex } from './campusFloors.js'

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

export function createCampusScene(canvas, view, endpoints, route, activeStep, onBuilding) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#d5dcd1')
  scene.add(new THREE.HemisphereLight(0xffffff, 0xaab3bc, 2.2))
  const sun = new THREE.DirectionalLight(0xfff3df, 1.6)
  sun.position.set(-140, 320, -210)
  scene.add(sun)
  const camera = new THREE.OrthographicCamera(-400, 400, 300, -300, 1, 3000)
  const controls = new OrbitControls(camera, canvas)
  controls.maxPolarAngle = Math.PI / 2.04
  controls.enablePan = false
  controls.minZoom = 1
  controls.maxZoom = 4
  const picks = []
  const materials = new Map()
  const labels = []
  const arrows = []
  const b = view?.building
  const wings = b ? wingsInComplex(b) : []
  const focused = wings.map((wing) => footprints.get(wing)).filter(Boolean)
  const cutaway = focused.length > 0 && view.level != null
  const massing = { A: '#d1d8bd', B: '#b9c8dc', C: '#b7d0c5', D: '#c6c1d4', G: '#d0bec2', N: '#d0bec2' }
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
    ctx.font = `600 ${text.length <= 2 ? 56 : 34}px system-ui`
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
      const complex = campusComplex(key)
      const color = complex === b ? '#d9976e' : (massing[complex] ?? (name ? '#eee4d0' : '#d4d9d4'))
      const mesh = surface(rings, color, 0, height)
      if (campusComplexes.includes(complex)) {
        mesh.userData.building = complex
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
        label(name.length === 2 && /[BCD]/.test(name) ? name[0] : name === 'Admissions Office' ? 'Admissions' : name, ...center(rings[0]), height + 4, 29)
      }
    }
  }

  function pinsAndRoute() {
    if (route?.path.length) {
      const points = route.path.map(([x,z]) => new THREE.Vector3(x,.28,z))
      for (let i = 1; i < points.length; i++) {
        const a = points[i-1], b = points[i]
        const length = a.distanceTo(b)
        if (length < .01) continue
        const mesh = box((a.x+b.x)/2,(a.z+b.z)/2,2.8,length+.1,.11,.20,'#c85e2c')
        mesh.rotation.y = Math.atan2(b.x-a.x,b.z-a.z)
      }
      for (const point of [points[0], points.at(-1)]) {
        box(point.x,point.z,3.5,3.5,.13,.20,'#a94a24')
      }
    }

    for (const [role, room] of Object.entries(endpoints)) {
      if (!room) continue
      const key = campusWing(room.building)
      const wing = footprints.get(key)
      if (!wing) continue
      const pin = map.points[room.id] ?? floorLayout(room.building,room.level)?.rooms
        .find(({ room: candidate }) => candidate.id === room.id)?.point ?? center(wing.rings[0])
      const color = role === 'from' ? '#24536c' : '#a74c31'
      const marker = new THREE.Mesh(new THREE.SphereGeometry(2.6,16,10),material(color))
      marker.position.set(pin[0],wing.height+2.8,pin[1])
      scene.add(marker)
      const alsoHere = Object.values(endpoints).filter((place) => place && campusWing(place.building) === key).length > 1
      const spread = alsoHere ? (role === 'from' ? -13 : 13) : 0
      label(`${role === 'from' ? 'From' : 'To'} · ${room.name}`,pin[0]+spread,pin[1]-6,wing.height+7,b ? 26 : 52,color)
    }
  }

  function interior(wing) {
    const active = footprints.get(wing)
    if (!active) return
    surface(active.rings,'#d6d8d3',-.22,.22)
    const sections = wing === 'A' ? ['A2','A6'] : [wing]
    for (const section of sections) {
      const layout = floorLayout(section,view.level)
      if (!layout) continue
      const { world, vertical, length, depth, passage, bank, mid, stair, lift, shaftLength } = layout
      function panel(u,v,long,wide,height,y,color) {
        return box(...world(u,v), vertical ? wide : long, vertical ? long : wide,height,y,color)
      }
      panel(length/2,mid,length,passage,.05,0,'#f1eee6')
      function wall(u0,u1,v,width = .14) {
        if (u1-u0 > .04) panel((u0+u1)/2,v,u1-u0,width,.68,.05,'#626b6c')
      }
      function doorway(u,v,bay) {
        const opening = Math.min(.92,bay*.55)
        wall(u-bay/2,u-opening/2,v)
        wall(u+opening/2,u+bay/2,v)
        panel(u,v,opening,.12,.025,.055,'#bba583')
        panel(u-opening/2,v+.24,.055,.52,.22,.075,'#bba583')
      }
      for (const cell of layout.rooms) {
        const { room, u, v, bay, far, point } = cell
        const shade = selectionColor(room.id) || { LAB:'#dee9e3', LECTURE:'#ede3d0' }[room.type] || '#e8e9e5'
        panel(u,v,bay-.04,bank-.04,.05,0,shade)
        wall(u-bay/2,u+bay/2,far ? depth-.08 : .08)
        panel(u-bay/2,v,.14,bank,.68,.05,'#626b6c')
        panel(u+bay/2,v,.14,bank,.68,.05,'#626b6c')
        doorway(u,far ? depth-bank : bank,bay)
        label(room.name,...point,.12,Math.max(2,Math.min(bay,bank)*.9 + .7),'#414b52')
      }
      if (stair) {
        const low = stair.u-shaftLength/2
        const width = Math.min(bank-.25,2.9)
        const flight = (width-.23)/2
        const tread = (shaftLength - Math.min(shaftLength*.26,1.1))/9
        const landing = shaftLength - tread*9
        panel(stair.u,stair.v,shaftLength,width,.06,0,'#d0cdc2')
        panel(low+tread*9+landing/2,stair.v,landing,width,.1,.16,'#b4b4aa')
        for (let i=0;i<9;i++) {
          panel(low+(i+.5)*tread,stair.v-flight/2-.07,tread+.012,flight,.067,i*.022+.07,'#e0ded4')
          panel(low+(i+.5)*tread,stair.v+flight/2+.07,tread+.012,flight,.067,(17-i)*.022+.07,'#d2d2c8')
        }
        panel(stair.u,stair.v,shaftLength-.05,.06,.3,.14,'#777e7d')
        wall(low,low+shaftLength,stair.v-width/2)
        panel(low+shaftLength,stair.v,.14,width,.68,.05,'#626b6c')
        doorway(stair.u,bank,shaftLength)
        label('Stairs',...world(stair.u,stair.v),.66,2.8,'#444f52')
      }
      if (lift) {
        const width = Math.min(bank,2.2)
        panel(lift.u,lift.v,width,width,.06,0,'#cbd6db')
        for (const v of [lift.v-width/2,lift.v+width/2]) wall(lift.u-width/2,lift.u+width/2,v)
        panel(lift.u+width/2,lift.v,.14,width,.68,.05,'#626b6c')
        doorway(lift.u,depth-bank,shaftLength)
        label('Lift',...world(lift.u,lift.v),.15,2.8,'#444f52')
      }
    }
    const steps = activeStep == null ? route?.steps ?? [] : [route?.steps[activeStep]].filter(Boolean)
    for (const step of steps) {
      if (step.view?.level !== view.level || step.view?.building !== b || step.section && campusWing(step.section) !== wing) continue
      if (!step.section && wing !== wings[0]) continue
      for (let i=1;i<step.path.length;i++) {
        const [x0,z0] = step.path[i-1], [x1,z1] = step.path[i]
        const length = Math.hypot(x1-x0,z1-z0)
        const line = box((x0+x1)/2,(z0+z1)/2,.34,length+.16,.04,.10,'#b54d1e')
        line.rotation.y = Math.atan2(x1-x0,z1-z0)
      }
    }
  }

  if (cutaway) wings.forEach(interior)
  else {
    exterior()
    pinsAndRoute()
  }
  const currentStep = route?.steps[activeStep]
  const stepWing = cutaway && currentStep?.section && currentStep.view.building === b && currentStep.view.level === view.level
    ? footprints.get(campusWing(currentStep.section)) : null
  const framePoints = stepWing?.rings[0] ?? (focused.length ? focused.flatMap(({ rings }) => rings[0]) : map.boundary)
  const target = center(framePoints)
  const extent = bounds(framePoints)
  const range = Math.max(extent[2]-extent[0],extent[3]-extent[1])
  const worldFrame = framePoints.map(([x,z]) => new THREE.Vector3(x,0,z))
  let aspect = 1
  function render() {
    camera.updateMatrixWorld()
    let half = 0
    for (const point of worldFrame) {
      const resolved = point.clone().applyMatrix4(camera.matrixWorldInverse)
      half = Math.max(half,Math.abs(resolved.y),Math.abs(resolved.x)/aspect)
    }
    const vertical = half * (b ? 1.18 : 1.045)
    camera.left = -vertical*aspect
    camera.right = vertical*aspect
    camera.top = vertical
    camera.bottom = -vertical
    camera.updateProjectionMatrix()
    renderer.render(scene,camera)
  }
  function cameraView(top) {
    controls.target.set(target[0],0,target[1])
    const distance = Math.max(range*1.1,100)
    camera.position.set(target[0]+(top ? 0 : distance*.4),distance*(top ? 1 : .78),target[1]+(top ? .01 : distance*.62))
    camera.zoom = 1
    camera.lookAt(controls.target)
    controls.update()
    render()
  }
  function resize() {
    const width = canvas.clientWidth, height = canvas.clientHeight
    if (!width || !height) return
    aspect = width/height
    renderer.setSize(width,height,false)
    render()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  controls.addEventListener('change',render)
  cameraView(!cutaway)
  resize()
  const ray = new THREE.Raycaster()
  let pointer
  function start(event) { pointer = [event.clientX,event.clientY] }
  function open(event) {
    if (!pointer || cutaway || Math.hypot(event.clientX-pointer[0],event.clientY-pointer[1]) > 5) return
    const area = canvas.getBoundingClientRect()
    ray.setFromCamera(new THREE.Vector2(2*(event.clientX-area.left)/area.width-1,1-2*(event.clientY-area.top)/area.height),camera)
    const hit = ray.intersectObjects(picks,false)[0]
    if (hit) onBuilding(hit.object.userData.building)
  }
  canvas.addEventListener('pointerdown',start)
  canvas.addEventListener('pointerup',open)
  return {
    cameraView,
    zoom(factor) {
      camera.zoom = THREE.MathUtils.clamp(camera.zoom * factor,controls.minZoom,controls.maxZoom)
      render()
    },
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
