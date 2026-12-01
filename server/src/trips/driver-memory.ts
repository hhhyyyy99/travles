/**
 * In-memory TripStoreDriver (ticket 02) — the injected driver for repository
 * unit tests, standing in for SQLite the same way the storage codec tests
 * use an in-memory StorageLike.
 *
 * `rows` is deliberately exposed (and values unvalidated) so tests can seed
 * corrupt rows; `nextWriteError` simulates storage failures for the
 * {ok:false} write paths.
 */
import type { TripInsertRow, TripRow, TripStoreDriver } from './types.js'

export class MemoryTripStoreDriver implements TripStoreDriver {
  readonly rows = new Map<string, TripRow>()
  readonly bookmarks = new Set<string>()
  /** When set, the next write operation throws with this error (then clears). */
  nextWriteError: Error | null = null

  private failNextWrite(): void {
    if (this.nextWriteError) {
      const error = this.nextWriteError
      this.nextWriteError = null
      throw error
    }
  }

  private withComputedFields(row: TripRow): TripRow {
    const id = typeof row.id === 'string' ? row.id : ''
    return {
      ...row,
      ...(id && this.bookmarks.has(id) ? { is_bookmarked: 1 } : {}),
    }
  }

  async listTripRows(): Promise<TripRow[]> {
    return [...this.rows.values()].map((row) => this.withComputedFields(row))
  }

  async getTripRow(id: string): Promise<TripRow | null> {
    const row = this.rows.get(id)
    return row ? this.withComputedFields(row) : null
  }

  async insertTripRow(row: TripInsertRow): Promise<void> {
    this.failNextWrite()
    this.rows.set(row.id as string, { ...row })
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
    this.failNextWrite()
    const row = this.rows.get(id)
    if (!row) return false
    this.rows.set(id, {
      ...row,
      title: patch.title,
      start_date: patch.startDate,
      end_date: patch.endDate,
      updated_at: patch.updatedAt,
      planning_context: patch.planningContext,
      ...(patch.coverImage !== undefined ? { cover_image: patch.coverImage } : {}),
    })
    return true
  }

  async setTripPinned(id: string, isPinned: boolean): Promise<boolean> {
    this.failNextWrite()
    const row = this.rows.get(id)
    if (!row) return false
    this.rows.set(id, { ...row, is_pinned: isPinned ? 1 : 0 })
    return true
  }

  async setTripBookmarked(id: string, isBookmarked: boolean): Promise<boolean> {
    this.failNextWrite()
    if (!this.rows.has(id)) return false
    if (isBookmarked) this.bookmarks.add(id)
    else this.bookmarks.delete(id)
    return true
  }

  async duplicateTripRow(
    sourceId: string,
    newId: string,
    title: string,
    now: string,
  ): Promise<TripRow | null> {
    this.failNextWrite()
    const source = this.rows.get(sourceId)
    if (!source) return null
    const copy: TripRow = {
      ...source,
      id: newId,
      title,
      is_pinned: 0,
      created_at: now,
      updated_at: now,
    }
    this.rows.set(newId, copy)
    return this.withComputedFields(copy)
  }

  async deleteTripRow(id: string): Promise<boolean> {
    this.failNextWrite()
    this.bookmarks.delete(id)
    return this.rows.delete(id)
  }
}
