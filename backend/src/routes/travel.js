import { Router } from 'express'
import {
  getFlights,
  getHotels,
  getAttractions,
  getRestaurants,
  createItinerary,
  getAirports
} from '../controllers/travel-controller.js'
import airlinesRouter from './airlines.js'

const router = Router()

router.get('/flights', getFlights)
router.get('/hotels', getHotels)
router.get('/attractions', getAttractions)
router.get('/restaurants', getRestaurants)
router.get('/airports', getAirports)
// 좌표 조회용 보조 엔드포인트
import { getAirportLocation } from '../controllers/travel-controller.js'
router.get('/airport-location', getAirportLocation)
router.post('/itinerary', createItinerary)

// 하위 라우터: 항공사 정보
router.use('/airlines', airlinesRouter)

export default router
