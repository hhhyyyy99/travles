import {
  LegSchema,
  normalizeItemType,
  readActivityItemMetadata,
  type ActivityItem,
  type Day,
  type ItemImage,
  type ItemType,
  type ItemTypeInput,
  type Leg,
  type LegQuality,
  type PoiRef,
} from '@hailar/domain'
import {
  defaultFetch,
  normalizeTrip,
  type ApiResult,
  type FetchLike,
  type TripSummary,
} from './tripList'

export type TripCanvasData = {
  trip: TripSummary
  days: Day[]
  legs: Leg[]
}

export type WorkbenchRouteRefreshSummary = {
  attempted: number
  updated: number
  pending: number
  truncated: boolean
}

export const CANVAS_NETWORK_ERROR = '无法连接服务器，请确认后端服务已启动。'

// ---------------------------------------------------------------------------
// Day-management writes (ticket 10) — same result convention as the reads:
// {ok:true,data} | {ok:false,error}, injectable FetchLike, never throws.
// ---------------------------------------------------------------------------

/** Optional day fields; omitted metadata stays absent. */
export type WorkbenchDayInput = Partial<Pick<Day, 'date' | 'theme' | 'color' | 'title' | 'note'>>

/** Omitted fields preserve existing values; empty metadata strings clear them. */
export type WorkbenchDayPatch = Partial<Pick<Day, 'theme' | 'color' | 'title' | 'note'>>

/** Shared response handling for JSON reads and writes. */
async function requestWorkbenchJson(
  url: string,
  init: RequestInit | undefined,
  fetchLike: FetchLike,
): Promise<ApiResult<unknown>> {
  let response: Response
  try {
    response = await fetchLike(url, init)
  } catch {
    return { ok: false, error: CANVAS_NETWORK_ERROR }
  }
  if (!response.ok) {
    const message = ((await response.json().catch(() => null)) as { error?: unknown } | null)?.error
    return {
      ok: false,
      error:
        typeof message === 'string' && message ? message : `请求失败（HTTP ${response.status}）`,
    }
  }
  const payload = (await response.json().catch(() => null)) as unknown
  if (payload === null || typeof payload !== 'object')
    return { ok: false, error: '服务器返回的数据无法解析。' }
  return { ok: true, data: payload }
}

/**
 * POST /api/trips/:id/days — append a day (server computes the next date, or
 * '' when the trip has no dated days). Returns the created day with no items.
 */
export async function createWorkbenchDay(
  tripId: string,
  input: WorkbenchDayInput = {},
  fetchLike: FetchLike = defaultFetch(),
): Promise<ApiResult<Day>> {
  const result = await requestWorkbenchJson(
    `/api/trips/${encodeURIComponent(tripId)}/days`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    },
    fetchLike,
  )
  if (!result.ok) return result
  const day = normalizeDay((result.data as { day?: unknown }).day)
  if (day === null) return { ok: false, error: '服务器返回的日程数据无法解析。' }
  return { ok: true, data: day }
}

/** PATCH /api/trips/:id/days/:dayId — update day metadata, theme or color. */
export async function updateWorkbenchDay(
  tripId: string,
  dayId: string,
  patch: WorkbenchDayPatch,
  fetchLike: FetchLike = defaultFetch(),
): Promise<ApiResult<Day>> {
  const result = await requestWorkbenchJson(
    `/api/trips/${encodeURIComponent(tripId)}/days/${encodeURIComponent(dayId)}`,
    {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    },
    fetchLike,
  )
  if (!result.ok) return result
  const day = normalizeDay((result.data as { day?: unknown }).day)
  if (day === null) return { ok: false, error: '服务器返回的日程数据无法解析。' }
  return { ok: true, data: day }
}

/** DELETE /api/trips/:id/days/:dayId — removes the day, its items and legs. */
export async function deleteWorkbenchDay(
  tripId: string,
  dayId: string,
  fetchLike: FetchLike = defaultFetch(),
): Promise<ApiResult<{ removedItems: number }>> {
  const result = await requestWorkbenchJson(
    `/api/trips/${encodeURIComponent(tripId)}/days/${encodeURIComponent(dayId)}`,
    { method: 'DELETE' },
    fetchLike,
  )
  if (!result.ok) return result
  const removed = (result.data as { removedItems?: unknown }).removedItems
  return { ok: true, data: { removedItems: finiteNumber(removed) } }
}

/**
 * GET /api/trips/:id/canvas — read-only days/items/legs for the canvas.
 * Never throws; unparseable entries are dropped.
 */
