[CmdletBinding()]
param(
    [string]$ApiBaseUrl = '',
    [string]$AndroidSdk = '',
    [string]$Jdk = '',
    [string]$SalidaApk = '',
    [string]$ClavePublicaPiloto = ''
)

$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\')
$buildRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot 'app\build'))
if (-not $buildRoot.StartsWith($projectRoot + '\app\', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'La carpeta de compilación está fuera del proyecto.'
}
$apk = Join-Path $buildRoot 'outputs\apk\debug\AlertaBarrio-prueba.apk'
if ($SalidaApk) {
    $apk = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($SalidaApk)
    if ([IO.Path]::GetExtension($apk) -ne '.apk') { throw 'SalidaApk debe indicar un archivo .apk.' }
}

if (-not $AndroidSdk) {
    $AndroidSdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { 'C:\Program Files (x86)\Android\android-sdk' }
}
if (-not $Jdk) {
    $Jdk = $env:JAVA_HOME
    if (-not $Jdk) { throw 'Configura JAVA_HOME con el JDK 21 o indica -Jdk.' }
}
$AndroidSdk = [IO.Path]::GetFullPath($AndroidSdk)
$Jdk = [IO.Path]::GetFullPath($Jdk)
$buildTools = Join-Path $AndroidSdk 'build-tools\34.0.0'
$androidJar = Join-Path $AndroidSdk 'platforms\android-34\android.jar'
$tools = @{
    aapt2 = Join-Path $buildTools 'aapt2.exe'
    javac = Join-Path $Jdk 'bin\javac.exe'
    jar = Join-Path $Jdk 'bin\jar.exe'
    keytool = Join-Path $Jdk 'bin\keytool.exe'
    d8 = Join-Path $buildTools 'd8.bat'
    zipalign = Join-Path $buildTools 'zipalign.exe'
    apksigner = Join-Path $buildTools 'apksigner.bat'
}
foreach ($tool in @($tools.Values) + @($androidJar)) {
    if (-not (Test-Path -LiteralPath $tool -PathType Leaf)) {
        throw "Falta una herramienta local: $tool. Este script no descarga ni instala dependencias."
    }
}

$api = ''
if ($ApiBaseUrl) {
    $uri = $null
    $controles = @($ApiBaseUrl.ToCharArray() | Where-Object { [char]::IsControl($_) })
    if (-not [Uri]::TryCreate($ApiBaseUrl, [UriKind]::Absolute, [ref]$uri) -or
        $uri.Scheme -ne 'https' -or -not $uri.Host -or $uri.UserInfo -or $uri.Query -or $uri.Fragment -or
        $controles.Count -gt 0 -or $ApiBaseUrl.Contains('\')) {
        throw 'ApiBaseUrl debe ser HTTPS y no contener credenciales, consulta ni fragmento.'
    }
    $api = $uri.AbsoluteUri.TrimEnd('/').Replace("'", '%27')
    if ($uri.AbsolutePath -eq '/') { $api += '/api' }
    elseif ($uri.AbsolutePath -notin @('/api', '/api/')) {
        throw 'ApiBaseUrl debe ser el origen del servidor o su ruta /api, sin otros prefijos.'
    }
}

if ($ClavePublicaPiloto -and ($api -cnotmatch '^https://[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com/api$' -or
        $ClavePublicaPiloto -cnotmatch '^[A-Za-z0-9+/]{122}==$')) {
    throw 'La edición del piloto requiere una dirección temporal y una clave pública P-256.'
}

function Invoke-Checked([string]$Executable, [string[]]$ToolArguments) {
    & $Executable @ToolArguments
    if ($LASTEXITCODE -ne 0) { throw "Una herramienta de compilación terminó con código ${LASTEXITCODE}: $([IO.Path]::GetFileName($Executable))." }
}

$javaAnterior = $env:JAVA_HOME
$sdkAnterior = $env:ANDROID_HOME
$pathAnterior = $env:PATH
$stage = Join-Path $buildRoot ('manual-' + [guid]::NewGuid().ToString('N'))
$success = $false
try {
    $env:JAVA_HOME = $Jdk
    $env:ANDROID_HOME = $AndroidSdk
    $env:PATH = (Join-Path $Jdk 'bin') + ';' + $env:PATH
    $classes = Join-Path $stage 'classes'
    $javaGenerado = Join-Path $stage 'java'
    $resGenerados = Join-Path $stage 'res\values'
    $dex = Join-Path $stage 'dex'
    $output = Split-Path -Parent $apk
    foreach ($directory in @($classes, $javaGenerado, $resGenerados, $dex, $output)) {
        New-Item -ItemType Directory -Path $directory -Force | Out-Null
    }
    $utf8 = [Text.UTF8Encoding]::new($false)
    $demo = if ($api) { 'false' } else { 'true' }
    $escapedApi = [Security.SecurityElement]::Escape($api)
    $configXml = "<?xml version=`"1.0`" encoding=`"utf-8`"?><resources><bool name=`"modo_demo`">$demo</bool><string name=`"api_base_url`" translatable=`"false`" formatted=`"false`">$escapedApi</string></resources>"
    $configXml = $configXml.Replace('</resources>', ('<string name="clave_piloto" translatable="false" formatted="false">' + $ClavePublicaPiloto + '</string></resources>'))
    [IO.File]::WriteAllText((Join-Path $resGenerados 'config.xml'), $configXml, $utf8)

    $compiledRes = Join-Path $stage 'resources.zip'
    $compiledConfig = Join-Path $stage 'config.zip'
    $resourceApk = Join-Path $stage 'resources.apk'
    Invoke-Checked $tools.aapt2 @('compile', '--dir', (Join-Path $projectRoot 'app\src\main\res'), '-o', $compiledRes)
    Invoke-Checked $tools.aapt2 @('compile', '--dir', (Split-Path -Parent $resGenerados), '-o', $compiledConfig)
    Invoke-Checked $tools.aapt2 @('link', '-I', $androidJar, '--manifest', (Join-Path $projectRoot 'app\src\main\AndroidManifest.xml'),
        '--java', $javaGenerado, '--auto-add-overlay', '-R', $compiledRes, '-R', $compiledConfig, '-o', $resourceApk)

    $sources = @(Get-ChildItem -LiteralPath (Join-Path $projectRoot 'app\src\main\java') -Filter '*.java' -Recurse -File) +
        @(Get-ChildItem -LiteralPath $javaGenerado -Filter '*.java' -Recurse -File)
    if (-not $sources.Count) { throw 'No se encontraron fuentes Java.' }
    $sourceList = Join-Path $stage 'sources.txt'
    $sourceLines = @($sources | ForEach-Object { '"' + $_.FullName.Replace('\', '/') + '"' })
    [IO.File]::WriteAllLines($sourceList, $sourceLines, $utf8)
    # JDK21 omite nombres de parámetros sintéticos sin esta bandera; el D8 de
    # build-tools34 falla con esos metadatos en las clases anónimas.
    Invoke-Checked $tools.javac @('--release', '8', '-parameters', '-encoding', 'UTF-8', '-classpath', $androidJar, '-d', $classes, ('@' + $sourceList))
    $classesJar = Join-Path $stage 'classes.jar'
    Invoke-Checked $tools.jar @('--create', '--file', $classesJar, '-C', $classes, '.')
    Invoke-Checked $tools.d8 @('--min-api', '26', '--lib', $androidJar, '--output', $dex, $classesJar)

    $archive = [IO.Compression.ZipFile]::Open($resourceApk, [IO.Compression.ZipArchiveMode]::Update)
    try {
        foreach ($dexFile in Get-ChildItem -LiteralPath $dex -Filter '*.dex' -File) {
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $dexFile.FullName, $dexFile.Name, [IO.Compression.CompressionLevel]::Optimal) | Out-Null
        }
    } finally { $archive.Dispose() }
    $alignedApk = Join-Path $stage 'aligned.apk'
    Invoke-Checked $tools.zipalign @('-f', '-p', '4', $resourceApk, $alignedApk)

    $keyDirectory = Join-Path $buildRoot '.firma-prueba'
    New-Item -ItemType Directory -Path $keyDirectory -Force | Out-Null
    $key = Join-Path $keyDirectory 'debug.keystore'
    if (-not (Test-Path -LiteralPath $key)) {
        Invoke-Checked $tools.keytool @('-genkeypair', '-keystore', $key, '-alias', 'androiddebugkey', '-storetype', 'JKS',
            '-storepass', 'androiddebug', '-keypass', 'androiddebug', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
            '-dname', 'CN=Alerta Barrio Demo,O=Alerta Barrio,C=CL', '-noprompt')
    }
    Invoke-Checked $tools.apksigner @('sign', '--ks', $key, '--ks-key-alias', 'androiddebugkey', '--ks-pass', 'pass:androiddebug',
        '--key-pass', 'pass:androiddebug', '--min-sdk-version', '26', '--v1-signing-enabled', 'false',
        '--v2-signing-enabled', 'true', '--v3-signing-enabled', 'true', '--v4-signing-enabled', 'false', '--out', $apk, $alignedApk)
    Invoke-Checked $tools.apksigner @('verify', '--verbose', $apk)
    Invoke-Checked $tools.zipalign @('-c', '-p', '4', $apk)
    Invoke-Checked $tools.aapt2 @('dump', 'badging', $apk)
    $hash = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText(($apk + '.sha256'), $hash + '  ' + (Split-Path -Leaf $apk) + [Environment]::NewLine, $utf8)
    Write-Output "APK generado: $apk"
    Write-Output $(if ($api) { 'Modo servidor HTTPS configurado.' } else { 'Modo demostración: no envía reportes a una municipalidad.' })
    $success = $true
} finally {
    $env:JAVA_HOME = $javaAnterior
    $env:ANDROID_HOME = $sdkAnterior
    $env:PATH = $pathAnterior
    if ($success) {
        $cleanup = [IO.Path]::GetFullPath($stage)
        if (-not $cleanup.StartsWith($buildRoot + '\', [StringComparison]::OrdinalIgnoreCase) -or
            (Split-Path -Leaf $cleanup) -notmatch '^manual-[a-f0-9]{32}$') {
            throw 'No se eliminó una ruta de compilación inesperada.'
        }
        Remove-Item -LiteralPath $cleanup -Recurse -Force
    }
}
