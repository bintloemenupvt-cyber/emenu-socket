/**
 * Event Name Constants
 * 
 * Single source of truth for all WebSocket event names.
 * Convention: `entity:action` (e.g., 'cart:updated', 'order:created')
 * 
 * When adding new events, update:
 *  1. This file
 *  2. The PosApi.php broadcastXxx() methods
 *  3. Client handlers (waiter app, customer app, POS)
 */

export const Events = {
  // ===== CART EVENTS (customer QR + waiter) =====
  CART_CREATED: 'cart:created',
  CART_UPDATED: 'cart:updated',
  CART_SUBMITTED: 'cart:submitted',       // HIGH PRIORITY — customer called waiter
  CART_CLAIMED: 'cart:claimed',           // waiter took ownership
  CART_IMPORTED: 'cart:imported',         // converted to order
  CART_CANCELLED: 'cart:cancelled',
  CART_EXPIRED: 'cart:expired',

  // ===== ORDER EVENTS =====
  ORDER_CREATED: 'order:created',
  ORDER_UPDATED: 'order:updated',
  ORDER_ITEM_ADDED: 'order:item_added',
  ORDER_ITEM_VOIDED: 'order:item_voided',
  ORDER_CANCELLED: 'order:cancelled',
  ORDER_BILLED: 'order:billed',
  ORDER_PAID: 'order:paid',

  // ===== KOT EVENTS (kitchen workflow) =====
  KOT_CREATED: 'kot:created',             // New KOT sent to kitchen - POS prints this
  KOT_PRINTING: 'kot:printing',           // POS started print
  KOT_PRINTED: 'kot:printed',             // POS confirms print success
  KOT_PREPARING: 'kot:preparing',         // Kitchen acknowledged
  KOT_READY: 'kot:ready',                 // HIGH PRIORITY — food is ready for pickup
  KOT_SERVED: 'kot:served',
  KOT_VOIDED: 'kot:voided',

  // ===== TABLE EVENTS =====
  TABLE_STATUS_CHANGED: 'table:status_changed',
  TABLE_SESSION_STARTED: 'table:session_started',
  TABLE_SESSION_CLOSED: 'table:session_closed',
  TABLE_ASSIGNED: 'table:assigned',        // waiter assignment

  // ===== BILL EVENTS =====
  BILL_REQUESTED: 'bill:requested',        // HIGH PRIORITY — customer asks for bill
  BILL_GENERATED: 'bill:generated',
  
  // ===== NOTIFICATION EVENTS =====
  NOTIFICATION: 'notification',            // Generic notification push
  ASSISTANCE_REQUESTED: 'assistance:requested',  // "Call waiter" button

  // ===== SYSTEM EVENTS (client → server subscriptions) =====
  SUBSCRIBE_CLIENT: 'subscribe:client',
  SUBSCRIBE_TABLE: 'subscribe:table',
  SUBSCRIBE_CART: 'subscribe:cart',
  UNSUBSCRIBE_TABLE: 'unsubscribe:table',
  UNSUBSCRIBE_CART: 'unsubscribe:cart',

  // ===== CONNECTION EVENTS (built-in Socket.io) =====
  CONNECT: 'connect',
  DISCONNECT: 'disconnect',
  ERROR: 'error',
  
  // ===== HEARTBEAT =====
  PING: 'ping',
  PONG: 'pong',
};

/**
 * High-priority events — trigger sound/vibration on receiver side
 */
export const HIGH_PRIORITY_EVENTS = new Set([
  Events.CART_SUBMITTED,
  Events.KOT_READY,
  Events.BILL_REQUESTED,
  Events.ASSISTANCE_REQUESTED,
]);

export default Events;
