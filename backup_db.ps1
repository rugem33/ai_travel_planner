param (
    [string]$BackupDir = "backups"
)

$ErrorActionPreference = "Stop"

# 백업 디렉토리 확인 및 생성
if (-not (Test-Path $BackupDir)) {
    Write-Host "백업 디렉토리가 없어 생성합니다: $BackupDir"
    New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
}

$Timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$BackupFile = "postgres_backup_$Timestamp.sql"
$HostPath = Join-Path $BackupDir $BackupFile
$ContainerPath = "/tmp/backup_temp.sql"

Write-Host "=== 데이터베이스 백업 시작 ===" -ForegroundColor Cyan
Write-Host "저장 경로: $HostPath"

# 1. 컨테이너 내부에서 덤프 생성
Write-Host "`n[1/3] 데이터베이스 덤프 생성 중..."
# -Fp: Plain text format (SQL script), 복구 스크립트와 호환됨
docker compose exec -T postgres pg_dump -U travel_user -d travel_db -Fp -f $ContainerPath

# 2. 호스트로 파일 복사
Write-Host "[2/3] 백업 파일을 호스트로 복사 중..."
docker compose cp "postgres:$ContainerPath" "$HostPath"

# 3. 컨테이너 내부 임시 파일 삭제
Write-Host "[3/3] 컨테이너 내부 임시 파일 삭제 중..."
docker compose exec -T postgres rm $ContainerPath

Write-Host "`n=== 백업 완료! ===" -ForegroundColor Green
Write-Host "생성된 파일: $HostPath"
