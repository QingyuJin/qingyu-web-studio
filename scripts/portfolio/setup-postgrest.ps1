$ErrorActionPreference = 'Stop'
$directory = Join-Path $PSScriptRoot '../../node_modules/.portfolio'
New-Item -ItemType Directory -Force -Path $directory | Out-Null
$archive = Join-Path $directory 'postgrest.zip'
Invoke-WebRequest -Uri 'https://github.com/PostgREST/postgrest/releases/download/v16.8/postgrest-v16.8-windows-x86-64.zip' -OutFile $archive
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne 'e78d098287053bd4cdc81158a96028f45257210a2509e4f47828c22ac648e750') {
    throw 'The archive differs from the pinned PostgREST 16.8 Windows x64 release.'
}
Expand-Archive -LiteralPath $archive -DestinationPath $directory -Force
