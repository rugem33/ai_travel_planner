import { Router } from 'express'
import { getAirlinesKo } from '../controllers/airlines-controller.js'

const router = Router()

router.get('/ko', getAirlinesKo)

export default router
