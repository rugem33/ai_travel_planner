import axios from 'axios'

const GOOGLE_AI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/models'
const DEFAULT_GOOGLE_MODEL = 'gemini-2.5-flash'

class ItineraryError extends Error {
  constructor (message, { status = 500, code = 'ITINERARY_ERROR', details = null } = {}) {
    super(message)
    this.name = 'ItineraryError'
    this.status = status
    this.code = code
    this.details = details
  }
}

function isDateLike (value) {
  if (typeof value !== 'string' || !value.trim()) return false
  const parsed = Date.parse(value)
  return !Number.isNaN(parsed)
}

function ensureArray (value) {
  return Array.isArray(value) ? value : []
}

function sanitizeCurrentItinerary (columns) {
  return ensureArray(columns).map(col => ({
    date: String(col?.date || ''),
    items: ensureArray(col?.items).map(item => ({
      type: item?.type === 'transport' ? 'transport' : 'item',
      category: String(item?.category || item?.type || 'etc'),
      name: String(item?.name || '').slice(0, 120),
      time: String(item?.time || ''),
      description: String(item?.description || ''),
      area: String(item?.area || ''),
      id: typeof item?.id === 'string' ? item.id : undefined,
      locked: item?.locked === true,
      mode: item?.mode ? String(item.mode) : undefined,
      minutes: typeof item?.minutes === 'number' ? item.minutes : undefined
      // image removed to save tokens
    }))
  }))
}

function buildPrompt ({ startDate, endDate, flights, hotels, attractions, restaurants, activityTimes, currentItems, useCar }) {
  const timeWindowText = activityTimes?.byDate && Object.keys(activityTimes.byDate).length
    ? 'Use per-day time windows from activityTimes.byDate; if a date is missing, fall back to activityTimes.defaultStart and activityTimes.defaultEnd.'
    : `Use local time 24h format with "HH:MM ~ HH:MM" ranges inside preferred window (${activityTimes.start} - ${activityTimes.end}).`

  const transportModes = useCar ? '도보, 자동차, 열차, 지하철' : '도보, 열차, 지하철 (Do NOT use 자동차/Car/Taxi)'

  const systemPrompt = `You are an expert travel planner. Create a structured itinerary.

Output rules:
- Only return valid JSON.
- Dates must run from ${startDate} to ${endDate}.
- ${timeWindowText}
- **Strictly follow activity-times** for start and end times of each day.
- **Daily Start/End Rules**:
  - **First Day (${startDate})**: MUST start at the **Airport** and end at the **Hotel**.
  - **Last Day (${endDate})**: MUST start at the **Hotel** and end at the **Airport**.
  - **All Middle Days**: MUST start at the **Hotel** and end at the **Hotel**.
- Insert transport entries with mode (${transportModes}) and minutes between each place.
- If currentItems are provided, treat items with "locked": true as fixed anchors; do not reorder or drop them. Preserve provided id fields on all returned items and keep the per-date order exactly as given when locked. Recalculate times and transport while respecting the locked sequence and activity windows.
- Never use placeholders such as 'etc', '...', or '기타' to shorten the plan; fully list every activity and transport entry for each day.
- Do not invent extra days. Avoid markdown.`

  const userContent = {
    tripWindow: { startDate, endDate },
    activityTimes,
    flights,
    hotels,
    attractions,
    restaurants,
    currentItems,
    useCar,
    travelRules: {
      firstDayStart: 'airport',
      middleDaysStart: 'hotel',
      middleDaysEnd: 'hotel',
      lastDayEnd: 'airport'
    }
  }

  return { systemPrompt, userContent: JSON.stringify(userContent, null, 2) }
}

function normalizeTimeRange (value) {
  if (typeof value !== 'string') return ''
  const compact = value.replace(/\s+/g, ' ').trim()
  if (compact.includes('~')) return compact
  return compact
}

