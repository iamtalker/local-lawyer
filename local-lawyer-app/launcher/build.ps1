$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$app = Split-Path $here -Parent
$csc = Get-ChildItem "$env:WINDIR\Microsoft.NET\Framework64\*\csc.exe" -ErrorAction SilentlyContinue |
    Sort-Object FullName | Select-Object -Last 1
if (-not $csc) { throw 'Windows .NET Framework C# compiler (csc.exe) was not found.' }
$top = Split-Path $app -Parent
$out = Join-Path $top 'local-lawyer.exe'
& $csc.FullName /nologo /target:winexe /codepage:65001 /optimize+ /utf8output "/out:$out" /reference:System.dll /reference:System.Windows.Forms.dll (Join-Path $here 'LocalLawyer.cs')
if ($LASTEXITCODE -ne 0) { throw "Build failed ($LASTEXITCODE)." }
"Created: $out"
