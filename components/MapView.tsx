'use client'

import { useEffect, useRef, useState } from 'react'
import type { PidWithGroup } from '@/lib/queries/readings'

type MapPoint = { lat: number; lon: number; offsetSeconds: number }

type Props = {
  sessionId: number
  pids: PidWithGroup[]
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.max(0, Math.min(1, t))
}

function valueToColor(value: number, min: number, max: number): string {
  if (min === max) return '#3b82f6'
  const t = (value - min) / (max - min)
  const r = Math.round(lerp(59, 239, t))
  const g = Math.round(lerp(130, 68, t))
  const b = Math.round(lerp(246, 68, t))
  return `rgb(${r},${g},${b})`
}

const BASEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/dark'

// Hardcoded because Leaflet renders attribution as raw HTML, so it shouldn't come from the tile server.
const BASEMAP_ATTRIBUTION = [
  '<a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a>',
  '<a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">© OpenMapTiles</a>',
  'Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
].join(' ')

const SAMPLE_OPTIONS = [
  { label: 'Full resolution', value: 1 },
  { label: 'Every 2nd point', value: 2 },
  { label: 'Every 5th point', value: 5 },
  { label: 'Every 10th point', value: 10 },
  { label: 'Every 25th point', value: 25 },
]

export default function MapView({ sessionId, pids }: Props) {
  const mapRef = useRef<HTMLDivElement>(null)
  const mapInstanceRef = useRef<import('leaflet').Map | null>(null)
  const [route, setRoute] = useState<MapPoint[]>([])
  const [selectedPidId, setSelectedPidId] = useState<number | null>(null)
  const [pidValues, setPidValues] = useState<Map<number, number>>(new Map())
  const [sampleRate, setSampleRate] = useState(5)

  useEffect(() => {
    fetch(`/api/gps-route?sessionId=${sessionId}`)
      .then(r => r.json())
      .then(d => setRoute(d.route ?? []))
  }, [sessionId])

  useEffect(() => {
    if (!selectedPidId) return
    const pid = pids.find(p => p.pidId === selectedPidId)
    if (!pid) return
    fetch(`/api/readings?sessionId=${sessionId}&pid=${encodeURIComponent(pid.pidName)}`)
      .then(r => r.json())
      .then(d => {
        const m = new Map<number, number>()
        for (const row of d.readings ?? []) {
          m.set(Math.round(row.offsetSeconds), row.value)
        }
        setPidValues(m)
      })
  }, [selectedPidId, sessionId, pids])

  useEffect(() => {
    if (!mapRef.current || route.length === 0) return

    const sampled = route.filter((_, i) => i % sampleRate === 0)

    let cancelled = false

    Promise.all([
      import('leaflet'),
      import('maplibre-gl'),
      import('@maplibre/maplibre-gl-leaflet'),
    ]).then(([leafletModule, { setWorkerUrl }, { maplibreGL }]) => {
      if (cancelled) return

      // MapLibre can't locate its worker file by itself once bundled.
      setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).toString())

      const L = leafletModule.default

      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove()
        mapInstanceRef.current = null
      }

      const map = L.map(mapRef.current!, { maxZoom: 18 })
      mapInstanceRef.current = map

      if (sampled.length >= 2) {
        const values = sampled.map(p => pidValues.get(Math.round(p.offsetSeconds)) ?? 0)
        const min = Math.min(...values)
        const max = Math.max(...values)

        for (let i = 0; i < sampled.length - 1; i++) {
          const color = selectedPidId ? valueToColor(values[i], min, max) : '#3b82f6'
          L.polyline(
            [[sampled[i].lat, sampled[i].lon], [sampled[i + 1].lat, sampled[i + 1].lon]],
            { color, weight: 3, opacity: 0.85 }
          ).addTo(map)
        }
      }

      const bounds = L.latLngBounds(sampled.map(p => [p.lat, p.lon] as [number, number]))
      map.fitBounds(bounds, { padding: [40, 40] })

      // Added after fitBounds because the GL layer needs the map's center and zoom.
      const basemap = maplibreGL({
        style: BASEMAP_STYLE_URL,
        attributionControl: { customAttribution: BASEMAP_ATTRIBUTION },
      }).addTo(map)
      const glMap = basemap.getMaplibreMap()
      glMap.once('style.load', () => {
        // Symbol layers are the labels, which clutter the route overlay.
        for (const layer of glMap.getStyle().layers) {
          if (layer.type === 'symbol') glMap.removeLayer(layer.id)
        }
      })
    })

    return () => {
      cancelled = true
      mapInstanceRef.current?.remove()
      mapInstanceRef.current = null
    }
  }, [route, pidValues, selectedPidId, sampleRate])

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <label className="text-sm text-muted-foreground">Color route by:</label>
          <select
            className="text-sm bg-background border border-border rounded px-2 py-1"
            value={selectedPidId ?? ''}
            onChange={e => {
              const pidId = e.target.value ? parseInt(e.target.value, 10) : null
              setSelectedPidId(pidId)
              if (!pidId) setPidValues(new Map())
            }}
          >
            <option value="">None (solid blue)</option>
            {pids.map(p => (
              <option key={p.pidId} value={p.pidId}>{p.pidName}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-sm text-muted-foreground">Detail:</label>
          <select
            className="text-sm bg-background border border-border rounded px-2 py-1"
            value={sampleRate}
            onChange={e => setSampleRate(parseInt(e.target.value, 10))}
          >
            {SAMPLE_OPTIONS.map(o => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>
      </div>
      <div ref={mapRef} className="min-h-[60vh] h-[calc(100vh-280px)] rounded-lg overflow-hidden" />
    </div>
  )
}
