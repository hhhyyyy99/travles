/**
 * 列表视图 (ticket 10) — the center column's single-day vertical timeline.
 * Date tabs across the top switch days ("10.02 周五", with a "+" tab to
 * append a day); below, one day renders as a vertical timeline: stay rows,
 * transport-leg rows between cards, and item cards reusing the canvas card
 * component so both views stay visually consistent and render the same
 * server data (GET /api/trips/:id/canvas).
 */
import { useEffect, useRef, useState } from 'react'
import { BedDouble, Car, Trash2, WandSparkles } from 'lucide-react'
import {
  dayAccentColor,
  dayDateLabel,
  crossDayTransfers,
  formatLegDisplayLabel,
  formatLegLabel,
  isLongDriveLeg,
  legQuality,
  legsByPair,
  longDriveWarningText,
  weekdayLabel,
  type WorkbenchDay,
  type WorkbenchItem,
  type WorkbenchLeg,
} from '../../domain/workbench'
import { CanvasCard, CrossDayLeg } from './CanvasColumn'
import CrossDayDriveWarning from './CrossDayDriveWarning'
import EditableTheme from './EditableTheme'

export type ListViewColumnProps = {
  days: WorkbenchDay[]
  legs: WorkbenchLeg[]
  onAddDay?: () => void
  onThemeSave?: (dayId: string, theme: string) => void
  onDeleteDay?: (day: WorkbenchDay) => void
  onOptimizeDay?: (day: WorkbenchDay) => void
  syncing?: boolean
  onCardClick?: (itemId: string) => void
  highlightItemId?: string | null
}

