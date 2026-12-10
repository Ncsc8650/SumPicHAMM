$ErrorActionPreference = "Stop"
$ProjectDir = Split-Path -Parent $PSScriptRoot
$TargetBat = Join-Path $ProjectDir "start_sumpic.bat"
$IconPath = Join-Path $ProjectDir "static\sumpic.ico"
$DesktopDir = [Environment]::GetFolderPath("Desktop")
$ShortcutPath = Join-Path $DesktopDir "SumPic Studio.lnk"

$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = $TargetBat
$Shortcut.WorkingDirectory = $ProjectDir
$Shortcut.IconLocation = "$IconPath,0"
$Shortcut.Description = "SumPic Studio - 16:9 Freeform Pastel Collage Generator"
$Shortcut.Save()

Write-Output "Created Desktop shortcut: $ShortcutPath"
