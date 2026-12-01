/**
 * SQLite DaysAdminStoreDriver (ticket 10) — day writes over the days/items/
 * legs tables that ticket 02's schema already created. Additive by design:
 * no schema changes, no imports from the trips module. Legs have no FK on
 * items, so the cascade deletes them explicitly (before the items go).
 */
import { isDeepStrictEqual } from 'node:util'
import { readDayMetadata } from '../days/metadata.js'
import type { SqlDatabase, SqlValue } from '../db/driver.js'
import { recordTripEdit } from '../db/trip-edit-time.js'
import type { DayRow } from '../days/types.js'
import type { DayInsert, DaysAdminStoreDriver, DayThemePatch } from './types.js'
import type { DayScheduleUpdate } from '../trip-events/schedule.js'

const DAY_COLUMNS = 'id, trip_id, idx, date, theme, color, title, note'

function comparableDay(row: DayRow) {
  return {
    ...readDayMetadata(row),
    theme: typeof row.theme === 'string' ? row.theme : '',
    color: typeof row.color === 'string' ? row.color : '',
  }
}

export class SqliteDaysAdminStoreDriver implements DaysAdminStoreDriver {
  constructor(
    private readonly db: SqlDatabase,
    private readonly inTransaction = false,
  ) {}

  async withTransaction<T>(fn: (store: DaysAdminStoreDriver) => Promise<T>): Promise<T> {
    if (this.inTransaction) return fn(this)
    if (this.db.withTransaction) {
      return this.db.withTransaction(async (transactionDb) =>
        fn(new SqliteDaysAdminStoreDriver(transactionDb, true)),
      )
    }
    await this.db.run('BEGIN IMMEDIATE')
    try {
      const result = await fn(new SqliteDaysAdminStoreDriver(this.db, true))
      await this.db.run('COMMIT')
      return result
    } catch (error) {
      try {
        await this.db.run('ROLLBACK')
      } catch {
        // Connection-level failure — there may be nothing left to roll back.
      }
      throw error
    }
  }

  private runInTransaction<T>(fn: (store: SqliteDaysAdminStoreDriver) => Promise<T>): Promise<T> {
    return this.withTransaction((store) => fn(store as SqliteDaysAdminStoreDriver))
  }

  async listDayRows(tripId: string): Promise<DayRow[]> {
    const { rows } = await this.db.run(`SELECT ${DAY_COLUMNS} FROM days WHERE trip_id = ?`, [
      tripId,
    ])
    return rows as unknown as DayRow[]
  }

  async getDayRow(dayId: string): Promise<DayRow | null> {
    const { rows } = await this.db.run(`SELECT ${DAY_COLUMNS} FROM days WHERE id = ?`, [dayId])
    return (rows[0] as unknown as DayRow) ?? null
  }

  async insertDayRow(row: DayInsert): Promise<void> {
    await this.runInTransaction(async (tx) => {
      await tx.db.run(
        'INSERT INTO days (id, trip_id, idx, date, theme, color, title, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [
          row.id,
          row.tripId,
          row.idx,
          row.date,
          row.theme,
          row.color,
          row.title ?? null,
          row.note ?? null,
        ] as SqlValue[],
      )
      await recordTripEdit(tx.db, row.tripId)
    })
  }

  async updateDayRow(dayId: string, patch: DayThemePatch): Promise<void> {
    const sets: string[] = []
    const args: SqlValue[] = []
    if (patch.theme !== undefined) {
      sets.push('theme = ?')
      args.push(patch.theme)
    }
    if (patch.color !== undefined) {
      sets.push('color = ?')
      args.push(patch.color)
    }
    if (patch.title !== undefined) {
      sets.push('title = ?')
      args.push(patch.title)
    }
    if (patch.note !== undefined) {
      sets.push('note = ?')
      args.push(patch.note)
    }
    if (sets.length === 0) return
    await this.runInTransaction(async (tx) => {
      const before = await tx.getDayRow(dayId)
      if (!before) return
      const { rows } = await tx.db.run(
        `UPDATE days SET ${sets.join(', ')} WHERE id = ? RETURNING ${DAY_COLUMNS}`,
        [...args, dayId],
      )
      const after = rows[0] as DayRow | undefined
      if (!after || isDeepStrictEqual(comparableDay(before), comparableDay(after))) return
      if (typeof after.trip_id === 'string' && after.trip_id !== '') {
        await recordTripEdit(tx.db, after.trip_id)
      }
    })
  }

  async listItemIdsForDay(dayId: string): Promise<string[]> {
    const { rows } = await this.db.run('SELECT id FROM items WHERE day_id = ?', [dayId])
    return rows.map((row) => (typeof row.id === 'string' ? row.id : '')).filter((id) => id !== '')
  }

  async deleteLegsForDay(dayId: string): Promise<void> {
    await this.db.run(
      `DELETE FROM legs WHERE from_item_id IN (SELECT id FROM items WHERE day_id = ?)
         OR to_item_id IN (SELECT id FROM items WHERE day_id = ?)`,
      [dayId, dayId] as SqlValue[],
    )
  }

  async deleteItemsForDay(dayId: string): Promise<void> {
    await this.db.run('DELETE FROM items WHERE day_id = ?', [dayId])
  }

  async deleteDayRow(dayId: string): Promise<void> {
    await this.runInTransaction(async (tx) => {
      const { rows } = await tx.db.run('DELETE FROM days WHERE id = ? RETURNING trip_id', [dayId])
      const tripId = rows[0]?.trip_id
      if (typeof tripId === 'string' && tripId !== '') {
        await recordTripEdit(tx.db, tripId)
      }
    })
  }

  async updateDaySchedule(tripId: string, updates: DayScheduleUpdate[]): Promise<void> {
    for (const update of updates) {
      await this.db.run('UPDATE days SET idx = ?, date = ? WHERE id = ? AND trip_id = ?', [
        update.idx,
        update.date,
        update.id,
        tripId,
      ] as SqlValue[])
    }
  }
}

/** Factory for the production driver over the shared SqlDatabase instance. */
export function createSqliteDaysAdminStore(db: SqlDatabase): DaysAdminStoreDriver {
  return new SqliteDaysAdminStoreDriver(db)
}
