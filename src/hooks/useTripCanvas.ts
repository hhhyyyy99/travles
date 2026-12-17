import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { fetchTripCanvas, type TripCanvasData } from '../domain/workbenchApi'
import { subscribeTripEvents } from '../domain/tripEvents'

type CanvasState =
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | { status: 'ready'; data: TripCanvasData }

type RefreshRequest = {
  reason: 'initial' | 'event' | 'reconnect' | 'ai-patch' | 'reconcile'
  onAccepted?: () => void
  onSettled?: () => void
}

type TripScope = {
  tripId: string
  sequence: number
  writeVersion: number
  writes: number
  confirmed: TripCanvasData | null
  printSequence: number
  current: RefreshRequest | null
  deferred: RefreshRequest | null
}

function mergeRefresh(previous: RefreshRequest | null, request: RefreshRequest): RefreshRequest {
  // Keep the AI route-upgrade callback when a trip event follows its invalidation.
  return {
    ...request,
    onAccepted: request.onAccepted ?? previous?.onAccepted,
    onSettled: request.onSettled ?? previous?.onSettled,
  }
}

/** The sole owner of reads that may replace the visible workbench canvas. */
export function useTripCanvas(tripId: string) {
  const [state, setState] = useState<CanvasState>({ status: 'loading' })
  const [confirmedCanvas, setConfirmedCanvas] = useState<TripCanvasData | null>(null)
  const [canvasSyncing, setCanvasSyncing] = useState(false)
  const scopeRef = useRef<TripScope | null>(null)

  useLayoutEffect(() => {
    const scope: TripScope = {
      tripId,
      sequence: 0,
      writeVersion: 0,
      writes: 0,
      confirmed: null,
      printSequence: 0,
      current: null,
      deferred: null,
    }
    scopeRef.current = scope
    setState({ status: 'loading' })
    setConfirmedCanvas(null)
    setCanvasSyncing(false)
    return () => {
      if (scopeRef.current === scope) scopeRef.current = null
    }
  }, [tripId])

  const reloadCanvas = useCallback(
    async (request: RefreshRequest) => {
      const scope = scopeRef.current
      if (scope?.tripId !== tripId) return
      if (scope.writes > 0) {
        scope.deferred = mergeRefresh(scope.deferred, request)
        return
      }

      const latestRequest = mergeRefresh(scope.current, request)
      scope.current = latestRequest
      const sequence = ++scope.sequence
      const writeVersion = scope.writeVersion
      if (request.reason !== 'initial') setCanvasSyncing(true)

      try {
        const result = await fetchTripCanvas(tripId)
        if (
          scopeRef.current !== scope ||
          scope.sequence !== sequence ||
          scope.writeVersion !== writeVersion ||
          scope.writes > 0
        )
          return

        if (result.ok) {
          scope.confirmed = result.data
          setConfirmedCanvas(result.data)
          setState({ status: 'ready', data: result.data })
          latestRequest.onAccepted?.()
        } else {
          // Background failures do not erase an already-loaded canvas.
          setState((previous) =>
            previous.status === 'ready' ? previous : { status: 'error', error: result.error },
          )
        }
        latestRequest.onSettled?.()
      } finally {
        if (scopeRef.current === scope && scope.sequence === sequence) {
          scope.current = null
          setCanvasSyncing(false)
        }
      }
    },
    [tripId],
  )

  // Printing must not read the visible canvas, which also contains optimistic edits.
  // A background read or write that overlaps this request invalidates its result.
  const preparePrintCanvas = useCallback(async () => {
    const scope = scopeRef.current
    if (scope?.tripId !== tripId) return null
    const sequence = ++scope.printSequence
    const readSequence = scope.sequence
    const writeVersion = scope.writeVersion
    const conflicted = scope.writes > 0 || scope.current !== null
    const result = conflicted ? null : await fetchTripCanvas(tripId)
    // Read the accepted snapshot at the moment the caller commits the print DOM.
    return () => {
      if (scopeRef.current !== scope || sequence !== scope.printSequence) return null
      if (
        result?.ok &&
        scope.sequence === readSequence &&
        scope.writeVersion === writeVersion &&
        scope.writes === 0
      ) {
        scope.confirmed = result.data
        setConfirmedCanvas(result.data)
        return { snapshot: result.data, stale: false }
      }
      return { snapshot: scope.confirmed, stale: true }
    }
  }, [tripId])

  useEffect(() => {
    void reloadCanvas({ reason: 'initial' })
    return subscribeTripEvents(tripId, {
      onUpdate: ({ kind }) => {
        if (kind === 'canvas' || kind === 'trip') void reloadCanvas({ reason: 'event' })
      },
      onReconnect: () => {
        void reloadCanvas({ reason: 'reconnect' })
      },
    })
  }, [reloadCanvas, tripId])

  function beginCanvasWrite(): () => void {
    const scope = scopeRef.current
    if (scope?.tripId !== tripId) return () => {}
    scope.writeVersion += 1
    scope.writes += 1
    if (scope.current) scope.deferred = mergeRefresh(scope.deferred, scope.current)

    return () => {
      if (scopeRef.current !== scope) return
      scope.writeVersion += 1
      scope.writes -= 1
      if (scope.writes === 0 && scope.deferred) {
        const pending = scope.deferred
        scope.deferred = null
        void reloadCanvas(pending)
      }
    }
  }

  return {
    state,
    setState,
    confirmedCanvas,
    canvasSyncing,
    reloadCanvas,
    beginCanvasWrite,
    preparePrintCanvas,
  }
}
