import 'dotenv/config';
import { z } from 'zod';

const providerSchema = z.preprocess(
  (value) => {
    if (typeof value !== 'string') {
      return value;
    }

    const normalized = value
      .trim()
      .replace(/^=+/, '')
      .replace(/^["']|["']$/g, '')
      .toLowerCase();
    return normalized.length > 0 ? normalized : undefined;
  },
  z.enum(['auto', 'mock', 'noaa-glm', 'xweather', 'blitzortung', 'open-meteo', 'tomorrow']).default('auto'),
);

const envSchema = z.object({
  // Railway's builder can set NODE_ENV to an empty string; treat that as unset
  // instead of refusing to start.
  NODE_ENV: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.enum(['development', 'test', 'production']).default('development'),
  ),
  PORT: z.coerce.number().default(3000),
  LIGHTNING_PROVIDER: providerSchema,
  CORS_ORIGIN: z.string().default('*'),
  NOAA_GLM_BUCKET: z.string().default('noaa-goes19'),
  NOAA_GLM_BASE_URL: z.string().url().default('https://noaa-goes19.s3.amazonaws.com'),
  NOAA_GLM_PRODUCT: z.string().default('GLM-L2-LCFA'),
  NOAA_GLM_POLL_SECONDS: z.coerce.number().default(15),
  XWEATHER_CLIENT_ID: z.string().optional(),
  XWEATHER_CLIENT_SECRET: z.string().optional(),
  TOMORROW_API_KEY: z.string().optional(),
  ML_SERVICE_URL: z.string().url().default('http://localhost:5000'),
  ML_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
});

const mergedEnv = {
  ...process.env,
  CORS_ORIGIN: process.env.CORS_ORIGIN ?? process.env.CORS_ORIGINS ?? process.env.CORS_ORIGNS,
};

export const env = envSchema.parse(mergedEnv);
