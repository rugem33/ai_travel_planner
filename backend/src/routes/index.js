import { Router } from 'express'
import travelRouter from './travel.js'

const router = Router()

router.use('/travel', travelRouter)

export default router
