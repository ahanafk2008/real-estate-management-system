import json
import sys

sys.stdout.reconfigure(encoding='utf-8')

with open("E:/real-estate-management-system/main-local-canonical.txt", "r", encoding="utf-16") as f:
    main = json.load(f)

with open("E:/real-estate-management-system/test-artifacts/import-batch-20261028/migration-review/execution/g2-clarified-20261116/g2-canonical-payload.json", "r", encoding="utf-8") as f:
    offline = json.load(f)

diff_count = 0
diff_details = []
for i in range(296):
    m = main[i]
    o = offline[i]
    m_json = json.dumps(m, sort_keys=True, separators=(',', ':'))
    o_json = json.dumps(o, sort_keys=True, separators=(',', ':'))
    if m_json != o_json:
        diff_count += 1
        if diff_count <= 10:
            diff_details.append({
                'index': i,
                'import_ref': m.get('import_ref'),
                'entity_type': m.get('entity_type'),
                'prop_diffs': []
            })
            mk = set(m.keys())
            ok = set(o.keys())
            if mk != ok:
                diff_details[-1]['prop_diffs'].append(f"KEYS DIFF: main={sorted(mk)} offline={sorted(ok)}")
            for prop in sorted(mk | ok):
                mv = m.get(prop)
                ov = o.get(prop)
                mv_json = json.dumps(mv, sort_keys=True, separators=(',', ':'))
                ov_json = json.dumps(ov, sort_keys=True, separators=(',', ':'))
                if mv_json != ov_json:
                    detail = f"  PROP DIFF: {prop}"
                    if prop == 'raw_payload' and isinstance(mv, dict) and isinstance(ov, dict):
                        rp_diffs = []
                        for rp_key in sorted(set(mv.keys()) | set(ov.keys())):
                            mrv = mv.get(rp_key)
                            orv = ov.get(rp_key)
                            mrv_json = json.dumps(mrv, sort_keys=True, separators=(',', ':'))
                            orv_json = json.dumps(orv, sort_keys=True, separators=(',', ':'))
                            if mrv_json != orv_json:
                                rp_diffs.append(f"    raw_payload.{rp_key} DIFF")
                                mrv_str = str(mrv)[:200]
                                orv_str = str(orv)[:200]
                                rp_diffs.append(f"      main: {mrv_str}")
                                rp_diffs.append(f"      off:  {orv_str}")
                        if rp_diffs:
                            diff_details[-1]['prop_diffs'].append(detail)
                            diff_details[-1]['prop_diffs'].extend(rp_diffs)
                    elif len(mv_json) < 500:
                        diff_details[-1]['prop_diffs'].append(detail)
                        diff_details[-1]['prop_diffs'].append(f"    main: {mv_json}")
                        diff_details[-1]['prop_diffs'].append(f"    off:  {ov_json}")

with open("E:/real-estate-management-system/hash_diff_details.json", "w", encoding="utf-8") as f:
    json.dump({
        'total_differing_records': diff_count,
        'differences': diff_details
    }, f, ensure_ascii=False, indent=2)

print(f"Total differing records: {diff_count}")
print("Details written to hash_diff_details.json")