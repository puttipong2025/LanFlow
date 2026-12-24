$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
$projectPath = Join-Path $repoRoot 'output/actionable-badge-1224'
$supabasePath = Join-Path $projectPath 'supabase'
New-Item -ItemType Directory -Path $supabasePath -Force | Out-Null
$config = [IO.File]::ReadAllText((Join-Path $repoRoot 'supabase/config.toml'))
$config = $config.Replace('project_id = "webapp"', 'project_id = "lanflow-badge-1224"').Replace('554', '596')
[IO.File]::WriteAllText((Join-Path $supabasePath 'config.toml'), $config, [Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText((Join-Path $supabasePath 'seed.sql'), '-- Synthetic fixtures are installed by measure-actionable-badges.mjs.')
foreach ($folder in @('migrations', 'tests')) {
    $target = Join-Path $supabasePath $folder
    if (-not (Test-Path -LiteralPath $target)) {
        New-Item -ItemType Junction -Path $target -Target (Join-Path $repoRoot "supabase/$folder") | Out-Null
    }
}
& npx.cmd supabase@2.118.0 start --workdir $projectPath --exclude gotrue,realtime,storage-api,imgproxy,kong,mailpit,postgrest,postgres-meta,studio,edge-runtime,logflare,vector,supavisor
exit $LASTEXITCODE
