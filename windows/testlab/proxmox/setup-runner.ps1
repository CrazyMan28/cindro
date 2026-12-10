# First-logon setup for the Proxmox Windows runner VM (runs as admin).
$ErrorActionPreference='SilentlyContinue'
# OpenSSH server
Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0
Set-Service sshd -StartupType Automatic; Start-Service sshd
New-Item -Path "HKLM:\SOFTWARE\OpenSSH" -Force | Out-Null
New-ItemProperty -Path "HKLM:\SOFTWARE\OpenSSH" -Name DefaultShell -Value "C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe" -PropertyType String -Force | Out-Null
$ak="$env:ProgramData\ssh\administrators_authorized_keys"
Set-Content -Path $ak -Value "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM4yiBFYSrDHjt6LAZmgxt/L5NgpvQ5EsXqYMjAzYUan k2-gha-runner" -Encoding ascii
icacls $ak /inheritance:r /grant "Administrators:F" /grant "SYSTEM:F"
New-NetFirewallRule -Name sshd -DisplayName "OpenSSH" -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22
# Static IP .241
$if=(Get-NetAdapter | Where-Object {$_.Status -eq 'Up'} | Select-Object -First 1).Name
netsh interface ip set address name="$if" static 192.168.0.241 255.255.255.0 192.168.0.1
netsh interface ip set dns name="$if" static 1.1.1.1
# Disable sleep
powercfg /change standby-timeout-ac 0; powercfg /change monitor-timeout-ac 0
"setup done" | Out-File C:\setup-done.txt
