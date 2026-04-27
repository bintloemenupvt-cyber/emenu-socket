/**
 * eMenu WebSocket Server
 * 
 * Main server entry point. Sets up:
 *  - Express HTTP server for /emit (internal API) + /health + /metrics
 *  - Socket.io for real-time events
 *  - Optional Redis adapter for multi-instance scaling
 *  - Graceful shutdown handling
 */

import http from 'http';
import express from 'express';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';

import { config } from './config.js';
import { logger } from './logger.js';
import { socketAuthMiddleware, requireInternalSecret } from './auth.js';
import { handleConnection } from './handlers.js';
import { routeEvent } from './broadcaster.js';

// ============================================================================
// EXPRESS APP
// ============================================================================

const app = express();

// CORS
app.use(cors({
  origin: (origin, callback) => {
    // Allow no origin (e.g. server-to-server, health checks)
    if (!origin) return callback(null, true);
    
    if (config.corsOrigins.includes('*') || config.corsOrigins.includes(origin)) {
      return callback(null, true);
    }
    
    logger.warn('CORS blocked origin', { origin });
    callback(new Error(`Origin ${origin} not allowed by CORS`));
  },
  credentials: true,
}));

app.use(express.json({ limit: '1mb' }));

// ============================================================================
// HTTP ROUTES
// ============================================================================

/**
 * Health check
 * GET /health
 */
app.get('/health', (req, res) => {
  const stats = {
    status: 'ok',
    uptime_seconds: Math.floor(process.uptime()),
    connections: io?.engine?.clientsCount || 0,
    timestamp: new Date().toISOString(),
    env: config.env,
  };
  res.json(stats);
});

/**
 * Metrics - connection counts per type
 * GET /metrics
 */
app.get('/metrics', requireInternalSecret, (req, res) => {
  const sockets = Array.from(io.sockets.sockets.values());
  
  const byType = sockets.reduce((acc, s) => {
    const type = s.data?.type || 'unknown';
    acc[type] = (acc[type] || 0) + 1;
    return acc;
  }, {});
  
  const byClient = sockets.reduce((acc, s) => {
    const cid = s.data?.clientId || 'unknown';
    acc[cid] = (acc[cid] || 0) + 1;
    return acc;
  }, {});
  
  res.json({
    total_connections: sockets.length,
    by_type: byType,
    by_client: byClient,
    rooms: io.sockets.adapter.rooms.size,
    timestamp: new Date().toISOString(),
  });
});

/**
 * INTERNAL: Broadcast event from PosApi.php
 * POST /emit
 * Headers: X-Internal-Secret: <secret>
 * Body: { event, client_id, ...eventData }
 */
app.post('/emit', requireInternalSecret, (req, res) => {
  const payload = req.body;
  
  if (!payload || !payload.event) {
    return res.status(400).json({ error: 'event field is required' });
  }
  
  try {
    const result = routeEvent(io, payload);
    res.json(result);
  } catch (err) {
    logger.error('Broadcast failed', { error: err.message, payload });
    res.status(500).json({ error: err.message });
  }
});

/**
 * INTERNAL: Send a direct message to a specific staff member (push notification style)
 * POST /notify
 * Body: { staff_id, client_id, type, title, message, data }
 */
app.post('/notify', requireInternalSecret, (req, res) => {
  const { staff_id, client_id, type, title, message, data } = req.body;
  
  if (!staff_id || !client_id || !title) {
    return res.status(400).json({ error: 'staff_id, client_id, title required' });
  }
  
  const payload = {
    event: 'notification',
    client_id,
    staff_id,
    type: type || 'info',
    title,
    message,
    data: data || {},
    timestamp: new Date().toISOString(),
  };
  
  const result = routeEvent(io, payload);
  res.json(result);
});

/**
 * INTERNAL: Get list of connected sockets for debugging
 * GET /connections?client_id=27
 */