export async function fetchTripCanvas(
  tripId: string,
  fetchLike: FetchLike = defaultFetch(),
): Promise<ApiResult<TripCanvasData>> {
  const result = await requestWorkbenchJson(
    `/api/trips/${encodeURIComponent(tripId)}/canvas`,
    undefined,
    fetchLike,
  )
  if (!result.ok) return result
  const payload = result.data as { trip?: unknown; days?: unknown; legs?: unknown }
  const trip = normalizeTrip(payload.trip)
  if (trip === null) return { ok: false, error: '服务器返回的行程数据无法解析。' }
  const days = Array.isArray(payload.days) ? payload.days : []
  const legs = Array.isArray(payload.legs) ? payload.legs : []
  return {
    ok: true,
    data: {
      trip,
      days: days.map(normalizeDay).filter((day): day is Day => day !== null),
      legs: legs.map(normalizeLeg).filter((leg): leg is Leg => leg !== null),
    },
  }
}

/**
 * POST /api/trips/:id/legs/refresh — best-effort background upgrade of the
 * server's estimate legs. The endpoint may return pending rows when no route
 * provider is configured; callers should keep the current canvas on failure.
 */
export async function refreshWorkbenchLegs(
  tripId: string,
  fetchLike: FetchLike = defaultFetch(),
): Promise<ApiResult<{ legs: Leg[]; summary: WorkbenchRouteRefreshSummary | null }>> {
  const result = await requestWorkbenchJson(
    `/api/trips/${encodeURIComponent(tripId)}/legs/refresh`,
    { method: 'POST' },
    fetchLike,
  )
  if (!result.ok) return result
  const record = result.data as { legs?: unknown; summary?: unknown }
  if (!Array.isArray(record.legs)) return { ok: false, error: '服务器返回的路线数据无法解析。' }
  const legs = record.legs.map(normalizeLeg).filter((leg): leg is Leg => leg !== null)
  return { ok: true, data: { legs, summary: normalizeRouteRefreshSummary(record.summary) } }
}

// ---------------------------------------------------------------------------
// Card-editing writes (ticket 09) — same result convention as the reads:
// {ok:true,data} | {ok:false,error}, injectable FetchLike, never throws.
// Every layout mutation response carries the recomputed legs so the map
// updates without a second canvas read.
// ---------------------------------------------------------------------------

/** Payload for creating a card (free text: poi omitted/null; POI card: poi set). */
export type WorkbenchItemCreateInput = {
  dayId: string
  title: string
  type?: ItemType
  note?: string
  poi?: PoiRef | null
  images?: ItemImage[]
  index?: number
} & Pick<ActivityItem, 'timeRange' | 'cost'>

/** API input also accepts specification names; optimistic UI items stay canonical. */
export type WorkbenchItemCreateRequest = Omit<WorkbenchItemCreateInput, 'type'> & {
  type?: ItemTypeInput
}

/** Field-edit patch for an existing card. */
export type WorkbenchItemPatch = Partial<
  Pick<ActivityItem, 'title' | 'note' | 'images' | 'poi' | 'timeRange' | 'cost'>
>

/** Move/copy target: dayId omitted keeps the day; index omitted appends. */
export type WorkbenchItemTarget = { dayId?: string; index?: number }

export type ItemMutationData = { item: ActivityItem; legs: Leg[] }

function parseItemMutation(data: unknown): ApiResult<ItemMutationData> {
  const record = (data ?? {}) as { item?: unknown; legs?: unknown }
  const item = normalizeItem(record.item)
  if (item === null) return { ok: false, error: '服务器返回的卡片数据无法解析。' }
  const legs = Array.isArray(record.legs)
    ? record.legs.map(normalizeLeg).filter((leg): leg is Leg => leg !== null)
    : []
  return { ok: true, data: { item, legs } }
}

/** POST /api/trips/:id/items — create a card; the server assigns the id. */
export async function createWorkbenchItem(
  tripId: string,
  input: WorkbenchItemCreateRequest,
  fetchLike: FetchLike = defaultFetch(),
): Promise<ApiResult<ItemMutationData>> {
  const result = await requestWorkbenchJson(
    `/api/trips/${encodeURIComponent(tripId)}/items`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    },
    fetchLike,
  )
  if (!result.ok) return result
  return parseItemMutation(result.data)
}

/** POST /api/trips/:id/items/:itemId/move — reorder within / across days. */
export async function moveWorkbenchItem(
  tripId: string,
  itemId: string,
  target: WorkbenchItemTarget,
  fetchLike: FetchLike = defaultFetch(),
): Promise<ApiResult<ItemMutationData>> {
  const result = await requestWorkbenchJson(
    `/api/trips/${encodeURIComponent(tripId)}/items/${encodeURIComponent(itemId)}/move`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(target),
    },
    fetchLike,
  )
  if (!result.ok) return result
  return parseItemMutation(result.data)
}

