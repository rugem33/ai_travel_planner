import dotenv from 'dotenv'

// 환경 변수 파일 로드 (프로덕션 환경과 개발 환경 구분)
const envFile = process.env.NODE_ENV === 'production' ? '.env' : '.env.development'
dotenv.config({ path: envFile })

// 기본 .env 파일도 로드 (중복 시 우선순위 고려 필요)
dotenv.config()

// 필수 환경 변수 목록 정의
const requiredVariables = [
  'POSTGRES_HOST',
  'POSTGRES_PORT',
  'POSTGRES_USER',
  'POSTGRES_PASSWORD',
  'POSTGRES_DB',
  'REDIS_URL',
  'JWT_SECRET',
  'AMADEUS_CLIENT_ID',
  'AMADEUS_CLIENT_SECRET',
  'GOOGLE_MAPS_API_KEY',
  'OPENAI_API_KEY'
]

// 필수 환경 변수가 설정되어 있는지 확인하고 경고 메시지 출력
for (const variable of requiredVariables) {
  if (!process.env[variable]) {
    console.warn(`Environment variable ${variable} is not set.`)
  }
}
