import axios from 'axios'

const TABELOG_BASE_URL = 'https://api.tabelog.com'

export async function fetchRestaurants ({ areaCode, keyword }) {
  if (!process.env.TABELOG_API_KEY) {
    throw new Error('TABELOG_API_KEY is required to search restaurants')
  }

  const response = await axios.get(`${TABELOG_BASE_URL}/restaurants`, {
    params: {
      key: process.env.TABELOG_API_KEY,
      area_code: areaCode,
      keyword
    }
  })

  return response.data
}
