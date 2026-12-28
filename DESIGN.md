---
name: max_with_a_camera
description: "The Quiet Darkroom & Print Table — achromatic warm-paper light mode and darkroom-black dark mode where photographs carry all the color."
colors:
  charcoal-ink: "#181715"
  charcoal-hover: "#312E2A"
  warm-alabaster: "#FAF8F5"
  raw-linen: "#F3EFE9"
  archival-stone: "#EFEAE2"
  hairline-sand: "#E6E0D6"
  input-taupe: "#DCD5CA"
  graphite-muted: "#6E685F"
  darkroom-obsidian: "#0B0B0C"
  darkroom-panel: "#111113"
  darkroom-recessed: "#141416"
  darkroom-hover: "#1E1E22"
  darkroom-border: "#26262A"
  studio-chalk: "#F5F3EE"
  studio-chalk-hover: "#E2DFD7"
  darkroom-ash: "#9A958C"
  status-success: "#15803D"
  status-success-dark: "#34D399"
  status-error: "#9F4A54"
  status-error-dark: "#E18993"
  status-warn: "#B45309"
  status-warn-dark: "#E6B450"
typography:
  display:
    fontFamily: "\"Cormorant Garamond\", Georgia, Cambria, serif"
    fontSize: "3rem"
    fontWeight: 400
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "\"Cormorant Garamond\", Georgia, Cambria, serif"
    fontSize: "1.875rem"
    fontWeight: 400
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  wordmark:
    fontFamily: "\"Cormorant Garamond\", Georgia, Cambria, serif"
    fontSize: "1.25rem"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "0.02em"
  body:
    fontFamily: "\"Manrope\", -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.625
  label:
    fontFamily: "\"Manrope\", -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.4
  mono-meta:
    fontFamily: "\"JetBrains Mono\", ui-monospace, SFMono-Regular, monospace"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "0.02em"
    fontFeature: "\"tnum\""
rounded:
  sharp: "0px"
  sm: "6px"
  md: "8px"
  lg: "14px"
  pill: "9999px"
spacing:
  gallery-gap: "6px"
  xs: "8px"
  sm: "12px"
  md: "16px"
  lg: "24px"
  xl: "32px"
  2xl: "48px"
components:
  button-primary:
    backgroundColor: "{colors.charcoal-ink}"
    textColor: "{colors.warm-alabaster}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: "40px"
    padding: "0 20px"
  button-primary-hover:
    backgroundColor: "{colors.charcoal-hover}"
  button-secondary:
    backgroundColor: "{colors.warm-alabaster}"
    textColor: "{colors.charcoal-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: "40px"
    padding: "0 16px"
  button-secondary-hover:
    backgroundColor: "{colors.archival-stone}"
  theme-pill:
    backgroundColor: "{colors.raw-linen}"
    textColor: "{colors.charcoal-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    height: "40px"
    padding: "0 16px"
  input-text:
    backgroundColor: "{colors.warm-alabaster}"
    textColor: "{colors.charcoal-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: "44px"
    padding: "0 14px"
  gallery-card:
    backgroundColor: "{colors.warm-alabaster}"
    textColor: "{colors.charcoal-ink}"
    rounded: "{rounded.sharp}"
    padding: "20px"
---

# Design System: max_with_a_camera

## Overview

**Creative North Star: "The Quiet Darkroom & Print Table"**

The `max_with_a_camera` interface behaves like a sunlit fine-art print table by day and an obsidian darkroom viewing table by night. Every architectural surface—navigation, borders, typography, and controls—is intentionally achromatic so the photographs themselves remain the sole source of chromatic energy on the page.

Restraint is the craft. Photographs, gallery cards, forms, and status banners keep sharp `0px` corners and flat `1px` hairlines instead of rounded cards or heavy drop shadows, letting the work read like archival prints rather than SaaS widgets. No decorative accent colors, neon gradients, fake social-proof badges, or loud animations appear on the main photography site.

Slide Studio (`/studio`, planned to move to a separate personal subdomain for friends) inherits the exact Warm Alabaster and Darkroom Obsidian studio shell so switching routes feels cohesive, while granting its canvas explicit creative freedom for playful personal frames (SCRL cards, Polaroids, and Minecraft HUD overlays) without leaking that playfulness back onto the client-facing portfolio.

