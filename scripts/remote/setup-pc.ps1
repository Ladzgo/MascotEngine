# Mascot Engine: turn this Windows PC into the Blender render box for the Mac (docs/REMOTE-RENDER.md).
# Run once in an ADMIN PowerShell:  powershell -ExecutionPolicy Bypass -File setup-pc.ps1 -MacKey "ssh-ed25519 AAAA... laci@mac"
param([Parameter(Mandatory = $true)][string]$MacKey)
$ErrorActionPreference = 'Stop'

Write-Host '1/5 OpenSSH Server (built into Windows)'
$cap = Get-WindowsCapability -Online | Where-Object Name -like 'OpenSSH.Server*'
if ($cap.State -ne 'Installed') { Add-WindowsCapability -Online -Name $cap.Name | Out-Null }
Set-Service -Name sshd -StartupType Automatic; Start-Service sshd
if (-not (Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -DisplayName 'OpenSSH Server (sshd)' -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 | Out-Null }

Write-Host '2/5 Mac key (admins read C:\ProgramData\ssh\administrators_authorized_keys, others ~\.ssh\authorized_keys)'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$file = if ($isAdmin) { 'C:\ProgramData\ssh\administrators_authorized_keys' } else { "$env:USERPROFILE\.ssh\authorized_keys" }
New-Item -ItemType Directory -Force -Path (Split-Path $file) | Out-Null
if (-not (Test-Path $file) -or -not (Select-String -Path $file -SimpleMatch $MacKey -Quiet)) { Add-Content -Path $file -Value $MacKey }
if ($isAdmin) { icacls $file /inheritance:r /grant 'Administrators:F' /grant 'SYSTEM:F' | Out-Null }

Write-Host '3/5 Blender 5.3 and ffmpeg (winget, free)'
$ErrorActionPreference = 'Continue'  # a package that is already installed or a winget hiccup must not stop the rest
if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { Write-Warning 'winget is missing: install "App Installer" from the Microsoft Store, then run this script again' }
winget install --id BlenderFoundation.Blender --version 5.3.0 -e --accept-source-agreements --accept-package-agreements --silent
winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements --silent

Write-Host '4/5 Tailscale (free private network: reach this PC from the Mac anywhere, no port forwarding)'
winget install --id Tailscale.Tailscale -e --accept-source-agreements --accept-package-agreements --silent
Write-Host '   -> open Tailscale from the Start menu and sign in with the SAME account as on the Mac.'

Write-Host '5/5 Check'
$blender = 'C:\Program Files\Blender Foundation\Blender 5.3\blender.exe'
if (Test-Path $blender) { & $blender -v | Select-Object -First 1 } else { Write-Warning "Blender not found at ${blender} - set BLENDER_REMOTE_BIN on the Mac to its path" }
Write-Host "Done. PC user name: $env:USERNAME   Tailscale name: run 'tailscale status' after signing in."
