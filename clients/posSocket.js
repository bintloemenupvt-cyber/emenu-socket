/**
 * POS Desktop - Socket Service
 * 
 * The POS desktop app connects as type='pos' and listens for:
 *  - order:created → fetch full order from API, trigger KOT print
 *  - kot:created → trigger printing
 *  - bill:requested → show alert to cashier
 *  - cart:imported → refresh any open order screens
 * 
 * Handles reconnection, token refresh, and print queue.
 */

import { io } from 'socket.io-client';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:3001';

class PosSocketService {
  constructor() {
    this.socket = null;
    this.token = null;
    this.listeners = new Map();
    this.printQueue = [];
    this.isPrinting = false;
  }

  connect(token) {
    if (!token) {
      console.warn('[POS Socket] No token provided');
      return null;
    }

    if (this.socket?.connected && this.token === token) {
      return this.socket;
    }

    if (this.socket) this.disconnect();
    
    this.token = token;

    this.socket = io(SOCKET_URL, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
      reconnectionAttempts: Infinity,
      timeout: 20000,
      auth: {
        connectionType: 'pos',
        token,
      },
    });

    this.setupCoreHandlers();
    this.setupPosHandlers();

    // Re-attach user listeners
    this.listeners.forEach((handlers, event) => {
      handlers.forEach(h => this.socket.on(event, h));
    });

    return this.socket;
  }

  setupCoreHandlers() {
    this.socket.on('connect', () => {
      console.log('[POS Socket] Connected', this.socket.id);
    });

    this.socket.on('connect_error', (err) => {
      console.warn('[POS Socket] Connection error:', err.message);
    });

    this.socket.on('disconnect', (reason) => {
      console.log('[POS Socket] Disconnected:', reason);
    });

    this.socket.on('connected', (data) => {
      console.log('[POS Socket] Server ack - rooms:', data.rooms);
    });
  }

  /**
   * POS-specific event handlers - the printing pipeline
   */
  setupPosHandlers() {
    // New order arrived — trigger KOT print
    this.socket.on('order:created', (payload) => {
      console.log('[POS] New order received:', payload.order_no);
      this.queuePrint({
        type: 'kot',
        orderId: payload.order_id,
        orderNo: payload.order_no,
        kotIds: payload.kot_ids || [],
        tableId: payload.table_id,
      });
    });

    // Specific KOT created (e.g., items added to existing order)
    this.socket.on('kot:created', (payload) => {
      console.log('[POS] KOT created:', payload.kot_order_id);
      this.queuePrint({
        type: 'kot',
        kotIds: [payload.kot_order_id],
        tableId: payload.table_id,
      });
    });

    // Bill request from customer
    this.socket.on('bill:requested', (payload) => {
      console.log('[POS] Bill requested for table', payload.table_id);
      // Trigger UI alert in POS (handled by component)
    });

    // Order modifications
    this.socket.on('order:item_added', (payload) => {
      console.log('[POS] Items added to order', payload.order_id);
    });

    this.socket.on('order:item_voided', (payload) => {
      console.log('[POS] Item voided in order', payload.order_id);
      // Maybe reprint a "void" slip
    });
  }

  /**
   * Print queue - ensures sequential printing (avoid concurrent jobs)
   */
  async queuePrint(job) {
    this.printQueue.push(job);
    if (!this.isPrinting) {
      await this.processPrintQueue();
    }
  }

  async processPrintQueue() {
    this.isPrinting = true;
    while (this.printQueue.length > 0) {
      const job = this.printQueue.shift();
      try {
        await this.executePrintJob(job);
      } catch (err) {
        console.error('[POS Socket] Print job failed:', err.message);
        // Emit failure back so it can be logged / retried
        this.emit('kot:print_failed', {
          kot_ids: job.kotIds,
          error: err.message,
        });
      }
    }
    this.isPrinting = false;
  }

  /**
   * Execute a print job
   * This is where you integrate with your POS's existing print logic.
   * 
   * Replace this stub with your actual printer driver calls.
   */
  async executePrintJob(job) {
    console.log('[POS] Executing print job:', job);
    
    // === INTEGRATION POINT ===
    // Call your existing POS print function here, e.g.:
    //
    //   if (job.type === 'kot') {
    //     for (const kotId of job.kotIds) {
    //       const kotData = await fetchKotFromAPI(kotId);
    //       await printKot(kotData);   // Your existing printer function
    //     }
    //   }
    // =========================
    
    // Emit confirmation
    this.emit('kot:printed', {
      kot_ids: job.kotIds,
      printed_at: new Date().toISOString(),
    });
  }

  // === Generic API ===

  on(event, handler) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event).add(handler);
    if (this.socket) this.socket.on(event, handler);
  }

  off(event, handler) {
    if (this.listeners.has(event)) {
      this.listeners.get(event).delete(handler);
    }
    if (this.socket) this.socket.off(event, handler);
  }

  emit(event, data) {
    if (!this.socket?.connected) {
      console.warn(`[POS Socket] Cannot emit ${event} - not connected`);
      return false;
    }
    this.socket.emit(event, data);
    return true;
  }

  disconnect() {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    this.token = null;
    this.printQueue = [];
  }

  isConnected() {
    return this.socket?.connected || false;
  }
}

export const posSocket = new PosSocketService();
export default posSocket;
