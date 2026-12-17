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

async function setupApi(page, onCanvas, onTheme) {
  await page.route('**/api/trips', (route) => json(route, 200, { trips }))
  await page.route('**/api/trips/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    const trip = trips.find(({ id }) => path.startsWith(`/api/trips/${id}/`))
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
