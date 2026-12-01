import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { TripSummarySchema } from '@hailar/domain'
import { createApp } from '../server/src/app.js'
import { createSqliteDatabase } from '../server/src/db/driver.js'
import { ensureSchema } from '../server/src/db/schema.js'
import { createSqliteTripRepository } from '../server/src/trips/factory.js'
import { MemoryTripStoreDriver } from '../server/src/trips/driver-memory.js'
import { TripRepository } from '../server/src/trips/repository.js'
import { fetchTrips, normalizeTrip, setTripBookmarked } from '../src/domain/tripList'

void test('TripSummarySchema and normalizeTrip accept optional isBookmarked and placesCount and omit falsy/zero values', () => {
  const base = {
    id: 't1',
    title: '成都行',
    startDate: '2026-10-02',
    endDate: '2026-10-04',
    days: 3,
    nights: 2,
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  }
  const withFields = { ...base, isBookmarked: true, placesCount: 4 }
  assert.deepEqual(TripSummarySchema.parse(withFields), withFields)
  assert.deepEqual(normalizeTrip(withFields), withFields)

  assert.equal(TripSummarySchema.safeParse({ ...base, placesCount: -1 }).success, false)
  assert.equal(TripSummarySchema.safeParse({ ...base, isBookmarked: 'yes' }).success, false)

  // Absent or false/0 optional fields must be omitted cleanly by normalizeTrip.
  assert.deepEqual(normalizeTrip({ ...base, isBookmarked: false, placesCount: 0 }), base)
  assert.deepEqual(normalizeTrip({ ...base, isBookmarked: 'yes', placesCount: -2 }), base)
})

void test('bookmarking persists in trip_bookmarks without altering trips columns and cascades on delete', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'trip-bookmarks-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'trips.db')

  const store1 = await createSqliteTripRepository(dbPath)
  try {
    const columns = await store1.db.run('PRAGMA table_info(trips)')
    assert.equal(
      columns.rows.some((col) => col.name === 'is_bookmarked'),
      false,
      'trips table columns stay unchanged for legacy presentation tests',
    )
    const tables = await store1.db.run(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'trip_bookmarks'",
    )
    assert.equal(tables.rows.length, 1)

    const app1 = await createApp({ tripRepository: store1.repository })
    const request = (path: string, init?: RequestInit) => app1.request(path, init)
    const created = await store1.repository.create({
      title: '成都美食',
      startDate: '2026-10-02',
      endDate: '2026-10-06',
    })
    assert.equal(created.ok, true)
    if (!created.ok) return

    const bad = await request(`/api/trips/${created.trip.id}/bookmark`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ isBookmarked: 'true' }),
    })
    assert.equal(bad.status, 400)

    const missing = await request('/api/trips/missing-id/bookmark', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ isBookmarked: true }),
    })
    assert.equal(missing.status, 404)

    const initialList = await fetchTrips(request)
    assert.equal(initialList.ok, true)
    if (initialList.ok) {
      assert.equal(Object.hasOwn(initialList.data[0]!, 'isBookmarked'), false)
      assert.equal(Object.hasOwn(initialList.data[0]!, 'placesCount'), false)
    }

    assert.deepEqual(await setTripBookmarked(created.trip.id, true, request), {
      ok: true,
      data: null,
    })

    // Add 2 items so placesCount is projected (> 0).
    await store1.db.run(
      "INSERT INTO days (id, trip_id, idx, date) VALUES ('d1', ?, 0, '2026-10-02')",
      [created.trip.id],
    )
    await store1.db.run(
      "INSERT INTO items (id, trip_id, day_id, item_order, type, title) VALUES ('i1', ?, 'd1', 0, 'food', '火锅'), ('i2', ?, 'd1', 1, 'attraction', '公园')",
      [created.trip.id, created.trip.id],
    )
  } finally {
    await store1.close()
  }

  const store2 = await createSqliteTripRepository(dbPath)
  try {
    const app2 = await createApp({ tripRepository: store2.repository })
    const request = (path: string, init?: RequestInit) => app2.request(path, init)
    const listed = await fetchTrips(request)
    assert.equal(listed.ok, true)
    if (!listed.ok) return
    assert.equal(listed.data.length, 1)
    assert.equal(listed.data[0]?.isBookmarked, true)
    assert.equal(listed.data[0]?.placesCount, 2)

    const detail = await app2.request(`/api/trips/${listed.data[0]!.id}`)
    const detailBody = (await detail.json()) as {
      trip: { isBookmarked?: boolean; placesCount?: number }
    }
    assert.equal(detailBody.trip.isBookmarked, true)
    assert.equal(Object.hasOwn(detailBody.trip, 'placesCount'), false)

    // Unbookmark omits isBookmarked again.
    assert.deepEqual(await setTripBookmarked(listed.data[0]!.id, false, request), {
      ok: true,
      data: null,
    })
    const afterUnbookmark = await fetchTrips(request)
    assert.equal(afterUnbookmark.ok, true)
    if (afterUnbookmark.ok) {
      assert.equal(Object.hasOwn(afterUnbookmark.data[0]!, 'isBookmarked'), false)
    }

    // Re-bookmark and delete trip: cascade deletes trip_bookmarks row.
    assert.deepEqual(await setTripBookmarked(listed.data[0]!.id, true, request), {
      ok: true,
      data: null,
    })
    await store2.repository.remove(listed.data[0]!.id)
    const remainingBookmarks = await store2.db.run('SELECT * FROM trip_bookmarks')
    assert.equal(remainingBookmarks.rows.length, 0)
  } finally {
    await store2.close()
  }
})

