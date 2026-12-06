import json
import hashlib

# Load the RPC clone canonical (UTF-16 file)
with open("E:/real-estate-management-system/rpc-clone-canonical.txt", "r", encoding="utf-16") as f:
    canonical_text = f.read()

# Compute SHA-256
hash_obj = hashlib.sha256(canonical_text.encode('utf-8'))
print(f"RPC clone canonical SHA-256: {hash_obj.hexdigest()}")

# Load the disposable clone canonical (UTF-8 file)
with open("E:/real-estate-management-system/test-artifacts/import-batch-20261028/migration-review/execution/g2-clarified-20261116/g2-canonical-payload.json", "r", encoding="utf-8") as f:
    offline_canonical = f.read()

hash_obj2 = hashlib.sha256(offline_canonical.encode('utf-8'))
print(f"Offline canonical SHA-256: {hash_obj2.hexdigest()}")

# Load the offline candidate hash from evidence
with open("E:/real-estate-management-system/test-artifacts/import-batch-20261028/migration-review/execution/g2-clarified-20261116/g2-offline-hash.txt", "r") as f:
    print(f"Offline hash file: {f.read()}")

# Now let's parse both canonical payloads and compare record by record
with open("E:/real-estate-management-system/rpc-clone-canonical.txt", "r", encoding="utf-16") as f:
    rpc_canonical = json.load(f)

with open("E:/real-estate-management-system/test-artifacts/import-batch-20261028/migration-review/execution/g2-clarified-20261116/g2-canonical-payload.json", "r", encoding="utf-8") as f:
    offline_canonical_parsed = json.load(f)

print(f"\nRPC canonical count: {len(rpc_canonical)}")
print(f"Offline canonical count: {len(offline_canonical_parsed)}")

# Compare first record
rpc_first = rpc_canonical[0]
off_first = offline_canonical_parsed[0]

print(f"\nRPC first import_ref: {rpc_first['import_ref']}")
print(f"Off first import_ref: {off_first['import_ref']}")

# Compare flags for first record
print(f"\nRPC first flags: {rpc_first['flags']}")
print(f"Off first flags: {off_first['flags']}")

# Compare raw_payload.company_name_bn
print(f"\nRPC raw_payload.company_name_bn: {rpc_first['raw_payload'].get('company_name_bn')}")
print(f"Off raw_payload.company_name_bn: {off_first['raw_payload'].get('company_name_bn')}")