/**
 * Configuration Module
 * Loads environment variables and provides typed access
 */

import dotenv from 'dotenv';
dotenv.config();

const required = (key, fallback = undefined) => {
  const value = process.env[key] || fallback;
  if (value === undefined) {
    console.error(`❌ Missing required env variable: ${key}`);
    process.exit(1);
  }
  return value;
};

const optional = (key, fallback) => process.env[key] || fallback;

const asBool = (value) => 
  value === 'true' || value === '1' || value === true;

const asInt = (value, fallback) => {
  const n = parseInt(value, 10);
  return isNaN(n) ? fallback : n;
};

export const config = {
  // Server
  env: optional('NODE_ENV', 'development'),
  port: asInt(process.env.PORT, 3001),
  host: optional('HOST', '0.0.0.0'),
  isDev: optional('NODE_ENV', 'development') === 'development',

  // CORS
  corsOrigins: optional('CORS_ORIGINS', 'http://localhost:3000')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean),

  // JWT (RS256 - public key loaded in auth.js)
  jwt: {
    issuer: optional('JWT_ISSUER', 'https://bintlo.com'),
    audience: optional('JWT_AUDIENCE', 'https://bintlo.com'),
  },

  // Internal API auth (PosApi.php → this server)
  internalSecret: required('INTERNAL_API_SECRET'),

  // Redis (optional, for scaling)
  redis: {
    enabled: asBool(optional('REDIS_ENABLED', 'false')),
    url: optional('REDIS_URL', 'redis://localhost:6379'),
  },

  // Logging
  log: {
    level: optional('LOG_LEVEL', 'info'),
    file: optional('LOG_FILE', './logs/socket.log'),
  },

  // Socket.io tuning
  socket: {
    maxConnections: asInt(process.env.MAX_CONNECTIONS, 5000),
    pingInterval: asInt(process.env.PING_INTERVAL, 25000),
    pingTimeout: asInt(process.env.PING_TIMEOUT, 60000),
  },

  // Business rules
  cart: {
    ttlMinutes: asInt(process.env.CART_SESSION_TTL_MINUTES, 120),
  },
};

export default config;