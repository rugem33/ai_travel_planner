import axios from 'axios'

const GOOGLE_PLACES_URL = 'https://maps.googleapis.com/maps/api/place/nearbysearch/json'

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
