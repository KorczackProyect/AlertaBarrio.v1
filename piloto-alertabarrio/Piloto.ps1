#Requires -Version 7.4
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('Encender', 'Apagar', 'Estado')]
    [string]$Accion
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$workspace = Split-Path -Parent $root
$web = Join-Path $workspace 'alertabarrio-mvc'
$android = Join-Path $workspace 'alertabarrio-android'
$local = Join-Path $root '.local'
$data = Join-Path $local 'postgres'
$configPath = Join-Path $local 'configuracion.json'
$statePath = Join-Path $local 'estado.json'
$accessPath = Join-Path $local 'Acceso-municipal.txt'
$apk = Join-Path $root 'AlertaBarrio-piloto.apk'
$pilotKey = Join-Path $local 'identidad-piloto.pem'
$packagePath = Join-Path $local 'paquete.json'
$tunnel = Join-Path $root 'herramientas\cloudflared.exe'
$pgBin = 'C:\Program Files\PostgreSQL\18\bin'
$pgCtl = Join-Path $pgBin 'pg_ctl.exe'
$pgPort = 48382
$webPort = 48383
$dbName = 'alertabarrio_piloto'
$bootstrap = 'ab_piloto_bootstrap'
$owner = 'alertabarrio_owner'
$runtime = 'alertabarrio_runtime'
$backup = 'alertabarrio_backup'
$adminUser = 'admin.piloto'
$muniUser = 'muni.piloto'
$localUrl = "http://127.0.0.1:$webPort"
[void][IO.Directory]::CreateDirectory($local)

