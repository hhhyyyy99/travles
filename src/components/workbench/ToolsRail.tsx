/**
 * 工具入口 (ticket 14) — slim vertical rail on the canvas's left edge
 * (PRD F11: 画布左侧竖排), one icon button per dockable panel. Clicking the
 * active tool again closes the panel (aria-pressed tracks the open state).
 */
import { StickyNote, ListChecks, Images } from 'lucide-react'
import type { ToolPanelId } from '../../domain/workbenchTools'

const TOOLS: Array<{ id: ToolPanelId; label: string; tone: string; icon: React.ReactNode }> = [
  {
    id: 'notes',
    label: '便签',
    tone: 'bg-[#fdf3c2] text-[#7a5a14]',
    icon: <StickyNote aria-hidden="true" className="w-[15px]" />,
  },
  {
    id: 'checklist',
    label: '清单',
    tone: 'bg-[#e3f3eb] text-green',
    icon: <ListChecks aria-hidden="true" className="w-[15px]" />,
  },
  {
    id: 'gallery',
    label: '图库',
    tone: 'bg-[#e8effc] text-[#3556a8]',
    icon: <Images aria-hidden="true" className="w-[15px]" />,
  },
]

export default function ToolsRail({
  active,
  onToggle,
}: {
  active: ToolPanelId | null
  onToggle: (panel: ToolPanelId) => void
}) {
  return (
    <div
      id="tools-rail"
      role="toolbar"
      aria-label="行程工具"
      className="flex w-[58px] shrink-0 flex-col items-center gap-[10px] py-[14px] pl-[8px] pr-[4px]"
    >
      <span className="rounded-full bg-white/90 px-[8px] py-[2px] text-[10.5px] font-[550] text-muted shadow-2xs">
        工具
      </span>
      {TOOLS.map((tool) => (
        <button
          key={tool.id}
          type="button"
          data-tool={tool.id}
          data-tool-active={active === tool.id || undefined}
          title={active === tool.id ? `收起${tool.label}` : `展开${tool.label}`}
          aria-label={active === tool.id ? `收起${tool.label}面板` : `展开${tool.label}面板`}
          aria-pressed={active === tool.id}
          onClick={() => onToggle(tool.id)}
          className={`flex w-[44px] flex-col items-center justify-center gap-[2px] rounded-[14px] py-[7px] text-[10.5px] font-[550] shadow-[0_4px_10px_rgba(0,0,0,0.06)] transition-all ${tool.tone} ${
            active === tool.id
              ? 'ring-2 ring-green ring-offset-1 scale-[1.03]'
              : 'hover:-translate-y-0.5 hover:shadow-[0_6px_14px_rgba(0,0,0,0.09)]'
          }`}
        >
          {tool.icon}
          <span>{tool.label}</span>
        </button>
      ))}
    </div>
  )
}
