# Competitive analysis

The links point to upstream product documentation. These are design observations. No upstream source, artwork or dependency was imported. Keep the MIT license. Before reusing code, pin the revision and verify the license, paths, modifications and notice obligations at that revision.

| Reference                                                              | Observed approach                                | Constraint and UsageBar decision                                                                            |
| ---------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| [quotabot](https://github.com/blisspixel/quotabot#readme)              | Ranks available coding capacity in a terminal    | A ranking can hide unknown limits. Show eligibility and the limiting window before recommending a provider. |
| [CodexBar](https://github.com/steipete/CodexBar#readme)                | Puts account usage in the menu bar               | Windows tray space is smaller. Cache one metric and show account details in the panel.                      |
| [codestatus](https://github.com/henriquegpb/codestatus#readme)         | Surfaces sessions waiting for input              | A silent process may still be busy. Require explicit events for waiting and completion.                     |
| [ai-usage-monitor](https://github.com/showf68/ai-usage-monitor#readme) | Combines multiple providers in one monitor       | Percentages can cover different periods. Keep reset time and units beside each value.                       |
| [ai-usage-hub](https://github.com/hfatih/ai-usage-hub#readme)          | Combines Windows app activity and usage locally  | Process activity cannot establish spend. Keep session evidence separate from quota samples.                 |
| [claude-spend](https://github.com/mpalermiti/claude-spend#readme)      | Exposes filtered token analytics and MCP queries | Local logs can contain sensitive paths. Expose bounded aggregates by default.                               |
| [ccusage](https://github.com/ryoppippi/ccusage#readme)                 | Builds CLI reports from local usage logs         | Log coverage varies. Label list-price estimates separately from provider charges.                           |
| [tokensleft](https://github.com/tokensleft/tokensleft#readme)          | Shows terminal quota and burn-rate signals       | Sparse samples distort projections. Withhold estimates across resets and report confidence.                 |
