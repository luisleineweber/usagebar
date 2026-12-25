import { useCallback, useEffect, useRef, useState } from "react"
import {
  AppWindow,
  BarChart3,
  Check,
  ChevronDown,
  ChevronUp,
  GripVertical,
  Settings,
} from "lucide-react"
import {
  DndContext,
  PointerSensor,
  closestCenter,
  type DragEndEvent,
  useSensor,
  useSensors,
} from "@dnd-kit/core"
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { ProviderIcon } from "@/components/provider-icon"
import { cn } from "@/lib/utils"
import type { PluginIconColorMode } from "@/lib/plugin-types"
import { useDarkMode } from "@/hooks/use-dark-mode"
import {
  hasProviderStatusIssue,
  providerStatusLabel,
  type ProviderStatus,
} from "@/lib/provider-status"

function GaugeIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
    >
      <path d="M12 2C17.5228 2 22 6.47715 22 12C22 17.5228 17.5228 22 12 22C6.47715 22 2 17.5228 2 12C2 6.47715 6.47715 2 12 2ZM12 4C7.58172 4 4 7.58172 4 12C4 16.4183 7.58172 20 12 20C16.4183 20 20 16.4183 20 12C20 7.58172 16.4183 4 12 4ZM15.8329 7.33748C16.0697 7.17128 16.3916 7.19926 16.5962 7.40381C16.8002 7.60784 16.8267 7.92955 16.6587 8.16418C14.479 11.2095 13.2796 12.8417 13.0607 13.0607C12.4749 13.6464 11.5251 13.6464 10.9393 13.0607C10.3536 12.4749 10.3536 11.5251 10.9393 10.9393C11.3126 10.5661 12.9438 9.36549 15.8329 7.33748ZM17.5 11C18.0523 11 18.5 11.4477 18.5 12C18.5 12.5523 18.0523 13 17.5 13C16.9477 13 16.5 12.5523 16.5 12C16.5 11.4477 16.9477 11 17.5 11ZM6.5 11C7.05228 11 7.5 11.4477 7.5 12C7.5 12.5523 7.05228 13 6.5 13C5.94772 13 5.5 12.5523 5.5 12C5.5 11.4477 5.94772 11 6.5 11ZM8.81802 7.40381C9.20854 7.79433 9.20854 8.4275 8.81802 8.81802C8.4275 9.20854 7.79433 9.20854 7.40381 8.81802C7.01328 8.4275 7.01328 7.79433 7.40381 7.40381C7.79433 7.01328 8.4275 7.01328 8.81802 7.40381ZM12 5.5C12.5523 5.5 13 5.94772 13 6.5C13 7.05228 12.5523 7.5 12 7.5C11.4477 7.5 11 7.05228 11 6.5C11 5.94772 11.4477 5.5 12 5.5Z" />
    </svg>
  )
}

type ActiveView = "home" | string

type PluginContextAction = "reload" | "remove" | "arrange"

interface NavPlugin {
  id: string
  name: string
  iconUrl: string
  darkIconUrl?: string
  iconColorMode?: PluginIconColorMode
  brandColor?: string
  supportState?: "supported" | "experimental" | "comingSoonOnWindows"
  supportMessage?: string | null
  status?: ProviderStatus
}

interface SideNavProps {
  activeView: ActiveView
  onViewChange: (view: ActiveView) => void
  plugins: NavPlugin[]
  showHistoryInBar?: boolean
  onOpenSettings?: () => void
  onOpenWorkspace?: () => void
  onReorder?: (orderedIds: string[]) => void
  arrangeMode?: boolean
  onArrangeModeChange?: (enabled: boolean) => void
  onOpenContextMenu?: (event: React.MouseEvent, pluginId?: string) => void
}

interface NavButtonProps {
  isActive: boolean
  onClick: () => void
  onContextMenu?: (e: React.MouseEvent) => void
  children: React.ReactNode
  "aria-label"?: string
  title?: string
}

