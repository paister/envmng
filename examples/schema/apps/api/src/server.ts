export const config = {
  databaseUrl: process.env.DATABASE_URL,
  port: Number(process.env.PORT),
  logLevel: process.env.LOG_LEVEL,
  sessionSecret: process.env.SESSION_SECRET,
  metrics: process.env.ENABLE_METRICS === "true",
};
