// Spec #9 Ticket #7 — Workbench polish E2E browser tests:
// 1. 5 distinct activity item category icons & colors (Canvas + List)
// 2. Geographic Reality Check UI in ChatPanel (amap / itinerary / model + 预估)
// 3. Active day route & marker highlight vs inactive dimming (dropdown + card click)
// 4. Bottom drawer height pointer drag-resize & keyboard ArrowUp/ArrowDown (clamped 160..480)
// 5. Independent Stash map marker toggle + one-click scheduling text-only Stash to any day + Stash drag-drop onto canvas
// 6. No-AMap-key graceful degradation in AddCardDialog & MapPanel
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { openApp } = require('../helpers/vite-app.cjs')

const TRIP_ID = 'trip-workbench-polish'

const tripPayload = {
  id: TRIP_ID,
  title: '工作台打磨行程',
  startDate: '2026-10-02',
  endDate: '2026-10-03',
  days: 2,
  nights: 1,
  createdAt: '2026-09-12T00:00:00.000Z',
  updatedAt: '2026-09-12T00:00:00.000Z',
}

const recAttraction = {
  id: 'poi-rec-1',
  amapId: 'B-rec-1',
  name: '白桦林景区',
  lat: 49.55,
  lng: 120.12,
  category: '景点',
  type: 'attraction',
  region: '额尔古纳',
  rating: 4.8,
  introSummary: '秋日白桦林摄影圣地',
  address: '额尔古纳市北',
  images: [],
}

const stashPoi = {
  id: 'poi-stash-1',
  amapId: 'B-stash-1',
  name: '黑山头日落山坡',
  lat: 50.15,
  lng: 119.52,
  category: '景点',
  type: 'attraction',
  region: '黑山头',
  rating: 4.9,
  introSummary: '看日落的最佳位置',
  address: '黑山头镇西',
  images: [],
}

function buildState() {
  return {
    days: [
      {
        id: 'day-1',
        index: 0,
        date: '2026-10-02',
        theme: '海拉尔出发',
        color: '#c26d4f',
        items: [
          {
            id: 'item-attraction',
            dayId: 'day-1',
            order: 0,
            type: 'attraction',
            title: '莫尔格勒河',
            note: '',
            poi: {
              amapId: 'B1',
              name: '莫尔格勒河',
              lat: 49.4,
              lng: 119.8,
              category: '景点',
              rating: 4.7,
              introSummary: '',
            },
            images: [],
            pending: false,
          },
          {
            id: 'item-food',
            dayId: 'day-1',
            order: 1,
            type: 'food',
            title: '诺敏塔拉奶茶',
            note: '',
            poi: {
              amapId: 'B2',
              name: '诺敏塔拉奶茶',
              lat: 49.22,
              lng: 119.76,
              category: '餐饮',
              rating: 4.6,
              introSummary: '',
            },
            images: [],
            pending: false,
          },
          {
            id: 'item-traffic',
            dayId: 'day-1',
            order: 2,
            type: 'traffic',
            title: '自驾北上',
            note: '',
            poi: null,
            images: [],
            pending: false,
          },
          {
            id: 'item-stay',
            dayId: 'day-1',
            order: 3,
            type: 'stay',
            title: '额尔古纳民宿',
            note: '',
            poi: {
              amapId: 'B3',
              name: '额尔古纳民宿',
              lat: 50.24,
              lng: 120.18,
              category: '住宿',
              rating: 4.8,
              introSummary: '',
            },
            images: [],
            pending: false,
          },
          {
            id: 'item-other',
            dayId: 'day-1',
            order: 4,
            type: 'other',
            title: '备好防风外套',
            note: '',
            poi: null,
            images: [],
            pending: false,
          },
        ],
      },
      {
        id: 'day-2',
        index: 1,
        date: '2026-10-03',
        theme: '满洲里环线',
        color: '#3f7d5c',
        items: [
          {
            id: 'item-d2-a',
            dayId: 'day-2',
            order: 0,
            type: 'attraction',
            title: '呼伦湖',
            note: '',
            poi: {
              amapId: 'B4',
              name: '呼伦湖',
              lat: 49.0,
              lng: 117.4,
              category: '景点',
              rating: 4.6,
              introSummary: '',
            },
            images: [],
            pending: false,
          },
          {
            id: 'item-d2-b',
            dayId: 'day-2',
            order: 1,
            type: 'stay',
            title: '满洲里套娃酒店',
            note: '',
            poi: {
              amapId: 'B5',
              name: '满洲里套娃酒店',
              lat: 49.58,
              lng: 117.45,
              category: '住宿',
              rating: 4.5,
              introSummary: '',
            },
            images: [],
            pending: false,
          },
        ],
      },
    ],
    legs: [
      {
        id: 'leg-d1-1',
        fromItemId: 'item-attraction',
        toItemId: 'item-food',
        mode: 'drive',
        distanceKm: 25,
        durationMin: 30,
        polyline: [
          [119.8, 49.4],
          [119.76, 49.22],
        ],
      },
      {
        id: 'leg-d1-2',
        fromItemId: 'item-food',
        toItemId: 'item-stay',
        mode: 'drive',
        distanceKm: 120,
        durationMin: 110,
        polyline: [
          [119.76, 49.22],
          [120.18, 50.24],
        ],
      },
      {
        id: 'leg-d2-1',
        fromItemId: 'item-d2-a',
        toItemId: 'item-d2-b',
        mode: 'drive',
        distanceKm: 60,
        durationMin: 65,
        polyline: [
          [117.4, 49.0],
          [117.45, 49.58],
        ],
      },
    ],
    stash: [
      {
        id: 'stash-poi',
        poi: stashPoi,
        title: '黑山头日落山坡',
        origin: 'recommend',
        addedAt: '2026-09-12T00:00:00.000Z',
      },
      {
        id: 'stash-text',
        poi: null,
        title: '沿途买列巴',
        note: '老式面包房',
        origin: 'recommend',
        addedAt: '2026-09-12T00:00:00.000Z',
      },
    ],
    favorites: [],
    recommendations: [recAttraction],
  }
}

