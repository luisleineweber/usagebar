import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { cn } from "@/lib/utils"

type SegmentedControlProps<T extends string> = {
  label: string
  value: T
  options: readonly { value: T; label: string; disabled?: boolean }[]
  onValueChange: (value: T) => void
  className?: string
}

/** One required choice from two to five short options. Arrow keys move the selection. */
function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onValueChange,
  className,
}: SegmentedControlProps<T>) {
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      onValueChange={(next) => {
        const option = options.find((candidate) => candidate.value === next)
        if (option) onValueChange(option.value)
      }}
      className={cn("inline-flex max-w-full flex-row gap-0.5 rounded-md bg-muted p-0.5", className)}
    >
      {options.map((option) => (
        <RadioGroupItem
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          aria-label={option.label}
          className="flex min-h-6 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-sm border border-transparent px-2 text-xs font-medium text-muted-foreground transition-colors select-none hover:text-foreground data-checked:border-control-border data-checked:bg-background data-checked:text-foreground data-disabled:cursor-not-allowed data-disabled:opacity-50 forced-colors:data-checked:forced-color-adjust-none forced-colors:data-checked:bg-[Highlight] forced-colors:data-checked:text-[HighlightText]"
        >
          <span className="truncate" title={option.label}>
            {option.label}
          </span>
        </RadioGroupItem>
      ))}
    </RadioGroup>
  )
}

export { SegmentedControl }
