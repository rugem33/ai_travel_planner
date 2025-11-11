import { fetchFlights, fetchHotels } from '../services/amadeus/index.js'
import { fetchAttractions, fetchRestaurants } from '../services/google/places.js'
import { buildItinerary } from '../services/openai/itinerary.js'
import airports from '../data/airports.js'

export async function getFlights (req, res, next) {
  try {
    const { origin, destination, departureDate, returnDate, adults = 1 } = req.query
    const flights = await fetchFlights({ origin, destination, departureDate, returnDate, adults })
    res.json({ data: flights })
  } catch (error) {
    next(error)
  }
}

export async function getHotels (req, res, next) {
  try {
    const { cityCode, checkInDate, checkOutDate, guests = 1 } = req.query
    const hotels = await fetchHotels({ cityCode, checkInDate, checkOutDate, guests })
    res.json({ data: hotels })
  } catch (error) {
    next(error)
  }
}

export async function getAttractions (req, res, next) {
  try {
    const { location, radius = 5000, keyword } = req.query
    const attractions = await fetchAttractions({ location, radius, keyword })
    res.json({ data: attractions })
  } catch (error) {
    next(error)
  }
}

export async function getRestaurants (req, res, next) {
  try {
    const { location, radius = 5000, keyword } = req.query
    const restaurants = await fetchRestaurants({ location, radius, keyword })
    res.json({ data: restaurants })
  } catch (error) {
    next(error)
  }
}

export async function createItinerary (req, res, next) {
  try {
    const itinerary = await buildItinerary(req.body)
    res.json({ data: itinerary })
  } catch (error) {
    next(error)
  }
}

export async function getAirports (req, res, next) {
  try {
    res.json({ data: airports })
  } catch (error) {
    next(error)
  }
}
