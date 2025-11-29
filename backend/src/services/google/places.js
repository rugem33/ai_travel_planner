import axios from 'axios'

const GOOGLE_PLACES_URL = 'https://maps.googleapis.com/maps/api/place/nearbysearch/json'
const GOOGLE_PLACES_TEXT_URL = 'https://maps.googleapis.com/maps/api/place/textsearch/json'

function mapPlaceToHotel (place) {
  const location = place?.geometry?.location || {}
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
    raw: place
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

export async function fetchAttractions ({ location, radius, keyword }) {
  const response = await axios.get(GOOGLE_PLACES_URL, {
    params: {
      key: process.env.GOOGLE_MAPS_API_KEY,
      location,
      radius,
      keyword,
      type: 'tourist_attraction'
    }
  })

  return response.data
}

export async function fetchRestaurants ({ location, radius, keyword }) {
  const response = await axios.get(GOOGLE_PLACES_URL, {
    params: {
      key: process.env.GOOGLE_MAPS_API_KEY,
      location,
      radius,
      keyword,
      type: 'restaurant'
    }
  })

  return response.data
}

export async function fetchHotelsNearby ({ latitude, longitude, radius, keyword }) {
  try {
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

    return { data: deduped, error: null, sampleData: [] }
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