**Key Characteristics:**
- Achromatic dual-theme architecture: Warm Alabaster (`#FAF8F5`) light mode and Darkroom Obsidian (`#0B0B0C`) dark mode, persisted via `mwac_theme`.
- High-contrast editorial serif headings (`Cormorant Garamond`) paired with crisp humanist UI sans (`Manrope`) and tabular monospace metadata (`JetBrains Mono`).
- Sharp `0px` print edges on all imagery and editorial containers, paired with softly rounded (`8px`) interactive controls and a full-pill (`9999px`) theme toggle.
- Flat tonal layering separated by `1px` structural hairlines; drop shadows appear strictly on floating overlays and editor popovers.

## Colors

An intentionally achromatic warm-neutral light palette and cool-neutral darkroom palette where color enters only through photographs and restrained semantic states.

### Primary
- **Charcoal Ink** (`#181715`): Primary light-mode ink, primary CTA background, active link underline, and focus outline.
- **Charcoal Hover** (`#312E2A`): Light-mode hover fill for primary buttons.
- **Studio Chalk** (`#F5F3EE`): Primary dark-mode ink, dark-mode primary CTA fill, and dark focus outline.
- **Studio Chalk Hover** (`#E2DFD7`): Dark-mode hover fill for primary buttons.

### Neutral
- **Warm Alabaster** (`#FAF8F5`): Default light-mode page canvas, card background, and input field surface.
- **Raw Linen** (`#F3EFE9`): Recessed light-mode containers, category tab bar track, theme toggle pill fill, and offline banner tint.
- **Archival Stone** (`#EFEAE2`): Light-mode hover fills, loading skeletons, and the Slide Studio stage backdrop.
- **Hairline Sand** (`#E6E0D6`): Primary `1px` light-mode borders, header/footer dividers, and card frames.
- **Input Taupe** (`#DCD5CA`): Higher-contrast `1px` light-mode borders for form inputs, secondary buttons, and offline archive frames.
- **Graphite Muted** (`#6E685F`): Secondary light-mode copy, metadata labels, eyebrows, and inactive navigation links.
- **Darkroom Obsidian** (`#0B0B0C`): Primary dark-mode page canvas, dark input background, and Slide Studio dark stage.
- **Darkroom Panel** (`#111113`): Dark-mode editorial cards, forms, and Slide Studio side panels.
- **Darkroom Recessed** (`#141416`): Dark-mode tab tracks, theme pill fill, offline banner fill, and loading skeletons.
- **Darkroom Hover** (`#1E1E22`): Dark-mode interactive hover fill for secondary buttons and pills.
- **Darkroom Border** (`#26262A`): Primary `1px` dark-mode structural hairline.
- **Darkroom Ash** (`#9A958C`): Secondary dark-mode copy, metadata, and inactive navigation links.

### Semantic (Feedback Only)
- **Status Success** (`#15803D` light / `#34D399` dark): Confirmed booking submissions, saved indicators, and success toast icons.
- **Status Error** (`#9F4A54` light border & required asterisks, `#8A2F3A` light text / `#E18993` dark): Validation errors, error banners, and destructive hover states.
- **Status Warn** (`#B45309` light / `#E6B450` dark): Active crop highlights and non-fatal warnings in Slide Studio.

### Named Rules
**The Achromatic Chrome Rule.** Never introduce decorative brand hues, colored hero backdrops, or saturated gradients onto the main site chrome. If a non-neutral color appears outside a photograph, it must communicate success, warning, or error.

**The Dual-Table Parity Rule.** Every surface, border, and ink role must map cleanly between Warm Alabaster light mode and Darkroom Obsidian dark mode using the established neutral pairs—never raw `#FFFFFF` or `#000000` on main editorial surfaces.

## Typography

**Display Font:** `"Cormorant Garamond", Georgia, Cambria, serif` — graceful editorial serif used almost exclusively at regular weight (`400`) for display titles and `500` for the brand wordmark, giving the site monograph poise without heavy display strokes.

