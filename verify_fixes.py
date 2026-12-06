import json

# Read the generated preview
with open('E:/real-estate-management-system/test-artifacts/import-batch-20261028/migration-review/execution/g2-20261109/g2-preview.json', 'r', encoding='utf-8') as f:
    preview = json.load(f)

print('=== G2 Corrected Preview Summary ===')
print('Batch: ' + preview["batch_id"])
print('Status: ' + preview["status"])
print('Records: ' + str(preview["counts"]["records_total"]))
print('By entity: ' + str(preview["counts"]["by_entity"]))
print('By eligibility: ' + str(preview["counts"]["by_eligibility"]))
print()

# Read the offline hash
with open('E:/real-estate-management-system/test-artifacts/import-batch-20261028/migration-review/execution/g2-20261109/g2-offline-hash.txt', 'r', encoding='utf-8') as f:
    offline_hash = f.read().strip()
print('Offline canonical payload SHA-256: ' + offline_hash)
print()

# Verify reconciliation
recon = preview.get("reconciliation", {})
sched = recon.get("schedule_rows", {})
booking = recon.get("booking_terms", {})
print('=== Financial Reconciliation (Corrected) ===')
print('All staged row amounts: ' + sched.get("all_staged_amount_bdt", "N/A") + ' BDT')
print('Eligible staged row amounts: ' + sched.get("eligible_amount_bdt", "N/A") + ' BDT')
print('Held staged row amounts: ' + sched.get("held_amount_bdt", "N/A") + ' BDT')
print('Booking terms total: ' + booking.get("all_bdt", "N/A") + ' BDT')
print('Eligible booking terms: ' + booking.get("eligible_bdt", "N/A") + ' BDT')
print('Held booking terms: ' + booking.get("held_bdt", "N/A") + ' BDT')
print()

# Check amount_illegible records
print('=== Amount Illegible Records (PDF-P04-R23 through PDF-P04-R27) ===')
for r in preview['records']:
    if r['import_ref'] in ['PDF-P04-R23', 'PDF-P04-R24', 'PDF-P04-R25', 'PDF-P04-R26', 'PDF-P04-R27']:
        print(r['import_ref'] + ': amount=' + str(r['payload']['amount']) + ', financial.amount_bdt=' + str(r['financial']['amount_bdt']) + ', raw_payload.amount_raw_bdt=' + str(r['raw_payload']['amount_raw_bdt']))
print()

# Check BMR 115 booking
print('=== BMR 115 Booking (Multi-Plot) ===')
for r in preview['records']:
    if r['import_ref'] == 'PDF-P09-BMR115-BOOKING':
        print('property_ref: ' + str(r['payload']['property_ref']))
        print('property_refs: ' + str(r['payload']['property_refs']))
        print('booking_amount: ' + str(r['payload']['booking_amount']))
        print()

# Check 8 eligible customers
print('=== 8 Eligible Customers (Customers-Only Import Path) ===')
eligible_customers = []
for r in preview['records']:
    if r['entity_type'] == 'CUSTOMER' and r['eligibility'] == 'ELIGIBLE':
        eligible_customers.append(r)
        name = r['payload']['full_name']
        phone = str(r['payload']['phone'])
        # Encode for console output
        print(r['import_ref'] + ': ' + name.encode('ascii', 'replace').decode() + ', phone=' + phone)

print()
print('Total eligible customers: ' + str(len(eligible_customers)))