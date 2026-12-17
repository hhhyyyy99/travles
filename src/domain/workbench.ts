/** Display projections for the canvas, list, map and print sheet. */
export type {
  ItemType,
  LegQuality,
  PoiRef,
  ItemImage,
  ActivityItem as WorkbenchItem,
  Day as WorkbenchDay,
  Leg as WorkbenchLeg,
} from '@hailar/domain'
import type { ItemType, LegQuality, PoiRef, ActivityItem, Day, Leg } from '@hailar/domain'

// Existing callers may migrate independently to the more specific modules.
export {
  CANVAS_NETWORK_ERROR,
  createWorkbenchDay,
  updateWorkbenchDay,
  deleteWorkbenchDay,
  fetchTripCanvas,
  refreshWorkbenchLegs,
  createWorkbenchItem,
  moveWorkbenchItem,
  copyWorkbenchItem,
  updateWorkbenchItem,
  deleteWorkbenchItem,
  type TripCanvasData,
  type WorkbenchRouteRefreshSummary,
  type WorkbenchDayInput,
  type WorkbenchDayPatch,
  type WorkbenchItemCreateInput,
  type WorkbenchItemCreateRequest,
  type WorkbenchItemPatch,
  type WorkbenchItemTarget,
  type ItemMutationData,
} from './workbenchApi'
export {
  applyItemMove,
  applyItemInsert,
  applyItemRemove,
  applyItemPatch,
  applyItemReplace,
  tempItemId,
} from './activityLayout'

/** Pure: weekday label ("周五") for a YYYY-MM-DD date; '' when unusable. */
export function weekdayLabel(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return ''
  const utc = Date.parse(`${date}T00:00:00Z`)
  if (!Number.isFinite(utc)) return ''
  const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  return WEEKDAY_LABELS[new Date(utc).getUTCDay()] ?? ''
}

/** Pure: "10.02" short label for day headers; falls back to the raw string. */
export function dayDateLabel(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return ''
  return `${date.slice(5, 7)}.${date.slice(8, 10)}`
}

/** Pure: leg lookup by adjacent item pair — "itemA|itemB" → leg | null. */
export function legsByPair(legs: (Leg | null)[]): Map<string, Leg> {
  const map = new Map<string, Leg>()
  for (const leg of legs) {
    if (!leg || !leg.fromItemId || !leg.toItemId) continue
    const key = `${leg.fromItemId}|${leg.toItemId}`
    if (!map.has(key)) map.set(key, leg)
  }
  return map
}

/** Pure: "30.3 千米 · 31 分钟" for a leg chip; segments without data render '—'. */
export function formatLegLabel(leg: Leg | null): string {
  if (!leg || (leg.distanceKm <= 0 && leg.durationMin <= 0)) return ''
  const parts: string[] = []
  if (leg.distanceKm > 0) parts.push(`${trimNumber(leg.distanceKm)} 千米`)
  if (leg.durationMin > 0) parts.push(`${Math.round(leg.durationMin)} 分钟`)
  return parts.join(' · ')
}

/** Normalize legacy payloads where quality was inferred from geometry. */
export function legQuality(leg: Leg | null): LegQuality {
  if (!leg) return 'pending'
  if (
    leg.quality === 'reference' ||
    leg.quality === 'estimate' ||
    leg.quality === 'measured' ||
    leg.quality === 'pending'
  ) {
    return leg.quality
  }
  if (leg.distanceKm <= 0 && leg.durationMin <= 0) return 'pending'
  return leg.polyline === null ? 'estimate' : 'measured'
}

/** Human label shared by canvas/list cards, with approximate provenance. */
export function formatLegDisplayLabel(leg: Leg | null): string {
  const label = formatLegLabel(leg)
  if (!label) return ''
  return legQuality(leg) === 'reference' || legQuality(leg) === 'estimate' ? `约 ${label}` : label
}

/** A drive longer than six hours needs a visible split/overnight warning. */
export const LONG_DRIVE_LIMIT_MINUTES = 6 * 60

