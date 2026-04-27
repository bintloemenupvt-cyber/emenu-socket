/**
 * Customer Web App - Socket Service
 * 
 * Connects anonymous customer to the WebSocket server.
 * Customer doesn't have a JWT — authenticates via session_code + client_id.
 * 
 * Usage:
 *   import { customerSocket } from './services/customerSocket';
 *   customerSocket.connect(clientId, sessionCode);
 *   customerSocket.on('cart:imported', (data) => { ... });
 */

import { io } from 'socket.io-client';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:3001';

class CustomerSocketService {
  constructor() {
    this.socket = null;
    this.clientId = null;
    this.sessionCode = null;
    this.listeners = new Map();
  }

  /**
   * Connect as anonymous customer
   */
  connect(clientId, sessionCode) {
    if (this.socket?.connected) {
      // Already connected — check if params changed
      if (this.clientId === clientId && this.sessionCode === sessionCode) {
        return this.socket;
      }
      this.disconnect();
    }

    this.clientId = clientId;
    this.sessionCode = sessionCode;

    this.socket = io(SOCKET_URL, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      reconnectionAttempts: Infinity,
      timeout: 20000,
      auth: {
        connectionType: 'customer',
        clientId: String(clientId),
        sessionCode,
      },
    });

    this.socket.on('connect', () => {
      console.log('[Socket] Customer connected', this.socket.id);
    });

    this.socket.on('connect_error', (err) => {
      console.warn('[Socket] Connection error:', err.message);
    });

    this.socket.on('disconnect', (reason) => {
      console.log('[Socket] Disconnected:', reason);
    });

    this.socket.on('connected', (data) => {
      console.log('[Socket] Server ack:', data);
    });

    // Re-attach all previously registered listeners
    this.listeners.forEach((handlers, event) => {
      handlers.forEach(h => this.socket.on(event, h));
    });

    return this.socket;
  }

  disconnect() {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }

  /**
   * Subscribe to an event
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

  /**
   * Emit event to server (e.g. bill request, call waiter)
   */
  emit(event, data) {
    if (!this.socket?.connected) {
      console.warn('[Socket] Cannot emit - not connected');
      return false;
    }
    this.socket.emit(event, data);
    return true;
  }

  /**
   * Call waiter from customer app
   */
  callWaiter(reason = 'call_waiter', message = null, mentionedTable = null) {
    return this.emit('assistance:requested', {
      reason,
      message,
      mentioned_table: mentionedTable,
    });
  }

  /**
   * Request bill from customer app
   */
  requestBill(tableId = null) {
    return this.emit('bill:requested', { table_id: tableId });
  }

  isConnected() {
    return this.socket?.connected || false;
  }
}

export const customerSocket = new CustomerSocketService();
export default customerSocket;
