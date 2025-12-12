import axios from 'axios'
import { getRedisClient } from '../../utils/redis.js'

const GOOGLE_PLACES_URL = 'https://maps.googleapis.com/maps/api/place/nearbysearch/json'
const GOOGLE_PLACES_TEXT_URL = 'https://maps.googleapis.com/maps/api/place/textsearch/json'
const GOOGLE_PLACE_DETAILS_URL = 'https://maps.googleapis.com/maps/api/place/details/json'

const CACHE_TTL = 60 * 60 * 24 // 24시간

// Google Place 객체를 호텔 객체로 변환하는 함수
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

// Google Place 객체를 관광지 객체로 변환하는 함수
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

// Google Place 객체를 식당 객체로 변환하는 함수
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

  // 심야 영업 여부 판단
  const deriveLateNight = () => {
    const hours = place?.opening_hours
    if (hours && Array.isArray(hours.periods)) {
      // 22:00 - 04:00 사이에 영업하는지 확인
      const late = hours.periods.some(period => {
        if (!period.close) return true // 24시간 영업
        const openTime = period.open?.time || '0000'
        const closeTime = period.close.time || '0000'

        // Case 1: 자정을 넘겨 영업 (예: 1800 ~ 0200)
        if (closeTime < openTime) return true

        // Case 2: 같은 날 영업 (예: 1000 ~ 2300) -> 22:00 이후 마감
        if (closeTime >= '2200') return true

        // Case 3: 새벽 오픈 (예: 0300 ~ 1000) -> 04:00 이전 오픈
        if (openTime <= '0400') return true

        return false
      })
      return late ? 'yes' : 'no'
    }
    if (Array.isArray(hours?.weekday_text)) {
      // 텍스트 매칭으로 확인
      const late = hours.weekday_text.some(line => /22:|23:|24:|00:|01:|02:|03:|04:/i.test(line))
      return late ? 'yes' : 'no'
    }
    if (Array.isArray(types) && (types.includes('night_club') || types.includes('bar') || types.includes('casino'))) return 'yes'
    return 'unknown'
  }

  // 흡연 가능 여부 판단
  const deriveSmoking = () => {
    // Google Places API는 흡연 정보를 직접 제공하지 않음
    // 속성이나 타입으로 추론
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
    latitude: typeof place?.geometry?.location?.lat === 'number' ? place.geometry.location.lat : null,
    longitude: typeof place?.geometry?.location?.lng === 'number' ? place.geometry.location.lng : null,
    late: deriveLateNight(),
    smoking: deriveSmoking(),
    openingHours: Array.isArray(place?.opening_hours?.weekday_text) ? place.opening_hours.weekday_text : null,
    imageUrl
  }
}

// 반경 정규화 함수 (미터 단위)
function normalizeRadiusMeters (radius) {
  const numeric = Number(radius)
  if (Number.isNaN(numeric) || numeric <= 0) return 5000
  return Math.max(1, Math.min(50000, Math.round(numeric)))
}

// Google Places API 호출 래퍼 함수
async function callPlacesApi (url, params) {
  const response = await axios.get(url, { params, family: 4 })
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

// 장소 상세 정보 조회 함수
async function fetchPlaceDetails (placeId) {
  try {
    const response = await axios.get(GOOGLE_PLACE_DETAILS_URL, {
      params: {
        key: process.env.GOOGLE_MAPS_API_KEY,
        place_id: placeId,
        fields: 'place_id,name,formatted_address,vicinity,geometry,opening_hours,types,price_level,rating,user_ratings_total,photos,attributes'
      },
      family: 4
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

// 관광지 검색 함수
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

// 식당 검색 함수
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

// 주변 호텔 검색 함수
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

// 쿼리로 이미지 검색 함수
export async function fetchImageForQuery (query) {
  if (!query || typeof query !== 'string') return null
  try {
    const redis = await getRedisClient()
    const cacheKey = `places:image:${query.trim()}`
    const cached = await redis.get(cacheKey)
    if (cached) return cached

    const params = {
      key: process.env.GOOGLE_MAPS_API_KEY,
      query: query.trim()
    }
    const response = await axios.get(GOOGLE_PLACES_TEXT_URL, { params, family: 4 })
    const results = response.data?.results
    if (Array.isArray(results) && results.length > 0) {
      const place = results[0]
      if (Array.isArray(place.photos) && place.photos.length > 0) {
        const ref = place.photos[0].photo_reference
        const imageUrl = `https://maps.googleapis.com/maps/api/place/photo?maxwidth=400&photo_reference=${ref}&key=${process.env.GOOGLE_MAPS_API_KEY}`
        await redis.set(cacheKey, imageUrl, 'EX', 60 * 60 * 24 * 7) // 7일
        return imageUrl
      }
    }
    return null
  } catch (err) {
    console.warn('fetchImageForQuery failed:', err.message)
    return null
  }
}
