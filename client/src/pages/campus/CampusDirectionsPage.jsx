import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import campusOverview from '../../assets/guc-campus-overview.jpg'
import PageHeader from '../../components/PageHeader.jsx'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Input from '../../components/ui/Input.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Select from '../../components/ui/Select.jsx'
import { useSimpleView } from '../../context/simpleView.js'
import { SIGNPOST_PATH } from '../../routes/routeConfig.js'
import { cn } from '../../utils/cn.js'
import { CAMPUS_MAP_URL, campusBuildingOptions, campusMarkers, findCampusPlaces, floorLabel } from './campusPlaces.js'

import { buildingName, campusComplex, campusComplexes, floorsFor, placesOnFloor, wingsInComplex } from './campusFloors.js'

import CampusFloorPlan from './CampusFloorPlan.jsx'
import { campusRoute } from './campusRoutes.js'
import VoiceDestination from './VoiceDestination.jsx'
import { speakDirections, stopSpeaking } from './voiceNavigation.js'

const CampusModel = lazy(() => import('./CampusModel.jsx'))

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
      {place && !place.marker ? <p className="text-caption text-ink-muted">Map position unavailable.</p> : null}
    </div>
  )
}

function PlacePicker({ endpoint, otherPlace, onClose, onSelect }) {
  const [query, setQuery] = useState('')
  const [area, setArea] = useState('')
  const searchInput = useRef(null)
  const places = findCampusPlaces(query, area)
  const otherLabel = endpoint === 'from' ? 'To' : 'From'

  useEffect(() => {
    const frame = requestAnimationFrame(() => searchInput.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])

  return (
    <Modal open title={endpoints[endpoint].prompt} onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_11rem]">
        <Field label="Search places">
          {(props) => (
            <Input
              {...props}
              ref={searchInput}
              type="search"
              icon="search"
              placeholder="Room code or office name"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && places.length === 1 && places[0].id !== otherPlace?.id) {
                  event.preventDefault()
                  onSelect(places[0])
                }
              }}
            />
          )}
        </Field>
        <Field label="Building">
          {(props) => <Select {...props} placeholder="All buildings" options={campusBuildingOptions} value={area} onChange={(event) => setArea(event.target.value)} />}
        </Field>
      </div>
      {places.length ? (
        <ul className="max-h-[min(22rem,42vh)] divide-y divide-line overflow-y-auto rounded-md border border-line p-1" aria-label="Matching places">
          {places.map((place) => {
            const isOther = place.id === otherPlace?.id
            return (
              <li key={place.id}>
                <button
                  type="button"
                  disabled={isOther}
                  onClick={() => onSelect(place)}
                  className="flex min-h-12 w-full items-center justify-between gap-3 rounded-sm px-2.5 py-2 text-left focus-visible:-outline-offset-2 enabled:hover:bg-surface-sunken disabled:opacity-60"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="text-body font-medium text-ink-strong">{place.name}</span>
                    <span className="text-caption text-ink-muted">{place.detail}</span>
                  </span>
                  {isOther ? <span className="shrink-0 text-caption text-ink-muted">Selected as {otherLabel}</span> : <Icon name="chevron-right" size={14} className="text-ink-muted" />}
                </button>
              </li>
            )
          })}
        </ul>
      ) : <p role="status" className="rounded-md border border-line bg-surface-sunken px-3 py-4 text-body text-ink-muted">No matching places.</p>}
    </Modal>
  )
}

function MapMarker({ marker, label, isDestination }) {
  const [left, top] = campusMarkers[marker]
  const color = isDestination ? endpoints.to.color : endpoints.from.color

  return (
    <div aria-hidden="true" className="pointer-events-none absolute size-3.5 -translate-1/2" style={{ left: `${left}%`, top: `${top}%` }}>
      <span className={cn('block size-full rounded-full border-2 border-white shadow-sm', color)} />
      <span className={cn(
        'absolute left-1/2 -translate-x-1/2 whitespace-nowrap rounded-sm px-1.5 py-0.5 text-caption font-semibold text-white shadow-sm',
        isDestination ? 'top-full mt-0.5' : 'bottom-full mb-0.5',
        color,
      )}>{label}</span>
    </div>
  )
}

