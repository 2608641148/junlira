# 安装 Intel Wi-Fi 驱动 24.80.0（需要管理员）
$ErrorActionPreference = 'Continue'
$exe = "D:\Apps\axon-touchpad\drivers\WiFi-24.80.0-Driver64-Win10-Win11.exe"
$log = "D:\Apps\axon-touchpad\driver-install.log"
$null = Start-Transcript -Path $log -Append
Write-Host "=== 安装开始 $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ==="
$before = (Get-NetAdapter -Name "WLAN").DriverVersion
Write-Host "安装前驱动版本: $before"

Write-Host "运行安装器（静默 -s）..."
$p = Start-Process -FilePath $exe -ArgumentList "-s" -PassThru
$null = $p.WaitForExit(900000)
Write-Host "安装器退出码: $($p.ExitCode)"

Start-Sleep -Seconds 5
$after = (Get-NetAdapter -Name "WLAN").DriverVersion
Write-Host "安装后驱动版本: $after"
if ($after -ne $before) { Write-Host "[OK] 驱动已更新" } else { Write-Host "[WARN] 版本未变化，可能需要交互安装" }
Write-Host "=== 完成 $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ==="
Stop-Transcript
