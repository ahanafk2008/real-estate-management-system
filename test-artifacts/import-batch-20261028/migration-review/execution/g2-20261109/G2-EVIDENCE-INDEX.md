# G2 evidence index

All paths are relative to `test-artifacts/import-batch-20261028/migration-review/execution/g2-20261109/`.

| File | Role | Bytes | SHA-256 |
|---|---|---:|---|
| `G2-PREVIEW-REPORT.md` | Final human-readable dry-run report | 14488 | `3ff6b4f595f1879706df5e1c0e2268e8c7f32ecd0cd4a6bf4d84d44c45137157` |
| `G2-POSTRUN-VERIFICATION.md` | Hash mismatch root-cause and correction note | 2219 | `a321f5789c35738afc7026a4ddc3c886abccd895fa4d08ff302d3bb26a61874a` |
| `g2-preview.json` | Full 300-record preview and canonical staging records | 1354603 | `3dc1a1b65e2fe06e8476b59539c2162fcfbff49d78432b4716e800d1307f0c55` |
| `g2-records.json` | Machine-readable record array | 788489 | `90246bd51053c3c9854935e032ac6556c936999bf1e7d3369806941baa3da62f` |
| `g2-records.csv` | Flat record-level register | 554429 | `2bfd5eabc249b446a4f94a575321105f6ec61d645b85c5374a4133867173c313` |
| `G2-RECORD-PREVIEW.md` | Human-readable record register | 80679 | `0573a96fed551c53274939a722dd19376fbb0f481eb40acca1d19483903be5a8` |
| `g2-canonical-payload.json` | Corrected offline canonical payload text | 369534 | `e2cf804b350347a10807e439821d309f6e02f5bd5f01a92c285c76ade7e646a6` |
| `db-canonical-payload.json` | Canonical payload text exported from the DB | 369534 | `e2cf804b350347a10807e439821d309f6e02f5bd5f01a92c285c76ade7e646a6` |
| `g2-checks.json` | 48 offline duplicate/relationship/financial checks | 11432 | `922969bff10d8e7af295830ce412c99428b9040b6dbf50a938011feb52437f57` |
| `g2-reconciliation.json` | Financial reconciliation and 5 checks | 6942 | `7a6c41fb67da77cf81b6221b0ff0f7d6bbc19206e5e8da71ffe86508a2e41550` |
| `db-checks.json` | Final 33 database checks | 11287 | `b6de840182cb7894e0f08748c2093b29e942078370bef8eac016a4e4131eefa2` |
| `db-checks-initial-offline-order.json` | Initial 24/26 checks before flag-order correction | 1922164 | `83540753d184e9a6bdd342a2f367ac6d1675bda4cd69971e8e77109fbfbc15eb` |
| `db-preview.json` | Authoritative dry-run result and error map | 7307 | `d284513d30269d2ee10a645809bc58d4c7090636bd7c3a338cbe38083878bb1f` |
| `db-summary.json` | Batch, status, run, view, and audit summary | 23175 | `2819e14a39c6be067e0cb5c215b6e3b9b3e5f6b48ff7d4ad543e4df80d5cf565` |
| `db-staged-records.json` | Exact 300 staged records exported from the DB | 541349 | `4cb0de37746faa2099ef8b9888927a88ad92ed760e54b5b6672c189a62190478` |
| `db-hash.txt` | Authoritative database SHA-256 | 66 | `06b189614e62f8575afb274af7a2bf24f495ef84bcf8586c6f9c3f9de052e607` |
| `g2-offline-hash.txt` | Corrected offline candidate and canonical byte count | 144 | `be18f814947912a8f75f68a0f731619f376081e654d144712054f08b3da4d605` |
| `db-flag-order.json` | Database collation order for the 76 flags | 2877 | `1fb19bb5c46b815e63219557d30c6911996131aa17077f5076e14864f61c5ac6` |
| `db-baseline-before.txt` | Whole-DB business baseline before staging | 1176 | `9f295addd606804b1f5d9edd9fc76d5f61c0e7ebe158cb33f5c0841f338c894d` |
| `db-baseline-after.txt` | Whole-DB business baseline after staging | 1176 | `9f295addd606804b1f5d9edd9fc76d5f61c0e7ebe158cb33f5c0841f338c894d` |
| `db-target-tenant-before.txt` | Target tenant counts before staging | 150 | `a7df680d94a9de02ef5dd2bad8b3ee6b53266cf23967da1558939d83acf94bc3` |
| `db-target-tenant-after.txt` | Target tenant counts after staging | 150 | `a7df680d94a9de02ef5dd2bad8b3ee6b53266cf23967da1558939d83acf94bc3` |
| `db-prechecks.json` | Actor, company, schema, staging, and identity prechecks | 715 | `a7cd3397a4ebaa1fbd166ceed57acd0db6e63d048c25f2528bff69127970d851` |
| `db-identity-payload-check.json` | Exact normalized-payload customer identity check | 183 | `390009ea27be12753bd759ee480c104035d6a2df1218d923d6a69bd037bbe03f` |
| `g2-stage.sql` | Create + stage script built from the 300 records | 370128 | `dda16f63e5f8d98bdc860facfb6a03ac190b0b5d06d8ff1168ab383e0192f253` |
| `g2_build.py` | Deterministic offline builder | 81204 | `91d7dec6dd03ca1c3308ab8ba787c79da45f98203ee9d6a9f15d99fb8e9fdba7` |
| `g2_execute.py` | Single staging/dry-run/hash/integrity driver | 41642 | `90cf04b9b51e572da8dac08febdc5afd926084df6558a0ac59d63127bff136f2` |
| `g2_verify.py` | Read-only final verification | 39086 | `0cb18fafe9906f207c634f554f2cfcfbd7b26b4228f5e65dc4aaedaf1f54b058` |
| `db-stage-run.log` | Stage RPC execution log | 87 | `a75e0c9d52e940bfa7102f91b0a3c11d63649dfba545f3246a86006a9546586d` |
| `db-preview-run.log` | Dry-run RPC execution log | 6812 | `dfea595be940d7b025934f5085a8ec7d7b08d445484c5d56bf34b01052388e0c` |
| `db-hash-run.log` | Authoritative hash query log | 66 | `06b189614e62f8575afb274af7a2bf24f495ef84bcf8586c6f9c3f9de052e607` |
| `db-canonical-export.log` | Canonical payload export log | 369536 | `9ab79689115b7778239bb3b58b427bbde3d04981a98fbbc09b83f17d07ffc6f5` |
| `db-full-export.log` | Full staged-record export log | 626441 | `a442d359c6c713383b5b502a4fb4e4de42ddd80bcdac4d02599cf1b9514beef9` |
| `db-summary-query.log` | Summary query log | 27998 | `55b4b4c3e7450a36fb1c79f4cb960ee7efe93f08ae29c9db14af47d831872063` |
