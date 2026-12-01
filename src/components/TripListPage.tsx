import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  Bookmark,
  CalendarDays,
  Copy,
  Image,
  MapPin,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Settings,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import {
  createTrip,
  createTripFromSentence,
  deleteTrip,
  deriveTripDisplayStatus,
  duplicateTrip,
  fetchTrips,
  formatDuration,
  formatTripSchedule,
  previewDaysNights,
  renameTrip,
  setTripBookmarked,
  setTripPinned,
  updateTripCover,
  type ApiResult,
  type TripFormInput,
  type TripIntakeInput,
  type TripSummary,
} from '../domain/tripList'
import { resolveTripCover, TRIP_COVER_PRESETS } from '../domain/tripCovers'
import { migrateLegacyDataToServer } from '../domain/migration'
import GuideImportPanel from './GuideImportPanel'
import type { TripCreationSession } from '../domain/guideParsing'

const AI_QUICK_TAGS: readonly { label: string; prompt: string }[] = [
  { label: '成都5天美食慢节奏', prompt: '成都5天美食慢节奏' },
  { label: '川西自驾7天', prompt: '川西自驾7天' },
  { label: '云南大理丽江环线', prompt: '云南大理丽江环线 6 天，轻松慢游' },
  { label: '呼伦贝尔7天草原自驾', prompt: '我想去呼伦贝尔 7 天，慢节奏，自驾' },
]

const editTimeFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'medium',
})

function TripLastEdited({ updatedAt }: { updatedAt: string }) {
  // Require an actual UTC instant, not a date-only or leniently parsed legacy value.
  const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(updatedAt)
    ? new Date(updatedAt)
    : null
  const iso = instant && Number.isFinite(instant.getTime()) ? instant.toISOString() : null
  return (
    <p className="text-[13px] text-muted">
      最后编辑：
      {instant && iso && (iso === updatedAt || iso.replace('.000Z', 'Z') === updatedAt) ? (
        <time dateTime={iso}>{editTimeFormat.format(instant)}</time>
      ) : (
        '暂无记录'
      )}
    </p>
  )
}

/**
 * 行程列表页 (ticket 02 / refactored in ticket #6) — default view of the app
 * shell. Supports dual creation modes (AI one-sentence intake + quick tags,
 * guide import, and inline manual date-range creation), "我的计划" / "我的收藏"
 * tabs, Trip Covers with preset picker, duplication, pinning, and renaming.
 */
