import json
import hashlib

# Load the RPC clone canonical (UTF-16 file)
with open("E:/real-estate-management-system/rpc-clone-canonical.txt", "r", encoding="utf-16") as f:
    rpc_canonical = json.load(f)

# Recompute canonical with sorted flags (like the hash function does)
def normalize_record(r):
    return {
        'import_ref': r['import_ref'],
        'entity_type': r['entity_type'],
        'parent_ref': r['parent_ref'],
        'source_pages': r['source_pages'],
        'source_row_ref': r['source_row_ref'],
        'flags': sorted(list(set(r['flags']))) if r['flags'] else [],  # distinct + sorted
        'uncertain': r['uncertain'],
        'payload': r['payload'],
        'raw_payload': r['raw_payload']
    }

normalized = [normalize_record(r) for r in rpc_canonical]
normalized.sort(key=lambda x: (x['import_ref'], x['entity_type']))

canonical_text = json.dumps(normalized, separators=(',', ':'), ensure_ascii=False)
hash_obj = hashlib.sha256(canonical_text.encode('utf-8'))
print(f"Normalized RPC clone hash: {hash_obj.hexdigest()}")
print(f"import_batch_payload_hash: 5c4888c439aee8cfb9aea71ebfa9ffdf28de8bd4e3fbd5c65a34b6986de8687e")

# Now do the same for offline canonical
with open("E:/real-estate-management-system/test-artifacts/import-batch-20261028/migration-review/execution/g2-clarified-20261116/g2-canonical-payload.json", "r", encoding="utf-8") as f:
    offline_canonical = json.load(f)

normalized_off = [normalize_record(r) for r in offline_canonical]
normalized_off.sort(key=lambda x: (x['import_ref'], x['entity_type']))

canonical_text_off = json.dumps(normalized_off, separators=(',', ':'), ensure_ascii=False)
hash_obj2 = hashlib.sha256(canonical_text_off.encode('utf-8'))
print(f"Normalized offline hash: {hash_obj2.hexdigest()}")
print(f"Offline candidate hash:  69ae1344bae76d67aa9552b1155bd4aebbb85326092b1aec1f10750795266832")

# Compare the normalized records
print(f"\nRPC normalized count: {len(normalized)}")
print(f"Offline normalized count: {len(normalized_off)}")

# Compare first few records
for i in range(min(5, len(normalized))):
    r = normalized[i]
    o = normalized_off[i]
    r_json = json.dumps(r, sort_keys=True, separators=(',', ':'), ensure_ascii=False)
    o_json = json.dumps(o, sort_keys=True, separators=(',', ':'), ensure_ascii=False)
    if r_json != o_json:
        print(f"DIFF at {i}: {r['import_ref']}")
        for k in sorted(set(r.keys()) | set(o.keys())):
            rv = json.dumps(r.get(k), sort_keys=True, separators=(',', ':'), ensure_ascii=False)
            ov = json.dumps(o.get(k), sort_keys=True, separators=(',', ':'), ensure_ascii=False)
            if rv != ov:
                print(f"  {k}: RPC={rv[:200]} OFF={ov[:200]}")
        print()