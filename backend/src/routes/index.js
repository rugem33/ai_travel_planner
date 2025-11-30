import { Router } from 'express'
import travelRouter from './travel.js'
import forexRouter from './forex.js'
import authRouter from './auth.js'

const router = Router()

router.use('/travel', travelRouter)
router.use('/forex', forexRouter)
router.use('/auth', authRouter)

export default router
