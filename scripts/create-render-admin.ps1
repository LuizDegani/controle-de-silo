$ErrorActionPreference = 'Stop'

$projectRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
Push-Location $projectRoot

$secureUrl = $null
$securePassword = $null
$urlPointer = [IntPtr]::Zero
$passwordPointer = [IntPtr]::Zero
$databaseUrl = $null
$previousDatabaseUrl = $env:DATABASE_URL
$previousAdminName = $env:ADMIN_NAME
$previousAdminLogin = $env:ADMIN_LOGIN
$previousAdminPassword = $env:ADMIN_PASSWORD

try {
    $secureUrl = Read-Host 'Cole a URL externa atual do PostgreSQL' -AsSecureString
    $securePassword = Read-Host 'Crie a senha do administrador (mínimo 12 caracteres)' -AsSecureString
    if ($securePassword.Length -lt 12) {
        throw 'A senha precisa ter pelo menos 12 caracteres.'
    }

    $adminName = Read-Host 'Nome do administrador'

    $urlPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureUrl)
    $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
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
    $env:ADMIN_NAME = $adminName
    $env:ADMIN_LOGIN = 'admin'
    $env:ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)

    npm run admin:create
    if ($LASTEXITCODE -ne 0) {
        throw 'A criação do administrador falhou; consulte o erro acima.'
    }
} finally {
    if ($null -ne $previousDatabaseUrl) { $env:DATABASE_URL = $previousDatabaseUrl } else { Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue }
    if ($null -ne $previousAdminName) { $env:ADMIN_NAME = $previousAdminName } else { Remove-Item Env:ADMIN_NAME -ErrorAction SilentlyContinue }
    if ($null -ne $previousAdminLogin) { $env:ADMIN_LOGIN = $previousAdminLogin } else { Remove-Item Env:ADMIN_LOGIN -ErrorAction SilentlyContinue }
    if ($null -ne $previousAdminPassword) { $env:ADMIN_PASSWORD = $previousAdminPassword } else { Remove-Item Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue }

    if ($urlPointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($urlPointer)
    }
    if ($passwordPointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
    }
    if ($null -ne $secureUrl) { $secureUrl.Dispose() }
    if ($null -ne $securePassword) { $securePassword.Dispose() }
    $databaseUrl = $null
    Pop-Location
}
