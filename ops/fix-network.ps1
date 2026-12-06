# 网络稳定性修复（需要管理员）：DNS + 网卡省电
# 不碰 frpc/frps，不碰任何其它服务
$ErrorActionPreference = 'Continue'
$logPath = "D:\Apps\axon-touchpad\netfix.log"
$null = Start-Transcript -Path $logPath -Append
Write-Host "=== 开始修复 $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ==="

# 1) DNS 改为阿里/腾讯，绕开手机热点自带 DNS 的不稳定
try {
    Set-DnsClientServerAddress -InterfaceAlias "WLAN" -ServerAddresses @("223.5.5.5", "119.29.29.29") -ErrorAction Stop
    Write-Host "[OK] DNS 已改为 223.5.5.5 / 119.29.29.29"
} catch {
    Write-Host "[FAIL] DNS 修改失败: $_"
}

# 2) 关闭「允许计算机关闭此设备以节约电源」
try {
    $base = "HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e972-e325-11ce-bfc1-08002be10318}"
    $found = $false
    Get-ChildItem $base -ErrorAction SilentlyContinue | ForEach-Object {
        $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
        if ($p.DriverDesc -like "*Wireless-AC 9560*") {
            Write-Host "[INFO] 网卡实例 $($_.PSChildName): $($p.DriverDesc)"
            Set-ItemProperty -Path $_.PSPath -Name "PnPCapabilities" -Value 24 -Type DWord -ErrorAction SilentlyContinue
            Write-Host "[OK] PnPCapabilities=24（禁用网卡节能）"
            $found = $true
        }
    }
    if (-not $found) { Write-Host "[WARN] 没找到 Wireless-AC 9560 实例" }
} catch {
    Write-Host "[FAIL] 省电设置失败: $_"
}

# 3) 打印当前漫游/节能相关设置，供后续判断
Get-NetAdapterAdvancedProperty -Name "WLAN" -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -match "漫游|节能|传输电源|U-APSD" } |
    Select-Object DisplayName, DisplayValue |
    Format-Table -AutoSize | Out-String | Write-Host

# 4) 重启网卡让设置生效（会断网几秒）
try {
    Restart-NetAdapter -Name "WLAN" -Confirm:$false -ErrorAction Stop
    Write-Host "[OK] WLAN 已重启"
} catch {
    Write-Host "[WARN] 网卡重启失败: $_"
}

Write-Host "=== 完成 $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ==="
Stop-Transcript
