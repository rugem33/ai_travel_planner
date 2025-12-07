import { Router } from 'express'
import { getRate } from '../controllers/forex-controller.js'

const router = Router()

// 환율 정보 조회 라우트
router.get('/rate', getRate)

export default router
