import json

with open("E:/real-estate-management-system/main-local-canonical.txt", "r", encoding="utf-16") as f:
    main = json.load(f)

with open("E:/real-estate-management-system/test-artifacts/import-batch-20261028/migration-review/execution/g2-clarified-20261116/g2-canonical-payload.json", "r", encoding="utf-8") as f:
    offline = json.load(f)

for i in range(296):
    m = main[i]
    o = offline[i]
    m_json = json.dumps(m, sort_keys=True, separators=(',', ':'))
    o_json = json.dumps(o, sort_keys=True, separators=(',', ':'))
    if m_json != o_json:
        print(f"DIFF at index {i}: {m.get('import_ref')} entity={m.get('entity_type')}")
        # Compare keys
        mk = set(m.keys())
        ok = set(o.keys())
        if mk != ok:
            print(f"  KEYS DIFF: main={sorted(mk)} offline={sorted(ok)}")
        # Check each property
        for prop in sorted(mk | ok):
            mv = m.get(prop)
            ov = o.get(prop)
            mv_json = json.dumps(mv, sort_keys=True, separators=(',', ':'))
            ov_json = json.dumps(ov, sort_keys=True, separators=(',', ':'))
            if mv_json != ov_json:
                print(f"  PROP DIFF: {prop}")
                if len(mv_json) < 500:
                    print(f"    main: {mv_json}")
                if len(ov_json) < 500:
                    print(f"    off:  {ov_json}")
                # If it's raw_payload, show more detail
                if prop == 'raw_payload' and isinstance(mv, dict) and isinstance(ov, dict):
                    for rp_key in sorted(set(mv.keys()) | set(ov.keys())):
                        mrv = mv.get(rp_key)
                        orv = ov.get(rp_key)
                        mrv_json = json.dumps(mrv, sort_keys=True, separators=(',', ':'))
                        orv_json = json.dumps(orv, sort_keys=True, separators=(',', ':'))
                        if mrv_json != orv_json:
                            print(f"    raw_payload.{rp_key} DIFF")
                            if len(mrv_json) < 200:
                                print(f"      main: {mrv_json}")
                            if len(orv_json) < 200:
                                print(f"      off:  {orv_json}")
        break  # Just show first diff for now