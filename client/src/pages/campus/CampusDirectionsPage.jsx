import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Input from '../../components/ui/Input.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Select from '../../components/ui/Select.jsx'
import { useSimpleView } from '../../context/simpleView.js'
import { useAuth } from '../../hooks/useAuth.js'
import { myScheduleQuery } from '../../hooks/useMySchedule.js'
import { SIGNPOST_PATH } from '../../routes/routeConfig.js'
import { interpretCampusDirections } from '../../services/campusDirectionsService.js'
import { cn } from '../../utils/cn.js'
import { isStudent } from '../../utils/roles.js'
import { buildingCFloorLandings, buildingCFloors, buildingCRooms, groundExits } from './buildingC.js'
import CampusFloorPlan from './CampusFloorPlan.jsx'
import CampusOverviewMap from './CampusOverviewMap.jsx'
import { campusEntrances } from './campusFloors.js'
import { CAMPUS_MAP_URL, campusBuildingOptions, campusPlaces, findCampusPlaces, floorLabel } from './campusPlaces.js'
import { directionsRoute } from './campusRoutes.js'
import { exactCampusPlaces, planCampusRequest } from './campusRequest.js'
import VoiceDestination from './VoiceDestination.jsx'

const CampusModel = lazy(() => import('./CampusModel.jsx'))
const CampusExteriorModel = lazy(() => import('./CampusExteriorModel.jsx'))
const roomsById=new Map(buildingCRooms.map(room=>[room.id,room]))
const locations=[...buildingCRooms,...campusPlaces.filter(place=>!roomsById.has(place.id)),...groundExits,...campusEntrances,...buildingCFloorLandings]
const placeCode = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, '')

const endpoints = {
  from: { label: 'From', prompt: 'Choose a starting point', color: 'bg-graphite-900' },
  to: { label: 'To', prompt: 'Choose a destination', color: 'bg-ember-600' },
}

function EndpointField({ endpoint, place, onChoose, onClear }) {
  const { label, prompt, color } = endpoints[endpoint]
  const trigger = useRef(null)

  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-center gap-2 text-small font-semibold text-ink-strong">
        <span aria-hidden="true" className={cn('size-2 rounded-full', color)} />
        {label}
      </p>
      <div className="flex min-h-16 items-center rounded-md border border-line-strong bg-surface-sunken">
        <button
          ref={trigger}
          type="button"
          aria-haspopup="dialog"
          aria-label={place ? `Change ${label.toLowerCase()} location, ${place.name}` : prompt}
          onClick={onChoose}
          className="flex min-h-16 min-w-0 flex-1 items-center justify-between gap-2 rounded-md px-3 py-2.5 text-left hover:bg-surface-muted"
        >
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className={cn('text-body font-medium', place ? 'text-ink-strong' : 'text-ink')}>{place?.name ?? prompt}</span>
            {place ? <span className="text-caption text-ink-muted">{place.detail}</span> : null}
          </span>
          <Icon name="chevron-right" size={14} className="text-ink-muted" />
        </button>
        {place ? (
          <Button
            variant="ghost"
            iconOnly
            icon="x"
            aria-label={`Clear ${label.toLowerCase()} location`}
            className="mr-1"
            onClick={() => {
              onClear()
              trigger.current?.focus()
            }}
          />
        ) : null}
      </div>
    </div>
  )
}

