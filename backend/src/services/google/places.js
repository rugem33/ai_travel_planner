import axios from 'axios'
import { getRedisClient } from '../../utils/redis.js'

const GOOGLE_PLACES_URL = 'https://maps.googleapis.com/maps/api/place/nearbysearch/json'
const GOOGLE_PLACES_TEXT_URL = 'https://maps.googleapis.com/maps/api/place/textsearch/json'
const GOOGLE_PLACE_DETAILS_URL = 'https://maps.googleapis.com/maps/api/place/details/json'

const CACHE_TTL = 60 * 60 * 24 // 24 hours

function mapPlaceToHotel (place) {
  const location = place?.geometry?.location || {}

  let imageUrl = null
  if (Array.isArray(place?.photos) && place.photos.length > 0) {
    const ref = place.photos[0].photo_reference
    if (ref) {
      imageUrl = `https://maps.googleapis.com/maps/api/place/photo?maxwidth=400&photo_reference=${ref}&key=${process.env.GOOGLE_MAPS_API_KEY}`
    }
  }

  return {
    hotelId: place?.place_id || '',
    name: place?.name || '',
    city: place?.vicinity || place?.formatted_address || '',
    address: place?.formatted_address || place?.vicinity || '',
    latitude: typeof location.lat === 'number' ? location.lat : null,
    longitude: typeof location.lng === 'number' ? location.lng : null,
    rating: typeof place?.rating === 'number' ? place.rating : null,
    userRatingsTotal: place?.user_ratings_total,
    priceLevel: typeof place?.price_level === 'number' ? place.price_level : null,
    price: null,
    currency: null,
    imageUrl,
    raw: place
  }
}

function mapPlaceToAttraction (place) {
  const location = place?.geometry?.location || {}
  const types = Array.isArray(place?.types) ? place.types : []
  const category = types.find(t => !['tourist_attraction', 'point_of_interest', 'establishment'].includes(t)) || '관광지'

  let imageUrl = null
  if (Array.isArray(place?.photos) && place.photos.length > 0) {
    const ref = place.photos[0].photo_reference
    if (ref) {
      imageUrl = `https://maps.googleapis.com/maps/api/place/photo?maxwidth=400&photo_reference=${ref}&key=${process.env.GOOGLE_MAPS_API_KEY}`
    }
  }

  return {
    id: place?.place_id || '',
    name: place?.name || '',
    area: place?.vicinity || place?.plus_code?.compound_code?.split(' ').slice(1).join(' ') || place?.formatted_address || '',
    category,
    rating: typeof place?.rating === 'number' ? place.rating : null,
    popular: typeof place?.user_ratings_total === 'number' ? place.user_ratings_total : 0,
    latitude: typeof location.lat === 'number' ? location.lat : null,
    longitude: typeof location.lng === 'number' ? location.lng : null,
    imageUrl,
    raw: place
  }
}

function mapPlaceToRestaurant (place) {
  const types = Array.isArray(place?.types) ? place.types : []
  const category = types.find(t => t !== 'restaurant' && t !== 'food') || '식당'

  let imageUrl = null
  if (Array.isArray(place?.photos) && place.photos.length > 0) {
    const ref = place.photos[0].photo_reference
    if (ref) {
      imageUrl = `https://maps.googleapis.com/maps/api/place/photo?maxwidth=400&photo_reference=${ref}&key=${process.env.GOOGLE_MAPS_API_KEY}`
    }
  }

  const deriveLateNight = () => {
    const hours = place?.opening_hours
    if (hours && Array.isArray(hours.periods)) {
      // Check if any period overlaps with 22:00 - 04:00
      const late = hours.periods.some(period => {
        if (!period.close) return true // 24 hours
        const openTime = period.open?.time || '0000'
        const closeTime = period.close.time || '0000'

        // Case 1: Spans midnight (e.g. 1800 to 0200)
        if (closeTime < openTime) return true

        // Case 2: Same day (e.g. 1000 to 2300) -> Closes after 22:00
        if (closeTime >= '2200') return true

        // Case 3: Early morning open (e.g. 0300 to 1000) -> Opens before 04:00
        if (openTime <= '0400') return true

        return false
      })
      return late ? 'yes' : 'no'
    }
    if (Array.isArray(hours?.weekday_text)) {
      // Fallback to text matching
      const late = hours.weekday_text.some(line => /22:|23:|24:|00:|01:|02:|03:|04:/i.test(line))
      return late ? 'yes' : 'no'
    }
    if (Array.isArray(types) && (types.includes('night_club') || types.includes('bar') || types.includes('casino'))) return 'yes'
    return 'unknown'
  }

  const deriveSmoking = () => {
    // Google Places API does not provide a direct smoking attribute.
    // We infer it from types or if explicitly available in attributes (rare).
    const attrs = place?.attributes || {}
    if (typeof attrs.smoking_allowed === 'boolean') {
      return attrs.smoking_allowed ? 'yes' : 'no'
    }
    if (Array.isArray(types)) {
      if (types.includes('night_club') || types.includes('casino') || types.includes('bar')) return 'yes'
    }
    return 'unknown'
  }

  return {
    id: place?.place_id || '',
    name: place?.name || '',
    area: place?.vicinity || place?.formatted_address || place?.plus_code?.compound_code?.split(' ').slice(1).join(' ') || '',
    category,
    types,
    rating: typeof place?.rating === 'number' ? place.rating : null,
    late: deriveLateNight(),
    smoking: deriveSmoking(),
    openingHours: Array.isArray(place?.opening_hours?.weekday_text) ? place.opening_hours.weekday_text : null,
    imageUrl
  }
}

