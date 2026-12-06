# BATCH 4D — MOBILE HEADER SEARCH REPLACEMENT — REPORT

Date: 2026-09-17
Scope: Frontend-only. Mobile header account/avatar control → accessible Search button that opens the **existing** `GlobalSearch`. No new search system, no backend changes, no database mutations, no git mutations.

---

## 1. Existing mobile header implementation (inspected, not assumed)

`components/layout/AppShell.tsx` (before this batch):

- Header right cluster order: `ContextAction` → `ThemeSwitcher` (`hidden sm:block`) → `NotificationBell` → mobile avatar → `UserMenu` (`hidden lg:block`).
- The **mobile "account control"** was lines 450–454:

```tsx
<div className="lg:hidden">
  <div className="flex h-8 w-8 items-center justify-center rounded-[4px] border border-edge bg-surface font-serif text-[12px] text-foreground sm:h-9 sm:w-9 sm:text-[12.5px]">
    {initials}
  </div>
</div>
```

**Key confirmed finding:** this was a **non-interactive `<div>`** — no `onClick`, no menu, no focusability. It rendered the user's initials only. It was *not* an account entry point.

- Desktop GlobalSearch was `<div className="hidden max-w-[380px] flex-1 md:block"><GlobalSearch placeholder={meta.search} /></div>` — absent on mobile (Batch 4A P1 finding, confirmed accurate).
- `GlobalSearch` (`components/ui/page-header.tsx`) is an inline header combobox (`role="combobox"` input + `role="listbox"` dropdown `#global-search-listbox`) with debounced `universalSearchAction`, loading/empty/error states, keyboard navigation (arrows/Enter/Escape), outside-click close, and grouped `/search` page fallback on Enter. It is used **only** by `AppShell`.

## 2. Exact account-control location

Immediately to the right of the `NotificationBell`, inside the `ml-auto` right cluster of the sticky header, wrapped in `lg:hidden`. Confirmed by DOM inspection at 390px (bell at x=285, avatar div at x=327) before the change.

**Account access audit (STOP-condition check):**
- Confirmed: the replaced control was **not clickable and not focusable** — it provided zero account functionality. Replacing it removes nothing.
- Confirmed: mobile account access is preserved via the **mobile drawer footer** ("Signed in as Dev Staff" + working **Sign out** button) — verified openable at 390px after the change.
- Note (pre-existing, not a regression of this batch): the desktop-only **"Account settings" (`/account`) menu item was never reachable on mobile**, even before this change, because the avatar div was non-interactive and `/account` is not in the nav. No STOP condition applies; no new account UX was invented per scope.

## 3. Files changed

Production files (2):

1. `components/layout/AppShell.tsx` — mobile search state/effects + header JSX changes (mobile-scoped only).
2. `components/ui/page-header.tsx` — **additive only**: optional `autoFocus?: boolean` prop on `GlobalSearch` (default `false`), passed to the existing input. No logic, markup, styling, or behavior of the existing component changed for any existing caller.

Test artifacts: `tests/batch4d/` (this report, screenshots, tsc/eslint/git captures). Nothing else.

## 4. Exact implementation

**`components/ui/page-header.tsx`** (entire diff):

```tsx
 export function GlobalSearch({
   placeholder = "Search…",
   shortcut = true,
   className,
+  autoFocus = false,
 }: {
   placeholder?: string;
   shortcut?: boolean;
   className?: string;
+  /** Focus the input on mount. Only used by the mobile header search trigger; desktop usage is unchanged. */
+  autoFocus?: boolean;
 }) {
...
         <input
           ref={inputRef}
+          autoFocus={autoFocus}
```

**`components/layout/AppShell.tsx`:**

