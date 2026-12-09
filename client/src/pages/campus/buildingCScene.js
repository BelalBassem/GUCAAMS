import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { bounds, center, courtyard, distance, floorBounds, floorPlans, floorWalls, inside, mapPalette as colors, opening,
  outline, perimeterOpening, reserved, unitsPerMetre, visibleRouteParts, wingPositions } from './buildingC.js'
import { animateRoute } from './campusRouteTrace.js'

const [minX,minZ,maxX,maxZ]=floorBounds
const origin=[(minX+maxX)/2,(minZ+maxZ)/2]
const toWorld=([x,z],y=0)=>[(x-origin[0])/unitsPerMetre,y,(z-origin[1])/unitsPerMetre]
const up=new THREE.Vector3(0,1,0)
const cameraDistance=176
const wallHeight=1.45

function shapeFor(rings) {
  function trace(points,target) {
    points.forEach((point,i)=>{
      const [x,,z]=toWorld(point)
      if (i) target.lineTo(x,-z)
      else target.moveTo(x,-z)
    })
    target.closePath()
    return target
  }
  const shape=trace(rings[0],new THREE.Shape())
  shape.holes=rings.slice(1).map(ring=>trace(ring,new THREE.Path()))
  return shape
}

function dispose(group) {
  const geometries=new Set(),materials=new Set()
  group.traverse(object=>{
    if (object.geometry) geometries.add(object.geometry)
    for (const material of [].concat(object.material ?? [])) materials.add(material)
    if (object.isInstancedMesh) object.dispose()
  })
  geometries.forEach(geometry=>geometry.dispose())
  materials.forEach(material=>{
    material.map?.dispose()
    material.dispose()
  })
}

function badge(label,palette) {
  const canvas=document.createElement('canvas')
  const ctx=canvas.getContext('2d')
  const font='650 40px system-ui'
  ctx.font=font
  canvas.width=Math.ceil(ctx.measureText(label).width)+(palette.fill ? 35 : 10)
  canvas.height=61
  if (palette.fill) {
    ctx.fillStyle=palette.fill
    ctx.beginPath()
    ctx.roundRect(1,1,canvas.width-2,canvas.height-2,10)
    ctx.fill()
  }
  ctx.font=font
  ctx.fillStyle=palette.text
  ctx.textAlign='center'
  ctx.textBaseline='middle'
  ctx.fillText(label,canvas.width/2,canvas.height/2)
  const texture=new THREE.CanvasTexture(canvas)
  texture.colorSpace=THREE.SRGBColorSpace
  const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:texture,depthTest:false,depthWrite:false}))
  return {sprite,ratio:canvas.width/canvas.height}
}

