/**
 * 左栏 AI 对话 (tickets 06/07) — the chat loop against the backend planner
 * agent, now rendering the clarify-round protocol:
 *
 * - Framework/prose text renders as a small markdown subset (headings, bold,
 *   lists) with inline POI links; clicking a POI link calls `onFocusPoi` so
 *   the workbench focuses the map (placeholder logs it until ticket 05).
 * - Clarify rounds carry option chips (`meta.chips`); clicking a chip sends
 *   its `value` as the user's reply through the same SSE endpoint.
 * - "思考完成" (think) and "来源" (sources) collapsibles render on assistant
 *   messages when present, hidden otherwise; AI messages have a copy button.
 * - Ticket 08: plan rounds that write through apply_trip_patch surface an
 *   inline "已写入行程" summary card (expandable to the change counters);
 *   onAppliedPatch also calls `onTripPatched` so the workbench refetches
 *   /canvas and the three columns + map redraw live.
 * - History is loaded from GET /api/trips/:id/messages on mount (refresh-safe)
 *   and includes the persisted meta fields; sending POSTs
 *   /api/trips/:id/messages and renders the SSE reply incrementally
 *   (start → delta… → meta → done).
 * - Stream/HTTP errors surface as a banner with per-failure guidance
 *   (spec 用户故事 25); the history stays untouched.
 */
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  Check,
  Copy,
  FileText,
  ListChecks,
  MessageCircle,
  PanelLeftClose,
  Route,
  SendHorizontal,
} from 'lucide-react'
import {
  fetchChatHistory,
  sendChatMessage,
  type AppliedPatchRecord,
  type ChatMessage,
  type ChatMessageMeta,
  type ChatPoiLink,
  type ChatRoundWarning,
  type ChatStreamError,
} from '../../domain/chat'
import { subscribeTripEvents } from '../../domain/tripEvents'
import { parseAssistantContent, type InlineSpan } from '../../domain/chatMarkdown'
import type {
  AiProposalState,
  ProposalKind,
  ProposalRequest,
  AiProposal,
} from '../../domain/aiProposals'

/**
 * First-screen starter questions, shown while the trip has no conversation
 * history yet (PRD §4.1 F1「下一步建议问题 chips」). Clicking one sends it
 * exactly like a typed message, so an empty workbench still offers a way in.
 */
const CHAT_STARTERS = [
  '这趟行程怎么安排才不赶？',
  '沿路有哪些值得吃的和值得带的？',
  '帮我把路线顺一顺，少绕路、多玩几个地方',
] as const

type SendState =
  { status: 'idle' } | { status: 'sending' } | { status: 'error'; error: ChatStreamError | string }

