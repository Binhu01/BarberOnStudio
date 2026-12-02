param([string]$Destination=(Join-Path (Split-Path $PSScriptRoot -Parent) 'Barber-On-review.zip'))
$ErrorActionPreference='Stop'
$projectRoot=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$destinationPath=[System.IO.Path]::GetFullPath($Destination)
if(Test-Path -LiteralPath $destinationPath){throw 'O destino já existe. Escolha um novo arquivo.'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$allowedRoots=@('src','apps','supabase','public','docs','scripts','tests','.github')
$allowedFiles=@('package.json','package-lock.json','AGENTS.md','README.md','next.config.ts','tsconfig.json','tsconfig.build.json','eslint.config.mjs','vitest.config.mts','playwright.config.ts','vercel.json','components.json','.gitignore','.env.example')
$archive=[System.IO.Compression.ZipFile]::Open($destinationPath,[System.IO.Compression.ZipArchiveMode]::Create)
try{
 foreach($file in Get-ChildItem -LiteralPath $projectRoot -Recurse -File -Force){
  $relative=$file.FullName.Substring($projectRoot.Length+1).Replace('\','/')
  $segments=$relative.Split('/')
  if(@($segments | Where-Object {$_ -in @('node_modules','.git','.next','.claude','.vercel','.expo','test-results','playwright-report','.test-artifacts','.temp','.branches')}).Count){continue}
  if($file.Name -like '.env*' -and $file.Name -ne '.env.example'){continue}
  if($file.Extension -in @('.log','.zip','.tsbuildinfo') -or $file.Name -eq 'next-env.d.ts'){continue}
  if($segments[0] -eq 'supabase' -and $segments[1] -notin @('migrations','functions')){continue}
  if($segments[0] -notin $allowedRoots -and $relative -notin $allowedFiles){continue}
  [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$file.FullName,$relative)|Out-Null
 }
}finally{$archive.Dispose()}
Write-Output $destinationPath
