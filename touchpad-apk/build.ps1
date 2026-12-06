# 构建「Axon 触控板」APK（不依赖 Gradle：aapt2 + javac + d8 + zipalign + apksigner）
# 注意：本文件必须存为 UTF-8 with BOM，PowerShell 5.1 才不会把中文注释读坏。
$ErrorActionPreference = 'Stop'

$JAVA = "D:\Apps\android-build\jdk-17.0.2"
$SDK = "D:\Apps\android-sdk"
$BT = "$SDK\build-tools\34.0.0"
$PLATFORM = "$SDK\platforms\android-34\android.jar"
$PROJ = $PSScriptRoot
$WORK = "C:\Temp\axon-touchpad-build"
$env:JAVA_HOME = $JAVA
$env:PATH = "$JAVA\bin;$env:PATH"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

# ---- versionCode 自增（每次构建必 +1，避免覆盖安装不生效）----
$verFile = Join-Path $PROJ "version.properties"
$versionCode = 1
$versionName = "1.0"
if (Test-Path $verFile) {
    foreach ($line in Get-Content $verFile) {
        if ($line -match '^versionCode=(\d+)') { $versionCode = [int]$Matches[1] + 1 }
        if ($line -match '^versionName=(.+)') { $versionName = $Matches[1].Trim() }
    }
}
$verText = "versionCode=$versionCode`nversionName=$versionName"
[System.IO.File]::WriteAllText($verFile, $verText, $utf8NoBom)
Write-Host "versionCode=$versionCode versionName=$versionName"

# ---- 复制到 ASCII 工作目录（aapt2 不认中文路径）----
Remove-Item $WORK -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $WORK | Out-Null
Copy-Item (Join-Path $PROJ "res") $WORK -Recurse -Force
Copy-Item (Join-Path $PROJ "assets") $WORK -Recurse -Force
Copy-Item (Join-Path $PROJ "src") $WORK -Recurse -Force
Copy-Item (Join-Path $PROJ "AndroidManifest.xml") $WORK -Force
if (Test-Path (Join-Path $PROJ "libs")) {
    Copy-Item (Join-Path $PROJ "libs") $WORK -Recurse -Force
}

$manifest = Join-Path $WORK "AndroidManifest.xml"
$mf = [System.IO.File]::ReadAllText($manifest)
$mf = $mf -replace 'android:versionCode="\d+"', "android:versionCode=`"$versionCode`""
$mf = $mf -replace 'android:versionName="[^"]+"', "android:versionName=`"$versionName`""
[System.IO.File]::WriteAllText($manifest, $mf, $utf8NoBom)

$OUT = Join-Path $WORK "build"
New-Item -ItemType Directory -Force $OUT | Out-Null

Write-Host "[1/6] aapt2 compile"
& "$BT\aapt2.exe" compile --dir "$WORK\res" -o "$OUT\compiled.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

Write-Host "[2/6] aapt2 link"
& "$BT\aapt2.exe" link -o "$OUT\app-unsigned.apk" -I $PLATFORM `
    --manifest $manifest --java "$OUT\gen" `
    --min-sdk-version 23 --target-sdk-version 34 `
    --version-code $versionCode --version-name $versionName `
    -A "$WORK\assets" "$OUT\compiled.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

Write-Host "[3/6] javac"
$srcs = @(Get-ChildItem "$WORK\src" -Recurse -Filter *.java | ForEach-Object { $_.FullName })
$rs = @(Get-ChildItem "$OUT\gen" -Recurse -Filter *.java -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
$libs = @(Get-ChildItem "$WORK\libs" -Filter *.jar -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
$all = $srcs + $rs
$cp = $PLATFORM
if ($libs.Count -gt 0) { $cp = $PLATFORM + ";" + ($libs -join ";") }
# javac 会把警告写到 stderr，Stop 模式会误判成失败，这里临时放宽
$ErrorActionPreference = 'Continue'
& "$JAVA\bin\javac.exe" -encoding UTF-8 -source 8 -target 8 -bootclasspath $PLATFORM -cp $cp -d "$OUT\classes" $all 2>&1 | ForEach-Object { Write-Host $_ }
$javacExit = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($javacExit -ne 0) { throw "javac failed (exit $javacExit)" }
if (-not (Test-Path "$OUT\classes\com\axon\touchpad\MainActivity.class")) { throw "javac produced no class" }

Write-Host "[4/6] d8"
New-Item -ItemType Directory -Force "$OUT\dex" | Out-Null
& "$JAVA\bin\jar.exe" cf "$OUT\classes.jar" -C "$OUT\classes" .
$d8Inputs = @("$OUT\classes.jar") + $libs
$ErrorActionPreference = 'Continue'
& "$BT\d8.bat" --lib $PLATFORM --release --output "$OUT\dex" $d8Inputs 2>&1 | ForEach-Object { Write-Host $_ }
$d8Exit = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($d8Exit -ne 0) { throw "d8 failed (exit $d8Exit)" }
if (-not (Test-Path "$OUT\dex\classes.dex")) { throw "d8 produced no dex" }

Write-Host "[5/6] pack dex + zipalign"
& "$JAVA\bin\jar.exe" uf "$OUT\app-unsigned.apk" -C "$OUT\dex" classes.dex
& "$BT\zipalign.exe" -f 4 "$OUT\app-unsigned.apk" "$OUT\app-aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

Write-Host "[6/6] sign"
$ks = Join-Path $PROJ "debug.keystore"
if (-not (Test-Path $ks)) {
    & "$JAVA\bin\keytool.exe" -genkeypair -keystore $ks -storepass android -keypass android `
        -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 `
        -dname "CN=Android Debug,O=Android,C=US" 2>$null | Out-Null
}
$ErrorActionPreference = 'Continue'
& "$BT\apksigner.bat" sign --ks $ks --ks-pass pass:android --key-pass pass:android `
    --out "$OUT\AxonTouchpad.apk" "$OUT\app-aligned.apk"
$signExit = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($signExit -ne 0) { throw "apksigner failed (exit $signExit)" }
# ---- 产物复制回项目，并放进服务端 web 目录 ----
$finalDir = Join-Path $PROJ "build"
New-Item -ItemType Directory -Force $finalDir | Out-Null
Copy-Item "$OUT\AxonTouchpad.apk" (Join-Path $finalDir "AxonTouchpad.apk") -Force
$webDir = Join-Path (Split-Path $PROJ -Parent) "server\web"
New-Item -ItemType Directory -Force $webDir | Out-Null
Copy-Item "$OUT\AxonTouchpad.apk" (Join-Path $webDir "axon.apk") -Force

# 服务端 /version 读这个文件，手机上也能核对装的是哪一版
$verStamp = "$versionCode|$versionName"
[System.IO.File]::WriteAllText((Join-Path $webDir "axon-version.txt"), $verStamp, $utf8NoBom)

Write-Host ""
Write-Host "APK: $(Join-Path $finalDir 'AxonTouchpad.apk')  versionCode=$versionCode"
Write-Host "下载: $(Join-Path $webDir 'axon.apk')"
Get-Item "$OUT\AxonTouchpad.apk" | Select-Object Name, @{n = 'MB'; e = { [math]::Round($_.Length / 1MB, 2) } }