export function isLongDriveLeg(leg: Leg | null): boolean {
  return leg !== null && leg.mode === 'drive' && leg.durationMin > LONG_DRIVE_LIMIT_MINUTES
}

export function longDriveWarningText(leg: Leg | null): string {
  if (!isLongDriveLeg(leg)) return ''
  return `驾驶超过 6 小时，建议拆分行程并增加中途休息或过夜点`
}

export type CrossDayDriveWarning = {
  id: string
  fromDayId: string
  toDayId: string
  fromItemId: string
  toItemId: string
  fromTitle: string
  toTitle: string
  distanceKm: number
  durationMin: number
  estimated: true
}

export type CrossDayTransfer = {
  id: string
  fromDayId: string
  toDayId: string
  fromItemId: string
  toItemId: string
  fromTitle: string
  toTitle: string
  distanceKm: number
  durationMin: number
  estimated: boolean
  longDrive: boolean
  leg: Leg
}

/** Resolve the incoming bridge between two consecutive day columns. */
export function crossDayTransfer(
  previousDay: Day,
  day: Day,
  legs: Leg[] = [],
): CrossDayTransfer | null {
  if (!previousDay || !day || day.index !== previousDay.index + 1) return null
  const from = orderedItems(previousDay).at(-1)
  const to = orderedItems(day)[0]
  if (!from || !to) return null
  const stored = legsByPair(legs).get(`${from.id}|${to.id}`)
  const estimate = !stored ? estimateCrossDayLeg(from, to) : null
  const leg = stored ?? {
    id: `leg-${from.id}-${to.id}`,
    fromItemId: from.id,
    toItemId: to.id,
    mode: 'drive',
    distanceKm: estimate?.distanceKm ?? 0,
    durationMin: estimate?.durationMin ?? 0,
    polyline: null,
    quality: estimate ? ('estimate' as const) : ('pending' as const),
  }
  return {
    id: `cross-day-${from.id}-${to.id}`,
    fromDayId: previousDay.id,
    toDayId: day.id,
    fromItemId: from.id,
    toItemId: to.id,
    fromTitle: from.title,
    toTitle: to.title,
    distanceKm: leg.distanceKm,
    durationMin: leg.durationMin,
    estimated: legQuality(leg) !== 'measured',
    longDrive: leg.mode === 'drive' && leg.durationMin > LONG_DRIVE_LIMIT_MINUTES,
    leg,
  }
}

function estimateCrossDayLeg(
  from: ActivityItem,
  to: ActivityItem,
): { distanceKm: number; durationMin: number } | null {
  if (!hasUsablePoi(from) || !hasUsablePoi(to)) return null
  const distanceKm =
    Math.round(haversineKm([from.poi.lng, from.poi.lat], [to.poi.lng, to.poi.lat]) * 1.2 * 10) / 10
  return distanceKm > 0 ? { distanceKm, durationMin: Math.max(1, Math.round(distanceKm)) } : null
}

/**
 * Find long transfers hidden between day columns. The server intentionally
 * stores legs only within a day, so this projection uses the last POI of one
 * day and the first POI of the next day and labels the result as an estimate.
 */
export function crossDayDriveWarnings(days: Day[]): CrossDayDriveWarning[] {
  return crossDayTransfers(days)
    .filter((transfer) => transfer.longDrive)
    .map((transfer) => ({
      id: transfer.id,
      fromDayId: transfer.fromDayId,
      toDayId: transfer.toDayId,
      fromItemId: transfer.fromItemId,
      toItemId: transfer.toItemId,
      fromTitle: transfer.fromTitle,
      toTitle: transfer.toTitle,
      distanceKm: transfer.distanceKm,
      durationMin: transfer.durationMin,
      estimated: true as const,
    }))
}