const chatHistory = [
  {
    id: 'msg-u-1',
    tripId: TRIP_ID,
    role: 'user',
    content: '帮我核验一下路程合理吗？',
    createdAt: '2026-09-12T01:00:00.000Z',
  },
  {
    id: 'msg-a-1',
    tripId: TRIP_ID,
    role: 'assistant',
    content: '已经为您核验了三段路程耗时。',
    createdAt: '2026-09-12T01:00:01.000Z',
    meta: {
      round: 'qa',
      geographicFactCheck: [
        { from: '海拉尔', to: '莫尔格勒河', durationMin: 45, source: 'amap', estimated: false },
        {
          from: '莫尔格勒河',
          to: '额尔古纳',
          durationMin: 110,
          source: 'itinerary',
          estimated: true,
        },
        { from: '额尔古纳', to: '满洲里', durationMin: 240, source: 'model', estimated: true },
      ],
    },
  },
]

function json(route, status, body) {
  return route.fulfill({
    status,
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}

async function openWorkbench({ searchResults = [recAttraction], stashTitle } = {}) {
  const state = buildState()
  if (stashTitle) state.stash[0].title = stashTitle
  let nextId = 1
  const createdItems = []
  const opened = await openApp({
    entry: `/?view=workbench&trip=${TRIP_ID}`,
    amapConfig404: true,
    setup: async ({ page }) => {
      await page.route('**/api/trips/**', async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        const path = url.pathname
        if (path.endsWith('/canvas')) {
          return json(route, 200, { trip: tripPayload, days: state.days, legs: state.legs })
        }
        if (path.endsWith('/messages')) {
          return json(route, 200, { messages: chatHistory })
        }
        if (path.endsWith('/recommendations/search')) {
          const query = url.searchParams.get('query') || ''
          const matches = typeof searchResults === 'function' ? searchResults(query) : searchResults
          return json(route, 200, { recommendations: matches, pois: matches })
        }
        if (path.endsWith('/recommendations')) {
          return json(route, 200, {
            recommendations: state.recommendations,
            pois: state.recommendations,
            stash: state.stash,
            favorites: state.favorites,
          })
        }
        if (path.endsWith('/favorites') && request.method() === 'POST') {
          const { poi } = request.postDataJSON()
          const favorite = { id: 'favorite-live', poi, createdAt: '2026-10-01T00:00:00Z' }
          state.favorites.push(favorite)
          return json(route, 201, { favorite })
        }
        if (path.includes('/stash/') && request.method() === 'DELETE') {
          const stashId = path.split('/').pop()
          state.stash = state.stash.filter((entry) => entry.id !== stashId)
          return json(route, 200, { ok: true })
        }
        const stashSchedule = /\/stash\/([^/]+)\/schedule$/.exec(path)
        if ((path.endsWith('/items') || stashSchedule) && request.method() === 'POST') {
          let body = request.postDataJSON()
          const day = state.days.find((candidate) => candidate.id === body.dayId)
          if (!day) return json(route, 404, { error: '日程不存在' })
          const stashId = stashSchedule && decodeURIComponent(stashSchedule[1])
          if (stashId) {
            const stash = state.stash.find((candidate) => candidate.id === stashId)
            if (!stash) return json(route, 404, { error: '待计划项不存在' })
            body = {
              ...body,
              type: stash.poi?.type ?? 'other',
              title: stash.title ?? stash.poi?.name,
              note: stash.note ?? stash.poi?.address ?? '',
              poi: stash.poi,
              images: stash.poi?.images ?? [],
            }
          }
          const item = {
            id: `item-created-${nextId++}`,
            dayId: body.dayId,
            order: body.index ?? day.items.length,
            type: body.type || 'other',
            title: body.title,
            note: body.note || '',
            poi: body.poi ?? null,
            images: body.images || [],
            pending: false,
          }
          createdItems.push(item)
          day.items.splice(item.order, 0, item)
          day.items.forEach((entry, idx) => {
            entry.order = idx
          })
          if (stashId) state.stash = state.stash.filter((entry) => entry.id !== stashId)
          return json(route, 201, { item, legs: state.legs })
        }
        return json(route, 404, { error: '未处理请求' })
      })
    },
  })
  return { ...opened, state, createdItems }
}

test('5 distinct activity item category icons and colors render on canvas and list views', async (t) => {
  const { page, close } = await openWorkbench()
  t.after(close)
  await page.locator('[data-canvas-card="item-attraction"]').waitFor()

  const types = ['attraction', 'food', 'traffic', 'stay', 'other']
  const badgeColors = new Set()
  const borderColors = new Set()
  for (const type of types) {
    const card = page.locator(`[data-canvas-card][data-card-type="${type}"]`).first()
    const badge = card.locator(`[data-card-type-badge="${type}"]`)
    await badge.waitFor()
    assert.equal(await badge.locator('svg').count(), 1)
    const styles = await card.evaluate((el, badgeSelector) => {
      const b = el.querySelector(badgeSelector)
      return {
        borderLeftColor: getComputedStyle(el).borderLeftColor,
        badgeBg: b ? getComputedStyle(b).backgroundColor : '',
      }
    }, `[data-card-type-badge="${type}"]`)
    borderColors.add(styles.borderLeftColor)
    badgeColors.add(styles.badgeBg)
  }
  assert.equal(borderColors.size, 5, 'all 5 item types have distinct computed border-left colors')
  assert.equal(badgeColors.size, 5, 'all 5 item types have distinct computed badge colors')

  await page.locator('[data-action="view-list"]').click()
  await page.locator('#workbench-list').waitFor()
  for (const type of types) {
    assert.equal(await page.locator(`#workbench-list [data-card-type-badge="${type}"]`).count(), 1)
  }
})

test('ChatPanel renders geographicFactCheck entries with route, duration, source badges, and estimated tag', async (t) => {
  const { page, close } = await openWorkbench()
  t.after(close)
  const geoSection = page.locator('[data-chat-geo-check]')
  await geoSection.waitFor()
  const items = geoSection.locator('[data-chat-geo-item]')
  assert.equal(await items.count(), 3)

  const amapText = await items.nth(0).textContent()
  assert.match(amapText, /海拉尔 → 莫尔格勒河/)
  assert.match(amapText, /45 分钟/)
  assert.match(amapText, /高德校验/)
  assert.doesNotMatch(amapText, /预估/)

  const itineraryText = await items.nth(1).textContent()
  assert.match(itineraryText, /莫尔格勒河 → 额尔古纳/)
  assert.match(itineraryText, /1 小时 50 分钟/)
  assert.match(itineraryText, /行程测算/)
  assert.match(itineraryText, /预估/)

  const modelText = await items.nth(2).textContent()
  assert.match(modelText, /额尔古纳 → 满洲里/)
  assert.match(modelText, /4 小时/)
  assert.match(modelText, /模型参考/)
  assert.match(modelText, /预估/)
})

test('active day route and markers highlight while inactive days dim on day filter and card selection', async (t) => {
  const { page, close } = await openWorkbench()
  t.after(close)
  await page.locator('path.wb-route-day-1').first().waitFor()
  await page.locator('path.wb-route-day-2').first().waitFor()

  // Overview mode: neither day dimmed.
  assert.equal(await page.locator('path.wb-route-dimmed').count(), 0)
  assert.equal(await page.locator('path.wb-route-active').count(), 0)

  // Switch dropdown to day-2 → day-2 emphasized, day-1 dimmed.
  await page.locator('[data-action="map-view-toggle"]').click()
  await page.locator('[data-map-view-option="day-2"]').click()
  await page.locator('path.wb-route-day-2.wb-route-active').waitFor({ state: 'attached' })
  await page.locator('path.wb-route-day-1.wb-route-dimmed').waitFor({ state: 'attached' })
  const day2Opacity = await page
    .locator('path.wb-route-day-2')
    .evaluate((el) => Number(el.getAttribute('stroke-opacity')))
  const day1Opacity = await page
    .locator('path.wb-route-day-1')
    .evaluate((el) => Number(el.getAttribute('stroke-opacity')))
  assert.ok(day2Opacity >= 0.95)
  assert.ok(day1Opacity <= 0.3)
  assert.equal(
    await page.locator('[data-poi-marker="item-d2-a"]').getAttribute('data-poi-state'),
    'active',
  )
  assert.equal(
    await page.locator('[data-poi-marker="item-attraction"]').getAttribute('data-poi-state'),
    'dimmed',
  )

  // Return to overview → normal visibility restored.
  await page.locator('[data-action="map-view-toggle"]').click()
  await page.locator('[data-map-view-option="overview"]').click()
  await page.waitForFunction(() => document.querySelectorAll('path.wb-route-dimmed').length === 0)

  // Click a day-1 card → day-1 active, day-2 dimmed; close detail → normal restored.
  await page.locator('[data-canvas-card="item-attraction"]').click()
  await page.locator('path.wb-route-day-1.wb-route-active').waitFor({ state: 'attached' })
  await page.locator('path.wb-route-day-2.wb-route-dimmed').waitFor({ state: 'attached' })
  await page.locator('[data-action="poi-detail-close"]').click()
  await page.waitForFunction(() => document.querySelectorAll('path.wb-route-dimmed').length === 0)

  // With day-2 filter active: click a card, close detail → day-2 remains active and re-fits day-2.
  await page.locator('[data-action="map-view-toggle"]').click()
  await page.locator('[data-map-view-option="day-2"]').click()
  await page.locator('path.wb-route-day-2.wb-route-active').waitFor({ state: 'attached' })
  await page.locator('[data-canvas-card="item-d2-b"]').click()
  await page.locator('[data-action="poi-detail-close"]').click()
  await page.locator('path.wb-route-day-2.wb-route-active').waitFor({ state: 'attached' })
  await page.locator('path.wb-route-day-1.wb-route-dimmed').waitFor({ state: 'attached' })
})

test('bottom drawer supports pointer drag-resize and keyboard ArrowUp/ArrowDown clamped between 160 and 480', async (t) => {
  const { page, close } = await openWorkbench()
  t.after(close)
  await page.locator('[data-action="map-stash-toggle"]').click()
  const drawer = page.locator('[data-recommendation-drawer]')
  const handle = page.locator('[data-action="drawer-resize"]')
  await drawer.waitFor()
  await handle.waitFor()

  assert.equal(await handle.getAttribute('role'), 'separator')
  assert.equal(await handle.getAttribute('aria-orientation'), 'horizontal')
  const initialBox = await drawer.boundingBox()
  assert.ok(Math.abs(initialBox.height - 260) <= 2)

  // Keyboard ArrowUp increases height by 20; ArrowDown decreases by 20.
  await handle.focus()
  await page.keyboard.press('ArrowUp')
  assert.equal(await handle.getAttribute('aria-valuenow'), '280')
  await page.keyboard.press('ArrowDown')
  assert.equal(await handle.getAttribute('aria-valuenow'), '260')

  // Pointer drag up by 120px → ~380px.
  const handleBox = await handle.boundingBox()
  const startX = handleBox.x + handleBox.width / 2
  const startY = handleBox.y + handleBox.height / 2
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX, startY - 120, { steps: 6 })
  await page.mouse.up()
  const grownBox = await drawer.boundingBox()
  assert.ok(
    grownBox.height >= 360 && grownBox.height <= 400,
    `expected grown height ~380, got ${grownBox.height}`,
  )

  // Drag way down → clamped at 160px.
  const handleBox2 = await handle.boundingBox()
  await page.mouse.move(handleBox2.x + handleBox2.width / 2, handleBox2.y + handleBox2.height / 2)
  await page.mouse.down()
  await page.mouse.move(handleBox2.x + handleBox2.width / 2, handleBox2.y + 400, { steps: 6 })
  await page.mouse.up()
  const minBox = await drawer.boundingBox()
  assert.ok(
    Math.abs(minBox.height - 160) <= 2,
    `expected clamped min height 160, got ${minBox.height}`,
  )
})

