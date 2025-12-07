import { Router } from 'express'
import travelRouter from './travel.js'
import forexRouter from './forex.js'
import authRouter from './auth.js'
import itineraryRouter from './itinerary.js'

const router = Router()

// 각 기능별 라우터 등록
router.use('/travel', travelRouter) // 여행 관련 (항공, 숙소, 관광지 등)
router.use('/forex', forexRouter) // 환율 관련
router.use('/auth', authRouter) // 인증 관련 (로그인, 회원가입 등)
router.use('/itinerary', itineraryRouter) // 일정 관리 관련

export default router
