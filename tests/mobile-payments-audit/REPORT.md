# Payments module — forensic mobile audit (read-only)

Generated: 2026-09-28T09:53:48.946Z

Environment: Next.js dev server on `http://localhost:3000`, headed Chromium (Playwright),
mobile emulation per viewport (Pixel 8 UA, `isMobile`, `hasTouch`, DPR 3 / 2.625 / 2),
signed in as `admin@rems-dev.test` (TOTP). No application code was modified; no financial
mutation was performed (no cancel / bounce / refund / receipt / payment submit).

## 1. Coverage

| Surface | Viewports | Result file |
| --- | --- | --- |
| Payments list (default, 3 status filters, search hit, search miss, page 2) | 28 | sweep-list-results.json |
| Payment detail (ACTIVE, CHEQUE, CANCELLED, BOUNCED, REFUNDED, Finalized/closed-BMR) + cancel/bounce dialogs | 28 | sweep-detail-results.json |
| Dialog + status-variant deep pass (bounce/cancel dialogs on CHEQUE, CANCELLED/BOUNCED/REFUNDED/Finalized variants) | 28 | sweep-dialog-results.json |
| Record-payment form (picker, wizard step 1/2, method listbox) + edit form + locked edit | 28 | sweep-forms-results.json |
| Interaction pass (typing, chips, pager, list→detail, dialogs, wizard step 3/4, 404 probes) | 28 | sweep-interact-results.json |
| Desktop regression (list table mode, detail, dialog, wizard, edit) | 4 | sweep-desktop-results.json |
| Layout-mode verification (card list vs table, h-scroll) | 28 | layout-results.json |

## 2. Viewport matrix (28 mobile)

| # | Viewport | Orientation | Mobile card list rendered | Table wrapper | Horizontal document scroll |
| --- | --- | --- | --- | --- | --- |
| 0 | 320x568 | portrait | yes | none | no |
| 1 | 320x640 | portrait | yes | none | no |
| 2 | 360x640 | portrait | yes | none | no |
| 3 | 360x720 | portrait | yes | none | no |
| 4 | 360x780 | portrait | yes | none | no |
| 5 | 360x800 | portrait | yes | none | no |
| 6 | 375x667 | portrait | yes | none | no |
| 7 | 375x812 | portrait | yes | none | no |
| 8 | 390x844 | portrait | yes | none | no |
| 9 | 393x852 | portrait | yes | none | no |
| 10 | 393x873 | portrait | yes | none | no |
| 11 | 400x800 | portrait | yes | none | no |
| 12 | 412x869 | portrait | yes | none | no |
| 13 | 412x915 | portrait | yes | none | no |
| 14 | 414x896 | portrait | yes | none | no |
| 15 | 428x926 | portrait | yes | none | no |
| 16 | 430x932 | portrait | yes | none | no |
| 17 | 480x854 | portrait | yes | none | no |
| 18 | 480x960 | portrait | yes | none | no |
| 19 | 540x960 | portrait | yes | none | no |
| 20 | 568x320 | landscape | yes | none | no |
| 21 | 640x360 | landscape | yes | none | no |
| 22 | 667x375 | landscape | yes | none | no |
| 23 | 812x375 | landscape | yes | none | no |
| 24 | 844x390 | landscape | yes | none | no |
| 25 | 852x393 | landscape | yes | none | no |
| 26 | 915x412 | landscape | yes | none | no |
| 27 | 932x430 | landscape | yes | none | no |

Matrix source: `sweep-list.mjs` (28 list viewports).

## 3. Payments list — results per viewport

| Viewport | h1 | Status chips | Cards | Search hit | Search miss | Page 2 | Subtitle | Problems |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 320x568 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 320x640 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 360x640 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 360x720 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 360x780 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 360x800 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 375x667 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 375x812 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 390x844 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 393x852 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 393x873 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 400x800 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 412x869 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 412x915 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 414x896 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 428x926 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 430x932 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 480x854 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 480x960 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 540x960 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 568x320 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 640x360 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 667x375 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 812x375 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 844x390 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 852x393 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 915x412 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |
| 932x430 | Payments | 4 | 50 | 1 payment | empty state | 183 results · page 2 of 4 Previous 1 2 3 4 Next | 183 payments | — |

## 4. Payment detail — results per viewport

| Viewport | h1 | Status row | Action buttons | Cancel dialog panel | ESC closes | Focus restored | Problems |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 320x568 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":975,"w":549,"h":975} scroll 975/975 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:229; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"BUTTON","label":"Bounce cheque","left":217,"right":337,"clippedByAncestor":false},{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":975,"w":549,"h":975}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 320x640 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":1098,"w":549,"h":1098} scroll 1098/1098 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:229; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"BUTTON","label":"Bounce cheque","left":217,"right":337,"clippedByAncestor":false},{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1098,"w":549,"h":1098}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 360x640 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":976,"w":549,"h":976} scroll 976/976 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:189; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":976,"w":549,"h":976}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 360x720 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":1098,"w":549,"h":1098} scroll 1098/1098 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:189; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1098,"w":549,"h":1098}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 360x780 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":1190,"w":549,"h":1190} scroll 1190/1190 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:189; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1190,"w":549,"h":1190}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 360x800 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":1220,"w":549,"h":1220} scroll 1220/1220 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:189; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1220,"w":549,"h":1220}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 375x667 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":977,"w":549,"h":977} scroll 977/977 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:174; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":977,"w":549,"h":977}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 375x812 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":1189,"w":549,"h":1189} scroll 1189/1189 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:174; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1189,"w":549,"h":1189}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 390x844 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":1189,"w":549,"h":1189} scroll 1189/1189 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:159; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1189,"w":549,"h":1189}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 393x852 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":1191,"w":549,"h":1191} scroll 1191/1191 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:156; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1191,"w":549,"h":1191}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 393x873 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":1220,"w":549,"h":1220} scroll 1220/1220 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:156; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1220,"w":549,"h":1220}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 400x800 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":1098,"w":549,"h":1098} scroll 1098/1098 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:149; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1098,"w":549,"h":1098}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 412x869 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":1158,"w":549,"h":1158} scroll 1158/1158 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:137; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1158,"w":549,"h":1158}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 412x915 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":1220,"w":549,"h":1220} scroll 1220/1220 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:137; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1220,"w":549,"h":1220}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 414x896 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":1189,"w":549,"h":1189} scroll 1189/1189 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:135; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1189,"w":549,"h":1189}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 428x926 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":1188,"w":549,"h":1188} scroll 1188/1188 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:121; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1188,"w":549,"h":1188}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 430x932 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":1190,"w":549,"h":1190} scroll 1190/1190 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:119; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1190,"w":549,"h":1190}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 480x854 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":550,"b":977,"w":550,"h":977} scroll 977/977 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:70; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":550,"b":977,"w":550,"h":977}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 480x960 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":550,"b":1099,"w":550,"h":1099} scroll 1099/1099 | yes | REMeridianReal Estate OSWorksp | active:doc-overflow:70; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":550,"b":1099,"w":550,"h":1099}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; dialog:focus-not-restored:REMeridianReal Estate OSWorksp; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 540x960 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":549,"b":976,"w":549,"h":976} scroll 976/976 | yes | Cancel payment | active:doc-overflow:9; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":976,"w":549,"h":976}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 568x320 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":568,"b":320,"w":568,"h":320} scroll 320/320 | yes | Cancel payment | dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 640x360 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":640,"b":360,"w":640,"h":360} scroll 360/360 | yes | Cancel payment | dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 667x375 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":667,"b":375,"w":667,"h":375} scroll 375/375 | yes | Cancel payment | dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 812x375 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":812,"b":375,"w":812,"h":375} scroll 375/375 | yes | Cancel payment | dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 844x390 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":844,"b":390,"w":844,"h":390} scroll 390/390 | yes | Cancel payment | dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 852x393 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":852,"b":393,"w":852,"h":393} scroll 393/393 | yes | Cancel payment | dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 915x412 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":915,"b":412,"w":915,"h":412} scroll 412/412 | yes | Cancel payment | dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| 932x430 | Payment | Active | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":0,"t":0,"r":932,"b":430,"w":932,"h":430} scroll 430/430 | yes | Cancel payment | dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |

### 4.1 Status variants (same sweep)

| Viewport | CANCELLED | BOUNCED rows | REFUNDED card | Finalized state |
| --- | --- | --- | --- | --- |
| 320x568 | — | — | — | — |
| 320x640 | — | — | — | — |
| 360x640 | — | — | — | — |
| 360x720 | — | — | — | — |
| 360x780 | — | — | — | — |
| 360x800 | — | — | — | — |
| 375x667 | — | — | — | — |
| 375x812 | — | — | — | — |
| 390x844 | — | — | — | — |
| 393x852 | — | — | — | — |
| 393x873 | — | — | — | — |
| 400x800 | — | — | — | — |
| 412x869 | — | — | — | — |
| 412x915 | — | — | — | — |
| 414x896 | — | — | — | — |
| 428x926 | — | — | — | — |
| 430x932 | — | — | — | — |
| 480x854 | — | — | — | — |
| 480x960 | — | — | — | — |
| 540x960 | — | — | — | — |
| 568x320 | — | — | — | — |
| 640x360 | — | — | — | — |
| 667x375 | — | — | — | — |
| 812x375 | — | — | — | — |
| 844x390 | — | — | — | — |
| 852x393 | — | — | — | — |
| 915x412 | — | — | — | — |
| 932x430 | — | — | — | — |

### 4.2 Dialog + status-variant deep pass (sweep-dialog-variants.mjs)

