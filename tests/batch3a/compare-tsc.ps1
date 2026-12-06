$after = 'tests/tsc-batch3a-after.txt'
$baseline = 'tests/tsc-batch3a-baseline.txt'
"after lines: " + (Get-Content $after).Count
$hashB = (Get-FileHash $baseline -Algorithm SHA256).Hash
$hashA = (Get-FileHash $after -Algorithm SHA256).Hash
"baseline hash: $hashB"
"after hash:    $hashA"
if ($hashB -eq $hashA) { 'IDENTICAL' } else { 'DIFFERENT' }
$d = Compare-Object (Get-Content $baseline) (Get-Content $after)
if ($d) { $d | ForEach-Object { $_.ToString() } } else { 'LINE-COMPARE: NO DIFFERENCES' }