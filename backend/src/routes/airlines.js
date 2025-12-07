import { Router } from 'express'
import { getAirlinesKo } from '../controllers/airlines-controller.js'

const router = Router()

// 한국어 항공사 목록 조회 라우트
router.get('/ko', getAirlinesKo)

export default router
