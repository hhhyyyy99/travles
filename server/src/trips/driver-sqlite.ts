/**
 * SQLite TripStoreDriver (ticket 02) — libsql-backed implementation of the
 * injectable driver seam. Only the trips table is touched; child tables
 * cascade through foreign keys.
 */
import { randomUUID } from 'node:crypto'
import type { SqlDatabase, SqlValue } from '../db/driver.js'
import type { TripInsertRow, TripRow, TripStoreDriver } from './types.js'

const TRIP_SELECT = `SELECT t.id, t.title, t.start_date, t.end_date, t.planning_context, t.cover_image, t.is_pinned, t.status, t.created_at, t.updated_at,
  CASE WHEN b.trip_id IS NOT NULL THEN 1 ELSE 0 END AS is_bookmarked
FROM trips t
LEFT JOIN trip_bookmarks b ON b.trip_id = t.id`

const TRIP_LIST_SELECT = `SELECT t.id, t.title, t.start_date, t.end_date, t.planning_context, t.cover_image, t.is_pinned, t.status, t.created_at, t.updated_at,
  CASE WHEN b.trip_id IS NOT NULL THEN 1 ELSE 0 END AS is_bookmarked,
  (SELECT COUNT(*) FROM items i WHERE i.trip_id = t.id) AS places_count
FROM trips t
LEFT JOIN trip_bookmarks b ON b.trip_id = t.id`

function isForeignKeyConstraintError(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code
  const message = error instanceof Error ? error.message : String(error)
  return (
    code === 'SQLITE_CONSTRAINT_FOREIGNKEY' ||
    /SQLITE_CONSTRAINT_FOREIGNKEY|FOREIGN KEY constraint failed/i.test(message)
  )
}

export class SqliteTripStoreDriver implements TripStoreDriver {
  constructor(private readonly db: SqlDatabase) {}

  private async inTransaction<T>(fn: (tx: SqlDatabase) => Promise<T>): Promise<T> {
    if (this.db.withTransaction) {
      return this.db.withTransaction(fn)
    }
    await this.db.run('BEGIN IMMEDIATE')
    try {
      const result = await fn(this.db)
      await this.db.run('COMMIT')
      return result
    } catch (error) {
      try {
        await this.db.run('ROLLBACK')
      } catch {
        // connection-level failure — nothing to roll back
      }
      throw error
    }
  }

  async listTripRows(): Promise<TripRow[]> {
    const { rows } = await this.db.run(`${TRIP_LIST_SELECT} ORDER BY t.created_at ASC, t.id ASC`)
    return rows as unknown as TripRow[]
  }

  async getTripRow(id: string): Promise<TripRow | null> {
    const { rows } = await this.db.run(`${TRIP_SELECT} WHERE t.id = ?`, [id])
    return (rows[0] as TripRow | undefined) ?? null
  }