1. New state/refs: `mobileSearchOpen`, `searchTriggerRef`, `restoreSearchFocusRef`.
2. Pathname-change reset extended: `setMobileSearchOpen(false)` alongside the existing `setDrawerOpen(false)` (a result click navigates and the search closes, like the drawer).
3. Escape handler (document-level, active only while `mobileSearchOpen`): closes the search **only when `!e.defaultPrevented`** — the `GlobalSearch` input's own Escape handler calls `preventDefault()` when it closes the dropdown, so the first Escape dismisses the result list (existing behavior preserved) and a second Escape dismisses the mobile search surface.
4. Focus-restoration effect: when the search closes without navigation, focus returns to the Search trigger button (never stranded on a removed node).
5. Header JSX:
   - Title/eyebrow block: `cn("min-w-0 flex-1", mobileSearchOpen && "hidden lg:block")` — hidden on mobile only while search is open, always visible at ≥1024px.
   - GlobalSearch container: `cn("min-w-0 max-w-[380px] flex-1", mobileSearchOpen ? "block" : "hidden md:block")` with `<GlobalSearch key={mobileSearchOpen ? "mobile-open" : "closed"} placeholder={meta.search} autoFocus={mobileSearchOpen} />` — **one instance at all times** (no duplicate `#global-search-listbox` id, no second engine); the `key` remount makes `autoFocus` fire on open.
   - `ContextAction` wrapped in `cn(mobileSearchOpen && "hidden lg:block")` so admin quick-actions don't crowd the open search on phones; unchanged at desktop.
   - The avatar div was replaced by a real button in the same `lg:hidden` slot, right of `NotificationBell`:

```tsx
<button
  ref={searchTriggerRef}
  type="button"
  onClick={() => (mobileSearchOpen ? closeMobileSearch() : setMobileSearchOpen(true))}
  aria-label={mobileSearchOpen ? "Close search" : "Search"}
  aria-expanded={mobileSearchOpen}
  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-edge text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
>
  <Icon name={mobileSearchOpen ? "close" : "search"} className="h-4 w-4" />
</button>
```

6. Removed the now-unused AppShell-level `initials` computation (UserMenu computes its own; desktop untouched).

## 5. Mobile 390px result — CONFIRMED

- Header right side: **Notification (bell, 36×36 at x=285) → Search (36×36 at x=327)** — no overlap, no clipping.
- No account/avatar/name control in that position (`lg:hidden` slot now holds the Search button; verified 0 avatar divs in header).
- Search button: real `<button type="button">`, `aria-label="Search"`, visible, adequate 36×36px touch target (matches bell size), no horizontal overflow (`scrollWidth − clientWidth = 0`).
- Title/eyebrow, page content, and mobile drawer (menu button, "Open menu") all usable. Screenshot: `mobile-390-header-closed.png`.

## 6. Mobile 320px result — CONFIRMED

- Bell (x=215–251) → Search (x=257–293): no overlap, fully visible, 36×36px.
- Open state: combobox input at x=48 w=161, dropdown (161×101) fully within viewport, `overflow = 0` both closed and open.
- Close button works; layout intact. Screenshots: `mobile-320-header-closed.png`, `mobile-320-search-open.png`.

## 7. Desktop 1280px result — CONFIRMED UNCHANGED

- Inline GlobalSearch visible and functional (existing combobox; typed "a" → existing empty-state dropdown rendered as before).
- Mobile Search/Close trigger: `display:none` (inside `lg:hidden`) — not rendered visually, no extra desktop search button.
- `UserMenu` intact: "DS" avatar + "Dev Staff / STAFF", opens menu with **Account settings** + **Sign out**.
- `ContextAction` wrapper div renders identically (flex item wraps the same Link/Button; no visual change).
- No horizontal overflow. Screenshots: `desktop-1280-dashboard.png`, `desktop-1280-search-open.png`, `desktop-1280-usermenu-open.png`.

## 8. Desktop 1024px result — CONFIRMED UNCHANGED

