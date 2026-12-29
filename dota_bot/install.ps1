# Копирует бота в папку Доты. Запуск: powershell -ExecutionPolicy Bypass -File install.ps1
param([string]$DotaPath)
$ErrorActionPreference = 'Stop'

[Console]::OutputEncoding = [Text.Encoding]::UTF8
trap { Write-Host "Ошибка: $_" -ForegroundColor Red; Write-Host 'Пришлите этот текст или снимок окна.'; exit 1 }

# Из любой папки внутри Доты или Steam получает папку "dota 2 beta".
function Find-Dota([string]$Path) {
    $path = $Path.Trim().Trim('"').TrimEnd('\', '/')
    while ($path) {
        foreach ($try in $path, "$path\steamapps\common\dota 2 beta") { if (Test-Path -LiteralPath "$try\game\dota") { return $try } }
        $path = Split-Path $path -Parent
    }
}

if ($DotaPath) { $DotaPath = Find-Dota $DotaPath }
else {
    $steam = @(
        (Get-ItemProperty 'HKCU:\Software\Valve\Steam' -ErrorAction SilentlyContinue).SteamPath
        (Get-ItemProperty 'HKLM:\SOFTWARE\WOW6432Node\Valve\Steam' -ErrorAction SilentlyContinue).InstallPath
    ) | Where-Object { $_ }
    $libraries = @($steam)
    foreach ($root in $steam) {
        if (Test-Path "$root\steamapps\libraryfolders.vdf") {
            $text = Get-Content "$root\steamapps\libraryfolders.vdf" -Raw -Encoding UTF8
            $libraries += [regex]::Matches($text, '"path"\s+"([^"]+)"') | ForEach-Object { $_.Groups[1].Value -replace '\\\\', '\' }
        }
    }
    foreach ($drive in (Get-PSDrive -PSProvider FileSystem).Root) {
        foreach ($name in 'Steam', 'SteamLibrary', 'Games\Steam', 'Games\SteamLibrary', 'Program Files (x86)\Steam', 'Program Files\Steam') { $libraries += "$drive$name" }
    }
    $DotaPath = $libraries | ForEach-Object { "$_\steamapps\common\dota 2 beta" } |
        Where-Object { Test-Path -LiteralPath "$_\game\dota" } | Select-Object -First 1
    if (-not $DotaPath) {
        Write-Host 'Сам Доту не нашёл. В Steam: правая кнопка по Dota 2, Управление, Просмотреть локальные файлы.'
        Write-Host 'Скопируйте путь из адресной строки открывшейся папки, вставьте сюда и нажмите Enter.'
        $answer = try { Read-Host 'Путь' } catch { '' }
        if ($answer) { $DotaPath = Find-Dota $answer }
    }
}
if (-not $DotaPath) {
    Write-Host 'Дота не найдена, бот не установлен.' -ForegroundColor Red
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
Write-Host "Готово, бот установлен: $target" -ForegroundColor Green
Write-Host 'Теперь в Доте создайте лобби: сервер Local Host, скрипт ботов Local Dev Script.'
