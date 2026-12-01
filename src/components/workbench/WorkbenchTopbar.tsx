/**
 * 工作台顶栏 (ticket 04) — back entry, trip title and the same date-range
 * badge the trip list uses ("10.02至10.08 7天6晚", reused formatters).
 */
import { ArrowLeft, BedDouble, CalendarDays, Printer, WandSparkles } from 'lucide-react'
import { formatTripSchedule, type TripSummary } from '../../domain/tripList'

export default function WorkbenchTopbar({
  trip,
  onBack,
  onOptimize,
  optimizing = false,
  onPrint,
  onOpenStays,
}: {
  trip: TripSummary
  onBack: () => void
  onOptimize?: () => void
  optimizing?: boolean
  onPrint?: () => void
  onOpenStays?: () => void
}) {
  const badge = formatTripSchedule(trip)
  return (
    <header
      id="workbench-topbar"
      className="flex h-[58px] shrink-0 items-center gap-[8px] border-b border-black/[0.06] bg-white/95 px-[12px] backdrop-blur sm:gap-[12px] sm:px-[16px]"
    >
      <div className="flex min-w-0 items-center gap-[8px] rounded-full bg-[#f3f6f7] py-[3px] pr-[12px] pl-[3px] sm:pr-[14px]">
        <button
          id="workbench-back"
          type="button"
          title="返回行程列表"
          aria-label="返回行程列表"
          onClick={onBack}
          className="grid h-[32px] w-[32px] shrink-0 place-items-center rounded-full bg-white text-ink shadow-2xs transition-colors hover:bg-green hover:text-white"
        >
          <ArrowLeft aria-hidden="true" className="w-[15px]" />
        </button>
        <h1
          id="workbench-trip-title"
          className="truncate text-[14px] font-[650] text-ink sm:text-[14.5px]"
        >
          {trip.title}
        </h1>
      </div>
      {badge && (
        <span
          id="workbench-trip-badge"
          className="inline-flex shrink-0 items-center gap-[5px] rounded-full bg-[#f3f6f7] px-[9px] py-[5px] text-[11px] text-muted sm:gap-[6px] sm:px-[12px] sm:text-[12px]"
        >
          <CalendarDays aria-hidden="true" className="w-[13px] text-green" />
          <span className="whitespace-nowrap">{badge}</span>
        </span>
      )}
      {onOptimize && (
        <button
          type="button"
          data-action="route-optimize"
          title="生成路线优化建议"
          aria-label="生成路线优化建议"
          disabled={optimizing}
          onClick={onOptimize}
          className="ml-auto inline-flex h-[32px] shrink-0 whitespace-nowrap items-center gap-[5px] rounded-full bg-green-soft px-[12px] text-[12px] font-[550] text-green transition-colors hover:bg-green hover:text-white disabled:opacity-50"
        >
          <WandSparkles aria-hidden="true" className="w-[13px]" />
          {optimizing ? '生成中…' : '路线优化'}
        </button>
      )}
      {onPrint && (
        <button
          type="button"
          id="workbench-print"
          data-action="print-workbench"
          title="打印当前行程"
          aria-label="打印当前行程"
          onClick={onPrint}
          className="grid h-[32px] w-[32px] shrink-0 place-items-center rounded-full border border-black/[0.08] bg-white text-muted transition-colors hover:border-green hover:text-green"
        >
          <Printer aria-hidden="true" className="w-[14px]" />
        </button>
      )}
      {onOpenStays && (
        <button
          type="button"
          data-action="edit-workbench-stays"
          title="编辑当前行程住宿"
          aria-label="编辑当前行程住宿"
          onClick={onOpenStays}
          className="grid h-[32px] w-[32px] shrink-0 place-items-center rounded-full border border-black/[0.08] bg-white text-muted transition-colors hover:border-green hover:text-green"
        >
          <BedDouble aria-hidden="true" className="w-[14px]" />
        </button>
      )}
    </header>
  )
}
