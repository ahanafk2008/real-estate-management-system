import json
import hashlib

# Load the 296 clarified records from db-staged-records.json
with open("E:/real-estate-management-system/test-artifacts/import-batch-20261028/migration-review/execution/g2-clarified-20261116/db-staged-records.json", "r", encoding="utf-8") as f:
    records = json.load(f)

print(f"Loaded {len(records)} records")

# Canonicalize: sort by import_ref, entity_type, sort flags alphabetically
def canonical_record(r):
    return {
        "import_ref": r["import_ref"],
        "entity_type": r["entity_type"],
        "parent_ref": r.get("parent_ref"),
        "source_pages": r["source_pages"],
        "source_row_ref": r["source_row_ref"],
        "flags": sorted(list(set(r.get("flags", [])))),
        "uncertain": r.get("uncertain", False),
        "payload": r["payload"],
        "raw_payload": r["raw_payload"],
    }

canonical = [canonical_record(r) for r in records]
canonical.sort(key=lambda x: (x["import_ref"], x["entity_type"]))

canonical_text = json.dumps(canonical, separators=(',', ':'), ensure_ascii=False)
canonical_bytes = canonical_text.encode('utf-8')

print(f"Canonical bytes: {len(canonical_bytes)}")

hash_obj = hashlib.sha256(canonical_text.encode('utf-8'))
new_hash = hash_obj.hexdigest()
print(f"New hash (alphabetical flags): {new_hash}")

# Compare with database hashes
print(f"RPC clone DB hash: 5c4888c439aee8cfb9aea71ebfa9ffdf28de8bd4e3fbd5c65a34b6986de8687e")
print(f"Main local DB hash: 7e462b12932e5e277353a4ef8d0f1b2729d491613f3b26808c04ee4ea32df5e2")
print(f"Offline candidate hash (PG_FLAG_ORDER): 69ae1344bae76d67aa9552b1155bd4aebbb85326092b1aec1f10750795266832")

# Save new canonical payload
with open("E:/real-estate-management-system/test-artifacts/import-batch-20261028/migration-review/execution/g2-hash-reconciliation-20261116/g2-canonical-payload-new.json", "w", encoding="utf-8") as f:
    json.dump(canonical, f, ensure_ascii=False, separators=(',', ':'))

print("Saved new canonical payload")