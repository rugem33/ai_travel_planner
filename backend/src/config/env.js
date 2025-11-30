import dotenv from 'dotenv'

const envFile = process.env.NODE_ENV === 'production' ? '.env' : '.env.development'
dotenv.config({ path: envFile })

dotenv.config()

const requiredVariables = [
  'POSTGRES_HOST',
  'POSTGRES_PORT',
  'POSTGRES_USER',
  'POSTGRES_PASSWORD',
  'POSTGRES_DB',
  'REDIS_URL',
  'JWT_SECRET',
  'AMADEUS_CLIENT_ID',
  'AMADEUS_CLIENT_SECRET',
  'GOOGLE_MAPS_API_KEY',
  'OPENAI_API_KEY'
]

for (const variable of requiredVariables) {
  if (!process.env[variable]) {
    console.warn(`Environment variable ${variable} is not set.`)
  }
}
