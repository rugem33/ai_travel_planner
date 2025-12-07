import pg from 'pg'

let pool

// PostgreSQL 데이터베이스 연결 함수
export async function connectPostgres () {
  if (pool) {
    return pool
  }

  // 연결 풀 생성
  pool = new pg.Pool({
    host: process.env.POSTGRES_HOST,
    port: Number(process.env.POSTGRES_PORT) || 5432,
    user: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD,
    database: process.env.POSTGRES_DB
  })

  pool.on('error', (err) => {
    console.error('PostgreSQL client error', err)
  })

  // 연결 테스트
  await pool.query('SELECT 1')

  console.log('Connected to PostgreSQL')
  return pool
}

// 사용자 테이블 생성 및 스키마 마이그레이션 함수
export async function ensureUsersTable () {
  const client = await connectPostgres()

    // users 테이블 생성 (존재하지 않을 경우)
    await client.query(`
    CREATE TABLE IF NOT EXISTS users (
      id VARCHAR(50) PRIMARY KEY,
      email VARCHAR(255) UNIQUE NOT NULL,
      nickname VARCHAR(100) NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      profile_image_data BYTEA,
      profile_image_mime VARCHAR(50)
    );
  `)

  try {
    // 프로필 이미지 관련 컬럼 추가 (기존 테이블이 있을 경우를 대비)
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_image_data BYTEA')
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_image_mime VARCHAR(50)')
  } catch (e) {
    // 컬럼이 이미 존재하거나 추가 실패 시 로그 출력 (치명적이지 않음)
    console.log('Columns might already exist or could not be added:', e.message)
  }
}

// 초기화된 PostgreSQL 풀 반환 함수
export function getPostgresPool () {
  if (!pool) {
    throw new Error('PostgreSQL pool has not been initialized')
  }

  return pool
}
