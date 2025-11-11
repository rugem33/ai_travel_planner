import { Router } from 'express'
import { getRate } from '../controllers/forex-controller.js'

const router = Router()

router.get('/rate', getRate)

export default router