function PlacePicker({ endpoint, otherPlace, initialQuery = '', onClose, onSelect }) {
  const [query,setQuery]=useState(initialQuery)
  const [area,setArea]=useState('')
  const searchInput=useRef(null)
  const rooms=findCampusPlaces(query,area,locations)
  const exact=rooms.filter(room=>placeCode(room.name)===placeCode(query))
  const only=exact.length===1 ? exact[0] : rooms.length===1 ? rooms[0] : null

  useEffect(()=>{
    const frame=requestAnimationFrame(()=>searchInput.current?.focus())
    return ()=>cancelAnimationFrame(frame)
  },[])

  return (
    <Modal open title={endpoints[endpoint].prompt} onClose={onClose}>
      <div className="grid gap-2 sm:grid-cols-[1fr_9rem]">
        <Field label="Search locations">
          {(props)=><Input {...props} ref={searchInput} type="search" icon="search" placeholder="Room, hall, entrance, or landmark"
            value={query} onChange={(event)=>setQuery(event.target.value)}
            onKeyDown={(event)=>{
              if (event.key==='Enter' && only && only.id!==otherPlace?.id) {
                event.preventDefault()
                onSelect(only)
              }
            }} />}
        </Field>
        <Field label="Area">
          {(props)=><Select {...props} placeholder="All areas" value={area} onChange={(event)=>setArea(event.target.value)}
            options={campusBuildingOptions} />}
        </Field>
      </div>
      {rooms.length ? (
        <ul className="mt-3 max-h-[min(24rem,45vh)] divide-y divide-line overflow-y-auto rounded-md border border-line p-1" aria-label="Matching locations">
          {rooms.map(room=>(
            <li key={room.id}>
              <button type="button" disabled={room.id===otherPlace?.id} onClick={()=>onSelect(room)}
                className="flex min-h-12 w-full items-center justify-between gap-2 rounded-sm px-2.5 py-2 text-left focus-visible:-outline-offset-2 enabled:hover:bg-surface-sunken disabled:opacity-60">
                <span className="flex flex-col">
                  <span className="text-body font-medium text-ink-strong">{room.name}</span>
                  <span className="text-caption text-ink-muted">{room.detail}</span>
                </span>
                {room.id===otherPlace?.id ? <span className="text-caption text-ink-muted">Already selected</span> : <Icon name="chevron-right" size={14} className="text-ink-muted" />}
              </button>
            </li>
          ))}
        </ul>
      ) : <p role="status" className="mt-3 rounded-md border border-line bg-surface-sunken px-3 py-4 text-body text-ink-muted">No matching locations.</p>}
    </Modal>
  )
}

function RouteControls({ route, active, onStep, onReplay }) {
  if (!route) return null
  const {steps}=route
  const current=steps[active]
  const finished=steps.length>0 && active>=steps.length
  return (
    <section aria-label="Route controls" className="flex flex-col gap-3 border-t border-line pt-4">
      <div>
        <h3 className="text-body font-semibold text-ink-strong">Walking directions</h3>
        {current ? (
          <div aria-current="step" aria-live="polite" className="mt-1">
            <p className="text-caption font-semibold text-ink-muted">Step {active+1} of {steps.length} · {current.outdoor ? 'Outdoors' : floorLabel(current.level)}</p>
            <p className="mt-1 text-small text-ink">{current.text}</p>
          </div>
        ) : <p className="mt-1 text-small text-ink-muted" role="status">
          {route.message ?? (finished ? 'Directions complete' : `About ${route.distance} m · ${steps.length} ${steps.length===1 ? 'step' : 'steps'}`)}
        </p>}
      </div>
      {steps.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="primary" onClick={()=>onStep(finished ? 0 : active+1)}>
            {finished ? 'Restart directions' : active<0 ? 'Start directions' : active===steps.length-1 ? 'Finish' : 'Next step'}
          </Button>
          {current && active>0 ? <Button size="sm" onClick={()=>onStep(active-1)}>Back</Button> : null}
          {current ? <Button size="sm" variant="ghost" onClick={onReplay}>Replay step</Button> : null}
        </div>
      ) : null}
    </section>
  )
}

function CampusOverview({ places,route,activeStep,replay,simple }) {
  const [modelUnavailable,setModelUnavailable]=useState(false)
  const [usePlan,setUsePlan]=useState(false)
  const index=route?.steps.length ? Math.min(activeStep,route.steps.length-1) : activeStep
  const mapStep=route?.steps[index]?.outdoor ? index : -1
  const mapProps={places,route,activeStep:mapStep,replay}
  const fallback=<CampusOverviewMap {...mapProps} />
  return (
    <figure className="min-w-0 overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <h2 className="text-section font-semibold text-ink-strong">New Cairo campus</h2>
        <a href={CAMPUS_MAP_URL} className="inline-flex items-center gap-1 text-small text-ink-muted no-underline hover:underline">
          Official GUC map <Icon name="arrow-right" size={13} />
        </a>
      </div>
      {simple || modelUnavailable || usePlan ? fallback : (
        <Suspense fallback={fallback}>
          <CampusExteriorModel key={`${places.from?.id}:${places.to?.id}`} {...mapProps} onUnavailable={setModelUnavailable} />
        </Suspense>
      )}
      <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line px-4 py-2.5 sm:px-5">
        <p className="text-caption text-ink-muted">Outdoor routes connect mapped building entrances and landmarks. <a href="https://www.openstreetmap.org/copyright" className="underline">© OpenStreetMap contributors</a></p>
        {!simple && !modelUnavailable ? <Button size="sm" variant="ghost" aria-pressed={usePlan} onClick={()=>setUsePlan(!usePlan)}>
          {usePlan ? 'Switch to 3D campus' : 'Switch to 2D campus map'}
        </Button> : null}
      </figcaption>
    </figure>
  )
}

