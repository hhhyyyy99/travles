import type { SqlDatabase } from './db/driver.js'
import { createSqliteWorkbenchStore } from './days/driver-sqlite.js'
import type { WorkbenchStoreDriver } from './days/types.js'
import { createSqliteDaysAdminStore } from './days-admin/driver-sqlite.js'
import type { DaysAdminStoreDriver } from './days-admin/types.js'
import { createSqliteItemsAdminStore } from './items-admin/driver-sqlite.js'
import type { ItemsAdminStoreDriver } from './items-admin/types.js'
import { createSqliteRecommendationsStore } from './recommendations/driver-sqlite.js'
import type { RecommendationsStoreDriver } from './recommendations/types.js'
import { createSqliteToolsStore } from './tools/driver-sqlite.js'
import type { ToolsStoreDriver } from './tools/types.js'
import { createSqliteTripPatchStore } from './trip-patch/store-sqlite.js'
import type { TripPatchStoreDriver } from './trip-patch/types.js'

type WorkbenchStoreOptions = {
  workbenchStore?: WorkbenchStoreDriver
  daysAdminStore?: DaysAdminStoreDriver
  itemsAdminStore?: ItemsAdminStoreDriver
  recommendationsStore?: RecommendationsStoreDriver
  toolsStore?: ToolsStoreDriver
  tripPatchStore?: TripPatchStoreDriver
}

/** Resolve injected stores or lazily adapt the app's one database. */
export function createWorkbenchStores(
  options: WorkbenchStoreOptions,
  resolveDatabase: () => Promise<SqlDatabase>,
) {
  const lazyStore = <T>(injected: T | undefined, create: (db: SqlDatabase) => T) => {
    let store = injected
    return async (): Promise<T> => {
      if (store !== undefined) return store
      const db = await resolveDatabase()
      return (store ??= create(db))
    }
  }

  return {
    resolveWorkbenchStore: lazyStore(options.workbenchStore, createSqliteWorkbenchStore),
    resolveDaysAdminStore: lazyStore(options.daysAdminStore, createSqliteDaysAdminStore),
    resolveItemsAdminStore: lazyStore(options.itemsAdminStore, createSqliteItemsAdminStore),
    resolveRecommendationsStore: lazyStore(
      options.recommendationsStore,
      createSqliteRecommendationsStore,
    ),
    resolveToolsStore: lazyStore(options.toolsStore, createSqliteToolsStore),
    resolveTripPatchStore: lazyStore(options.tripPatchStore, createSqliteTripPatchStore),
  }
}
