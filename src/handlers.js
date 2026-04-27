/**
 * Connection Handler
 * 
 * Handles the lifecycle of a single socket connection:
 *  1. On connect — auto-join rooms based on connection type
 *  2. On subscription events — validate and join additional rooms
 *  3. On disconnect — cleanup
 */

import { Rooms } from './rooms.js';
import { Events } from './events.js';
import { logger } from './logger.js';

/**
 * Initialize all event handlers for a single socket
 */
export function handleConnection(io, socket) {
  const { type, clientId, staffId, sessionCode } = socket.data;
  
  const logContext = {
    socketId: socket.id,
    type,
    clientId,
    staffId,
    sessionCode,
  };
  
  logger.info('Socket connected', logContext);
  
  // === Auto-join rooms based on connection type ===
  
  if (type === 'customer') {
    // Customer joins their cart session room
    socket.join(Rooms.cart(sessionCode));
    logger.debug('Customer joined cart room', { 
      socketId: socket.id, 
      cartRoom: Rooms.cart(sessionCode) 
    });
    
  } else if (type === 'staff') {
    // Waiter joins their restaurant's rooms
    socket.join(Rooms.client(clientId));
    socket.join(Rooms.clientWaiters(clientId));
    socket.join(Rooms.staff(staffId));
    logger.debug('Waiter joined rooms', { 
      socketId: socket.id, 
      rooms: [Rooms.client(clientId), Rooms.clientWaiters(clientId)] 
    });
    
  } else if (type === 'pos') {
    // POS desktop subscribes to receive order/KOT events to trigger printing
    socket.join(Rooms.client(clientId));
    socket.join(Rooms.clientPos(clientId));
    logger.debug('POS joined rooms', { 
      socketId: socket.id, 
      rooms: [Rooms.client(clientId), Rooms.clientPos(clientId)] 
    });
    
  } else if (type === 'kitchen') {
    // Kitchen display
    socket.join(Rooms.client(clientId));
    socket.join(Rooms.clientKitchen(clientId));
  }
  
  // Send ack with joined rooms info
  socket.emit('connected', {
    socketId: socket.id,
    type,
    rooms: Array.from(socket.rooms).filter(r => r !== socket.id),
    serverTime: new Date().toISOString(),
  });
  
  // === Subscription handlers (explicit joins) ===
  
  /**
   * Subscribe to a specific table's events
   * Only staff of the same client can do this
   */
  socket.on(Events.SUBSCRIBE_TABLE, ({ table_id }) => {
    if (!table_id) return;
    if (type === 'customer') {
      socket.emit(Events.ERROR, { message: 'Customers cannot subscribe to tables' });
      return;
    }
    
    const room = Rooms.clientTable(clientId, table_id);
    socket.join(room);
    logger.debug('Socket subscribed to table', { socketId: socket.id, room });
    socket.emit('subscribed', { type: 'table', table_id, room });
  });
  
  socket.on(Events.UNSUBSCRIBE_TABLE, ({ table_id }) => {
    if (!table_id) return;
    const room = Rooms.clientTable(clientId, table_id);
    socket.leave(room);
    socket.emit('unsubscribed', { type: 'table', table_id });
  });
  
  /**
   * Subscribe to a cart session (customer reconnecting, or waiter viewing cart)
   */
  socket.on(Events.SUBSCRIBE_CART, ({ session_code }) => {
    if (!session_code) return;
    
    // Customer can only subscribe to their own session
    if (type === 'customer' && session_code !== sessionCode) {
      socket.emit(Events.ERROR, { message: 'Unauthorized cart access' });
      return;
    }
    
    const room = Rooms.cart(session_code);
    socket.join(room);
    logger.debug('Socket subscribed to cart', { socketId: socket.id, room });
    socket.emit('subscribed', { type: 'cart', session_code });
  });
  
  socket.on(Events.UNSUBSCRIBE_CART, ({ session_code }) => {
    if (!session_code) return;
    socket.leave(Rooms.cart(session_code));
  });
  
  /**
   * Explicit client subscription (re-join after reconnect)
   */
  socket.on(Events.SUBSCRIBE_CLIENT, ({ client_id }) => {
    if (type === 'customer') return; // customers don't join client rooms
    
    // Must match authenticated client_id
    if (parseInt(client_id, 10) !== clientId) {
      socket.emit(Events.ERROR, { message: 'Unauthorized client subscription' });
      return;
    }
    
    socket.join(Rooms.client(clientId));
    if (type === 'staff') socket.join(Rooms.clientWaiters(clientId));
    if (type === 'pos') socket.join(Rooms.clientPos(clientId));
  });
  
  // === Assistance / bill request (from customer to waiters) ===
  
  /**
   * Customer pressed "Call Waiter" / "Request Bill"
   * Broadcasts to all waiters of this restaurant
   */
  socket.on(Events.ASSISTANCE_REQUESTED, (data) => {
    if (type !== 'customer') {
      socket.emit(Events.ERROR, { message: 'Only customers can request assistance' });
      return;
    }
    
    const payload = {
      event: Events.ASSISTANCE_REQUESTED,
      session_code: sessionCode,
      client_id: clientId,
      reason: data?.reason || 'call_waiter',
      mentioned_table: data?.mentioned_table || null,
      message: data?.message || null,
      timestamp: new Date().toISOString(),
    };
    
    io.to(Rooms.clientWaiters(clientId)).emit(Events.ASSISTANCE_REQUESTED, payload);
    logger.info('Assistance requested by customer', payload);
  });
  
  socket.on(Events.BILL_REQUESTED, (data) => {
    if (type !== 'customer') return;
    
    const payload = {
      event: Events.BILL_REQUESTED,
      session_code: sessionCode,
      client_id: clientId,
      table_id: data?.table_id || null,
      timestamp: new Date().toISOString(),
    };
    
    io.to(Rooms.clientWaiters(clientId)).emit(Events.BILL_REQUESTED, payload);
    io.to(Rooms.clientPos(clientId)).emit(Events.BILL_REQUESTED, payload);
    logger.info('Bill requested', payload);
  });
  
  // === Heartbeat ===
  
  socket.on(Events.PING, () => {
    socket.emit(Events.PONG, { serverTime: new Date().toISOString() });
  });
  
  // === Error / Disconnect ===
  
  socket.on(Events.ERROR, (err) => {
    logger.error('Socket error', { ...logContext, error: err.message });
  });
  
  socket.on(Events.DISCONNECT, (reason) => {
    logger.info('Socket disconnected', { ...logContext, reason });
  });
}

export default handleConnection;
