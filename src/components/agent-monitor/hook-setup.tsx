import { useId, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { SectionHeader } from "@/components/ui/section-header"
import { ErrorState } from "@/components/ui/state-message"
import { StatusIndicator, type StatusTone } from "@/components/ui/status-indicator"
import { AGENT_LABELS, type AgentKind } from "@/lib/agent-monitor"

export type HookStatus =
  | "checking"
  | "off"
  | "on"
  /** Hooks and consent disagree, or only some hooks are present. */
  | "incomplete"
  /** UsageBar could not read or validate the configuration file. */
  | "unknown"

export type AgentHookSetup = {
  agent: AgentKind
  status: HookStatus
  /** File that UsageBar changes. The user sees it before they agree. */
  configPath: string
  pending?: "adding" | "removing"
  /** Failure of the last check or change. */
  error?: string
}

type HookSetupActions = {
  /** Runs only after the user agrees to the reviewed change. */
  onAdd: (agent: AgentKind) => void
  /** Runs only after the user agrees to the reviewed change. */
  onRemove: (agent: AgentKind) => void
  onCheck: (agent: AgentKind) => void
}

const HOOK_STATUSES = {
  checking: { tone: "neutral", label: "Checking hooks" },
  off: { tone: "neutral", label: "Off" },
  on: { tone: "success", label: "On" },
  incomplete: { tone: "warning", label: "Setup incomplete" },
  unknown: { tone: "neutral", label: "Status unknown" },
} satisfies Record<HookStatus, { tone: StatusTone; label: string }>

function getReviewFacts(configPath: string) {
  return [
    { term: "Changed file", detail: configPath },
    {
      term: "What UsageBar adds",
      detail:
        "A command that runs when a session changes state. Your other hooks and settings stay. The order and spacing of the file can change.",
    },
    {
      term: "Stored on this device",
      detail:
        "Session ID, project folder name, model, state, times, and token counts of the latest request.",
    },
    { term: "Never stored", detail: "Prompts, replies, transcripts, and full folder paths." },
    {
      term: "How to undo it",
      detail: "Select “Remove hooks” here. UsageBar removes only the entries that it added.",
    },
  ]
}

type HookChange = "add" | "remove"

function getRemovalFacts(configPath: string) {
  return [
    { term: "Changed file", detail: configPath },
    {
      term: "What UsageBar removes",
      detail:
        "Only the entries that it added. Your other hooks and settings stay. The order and spacing of the file can change.",
    },
    {
      term: "What changes",
      detail: "UsageBar no longer sees new sessions or state changes of this agent.",
    },
  ]
}

function HookReview({
  setup,
  change,
  onConfirm,
  onCancel,
}: {
  setup: AgentHookSetup
  change: HookChange
  onConfirm: () => void
  onCancel: () => void
}) {
  const headingId = useId()
  const agent = AGENT_LABELS[setup.agent]
  const facts = change === "add" ? getReviewFacts : getRemovalFacts
  return (
    <div role="group" aria-labelledby={headingId} className="space-y-3 rounded-md bg-muted p-3">
      <h4 id={headingId} className="text-sm font-medium">
        Review the change to {agent}
      </h4>
      <dl className="space-y-2 text-xs">
        {facts(setup.configPath).map(({ term, detail }) => (
          <div key={term}>
            <dt className="font-medium">{term}</dt>
            <dd className="[overflow-wrap:anywhere] select-text">{detail}</dd>
          </div>
        ))}
      </dl>
      {change === "add" && setup.agent === "codex" ? (
        <p className="text-xs">Codex can ask you to trust the new hooks. Confirm this in Codex.</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={onConfirm}>
          {change === "add" ? `Add hooks to ${agent}` : `Remove hooks from ${agent}`}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  )
}

function AgentHooks({
  setup,
  onAdd,
  onRemove,
  onCheck,
}: HookSetupActions & { setup: AgentHookSetup }) {
  const [reviewing, setReviewing] = useState<HookChange | null>(null)
  // A change removes or disables the pressed button. The heading stays and keeps keyboard focus.
  const headingRef = useRef<HTMLHeadingElement>(null)
  const addButtonRef = useRef<HTMLButtonElement>(null)
  const removeButtonRef = useRef<HTMLButtonElement>(null)
  const agent = AGENT_LABELS[setup.agent]
  const isPending = setup.pending !== undefined
  const canAdd = setup.status === "off" || setup.status === "incomplete"
  const canRemove = setup.status === "on" || setup.status === "incomplete"
  const toggleReview = (change: HookChange) => setReviewing(reviewing === change ? null : change)
  const canReview = reviewing === "add" ? canAdd : canRemove
  const addLabel = setup.status === "off" ? "Set up" : "Repair"

  return (
    <li className="space-y-2 px-3 py-2">
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-[1_1_8rem]">
          <h3 ref={headingRef} tabIndex={-1} className="text-sm font-medium">
            {agent}
          </h3>
          <StatusIndicator {...HOOK_STATUSES[setup.status]} />
        </div>
        <div className="flex flex-wrap gap-2">
          {canAdd ? (
            <Button
              ref={addButtonRef}
              type="button"
              variant="outline"
              size="sm"
              disabled={isPending}
              aria-expanded={reviewing === "add"}
              onClick={() => toggleReview("add")}
            >
              {setup.pending === "adding" ? "Adding" : addLabel}{" "}
              <span className="sr-only">{agent}</span> hooks
            </Button>
          ) : null}
          {canRemove ? (
            <Button
              ref={removeButtonRef}
              type="button"
              variant="outline"
              size="sm"
              disabled={isPending}
              aria-expanded={reviewing === "remove"}
              onClick={() => toggleReview("remove")}
            >
              {setup.pending === "removing" ? "Removing" : "Remove"}{" "}
              <span className="sr-only">{agent}</span> hooks
            </Button>
          ) : null}
        </div>
      </div>
      {setup.error || setup.status === "unknown" ? (
        <ErrorState
          title={`${agent} hooks need a check`}
          message={setup.error ?? "UsageBar could not read the hook configuration."}
          action={{ label: "Check again", onClick: () => onCheck(setup.agent) }}
        />
      ) : null}
      {reviewing && canReview && !isPending ? (
        <HookReview
          setup={setup}
          change={reviewing}
          onCancel={() => {
            setReviewing(null)
            const opener = reviewing === "add" ? addButtonRef : removeButtonRef
            opener.current?.focus()
          }}
          onConfirm={() => {
            setReviewing(null)
            headingRef.current?.focus()
            if (reviewing === "add") onAdd(setup.agent)
            else onRemove(setup.agent)
          }}
        />
      ) : null}
    </li>
  )
}

/** Shows each change before it happens. The caller writes the configuration. */
function HookSetup({
  agents,
  ...actions
}: HookSetupActions & { agents: readonly AgentHookSetup[] }) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId}>
      <SectionHeader
        id={headingId}
        title="Agent hooks"
        description="Hooks tell UsageBar when a session works, waits, or stops. They are off until you add them."
        className="px-3"
      />
      <ul className="mt-2 divide-y">
        {agents.map((setup) => (
          <AgentHooks key={setup.agent} setup={setup} {...actions} />
        ))}
      </ul>
    </section>
  )
}

export { HookSetup }