export function createBuildingCScene(canvas,{ level,top,onPick }) {
  const plan=floorPlans.get(level)
  const renderer=new THREE.WebGLRenderer({canvas,antialias:true})
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,2))
  renderer.outputColorSpace=THREE.SRGBColorSpace
  const scene=new THREE.Scene()
  scene.background=new THREE.Color(colors.backdrop)
  scene.add(new THREE.HemisphereLight(0xffffff,0x879e96,2))
  const light=new THREE.DirectionalLight(0xfff4df,1.65)
  light.position.set(-50,80,32)
  scene.add(light)

  const camera=new THREE.OrthographicCamera(-70,70,70,-70,.5,550)
  const controls=new OrbitControls(camera,canvas)
  controls.minZoom=1
  controls.maxZoom=6
  controls.maxPolarAngle=Math.PI*.37
  controls.enableDamping=false
  const model=new THREE.Group()
  const routeLayer=new THREE.Group()
  scene.add(model,routeLayer)
  const materials=new Map()
  const roomLabels=[],wingLabels=[],routeLabels=[],pickables=[]
  const boxGeometry=new THREE.BoxGeometry()
  const meshBatches=new Map()
  const transform=new THREE.Object3D()
  let ratio=1, width=1, height=1, span=72, overhead=top, pointer, stop=()=>{}

  function finishMaterial(color) {
    if (!materials.has(color)) materials.set(color,new THREE.MeshStandardMaterial({color,roughness:.92}))
    return materials.get(color)
  }
  function surface(points,y,color,holes=[],thickness=0) {
    const shape=shapeFor([points,...holes])
    const geometry=thickness ? new THREE.ExtrudeGeometry(shape,{depth:thickness,bevelEnabled:false}) : new THREE.ShapeGeometry(shape)
    geometry.rotateX(-Math.PI/2)
    const mesh=new THREE.Mesh(geometry,finishMaterial(color))
    mesh.position.y=y
    model.add(mesh)
    return mesh
  }
  function box(point,dimensions,y,angle,color) {
    const [x,w,z]=toWorld(point,y+dimensions[1]/2)
    transform.position.set(x,w,z)
    transform.rotation.set(0,angle,0)
    transform.scale.set(...dimensions)
    transform.updateMatrix()
    if (!meshBatches.has(color)) meshBatches.set(color,[])
    meshBatches.get(color).push(transform.matrix.clone())
  }
  function segment(a,b,width,y,depth,color) {
    const length=distance(a,b)/unitsPerMetre
    if (length<.004) return
    box(center([a,b]),[width,depth,length+.025],y,Math.atan2(b[0]-a[0],b[1]-a[1]),color)
  }
  function addLabel(text,point,y,palette,list,pixels,at=0) {
    const label=badge(text,palette)
    label.sprite.position.set(...toWorld(point,y))
    label.sprite.renderOrder=12
    const group=list===routeLabels ? routeLayer : model
    group.add(label.sprite)
    list.push({...label,pixels,at})
  }

  const hasCourtyard=level>0 && level<3
  surface(outline,-.75,colors.slab,hasCourtyard ? [courtyard] : [],.69)
  for (const {points,width} of plan.corridors) {
    points.slice(1).forEach((point,i)=>segment(points[i],point,width/unitsPerMetre,-.045,.068,colors.walk))
  }
  for (const [index,area] of plan.openAreas.entries()) {
    const holes=hasCourtyard && courtyard.every(point=>inside(point,area)) ? [courtyard] : []
    surface(area,.03+index*.0009,colors.walk,holes)
  }
  if (level===3) surface(reserved,.10,colors.reserved)
  for (const space of plan.spaces) {
    const shade=colors[space.type] ?? colors.room
    const room=surface(space.polygon,.10,shade)
    if (space.type==='room' || space.walkThrough) {
      room.userData.spaceId=space.id
      pickables.push(room)
      if (space.labels.length) {
        const label=space.labels.join(' / ')
        const [a,b,c,d]=bounds(space.polygon)
        addLabel(label,center(space.polygon),.22,{text:'#324944'},roomLabels,space.walkThrough ? 16 : 10,Math.min(c-a,d-b))
      }
    }
    if (space.type==='stairs') {
      const door=opening(space)
      const run=Math.max(12,...space.polygon.map(p=>(p[0]-door.point[0])*door.inward[0]+(p[1]-door.point[1])*door.inward[1]))
      const treadWidth=Math.max(.8,door.width/unitsPerMetre*.95)
      const rotation=Math.atan2(door.inward[0],door.inward[1])
      const count=9
      for (let i=0;i<count;i++) {
        const t=.13+.75*(i+.5)/count
        const point=door.point.map((v,axis)=>v+door.inward[axis]*run*t)
        box(point,[treadWidth,.10+.075*i,run*.75/(unitsPerMetre*count)],.10,rotation,i%2 ? '#c6cec4' : '#d7ddd3')
      }
    }
    if (space.type==='bathroom' || space.type==='elevator' || space.type==='mpc') {
      const title={bathroom:'WC',elevator:'Lift',mpc:'MPC'}[space.type]
      addLabel(title,center(space.polygon),.34,{text:'#3f5858'},roomLabels,10,31)
    }
  }
  for (const exit of plan.exits ?? []) {
    const {a,b,inward}=perimeterOpening(exit)
    const outside=point=>point.map((value,axis)=>value-inward[axis]*6)
    const sill=surface([a,b,outside(b),outside(a)],.08,colors.from)
    sill.userData.spaceId=exit.id
    pickables.push(sill)
  }
  for (const edge of floorWalls(plan)) {
    const high=edge.kind==='rail' ? .64 : edge.kind==='perimeter' ? 1.95 : edge.kind==='restricted' ? 1.65 : wallHeight
    const color=edge.kind==='restricted' ? colors.closed : edge.kind==='rail' ? '#7f8f86' : colors.wall
    segment(edge.a,edge.b,edge.width/unitsPerMetre,.02,high,color)
  }
  for (const [color,matrices] of meshBatches) {
    const mesh=new THREE.InstancedMesh(boxGeometry,finishMaterial(color),matrices.length)
    matrices.forEach((matrix,index)=>mesh.setMatrixAt(index,matrix))
    model.add(mesh)
  }
  for (const [wing,point] of wingPositions) {
    if (wing==='C1' && (level===0 || level===3)) continue
    addLabel(wing,point,wing==='C1' ? .8 : 2.2,{fill:'#f5f8f7',text:'#34534e'},wingLabels,16)
  }
  if (level===3) addLabel('Reserved · No access',[603,569],2,{fill:'#7b5349',text:'#fffaf6'},wingLabels,22)
  if (level===0) addLabel('Blocked',[570,762],2,{fill:'#7b5349',text:'#fffaf6'},wingLabels,12)

  const framePoints=outline.flatMap(point=>[-.75,2].map(y=>new THREE.Vector3(...toWorld(point,y))))
  function frame() {
    const inverse=camera.quaternion.clone().invert()
    const point=new THREE.Vector3()
    span=framePoints.reduce((extent,corner)=>{
      point.copy(corner).applyQuaternion(inverse)
      return Math.max(extent,Math.abs(point.y),Math.abs(point.x)/ratio)
    },1)*1.09
    camera.left=-span*ratio
    camera.right=span*ratio
    camera.top=span
    camera.bottom=-span
    camera.updateProjectionMatrix()
  }
  function render() {
    frame()
    const px=2*span/(height*camera.zoom)
    for (const {sprite,ratio,pixels,at} of [...wingLabels,...roomLabels,...routeLabels]) {
      const labelHeight=pixels*px
      sprite.visible=!at || at/unitsPerMetre/px > Math.max(15,pixels*ratio*.79)
      sprite.scale.set(labelHeight*ratio,labelHeight,1)
    }
    renderer.render(scene,camera)
  }
  function setCamera(nextTop) {
    overhead=nextTop
    controls.target.set(0,0,0)
    camera.position.set(...(overhead ? [0,cameraDistance,.01] : [46,157,70]))
    controls.enableRotate=!overhead
    controls.mouseButtons.LEFT=overhead ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE
    controls.touches.ONE=overhead ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE
    camera.zoom=1
    camera.lookAt(controls.target)
    controls.update()
    render()
  }
  function resize() {
    width=Math.max(canvas.clientWidth,1)
    height=Math.max(canvas.clientHeight,1)
    ratio=width/height
    renderer.setSize(width,height,false)
    render()
  }
  controls.addEventListener('change',render)
  const observer=new ResizeObserver(resize)
  observer.observe(canvas)
  resize()
  setCamera(top)

  function overlay(color) {
    return new THREE.MeshBasicMaterial({color,transparent:true,depthTest:false,depthWrite:false})
  }
  function ribbon(radius,material,order) {
    const part=new THREE.Mesh(new THREE.CylinderGeometry(radius,radius,1,10),material)
    part.renderOrder=order
    routeLayer.add(part)
    return part
  }
  function connect(part,a,b) {
    const v=new THREE.Vector3(b[0]-a[0],b[1]-a[1],b[2]-a[2])
    const length=v.length()
    part.visible=length>.003
    part.position.set((a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2)
    part.scale.y=length+.18
    if (length>.003) part.quaternion.setFromUnitVectors(up,v.normalize())
  }
  function drawRoute({route,activeStep,places,selected}) {
    stop()
    dispose(routeLayer)
    routeLayer.clear()
    routeLabels.length=0
    const {current,previous,preview}=visibleRouteParts(route,activeStep,level)
    const halo=overlay('#fffaf0'),base=overlay(colors.preview),travel=overlay(colors.route),done=overlay(colors.visited)
    const visitors=[...previous,...preview,...(current ? [current] : [])]
    for (const step of visitors) {
      const points=step.path.map((point,index)=>toWorld(point,step.kind==='stairs' && index>0 ? .96 : .29))
      const progress=[]
      for (let i=1;i<points.length;i++) {
        connect(ribbon(.40,halo,14),points[i-1],points[i])
        connect(ribbon(.24,step===current ? base : preview.includes(step) ? travel : done,15),points[i-1],points[i])
        if (step===current) progress.push(ribbon(.28,travel,16))
      }
      if (step!==current || points.length<2) continue
      const marker=new THREE.Mesh(new THREE.SphereGeometry(.52,16,10),travel)
      marker.renderOrder=17
      routeLayer.add(marker)
      stop=animateRoute(points,(position,index)=>{
        progress.forEach((part,i)=>{
          part.visible=i<=index
          if (i<=index) connect(part,points[i],i===index ? position : points[i+1])
        })
        marker.position.set(...position)
        render()
      })
    }
    if (!visitors.length) for (const material of [halo,base,travel,done]) material.dispose()
    else for (const material of [halo,base,travel,done]) {
      if (!routeLayer.children.some(child=>child.material===material)) material.dispose()
    }
    for (const [key,place] of Object.entries(places)) {
      if (place?.level!==level) continue
      const room=plan.spaces.find(space=>space.id===place.spaceId)
      const pos=room ? (place.floorLanding ? opening(room)?.point : center(room.polygon)) : plan.exits?.find(exit=>exit.id===place.spaceId)?.point
      if (!pos) continue
      const dot=new THREE.Mesh(new THREE.SphereGeometry(.42,14,10),overlay(colors[key]))
      dot.position.set(...toWorld(pos,.38))
      dot.renderOrder=18
      routeLayer.add(dot)
      const label=key==='from' ? 'From' : 'To'
      addLabel(`${label} · ${place.name}`,[pos[0],pos[1]-10],2.3,{fill:colors[key],text:'#fff'},routeLabels,21)
    }
    if (selected) {
      const space=plan.spaces.find(space=>space.id===selected.spaceId)
      const point=space ? center(space.polygon) : plan.exits?.find(exit=>exit.id===selected.spaceId)?.point
      if (point) {
        const [x,z]=point
        addLabel(selected.name,[x,z-10],2.3,{fill:'#35544f',text:'#fff'},routeLabels,20)
      }
    }
    render()
  }

  const ray=new THREE.Raycaster()
  function pointerDown(event) { pointer=[event.clientX,event.clientY] }
  function pointerUp(event) {
    if (!pointer || event.button!==0 || Math.hypot(event.clientX-pointer[0],event.clientY-pointer[1])>5) return
    const rect=canvas.getBoundingClientRect()
    ray.setFromCamera(new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,1-(event.clientY-rect.top)/rect.height*2),camera)
    onPick(ray.intersectObjects(pickables)[0]?.object.userData.spaceId ?? null)
  }
  canvas.addEventListener('pointerdown',pointerDown)
  canvas.addEventListener('pointerup',pointerUp)
  return {
    drawRoute,
    setCamera,
    zoom(factor) {
      camera.zoom=THREE.MathUtils.clamp(camera.zoom*factor,controls.minZoom,controls.maxZoom)
      camera.updateProjectionMatrix()
      render()
    },
    dispose() {
      stop()
      observer.disconnect()
      canvas.removeEventListener('pointerdown',pointerDown)
      canvas.removeEventListener('pointerup',pointerUp)
      controls.dispose()
      dispose(model)
      dispose(routeLayer)
      renderer.dispose()
    },
  }
}
