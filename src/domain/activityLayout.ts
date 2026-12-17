import { readActivityItemMetadata, type ActivityItem, type Day } from '@hailar/domain'

// ---------------------------------------------------------------------------
// Pure optimistic-layout helpers (unit-tested) — the server clamps the same
// way, so a successful response needs no second reconciliation.
// ---------------------------------------------------------------------------

/**
 * Pure: move `itemId` to `toDayId` at `toIndex` (final position after
 * removal, clamped) and renumber the affected days 0..n-1. Returns the same
 * array reference when nothing matched.
 */
export function applyItemMove(
  days: Day[],
  itemId: string,
  toDayId: string,
  toIndex: number,
): Day[] {
  const moving = days.flatMap((day) => day.items).find((item) => item.id === itemId)
  if (!moving) return days
  return days.map((day) => {
    const without = day.items.filter((item) => item.id !== itemId)
    if (day.id !== toDayId) {
      return without.length === day.items.length
        ? day
        : { ...day, items: without.map((item, order) => ({ ...item, order })) }
    }
    const index = Math.max(
      0,
      Math.min(without.length, Number.isInteger(toIndex) ? toIndex : without.length),
    )
    const items = [
      ...without.slice(0, index),
      { ...moving, dayId: toDayId },
      ...without.slice(index),
    ]
    return { ...day, items: items.map((item, order) => ({ ...item, order })) }
  })
}

/**
 * Pure: insert an item (new card / copy) into `dayId` at `index` (clamped;
 * default: end) and renumber that day.
 */
export function applyItemInsert(
  days: Day[],
  item: ActivityItem,
  dayId: string,
  index?: number,
): Day[] {
  return days.map((day) => {
    if (day.id !== dayId) return day
    const at = Math.max(0, Math.min(day.items.length, index ?? day.items.length))
    const items = [...day.items.slice(0, at), { ...item, dayId, order: 0 }, ...day.items.slice(at)]
    return { ...day, items: items.map((entry, order) => ({ ...entry, order })) }
  })
}

/** Pure: remove an item and renumber its day; no-op when the id is unknown. */
export function applyItemRemove(days: Day[], itemId: string): Day[] {
  const exists = days.some((day) => day.items.some((item) => item.id === itemId))
  if (!exists) return days
  return days.map((day) => {
    const items = day.items.filter((item) => item.id !== itemId)
    return items.length === day.items.length
      ? day
      : { ...day, items: items.map((item, order) => ({ ...item, order })) }
  })
}

/** Pure: patch one item's fields in place (note / images / title / identity swap). */
export function applyItemPatch(days: Day[], itemId: string, patch: Partial<ActivityItem>): Day[] {
  const exists = days.some((day) => day.items.some((item) => item.id === itemId))
  if (!exists) return days
  return days.map((day) => ({
    ...day,
    items: day.items.map((item) => (item.id === itemId ? { ...item, ...patch } : item)),
  }))
}

/** Pure: reconcile an optimistic item with server fields, keeping its local layout. */
export function applyItemReplace(days: Day[], tempId: string, serverItem: ActivityItem): Day[] {
  if (!days.some((day) => day.items.some((item) => item.id === tempId))) return days
  return days.map((day) => ({
    ...day,
    items: day.items.map((item) => {
      if (item.id !== tempId) return item
      const replacement: ActivityItem = {
        ...item,
        id: serverItem.id,
        title: serverItem.title,
        note: serverItem.note,
        poi: serverItem.poi,
        images: serverItem.images,
        type: serverItem.type,
        pending: serverItem.pending,
      }
      // The response is authoritative: an old/malformed response must not
      // inherit metadata from a copied card or the optimistic request.
      delete replacement.timeRange
      delete replacement.cost
      return { ...replacement, ...readActivityItemMetadata(serverItem) }
    }),
  }))
}

/** Pure: a temp id for optimistic copies / adds (replaced on success). */
export function tempItemId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`
}
