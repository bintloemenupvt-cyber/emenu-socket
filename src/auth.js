/**
 * Authentication Helpers
 * 
 * Uses RS256 asymmetric JWT (matches PosApi.php Authtoken library).
 * Public key loaded from ./keys/public.pem
 * 
 * UPDATED: Added internal secret bypass for staff connections
 * (temporary while Authtoken.php is being fixed - see TODO in app)
 */

import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from './config.js';
import { logger } from './logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ============================================================================
// Load Public Key for RS256 Verification
// ============================================================================

let publicKey = null;

function loadPublicKey() {
  try {
    // Priority 1: Direct key content from env variable
    if (process.env.JWT_PUBLIC_KEY) {
      publicKey = process.env.JWT_PUBLIC_KEY.replace(/\\n/g, '\n');
      logger.info('Loaded JWT public key from JWT_PUBLIC_KEY env variable');
      return;
    }
    
    // Priority 2: Custom path from env
    // Priority 3: Default location ./keys/public.pem
    const keyPath = process.env.JWT_PUBLIC_KEY_PATH || 
                    path.join(__dirname, '..', 'keys', 'public.pem');
    
    if (fs.existsSync(keyPath)) {
      publicKey = fs.readFileSync(keyPath, 'utf8');
      logger.info(`Loaded JWT public key from file: ${keyPath}`);
      return;
    }
    
    logger.warn('⚠️  No JWT public key configured. JWT verification will fail.');
    logger.warn('   Place your public.pem file at: ./keys/public.pem');
    
  } catch (err) {
    logger.error('Failed to load JWT public key', { error: err.message });
  }
}

loadPublicKey();

// ============================================================================
// JWT Verification (RS256)
// ============================================================================

export function verifyJwt(token) {
  if (!token) return { valid: false, error: 'No token provided' };
  
  if (!publicKey) {
    return { valid: false, error: 'Server not configured: missing public key' };
  }
  
  const cleanToken = token.startsWith('Bearer ') ? token.slice(7) : token;
  
  try {
    const payload = jwt.verify(cleanToken, publicKey, {
      algorithms: ['RS256'],
      issuer: process.env.JWT_ISSUER || undefined,
      audience: process.env.JWT_AUDIENCE || undefined,
    });
    return { valid: true, payload };
  } catch (err) {
    logger.debug('JWT verification failed', { error: err.message });
    return { valid: false, error: err.message };
  }
}

// ============================================================================
// Internal Secret Check (for PosApi → Socket.io /emit calls)
// ============================================================================

export function requireInternalSecret(req, res, next) {
  const secret = req.headers['x-internal-secret'];
  
  if (!secret || secret !== config.internalSecret) {
    logger.warn('Unauthorized internal API call', {
      ip: req.ip,
      path: req.path,
    });
    return res.status(401).json({ error: 'Unauthorized' });
  }
  
  next();
}

// ============================================================================
// Socket.io Authentication Middleware
// ============================================================================

export function socketAuthMiddleware(socket, next) {
  const { 
    token, 
    connectionType, 
    sessionCode, 
    clientId, 
    staffId,        // NEW: for internal-secret bypass
    sharedSecret,   // NEW: for internal-secret bypass
  } = socket.handshake.auth || {};
  
  // -------- Anonymous customer (no JWT) --------
  if (connectionType === 'customer') {
    if (!sessionCode || !clientId) {
      return next(new Error('Customer connections require sessionCode and clientId'));
    }
    socket.data = {
      type: 'customer',
      sessionCode,
      clientId: parseInt(clientId, 10),
      authenticated: false,
    };
    return next();
  }
  
  // -------- NEW: Internal Secret Bypass --------
  // Allows staff/pos/kitchen connections without JWT, using shared secret + identity claims.
  // 
  // ⚠️ TEMPORARY: This is a workaround while Authtoken.php is being fixed (TODO #4).
  // Once JWT properly includes client_id, remove this block to enforce JWT-only auth.
  // 
  // Security trade-off: sharedSecret will be in mobile app code. APK extraction can expose it.
  // Acceptable for test environment with private repo. NOT acceptable for production with public APK.
  // 
  // Required fields: connectionType, sharedSecret, clientId, staffId
  if (sharedSecret && sharedSecret === config.internalSecret && clientId && staffId) {
    socket.data = {
      type: connectionType || 'staff',
      staffId: parseInt(staffId, 10),
      clientId: parseInt(clientId, 10),
      authenticated: true,
      authMethod: 'internal_secret',
    };
    logger.info('Socket authenticated via internal secret bypass', {
      type: socket.data.type,
      staffId: socket.data.staffId,
      clientId: socket.data.clientId,
    });
    return next();
  }
  
  // -------- Staff / POS — requires JWT --------
  if (!token) {
    return next(new Error('Authentication token required'));
  }
  
  const result = verifyJwt(token);
  if (!result.valid) {
    return next(new Error(`Auth failed: ${result.error}`));
  }
  
  const payload = result.payload;
  
  socket.data = {
    type: connectionType || 'staff',
    staffId: payload.user_id || payload.staff_id || payload.id,
    clientId: payload.client_id,
    username: payload.username || payload.email,
    roleId: payload.role_id,
    authenticated: true,
    authMethod: 'jwt',
  };
  
  if (!socket.data.clientId) {
    logger.warn('JWT missing client_id', { 
      username: socket.data.username,
      staffId: socket.data.staffId,
    });
    return next(new Error('Token payload missing client_id. Update Authtoken.php to include it.'));
  }
  
  next();
}

export default { verifyJwt, requireInternalSecret, socketAuthMiddleware };