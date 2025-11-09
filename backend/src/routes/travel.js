import { Router } from 'express'
import {
  getFlights,
  getHotels,
  getAttractions,
  getRestaurants,
  createItinerary
} from '../controllers/travel-controller.js'

const router = Router()

router.get('/flights', getFlights)
router.get('/hotels', getHotels)
router.get('/attractions', getAttractions)
router.get('/restaurants', getRestaurants)
router.post('/itinerary', createItinerary)

export default router
