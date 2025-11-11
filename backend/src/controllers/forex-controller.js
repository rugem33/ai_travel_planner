import { getFxRate } from '../services/forex/index.js'

export async function getRate (req, res, next) {
  try {
    const from = String(req.query.base || req.query.from || 'USD').toUpperCase()
    const to = String(req.query.target || req.query.to || 'KRW').toUpperCase()
    const rate = await getFxRate({ from, to })
    res.json({ data: { from, to, rate } })
  } catch (error) {
    next(error)
  }
}
