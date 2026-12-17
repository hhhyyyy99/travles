const assert = require('node:assert/strict')
const { test } = require('node:test')
const { openApp } = require('../helpers/vite-app.cjs')

const A = 'trip-a'
const B = 'trip-b'
const base = {
  startDate: '2026-10-02',
  endDate: '2026-10-02',
  days: 1,
  nights: 0,
  createdAt: '2026-09-12T00:00:00.000Z',
  updatedAt: '2026-09-12T00:00:00.000Z',
}
const trips = [
  { ...base, id: A, title: '行程甲' },
  { ...base, id: B, title: '行程乙' },
]
const day = { id: 'day-a', index: 0, date: base.startDate, theme: '旧主题', color: '', items: [] }
const knownDay = () => ({ ...day })
const json = (route, status, body, headers = {}) => route.fulfill({ status, json: body, headers })

const init = `
window.__printSnapshots = [];
window.print = () => window.__printSnapshots.push(document.querySelector('#print-itinerary')?.textContent);
window.__tripSources = [];
window.EventSource = class extends EventTarget {
  constructor(url) { super(); this.url = url; window.__tripSources.push(this); }
  close() {}
};
`

async function setupApi(page, onCanvas, onTheme, extra) {
  await page.route('**/api/trips', (route) => json(route, 200, { trips }))
  await page.route('**/api/trips/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    const trip = trips.find(({ id }) => path.startsWith(`/api/trips/${id}/`))
    if (extra && (await extra(route, path))) return
    if (trip && path.endsWith('/canvas')) return onCanvas(route, trip)
    if (trip && path.endsWith('/days/day-a') && onTheme) return onTheme(route)
    if (path.endsWith('/messages')) return json(route, 200, { messages: [] })
    if (path.endsWith('/notes')) return json(route, 200, { notes: [] })
    if (path.endsWith('/checklist')) return json(route, 200, { items: [] })
    if (path.endsWith('/recommendations')) {
      return json(route, 200, { recommendations: [], stash: [], favorites: [] })
    }
    return json(route, 404, { error: '未识别请求' })
  })
}

function canvas(trip, days = []) {
  return { trip, days, legs: [] }
}

function emitInvalidation(page, revision) {
  return page.evaluate(
    ({ tripId, revision }) => {
      for (const source of window.__tripSources) {
        if (!source.url.includes(tripId)) continue
        source.dispatchEvent(
          new MessageEvent('trip.updated', {
            data: JSON.stringify({
              id: String(revision),
              tripId,
              kind: 'canvas',
              revision,
              reason: 'day_updated',
            }),
          }),
        )
      }
    },
    { tripId: A, revision },
  )
}

test(
  'leaving trip A cancels its pending print; trip B prints only its own DOM',
  { timeout: 20000 },
  async (t) => {
    let hold = null
    const app = await openApp({
      init,
      entry: `/?view=workbench&trip=${A}`,
      setup: ({ page }) =>
        setupApi(page, async (route, trip) => {
          const pending = trip.id === A ? hold : null
          if (pending) {
            hold = null
            pending.started.resolve()
            await pending.release.promise
            return json(route, 200, canvas(trip), { 'x-test-snapshot': 'late-a' })
          }
          return json(route, 200, canvas(trip))
        }),
    })
    t.after(app.close)
    const { page } = app
    // The initial preload has settled before the print-only request is blocked.
    await page.locator('#print-itinerary').getByText('暂无清单。').waitFor({ state: 'attached' })
    const delayed = { started: Promise.withResolvers(), release: Promise.withResolvers() }
    hold = delayed
    await page.locator('#workbench-print').click()
    const latePrint = page.waitForResponse(
      (response) => response.headers()['x-test-snapshot'] === 'late-a',
    )
    try {
      await delayed.started.promise
      await page.locator('#workbench-back').click()
      await page.locator(`[data-trip-id="${B}"]`).getByText('行程乙', { exact: true }).click()
      await page.locator('#workbench-trip-title').filter({ hasText: '行程乙' }).waitFor()
    } finally {
      delayed.release.resolve()
    }
    await (await latePrint).finished()
    await page.locator('#workbench-print').click()
    await page.waitForFunction(() => window.__printSnapshots.length > 0)
    const captured = await page.evaluate(() => window.__printSnapshots)
    assert.equal(captured.length, 1)
    assert.match(captured[0], /行程乙/)
    assert.doesNotMatch(captured[0], /行程甲/)
  },
)

