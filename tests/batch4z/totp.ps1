# Batch 4Z Phase 2 browser-QA helper: RFC 6238 TOTP (SHA-1, 6 digits, 30s step)
# so the QA browser can complete the mandatory ADMIN enrollment/enrollment
# challenge with a real second factor instead of any database shortcut.
param([Parameter(Mandatory = $true)][string]$Secret)

function ConvertFrom-Base32([string]$value) {
    $value = $value.Trim().ToUpperInvariant().Replace('=', '').Replace(' ', '')
    $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
    $bits = ''
    foreach ($ch in $value.ToCharArray()) {
        $index = $alphabet.IndexOf($ch)
        if ($index -lt 0) { throw "invalid base32 character: $ch" }
        $bits += [Convert]::ToString($index, 2).PadLeft(5, '0')
    }
    $bytes = New-Object System.Collections.Generic.List[byte]
    for ($i = 0; $i + 8 -le $bits.Length; $i += 8) {
        $bytes.Add([Convert]::ToByte($bits.Substring($i, 8), 2))
    }
    return $bytes.ToArray()
}

$key = ConvertFrom-Base32 $Secret
$counter = [int64][Math]::Floor(([DateTimeOffset]::UtcNow.ToUnixTimeSeconds()) / 30)
$counterBytes = [BitConverter]::GetBytes($counter)
if ([BitConverter]::IsLittleEndian) { [Array]::Reverse($counterBytes) }

$hmac = New-Object System.Security.Cryptography.HMACSHA1(, $key)
$hash = $hmac.ComputeHash($counterBytes)
$offset = $hash[19] -band 0x0F
$binary = (($hash[$offset] -band 0x7F) -shl 24) -bor
          (($hash[$offset + 1] -band 0xFF) -shl 16) -bor
          (($hash[$offset + 2] -band 0xFF) -shl 8) -bor
          ($hash[$offset + 3] -band 0xFF)
'{0:D6}' -f ($binary % 1000000)
