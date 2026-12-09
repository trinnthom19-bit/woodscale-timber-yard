$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) {
    throw "csc.exe not found at $csc"
}

$outExe = Join-Path $root "WoodScale.exe"
$srcFiles = Get-ChildItem (Join-Path $root "src\*.cs") | ForEach-Object { $_.FullName }

& $csc /nologo /target:winexe /platform:anycpu /optimize+ /codepage:65001 /utf8output `
    /out:$outExe `
    /reference:System.dll `
    /reference:System.Core.dll `
    /reference:System.Drawing.dll `
    /reference:System.Windows.Forms.dll `
    /reference:System.Web.Extensions.dll `
    /reference:System.Management.dll `
    $srcFiles

if ($LASTEXITCODE -ne 0) {
    throw "Compilation failed with exit code $LASTEXITCODE"
}

$docsDir = Join-Path $root "docs"
New-Item -ItemType Directory -Force -Path $docsDir | Out-Null
Copy-Item -Path (Join-Path $root "web\*") -Destination $docsDir -Force

Write-Host "Build succeeded: $outExe (and synced web -> docs for GitHub Pages)" -ForegroundColor Green
