import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { searchCardCandidates } from '../src/components/workbench/AddCardDialog'
import { CanvasCard } from '../src/components/workbench/CanvasColumn'
import { ChatBubble } from '../src/components/workbench/ChatPanel'
import ListViewColumn from '../src/components/workbench/ListViewColumn'
import type { ChatMessage } from '../src/domain/chat'
import {
  isRecommendationSearchDegraded,
  selectMapOverlayMarkers,
  type RecommendationPoi,
  type StashItem,
} from '../src/domain/recommendations'
import type { ItemType, WorkbenchDay, WorkbenchItem } from '../src/domain/workbench'
import {
  clampDrawerHeight,
  DRAWER_DEFAULT_HEIGHT,
  DRAWER_MAX_HEIGHT,
  DRAWER_MIN_HEIGHT,
  maxDrawerHeightForContainer,
  resolveActiveDayId,
  routeEmphasisStyle,
} from '../src/domain/workbenchMap'

function makeItem(type: ItemType, id = `item-${type}`): WorkbenchItem {
  return {
    id,
    dayId: 'day-1',
    order: 0,
    type,
    title: `活动 ${type}`,
    note: '',
    poi: null,
    images: [],
    pending: false,
  }
}

void test('CanvasCard renders 5 distinct item category icons, colors, and labels', () => {
  const types: ItemType[] = ['attraction', 'food', 'traffic', 'stay', 'other']
  const rendered = types.map((type) =>
    renderToStaticMarkup(
      createElement(CanvasCard, {
        item: makeItem(type),
        order: 1,
        accent: '#3f7d5c',
      }),
    ),
  )

  const badgeColors = new Set<string>()
  const borderColors = new Set<string>()
  const iconPaths = new Set<string>()

  types.forEach((type, index) => {
    const html = rendered[index]!
    assert.match(html, new RegExp(`data-card-type="${type}"`))
    assert.match(html, new RegExp(`data-card-type-badge="${type}"`))
    assert.match(html, /<svg[^>]*lucide/)

    const borderMatch = html.match(/border-l-\[#[0-9a-fA-F]+\]/)
    const badgeMatch =
      html.match(/data-card-type-badge="[^"]+"[^>]*class="([^"]+)"/) ??
      html.match(/class="([^"]+)"[^>]*data-card-type-badge="[^"]+"/)
    const bgMatch = badgeMatch?.[1]?.match(/bg-\[[^\]]+\]/)
    const svgMatch = html.match(/<svg[^>]*>([\s\S]*?)<\/svg>/)

    assert.ok(borderMatch?.[0], `expected distinct border class for ${type}`)
    assert.ok(bgMatch?.[0], `expected distinct badge bg class for ${type}`)
    assert.ok(svgMatch?.[1], `expected lucide svg icon inside ${type} badge`)

    borderColors.add(borderMatch[0])
    badgeColors.add(bgMatch[0])
    iconPaths.add(svgMatch[1])
  })

  assert.equal(borderColors.size, 5, 'all 5 item types must have distinct border colors')
  assert.equal(badgeColors.size, 5, 'all 5 item types must have distinct badge colors')
  assert.equal(iconPaths.size, 5, 'all 5 item types must have distinct icons')
})

void test('ListViewColumn renders distinct badges and border colors for all 5 item types including stay', () => {
  const types: ItemType[] = ['attraction', 'food', 'traffic', 'stay', 'other']
  const day: WorkbenchDay = {
    id: 'day-1',
    index: 0,
    date: '2026-10-02',
    theme: '五类测试',
    color: '#c26d4f',
    items: types.map((type, order) => ({ ...makeItem(type), order })),
  }
  const html = renderToStaticMarkup(createElement(ListViewColumn, { days: [day], legs: [] }))
  for (const type of types) {
    assert.match(html, new RegExp(`data-card-type="${type}"`))
    assert.match(html, new RegExp(`data-card-type-badge="${type}"`))
  }
  const stayRow = html.match(/<article[^>]*data-list-stay="item-stay"[^>]*>/)
  assert.ok(stayRow?.[0], 'expected StayRow article element')
  assert.match(
    stayRow[0],
    /border-left-color:\s*#3f7d5c/i,
    'StayRow must use stay category color #3f7d5c rather than day accent',
  )
})

void test('ChatBubble renders geographicFactCheck entries with route, duration, source badges, and estimated tag', () => {
  const message: ChatMessage = {
    id: 'msg-geo',
    tripId: 'trip-1',
    role: 'assistant',
    content: '已为您核对路段驾驶时间。',
    createdAt: '2026-10-01T00:00:00.000Z',
    meta: {
      round: 'qa',
      geographicFactCheck: [
        { from: '海拉尔', to: '莫尔格勒河', durationMin: 50, source: 'amap', estimated: false },
        { from: '额尔古纳', to: '满洲里', durationMin: 150, source: 'itinerary', estimated: true },
        { from: '成都', to: '康定', durationMin: 420, source: 'model', estimated: true },
      ],
    },
  }
  const html = renderToStaticMarkup(
    createElement(ChatBubble, {
      message,
      onSend: () => {},
    }),
  )
  assert.match(html, /data-chat-geo-check/)
  assert.match(html, /海拉尔 → 莫尔格勒河/)
  assert.match(html, /50 分钟/)
  assert.match(html, /高德校验/)
  assert.match(html, /额尔古纳 → 满洲里/)
  assert.match(html, /2 小时 30 分钟/)
  assert.match(html, /行程测算/)
  assert.match(html, /成都 → 康定/)
  assert.match(html, /7 小时/)
  assert.match(html, /模型参考/)
  assert.match(html, /预估/)

  const amapItem = html.match(/data-chat-geo-item[^>]*data-geo-source="amap"[\s\S]*?<\/li>/)
  assert.ok(amapItem?.[0])
  assert.doesNotMatch(amapItem[0], /预估/)

  const plainHtml = renderToStaticMarkup(
    createElement(ChatBubble, {
      message: { ...message, id: 'msg-plain', meta: { round: 'qa' } },
      onSend: () => {},
    }),
  )
  assert.doesNotMatch(plainHtml, /data-chat-geo-check/)
})

void test('resolveActiveDayId and routeEmphasisStyle highlight active day and dim inactive days', () => {
  const days: WorkbenchDay[] = [
    {
      id: 'day-1',
      index: 0,
      date: '2026-10-02',
      theme: '',
      color: '#c26d4f',
      items: [makeItem('attraction', 'item-1')],
    },
    {
      id: 'day-2',
      index: 1,
      date: '2026-10-03',
      theme: '',
      color: '#3f7d5c',
      items: [{ ...makeItem('food', 'item-2'), dayId: 'day-2' }],
    },
  ]
  assert.equal(resolveActiveDayId(days, null, null), null)
  assert.equal(resolveActiveDayId(days, 'day-2', null), 'day-2')
  assert.equal(resolveActiveDayId(days, null, 'item-1'), 'day-1')
  assert.equal(resolveActiveDayId(days, 'day-2', 'item-1'), 'day-1')

  const normal = routeEmphasisStyle('day-1', null)
  assert.equal(normal.state, 'normal')
  assert.equal(normal.routeOpacity, 0.95)
  assert.equal(normal.markerOpacity, 1)

  const active = routeEmphasisStyle('day-1', 'day-1')
  assert.equal(active.state, 'active')
  assert.ok(active.routeWeight >= 5)
  assert.ok(active.routeOpacity >= 0.98)
  assert.equal(active.markerOpacity, 1)

  const dimmed = routeEmphasisStyle('day-2', 'day-1')
  assert.equal(dimmed.state, 'dimmed')
  assert.ok(dimmed.routeOpacity <= 0.3)
  assert.ok(dimmed.markerOpacity <= 0.3)
})

void test('clampDrawerHeight enforces bounds around default drawer height and container height', () => {
  assert.equal(DRAWER_MIN_HEIGHT, 160)
  assert.equal(DRAWER_MAX_HEIGHT, 480)
  assert.equal(DRAWER_DEFAULT_HEIGHT, 260)
  assert.equal(clampDrawerHeight(80), 160)
  assert.equal(clampDrawerHeight(600), 480)
  assert.equal(clampDrawerHeight(320), 320)
  assert.equal(clampDrawerHeight(Number.NaN), 260)
  assert.equal(maxDrawerHeightForContainer(400), 320)
  assert.equal(maxDrawerHeightForContainer(200), 160)
  assert.equal(maxDrawerHeightForContainer(800), 480)
  assert.equal(clampDrawerHeight(420, maxDrawerHeightForContainer(400)), 320)
})

void test('selectMapOverlayMarkers decouples stash markers from recommendation markers', () => {
  const recOnly: RecommendationPoi = {
    id: 'poi-rec',
    amapId: 'A-rec',
    name: '推荐景点',
    lat: 49.2,
    lng: 119.7,
    category: '景点',
    type: 'attraction',
    region: '海拉尔',
    rating: 4.5,
    introSummary: '',
    address: '',
    images: [],
  }
  const stashPoi: RecommendationPoi = {
    id: 'poi-stash',
    amapId: 'A-stash',
    name: '待计划营地',
    lat: 49.5,
    lng: 119.9,
    category: '景点',
    type: 'attraction',
    region: '额尔古纳',
    rating: 4.7,
    introSummary: '',
    address: '',
    images: [],
  }
  const stash: StashItem[] = [
    { id: 'stash-1', poi: stashPoi, title: '日落营地', origin: 'recommend', addedAt: '' },
    { id: 'stash-text', poi: null, title: '纯文字灵感', origin: 'recommend', addedAt: '' },
  ]

  assert.deepEqual(
    selectMapOverlayMarkers({
      recommendations: [recOnly],
      stash,
      favorites: [],
      recommendationsEnabled: false,
      stashMapEnabled: false,
    }),
    [],
  )

  const stashOnly = selectMapOverlayMarkers({
    recommendations: [recOnly],
    stash,
    favorites: [],
    recommendationsEnabled: false,
    stashMapEnabled: true,
  })
  assert.equal(stashOnly.length, 1)
  assert.equal(stashOnly[0]?.kind, 'stash')
  assert.equal(stashOnly[0]?.stashId, 'stash-1')
  assert.equal(stashOnly[0]?.name, '日落营地')

  const recModeOnly = selectMapOverlayMarkers({
    recommendations: [recOnly],
    stash,
    favorites: [],
    recommendationsEnabled: true,
    stashMapEnabled: false,
  })
  assert.equal(recModeOnly.length, 1)
  assert.equal(recModeOnly[0]?.kind, 'recommendation')
  assert.equal(recModeOnly[0]?.id, 'poi-rec')

  const both = selectMapOverlayMarkers({
    recommendations: [recOnly, stashPoi],
    stash,
    favorites: [],
    recommendationsEnabled: true,
    stashMapEnabled: true,
  })
  assert.equal(both.length, 2)
  assert.equal(both.find((m) => m.id === 'poi-stash')?.kind, 'stash')
  assert.equal(both.find((m) => m.id === 'poi-rec')?.kind, 'recommendation')
})

void test('searchCardCandidates falls back to backend recommendations when AMap is unavailable and degrades gracefully when empty', async () => {
  const recPoi: RecommendationPoi = {
    id: 'rec-1',
    amapId: 'B-rec-1',
    name: '呼伦贝尔博物馆',
    lat: 49.21,
    lng: 119.76,
    category: '景点',
    type: 'attraction',
    region: '海拉尔',
    rating: 4.7,
    introSummary: '了解草原文化',
    address: '胜利大街',
    images: [],
  }

  const unavailableError = Object.assign(new Error('高德地点搜索不可用'), { code: 'unavailable' })
  const fallbackHit = await searchCardCandidates('博物馆', {
    tripId: 'trip-1',
    searchAmap: async () => {
      throw unavailableError
    },
    searchBackend: async () => ({ ok: true, data: [recPoi] }),
  })
  assert.equal(fallbackHit.status, 'ok')
  if (fallbackHit.status === 'ok') {
    assert.equal(fallbackHit.source, 'recommendations')
    assert.equal(fallbackHit.results.length, 1)
    assert.equal(fallbackHit.results[0]?.name, '呼伦贝尔博物馆')
    assert.equal(fallbackHit.results[0]?.poi.amapId, 'B-rec-1')
  }

  const fallbackEmpty = await searchCardCandidates('小众地点', {
    tripId: 'trip-1',
    searchAmap: async () => {
      throw unavailableError
    },
    searchBackend: async () => ({ ok: true, data: [] }),
  })
  assert.equal(fallbackEmpty.status, 'degraded')
  if (fallbackEmpty.status === 'degraded') {
    assert.match(fallbackEmpty.message, /未配置高德|自由文本/)
  }

  const amapEmpty = await searchCardCandidates('不存在', {
    tripId: 'trip-1',
    searchAmap: async () => [],
    searchBackend: async () => ({ ok: true, data: [recPoi] }),
  })
  assert.equal(amapEmpty.status, 'ok')
  if (amapEmpty.status === 'ok') {
    assert.equal(amapEmpty.source, 'amap')
    assert.equal(amapEmpty.results.length, 0)
  }
})

void test('isRecommendationSearchDegraded distinguishes missing AMap key from normal empty filter results', () => {
  assert.equal(
    isRecommendationSearchDegraded({
      recommendationsEnabled: true,
      liveSearchDone: true,
      recommendationError: '',
      recommendationsCount: 0,
      amapConfigured: false,
    }),
    true,
  )
  assert.equal(
    isRecommendationSearchDegraded({
      recommendationsEnabled: true,
      liveSearchDone: true,
      recommendationError: '',
      recommendationsCount: 2,
      amapConfigured: false,
    }),
    false,
    'non-empty search results with empty filter should not show degraded key warning',
  )
  assert.equal(
    isRecommendationSearchDegraded({
      recommendationsEnabled: true,
      liveSearchDone: true,
      recommendationError: '',
      recommendationsCount: 0,
      amapConfigured: true,
    }),
    false,
  )
  assert.equal(
    isRecommendationSearchDegraded({
      recommendationsEnabled: true,
      liveSearchDone: true,
      recommendationError: '推荐点位暂不可用',
      recommendationsCount: 0,
      amapConfigured: false,
    }),
    false,
    'error banner must suppress missing-key degraded banner',
  )
})