void test('MemoryTripStoreDriver supports bookmarking and failure reporting', async () => {
  const driver = new MemoryTripStoreDriver()
  const repo = new TripRepository(driver)
  const app = await createApp({ tripRepository: repo })
  const request = (path: string, init?: RequestInit) => app.request(path, init)
  const created = await repo.create({
    title: '内存行程',
    startDate: '2026-10-02',
    endDate: '2026-10-03',
  })
  assert.equal(created.ok, true)
  if (!created.ok) return

  assert.deepEqual(await setTripBookmarked(created.trip.id, true, request), {
    ok: true,
    data: null,
  })
  driver.itemCounts.set(created.trip.id, 3)
  const listed = await fetchTrips(request)
  assert.equal(listed.ok, true)
  if (listed.ok) {
    assert.equal(listed.data[0]?.isBookmarked, true)
    assert.equal(listed.data[0]?.placesCount, 3)
  }
  const detail = await app.request(`/api/trips/${created.trip.id}`)
  const detailBody = (await detail.json()) as { trip: { placesCount?: number } }
  assert.equal(Object.hasOwn(detailBody.trip, 'placesCount'), false)

  driver.nextWriteError = new Error('bookmark write failed')
  const failed = await setTripBookmarked(created.trip.id, false, request)
  assert.equal(failed.ok, false)
})

void test('ensureSchema creates trip_bookmarks idempotently', async (t) => {
  const db = createSqliteDatabase(':memory:')
  t.after(() => db.close())
  await ensureSchema(db)
  await ensureSchema(db)
  const tables = await db.run(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'trip_bookmarks'",
  )
  assert.equal(tables.rows.length, 1)
})

void test('SqliteTripStoreDriver.setTripBookmarked maps foreign-key constraint races to not_found (404)', async () => {
  const { SqliteTripStoreDriver } = await import('../server/src/trips/driver-sqlite.js')
  const driver = new SqliteTripStoreDriver({
    run: async (sql: string) => {
      if (sql.startsWith('SELECT 1 FROM trips')) return { rows: [{ 1: 1 }], rowsAffected: 0 }
      if (sql.startsWith('INSERT INTO trip_bookmarks')) {
        const err = new Error('SQLITE_CONSTRAINT_FOREIGNKEY: FOREIGN KEY constraint failed')
        throw err
      }
      return { rows: [], rowsAffected: 0 }
    },
    close: async () => {},
  })
  const repo = new TripRepository(driver)
  const app = await createApp({ tripRepository: repo })
  const res = await app.request('/api/trips/race-deleted/bookmark', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ isBookmarked: true }),
  })
  assert.equal(res.status, 404)
})
