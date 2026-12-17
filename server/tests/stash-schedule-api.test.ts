import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RecommendationsApiSnapshot, TripCanvas } from '@hailar/domain'
import { createApp } from '../src/app.js'
import { createSqliteDatabase } from '../src/db/driver.js'
import { TripEventHub, type TripEvent } from '../src/trip-events/hub.js'

function post(body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }
}

void test('manual scheduling rolls back late failed writes, preserves authored candidates, and consumes once', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'manual-stash-'))
  const databaseUrl = join(dir, 'test.db')
  const events = new TripEventHub()
  const app = await createApp({ databaseUrl, tripEvents: events })
  const db = createSqliteDatabase(databaseUrl)
  try {
    for (const id of ['own', 'foreign']) {
      await db.run('INSERT INTO trips (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)', [
        id,
        id,
        '2026-10-01',
        '2026-10-01',
      ])
      await db.run('INSERT INTO days (id, trip_id, idx) VALUES (?, ?, 0)', [id + '-day', id])
    }
    for (const [index, id] of ['first', 'last'].entries()) {
      const res = await app.request(
        '/api/trips/own/items',
        post({
          dayId: 'own-day',
          title: id,
          poi: { name: id, lat: 49 + index, lng: 119.7 },
        }),
      )
      assert.equal(res.status, 201)
    }

    await db.run(
      'INSERT INTO stash (id, trip_id, poi, added_at, title, note) VALUES (?, ?, ?, ?, ?, ?)',
      ['text', 'own', 'null', '2026-10-01', '文字候选', '保留备注'],
    )
    const timeline = async () =>
      (await (await app.request('/api/trips/own/canvas')).json()) as TripCanvas
    const stash = async () =>
      (
        (await (
          await app.request('/api/trips/own/recommendations')
        ).json()) as RecommendationsApiSnapshot
      ).stash
    const history = async () =>
      ((await (await app.request('/api/trips/own/messages')).json()) as { messages: unknown[] })
        .messages
    const before = await timeline()
    const historyBefore = await history()
    const updates: TripEvent[] = []
    const unsubscribe = events.subscribe('own', (event) => updates.push(event))
    try {
      const schedule = (dayId: string) =>
        app.request('/api/trips/own/stash/text/schedule', post({ dayId, index: 1 }))
      assert.equal((await schedule('foreign-day')).status, 404)
      assert.equal(
        (
          await app.request(
            '/api/trips/foreign/stash/text/schedule',
            post({ dayId: 'foreign-day' }),
          )
        ).status,
        404,
      )

      for (const [operation, table] of [
        ['INSERT', 'legs'],
        ['DELETE', 'stash'],
      ]) {
        // Both the route rewrite and final candidate consumption can fail after
        // the ActivityItem and its order were already written.
        await db.run(
          `CREATE TRIGGER fail_schedule BEFORE ${operation} ON ${table} BEGIN SELECT RAISE(ABORT, 'fixture rollback'); END`,
        )
        assert.equal((await schedule('own-day')).status, 500)
        assert.deepEqual(await timeline(), before)
        assert.deepEqual(
          (await stash()).map(({ id }) => id),
          ['text'],
        )
        assert.deepEqual(await history(), historyBefore)
        assert.deepEqual(updates, [])
        await db.run('DROP TRIGGER fail_schedule')
      }

      const responses = await Promise.all([schedule('own-day'), schedule('own-day')])
      assert.deepEqual(responses.map((response) => response.status).sort(), [201, 404])
      const items = (await timeline()).days[0]?.items
      assert.deepEqual(
        items?.map(({ title }) => title),
        ['first', '文字候选', 'last'],
      )
      assert.equal(items?.[1]?.note, '保留备注')
      assert.equal(items?.[1]?.poi, null)
      assert.equal(items?.[1]?.pending, false)
      assert.deepEqual(await stash(), [])
      assert.equal((await history()).length, historyBefore.length + 1)
      assert.deepEqual(
        updates.map(({ kind, reason }) => [kind, reason]),
        [
          ['canvas', 'stash_deleted'],
          ['chat', 'manual_edit'],
        ],
      )

      const poi = {
        id: 'fixture-poi',
        amapId: 'fixture-provider',
        name: '原始地点',
        lat: 49.2,
        lng: 119.8,
        address: '原始地址',
        type: 'attraction',
        category: '景点',
        rating: 4,
        region: '测试区域',
        introSummary: '测试说明',
        images: [{ url: 'https://example.test/photo.jpg', caption: '候选图片' }],
      }
      await db.run(
        'INSERT INTO stash (id, trip_id, poi, added_at, title, note) VALUES (?, ?, ?, ?, ?, ?)',
        ['photo', 'own', JSON.stringify(poi), '2026-10-01', '自定义地点', '自定义备注'],
      )
      const photo = await app.request(
        '/api/trips/own/stash/photo/schedule',
        post({ dayId: 'own-day', index: 0 }),
      )
      assert.equal(photo.status, 201)
      const saved = (await timeline()).days[0]?.items[0]
      assert.equal(saved?.title, '自定义地点')
      assert.equal(saved?.note, '自定义备注')
      assert.equal(saved?.poi?.amapId, 'fixture-provider')
      assert.deepEqual(saved?.images, poi.images)
    } finally {
      unsubscribe()
    }
  } finally {
    await db.close()
    await rm(dir, { recursive: true, force: true })
  }
})