test('independent stash map toggle, text-only stash any-day schedule, and stash drag-drop onto canvas', async (t) => {
  const { page, close, createdItems } = await openWorkbench()
  t.after(close)
  await page.locator('#workbench-map').waitFor()

  // Initially neither recommendation nor stash markers are visible.
  assert.equal(await page.locator('[data-stash-marker]').count(), 0)
  assert.equal(await page.locator('[data-recommendation-marker]').count(), 0)

  // Toggle Stash markers independently of 推荐.
  const stashMapToggle = page.locator('[data-action="stash-map-toggle"]')
  await stashMapToggle.click()
  assert.equal(await stashMapToggle.getAttribute('aria-pressed'), 'true')
  assert.equal(
    await page.locator('[data-action="map-recommend-toggle"]').getAttribute('aria-pressed'),
    'false',
  )
  await page.locator('[data-stash-marker="stash-poi"]').waitFor()
  assert.equal(
    await page.locator('[data-stash-marker="stash-poi"]').getAttribute('data-marker-kind'),
    'stash',
  )
  assert.equal(await page.locator('[data-recommendation-marker]').count(), 0)

  // Clicking Stash marker opens detail card; choosing day-2 and clicking 加入行程 schedules it.
  await page.locator('[data-stash-marker="stash-poi"]').click()
  await page.locator('[data-recommendation-detail]').waitFor()
  await page.locator('[data-action="recommendation-day-select"]').selectOption('day-2')
  await page.locator('[data-action="recommendation-add"]').click()
  await page.locator('[data-canvas-day="day-2"] [data-canvas-card="item-created-1"]').waitFor()
  assert.equal(createdItems[0].dayId, 'day-2')
  assert.equal(createdItems[0].title, '黑山头日落山坡')

  // Open Stash drawer and schedule the text-only stash item (poi === null) to day-2 via stash-day-select.
  await page.locator('[data-action="map-stash-toggle"]').click()
  await page.locator('[data-action="stash-day-select"]').selectOption('day-2')
  const textStashRow = page.locator('[data-stash-item="stash-text"]')
  await textStashRow.waitFor()
  await textStashRow.locator('[data-action="stash-schedule"]').click()
  await page.locator('[data-canvas-day="day-2"] [data-canvas-card="item-created-2"]').waitFor()
  assert.equal(createdItems[1].dayId, 'day-2')
  assert.equal(createdItems[1].title, '沿途买列巴')
  assert.equal(createdItems[1].poi, null)
})

