import { Select } from "@base-ui/react/select"
import { Check, ChevronDown } from "lucide-react"

import { cn } from "@/lib/utils"

type FilterSelectProps<T extends string> = {
  label: string
  /** Text of the unfiltered choice, for example "All providers". Omit it for a required choice. */
  allLabel?: string
  /** null means no filter. */
  value: T | null
  options: readonly { value: T; label: string }[]
  onValueChange: (value: T | null) => void
  className?: string
}

function FilterSelect<T extends string>({
  label,
  allLabel,
  value,
  options,
  onValueChange,
  className,
}: FilterSelectProps<T>) {
  const items = allLabel === undefined ? options : [{ value: null, label: allLabel }, ...options]
  return (
    <Select.Root items={items} value={value} onValueChange={(next) => onValueChange(next)}>
      <Select.Trigger
        aria-label={label}
        className={cn(
          "flex h-8 min-w-0 items-center justify-between gap-2 rounded-md border border-control-border bg-background px-2 text-xs transition-colors hover:bg-muted",
          className
        )}
      >
        <span className="min-w-0 truncate">
          <Select.Value />
        </span>
        <Select.Icon className="shrink-0 text-muted-foreground">
          <ChevronDown aria-hidden="true" className="size-3.5" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner className="z-50" sideOffset={4}>
          <Select.Popup className="max-w-(--available-width) min-w-(--anchor-width) rounded-md border bg-popover p-1 text-xs text-popover-foreground shadow-md">
            <Select.List className="max-h-60 overflow-y-auto">
              {items.map((item) => (
                <Select.Item
                  key={item.value ?? "all"}
                  value={item.value}
                  className="flex min-h-7 cursor-default items-center gap-2 rounded-sm px-2 py-1 outline-none! select-none data-highlighted:bg-foreground/10 data-selected:font-medium forced-colors:data-highlighted:forced-color-adjust-none forced-colors:data-highlighted:bg-[Highlight] forced-colors:data-highlighted:text-[HighlightText]"
                >
                  <span className="flex size-3 shrink-0 items-center">
                    <Select.ItemIndicator>
                      <Check aria-hidden="true" className="size-3" />
                    </Select.ItemIndicator>
                  </span>
                  <Select.ItemText className="min-w-0 truncate">{item.label}</Select.ItemText>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  )
}

/** Independent on/off filter. Several can be active at once. */
function FilterToggle({
  label,
  pressed,
  onPressedChange,
  className,
}: {
  label: string
  pressed: boolean
  onPressedChange: (pressed: boolean) => void
  className?: string
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={() => onPressedChange(!pressed)}
      className={cn(
        "inline-flex min-h-6 max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md border border-control-border px-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground",
        pressed && "bg-foreground/10 text-foreground",
        className
      )}
    >
      {pressed ? <Check aria-hidden="true" className="size-3 shrink-0" /> : null}
      <span className="truncate">{label}</span>
    </button>
  )
}

export { FilterSelect, FilterToggle }