**Body & UI Font:** `"Manrope", -apple-system, BlinkMacSystemFont, sans-serif` — clean geometric-humanist sans for readable paragraphs, navigation, form controls, and dense studio labels.

**Technical Mono Font:** `"JetBrains Mono", ui-monospace, SFMono-Regular, monospace` — paired with `tabular-nums` (`font-variant-numeric: tabular-nums`) for photo counts, dates, canvas dimensions, and uppercase studio eyebrows.

### Hierarchy
- **Display** (`400`, `2.25rem`–`3rem` / `36px`–`48px`, `1.1` line-height, `-0.02em` tracking, `text-wrap: balance`): Page-level editorial headlines (`Book a Shoot`, `Active Client Galleries`).
- **Headline** (`400`, `1.5rem`–`1.875rem` / `24px`–`30px`, `1.2` line-height, `-0.01em` tracking, `text-wrap: balance`): Gallery card titles, confirmation headings, empty states, and offline archive titles.
- **Wordmark** (`500`, `1.125rem`–`1.25rem` / `18px`–`20px`, `1.2` line-height, `0.02em` tracking): Single-line `max_with_a_camera` header and footer brand mark.
- **Body** (`400`, `0.875rem` / `14px`, `1.625` line-height; `+0.008em` tracking in `.dark` for optical light-on-dark clarity): Introductory copy, form inputs, and helper descriptions.
- **Label** (`500`–`600`, `0.75rem` / `12px`, `1.4` line-height): Navigation links (`14px` in top bar), buttons, filter tabs, form labels, and captions.
- **Mono Meta** (`400`, `0.6875rem`–`0.75rem` / `11px`–`12px`, `1.4` line-height, `tabular-nums`, optional `0.14em` uppercase tracking): Photo counts, shoot dates, dimensions, and archival eyebrows.

### Named Rules
**The Regular-Weight Serif Rule.** Set `Cormorant Garamond` headlines at weight `400` (`500` only on the wordmark). Never bold display serifs (`700`) on the main site—scale and whitespace create hierarchy, not weight.

**The Optical Darkroom Tracking Rule.** Preserve the subtle `0.008em` body letter-spacing in `.dark` mode (`src/index.css`) and `tabular-nums` on every numeric count or date so numbers never jitter when filters or counts update.

## Layout

- **Portfolio Justified Grid (`/`):** Contained to `1440px` max width (`16px`–`24px` horizontal padding) with a tight `6px` photographic gutter (`GALLERY_GAP = 6`). Rows dynamically justify to target row heights of `195px` (`<480px`), `240px` (`<768px`), `285px` (`<1080px`), `320px` (`<1360px`), and `345px` (`1360px+`), expanding vertical margin to `16px` only under rows with captions.
- **Navigation & Footer Chrome:** Full-bleed sticky `64px` header (`z-40`) and footer with inner `1280px` (`max-w-7xl`) container and `20px`–`32px` horizontal padding.
- **Editorial Content Pages:** `1280px` container for Galleries Directory (1 / 2 / 3-column grid with `32px` gap); `1152px` (`max-w-6xl`) 12-column asymmetric split (`5` editorial context / `7` form columns with `48px`–`64px` gap) for Bookings.
- **Responsive Breakpoints:** Standard web breakpoints (`640px`, `768px`, `1024px`) plus Slide Studio viewport adaptations (`1100px`, `820px` bottom-sheet dock, `560px` compact mobile controls).

## Elevation & Depth

Main editorial pages are flat and architectural: surfaces separate through subtle tonal shifts (`Warm Alabaster` → `Raw Linen` → `Archival Stone`, or `Darkroom Obsidian` → `Darkroom Panel` → `Darkroom Recessed`) and crisp `1px` hairlines rather than drop shadows.

