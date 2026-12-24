import { useId, type ReactNode } from "react"

import { cn } from "@/lib/utils"

export type SettingsRowControlProps = {
  id: string
  "aria-labelledby": string
  "aria-describedby": string | undefined
  "aria-invalid": true | undefined
}

type SettingsRowProps = {
  label: string
  description?: string
  error?: string
  /** Spread the given props on the control, so its label, help and error stay connected. */
  children: (control: SettingsRowControlProps) => ReactNode
  className?: string
}

function SettingsRow({ label, description, error, children, className }: SettingsRowProps) {
  const id = useId()
  const labelId = `${id}-label`
  const descriptionId = `${id}-description`
  const errorId = `${id}-error`
  const describedBy = [description && descriptionId, error && errorId].filter(Boolean).join(" ")

  return (
    <div
      data-slot="settings-row"
      className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2", className)}
    >
      <div className="min-w-0 flex-[1_1_12rem]">
        <label id={labelId} htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        {description ? (
          <p id={descriptionId} className="text-xs text-muted-foreground">
            {description}
          </p>
        ) : null}
        {error ? (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex max-w-full min-w-0 items-center">
        {children({
          id,
          "aria-labelledby": labelId,
          "aria-describedby": describedBy || undefined,
          "aria-invalid": error ? true : undefined,
        })}
      </div>
    </div>
  )
}

export { SettingsRow }