/** POST /api/trips/:id/items/:itemId/copy — duplicate into a (new) day. */
export async function copyWorkbenchItem(
  tripId: string,
  itemId: string,
  target: WorkbenchItemTarget,
  fetchLike: FetchLike = defaultFetch(),
): Promise<ApiResult<ItemMutationData>> {
  const result = await requestWorkbenchJson(
    `/api/trips/${encodeURIComponent(tripId)}/items/${encodeURIComponent(itemId)}/copy`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(target),
    },
    fetchLike,
  )
  if (!result.ok) return result
  return parseItemMutation(result.data)
}

/** PATCH /api/trips/:id/items/:itemId — edit title / note / images. */
export async function updateWorkbenchItem(
  tripId: string,
  itemId: string,
  patch: WorkbenchItemPatch,
  fetchLike: FetchLike = defaultFetch(),
): Promise<ApiResult<ActivityItem>> {
  const result = await requestWorkbenchJson(
    `/api/trips/${encodeURIComponent(tripId)}/items/${encodeURIComponent(itemId)}`,
    {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    },
    fetchLike,
  )
  if (!result.ok) return result
  const item = normalizeItem((result.data as { item?: unknown }).item)
  if (item === null) return { ok: false, error: '服务器返回的卡片数据无法解析。' }
  return { ok: true, data: item }
}

/** DELETE /api/trips/:id/items/:itemId — remove the card. */
export async function deleteWorkbenchItem(
  tripId: string,
  itemId: string,
  fetchLike: FetchLike = defaultFetch(),
): Promise<ApiResult<{ legs: Leg[] }>> {
  const result = await requestWorkbenchJson(
    `/api/trips/${encodeURIComponent(tripId)}/items/${encodeURIComponent(itemId)}`,
    { method: 'DELETE' },
    fetchLike,
  )
  if (!result.ok) return result
  const legs = Array.isArray((result.data as { legs?: unknown }).legs)
    ? (result.data as { legs: unknown[] }).legs
        .map(normalizeLeg)
        .filter((leg): leg is Leg => leg !== null)
    : []
  return { ok: true, data: { legs } }
}

// ---------------------------------------------------------------------------
// Tolerant normalization (mirror of the server's; guards against a drifted API)
// ---------------------------------------------------------------------------

