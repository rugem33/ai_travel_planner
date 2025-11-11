import airlinesKo from '../data/airlines-ko.js'

export async function getAirlinesKo (req, res, next) {
  try {
    res.json({ data: airlinesKo })
  } catch (error) {
    next(error)
  }
}
