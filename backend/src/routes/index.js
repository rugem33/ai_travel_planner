import { Router } from 'express'
import travelRouter from './travel.js'
import forexRouter from './forex.js'
import authRouter from './auth.js'
import itineraryRouter from './itinerary.js'

const router = Router()

router.use('/travel', travelRouter)
router.use('/forex', forexRouter)
router.use('/auth', authRouter)
router.use('/itinerary', itineraryRouter)

export default router
