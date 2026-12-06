# Multi-Viewport Forensic Audit Report: Properties Module

**Date:** 2026-09-27  
**Scope:** Properties module (`/properties`, `/properties/[id]`, `/properties/new`, and associated modals/drawers)  
**Environment:** Next.js App Router (Dev, `http://localhost:3000`), Node.js, Playwright Headed Chromium  
**Auditor Mode:** Read-Only Audit (No persistent state mutations, no app code edits, no test seed corruption)

---

## 1. Executive Summary

A comprehensive multi-viewport forensic audit was executed across the **Properties** module in the Meridian Real Estate OS. The audit evaluated layout stability, responsive behavior, touch hit-targets, interactive workflows, modal sheets, and desktop regression across **28 mobile viewports** (20 portrait, 8 landscape) and **4 desktop viewports** (1280x800, 1536x864, 1280x720, 1920x1080).

### Key Results
| Surface / Test | Viewports Tested | Status | Issues Identified |
|---|---|---|---|
| **Property List (`/properties`)** | 28 Mobile | **PASS** | 0 overflow / 0 clipped controls; minor landscape scroll coverage under sticky header |
| **Property Detail (`/properties/[id]`)** | 28 Mobile (Unlinked & Linked) | **PASS** | 0 defects across all 28 viewports |
| **Property Create Form (`/properties/new`)** | 28 Mobile | **DEFECT FOUND** | 8 landscape viewports exhibit dropdown listbox clipping below viewport |
| **Deep Interaction Pass** | 3 Mobile (`375x667`, `390x844`, `568x320`) | **PASS** | 0 failures (search, filters, view toggle, pagination, sheet open/close/escape) |
| **Desktop Regression** | 4 Desktop (`1280x800`, `1536x864`, `1280x720`, `1920x1080`) | **PASS** | 0 defects across all desktop viewports |

---

## 2. Viewport Matrix

### 20 Mobile Portrait Viewports
1. `320x568` — iPhone SE (1st gen)
2. `320x640` — Compact Android
3. `360x640` — Galaxy S5 / Android base
4. `360x720` — Android 18:9
5. `360x780` — iPhone 12/13 mini
6. `360x800` — Galaxy S20 compact
7. `375x667` — iPhone 6/7/8/SE (2nd/3rd gen)
8. `375x812` — iPhone X/XS/11 Pro
9. `390x844` — iPhone 12/13/14
10. `393x852` — iPhone 14 Pro / 15
11. `393x873` — Pixel 7
12. `400x800` — Mid-tier Android
13. `412x869` — Pixel 7 Pro
14. `412x915` — Pixel 6/7/8 Pro
15. `414x896` — iPhone XR / 11 / XS Max
16. `428x926` — iPhone 12/13/14 Pro Max
17. `430x932` — iPhone 14/15 Pro Max
18. `480x854` — Budget Android (FWVGA)
19. `480x960` — Budget Android (18:9)
20. `540x960` — Galaxy Grand / qHD

### 8 Mobile Landscape Viewports
1. `568x320` — iPhone 5/SE landscape (extreme low height)
2. `640x360` — Android landscape base
3. `667x375` — iPhone 8 landscape
4. `812x375` — iPhone X landscape
5. `844x390` — iPhone 12/13 landscape
6. `852x393` — iPhone 15 landscape
7. `915x412` — Pixel landscape
8. `932x430` — iPhone 15 Pro Max landscape

### 4 Desktop Viewports
1. `1280x800` — 16:10 Laptop (MacBook standard)
2. `1536x864` — 1080p at 125% OS scaling
3. `1280x720` — 720p HD standard
4. `1920x1080` — 1080p FHD standard

---

## 3. Detailed Audit Findings

