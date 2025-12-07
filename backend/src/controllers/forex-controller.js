import { getFxRate } from '../services/forex/index.js'

// 환율 정보 조회 컨트롤러
export async function getRate (req, res, next) {
  try {
    // 쿼리 파라미터에서 기준 통화와 대상 통화 추출 (기본값: USD -> KRW)
    const from = String(req.query.base || req.query.from || 'USD').toUpperCase()
    const to = String(req.query.target || req.query.to || 'KRW').toUpperCase()
    // 환율 서비스 호출
    const rate = await getFxRate({ from, to })
    // 결과 반환
    res.json({ data: { from, to, rate } })
  } catch (error) {
    next(error)
  }
}
