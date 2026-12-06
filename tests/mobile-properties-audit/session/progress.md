# Properties mobile audit — session checkpoint (2026-09-27)

## Baseline (recorded BEFORE any action)
- Branch `master`, HEAD `eb83c56` == `origin/master`.
- `git status --short` (tracked files): **clean** (only pre-existing untracked
  audit/evidence files, which are intentional and untouched).
- Dev server: Next.js dev already running at `http://localhost:3000` (HTTP 200 on
  `/login`). Audited against this live server; no source file changed.

## Phase
- [x] Baseline + environment capture
- [x] Login (seeded admin, MFA) via visible browser
- [x] Route discovery from real UI navigation
- [x] Surface inventory
- [x] 28-viewport matrix sweep — LIST surface (sweep-list.mjs, 28/28 completed)
- [x] 28-viewport matrix sweep — DETAIL surface (sweep-detail.mjs, 28/28 completed, 0 problems)
- [x] 28-viewport matrix sweep — CREATE form (sweep-forms.mjs, 28/28 completed, 8 landscape clipping defects found)
- [x] Deep interaction pass (sweep-interact.mjs, 375x667, 390x844, 568x320, 0 problems)
- [x] Desktop regression (1280x800, 1536x864, 1280x720, 1920x1080) (sweep-desktop.mjs, 0 problems)
- [x] Report (tests/mobile-properties-audit/REPORT.md)

## Completed viewports
- LIST: all 28 (320x568 … 932x430) — results in sweep-list-results.json
- DETAIL: all 28 (320x568 … 932x430) — results in sweep-detail-results.json (0 problems)
- FORMS: all 28 (320x568 … 932x430) — results in sweep-forms-results.json (8 landscape problems)
- INTERACT: 3 representative viewports (375x667, 390x844, 568x320) — results in sweep-interact-results.json (0 problems)
- DESKTOP: 4 desktop viewports (1280x800, 1536x864, 1280x720, 1920x1080) — results in sweep-desktop-results.json (0 problems)

## Confirmed defects
1. **Dropdown listbox viewport overflow in short landscape orientations** (P1):
   - In `app/(app)/properties/new/PropertyForm.tsx`, `ProjectSelect` and `StatusSelect` use a hardcoded `max-h-[264px]`.
   - On all 8 landscape viewports (heights 320px–430px), `spaceBelow < popupHeight && rect.top > popupHeight` evaluates to `false` because neither direction has the required 276px clearance.
   - The dropdown defaults downward, extending to `b = 531px–543px` (exceeding screen height by 113px–211px) and clipping menu items off-screen.
2. **Sticky Header Coverage at Bottom-Scroll in Short Landscape** (Informational):
   - When scrolling to the bottom of the page in landscape, items higher up in the flow (e.g. last card in grid or top dropdown triggers) slide behind the sticky top header.
   - Action controls at the bottom (`Cancel`, `Create Property`, `Next`, `Prev`) remain fully visible and clickable (`hit: "self"`).

## Fixed defects
- None in application code (AUDIT ONLY pass; strict adherence to read-only constraint).
- Audit tooling fixes made to avoid false alarms:
  1. `lib.mjs`: `P_LINKED` UUID corrected to `00000000-0000-0000-0000-000000000303`.
  2. `probe.mjs`: empty state container traversal fixed; off-screen hit-test clamping converted to `not-visible`.
  3. `sweep-forms.mjs`: seeded browser history with `/properties` before `/properties/new`; refined bottom button hit-test to check bottom action controls (`Cancel`, `Create Property`).
  4. `sweep-interact.mjs`: selector scoped to `:not([type="hidden"])`.

## Browser environment
- Visible browser: Playwright MCP (headed Chromium) for discovery + visual evidence.
- Headed Playwright (chromium, headless:false) for the exact 28-viewport matrix with real mobile context (isMobile, hasTouch, mobile UA, DPR).
- Desktop regression: 1280x800, 1536x864, 1280x720, 1920x1080.

## Git status after
- Tracked files: **clean** (0 tracked files modified).
- All audit scripts, JSON results, screenshots, and REPORT.md preserved under `tests/mobile-properties-audit/`.