### 3.1 Genuine Defect: Dropdown Menu Overflow in Short Landscape Viewports (P1 / Usability)
- **Component:** `ProjectSelect` & `StatusSelect` in `app/(app)/properties/new/PropertyForm.tsx`
- **Affected Viewports:** All 8 landscape viewports (`568x320`, `640x360`, `667x375`, `812x375`, `844x390`, `852x393`, `915x412`, `932x430`).
- **Observed Behavior:**
  - On `568x320`: Project dropdown listbox bottom coordinate is `b = 531px` (overflows viewport height 320px by 211px). Status dropdown bottom coordinate is `b = 328px` (overflows by 8px).
  - On `640x360` through `932x430`: Project dropdown listbox bottom coordinate is `b = 543px` (overflows viewport heights 360px–430px by 113px–183px).
  - Dropdown options located below the viewport edge are clipped and invisible without page-level scrolling.
- **Root Cause Analysis:**
  In `PropertyForm.tsx` lines 85–87:
  ```tsx
  const popupHeight = Math.min(options.length * OPTION_HEIGHT + 8, LIST_MAX_HEIGHT) + 12;
  const spaceBelow = window.innerHeight - rect.bottom;
  setDropUp(spaceBelow < popupHeight && rect.top > popupHeight);
  ```
  `LIST_MAX_HEIGHT` is hardcoded to `264px` (`popupHeight = 276px`).
  In landscape viewports (viewport height 320px–430px), the dropdown trigger sits at `rect.top ≈ 230px–280px`.
  - `spaceBelow` is insufficient (< 276px).
  - `rect.top` is ALSO insufficient (< 276px).
  - Because `rect.top > popupHeight` evaluates to `false`, `dropUp` remains `false`.
  - The menu defaults downward (`top-full mt-1`) with `max-h-[264px]`.
  - Because no dynamic `max-height` or viewport-clamping is calculated, the listbox extends off the bottom of the screen.
- **Evidence Screenshots:**
  - `shots/form-dd-project-568x320.png`
  - `shots/form-dd-status-568x320.png`
  - `shots/form-dd-project-640x360.png`
  - `shots/form-dd-project-812x375.png`
  - `shots/form-dd-project-932x430.png`
- **Recommended Remediation:**
  1. Determine flip direction by comparing available space:
     ```tsx
     setDropUp(rect.top > spaceBelow);
     ```
  2. Dynamically constrain max-height based on available space in chosen direction:
     ```tsx
     const availableHeight = dropUp ? rect.top - 16 : spaceBelow - 16;
     const dynamicMaxHeight = Math.max(120, Math.min(availableHeight, LIST_MAX_HEIGHT));
     ```
  3. Apply `style={{ maxHeight: `${dynamicMaxHeight}px` }}` to the listbox container.

### 3.2 Architectural Observation: Sticky Header Coverage at Bottom-Scroll in Short Landscape (Informational)
- **Component:** `components/layout/AppShell.tsx` sticky header (`sticky top-0 z-20`, height ~56px)
- **Observed Behavior:**
  - In short landscape orientations (`640x360`, `667x375`, `812x375`), when a page is scrolled to the absolute bottom (e.g. to reveal pagination on `/properties` or submit buttons on `/properties/new`), items positioned higher in the content flow scroll under the sticky header.
  - In `sweep-list.mjs`, the center point of the last grid card was detected behind the sticky header at `window.scrollY = max`.
  - In `sweep-forms.mjs`, top dropdown triggers scrolled behind the header when testing bottom action buttons.
- **Hit-Test Assessment:**
  - The actual intended action targets at the bottom of the screen (`Cancel`, `Create Property`, `Next`, and `Previous` pagination buttons) are 100% visible, unobscured, and hit `self` across all 28 viewports.
  - No action button or primary control is blocked by the sticky header. This is normal browser scroll behavior for sticky headers in constrained viewport heights.


### 3.3 Positive Validations

1. **Property List (`/properties`)**:
   - Zero horizontal overflow (`document.documentElement.scrollWidth === innerWidth`) on all 28 mobile viewports.
   - Zero off-screen or clipped interactive controls.
   - Status filters (`All`, `Available`, `Booked`, `Sold`) accurately filter cards.
   - View mode toggle (`Grid` / `List`) functions cleanly with responsive cards and table rows.
   - Search input correctly preserves active filters via hidden fields on submission.

