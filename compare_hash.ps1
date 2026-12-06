$main = Get-Content "E:/real-estate-management-system/main-local-canonical.txt" -Raw | ConvertFrom-Json
$offline = Get-Content "E:/real-estate-management-system/test-artifacts/import-batch-20261028/migration-review/execution/g2-clarified-20261116/g2-canonical-payload.json" -Raw | ConvertFrom-Json

for($i=0; $i -lt 296; $i++) {
    $m = ($main[$i] | ConvertTo-Json -Compress)
    $o = ($offline[$i] | ConvertTo-Json -Compress)
    if($m -ne $o) {
        "DIFF at index $i: $($main[$i].import_ref) entity=$($main[$i].entity_type)"
        # Compare keys
        $mk = $main[$i].PSObject.Properties.Name | Sort-Object
        $ok = $offline[$i].PSObject.Properties.Name | Sort-Object
        if($mk -join ',' -ne $ok -join ',') { "  KEYS DIFF: main=$($mk -join ',') offline=$($ok -join ',')" }
        # Check each property
        foreach($prop in $mk) {
            $mv = $main[$i].$prop
            $ov = $offline[$i].$prop
            $mvs = $mv | ConvertTo-Json -Compress
            $ovs = $ov | ConvertTo-Json -Compress
            if($mvs -ne $ovs) {
                "  PROP DIFF: $prop"
                if($mvs.Length -lt 500) { "    main: $mvs" }
                if($ovs.Length -lt 500) { "    off: $ovs" }
            }
        }
    }
}