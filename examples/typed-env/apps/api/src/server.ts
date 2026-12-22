import { env } from "./env.ts";

// env.PORT is a number, env.ENABLE_METRICS a boolean and env.CORS_ORIGINS a string array.
console.log(`API listening on port ${env.PORT} with log level ${env.LOG_LEVEL}`);
console.log(`CORS origins: ${env.CORS_ORIGINS.join(", ")}`);
console.log(`Metrics: ${env.ENABLE_METRICS ? "on" : "off"}`);
console.log(JSON.stringify(env));
