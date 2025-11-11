import axios from 'axios'
import { getRedisClient } from '../../utils/redis.js'

const AMA_BASE_URL = 'https://test.api.amadeus.com'
const TOKEN_CACHE_KEY = 'amadeus_access_token'
const TOKEN_TTL_SECONDS = 15 * 60

async function getAccessToken () {
  const redis = await getRedisClient()
  const cachedToken = await redis.get(TOKEN_CACHE_KEY)
  if (cachedToken) {
    return cachedToken
  }

  const authResponse = await axios.post(
    `${AMA_BASE_URL}/v1/security/oauth2/token`,
    new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: process.env.AMADEUS_CLIENT_ID,
      client_secret: process.env.AMADEUS_CLIENT_SECRET
    }),
    {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    }
  )

  const token = authResponse.data.access_token
  const expiresIn = authResponse.data.expires_in || TOKEN_TTL_SECONDS

  await redis.set(TOKEN_CACHE_KEY, token, 'EX', expiresIn - 60)
  return token
}

/**
 * 공항/도시 검색 (Airport & City Search)
 * @param {Object} options
 * @param {string} options.keyword - 검색 키워드(영문 공항/도시명, IATA 코드 등)
 * @param {string} [options.subType='AIRPORT'] - 'AIRPORT' | 'CITY' | 'AIRPORT,CITY'
 * @param {number} [options.pageLimit=20] - 최대 반환 개수
 * @returns {Promise<Array<{code:string,name:string,city:string,country?:string}>>}
 */
export async function searchAirports ({ keyword, subType = 'AIRPORT', pageLimit = 20 } = {}) {
  if (!keyword || String(keyword).trim().length < 2) {
    return []
  }
  const token = await getAccessToken()
  const response = await axios.get(`${AMA_BASE_URL}/v1/reference-data/locations`, {
    headers: { Authorization: `Bearer ${token}` },
    params: {
      subType,
      keyword: String(keyword).trim(),
      'page[limit]': pageLimit
    }
  })

  const list = Array.isArray(response.data?.data) ? response.data.data : []
  return list
    .filter(item => item?.iataCode && (item?.name || item?.detailedName))
    .map(item => ({
      code: String(item.iataCode).toUpperCase(),
      name: String(item.name || item.detailedName || '').trim(),
      city: String(item.address?.cityName || '').trim(),
      country: String(item.address?.countryName || '').trim(),
      type: String(item.subType || '').toUpperCase() // AIRPORT | CITY
    }))
}

export async function fetchFlights ({ origin, destination, departureDate, returnDate, adults }) {
  const token = await getAccessToken()
  const response = await axios.get(`${AMA_BASE_URL}/v2/shopping/flight-offers`, {
    headers: { Authorization: `Bearer ${token}` },
    params: {
      originLocationCode: origin,
      destinationLocationCode: destination,
      departureDate,
      returnDate,
      adults,
      nonStop: true
    }
  })

  return response.data
}

export async function fetchHotels ({ cityCode, checkInDate, checkOutDate, guests }) {
  const token = await getAccessToken()
  const response = await axios.get(`${AMA_BASE_URL}/v2/shopping/hotel-offers`, {
    headers: { Authorization: `Bearer ${token}` },
    params: {
      cityCode,
      checkInDate,
      checkOutDate,
      adults: guests
    }
  })

  return response.data
}