export default function ListViewColumn({
  days,
  legs,
  onAddDay,
  onThemeSave,
  onDeleteDay,
  onOptimizeDay,
  syncing = false,
  onCardClick,
  highlightItemId,
}: ListViewColumnProps) {
  const legLookup = legsByPair(legs)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // Days seen so far, so a freshly added day can auto-select itself.
  const knownDayIds = useRef<Set<string>>(new Set())

  useEffect(() => {
    const seen = knownDayIds.current
    const fresh = days.find((day) => !seen.has(day.id))
    for (const day of days) seen.add(day.id)
    if (fresh) setSelectedId(fresh.id)
  }, [days])

  useEffect(() => {
    if (!highlightItemId) return
    const containingDay = days.find((day) => day.items.some((item) => item.id === highlightItemId))
    if (containingDay) setSelectedId(containingDay.id)
  }, [days, highlightItemId])

  const selected = days.find((day) => day.id === selectedId) ?? days[0] ?? null
  const crossDayTransfer = selected
    ? crossDayTransfers(days, legs).find((transfer) => transfer.toDayId === selected.id)
    : undefined

  return (
    <div
      id="workbench-list"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent"
      aria-busy={syncing}
    >
      {syncing && (
        <div
          data-list-syncing
          className="lj-float-pill pointer-events-none absolute right-[16px] top-[58px] z-[10] inline-flex items-center gap-[5px] rounded-full px-[10px] py-[5px] text-[11px] text-muted"
          aria-live="polite"
        >
          <span
            aria-hidden="true"
            className="workbench-spinner h-[11px] w-[11px] rounded-full border-2 border-line border-t-green"
          />
          路线重算中…
        </div>
      )}
      <div
        id="workbench-list-tabs"
        role="tablist"
        aria-label="按天切换列表"
        className="flex shrink-0 items-center gap-[8px] overflow-x-auto px-[16px] py-[10px]"
      >
        {days.map((day) => {
          const active = day.id === selected?.id
          return (
            <button
              key={day.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-list-tab={day.id}
              onClick={() => setSelectedId(day.id)}
              className={`flex shrink-0 items-center gap-[6px] rounded-full px-[12px] py-[5px] text-[12px] font-medium transition-all ${
                active
                  ? 'bg-green text-white shadow-[0_2px_8px_rgba(35,106,81,0.22)]'
                  : 'border border-black/[0.06] bg-white/90 text-muted hover:border-green/40 hover:text-ink'
              }`}
            >
              <span
                aria-hidden="true"
                className={`inline-block h-[8px] w-[8px] rounded-full ${active ? 'ring-1 ring-white/60' : ''}`}
                style={{ backgroundColor: dayAccentColor(day.color, day.index) }}
              />
              {dayDateLabel(day.date) || `D${day.index + 1}`}
              <span className={`text-[11px] ${active ? 'text-white/85' : ''}`}>
                {weekdayLabel(day.date) || `D${day.index + 1}`}
              </span>
            </button>
          )
        })}
        {onAddDay && (
          <button
            type="button"
            data-action="add-day"
            onClick={onAddDay}
            title="添加一天"
            aria-label="添加一天"
            className="grid h-[28px] w-[28px] shrink-0 place-items-center rounded-full border border-dashed border-black/[0.14] bg-white/85 text-[14px] text-muted hover:border-green hover:text-green transition-colors"
          >
            +
          </button>
        )}
      </div>

      {selected === null ? (
        <p
          id="workbench-list-empty"
          className="m-[16px] self-center rounded-[18px] border border-dashed border-line bg-white/85 px-[32px] py-[40px] text-[13px] text-muted shadow-sm"
        >
          这份行程还没有安排 —— 等旅记帮你规划，或稍后再来看看。
        </p>
      ) : (
        <DayTimeline
          day={selected}
          legLookup={legLookup}
          onThemeSave={onThemeSave}
          onDeleteDay={onDeleteDay}
          onOptimizeDay={onOptimizeDay}
          onCardClick={onCardClick}
          highlightItemId={highlightItemId}
          crossDayTransfer={crossDayTransfer}
        />
      )}
    </div>
  )
}

function DayTimeline({
  day,
  legLookup,
  onThemeSave,
  onDeleteDay,
  onOptimizeDay,
  onCardClick,
  highlightItemId,
  crossDayTransfer,
}: {
  day: WorkbenchDay
  legLookup: Map<string, WorkbenchLeg>
  onThemeSave?: (dayId: string, theme: string) => void
  onDeleteDay?: (day: WorkbenchDay) => void
  onOptimizeDay?: (day: WorkbenchDay) => void
  onCardClick?: (itemId: string) => void
  highlightItemId?: string | null
  crossDayTransfer?: ReturnType<typeof crossDayTransfers>[number]
}) {
  const accent = dayAccentColor(day.color, day.index)
  const dateLabel = dayDateLabel(day.date) || `D${day.index + 1}`
  return (
    <section
      data-list-day={day.id}
      className="mx-auto my-[16px] flex w-full max-w-[580px] flex-col rounded-[18px] border border-black/[0.06] bg-white shadow-[0_4px_18px_rgba(0,0,0,0.05)]"
    >
      <header className="shrink-0 border-b border-black/[0.05] px-[18px] py-[14px]">
        <div className="flex items-center gap-[8px]">
          <span
            aria-hidden="true"
            className="inline-block h-[10px] w-[10px] rounded-full"
            style={{ backgroundColor: accent }}
          />
          <span className="text-[14px] font-[600]" style={{ color: accent }}>
            {dateLabel}
          </span>
          <span className="text-[12px] text-muted">{weekdayLabel(day.date)}</span>
          <span className="text-[11px] text-muted">D{day.index + 1}</span>
          <span className="ml-auto text-[11px] text-muted">{day.items.length} 项</span>
          {onOptimizeDay && (
            <button
              type="button"
              data-action="optimize-day"
              data-day-id={day.id}
              title={`优化 ${dateLabel}`}
              aria-label={`优化 ${dateLabel}`}
              onClick={() => onOptimizeDay(day)}
              className="grid h-[22px] w-[22px] place-items-center rounded-[4px] text-muted hover:text-green transition-colors"
            >
              <WandSparkles aria-hidden="true" className="w-[13px]" />
            </button>
          )}
          {onDeleteDay && (
            <button
              type="button"
              data-action="delete-day"
              data-day-id={day.id}
              title={`删除 ${dateLabel}`}
              aria-label={`删除天 ${dateLabel}`}
              onClick={() => onDeleteDay(day)}
              className="grid h-[22px] w-[22px] place-items-center rounded-[4px] text-muted hover:text-[#b75342] transition-colors"
            >
              <Trash2 aria-hidden="true" className="w-[13px]" />
            </button>
          )}
        </div>
        {onThemeSave && <EditableTheme dayId={day.id} theme={day.theme} onSave={onThemeSave} />}
      </header>
      {crossDayTransfer && (
        <div className="flex flex-col gap-[6px] px-[14px] pt-[12px]">
          <CrossDayLeg transfer={crossDayTransfer} />
          {crossDayTransfer.longDrive && <CrossDayDriveWarning warning={crossDayTransfer} />}
        </div>
      )}
      <div className="flex flex-col gap-[12px] p-[14px]">
        {day.items.length === 0 && (
          <p className="py-[12px] text-center text-[12px] text-muted">这一天还没有安排。</p>
        )}
        {day.items.map((item, i) => (
          <div key={item.id} className="flex flex-col gap-[12px]">
            {i > 0 && <LegRow leg={legLookup.get(`${day.items[i - 1]?.id}|${item.id}`) ?? null} />}
            {item.type === 'stay' ? (
              <StayRow
                item={item}
                accent={accent}
                onClick={onCardClick ? () => onCardClick(item.id) : undefined}
                highlighted={highlightItemId === item.id}
              />
            ) : (
              <CanvasCard
                item={item}
                order={i + 1}
                accent={accent}
                onClick={onCardClick ? () => onCardClick(item.id) : undefined}
                highlighted={highlightItemId === item.id}
              />
            )}
          </div>
        ))}
      </div>
    </section>
  )
}

/** 住宿行 — the stay card's compact list form (bed icon + title + note). */
function StayRow({
  item,
  accent,
  onClick,
  highlighted = false,
}: {
  item: WorkbenchItem
  accent: string
  onClick?: () => void
  highlighted?: boolean
}) {
  const cover = item.images[0]?.url ?? null
  return (
    <article
      data-list-stay={item.id}
      data-card-type={item.type}
      onClick={onClick}
      onKeyDown={(event) => {
        if (onClick && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          onClick()
        }
      }}
      tabIndex={onClick ? 0 : undefined}
      className="flex items-center gap-[10px] overflow-hidden rounded-[6px] border border-line border-l-[3px] bg-white px-[10px] py-[8px] shadow-sm"
      style={{
        borderLeftColor: '#3f7d5c',
        ...(highlighted ? { boxShadow: `0 0 0 2px ${accent}` } : {}),
      }}
    >
      <span
        aria-hidden="true"
        className="grid h-[24px] w-[24px] shrink-0 place-items-center rounded-full text-white"
        style={{ backgroundColor: accent }}
      >
        <BedDouble className="w-[13px]" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-[6px]">
          <h3 className="text-[13px] font-[550] text-ink">{item.title}</h3>
          <span
            data-card-type-badge={item.type}
            className="inline-flex shrink-0 items-center gap-[3px] rounded-[4px] bg-[#3f7d5c] px-[6px] py-[1px] text-[10px] text-white"
          >
            <BedDouble aria-hidden="true" className="h-[10px] w-[10px]" />
            住宿
          </span>
        </div>
        {item.poi !== null && (
          <p className="mt-[2px] truncate text-[11px] text-muted">
            {item.poi.category ? `${item.poi.category} · ` : ''}
            {item.poi.name}
          </p>
        )}
        {item.note && <p className="mt-[2px] text-[12px] text-muted leading-[1.6]">{item.note}</p>}
      </div>
      {item.pending && (
        <span className="rounded-[4px] border border-[#b75342] px-[6px] py-[1px] text-[10px] text-[#b75342]">
          待定
        </span>
      )}
      {cover !== null && (
        <img src={cover} alt="" className="h-[40px] w-[56px] shrink-0 rounded-[4px] object-cover" />
      )}
    </article>
  )
}

/** 交通段行 — vertical variant of the canvas leg chip. */
function LegRow({ leg }: { leg: WorkbenchLeg | null }) {
  const label = formatLegLabel(leg)
  if (!leg) return null
  const pending = !label && leg.distanceKm <= 0 && leg.durationMin <= 0
  if (!label && !pending) return null
  const quality = legQuality(leg)
  const estimated = !pending && (quality === 'reference' || quality === 'estimate')
  const longDrive = !pending && isLongDriveLeg(leg)
  const displayLabel = pending ? '路线待查询' : formatLegDisplayLabel(leg)
  return (
    <div
      data-list-leg={leg.id}
      data-leg-quality={pending ? 'pending' : quality}
      data-leg-warning={longDrive ? leg.id : undefined}
      aria-label={
        pending
          ? '路线待查询'
          : estimated
            ? `预估路线：${displayLabel}`
            : `驾车路线：${displayLabel}`
      }
      title={
        longDrive
          ? longDriveWarningText(leg)
          : pending
            ? '路线待查询'
            : estimated
              ? '直线估算，路线服务返回后会更新'
              : '高德驾车路线'
      }
      className={`flex items-center gap-[6px] rounded-[999px] border px-[10px] py-[3px] text-[11px] ${
        longDrive
          ? 'border-[#b75342]/50 bg-[#fff5f2] text-[#b75342]'
          : 'border-line bg-paper text-muted'
      }`}
    >
      <Car aria-hidden="true" className="w-[12px]" />
      {displayLabel}
      {longDrive && <span data-leg-warning-label>超长，建议拆分</span>}
    </div>
  )
}
