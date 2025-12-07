import Redis from 'ioredis'

let client

// Redis 연결 함수
export async function connectRedis () {
  if (client) {
    return client
  }

  // Redis 클라이언트 생성 (지연 연결 옵션 사용)
  client = new Redis(process.env.REDIS_URL, {
    lazyConnect: true
  })

  client.on('error', (error) => {
    console.error('Redis connection error', error)
  })

  // 실제 연결 수행
  await client.connect()
  console.log('Connected to Redis')
  return client
}

// 초기화된 Redis 클라이언트 반환 함수
export function getRedisClient () {
  if (!client) {
    throw new Error('Redis client has not been initialized')
  }

  return client
}
