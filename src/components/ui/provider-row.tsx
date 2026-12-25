import type { ReactNode } from "react"

import { Badge } from "@/components/ui/badge"
import { ListRow } from "@/components/ui/list-row"
import { StatusIndicator, type StatusTone } from "@/components/ui/status-indicator"

type ProviderRowProps = {
  icon: ReactNode
  name: string
  /** Distinguishes several accounts of one provider. */
  accountLabel?: string
  /** Plan name as the provider reports it. Leave it out when unknown. */
  plan?: string
  status?: { tone: StatusTone; label: string }
  /** QuotaMeter elements. */
  children?: ReactNode
  /** Buttons at the end of the row. */
  actions?: ReactNode
  onSelect?: () => void
  selectLabel?: string
  selected?: boolean
  className?: string
}

function ProviderRow({ name, accountLabel, plan, status, actions, ...row }: ProviderRowProps) {
  return (
    <ListRow
      {...row}
      title={name}
      description={accountLabel}
      trailing={
        status || plan || actions ? (
          <>
            {status ? <StatusIndicator {...status} /> : null}
            {plan ? (
              <Badge variant="outline" className="max-w-32 min-w-0" title={plan}>
                <span className="truncate">{plan}</span>
              </Badge>
            ) : null}
            {actions}
          </>
        ) : undefined
      }
    />
  )
}

export { ProviderRow }
