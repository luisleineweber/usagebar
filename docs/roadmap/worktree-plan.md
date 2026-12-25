# Worktree plan

Base is main after dependencies merge. For stacked work record the immediate base in this table. The orchestrator owns shared registration, routing, manifests, migrations, settings schemas and lockfiles. Limit implementation to four worktrees and two Claude tasks. Each owner hands off integration changes separately.

| ID  | Branch                        | Owner                  | Requires                           | Owned modules                             | Status    | Tests                                                          | PR                                                        | Limitation and integration                                                                                                 |
| --- | ----------------------------- | ---------------------- | ---------------------------------- | ----------------------------------------- | --------- | -------------------------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 01  | foundation/architecture       | GPT Astra Low          | None                               | src/lib/domain, docs                      | PR opened | 2 passed, strict TS passed                                     | [#48](https://github.com/luisleineweber/usagebar/pull/48) | Rust producers pending                                                                                                     |
| 02  | design/design-system          | Claude Opus 5.5 High   | PR 01 contracts                    | src/components/ui, theme                  | PR opened | 196 focused tests passed                                       | [#51](https://github.com/luisleineweber/usagebar/pull/51) | Base foundation/architecture. Check native contrast and screen reader                                                      |
| 03  | feature/usage-storage         | GPT Astra Low          | PR 01                              | Rust usage storage and migrations         | PR opened | 6 isolated Rust passed                                         | [#50](https://github.com/luisleineweber/usagebar/pull/50) | Base foundation/architecture. Connect probes and retention cleanup                                                         |
| 04  | feature/forecast-engine       | GPT Astra Low          | PR 03                              | Rust forecast                             | PR opened | 5 forecast, 6 storage passed                                   | [#52](https://github.com/luisleineweber/usagebar/pull/52) | Base feature/usage-storage. Provider policies and live validation pending                                                  |
| 05  | feature/recommendation-engine | Claude Opus 5.6 Low    | PR 04                              | Rust recommendations                      | PR opened | 14 recommendation, 11 base passed                              | [#54](https://github.com/luisleineweber/usagebar/pull/54) | Base feature/forecast-engine. Needs candidate adapter, preferences and IPC                                                 |
| 06  | feature/agent-monitor-core    | GPT Astra Low          | PR 01                              | Rust session registry                     | PR opened | 5 isolated Rust passed                                         | [#49](https://github.com/luisleineweber/usagebar/pull/49) | Base foundation/architecture. Wire settings, periodic cleanup and instance mapping                                         |
| 07  | design/overview-redesign      | Claude Opus 5.6 Low    | PR 02, PR 04, PR 05                | overview and reset schedule               | PR opened | 25 overview passed, suite 2231 of 2232                         | [#58](https://github.com/luisleineweber/usagebar/pull/58) | Base design/design-system. Needs recommendation command, account labels and agent block                                    |
| 08  | design/agent-monitor          | Claude Sonnet 5.6 High | PR 02, PR 06                       | monitor components                        | PR opened | 68 focused passed, suite 2269 of 2270                          | [#57](https://github.com/luisleineweber/usagebar/pull/57) | Base design/design-system. Needs session command, consent wiring and navigation                                            |
| 09  | feature/analytics-engine      | GPT Astra Low          | PR 03                              | Rust analytics queries                    | PR opened | 7 analytics, 6 storage passed                                  | [#53](https://github.com/luisleineweber/usagebar/pull/53) | Base feature/usage-storage. Needs validated snapshots and provenance                                                       |
| 10  | design/analytics              | Claude Opus 5.6 Low    | PR 02, PR 09                       | analytics views                           | PR opened | 211 focused passed, suite 2241 of 2243 (2 timeouts)            | [#59](https://github.com/luisleineweber/usagebar/pull/59) | Base design/design-system. Needs IPC command with filtered rows, comparison periods, account names and own window          |
| 11  | feature/subscription-engine   | Claude Opus 5.6 Low    | PR 03, PR 09                       | Rust subscription calculations            | PR opened | 17 subscription, 14 base passed                                | [#55](https://github.com/luisleineweber/usagebar/pull/55) | Base feature/analytics-engine. Raises quota database to version 2. Needs producers and IPC                                 |
| 12  | design/subscriptions          | Claude Sonnet 5.6 High | PR 02, PR 11                       | subscription views                        | PR opened | 219 focused passed, suite 2254 of 2254                         | [#60](https://github.com/luisleineweber/usagebar/pull/60) | Base design/design-system. Needs report, compare and save commands, accounts, quota windows and route. No delete in engine |
| INT | integration/roadmap           | Claude Opus 5.6 Low    | PR 01 to PR 12                     | IPC commands, workspace window, live data | PR opened | 2467 frontend and plugin, 407 Rust passed, release app checked | [#63](https://github.com/luisleineweber/usagebar/pull/63) | Base main, contains all twelve PRs. No pruning, no session counts. Codex hooks and installer not checked live              |
| 13  | feature/harness-integrations  | Claude Opus 5.6 Low    | PR 04, PR 05, PR 06, PR 09, PR 11  | cli, local_http_api, MCP                  | Planned   | Pending                                                        | —                                                         | Integrate cli, local_http_api, MCP after PR 04, PR 05, PR 06, PR 09, PR 11                                                 |
| 14  | feature/smart-notifications   | Claude Opus 5.6 Low    | PR 04, PR 05, PR 06                | notification decisions                    | Planned   | Pending                                                        | —                                                         | Integrate notification decisions after PR 04, PR 05, PR 06                                                                 |
| 15  | design/settings-onboarding    | Claude Opus 5.6 Low    | PR 02 and stable feature contracts | settings and onboarding views             | Planned   | Pending                                                        | —                                                         | Integrate settings and onboarding views after PR 02 and stable feature contracts                                           |
| 16  | refactor/performance          | Claude Opus 5.6 Low    | Integrated feature branches        | measured hot paths                        | Planned   | Pending                                                        | —                                                         | First hot paths measured and fixed in #63. Integrate measured hot paths after Integrated feature branches                  |
| 17  | design/final-polish           | Claude Opus 5.6 Low    | PR 16                              | presentation and accessibility            | Planned   | Pending                                                        | —                                                         | Integrate presentation and accessibility after PR 16                                                                       |
| 18  | quality/release-readiness     | Claude Sonnet 5.6 High | All integrated prerequisites       | CI, release checks and docs               | Planned   | Pending                                                        | —                                                         | Integrate CI, release checks and docs after All integrated prerequisites                                                   |

## 01 Architecture and shared contracts

Perform a complete architecture audit.

Inspect existing:

- Provider plugins
- Probe execution
- Tauri IPC
- Data freshness handling
- Usage history
- Provider instance identity
- Notification infrastructure
- Settings persistence
- CLI
- Local HTTP API
- Tray rendering
- Performance-sensitive paths
- Existing forecast and pace logic

Design shared contracts for:

- UsageSnapshot
- QuotaWindow
- UsageSample
- ForecastResult
- ForecastConfidence
- ProviderRecommendation
- RecommendationReason
- AgentSession
- AgentEvent
- AgentStatus
- ProjectUsage
- SubscriptionPlan
- SubscriptionValue
- NotificationDecision
- DataProvenance

Reuse existing types where appropriate.

Avoid creating a competing duplicate type system.

Establish a single domain source of truth that can serve:

- Desktop UI
- Tray
- CLI
- HTTP API
- MCP

Prefer Rust for calculations and data that must be shared
across those surfaces.

Evaluate existing architecture before moving established
TypeScript logic into Rust.

Define:

- Domain boundaries
- Serialization formats
- Versioned APIs
- Error handling
- Database ownership
- Event ownership
- UI-facing contracts
- Provider capability metadata

Provide realistic test fixtures for:

- Healthy providers
- Multiple accounts
- Missing usage
- Unsupported usage
- Known zero
- Stale data
- Exhausted limits
- Retained quota
- Simultaneous windows
- Reset transitions
- Provider outages

Make fixtures available to Claude so UI implementation can
proceed independently of unfinished backend features.

Acceptance criteria:

- Existing behavior remains intact.
- Shared contracts are documented.
- Relevant tests pass.
- No unnecessary architectural rewrite.
- All downstream tasks have clear integration boundaries.

## 02 Design system

Perform a complete visual audit of UsageBar.

Inspect the running application whenever possible.

Evaluate:

- Information hierarchy
- Spacing
- Typography
- Color
- Contrast
- Density
- Iconography
- Interaction consistency
- Tray usability
- Existing light and dark themes
- Windows-specific behavior

Develop a coherent design direction for a premium,
compact developer utility.

Visual references:

- Raycast
- Linear
- CodexBar
- Windows 11 Fluent Design
- Native desktop productivity utilities

Use them as references rather than reproducing their designs.

The application should feel intentional, precise, quiet,
fast, and information-dense.

Avoid:

- Generic AI-generated SaaS dashboards
- Large decorative KPI cards
- Excessive gradients
- Glassmorphism
- Random accent colors
- Excessively rounded containers
- Nested cards
- Excessive shadows
- Unnecessary whitespace
- Oversized headings
- Decorative charts without analytical value

Develop shared components for:

- Provider rows
- Quota meters
- Confidence indicators
- Status indicators
- Reset labels
- Compact sparklines
- Agent status rows
- Section headers
- Inline recommendations
- Empty states
- Error states
- Loading states
- Tooltips
- Segmented controls
- Filter controls
- Data tables
- Settings rows

Requirements:

- Light and dark themes.
- Semantic design tokens.
- Consistent spacing scale.
- Tabular numeric typography.
- Keyboard navigation.
- Visible focus states.
- Reduced-motion support.
- Accessible contrast.
- Meaningful status labels beyond color.
- Windows display scaling support.
- Narrow tray layouts without horizontal overflow.

Update DESIGN.md with the resulting design decisions.

Do not redesign individual feature pages in this PR.

Deliver a reusable foundation for downstream UI work.

## 03 Usage storage

Implement or extend local historical usage storage.

Evaluate existing persistence before choosing SQLite or
introducing a new storage system.

Requirements:

- Local-first storage.
- Versioned migrations.
- Account-scoped usage samples.
- Provider-scoped usage samples.
- Independent quota windows.
- Observation timestamps.
- Reset timestamps.
- Data freshness.
- Source attribution.
- Explicit unknown and unsupported states.
- Efficient historical range queries.
- Sample deduplication.
- Configurable retention.
- Storage cleanup.

Persist only data required for product features.

Avoid duplicating full provider payloads unnecessarily.

Support historical aggregation at appropriate resolutions.

Handle:

- Sleep and resume
- Application restarts
- Provider outages
- Account switches
- Clock changes
- Daylight-saving transitions
- Duplicate probe results
- Out-of-order samples
- Provider resets
- Database migration failures

Do not overwrite existing user history.

Provide migration and recovery tests.

Expose documented read interfaces for forecasting,
analytics, subscriptions, and notifications.

## 04 Forecast engine

Inspect existing pace-status.ts and related calculations.

Investigate CodexBar, Quotabot, and AI Usage Monitor.

Implement a deterministic forecast engine that supports:

- Session windows
- Weekly windows
- Monthly windows
- Provider-specific quota windows
- Multiple simultaneous limits
- Explicitly known rolling limits
- Fixed reset windows

Calculate where supported:

- Remaining capacity
- Current consumption rate
- Recent consumption rate
- Historical consumption rate
- Estimated exhaustion timestamp
- Estimated remaining runtime
- Sustainable consumption rate
- Projected usage at reset
- Risk of exhaustion before reset
- Forecast confidence
- Limiting quota window

Candidate estimation methods:

1. Existing window-average baseline.
2. Rolling linear regression.
3. Exponentially weighted recent consumption.
4. Historical weekday and time-of-day behavior.

Evaluate these approaches against recorded or synthetic fixtures.

Do not arbitrarily combine methods without validating them.

Use a deterministic baseline when advanced models lack data.

Prevent:

- False exhaustion predictions during idle periods
- Division by zero
- Negative remaining time
- False precision
- Forecasting across unrelated quota resets
- Forecasting across account changes
- Treating stale measurements as live consumption
- Assuming replenishment behavior that the provider does
  not document or expose

Confidence must reflect actual evidence.

Return insufficient-data states where appropriate.

Include forecast evaluation:

- Replay historical samples.
- Compare predictions to observed outcomes.
- Track forecast error.
- Evaluate improvements over the current baseline.
- Avoid future-data leakage during evaluation.

Do not introduce an external machine-learning service.

Create unit tests and benchmark fixtures.

## 05 Recommendation engine

Implement a provider recommendation engine.

The engine should accept:

- Desired task duration
- Required provider capabilities
- Optional model requirements
- User preferences
- Provider priorities
- Account preferences
- Cost preferences
- Available quota
- Forecast confidence
- Provider availability
- Provider incident status
- Expected reset behavior

Support three initial modes:

Balanced:
Distribute consumption intelligently.

Performance:
Prioritize user-selected high-capability models.

Conserve:
Preserve scarce or expensive capacity.

Support planning horizons:

- 15 minutes
- 30 minutes
- 1 hour
- 3 hours
- Rest of day
- Custom duration

Use the most restrictive relevant quota window.

Do not recommend a provider with healthy session capacity
when its weekly limit is exhausted.

Do not assume provider percentages are directly comparable
across different products.

Never treat an unknown provider as having unlimited capacity.

Do not invent model quality rankings.

Model capabilities and priorities must have documented
sources or explicit user-defined preferences.

Implement:

- Ranked provider recommendations
- Alternative providers
- Structured reason codes
- Rejected-provider explanations
- Confidence
- Data age
- Estimated capacity
- Binding quota window
- Explicit no-recommendation states
- Recommendation stability and hysteresis

Expose a machine-readable decision receipt explaining the
inputs and adjustments behind a recommendation.

Investigate Quotabot's approach but keep the implementation
appropriate for UsageBar.

Recommendations are advisory.

Do not automatically switch accounts or route requests.

## 06 Agent monitor core

Investigate CodeStatus and the current official lifecycle
hook documentation for Claude Code and Codex.

Implement a local agent session monitoring subsystem.

Initial supported agents:

- Claude Code
- OpenAI Codex

Design adapters that can later support:

- Gemini CLI
- OpenCode
- Other compatible coding harnesses

Support normalized lifecycle states:

- Starting
- Idle
- Working
- Waiting for input
- Waiting for approval
- Completed
- Failed
- Disconnected
- Unknown

Capture only required metadata:

- Session ID
- Agent type
- Project name
- Working directory where explicitly permitted
- Start time
- Last activity
- Session state
- Parent session
- Subagent relationship
- Model when available
- Completion timestamps
- Usage metadata when available

Implement:

- Event normalization
- Deterministic state transitions
- Duplicate event handling
- Out-of-order event handling
- Session cleanup
- Stale session detection
- Parent and child session relationships
- Concurrent session support
- Recovery after application restart

Handle unsupported event types explicitly.

Do not infer specific agent states solely from CPU usage.

Hook installation must:

- Be explicitly enabled by the user.
- Preserve existing hooks.
- Be idempotent.
- Support safe uninstall.
- Validate configuration before writing.
- Avoid storing sensitive prompt contents.
- Never block an agent when UsageBar is unavailable.

Investigate safe Windows terminal and IDE window focusing.

Expose focus support only when the target can be identified
reliably.

Do not steal focus automatically.

Add integration fixtures for real supported hook schemas.

## 07 Overview redesign

Redesign the main tray overview.

Inspect and integrate the existing branch:

feat/upcoming-quota-resets

Preserve its useful functionality and avoid duplicate UI.

This is the most important visual PR.

The user must understand their current AI capacity within
approximately three seconds.

Prioritize information in this order:

1. Something requiring immediate attention.
2. Recommended provider.
3. Available capacity.
4. Upcoming quota resets.
5. Active agent activity.
6. Additional provider details.

Design a compact recommendation section showing:

- Recommended provider
- Concise explanation
- Remaining capacity
- Estimated runtime where supported
- Confidence where useful
- Access to alternative providers
- Planning horizon selector

Provider rows should prioritize:

- Recognizable provider icon
- Provider name
- Remaining quota
- Session and weekly limits
- Reset time
- Consumption risk
- Relevant status

Use progressive disclosure.

Avoid displaying every metric simultaneously.

Keep the tray compact and responsive.

Support:

- One provider
- Two providers
- Many providers
- Users without forecast data
- No configured providers
- All limits exhausted
- Loading
- Provider errors
- Stale data
- Multiple accounts
- Missing recommendations

Ensure existing tray pinning, provider ordering, display
preferences, reset-time preferences, and navigation work.

Use realistic fixtures.

Provide before-and-after screenshots for light and dark themes.

## 08 Agent monitor UI

Design an agent activity interface.

Provide:

- Compact tray representation
- Dedicated active sessions view
- Recent completed sessions
- Project grouping
- Agent grouping
- Attention-required filtering
- Session duration
- Last activity
- Model identification when available
- Subagent relationships
- Focus action where supported

Example content:

luis-dashboard
Codex · Working · 12m 34s

UsageBar
Claude · Approval needed · 4m 21s

Pokemon Planner
Codex · Waiting for input · 2m 15s

Vinyl Match
Claude · Completed · 18m 42s

Design for users running several simultaneous agents.

Waiting for approval must be visually distinct from waiting
for a normal user response.

Avoid noisy animation.

Prioritize actionable states.

Show session usage only when attribution is reliable.

Clearly label estimates and unknown values.

Include a clear and reversible hook setup experience.

## 09 Analytics engine

Extend existing usage history and ccusage integration.

Support analytics for:

- Today
- Yesterday
- Current week
- Previous week
- Current month
- Previous month
- Last 7 days
- Last 30 days
- Last 90 days
- Custom date ranges

Where data is available, aggregate by:

- Provider
- Provider account
- Project
- Repository
- Model
- Session
- Day of week
- Hour of day

Metrics:

- Input tokens
- Output tokens
- Cache reads
- Cache writes
- Reasoning tokens
- Total tokens
- Request count
- Session count
- Active days
- Estimated API-equivalent cost
- Actual reported cost
- Limit exhaustion events
- Unused quota at reset
- Consumption trends

Avoid double counting overlapping provider and local sources.

Preserve partial data.

Use timezone-aware calendar calculations.

Clearly distinguish authoritative metrics, estimates, and
incomplete metrics.

Implement deterministic weekly recap generation.

No external LLM required.

Provide query performance tests and aggregation fixtures.

## 10 Analytics UI

Redesign the history and analytics experience.

Use a separate expanded desktop view when the tray is too
small for meaningful analysis.

Create:

- Activity heatmap
- Usage timeline
- Provider comparison
- Model breakdown
- Project breakdown
- Session history
- Weekly comparison
- Monthly comparison
- Limit exhaustion history
- Weekly recap

Every visualization must answer a real user question.

Avoid generic dashboard clutter.

Recommended interactions:

- Hover and keyboard tooltips
- Date range selection
- Provider filtering
- Project filtering
- Model filtering
- Comparison with previous period
- Drill-down from aggregate to detail

Requirements:

- Accurate axes
- Accessible labels
- Consistent units
- Unambiguous dates
- Proper handling of missing observations
- Clear estimated-cost labeling
- Responsive layouts
- Efficient rendering for large datasets

Reuse existing chart infrastructure when practical.

Justify any new charting dependency.

## 11 Subscription engine

Implement local subscription management.

Support:

- Provider
- Account
- Plan name
- Manual subscription price
- Currency
- Billing cycle
- Renewal date
- Subscription start date
- Optional plan limits
- User-defined alternative plans
- Price history

Calculate:

- Monthly subscription cost
- Annualized subscription cost
- Cost per active day
- Cost per measured session
- Estimated API-equivalent usage
- API-equivalent value multiplier
- Historical utilization
- Limit exhaustion frequency
- Unused capacity
- Inactive subscriptions

Pricing rules:

Do not hardcode unverified current plan prices.

Keep price sources and effective dates.

Do not equate API-equivalent cost with real savings.

Do not combine currencies without an explicit exchange-rate
source or user-provided conversion.

Respect cache pricing and model-specific pricing.

Implement a plan simulation engine when reliable limits
and comparable historical usage are available.

The simulation should estimate:

- Potential monthly price difference
- Historical limit violations
- Affected days
- Relevant quota windows
- Data coverage
- Confidence
- Assumptions

Return unavailable or insufficient-data states when plan
limits cannot be reliably modeled.

Do not recommend downgrades based on fabricated quotas.

## 12 Subscription UI

Create a subscription management and value dashboard.

Show:

- Total recurring cost
- Annualized cost
- Cost by provider
- Renewal timeline
- Active usage
- Estimated API-equivalent value
- Utilization
- Limit exhaustion frequency
- Rarely used subscriptions

Create an intuitive plan comparison interface.

Explain clearly:

- Current plan
- Alternative plan
- Potential cost difference
- Historical usage compatibility
- Estimated limitations
- Confidence
- Incomplete data

Allow manual plan configuration.

Avoid manipulative financial language.

Do not present estimates as guaranteed savings.

The interface should help users make informed decisions
without overwhelming them with financial charts.

## 13 Harness integrations

Extend the existing CLI and HTTP API.

Maintain backward compatibility.

Implement commands following existing naming conventions.

Target capabilities:

usagebar-cli recommend --duration 120
usagebar-cli forecast --provider claude
usagebar-cli agents --watch
usagebar-cli value --month
usagebar-cli insights --week

Provide consistent JSON output.

Expose corresponding versioned HTTP endpoints.

Implement an optional local MCP server.

Initial MCP tools:

- get_usage
- get_forecast
- recommend_provider
- check_capacity
- list_agents
- get_project_usage
- get_subscription_value
- get_recent_alerts

All interfaces must use the same domain calculations as
the desktop application.

Do not reimplement recommendation logic in the MCP server.

Requirements:

- Local-only defaults
- Read-only tools by default
- Explicit feature enablement
- Input validation
- Timeouts
- Versioned response envelopes
- Clear error codes
- Data freshness metadata
- Minimal exposure of personal paths
- No credential exposure
- No arbitrary command execution
- No automatic account switching
- No remote network listener by default

Prefer a supported stdio MCP transport.

Provide integration documentation for supported harnesses.

Test actual protocol compatibility.

## 14 Smart notifications

Extend existing notification infrastructure.

Support:

- Existing quota thresholds
- Predicted quota exhaustion
- Unexpected consumption spikes
- Provider recovery
- Quota reset
- Better provider availability
- Agent completion
- Agent failure
- Agent waiting for input
- Agent waiting for approval
- Prolonged agent inactivity
- Optional subscription renewal reminders

Implement:

- Notification cooldowns
- Deduplication
- Quiet hours
- Severity levels
- Per-provider preferences
- Per-event preferences
- Recovery conditions
- Notification history
- Meaningful action targets
- Forecast-confidence requirements

Prevent notification spam.

Do not notify repeatedly whenever a forecast changes slightly.

Use hysteresis for recommendation changes.

Respect existing preferences.

Coordinate notification settings UI with PR 15.

## 15 Settings and onboarding

Review the complete settings information architecture.

Suggested categories:

- General
- Appearance
- Providers
- Accounts
- Tray
- Agents
- Recommendations
- Notifications
- Subscriptions
- Integrations
- Privacy and storage
- Advanced
- About

Adjust categories when a simpler structure is better.

Implement:

- Searchable settings where beneficial
- Clear provider setup
- Setup progress
- Connection testing
- Permission explanations
- Reversible hook installation
- Diagnostics
- Data retention controls
- Local data deletion controls
- Accessible keyboard navigation
- Clear disabled states
- Helpful error recovery

Create a short onboarding experience.

Users should be able to configure their first provider
without understanding the whole application.

Advanced functionality should remain optional.

Do not make onboarding longer simply because the application
has more features.

## 16 Performance

Measure before optimizing.

Benchmark:

- Cold startup
- Warm startup
- Tray open latency
- Provider refresh time
- Idle CPU
- Idle memory
- React render frequency
- Tauri IPC volume
- Database query latency
- Historical aggregation
- Disk writes
- Background timers
- Network requests

Investigate:

- Unnecessary React rerenders
- Repeated JSON serialization
- Duplicate provider probes
- Excessive polling
- Multiple independent clock timers
- Expensive synchronous IPC
- Repeated database reads
- Unnecessary WebView work
- Large history payloads
- Memory leaks
- Startup work that can be deferred
- Hidden-window rendering

Prefer:

- Shared clocks
- Event-driven updates
- Incremental aggregation
- Lazy loading
- Indexed queries
- Batched writes
- Memoized selectors
- Bounded caches

Propose measurable performance budgets from actual baseline
measurements.

Do not claim arbitrary percentage improvements.

Document before-and-after measurements and methodology.

Ensure optimization does not degrade correctness,
accessibility, or data freshness.

## 17 Final UX and visual polish

Perform a complete design audit of the integrated application.

Review every screen as one cohesive product.

Inspect:

- Tray overview
- Provider details
- Agent monitoring
- Analytics
- Subscriptions
- Settings
- Onboarding
- Notifications
- Dialogs
- Context menus
- Loading states
- Empty states
- Error states
- Stale states

Test:

- Light theme
- Dark theme
- Windows scaling at 100%, 125%, 150%, and 200%
- Narrow windows
- Large windows
- Long provider names
- Long project names
- Large numeric values
- Multiple accounts
- Empty datasets
- Keyboard-only navigation
- Reduced motion
- High contrast where supported

Eliminate inconsistencies.

Remove redundant visual elements.

Improve hierarchy and interaction clarity.

Do not add decorative elements purely to make the application
look more complex.

Provide a visual comparison of the original application
and the final experience.

## 18 Release readiness

Perform a complete integration review.

Run all applicable repository checks, including:

- TypeScript checks
- Frontend build
- Frontend tests
- Formatting checks
- ESLint
- Oxlint
- Cargo formatting
- Cargo tests
- Cargo clippy
- Plugin validation
- Bundled plugin verification
- CLI tests
- HTTP API tests
- MCP integration tests
- Database migration tests
- Provider fixture tests
- Notification tests
- Existing release preflight

Use the actual commands defined by the repository.

Validate Windows behavior on an appropriate Windows runner
when local Windows execution is unavailable.

Test upgrade compatibility from the current released version.

Verify:

- Existing user settings survive upgrades.
- Existing credentials remain intact.
- Existing providers still function.
- Existing CLI consumers remain compatible.
- Existing pinned metrics remain available.
- Old history remains readable.
- Database migrations are safe.
- Optional features remain optional.
- No new sensitive logging is introduced.
- Third-party attribution is complete.

Update:

- README.md
- CHANGELOG.md
- Architecture documentation
- Provider documentation
- Integration documentation
- CLI documentation
- HTTP API documentation
- MCP documentation
- Privacy documentation
- Release notes
- Troubleshooting documentation

Prepare a release candidate.

Do not publish or tag a release without explicit approval.
