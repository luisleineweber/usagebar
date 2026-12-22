---
name: UsageBar
description: A focused Windows tray utility for local AI usage visibility.
colors:
  light-background: "#f9fafb"
  light-foreground: "#030712"
  light-muted: "#f3f4f6"
  light-muted-foreground: "#5c6373"
  light-border: "#e5e7eb"
  light-control-border: "#7a808d"
  light-ring: "#687284"
  light-meter-track: "#d8dbe0"
  light-success: "#197037"
  light-warning: "#8a5100"
  light-info: "#1263a6"
  light-destructive: "#c2000f"
  dark-background: "#1c1c1e"
  dark-foreground: "#ededed"
  dark-muted: "#2a2a2c"
  dark-muted-foreground: "#a0a0a0"
  dark-border: "#ffffff14"
  dark-control-border: "#7d7d80"
  dark-ring: "#909090"
  dark-meter-track: "#3a3a3c"
  dark-success: "#6ed889"
  dark-warning: "#f3bd5c"
  dark-info: "#86c5ff"
  dark-destructive: "#f98080"
  dark-accent: "#86c5ff"
typography:
  headline:
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.2
  title:
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.3
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.light-foreground}"
    textColor: "{colors.light-background}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 10px"
  button-outline:
    backgroundColor: "{colors.light-background}"
    textColor: "{colors.light-foreground}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 10px"
---

# Design System: UsageBar

## 1. Overview

**Creative North Star: "The Instrument Panel"**

UsageBar is a compact working instrument that sits beside the user's editor and terminal. It favors legible numbers, familiar controls, calm state changes, and direct provenance over decorative dashboard styling. Density is welcome when it reduces navigation, but the most important quota or cost signal must remain obvious at a glance.

The interface rejects glassmorphism, oversized promotional metrics, novelty controls, and inconsistent provider-specific layouts. Light mode is neutral and crisp. Dark mode uses a charcoal Windows surface with a rare light-blue highlight for the active product state.

**Key Characteristics:**

- Compact, task-first desktop density
- Flat tonal layers with restrained borders
- Familiar system typography and control behavior
- Strong keyboard focus and semantic state labels
- Provider brand color limited to identity and data context

**The Quiet Surface Rule.** Use spacing and one hairline before you add a container. Do not put a card inside a card. A row, a meter, or a table sits directly on the current surface.

## 2. Colors

The palette is neutral by default so quota, incident, and provider colors retain meaning.

### Primary

- **Instrument Ink** (`#030712`): primary light-theme text and actions.
- **Signal Blue** (`#86c5ff`): active navigation and selected product state, used sparingly.

### Neutral

- **Work Surface** (`#f9fafb`): light content and card surface.
- **Night Surface** (`#1c1c1e`): dark content and card surface.
- **Night Layer** (`#2a2a2c`): dark secondary panels and navigation.
- **Quiet Text** (`--muted-foreground`): supporting labels. It keeps AA contrast on every surface.
- **Hairline** (`--border`): separators and container outlines. It is too faint to identify a control.
- **Control Outline** (`--control-border`): checkboxes, filters, and selected segments. It keeps 3:1 contrast.
- **Focus Ring** (`--ring`): the global 2px keyboard outline. It keeps 3:1 contrast.
- **Meter Track** (`--meter-track`): the unfilled part of a meter.

### Status

| Tone    | Token                | Icon           | Use                                        |
| ------- | -------------------- | -------------- | ------------------------------------------ |
| Neutral | `--muted-foreground` | Dashed circle  | Unknown, inactive, or not enough evidence  |
| Info    | `--info`             | Info circle    | Activity in progress                       |
| Success | `--success`          | Checked circle | Confirmed good state                       |
| Warning | `--warning`          | Triangle       | The user should act soon or give an answer |
| Danger  | `--destructive`      | Alert circle   | Failure, incident, or reached limit        |

Use these tokens for new status colors. Do not use Tailwind palette colors such as `text-amber-500`. `src/components/ui/tokens.test.ts` reads `src/index.css` and checks the contrast of each token in both themes.

**The Evidence Rule.** Missing, unknown, unsupported, and inactive data use the neutral tone and a text label. They never use a meter, a zero, or a success tone.

**The Signal Rule.** Accent and semantic colors indicate selection, provider identity, progress, or system state. They are not decoration.

## 3. Typography

**Display Font:** system UI sans serif
**Body Font:** system UI sans serif

**Character:** Familiar Windows desktop typography with a compact, consistent scale. Data uses tabular numerals (`tabular-nums`) when values must align or update in place.

### Hierarchy

- **Headline** (600, 24px, 1.2): settings and full-window page titles.
- **Title** (600, 18px, 1.3): provider titles on detail views.
- **Section** (600, 14px, 1.5): section headers and list groups. Hierarchy comes from weight, not size.
- **Body** (400, 14px, 1.5): setup, errors, explanations, and row content.
- **Label** (500, 12px, 1.3): metadata, badges, compact actions, and chart labels.

**The Compact Scale Rule.** Product hierarchy comes from weight, spacing, and grouping. Do not use marketing-scale display type inside the tray or settings window.

## 4. Elevation

The system is flat by default. Depth comes from tonal layers, separators, and temporary overlays. Small control shadows are acceptable where they clarify an outline button against the same-color surface; cards and sections do not combine wide shadows with borders.

