import axios from 'axios'

const OPENAI_API_URL = 'https://api.openai.com/v1/chat/completions'

export async function buildItinerary (payload) {
  const response = await axios.post(
    OPENAI_API_URL,
    {
      model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
      messages: [
        {
          role: 'system',
          content: 'You are an AI travel planner that creates detailed itineraries based on user preferences.'
        },
        {
          role: 'user',
          content: JSON.stringify(payload)
        }
      ]
    },
    {
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        'Content-Type': 'application/json'
      }
    }
  )

  return response.data
}
