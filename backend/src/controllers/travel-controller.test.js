import { describe, it, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'

import { getHotels, amadeusAdapters } from './travel-controller.js'

const originalAdapters = { ...amadeusAdapters }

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
    Object.assign(amadeusAdapters, originalAdapters)
  })

  after(() => {
    Object.assign(amadeusAdapters, originalAdapters)
  })

  it('falls back to airport-based lookup when coord search returns empty', async () => {
    let coordCalls = 0
    let airportCalls = 0
    amadeusAdapters.unifiedHotelSearchByCoords = async () => {
      coordCalls++
      return []
    }
    amadeusAdapters.unifiedHotelSearch = async () => {
      airportCalls++
      return [{ hotelId: 'H1' }]
    }

    const req = {
      query: {
        mode: 'unified',
        airportCode: 'ICN',
        lat: '37.5665',
        lng: '126.9780',
        checkInDate: '2025-05-01',
        checkOutDate: '2025-05-05',
        guests: '2'
      }
    }
    const res = createMockRes()

    await getHotels(req, res, () => {})

    assert.strictEqual(coordCalls, 1)
    assert.strictEqual(airportCalls, 1)
    assert.deepEqual(res.body, { data: [{ hotelId: 'H1' }] })
  })

  it('returns coordinate results when available without calling airport search', async () => {
    let airportCalls = 0
    amadeusAdapters.unifiedHotelSearch = async () => {
      airportCalls++
      return [{ hotelId: 'AIRPORT' }]
    }
    amadeusAdapters.unifiedHotelSearchByCoords = async () => [{ hotelId: 'COORD' }]

    const req = {
      query: {
        mode: 'unified',
        airportCode: 'ICN',
        lat: '35.0',
        lng: '128.0',
        checkInDate: '2025-06-01',
        checkOutDate: '2025-06-04',
        guests: '1'
      }
    }
    const res = createMockRes()

    await getHotels(req, res, () => {})

    assert.strictEqual(airportCalls, 0)
    assert.deepEqual(res.body, { data: [{ hotelId: 'COORD' }] })
  })
})