test(
  'a superseded SSE response and later storage failure do not overwrite a committed canvas',
  { timeout: 20000 },
  async (t) => {
    let theme = day.theme
    let hold = null
    let fail = false
    const app = await openApp({
      init,
      entry: `/?view=workbench&trip=${A}`,
      setup: ({ page }) =>
        setupApi(
          page,
          async (route, trip) => {
            const current = canvas(trip, [{ ...knownDay(), theme }])
            if (hold) {
              const pending = hold
              hold = null
              pending.started.resolve()
              await pending.release.promise
              return json(route, 200, current, { 'x-test-snapshot': 'old' })
            }
            if (fail) return json(route, 503, { error: '暂不可用' })
            return json(route, 200, current)
          },
          (route) => {
            theme = route.request().postDataJSON().theme
            return json(route, 200, { day: { ...knownDay(), theme } })
          },
        ),
    })
    t.after(app.close)
    const { page } = app
    await page.locator('#print-itinerary').getByText('暂无清单。').waitFor({ state: 'attached' })
    const delayed = { started: Promise.withResolvers(), release: Promise.withResolvers() }
    hold = delayed
    const old = page.waitForResponse((response) => response.headers()['x-test-snapshot'] === 'old')
    await emitInvalidation(page, 1)
    try {
      await delayed.started.promise
      const dayColumn = page.locator('[data-canvas-day="day-a"]')
      await dayColumn.locator('[data-action="edit-theme"]').click()
      const themeInput = dayColumn.locator('[data-input="theme-edit"]')
      await themeInput.fill('已提交的新主题')
      const saved = page.waitForResponse((response) => response.request().method() === 'PATCH')
      await themeInput.press('Enter')
      assert.equal((await saved).status(), 200)
    } finally {
      delayed.release.resolve()
    }
    await (await old).finished()
    const dayColumn = page.locator('[data-canvas-day="day-a"]')
    await dayColumn.getByText('已提交的新主题', { exact: true }).waitFor()
    fail = true
    const failed = page.waitForResponse(
      (response) => response.url().endsWith('/canvas') && response.status() === 503,
    )
    await emitInvalidation(page, 2)
    await (await failed).finished()
    await page.locator('[data-workbench-syncing]').waitFor({ state: 'detached' })
    assert.match(await dayColumn.textContent(), /已提交的新主题/)
    assert.doesNotMatch(await dayColumn.textContent(), /旧主题/)
  },
)

test('print keeps the newer accepted canvas and cached auxiliary data, not an older response', async (t) => {
  let theme = day.theme
  let auxiliaryMode = 'loaded'
  let hold = null
  const app = await openApp({
    init,
    entry: `/?view=workbench&trip=${A}`,
    setup: ({ page }) =>
      setupApi(
        page,
        async (route, trip) => {
          const snapshot = canvas(trip, [{ ...knownDay(), theme }])
          const pending = hold
          hold = null
          if (pending) {
            pending.started.resolve()
            await pending.release.promise
          }
          return json(route, 200, snapshot)
        },
        undefined,
        async (route, path) => {
          const kind = path.split('/').at(-1)
          if (kind !== 'notes' && kind !== 'checklist') return false
          if (auxiliaryMode === 'failed') {
            await json(route, 503, { error: '暂不可用' })
          } else {
            const loaded = auxiliaryMode === 'loaded'
            await json(
              route,
              200,
              kind === 'notes'
                ? {
                    notes: loaded
                      ? [{ id: 'n1', content: '已加载便签', createdAt: '', updatedAt: '' }]
                      : [],
                  }
                : { items: loaded ? [{ id: 'c1', content: '已加载清单', done: false }] : [] },
            )
          }
          return true
        },
      ),
  })
  t.after(app.close)
  const { page } = app
  await page.locator('#print-itinerary').getByText('已加载便签').waitFor({ state: 'attached' })
  auxiliaryMode = 'failed'
  const delayed = { started: Promise.withResolvers(), release: Promise.withResolvers() }
  hold = delayed
  await page.locator('#workbench-print').click()
  try {
    await delayed.started.promise
    theme = '已确认新主题'
    await emitInvalidation(page, 1)
    await page.locator('[data-canvas-day="day-a"]').getByText(theme, { exact: true }).waitFor()
  } finally {
    delayed.release.resolve()
  }
  await page.waitForFunction(() => window.__printSnapshots.length === 1)
  const [printed] = await page.evaluate(() => window.__printSnapshots)
  assert.match(printed, /已确认新主题/)
  assert.doesNotMatch(printed, /旧主题/)
  assert.match(printed, /已加载便签/)
  assert.match(printed, /已加载清单/)
  assert.match(printed, /便签刷新失败/)
  assert.match(printed, /清单刷新失败/)

  auxiliaryMode = 'empty'
  await page.locator('#workbench-print').click()
  await page.waitForFunction(() => window.__printSnapshots.length === 2)
  const [, empty] = await page.evaluate(() => window.__printSnapshots)
  assert.match(empty, /暂无便签。/)
  assert.match(empty, /暂无清单。/)
  assert.doesNotMatch(empty, /已加载|刷新失败/)
})