export default function ChatPanel({
  tripId,
  initialPrompt,
  onCollapse,
  onFocusPoi,
  onTripPatched,
  proposalState,
  onRequestProposal,
  onApplyProposal,
  onCancelProposal,
  onRetryProposal,
}: {
  tripId: string
  /** One-shot sentence supplied by quick intake; sent after empty history loads. */
  initialPrompt?: string
  onCollapse?: () => void
  /** Clicking an inline POI link in an AI message (ticket 07, map linkage). */
  onFocusPoi?: (poi: ChatPoiLink) => void
  /**
   * Ticket 08: the plan round just wrote the trip — the workbench refetches
   * /canvas so the middle column and the map redraw live.
   */
  onTripPatched?: () => void
  /** Ticket 13: preview/apply/cancel controls for AI proposal flows. */
  proposalState?: AiProposalState
  onRequestProposal?: (request: ProposalRequest) => void
  onApplyProposal?: () => void
  onCancelProposal?: () => void
  onRetryProposal?: () => void
}) {
  const [history, setHistory] = useState<ChatMessage[]>([])
  const [historyLoading, setHistoryLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [sendState, setSendState] = useState<SendState>({ status: 'idle' })
  const [streamText, setStreamText] = useState<string | null>(null)
  const [streamMeta, setStreamMeta] = useState<ChatMessageMeta | null>(null)
  const [streamPatch, setStreamPatch] = useState<AppliedPatchRecord | null>(null)
  // Event-driven history reads can finish after a local send. Keep an older
  // response from replacing the optimistic or just-persisted turn.
  const historyReadSeqRef = useRef(0)
  const localSendEpochRef = useRef(0)
  const sendingRef = useRef(false)
  const historyMountedRef = useRef(false)
  // Latest onTripPatched for the async send handler (avoid stale closures).
  const onTripPatchedRef = useRef(onTripPatched)
  onTripPatchedRef.current = onTripPatched
  const listRef = useRef<HTMLDivElement>(null)
  const initialPromptSentRef = useRef<string | null>(null)
  const scrollToEnd = () => {
    const list = listRef.current
    if (list) list.scrollTop = list.scrollHeight
  }

  useEffect(() => {
    let cancelled = false
    historyMountedRef.current = true
    setHistory([])
    setLoadError(null)
    setHistoryLoading(true)
    const requestSeq = ++historyReadSeqRef.current
    const sendEpoch = localSendEpochRef.current
    void fetchChatHistory(tripId).then((result) => {
      if (cancelled) return
      if (requestSeq === historyReadSeqRef.current && sendEpoch === localSendEpochRef.current) {
        if (result.ok) setHistory(result.data)
        else setLoadError(result.error)
      }
      setHistoryLoading(false)
    })
    return () => {
      cancelled = true
      historyMountedRef.current = false
    }
  }, [tripId])

  const sendInitialPrompt = useEffectEvent((prompt: string) => {
    void handleSend(prompt)
  })

  useEffect(() => {
    const prompt = initialPrompt?.trim()
    if (!prompt || historyLoading || loadError !== null || history.length > 0) return
    const key = `${tripId}:${prompt}`
    if (initialPromptSentRef.current === key) return
    initialPromptSentRef.current = key
    sendInitialPrompt(prompt)
  }, [history.length, historyLoading, initialPrompt, loadError, tripId])

  function retryHistory() {
    setHistoryLoading(true)
    setLoadError(null)
    const requestSeq = ++historyReadSeqRef.current
    const sendEpoch = localSendEpochRef.current
    void fetchChatHistory(tripId).then((result) => {
      if (!historyMountedRef.current || requestSeq !== historyReadSeqRef.current) return
      if (sendEpoch !== localSendEpochRef.current) {
        setHistoryLoading(false)
        return
      }
      if (result.ok) setHistory(result.data)
      else setLoadError(result.error)
      setHistoryLoading(false)
    })
  }

  // System notes and AI turns created in another tab arrive through the same
  // trip stream. Refresh only the persisted chat projection; the active local
  // stream remains untouched while another browser is writing.
  useEffect(() => {
    let active = true
    const unsubscribe = subscribeTripEvents(tripId, {
      onUpdate: (event) => {
        // The server publishes message_created before the local SSE `done`
        // event. Let done replace the optimistic bubble first; otherwise the
        // history read and done handler can append the same turn twice.
        if (!active || event.kind !== 'chat' || sendingRef.current) return
        const requestSeq = ++historyReadSeqRef.current
        const sendEpoch = localSendEpochRef.current
        void fetchChatHistory(tripId).then((result) => {
          if (
            !active ||
            requestSeq !== historyReadSeqRef.current ||
            sendEpoch !== localSendEpochRef.current ||
            !result.ok
          )
            return
          setHistory(result.data)
        })
      },
      onReconnect: () => {
        if (!active || sendingRef.current) return
        const requestSeq = ++historyReadSeqRef.current
        const sendEpoch = localSendEpochRef.current
        void fetchChatHistory(tripId).then((result) => {
          if (
            !active ||
            requestSeq !== historyReadSeqRef.current ||
            sendEpoch !== localSendEpochRef.current ||
            !result.ok
          )
            return
          setHistory(result.data)
        })
      },
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [tripId])

  useEffect(scrollToEnd, [history, streamText])

  const sending = sendState.status === 'sending'
  sendingRef.current = sending

  async function handleSend(content: string) {
    const trimmed = content.trim()
    if (trimmed === '' || sending) return
    localSendEpochRef.current += 1
    sendingRef.current = true
    setInput('')
    setSendState({ status: 'sending' })
    setStreamText('')
    setStreamMeta(null)
    setStreamPatch(null)

    // Optimistic user bubble (id prefixed local-, replaced on done).
    const optimistic: ChatMessage = {
      id: `local-${Date.now()}`,
      tripId,
      role: 'user',
      content: trimmed,
      createdAt: new Date().toISOString(),
    }
    setHistory((prev) => [...prev, optimistic])

    const result = await sendChatMessage(tripId, trimmed, {
      onDelta: (text) => setStreamText((prev) => (prev ?? '') + text),
      onMeta: (meta) => setStreamMeta((prev) => ({ ...(prev ?? {}), ...meta })),
      onAppliedPatch: (record) => {
        setStreamPatch(record)
        // The trip changed server-side — redraw the canvas + map live.
        onTripPatchedRef.current?.()
      },
      onError: (error) => setSendState({ status: 'error', error }),
    })

    if (result.ok) {
      setHistory((prev) => [
        ...prev.filter(
          (m) =>
            m.id !== optimistic.id &&
            m.id !== result.userMessage.id &&
            m.id !== result.assistantMessage.id,
        ),
        result.userMessage,
        result.assistantMessage,
      ])
      setSendState({ status: 'idle' })
    } else {
      setSendState((prev) =>
        prev.status === 'error' ? prev : { status: 'error', error: result.error },
      )
    }
    setStreamText(null)
    setStreamMeta(null)
    setStreamPatch(null)
  }

  return (
    <div className="flex h-full flex-col" aria-busy={historyLoading || sending}>
      <div className="flex items-center gap-[8px] px-[16px] pt-[12px] pb-[8px] text-[13.5px] font-[600]">
        <span className="grid h-[24px] w-[24px] place-items-center rounded-full bg-green-soft text-green">
          <MessageCircle aria-hidden="true" className="w-[13px]" />
        </span>
        <span className="text-green">旅记 AI</span>
        {onCollapse && (
          <button
            type="button"
            data-action="collapse-ai"
            title="收起 AI 栏"
            aria-label="收起 AI 栏"
            onClick={onCollapse}
            className="ml-auto grid h-[28px] w-[28px] place-items-center rounded-full bg-[#f3f6f7] text-muted transition-colors hover:bg-green-soft hover:text-green"
          >
            <PanelLeftClose aria-hidden="true" className="w-[14px]" />
          </button>
        )}
      </div>

      <div
        id="chat-list"
        ref={listRef}
        className="flex flex-1 flex-col gap-[10px] overflow-y-auto px-[12px] py-[12px]"
      >
        {loadError !== null && (
          <div className="mx-auto my-[12px] text-center text-[13px] leading-[1.8] text-muted">
            <p>{loadError}</p>
            <button
              type="button"
              data-action="retry-chat-history"
              onClick={retryHistory}
              className="mt-[8px] rounded-[5px] border border-line px-[10px] py-[4px] text-[12px] text-ink hover:border-green hover:text-green transition-colors"
            >
              重试读取对话
            </button>
          </div>
        )}
        {historyLoading && <ChatHistorySkeleton />}
        {loadError === null && !historyLoading && history.length === 0 && streamText === null && (
          <div className="mx-auto my-[6px] flex w-full flex-col gap-[10px]">
            <p className="text-center text-[13px] leading-[1.8] text-muted">
              和旅记说一句话，一起规划这段旅程。
            </p>
            <div data-chat-starters className="flex flex-col gap-[7px]">
              {CHAT_STARTERS.map((starter) => (
                <button
                  key={starter}
                  type="button"
                  data-chat-starter={starter}
                  disabled={sending}
                  onClick={() => void handleSend(starter)}
                  className="rounded-[10px] border border-line bg-white px-[12px] py-[9px] text-left text-[12.5px] leading-[1.6] text-ink transition-colors hover:border-green hover:text-green disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        )}
        {history.map((message) => (
          <ChatBubble
            key={message.id}
            message={message}
            sending={sending}
            onSend={handleSend}
            onFocusPoi={onFocusPoi}
          />
        ))}
        {streamText !== null && (
          <ChatBubble
            message={{
              id: 'streaming',
              tripId,
              role: 'assistant',
              content: streamText,
              createdAt: '',
            }}
            meta={streamMeta}
            appliedPatch={streamPatch}
            streaming
            sending={sending}
            onSend={handleSend}
            onFocusPoi={onFocusPoi}
          />
        )}
        {proposalState && proposalState.status !== 'idle' && (
          <ProposalReview
            state={proposalState}
            onApply={onApplyProposal}
            onCancel={onCancelProposal}
            onRetry={onRetryProposal}
          />
        )}
      </div>

      {sendState.status === 'error' && <ChatErrorBanner error={sendState.error} />}

      <form
        className="px-[12px] pt-[6px] pb-[12px]"
        onSubmit={(event) => {
          event.preventDefault()
          void handleSend(input)
        }}
      >
        <div className="rounded-[20px] border border-black/[0.06] bg-white p-[10px] shadow-[0_5px_20px_rgba(0,0,0,0.08)]">
          <textarea
            id="chat-input"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder={sending ? '旅记正在回复…' : '询问行程、路况、住宿，或粘贴攻略…'}
            disabled={sending}
            aria-label="输入消息"
            rows={2}
            className="min-h-[38px] max-h-[88px] w-full resize-none border-0 bg-transparent px-[6px] py-[2px] text-[13px] leading-[1.5] text-ink outline-none placeholder:text-muted/75"
          />
          <div className="mt-[6px] flex items-center justify-between gap-[8px]">
            {onRequestProposal ? (
              <button
                type="button"
                data-action="ai-parse"
                disabled={sending || proposalState?.status === 'loading' || input.trim() === ''}
                onClick={() => onRequestProposal({ kind: 'parse', text: input.trim() })}
                className="inline-flex h-[28px] items-center justify-center gap-[4px] rounded-full border border-black/[0.08] bg-[#f7f9f8] px-[10px] text-[11px] font-[500] text-ink transition-colors hover:border-green hover:bg-green-soft hover:text-green disabled:opacity-40"
              >
                <FileText aria-hidden="true" className="w-[12px] text-green" />
                智能解析
              </button>
            ) : (
              <span />
            )}
            <button
              id="chat-send"
              type="submit"
              data-action="chat-send"
              disabled={sending || input.trim() === ''}
              aria-label="发送消息"
              className="grid h-[32px] w-[32px] place-items-center rounded-full bg-green text-white shadow-2xs transition-colors hover:bg-green-deep disabled:opacity-40"
            >
              <SendHorizontal aria-hidden="true" className="w-[14px]" />
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}

function ProposalReview({
  state,
  onApply,
  onCancel,
  onRetry,
}: {
  state: AiProposalState
  onApply?: () => void
  onCancel?: () => void
  onRetry?: () => void
}) {
  if (state.status === 'loading') {
    return (
      <div
        data-ai-proposal
        data-ai-proposal-status="loading"
        className="rounded-[8px] border border-green/30 bg-white px-[10px] py-[9px] text-[12px] text-muted"
      >
        正在生成{proposalKindLabel(state.request.kind)}建议…
      </div>
    )
  }
  if (state.status === 'applied') {
    return (
      <div
        data-ai-proposal
        data-ai-proposal-status="applied"
        className="rounded-[8px] border border-green/30 bg-green/5 px-[10px] py-[9px] text-[12px]"
      >
        <p className="font-[550] text-green">建议已应用</p>
        <p data-ai-proposal-applied className="mt-[3px] text-muted">
          {state.record.summary}
        </p>
      </div>
    )
  }
  const proposal = 'proposal' in state ? state.proposal : undefined
  if (state.status === 'error') {
    return (
      <div
        data-ai-proposal
        data-ai-proposal-status="error"
        className="rounded-[8px] border border-[#b75342]/40 bg-[#fdf3f1] px-[10px] py-[9px] text-[12px]"
      >
        <p className="font-[550] text-[#b75342]">建议生成失败</p>
        <p data-ai-proposal-error className="mt-[3px] text-muted">
          {state.error}
        </p>
        <div className="mt-[7px] flex gap-[6px]">
          {onRetry && (
            <button
              type="button"
              data-ai-proposal-retry
              onClick={onRetry}
              className="rounded-[5px] bg-green px-[8px] py-[4px] text-[11px] text-white"
            >
              重试
            </button>
          )}
          {onCancel && (
            <button
              type="button"
              data-ai-proposal-cancel
              onClick={onCancel}
              className="rounded-[5px] border border-line px-[8px] py-[4px] text-[11px] text-muted"
            >
              取消
            </button>
          )}
        </div>
        {proposal && <ProposalSummary proposal={proposal} />}
      </div>
    )
  }
  if (!proposal) return null
  return (
    <div
      data-ai-proposal
      data-ai-proposal-status={state.status}
      data-ai-proposal-kind={proposal.kind}
      className="rounded-[8px] border border-green/35 bg-white px-[10px] py-[9px] text-[12px]"
    >
      <div className="flex items-start gap-[7px]">
        <ListChecks aria-hidden="true" className="mt-[2px] w-[14px] shrink-0 text-green" />
        <div className="min-w-0 flex-1">
          <p data-ai-proposal-title className="font-[600] text-ink">
            {proposal.title}
          </p>
          <p data-ai-proposal-summary className="mt-[3px] leading-[1.65] text-muted">
            {proposal.summary}
          </p>
        </div>
      </div>
      <ProposalSummary proposal={proposal} />
      <div className="mt-[9px] flex gap-[6px]">
        {onApply && (
          <button
            type="button"
            data-ai-proposal-confirm
            onClick={onApply}
            disabled={state.status === 'applying'}
            className="rounded-[5px] bg-green px-[9px] py-[5px] text-[11px] text-white disabled:opacity-50"
          >
            {state.status === 'applying' ? '应用中…' : '确认应用'}
          </button>
        )}
        {onCancel && (
          <button
            type="button"
            data-ai-proposal-cancel
            onClick={onCancel}
            disabled={state.status === 'applying'}
            className="rounded-[5px] border border-line px-[9px] py-[5px] text-[11px] text-muted disabled:opacity-50"
          >
            取消
          </button>
        )}
      </div>
    </div>
  )
}

function ProposalSummary({ proposal }: { proposal: AiProposal }) {
  return (
    <div data-ai-proposal-diff className="mt-[7px] border-t border-line pt-[6px]">
      <p className="text-[11px] font-[550] text-muted">
        {proposalKindLabel(proposal.kind)} · {proposal.diff.length} 项变更
      </p>
      <ul className="mt-[3px] space-y-[2px] text-[11px] text-muted">
        {proposal.diff.slice(0, 8).map((change, index) => (
          <li key={`${change.action}-${change.label}-${index}`} data-ai-proposal-change>
            <span className="text-green">{change.label}</span>
            {change.detail && <span> · {change.detail}</span>}
          </li>
        ))}
      </ul>
      {proposal.items && proposal.items.length > 0 && (
        <div data-ai-proposal-items className="mt-[6px]">
          <p className="text-[11px] text-muted">
            解析出 {proposal.items.length} 个行程项，确认后写入画布：
          </p>
          <ul className="mt-[3px] space-y-[2px] text-[11px] text-muted">
            {proposal.items.slice(0, 8).map((item) => (
              <li
                key={item.itemId}
                data-ai-proposal-item={item.itemId}
                className="flex items-center gap-[5px]"
              >
                <span className="min-w-0 flex-1 truncate">{item.title}</span>
                {item.pending && <span className="shrink-0 text-[#b75342]">待定</span>}
              </li>
            ))}
          </ul>
          {proposal.items.length > 8 && (
            <p className="mt-[2px] text-[10px] text-muted">另有 {proposal.items.length - 8} 项</p>
          )}
        </div>
      )}
    </div>
  )
}

function proposalKindLabel(kind: ProposalKind): string {
  return kind === 'parse' ? '智能解析' : kind === 'day-optimize' ? '天级优化' : '路线优化'
}

export function ChatBubble({
  message,
  meta,
  appliedPatch,
  streaming = false,
  sending = false,
  onSend,
  onFocusPoi,
}: {
  message: ChatMessage
  meta?: ChatMessageMeta | null
  /** Live applied-patch record while streaming (persisted one comes via message.appliedPatch). */
  appliedPatch?: AppliedPatchRecord | null
  streaming?: boolean
  sending?: boolean
  onSend: (content: string) => void
  onFocusPoi?: (poi: ChatPoiLink) => void
}) {
  // Ticket 09: manual-edit system notes render as muted center lines — they
  // keep the thread aware of the latest itinerary without mimicking a turn.
  if (message.role === 'system') {
    return (
      <p
        data-chat-message
        data-chat-role="system"
        className="mx-auto max-w-[92%] text-center text-[11px] leading-[1.7] text-muted"
      >
        {message.content}
      </p>
    )
  }
  const isUser = message.role === 'user'
  const roundMeta = meta ?? message.meta ?? null
  const poiLinks = roundMeta?.poiLinks ?? []
  const chips = roundMeta?.chips ?? []
  const think = message.think ?? roundMeta?.think ?? null
  const sources = message.sources ?? roundMeta?.sources ?? null
  const geoChecks = roundMeta?.geographicFactCheck ?? []
  const patch = appliedPatch ?? message.appliedPatch ?? null
  const patchExplain = roundMeta?.round === 'patch-explain'

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div
          data-chat-message
          data-chat-role={message.role}
          className="max-w-[85%] whitespace-pre-wrap rounded-[10px] rounded-br-[3px] bg-green px-[11px] py-[7px] text-[13px] leading-[1.7] text-white"
        >
          {message.content}
        </div>
      </div>
    )
  }

  const blocks = parseAssistantContent(message.content, poiLinks)
  const renderSpans = (spans: InlineSpan[]) =>
    spans.map((span, index) => renderSpan(span, index, onFocusPoi))
  return (
    <div className="flex justify-start">
      <div
        data-chat-message
        data-chat-role={message.role}
        {...(roundMeta?.round ? { 'data-chat-round': roundMeta.round } : {})}
        {...(streaming ? { 'data-chat-streaming': 'true' } : {})}
        className="flex max-w-[85%] flex-col gap-[6px] rounded-[10px] rounded-bl-[3px] border border-line bg-paper px-[11px] py-[7px] text-[13px] leading-[1.7] text-ink"
      >
        {think !== null && !streaming && (
          <ThinkSection think={think} complete={roundMeta?.thinkComplete ?? true} />
        )}
        <div className="whitespace-pre-wrap">
          {blocks.length === 0 && streaming ? (
            <span className="text-muted">思考中…</span>
          ) : (
            blocks.map((block, index) => renderBlock(block, index, renderSpans))
          )}
        </div>
        {streaming && (
          <span
            data-chat-generating
            className="inline-flex items-center gap-[5px] text-[11px] text-muted"
            aria-live="polite"
          >
            <span
              aria-hidden="true"
              className="workbench-spinner h-[11px] w-[11px] rounded-full border-2 border-line border-t-green"
            />
            正在生成回复…
          </span>
        )}
        <p data-reference-disclaimer className="text-[11px] leading-[1.6] text-muted">
          信息仅供参考，出发前请以官方信息为准。
        </p>
        {chips.length > 0 && (
          <div data-chat-chips className="flex flex-wrap gap-[6px]">
            {chips.map((chip) => (
              <button
                key={`${chip.label}:${chip.value}`}
                type="button"
                data-chat-chip={chip.value}
                disabled={sending}
                onClick={() => onSend(chip.value)}
                className="rounded-full border border-green/40 bg-white px-[10px] py-[3px] text-[12px] text-green transition-colors hover:bg-green hover:text-white disabled:opacity-40"
              >
                {chip.label}
              </button>
            ))}
          </div>
        )}
        {(patchExplain || (roundMeta?.warnings?.length ?? 0) > 0) && roundMeta !== null && (
          <PatchExplainDetails meta={roundMeta} />
        )}
        {geoChecks.length > 0 && <GeographicFactCheckSection checks={geoChecks} />}
        {patch !== null && <AppliedPatchCard record={patch} />}
        {sources !== null && sources.length > 0 && <SourcesSection sources={sources} />}
        {!streaming && <CopyButton content={message.content} />}
      </div>
    </div>
  )
}

/** Structured impact/conflict/compromise details for a patch-explain round. */
function PatchExplainDetails({ meta }: { meta: ChatMessageMeta }) {
  const warnings = meta.warnings ?? []
  const sections: { label: string; values: string[]; tone?: 'danger' | 'muted' }[] = [
    { label: '影响范围', values: meta.impacts ?? [] },
    { label: '需要先处理的冲突', values: meta.conflicts ?? [], tone: 'danger' },
    { label: '执行后的妥协', values: meta.compromises ?? [], tone: 'muted' },
  ]
  const hasDetails = sections.some((section) => section.values.length > 0) || warnings.length > 0
  if (!hasDetails) return null
  return (
    <div
      data-chat-patch-explain
      className="flex flex-col gap-[6px] rounded-[6px] border border-[#d9c49b] bg-[#fffaf0] px-[8px] py-[7px] text-[12px]"
    >
      {sections.map((section) =>
        section.values.length > 0 ? (
          <div key={section.label}>
            <p
              data-chat-patch-section={section.label}
              className={`font-[550] ${section.tone === 'danger' ? 'text-[#b75342]' : 'text-ink'}`}
            >
              {section.label}
            </p>
            <ul className="mt-[2px] list-disc pl-[16px] text-muted">
              {section.values.map((value) => (
                <li key={value}>{value}</li>
              ))}
            </ul>
          </div>
        ) : null,
      )}
      {warnings.length > 0 && <RoundWarnings warnings={warnings} />}
    </div>
  )
}

function RoundWarnings({ warnings }: { warnings: ChatRoundWarning[] }) {
  return (
    <div data-chat-warnings className="flex flex-col gap-[4px]">
      {warnings.map((warning, index) => (
        <div
          key={`${warning.kind}-${warning.title}-${index}`}
          className="flex gap-[5px] text-[#b75342]"
        >
          <AlertTriangle aria-hidden="true" className="mt-[3px] w-[13px] shrink-0" />
          <div>
            <p className="font-[550]">{warning.title}</p>
            <p>{warning.message}</p>
            {warning.suggestion && <p className="text-muted">{warning.suggestion}</p>}
          </div>
        </div>
      ))}
    </div>
  )
}

type GeoCheckEntry = NonNullable<ChatMessageMeta['geographicFactCheck']>[number]

const GEO_SOURCE_BADGE: Record<GeoCheckEntry['source'], { label: string; badgeClass: string }> = {
  amap: { label: '高德校验', badgeClass: 'border-green/35 bg-green/10 text-green' },
  itinerary: {
    label: '行程测算',
    badgeClass: 'border-[#4f6dc2]/35 bg-[#4f6dc2]/10 text-[#4f6dc2]',
  },
  model: { label: '模型参考', badgeClass: 'border-[#d97706]/35 bg-[#d97706]/10 text-[#b45309]' },
}

function formatGeoDuration(durationMin: number): string {
  const rounded = Math.max(0, Math.round(durationMin))
  const hours = Math.floor(rounded / 60)
  const mins = rounded % 60
  if (hours === 0) return `${mins} 分钟`
  return mins === 0 ? `${hours} 小时` : `${hours} 小时 ${mins} 分钟`
}

/** Geographic Reality Check entries (amap / itinerary / model provenance). */
function GeographicFactCheckSection({ checks }: { checks: GeoCheckEntry[] }) {
  return (
    <div
      data-chat-geo-check
      className="flex flex-col gap-[5px] rounded-[6px] border border-line bg-white/80 px-[8px] py-[7px] text-[12px]"
    >
      <div className="flex items-center gap-[5px] font-[550] text-ink">
        <Route aria-hidden="true" className="w-[13px] text-green" />
        路程核验
      </div>
      <ul className="space-y-[4px]">
        {checks.map((check, index) => {
          const sourceBadge = GEO_SOURCE_BADGE[check.source]
          return (
            <li
              key={`${check.from}-${check.to}-${check.source}-${index}`}
              data-chat-geo-item
              data-geo-source={check.source}
              data-geo-estimated={check.estimated ? 'true' : 'false'}
              className="flex flex-wrap items-center gap-[5px] text-[11px] leading-[1.5]"
            >
              <span className="font-[500] text-ink">
                {check.from} → {check.to}
              </span>
              <span className="text-muted">
                {check.estimated
                  ? `约 ${formatGeoDuration(check.durationMin)}`
                  : formatGeoDuration(check.durationMin)}
              </span>
              <span
                className={`rounded-[4px] border px-[5px] py-[1px] text-[10px] ${sourceBadge.badgeClass}`}
              >
                {sourceBadge.label}
              </span>
              {check.estimated && (
                <span className="rounded-[4px] border border-line bg-paper px-[5px] py-[1px] text-[10px] text-muted">
                  预估
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function ChatHistorySkeleton() {
  return (
    <div data-chat-loading className="flex flex-col gap-[10px]" aria-label="正在加载对话">
      <div data-chat-skeleton className="h-[42px] w-[72%] self-start rounded-[10px] bg-line/50" />
      <div data-chat-skeleton className="h-[34px] w-[62%] self-end rounded-[10px] bg-green/15" />
      <div data-chat-skeleton className="h-[64px] w-[80%] self-start rounded-[10px] bg-line/50" />
    </div>
  )
}

/**
 * "已写入行程" 摘要卡（ticket 08）—— renders after the plan round applied a
 * TripPatch; expandable to the coarse change counters. The workbench has
 * already refetched /canvas by the time this renders.
 */
function AppliedPatchCard({ record }: { record: AppliedPatchRecord }) {
  const stats = record.stats ?? {}
  const statEntries: [string, number | undefined][] = [
    ['新增天', stats.daysAdded],
    ['更新天', stats.daysUpdated],
    ['删除天', stats.daysRemoved],
    ['新增卡片', stats.itemsAdded],
    ['更新卡片', stats.itemsUpdated],
    ['删除卡片', stats.itemsRemoved],
    ['交通段', stats.legsWritten],
  ]
  const useful = statEntries.filter(([, value]) => typeof value === 'number' && value !== 0)
  return (
    <details
      data-chat-applied-patch
      className="rounded-[6px] border border-green/30 bg-white/70 px-[8px] py-[5px] text-[12px]"
    >
      <summary className="flex cursor-pointer select-none items-center gap-[5px] font-[550] text-green">
        <ListChecks aria-hidden="true" className="w-[13px]" />
        已写入行程
      </summary>
      <p className="mt-[4px] text-muted">{record.summary}</p>
      {useful.length > 0 && (
        <p className="mt-[2px] text-muted">
          {useful.map(([label, value]) => `${label} ${value}`).join(' · ')}
        </p>
      )}
    </details>
  )
}

function renderBlock(
  block: ReturnType<typeof parseAssistantContent>[number],
  index: number,
  renderSpans: (spans: InlineSpan[]) => ReactNode[],
) {
  if (block.kind === 'heading') {
    const Tag = block.level === 1 ? 'h3' : block.level === 2 ? 'h4' : 'h5'
    return (
      <Tag key={index} className="font-[600]">
        {renderSpans(block.spans)}
      </Tag>
    )
  }
  if (block.kind === 'list-item') {
    return (
      <div key={index} className="flex gap-[6px] pl-[2px]">
        <span className="shrink-0 text-muted">{block.marker}</span>
        <span>{renderSpans(block.spans)}</span>
      </div>
    )
  }
  return <p key={index}>{renderSpans(block.spans)}</p>
}

function renderSpan(span: InlineSpan, index: number, onFocusPoi?: (poi: ChatPoiLink) => void) {
  if (span.kind === 'bold') {
    return (
      <strong key={index} className="font-[600]">
        {span.text}
      </strong>
    )
  }
  if (span.kind === 'poi') {
    return (
      <button
        key={index}
        type="button"
        data-chat-poi-link={span.poi.name}
        title="在地图上查看"
        onClick={() => onFocusPoi?.(span.poi)}
        className="text-green underline decoration-green/40 underline-offset-[2px] transition-colors hover:decoration-green"
      >
        {span.text}
      </button>
    )
  }
  return <span key={index}>{span.text}</span>
}

/** "思考完成" 折叠推理段 (spec 用户故事 17); hidden when absent. */
function ThinkSection({ think, complete }: { think: string; complete: boolean }) {
  return (
    <details
      data-chat-think
      className="rounded-[6px] bg-white/60 px-[8px] py-[5px] text-[12px] text-muted"
    >
      <summary className="cursor-pointer select-none font-[550] text-ink">
        思考完成{complete ? '' : '（部分）'}
      </summary>
      <p className="mt-[4px] whitespace-pre-wrap leading-[1.7]">{think}</p>
    </details>
  )
}

/** "来源" 折叠引用列表 (spec 用户故事 17); hidden when absent. */
function SourcesSection({ sources }: { sources: NonNullable<ChatMessage['sources']> }) {
  return (
    <details data-chat-sources className="rounded-[6px] bg-white/60 px-[8px] py-[5px] text-[12px]">
      <summary className="cursor-pointer select-none font-[550] text-ink">
        来源 · {sources.length}
      </summary>
      <ul className="mt-[4px] space-y-[2px]">
        {sources.map((source) => (
          <li key={source.url}>
            <a
              href={source.url}
              target="_blank"
              rel="noreferrer"
              className="text-green underline decoration-green/40 underline-offset-[2px]"
            >
              {source.title}
            </a>
          </li>
        ))}
      </ul>
    </details>
  )
}

/** "复制" 按钮 (PRD AI 对话栏) — copies the raw markdown text. */
function CopyButton({ content }: { content: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content)
      setCopied(true)
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1600)
    } catch {
      // Clipboard unavailable (permissions/insecure context) — nothing to do.
    }
  }
  return (
    <button
      type="button"
      data-action="chat-copy"
      title="复制内容"
      aria-label="复制内容"
      onClick={() => void copy()}
      className={`flex items-center gap-[3px] self-start text-[11px] transition-colors ${
        copied ? 'text-green' : 'text-muted hover:text-green'
      }`}
    >
      {copied ? (
        <Check aria-hidden="true" className="w-[12px]" />
      ) : (
        <Copy aria-hidden="true" className="w-[12px]" />
      )}
      {copied ? '已复制' : '复制'}
    </button>
  )
}

/** spec 用户故事 25: 明确的错误说明 + 该去检查什么的指引。 */
function ChatErrorBanner({ error }: { error: ChatStreamError | string }) {
  const message = typeof error === 'string' ? error : error.message
  const guidance =
    typeof error === 'string' ? '请稍后重试；若持续失败请检查模型服务配置。' : error.guidance
  return (
    <div
      id="chat-error"
      data-chat-error={typeof error === 'string' ? undefined : error.code}
      role="alert"
      className="mx-[12px] mb-[6px] rounded-[6px] border border-red/40 bg-red/5 px-[10px] py-[8px] text-[12px] leading-[1.7] text-red"
    >
      <p className="font-[550]">{message}</p>
      <p className="mt-[2px] text-muted">{guidance}</p>
    </div>
  )
}