export default function TripListPage({
  onOpenGuide,
  onOpenSettings,
  onOpenTrip,
  creationSession,
}: {
  onOpenGuide: () => void
  /** Deployment-only AI provider settings entry. */
  onOpenSettings?: () => void
  /** Optional so the component stays usable without a workbench (tests). */
  onOpenTrip?: (tripId: string, initialPrompt?: string) => void
  creationSession?: { current: TripCreationSession }
}) {
  const localSession = useRef<TripCreationSession>({ mode: 'ai', guide: null })
  const savedCreation = creationSession ?? localSession
  const intakeInputRef = useRef<HTMLTextAreaElement | null>(null)
  const [trips, setTrips] = useState<TripSummary[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [form, setForm] = useState<TripFormInput>({ title: '', startDate: '', endDate: '' })
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<TripSummary | null>(null)
  const [coverPicking, setCoverPicking] = useState<TripSummary | null>(null)
  const [coverError, setCoverError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [migrationNote, setMigrationNote] = useState<string | null>(null)
  const [intake, setIntake] = useState<TripIntakeInput>({ sentence: '' })
  const [intakeError, setIntakeError] = useState<string | null>(null)
  const [intakeSubmitting, setIntakeSubmitting] = useState(false)
  const [creationMode, setCreationMode] = useState<'ai' | 'guide'>(savedCreation.current.mode)
  const [guideBusy, setGuideBusy] = useState(false)
  const [activeTab, setActiveTab] = useState<'all' | 'bookmarked'>('all')

  const reload = useCallback(async () => {
    setLoadError(null)
    const result = await fetchTrips()
    if (result.ok) setTrips(result.data)
    else setLoadError(result.error)
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  useEffect(() => {
    if (!coverPicking && !deleting) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setCoverPicking(null)
        setCoverError(null)
        setDeleting(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [coverPicking, deleting])

  // Ticket 03: a browser with legacy guide data (checklist + accommodation in
  // localStorage) migrates it into the built-in trip on first entry. The
  // migration is idempotent (marker + fixed row ids) and silent on failure —
  // it retries on the next visit, so the note only shows real success.
  useEffect(() => {
    let cancelled = false
    void migrateLegacyDataToServer().then((result) => {
      if (!cancelled && result.status === 'migrated' && result.tripTitle) {
        setMigrationNote(`已把本浏览器的行前清单与住宿安排迁移到「${result.tripTitle}」。`)
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

  const handleQuickTag = (prompt: string) => {
    setIntakeError(null)
    setIntake((prev) => {
      const current = prev.sentence.trim()
      if (current === '' || AI_QUICK_TAGS.some((item) => item.prompt === prev.sentence)) {
        return { sentence: prompt }
      }
      return prev
    })
    intakeInputRef.current?.focus()
  }

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    if (submitting) return
    setActionError(null)
    if (form.title.trim().length === 0) {
      setFormError('请填写行程标题。')
      return
    }
    await submitTripCreation(
      () => createTrip(form),
      setSubmitting,
      setFormError,
      (trip) => {
        setForm({ title: '', startDate: '', endDate: '' })
        setTrips((prev) => [...(prev ?? []), trip])
      },
    )
  }

  const handleIntake = async (event: React.FormEvent) => {
    event.preventDefault()
    if (intakeSubmitting) return
    setActionError(null)
    if (!intake.sentence.trim()) {
      setIntakeError('请写一句目的地、天数和偏好。')
      return
    }
    await submitTripCreation(
      () => createTripFromSentence(intake),
      setIntakeSubmitting,
      setIntakeError,
      (trip) => {
        setIntake({ sentence: '' })
        setTrips((prev) => [...(prev ?? []), trip])
        onOpenTrip?.(trip.id, trip.planningContext?.originalSentence ?? intake.sentence.trim())
      },
    )
  }

  const startRename = (trip: TripSummary) => {
    setActionError(null)
    setEditingId(trip.id)
    setEditTitle(trip.title)
  }

  const handleRenameSubmit = async (trip: TripSummary) => {
    if (busyId) return
    setActionError(null)
    setBusyId(trip.id)
    const result = await renameTrip(trip.id, editTitle)
    setBusyId(null)
    if (!result.ok) {
      setActionError(result.error)
      return
    }
    setEditingId(null)
    setTrips((prev) => (prev ?? []).map((item) => (item.id === trip.id ? result.data : item)))
  }

  const handlePin = async (trip: TripSummary) => {
    if (busyId) return
    setActionError(null)
    setBusyId(trip.id)
    const isPinned = trip.isPinned !== true
    const result = await setTripPinned(trip.id, isPinned)
    setBusyId(null)
    if (!result.ok) {
      setActionError(result.error)
      return
    }
    setTrips((prev) =>
      (prev ?? []).map((item) => (item.id === trip.id ? { ...item, isPinned } : item)),
    )
  }

  const handleBookmark = async (trip: TripSummary) => {
    if (busyId) return
    setActionError(null)
    setBusyId(trip.id)
    const nextBookmarked = trip.isBookmarked !== true
    const result = await setTripBookmarked(trip.id, nextBookmarked)
    setBusyId(null)
    if (!result.ok) {
      setActionError(result.error)
      return
    }
    setTrips((prev) =>
      (prev ?? []).map((item) => {
        if (item.id !== trip.id) return item
        if (nextBookmarked) return { ...item, isBookmarked: true }
        const rest = { ...item }
        delete rest.isBookmarked
        return rest
      }),
    )
  }

  const handleDuplicate = async (trip: TripSummary) => {
    if (busyId) return
    setActionError(null)
    setBusyId(trip.id)
    const result = await duplicateTrip(trip.id)
    setBusyId(null)
    if (!result.ok) {
      setActionError(result.error)
      return
    }
    const nextTrip =
      result.data.placesCount === undefined && trip.placesCount !== undefined
        ? { ...result.data, placesCount: trip.placesCount }
        : result.data
    setTrips((prev) => [...(prev ?? []), nextTrip])
    setActiveTab((tab) => (tab === 'bookmarked' ? 'all' : tab))
  }

  const handleCoverSelect = async (trip: TripSummary, coverImage: string) => {
    if (busyId) return
    setActionError(null)
    setCoverError(null)
    setBusyId(trip.id)
    const result = await updateTripCover(trip.id, coverImage)
    setBusyId(null)
    if (!result.ok) {
      setCoverError(result.error)
      return
    }
    setCoverPicking(null)
    setTrips((prev) => (prev ?? []).map((item) => (item.id === trip.id ? result.data : item)))
  }

  const handleDeleteConfirm = async () => {
    const trip = deleting
    if (!trip || busyId) return
    setActionError(null)
    setBusyId(trip.id)
    const result = await deleteTrip(trip.id)
    setBusyId(null)
    setDeleting(null)
    if (!result.ok) {
      setActionError(result.error)
      return
    }
    setTrips((prev) => (prev ?? []).filter((item) => item.id !== trip.id))
  }

  const preview = previewDaysNights(form.startDate, form.endDate)
  // Keep the underlying order so unpinning restores the trip to its original position.
  const orderedTrips = [...(trips ?? [])].sort(
    (a, b) => Number(b.isPinned === true) - Number(a.isPinned === true),
  )
  const bookmarkedCount = orderedTrips.filter((trip) => trip.isBookmarked === true).length
  const visibleTrips =
    activeTab === 'bookmarked'
      ? orderedTrips.filter((trip) => trip.isBookmarked === true)
      : orderedTrips

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="topbar flex h-[76px] items-center justify-between border-b border-line px-[4%] bg-paper max-sm:h-[62px] max-sm:px-[5%]">
        <div className="flex items-center gap-[10px] text-[18px] font-[650]">
          <MapPin aria-hidden="true" className="text-green w-[26px] h-[26px]" />
          草原之间
          <span className="text-[10px] font-[450] text-muted ml-[14px] max-sm:hidden">
            旅行工作台 / 行程列表
          </span>
        </div>
        <div className="flex items-center gap-[8px]">
          {onOpenSettings && (
            <button
              id="open-ai-settings"
              type="button"
              title="AI 接入设置"
              aria-label="AI 接入设置"
              onClick={onOpenSettings}
              className="grid h-[38px] w-[38px] place-items-center rounded-[5px] border border-line text-muted hover:border-green hover:text-green transition-colors"
            >
              <Settings aria-hidden="true" className="w-[15px]" />
            </button>
          )}
          <button
            id="open-guide"
            type="button"
            onClick={onOpenGuide}
            className="flex items-center gap-[7px] border border-line rounded-[5px] px-[14px] h-[38px] text-[13px] hover:border-green hover:text-green transition-colors"
          >
            <BookOpen aria-hidden="true" className="w-[15px]" />
            示例行程 · 呼伦贝尔指南
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-[4%] max-sm:px-[5%]">
        <section className="pt-[42px] pb-[30px] max-sm:pt-[28px] max-sm:pb-[22px]">
          <p className="eyebrow text-[11px] text-green font-[650] mb-[10px]">MY TRIPS · 行程管理</p>
          <h1 className="text-[42px] font-[600] leading-[1.3] max-[720px]:text-[34px]">
            每一次慢慢走的出发。
          </h1>
          {migrationNote && (
            <p
              id="migration-status"
              className="mt-[14px] text-[12px] text-muted border border-line rounded-[5px] bg-white px-[14px] py-[8px] inline-block"
            >
              {migrationNote}
            </p>
          )}
        </section>

        <section
          className="mb-[18px] overflow-hidden rounded-[8px] border border-green/35 bg-paper"
          aria-label="创建行程的方式"
        >
          <div
            className="flex border-b border-line bg-white p-[6px]"
            role="group"
            aria-label="选择创建方式"
          >
            {(['ai', 'guide'] as const).map((mode) => (
              <button
                key={mode}
                id={'trip-mode-' + mode}
                type="button"
                aria-pressed={creationMode === mode}
                disabled={intakeSubmitting || guideBusy}
                onClick={() => {
                  savedCreation.current.mode = mode
                  setCreationMode(mode)
                }}
                className={
                  'min-h-[44px] rounded-[5px] px-[18px] text-[14px] font-[550] ' +
                  (creationMode === mode ? 'bg-green text-white' : 'text-muted hover:text-green')
                }
              >
                {mode === 'ai' ? 'AI 创建计划' : '解析攻略'}
              </button>
            ))}
          </div>
          <div hidden={creationMode !== 'ai'}>
            <form
              id="trip-intake-form"
              onSubmit={handleIntake}
              className="p-[20px] max-sm:p-[14px]"
            >
              <label className="block text-[12px] text-muted">
                一句话开始规划
                <textarea
                  ref={intakeInputRef}
                  id="trip-intake-input"
                  value={intake.sentence}
                  maxLength={500}
                  placeholder="例：我想去呼伦贝尔 7 天，慢节奏，自驾"
                  onChange={(event) => setIntake({ sentence: event.target.value })}
                  rows={2}
                  className="mt-[6px] min-h-[42px] w-full resize-y rounded-[5px] border border-line bg-white px-[12px] py-[9px] text-[14px] text-ink focus:outline-none focus:border-green"
                />
              </label>
              <div
                className="mt-[10px] flex flex-wrap items-center gap-[8px]"
                aria-label="快捷灵感标签"
              >
                <span className="inline-flex items-center gap-[4px] text-[11px] text-muted">
                  <Sparkles aria-hidden="true" className="w-[12px] text-green" />
                  灵感试试：
                </span>
                {AI_QUICK_TAGS.map((tag) => {
                  const selected = intake.sentence === tag.prompt
                  return (
                    <button
                      key={tag.label}
                      type="button"
                      data-quick-tag={tag.label}
                      aria-pressed={selected}
                      onClick={() => handleQuickTag(tag.prompt)}
                      className={`rounded-[999px] border px-[11px] py-[4px] text-[12px] transition-colors ${
                        selected
                          ? 'border-green bg-green/10 text-green font-[550]'
                          : 'border-line bg-white text-muted hover:border-green hover:text-green'
                      }`}
                    >
                      {tag.label}
                    </button>
                  )
                })}
              </div>
              <div className="mt-[12px] flex flex-wrap items-center gap-[10px]">
                <button
                  id="trip-intake-submit"
                  type="submit"
                  disabled={intakeSubmitting}
                  className="h-[36px] rounded-[5px] bg-green px-[15px] text-[12px] font-[550] text-white disabled:opacity-50"
                >
                  {intakeSubmitting ? '准备中…' : '开始规划'}
                </button>
                {intake.sentence.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setIntake({ sentence: '' })
                      setIntakeError(null)
                      intakeInputRef.current?.focus()
                    }}
                    className="h-[36px] rounded-[5px] border border-line bg-white px-[12px] text-[12px] text-muted hover:border-green hover:text-green"
                  >
                    清空
                  </button>
                )}
                {intakeError && (
                  <span id="trip-intake-error" className="text-[12px] text-red">
                    {intakeError}
                  </span>
                )}
              </div>
            </form>
          </div>
          <div hidden={creationMode !== 'guide'}>
            <GuideImportPanel
              session={savedCreation.current.guide}
              onSessionChange={(session) => {
                savedCreation.current.guide = session
              }}
              onBusyChange={setGuideBusy}
              onOpenSettings={onOpenSettings}
              onCreated={(trip) => {
                setTrips((prev) => [...(prev ?? []).filter((item) => item.id !== trip.id), trip])
                onOpenTrip?.(trip.id)
              }}
            />
          </div>
        </section>

        {/* 创建行程 */}
        <form
          id="trip-create-form"
          onSubmit={handleCreate}
          className="border border-line rounded-[8px] bg-white p-[22px] mb-[30px] max-sm:p-[16px]"
        >
          <div className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] gap-[14px] items-end max-[860px]:grid-cols-2 max-[480px]:grid-cols-1">
            <label className="block text-[12px] text-muted">
              行程标题
              <input
                id="trip-title-input"
                type="text"
                value={form.title}
                maxLength={100}
                placeholder="例：国庆呼伦贝尔慢环线"
                onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
                className="mt-[6px] w-full h-[40px] border border-line rounded-[5px] px-[12px] text-[14px] text-ink bg-paper focus:outline-none focus:border-green"
              />
            </label>
            <label className="block text-[12px] text-muted">
              开始日期
              <input
                id="trip-start-input"
                type="date"
                value={form.startDate}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, startDate: event.target.value }))
                }
                className="mt-[6px] block h-[40px] border border-line rounded-[5px] px-[10px] text-[14px] text-ink bg-paper focus:outline-none focus:border-green"
              />
            </label>
            <label className="block text-[12px] text-muted">
              结束日期
              <input
                id="trip-end-input"
                type="date"
                value={form.endDate}
                min={form.startDate || undefined}
                onChange={(event) => setForm((prev) => ({ ...prev, endDate: event.target.value }))}
                className="mt-[6px] block h-[40px] border border-line rounded-[5px] px-[10px] text-[14px] text-ink bg-paper focus:outline-none focus:border-green"
              />
            </label>
            <button
              id="trip-create-submit"
              type="submit"
              disabled={submitting}
              className="h-[40px] px-[18px] rounded-[5px] bg-green text-white text-[13px] font-[550] flex items-center gap-[7px] disabled:opacity-50"
            >
              <Plus aria-hidden="true" className="w-[15px]" />
              {submitting ? '创建中…' : '创建行程'}
            </button>
          </div>
          <div className="mt-[10px] text-[12px] text-muted flex items-center gap-[10px]">
            <CalendarDays aria-hidden="true" className="w-[14px]" />
            {preview.days > 0
              ? `共 ${formatDuration(preview.days, preview.nights)}`
              : '选择起止日期后自动计算天数与晚数'}
            {formError && <span className="text-red">{formError}</span>}
          </div>
        </form>

        {/* 计划 / 收藏 Tab */}
        <div className="mb-[18px] flex flex-wrap items-center justify-between gap-[12px] border-b border-line pb-[12px]">
          <div role="tablist" aria-label="行程列表视图" className="flex items-center gap-[8px]">
            <button
              id="trip-tab-all"
              type="button"
              role="tab"
              aria-selected={activeTab === 'all'}
              onClick={() => setActiveTab('all')}
              className={`min-h-[36px] rounded-[6px] px-[14px] text-[13px] font-[550] transition-colors ${
                activeTab === 'all'
                  ? 'bg-green text-white'
                  : 'border border-line bg-white text-muted hover:border-green hover:text-green'
              }`}
            >
              我的计划
            </button>
            <button
              id="trip-tab-bookmarked"
              type="button"
              role="tab"
              aria-selected={activeTab === 'bookmarked'}
              onClick={() => setActiveTab('bookmarked')}
              className={`min-h-[36px] rounded-[6px] px-[14px] text-[13px] font-[550] transition-colors ${
                activeTab === 'bookmarked'
                  ? 'bg-green text-white'
                  : 'border border-line bg-white text-muted hover:border-green hover:text-green'
              }`}
            >
              我的收藏
            </button>
          </div>
          {trips !== null && (
            <span className="text-[12px] text-muted">
              {activeTab === 'bookmarked'
                ? `已收藏 ${bookmarkedCount} 个行程`
                : `共 ${trips.length} 个行程`}
            </span>
          )}
        </div>

        {/* 列表 */}
        {loadError && (
          <div
            id="trip-load-error"
            className="border border-red text-red rounded-[8px] px-[18px] py-[14px] mb-[22px] text-[13px] flex items-center justify-between gap-[14px]"
          >
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => void reload()}
              className="border border-red rounded-[5px] px-[12px] h-[32px] shrink-0"
            >
              重试
            </button>
          </div>
        )}
        {actionError && (
          <div
            id="trip-action-error"
            role="alert"
            className="border border-red text-red rounded-[8px] px-[18px] py-[14px] mb-[22px] text-[13px]"
          >
            {actionError}
          </div>
        )}

        {trips !== null && activeTab === 'all' && trips.length === 0 && !loadError && (
          <p
            id="trip-list-empty"
            className="text-muted text-[14px] py-[40px] text-center border border-dashed border-line rounded-[8px]"
          >
            还没有行程 —— 从上面创建第一个吧。
          </p>
        )}

        {trips !== null &&
          activeTab === 'bookmarked' &&
          visibleTrips.length === 0 &&
          !loadError && (
            <p
              id="trip-bookmarks-empty"
              className="text-muted text-[14px] py-[40px] text-center border border-dashed border-line rounded-[8px]"
            >
              还没有收藏的行程 —— 点击行程卡片上的收藏按钮即可添加。
            </p>
          )}

        <ul
          id="trip-list"
          className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-[18px] pb-[60px]"
        >
          {visibleTrips.map((trip) => {
            const cover = resolveTripCover(trip)
            const displayStatus = deriveTripDisplayStatus(trip)
            return (
              <li
                key={trip.id}
                data-trip-id={trip.id}
                onClick={onOpenTrip ? () => onOpenTrip(trip.id) : undefined}
                className={`overflow-hidden border border-line rounded-[10px] bg-white flex flex-col ${
                  onOpenTrip
                    ? 'cursor-pointer hover:border-green hover:shadow-sm transition-all'
                    : ''
                }`}
              >
                <div
                  data-trip-cover=""
                  data-cover-id={cover.id}
                  className="relative h-[138px] w-full overflow-hidden border-b border-line"
                  style={{ background: cover.gradient }}
                >
                  <img
                    src={cover.imageUrl}
                    alt=""
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[56px] bg-gradient-to-t from-ink/45 to-transparent" />
                  <span className="absolute left-[12px] bottom-[10px] rounded-[999px] bg-paper/90 px-[9px] py-[2px] text-[11px] font-[550] text-ink backdrop-blur-[2px]">
                    {cover.label}
                  </span>
                  <button
                    type="button"
                    data-action="change-cover"
                    aria-label={`更换封面 ${trip.title}`}
                    title="更换封面"
                    onClick={(event) => {
                      event.stopPropagation()
                      setActionError(null)
                      setCoverError(null)
                      setCoverPicking(trip)
                    }}
                    className="absolute right-[10px] top-[10px] inline-flex items-center gap-[5px] rounded-[6px] border border-white/50 bg-ink/45 px-[9px] py-[4px] text-[11px] text-white backdrop-blur-[2px] transition-colors hover:bg-green"
                  >
                    <Image aria-hidden="true" className="w-[12px] h-[12px]" />
                    更换封面
                  </button>
                </div>

                {editingId === trip.id ? (
                  <form
                    className="flex flex-1 flex-col justify-center gap-[10px] p-[18px]"
                    onClick={(event) => event.stopPropagation()}
                    onSubmit={(event) => {
                      event.preventDefault()
                      void handleRenameSubmit(trip)
                    }}
                  >
                    <input
                      id={`trip-rename-input-${trip.id}`}
                      type="text"
                      value={editTitle}
                      maxLength={100}
                      autoFocus
                      onChange={(event) => setEditTitle(event.target.value)}
                      className="h-[38px] w-full border border-line rounded-[5px] px-[10px] text-[14px] text-ink bg-paper focus:outline-none focus:border-green"
                    />
                    <div className="flex items-center justify-end gap-[8px]">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        aria-label="取消重命名"
                        className="h-[34px] px-[12px] border border-line rounded-[5px] text-[12px] text-muted"
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        disabled={busyId !== null}
                        className="h-[34px] px-[14px] rounded-[5px] bg-green text-white text-[12px] font-[550] disabled:opacity-50"
                      >
                        保存
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <div className="flex-1 p-[18px] flex flex-col justify-between gap-[12px] min-w-0">
                      <div className="min-w-0">
                        <h2 className="text-[17px] font-[600] leading-[1.35] truncate">
                          {trip.title}
                        </h2>
                        <div className="mt-[10px] flex flex-wrap items-center gap-[7px]">
                          <p className="trip-badge inline-flex items-center gap-[6px] text-[12px] text-green border border-line rounded-[999px] px-[10px] py-[3px] bg-paper">
                            <CalendarDays aria-hidden="true" className="w-[13px]" />
                            {formatTripSchedule(trip)}
                          </p>
                          {displayStatus && (
                            <span
                              data-trip-status={displayStatus}
                              className={`rounded-full border px-2 py-[3px] text-[12px] ${
                                displayStatus === '进行中'
                                  ? 'border-green/40 bg-green/10 text-green font-[550]'
                                  : 'border-line bg-paper text-muted'
                              }`}
                            >
                              {displayStatus}
                            </span>
                          )}
                          {trip.placesCount !== undefined && trip.placesCount > 0 && (
                            <span
                              data-trip-places-count={trip.placesCount}
                              className="inline-flex items-center gap-[4px] rounded-full border border-line bg-paper px-2 py-[3px] text-[12px] text-ink"
                            >
                              <MapPin aria-hidden="true" className="w-[12px] text-green" />
                              {trip.placesCount} 个地点
                            </span>
                          )}
                          {trip.isPinned && (
                            <span className="rounded-full border border-green/35 bg-paper px-2 py-[3px] text-[12px] text-green">
                              已置顶
                            </span>
                          )}
                        </div>
                      </div>
                      <TripLastEdited updatedAt={trip.updatedAt} />
                    </div>

                    <div className="border-t border-line/70 bg-paper/50 px-[16px] py-[10px] flex items-center justify-between gap-[8px]">
                      <div className="flex items-center gap-[6px]">
                        <button
                          type="button"
                          data-action="bookmark"
                          title={trip.isBookmarked ? '取消收藏' : '收藏'}
                          aria-label={`${trip.isBookmarked ? '取消收藏' : '收藏'} ${trip.title}`}
                          aria-pressed={trip.isBookmarked === true}
                          aria-disabled={busyId !== null}
                          onClick={(event) => {
                            event.stopPropagation()
                            void handleBookmark(trip)
                          }}
                          className={`grid size-[32px] place-items-center rounded-[5px] border transition-colors aria-disabled:opacity-50 pointer-coarse:size-10 ${
                            trip.isBookmarked
                              ? 'border-green bg-green/10 text-green'
                              : 'border-line bg-white text-muted hover:border-green hover:text-green'
                          }`}
                        >
                          <Bookmark
                            aria-hidden="true"
                            className="w-[14px]"
                            fill={trip.isBookmarked ? 'currentColor' : 'none'}
                          />
                        </button>
                        <button
                          type="button"
                          title={trip.isPinned ? '取消置顶' : '置顶'}
                          aria-label={`${trip.isPinned ? '取消置顶' : '置顶'} ${trip.title}`}
                          aria-disabled={busyId !== null}
                          onClick={(event) => {
                            event.stopPropagation()
                            void handlePin(trip)
                          }}
                          className={`grid size-[32px] place-items-center rounded-[5px] border transition-colors aria-disabled:opacity-50 pointer-coarse:size-10 ${
                            trip.isPinned
                              ? 'border-green bg-green/10 text-green'
                              : 'border-line bg-white text-muted hover:border-green hover:text-green'
                          }`}
                        >
                          {trip.isPinned ? (
                            <PinOff aria-hidden="true" className="w-[14px]" />
                          ) : (
                            <Pin aria-hidden="true" className="w-[14px]" />
                          )}
                        </button>
                        <button
                          type="button"
                          data-action="duplicate"
                          title="复制行程"
                          aria-label={`复制 ${trip.title}`}
                          aria-disabled={busyId !== null}
                          onClick={(event) => {
                            event.stopPropagation()
                            void handleDuplicate(trip)
                          }}
                          className="inline-flex h-[32px] items-center gap-[4px] rounded-[5px] border border-line bg-white px-[9px] text-[12px] text-muted transition-colors hover:border-green hover:text-green aria-disabled:opacity-50"
                        >
                          <Copy aria-hidden="true" className="w-[13px]" />
                          复制
                        </button>
                      </div>
                      <div className="flex items-center gap-[6px]">
                        <button
                          type="button"
                          data-action="rename"
                          title="重命名"
                          aria-label={`重命名 ${trip.title}`}
                          onClick={(event) => {
                            event.stopPropagation()
                            startRename(trip)
                          }}
                          className="grid h-[32px] w-[32px] place-items-center border border-line bg-white rounded-[5px] text-muted hover:text-green hover:border-green transition-colors"
                        >
                          <Pencil aria-hidden="true" className="w-[14px]" />
                        </button>
                        <button
                          type="button"
                          data-action="delete"
                          title="删除"
                          aria-label={`删除 ${trip.title}`}
                          onClick={(event) => {
                            event.stopPropagation()
                            setActionError(null)
                            setDeleting(trip)
                          }}
                          className="grid h-[32px] w-[32px] place-items-center border border-line bg-white rounded-[5px] text-muted hover:text-red hover:border-red transition-colors"
                        >
                          <Trash2 aria-hidden="true" className="w-[14px]" />
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </li>
            )
          })}
        </ul>
      </main>

      {/* 更换封面 */}
      {coverPicking && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-ink/40 px-[16px]"
          onClick={() => {
            setCoverPicking(null)
            setCoverError(null)
          }}
        >
          <div
            id="trip-cover-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="trip-cover-title"
            className="w-full max-w-[560px] bg-white border border-line rounded-[8px] p-[22px]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-[12px]">
              <div>
                <h3 id="trip-cover-title" className="text-[16px] font-[600]">
                  更换封面 · {coverPicking.title}
                </h3>
                <p className="mt-[4px] text-[12px] text-muted">
                  选择一套风景主题封面，或恢复根据目的地关键词自动匹配的默认封面。
                </p>
              </div>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => {
                  setCoverPicking(null)
                  setCoverError(null)
                }}
                className="text-muted"
              >
                <X aria-hidden="true" className="w-[16px]" />
              </button>
            </div>
            <div className="mt-[16px] grid grid-cols-2 sm:grid-cols-4 gap-[10px]">
              {TRIP_COVER_PRESETS.map((preset) => {
                const active = coverPicking.coverImage === preset.id
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void handleCoverSelect(coverPicking, preset.id)}
                    className={`overflow-hidden rounded-[6px] border text-left transition-colors ${
                      active ? 'border-green ring-1 ring-green' : 'border-line hover:border-green'
                    }`}
                  >
                    <img src={preset.imageUrl} alt="" className="h-[68px] w-full object-cover" />
                    <span className="block px-[8px] py-[6px] text-[12px] font-[550] text-ink">
                      {preset.label}
                    </span>
                  </button>
                )
              })}
            </div>
            {coverError && (
              <p id="trip-cover-error" role="alert" className="mt-[12px] text-[12px] text-red">
                {coverError}
              </p>
            )}
            <div className="mt-[18px] flex items-center justify-between gap-[10px]">
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => void handleCoverSelect(coverPicking, '')}
                className="h-[34px] px-[12px] border border-line rounded-[5px] text-[12px] text-muted hover:border-green hover:text-green"
              >
                恢复自动匹配
              </button>
              <button
                type="button"
                onClick={() => {
                  setCoverPicking(null)
                  setCoverError(null)
                }}
                className="h-[34px] px-[14px] border border-line rounded-[5px] text-[12px] text-muted"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 删除确认 —— 不允许静默丢数据 */}
      {deleting && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-ink/40 px-[16px]"
          onClick={() => setDeleting(null)}
        >
          <div
            id="trip-delete-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="trip-delete-title"
            className="w-full max-w-[420px] bg-white border border-line rounded-[8px] p-[24px]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-[12px]">
              <h3 id="trip-delete-title" className="text-[16px] font-[600]">
                删除行程
              </h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setDeleting(null)}
                className="text-muted"
              >
                <X aria-hidden="true" className="w-[16px]" />
              </button>
            </div>
            <p className="mt-[12px] text-[13px] text-muted leading-[1.8]">
              确定删除行程「{deleting.title}
              」吗？行程内的天数、清单与笔记会一并删除，删除后无法恢复。
            </p>
            <div className="mt-[20px] flex justify-end gap-[10px]">
              <button
                type="button"
                onClick={() => setDeleting(null)}
                className="h-[36px] px-[16px] border border-line rounded-[5px] text-[13px] text-muted"
              >
                取消
              </button>
              <button
                id="trip-delete-confirm"
                type="button"
                disabled={busyId !== null}
                onClick={() => void handleDeleteConfirm()}
                className="h-[36px] px-[16px] rounded-[5px] bg-red text-white text-[13px] font-[550] disabled:opacity-50"
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

async function submitTripCreation(
  request: () => Promise<ApiResult<TripSummary>>,
  setBusy: (busy: boolean) => void,
  setError: (error: string | null) => void,
  onSuccess: (trip: TripSummary) => void,
): Promise<void> {
  setError(null)
  setBusy(true)
  const result = await request()
  setBusy(false)
  if (!result.ok) {
    setError(result.error)
    return
  }
  onSuccess(result.data)
}