test('print during a failing write excludes the optimistic card', async (t) => {
  const saving = Promise.withResolvers()
  const release = Promise.withResolvers()
  const app = await openApp({
    init,
    entry: `/?view=workbench&trip=${A}`,
    setup: ({ page }) =>
      setupApi(
        page,
        (route, trip) => json(route, 200, canvas(trip, [knownDay()])),
        undefined,
        async (route, path) => {
          if (!path.endsWith('/items') || route.request().method() !== 'POST') return false
          saving.resolve()
          await release.promise
          await json(route, 503, { error: '保存失败' })
          return true
        },
      ),
  })
  t.after(app.close)
  const { page } = app
  await page.locator('#print-itinerary').getByText('暂无清单。').waitFor({ state: 'attached' })
  await page.locator('[data-action="add-card"][data-day-id="day-a"]').click()
  const dialog = page.locator('[data-add-card-dialog]')
  await dialog.locator('[data-add-title]').fill('未落库的临时卡片')
  await dialog.locator('[data-action="add-confirm"]').click()
  try {
    await saving.promise
    await page.locator('[data-canvas-card^="pending-add"]').waitFor()
    await page.locator('#workbench-print').click()
    await page.waitForFunction(() => window.__printSnapshots.length === 1)
    const [printed] = await page.evaluate(() => window.__printSnapshots)
    assert.doesNotMatch(printed, /未落库的临时卡片/)
    assert.match(printed, /保留上次已加载内容/)
  } finally {
    release.resolve()
  }
  await page.locator('[data-canvas-card^="pending-add"]').waitFor({ state: 'detached' })
})

for (const resultOrder of ['lost', 'failure-first', 'success-first']) {
  test(`schedule reconciles the saved list and canvas without SSE: ${resultOrder}`, async (t) => {
    const candidates = ['x', 'y'].map((id) => {
      const title = `候选 ${id}`
      return { id, title, note: '', poi: null, images: [], origin: 'recommend', addedAt: '' }
    })
    const persisted = []
    let stash = candidates
    const pending = Object.fromEntries(
      candidates.map(({ id }) => [
        id,
        {
          started: Promise.withResolvers(),
          release: Promise.withResolvers(),
        },
      ]),
    )
    const app = await openApp({
      init,
      entry: `/?view=workbench&trip=${A}`,
      setup: ({ page }) =>
        setupApi(
          page,
          (route, trip) => json(route, 200, canvas(trip, [{ ...knownDay(), items: persisted }])),
          undefined,
          async (route, path) => {
            if (path.endsWith('/recommendations')) {
              await json(route, 200, { recommendations: [], stash, favorites: [] })
              return true
            }
            if (path.endsWith('/legs/refresh')) {
              await json(route, 200, { legs: [] })
              return true
            }
            const match = /\/stash\/([^/]+)\/schedule$/.exec(path)
            if (!match) return false
            const id = match[1]
            pending[id].started.resolve()
            await pending[id].release.promise
            if (id === 'y') {
              await json(route, 409, { error: '候选未写入' })
              return true
            }
            const item = {
              id: 'real-x',
              dayId: day.id,
              order: 0,
              type: 'other',
              title: '候选 x',
              note: '',
              poi: null,
              images: [],
              pending: false,
            }
            persisted.push(item)
            stash = stash.filter((entry) => entry.id !== id)
            if (resultOrder === 'lost') await route.abort()
            else await json(route, 201, { item, legs: [] })
            return true
          },
        ),
    })
    t.after(app.close)
    const { page } = app
    await page.locator('[data-action="map-stash-toggle"]').click()
    const x = page.locator('[data-stash-item="x"]')
    const y = page.locator('[data-stash-item="y"]')
    const temp = page.locator('[data-canvas-card^="pending-stash"]')
    try {
      await x.locator('[data-action="stash-schedule"]').click()
      await pending.x.started.promise
      if (resultOrder !== 'lost') {
        await y.locator('[data-action="stash-schedule"]').click()
        await pending.y.started.promise
        await temp.nth(1).waitFor()
      }
      if (resultOrder === 'failure-first') {
        pending.y.release.resolve()
        await temp.nth(1).waitFor({ state: 'detached' })
      } else if (resultOrder === 'success-first') {
        pending.x.release.resolve()
        await page.locator('[data-canvas-card="real-x"]').waitFor()
      }
    } finally {
      pending.x.release.resolve()
      pending.y.release.resolve()
    }
    await page.locator('[data-canvas-card="real-x"]').waitFor()
    await x.waitFor({ state: 'detached' })
    await y.waitFor()
    assert.equal(await temp.count(), 0)
    assert.equal(await page.locator('[data-canvas-card]').count(), 1)
  })
}
