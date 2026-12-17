import type { Hono } from 'hono'
import type { AppEnv } from '../app.js'
import type { ItemsAdminStoreDriver } from '../items-admin/types.js'
import type { TripRepository } from '../trips/repository.js'
import { refreshTripLegs, type RouteRefreshOptions } from './driving-routes.js'
import type { RouteLegSearch } from './types.js'

type LegRefreshRouteOptions = {
  tripRepository: TripRepository
  resolveItemsStore: () => Promise<ItemsAdminStoreDriver>
  routeLegs?: RouteLegSearch
  routeRefresh?: RouteRefreshOptions
}

export function mountLegRefreshRoutes(app: Hono<AppEnv>, options: LegRefreshRouteOptions): void {
  // A refresh reads the whole layout before replacing the leg set. Serialize
  // refreshes per trip so a slow request from an earlier edit cannot write
  // stale legs after a newer edit has already landed.
  const refreshQueues = new Map<string, Promise<void>>()
  // Item-admin mutations keep the quick local estimate. This explicit refresh
  // path upgrades those rows when a real routing provider is configured; a
  // pending provider response leaves the existing numbers untouched.
  app.post('/api/trips/:id/legs/refresh', async (c) => {
    const tripId = c.req.param('id')
    if ((await options.tripRepository.get(tripId)) === null)
      return c.json({ error: '行程不存在' }, 404)
    const previous = refreshQueues.get(tripId) ?? Promise.resolve()
    const run = previous.then(async () => {
      try {
        return await refreshTripLegs(
          await options.resolveItemsStore(),
          tripId,
          options.routeLegs,
          options.routeRefresh,
        )
      } catch {
        return { ok: false as const, error: '读取路线数据失败。' }
      }
    })
    const queueTail = run.then(
      () => undefined,
      () => undefined,
    )
    refreshQueues.set(tripId, queueTail)
    try {
      const result = await run
      if (!result.ok) return c.json({ error: result.error }, 500)
      return c.json({ legs: result.legs, summary: result.summary })
    } finally {
      if (refreshQueues.get(tripId) === queueTail) refreshQueues.delete(tripId)
    }
  })
}
