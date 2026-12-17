import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import {
  crossDayTransfer,
  dayDateLabel,
  formatLegDisplayLabel,
  formatLegLabel,
  legQuality,
  legsByPair,
  type WorkbenchDay,
  type WorkbenchItem,
  type WorkbenchLeg,
} from '../../domain/workbench'
import { fetchChecklist, fetchNotes, type ChecklistItem, type NoteItem } from '../../domain/tools'
import { formatTripSchedule, type TripSummary } from '../../domain/tripList'
import { type TripCanvasData } from '../../domain/workbenchApi'

export type WorkbenchPrintSheetProps = {
  trip: TripSummary
  confirmedCanvas: PrintSnapshot
  prepareCanvas: () => Promise<(() => PrintCanvasResult | null) | null>
  onPrint: () => void
}

export type WorkbenchPrintSheetHandle = {
  printCurrentSnapshot: () => Promise<void>
}

type AuxiliaryState = {
  notes: NoteItem[] | null
  checklist: ChecklistItem[] | null
  notesFailed: boolean
  checklistFailed: boolean
}

type PrintSnapshot = Pick<TripCanvasData, 'trip' | 'days' | 'legs'>
type PrintCanvasResult = { snapshot: PrintSnapshot | null; stale: boolean }

/** Current-trip print projection; no legacy guide or browser accommodation state is read here. */
const WorkbenchPrintSheet = forwardRef<WorkbenchPrintSheetHandle, WorkbenchPrintSheetProps>(
  function WorkbenchPrintSheet({ trip, confirmedCanvas, prepareCanvas, onPrint }, ref) {
    const [snapshot, setSnapshot] = useState<PrintSnapshot>(confirmedCanvas)
    const [canvasFailed, setCanvasFailed] = useState(false)
    const [auxiliary, setAuxiliary] = useState<AuxiliaryState>({
      notes: null,
      checklist: null,
      notesFailed: false,
      checklistFailed: false,
    })
    const scopeRef = useRef<{ tripId: string; sequence: number; printing: boolean } | null>(null)

    useLayoutEffect(() => {
      const scope = { tripId: trip.id, sequence: 0, printing: false }
      scopeRef.current = scope
      return () => {
        if (scopeRef.current === scope) scopeRef.current = null
      }
    }, [trip.id])

    useEffect(() => {
      setSnapshot(confirmedCanvas)
    }, [confirmedCanvas])

    const loadSnapshot = useCallback(
      async (printRequested: boolean) => {
        const scope = scopeRef.current
        if (scope?.tripId !== trip.id || scope.printing) return
        if (printRequested) scope.printing = true
        const sequence = ++scope.sequence
        try {
          const [canvas, notes, checklist] = await Promise.all([
            prepareCanvas(),
            fetchNotes(trip.id),
            fetchChecklist(trip.id),
          ])
          if (scopeRef.current !== scope || sequence !== scope.sequence) return

          const current = canvas?.()
          if (!current?.snapshot) return
          const printSnapshot = current.snapshot
          const commitSnapshot = () => {
            setSnapshot(printSnapshot)
            setCanvasFailed(current.stale)
            setAuxiliary((previous) => ({
              notes: notes.ok ? notes.data : previous.notes,
              checklist: checklist.ok ? checklist.data : previous.checklist,
              notesFailed: !notes.ok,
              checklistFailed: !checklist.ok,
            }))
          }
          if (printRequested) {
            // window.print snapshots the DOM synchronously, not the next React render.
            flushSync(commitSnapshot)
            if (scopeRef.current === scope) onPrint()
          } else {
            commitSnapshot()
          }
        } finally {
          if (printRequested) scope.printing = false
        }
      },
      [onPrint, prepareCanvas, trip.id],
    )

    useImperativeHandle(ref, () => ({ printCurrentSnapshot: () => loadSnapshot(true) }), [
      loadSnapshot,
    ])
    useEffect(() => {
      void loadSnapshot(false)
    }, [loadSnapshot])

    const schedule = [...snapshot.days].sort(
      (a, b) => a.index - b.index || a.id.localeCompare(b.id),
    )
    const scheduleLabel = formatTripSchedule(snapshot.trip) || '日期待定'
    return (
      <div id="print-itinerary">
        <section className="print-sheet-header">
          <p className="eyebrow">TRIP WORKBENCH / CURRENT PLAN</p>
          <h1>{snapshot.trip.title || '未命名行程'}</h1>
          <p className="print-sheet-summary">{scheduleLabel}</p>
          <p className="print-sheet-note">
            {canvasFailed
              ? '当前服务器行程快照暂不可用，本次打印保留上次已加载内容。'
              : snapshot.trip.dateStatus === 'unspecified' ||
                  snapshot.trip.dateStatus === 'tentative'
                ? '日期待定；请先在旅记对话中确认出发日期，再安排具体天次。'
                : '行程内容来自当前服务器数据；路线出发前请以实时导航为准。'}
          </p>
        </section>

        <section className="print-days" aria-label="当前行程">
          {schedule.map((day, index) => {
            const previousDay = schedule[index - 1]
            const route = workbenchPrintRoute(day, snapshot.legs, previousDay)
            const items = [...day.items].sort(
              (a, b) => a.order - b.order || a.id.localeCompare(b.id),
            )
            return (
              <article
                className="print-day"
                data-print-day={day.id}
                data-day-index={day.index}
                key={day.id}
              >
                <header className="print-day-heading">
                  <div>
                    <p className="eyebrow">
                      DAY {String(day.index + 1).padStart(2, '0')}{' '}
                      {dayDateLabel(day.date) || '日期待定'}
                    </p>
                    <h2>{day.theme || `第 ${day.index + 1} 天`}</h2>
                  </div>
                  <span className="tag">{items.length} 项</span>
                </header>

                <div
                  className={`print-route${route.status === 'pending' ? ' is-stale' : ''}`}
                  data-route-status={route.status}
                >
                  <span className="print-route-label">路线</span>
                  <strong>
                    {route.from || '起点待定'} → {route.to || '终点待定'}
                  </strong>
                  <b>{route.label}</b>
                  <p>{route.note}</p>
                </div>

                <div className="print-workbench-cards">
                  {items.length === 0 && (
                    <p className="print-workbench-unavailable">这一天还没有安排。</p>
                  )}
                  {items.map((item, itemIndex) => (
                    <PrintItem key={item.id} item={item} order={itemIndex + 1} />
                  ))}
                </div>
              </article>
            )
          })}
          {schedule.length === 0 && (
            <p className="print-workbench-unavailable">当前行程还没有安排天次。</p>
          )}
        </section>

        {auxiliary.notes !== null ? (
          <section className="print-workbench-notes" aria-label="行程便签">
            <h2>行程便签</h2>
            {auxiliary.notesFailed && <p>便签刷新失败，保留上次内容。</p>}
            {auxiliary.notes.length > 0 ? (
              <ul>
                {auxiliary.notes.map((note) => (
                  <li key={note.id}>{note.content || '（空便签）'}</li>
                ))}
              </ul>
            ) : (
              <p>暂无便签。</p>
            )}
          </section>
        ) : auxiliary.notesFailed ? (
          <p className="print-workbench-unavailable">便签数据暂不可用。</p>
        ) : null}

        {auxiliary.checklist !== null ? (
          <section className="print-workbench-checklist" aria-label="行前清单">
            <h2>行前清单</h2>
            {auxiliary.checklistFailed && <p>清单刷新失败，保留上次内容。</p>}
            {auxiliary.checklist.length > 0 ? (
              <ul>
                {auxiliary.checklist.map((item) => (
                  <li key={item.id}>
                    {item.done ? '已完成 · ' : '待办 · '}
                    {item.content}
                  </li>
                ))}
              </ul>
            ) : (
              <p>暂无清单。</p>
            )}
          </section>
        ) : auxiliary.checklistFailed ? (
          <p className="print-workbench-unavailable">清单数据暂不可用。</p>
        ) : null}
      </div>
    )
  },
)

