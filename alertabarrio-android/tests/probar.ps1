[CmdletBinding()]
param(
    [string]$AndroidSdk = '',
    [string]$Jdk = '',
    [string]$UrlPiloto = '',
    [string]$ClavePublicaPiloto = ''
)
$ErrorActionPreference = 'Stop'
if (-not $AndroidSdk) {
    $AndroidSdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { 'C:\Program Files (x86)\Android\android-sdk' }
}
if (-not $Jdk) {
    $Jdk = $env:JAVA_HOME
    if (-not $Jdk) { throw 'Configura JAVA_HOME con el JDK 21 o indica -Jdk.' }
}
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$java = Join-Path $Jdk 'bin\java.exe'
$javac = Join-Path $Jdk 'bin\javac.exe'
$androidJar = Join-Path $AndroidSdk 'platforms\android-34\android.jar'
foreach ($tool in @($java, $javac, $androidJar)) {
    if (-not (Test-Path -LiteralPath $tool -PathType Leaf)) { throw "Falta la herramienta local: $tool" }
}
$output = Join-Path $projectRoot ('app\build\pruebas-jvm-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $output -Force | Out-Null
$modelos = Join-Path $projectRoot 'app\src\main\java\cl\alertabarrio\app\modelo'
$politica = Join-Path $projectRoot 'app\src\main\java\cl\alertabarrio\app\servicio\CriterioGps.java'
$sources = @(Get-ChildItem -LiteralPath $modelos -Filter '*.java' -File) +
    @(Get-Item -LiteralPath $politica) + @(Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*Test.java' -File)
$sourceList = Join-Path $output 'sources.txt'
$sourceLines = @($sources | ForEach-Object { '"' + $_.FullName.Replace('\', '/') + '"' })
[IO.File]::WriteAllLines($sourceList, $sourceLines, [Text.UTF8Encoding]::new($false))
& $javac --release 8 -encoding UTF-8 -classpath $androidJar -d $output ('@' + $sourceList)
if ($LASTEXITCODE -ne 0) { throw 'No se pudieron compilar las pruebas Java.' }
foreach ($suite in @('ModelosTest', 'cl.alertabarrio.app.modelo.CifradoPendienteTest', 'cl.alertabarrio.app.servicio.GpsPolicyTest', 'cl.alertabarrio.app.modelo.AdjuntosTest')) {
    & $java -ea -classpath ($output + ';' + $androidJar) $suite
    if ($LASTEXITCODE -ne 0) { throw "Falló la prueba: $suite" }
}
if ([bool]$UrlPiloto -ne [bool]$ClavePublicaPiloto) { throw 'Indica dirección y clave pública juntas para la prueba en línea.' }
$piloto = if ($UrlPiloto) { @($UrlPiloto, $ClavePublicaPiloto) } else { @() }
& $java -ea -classpath ($output + ';' + $androidJar) cl.alertabarrio.app.modelo.ConexionPilotoTest @piloto
if ($LASTEXITCODE -ne 0) { throw 'Falló la prueba de conexión del piloto.' }
Write-Output 'Las cinco suites JVM pasaron. La interfaz, el GPS, el selector de archivos y AndroidKeyStore requieren comprobación en Android.'