**The State-Only Elevation Rule.** Stronger elevation belongs to dialogs, popovers, and active drag state, never static dashboard decoration.

## 5. Components

### Buttons

- **Shape:** compact rounded rectangle (6px to 8px).
- **Primary:** solid foreground color, high-contrast text, 32px to 40px height.
- **Hover / Focus:** tonal hover plus a visible 3px focus ring; transitions stay within 150ms to 250ms.
- **Secondary / Ghost:** standard outline or tonal hover, using the same geometry as primary actions.

### Chips

- **Style:** compact 12px label, 6px to 8px corners, semantic or neutral background.
- **State:** selected filters use solid or clearly tinted state, never color alone.

### Cards / Containers

- **Corner Style:** 8px to 10px where a bounded container is necessary.
- **Background:** current surface or one neutral tonal layer.
- **Shadow Strategy:** flat at rest.
- **Border:** subtle hairline for grouping, not a colored side stripe.
- **Internal Padding:** 12px to 16px.

### Inputs / Fields

- **Style:** standard field affordance, 8px corners, neutral border and surface.
- **Focus:** visible ring plus border change.
- **Error / Disabled:** explicit text or icon accompanies semantic color.

### Navigation

The tray uses a narrow icon rail with provider identity, current selection, incident indicators, and drag reorder. The settings window uses familiar tabs and two-column layouts only when width supports them.

### Metric Line

Progress, badge, and text rows share one component vocabulary. Values are tabular, reset information is secondary, and trend/history additions must preserve the compact scan path.

### Shared primitives

These components live in `src/components/ui`. Compose them before you write new markup.

| Component                                  | Purpose and contract                                                                                                                                                                                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `StatusIndicator`                          | Icon plus a visible label in one of five tones. The label is required.                                                                                                                                                                                             |
| `QuotaMeter`                               | Takes a `QuotaWindow` from `src/lib/domain.ts`. It draws a meter only for a known value with a valid limit. Pass `status` from a forecast or pace result. The meter does not define its own thresholds. Set `resetPassed` when the window ended after the reading. |
| `ConfidenceIndicator`                      | One, two, or three bars plus a label. It stays neutral, because confidence does not mean good or bad.                                                                                                                                                              |
| `ResetLabel`                               | Relative or absolute reset time. An unknown reset and a passed reset have their own text.                                                                                                                                                                          |
| `Sparkline`                                | Zero-based trend. Use `null` for a period without data, which leaves a gap. Show exact values next to it.                                                                                                                                                          |
| `ListRow`, `ProviderRow`, `AgentStatusRow` | Rows for a `ul` or `ol`. One button covers the row. Controls inside the row keep their own focus.                                                                                                                                                                  |
| `SectionHeader`                            | Title, optional description, and optional action. Set `level` to match the page outline.                                                                                                                                                                           |
| `InlineRecommendation`                     | One provider, one reason, and its evidence. The `insufficientData` reason is neutral and gives no advice.                                                                                                                                                          |
| `EmptyState`, `ErrorState`, `LoadingState` | Nothing to show, a failure, and a first load. Keep these states separate. During a refresh, keep the last values and use `refreshing`.                                                                                                                             |
| `SegmentedControl`                         | One required choice from two to five short options. In the tray, use at most four.                                                                                                                                                                                 |
| `FilterSelect`, `FilterToggle`             | A choice from a list, optional when `allLabel` is set, and an independent on/off filter.                                                                                                                                                                           |
| `DataTable`                                | Exact values. A `null` cell shows "No data". Mark secondary columns `wideOnly`, so the tray does not scroll sideways.                                                                                                                                              |
| `SettingsRow`                              | Connects a label, help text, and an error to one control.                                                                                                                                                                                                          |
| `Tooltip`                                  | Extra detail only. Do not put the only copy of important information in a tooltip.                                                                                                                                                                                 |

### Spacing and targets

Use the 4px scale: 4px inside a label group, 8px between related items, 12px for row and container padding, 16px between sections, and 24px between page regions. A pointer target is at least 24px high.

### Windows behavior

- **Display scaling:** size text and controls in `rem`, use minimum heights, and let rows wrap. Check 100%, 125%, and 150%.
- **Narrow layouts:** the tray window is 400px wide. Components must fit a 240px column without horizontal scrolling. Long names truncate and keep the full text in `title`.
- **Contrast themes:** Windows replaces background colors. Meters, selected segments, and highlighted options set system colors. Selected rows and toggles also have an outline or an icon.
- **Reduced motion:** a global rule stops animations and transitions. A spinner or skeleton must have a text label.

## 6. Do's and Don'ts

### Do:

- **Do** keep current usage and incident state visible before setup detail.
- **Do** use the existing 6px to 10px component radius and 12px to 16px content spacing.
- **Do** respect reduced motion and keep state transitions between 150ms and 250ms.
- **Do** use semantic labels, icons, or text in addition to color.
- **Do** keep browser import explicit, provider-scoped, and reversible.

### Don't:

- **Don't** use decorative SaaS dashboard treatments, oversized marketing metrics, glassmorphism, or gratuitous animation.
- **Don't** use provider-specific interface forks when the shared metric, account, or history vocabulary works.
- **Don't** combine a border with a wide decorative shadow on the same card or button.
- **Don't** use colored side-stripe borders, gradient text, or radii above 16px on cards and sections.
- **Don't** hide credentials, imports, errors, or data provenance behind ambiguous labels.
