import type { TripSummary } from '../trips/types.js'
import type { TripPatchStoreDriver } from '../trip-patch/types.js'
import { createPatchTurnState } from '../trip-patch/tool.js'
import { hashTripSnapshot, readTripSnapshotRows, type TripSnapshotRows } from './confirmation.js'

type RoundWriteAnalysis = {
  snapshotHash: string | null
  conflicts: readonly unknown[]
  hasExistingPlan: boolean
}

export async function prepareRoundWrite({
  tripId,
  content,
  analysis,
  resolveStore,
  invalidateReadSnapshot,
}: {
  tripId: string
  content: string
  analysis: RoundWriteAnalysis
  resolveStore?: () => Promise<TripPatchStoreDriver>
  invalidateReadSnapshot: () => void
}) {
  const confirmationRequested = isPatchConfirmation(content)
  const { snapshotHash } = analysis
  if (confirmationRequested) {
    const gate = await consumePatchConfirmation(resolveStore, tripId, snapshotHash, content)
    if (!gate.ok) return gate
  }
  const allowPatchApply =
    snapshotHash !== null &&
    analysis.conflicts.length === 0 &&
    (!analysis.hasExistingPlan || confirmationRequested)
  const patchTurn = createPatchTurnState(3, allowPatchApply)
  const staleMessage = '行程或候选池已发生变化，这份影响分析已经过期。'
  const staleGuidance = '请重新发送规划或修改请求，重新分析后确认。'
  let staleSnapshot = false
  let changedSnapshot: { trip: TripSummary; rows: TripSnapshotRows } | undefined
  if (allowPatchApply) {
    patchTurn.beforeApply = async (store) => {
      if (!store.getTripSummary) throw new Error('transactional Trip snapshot unavailable')
      const currentTrip = await store.getTripSummary(tripId)
      const rows = await readTripSnapshotRows(store, tripId)
      if (
        currentTrip &&
        !staleSnapshot &&
        !changedSnapshot &&
        hashTripSnapshot(currentTrip, rows.days, rows.items, rows.legs, rows.stash) === snapshotHash
      )
        return { ok: true }

      if (patchTurn.applied !== null) return { ok: false, code: 'invalid', error: staleMessage }
      patchTurn.allowApply = false
      if (confirmationRequested || !currentTrip) {
        staleSnapshot = true
        return { ok: false, code: 'invalid', error: `${staleMessage}${staleGuidance}` }
      }

      // A concurrent edit invalidated the snapshot that allowed this first write.
      changedSnapshot ??= { trip: currentTrip, rows }
      invalidateReadSnapshot()
      patchTurn.blockedBeforeConfirmation = true
      const { title, startDate, endDate } = changedSnapshot.trip
      return {
        ok: false,
        code: 'invalid',
        error:
          '行程或候选池已发生变化，本轮未写入。请调用 read_trip_snapshot 重新分析当前安排，再调用 emit_round_meta 输出 patch-explain 和确认选项。等待用户确认，勿重试写入。' +
          ` 当前行程资料：${JSON.stringify({ title, startDate, endDate })}`,
      }
    }
  }

  return {
    ok: true as const,
    confirmationRequested,
    allowPatchApply,
    patchTurn,
    get changedSnapshot() {
      return changedSnapshot
    },
    get staleSnapshot() {
      return staleSnapshot
    },
    staleMessage,
    staleGuidance,
  }
}

export function isPatchConfirmation(content: string): boolean {
  const text = content.trim()
  return /确认方案|确认并执行|按这个(?:方案)?(?:重排|执行)|就按.*(?:重排|调整|执行)|同意.*(?:重排|调整|执行)/.test(
    text,
  )
}

type ConfirmationGateResult =
  | { ok: true }
  | {
      ok: false
      code: 'confirmation_required' | 'confirmation_invalid' | 'confirmation_stale' | 'storage'
      error: string
      guidance: string
    }

/** Require an exact, one-use chip from the current itinerary snapshot. */
async function consumePatchConfirmation(
  resolveStore: (() => Promise<TripPatchStoreDriver>) | undefined,
  tripId: string,
  currentSnapshotHash: string | null,
  content: string,
): Promise<ConfirmationGateResult> {
  if (!resolveStore || currentSnapshotHash === null) {
    return {
      ok: false,
      code: 'storage',
      error: '暂时无法验证这项修改确认。',
      guidance: '请稍后重新发送修改请求，让 AI 重新分析当前行程。',
    }
  }

  let store: TripPatchStoreDriver
  let pending: Awaited<ReturnType<TripPatchStoreDriver['getPatchConfirmation']>>
  try {
    store = await resolveStore()
    pending = await store.getPatchConfirmation(tripId)
  } catch {
    return {
      ok: false,
      code: 'storage',
      error: '暂时无法读取修改确认。',
      guidance: '请稍后重新发送修改请求，让 AI 重新分析当前行程。',
    }
  }
  if (pending === null) {
    return {
      ok: false,
      code: 'confirmation_required',
      error: '没有可确认的修改方案，或这项方案已经使用过。',
      guidance: '请先描述要修改的内容，让 AI 分析影响后再点击最新的确认选项。',
    }
  }
  if (!pending.choices.includes(content.trim())) {
    return {
      ok: false,
      code: 'confirmation_invalid',
      error: '确认内容与当前修改方案不匹配。',
      guidance: '请点击当前对话中最新的确认选项；如果行程刚发生变化，请重新发起修改分析。',
    }
  }
  if (pending.snapshotHash !== currentSnapshotHash) {
    return {
      ok: false,
      code: 'confirmation_stale',
      error: '行程已发生变化，这份影响分析已经过期。',
      guidance: '请重新发送修改请求，让 AI 基于最新行程分析影响。',
    }
  }
  try {
    if (await store.consumePatchConfirmation(tripId, pending.token, currentSnapshotHash))
      return { ok: true }
  } catch {
    return {
      ok: false,
      code: 'storage',
      error: '修改确认保存失败。',
      guidance: '请稍后重新发送修改请求，让 AI 重新分析当前行程。',
    }
  }
  return {
    ok: false,
    code: 'confirmation_required',
    error: '这项修改确认已经使用过或已失效。',
    guidance: '请重新发起修改分析后再选择方案。',
  }
}