test('stash item can be dragged from drawer and dropped onto a canvas day column', async (t) => {
  const { page, close, createdItems } = await openWorkbench()
  t.after(close)
  await page.locator('[data-action="map-stash-toggle"]').click()
  await page.locator('[data-stash-item="stash-poi"]').waitFor()

  await page.evaluate(() => {
    const source = document.querySelector('[data-stash-item="stash-poi"]')
    const targetDay = document.querySelector('[data-day-items="day-2"]')
    if (!source || !targetDay) throw new Error('drag endpoints missing')
    const dataTransfer = new DataTransfer()
    source.dispatchEvent(
      new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer }),
    )
    targetDay.dispatchEvent(
      new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }),
    )
    targetDay.dispatchEvent(
      new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }),
    )
    source.dispatchEvent(
      new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer }),
    )
  })

  await page.locator('[data-canvas-day="day-2"] [data-canvas-card="item-created-1"]').waitFor()
  assert.equal(createdItems[0].dayId, 'day-2')
  assert.equal(createdItems[0].title, '黑山头日落山坡')
  await page.locator('[data-stash-item="stash-poi"]').waitFor({ state: 'detached' })
  await page.locator('[data-stash-item="stash-text"]').waitFor()
  assert.equal(await page.locator('[data-action="map-stash-toggle"]').textContent(), '待计划 1')
})

