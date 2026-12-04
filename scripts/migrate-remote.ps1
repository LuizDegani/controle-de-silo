$ErrorActionPreference = 'Stop'

$projectRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
Push-Location $projectRoot

$secureUrl = $null
$urlPointer = [IntPtr]::Zero
$databaseUrl = $null
$previousDatabaseUrl = $env:DATABASE_URL

try {
    $secureUrl = Read-Host 'Cole a URL externa atual do PostgreSQL' -AsSecureString
    $urlPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureUrl)
    $databaseUrl = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($urlPointer)

    if ($databaseUrl -match '[?&]sslmode=') {
        $databaseUrl = [regex]::Replace(
            $databaseUrl,
            '([?&]sslmode=)[^&]*',
            '${1}require',
            [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
        )
    } else {
        $separator = if ($databaseUrl.Contains('?')) { '&' } else { '?' }
        $databaseUrl += $separator + 'sslmode=require'
    }

    $env:DATABASE_URL = $databaseUrl
    npm run db:migrate
    if ($LASTEXITCODE -ne 0) {
        throw 'A migração falhou; consulte o erro acima.'
    }
} finally {
    if ($null -ne $previousDatabaseUrl) {
        $env:DATABASE_URL = $previousDatabaseUrl
    } else {
        Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
    }

    if ($urlPointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($urlPointer)
    }
    if ($null -ne $secureUrl) {
        $secureUrl.Dispose()
    }
    $databaseUrl = $null
    Pop-Location
}
