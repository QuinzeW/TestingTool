Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$workDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $workDir

$processedDirName = "Sources traitées"
$processedDir = Join-Path $workDir $processedDirName
$tmpRoot = Join-Path $workDir "tmp"

$sessionDirs = @(
  Get-ChildItem -Path $workDir -Directory | Where-Object {
    $_.Name -notin @($processedDirName, "tmp")
  } | Sort-Object Name
)

if ($sessionDirs.Count -eq 0) {
  Write-Host "Aucun dossier de session trouvé dans $workDir" -ForegroundColor Yellow
  exit 0
}

Write-Host "File d'attente : $($sessionDirs.Count) dossier(s) à traiter." -ForegroundColor Cyan

foreach ($sessionDir in $sessionDirs) {
  Write-Host "`n=== Traitement du dossier : $($sessionDir.Name) ===" -ForegroundColor Cyan

  $webmFiles = @(
    Get-ChildItem -Path $sessionDir.FullName -Filter "*.webm" | Sort-Object Name
  )

  if ($webmFiles.Count -eq 0) {
    Write-Host "Aucun fichier .webm dans '$($sessionDir.Name)', dossier ignoré." -ForegroundColor Yellow
    continue
  }

  $firstBase = $webmFiles[0].BaseName
  if ($firstBase -match "_part-0000$") {
    $finalBase = $firstBase -replace "_part-0000$", "_complet"
  } elseif ($firstBase -match "part-0000$") {
    $finalBase = $firstBase -replace "part-0000$", "_complet"
  } else {
    $finalBase = "${firstBase}_complet"
  }
  $finalName = "$finalBase.mp4"
  $finalPath = Join-Path $workDir $finalName

  $sessionTmp = Join-Path $tmpRoot $sessionDir.Name
  if (Test-Path $sessionTmp) {
    Remove-Item -Recurse -Force $sessionTmp
  }
  New-Item -ItemType Directory -Force -Path $sessionTmp | Out-Null

  $i = 0
  foreach ($file in $webmFiles) {
    $out = Join-Path $sessionTmp ("seg-{0:D4}.mp4" -f $i)
    Write-Host "Conversion de $($file.Name) -> seg-$("{0:D4}" -f $i).mp4..."
    ffmpeg -loglevel warning -err_detect ignore_err -i $file.FullName `
      -vf "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=black,fps=24" `
      -c:v libx264 -crf 28 -preset veryfast -c:a aac -b:a 96k $out
    $i++
  }

  $segFiles = @(
    Get-ChildItem -Path $sessionTmp -Filter "seg-*.mp4" | Sort-Object Name
  )
  $listPath = Join-Path $sessionTmp "liste.txt"
  $segFiles | ForEach-Object { "file '$($_.FullName)'" } | Set-Content -Encoding Ascii $listPath

  Write-Host "Assemblage vers $finalPath..."
  ffmpeg -loglevel warning -f concat -safe 0 -i $listPath -c copy $finalPath

  Remove-Item -Recurse -Force $sessionTmp
  if ((Test-Path $tmpRoot) -and -not @(Get-ChildItem -Path $tmpRoot -Force).Count) {
    Remove-Item -Force $tmpRoot
  }

  New-Item -ItemType Directory -Force -Path $processedDir | Out-Null
  $destDir = Join-Path $processedDir $sessionDir.Name
  if (Test-Path $destDir) {
    $stamp = Get-Date -Format "yyyy-MM-dd_HH-mm-ss"
    $destDir = Join-Path $processedDir "$($sessionDir.Name)_$stamp"
  }

  Move-Item -Path $sessionDir.FullName -Destination $destDir
  Write-Host "Dossier déplacé vers : $destDir" -ForegroundColor Green
}

Write-Host "`nTous les dossiers de la file ont été traités." -ForegroundColor Green