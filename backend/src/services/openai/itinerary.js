import axios from 'axios'

const OPENAI_API_URL = 'https://api.openai.com/v1/chat/completions'

export async function buildItinerary (payload) {
  const { startDate, endDate, flights, hotels, attractions, restaurants, activityTimes, currentItems } = payload

  const systemPrompt = `You are an expert travel planner. Create a detailed daily itinerary based on the user's inputs.
  
  Rules:
  1. The itinerary must cover the period from ${startDate} to ${endDate}.
  2. Respect the user's preferred activity times: ${activityTimes?.start || '09:00'} to ${activityTimes?.end || '18:00'}.
  3. Include all selected attractions and restaurants. Distribute them logically based on location and opening hours.
  4. If 'currentItems' is provided, respect the order of items for each day and only recalculate times and transport.
  5. Insert transport information between locations. Transport modes: 'walking', 'car', 'train', 'subway'. Estimate duration in minutes.
  6. Return ONLY valid JSON. No markdown formatting.
  
  Output Format:
  {
    "columns": [
      {
        "date": "YYYY-MM-DD",
        "items": [
          {
            "type": "item",
            "category": "attraction" | "restaurant" | "hotel" | "flight" | "etc",
            "name": "Place Name",
            "time": "HH:MM ~ HH:MM",
            "description": "Short description"
          },
          {
            "type": "transport",
            "mode": "도보" | "자동차" | "열차" | "지하철",
            "minutes": 15
          }
        ]
      }
    ]
  }`

  const userContent = JSON.stringify({
    startDate,
    endDate,
    flights,
    hotels,
    attractions,
    restaurants,
    currentItems
  })

  try {
    const response = await axios.post(
      OPENAI_API_URL,
      {
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent }
        ],
        response_format: { type: 'json_object' }
      },
      {
        headers: {
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
          'Content-Type': 'application/json'
        }
      }
    )

    const content = response.data.choices[0].message.content
    return JSON.parse(content)
  } catch (error) {
    console.error('OpenAI API Error:', error.response?.data || error.message)
    throw new Error('일정 생성 중 오류가 발생했습니다.')
  }
}
