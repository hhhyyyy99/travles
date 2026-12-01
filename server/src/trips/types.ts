/**
 * Trip repository contracts (ticket 02, spec 测试接缝 #2).
 *
 * Two layers:
 * - `TripStoreDriver` — the injectable low-level row seam (SQLite driver in
 *   production, in-memory driver in tests). Row fields are snake_case on
 *   purpose so the SQLite driver maps libsql columns 1:1; values stay
 *   `unknown` because corrupt rows are a real scenario the repository must
 *   survive (容错读取、永不 throw — same codec convention as
 *   src/domain/storage.ts).
 * - `TripRepository` — validation, day/night computation and tolerant
 *   mapping, written once against any driver.
 */
export type { TripSummary, TripDateStatus, TripPlanningContext } from '@hailar/domain'
import type { TripSummary } from '@hailar/domain'

/** Raw driver row; values unknown so corrupt storage can be represented. */
export interface TripRow {
  id: unknown
  title: unknown
  start_date: unknown
  end_date: unknown
  created_at: unknown
  updated_at: unknown
  planning_context?: unknown
  cover_image?: unknown
  is_pinned?: unknown
  is_bookmarked?: unknown
  places_count?: unknown
  status?: unknown
  share_token?: unknown
}

export type TripInsertRow = {
  id: string
  title: string
  start_date: string
  end_date: string
  created_at: string
  updated_at: string
  planning_context?: string | null
}

export type TripUpdate = {
  title?: unknown
  startDate?: unknown
  endDate?: unknown
  coverImage?: unknown
}

/** Machine-readable failure class the HTTP layer maps to status codes. */
export type TripErrorCode = 'invalid' | 'not_found' | 'storage'

export type TripWriteResult =
  { ok: true; trip: TripSummary } | { ok: false; error: string; code: TripErrorCode }
export type TripMutationResult = { ok: true } | { ok: false; error: string; code: TripErrorCode }

export interface TripStoreDriver {
  listTripRows(): Promise<TripRow[]>
  getTripRow(id: string): Promise<TripRow | null>
  insertTripRow(row: TripInsertRow): Promise<void>
  /** Returns false when the trip does not exist. */
  updateTripRow(
    id: string,
    patch: {
      title: string
      startDate: string
      endDate: string
      updatedAt: string
      planningContext: string | null
      coverImage?: string | null
    },
  ): Promise<boolean>
  /** Returns false when the trip does not exist. */
  setTripPinned(id: string, isPinned: boolean): Promise<boolean>
  /** Returns false when the trip does not exist. */
  setTripBookmarked(id: string, isBookmarked: boolean): Promise<boolean>
  /** Returns null when the source trip does not exist. */
  duplicateTripRow(
    sourceId: string,
    newId: string,
    title: string,
    now: string,
  ): Promise<TripRow | null>
  /** Returns false when the trip does not exist. */
  deleteTripRow(id: string): Promise<boolean>
}