app.get('/connections', requireInternalSecret, (req, res) => {
  const clientIdFilter = req.query.client_id ? parseInt(req.query.client_id, 10) : null;
  
  const sockets = Array.from(io.sockets.sockets.values())
    .filter(s => !clientIdFilter || s.data?.clientId === clientIdFilter)
    .map(s => ({
      socket_id: s.id,
      type: s.data?.type,
      client_id: s.data?.clientId,
      staff_id: s.data?.staffId,
      session_code: s.data?.sessionCode,
      rooms: Array.from(s.rooms).filter(r => r !== s.id),
      connected_at: s.handshake.issued,
      remote_address: s.handshake.address,
    }));
  
  res.json({ count: sockets.length, sockets });
});

/**
 * Root - basic info
 */
app.get('/', (req, res) => {
  res.json({
    service: 'eMenu WebSocket Server',
    version: '1.0.0',
    status: 'running',
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Error handler
app.use((err, req, res, next) => {
  logger.error('Express error', { error: err.message, stack: err.stack });
  res.status(500).json({ error: 'Internal server error' });
});

// ============================================================================
// HTTP + SOCKET.IO SERVERS
// ============================================================================

const server = http.createServer(app);

const io = new SocketIOServer(server, {
  cors: {
    origin: config.corsOrigins,
    credentials: true,
  },
  pingInterval: config.socket.pingInterval,
  pingTimeout: config.socket.pingTimeout,
  transports: ['websocket', 'polling'],
  maxHttpBufferSize: 1e6, // 1MB
});

// ============================================================================
// REDIS ADAPTER (for multi-instance scaling)
// ============================================================================

async function setupRedisAdapter() {
  if (!config.redis.enabled) {
    logger.info('Redis adapter disabled — single-instance mode');
    return;
  }
  
  try {
    const { createClient } = await import('redis');
    const { createAdapter } = await import('@socket.io/redis-adapter');
    
    const pubClient = createClient({ url: config.redis.url });
    const subClient = pubClient.duplicate();
    
    await Promise.all([pubClient.connect(), subClient.connect()]);
    
    io.adapter(createAdapter(pubClient, subClient));
    logger.info('Redis adapter connected', { url: config.redis.url });
  } catch (err) {
    logger.error('Redis adapter setup failed', { error: err.message });
    logger.warn('Continuing without Redis — this server will only broadcast to its own connections');
  }
}

// ============================================================================
// SOCKET.IO SETUP
// ============================================================================

// Authentication middleware
io.use(socketAuthMiddleware);

// Connection handler
io.on('connection', (socket) => {
  // Check max connections
  if (io.engine.clientsCount > config.socket.maxConnections) {
    logger.warn('Max connections exceeded, rejecting new connection');
    socket.emit('error', { message: 'Server at capacity, please retry' });
    socket.disconnect(true);
    return;
  }
  
  handleConnection(io, socket);
});

// ============================================================================
// STARTUP
// ============================================================================

async function start() {
  await setupRedisAdapter();
  
  server.listen(config.port, config.host, () => {
    logger.info('═══════════════════════════════════════════════════════');
    logger.info('  eMenu WebSocket Server');
    logger.info('═══════════════════════════════════════════════════════');
    logger.info(`  Environment:  ${config.env}`);
    logger.info(`  Listening on: http://${config.host}:${config.port}`);
    logger.info(`  CORS origins: ${config.corsOrigins.join(', ')}`);
    logger.info(`  Redis:        ${config.redis.enabled ? 'enabled' : 'disabled'}`);
    logger.info(`  Max conns:    ${config.socket.maxConnections}`);
    logger.info('═══════════════════════════════════════════════════════');
  });
}

// ============================================================================
// GRACEFUL SHUTDOWN
// ============================================================================

function shutdown(signal) {
  logger.info(`${signal} received, shutting down gracefully...`);
  
  // Stop accepting new connections
  server.close(() => {
    logger.info('HTTP server closed');
  });
  
  // Disconnect all sockets
  io.close(() => {
    logger.info('Socket.io server closed');
    process.exit(0);
  });
  
  // Force exit after 10s
  setTimeout(() => {
    logger.warn('Forced shutdown after timeout');
    process.exit(1);
  }, 10000);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled promise rejection', { reason, promise });
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', { error: err.message, stack: err.stack });
  shutdown('uncaughtException');
});

// ============================================================================
// GO!
// ============================================================================

start().catch(err => {
  logger.error('Startup failed', { error: err.message });
  process.exit(1);
});
