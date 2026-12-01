const assert = require('node:assert/strict')
const { mkdtemp, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { test } = require('node:test')
const { tsImport } = require('tsx/esm/api')
const { openApp } = require('../helpers/vite-app.cjs')

function todayIsoLocal() {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

test('home quick tags, tabs/bookmarks, duplicate, cover picker, status badges, and place counts', async (t) => {
  const [{ createApp }, { createSqliteTripRepository }] = await Promise.all([
    tsImport('../../server/src/app.ts', __filename),
    tsImport('../../server/src/trips/factory.ts', __filename),
  ])
  const dir = await mkdtemp(join(tmpdir(), 'home-library-'))
  const databaseUrl = `file:${join(dir, 'trips.db')}`
  t.after(() => rm(dir, { recursive: true, force: true }))

  const today = todayIsoLocal()
  const store = await createSqliteTripRepository(databaseUrl)
  try {
    await store.db.run(
      `INSERT INTO trips (id, title, start_date, end_date, is_pinned, created_at, updated_at)
       VALUES ('ongoing', '成都美食慢游', ?, ?, 1, '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z'),
              ('ended', '川西自驾环线', '2025-05-01', '2025-05-07', 0, '2026-09-02T00:00:00.000Z', '2026-09-02T00:00:00.000Z')`,
      [today, today],
    )
    await store.db.run(
      "INSERT INTO days (id, trip_id, idx, date) VALUES ('d-ongoing', 'ongoing', 0, ?)",
      [today],
    )
    await store.db.run(
      "INSERT INTO items (id, trip_id, day_id, item_order, type, title) VALUES ('i-1', 'ongoing', 'd-ongoing', 0, 'food', '火锅'), ('i-2', 'ongoing', 'd-ongoing', 1, 'attraction', '人民公园')",
    )
  } finally {
    await store.close()
  }

  const backend = await createApp({ databaseUrl })
  const { page, close } = await openApp({
    entry: '/?view=trips',
    amapConfig404: true,
    setup: async ({ page }) => {
      await page.route('**/api/trips**', async (route) => {
        const request = route.request()
        const { pathname } = new URL(request.url())
        if (pathname.endsWith('/events')) return route.abort()
        const response = await backend.request(pathname, {
          method: request.method(),
          headers: request.headers(),
          body: request.postData(),
        })
        await route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: await response.text(),
        })
      })
    },
  })
  t.after(close)

  // 1. AI Quick Tags inside #trip-intake-form populate without auto-submitting or clobbering custom text.
  let intakeCalls = 0
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/api/trips/intake') intakeCalls += 1
  })
  const intakeForm = page.locator('#trip-intake-form')
  const intakeInput = page.locator('#trip-intake-input')
  await intakeForm.getByRole('button', { name: '成都5天美食慢节奏', exact: true }).click()
  assert.equal(await intakeInput.inputValue(), '成都5天美食慢节奏')
  assert.equal(intakeCalls, 0)

  await intakeForm.getByRole('button', { name: '川西自驾7天', exact: true }).click()
  assert.equal(await intakeInput.inputValue(), '川西自驾7天')

  await intakeInput.fill('自定义想去新疆10天')
  await intakeForm.getByRole('button', { name: '云南大理丽江环线', exact: true }).click()
  assert.equal(await intakeInput.inputValue(), '自定义想去新疆10天')
  assert.equal(intakeCalls, 0)

  // 2. Status badges (进行中 / 已结束), placesCount, and Trip Covers render on cards.
  const ongoingCard = page.locator('#trip-list > [data-trip-id="ongoing"]')
  const endedCard = page.locator('#trip-list > [data-trip-id="ended"]')
  await ongoingCard.getByText('进行中', { exact: true }).waitFor()
  await ongoingCard.locator('[data-trip-places-count="2"]').waitFor()
  await endedCard.getByText('已结束', { exact: true }).waitFor()
  assert.equal(await endedCard.locator('[data-trip-places-count]').count(), 0)
  assert.equal(
    await ongoingCard.locator('[data-trip-cover]').getAttribute('data-cover-id'),
    'preset:chengdu',
  )
  assert.equal(
    await endedCard.locator('[data-trip-cover]').getAttribute('data-cover-id'),
    'preset:west-sichuan',
  )

  // 3. Bookmark toggle & "我的计划" / "我的收藏" tabs.
  const bookmarkBtn = endedCard.locator('[data-action="bookmark"]')
  await bookmarkBtn.click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('#trip-list > [data-trip-id="ended"] [data-action="bookmark"]')
        ?.getAttribute('aria-pressed') === 'true',
  )

  await page.getByRole('tab', { name: '我的收藏' }).click()
  await endedCard.waitFor({ state: 'visible' })
  assert.equal(await ongoingCard.count(), 0)

  await page.reload()
  await page.getByRole('tab', { name: '我的收藏' }).click()
  await endedCard.waitFor({ state: 'visible' })

  await endedCard.locator('[data-action="bookmark"]').click()
  await page.locator('#trip-bookmarks-empty').waitFor()
  await page.getByRole('tab', { name: '我的计划' }).click()
  await ongoingCard.waitFor()
  await endedCard.waitFor()

  // 4. Custom cover picker dialog (role="dialog") saves via PATCH /api/trips/:id and persists.
  await endedCard.locator('[data-action="change-cover"]').click()
  const coverDialog = page.getByRole('dialog', { name: /更换封面/ })
  await coverDialog.waitFor({ state: 'visible' })
  await coverDialog.getByRole('button', { name: /碧海蓝湾/ }).click()
  await coverDialog.waitFor({ state: 'hidden' })
  assert.equal(
    await endedCard.locator('[data-trip-cover]').getAttribute('data-cover-id'),
    'preset:coast',
  )

  await page.reload()
  assert.equal(
    await endedCard.locator('[data-trip-cover]').getAttribute('data-cover-id'),
    'preset:coast',
  )

  // Resetting cover restores keyword-matched cover.
  await endedCard.locator('[data-action="change-cover"]').click()
  await coverDialog.waitFor({ state: 'visible' })
  await coverDialog.getByRole('button', { name: '恢复自动匹配', exact: true }).click()
  await coverDialog.waitFor({ state: 'hidden' })
  assert.equal(
    await endedCard.locator('[data-trip-cover]').getAttribute('data-cover-id'),
    'preset:west-sichuan',
  )

  // 5. Duplicate trip ("复制") from 我的收藏 switches back to 我的计划 so the unbookmarked copy is visible,
  // preserves cover & placesCount, clears isPinned, and persists.
  await endedCard.locator('[data-action="bookmark"]').click()
  await page.getByRole('tab', { name: '我的收藏' }).click()
  await endedCard.waitFor({ state: 'visible' })
  await endedCard.locator('[data-action="duplicate"]').click()
  await page.waitForFunction(
    () => document.querySelector('#trip-tab-all')?.getAttribute('aria-selected') === 'true',
  )
  const endedCopyCard = page.locator('#trip-list > li').filter({ hasText: '川西自驾环线（副本）' })
  await endedCopyCard.waitFor({ state: 'visible' })

  // Duplicate ongoing trip (2 places, pinned) from 我的计划.
  await ongoingCard.locator('[data-action="duplicate"]').click()
  const copyCard = page.locator('#trip-list > li').filter({ hasText: '成都美食慢游（副本）' })
  await copyCard.waitFor({ state: 'visible' })
  assert.equal(await copyCard.getByText('已置顶', { exact: true }).count(), 0)
  await copyCard.locator('[data-trip-places-count="2"]').waitFor()
  await page.reload()
  await page
    .locator('#trip-list > li')
    .filter({ hasText: '成都美食慢游（副本）' })
    .waitFor({ state: 'visible' })

  // 6. Cover picker failure keeps dialog open and displays error inside the dialog.
  await page.route('**/api/trips/*', async (route) => {
    if (route.request().method() === 'PATCH') {
      return route.fulfill({
        status: 500,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ error: '封面保存模拟失败' }),
      })
    }
    return route.fallback()
  })
  await endedCard.locator('[data-action="change-cover"]').click()
  await coverDialog.waitFor({ state: 'visible' })
  await coverDialog.getByRole('button', { name: /碧海蓝湾/ }).click()
  await coverDialog.locator('#trip-cover-error').waitFor({ state: 'visible' })
  assert.match(await coverDialog.locator('#trip-cover-error').textContent(), /封面保存模拟失败/)
  assert.equal(await coverDialog.isVisible(), true)
})