/** All visible incoming bridges, including short cross-day transfers. */
export function crossDayTransfers(days: Day[], legs: Leg[] = []): CrossDayTransfer[] {
  const orderedDays = (Array.isArray(days) ? days : [])
    .filter(
      (day) =>
        day &&
        typeof day.id === 'string' &&
        day.id !== '' &&
        Number.isInteger(day.index) &&
        day.index >= 0,
    )
    .slice()
    .sort((a, b) => a.index - b.index || a.id.localeCompare(b.id))
  const transfers: CrossDayTransfer[] = []
  for (let index = 0; index + 1 < orderedDays.length; index += 1) {
    const currentDay = orderedDays[index]
    const nextDay = orderedDays[index + 1]
    if (!currentDay || !nextDay || nextDay.index !== currentDay.index + 1) continue
    const transfer = crossDayTransfer(currentDay, nextDay, legs)
    if (transfer) transfers.push(transfer)
  }
  return transfers
}

type UsablePoiItem = ActivityItem & { poi: NonNullable<ActivityItem['poi']> }

function hasUsablePoi(item: ActivityItem): item is UsablePoiItem {
  const poi = item.poi
  return (
    poi !== null &&
    Number.isFinite(poi.lat) &&
    Number.isFinite(poi.lng) &&
    !(poi.lat === 0 && poi.lng === 0)
  )
}

function orderedItems(day: Day): ActivityItem[] {
  return [...day.items].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
}

function haversineKm(a: [number, number], b: [number, number]): number {
  const toRad = (degrees: number) => (degrees * Math.PI) / 180
  const dLat = toRad(b[1] - a[1])
  const dLng = toRad(b[0] - a[0])
  const lat1 = toRad(a[1])
  const lat2 = toRad(b[1])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Per-day accent color with a stable fallback palette (PRD: 多日分色). */
const DAY_COLORS = ['#c26d4f', '#3f7d5c', '#4f6dc2', '#8a5fbf', '#b75342', '#2f7d8a', '#a8791f']

/** Pure: a valid hex color for the day, else the palette pick by day index. */
export function dayAccentColor(color: string, index: number): string {
  if (/^#[0-9a-fA-F]{6}$/.test(color)) return color
  const palette = DAY_COLORS[((index % DAY_COLORS.length) + DAY_COLORS.length) % DAY_COLORS.length]
  return palette ?? '#8a938d'
}

/** Pure: card visual family per ticket 04's four card types. */
export function cardVisual(type: ItemType): 'traffic' | 'stay' | 'attraction' | 'other' {
  switch (type) {
    case 'traffic':
      return 'traffic'
    case 'stay':
      return 'stay'
    case 'attraction':
    case 'food':
      return 'attraction'
    case 'other':
    default:
      return 'other'
  }
}

export const CARD_TYPE_LABEL: Record<ItemType, string> = {
  traffic: '交通',
  stay: '住宿',
  attraction: '游玩',
  food: '餐饮',
  other: '其他',
}

function trimNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 10) / 10)
}

/**
 * Pure: AmapPlaceResult (src/services/amap.ts, already WGS-84) → PoiRef for
 * the add-card POI mode. Keeps the structural shape loose so tests can feed
 * fixtures without importing the SDK surface.
 */
export function poiFromPlace(place: {
  id?: string
  name?: string
  lat?: number
  lng?: number
  address?: string
  city?: string
}): PoiRef | null {
  const name = typeof place?.name === 'string' ? place.name.trim() : ''
  if (!name) return null
  const lat = typeof place.lat === 'number' ? place.lat : Number(place.lat)
  const lng = typeof place.lng === 'number' ? place.lng : Number(place.lng)
  return {
    amapId: typeof place.id === 'string' ? place.id : '',
    name,
    lat: Number.isFinite(lat) ? lat : 0,
    lng: Number.isFinite(lng) ? lng : 0,
    ...(typeof place.address === 'string' && place.address.trim()
      ? { address: place.address.trim() }
      : {}),
    category: typeof place.city === 'string' ? place.city : '',
    rating: 0,
    introSummary: typeof place.address === 'string' ? place.address : '',
  }
}
