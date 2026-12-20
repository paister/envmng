import { env } from "./env.ts";

// Vite replaces import.meta.env.VITE_API_URL in env.ts with the value at build time.
export const fetchHealth = () => fetch(new URL("/health", env.VITE_API_URL));