### Shadow Vocabulary
- **Editorial Cards, Forms & Prints:** `none` — strictly flat with `1px` hairline border.
- **Sticky Navigation Backdrop:** Frosted translucency (`92%` surface opacity + `backdrop-filter: blur(12px)`), zero drop shadow.
- **Active Segmented Tab:** `0 1px 2px rgba(0, 0, 0, 0.05)` (`shadow-xs`) — minimal tactile lift inside recessed tab tracks.
- **Floating Toast Notification:** `0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -4px rgba(0, 0, 0, 0.1)` (`shadow-lg`) with frosted `95%` surface and `backdrop-filter: blur(12px)`.
- **Slide Studio Floating Toolbar:** `0 10px 28px rgba(24, 23, 21, 0.08), 0 0 0 1px rgba(24, 23, 21, 0.04)` (light) / `0 10px 30px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.04)` (dark).
- **Slide Studio Popovers & Sheets:** `0 18px 46px rgba(24, 23, 21, 0.14), 0 0 0 1px rgba(24, 23, 21, 0.05)` (light) / `0 18px 50px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.05)` (dark).

### Named Rules
**The Flat Print-Table Rule.** Never add drop shadows to photographs, gallery cards, booking forms, or inline status banners. Reserve elevation exclusively for transient floating layers (toasts, lightboxes, and Slide Studio toolbars/popovers).

## Shapes

Form language distinguishes **archival media** from **interactive controls**:
- **Sharp (`0px`):** All photographs, editorial gallery cards, booking form panels, empty-state frames, and the NAS offline banner.
- **Softly Rounded (`6px`–`8px`):** Primary/secondary buttons, form inputs, segmented tab containers (`8px` track, `6px` active tab), and toast notifications.
- **Full Pill (`9999px`):** Theme toggle pill, circular mobile icon buttons, and Slide Studio mobile floating toolbar.
- **Borders:** Universal `1px solid` hairlines (`#E6E0D6` / `#DCD5CA` light, `#26262A` dark) that tighten contrast on hover (`border-[#181715]/40` light, `border-[#F5F3EE]/35` dark) without changing border thickness.

### Named Rules
**The Sharp Print, Soft Control Rule.** Photographs and editorial containers always stay `0px` sharp like mounted prints; only actionable UI controls (buttons, inputs, tabs, pills) receive corner radius (`6px`, `8px`, or `9999px`).

## Components

### Primary Button
Authoritative high-contrast ink block for core actions (`Open`, `Send Inquiry`, `Back to Portfolio`, `Retry Connection`).
- **Anatomy:** `40px`–`44px` height, `0 20px` horizontal padding, `8px` radius (`0px` inside the sharp NAS offline banner), `12px` semi-bold `Manrope`.
- **Light / Dark:** `#181715` fill with `#FAF8F5` text (`#312E2A` hover) in light mode; `#F5F3EE` fill with `#0B0B0C` text (`#E2DFD7` hover) in dark mode.
- **States:** `2px` focus outline (`#181715` / `#F5F3EE`), `50%` opacity when disabled, `150ms` color transition.

### Secondary Outline Button
Quiet architectural alternative for secondary actions (`Send Another Inquiry`, modal cancel).
- **Anatomy:** `40px` height, `0 16px` padding, `8px` radius, `1px solid` border (`#DCD5CA` light / `#2C2C32` dark), transparent surface, `12px` medium ink.
- **States:** Hover fills with `#EFEAE2` (light) or `#1E1E22` (dark); crisp focus ring on keyboard navigation.

### Theme Toggle Pill
Single primary header control switching between Warm Alabaster (`Light Editorial`) and Darkroom Obsidian (`Dark Studio`).
- **Anatomy:** `40px` height, `0 16px` padding, `9999px` pill radius, `1px solid` hairline (`#E6E0D6` / `#26262A`), `Raw Linen` (`#F3EFE9` at `70%`) or `Darkroom Recessed` (`#141416`) surface, `14px` Sun/Moon icon + `12px` medium label (label collapses below `640px`).

### Category Filter Tabs
Recessed segmented bar for filtering portfolio photography without visual noise.
- **Anatomy:** `Raw Linen` (`#F3EFE9`) / `Darkroom Recessed` (`#141416`) container with `4px` padding and `8px` radius; individual tab buttons at `6px` radius, `6px 12px` padding, `12px` medium text.
- **States:** Active tab lifts cleanly to `#FAF8F5` (`#242429` dark) with `shadow-xs` and full primary ink; inactive tabs sit in muted ink and shift to primary ink on hover.

