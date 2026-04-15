# =============================================================================
# deploy.ps1  —  Gini 2.0 Production Deployment Script
# =============================================================================
# Usage (production server mein run karo):
#   .\deploy.ps1
#   .\deploy.ps1 -DryRun          # kuch change nahi hoga, sirf preview
#   .\deploy.ps1 -SkipFrontend    # agar dist/ pehle se copy kar chuke ho
#
# Prerequisites (production server par ye hona chahiye):
#   - Python venv at  C:\Gini\venv\
#   - PostgreSQL pg_dump PATH mein
#   - NSSM service already configured
#   - Git repo at C:\Gini\
# =============================================================================

param(
    [string]$AppPath      = "C:\Gini",
    [string]$VenvPath     = "C:\Gini\venv",
    [string]$Branch       = "Gini2.0",
    [string]$ServiceName  = "GiniBackend",     # NSSM service ka naam — apna naam dalo
    [string]$NginxExe     = "C:\nginx\nginx.exe",  # Nginx.exe ka path
    [switch]$SkipFrontend,
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"

# ─── Helpers ──────────────────────────────────────────────────────────────────
function Step($msg)  { Write-Host "`n┌─ $msg" -ForegroundColor Cyan }
function OK($msg)    { Write-Host "│  [OK]   $msg" -ForegroundColor Green }
function WARN($msg)  { Write-Host "│  [WARN] $msg" -ForegroundColor Yellow }
function FAIL($msg)  { Write-Host "│  [FAIL] $msg" -ForegroundColor Red; exit 1 }
function DRY($msg)   { Write-Host "│  [DRY]  $msg" -ForegroundColor Magenta }

function Invoke-Step([string]$desc, [scriptblock]$block) {
    Step $desc
    if ($DryRun) { DRY "Would: $desc"; return }
    & $block
}

# ─── Paths ────────────────────────────────────────────────────────────────────
$pip    = "$VenvPath\Scripts\pip.exe"
$python = "$VenvPath\Scripts\python.exe"
$backupDir = "$AppPath\backups"

# =============================================================================
# PHASE 0 — Pre-flight checks
# =============================================================================
Step "Pre-flight checks"

if (-not (Test-Path $AppPath))   { FAIL "AppPath '$AppPath' bulunga nahi" }
if (-not (Test-Path $python))    { FAIL "Python venv nahi mila: $python" }
if (-not (Test-Path "$AppPath\backend\manage.py")) { FAIL "manage.py nahi mila" }

$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if (-not $svc) { WARN "NSSM service '$ServiceName' nahi mila — manually restart karna hoga" }

$pgDump = Get-Command pg_dump -ErrorAction SilentlyContinue
if (-not $pgDump) { WARN "pg_dump PATH mein nahi hai — DB backup skip hoga" }

OK "Pre-flight OK"

# =============================================================================
# PHASE 1 — Database Backup  (ROLLBACK POINT)
# =============================================================================
Step "PostgreSQL Backup"

if (-not (Test-Path $backupDir)) { New-Item -ItemType Directory $backupDir | Out-Null }

# .env se DB credentials load karo
$envFile = "$AppPath\backend\.env"
if (Test-Path $envFile) {
    Get-Content $envFile | ForEach-Object {
        if ($_ -match '^([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
            $k = $matches[1].Trim(); $v = $matches[2].Trim()
            [System.Environment]::SetEnvironmentVariable($k, $v, 'Process')
        }
    }
    OK ".env loaded from $envFile"
} else {
    WARN ".env nahi mila at $envFile — DB creds manually set honge"
}

$dbName = if ($env:DB_NAME) { $env:DB_NAME } else { "gini_db" }
$dbUser = if ($env:DB_USER) { $env:DB_USER } else { "gini_user" }
$dbHost = if ($env:DB_HOST) { $env:DB_HOST } else { "127.0.0.1" }
$dbPort = if ($env:DB_PORT) { $env:DB_PORT } else { "5432" }
$backupFile = "$backupDir\${dbName}_before_gini2_${timestamp}.sql"

if ($pgDump -and -not $DryRun) {
    $env:PGPASSWORD = $env:DB_PASSWORD
    Write-Host "│  Backing up '$dbName' → $backupFile"
    & pg_dump -h $dbHost -p $dbPort -U $dbUser -d $dbName -f $backupFile
    if ($LASTEXITCODE -ne 0) { FAIL "pg_dump failed! Deploy aborted. Data safe hai." }
    OK "Backup saved: $backupFile"
} elseif ($DryRun) {
    DRY "pg_dump -d $dbName -f $backupFile"
} else {
    WARN "pg_dump nahi mila — backup skip. Manually backup lo pehle!"
    Read-Host "  Continue anyway? (Enter = yes, Ctrl+C = cancel)"
}

# =============================================================================
# PHASE 2 — Record current commit (for rollback)
# =============================================================================
Step "Record current state"
Set-Location $AppPath
$prevCommit = git rev-parse HEAD 2>$null
$prevCommitShort = git rev-parse --short HEAD 2>$null
OK "Previous commit: $prevCommit"

# =============================================================================
# PHASE 3 — Stop backend service
# =============================================================================
Invoke-Step "Stop '$ServiceName' service" {
    nssm stop $ServiceName
    $timeout = 30
    $elapsed = 0
    while ($elapsed -lt $timeout) {
        $status = (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue).Status
        if ($status -ne "Running") { break }
        Start-Sleep -Seconds 2; $elapsed += 2
    }
    OK "Service stopped (was: $prevCommitShort)"
}

# =============================================================================
# PHASE 4 — Git pull
# =============================================================================
Invoke-Step "Git pull '$Branch'" {
    Set-Location $AppPath
    git fetch origin
    if ($LASTEXITCODE -ne 0) { FAIL "git fetch failed — network/auth issue?" }

    git checkout $Branch
    if ($LASTEXITCODE -ne 0) { FAIL "git checkout $Branch failed" }

    git pull origin $Branch
    if ($LASTEXITCODE -ne 0) { FAIL "git pull failed" }

    $newCommit = git rev-parse --short HEAD
    OK "Code updated → $newCommit"
}

# =============================================================================
# PHASE 5 — Install Python packages
# =============================================================================
Invoke-Step "pip install -r requirements.txt" {
    Set-Location "$AppPath\backend"
    & $pip install -r requirements.txt --upgrade --quiet
    if ($LASTEXITCODE -ne 0) { FAIL "pip install failed — check error above" }
    OK "Python packages updated"
}

# =============================================================================
# PHASE 6 — Django migrations
# =============================================================================
Invoke-Step "Django migrate" {
    Set-Location "$AppPath\backend"

    # Pehle check karo kya migrations run hongi
    Write-Host "│  Pending migrations:"
    & $python manage.py showmigrations --list | Where-Object { $_ -match "\[ \]" } | ForEach-Object { Write-Host "│    $_" }

    & $python manage.py migrate --noinput
    if ($LASTEXITCODE -ne 0) {
        WARN "migrate failed!"
        Write-Host "│  Rollback karo:"
        Write-Host "│    git checkout $prevCommit"
        Write-Host "│    Phir migrate karo purani migrations pe"
        FAIL "Migration failed — upar rollback instructions dekho"
    }
    OK "All migrations applied"
}

# =============================================================================
# PHASE 7 — Collect static files
# =============================================================================
Invoke-Step "collectstatic" {
    Set-Location "$AppPath\backend"
    & $python manage.py collectstatic --noinput --clear
    if ($LASTEXITCODE -ne 0) { FAIL "collectstatic failed" }
    OK "Static files collected"
}

# =============================================================================
# PHASE 8 — Frontend (pre-built dist/ copy)
# =============================================================================
Step "Frontend"
if ($SkipFrontend) {
    WARN "Frontend skipped — ensure dist/ is already up-to-date on this server"
} else {
    $nodeAvailable = Get-Command node -ErrorAction SilentlyContinue
    if ($nodeAvailable -and -not $DryRun) {
        Set-Location "$AppPath\Frontend"
        & npm install --silent
        & npm run build
        if ($LASTEXITCODE -ne 0) { FAIL "npm build failed" }
        OK "Frontend built from source"
    } elseif ($DryRun) {
        DRY "npm install && npm run build (at $AppPath\Frontend)"
    } else {
        WARN "Node.js server par nahi hai."
        Write-Host "│"
        Write-Host "│  DEV MACHINE par yeh karo:" -ForegroundColor Yellow
        Write-Host "│    cd Frontend"
        Write-Host "│    npm run build"
        Write-Host "│    # Phir dist/ folder ko server par copy karo:"
        Write-Host "│    xcopy /E /Y dist\ \\SERVER\C$\Gini\Frontend\dist\"
        Write-Host "│"
        WARN "Deploy roka — pehle frontend copy karo, phir -SkipFrontend flag ke saath dobara run karo"
        exit 1
    }
}

# =============================================================================
# PHASE 9 — Reload Nginx
# =============================================================================
Step "Nginx reload"
if (-not $DryRun) {
    if (Test-Path $NginxExe) {
        & $NginxExe -s reload
        OK "Nginx reloaded (new frontend files serve ho rahe hain)"
    } else {
        $nginxSvc = Get-Service -Name "nginx" -ErrorAction SilentlyContinue
        if ($nginxSvc) {
            Restart-Service nginx
            OK "Nginx service restarted"
        } else {
            WARN "Nginx nahi mila at '$NginxExe' — manually reload karo: nginx -s reload"
        }
    }
} else {
    DRY "nginx -s reload"
}

# =============================================================================
# PHASE 10 — Start backend service
# =============================================================================
Invoke-Step "Start '$ServiceName' service" {
    nssm start $ServiceName
    Start-Sleep -Seconds 6

    $status = (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue).Status
    if ($status -ne "Running") {
        WARN "Service status: $status — manually check karo"
        Write-Host "│  Logs: $AppPath\backend\logs\django.log"
    } else {
        OK "Service Running"
    }
}

# =============================================================================
# PHASE 11 — Health check
# =============================================================================
Step "Health check"
if (-not $DryRun) {
    Start-Sleep -Seconds 3
    try {
        # Direct Waitress port (bypasses Nginx + SSL)
        $r = Invoke-WebRequest -Uri "http://127.0.0.1:8000/api/health/" -UseBasicParsing -TimeoutSec 10
        OK "Backend health: HTTP $($r.StatusCode)"
    } catch {
        WARN "Health check failed: $($_.Exception.Message)"
        WARN "Logs dekho: $AppPath\backend\logs\django.log"
    }
}

# =============================================================================
# SUMMARY
# =============================================================================
Write-Host ""
Write-Host "╔══════════════════════════════════════════════════════╗" -ForegroundColor Green
Write-Host "║   Gini 2.0 Deployment Complete!                      ║" -ForegroundColor Green
Write-Host "╚══════════════════════════════════════════════════════╝" -ForegroundColor Green
Write-Host ""
Write-Host "  Backup:         $backupFile"
Write-Host "  Prev commit:    $prevCommit"
Write-Host "  New commit:     $(if(-not $DryRun){git -C $AppPath rev-parse HEAD}else{'(dry-run)'})"
Write-Host ""
Write-Host "  ── Rollback agar kuch toot jaye ──────────────────" -ForegroundColor Yellow
Write-Host "  1. nssm stop $ServiceName"
Write-Host "  2. cd $AppPath && git checkout $prevCommit"
Write-Host "  3. .\venv\Scripts\pip install -r backend\requirements.txt"
Write-Host "  4. cd backend && ..\venv\Scripts\python manage.py migrate"
Write-Host "  5. nssm start $ServiceName"
Write-Host ""
Write-Host "  Logs: $AppPath\backend\logs\django.log" -ForegroundColor DarkGray
