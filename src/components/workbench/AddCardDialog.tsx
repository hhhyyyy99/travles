/**
 * 添加卡片弹窗 (ticket 09) — two modes behind one dialog: 搜索 POI (client
 * AMap place search via the existing `searchPlaces` service; results map to
 * PoiRef through workbench.poiFromPlace) and 自由文本 (poi: null plain-text
 * card, spec 用户故事 31). Submitting hands a WorkbenchItemCreateInput to the
 * page, which performs the optimistic create + rollback.
 */
import { useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import {
  CARD_TYPE_LABEL,
  poiFromPlace,
  type ItemType,
  type WorkbenchDay,
  type WorkbenchItemCreateInput,
  type PoiRef,
} from '../../domain/workbench'
import {
  poiRefFromRecommendation,
  searchRecommendations,
  type RecommendationPoi,
} from '../../domain/recommendations'
import { getAMapStatic, loadAMapSdk, searchPlaces, type AmapPlaceResult } from '../../services/amap'
import { discoverAmapConfig } from '../../services/amapConfig'

const TYPE_OPTIONS: ItemType[] = ['attraction', 'food', 'stay', 'traffic', 'other']

export type CardSearchCandidate = {
  id: string
  name: string
  address: string
  poi: PoiRef
}

export type CardSearchOutcome =
  | { status: 'ok'; source: 'amap' | 'recommendations'; results: CardSearchCandidate[] }
  | { status: 'degraded'; message: string }
  | { status: 'error'; code: 'empty' | 'network'; message: string }

function candidateFromAmap(place: AmapPlaceResult): CardSearchCandidate | null {
  const poi = poiFromPlace(place)
  if (!poi) return null
  return {
    id: place.id,
    name: place.name,
    address: place.address,
    poi,
  }
}

function candidateFromRecommendation(poi: RecommendationPoi): CardSearchCandidate {
  return {
    id: poi.id,
    name: poi.name,
    address: poi.address || poi.region,
    poi: poiRefFromRecommendation(poi),
  }
}

export async function searchCardCandidates(
  query: string,
  options: {
    tripId?: string
    searchAmap?: typeof searchPlaces
    searchBackend?: typeof searchRecommendations
  } = {},
): Promise<CardSearchOutcome> {
  const trimmed = query.trim()
  if (!trimmed) return { status: 'error', code: 'empty', message: '请输入地点关键词。' }
  const runAmap = options.searchAmap ?? searchPlaces
  const runBackend = options.searchBackend ?? searchRecommendations
  try {
    const places = await runAmap(trimmed)
    return {
      status: 'ok',
      source: 'amap',
      results: places
        .map(candidateFromAmap)
        .filter((candidate): candidate is CardSearchCandidate => candidate !== null),
    }
  } catch (searchError) {
    const code = (searchError as { code?: string }).code
    if (code === 'empty') {
      return { status: 'error', code: 'empty', message: '请输入地点关键词。' }
    }
    if (code === 'no-results') {
      return { status: 'ok', source: 'amap', results: [] }
    }
    if (code !== 'unavailable') {
      return {
        status: 'error',
        code: 'network',
        message: 'POI 搜索失败，请稍后重试或改用自由文本。',
      }
    }
  }

  if (options.tripId) {
    const fallback = await runBackend(options.tripId, trimmed)
    if (fallback.ok && fallback.data.length > 0) {
      return {
        status: 'ok',
        source: 'recommendations',
        results: fallback.data.map(candidateFromRecommendation),
      }
    }
  }
  return {
    status: 'degraded',
    message: '未配置高德地图 Key，暂无法在线搜索地点；请切换到「自由文本」直接添加卡片。',
  }
}

export default function AddCardDialog({
  tripId,
  days,
  defaultDayId,
  onSubmit,
  onClose,
}: {
  tripId?: string
  days: WorkbenchDay[]
  defaultDayId: string
  onSubmit: (input: WorkbenchItemCreateInput) => void
  onClose: () => void
}) {
  const [mode, setMode] = useState<'poi' | 'text'>('text')
  const [dayId, setDayId] = useState(defaultDayId)
  const [title, setTitle] = useState('')
  const [type, setType] = useState<ItemType>('attraction')
  const [note, setNote] = useState('')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<CardSearchCandidate[]>([])
  const [selected, setSelected] = useState<PoiRef | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')
  const [degraded, setDegraded] = useState(false)
  const [amapAvailable, setAmapAvailable] = useState<boolean>(() => Boolean(getAMapStatic()))

  useEffect(() => {
    if (amapAvailable) return
    let active = true
    void discoverAmapConfig().then(async (config) => {
      if (!active || !config) return
      try {
        await loadAMapSdk(config)
        if (active && getAMapStatic()) setAmapAvailable(true)
      } catch {
        if (active) setAmapAvailable(false)
      }
    })
    return () => {
      active = false
    }
  }, [amapAvailable])

  const runSearch = async () => {
    const q = query.trim()
    if (!q || searching) return
    setSearching(true)
    setError('')
    setDegraded(false)
    try {
      const outcome = await searchCardCandidates(q, { tripId })
      if (outcome.status === 'ok') {
        setResults(outcome.results)
        setSelected(null)
        if (outcome.results.length === 0) {
          setError('没有找到相关地点，可换一个关键词或改用自由文本。')
        }
      } else if (outcome.status === 'degraded') {
        setResults([])
        setSelected(null)
        setDegraded(true)
        setError(outcome.message)
      } else {
        setResults([])
        setSelected(null)
        setError(outcome.message)
      }
    } finally {
      setSearching(false)
    }
  }

  const submit = () => {
    if (mode === 'poi') {
      if (!selected) {
        setError('请先选择一个搜索结果。')
        return
      }
      onSubmit({ dayId, title: selected.name, type, poi: selected, note: '' })
      return
    }
    const trimmed = title.trim()
    if (!trimmed) {
      setError('请填写卡片标题。')
      return
    }
    onSubmit({ dayId, title: trimmed, type, note: note.trim(), poi: null })
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30">
      <div
        data-add-card-dialog
        role="dialog"
        aria-modal="true"
        aria-label="添加卡片"
        className="w-[360px] rounded-[8px] border border-line bg-white p-[16px] shadow-lg"
      >
        <div className="flex items-center gap-[8px]">
          <h2 className="text-[14px] font-[600] text-ink">添加卡片</h2>
          <span
            id="workbench-add-card-modes"
            className="ml-auto flex items-center gap-[2px] rounded-[6px] border border-line p-[2px]"
          >
            <button
              type="button"
              data-add-mode="text"
              aria-pressed={mode === 'text'}
              onClick={() => {
                setMode('text')
                setError('')
                setDegraded(false)
              }}
              className={`h-[24px] rounded-[4px] px-[8px] text-[12px] transition-colors ${
                mode === 'text' ? 'bg-green text-white' : 'text-muted hover:text-ink'
              }`}
            >
              自由文本
            </button>
            <button
              type="button"
              data-add-mode="poi"
              aria-pressed={mode === 'poi'}
              onClick={() => {
                setMode('poi')
                setError('')
                setDegraded(false)
              }}
              className={`h-[24px] rounded-[4px] px-[8px] text-[12px] transition-colors ${
                mode === 'poi' ? 'bg-green text-white' : 'text-muted hover:text-ink'
              }`}
            >
              搜索 POI
            </button>
          </span>
        </div>

        <label className="mt-[12px] block text-[12px] text-muted">
          目标日程
          <select
            data-add-day
            value={dayId}
            onChange={(event) => setDayId(event.target.value)}
            className="mt-[4px] h-[32px] w-full rounded-[6px] border border-line bg-white px-[8px] text-[13px] text-ink outline-none focus:border-green"
          >
            {days.map((day) => (
              <option key={day.id} value={day.id}>
                {dayDateLabelOf(day)} {weekdayOf(day)}
              </option>
            ))}
          </select>
        </label>

        {mode === 'text' ? (
          <>
            <label className="mt-[10px] block text-[12px] text-muted">
              标题
              <input
                data-add-title
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="如：自由活动、赶路去额尔古纳"
                className="mt-[4px] h-[32px] w-full rounded-[6px] border border-line px-[8px] text-[13px] outline-none focus:border-green"
              />
            </label>
            <label className="mt-[10px] block text-[12px] text-muted">
              备注（可选）
              <input
                data-add-note
                type="text"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="一句话说明"
                className="mt-[4px] h-[32px] w-full rounded-[6px] border border-line px-[8px] text-[13px] outline-none focus:border-green"
              />
            </label>
          </>
        ) : (
          <>
            <label className="mt-[10px] block text-[12px] text-muted">
              搜索地点
              <span className="mt-[4px] flex gap-[6px]">
                <input
                  data-add-search
                  type="text"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      void runSearch()
                    }
                  }}
                  placeholder="地点名称或区域"
                  className="h-[32px] min-w-0 flex-1 rounded-[6px] border border-line px-[8px] text-[13px] outline-none focus:border-green"
                />
                <button
                  type="button"
                  data-action="add-search"
                  onClick={() => void runSearch()}
                  disabled={searching || query.trim() === ''}
                  aria-label="搜索地点"
                  className="grid h-[32px] w-[32px] shrink-0 place-items-center rounded-[6px] bg-green text-white transition-opacity disabled:opacity-40"
                >
                  <Search aria-hidden="true" className="w-[14px]" />
                </button>
              </span>
            </label>
            {!amapAvailable && !degraded && (
              <p data-add-degraded-hint className="mt-[6px] text-[11px] text-muted">
                未检测到高德地图 Key，搜索将尝试行程推荐，也可直接用「自由文本」添加。
              </p>
            )}
            {results.length > 0 && (
              <div
                data-add-result
                className="mt-[8px] flex max-h-[140px] flex-col gap-[4px] overflow-y-auto"
              >
                {results.map((place) => (
                  <button
                    key={place.id}
                    type="button"
                    data-add-result-item={place.id}
                    onClick={() => setSelected(place.poi)}
                    className={`rounded-[5px] border px-[8px] py-[5px] text-left text-[12px] transition-colors ${
                      selected?.name === place.name
                        ? 'border-green bg-paper'
                        : 'border-line hover:border-green'
                    }`}
                  >
                    <span className="text-ink">{place.name}</span>
                    {place.address && <span className="ml-[6px] text-muted">{place.address}</span>}
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        <label className="mt-[10px] block text-[12px] text-muted">
          类型
          <select
            data-add-type
            value={type}
            onChange={(event) => setType(event.target.value as ItemType)}
            className="mt-[4px] h-[32px] w-full rounded-[6px] border border-line bg-white px-[8px] text-[13px] text-ink outline-none focus:border-green"
          >
            {TYPE_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {CARD_TYPE_LABEL[option]}
              </option>
            ))}
          </select>
        </label>

        {error && (
          <div
            data-add-error
            data-add-degraded={degraded ? 'true' : undefined}
            role="alert"
            className="mt-[8px] flex flex-wrap items-center gap-[6px] text-[12px] text-[#b75342]"
          >
            <span>{error}</span>
            {degraded && mode === 'poi' && (
              <button
                type="button"
                data-action="switch-to-text"
                onClick={() => {
                  setMode('text')
                  setError('')
                  setDegraded(false)
                }}
                className="rounded-[4px] border border-green px-[6px] py-[2px] text-[11px] text-green hover:bg-green hover:text-white transition-colors"
              >
                改用自由文本
              </button>
            )}
          </div>
        )}

        <div className="mt-[14px] flex justify-end gap-[8px]">
          <button
            type="button"
            data-action="add-cancel"
            onClick={onClose}
            className="h-[30px] rounded-[5px] border border-line px-[14px] text-[13px] text-muted hover:border-green hover:text-green transition-colors"
          >
            取消
          </button>
          <button
            type="button"
            data-action="add-confirm"
            onClick={submit}
            className="h-[30px] rounded-[5px] bg-green px-[14px] text-[13px] text-white"
          >
            添加
          </button>
        </div>
      </div>
    </div>
  )
}

function dayDateLabelOf(day: WorkbenchDay): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(day.date)
    ? `${day.date.slice(5, 7)}.${day.date.slice(8, 10)}`
    : `D${day.index + 1}`
}

function weekdayOf(day: WorkbenchDay): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date)) return ''
  const utc = Date.parse(`${day.date}T00:00:00Z`)
  if (!Number.isFinite(utc)) return ''
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date(utc).getUTCDay()] ?? ''
}