function NavButton({
  isActive,
  onClick,
  onContextMenu,
  children,
  "aria-label": ariaLabel,
  title,
}: NavButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      onContextMenu={onContextMenu}
      aria-label={ariaLabel}
      title={title}
      aria-current={isActive ? "page" : undefined}
      className={cn(
        "relative flex h-11 shrink-0 items-center justify-center w-full px-2.5 transition-colors",
        "hover:bg-accent/40",
        isActive
          ? "bg-accent/70 text-foreground before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-0.5 before:bg-page-accent before:rounded-full"
          : "text-muted-foreground"
      )}
    >
      {children}
    </button>
  )
}

interface SortableNavPluginProps {
  plugin: NavPlugin
  isActive: boolean
  isDark: boolean
  onClick: () => void
  onContextMenu: (e: React.MouseEvent) => void
  isArrangeMode: boolean
}

function SortableNavPlugin({
  plugin,
  isActive,
  isDark,
  onClick,
  onContextMenu,
  isArrangeMode,
}: SortableNavPluginProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: plugin.id,
    disabled: !isArrangeMode,
  })

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.55 : undefined,
        zIndex: isDragging ? 20 : undefined,
      }}
      {...(isArrangeMode ? attributes : {})}
      {...(isArrangeMode ? listeners : {})}
      className={cn("relative touch-none transition-[filter]", isArrangeMode && "nav-arrange-item")}
    >
      <NavButton
        isActive={isActive}
        onClick={onClick}
        onContextMenu={onContextMenu}
        aria-label={plugin.name}
      >
        {isArrangeMode ? (
          <GripVertical className="pointer-events-none absolute left-0 top-1/2 size-3 -translate-y-1/2 text-muted-foreground/70" />
        ) : null}
        <ProviderIcon
          iconUrl={plugin.iconUrl}
          darkIconUrl={plugin.darkIconUrl}
          iconColorMode={plugin.iconColorMode}
          brandColor={plugin.brandColor}
          isDark={isDark}
          label={plugin.name}
          title={
            providerStatusLabel(plugin.status) ??
            (plugin.supportState !== "supported" ? (plugin.supportMessage ?? undefined) : undefined)
          }
          className={cn(
            "size-6",
            plugin.supportState === "comingSoonOnWindows" ? "opacity-45" : ""
          )}
        />
        {hasProviderStatusIssue(plugin.status) ? (
          <span
            aria-hidden
            className="absolute right-2 top-2 size-2 rounded-full bg-destructive ring-2 ring-muted dark:ring-card"
          />
        ) : null}
      </NavButton>
    </div>
  )
}