function normalizeRadiusMeters (radius) {
  const numeric = Number(radius)
  if (Number.isNaN(numeric) || numeric <= 0) return 5000
  return Math.max(1, Math.min(50000, Math.round(numeric)))
}

async function callPlacesApi (url, params) {
  const response = await axios.get(url, { params })
  const status = response.data?.status || 'OK'
  if (status !== 'OK' && status !== 'ZERO_RESULTS') {
    return {
      data: [],
      error: {
        message: response.data?.error_message || '숙소 정보를 불러오지 못했습니다.',
        reason: status,
        status: response.status || 502
      },
      sampleData: []
    }
  }
  return response.data
}

async function fetchPlaceDetails (placeId) {
  try {
    const response = await axios.get(GOOGLE_PLACE_DETAILS_URL, {
      params: {
        key: process.env.GOOGLE_MAPS_API_KEY,
        place_id: placeId,
        fields: 'place_id,name,formatted_address,vicinity,geometry,opening_hours,types,price_level,rating,user_ratings_total,photos,attributes'
      }
    })
    const status = response.data?.status || 'OK'
    if (status !== 'OK') {
      return null
    }
    return response.data?.result || null
  } catch (error) {
    return null
  }
}

export async function fetchAttractions ({ latitude, longitude, radius, keyword }) {
  try {
    if (typeof latitude !== 'number' || typeof longitude !== 'number') {
      return {
        data: [],
        sampleData: [],
        error: {
          message: '좌표 정보가 필요합니다.',
          reason: 'COORDINATES_REQUIRED',
          status: 400
        }
      }
    }

    const cacheKey = `places:attractions:${latitude}:${longitude}:${radius}:${keyword || ''}`
    const redis = await getRedisClient()
    const cached = await redis.get(cacheKey)
    if (cached) {
      return JSON.parse(cached)
    }

    const location = `${latitude},${longitude}`
    const radiusMeters = normalizeRadiusMeters(radius)
    const baseParams = {
      key: process.env.GOOGLE_MAPS_API_KEY,
      location,
      radius: radiusMeters,
      type: 'tourist_attraction'
    }
    if (keyword) baseParams.keyword = keyword

    const nearby = await callPlacesApi(GOOGLE_PLACES_URL, baseParams)
    if (nearby?.error) return nearby
    const nearbyResults = Array.isArray(nearby?.results) ? nearby.results : []

    let combined = [...nearbyResults]
    if (keyword) {
      const textParams = {
        key: process.env.GOOGLE_MAPS_API_KEY,
        location,
        radius: radiusMeters,
        query: keyword,
        type: 'tourist_attraction'
      }
      const textResult = await callPlacesApi(GOOGLE_PLACES_TEXT_URL, textParams)
      if (textResult?.error) return textResult
      combined = [...combined, ...(Array.isArray(textResult?.results) ? textResult.results : [])]
    }

    const deduped = []
    const seen = new Set()
    for (const place of combined) {
      const id = place?.place_id
      if (!id || seen.has(id)) continue
      seen.add(id)
      deduped.push(mapPlaceToAttraction(place))
    }

    const result = { data: deduped, error: null, sampleData: [] }
    await redis.set(cacheKey, JSON.stringify(result), 'EX', CACHE_TTL)
    return result
  } catch (error) {
    const status = error?.response?.status || 502
    return {
      data: [],
      error: {
        message: '관광지 정보를 불러오지 못했습니다.',
        reason: 'GOOGLE_PLACES_ERROR',
        status
      },
      sampleData: []
    }
  }
}
export async function fetchRestaurants ({ latitude, longitude, radius, keyword, category, smoking, lateNight }) {
  try {
    if (typeof latitude !== 'number' || typeof longitude !== 'number') {
      return {
        data: [],
        sampleData: [],
        error: {
          message: '좌표 정보가 필요합니다.',
          reason: 'COORDINATES_REQUIRED',
          status: 400
        }
      }
    }

    const cacheKey = `places:restaurants:${latitude}:${longitude}:${radius}:${keyword || ''}:${category || ''}:${smoking || ''}:${lateNight || ''}`
    const redis = await getRedisClient()
    const cached = await redis.get(cacheKey)
    if (cached) {
      return JSON.parse(cached)
    }

    const location = `${latitude},${longitude}`
    const radiusMeters = normalizeRadiusMeters(radius)
    const baseParams = {
      key: process.env.GOOGLE_MAPS_API_KEY,
      location,
      radius: radiusMeters,
      type: 'restaurant'
    }
    const keywords = [keyword, category].filter(Boolean).join(' ').trim()
    if (keywords) baseParams.keyword = keywords

    const nearby = await callPlacesApi(GOOGLE_PLACES_URL, baseParams)
    if (nearby?.error) return nearby
    const nearbyResults = Array.isArray(nearby?.results) ? nearby.results : []

    const query = keywords || 'restaurant'
    const textParams = {
      key: process.env.GOOGLE_MAPS_API_KEY,
      location,
      radius: radiusMeters,
      query,
      type: 'restaurant'
    }
    const textResult = await callPlacesApi(GOOGLE_PLACES_TEXT_URL, textParams)
    if (textResult?.error) return textResult
    const textResults = Array.isArray(textResult?.results) ? textResult.results : []

    const combined = [...nearbyResults, ...textResults]
    const deduped = []
    const seen = new Set()

    for (const place of combined) {
      const id = place?.place_id
      if (!id || seen.has(id)) continue
      seen.add(id)
      const details = await fetchPlaceDetails(id)
      const merged = details ? { ...place, ...details } : place
      deduped.push(mapPlaceToRestaurant(merged))
    }

    let filtered = deduped
    if (smoking === 'yes') {
      filtered = filtered.filter(item => item.smoking === 'yes')
    }
    if (lateNight === 'yes') {
      filtered = filtered.filter(item => item.late === 'yes')
    }

    const result = { data: filtered, error: null, sampleData: [] }
    await redis.set(cacheKey, JSON.stringify(result), 'EX', CACHE_TTL)
    return result
  } catch (error) {
    const status = error?.response?.status || 502
    return {
      data: [],
      error: {
        message: '식당 정보를 불러오지 못했습니다.',
        reason: 'GOOGLE_PLACES_ERROR',
        status
      },
      sampleData: []
    }
  }
}
export async function fetchHotelsNearby ({ latitude, longitude, radius, keyword }) {
  try {
    const cacheKey = `places:hotels:${latitude}:${longitude}:${radius}:${keyword || ''}`
    const redis = await getRedisClient()
    const cached = await redis.get(cacheKey)
    if (cached) {
      return JSON.parse(cached)
    }

    const location = `${latitude},${longitude}`
    const radiusMeters = normalizeRadiusMeters(radius)
    const nearbyParams = {
      key: process.env.GOOGLE_MAPS_API_KEY,
      location,
      radius: radiusMeters,
      type: 'lodging'
    }
    if (keyword) nearbyParams.keyword = keyword

    const nearby = await callPlacesApi(GOOGLE_PLACES_URL, nearbyParams)
    if (nearby?.error) return nearby

    const nearbyResults = Array.isArray(nearby?.results) ? nearby.results : []
    let combined = [...nearbyResults]

    if (keyword) {
      const textParams = {
        key: process.env.GOOGLE_MAPS_API_KEY,
        location,
        radius: radiusMeters,
        query: keyword,
        type: 'lodging'
      }
      const textResult = await callPlacesApi(GOOGLE_PLACES_TEXT_URL, textParams)
      if (textResult?.error) return textResult
      const textResults = Array.isArray(textResult?.results) ? textResult.results : []
      combined = [...combined, ...textResults]
    }

    const deduped = []
    const seen = new Set()
    for (const place of combined) {
      const id = place?.place_id
      if (!id || seen.has(id)) continue
      seen.add(id)
      deduped.push(mapPlaceToHotel(place))
    }

    const result = { data: deduped, error: null, sampleData: [] }
    await redis.set(cacheKey, JSON.stringify(result), 'EX', CACHE_TTL)
    return result
  } catch (error) {
    const status = error?.response?.status || 502
    return {
      data: [],
      error: {
        message: '숙소 정보를 불러오지 못했습니다.',
        reason: 'GOOGLE_PLACES_ERROR',
        status
      },
      sampleData: []
    }
  }
}
