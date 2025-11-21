import { Router } from 'express'
import {
  getFlights,
  getHotels,
  getHotelNames,
  getAttractions,
  getRestaurants,
  createItinerary,
  getAirports,
  getAirportLocation
} from '../controllers/travel-controller.js'
import airlinesRouter from './airlines.js'

const router = Router()

router.get('/flights', getFlights)
router.get('/hotels', getHotels)
// 초기 조회: 좌표/공항 기반, 이름만 간단히 반환
router.get('/hotels/names', getHotelNames)
router.get('/attractions', getAttractions)
router.get('/restaurants', getRestaurants)
router.get('/airports', getAirports)
// 좌표 조회용 보조 엔드포인트
router.get('/airport-location', getAirportLocation)
router.post('/itinerary', createItinerary)

// 하위 라우터: 항공사 정보
router.use('/airlines', airlinesRouter)

export default router
