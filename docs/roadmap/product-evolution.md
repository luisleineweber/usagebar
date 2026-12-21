# Product evolution

# 1. Product vision

UsageBar currently helps users monitor AI subscription usage
across multiple AI coding providers.

The existing product has a strategic problem.

Modern coding harnesses increasingly expose their own usage
information. A separate application that only displays remaining
quota becomes less valuable over time.

We want UsageBar to become the central local intelligence layer
for AI coding subscriptions, active agents, capacity planning,
usage analytics, and subscription management.

Product positioning:

"Know what your agents are doing, how much capacity you have
left, and what to use next."

The application should answer these questions:

1. Which AI provider should I use right now?
2. Can I complete my next task without hitting a usage limit?
3. When will I run out of capacity?
4. Which coding agents are currently working?
5. Which agents require my attention?
6. Where is my AI usage going?
7. Are my subscriptions worth their cost?
8. Could I reduce subscription costs without disrupting my work?
9. Can my coding harnesses access these insights automatically?

The experience must remain fast, lightweight, native-feeling,
private, and useful without opening a large dashboard.

---

# 8. Execution phases

Execute the work in controlled waves.

## Wave 0 — Discovery

- Inspect the repository.
- Review existing branches and PRs.
- Inspect existing contribution instructions.
- Research competitors.
- Establish the current test baseline.
- Establish performance baselines where possible.
- Identify existing failures.
- Create the roadmap and dependency graph.

## Wave 1 — Foundation

- PR 01 Architecture

## Wave 2 — Parallel foundations

- PR 02 Design System
- PR 03 Usage Storage
- PR 06 Agent Monitor Core

## Wave 3 — Intelligence and activity

- PR 04 Forecast Engine
- PR 08 Agent Monitor UI
- PR 09 Analytics Engine

## Wave 4 — Decision-making and analytics

- PR 05 Recommendation Engine
- PR 10 Analytics UI
- PR 11 Subscription Engine

## Wave 5 — Main experience

- PR 07 Overview Redesign
- PR 12 Subscription UI
- PR 13 Harness Integrations
- PR 14 Smart Notifications

## Wave 6 — Configuration

- PR 15 Settings and Onboarding

## Wave 7 — Optimization

- PR 16 Performance

## Wave 8 — Final design review

- PR 17 Final Polish

## Wave 9 — Integration and release preparation

- PR 18 Release Readiness

Adjust execution order if actual dependencies require it.

Do not execute dependent implementation work against unstable
or undefined contracts.

Do not wait unnecessarily when independent work is available.

---

See [worktree scopes and acceptance tests](worktree-plan.md), [dependencies](dependency-graph.md), [architecture](decisions.md) and [research](../research/competitive-analysis.md).