function normalizeColumns (rawColumns) {
  const columns = []
  ensureArray(rawColumns).forEach(col => {
    const date = String(col?.date || '').trim()
    if (!date) return
    const items = []
    // Support both 'items' and 'activities' (Gemini often returns 'activities')
    const rawItems = ensureArray(col?.items || col?.activities)

    rawItems.forEach(it => {
      // Handle Transport
      // Check for nested transport object or direct properties
      // Gemini sometimes embeds transport info in an activity item
      if (it?.type === 'transport' || it?.transport) {
        const mode = it?.transport?.mode || it?.mode || '도보'
        const minutes = Number(it?.transport?.minutes || it?.minutes)

        if (!Number.isNaN(minutes)) {
          items.push({
            type: 'transport',
            mode: String(mode),
            minutes
          })
          // If it is primarily a transport item, stop here.
          // However, if it has significant activity data (unlikely based on logs), we might miss it.
          // Based on logs, transport items are distinct "move" steps.
          return
        }
      }

      // Handle Regular Item
      // Gemini 2.5 often puts name in place.name or just uses description
      const name = String(it?.name || it?.place?.name || it?.activity || it?.description || '').trim()
      if (!name) return

      // Normalize time: prefer 'time', fallback to 'start' or 'start ~ end'
      let timeStr = normalizeTimeRange(it?.time || '')
      if (!timeStr && it?.start) {
        timeStr = it.start
        if (it.end && it.end !== it.start) {
          timeStr += ` ~ ${it.end}`
        }
      }

      items.push({
        type: 'item',
        category: String(it?.category || it?.type || 'etc'),
        name,
        time: timeStr,
        description: String(it?.description || ''),
        area: String(it?.area || it?.place?.area || ''),
        id: typeof it?.id === 'string' ? it.id : undefined,
        locked: it?.locked === true,
        image: it?.image || it?.imageUrl || undefined
      })
    })

    columns.push({ date, items })
  })
  return columns
}

function formatDate (value) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date?.getTime())) return ''
  return date.toISOString().slice(0, 10)
}

function buildFallbackColumns ({ startDate, endDate, currentItems }) {
  const columnsMap = new Map()
  ensureArray(currentItems).forEach(col => {
    const dateKey = formatDate(col?.date)
    if (dateKey) columnsMap.set(dateKey, ensureArray(col?.items))
  })

  const start = new Date(startDate)
  const end = new Date(endDate)

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) return []

  const columns = []
  for (let cursor = new Date(start); cursor <= end; cursor = new Date(cursor.setDate(cursor.getDate() + 1))) {
    const date = formatDate(cursor)
    columns.push({ date, items: columnsMap.get(date) || [] })
  }
  return columns
}

function normalizeActivityTimes (input, { startDate, endDate }) {
  const firstEntry = Array.isArray(input) && input.length ? input[0] : null
  const defaultStart = input?.start || firstEntry?.start || '09:00'
  const defaultEnd = input?.end || firstEntry?.end || '18:00'

  if (Array.isArray(input)) {
    const byDate = {}
    input.forEach(entry => {
      const date = typeof entry?.date === 'string' ? entry.date : ''
      if (!date) return
      byDate[date] = {
        start: typeof entry?.start === 'string' && entry.start ? entry.start : defaultStart,
        end: typeof entry?.end === 'string' && entry.end ? entry.end : defaultEnd
      }
    })

    return {
      start: defaultStart,
      end: defaultEnd,
      byDate,
      defaultStart,
      defaultEnd,
      window: { startDate, endDate }
    }
  }

  return {
    start: defaultStart,
    end: defaultEnd,
    defaultStart,
    defaultEnd,
    byDate: {},
    window: { startDate, endDate }
  }
}