### Text Input
Quiet, generous form control used in gallery lookup and booking inquiries.
- **Anatomy:** `44px` height, `0 14px` padding (`40px` left padding when prefixed with an icon), `8px` radius, `1px solid` border (`#DCD5CA` light / `#26262A` dark), `Warm Alabaster` (`#FAF8F5`) / `Darkroom Obsidian` (`#0B0B0C`) fill, `14px` `Manrope`.
- **States:** Border strengthens to `#181715` (`#F5F3EE` dark) on focus without heavy colored glow rings; placeholders sit at `60%–65%` muted ink.

### Sticky Editorial Navbar
Three-zone calm header (`64px` height) keeping navigation single-line and receding behind imagery.
- **Anatomy:** Frosted translucent background (`92%` opacity + `12px` blur), `1px` bottom hairline, left `Cormorant Garamond` wordmark, centered single-line links (`28px` gap, active link underlined with `8px` offset at `50%` ink opacity), right theme pill + circular mobile menu toggle below `768px`.

### Client Gallery Card
Sharp archival frame presenting active proofing shoots in the directory.
- **Anatomy:** `0px` corners, `1px solid` hairline (`#E6E0D6` / `#26262A`), `4:3` edge-to-edge cover photograph with subtle `scale(1.025)` `500ms ease-out` hover zoom, `20px` body padding, muted client/date metadata + optional `PIN` lock indicator, `24px` `Cormorant Garamond` title, and hairline-separated footer with `JetBrains Mono` photo count and `Open Proofing →` link.

### Signature Component: NAS Offline Archive Banner
Branded fallback ensuring home-hosted NAS hiccups feel intentional and calm rather than broken.
- **Anatomy:** Sharp `0px` frame with `1px solid` `#DCD5CA` (`#26262A` dark) border over tinted `Raw Linen` (`#F3EFE9`/70%) or `Darkroom Recessed` (`#141416`), centered `48px` square icon box (`WifiOff`), uppercase `11px` `JetBrains Mono` eyebrow (`0.14em` tracking), `Cormorant Garamond` heading (`24px`–`30px`), calm reassurance copy, and a sharp `0px` primary `Retry Connection` button.

### Floating Toast Notification
Transient bottom-right confirmation/error pill (`3.4s` auto-dismiss, max 3 visible).
- **Anatomy:** `8px` radius, `10px 16px` padding, `95%` frosted surface + `shadow-lg`, semantic icon (`Check` in green or `Info` in muted ink), `14px` message, dismiss `X`, animated with `180ms cubic-bezier(0.16, 1, 0.3, 1)` slide/fade.

## Do's and Don'ts

### Do:
- **Do** keep all main-site surfaces and borders strictly within the Warm Alabaster (`#FAF8F5` / `#F3EFE9` / `#E6E0D6`) and Darkroom Obsidian (`#0B0B0C` / `#111113` / `#26262A`) neutral ladders so photographs own all visual color.
- **Do** frame photographs, gallery cards, forms, and inline banners with sharp `0px` corners and `1px` structural hairlines.
- **Do** pair `Cormorant Garamond` at weight `400` (`500` on wordmark) with `Manrope` for UI copy and `JetBrains Mono` with `tabular-nums` for counts, dates, and dimensions.
- **Do** honor `prefers-reduced-motion` and keep main-site motion restrained (`150ms–200ms` color shifts, `500ms ease-out` `1.02×` photo hover).
- **Do** confine playful creative frames (SCRL cards, Polaroids, Minecraft HUD overlays) strictly to Slide Studio's Personal mode canvas (`/studio`, planned personal subdomain).

### Don't:
- **Don't** add decorative accent hues, colored badges, or neon gradients to main-site navigation, buttons, or hero sections.
- **Don't** round photograph corners or apply drop shadows to gallery cards, booking forms, or portfolio prints.
- **Don't** add SaaS marketing clutter—no fake testimonial cards, pricing tables, inflated stat counters, or noisy entrance animations.
- **Don't** bold `Cormorant Garamond` display headlines above weight `500` or use raw `#FFFFFF` / `#000000` for main editorial backgrounds.
