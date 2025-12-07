import './config/env.js'
import app from './app.js'
import { connectPostgres, ensureUsersTable } from './utils/postgres.js'
import { connectRedis } from './utils/redis.js'

// 서버 포트 설정 (환경 변수 또는 기본값 4000)
const PORT = process.env.PORT || 4000

// 서버 시작 함수
async function start () {
  try {
    // PostgreSQL 데이터베이스 연결
    await connectPostgres()
    // 사용자 테이블 존재 여부 확인 및 생성
    await ensureUsersTable()
    // Redis 연결
    await connectRedis()

    // 서버 리스닝 시작
    app.listen(PORT, () => {
      console.log(`API server listening on port ${PORT}`)
    })
  } catch (error) {
    console.error('Failed to start server', error)
    process.exit(1)
  }
}

start()