function New-Secret {
    return [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
}

function Save-Json($Path, $Data) {
    [IO.File]::WriteAllText("$Path.tmp", ($Data | ConvertTo-Json -Depth 5))
    [IO.File]::Move("$Path.tmp", $Path, $true)
}

function Read-Json($Path) {
    if (Test-Path -LiteralPath $Path) { return Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json -AsHashtable }
    return @{}
}

function Read-Process($Item) {
    if (!$Item) { return }
    $child = Get-Process -Id $Item.id -ErrorAction SilentlyContinue
    if ($child -and $child.Path -eq $Item.path -and $child.StartTime.ToUniversalTime().Ticks.ToString() -eq $Item.started) {
        return $child
    }
}

function Start-Tracked($Name, $Executable, $Arguments, $Environment = @{}) {
    $child = Start-Process -FilePath $Executable -ArgumentList $Arguments -WorkingDirectory $web `
        -Environment $Environment -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $local "$Name.stdout.log") `
        -RedirectStandardError (Join-Path $local "$Name.stderr.log")
    $state[$Name] = @{ id = $child.Id; path = $Executable; started = $child.StartTime.ToUniversalTime().Ticks.ToString() }
    Save-Json $statePath $state
}

function Test-Postgres {
    if (!(Test-Path -LiteralPath (Join-Path $data 'PG_VERSION'))) { return $false }
    & $pgCtl -D $data status 2>$null | Out-Null
    return $LASTEXITCODE -eq 0
}

function Stop-Pilot {
    foreach ($name in 'tunel', 'web') {
        $child = Read-Process $state[$name]
        if ($child) { Stop-Process -InputObject $child; [void]$child.WaitForExit(10000) }
    }
    if (Test-Postgres) {
        & $pgCtl -D $data -m fast -w -t 20 stop
        if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL del piloto aún está activo. Vuelve a ejecutar Apagar.' }
    }
    $state.Clear()
    Save-Json $statePath $state
}

function Write-Status {
    if ($state.url -and (Read-Process $state.tunel) -and (Read-Process $state.web) -and (Test-Postgres)) {
        Write-Output "Piloto activo. Bandeja municipal: $($state.url)/Vistas/reportes-muni.html"
        if ($state.conexion) {
            $code = ([uri]$state.url).Host.Split('.')[0]
            Write-Output "Código para el teléfono: $code"
            Write-Output 'En la app usa Cambiar conexión, pega el código y pulsa Conectar.'
            Write-Output "APK reutilizable: $apk"
        } else { Write-Output 'Pulsa E para preparar la actualización del piloto.' }
        Write-Output "Acceso de prueba: $accessPath"
        return
    }
    if ((Read-Process $state.tunel) -or (Read-Process $state.web) -or (Test-Postgres)) {
        Write-Output 'El piloto está iniciado parcialmente. Apaga y vuelve a encender para recuperarlo.'
    } else { Write-Output 'Piloto apagado.' }
}

function Confirm-PilotApk($Url) {
    $package = Read-Json $packagePath
    $key = [Security.Cryptography.ECDsa]::Create([Security.Cryptography.ECCurve+NamedCurves]::nistP256)
    try {
        if (Test-Path -LiteralPath $pilotKey) {
            $key.ImportFromPem([IO.File]::ReadAllText($pilotKey))
        } elseif ($package.publicKey) {
            throw 'Falta la identidad del piloto. Restaura .local\identidad-piloto.pem para conservar los teléfonos vinculados.'
        } else {
            [IO.File]::WriteAllText($pilotKey, $key.ExportPkcs8PrivateKeyPem())
        }
        $publicKey = [Convert]::ToBase64String($key.ExportSubjectPublicKeyInfo())
    } finally { $key.Dispose() }
    if ($package.publicKey -and $package.publicKey -cne $publicKey) {
        throw 'La identidad del piloto cambió. Revisa la copia local antes de actualizar el APK.'
    }
    $manifest = [xml](Get-Content -Raw -LiteralPath (Join-Path $android 'app\src\main\AndroidManifest.xml'))
    $version = $manifest.manifest.GetAttribute('versionCode', 'http://schemas.android.com/apk/res/android')
    if ($version -and $package.version -eq $version -and $package.publicKey -ceq $publicKey -and
        (Test-Path -LiteralPath $apk) -and (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash -eq $package.hash) {
        Write-Output 'Se conserva el mismo APK para esta sesión.'
        return
    }
    Write-Output 'Preparando el APK reutilizable del piloto…'
    $initialUrl = if ($package.initialUrl) { $package.initialUrl } else { $Url }
    $stagedApk = Join-Path $local (Split-Path -Leaf $apk)
    & (Join-Path $android 'compilar.ps1') -ApiBaseUrl "$initialUrl/api" -ClavePublicaPiloto $publicKey -SalidaApk $stagedApk
    [IO.File]::Move($stagedApk, $apk, $true)
    [IO.File]::Move("$stagedApk.sha256", "$apk.sha256", $true)
    Save-Json $packagePath @{
        publicKey = $publicKey; initialUrl = $initialUrl; version = $version
        hash = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash
    }
}

function Start-PilotWeb($Url) {
    $envWeb = @{
        DATABASE_URL = "postgresql://${runtime}:$($config.runtime)@127.0.0.1:$pgPort/$dbName"
        DB_RUNTIME_ROLE = $runtime; PILOT_MUNICIPALITY = 'yungay'; NODE_ENV = 'production'
        HOST = '127.0.0.1'; PORT = "$webPort"; PUBLIC_ORIGIN = $Url; TRUST_PROXY = 'loopback'
        PILOT_SIGNING_KEY_PATH = $pilotKey
        MFA_ENCRYPTION_KEY = $config.mfa; REPORT_LIMIT_IP = '5'; REPORT_LIMIT_TOTAL = '30'; REPORT_LIMIT_WINDOW_SECONDS = '60'
    }
    foreach ($name in 'DB_BOOTSTRAP_URL', 'DB_BOOTSTRAP_NAME', 'DB_OWNER_ROLE', 'DB_BACKUP_ROLE',
        'DB_OWNER_PASSWORD', 'DB_RUNTIME_PASSWORD', 'DB_BACKUP_PASSWORD', 'MIGRATION_DATABASE_URL',
        'SEED_ADMIN_USERNAME', 'SEED_MUNI_USERNAME', 'SEED_ADMIN_PASSWORD', 'SEED_MUNI_PASSWORD',
        'BACKUP_DATABASE_URL', 'RESTORE_DATABASE_URL', 'BACKUP_ENCRYPTION_KEY') { $envWeb[$name] = $null }
    Start-Tracked 'web' $node 'server/index.js' $envWeb
    Confirm-Web $localUrl $Url 15
    Write-Output 'Comprobando que la dirección HTTPS responda desde Internet…'
    Confirm-Web $Url $Url 90
    $state.url = $Url
    $state.conexion = $true
    Save-Json $statePath $state
}

function Invoke-Setup($Executable, $Arguments, $Environment, $Step) {
    $stdout = Join-Path $local "$Step.stdout.log"
    $stderr = Join-Path $local "$Step.stderr.log"
    $child = Start-Process -FilePath $Executable -ArgumentList $Arguments -WorkingDirectory $web `
        -Environment $Environment -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    if (!$child.WaitForExit(90000)) { Stop-Process -InputObject $child; throw "Tiempo de espera agotado en $Step." }
    if ($child.ExitCode -ne 0) { throw "Falló $Step. Revisa $stderr." }
    return [IO.File]::ReadAllText($stdout).Trim()
}

function Read-Database($Database, $Sql) {
    $environment = @{ PGPASSWORD = $config.bootstrap; PGSERVICE = $null; PGOPTIONS = $null; PGSSLMODE = 'disable' }
    return Invoke-Setup (Join-Path $pgBin 'psql.exe') `
        @('-X', '-w', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', $pgPort,
          '-U', $bootstrap, '-d', $Database, '-c', ('"' + $Sql + '"')) $environment 'consulta-local'
}

function Wait-ForTunnel($Seconds = 45) {
    $deadline = [datetime]::UtcNow.AddSeconds($Seconds)
    do {
        if (!(Read-Process $state.tunel)) { throw 'Cloudflare se cerró. Revisa .local\tunel.stderr.log.' }
        $log = Get-Content -LiteralPath (Join-Path $local 'tunel.stderr.log') -Raw -ErrorAction SilentlyContinue
        if ($log -match '(https://[a-z0-9-]+\.trycloudflare\.com)' -and $log.Contains('Registered tunnel connection')) {
            return [regex]::Match($log, 'https://[a-z0-9-]+\.trycloudflare\.com').Value
        }
        Start-Sleep -Milliseconds 500
    } while ([datetime]::UtcNow -lt $deadline)
    throw 'Cloudflare no conectó a tiempo. Revisa .local\tunel.stderr.log.'
}

function Confirm-Web($Url, $PublicOrigin, $Seconds) {
    $deadline = [datetime]::UtcNow.AddSeconds($Seconds)
    $lastResult = 'sin respuesta'
    do {
        if (!(Read-Process $state.web)) { throw 'El servidor web se cerró. Revisa .local\web.stderr.log.' }
        try {
            $challenge = New-Secret
            $response = Invoke-WebRequest -Uri "$Url/api/piloto/conexion?reto=$challenge" -TimeoutSec 5 -SkipHttpErrorCheck -MaximumRedirection 0
            $body = if ($response.Content -is [byte[]]) { [Text.Encoding]::UTF8.GetString($response.Content) } else { $response.Content }
            if ($response.StatusCode -eq 200) {
                $message = [Text.Encoding]::UTF8.GetBytes("alertabarrio-piloto-v1" + [char]10 + $PublicOrigin + [char]10 + $challenge)
                $verifier = [Security.Cryptography.ECDsa]::Create()
                try {
                    $read = 0
                    $verifier.ImportSubjectPublicKeyInfo([Convert]::FromBase64String((Read-Json $packagePath).publicKey), [ref]$read)
                    if ($verifier.VerifyData($message, [Convert]::FromBase64String($body), [Security.Cryptography.HashAlgorithmName]::SHA256,
                        [Security.Cryptography.DSASignatureFormat]::Rfc3279DerSequence)) { return }
                } finally { $verifier.Dispose() }
            }
            $lastResult = 'HTTP ' + $response.StatusCode
        } catch { $lastResult = $_.Exception.Message }
        Start-Sleep -Seconds 2
    } while ([datetime]::UtcNow -lt $deadline)
    throw "No se pudo comprobar el servidor en $Url ($lastResult)."
}

$lock = $null
try {
    $lock = [IO.File]::Open((Join-Path $local 'operacion.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    $state = Read-Json $statePath
    if ($Accion -eq 'Estado') { Write-Status; return }
    if ($Accion -eq 'Apagar') { Stop-Pilot; Write-Status; return }
    $node = (Get-Command node.exe).Source
    if (!(Test-Path -LiteralPath $tunnel -PathType Leaf)) { throw "Falta el ejecutable portátil $tunnel." }
    if (!(Test-Path -LiteralPath $pgCtl -PathType Leaf)) { throw 'Faltan las herramientas locales de PostgreSQL 18.' }
    if (!(Test-Path -LiteralPath (Join-Path $web 'node_modules\express'))) { throw 'Faltan las dependencias web. Ejecuta npm ci desde alertabarrio-mvc.' }

    if (!(Test-Path -LiteralPath $configPath)) {
        if (Test-Path -LiteralPath $data) { throw 'Falta la configuración del clúster de prueba existente.' }
        Save-Json $configPath @{
            bootstrap = New-Secret; owner = New-Secret; runtime = New-Secret; backup = New-Secret
            admin = New-Secret; muni = New-Secret; mfa = New-Secret
        }
    }
    $config = Read-Json $configPath
    foreach ($key in 'bootstrap', 'owner', 'runtime', 'backup', 'admin', 'muni', 'mfa') {
        if ($config[$key] -notmatch '^[0-9a-f]{64}$') { throw 'La configuración local del piloto está incompleta.' }
    }

    if ($state.url -and (Read-Process $state.tunel) -and (Read-Process $state.web) -and (Test-Postgres)) {
        Confirm-PilotApk $state.url
        if (!$state.conexion) {
            # Migración de la primera edición. Conserva el túnel y la base de datos.
            $anterior = Read-Process $state.web
            if ($anterior) { Stop-Process -InputObject $anterior; [void]$anterior.WaitForExit(10000) }
            Start-PilotWeb $state.url
        }
        Write-Status
        return
    }
    Stop-Pilot
    try {
        Write-Output 'Preparando PostgreSQL en la carpeta privada del piloto…'
        if (!(Test-Path -LiteralPath (Join-Path $data 'PG_VERSION'))) {
            $passwordPath = Join-Path $local 'init-password.txt'
            try {
                [IO.File]::WriteAllText($passwordPath, $config.bootstrap)
                & (Join-Path $pgBin 'initdb.exe') -D $data -U $bootstrap -A scram-sha-256 `
                    --pwfile=$passwordPath --encoding=UTF8 --locale=C
                if ($LASTEXITCODE -ne 0) { throw 'No se pudo inicializar el clúster del piloto.' }
            } finally { if (Test-Path -LiteralPath $passwordPath) { Remove-Item -LiteralPath $passwordPath } }
        }
        & $pgCtl -D $data -l (Join-Path $local 'postgres.log') -o "-h 127.0.0.1 -p $pgPort" -w -t 20 start
        if ($LASTEXITCODE -ne 0) { throw 'No se pudo iniciar el clúster de prueba. Revisa .local\postgres.log.' }

        if ((Read-Database 'postgres' "SELECT count(*) FROM pg_database WHERE datname = '$dbName'") -eq '0') {
            Read-Database 'postgres' "CREATE DATABASE $dbName" | Out-Null
        }
        $envAdmin = @{
            DB_BOOTSTRAP_URL = "postgresql://${bootstrap}:$($config.bootstrap)@127.0.0.1:$pgPort/$dbName"
            DB_BOOTSTRAP_NAME = $dbName; DB_OWNER_ROLE = $owner; DB_RUNTIME_ROLE = $runtime; DB_BACKUP_ROLE = $backup
            DB_OWNER_PASSWORD = $config.owner; DB_RUNTIME_PASSWORD = $config.runtime; DB_BACKUP_PASSWORD = $config.backup
            MIGRATION_DATABASE_URL = "postgresql://${owner}:$($config.owner)@127.0.0.1:$pgPort/$dbName"
            SEED_ADMIN_USERNAME = $adminUser; SEED_MUNI_USERNAME = $muniUser
            SEED_ADMIN_PASSWORD = $config.admin; SEED_MUNI_PASSWORD = $config.muni
        }
        if ((Read-Database $dbName "SELECT count(*) FROM pg_roles WHERE rolname = '$owner'") -eq '0') {
            Invoke-Setup $node 'server/configurar-db.js' $envAdmin 'permisos-db' | Out-Null
        }
        Invoke-Setup $node 'server/migrate.js --demo' $envAdmin 'migraciones' | Out-Null
        $accounts = Read-Database $dbName "SELECT count(*) FROM usuarios WHERE usuario IN ('$adminUser', '$muniUser')"
        if ($accounts -eq '0') { Invoke-Setup $node 'server/seed-users.js' $envAdmin 'cuentas' | Out-Null }
        elseif ($accounts -ne '2') { throw 'Falta una de las cuentas locales del piloto.' }
        [IO.File]::WriteAllText($accessPath, "Alerta Barrio · Solo piloto ficticio`n`nUsuario Muni: $muniUser`nClave Muni: $($config.muni)`n`nUsuario Admin: $adminUser`nClave Admin: $($config.admin)`n`nEn el primer ingreso, vincula tu aplicación autenticadora.`n")

        Write-Output 'Abriendo la dirección HTTPS temporal…'
        Start-Tracked 'tunel' $tunnel @('tunnel', '--no-autoupdate', '--url', $localUrl)
        $url = Wait-ForTunnel
        Confirm-PilotApk $url
        Start-PilotWeb $url
        Write-Status
    } catch {
        try { Stop-Pilot } catch { Write-Warning $_.Exception.Message }
        throw
    }
} finally {
    if ($lock) { $lock.Dispose() }
}