  async insertTripRow(row: TripInsertRow): Promise<void> {
    await this.db.run(
      'INSERT INTO trips (id, title, start_date, end_date, planning_context, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        row.id,
        row.title,
        row.start_date,
        row.end_date,
        row.planning_context ?? null,
        row.created_at,
        row.updated_at,
      ] as SqlValue[],
    )
  }

  async updateTripRow(
    id: string,
    patch: {
      title: string
      startDate: string
      endDate: string
      updatedAt: string
      planningContext: string | null
      coverImage?: string | null
    },
  ): Promise<boolean> {
    if (patch.coverImage !== undefined) {
      const { rowsAffected } = await this.db.run(
        'UPDATE trips SET title = ?, start_date = ?, end_date = ?, planning_context = ?, cover_image = ?, updated_at = ? WHERE id = ?',
        [
          patch.title,
          patch.startDate,
          patch.endDate,
          patch.planningContext,
          patch.coverImage,
          patch.updatedAt,
          id,
        ],
      )
      return rowsAffected > 0
    }
    const { rowsAffected } = await this.db.run(
      'UPDATE trips SET title = ?, start_date = ?, end_date = ?, planning_context = ?, updated_at = ? WHERE id = ?',
      [patch.title, patch.startDate, patch.endDate, patch.planningContext, patch.updatedAt, id],
    )
    return rowsAffected > 0
  }

  async setTripPinned(id: string, isPinned: boolean): Promise<boolean> {
    const { rowsAffected } = await this.db.run('UPDATE trips SET is_pinned = ? WHERE id = ?', [
      isPinned ? 1 : 0,
      id,
    ])
    return rowsAffected > 0
  }

  async setTripBookmarked(id: string, isBookmarked: boolean): Promise<boolean> {
    try {
      return await this.inTransaction(async (tx) => {
        const existing = await tx.run('SELECT 1 FROM trips WHERE id = ?', [id])
        if (existing.rows.length === 0) return false
        if (isBookmarked) {
          await tx.run(
            'INSERT INTO trip_bookmarks (trip_id, created_at) VALUES (?, ?) ON CONFLICT(trip_id) DO NOTHING',
            [id, new Date().toISOString()],
          )
        } else {
          await tx.run('DELETE FROM trip_bookmarks WHERE trip_id = ?', [id])
        }
        return true
      })
    } catch (error) {
      if (isForeignKeyConstraintError(error)) return false
      throw error
    }
  }

  async duplicateTripRow(
    sourceId: string,
    newId: string,
    title: string,
    now: string,
  ): Promise<TripRow | null> {
    const runTx = async (tx: SqlDatabase): Promise<TripRow | null> => {
      const sourceResult = await tx.run(
        'SELECT id, title, start_date, end_date, visibility, owner, planning_context, cover_image, status FROM trips WHERE id = ?',
        [sourceId],
      )
      const source = sourceResult.rows[0]
      if (!source) return null

      await tx.run(
        `INSERT INTO trips (id, title, start_date, end_date, visibility, owner, share_token, planning_context, cover_image, is_pinned, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, 0, ?, ?, ?)`,
        [
          newId,
          title,
          (source.start_date as SqlValue) ?? '',
          (source.end_date as SqlValue) ?? '',
          (source.visibility as SqlValue) ?? 'private',
          (source.owner as SqlValue) ?? null,
          (source.planning_context as SqlValue) ?? null,
          (source.cover_image as SqlValue) ?? null,
          (source.status as SqlValue) ?? null,
          now,
          now,
        ],
      )

      const dayIdMap = new Map<string, string>()
      const days = await tx.run(
        'SELECT id, idx, date, theme, color, title, note FROM days WHERE trip_id = ? ORDER BY idx ASC',
        [sourceId],
      )
      for (const day of days.rows) {
        const oldDayId = String(day.id)
        const newDayId = randomUUID()
        dayIdMap.set(oldDayId, newDayId)
        await tx.run(
          'INSERT INTO days (id, trip_id, idx, date, theme, color, title, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [
            newDayId,
            newId,
            (day.idx as SqlValue) ?? 0,
            (day.date as SqlValue) ?? null,
            (day.theme as SqlValue) ?? null,
            (day.color as SqlValue) ?? null,
            (day.title as SqlValue) ?? null,
            (day.note as SqlValue) ?? null,
          ],
        )
      }

      const itemIdMap = new Map<string, string>()
      const items = await tx.run(
        'SELECT id, day_id, item_order, type, title, note, time_range, cost, poi, images, pending FROM items WHERE trip_id = ? ORDER BY item_order ASC',
        [sourceId],
      )
      for (const item of items.rows) {
        const newDayId = dayIdMap.get(String(item.day_id))
        if (!newDayId) continue
        const oldItemId = String(item.id)
        const newItemId = randomUUID()
        itemIdMap.set(oldItemId, newItemId)
        await tx.run(
          'INSERT INTO items (id, trip_id, day_id, item_order, type, title, note, time_range, cost, poi, images, pending) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [
            newItemId,
            newId,
            newDayId,
            (item.item_order as SqlValue) ?? 0,
            (item.type as SqlValue) ?? 'other',
            (item.title as SqlValue) ?? '',
            (item.note as SqlValue) ?? null,
            (item.time_range as SqlValue) ?? null,
            (item.cost as SqlValue) ?? null,
            (item.poi as SqlValue) ?? null,
            (item.images as SqlValue) ?? null,
            (item.pending as SqlValue) ?? 0,
          ],
        )
      }

      const legs = await tx.run(
        'SELECT from_item_id, to_item_id, mode, distance_km, duration_min, polyline, quality, verified_route_key FROM legs WHERE trip_id = ?',
        [sourceId],
      )
      for (const leg of legs.rows) {
        const mappedFrom =
          leg.from_item_id == null ? null : (itemIdMap.get(String(leg.from_item_id)) ?? null)
        const mappedTo =
          leg.to_item_id == null ? null : (itemIdMap.get(String(leg.to_item_id)) ?? null)
        if ((leg.from_item_id != null && !mappedFrom) || (leg.to_item_id != null && !mappedTo)) {
          continue
        }
        await tx.run(
          'INSERT INTO legs (id, trip_id, from_item_id, to_item_id, mode, distance_km, duration_min, polyline, quality, verified_route_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [
            randomUUID(),
            newId,
            mappedFrom,
            mappedTo,
            (leg.mode as SqlValue) ?? 'drive',
            (leg.distance_km as SqlValue) ?? null,
            (leg.duration_min as SqlValue) ?? null,
            (leg.polyline as SqlValue) ?? null,
            (leg.quality as SqlValue) ?? null,
            (leg.verified_route_key as SqlValue) ?? null,
          ],
        )
      }

      const stashRows = await tx.run(
        'SELECT poi, origin, added_at, title, note, category, created_at FROM stash WHERE trip_id = ?',
        [sourceId],
      )
      for (const entry of stashRows.rows) {
        await tx.run(
          'INSERT INTO stash (id, trip_id, poi, origin, added_at, title, note, category, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [
            randomUUID(),
            newId,
            (entry.poi as SqlValue) ?? 'null',
            (entry.origin as SqlValue) ?? 'recommend',
            (entry.added_at as SqlValue) ?? now,
            (entry.title as SqlValue) ?? null,
            (entry.note as SqlValue) ?? null,
            (entry.category as SqlValue) ?? null,
            (entry.created_at as SqlValue) ?? now,
          ],
        )
      }

      const noteRows = await tx.run('SELECT content FROM notes WHERE trip_id = ?', [sourceId])
      for (const note of noteRows.rows) {
        await tx.run(
          'INSERT INTO notes (id, trip_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
          [randomUUID(), newId, (note.content as SqlValue) ?? '', now, now],
        )
      }

      const checklistRows = await tx.run('SELECT content, done FROM checklist WHERE trip_id = ?', [
        sourceId,
      ])
      for (const entry of checklistRows.rows) {
        await tx.run(
          'INSERT INTO checklist (id, trip_id, content, done, created_at) VALUES (?, ?, ?, ?, ?)',
          [
            randomUUID(),
            newId,
            (entry.content as SqlValue) ?? '',
            (entry.done as SqlValue) ?? 0,
            now,
          ],
        )
      }

      const favoriteRows = await tx.run('SELECT poi, created_at FROM favorites WHERE trip_id = ?', [
        sourceId,
      ])
      for (const entry of favoriteRows.rows) {
        await tx.run('INSERT INTO favorites (id, trip_id, poi, created_at) VALUES (?, ?, ?, ?)', [
          randomUUID(),
          newId,
          (entry.poi as SqlValue) ?? '{}',
          (entry.created_at as SqlValue) ?? now,
        ])
      }

      const galleryRows = await tx.run(
        'SELECT item_id, url, caption, created_at FROM gallery WHERE trip_id = ?',
        [sourceId],
      )
      for (const entry of galleryRows.rows) {
        const mappedItemId =
          entry.item_id == null ? null : (itemIdMap.get(String(entry.item_id)) ?? null)
        await tx.run(
          'INSERT INTO gallery (id, trip_id, item_id, url, caption, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          [
            randomUUID(),
            newId,
            mappedItemId,
            (entry.url as SqlValue) ?? '',
            (entry.caption as SqlValue) ?? null,
            (entry.created_at as SqlValue) ?? now,
          ],
        )
      }

      const created = await tx.run(`${TRIP_SELECT} WHERE t.id = ?`, [newId])
      return (created.rows[0] as TripRow | undefined) ?? null
    }

    return this.inTransaction(runTx)
  }

  async deleteTripRow(id: string): Promise<boolean> {
    const { rowsAffected } = await this.db.run('DELETE FROM trips WHERE id = ?', [id])
    return rowsAffected > 0
  }
}
