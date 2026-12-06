# 网络稳定性监测：每 3 秒 ping 网关和公网，记录失败时刻
$log = "D:\Apps\axon-touchpad\netmon.log"
if (Test-Path $log) { Remove-Item $log -Force }
"# 开始监测 $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') 网关=192.168.135.156 公网=223.5.5.5" | Set-Content $log -Encoding UTF8
for ($i = 0; $i -lt 120; $i++) {
    $t = Get-Date -Format "HH:mm:ss"
    $gw = Test-Connection -ComputerName "192.168.135.156" -Count 1 -Quiet -ErrorAction SilentlyContinue
    $net = Test-Connection -ComputerName "223.5.5.5" -Count 1 -Quiet -ErrorAction SilentlyContinue
    $dns = $false
    try { $null = Resolve-DnsName -Name "baidu.com" -Type A -DnsOnly -ErrorAction Stop; $dns = $true } catch { }
    $line = "$t gw=$gw net=$net dns=$dns"
    if (-not $gw -or -not $net -or -not $dns) { $line = "!! " + $line }
    $line | Add-Content $log -Encoding UTF8
    Start-Sleep -Seconds 3
}
"# 结束 $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" | Add-Content $log -Encoding UTF8
