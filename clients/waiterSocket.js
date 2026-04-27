/**
 * Waiter App (React Native) - Socket Service
 * 
 * Connects authenticated waiter to the WebSocket server.
 * Uses JWT token from authStore.
 * 
 * Handles:
 *  - Connection with JWT auth
 *  - Auto-reconnection with exponential backoff
 *  - App state awareness (foreground/background)
 *  - Network state awareness (online/offline)
 *  - Event subscription management
 * 
 * Usage:
 *   import { socket } from './services/socket';
 *   socket.connect(authToken);
 *   socket.on('cart:submitted', handler);
 */

import { io } from 'socket.io-client';
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import Constants from 'expo-constants';

const SOCKET_URL = 
  Constants.expoConfig?.extra?.socketUrl || 
  process.env.EXPO_PUBLIC_SOCKET_URL ||
  'http://localhost:3001';

class WaiterSocketService {
  constructor() {
    this.socket = null;
    this.token = null;
    this.listeners = new Map();
    this.appStateSubscription = null;
    this.netInfoSubscription = null;
    this.isAppActive = true;
    this.isOnline = true;
  }

  /**
   * Connect as authenticated waiter
   */
  connect(token) {
    if (!token) {
      console.warn('[Socket] Cannot connect without token');
      return null;
    }

    if (this.socket?.connected && this.token === token) {
      return this.socket;
    }

    if (this.socket) {
      this.disconnect();
    }

    this.token = token;

    this.socket = io(SOCKET_URL, {
      transports: ['websocket'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
      reconnectionAttempts: Infinity,
      timeout: 20000,
      auth: {
        connectionType: 'staff',
        token,
      },
    });

    this.setupCoreListeners();
    this.setupAppStateListener();
    this.setupNetworkListener();

    // Re-attach user listeners
    this.listeners.forEach((handlers, event) => {
      handlers.forEach(h => this.socket.on(event, h));
    });

    return this.socket;
  }

  setupCoreListeners() {
    this.socket.on('connect', () => {
      console.log('[Socket] Waiter connected', this.socket.id);
    });

    this.socket.on('connect_error', (err) => {
      console.warn('[Socket] Connection error:', err.message);
      
      // If auth failed, don't keep retrying — probably token expired
      if (err.message.includes('Auth failed') || err.message.includes('jwt')) {
        console.error('[Socket] Authentication failed, will not retry');
        this.socket.disconnect();
      }
    });

    this.socket.on('disconnect', (reason) => {
      console.log('[Socket] Disconnected:', reason);
    });

    this.socket.on('connected', (data) => {
      console.log('[Socket] Server ack:', data);
    });

    this.socket.on('error', (err) => {
      console.error('[Socket] Error:', err);
    });
  }

  /**
   * Handle app foreground/background transitions
   * When app goes to background, socket may disconnect on some platforms.
   * When it comes back, reconnect aggressively.
   */
  setupAppStateListener() {
    if (this.appStateSubscription) return;
    
    this.appStateSubscription = AppState.addEventListener('change', (nextState) => {
      const wasActive = this.isAppActive;
      this.isAppActive = nextState === 'active';

      if (!wasActive && this.isAppActive) {
        // App came to foreground — reconnect if needed
        console.log('[Socket] App foregrounded, checking connection');
        if (this.socket && !this.socket.connected) {
          this.socket.connect();
        }
      }
    });
  }

  /**
   * Network state listener - reconnect when coming online
   */
  setupNetworkListener() {
    if (this.netInfoSubscription) return;
    
    this.netInfoSubscription = NetInfo.addEventListener((state) => {
      const wasOnline = this.isOnline;
      this.isOnline = state.isConnected && state.isInternetReachable !== false;

      if (!wasOnline && this.isOnline) {
        console.log('[Socket] Network restored, reconnecting');
        if (this.socket && !this.socket.connected) {
          this.socket.connect();
        }
      }
    });
  }

  disconnect() {
    if (this.appStateSubscription) {
      this.appStateSubscription.remove();
      this.appStateSubscription = null;
    }
    if (this.netInfoSubscription) {
      this.netInfoSubscription();
      this.netInfoSubscription = null;
    }
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    this.token = null;
  }

  /**
   * Register event handler (survives reconnections)
   */
  on(event, handler) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event).add(handler);
    
    if (this.socket) {
      this.socket.on(event, handler);
    }
  }

  off(event, handler) {
    if (this.listeners.has(event)) {
      this.listeners.get(event).delete(handler);
    }
    if (this.socket) {
      this.socket.off(event, handler);
    }
  }

  emit(event, data) {
    if (!this.socket?.connected) {
      console.warn(`[Socket] Cannot emit ${event} - not connected`);
      return false;
    }
    this.socket.emit(event, data);
    return true;
  }

  // === Convenience methods ===

  subscribeToTable(tableId) {
    return this.emit('subscribe:table', { table_id: tableId });
  }

  unsubscribeFromTable(tableId) {
    return this.emit('unsubscribe:table', { table_id: tableId });
  }

  subscribeToCart(sessionCode) {
    return this.emit('subscribe:cart', { session_code: sessionCode });
  }

  isConnected() {
    return this.socket?.connected || false;
  }

  getSocketId() {
    return this.socket?.id || null;
  }
}

export const socket = new WaiterSocketService();
export default socket;