export async function buildItinerary (payload = {}) {
  if (!process.env.GOOGLE_AI_API_KEY) {
    throw new ItineraryError('Google AI API Key가 설정되지 않았습니다.', { status: 500, code: 'MISSING_API_KEY' })
  }

  const startDate = payload?.startDate
  const endDate = payload?.endDate
  if (!isDateLike(startDate) || !isDateLike(endDate)) {
    throw new ItineraryError('여행 시작일과 종료일이 필요합니다.', { status: 400, code: 'INVALID_DATE' })
  }

  const flights = ensureArray(payload?.flights)
  const hotels = ensureArray(payload?.hotels)
  const attractions = ensureArray(payload?.attractions)
  const restaurants = ensureArray(payload?.restaurants)
  const activityTimes = normalizeActivityTimes(payload?.activityTimes, { startDate, endDate })
  const currentItems = sanitizeCurrentItinerary(payload?.currentItems)
  const useCar = payload?.useCar === true

  const envModel = typeof process.env.GOOGLE_AI_MODEL === 'string' ? process.env.GOOGLE_AI_MODEL.trim() : ''
  const resolvedModel = envModel || DEFAULT_GOOGLE_MODEL

  // 1. Build Image Map (ID/Name -> Image URL)
  const imageMap = new Map()
  const addToMap = (items) => {
    ensureArray(items).forEach(item => {
      const img = item.image || item.imageUrl
      if (img) {
        if (item.id) imageMap.set(String(item.id), img)
        if (item.hotelId) imageMap.set(String(item.hotelId), img)
        if (item.name) imageMap.set(item.name.trim(), img)
        // Also map by place name if available (sometimes AI returns place instead of name)
        if (item.place) imageMap.set(item.place.trim(), img)
      }
    })
  }
  addToMap(hotels)
  addToMap(attractions)
  addToMap(restaurants)
  ensureArray(payload?.currentItems).forEach(col => addToMap(col.items))

  const { systemPrompt, userContent } = buildPrompt({ startDate, endDate, flights, hotels, attractions, restaurants, activityTimes, currentItems, useCar })

  try {
    console.log('[buildItinerary] Calling Google AI API...')
    const url = `${GOOGLE_AI_API_URL}/${resolvedModel}:generateContent?key=${process.env.GOOGLE_AI_API_KEY}`

    const response = await axios.post(
      url,
      {
        contents: [{
          parts: [{ text: userContent }]
        }],
        systemInstruction: {
          parts: [{ text: systemPrompt }]
        },
        generationConfig: {
          responseMimeType: 'application/json'
        }
      },
      {
        headers: {
          'Content-Type': 'application/json'
        }
      }
    )

    console.log('[buildItinerary] Google AI Response:', JSON.stringify(response.data, null, 2))

    const candidate = response?.data?.candidates?.[0]
    const contentPart = candidate?.content?.parts?.[0]
    const content = contentPart?.text

    if (!content) {
      throw new ItineraryError('일정 응답이 비어 있습니다.', {
        status: 502,
        code: 'EMPTY_RESPONSE',
        details: { finishReason: candidate?.finishReason, candidate: candidate || null }
      })
    }

    let parsed
    try {
      parsed = JSON.parse(content)
    } catch (err) {
      throw new ItineraryError('일정 JSON 해석에 실패했습니다.', { status: 502, code: 'PARSE_ERROR', details: content })
    }

    let columns = normalizeColumns(Array.isArray(parsed) ? parsed : (parsed.columns || parsed.itinerary || parsed.plan || parsed.tripPlan))
    const warnings = []
    if (!columns.length) {
      warnings.push({ code: 'NO_ITINERARY', message: '모델이 일정을 반환하지 않아 fallback이 적용되었습니다.' })
      columns = buildFallbackColumns({ startDate, endDate, currentItems })
    }

    // 2. Restore Images
    columns.forEach(col => {
      if (Array.isArray(col.items)) {
        col.items.forEach(item => {
          if (!item.image) {
            if (item.id && imageMap.has(String(item.id))) {
              item.image = imageMap.get(String(item.id))
            } else if (item.name && imageMap.has(item.name.trim())) {
              item.image = imageMap.get(item.name.trim())
            } else if (item.place && imageMap.has(item.place.trim())) {
              // Try matching by 'place' field if 'name' didn't match
              item.image = imageMap.get(item.place.trim())
            }
          }
        })
      }
    })

    return {
      columns,
      meta: {
        model: resolvedModel,
        createdAt: new Date().toISOString(),
        usage: response?.data?.usageMetadata || null,
        source: 'google-ai',
        warnings: warnings.length ? warnings : undefined,
        fallback: warnings.length ? { applied: true, strategy: columns.some(col => col.items?.length) ? 'currentItems' : 'dateRange' } : undefined
      }
    }
  } catch (error) {
    console.error('[buildItinerary] Error details:', error.response?.data || error.message)
    if (error instanceof ItineraryError) throw error

    const upstream = error?.response?.data
    const message = upstream?.error?.message || error.message || '일정 생성 중 오류가 발생했습니다.'
    throw new ItineraryError(message, { status: upstream?.error?.code ? 502 : 500, code: 'UPSTREAM_ERROR', details: upstream })
  }
}

export { ItineraryError }
