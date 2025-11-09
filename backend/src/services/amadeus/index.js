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

export async function fetchFlights ({ origin, destination, departureDate, returnDate, adults }) {
  const token = await getAccessToken()
  const response = await axios.get(`${AMA_BASE_URL}/v2/shopping/flight-offers`, {
    headers: { Authorization: `Bearer ${token}` },
    params: {
      originLocationCode: origin,
      destinationLocationCode: destination,
      departureDate,
      returnDate,
      adults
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
