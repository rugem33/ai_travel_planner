param (
    [string]$BackupFile = "backups/postgres_backup_utf8.sql"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $BackupFile)) {
    Write-Error "백업 파일을 찾을 수 없습니다: $BackupFile"
    exit 1
}

Write-Host "=== 데이터베이스 복구 시작 ===" -ForegroundColor Cyan
Write-Host "대상 파일: $BackupFile"

# 1. 백업 파일을 컨테이너로 복사
Write-Host "`n[1/4] 백업 파일을 컨테이너로 복사 중..."
docker compose cp "$BackupFile" postgres:/tmp/backup_original.sql

# 2. 파일 준비 (이미 UTF-8인 경우 복사, 필요시 iconv 주석 해제하여 사용)
Write-Host "[2/4] 복구 파일 준비 중..."
docker compose exec -T postgres cp /tmp/backup_original.sql /tmp/backup_utf8.sql
# UTF-16LE -> UTF-8 변환이 필요한 경우 아래 명령 사용:
# docker compose exec -T postgres sh -c "iconv -f UTF-16LE -t UTF-8 /tmp/backup_original.sql > /tmp/backup_utf8.sql"

# 3. 기존 스키마 초기화
Write-Host "[3/4] 기존 데이터베이스 스키마 초기화 중..."
docker compose exec -T postgres psql -U travel_user -d travel_db -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"

# 4. 데이터 복구
Write-Host "[4/4] 데이터 복구 수행 중..."
docker compose exec -T postgres psql -U travel_user -d travel_db -f /tmp/backup_utf8.sql

Write-Host "`n=== 복구 완료! ===" -ForegroundColor Green
Write-Host "백엔드 서버를 재시작하여 변경 사항을 적용하세요: docker compose restart backend"