function BuildingOverview({ places,level,route,activeStep,replay,simple,selected,onFloor,onPick,onSetPlace,onCloseSelection }) {
  const [modelUnavailable,setModelUnavailable]=useState(false)
  const [usePlan,setUsePlan]=useState(false)
  const isPlan=simple || modelUnavailable || usePlan
  const mapStep=route?.steps.length ? Math.min(activeStep,route.steps.length-1) : activeStep
  const mapProps={ level,places,route,activeStep:mapStep,replay,selected,onPick }

  return (
    <figure className="min-w-0 overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div>
          <h2 className="text-section font-semibold text-ink-strong">Building C</h2>
          <p className="text-small text-ink-muted">Indoor map</p>
        </div>
        <div role="group" aria-label="Floor" className="flex gap-0.5 rounded-lg border border-line bg-surface-sunken p-1">
          {buildingCFloors.map(floor=>(
            <button key={floor} type="button" aria-pressed={floor===level} onClick={()=>onFloor(floor)}
              className={cn('min-h-8 whitespace-nowrap rounded-md px-2.5 text-small font-semibold sm:px-3',
                floor===level ? 'bg-surface text-ink-strong shadow-sm' : 'text-ink-muted hover:bg-surface hover:text-ink')}>
              {floor===0 ? 'Ground' : floorLabel(floor)}
            </button>
          ))}
        </div>
      </div>
      <div className="relative">
        {isPlan ? <CampusFloorPlan {...mapProps} /> : (
          <Suspense fallback={<CampusFloorPlan {...mapProps} />}>
            <CampusModel {...mapProps} onUnavailable={()=>setModelUnavailable(true)} />
          </Suspense>
        )}
        {selected ? (
          <div className="absolute inset-x-3 bottom-3 mx-auto flex max-w-md flex-wrap items-center justify-between gap-2 rounded-lg border border-[#c5d4cf] bg-surface px-3 py-2.5 shadow-md">
            <div className="min-w-24">
              <p className="text-small font-semibold text-ink-strong">{selected.name}</p>
              <p className="text-caption text-ink-muted">{selected.detail}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <Button size="sm" disabled={places.to?.id===selected.id} onClick={()=>onSetPlace('from',selected)}>Set start</Button>
              <Button size="sm" variant="primary" disabled={places.from?.id===selected.id} onClick={()=>onSetPlace('to',selected)}>Set destination</Button>
              <Button size="sm" iconOnly icon="x" variant="ghost" aria-label="Close room details" onClick={onCloseSelection} />
            </div>
          </div>
        ) : null}
      </div>
      <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line px-4 py-2.5 sm:px-5">
        <p className="text-caption text-ink-muted">{level===0 ? 'Ground floor sketch. The direct passage from the cafeteria to C5 is closed.' : level===3 ? 'C1 hub is reserved.' : 'Routes use mapped stairs.'}</p>
        {!simple && !modelUnavailable ? <Button size="sm" variant="ghost" aria-pressed={usePlan} onClick={()=>setUsePlan(!usePlan)}>
          {usePlan ? 'Switch to 3D model' : 'Switch to 2D plan'}
        </Button> : null}
      </figcaption>
    </figure>
  )
}

export default function CampusDirectionsPage() {
  const [params] = useSearchParams()
  const query = params.get('destination')?.trim() ?? ''
  const matches = exactCampusPlaces(query, locations)
  const destination = matches.length === 1 ? matches[0] : null
  return <CampusDirections key={query} destination={destination} destinationQuery={destination ? '' : query} />
}

