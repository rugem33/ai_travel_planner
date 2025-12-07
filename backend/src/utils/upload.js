import multer from 'multer'

// 메모리 스토리지 설정 (파일을 디스크가 아닌 메모리에 버퍼로 저장)
const storage = multer.memoryStorage()

// 파일 필터링 함수 (이미지 파일만 허용)
const fileFilter = (req, file, cb) => {
  if (file.mimetype.startsWith('image/')) {
    cb(null, true)
  } else {
    cb(new Error('이미지 파일만 업로드 가능합니다.'), false)
  }
}

// Multer 업로드 미들웨어 설정
export const upload = multer({ 
  storage: storage,
  fileFilter: fileFilter,
  limits: { fileSize: 5 * 1024 * 1024 } // 5MB 제한
})
