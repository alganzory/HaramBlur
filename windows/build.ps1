$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
New-Item -Type Directory -Force cache,app/web/models | Out-Null
function Receive-Asset($url,$path,$hash){
    if(!(Test-Path $path)){curl.exe -fsSL $url -o $path}
    if((Get-FileHash $path).Hash -ne $hash){throw "Unexpected checksum for $path"}
}
Receive-Asset 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.2903.40/microsoft.web.webview2.1.0.2903.40.nupkg' cache/wv.zip EF128016DD1E51C59178C827ED5B8AA3322C57AFA8675D930F8109505542AD74
if(!(Test-Path cache/wv)){Expand-Archive cache/wv.zip cache/wv}
$models=@{
'blazeface.bin'='DC9A97FDC50BC43216554BDD69AA3E7B9361A519EE7BDD996A2F69A98A6F9B72'
'blazeface.json'='CD7BBFC078270572BEB39F9E5AE67AADBD50B5E67CFF37E6D4F6B3EA39312E5F'
'faceres.bin'='2C7D2D62B76C97528B736527AA09D310EA71743C9E3E79FB6C62D4B2D73AF79B'
'faceres.json'='5B83D49C0385D2E68A05122441B94226313677CAE9FCC40B9587AD50079EB4DF'
}
foreach($name in $models.Keys){Receive-Asset "https://cdn.jsdelivr.net/npm/@vladmandic/human/models/$name" "app/web/models/$name" $models[$name]}
Copy-Item cache/wv/lib/net462/*Core.dll,cache/wv/lib/net462/*WinForms.dll,cache/wv/runtimes/win-x64/native/WebView2Loader.dll,../LICENSE app
Copy-Item ../tfjs/human.js,../src/assets/hb-icon-128.png,index.html,engine.js app/web
Copy-Item ../src/assets/models/nsfwjs app/web -Recurse -Force
$detector=Get-Content ../src/modules/detector.js -Raw
$detector.Replace('chrome.runtime.getURL("src/assets/models/nsfwjs/model.json")','"./nsfwjs/model.json"').Replace('https://cdn.jsdelivr.net/npm/@vladmandic/human/models/','./models/').Replace('maxDetected: 2','maxDetected: 16').Replace('cacheSensitivity: 0.9','cacheSensitivity: 0').Replace('skipFrames: 99','skipFrames: 0') | Set-Content app/web/detector.js -Encoding UTF8
Add-Type -AssemblyName System.Drawing
$bmp=[Drawing.Bitmap]::FromFile((Resolve-Path app/web/hb-icon-128.png))
$stream=[IO.File]::Create("$PSScriptRoot\cache\icon.ico")
[Drawing.Icon]::FromHandle($bmp.GetHicon()).Save($stream)
$stream.Close()
$bmp.Dispose()
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /codepage:65001 /nologo /target:winexe /platform:x64 /win32icon:cache/icon.ico /out:app/Blur.exe /r:app/Microsoft.Web.WebView2.Core.dll /r:app/Microsoft.Web.WebView2.WinForms.dll /r:System.Web.Extensions.dll Blur.cs
if($LASTEXITCODE){throw 'Compilation failed'}