function normalizeDay(value: unknown): Day | null {
  if (value === null || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const id = typeof record.id === 'string' ? record.id : ''
  if (!id) return null
  const items = Array.isArray(record.items) ? record.items : []
  return {
    id,
    // Preserve explicit projections independently; never derive them from layout.
    ...(typeof record.tripId === 'string' ? { tripId: record.tripId } : {}),
    ...(typeof record.dayNumber === 'number' &&
    Number.isSafeInteger(record.dayNumber) &&
    record.dayNumber > 0
      ? { dayNumber: record.dayNumber }
      : {}),
    index: finiteNumber(record.index),
    date: typeof record.date === 'string' ? record.date : '',
    ...(Object.hasOwn(record, 'title') && typeof record.title === 'string'
      ? { title: record.title }
      : {}),
    ...(Object.hasOwn(record, 'note') && typeof record.note === 'string'
      ? { note: record.note }
      : {}),
    theme: typeof record.theme === 'string' ? record.theme : '',
    color: typeof record.color === 'string' ? record.color : '',
    items: items.map(normalizeItem).filter((item): item is ActivityItem => item !== null),
  }
}

function normalizeItem(value: unknown): ActivityItem | null {
  if (value === null || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const id = typeof record.id === 'string' ? record.id : ''
  if (!id) return null
  const type = normalizeItemType(record.type) ?? 'other'
  return {
    id,
    dayId: typeof record.dayId === 'string' ? record.dayId : '',
    order: finiteNumber(record.order),
    type,
    title: typeof record.title === 'string' ? record.title : '',
    ...readActivityItemMetadata(record),
    note: typeof record.note === 'string' ? record.note : '',
    poi: normalizePoi(record.poi),
    images: Array.isArray(record.images) ? record.images : [],
    pending: record.pending === true,
  }
}

function normalizePoi(value: unknown): PoiRef | null {
  if (value === null || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const name = typeof record.name === 'string' ? record.name : ''
  if (!name) return null
  return {
    amapId: typeof record.amapId === 'string' ? record.amapId : '',
    name,
    lat: finiteNumber(record.lat),
    lng: finiteNumber(record.lng),
    ...(typeof record.address === 'string' && record.address.trim()
      ? { address: record.address.trim() }
      : {}),
    ...(typeof record.accommodationBaseId === 'string' && record.accommodationBaseId.trim()
      ? { accommodationBaseId: record.accommodationBaseId.trim() }
      : {}),
    ...(record.accommodationType === 'area' || record.accommodationType === 'hotel'
      ? { accommodationType: record.accommodationType }
      : {}),
    ...(typeof record.accommodationNotes === 'string' && record.accommodationNotes.trim()
      ? { accommodationNotes: record.accommodationNotes.trim() }
      : {}),
    ...(Number.isInteger(Number(record.accommodationMigrationVersion)) &&
    Number(record.accommodationMigrationVersion) > 0
      ? { accommodationMigrationVersion: Number(record.accommodationMigrationVersion) }
      : {}),
    category: typeof record.category === 'string' ? record.category : '',
    rating: finiteNumber(record.rating),
    introSummary: typeof record.introSummary === 'string' ? record.introSummary : '',
  }
}

function normalizeLeg(value: unknown): Leg | null {
  if (value === null || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const fromItemId = typeof record.fromItemId === 'string' ? record.fromItemId : ''
  const toItemId = typeof record.toItemId === 'string' ? record.toItemId : ''
  if (!fromItemId || !toItemId) return null
  const distanceKm = finiteNumber(record.distanceKm)
  const durationMin = finiteNumber(record.durationMin)
  const polyline = normalizePolyline(record.polyline)
  const status = LegSchema.shape.status.safeParse(record.status)
  return {
    id: typeof record.id === 'string' ? record.id : '',
    fromItemId,
    toItemId,
    mode: typeof record.mode === 'string' ? record.mode : 'drive',
    distanceKm,
    durationMin,
    polyline,
    quality: normalizeWorkbenchLegQuality(record.quality, distanceKm, durationMin, polyline),
    // Keep only explicitly supplied valid fields; never infer from old fallbacks.
    ...normalizeLegMetricProjection(record),
    ...(status.success && status.data !== undefined ? { status: status.data } : {}),
  }
}

function normalizeLegMetricProjection(
  record: Record<string, unknown>,
): Pick<Leg, 'distanceMeters' | 'durationSeconds' | 'formattedDistance' | 'formattedDuration'> {
  const result: Pick<
    Leg,
    'distanceMeters' | 'durationSeconds' | 'formattedDistance' | 'formattedDuration'
  > = {}
  const distance = LegSchema.shape.distanceMeters.safeParse(record.distanceMeters)
  const duration = LegSchema.shape.durationSeconds.safeParse(record.durationSeconds)
  const distanceText = LegSchema.shape.formattedDistance.safeParse(record.formattedDistance)
  const durationText = LegSchema.shape.formattedDuration.safeParse(record.formattedDuration)
  if (distance.success && distance.data !== undefined) result.distanceMeters = distance.data
  if (duration.success && duration.data !== undefined) result.durationSeconds = duration.data
  if (distanceText.success && distanceText.data !== undefined)
    result.formattedDistance = distanceText.data
  if (durationText.success && durationText.data !== undefined)
    result.formattedDuration = durationText.data
  return result
}

function normalizeWorkbenchLegQuality(
  value: unknown,
  distanceKm: number,
  durationMin: number,
  polyline: [number, number][] | null,
): LegQuality {
  if (value === 'reference' || value === 'estimate' || value === 'measured' || value === 'pending')
    return value
  if (distanceKm <= 0 && durationMin <= 0) return 'pending'
  return polyline === null ? 'estimate' : 'measured'
}

function normalizeRouteRefreshSummary(value: unknown): WorkbenchRouteRefreshSummary | null {
  if (value === null || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  return {
    attempted: finiteNumber(record.attempted),
    updated: finiteNumber(record.updated),
    pending: finiteNumber(record.pending),
    truncated: record.truncated === true,
  }
}

/** [lng, lat][] pairs with finite numbers only; anything else → null (ticket 05). */
function normalizePolyline(value: unknown): [number, number][] | null {
  if (!Array.isArray(value)) return null
  const points: [number, number][] = []
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length < 2) continue
    const lng = typeof entry[0] === 'number' ? entry[0] : Number(entry[0])
    const lat = typeof entry[1] === 'number' ? entry[1] : Number(entry[1])
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue
    points.push([lng, lat])
  }
  return points.length >= 2 ? points : null
}

function finiteNumber(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(num) ? num : 0
}

/** Atomically move an existing candidate into the activity list. */
export async function scheduleWorkbenchStashItem(
  tripId: string,
  stashId: string,
  target: { dayId: string; index?: number },
  fetchLike: FetchLike = defaultFetch(),
): Promise<ApiResult<ItemMutationData>> {
  const result = await requestWorkbenchJson(
    `/api/trips/${encodeURIComponent(tripId)}/stash/${encodeURIComponent(stashId)}/schedule`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(target),
    },
    fetchLike,
  )
  if (!result.ok) return result
  return parseItemMutation(result.data)
}