function CampusOverview({ places, view, route, activeStep, simple, onView }) {
  const { from, to } = places
  const [modelUnavailable, setModelUnavailable] = useState(false)
  const cutaway = view?.level != null
  const wings = view ? wingsInComplex(view.building) : []
  const levels = [...new Set(wings.flatMap(floorsFor))].sort((a, b) => a - b)
  const rooms = cutaway ? wings.flatMap((wing) => placesOnFloor(wing, view.level)) : []
  const showModel = !simple && !modelUnavailable
  const openBuilding = (building) => onView(building ? { building, level: null } : null)
  const [imageFailed, setImageFailed] = useState(false)
  const sharedMarker = from?.marker && from.marker === to?.marker

  return (
    <figure className="min-w-0 overflow-hidden rounded-lg border border-line bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line px-4 py-3 sm:px-5">
        <h2 className="text-section font-semibold text-ink-strong">New Cairo campus</h2>
        <a href={CAMPUS_MAP_URL} className="inline-flex items-center gap-1 text-small text-ink-muted no-underline hover:underline">
          Official GUC map <Icon name="arrow-right" size={13} />
        </a>
      </div>
      <div className="flex flex-wrap items-end gap-3 border-b border-line px-4 py-3 sm:px-5">
        <Field label="Building" className="w-44">
          {(props) => (
            <Select {...props} placeholder="Entire campus" value={view?.building ?? ''} onChange={(event) => openBuilding(event.target.value)}
              options={campusComplexes.map((building) => ({ value: building, label: buildingName(building) }))} />
          )}
        </Field>
        {view ? (
          <Field label="Floor" className="w-36">
            {(props) => (
              <Select {...props} placeholder="Exterior" value={view.level == null ? '' : String(view.level)} onChange={(event) => onView({ ...view, level: event.target.value === '' ? null : Number(event.target.value) })}
                options={levels.map((level) => ({ value: String(level), label: floorLabel(level) }))} />
            )}
          </Field>
        ) : null}
        {Object.entries(places).map(([endpoint, room]) => room ? (
          <Button key={endpoint} size="sm" variant="ghost" onClick={() => onView({ building: campusComplex(room.building), level: null })}>
            {endpoints[endpoint].label} · {room.name}
          </Button>
        ) : null)}
      </div>
      {showModel ? (
        <Suspense fallback={<p role="status" className="grid min-h-72 place-items-center text-ink-muted">Loading campus model…</p>}>
          <CampusModel key={view ? `${view.building}:${view.level}` : 'campus'} view={view} endpoints={places} route={route} activeStep={activeStep < 0 ? null : activeStep}
            onBuilding={openBuilding} onUnavailable={() => setModelUnavailable(true)} />
        </Suspense>
      ) : cutaway ? (
        <CampusFloorPlan view={view} route={route} activeStep={activeStep} />
      ) : imageFailed ? (
        <p role="status" className="grid min-h-48 place-items-center bg-surface-sunken p-6 text-center text-body text-ink-muted">Campus overview unavailable.</p>
      ) : (
        <div className="relative">
          <img
            src={campusOverview}
            alt="Illustrated overview of the buildings and outdoor areas at GUC’s New Cairo campus"
            width={609}
            height={401}
            onError={() => setImageFailed(true)}
            className="block h-auto w-full"
          />
          {from?.marker ? <MapMarker marker={from.marker} label={sharedMarker ? 'From · To' : 'From'} /> : null}
          {to?.marker && !sharedMarker ? <MapMarker marker={to.marker} label="To" isDestination /> : null}
        </div>
      )}
      {cutaway ? (
        <div className="border-t border-line px-4 py-3 sm:px-5">
          <h3 className="text-small font-semibold text-ink-strong">{buildingName(view.building)} · {floorLabel(view.level)}</h3>
          {rooms.length ? (
            <ul className="mt-2 flex flex-wrap gap-2" aria-label="Places on this floor">
              {rooms.map((room) => {
                const selected = Object.entries(places).filter(([, value]) => value?.id === room.id).map(([key]) => endpoints[key].label)
                return (
                  <li key={room.id} className={cn('rounded-md border px-2 py-1 text-caption', selected.length ? 'border-ember-300 bg-ember-50 text-ember-ink' : 'border-line text-ink')}>
                    {room.name}{selected.length ? ` · ${selected.join(' / ')}` : ''}
                  </li>
                )
              })}
            </ul>
          ) : <p className="mt-1 text-small text-ink-muted">No catalog rooms on this floor.</p>}
        </div>
      ) : null}
      <figcaption className="border-t border-line px-4 py-3 text-small text-ink-muted sm:px-5">
        {cutaway ? 'Schematic floor plan. Orange lines mark the indoor route through doors and corridors.' :
          route?.path.length && showModel ? 'Orange line shows the suggested outdoor path. Room pins are approximate.' :
            'Room pins and entrances are approximate.'} {showModel ? <a href="https://www.openstreetmap.org/copyright" className="underline">© OpenStreetMap contributors</a> : null}
      </figcaption>
    </figure>
  )
}

