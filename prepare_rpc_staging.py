import json

# Load the corrected records from the offline canonical
with open("E:/real-estate-management-system/test-artifacts/import-batch-20261028/migration-review/execution/g2-clarified-20261116/g2-records.json", "r", encoding="utf-8") as f:
    records = json.load(f)

# The g2-records.json has the full records with id, created_entity_id, etc.
# We need to extract just the fields needed for stage_import_batch
staging_records = []
for r in records:
    staging_records.append({
        "import_ref": r["import_ref"],
        "entity_type": r["entity_type"],
        "source_pages": r["source_pages"],
        "payload": r["payload"],
        "raw_payload": r["raw_payload"],
        "flags": r["flags"],
        "uncertain": r["uncertain"],
        "parent_ref": r.get("parent_ref"),
        "source_row_ref": r["source_row_ref"]
    })

# Write as JSON array for psql
with open("E:/real-estate-management-system/rpc_staging_payload.json", "w", encoding="utf-8") as f:
    json.dump(staging_records, f, ensure_ascii=False, separators=(',', ':'))

print(f"Prepared {len(staging_records)} records for RPC staging")
print(f"First record: {json.dumps(staging_records[0], ensure_ascii=False)[:200]}")