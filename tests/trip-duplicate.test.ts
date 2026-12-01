import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createApp } from '../server/src/app.js'
import { createSqliteWorkbenchStore } from '../server/src/days/driver-sqlite.js'
import { createSqliteToolsStore } from '../server/src/tools/driver-sqlite.js'
import { createSqliteTripRepository } from '../server/src/trips/factory.js'
import { MemoryTripStoreDriver } from '../server/src/trips/driver-memory.js'
import { TripRepository } from '../server/src/trips/repository.js'
import { duplicateTrip, fetchTrips } from '../src/domain/tripList'
import { fetchTripCanvas } from '../src/domain/workbench'

void test('POST /api/trips/:id/duplicate atomically clones trip and all child tables with fresh UUIDs', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'trip-duplicate-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'trips.db')

  const store = await createSqliteTripRepository(dbPath)
  t.after(() => store.close())

  const planningContext = {
    destination: '成都',
    durationDays: 2,
    preferences: '美食慢节奏',
    originalSentence: '成都2天美食慢节奏',
    dateStatus: 'confirmed',
    datePhrase: '2026-10-02 至 2026-10-03',
  }
  const oldTimestamp = '2025-01-01T00:00:00.000Z'
  await store.db.run(
    `INSERT INTO trips (id, title, start_date, end_date, share_token, planning_context, cover_image, is_pinned, status, created_at, updated_at)
     VALUES ('src-trip', '成都慢游', '2026-10-02', '2026-10-03', 'secret-share-token', ?, 'preset:chengdu', 1, '已确认', ?, ?)`,
    [JSON.stringify(planningContext), oldTimestamp, oldTimestamp],
  )
  await store.db.run("INSERT INTO trip_bookmarks (trip_id, created_at) VALUES ('src-trip', ?)", [
    oldTimestamp,
  ])
  await store.db.run(
    "INSERT INTO days (id, trip_id, idx, date, theme, color, title, note) VALUES ('day-1', 'src-trip', 0, '2026-10-02', '宽窄逛吃', '#236a51', '第一天', '早起喝茶')",
  )
  await store.db.run(
    `INSERT INTO items (id, trip_id, day_id, item_order, type, title, note, time_range, cost, poi, images, pending)
     VALUES ('item-1', 'src-trip', 'day-1', 0, 'attraction', '人民公园', '鹤鸣茶社', '09:00-11:00', '免费', ?, '[]', 0),
            ('item-2', 'src-trip', 'day-1', 1, 'food', '川菜馆', '午饭', '12:00-13:30', '80元', NULL, '[]', 1)`,
    [
      JSON.stringify({
        amapId: 'poi-1',
        name: '人民公园',
        lat: 30.66,
        lng: 104.05,
        category: '公园',
        rating: 4.8,
        introSummary: '老成都茶馆',
      }),
    ],
  )
  await store.db.run(
    `INSERT INTO legs (id, trip_id, from_item_id, to_item_id, mode, distance_km, duration_min, polyline, quality)
     VALUES ('leg-1', 'src-trip', 'item-1', 'item-2', 'drive', 2.4, 9, '[[104.05,30.66],[104.06,30.67]]', 'measured')`,
  )
  await store.db.run(
    `INSERT INTO stash (id, trip_id, poi, origin, added_at, title, note, category, created_at)
     VALUES ('stash-1', 'src-trip', 'null', 'manual', ?, '春熙路夜景', '逛街', '夜游', ?)`,
    [oldTimestamp, oldTimestamp],
  )
  await store.db.run(
    `INSERT INTO notes (id, trip_id, content, created_at, updated_at)
     VALUES ('note-1', 'src-trip', '记得带相机', ?, ?)`,
    [oldTimestamp, oldTimestamp],
  )
  await store.db.run(
    `INSERT INTO checklist (id, trip_id, content, done, created_at)
     VALUES ('check-1', 'src-trip', '身份证', 1, ?)`,
    [oldTimestamp],
  )
  await store.db.run(
    `INSERT INTO favorites (id, trip_id, poi, created_at)
     VALUES ('fav-1', 'src-trip', ?, ?)`,
    [
      JSON.stringify({
        id: 'poi-fav',
        amapId: 'poi-1',
        name: '人民公园',
        lat: 30.66,
        lng: 104.05,
        category: '公园',
        type: 'attraction',
        region: '成都',
        rating: 4.8,
        introSummary: '老成都茶馆',
        address: '少城路',
        images: [],
      }),
      oldTimestamp,
    ],
  )
  await store.db.run(
    `INSERT INTO gallery (id, trip_id, item_id, url, caption, created_at)
     VALUES ('gal-1', 'src-trip', 'item-1', 'https://example.com/tea.jpg', '喝茶', ?),
            ('gal-2', 'src-trip', NULL, 'https://example.com/alley.jpg', '巷子', ?)`,
    [oldTimestamp, oldTimestamp],
  )

  const app = await createApp({
    tripRepository: store.repository,
    workbenchStore: createSqliteWorkbenchStore(store.db),
    toolsStore: createSqliteToolsStore(store.db),
  })
  const request = (path: string, init?: RequestInit) => app.request(path, init)

  const missing = await duplicateTrip('no-such-trip', request)
  assert.equal(missing.ok, false)

  const duplicated = await duplicateTrip('src-trip', request)
  assert.equal(duplicated.ok, true)
  if (!duplicated.ok) return

  const copy = duplicated.data
  assert.notEqual(copy.id, 'src-trip')
  assert.match(copy.id, /^[0-9a-f-]{36}$/)
  assert.equal(copy.title, '成都慢游（副本）')
  assert.equal(copy.startDate, '2026-10-02')
  assert.equal(copy.endDate, '2026-10-03')
  assert.equal(copy.coverImage, 'preset:chengdu')
  assert.equal(copy.status, '已确认')
  assert.deepEqual(copy.planningContext, planningContext)
  assert.notEqual(copy.isPinned, true)
  assert.equal(Object.hasOwn(copy, 'isBookmarked'), false)
  assert.equal(Object.hasOwn(copy, 'placesCount'), false)
  assert.ok(Date.parse(copy.createdAt) > Date.parse(oldTimestamp))
  assert.ok(Date.parse(copy.updatedAt) > Date.parse(oldTimestamp))

  // Verify canvas (days, items, legs) were cloned with fresh IDs and remapped references.
  const copyCanvas = await fetchTripCanvas(copy.id, request)
  assert.equal(copyCanvas.ok, true)
  if (!copyCanvas.ok) return
  assert.equal(copyCanvas.data.days.length, 1)
  const copyDay = copyCanvas.data.days[0]!
  assert.notEqual(copyDay.id, 'day-1')
  assert.equal(copyDay.theme, '宽窄逛吃')
  assert.equal(copyDay.title, '第一天')
  assert.equal(copyDay.note, '早起喝茶')
  assert.equal(copyDay.items.length, 2)
  assert.notEqual(copyDay.items[0]!.id, 'item-1')
  assert.notEqual(copyDay.items[1]!.id, 'item-2')
  assert.equal(copyDay.items[0]!.dayId, copyDay.id)
  assert.equal(copyDay.items[0]!.title, '人民公园')
  assert.equal(copyDay.items[0]!.timeRange, '09:00-11:00')
  assert.equal(copyDay.items[1]!.title, '川菜馆')
  assert.equal(copyCanvas.data.legs.length, 1)
  assert.notEqual(copyCanvas.data.legs[0]!.id, 'leg-1')
  assert.equal(copyCanvas.data.legs[0]!.fromItemId, copyDay.items[0]!.id)
  assert.equal(copyCanvas.data.legs[0]!.toItemId, copyDay.items[1]!.id)

  // Verify stash, notes, checklist were cloned with fresh IDs.
  const copyStash = await store.db.run('SELECT * FROM stash WHERE trip_id = ?', [copy.id])
  assert.equal(copyStash.rows.length, 1)
  assert.notEqual(copyStash.rows[0]!.id, 'stash-1')
  assert.equal(copyStash.rows[0]!.title, '春熙路夜景')

  const copyNotes = await store.db.run('SELECT * FROM notes WHERE trip_id = ?', [copy.id])
  assert.equal(copyNotes.rows.length, 1)
  assert.notEqual(copyNotes.rows[0]!.id, 'note-1')
  assert.equal(copyNotes.rows[0]!.content, '记得带相机')

  const copyChecklist = await store.db.run('SELECT * FROM checklist WHERE trip_id = ?', [copy.id])
  assert.equal(copyChecklist.rows.length, 1)
  assert.notEqual(copyChecklist.rows[0]!.id, 'check-1')
  assert.equal(copyChecklist.rows[0]!.content, '身份证')
  assert.equal(copyChecklist.rows[0]!.done, 1)

  const copyTripRow = await store.db.run('SELECT share_token FROM trips WHERE id = ?', [copy.id])
  assert.equal(copyTripRow.rows[0]!.share_token, null)

  const copyFavorites = await store.db.run('SELECT * FROM favorites WHERE trip_id = ?', [copy.id])
  assert.equal(copyFavorites.rows.length, 1)
  assert.notEqual(copyFavorites.rows[0]!.id, 'fav-1')

  const copyGallery = await store.db.run(
    'SELECT * FROM gallery WHERE trip_id = ? ORDER BY url ASC',
    [copy.id],
  )
  assert.equal(copyGallery.rows.length, 2)
  assert.notEqual(copyGallery.rows[0]!.id, 'gal-1')
  assert.notEqual(copyGallery.rows[0]!.id, 'gal-2')
  const linkedGallery = copyGallery.rows.find((row) => row.caption === '喝茶')
  const unlinkedGallery = copyGallery.rows.find((row) => row.caption === '巷子')
  assert.equal(linkedGallery?.item_id, copyDay.items[0]!.id)
  assert.equal(unlinkedGallery?.item_id, null)

  // Deleting original must leave duplicate intact.
  await store.repository.remove('src-trip')
  const remaining = await fetchTrips(request)
  assert.equal(remaining.ok, true)
  if (remaining.ok) {
    assert.deepEqual(
      remaining.data.map((trip) => trip.id),
      [copy.id],
    )
    assert.equal(remaining.data[0]?.placesCount, 2)
  }
})