function RouteSteps({ route, active, onStep }) {
  if (!route) return null
  const { steps, note } = route
  const started = active >= 0
  const finished = active >= steps.length
  return (
    <div className="border-t border-line pt-4">
      <h3 className="text-section font-semibold text-ink-strong">Walking directions</h3>
      <p className="mt-1 text-small text-ink-muted">{note}</p>
      {steps.length ? (
        <>
          <ol className="mt-3 space-y-2 pl-5 text-small marker:font-medium list-decimal">
            {steps.map((step, index) => (
              <li key={index} aria-current={index === active ? 'step' : undefined}
                className={cn('rounded-md px-2 py-1', index === active ? 'bg-ember-50 font-medium text-ember-ink' : 'text-ink')}>
                {step.text}
              </li>
            ))}
          </ol>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {started && !finished && active > 0 ? <Button size="sm" onClick={() => onStep(active - 1)}>Back</Button> : null}
            <Button size="sm" variant="primary" onClick={() => onStep(finished ? 0 : active + 1)}>
              {finished ? 'Restart directions' : !started ? 'Start directions' : active === steps.length - 1 ? 'Finish' : 'Next step'}
            </Button>
            {finished ? <span role="status" className="text-small">Directions complete</span> : null}
          </div>
        </>
      ) : null}
    </div>
  )
}

export default function CampusDirectionsPage() {
  const [places, setPlaces] = useState({ from: null, to: null })
  const [view, setView] = useState(null)
  const [activeStep, setActiveStep] = useState(-1)
  const [editing, setEditing] = useState(null)
  const [readSteps, setReadSteps] = useState(false)
  const pickerTrigger = useRef(null)
  const simple = useSimpleView()
  const route = useMemo(() => campusRoute(places.from, places.to), [places])
  const otherPlace = editing === 'from' ? places.to : places.from

  function closePicker() {
    const trigger = pickerTrigger.current
    setEditing(null)
    requestAnimationFrame(() => trigger?.focus({ preventScroll: true }))
  }

  function selectPlace(place) {
    if (place.id === otherPlace?.id) return
    stopSpeaking()
    if (editing === 'to') setReadSteps(false)
    setPlaces((previous) => ({ ...previous, [editing]: place }))
    setView(null)
    setActiveStep(-1)
    closePicker()
  }

  function showStep(index) {
    setActiveStep(index)
    if (route?.steps[index]) setView(route.steps[index].view)
    if (readSteps) speakDirections(route?.steps[index]?.text ?? 'Directions complete.')
  }

  function selectVoiceDestination(place, spoken) {
    if (place.id === places.from?.id) return `${place.name} is already your starting point. Choose another destination.`
    setPlaces((previous) => ({ ...previous, to: place }))
    setView(null)
    setActiveStep(-1)
    setReadSteps(spoken)
    if (!places.from) return `Destination set to ${place.name}. Choose a starting point to get directions.`
    const nextRoute = campusRoute(places.from, place)
    return nextRoute?.steps.length ? `Showing directions to ${place.name}.` : `I could not find a route to ${place.name}.`
  }

  return (
    <>
      <PageHeader title="Campus Directions" breadcrumbs={[{ label: 'Campus', to: simple ? undefined : SIGNPOST_PATH }, { label: 'Campus Directions' }]} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(15rem,1fr)_minmax(0,2.2fr)]">
        <section aria-labelledby="campus-locations" className="flex min-w-0 flex-col gap-4 rounded-lg border border-line bg-surface p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <h2 id="campus-locations" className="text-section font-semibold text-ink-strong">Locations</h2>
            <Button
              variant="ghost"
              size="sm"
              icon="swap"
              aria-label="Swap starting point and destination"
              disabled={!places.from || !places.to}
              onClick={() => {
                stopSpeaking()
                setReadSteps(false)
                setPlaces(({ from, to }) => ({ from: to, to: from }))
                setActiveStep(-1)
                setView(null)
              }}
            >Swap</Button>
          </div>
          {Object.keys(endpoints).map((endpoint) => (
            <EndpointField
              key={endpoint}
              endpoint={endpoint}
              place={places[endpoint]}
              onChoose={(event) => {
                pickerTrigger.current = event.currentTarget
                setEditing(endpoint)
              }}
              onClear={() => {
                stopSpeaking()
                if (endpoint === 'to') setReadSteps(false)
                setPlaces((previous) => ({ ...previous, [endpoint]: null }))
                setActiveStep(-1)
              }}
            />
          ))}
          <VoiceDestination onDestination={selectVoiceDestination} />
          <RouteSteps key={`${places.from?.id ?? ''}:${places.to?.id ?? ''}`} route={route} active={activeStep} onStep={showStep} />
          <p role="status" className="sr-only">
            {places.from ? `From ${places.from.name}.` : 'Starting point unset.'}{' '}
            {places.to ? `To ${places.to.name}.` : 'Destination unset.'}
          </p>
        </section>
        <CampusOverview places={places} view={view} route={route} activeStep={activeStep} simple={simple} onView={setView} />
      </div>
      {editing ? <PlacePicker endpoint={editing} otherPlace={otherPlace} onClose={closePicker} onSelect={selectPlace} /> : null}
    </>
  )
}