| Viewport | Cancel panel rect | Bounce panel rect | Cancel tap | Problems (truncated) |
| --- | --- | --- | --- | --- |
| 320x568 | {"l":16,"t":270,"r":533,"b":705,"w":517,"h":434} | {"l":16,"t":260,"r":533,"b":715,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:panel-outside-vp:{"l":16,"t":270,"r":533,"b":705,"w":517,"h":434}; cancel-dialog:doc-overflow:229; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"BUTTON","label":"Bounce cheque","left":217,"right":337,"clippedByAncestor":false},{"tag":"A","label":"Refund","left":345,"right":417,"cli |
| 320x640 | {"l":16,"t":332,"r":533,"b":766,"w":517,"h":434} | {"l":16,"t":322,"r":533,"b":776,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:panel-outside-vp:{"l":16,"t":332,"r":533,"b":766,"w":517,"h":434}; cancel-dialog:doc-overflow:229; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"BUTTON","label":"Bounce cheque","left":217,"right":337,"clippedByAncestor":false},{"tag":"A","label":"Refund","left":345,"right":417,"cli |
| 360x640 | {"l":16,"t":271,"r":533,"b":705,"w":517,"h":434} | {"l":16,"t":261,"r":533,"b":715,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:panel-outside-vp:{"l":16,"t":271,"r":533,"b":705,"w":517,"h":434}; cancel-dialog:doc-overflow:189; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByA |
| 360x720 | {"l":16,"t":332,"r":533,"b":766,"w":517,"h":434} | {"l":16,"t":322,"r":533,"b":776,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:panel-outside-vp:{"l":16,"t":332,"r":533,"b":766,"w":517,"h":434}; cancel-dialog:doc-overflow:189; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByA |
| 360x780 | {"l":16,"t":378,"r":533,"b":812,"w":517,"h":434} | {"l":16,"t":368,"r":533,"b":822,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:panel-outside-vp:{"l":16,"t":378,"r":533,"b":812,"w":517,"h":434}; cancel-dialog:doc-overflow:189; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByA |
| 360x800 | {"l":16,"t":393,"r":533,"b":827,"w":517,"h":434} | {"l":16,"t":383,"r":533,"b":837,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:panel-outside-vp:{"l":16,"t":393,"r":533,"b":827,"w":517,"h":434}; cancel-dialog:doc-overflow:189; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByA |
| 375x667 | {"l":16,"t":271,"r":533,"b":706,"w":517,"h":434} | {"l":16,"t":261,"r":533,"b":716,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:panel-outside-vp:{"l":16,"t":271,"r":533,"b":706,"w":517,"h":434}; cancel-dialog:doc-overflow:174; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByA |
| 375x812 | {"l":16,"t":377,"r":533,"b":812,"w":517,"h":434} | {"l":16,"t":367,"r":533,"b":822,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:174; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549," |
| 390x844 | {"l":16,"t":377,"r":533,"b":812,"w":517,"h":434} | {"l":16,"t":367,"r":533,"b":822,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:159; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549," |
| 393x852 | {"l":16,"t":378,"r":533,"b":813,"w":517,"h":434} | {"l":16,"t":368,"r":533,"b":823,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:156; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549," |
| 393x873 | {"l":16,"t":393,"r":533,"b":827,"w":517,"h":434} | {"l":16,"t":383,"r":533,"b":837,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:156; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549," |
| 400x800 | {"l":16,"t":332,"r":533,"b":766,"w":517,"h":434} | {"l":16,"t":322,"r":533,"b":776,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:149; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549," |
| 412x869 | {"l":16,"t":362,"r":533,"b":796,"w":517,"h":434} | {"l":16,"t":352,"r":533,"b":806,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:137; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549," |
| 412x915 | {"l":16,"t":393,"r":533,"b":827,"w":517,"h":434} | {"l":16,"t":383,"r":533,"b":837,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:137; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549," |
| 414x896 | {"l":16,"t":377,"r":533,"b":812,"w":517,"h":434} | {"l":16,"t":367,"r":533,"b":822,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:135; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549," |
| 428x926 | {"l":16,"t":377,"r":533,"b":811,"w":517,"h":434} | {"l":16,"t":367,"r":533,"b":821,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:121; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false},{"tag":"TEXTAREA","label":"","left":33,"right":516,"clippedByAncestor":true},{"tag":"BUTTON","label":"Cancel payment","left":392,"right |
| 430x932 | {"l":16,"t":378,"r":533,"b":812,"w":517,"h":434} | {"l":16,"t":368,"r":533,"b":822,"w":517,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:119; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false},{"tag":"TEXTAREA","label":"","left":33,"right":516,"clippedByAncestor":true},{"tag":"BUTTON","label":"Cancel payment","left":392,"right |
| 480x854 | {"l":16,"t":271,"r":534,"b":706,"w":518,"h":434} | {"l":16,"t":261,"r":534,"b":716,"w":518,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:70; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false},{"tag":"TEXTAREA","label":"","left":33,"right":517,"clippedByAncestor":true},{"tag":"BUTTON","label":"Cancel payment","left":393,"right" |
| 480x960 | {"l":16,"t":332,"r":534,"b":767,"w":518,"h":434} | {"l":16,"t":322,"r":534,"b":777,"w":518,"h":454} | FAILED (control off-canvas) | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:70; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false},{"tag":"TEXTAREA","label":"","left":33,"right":517,"clippedByAncestor":true},{"tag":"BUTTON","label":"Cancel payment","left":393,"right" |
| 540x960 | {"l":16,"t":271,"r":533,"b":705,"w":517,"h":434} | {"l":16,"t":261,"r":533,"b":715,"w":517,"h":454} | ok | cancel-dialog:doc-overflow:9; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cheque:doc-overflow:9; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex fle |
| 568x320 | {"l":16,"t":16,"r":552,"b":304,"w":536,"h":288} | {"l":16,"t":16,"r":552,"b":304,"w":536,"h":288} | ok | cancel-dialog:reason-out-of-view:{"l":33,"t":283,"r":535,"b":367,"w":502,"h":84}; cancel-dialog:inner-scrollers:[{"cls":"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm t","scrollH":327,"clientH":181}]; bounce-dialog:off-view:[{"tag":"TEXTAREA","text":"","disabled":false,"rect":{"l":33,"t":303,"r":535,"b":387,"w":502,"h":84},"inView":false}]; cancelled:no-final-copy; finalized:doc-overflow:28; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalized |
| 640x360 | {"l":16,"t":16,"r":624,"b":344,"w":608,"h":328} | {"l":16,"t":16,"r":624,"b":344,"w":608,"h":328} | ok | cancel-dialog:reason-out-of-view:{"l":33,"t":283,"r":607,"b":367,"w":574,"h":84}; cancel-dialog:inner-scrollers:[{"cls":"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm t","scrollH":327,"clientH":221}]; bounce-dialog:off-view:[{"tag":"TEXTAREA","text":"","disabled":false,"rect":{"l":33,"t":283,"r":607,"b":367,"w":574,"h":84},"inView":false}]; cancelled:no-final-copy |
| 667x375 | {"l":16,"t":16,"r":651,"b":359,"w":635,"h":343} | {"l":16,"t":16,"r":651,"b":359,"w":635,"h":343} | ok | cancel-dialog:inner-scrollers:[{"cls":"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm t","scrollH":327,"clientH":236}]; cancelled:no-final-copy |
| 812x375 | {"l":70,"t":16,"r":742,"b":359,"w":672,"h":343} | {"l":70,"t":16,"r":742,"b":359,"w":672,"h":343} | ok | cancel-dialog:inner-scrollers:[{"cls":"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm t","scrollH":327,"clientH":236}]; cancelled:no-final-copy; finalized:clipped-text:[{"tag":"TD","cls":"max-w-xs truncate px-3 py-2.5 text-muted max-md:hidden","scrollW":377,"clientW":356,"text":"NT-PROD-1788899377 refund created (producer verify)"}] |
| 844x390 | {"l":86,"t":16,"r":758,"b":374,"w":672,"h":358} | {"l":86,"t":16,"r":758,"b":374,"w":672,"h":358} | ok | cancel-dialog:inner-scrollers:[{"cls":"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm t","scrollH":327,"clientH":251}]; cancelled:no-final-copy; finalized:clipped-text:[{"tag":"TD","cls":"max-w-xs truncate px-3 py-2.5 text-muted max-md:hidden","scrollW":377,"clientW":371,"text":"NT-PROD-1788899377 refund created (producer verify)"}] |
| 852x393 | {"l":90,"t":16,"r":762,"b":377,"w":672,"h":361} | {"l":90,"t":16,"r":762,"b":377,"w":672,"h":361} | ok | cancel-dialog:inner-scrollers:[{"cls":"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm t","scrollH":327,"clientH":254}]; cancelled:no-final-copy; finalized:clipped-text:[{"tag":"TD","cls":"max-w-xs truncate px-3 py-2.5 text-muted max-md:hidden","scrollW":377,"clientW":375,"text":"NT-PROD-1788899377 refund created (producer verify)"}] |
| 915x412 | {"l":122,"t":16,"r":794,"b":396,"w":672,"h":380} | {"l":122,"t":16,"r":794,"b":396,"w":672,"h":380} | ok | cancel-dialog:inner-scrollers:[{"cls":"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm t","scrollH":327,"clientH":273}]; cancelled:no-final-copy |
| 932x430 | {"l":130,"t":16,"r":802,"b":414,"w":672,"h":398} | {"l":130,"t":16,"r":802,"b":414,"w":672,"h":398} | ok | cancel-dialog:inner-scrollers:[{"cls":"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm t","scrollH":327,"clientH":291}]; cancelled:no-final-copy |

## 5. Record-payment + edit forms — results per viewport

| Viewport | /new picker | Picker results | Step 1 nav | Method listbox | Step 2 nav | State kept on back | Edit targets | Problems |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 320x568 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":310,"r":283,"b":496,"w":246,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | w1:clipped-text:[{"tag":"SPAN","cls":"min-w-0 flex-1 truncate text-sm font-medium text-foreground","scrollW":135,"clientW":125,"text":"Payment information"}] |
| 320x640 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":346,"r":283,"b":532,"w":246,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | w1:clipped-text:[{"tag":"SPAN","cls":"min-w-0 flex-1 truncate text-sm font-medium text-foreground","scrollW":135,"clientW":125,"text":"Payment information"}] |
| 360x640 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":346,"r":323,"b":532,"w":286,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 360x720 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":386,"r":323,"b":572,"w":286,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 360x780 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":416,"r":323,"b":602,"w":286,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 360x800 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":426,"r":323,"b":612,"w":286,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 375x667 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":359,"r":338,"b":545,"w":301,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 375x812 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":434,"r":338,"b":620,"w":301,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 390x844 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":466,"r":353,"b":652,"w":316,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 393x852 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":474,"r":356,"b":660,"w":319,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 393x873 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":639,"r":356,"b":825,"w":319,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 400x800 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":426,"r":363,"b":612,"w":326,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 412x869 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":635,"r":375,"b":821,"w":338,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 412x915 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":666,"r":375,"b":852,"w":338,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 414x896 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":662,"r":377,"b":848,"w":340,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 428x926 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":646,"r":391,"b":832,"w":354,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 430x932 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":646,"r":393,"b":832,"w":356,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 480x854 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":624,"r":443,"b":810,"w":406,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | ledger:console:A tree hydrated but some attributes of the server rendered HTML didn't match the client properties. This won't be patched up. This can happen if a SSR-ed Client Component used:  - A server/client branch `if (typeof windo |
| 480x960 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":646,"r":443,"b":832,"w":406,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 540x960 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":646,"r":503,"b":832,"w":466,"h":186} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 568x320 | present | 1 | Step 1 of 4: Payment information. Expand step list. | 4 opts {"l":37,"t":12,"r":531,"b":134,"w":494,"h":122} | Step 2 of 4: Method details. Expand step list. | 5000 | 34 | — |
| 640x360 | present | 1 | — | 4 opts {"l":45,"t":205,"r":312,"b":348,"w":267,"h":143} | — | 5000 | 34 | — |
| 667x375 | present | 1 | — | 4 opts {"l":45,"t":12,"r":326,"b":163,"w":281,"h":151} | — | 5000 | 34 | — |
| 812x375 | present | 1 | — | 4 opts {"l":45,"t":212,"r":398,"b":363,"w":353,"h":151} | — | 5000 | 34 | — |
| 844x390 | present | 1 | — | 4 opts {"l":59,"t":12,"r":414,"b":170,"w":355,"h":158} | — | 5000 | 34 | — |
| 852x393 | present | 1 | — | 4 opts {"l":63,"t":221,"r":418,"b":381,"w":355,"h":160} | — | 5000 | 34 | — |
| 915x412 | present | 1 | — | 4 opts {"l":95,"t":12,"r":450,"b":181,"w":355,"h":169} | — | 5000 | 34 | — |
| 932x430 | present | 1 | — | 4 opts {"l":103,"t":12,"r":458,"b":190,"w":355,"h":178} | — | 5000 | 34 | — |

## 6. Interaction pass

| Viewport | Typed search | Chip filter | Pager | List→detail→back | Bounce dialog | Wizard to Review | Problems |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 320x568 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 360x640 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 390x844 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | ledger:pageerror:invalid input syntax for type uuid: "not-a-uuid" \| Requested range not satisfiable |
| 430x932 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 844x390 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | ledger:pageerror:invalid input syntax for type uuid: "not-a-uuid" \| Requested range not satisfiable |
| 320x640 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 360x720 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 360x780 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 360x800 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 375x667 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 375x812 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 393x852 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 393x873 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 400x800 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 412x869 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 412x915 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 414x896 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 428x926 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 480x854 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 480x960 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 540x960 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 568x320 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | ledger:pageerror:invalid input syntax for type uuid: "not-a-uuid" \| Requested range not satisfiable |
| 640x360 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 667x375 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 812x375 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 852x393 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 915x412 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |
| 932x430 | "DEMO-RCP-0005" → /financial/payments?q=DEMO-RCP-0005 | CANCELLED 7 payments; BOUNCED 1 payment | /financial/payments?q=&status=&page=2 | NT-PROD-1790440046-P1 → back Payments | Bounce this cheque? tapped=true confirmDisabled=true | — | — |

### 6.1 Bad-parameter / missing-record probes

| Viewport | Probe | HTTP | h1 | Not-found UI | Notes (URL / pagination) | Body (first 140 chars) |
| --- | --- | --- | --- | --- | --- | --- |
| 390x844 | bad-uuid-detail | 200 |  | no | /financial/payments/not-a-uuid  | This page couldn’t load A server error occurred. Reload to try again. Reload ERROR 4189960066 |
| 390x844 | missing-uuid-detail | 200 | 404 | yes | /financial/payments/00000000-0000-0000-0000-000000000000  | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 390x844 | missing-bmr-new | 200 | 404 | yes | /financial/payments/new?bmr=00000000-0000-0000-0000-000000000000  | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 390x844 | bad-status-filter | 200 | Payments | no | /financial/payments?status=BOGUS 183 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 390x844 | lowercase-status | 200 | Payments | no | /financial/payments?status=active 183 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 390x844 | page-999 | 200 |  | no | /financial/payments?page=999  | This page couldn’t load A server error occurred. Reload to try again. Reload ERROR 2894803733 |
| 390x844 | page-abc | 200 | Payments | no | /financial/payments?page=abc 183 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 390x844 | page-zero | 200 | Payments | no | /financial/payments?page=0 183 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 390x844 | page-negative | 200 | Payments | no | /financial/payments?page=-1 183 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 390x844 | quote-search | 200 | Payments | no | /financial/payments?q=%27%20OR%201%3D1--  | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 390x844 | percent-search | 200 | Payments | no | /financial/payments?q=%25 182 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 390x844 | long-search | 200 | Payments | no | /financial/payments?q=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx  | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 844x390 | bad-uuid-detail | 200 |  | no | /financial/payments/not-a-uuid  | This page couldn’t load A server error occurred. Reload to try again. Reload ERROR 4189960066 |
| 844x390 | missing-uuid-detail | 200 | 404 | yes | /financial/payments/00000000-0000-0000-0000-000000000000  | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 844x390 | missing-bmr-new | 200 | 404 | yes | /financial/payments/new?bmr=00000000-0000-0000-0000-000000000000  | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 844x390 | bad-status-filter | 200 | Payments | no | /financial/payments?status=BOGUS 183 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 844x390 | lowercase-status | 200 | Payments | no | /financial/payments?status=active 183 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 844x390 | page-999 | 200 |  | no | /financial/payments?page=999  | This page couldn’t load A server error occurred. Reload to try again. Reload ERROR 2894803733 |
| 844x390 | page-abc | 200 | Payments | no | /financial/payments?page=abc 183 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 844x390 | page-zero | 200 | Payments | no | /financial/payments?page=0 183 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 844x390 | page-negative | 200 | Payments | no | /financial/payments?page=-1 183 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 844x390 | quote-search | 200 | Payments | no | /financial/payments?q=%27%20OR%201%3D1--  | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 844x390 | percent-search | 200 | Payments | no | /financial/payments?q=%25 182 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 844x390 | long-search | 200 | Payments | no | /financial/payments?q=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx  | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 568x320 | bad-uuid-detail | 200 |  | no | /financial/payments/not-a-uuid  | This page couldn’t load A server error occurred. Reload to try again. Reload ERROR 1180217556 |
| 568x320 | missing-uuid-detail | 200 | 404 | yes | /financial/payments/00000000-0000-0000-0000-000000000000  | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 568x320 | missing-bmr-new | 200 | 404 | yes | /financial/payments/new?bmr=00000000-0000-0000-0000-000000000000  | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 568x320 | bad-status-filter | 200 | Payments | no | /financial/payments?status=BOGUS 183 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 568x320 | lowercase-status | 200 | Payments | no | /financial/payments?status=active 183 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 568x320 | page-999 | 200 |  | no | /financial/payments?page=999  | This page couldn’t load A server error occurred. Reload to try again. Reload ERROR 2894803733 |
| 568x320 | page-abc | 200 | Payments | no | /financial/payments?page=abc 183 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 568x320 | page-zero | 200 | Payments | no | /financial/payments?page=0 183 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 568x320 | page-negative | 200 | Payments | no | /financial/payments?page=-1 183 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 568x320 | quote-search | 200 | Payments | no | /financial/payments?q=%27%20OR%201%3D1--  | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 568x320 | percent-search | 200 | Payments | no | /financial/payments?q=%25 182 results · page 1 of 4 1 2 … 4 Next | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |
| 568x320 | long-search | 200 | Payments | no | /financial/payments?q=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx  | RE Meridian REAL ESTATE OS WORKSPACE Dashboard Customers BMR Accounts Properties Projects FINANCIAL Payments Installments Development Charge |

## 7. Desktop regression

| Viewport | List mode | Chips | Table width | Detail actions | Dialog | Wizard stepper | Edit targets | Problems |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1280x720 | table (945px) / cards hidden | 4 | 945 | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":304,"t":143,"r":976,"b":577,"w":672,"h":434} | — | 34 | — |
| 1280x800 | table (945px) / cards hidden | 4 | 945 | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":304,"t":183,"r":976,"b":617,"w":672,"h":434} | — | 34 | — |
| 1536x864 | table (1201px) / cards hidden | 4 | 1201 | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":432,"t":215,"r":1104,"b":649,"w":672,"h":434} | — | 34 | — |
| 1920x1080 | table (1585px) / cards hidden | 4 | 1585 | Back / Generate Receipt / Edit / Edit / Bounce cheque / Refund / Refund / Cancel payment | {"l":624,"t":323,"r":1296,"b":757,"w":672,"h":434} | — | 34 | — |

## 8. Runtime error ledger (JS / page errors / HTTP ≥ 400)

| Sweep | Console errors | Page errors | HTTP ≥ 400 | Viewports |
| --- | --- | --- | --- | --- |
| list | 0 | 0 | 0 | 28 |
| detail | 0 | 0 | 0 | 28 |
| dialog | 1 | 0 | 0 | 28 |
| forms | 2 | 0 | 0 | 28 |
| interact | 0 | 6 | 0 | 28 |
| desktop | 0 | 0 | 0 | 4 |

HTTP ≥ 400 occurrences: 0

Recorded problem entries: 62

| Sweep | Viewport | Problems |
| --- | --- | --- |
| detail | 320x568 | active:doc-overflow:229; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"BUTTON","label":"Bounce cheque","left":217,"right":337,"clippedByAncestor":false},{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":975,"w":549,"h":975}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 320x640 | active:doc-overflow:229; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"BUTTON","label":"Bounce cheque","left":217,"right":337,"clippedByAncestor":false},{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1098,"w":549,"h":1098}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 360x640 | active:doc-overflow:189; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":976,"w":549,"h":976}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 360x720 | active:doc-overflow:189; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1098,"w":549,"h":1098}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 360x780 | active:doc-overflow:189; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1190,"w":549,"h":1190}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 360x800 | active:doc-overflow:189; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1220,"w":549,"h":1220}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 375x667 | active:doc-overflow:174; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":977,"w":549,"h":977}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 375x812 | active:doc-overflow:174; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1189,"w":549,"h":1189}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 390x844 | active:doc-overflow:159; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1189,"w":549,"h":1189}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 393x852 | active:doc-overflow:156; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1191,"w":549,"h":1191}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 393x873 | active:doc-overflow:156; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1220,"w":549,"h":1220}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 400x800 | active:doc-overflow:149; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1098,"w":549,"h":1098}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 412x869 | active:doc-overflow:137; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1158,"w":549,"h":1158}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 412x915 | active:doc-overflow:137; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1220,"w":549,"h":1220}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 414x896 | active:doc-overflow:135; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1189,"w":549,"h":1189}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 428x926 | active:doc-overflow:121; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1188,"w":549,"h":1188}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 430x932 | active:doc-overflow:119; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":1190,"w":549,"h":1190}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 480x854 | active:doc-overflow:70; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":550,"b":977,"w":550,"h":977}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 480x960 | active:doc-overflow:70; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:open-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":550,"b":1099,"w":550,"h":1099}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 540x960 | active:doc-overflow:9; active:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; active:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:panel-outside-vp:{"l":0,"t":0,"r":549,"b":976,"w":549,"h":976}; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 568x320 | dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 640x360 | dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 667x375 | dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 812x375 | dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 844x390 | dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 852x393 | dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 915x412 | dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| detail | 932x430 | dialog:title=null; dialog:changeblock=[]; dialog:overlay-inert-while-open; dialog:no-confirm-btn; dialog:no-reason-field; dialog:no-focusables; dialog:left-mounted:2; error-detail:TypeError: Cannot read properties of undefined (reading 'docOverflow') |
| dialog | 320x568 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:panel-outside-vp:{"l":16,"t":270,"r":533,"b":705,"w":517,"h":434}; cancel-dialog:doc-overflow:229; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"BUTTON","label":"Bounce cheque","left":217,"right":337,"clippedByAncestor":false},{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false}]; cheque:doc-overflow:229; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"BUTTON","label":"Bounce cheque","left":217,"right":337,"clippedByAncestor":false},{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false}]; bounce-dialog:panel-outside-vp:{"l":16,"t":260,"r":533,"b":715,"w":517,"h":454}; cancelled:no-final-copy; refunded:doc-overflow:229; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"BUTTON","label":"Bounce cheque","left":217,"right":337,"clippedByAncestor":false},{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false}]; finalized:doc-overflow:276; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 320x640 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:panel-outside-vp:{"l":16,"t":332,"r":533,"b":766,"w":517,"h":434}; cancel-dialog:doc-overflow:229; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"BUTTON","label":"Bounce cheque","left":217,"right":337,"clippedByAncestor":false},{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false}]; cheque:doc-overflow:229; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"BUTTON","label":"Bounce cheque","left":217,"right":337,"clippedByAncestor":false},{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false}]; bounce-dialog:panel-outside-vp:{"l":16,"t":322,"r":533,"b":776,"w":517,"h":454}; cancelled:no-final-copy; refunded:doc-overflow:229; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"BUTTON","label":"Bounce cheque","left":217,"right":337,"clippedByAncestor":false},{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false}]; finalized:doc-overflow:276; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}]; ledger:console:WebSocket connection to 'ws://127.0.0.1:54999/realtime/v1/websocket?apikey=sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH&vsn=2.0.0' failed: Error in connection establishment: net::ERR_NO_BUFFER_SPACE |
| dialog | 360x640 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:panel-outside-vp:{"l":16,"t":271,"r":533,"b":705,"w":517,"h":434}; cancel-dialog:doc-overflow:189; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cheque:doc-overflow:189; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; bounce-dialog:panel-outside-vp:{"l":16,"t":261,"r":533,"b":715,"w":517,"h":454}; cancelled:no-final-copy; refunded:doc-overflow:189; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:236; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 360x720 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:panel-outside-vp:{"l":16,"t":332,"r":533,"b":766,"w":517,"h":434}; cancel-dialog:doc-overflow:189; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cheque:doc-overflow:189; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; bounce-dialog:panel-outside-vp:{"l":16,"t":322,"r":533,"b":776,"w":517,"h":454}; cancelled:no-final-copy; refunded:doc-overflow:189; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:236; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 360x780 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:panel-outside-vp:{"l":16,"t":378,"r":533,"b":812,"w":517,"h":434}; cancel-dialog:doc-overflow:189; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cheque:doc-overflow:189; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; bounce-dialog:panel-outside-vp:{"l":16,"t":368,"r":533,"b":822,"w":517,"h":454}; cancelled:no-final-copy; refunded:doc-overflow:189; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:236; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 360x800 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:panel-outside-vp:{"l":16,"t":393,"r":533,"b":827,"w":517,"h":434}; cancel-dialog:doc-overflow:189; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cheque:doc-overflow:189; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; bounce-dialog:panel-outside-vp:{"l":16,"t":383,"r":533,"b":837,"w":517,"h":454}; cancelled:no-final-copy; refunded:doc-overflow:189; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:236; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 375x667 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:panel-outside-vp:{"l":16,"t":271,"r":533,"b":706,"w":517,"h":434}; cancel-dialog:doc-overflow:174; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cheque:doc-overflow:174; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; bounce-dialog:panel-outside-vp:{"l":16,"t":261,"r":533,"b":716,"w":517,"h":454}; cancelled:no-final-copy; refunded:doc-overflow:174; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:222; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 375x812 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:174; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cheque:doc-overflow:174; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; bounce-dialog:panel-outside-vp:{"l":16,"t":367,"r":533,"b":822,"w":517,"h":454}; cancelled:no-final-copy; refunded:doc-overflow:174; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:222; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 390x844 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:159; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cheque:doc-overflow:159; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cancelled:no-final-copy; refunded:doc-overflow:159; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:206; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 393x852 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:156; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cheque:doc-overflow:156; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cancelled:no-final-copy; refunded:doc-overflow:156; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:203; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 393x873 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:156; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cheque:doc-overflow:156; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cancelled:no-final-copy; refunded:doc-overflow:156; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:203; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 400x800 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:149; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cheque:doc-overflow:149; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cancelled:no-final-copy; refunded:doc-overflow:149; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:196; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 412x869 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:137; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cheque:doc-overflow:137; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cancelled:no-final-copy; refunded:doc-overflow:137; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:184; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 412x915 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:137; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cheque:doc-overflow:137; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cancelled:no-final-copy; refunded:doc-overflow:137; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:184; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 414x896 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:135; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cheque:doc-overflow:135; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cancelled:no-final-copy; refunded:doc-overflow:135; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"A","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Refund","left":345,"right":417,"clippedByAncestor":false},{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:182; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 428x926 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:121; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false},{"tag":"TEXTAREA","label":"","left":33,"right":516,"clippedByAncestor":true},{"tag":"BUTTON","label":"Cancel payment","left":392,"right":516,"clippedByAncestor":true}]; cheque:doc-overflow:121; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cancelled:no-final-copy; refunded:doc-overflow:121; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:168; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 430x932 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:119; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false},{"tag":"TEXTAREA","label":"","left":33,"right":516,"clippedByAncestor":true},{"tag":"BUTTON","label":"Cancel payment","left":392,"right":516,"clippedByAncestor":true}]; cheque:doc-overflow:119; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cancelled:no-final-copy; refunded:doc-overflow:119; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:166; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 480x854 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:70; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false},{"tag":"TEXTAREA","label":"","left":33,"right":517,"clippedByAncestor":true},{"tag":"BUTTON","label":"Cancel payment","left":393,"right":517,"clippedByAncestor":true}]; cheque:doc-overflow:70; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cancelled:no-final-copy; refunded:doc-overflow:70; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:116; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 480x960 | dialog:Cancel payment-tap-failed:TimeoutError: locator.click: Timeout 8000ms exceeded.; cancel-dialog:doc-overflow:70; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false},{"tag":"TEXTAREA","label":"","left":33,"right":517,"clippedByAncestor":true},{"tag":"BUTTON","label":"Cancel payment","left":393,"right":517,"clippedByAncestor":true}]; cheque:doc-overflow:70; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cancelled:no-final-copy; refunded:doc-overflow:70; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:116; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 540x960 | cancel-dialog:doc-overflow:9; cancel-dialog:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel paymentCancel "},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cancel-dialog:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cheque:doc-overflow:9; cheque:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; cheque:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; cancelled:no-final-copy; refunded:doc-overflow:9; refunded:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":549,"text":"Generate ReceiptEditBounce chequeRefundCancel payment"}]; refunded:offscreen:[{"tag":"BUTTON","label":"Cancel payment","left":425,"right":549,"clippedByAncestor":false}]; finalized:doc-overflow:56; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 568x320 | cancel-dialog:reason-out-of-view:{"l":33,"t":283,"r":535,"b":367,"w":502,"h":84}; cancel-dialog:inner-scrollers:[{"cls":"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm t","scrollH":327,"clientH":181}]; bounce-dialog:off-view:[{"tag":"TEXTAREA","text":"","disabled":false,"rect":{"l":33,"t":303,"r":535,"b":387,"w":502,"h":84},"inView":false}]; cancelled:no-final-copy; finalized:doc-overflow:28; finalized:site-overflow:[{"tag":"DIV","cls":"flex shrink-0 flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"},{"tag":"DIV","cls":"flex flex-wrap items-center gap-2","left":16,"right":596,"text":"Generate ReceiptFinalizedThis BMR is Cancelled; payment edit"}] |
| dialog | 640x360 | cancel-dialog:reason-out-of-view:{"l":33,"t":283,"r":607,"b":367,"w":574,"h":84}; cancel-dialog:inner-scrollers:[{"cls":"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm t","scrollH":327,"clientH":221}]; bounce-dialog:off-view:[{"tag":"TEXTAREA","text":"","disabled":false,"rect":{"l":33,"t":283,"r":607,"b":367,"w":574,"h":84},"inView":false}]; cancelled:no-final-copy |
| dialog | 667x375 | cancel-dialog:inner-scrollers:[{"cls":"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm t","scrollH":327,"clientH":236}]; cancelled:no-final-copy |
| dialog | 812x375 | cancel-dialog:inner-scrollers:[{"cls":"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm t","scrollH":327,"clientH":236}]; cancelled:no-final-copy; finalized:clipped-text:[{"tag":"TD","cls":"max-w-xs truncate px-3 py-2.5 text-muted max-md:hidden","scrollW":377,"clientW":356,"text":"NT-PROD-1788899377 refund created (producer verify)"}] |
| dialog | 844x390 | cancel-dialog:inner-scrollers:[{"cls":"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm t","scrollH":327,"clientH":251}]; cancelled:no-final-copy; finalized:clipped-text:[{"tag":"TD","cls":"max-w-xs truncate px-3 py-2.5 text-muted max-md:hidden","scrollW":377,"clientW":371,"text":"NT-PROD-1788899377 refund created (producer verify)"}] |
| dialog | 852x393 | cancel-dialog:inner-scrollers:[{"cls":"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm t","scrollH":327,"clientH":254}]; cancelled:no-final-copy; finalized:clipped-text:[{"tag":"TD","cls":"max-w-xs truncate px-3 py-2.5 text-muted max-md:hidden","scrollW":377,"clientW":375,"text":"NT-PROD-1788899377 refund created (producer verify)"}] |
| dialog | 915x412 | cancel-dialog:inner-scrollers:[{"cls":"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm t","scrollH":327,"clientH":273}]; cancelled:no-final-copy |
| dialog | 932x430 | cancel-dialog:inner-scrollers:[{"cls":"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm t","scrollH":327,"clientH":291}]; cancelled:no-final-copy |
| forms | 320x568 | w1:clipped-text:[{"tag":"SPAN","cls":"min-w-0 flex-1 truncate text-sm font-medium text-foreground","scrollW":135,"clientW":125,"text":"Payment information"}] |
| forms | 320x640 | w1:clipped-text:[{"tag":"SPAN","cls":"min-w-0 flex-1 truncate text-sm font-medium text-foreground","scrollW":135,"clientW":125,"text":"Payment information"}] |
| forms | 480x854 | ledger:console:A tree hydrated but some attributes of the server rendered HTML didn't match the client properties. This won't be patched up. This can happen if a SSR-ed Client Component used:  - A server/client branch `if (typeof windo |
| interact | 390x844 | ledger:pageerror:invalid input syntax for type uuid: "not-a-uuid" \| Requested range not satisfiable |
| interact | 568x320 | ledger:pageerror:invalid input syntax for type uuid: "not-a-uuid" \| Requested range not satisfiable |
| interact | 844x390 | ledger:pageerror:invalid input syntax for type uuid: "not-a-uuid" \| Requested range not satisfiable |

## 9. Screenshot index (776 files in `shots/`)

- `desktop-detail-1280x720.png`
- `desktop-detail-1280x800.png`
- `desktop-detail-1536x864.png`
- `desktop-detail-1920x1080.png`
- `desktop-dialog-1280x720.png`
- `desktop-dialog-1280x800.png`
- `desktop-dialog-1536x864.png`
- `desktop-dialog-1920x1080.png`
- `desktop-edit-1280x720.png`
- `desktop-edit-1280x800.png`
- `desktop-edit-1536x864.png`
- `desktop-edit-1920x1080.png`
- `desktop-list-1280x720.png`
- `desktop-list-1280x800.png`
- `desktop-list-1536x864.png`
- `desktop-list-1920x1080.png`
- `desktop-wizard-1280x720.png`
- `desktop-wizard-1280x800.png`
- `desktop-wizard-1536x864.png`
- `desktop-wizard-1920x1080.png`
- `detail-active-320x568.png`
- `detail-active-320x640.png`
- `detail-active-360x640.png`
- `detail-active-360x720.png`
- `detail-active-360x780.png`
- `detail-active-360x800.png`
- `detail-active-375x667.png`
- `detail-active-375x812.png`
- `detail-active-390x844.png`
- `detail-active-393x852.png`
- `detail-active-393x873.png`
- `detail-active-400x800.png`
- `detail-active-412x869.png`
- `detail-active-412x915.png`
- `detail-active-414x896.png`
- `detail-active-428x926.png`
- `detail-active-430x932.png`
- `detail-active-480x854.png`
- `detail-active-480x960.png`
- `detail-active-540x960.png`
- `detail-active-568x320.png`
- `detail-active-640x360.png`
- `detail-active-667x375.png`
- `detail-active-812x375.png`
- `detail-active-844x390.png`
- `detail-active-852x393.png`
- `detail-active-915x412.png`
- `detail-active-932x430.png`
- `dialog-cancel-320x568.png`
- `dialog-cancel-320x640.png`
- `dialog-cancel-360x640.png`
- `dialog-cancel-360x720.png`
- `dialog-cancel-360x780.png`
- `dialog-cancel-360x800.png`
- `dialog-cancel-375x667.png`
- `dialog-cancel-375x812.png`
- `dialog-cancel-390x844.png`
- `dialog-cancel-393x852.png`
- `dialog-cancel-393x873.png`
- `dialog-cancel-400x800.png`
- `dialog-cancel-412x869.png`
- `dialog-cancel-412x915.png`
- `dialog-cancel-414x896.png`
- `dialog-cancel-428x926.png`
- `dialog-cancel-430x932.png`
- `dialog-cancel-480x854.png`
- `dialog-cancel-480x960.png`
- `dialog-cancel-540x960.png`
- `dialog-cancel-568x320.png`
- `dialog-cancel-640x360.png`
- `dialog-cancel-667x375.png`
- `dialog-cancel-812x375.png`
- `dialog-cancel-844x390.png`
- `dialog-cancel-852x393.png`
- `dialog-cancel-915x412.png`
- `dialog-cancel-932x430.png`
- `dialog2-bounce-320x568.png`
- `dialog2-bounce-320x640.png`
- `dialog2-bounce-360x640.png`
- `dialog2-bounce-360x720.png`
- `dialog2-bounce-360x780.png`
- `dialog2-bounce-360x800.png`
- `dialog2-bounce-375x667.png`
- `dialog2-bounce-375x812.png`
- `dialog2-bounce-390x844.png`
- `dialog2-bounce-393x852.png`
- `dialog2-bounce-393x873.png`
- `dialog2-bounce-400x800.png`
- `dialog2-bounce-412x869.png`
- `dialog2-bounce-412x915.png`
- `dialog2-bounce-414x896.png`
- `dialog2-bounce-428x926.png`
- `dialog2-bounce-430x932.png`
- `dialog2-bounce-480x854.png`
- `dialog2-bounce-480x960.png`
- `dialog2-bounce-540x960.png`
- `dialog2-bounce-568x320.png`
- `dialog2-bounce-640x360.png`
- `dialog2-bounce-667x375.png`
- `dialog2-bounce-812x375.png`
- `dialog2-bounce-844x390.png`
- `dialog2-bounce-852x393.png`
- `dialog2-bounce-915x412.png`
- `dialog2-bounce-932x430.png`
- `dialog2-cancel-320x568.png`
- `dialog2-cancel-320x640.png`
- `dialog2-cancel-360x640.png`
- `dialog2-cancel-360x720.png`
- `dialog2-cancel-360x780.png`
- `dialog2-cancel-360x800.png`
- `dialog2-cancel-375x667.png`
- `dialog2-cancel-375x812.png`
- `dialog2-cancel-390x844.png`
- `dialog2-cancel-393x852.png`
- `dialog2-cancel-393x873.png`
- `dialog2-cancel-400x800.png`
- `dialog2-cancel-412x869.png`
- `dialog2-cancel-412x915.png`
- `dialog2-cancel-414x896.png`
- `dialog2-cancel-428x926.png`
- `dialog2-cancel-430x932.png`
- `dialog2-cancel-480x854.png`
- `dialog2-cancel-480x960.png`
- `dialog2-cancel-540x960.png`
- `dialog2-cancel-568x320.png`
- `dialog2-cancel-640x360.png`
- `dialog2-cancel-667x375.png`
- `dialog2-cancel-812x375.png`
- `dialog2-cancel-844x390.png`
- `dialog2-cancel-852x393.png`
- `dialog2-cancel-915x412.png`
- `dialog2-cancel-932x430.png`
- `forms-edit-320x568.png`
- `forms-edit-320x640.png`
- `forms-edit-360x640.png`
- `forms-edit-360x720.png`
- `forms-edit-360x780.png`
- `forms-edit-360x800.png`
- `forms-edit-375x667.png`
- `forms-edit-375x812.png`
- `forms-edit-390x844.png`
- `forms-edit-393x852.png`
- `forms-edit-393x873.png`
- `forms-edit-400x800.png`
- `forms-edit-412x869.png`
- `forms-edit-412x915.png`
- `forms-edit-414x896.png`
- `forms-edit-428x926.png`
- `forms-edit-430x932.png`
- `forms-edit-480x854.png`
- `forms-edit-480x960.png`
- `forms-edit-540x960.png`
- `forms-edit-568x320.png`
- `forms-edit-640x360.png`
- `forms-edit-667x375.png`
- `forms-edit-812x375.png`
- `forms-edit-844x390.png`
- `forms-edit-852x393.png`
- `forms-edit-915x412.png`
- `forms-edit-932x430.png`
- `forms-edit-listbox-320x568.png`
- `forms-edit-listbox-320x640.png`
- `forms-edit-listbox-360x640.png`
- `forms-edit-listbox-360x720.png`
- `forms-edit-listbox-360x780.png`
- `forms-edit-listbox-360x800.png`
- `forms-edit-listbox-375x667.png`
- `forms-edit-listbox-375x812.png`
- `forms-edit-listbox-390x844.png`
- `forms-edit-listbox-393x852.png`
- `forms-edit-listbox-393x873.png`
- `forms-edit-listbox-400x800.png`
- `forms-edit-listbox-412x869.png`
- `forms-edit-listbox-412x915.png`
- `forms-edit-listbox-414x896.png`
- `forms-edit-listbox-428x926.png`
- `forms-edit-listbox-430x932.png`
- `forms-edit-listbox-480x854.png`
- `forms-edit-listbox-480x960.png`
- `forms-edit-listbox-540x960.png`
- `forms-edit-listbox-568x320.png`
- `forms-edit-listbox-640x360.png`
- `forms-edit-listbox-667x375.png`
- `forms-edit-listbox-812x375.png`
- `forms-edit-listbox-844x390.png`
- `forms-edit-listbox-852x393.png`
- `forms-edit-listbox-915x412.png`
- `forms-edit-listbox-932x430.png`
- `forms-edit-locked-320x568.png`
- `forms-edit-locked-320x640.png`
- `forms-edit-locked-360x640.png`
- `forms-edit-locked-360x720.png`
- `forms-edit-locked-360x780.png`
- `forms-edit-locked-360x800.png`
- `forms-edit-locked-375x667.png`
- `forms-edit-locked-375x812.png`
- `forms-edit-locked-390x844.png`
- `forms-edit-locked-393x852.png`
- `forms-edit-locked-393x873.png`
- `forms-edit-locked-400x800.png`
- `forms-edit-locked-412x869.png`
- `forms-edit-locked-412x915.png`
- `forms-edit-locked-414x896.png`
- `forms-edit-locked-428x926.png`
- `forms-edit-locked-430x932.png`
- `forms-edit-locked-480x854.png`
- `forms-edit-locked-480x960.png`
- `forms-edit-locked-540x960.png`
- `forms-edit-locked-568x320.png`
- `forms-edit-locked-640x360.png`
- `forms-edit-locked-667x375.png`
- `forms-edit-locked-812x375.png`
- `forms-edit-locked-844x390.png`
- `forms-edit-locked-852x393.png`
- `forms-edit-locked-915x412.png`
- `forms-edit-locked-932x430.png`
- `forms-method-open-320x568.png`
- `forms-method-open-320x640.png`
- `forms-method-open-360x640.png`
- `forms-method-open-360x720.png`
- `forms-method-open-360x780.png`
- `forms-method-open-360x800.png`
- `forms-method-open-375x667.png`
- `forms-method-open-375x812.png`
- `forms-method-open-390x844.png`
- `forms-method-open-393x852.png`
- `forms-method-open-393x873.png`
- `forms-method-open-400x800.png`
- `forms-method-open-412x869.png`
- `forms-method-open-412x915.png`
- `forms-method-open-414x896.png`
- `forms-method-open-428x926.png`
- `forms-method-open-430x932.png`
- `forms-method-open-480x854.png`
- `forms-method-open-480x960.png`
- `forms-method-open-540x960.png`
- `forms-method-open-568x320.png`
- `forms-method-open-640x360.png`
- `forms-method-open-667x375.png`
- `forms-method-open-812x375.png`
- `forms-method-open-844x390.png`
- `forms-method-open-852x393.png`
- `forms-method-open-915x412.png`
- `forms-method-open-932x430.png`
- `forms-new-320x568.png`
- `forms-new-320x640.png`
- `forms-new-360x640.png`
- `forms-new-360x720.png`
- `forms-new-360x780.png`
- `forms-new-360x800.png`
- `forms-new-375x667.png`
- `forms-new-375x812.png`
- `forms-new-390x844.png`
- `forms-new-393x852.png`
- `forms-new-393x873.png`
- `forms-new-400x800.png`
- `forms-new-412x869.png`
- `forms-new-412x915.png`
- `forms-new-414x896.png`
- `forms-new-428x926.png`
- `forms-new-430x932.png`
- `forms-new-480x854.png`
- `forms-new-480x960.png`
- `forms-new-540x960.png`
- `forms-new-568x320.png`
- `forms-new-640x360.png`
- `forms-new-667x375.png`
- `forms-new-812x375.png`
- `forms-new-844x390.png`
- `forms-new-852x393.png`
- `forms-new-915x412.png`
- `forms-new-932x430.png`
- `forms-picker-results-320x568.png`
- `forms-picker-results-320x640.png`
- `forms-picker-results-360x640.png`
- `forms-picker-results-360x720.png`
- `forms-picker-results-360x780.png`
- `forms-picker-results-360x800.png`
- `forms-picker-results-375x667.png`
- `forms-picker-results-375x812.png`
- `forms-picker-results-390x844.png`
- `forms-picker-results-393x852.png`
- `forms-picker-results-393x873.png`
- `forms-picker-results-400x800.png`
- `forms-picker-results-412x869.png`
- `forms-picker-results-412x915.png`
- `forms-picker-results-414x896.png`
- `forms-picker-results-428x926.png`
- `forms-picker-results-430x932.png`
- `forms-picker-results-480x854.png`
- `forms-picker-results-480x960.png`
- `forms-picker-results-540x960.png`
- `forms-picker-results-568x320.png`
- `forms-picker-results-640x360.png`
- `forms-picker-results-667x375.png`
- `forms-picker-results-812x375.png`
- `forms-picker-results-844x390.png`
- `forms-picker-results-852x393.png`
- `forms-picker-results-915x412.png`
- `forms-picker-results-932x430.png`
- `forms-w1-320x568.png`
- `forms-w1-320x640.png`
- `forms-w1-360x640.png`
- `forms-w1-360x720.png`
- `forms-w1-360x780.png`
- `forms-w1-360x800.png`
- `forms-w1-375x667.png`
- `forms-w1-375x812.png`
- `forms-w1-390x844.png`
- `forms-w1-393x852.png`
- `forms-w1-393x873.png`
- `forms-w1-400x800.png`
- `forms-w1-412x869.png`
- `forms-w1-412x915.png`
- `forms-w1-414x896.png`
- `forms-w1-428x926.png`
- `forms-w1-430x932.png`
- `forms-w1-480x854.png`
- `forms-w1-480x960.png`
- `forms-w1-540x960.png`
- `forms-w1-568x320.png`
- `forms-w1-640x360.png`
- `forms-w1-667x375.png`
- `forms-w1-812x375.png`
- `forms-w1-844x390.png`
- `forms-w1-852x393.png`
- `forms-w1-915x412.png`
- `forms-w1-932x430.png`
- `forms-w2-320x568.png`
- `forms-w2-320x640.png`
- `forms-w2-360x640.png`
- `forms-w2-360x720.png`
- `forms-w2-360x780.png`
- `forms-w2-360x800.png`
- `forms-w2-375x667.png`
- `forms-w2-375x812.png`
- `forms-w2-390x844.png`
- `forms-w2-393x852.png`
- `forms-w2-393x873.png`
- `forms-w2-400x800.png`
- `forms-w2-412x869.png`
- `forms-w2-412x915.png`
- `forms-w2-414x896.png`
- `forms-w2-428x926.png`
- `forms-w2-430x932.png`
- `forms-w2-480x854.png`
- `forms-w2-480x960.png`
- `forms-w2-540x960.png`
- `forms-w2-568x320.png`
- `forms-w2-640x360.png`
- `forms-w2-667x375.png`
- `forms-w2-812x375.png`
- `forms-w2-844x390.png`
- `forms-w2-852x393.png`
- `forms-w2-915x412.png`
- `forms-w2-932x430.png`
- `interact-bounce-dialog-320x568.png`
- `interact-bounce-dialog-320x640.png`
- `interact-bounce-dialog-360x640.png`
- `interact-bounce-dialog-360x720.png`
- `interact-bounce-dialog-360x780.png`
- `interact-bounce-dialog-360x800.png`
- `interact-bounce-dialog-375x667.png`
- `interact-bounce-dialog-375x812.png`
- `interact-bounce-dialog-390x844.png`
- `interact-bounce-dialog-393x852.png`
- `interact-bounce-dialog-393x873.png`
- `interact-bounce-dialog-400x800.png`
- `interact-bounce-dialog-412x869.png`
- `interact-bounce-dialog-412x915.png`
- `interact-bounce-dialog-414x896.png`
- `interact-bounce-dialog-428x926.png`
- `interact-bounce-dialog-430x932.png`
- `interact-bounce-dialog-480x854.png`
- `interact-bounce-dialog-480x960.png`
- `interact-bounce-dialog-540x960.png`
- `interact-bounce-dialog-568x320.png`
- `interact-bounce-dialog-640x360.png`
- `interact-bounce-dialog-667x375.png`
- `interact-bounce-dialog-812x375.png`
- `interact-bounce-dialog-844x390.png`
- `interact-bounce-dialog-852x393.png`
- `interact-bounce-dialog-915x412.png`
- `interact-bounce-dialog-932x430.png`
- `interact-edit-320x568.png`
- `interact-edit-320x640.png`
- `interact-edit-360x640.png`
- `interact-edit-360x720.png`
- `interact-edit-360x780.png`
- `interact-edit-360x800.png`
- `interact-edit-375x667.png`
- `interact-edit-375x812.png`
- `interact-edit-390x844.png`
- `interact-edit-393x852.png`
- `interact-edit-393x873.png`
- `interact-edit-400x800.png`
- `interact-edit-412x869.png`
- `interact-edit-412x915.png`
- `interact-edit-414x896.png`
- `interact-edit-428x926.png`
- `interact-edit-430x932.png`
- `interact-edit-480x854.png`
- `interact-edit-480x960.png`
- `interact-edit-540x960.png`
- `interact-edit-568x320.png`
- `interact-edit-640x360.png`
- `interact-edit-667x375.png`
- `interact-edit-812x375.png`
- `interact-edit-844x390.png`
- `interact-edit-852x393.png`
- `interact-edit-915x412.png`
- `interact-edit-932x430.png`
- `interact-edit-listbox-320x568.png`
- `interact-edit-listbox-320x640.png`
- `interact-edit-listbox-360x640.png`
- `interact-edit-listbox-360x720.png`
- `interact-edit-listbox-360x780.png`
- `interact-edit-listbox-360x800.png`
- `interact-edit-listbox-375x667.png`
- `interact-edit-listbox-375x812.png`
- `interact-edit-listbox-390x844.png`
- `interact-edit-listbox-393x852.png`
- `interact-edit-listbox-393x873.png`
- `interact-edit-listbox-400x800.png`
- `interact-edit-listbox-412x869.png`
- `interact-edit-listbox-412x915.png`
- `interact-edit-listbox-414x896.png`
- `interact-edit-listbox-428x926.png`
- `interact-edit-listbox-430x932.png`
- `interact-edit-listbox-480x854.png`
- `interact-edit-listbox-480x960.png`
- `interact-edit-listbox-540x960.png`
- `interact-edit-listbox-568x320.png`
- `interact-edit-listbox-640x360.png`
- `interact-edit-listbox-667x375.png`
- `interact-edit-listbox-812x375.png`
- `interact-edit-listbox-844x390.png`
- `interact-edit-listbox-852x393.png`
- `interact-edit-listbox-915x412.png`
- `interact-edit-listbox-932x430.png`
- `interact-method-listbox-320x568.png`
- `interact-method-listbox-320x640.png`
- `interact-method-listbox-360x640.png`
- `interact-method-listbox-360x720.png`
- `interact-method-listbox-360x780.png`
- `interact-method-listbox-360x800.png`
- `interact-method-listbox-375x667.png`
- `interact-method-listbox-375x812.png`
- `interact-method-listbox-390x844.png`
- `interact-method-listbox-393x852.png`
- `interact-method-listbox-393x873.png`
- `interact-method-listbox-400x800.png`
- `interact-method-listbox-412x869.png`
- `interact-method-listbox-412x915.png`
- `interact-method-listbox-414x896.png`
- `interact-method-listbox-428x926.png`
- `interact-method-listbox-430x932.png`
- `interact-method-listbox-480x854.png`
- `interact-method-listbox-480x960.png`
- `interact-method-listbox-540x960.png`
- `interact-method-listbox-568x320.png`
- `interact-method-listbox-640x360.png`
- `interact-method-listbox-667x375.png`
- `interact-method-listbox-812x375.png`
- `interact-method-listbox-844x390.png`
- `interact-method-listbox-852x393.png`
- `interact-method-listbox-915x412.png`
- `interact-method-listbox-932x430.png`
- `interact-picker-320x568.png`
- `interact-picker-320x640.png`
- `interact-picker-360x640.png`
- `interact-picker-360x720.png`
- `interact-picker-360x780.png`
- `interact-picker-360x800.png`
- `interact-picker-375x667.png`
- `interact-picker-375x812.png`
- `interact-picker-390x844.png`
- `interact-picker-393x852.png`
- `interact-picker-393x873.png`
- `interact-picker-400x800.png`
- `interact-picker-412x869.png`
- `interact-picker-412x915.png`
- `interact-picker-414x896.png`
- `interact-picker-428x926.png`
- `interact-picker-430x932.png`
- `interact-picker-480x854.png`
- `interact-picker-480x960.png`
- `interact-picker-540x960.png`
- `interact-picker-568x320.png`
- `interact-picker-640x360.png`
- `interact-picker-667x375.png`
- `interact-picker-812x375.png`
- `interact-picker-844x390.png`
- `interact-picker-852x393.png`
- `interact-picker-915x412.png`
- `interact-picker-932x430.png`
- `interact-wizard-step1-320x568.png`
- `interact-wizard-step1-320x640.png`
- `interact-wizard-step1-360x640.png`
- `interact-wizard-step1-360x720.png`
- `interact-wizard-step1-360x780.png`
- `interact-wizard-step1-360x800.png`
- `interact-wizard-step1-375x667.png`
- `interact-wizard-step1-375x812.png`
- `interact-wizard-step1-390x844.png`
- `interact-wizard-step1-393x852.png`
- `interact-wizard-step1-393x873.png`
- `interact-wizard-step1-400x800.png`
- `interact-wizard-step1-412x869.png`
- `interact-wizard-step1-412x915.png`
- `interact-wizard-step1-414x896.png`
- `interact-wizard-step1-428x926.png`
- `interact-wizard-step1-430x932.png`
- `interact-wizard-step1-480x854.png`
- `interact-wizard-step1-480x960.png`
- `interact-wizard-step1-540x960.png`
- `interact-wizard-step1-568x320.png`
- `interact-wizard-step1-640x360.png`
- `interact-wizard-step1-667x375.png`
- `interact-wizard-step1-812x375.png`
- `interact-wizard-step1-844x390.png`
- `interact-wizard-step1-852x393.png`
- `interact-wizard-step1-915x412.png`
- `interact-wizard-step1-932x430.png`
- `interact-wizard-step2-320x568.png`
- `interact-wizard-step2-320x640.png`
- `interact-wizard-step2-360x640.png`
- `interact-wizard-step2-360x720.png`
- `interact-wizard-step2-360x780.png`
- `interact-wizard-step2-360x800.png`
- `interact-wizard-step2-375x667.png`
- `interact-wizard-step2-375x812.png`
- `interact-wizard-step2-390x844.png`
- `interact-wizard-step2-393x852.png`
- `interact-wizard-step2-393x873.png`
- `interact-wizard-step2-400x800.png`
- `interact-wizard-step2-412x869.png`
- `interact-wizard-step2-412x915.png`
- `interact-wizard-step2-414x896.png`
- `interact-wizard-step2-428x926.png`
- `interact-wizard-step2-430x932.png`
- `interact-wizard-step2-480x854.png`
- `interact-wizard-step2-480x960.png`
- `interact-wizard-step2-540x960.png`
- `interact-wizard-step2-568x320.png`
- `interact-wizard-step2-640x360.png`
- `interact-wizard-step2-667x375.png`
- `interact-wizard-step2-812x375.png`
- `interact-wizard-step2-844x390.png`
- `interact-wizard-step2-852x393.png`
- `interact-wizard-step2-915x412.png`
- `interact-wizard-step2-932x430.png`
- `interact-wizard-step3-320x568.png`
- `interact-wizard-step3-320x640.png`
- `interact-wizard-step3-360x640.png`
- `interact-wizard-step3-360x720.png`
- `interact-wizard-step3-360x780.png`
- `interact-wizard-step3-360x800.png`
- `interact-wizard-step3-375x667.png`
- `interact-wizard-step3-375x812.png`
- `interact-wizard-step3-390x844.png`
- `interact-wizard-step3-393x852.png`
- `interact-wizard-step3-393x873.png`
- `interact-wizard-step3-400x800.png`
- `interact-wizard-step3-412x869.png`
- `interact-wizard-step3-412x915.png`
- `interact-wizard-step3-414x896.png`
- `interact-wizard-step3-428x926.png`
- `interact-wizard-step3-430x932.png`
- `interact-wizard-step3-480x854.png`
- `interact-wizard-step3-480x960.png`
- `interact-wizard-step3-540x960.png`
- `interact-wizard-step3-568x320.png`
- `interact-wizard-step3-640x360.png`
- `interact-wizard-step3-667x375.png`
- `interact-wizard-step3-812x375.png`
- `interact-wizard-step3-844x390.png`
- `interact-wizard-step3-852x393.png`
- `interact-wizard-step3-915x412.png`
- `interact-wizard-step3-932x430.png`
- `interact-wizard-step3-selected-320x568.png`
- `interact-wizard-step3-selected-320x640.png`
- `interact-wizard-step3-selected-360x640.png`
- `interact-wizard-step3-selected-360x720.png`
- `interact-wizard-step3-selected-360x780.png`
- `interact-wizard-step3-selected-360x800.png`
- `interact-wizard-step3-selected-375x667.png`
- `interact-wizard-step3-selected-375x812.png`
- `interact-wizard-step3-selected-390x844.png`
- `interact-wizard-step3-selected-393x852.png`
- `interact-wizard-step3-selected-393x873.png`
- `interact-wizard-step3-selected-400x800.png`
- `interact-wizard-step3-selected-412x869.png`
- `interact-wizard-step3-selected-412x915.png`
- `interact-wizard-step3-selected-414x896.png`
- `interact-wizard-step3-selected-428x926.png`
- `interact-wizard-step3-selected-430x932.png`
- `interact-wizard-step3-selected-480x854.png`
- `interact-wizard-step3-selected-480x960.png`
- `interact-wizard-step3-selected-540x960.png`
- `interact-wizard-step3-selected-568x320.png`
- `interact-wizard-step3-selected-640x360.png`
- `interact-wizard-step3-selected-667x375.png`
- `interact-wizard-step3-selected-812x375.png`
- `interact-wizard-step3-selected-844x390.png`
- `interact-wizard-step3-selected-852x393.png`
- `interact-wizard-step3-selected-915x412.png`
- `interact-wizard-step3-selected-932x430.png`
- `list-base-320x568.png`
- `list-base-320x640.png`
- `list-base-360x640.png`
- `list-base-360x720.png`
- `list-base-360x780.png`
- `list-base-360x800.png`
- `list-base-375x667.png`
- `list-base-375x812.png`
- `list-base-390x844.png`
- `list-base-393x852.png`
- `list-base-393x873.png`
- `list-base-400x800.png`
- `list-base-412x869.png`
- `list-base-412x915.png`
- `list-base-414x896.png`
- `list-base-428x926.png`
- `list-base-430x932.png`
- `list-base-480x854.png`
- `list-base-480x960.png`
- `list-base-540x960.png`
- `list-base-568x320.png`
- `list-base-640x360.png`
- `list-base-667x375.png`
- `list-base-812x375.png`
- `list-base-844x390.png`
- `list-base-852x393.png`
- `list-base-915x412.png`
- `list-base-932x430.png`
- `page2-320x568.png`
- `page2-320x640.png`
- `page2-360x640.png`
- `page2-360x720.png`
- `page2-360x780.png`
- `page2-360x800.png`
- `page2-375x667.png`
- `page2-375x812.png`
- `page2-390x844.png`
- `page2-393x852.png`
- `page2-393x873.png`
- `page2-400x800.png`
- `page2-412x869.png`
- `page2-412x915.png`
- `page2-414x896.png`
- `page2-428x926.png`
- `page2-430x932.png`
- `page2-480x854.png`
- `page2-480x960.png`
- `page2-540x960.png`
- `page2-568x320.png`
- `page2-640x360.png`
- `page2-667x375.png`
- `page2-812x375.png`
- `page2-844x390.png`
- `page2-852x393.png`
- `page2-915x412.png`
- `page2-932x430.png`
- `search-hit-320x568.png`
- `search-hit-320x640.png`
- `search-hit-360x640.png`
- `search-hit-360x720.png`
- `search-hit-360x780.png`
- `search-hit-360x800.png`
- `search-hit-375x667.png`
- `search-hit-375x812.png`
- `search-hit-390x844.png`
- `search-hit-393x852.png`
- `search-hit-393x873.png`
- `search-hit-400x800.png`
- `search-hit-412x869.png`
- `search-hit-412x915.png`
- `search-hit-414x896.png`
- `search-hit-428x926.png`
- `search-hit-430x932.png`
- `search-hit-480x854.png`
- `search-hit-480x960.png`
- `search-hit-540x960.png`
- `search-hit-568x320.png`
- `search-hit-640x360.png`
- `search-hit-667x375.png`
- `search-hit-812x375.png`
- `search-hit-844x390.png`
- `search-hit-852x393.png`
- `search-hit-915x412.png`
- `search-hit-932x430.png`
- `variant-bounced-320x568.png`
- `variant-bounced-320x640.png`
- `variant-bounced-360x640.png`
- `variant-bounced-360x720.png`
- `variant-bounced-360x780.png`
- `variant-bounced-360x800.png`
- `variant-bounced-375x667.png`
- `variant-bounced-375x812.png`
- `variant-bounced-390x844.png`
- `variant-bounced-393x852.png`
- `variant-bounced-393x873.png`
- `variant-bounced-400x800.png`
- `variant-bounced-412x869.png`
- `variant-bounced-412x915.png`
- `variant-bounced-414x896.png`
- `variant-bounced-428x926.png`
- `variant-bounced-430x932.png`
- `variant-bounced-480x854.png`
- `variant-bounced-480x960.png`
- `variant-bounced-540x960.png`
- `variant-bounced-568x320.png`
- `variant-bounced-640x360.png`
- `variant-bounced-667x375.png`
- `variant-bounced-812x375.png`
- `variant-bounced-844x390.png`
- `variant-bounced-852x393.png`
- `variant-bounced-915x412.png`
- `variant-bounced-932x430.png`
- `variant-cancelled-320x568.png`
- `variant-cancelled-320x640.png`
- `variant-cancelled-360x640.png`
- `variant-cancelled-360x720.png`
- `variant-cancelled-360x780.png`
- `variant-cancelled-360x800.png`
- `variant-cancelled-375x667.png`
- `variant-cancelled-375x812.png`
- `variant-cancelled-390x844.png`
- `variant-cancelled-393x852.png`
- `variant-cancelled-393x873.png`
- `variant-cancelled-400x800.png`
- `variant-cancelled-412x869.png`
- `variant-cancelled-412x915.png`
- `variant-cancelled-414x896.png`
- `variant-cancelled-428x926.png`
- `variant-cancelled-430x932.png`
- `variant-cancelled-480x854.png`
- `variant-cancelled-480x960.png`
- `variant-cancelled-540x960.png`
- `variant-cancelled-568x320.png`
- `variant-cancelled-640x360.png`
- `variant-cancelled-667x375.png`
- `variant-cancelled-812x375.png`
- `variant-cancelled-844x390.png`
- `variant-cancelled-852x393.png`
- `variant-cancelled-915x412.png`
- `variant-cancelled-932x430.png`
- `variant-finalized-320x568.png`
- `variant-finalized-320x640.png`
- `variant-finalized-360x640.png`
- `variant-finalized-360x720.png`
- `variant-finalized-360x780.png`
- `variant-finalized-360x800.png`
- `variant-finalized-375x667.png`
- `variant-finalized-375x812.png`
- `variant-finalized-390x844.png`
- `variant-finalized-393x852.png`
- `variant-finalized-393x873.png`
- `variant-finalized-400x800.png`
- `variant-finalized-412x869.png`
- `variant-finalized-412x915.png`
- `variant-finalized-414x896.png`
- `variant-finalized-428x926.png`
- `variant-finalized-430x932.png`
- `variant-finalized-480x854.png`
- `variant-finalized-480x960.png`
- `variant-finalized-540x960.png`
- `variant-finalized-568x320.png`
- `variant-finalized-640x360.png`
- `variant-finalized-667x375.png`
- `variant-finalized-812x375.png`
- `variant-finalized-844x390.png`
- `variant-finalized-852x393.png`
- `variant-finalized-915x412.png`
- `variant-finalized-932x430.png`

## 10. Findings

# Payments module — forensic findings (read-only audit)

Evidence: `sweep-*-results.json`, `shots/`, `logs/analyze-*.txt`; dialog panel geometry in REPORT §4.2, probes in §6.1.
Severity: **P1** blocks a core mobile task · **P2** real defect (degraded UX / robustness) · **P3** minor/cosmetic.
No application code was modified; no financial mutation was performed.

## P1

### F1 — Detail header action cluster overflows 20/28 mobile viewports
- Source: `components/ui/page-header.tsx:50` renders the actions cluster as
  `flex shrink-0 flex-wrap items-center gap-2`. `shrink-0` pins the row at max-content
  (~533px: Generate Receipt / Edit / Bounce cheque / Refund / Cancel payment), so the inner
  `flex-wrap` never engages.
- Document overflow at every viewport narrower than 549px — 320x568, 320x640, 360x640,
  360x720, 360x780, 360x800, 375x667, 375x812, 390x844, 393x852, 393x873, 400x800,
  412x869, 412x915, 414x896, 428x926, 430x932, 480x854, 480x960, 540x960
  (`active:doc-overflow` + `active:site-overflow`, `documentElement.scrollWidth = 549`,
  +229px @320w; cluster right edge x=549).
- Off-canvas controls @320x568: `Bounce cheque` x217–337, `Refund` x345–417,
  `Cancel payment` x425–549 — all outside the 320px viewport (`active:offscreen`).
- Consequence: Playwright could not tap **Cancel payment** at 19/28 viewports in both the
  detail and dialog sweeps (`*:tap-failed` 8s click timeout). Same header appears on the
  CANCELLED/CHEQUE/BOUNCED/REFUNDED/Finalized detail variants (`cancel-dialog`,
  `cheque`, `refunded`, `finalized` doc/site-overflow records).
- Evidence: `shots/detail-active-320x568.png` (h-scroll bar visible at bottom).

## P2

### F2 — Cancel/Bounce dialog panel exceeds the viewport at the smallest sizes
- `cancel-dialog:panel-outside-vp` at 7 viewports: 320x568, 320x640, 360x640, 360x720,
  360x780, 360x800, 375x667; `bounce-dialog:panel-outside-vp` at the same 8 (adds 375x812).
  Per-viewport panel rects: REPORT §4.2.
- Cause chain: the F1 document overflow widens the modal's containing box to the document
  width (549px), so the panel is centred in a 549px box and its right edge lands outside a
  ≤375px viewport; on short portrait screens the panel bottom also exceeds the viewport.
- Short landscape screens (568x320, 640x360): the reason `<textarea>` / required-reason
  control is out of the initial view (`cancel-dialog:reason-out-of-view`,
  `bounce-dialog:off-view` ×2 each) and the panel relies on an inner `overflow-y-auto`
  scroller (`cancel-dialog:inner-scrollers` at 8 landscape viewports, 320–430px tall).
- Not a data-loss issue (nothing submits), but the confirm/reason area is not fully
  visible without inner scrolling on the smallest screens.

### F2-B — Receipt Dialog (`PdfSheet` / `Generate Receipt`) Severely Overflows Mobile Viewports (NEW)
- Discovered & confirmed during the Second Visual Forensic Audit on `GeneratePaymentReceiptButton` (`components/pdf/generate-pdf-button.tsx:315`).
- When opened from `/financial/payments/[id]`, the `PdfSheet` (`CenteredDialog`) panel is centered within the 549px document width established by F1.
- At 320x568, the modal dialog panel has dimensions `width: 517px`, `left: 16px`, `right: 533px`.
- **213px of the modal hangs outside the 320px physical mobile viewport** (`shots/receipt-dialog-320x568.png`).
- Consequence: The close button in the header is outside the viewport, and primary action buttons in the dialog footer (`Share PDF`, `Generate (6)`) are pushed completely off-screen unless the user discovers accidental document horizontal panning.
- In short landscape (568x320, 640x360), the vertically-stacked modal buttons (`Cancel`, `Share PDF`, `Generate (6)`) extend down to `bottom: 291px` inside a 288px panel, requiring inner vertical scrolling to operate (`shots/receipt-dialog-568x320.png`).
- Priority: **P1** (modal breakage & off-canvas action buttons).


### F3 — SSR hydration mismatch (record-payment form, 1 occurrence @480x854)
- Forms sweep @480x854: console error
  `A tree hydrated but some attributes of the server rendered HTML didn't match the
  client properties. This won't be patched up. …` (truncated by React).
- Indicates a server/client branch mismatch in the wizard form tree (React hydration is
  abandoned for that subtree). The ledger records `ce=2` at that viewport, but the
  harness preserves only the first message (200/220-char cap) — the second is presumed
  to be React's follow-up for the same mismatch and cannot be verified.
- **Not reproduced** on two faithful re-walks of the full forms flow at 480x854
  (`diag4.mjs`: picker-only page, Find server action, wizard step 1/2, method dropdown,
  edit + locked edit → 0 console errors both runs) → non-deterministic (timing/HMR-
  dependent in the dev server). Real logged error, but no visible layout break recorded.

### F4 — Malformed payment UUID → error boundary + uncaught pageerror (not a clean 404)
- Probe `bad-uuid-detail` (`/financial/payments/not-a-uuid`) at all 3 probe viewports
  (390x844, 568x320, 844x390): HTTP **200**, body
  `This page couldn't load — A server error occurred. Reload to try again. Reload
  ERROR 4189960066`, plus an uncaught pageerror
  `invalid input syntax for type uuid: "not-a-uuid"` (raw Postgres text reaches the client).
- The nil-UUID probe correctly renders the app 404 page, so the gap is specifically
  missing UUID-format validation before the param hits PostgREST
  (`lib/repositories/payment.repository.ts` `getPayment()`).
- Effect: instead of 404, the user sees a generic "server error" retry screen, and DB
  error text leaks into the console/pageerror ledger (also raises an error-boundary
  incident id on screen).

### F5 — `?page=999` triggers PostgREST 416 (PGRST103), page is not clamped
- Probe `page-999` at all 3 probe viewports: error boundary
  `A server error occurred … ERROR 2894803733` + uncaught pageerror
  `Requested range not satisfiable`.
- Source: `listPayments` / `searchPayments` (`lib/repositories/payment.repository.ts:137,360`)
  use `normalizePage` + `pageRange` directly — there is **no** `clampPageToTotal` step,
  unlike `audit.repository.ts:79-86` (and ledger/refund/landRegistration) which
  first-count-then-clamp precisely to avoid PGRST103.
- `page=abc`, `page=0`, `page=-1` all fall back to page 1 correctly — only the
  beyond-the-end page hits the unclamped Range.
- Effect: any user (or crawler/link) hitting `?page=999` gets a full-page "server error"
  instead of the last page.

## P3

### F6 — Wizard step label truncation @320w (forms, 2 viewports)
- `w1:clipped-text` @320x568 and 320x640: step-nav `SPAN.min-w-0.flex-1.truncate`
  ("Payment information") `scrollW=135 > clientW=125` → ellipsis on step 1 of 4 label.
  Cosmetic; the full label remains in the `aria-label` ("Step 1 of 4: Payment information…").

## Verified OK — not defects (classified)
- **`cancelled:no-final-copy` ×28 (dialog sweep)** — harness capture gap: source-verified
  `components/payment/actions.tsx` renders `{unavailableReason()}` → "This payment is final"
  in a `<span>` outside the probe's capture selector. Copy exists in the UI.
- **Landscape method-dropdown "listbox overflow"** — false positive (`diag3.mjs`):
  the overflow exists only in document coordinates; visually the listbox is inside the
  viewport at all landscape sizes.
- **`finalized:clipped-text` (3×)** — `TD.truncate` ellipsis is intentional column design.
- **Superseded: sweep-detail `dialog:*` + `error-detail:TypeError` records** — the old
  detail sweep's probe measured the app-shell drawer instead of the modal and its cheque
  step crashed on `rec.m` undefined; replaced by `sweep-dialog-results.json`
  (authoritative dialog pass). Kept only as history.
- **Dev-environment WebSocket console error ×1** (Supabase realtime, direct-IP URL) —
  environment noise, not module code.
- **Injection/edge searches**: `q=' OR 1=1--` → empty state, no crash; `q=%` → 182
  results (literal match); 200-char `q` → empty state. All safe.
- **`status=BOGUS` and lowercase `status=active`** are silently ignored → unfiltered list
  (graceful fallback; note: filter parsing is case-sensitive — `active` does not equal `ACTIVE`).
- **`/financial/payments/new?bmr=<unknown>`** renders the app 404 page (defensible guard).
- **List sweep 28/28 and desktop sweep 4/4**: 0 problems, 0 console/page/HTTP errors.

## Ledger totals (REPORT §8)
| Sweep | Console errors | Page errors | HTTP ≥ 400 | Problems |
| --- | --- | --- | --- | --- |
| list | 0 | 0 | 0 | 0 |
| detail (superseded pass) | 0 | 0 | 0 | 28 (see Classified) |
| dialog | 1 (dev WS) | 0 | 0 | 28 |
| forms | 2 (both @480x854 — F3, 2nd msg uncaptured) | 0 | 0 | 3 |
| interact | 0 | 6 (F4+F5 ×3 probe viewports) | 0 | 3 |
| desktop | 0 | 0 | 0 | 0 |

## Fix pass (2026-09-28) — real touch/swipe remediation

Headed Chromium, mobile emulation (`isMobile` + `hasTouch`, Pixel 8 UA), real
touch gestures via CDP `Input.dispatchTouchEvent` (tap, slow/fast vertical
swipe, repeated swipe, horizontal/diagonal swipe, nested dialog scroll,
open → swipe → close → reopen). No financial mutation (destructive dialogs
opened then dismissed with Escape; no confirm ever submitted).

### F1 — FIXED (`app/(app)/financial/payments/[id]/page.tsx`)
- Root cause: PageHeader actions cluster kept `shrink-0`, pinning the
  ~533px max-content row (Generate Receipt / Edit / Bounce cheque / Refund /
  Cancel payment) so the inner `flex-wrap` never engaged; document reached
  549px on narrow portrait.
- Fix (per-instance, same architecture as the refund detail page; shared
  `PageHeader` untouched): `actionsClassName="w-full min-w-0 sm:w-auto"` —
  own full-width row on small screens so inner wrap engages, `min-w-0` lets
  the cluster shrink below max-content, `sm:w-auto` restores the single-row
  header from 640px up.
- Before: `scrollWidth` 549 (overflow +229 @320w); Bounce/Refund/Cancel
  off-canvas; Playwright Cancel tap timed out (8s).
- After (320×568, 320×640, 360×640, 390×844, 430×932, 480×854): overflow 0
  everywhere; all buttons inside viewport (e.g. @320: Receipt 16–148, Bounce
  16–136, Cancel 16–140 across wrapped rows); Cancel tap OK.
- Variants CANCELLED/BOUNCED/REFUNDED/Finalized: overflow 0 @320 and @390.
- Neighbors refund/settlement lists @320: overflow 0 (untouched, status quo).
- Evidence: `shots/fixpay-detail-actions-320x568.png`.

### F2 / F2-B — FIXED via F1 (no dialog code change)
- Root cause per audit cause-chain confirmed empirically: the 549px document
  widened the modal's containing box, so Cancel/Bounce/Receipt panels
  measured 517px wide (213px outside a 320px viewport).
- After F1, re-measured with zero dialog code changes: Cancel panel 288px
  @320 (l16–r304), textarea + Cancel/Cancel-payment footer inside; Receipt
  panel 288px @320 with close-X and all three footer buttons reachable;
  short-landscape (568×320) panels respect `max-h` with inner
  `overflow-y-auto` scroll and reachable footers. The existing Sheet
  constraints (`max-h-[calc(100vh-2rem)]`, `overflow-hidden`,
  `min-h-0` + `overflow-y-auto`, shrink-0 header/footer) already implement
  the required sizing/scroll contract, so no utility classes were added.
- Touch/swipe: dialog rect identical before/after every swipe at
  320×568/360×640/390×844/430×932/568×320/640×360/812×375/932×430; body
  `overflow:hidden` while open, restored on close; reopen identical; nested
  inner scroll works with no body chaining (e.g. Receipt @320 inner
  scrollTop 0→134 while `scrollY` stays 0; Cancel @568×320 inner 0→93→146).
- Evidence: `shots/fixpay-dialog-cancel-320x568.png`,
  `shots/fixpay-dialog-receipt-320x568.png`,
  `shots/fixpay-dialog-cancel-390x844.png`,
  `shots/fixpay-dialog-cancel-568x320.png`,
  `shots/fixpay-dialog-receipt-568x320.png`.

### F4 — FIXED (malformed UUID → app 404)
- Files: `app/(app)/financial/payments/[id]/page.tsx`,
  `app/(app)/financial/payments/[id]/edit/page.tsx` (+ same guard for
  `?bmr=` in `app/(app)/financial/payments/new/page.tsx`) via
  `isUuid(id)` → `notFound()` before any PostgREST call.
- After: `/financial/payments/not-a-uuid` and `…/not-a-uuid/edit` render the
  app 404 page with 0 pageerrors (was: error boundary + uncaught
  `invalid input syntax for type uuid`). No repository behavior changed.

### F5 — FIXED (out-of-range pagination clamped)
- File: `lib/repositories/payment.repository.ts` — `listPayments` and
  `searchPayments` now follow the established `audit`/`ledger`/`refund`
  pattern (shared `buildQuery(head)` filter chain; head-only count when
  `page > 1`; `clampPageToTotal`; valid range). Page 1 keeps its
  single-query path. List page passes `result.page` to `Pagination` (same as
  audit-logs/BMR pages) so the pager reads "page 4 of 4".
- After: `?page=999` renders the last page (`page 4 of 4`, 183 payments) with
  0 pageerrors (was: PGRST103/416 error boundary); `?q=DEMO&page=999` clean.

### F6 — unchanged (cosmetic, per scope)
- Wizard step-label ellipsis @320w left as-is; full label remains in
  `aria-label`. No wizard classes touched.

### Manual QA gate (tester confirmation)
- Opened each Payments panel/dialog (detail actions, Cancel, Bounce,
  Receipt, record/edit forms, search/filter/pager, list→detail nav).
- Performed repeated vertical swipes (slow/medium/fast), nested dialog
  scrolling, horizontal/diagonal gestures, close→reopen cycles.
- Verified: no layout jumping/breaking; action buttons reachable by tap;
  no unintended horizontal page movement (`scrollX` 0, overflow 0);
  dialogs inside viewport; scroll lock/restore correct.
- Runtime/network: 0 console errors, 0 pageerrors, 0 HTTP ≥ 400 across all
  fix-pass runs (only pre-existing dev-WS noise excluded; none observed).
- Desktop regression 1280×720 / 1280×800 / 1536×864 / 1920×1080: list,
  detail, dialog (centered 672px), wizard, edit — no overflow, no visual
  change except the intended Payments mobile wrapping.
- `npx tsc --noEmit` clean; `eslint` on touched files clean (1 pre-existing
  `profile` unused-var warning on the list page); `git diff --check` clean.

## FINAL RELEASE-GATE (2026-09-28, commit 6e58161) — CLOSED

Tool: `tests/mobile-payments-audit/final-gate-verify.mjs` (headed Chromium,
`isMobile` + `hasTouch`, Pixel 8 UA, real touch via CDP
`Input.dispatchTouchEvent` touchStart/Move/End; tap via `touchscreen.tap`
with click fallback). Results: `tests/mobile-payments-audit/final-gate-results.json`.
READ-ONLY: dialogs opened then dismissed with Escape; no confirm submitted.

### Gate viewports
- Deep touch (full open → 11-gesture swipe cycle → close → reopen ×2 cycles
  for Cancel, Bounce, AND Receipt): 320×568, 390×844, 568×320.
- Geometry + reachability sweep: 360×640, 375×667, 412×915, 844×390,
  360×720, 393×852, 430×932, 640×360.
- Result: 0 problems on all 11/11 gate viewports.

### Detail actions (all five: Generate Receipt / Edit / Bounce cheque / Refund / Cancel payment)
- 320×568: wraps to 3 rows, all in-view-H, none covered
  (Receipt 16–148, Bounce 16–136, Cancel 16–140). `elementFromPoint` hit-test
  clean on every control. `scrollX` 0, `docOverflow` 0.
- 390×844: 2 rows (Bounce 217–337, Cancel 96–220), all in-view, none covered.
- 568×320: single row fits (Cancel 425–549 inside 568).
- Extra 8 viewports: 0 offscreen, 0 site-overflow.
- Before fix: 549px document (+229 @320), Bounce/Refund/Cancel off-canvas,
  Cancel tap 8s timeout. After: overflow 0, Cancel tap OK.
- Headed screenshots (visual authority): `shots/gate-detail-320x568.png`,
  `shots/gate-detail-390x844.png`, `shots/gate-detail-568x320.png`.

### Dialogs — Cancel / Bounce / Generate Receipt
- Panels inside viewport horizontally on every deep viewport, both cycles:
  Cancel 288px @320 (l16–r304), 358px @390 (l16–r374), 536px @568
  (l16–r552); Bounce identical; Receipt 288px @320 with close-X and all
  three footer buttons (Cancel / Share PDF / Generate (6)) in-view-H and
  reachable. Before fix: 517px panels (213px outside @320).
- Vertical contract: portrait panels fit without page scroll; short
  landscape 568×320 uses the existing Sheet inner `overflow-y-auto` scroller
  with reachable footers (no code change — verified, not assumed).
- Swipe protocol per dialog per cycle: slow-up → medium-up → fast-up →
  swipe-down → slow/medium/fast-up → 2× to-bottom → 2× back-up
  (11 gestures; 66 swipes/viewport across 3 dialogs per cycle,
  132 swipes/viewport across 2 cycles; 396 real touch swipes total).
  Every swipe: `scrollX` 0, `docOverflow` 0, panel drift 0
  (rect identical before/after), background `scrollY` unchanged (0),
  no new console/page errors.
- Specifically watched (user's original complaint) — none observed on any
  swipe: UI shifting, visual breakage, dialog repositioning, horizontal
  movement during vertical swipes, body scrolling behind modal, nested-scroll
  fighting, scroll chaining, fixed/sticky movement, footer/button movement,
  focus-induced scroll, overlay detaching, document width change, stuck
  scroll lock, failed scroll restoration.
- Close → reopen: Escape closes, `body overflow` restored (never stuck
  `hidden`), reopen rect identical to first open.
- Headed dialog screenshots (visual authority):
  `shots/gate-open-cancel-320x568.png`,
  `shots/gate-open-receipt-320x568.png`,
  `shots/gate-open-cancel-568x320.png` (+ bounce/receipt/390 variants).

### Regression surfaces (previously clean — still clean)
- Payments list, Record Payment picker, wizard (stepper present), Edit
  Payment, locked edit: 0 overflow, 0 offscreen at 320×568, 390×844,
  568×320. Pager tap page-2 OK.

### Runtime / network (recorded throughout, including immediately around swipes)
- 0 JavaScript errors, 0 React/hydration errors, 0 unhandled pageerrors,
  0 HTTP ≥ 400, 0 failed JS/CSS, 0 failed API/Supabase requests, 0
  navigation failures across all 11 mobile + 4 desktop gate contexts.
  Per-gesture error deltas around every one of the 396 swipes: 0.

### Desktop regression
- 1280×720, 1280×800, 1536×864, 1920×1080: list (table mode), detail,
  Cancel dialog (centered), wizard, edit — 0 overflow, 0 offscreen.
  Shots: `shots/gate-desktop-*.png`.

### UUID / pagination
- `/financial/payments/not-a-uuid`: app 404 page ("This page could not be
  found … 404"), 0 pageerrors, 0 console errors, no raw PostgREST UUID text.
- `/financial/payments?page=999`: "183 results · page 4 of 4
  Previous 1 … 3 4", no error boundary, no PGRST103/HTTP 416, 0 pageerrors.

### Gate decision
`known defects fixed + real mobile touch/swipe stable + dialogs inside
viewport + buttons reachable + no horizontal movement + scroll
lock/restoration works + no runtime/network errors + desktop passes` —
all true. No production code change was required at the gate; the 6e58161
remediation stands as the release. Payments is CLOSED.