- Inline GlobalSearch visible; mobile trigger hidden; UserMenu present; no overflow.
- Constrained: 1280×430 and 1024×500 — inline search visible, no mobile trigger, no overflow, header usable. Screenshots: `desktop-1024-dashboard.png`, `desktop-1280x430-dashboard.png`, `desktop-1024x500-dashboard.png`.

## 9. Search open/close behavior — CONFIRMED

At 390px, verified programmatically:

| Action | Result |
|---|---|
| Tap Search | Existing GlobalSearch appears; input auto-focused (`document.activeElement` = combobox); button flips to close (aria-label "Close search", `aria-expanded=true`) |
| Tap Close | Search closes; **focus restored to the Search trigger** |
| Escape (dropdown open) | 1st Escape closes dropdown only (existing GlobalSearch behavior); search stays open |
| Escape (dropdown closed) | 2nd Escape closes the search; **focus restored to the Search trigger** |
| Reopen | Works again; input focused |
| Result/Enter navigation | Pathname change auto-closes the search (no focus steal) |
| Underlying page | Remains usable after close (verified on `/dashboard` and `/customers`) |

## 10. Search typing/query behavior — CONFIRMED

- Typing routes through the **existing** debounced `universalSearchAction` engine, spinner, combobox/listbox ARIA (`aria-expanded`, `aria-controls="global-search-listbox"`, `aria-activedescendant`), and Enter-to-`/search?q=…` submit — all preserved unmodified.
- Enter with query `test` navigated to `http://localhost:3000/search?q=test` (existing grouped results page), which rendered its existing "No results for 'test'" state.

## 11. Search result behavior / empty-data limitation

**NOT VERIFIABLE — database contains no records.** The workspace shows 0 customers, 0 BMRs, 0 properties; universal search returned the existing empty state for `"test"` and `"a"` at 390px, 320px, and 1280px. Per instructions, no fake records were created and the database was not mutated. Verified instead (all existing component states): loading spinner state, error-state code path untouched, **empty state** ("No results for … Try a name, phone, BMR number, plot or receipt reference."), and the `/search` page empty state.

## 12. Keyboard/focus behavior — CONFIRMED

- Trigger is a real `<button type="button">`; reachable via Tab.
- Tab order at 390px (verified): `Open menu` → `Notifications` → `Search` → page content links. Logical.
- Open auto-focuses the query input; Escape ×2 and Close both restore focus to the trigger; no focus is stranded when the search unmounts.
- Existing combobox keyboard behavior (arrows/Enter/Escape) is the untouched GlobalSearch code.

## 13. Accessibility result — CONFIRMED

- `aria-label="Search"` (→ `"Close search"` while open) + `aria-expanded` on the trigger; visible keyboard focus ring per existing button styles; no click-only `<div>` remains in the header.
- Existing GlobalSearch combobox/listbox semantics, `#global-search-listbox`, and Escape behavior fully intact (single instance in the DOM — no duplicate IDs introduced).
- Batch 4A accessibility fixes not regressed (no route-title/`<h1>`/filter-chip/sidebar code touched).

## 14. Console result — CONFIRMED CLEAN

Full browser session (all viewports, all interactions): **0 errors, 0 warnings** (2 info-level messages total, framework noise).

## 15. ESLint result — CONFIRMED CLEAN

`npx eslint components/layout/AppShell.tsx components/ui/page-header.tsx` → exit code 0, **0 errors, 0 warnings** (empty output). Saved: `tests/batch4d/eslint-after.txt`.

## 16. TypeScript comparison — CONFIRMED IDENTICAL

`npx tsc --noEmit` → output saved to `tests/batch4d/tsc-after.txt`: **61 lines**; `Compare-Object` against `tests/tsc-batch3d-baseline.txt` → **0 differing lines (byte-for-byte identical)**. Baseline 61 lines / 28 error entries preserved; no new errors introduced, no baseline errors fixed.

## 17. Batch 4B regression check — CONFIRMED INTACT

