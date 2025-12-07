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

// (4) PHP 또는 서버 응용프로그램을 이용한 JSON 파일 기반 데이터 저장 및 검색 기능
// 여행 관련 데이터(항공, 숙소, 관광지 등)를 조회하고 생성하는 RESTful API 라우트 정의입니다.
// 각 엔드포인트는 컨트롤러 함수와 매핑되어 클라이언트의 요청을 처리하고 JSON 형식으로 응답합니다.

// 항공권 검색
router.get('/flights', getFlights)
// 호텔 검색
router.get('/hotels', getHotels)
// 호텔 이름 목록 조회 (초기 로딩용)
router.get('/hotels/names', getHotelNames)
// 관광지 검색
router.get('/attractions', getAttractions)
// 식당 검색
router.get('/restaurants', getRestaurants)
// 공항 검색
router.get('/airports', getAirports)
// 공항 위치 조회
router.get('/airport-location', getAirportLocation)
// AI 일정 생성
router.post('/itinerary', createItinerary)

// 하위 라우터: 항공사 정보
router.use('/airlines', airlinesRouter)

export default router
