import { describe, it, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'

import { getHotels, getHotelNames, amadeusAdapters, googlePlaceAdapters } from './travel-controller.js'

const originalAmadeus = { ...amadeusAdapters }
const originalGoogle = { ...googlePlaceAdapters }

function createMockRes () {
  return {
    body: null,
    statusCode: 200,
    status (code) {
      this.statusCode = code
      return this
    },
    json (payload) {
      this.body = payload
      return this
    }
  }
}

describe('getHotels controller', () => {
  beforeEach(() => {
    Object.assign(amadeusAdapters, originalAmadeus)
    Object.assign(googlePlaceAdapters, originalGoogle)
  })

  after(() => {
    Object.assign(amadeusAdapters, originalAmadeus)
    Object.assign(googlePlaceAdapters, originalGoogle)
  })

  it('returns hotel list from google using provided coordinates', async () => {
    let googleCalls = 0
    googlePlaceAdapters.fetchHotelsNearby = async (params) => {
      googleCalls++
      return { data: [{ hotelId: 'P1', name: 'Place 1', latitude: params.latitude, longitude: params.longitude }] }
    }

    const req = { query: { lat: '37.5', lng: '126.9', radiusKm: '3', keyword: 'spa' } }
    const res = createMockRes()

    await getHotels(req, res, () => {})

    assert.strictEqual(googleCalls, 1)
    assert.deepEqual(res.body, { data: [{ hotelId: 'P1', name: 'Place 1', latitude: 37.5, longitude: 126.9 }] })
  })

  it('resolves coordinates from airport code before google lookup', async () => {
    let airportCalls = 0
    let googleParams = null

    amadeusAdapters.getAirportCoordinates = async () => {
      airportCalls++
      return { latitude: 35.0, longitude: 129.0 }
    }
    googlePlaceAdapters.fetchHotelsNearby = async (params) => {
      googleParams = params
      return { data: [{ hotelId: 'AIRPORT', name: 'Airport Hotel' }] }
    }

    const req = { query: { airportCode: 'PUS' } }
    const res = createMockRes()

    await getHotels(req, res, () => {})

    assert.strictEqual(airportCalls, 1)
    assert.deepEqual(googleParams, { latitude: 35.0, longitude: 129.0, radius: undefined, keyword: undefined })
    assert.deepEqual(res.body, { data: [{ hotelId: 'AIRPORT', name: 'Airport Hotel' }] })
  })

  it('falls back to local airport coordinates when Amadeus lookup returns null', async () => {
    amadeusAdapters.getAirportCoordinates = async () => ({ latitude: null, longitude: null })
    let googleParams = null

    googlePlaceAdapters.fetchHotelsNearby = async (params) => {
      googleParams = params
      return { data: [{ hotelId: 'PUS-1', name: 'Fallback Hotel' }] }
    }

    const req = { query: { airportCode: 'PUS', radiusKm: '2' } }
    const res = createMockRes()

    await getHotels(req, res, () => {})

    assert.deepEqual(googleParams, { latitude: 35.1796, longitude: 128.9382, radius: 2000, keyword: undefined })
    assert.deepEqual(res.body, { data: [{ hotelId: 'PUS-1', name: 'Fallback Hotel' }] })
  })

  it('returns upstream error when airport lookup fails without coordinates', async () => {
    amadeusAdapters.getAirportCoordinates = async () => ({
      latitude: null,
      longitude: null,
      error: { message: 'Amadeus down', reason: 'AMADEUS_FAILURE', status: 502 }
    })

    const req = { query: { airportCode: 'XXX' } }
    const res = createMockRes()

    await getHotels(req, res, () => {})

    assert.strictEqual(res.statusCode, 502)
    assert.deepEqual(res.body, {
      data: [],
      sampleData: undefined,
      error: { message: 'Amadeus down', reason: 'AMADEUS_FAILURE', status: 502 }
    })
  })

  it('propagates google errors with sampleData', async () => {
    googlePlaceAdapters.fetchHotelsNearby = async () => ({
      data: [],
      error: {
        message: '쿼터 초과',
        reason: 'OVER_QUERY_LIMIT',
        status: 503
      },
      sampleData: [{ hotelId: 'SAMPLE_PLACE' }]
    })

    const req = { query: { lat: '0', lng: '0' } }
    const res = createMockRes()

    await getHotels(req, res, () => {})

    assert.strictEqual(res.statusCode, 503)
    assert.deepEqual(res.body, {
      data: [{ hotelId: 'SAMPLE_PLACE' }],
      sampleData: [{ hotelId: 'SAMPLE_PLACE' }],
      error: {
        message: '쿼터 초과',
        reason: 'OVER_QUERY_LIMIT',
        status: 503
      }
    })
  })

  it('returns 400 when neither coordinates nor airport code are provided', async () => {
    const req = { query: {} }
    const res = createMockRes()

    await getHotels(req, res, () => {})

    assert.strictEqual(res.statusCode, 400)
    assert.deepEqual(res.body, {
      data: [],
      error: {
        message: '좌표 정보가 필요합니다. 공항 코드를 제공하거나 지도에서 위치를 선택해 주세요.',
        reason: 'COORDINATES_REQUIRED',
        status: 400
      }
    })
  })
})

describe('getHotelNames controller', () => {
  beforeEach(() => {
    Object.assign(amadeusAdapters, originalAmadeus)
    Object.assign(googlePlaceAdapters, originalGoogle)
  })

  after(() => {
    Object.assign(amadeusAdapters, originalAmadeus)
    Object.assign(googlePlaceAdapters, originalGoogle)
  })

  it('maps hotel names from google results', async () => {
    googlePlaceAdapters.fetchHotelsNearby = async () => ({
      data: [
        { hotelId: 'A', name: 'Alpha Hotel' },
        { hotelId: 'B', name: 'Bravo Stay' }
      ]
    })

    const req = { query: { lat: '10', lng: '20', keyword: 'city' } }
    const res = createMockRes()

    await getHotelNames(req, res, () => {})

    assert.deepEqual(res.body, { data: ['Alpha Hotel', 'Bravo Stay'] })
  })

  it('returns sampleData names with error payload when google fails', async () => {
    googlePlaceAdapters.fetchHotelsNearby = async () => ({
      data: [],
      error: {
        message: '오류',
        reason: 'GOOGLE_ERROR',
        status: 500
      },
      sampleData: [{ hotelId: 'S', name: 'Sample Hotel' }]
    })

    const req = { query: { lat: '1', lng: '2' } }
    const res = createMockRes()

    await getHotelNames(req, res, () => {})

    assert.strictEqual(res.statusCode, 500)
    assert.deepEqual(res.body, {
      data: [{ hotelId: 'S', name: 'Sample Hotel' }],
      sampleData: [{ hotelId: 'S', name: 'Sample Hotel' }],
      error: {
        message: '오류',
        reason: 'GOOGLE_ERROR',
        status: 500
      }
    })
  })

  it('uses fallback airport coordinates when Amadeus lookup is empty', async () => {
    amadeusAdapters.getAirportCoordinates = async () => ({ latitude: null, longitude: null })
    let googleParams = null

    googlePlaceAdapters.fetchHotelsNearby = async (params) => {
      googleParams = params
      return { data: [{ hotelId: 'F1', name: 'Fallback Name' }] }
    }

    const req = { query: { airportCode: 'ICN' } }
    const res = createMockRes()

    await getHotelNames(req, res, () => {})

    assert.deepEqual(googleParams, { latitude: 37.4602, longitude: 126.4407, radius: undefined, keyword: undefined })
    assert.deepEqual(res.body, { data: ['Fallback Name'] })
  })

  it('propagates upstream error when airport lookup fails for hotel names', async () => {
    amadeusAdapters.getAirportCoordinates = async () => ({
      latitude: null,
      longitude: null,
      error: { message: 'Service unavailable', reason: 'AMADEUS_FAILURE', status: 502 }
    })

    const req = { query: { airportCode: 'YYY' } }
    const res = createMockRes()

    await getHotelNames(req, res, () => {})

    assert.strictEqual(res.statusCode, 502)
    assert.deepEqual(res.body, {
      data: [],
      sampleData: undefined,
      error: { message: 'Service unavailable', reason: 'AMADEUS_FAILURE', status: 502 }
    })
  })
})
