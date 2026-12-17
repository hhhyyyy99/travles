import { useCallback, useEffect, useRef, useState } from 'react'
import {
  fetchRecommendations,
  searchRecommendationsWithMeta,
  type FavoriteItem,
  type RecommendationPoi,
  type RecommendationType,
  type StashItem,
} from '../domain/recommendations'
import { subscribeTripEvents } from '../domain/tripEvents'

const RECOMMENDATION_EVENT_REASONS = new Set([
  'stash_added',
  'stash_deleted',
  'favorite_added',
  'favorite_deleted',
  'ai_patch',
  'ai_proposal',
])

export function useTripRecommendations({
  tripId,
  enabled,
  query,
  region,
  type,
}: {
  tripId: string
  enabled: boolean
  query: string
  region: string
  type: RecommendationType | 'all'
}) {
  const [favorites, setFavorites] = useState<FavoriteItem[]>([])
  const [stash, setStash] = useState<StashItem[]>([])
  const [savedRecommendations, setSavedRecommendations] = useState<RecommendationPoi[]>([])
  const [liveRecommendations, setLiveRecommendations] = useState<RecommendationPoi[]>([])
  const [recommendationsApiAvailable, setRecommendationsApiAvailable] = useState(false)
  const [recommendationError, setRecommendationError] = useState('')
  const [liveSearchDone, setLiveSearchDone] = useState(false)
  const [serverAmapConfigured, setServerAmapConfigured] = useState<boolean | null>(null)
  const snapshotSequence = useRef(0)
  const active = useRef(false)

  const refreshRecommendations = useCallback((): void => {
    if (!active.current) return
    const sequence = ++snapshotSequence.current
    void fetchRecommendations(tripId).then((result) => {
      if (sequence !== snapshotSequence.current) return
      setRecommendationsApiAvailable(result.ok)
      if (!result.ok) {
        setRecommendationError(result.error)
        return
      }
      setSavedRecommendations(result.data.recommendations)
      setStash(result.data.stash)
      setFavorites(result.data.favorites)
      setRecommendationError('')
    })
  }, [tripId])

  useEffect(() => {
    active.current = true
    refreshRecommendations()
    const unsubscribe = subscribeTripEvents(tripId, {
      onUpdate: (event) => {
        if (event.kind === 'canvas' && RECOMMENDATION_EVENT_REASONS.has(event.reason)) {
          refreshRecommendations()
        }
      },
      onReconnect: refreshRecommendations,
    })
    return () => {
      active.current = false
      snapshotSequence.current += 1
      unsubscribe()
    }
  }, [refreshRecommendations, tripId])

  useEffect(() => {
    setLiveSearchDone(false)
    if (!enabled) {
      setLiveRecommendations([])
      return
    }
    let cancelled = false
    void searchRecommendationsWithMeta(tripId, query, { region, type }).then((result) => {
      if (cancelled) return
      if (result.ok) {
        setLiveRecommendations(result.data)
        if (result.amapConfigured !== undefined) setServerAmapConfigured(result.amapConfigured)
        setRecommendationError('')
      } else {
        setLiveRecommendations([])
        setRecommendationError(result.error)
      }
      setLiveSearchDone(true)
    })
    return () => {
      cancelled = true
    }
  }, [enabled, query, region, tripId, type])

  return {
    recommendations: enabled ? liveRecommendations : savedRecommendations,
    stash,
    setStash,
    favorites,
    recommendationsApiAvailable,
    recommendationError,
    setRecommendationError,
    refreshRecommendations,
    liveSearchDone,
    serverAmapConfigured,
  }
}
