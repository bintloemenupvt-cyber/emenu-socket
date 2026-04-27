/**
 * Broadcast Router
 * 
 * Single responsibility: take an event name + payload from PosApi.php,
 * figure out which rooms should receive it, and emit accordingly.
 * 
 * This is the authoritative source for "who hears what".
 * When adding a new event in events.js, also add a routing rule here.
 */

import { Rooms } from './rooms.js';
import { Events, HIGH_PRIORITY_EVENTS } from './events.js';
import { logger } from './logger.js';

/**
 * Route an event to appropriate rooms
 * 
 * @param {SocketIO.Server} io - Socket.io server instance
 * @param {object} payload - Must contain: { event, client_id, ...eventData }
 */
export function routeEvent(io, payload) {
  const { event, client_id } = payload;
  
  if (!event) {
    logger.warn('Broadcast attempt without event name', payload);
    return { sent: false, reason: 'missing_event' };
  }
  
  if (!client_id) {
    logger.warn('Broadcast attempt without client_id', payload);
    return { sent: false, reason: 'missing_client_id' };
  }
  
  // Add priority flag for clients that want to sound/vibrate
  const enrichedPayload = {
    ...payload,
    priority: HIGH_PRIORITY_EVENTS.has(event) ? 'high' : 'normal',
    server_timestamp: new Date().toISOString(),
  };
  
  const targetRooms = resolveTargetRooms(event, payload);
  
  if (targetRooms.length === 0) {
    logger.warn('No target rooms resolved for event', { event, client_id });
    return { sent: false, reason: 'no_target_rooms' };
  }
  
  // Emit to each target room
  targetRooms.forEach(room => {
    io.to(room).emit(event, enrichedPayload);
  });
  
  logger.info('Event broadcasted', { 
    event, 
    client_id, 
    rooms: targetRooms,
    priority: enrichedPayload.priority,
  });
  
  return { sent: true, rooms: targetRooms };
}

/**
 * Resolve which rooms should receive each event type
 * Returns array of room names
 */
function resolveTargetRooms(event, payload) {
  const { client_id, table_id, session_code, staff_id, cart_session_id } = payload;
  const rooms = [];
  
  switch (event) {
    // ===== CART EVENTS =====
    
    case Events.CART_CREATED:
    case Events.CART_UPDATED:
      // Cart updates go to: the customer's cart room + any waiter viewing it
      if (session_code) rooms.push(Rooms.cart(session_code));
      // Also notify waiters room (so badge updates in real-time)
      rooms.push(Rooms.clientWaiters(client_id));
      break;
    
    case Events.CART_SUBMITTED:
      // High priority — broadcast to ALL waiters
      rooms.push(Rooms.clientWaiters(client_id));
      if (session_code) rooms.push(Rooms.cart(session_code));
      break;
    
    case Events.CART_CLAIMED:
      // Notify all waiters (so others know cart is taken) + customer
      rooms.push(Rooms.clientWaiters(client_id));
      if (session_code) rooms.push(Rooms.cart(session_code));
      break;
    
    case Events.CART_IMPORTED:
      // Cart converted to order — notify customer (show confirmation) + waiters
      if (session_code) rooms.push(Rooms.cart(session_code));
      rooms.push(Rooms.clientWaiters(client_id));
      break;
    
    case Events.CART_CANCELLED:
    case Events.CART_EXPIRED:
      rooms.push(Rooms.clientWaiters(client_id));
      if (session_code) rooms.push(Rooms.cart(session_code));
      break;
    
    // ===== ORDER EVENTS =====
    
    case Events.ORDER_CREATED:
      // CRITICAL: POS must receive this to print KOT
      rooms.push(Rooms.clientPos(client_id));
      rooms.push(Rooms.clientWaiters(client_id));
      rooms.push(Rooms.clientKitchen(client_id));
      if (table_id) rooms.push(Rooms.clientTable(client_id, table_id));
      break;
    
    case Events.ORDER_ITEM_ADDED:
    case Events.ORDER_UPDATED:
      rooms.push(Rooms.clientPos(client_id));
      rooms.push(Rooms.clientWaiters(client_id));
      if (table_id) rooms.push(Rooms.clientTable(client_id, table_id));
      break;
    
    case Events.ORDER_ITEM_VOIDED:
      rooms.push(Rooms.clientPos(client_id));
      rooms.push(Rooms.clientKitchen(client_id));
      rooms.push(Rooms.clientWaiters(client_id));
      break;
    
    case Events.ORDER_BILLED:
    case Events.ORDER_PAID:
      rooms.push(Rooms.client(client_id)); // everyone
      break;
    
    // ===== KOT EVENTS =====
    
    case Events.KOT_CREATED:
      // POS needs this to trigger printing
      rooms.push(Rooms.clientPos(client_id));
      rooms.push(Rooms.clientKitchen(client_id));
      break;
    
    case Events.KOT_READY:
      // HIGH PRIORITY — food ready for pickup
      rooms.push(Rooms.clientWaiters(client_id));
      if (table_id) rooms.push(Rooms.clientTable(client_id, table_id));
      // Specific waiter if assigned
      if (staff_id) rooms.push(Rooms.staff(staff_id));
      break;
    
    case Events.KOT_PRINTING:
    case Events.KOT_PRINTED:
    case Events.KOT_PREPARING:
      rooms.push(Rooms.clientWaiters(client_id));
      rooms.push(Rooms.clientKitchen(client_id));
      break;
    
    case Events.KOT_SERVED:
    case Events.KOT_VOIDED:
      rooms.push(Rooms.client(client_id));
      break;
    
    // ===== TABLE EVENTS =====
    
    case Events.TABLE_STATUS_CHANGED:
    case Events.TABLE_SESSION_STARTED:
    case Events.TABLE_SESSION_CLOSED:
      rooms.push(Rooms.client(client_id));
      if (table_id) rooms.push(Rooms.clientTable(client_id, table_id));
      break;
    
    case Events.TABLE_ASSIGNED:
      rooms.push(Rooms.clientWaiters(client_id));
      if (staff_id) rooms.push(Rooms.staff(staff_id));
      break;
    
    // ===== BILL EVENTS =====
    
    case Events.BILL_REQUESTED:
      // High priority — all waiters + POS
      rooms.push(Rooms.clientWaiters(client_id));
      rooms.push(Rooms.clientPos(client_id));
      if (table_id) rooms.push(Rooms.clientTable(client_id, table_id));
      break;
    
    case Events.BILL_GENERATED:
      rooms.push(Rooms.client(client_id));
      if (session_code) rooms.push(Rooms.cart(session_code));
      break;
    
    // ===== NOTIFICATIONS =====
    
    case Events.NOTIFICATION:
      if (staff_id) {
        rooms.push(Rooms.staff(staff_id));
      } else {
        rooms.push(Rooms.clientWaiters(client_id));
      }
      break;
    
    case Events.ASSISTANCE_REQUESTED:
      rooms.push(Rooms.clientWaiters(client_id));
      break;
    
    // ===== DEFAULT =====
    
    default:
      logger.warn('Unknown event type, broadcasting to client room', { event });
      rooms.push(Rooms.client(client_id));
  }
  
  return rooms;
}

export default routeEvent;
