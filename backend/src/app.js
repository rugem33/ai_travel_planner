import express from 'express'
import cors from 'cors'
import path from 'path'
import { fileURLToPath } from 'url'
import apiRouter from './routes/index.js'
import { cookieParser } from './utils/cookies.js'

// Express 애플리케이션 생성
const app = express()

// ES 모듈 환경에서 __dirname 대체 구현
const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
// 정적 파일 경로 설정 (프론트엔드 빌드 결과물 등)
const staticRoot = path.resolve(__dirname, '../../frontend')

// CORS 설정: 환경 변수에서 허용할 출처를 가져오거나 기본값으로 모든 출처 허용
const corsOrigin = process.env.FRONTEND_ORIGIN || true
app.use(cors({ origin: corsOrigin, credentials: true }))

// 쿠키 파서 미들웨어 등록
app.use(cookieParser)

// 요청 본문 파싱 미들웨어 등록 (JSON 및 URL-encoded 데이터, 용량 제한 50mb)
app.use(express.json({ limit: '50mb' }))
app.use(express.urlencoded({ limit: '50mb', extended: true }))

// 업로드된 파일에 대한 정적 파일 서빙 설정
app.use('/uploads', express.static(path.resolve(__dirname, '../uploads')))
// 프론트엔드 정적 파일 서빙 설정
app.use(express.static(staticRoot))

// 헬스 체크 엔드포인트: 서버 상태 및 현재 시간 반환
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() })
})

// API 라우터 등록
app.use('/api', apiRouter)

export default app