function CampusDirections({ destination, destinationQuery }) {
  const [places,setPlaces]=useState({from:null,to:destination})
  const [view,setView]=useState(destination?.spaceId ? 'building' : 'campus')
  const [level,setLevel]=useState(destination?.spaceId ? destination.level : 1)
  const [active,setActive]=useState(-1)
  const [replay,setReplay]=useState(0)
  const [editing,setEditing]=useState(destinationQuery ? 'to' : null)
  const [selected,setSelected]=useState(null)
  const pickerTrigger=useRef(null)
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const simple=useSimpleView()
  const route=useMemo(()=>directionsRoute(places.from,places.to),[places])

  function closePicker() {
    const trigger=pickerTrigger.current
    setEditing(null)
    requestAnimationFrame(()=>trigger?.focus({preventScroll:true}))
  }

  function updatePlaces(next) {
    setPlaces(next)
    const mapped=next.from && next.to ? next.from.spaceId && next.to.spaceId : (next.from ?? next.to)?.spaceId
    setView(mapped ? 'building' : 'campus')
    if (mapped) setLevel((next.from ?? next.to).level)
    setActive(-1)
    setSelected(null)
  }

  function setPlace(role,place) {
    if (places[role==='from' ? 'to' : 'from']?.id!==place.id) updatePlaces({...places,[role]:place})
  }

  function showStep(index) {
    setActive(index)
    setSelected(null)
    const step=route?.steps[index] ?? route?.steps.at(-1)
    if (!step) return
    setView(step.outdoor ? 'campus' : 'building')
    if (!step.outdoor) setLevel(step.level)
  }

  function selectVoiceRoute(updates) {
    if (!Object.keys(updates).length) return ''
    const next = { ...places, ...updates }
    if (next.from && next.from.id === next.to?.id) return `${next.from.name} is already your starting point.`
    updatePlaces(next)
    if (next.from && next.to) return `Route from ${next.from.name} to ${next.to.name}.`
    if (next.to) return `Destination set to ${next.to.name}. Say or choose your starting point.`
    if (next.from) return `Starting point set to ${next.from.name}. Say or choose your destination.`
    return ''
  }

  function planVoiceRequest(text, signal) {
    const readSchedule = isStudent(user.role) ? () => queryClient.fetchQuery({ ...myScheduleQuery, retry: false }) : null
    return planCampusRequest(text, { locations, readSchedule, interpret: interpretCampusDirections,
      awaitingOrigin: Boolean(places.to && !places.from), signal })
  }

  return (
    <>
      <PageHeader title="Campus Directions" breadcrumbs={[{label:'Campus',to:simple ? undefined : SIGNPOST_PATH},{label:'Campus Directions'}]} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(15rem,19rem)_minmax(0,1fr)] xl:gap-5">
        <section aria-labelledby="campus-locations" className="flex min-w-0 flex-col gap-3 rounded-xl border border-line bg-surface p-4 shadow-sm sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 id="campus-locations" className="text-section font-semibold text-ink-strong">Plan a route</h2>
            <Button size="sm" variant="ghost" icon="swap" aria-label="Swap starting point and destination" disabled={!places.from || !places.to}
              onClick={()=>updatePlaces({from:places.to,to:places.from})}>Swap</Button>
          </div>
          {Object.keys(endpoints).map(endpoint=>(
            <EndpointField key={endpoint} endpoint={endpoint} place={places[endpoint]}
              onChoose={(event)=>{
                pickerTrigger.current=event.currentTarget
                setEditing(endpoint)
              }}
              onClear={()=>updatePlaces({...places,[endpoint]:null})} />
          ))}
          <RouteControls route={route} active={active} onStep={showStep} onReplay={()=>{
            showStep(active)
            setReplay(value=>value+1)
          }} />
          <details className="border-t border-line pt-3">
            <summary className="cursor-pointer text-small font-medium text-ink-muted">Voice or typed request</summary>
            <VoiceDestination onRoute={selectVoiceRoute} planRequest={planVoiceRequest} />
          </details>
        </section>
        <div className="min-w-0">
          <div role="group" aria-label="Map view" className="mb-2 flex flex-wrap gap-1">
            <Button size="sm" aria-pressed={view==='campus'} variant={view==='campus' ? 'primary' : 'secondary'}
              onClick={()=>setView('campus')}>Campus exterior</Button>
            <Button size="sm" aria-pressed={view==='building'} variant={view==='building' ? 'primary' : 'secondary'}
              onClick={()=>setView('building')}>Building C interior</Button>
          </div>
          {view==='campus' ? <CampusOverview places={places} route={route} activeStep={active} replay={replay} simple={simple} /> : (
            <BuildingOverview places={places} level={level} route={route} activeStep={active} replay={replay} simple={simple} selected={selected}
              onFloor={floor=>{ setLevel(floor);setSelected(null) }}
              onPick={id=>setSelected(roomsById.get(id) ?? locations.find(room=>room.level===level && room.spaceId===id) ?? null)}
              onSetPlace={setPlace} onCloseSelection={()=>setSelected(null)} />
          )}
        </div>
      </div>
      {editing ? <PlacePicker endpoint={editing} otherPlace={editing==='from' ? places.to : places.from} initialQuery={editing==='to' && !places.to ? destinationQuery : ''} onClose={closePicker} onSelect={room=>{
        setPlace(editing,room)
        closePicker()
      }} /> : null}
    </>
  )
}
