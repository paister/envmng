export const config = {
  databaseUrl: process.env.DATABASE_URL,
  port: Number(process.env.PORT),
  logLevel: process.env.LOG_LEVEL,
  logFormat: process.env.LOG_FORMAT,
  sessionSecret: process.env.SESSION_SECRET,
  metrics: process.env.ENABLE_METRICS === "true",
  apiBaseUrl: process.env.API_BASE_URL,
};
