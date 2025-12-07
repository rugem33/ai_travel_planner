import airlinesKo from '../data/airlines-ko.js'

// 한국어 항공사 목록 조회 컨트롤러
export async function getAirlinesKo (req, res, next) {
  try {
    // 정적 데이터로 저장된 항공사 목록 반환
    res.json({ data: airlinesKo })
  } catch (error) {
    next(error)
  }
}
