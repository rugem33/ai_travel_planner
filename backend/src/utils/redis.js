import Redis from 'ioredis'

let client

export async function connectRedis () {
  if (client) {
    return client
  }

  client = new Redis(process.env.REDIS_URL, {
    lazyConnect: true
  })

  client.on('error', (error) => {
    console.error('Redis connection error', error)
  })

  await client.connect()
  console.log('Connected to Redis')
  return client
}

export function getRedisClient () {
  if (!client) {
    throw new Error('Redis client has not been initialized')
  }

  return client
}
