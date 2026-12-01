import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createApp } from '../server/src/app.js'
import { createSqliteTripRepository } from '../server/src/trips/factory.js'
import { MemoryTripStoreDriver } from '../server/src/trips/driver-memory.js'
import { TripRepository } from '../server/src/trips/repository.js'
import { resolveTripCover, TRIP_COVER_PRESETS } from '../src/domain/tripCovers'
import { deriveTripDisplayStatus, renameTrip, updateTripCover } from '../src/domain/tripList'

void test('resolveTripCover deterministically matches destination/title keywords, falls back to default, and honors explicit coverImage', () => {
  assert.ok(TRIP_COVER_PRESETS.length >= 6)
  assert.ok(
    TRIP_COVER_PRESETS.every(
      (preset) => preset.id.length <= 50 && preset.imageUrl.startsWith('data:image/svg+xml'),
    ),
  )

  const chengdu = resolveTripCover({ title: '成都5天美食慢节奏' })
  assert.equal(chengdu.id, 'preset:chengdu')
  assert.equal(chengdu.isCustom, false)

  const westSichuan = resolveTripCover({ title: '川西自驾7天' })
  assert.equal(westSichuan.id, 'preset:west-sichuan')

  const yunnan = resolveTripCover({ title: '云南大理丽江环线' })
  assert.equal(yunnan.id, 'preset:yunnan')

  const fromDestination = resolveTripCover({ title: '周末闲逛', destination: '呼伦贝尔' })
  assert.equal(fromDestination.id, 'preset:hulunbeier')

  const fallback = resolveTripCover({ title: '未知小城随心游' })
  assert.equal(fallback.id, 'preset:default')
  assert.equal(fallback.isCustom, false)

  const customPreset = resolveTripCover({ title: '成都5天', coverImage: 'preset:coast' })
  assert.equal(customPreset.id, 'preset:coast')
  assert.equal(customPreset.isCustom, true)

  const customUrl = resolveTripCover({ title: '成都5天', coverImage: '/covers/source.jpg' })
  assert.equal(customUrl.imageUrl, '/covers/source.jpg')
  assert.equal(customUrl.isCustom, true)
})

void test('PATCH /api/trips/:id persists and resets coverImage, validates length/type, and preserves cover_image on create/rename', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'trip-covers-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'trips.db')

  const store = await createSqliteTripRepository(dbPath)
  t.after(() => store.close())
  const app = await createApp({ tripRepository: store.repository })
  const request = (path: string, init?: RequestInit) => app.request(path, init)

  const created = await store.repository.create({
    title: '成都慢游',
    startDate: '2026-10-02',
    endDate: '2026-10-05',
  })
  assert.equal(created.ok, true)
  if (!created.ok) return
  assert.equal(Object.hasOwn(created.trip, 'coverImage'), false)

  const invalidType = await request(`/api/trips/${created.trip.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ coverImage: 42 }),
  })
  assert.equal(invalidType.status, 400)

  const tooLong = await request(`/api/trips/${created.trip.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ coverImage: 'a'.repeat(501) }),
  })
  assert.equal(tooLong.status, 400)

  for (const invalidCover of [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    '//evil.com/cover.jpg',
    'vbscript:msgbox(1)',
    'preset:Invalid_Preset',
    'https://',
  ]) {
    const invalidScheme = await request(`/api/trips/${created.trip.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ coverImage: invalidCover }),
    })
    assert.equal(invalidScheme.status, 400, `expected 400 for coverImage=${invalidCover}`)
  }

  for (const validCover of [
    '/covers/source.jpg',
    'https://example.com/cover.jpg',
    'data:image/png;base64,iVBORw0KGgo=',
  ]) {
    const okCover = await updateTripCover(created.trip.id, validCover, request)
    assert.equal(okCover.ok, true, `expected 200 for coverImage=${validCover}`)
  }

  const updated = await updateTripCover(created.trip.id, 'preset:yunnan', request)
  assert.equal(updated.ok, true)
  if (!updated.ok) return
  assert.equal(updated.data.coverImage, 'preset:yunnan')
  assert.equal(updated.data.title, '成都慢游')

  // Unrelated rename preserves coverImage.
  const renamed = await renameTrip(created.trip.id, '成都改名', request)
  assert.equal(renamed.ok, true)
  if (renamed.ok) assert.equal(renamed.data.coverImage, 'preset:yunnan')

  // Empty string resets coverImage back to null / omitted.
  const reset = await updateTripCover(created.trip.id, '', request)
  assert.equal(reset.ok, true)
  if (reset.ok) assert.equal(Object.hasOwn(reset.data, 'coverImage'), false)

  const dbRow = await store.db.run('SELECT cover_image FROM trips WHERE id = ?', [created.trip.id])
  assert.equal(dbRow.rows[0]?.cover_image, null)
})

void test('MemoryTripStoreDriver persists and resets coverImage via PATCH', async () => {
  const repo = new TripRepository(new MemoryTripStoreDriver())
  const app = await createApp({ tripRepository: repo })
  const request = (path: string, init?: RequestInit) => app.request(path, init)
  const created = await repo.create({
    title: '内存行程',
    startDate: '2026-10-02',
    endDate: '2026-10-04',
  })
  assert.equal(created.ok, true)
  if (!created.ok) return

  const set = await updateTripCover(created.trip.id, 'preset:coast', request)
  assert.equal(set.ok, true)
  if (set.ok) assert.equal(set.data.coverImage, 'preset:coast')

  const reset = await updateTripCover(created.trip.id, '', request)
  assert.equal(reset.ok, true)
  if (reset.ok) assert.equal(Object.hasOwn(reset.data, 'coverImage'), false)
})

void test('deriveTripDisplayStatus computes 进行中, 已结束, explicit status, or null', () => {
  assert.equal(
    deriveTripDisplayStatus({ startDate: '2026-11-30', endDate: '2026-12-03' }, '2026-12-01'),
    '进行中',
  )
  assert.equal(
    deriveTripDisplayStatus({ startDate: '2026-12-01', endDate: '2026-12-01' }, '2026-12-01'),
    '进行中',
  )
  assert.equal(
    deriveTripDisplayStatus({ startDate: '2026-10-01', endDate: '2026-10-05' }, '2026-12-01'),
    '已结束',
  )
  assert.equal(
    deriveTripDisplayStatus({ startDate: '2026-12-10', endDate: '2026-12-15' }, '2026-12-01'),
    null,
  )
  assert.equal(deriveTripDisplayStatus({ startDate: '', endDate: '' }, '2026-12-01'), null)
  assert.equal(
    deriveTripDisplayStatus(
      { startDate: '2026-10-01', endDate: '2026-10-05', status: '自定义状态' },
      '2026-12-01',
    ),
    '自定义状态',
  )
})
