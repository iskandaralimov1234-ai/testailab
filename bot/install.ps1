# Копирует бота в папку Доты. Запуск: powershell -ExecutionPolicy Bypass -File install.ps1
param([string]$DotaPath)
$ErrorActionPreference = 'Stop'

if (-not $DotaPath) {
    $steam = (Get-ItemProperty 'HKCU:\Software\Valve\Steam' -ErrorAction SilentlyContinue).SteamPath
    $libraries = @($steam)
    if ($steam -and (Test-Path "$steam\steamapps\libraryfolders.vdf")) {
        $text = Get-Content "$steam\steamapps\libraryfolders.vdf" -Raw
        $libraries += [regex]::Matches($text, '"path"\s+"([^"]+)"') | ForEach-Object { $_.Groups[1].Value -replace '\\\\', '\' }
    }
    $DotaPath = $libraries | Where-Object { $_ } | ForEach-Object { "$_\steamapps\common\dota 2 beta" } |
        Where-Object { Test-Path "$_\game\dota" } | Select-Object -First 1
}
if (-not $DotaPath -or -not (Test-Path "$DotaPath\game\dota")) {
    Write-Host 'Дота не найдена. Установите Dota 2 через Steam и запустите скрипт ещё раз.'
    exit 1
}

$target = "$DotaPath\game\dota\scripts\vscripts\bots"
$marker = "$target\.sniper-bot"
if ((Test-Path $target) -and -not (Test-Path $marker) -and (Get-ChildItem $target -Force)) {
    # Там чужие скрипты: сохраняем их рядом, а не удаляем.
    $backup = "$target-backup-$(Get-Date -Format yyyyMMdd-HHmmss)"
    Move-Item $target $backup
    Write-Host "Прежние скрипты ботов сохранены: $backup"
}
New-Item -ItemType Directory -Force $target | Out-Null
Copy-Item "$PSScriptRoot\bots\*.lua" $target -Force
New-Item -ItemType File -Force $marker | Out-Null
Write-Host "Готово: $target"