test('no-AMap-key degrades gracefully in AddCardDialog and MapPanel without blocking free-text or stash', async (t) => {
  const { page, close } = await openWorkbench({
    searchResults: (query) => (query.includes('白桦林') ? [recAttraction] : []),
  })
  t.after(close)

  // MapPanel live search empty without AMap key → shows degraded notice.
  await page.locator('[data-action="map-recommend-toggle"]').click()
  await page.locator('[data-recommendation-degraded]').waitFor()
  assert.match(
    await page.locator('[data-recommendation-degraded]').textContent(),
    /未配置高德地图 Key/,
  )

  // AddCardDialog without window.AMap:
  // 1) Matching backend recommendation search returns selectable result.
  await page.locator('[data-canvas-day="day-1"] [data-action="add-card"]').click()
  const dialog = page.locator('[data-add-card-dialog]')
  await dialog.waitFor()
  await dialog.locator('[data-add-mode="poi"]').click()
  await dialog.locator('[data-add-degraded-hint]').waitFor()
  await dialog.locator('[data-add-search]').fill('白桦林')
  await dialog.locator('[data-action="add-search"]').click()
  await dialog.locator('[data-add-result-item="poi-rec-1"]').waitFor()

  // 2) Empty fallback search shows degraded guidance + switch-to-text button → user can add free-text card.
  await dialog.locator('[data-add-search]').fill('不存在的地方')
  await dialog.locator('[data-action="add-search"]').click()
  await dialog.locator('[data-add-degraded="true"]').waitFor()
  await dialog.locator('[data-action="switch-to-text"]').click()
  await dialog.locator('[data-add-title]').fill('降级自由文本活动')
  await dialog.locator('[data-action="add-confirm"]').click()
  await page.locator('[data-canvas-day="day-1"] [data-canvas-card="item-created-1"]').waitFor()
  assert.match(
    await page.locator('[data-canvas-card="item-created-1"]').textContent(),
    /降级自由文本活动/,
  )
})

