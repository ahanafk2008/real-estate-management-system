# Project name review — no project name is printed in the PDF

**Status: BLOCKED — waiting for the client-approved project name. No project or property record has been created.**

## 1. What the PDF actually prints

Inspected headers of all 15 rendered pages (`pages/page-01.png` … `page-15.png`, plus crops `crops/p1-header.png`, `crops/p3-header.png`, `crops/p6-header.png`):

| Printed element | Value |
|---|---|
| Company | `মিস ফালাহ প্রপার্টিজ (প্রা.) লি:` |
| Company address | `আয়েশা মঞ্জিল, ৬৩/১ সিরিউল ইসলাম সড়ক, চট্টগ্রাম` |
| Registration | `রেজি নং ৪৯৩০/২০০৩-২০০৪`, `আনু. তারিখ: ১৯/০৪/২০০৪` |
| Document titles (3 kinds) | `প্রথম প্যাকেজের হিসাব দাখিলা` (pages 1–12), `টোলফার কৃত প্লটের হিসাব দাখিলা` (page 13), `ট্রান্সফারকৃত প্লটের হিসাব দাখিলা` (page 15) |

There is **no project name, scheme name, estate name, or site name** anywhere in the document. `প্রথম প্যাকেজ` ("first package") is a document/package label, not a project identity, and cannot be safely reused as a project name.

## 2. Why this blocks the import

- `public.projects.name` is the required, per-owner-unique key for a project, and every property/BMR references it.
- Creating a project with an invented name would fabricate business identity data that the source does not establish.
- The plot `plot_number` will carry the printed block (e.g. `এ/412`), so the project name is the only missing organizational field.

## 3. Proposed resolution

1. **Ask the business for the approved project name** (any script; it will be stored exactly as given). Once provided, the name is stored verbatim and used for this batch.
2. Optionally also provide a `location` string if one should be recorded; otherwise it stays empty.
3. Until the name arrives, the import stays blocked at the project/property/BMR-header steps; customers could be imported first only if explicitly requested (they do not need a project).

## 4. Related convention already proposed

- One project for this batch (not one per block), per the earlier decision.
- Block is stored inside `plot_number` exactly as printed, with Western digits for the numeric part: `এ/412`, `329/এ`, `82/বি`. The raw printed string (`এ/৪১২`) is preserved in staging for audit.
- A Latin block mapping (`এ→A`, `বি→B`) could be added later as a documented convention only, if the business requests it. It would never replace the stored raw value.

## 5. Questions for the client

1. What project name should be used for this batch?
2. Should a `location` be recorded for the project (optional)?
3. Confirm the block-in-plot-number convention (`এ/412`) and the Western-digit rule for plot numbers.