export default WorkbenchPrintSheet

function PrintItem({ item, order }: { item: WorkbenchItem; order: number }) {
  const image = item.images[0]
  return (
    <article
      className={`print-workbench-item${item.type === 'stay' ? ' print-stay' : ''}`}
      data-print-item={item.id}
      data-print-item-type={item.type}
    >
      <span className="print-workbench-item-order">{order}</span>
      <div>
        <strong>{item.title || '未命名安排'}</strong>
        {item.poi && (
          <p>
            {item.poi.name}
            {item.poi.category ? ` · ${item.poi.category}` : ''}
            {item.poi.address ? ` · ${item.poi.address}` : ''}
          </p>
        )}
        {item.note && (
          <p>
            <b>备注</b>
            {item.note}
          </p>
        )}
        {item.poi?.accommodationNotes && (
          <p>
            <b>住宿备注</b>
            {item.poi.accommodationNotes}
          </p>
        )}
        {item.pending && <p className="print-workbench-pending">待定，需出发前确认</p>}
      </div>
      {image && <img src={image.url} alt="" />}
    </article>
  )
}

export type WorkbenchPrintRoute = {
  from: string
  to: string
  label: string
  note: string
  status: 'measured' | 'estimate' | 'partial' | 'pending'
}

/** Derive one printable route block from the supplied current day/card/leg rows. */
export function workbenchPrintRoute(
  day: WorkbenchDay,
  legs: WorkbenchLeg[],
  previousDay?: WorkbenchDay,
): WorkbenchPrintRoute {
  const items = [...day.items].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  const incoming = previousDay ? crossDayTransfer(previousDay, day, legs) : null
  const lookup = legsByPair(legs)
  const routeLegs = [
    ...(incoming ? [incoming.leg] : []),
    ...items.slice(1).map((item, index) => lookup.get(`${items[index]?.id}|${item.id}`) ?? null),
  ]
  const usable = routeLegs.filter(
    (leg): leg is WorkbenchLeg => leg !== null && formatLegLabel(leg) !== '',
  )
  const from = incoming?.fromTitle ?? items[0]?.title ?? ''
  const to = items.at(-1)?.title ?? incoming?.toTitle ?? ''
  if (usable.length === 0) {
    return {
      from,
      to,
      label: '路线待查询',
      note: '当前没有完整路线数据，出发前请使用实时导航。',
      status: 'pending',
    }
  }
  const complete = usable.length === routeLegs.length
  const status = complete
    ? usable.some((leg) => legQuality(leg) !== 'measured')
      ? 'estimate'
      : 'measured'
    : 'partial'
  const summaryLeg: WorkbenchLeg = {
    id: usable[0]!.id,
    fromItemId: usable[0]!.fromItemId,
    toItemId: usable[0]!.toItemId,
    mode: usable[0]!.mode,
    polyline: null,
    // This synthetic total has no independently sourced precise aliases.
    distanceKm: usable.reduce((sum, leg) => sum + leg.distanceKm, 0),
    durationMin: usable.reduce((sum, leg) => sum + leg.durationMin, 0),
    quality: status === 'measured' ? 'measured' : 'estimate',
  }
  const label = formatLegDisplayLabel(summaryLeg)
  return {
    from,
    to,
    label: label ? `${label}${complete ? '' : '（部分路线）'}` : '路线待查询',
    note:
      status === 'measured'
        ? '路线来自已测量的路线服务结果。'
        : complete
          ? '距离与时长为规划参考，路线服务返回后会更新。'
          : '仅部分路段有数据，完整路线返回后会更新；出发前请使用实时导航。',
    status,
  }
}