test('stash marker detail card displays custom stash.title over raw poi.name', async (t) => {
  const { page, close } = await openWorkbench({ stashTitle: '自定义日落观景点' })
  t.after(close)
  await page.locator('[data-action="stash-map-toggle"]').click()
  await page.locator('[data-stash-marker="stash-poi"]').click()
  await page.locator('[data-recommendation-detail]').waitFor()
  assert.equal(
    await page.locator('[data-recommendation-detail-name]').textContent(),
    '自定义日落观景点',
  )
})

test('refreshing saved favorites preserves other live recommendations', async (t) => {
  const liveA = { ...recAttraction, id: 'live-a', amapId: 'B-live-a', name: '实时搜索甲' }
  const liveB = {
    ...stashPoi,
    id: 'live-b',
    amapId: 'B-live-b',
    name: '实时搜索乙',
  }
  const { page, close } = await openWorkbench({ searchResults: [liveA, liveB] })
  t.after(close)

  await page.locator('[data-action="map-recommend-toggle"]').click()
  const first = page.locator('[data-recommendation="live-a"]')
  const second = page.locator('[data-recommendation="live-b"]')
  await first.waitFor()
  await second.waitFor()
  await first.locator('[data-action="recommendation-favorite"]').click()
  await page.waitForFunction(() => {
    const badge = document.querySelector('[data-action="map-favorites-toggle"] span')
    return badge?.textContent === '1'
  })
  await second.waitFor()
  assert.equal(await page.locator('[data-recommendation="poi-rec-1"]').count(), 0)
})