- `components/layout/AppShell.tsx` line 33 is exactly the Batch 4B fix: `if (item.href === "/financial/payments" && active.startsWith("/financial/payments")) return true;` — untouched by this batch (verified in current file content and diff).
- Sidebar active-state logic, nav hrefs, drawer, and all other financial items untouched.
- Note: `git diff components/layout/AppShell.tsx` vs HEAD shows the *cumulative* uncommitted changes of Batches 4A–4D (previous batches were never committed, per git-safety rules); Batch 4D's additions are limited to the regions listed in §4.

## 18. Git status before/after — NO MUTATIONS

- `git status --short` captured **before** editing (session start, transcript) and **after** (`tests/batch4d/git-status-after.txt`).
- The only new entry introduced by Batch 4D is `?? tests/batch4d/`. All pre-existing modifications, deletions, and untracked artifacts from previous batches are preserved verbatim.
- **Git mutations: NONE.** No add/commit/push/reset/revert/stash/clean/checkout/restore/switch was run. Only `git status` and read-only `git diff --no-pager` were used.

## 19. Database mutation confirmation

**ZERO database mutations.** No records created, updated, deleted, trashed, or restored; no SQL executed; no migrations/RLS/RPCs touched. Search interactions invoked the existing read-only `universalSearchAction` only.

## 20. Screenshots/artifacts (`tests/batch4d/`)

| File | Content |
|---|---|
| `mobile-390-header-closed.png` | 390px header: menu → title → bell → **Search** (no avatar) |
| `mobile-390-search-open.png` | 390px open search: full-width combobox, focused, bell → Close |
| `mobile-390-search-empty-state.png` | 390px existing empty-state dropdown for "test" |
| `mobile-390-customers-search-open.png` | 390px open search on a normal page (/customers) |
| `mobile-320-header-closed.png` | 320px header: bell → Search, no overflow |
| `mobile-320-search-open.png` | 320px open search + empty state, dropdown in viewport |
| `desktop-1280-dashboard.png` | 1280px unchanged header (inline search, UserMenu) |
| `desktop-1280-search-open.png` | 1280px existing inline search dropdown |
| `desktop-1280-usermenu-open.png` | 1280px UserMenu: Account settings + Sign out |
| `desktop-1024-dashboard.png` | 1024px unchanged header |
| `desktop-1280x430-dashboard.png` | 1280×430 constrained |
| `desktop-1024x500-dashboard.png` | 1024×500 constrained |
| `tsc-after.txt` | tsc output (byte-identical to `tests/tsc-batch3d-baseline.txt`) |
| `eslint-after.txt` | ESLint output (0 bytes = clean) |
| `git-status-after.txt` | `git status --short` after all work |

## 21. Final scope confirmation

Implemented **only**: mobile account-control → Search-control replacement + opening the existing GlobalSearch. NOT done (verified): no desktop account/search changes, no second search engine, no GlobalSearch redesign (single additive prop), no backend/business-logic/route-title/`<h1>`/filter-chip/sidebar-active-state/MFA/auth/authorization/database changes, `Select` primitive untouched, `.kilo/worktrees/*` untouched, no dependency installs, no unrelated refactoring. Batch 4B preserved exactly.

### Classification summary

- **Confirmed:** all items in §5–§10 and §12–§19 (programmatic DOM/keyboard/viewport verification + screenshots).
- **Suspected:** none.
- **Not Verifiable:** populated search results — `NOT VERIFIABLE — database contains no records` (§11). Empty/loading/error UI states, input, keyboard, and open/close behavior were verified instead.

## FINAL SUCCESS CONDITION — MET

At **390px and 320px**: header right controls are **Notification → Search**; the Search control occupies the exact former avatar position; tapping it opens the **existing GlobalSearch** with normal keyword searching (existing engine, results, states, navigation, semantics). Desktop (1280px/1024px) unchanged. Zero database mutations. Zero git mutations. Previous batches untouched.
