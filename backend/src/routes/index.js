import { Router } from 'express'
import travelRouter from './travel.js'
import forexRouter from './forex.js'

const router = Router()

router.use('/travel', travelRouter)
router.use('/forex', forexRouter)

export default router