export function SideNav({
  activeView,
  onViewChange,
  plugins,
  showHistoryInBar = true,
  onOpenSettings,
  onOpenWorkspace,
  onReorder,
  arrangeMode = false,
  onArrangeModeChange,
  onOpenContextMenu,
}: SideNavProps) {
  const isDark = useDarkMode()
  const providerListRef = useRef<HTMLDivElement>(null)
  const [hasProvidersBelow, setHasProvidersBelow] = useState(false)
  const [hasProvidersAbove, setHasProvidersAbove] = useState(false)
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 4 },
    })
  )

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      if (!onReorder) return
      const { active, over } = event
      if (!over || active.id === over.id) return
      const oldIndex = plugins.findIndex((plugin) => plugin.id === active.id)
      const newIndex = plugins.findIndex((plugin) => plugin.id === over.id)
      if (oldIndex === -1 || newIndex === -1) return
      const next = arrayMove(plugins, oldIndex, newIndex)
      onReorder(next.map((plugin) => plugin.id))
    },
    [onReorder, plugins]
  )

  const handlePluginContextMenu = useCallback(
    (event: React.MouseEvent, pluginId: string) => {
      event.preventDefault()
      event.stopPropagation()
      onOpenContextMenu?.(event, pluginId)
    },
    [onOpenContextMenu]
  )

  const updateScrollHint = useCallback(() => {
    const list = providerListRef.current
    if (!list) return

    setHasProvidersBelow(list.scrollTop + list.clientHeight < list.scrollHeight - 1)
    setHasProvidersAbove(list.scrollTop > 1)
  }, [])

  useEffect(() => {
    updateScrollHint()
    window.addEventListener("resize", updateScrollHint)

    const list = providerListRef.current
    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateScrollHint) : null
    if (list) resizeObserver?.observe(list)

    return () => {
      window.removeEventListener("resize", updateScrollHint)
      resizeObserver?.disconnect()
    }
  }, [arrangeMode, plugins.length, showHistoryInBar, updateScrollHint])

  return (
    <nav
      className={cn(
        "relative flex h-full min-h-0 shrink-0 flex-col w-12 overflow-hidden border-r bg-muted/50 pt-3 dark:bg-card",
        arrangeMode && "bg-accent/40"
      )}
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onOpenContextMenu?.(event)
      }}
    >
      <NavButton
        isActive={activeView === "home"}
        onClick={() => onViewChange("home")}
        aria-label="Home"
      >
        <GaugeIcon className="size-6 text-page-accent" />
      </NavButton>

      {showHistoryInBar ? (
        <NavButton
          isActive={activeView === "history"}
          onClick={() => onViewChange("history")}
          aria-label="History"
        >
          <BarChart3 className="size-5" />
        </NavButton>
      ) : null}

      <div className="relative min-h-0 flex-1">
        <div
          ref={providerListRef}
          data-testid="provider-list"
          onScroll={updateScrollHint}
          className="h-full min-h-0 overflow-y-auto scrollbar-none"
        >
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={plugins.map((plugin) => plugin.id)}
              strategy={verticalListSortingStrategy}
            >
              {plugins.map((plugin) => (
                <SortableNavPlugin
                  key={plugin.id}
                  plugin={plugin}
                  isActive={activeView === plugin.id}
                  isDark={isDark}
                  onClick={() => onViewChange(plugin.id)}
                  onContextMenu={(event) => handlePluginContextMenu(event, plugin.id)}
                  isArrangeMode={arrangeMode}
                />
              ))}
            </SortableContext>
          </DndContext>
        </div>

        {hasProvidersAbove ? (
          <div
            data-testid="provider-scroll-indicator-top"
            aria-hidden="true"
            className="pointer-events-none absolute left-0 top-0 z-10 flex h-5 w-12 items-start justify-center bg-gradient-to-b from-muted via-muted/90 to-transparent pt-0.5 text-muted-foreground dark:from-card dark:via-card/90"
          >
            <ChevronUp className="size-3.5" />
          </div>
        ) : null}

        {hasProvidersBelow ? (
          <div
            data-testid="provider-scroll-indicator"
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 left-0 z-10 flex h-5 w-12 items-end justify-center bg-gradient-to-t from-muted via-muted/90 to-transparent pb-0.5 text-muted-foreground dark:from-card dark:via-card/90"
          >
            <ChevronDown className="size-3.5" />
          </div>
        ) : null}
      </div>

      {arrangeMode ? (
        <div className="shrink-0 px-1.5 pt-2">
          <button
            type="button"
            className="flex h-8 w-full items-center justify-center rounded-md border border-border bg-card text-foreground shadow-sm transition-colors hover:bg-accent"
            aria-label="Provider-Anordnung fertig"
            title="Provider-Anordnung fertig"
            onClick={() => onArrangeModeChange?.(false)}
          >
            <Check className="size-4" />
          </button>
        </div>
      ) : null}

      <div data-testid="side-nav-footer" className="mt-2 shrink-0 border-t border-border/70 pt-2">
        <NavButton
          isActive={false}
          onClick={() => onOpenWorkspace?.()}
          aria-label="Open workspace"
          title="Open analytics, subscriptions, and agents in a window"
        >
          <AppWindow className="size-5" />
        </NavButton>
        <NavButton isActive={false} onClick={() => onOpenSettings?.()} aria-label="Settings">
          <Settings className="size-6" />
        </NavButton>
      </div>
    </nav>
  )
}

export type { ActiveView, NavPlugin, PluginContextAction }