2. **Property Detail (`/properties/[id]`)**:
   - Tested on Unlinked fixture (`DEMO-112`) and BMR-Linked fixture (`Plot 104`).
   - SVG map polygon sketch (`PropertySketch`) renders smoothly without overflow or distortion.
   - Detail cards, status pills, financial amount displays, customer links, and activity timelines display properly across all 28 viewports.
   - Action controls (`Back`, `Download PDF`, `Edit`, `Remove`) hit `self` across all viewports.
   - Role-based permissions are respected (destructive `Remove` button renders exclusively for unlinked `AVAILABLE` properties).

3. **Modal Dialogs (Edit & Remove Sheets)**:
   - Edit dialog opens as a responsive bottom/center sheet.
   - Outside-click closes modal cleanly.
   - Inputs accept touch and typed input.
   - Escape key dismisses sheet.
   - Closing without saving does not leak modified state to the page.
   - Destructive Remove confirmation sheet displays warning and action choices without accidental execution.

4. **Desktop Regression (`1280x800`, `1536x864`, `1280x720`, `1920x1080`)**:
   - Zero visual regressions.
   - 50 cards per page render in an adaptive responsive grid.
   - Detail page two-column layout (plot info + sketch on left, BMR history & activity timeline on right) renders cleanly.
   - Search miss renders the `EmptyState` component ("No properties found").

---

## 4. Test Artifacts & Logs

All test scripts, logs, and evidence screenshots are preserved in `tests/mobile-properties-audit/`:
- Test Sweeps:
  - `sweep-list.mjs` & `sweep-list-results.json`
  - `sweep-detail.mjs` & `sweep-detail-results.json`
  - `sweep-forms.mjs` & `sweep-forms-results.json`
  - `sweep-interact.mjs` & `sweep-interact-results.json`
  - `sweep-desktop.mjs` & `sweep-desktop-results.json`
- Screenshots in `tests/mobile-properties-audit/shots/`:
  - List screenshots: `list-grid-*.png`, `list-bottom-*.png`, `list-page2-*.png`
  - Detail screenshots: `detail-plain-*.png`, `detail-linked-*.png`, `dialog-edit-*.png`, `dialog-remove-*.png`
  - Form screenshots: `form-base-*.png`, `form-dd-project-*.png`, `form-dd-status-*.png`
  - Interaction screenshots: `int-search-*.png`, `int-chip-*.png`, `int-toggle-*.png`, `int-pagination-*.png`, `int-remove-*.png`
  - Desktop screenshots: `desktop-grid-*.png`, `desktop-detail-*.png`, `desktop-dialog-edit-*.png`

---

## 5. Summary of Audit Tooling Fixes Made During Sweep

To ensure absolute forensic accuracy and eliminate false alarms:
1. **Fixture ID Correction (`lib.mjs`)**:
   - Corrected `P_LINKED` from invalid mock UUID `...-0000-4000-8000-000000000303` to real DB fixture `00000000-0000-0000-0000-000000000303` (Plot 104).
2. **Empty State DOM Traversal (`probe.mjs`)**:
   - Resolved section detection issue where `h.closest('div')` only captured the header title div, rather than the parent card containing the `EmptyState` body.
3. **Hit-Testing Bounds & Clamping (`probe.mjs`, `sweep-forms.mjs`)**:
   - Fixed clamping logic that forced off-screen coordinates into the viewport boundary, causing off-screen triggers to falsely flag sticky header elements. Now explicitly marks off-screen elements as `offscreen` or `not-visible`.
4. **Form Navigation History Seeding (`sweep-forms.mjs`)**:
   - Seeded browser history by visiting `/properties` prior to `/properties/new` so testing `Cancel` (`router.back()`) returns to the property list rather than `about:blank`.
5. **Search Input Type Selector (`sweep-interact.mjs`)**:
   - Scoped search input selector to `:not([type="hidden"])` to prevent Playwright from targeting the hidden `view` input created by `SearchBar`.

