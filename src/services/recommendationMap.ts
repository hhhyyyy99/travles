/** Leaflet boundary for ticket 15 recommendation markers. */
import L from 'leaflet'
import { escapeHtml } from '../domain/amapUtils'
import type { RouteMapHandle } from './map'
import type { RecommendationPoi } from '../domain/recommendations'

export type RecommendationMarker = RecommendationPoi & {
  saved?: boolean
  kind?: 'recommendation' | 'stash'
  stashId?: string
}

export function renderRecommendationPois(
  handle: RouteMapHandle,
  pois: Array<RecommendationMarker | null>,
  onPoiClick: (id: string, stashId?: string) => void,
): void {
  handle.workbenchRecommendationLayer.clearLayers()
  for (const poi of pois) {
    if (poi === null) continue
    const isStash = poi.kind === 'stash'
    const stashAttr = isStash
      ? `data-stash-marker="${escapeHtml(poi.stashId ?? poi.id)}"`
      : `data-recommendation-marker="${escapeHtml(poi.id)}"`
    const label = isStash ? '待计划' : poi.saved ? '★' : '推荐'
    const marker = L.marker([poi.lat, poi.lng], {
      icon: L.divIcon({
        className: `wb-recommendation-marker${isStash ? ' wb-stash-marker' : ''}${poi.saved ? ' wb-recommendation-marker-saved' : ''}`,
        html: `<button type="button" class="wb-recommendation-marker-dot${isStash ? ' wb-stash-marker-dot' : ''}" ${stashAttr} data-marker-kind="${isStash ? 'stash' : 'recommendation'}" title="${escapeHtml(poi.name)}">${label}</button>`,
        iconSize: isStash ? [44, 24] : [34, 24],
        iconAnchor: isStash ? [22, 12] : [17, 12],
      }),
      keyboard: false,
      zIndexOffset: isStash ? 520 : 500,
    })
    marker.on('click', () => onPoiClick(poi.id, poi.stashId))
    marker.addTo(handle.workbenchRecommendationLayer)
  }
}
