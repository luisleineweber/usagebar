# Dependency graph

Each row lists the inputs needed before work starts. Stable contracts can be consumed from an explicitly recorded stack.

- 01 Architecture and shared contracts requires None
- 02 Design system requires PR 01 contracts
- 03 Usage storage requires PR 01
- 04 Forecast engine requires PR 03
- 05 Recommendation engine requires PR 04
- 06 Agent monitor core requires PR 01
- 07 Overview redesign requires PR 02, PR 04, PR 05
- 08 Agent monitor UI requires PR 02, PR 06
- 09 Analytics engine requires PR 03
- 10 Analytics UI requires PR 02, PR 09
- 11 Subscription engine requires PR 03, PR 09
- 12 Subscription UI requires PR 02, PR 11
- 13 Harness integrations requires PR 04, PR 05, PR 06, PR 09, PR 11
- 14 Smart notifications requires PR 04, PR 05, PR 06
- 15 Settings and onboarding requires PR 02 and stable feature contracts
- 16 Performance requires Integrated feature branches
- 17 Final UX and visual polish requires PR 16
- 18 Release readiness requires All integrated prerequisites
