import assert from 'node:assert/strict'
import { test } from 'node:test'
import { prepareRoundWrite } from '../src/chat/round-policy.js'
import { MemoryTripPatchStore } from '../src/trip-patch/store-memory.js'

const input = {
  tripId: 'trip-test',
  content: '准备行程',
  analysis: { snapshotHash: 'hash', conflicts: [], hasExistingPlan: false },
  invalidateReadSnapshot: () => {},
}

void test('round write policy blocks existing plans, conflicting requests and unknown snapshots', async () => {
  const initial = await prepareRoundWrite(input)
  assert.equal(initial.ok && initial.allowPatchApply, true)
  for (const overrides of [
    { hasExistingPlan: true },
    { conflicts: ['date'] },
    { snapshotHash: null },
  ]) {
    const round = await prepareRoundWrite({
      ...input,
      analysis: { ...input.analysis, ...overrides },
    })
    assert.equal(round.ok && round.allowPatchApply, false)
  }
})

void test('round write policy consumes only the exact snapshot-bound confirmation once', async () => {
  const store = new MemoryTripPatchStore()
  await store.savePatchConfirmation(input.tripId, {
    token: 'token',
    snapshotHash: 'hash',
    choices: ['确认方案 A'],
    createdAt: '2026-01-01T00:00:00.000Z',
  })
  const resolveStore = async () => store
  const args = { ...input, resolveStore, analysis: { ...input.analysis, hasExistingPlan: true } }
  const wrongChoice = await prepareRoundWrite({ ...args, content: '确认方案 B' })
  assert.equal(!wrongChoice.ok && wrongChoice.code, 'confirmation_invalid')
  const confirm = { ...args, content: '确认方案 A' }
  const stale = await prepareRoundWrite({
    ...confirm,
    analysis: { ...args.analysis, snapshotHash: 'new' },
  })
  assert.equal(!stale.ok && stale.code, 'confirmation_stale')
  assert.equal((await store.getPatchConfirmation(input.tripId))?.token, 'token')
  const accepted = await prepareRoundWrite(confirm)
  assert.equal(accepted.ok && accepted.allowPatchApply, true)
  const repeated = await prepareRoundWrite(confirm)
  assert.equal(!repeated.ok && repeated.code, 'confirmation_required')
})