void test('MemoryTripStoreDriver duplicates trip rows, resets share_token/is_pinned, and surfaces write failures', async () => {
  const driver = new MemoryTripStoreDriver()
  const repo = new TripRepository(driver)
  const app = await createApp({ tripRepository: repo })
  const request = (path: string, init?: RequestInit) => app.request(path, init)
  const created = await repo.create({
    title: '草原行',
    startDate: '2026-10-02',
    endDate: '2026-10-05',
  })
  assert.equal(created.ok, true)
  if (!created.ok) return
  await repo.setPinned(created.trip.id, true)
  const stored = driver.rows.get(created.trip.id)!
  driver.rows.set(created.trip.id, { ...stored, share_token: 'secret-token' })
  driver.itemCounts.set(created.trip.id, 4)

  const duplicated = await duplicateTrip(created.trip.id, request)
  assert.equal(duplicated.ok, true)
  if (duplicated.ok) {
    assert.equal(duplicated.data.title, '草原行（副本）')
    assert.notEqual(duplicated.data.isPinned, true)
    assert.equal(driver.rows.get(duplicated.data.id)?.share_token, null)
    const listed = await fetchTrips(request)
    assert.equal(listed.ok, true)
    if (listed.ok) {
      assert.equal(listed.data.find((item) => item.id === duplicated.data.id)?.placesCount, 4)
    }
  }

  driver.nextWriteError = new Error('duplicate failed')
  const failed = await duplicateTrip(created.trip.id, request)
  assert.equal(failed.ok, false)
})

void test('SqliteTripStoreDriver.duplicateTripRow runs BEGIN IMMEDIATE / ROLLBACK when withTransaction is absent', async () => {
  const { SqliteTripStoreDriver } = await import('../server/src/trips/driver-sqlite.js')
  const statements: string[] = []
  const driver = new SqliteTripStoreDriver({
    run: async (sql: string) => {
      statements.push(sql.trim())
      if (sql.startsWith('SELECT id, title, start_date')) {
        return {
          rows: [{ id: 'src', title: '源', start_date: '2026-10-02', end_date: '2026-10-03' }],
          rowsAffected: 0,
        }
      }
      if (sql.startsWith('SELECT id, idx, date')) {
        throw new Error('simulated mid-duplicate failure')
      }
      return { rows: [], rowsAffected: 1 }
    },
    close: async () => {},
  })
  await assert.rejects(
    () => driver.duplicateTripRow('src', 'copy', '源（副本）', '2026-10-01T00:00:00.000Z'),
    /simulated mid-duplicate failure/,
  )
  assert.equal(statements[0], 'BEGIN IMMEDIATE')
  assert.equal(statements[statements.length - 1], 'ROLLBACK')
})
