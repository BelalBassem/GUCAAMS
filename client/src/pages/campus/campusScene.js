import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { map, footprints, bounds, center, hubRing, pointInRing, STOREY } from './campusSite.js'
import { complexFloor } from './campusInterior.js'
import { campusComplex, campusComplexes, campusWing, wingsInComplex } from './campusFloors.js'
import { campusLandmarks } from './campusLandmarks.js'
import { exteriorColors as colors, fieldMarkings, landSurfaces, pavedAreas, plantings, roofColor, solarArrays, trackRing } from './campusExterior.js'
import { animateRoute } from './campusRouteTrace.js'

function outline(rings) {
  const path = (ring, target) => {
    ring.forEach(([x,z],i) => i ? target.lineTo(x,-z) : target.moveTo(x,-z))
    target.closePath()
    return target
  }
  const shape = path(rings[0],new THREE.Shape())
  shape.holes = rings.slice(1).map((ring) => path(ring,new THREE.Path()))
  return shape
}

const wallColor = '#606963'
const floorColor = '#eee9da'
const corridorColor = '#f9f5eb'
const stairColor = '#d4d8d3'
const roomColors = { LAB: '#dce9e2', LECTURE: '#e9deca' }
const roofSide = new THREE.Vector3(0,1,0)

export function createCampusScene(canvas,view,endpoints,route,activeStep,onBuilding) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,2))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  const scene = new THREE.Scene()
  const building = view?.building
  const wings = building ? wingsInComplex(building) : []
  const cutaway = wings.length > 0 && view.level != null
  scene.background = new THREE.Color(cutaway ? '#e3e7e2' : '#6e6b59')
  scene.add(new THREE.HemisphereLight(0xffffff,0xc5bdac,1.15))
  const sun = new THREE.DirectionalLight(0xfff5df,2.05)
  sun.position.set(-110,280,160)
  scene.add(sun)

  const camera = new THREE.OrthographicCamera(-400,400,300,-300,1,3000)
  const controls = new OrbitControls(camera,canvas)
  controls.enablePan = true
  controls.minZoom = 1
  controls.maxZoom = 5
  controls.maxPolarAngle = Math.PI*.44
  const picks = []
  const materials = new Map()
  const labels = []
  const currentStep = route?.steps[activeStep]
  const focusedStep = cutaway && currentStep?.view?.building === building && currentStep.view.level === view.level
    ? currentStep : null
  const previousSteps = route?.steps.slice(0,activeStep ?? 0) ?? []
  let stopTrace = () => {}

  function material(color) {
    if (!materials.has(color)) materials.set(color,new THREE.MeshStandardMaterial({ color, roughness: .93, side: THREE.DoubleSide }))
    return materials.get(color)
  }

  function box(x,z,width,depth,height,y,color,group = scene) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width,height,depth),material(color))
    mesh.position.set(x,y+height/2,z)
    group.add(mesh)
    return mesh
  }

  function surface(rings,mat,y = 0,height = 0,group = scene) {
    const shape = outline(rings)
    const geometry = height ? new THREE.ExtrudeGeometry(shape,{ depth: height, bevelEnabled: false }) : new THREE.ShapeGeometry(shape)
    geometry.rotateX(-Math.PI/2)
    const mesh = new THREE.Mesh(geometry,mat)
    mesh.position.y = y
    group.add(mesh)
    return mesh
  }

  function label(text,x,z,y,width,color = '#273c32',plain = false) {
    const tag = document.createElement('canvas')
    const ctx = tag.getContext('2d')
    const font = '650 54px system-ui'
    ctx.font = font
    tag.width = Math.max(76,Math.ceil(ctx.measureText(text).width)+(plain ? 16 : 28))
    tag.height = 74
    const middle = tag.width/2
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = font
    if (plain) {
      ctx.strokeStyle = '#fdfaf1'
      ctx.lineWidth = 7
      ctx.strokeText(text,middle,37)
    } else {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.roundRect(1,1,tag.width-2,72,16)
      ctx.fill()
      ctx.strokeStyle = '#fff7'
      ctx.lineWidth = 2
      ctx.stroke()
    }
    ctx.fillStyle = plain ? color : '#ffffff'
    ctx.fillText(text,middle,37)
    const texture = new THREE.CanvasTexture(tag)
    texture.colorSpace = THREE.SRGBColorSpace
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, depthWrite: false }))
    sprite.position.set(x,y,z)
    sprite.scale.set(width,width*tag.height/tag.width,1)
    sprite.renderOrder = 10
    scene.add(sprite)
    labels.push(sprite)
  }

  function strip(a,b,width,y,height,color,group) {
    const length = Math.hypot(b[0]-a[0],b[1]-a[1])
    if (length < .001) return
    const bar = box((a[0]+b[0])/2,(a[1]+b[1])/2,width,length+width*.22,height,y,color,group)
    bar.rotation.y = Math.atan2(b[0]-a[0],b[1]-a[1])
    return bar
  }

  function instanceBoxes(group) {
    const batches = new Map()
    for (const object of [...group.children]) {
      if (object.isGroup) instanceBoxes(object)
      if (object.isInstancedMesh || object.geometry?.type !== 'BoxGeometry') continue
      if (!batches.has(object.material)) batches.set(object.material,[])
      batches.get(object.material).push(object)
    }
    for (const [mat,boxes] of batches) {
      const batch = new THREE.InstancedMesh(new THREE.BoxGeometry(),mat,boxes.length)
      const scale = new THREE.Vector3()
      boxes.forEach((object,index) => {
        const { width,height,depth } = object.geometry.parameters
        object.updateMatrix()
        batch.setMatrixAt(index,object.matrix.scale(scale.set(width,height,depth)))
        object.geometry.dispose()
        group.remove(object)
      })
      group.add(batch)
    }
  }

  function exterior() {
    const massing = new THREE.Group()
    scene.add(massing)
    function weathered(color) {
      const key = 'weathered:'+color
      if (materials.has(key)) return materials.get(key)
      const mat = new THREE.MeshStandardMaterial({ color, roughness: .96 })
      mat.onBeforeCompile = (shader) => {
        shader.vertexShader = 'varying vec3 campusPosition;\n'+shader.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\ncampusPosition = position;')
        shader.fragmentShader = 'varying vec3 campusPosition;\n'+shader.fragmentShader.replace('#include <color_fragment>',
          `#include <color_fragment>
          vec2 terrain = campusPosition.xz;
          float grain = fract(sin(dot(floor(terrain * 3.2), vec2(13.7, 79.5))) * 43758.54);
          float patches = sin(terrain.x * .18 + sin(terrain.y * .15) * 1.8) * cos(terrain.y * .12);
          diffuseColor.rgb *= .975 + grain * .05 + patches * .04;`)
      }
      materials.set(key,mat)
      return mat
    }
    surface([map.boundary],material('#8f7e60'),-STOREY-2.4,2,massing)
    surface(hubRing ? [map.boundary,hubRing] : [map.boundary],weathered(colors.sand),-.12,0,massing)
    for (const ring of pavedAreas) surface([ring],weathered(colors.pavement),-.10,0,massing)
    for (const { kind,ring,color } of landSurfaces) {
      surface([ring],weathered(color),kind === 'hub' ? -STOREY : kind === 'court' ? -.051 : -.075,0,massing)
      if (kind === 'court') {
        for (let i=1;i<ring.length;i++) strip(ring[i-1],ring[i],.19,-.045,.008,'#d7d1b0',massing)
        if (ring.length === 5) strip(ring[0].map((value,axis) => (value+ring[3][axis])/2),
          ring[1].map((value,axis) => (value+ring[2][axis])/2),.14,-.04,.008,'#d7d1b0',massing)
      }
      if (kind === 'parking' && color === colors.parking) {
        const [x0,z0,x1,z1] = bounds(ring)
        for (let x=x0+2;x<x1-2;x+=2.8) for (let z=z0+3;z<z1-4;z+=11.4) {
          if (pointInRing(x,z,ring) && pointInRing(x,z+4.5,ring)) strip([x,z],[x,z+4.5],.075,-.065,.008,'#c9c6a8',massing)
        }
      }
    }
    if (hubRing) for (let i=1;i<hubRing.length;i++) {
      strip(hubRing[i-1],hubRing[i],.32,-STOREY,STOREY-.12,'#a79976',massing)
    }
    const roads = [[],[]]
    const transform = new THREE.Object3D()
    for (const [wide,path] of map.paths) for (let i=1;i<path.length;i++) {
      const [ax,az] = path[i-1], [bx,bz] = path[i]
      const x = (ax+bx)/2, z = (az+bz)/2, length = Math.hypot(bx-ax,bz-az)
      const lower = hubRing && pointInRing(x,z,hubRing)
      if (length < .08) continue
      transform.position.set(x,lower ? -STOREY+.03 : wide ? -.030 : -.044,z)
      transform.rotation.y = Math.atan2(bx-ax,bz-az)
      transform.scale.set(wide ? 7.2 : 1.75,.018,length+.35)
      transform.updateMatrix()
      roads[Number(wide)].push(transform.matrix.clone())
    }
    roads.forEach((matrices,index) => {
      const road = new THREE.InstancedMesh(new THREE.BoxGeometry(),material(index ? colors.road : colors.walk),matrices.length)
      matrices.forEach((matrix,i) => road.setMatrixAt(i,matrix))
      massing.add(road)
    })
    surface([trackRing(39)],weathered(colors.curb),.014,0,massing)
    surface([trackRing(35.6)],weathered(colors.track),.025,0,massing)
    for (let i=0;i<5;i++) {
      const lane = trackRing(29.6+i*1.18)
      for (let j=1;j<lane.length;j++) strip(lane[j-1],lane[j],.14,.031,.006,'#ccc5aa',massing)
    }
    surface([trackRing(28.7)],weathered(colors.field),.043,0,massing)
    for (const line of fieldMarkings) for (let i=1;i<line.length;i++) strip(line[i-1],line[i],.15,.05,.006,'#a9ad84',massing)

    for (const { x,z,width,depth,height } of solarArrays) {
      const panel = box(x,z,width,depth,.17,height,'#30454a',massing)
      panel.rotation.x = .18
    }
    const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1,2),material('#ffffff'),plantings.length*2)
    plantings.forEach(({ x,z,size,color },i) => {
      for (const tuft of [0,1]) {
        transform.position.set(x+tuft*size*.58,size*(.87+tuft*.1),z-tuft*size*.43)
        transform.rotation.set(i*.31,tuft*2.2,i*.11)
        transform.scale.set(size*(1-tuft*.21),size*.83,size*(.94-tuft*.16))
        transform.updateMatrix()
        crown.setMatrixAt(i*2+tuft,transform.matrix)
        crown.setColorAt(i*2+tuft,new THREE.Color(color).multiplyScalar(1+tuft*.12))
      }
    })
    massing.add(crown)
    const windows = []
    const shadowMaterial = new THREE.MeshBasicMaterial({ color: '#3b392e', opacity: .18, transparent: true, depthWrite: false })
    materials.set('shadow',shadowMaterial)
    for (const [,name,height,rings] of map.buildings) {
      const key = name === 'Admissions Office' ? 'admission' : name
      const complex = campusComplex(key)
      const [x,z] = center(rings[0])
      const tallNorth = z < -210 && bounds(rings[0])[2]-bounds(rings[0])[0] > 70
      const elevation = tallNorth ? Math.max(height,18) : height
      const side = material(complex === building ? '#bf9e74' : tallNorth ? '#c0ad8e' : colors.wall)
      const roof = weathered(roofColor(name,elevation))
      surface(rings.map((ring) => ring.map(([x,z]) => [x+elevation*.38,z-elevation*.51])),shadowMaterial,.078,0,massing)
      const mesh = surface(rings,[roof,side],0,elevation,massing)
      for (const ring of rings) for (let i=1;i<ring.length;i++) {
        strip(ring[i-1],ring[i],.29,elevation-.015,.25,'#b5a78e',massing)
      }
      if (campusComplexes.includes(complex)) {
        mesh.userData.building = complex
        picks.push(mesh)
      }
      if (complex === building) {
        for (let i=1;i<rings[0].length;i++) strip(rings[0][i-1],rings[0][i],.5,elevation+.26,.06,'#bc773c',massing)
      }
      if (['A','B1','C1','D1'].includes(name) && pointInRing(x,z,rings[0])) {
        const frame = box(x,z,6.7,6.7,.38,elevation,'#afa28a',massing)
        frame.rotation.y = name === 'B1' ? 0 : Math.PI/4
        const pane = box(x,z,5.6,5.6,.18,elevation+.36,'#5b6156',massing)
        pane.rotation.y = frame.rotation.y
      }
      if (name?.startsWith('Exam Hall') || name === 'Admissions Office') {
        const [x0,z0,x1,z1] = bounds(rings[0])
        for (let px=x0+3;px<x1-3;px+=3.2) for (let pz=z0+3;pz<z1-3;pz+=5.2) {
          if (![[px-1,pz-2],[px+1,pz+2]].every((point) => pointInRing(...point,rings[0]))) continue
          const panel = box(px,pz,2.35,3.6,.16,elevation+.24,'#425457',massing)
          panel.rotation.x = .19
        }
      }
      if (elevation >= 7) {
        for (const ring of rings) for (let i=1;i<ring.length;i++) {
          const a = ring[i-1], b = ring[i]
          const dx = b[0]-a[0], dz = b[1]-a[1], length = Math.hypot(dx,dz)
          const bays = Math.floor(length/3.8)
          for (let j=0;j<bays;j++) for (let h=1.15;h<elevation-2;h+=3.9) {
            const t = (j+.5)/bays
            const px = a[0]+dx*t, pz = a[1]+dz*t
            const panel = new THREE.Object3D()
            panel.position.set(px,h+.62,pz)
            panel.rotation.y = Math.atan2(dx,dz)
            panel.scale.set(.18,1.24,Math.min(1.9,length/bays*.52))
            panel.updateMatrix()
            windows.push(panel.matrix.clone())
          }
        }
      }
      if (['A','B1','C1','D1','G','N','Admissions Office'].includes(name)) {
        const title = /^[BCD]1$/.test(name) ? name[0] : name === 'Admissions Office' ? 'Admissions' : name
        label(title,x,z,elevation+2,title.length === 1 ? 13 : 42)
      }
    }
    const glass = new THREE.InstancedMesh(new THREE.BoxGeometry(),material(colors.glass),windows.length)
    windows.forEach((matrix,index) => glass.setMatrixAt(index,matrix))
    massing.add(glass)

    for (const place of campusLandmarks.filter((place) => place.mapLabel)) {
      label(place.mapLabel,...place.position,6,Math.max(13,place.mapLabel.length*4.4))
    }
    for (const [role,place] of Object.entries(endpoints)) {
      if (!place) continue
      const key = campusWing(place.building)
      const wing = footprints.get(key)
      const access = route?.path?.at(role === 'from' ? 0 : -1)
      const position = access ?? place.position ?? map.points[place.id] ?? (wing && center(wing.rings[0]))
      if (!position) continue
      const color = role === 'from' ? '#23485f' : '#a13c1c'
      const shared = Object.values(endpoints).filter((entry) => entry && campusWing(entry.building) === key).length > 1
      const spread = shared ? (role === 'from' ? -10 : 10) : 0
      const height = access ? 3 : (wing?.height ?? 3.9)+1.9
      label(`${role === 'from' ? 'From' : 'To'} · ${place.name}`,position[0]+spread,position[1]-6,height+2,building ? 27 : 48,color)
      const pin = new THREE.Mesh(new THREE.SphereGeometry(1.9,16,12),material(color))
      pin.position.set(position[0],height,position[1])
      scene.add(pin)
    }
  }

  function interior() {
    for (const wing of wings) {
      const footprint = footprints.get(wing)
      if (!footprint) continue
      surface(footprint.rings,material(floorColor),-.23,.23)
    }
    const { sections,links } = complexFloor(building,view.level)
    for (const link of links) for (let i=1;i<link.path.length;i++) {
      strip(link.path[i-1],link.path[i],1.75,.018,.018,corridorColor)
    }
    for (const { section,layout } of sections) {
      const { world,vertical,length,depth,passage,bank,mid,stair,lift,shaftLength } = layout
      function panel(u,v,long,wide,height,y,color) {
        return box(...world(u,v),vertical ? wide : long,vertical ? long : wide,height,y,color)
      }
      function wall(u0,u1,v) {
        if (u1-u0 > .01) panel((u0+u1)/2,v,u1-u0,.17,.57,.05,wallColor)
      }
      function opening(u0,u1,at,v) {
        const width = Math.min(1.15,(u1-u0)*.5)
        wall(u0,at-width/2,v)
        wall(at+width/2,u1,v)
        panel(at,v,width,.16,.02,.058,'#cbbba3')
      }
      panel(length/2,mid,length,passage,.032,.011,corridorColor)
      for (const { room,u,v,bay,far,point } of layout.rooms) {
        const role = Object.keys(endpoints).find((key) => endpoints[key]?.id === room.id)
        const shade = (role === 'from' ? '#b8d6e1' : role === 'to' ? '#f4c7a6' : roomColors[room.type]) ?? '#e5e8df'
        panel(u,v,bay,bank,.038,.01,shade)
        wall(u-bay/2,u+bay/2,far ? depth-.10 : .10)
        panel(u-bay/2,v,.17,bank,.57,.05,wallColor)
        panel(u+bay/2,v,.17,bank,.57,.05,wallColor)
        opening(u-bay/2,u+bay/2,u,far ? depth-bank : bank)
        label(room.name,...point,.84,Math.min(Math.max(3.75,Math.min(bay,bank)*.89),6.1),'#23332c',true)
      }
      if (stair) {
        const { front,back,first,last,landing,doorU,flights } = stair
        const edge = .17
        const width = bank/2-.29
        const treads = 11
        const tread = (last-first)/treads
        panel(stair.u,stair.v,shaftLength,bank,.045,.02,stairColor)
        panel(front+landing/2,stair.v,landing,bank-.2,.05,.065,'#ebe6da')
        panel(back-landing/2,stair.v,landing,bank-.2,.12,.94,'#c9c8bd')
        for (const [flight,v] of flights.entries()) for (let i=0;i<treads;i++) {
          const y = (flight === 0 ? i : 21-i)*.091+.09
          panel(first+(i+.5)*tread,v,tread+.01,width,.10,y,'#deddd1')
          panel(first+i*tread,v,.027,width,.017,y+.10,'#858e87')
        }
        panel((first+last)/2,stair.v,last-first,.13,.60,.44,'#666f69')
        wall(front,back,.1)
        panel(front+.085,stair.v,edge,bank,.57,.05,wallColor)
        panel(back-.085,stair.v,edge,bank,.57,.05,wallColor)
        opening(front,back,doorU,bank)
        label('Stairs',...world(doorU,stair.v),.75,Math.min(bank*.83,4.9),'#263630',true)
      }
      if (lift) {
        const width = Math.min(bank-.2,2.7)
        panel(lift.u,lift.v,width,bank,.045,.04,'#c6d5d7')
        const near = depth-bank
        wall(lift.u-width/2,lift.u+width/2,depth-.10)
        for (const u of [lift.u-width/2,lift.u+width/2]) panel(u,lift.v,.17,bank,.57,.05,wallColor)
        opening(lift.u-width/2,lift.u+width/2,lift.u,near)
        label('Lift',...world(lift.u,lift.v),.65,2.7,'#284854',true)
      }
      if (sections.length > 1) {
        const end = layout.ends[0].point
        label(section,end[0],end[1],.88,2.4,'#3c5248')
      }
    }
  }

  function routeTrace(path,indoor,animate,elevations) {
    if (path.length < 2) return
    const width = indoor ? .30 : building ? .85 : 2.4
    const height = .19
    const points = path.map(([x,z],i) => [x,height+(elevations?.[i] ?? 0)*.52,z])
    function overlay(key,color) {
      if (!materials.has(key)) materials.set(key,new THREE.MeshBasicMaterial({ color, transparent: true, depthTest: false, depthWrite: false }))
      return materials.get(key)
    }
    function segment(radius,mat,order) {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius,radius,1,8),mat)
      mesh.renderOrder = order
      scene.add(mesh)
      return mesh
    }
    function connect(mesh,a,b) {
      const direction = new THREE.Vector3(b[0]-a[0],b[1]-a[1],b[2]-a[2])
      const length = direction.length()
      mesh.visible = length > .001
      mesh.position.set((a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2)
      mesh.scale.y = length + width*.32
      mesh.quaternion.setFromUnitVectors(roofSide,direction.normalize())
    }
    const trace = []
    for (let i=1;i<points.length;i++) {
      const line = segment(width*(animate ? .82 : .75),overlay('routeEdge',0xfff7e5),13)
      connect(line,points[i-1],points[i])
      connect(segment(width*.52,animate ? overlay('routeBase',0x875842) : overlay('routePreview',0xc04921),14),points[i-1],points[i])
      if (animate) trace.push(segment(width*.63,overlay('routeProgress',0xdc4c1b),15))
    }
    if (!animate) return
    const ringMaterial = overlay('routeHalo',0xffffff)
    const dotMaterial = overlay('routePosition',0xdf4b1c)
    const ring = new THREE.Mesh(new THREE.SphereGeometry(width*2.25,20,12),ringMaterial)
    const dot = new THREE.Mesh(new THREE.SphereGeometry(width*1.54,18,12),dotMaterial)
    ring.renderOrder = 16
    dot.renderOrder = 17
    scene.add(ring,dot)
    return () => animateRoute(points,(position,index) => {
      for (let i=0;i<trace.length;i++) {
        trace[i].visible = i <= index
        if (i <= index) connect(trace[i],points[i],i === index ? position : points[i+1])
      }
      ring.position.set(...position)
      dot.position.set(...position)
      render()
    })
  }

  if (cutaway) interior()
  else exterior()
  instanceBoxes(scene)
  const matchesFloor = (step) => step.view?.building === building && step.view.level === view.level
  let beginTrace
  if (cutaway) {
    for (const step of previousSteps.filter(matchesFloor)) routeTrace(step.path,true,false)
    if (focusedStep) beginTrace = routeTrace(focusedStep.path,true,true,focusedStep.elevations)
    else if (activeStep == null) {
      for (const step of route?.steps ?? []) {
        if (matchesFloor(step)) routeTrace(step.path,true,false)
      }
    }
  } else if (currentStep?.outdoor || activeStep == null) {
    for (const step of previousSteps.filter((entry) => entry.outdoor)) routeTrace(step.path,false,false)
    beginTrace = routeTrace(currentStep?.path ?? route?.path ?? [],false,Boolean(currentStep?.outdoor))
  }

  const focused = wings
    .flatMap((wing) => footprints.get(wing)?.rings[0] ?? [])
  const framePoints = focused.length ? focused : map.boundary
  const target = center(framePoints)
  const extent = bounds(framePoints)
  const range = Math.max(extent[2]-extent[0],extent[3]-extent[1])
  const worldFrame = framePoints.map(([x,z]) => new THREE.Vector3(x,0,z))
  let aspect = 1
  function render() {
    const pan = 1-1/camera.zoom
    const x = THREE.MathUtils.clamp(controls.target.x,target[0]+(extent[0]-target[0])*pan,target[0]+(extent[2]-target[0])*pan)
    const z = THREE.MathUtils.clamp(controls.target.z,target[1]+(extent[1]-target[1])*pan,target[1]+(extent[3]-target[1])*pan)
    camera.position.x += x-controls.target.x
    camera.position.z += z-controls.target.z
    controls.target.set(x,0,z)
    camera.lookAt(controls.target)
    camera.updateMatrixWorld()
    let half = 0
    const anchor = new THREE.Vector3(target[0],0,target[1]).applyMatrix4(camera.matrixWorldInverse)
    for (const point of worldFrame) {
      const resolved = point.clone().applyMatrix4(camera.matrixWorldInverse).sub(anchor)
      half = Math.max(half,Math.abs(resolved.y),Math.abs(resolved.x)/aspect)
    }
    const vertical = half*(building ? 1.13 : 1.045)
    camera.left = -vertical*aspect
    camera.right = vertical*aspect
    camera.top = vertical
    camera.bottom = -vertical
    camera.updateProjectionMatrix()
    renderer.render(scene,camera)
  }
  function cameraView(top) {
    controls.enableRotate = !top
    controls.mouseButtons.LEFT = top ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE
    controls.touches.ONE = top ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE
    controls.target.set(target[0],0,target[1])
    const distance = Math.max(range*1.2,100)
    camera.position.set(target[0]+(top ? 0 : distance*.38),distance*(top ? 1 : .85),target[1]+(top ? .01 : distance*.48))
    camera.zoom = 1
    camera.lookAt(controls.target)
    controls.update()
    render()
  }
  function resize() {
    if (!canvas.clientWidth || !canvas.clientHeight) return
    aspect = canvas.clientWidth/canvas.clientHeight
    renderer.setSize(canvas.clientWidth,canvas.clientHeight,false)
    render()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  controls.addEventListener('change',render)
  cameraView(true)
  resize()
  if (beginTrace) stopTrace = beginTrace()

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
      camera.zoom = THREE.MathUtils.clamp(camera.zoom*factor,controls.minZoom,controls.maxZoom)
      render()
    },
    dispose() {
      stopTrace()
      canvas.removeEventListener('pointerdown',start)
      canvas.removeEventListener('pointerup',open)
      observer.disconnect()
      controls.dispose()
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
