/**
 * Room Naming Conventions
 * 
 * Centralized room names — prevents typos across handlers.
 * 
 * Room hierarchy:
 *   - client_{clientId}              → All staff of a restaurant (waiters, POS, managers)
 *   - client_{clientId}_waiters      → Only waiters (for cart notifications)
 *   - client_{clientId}_pos          → POS desktop (for KOT/print events)
 *   - client_{clientId}_table_{id}   → Per-table updates (optional, granular)
 *   - cart_{sessionCode}             → Individual customer cart (customer + assigned waiter)
 *   - staff_{staffId}                → Personal notifications to one staff member
 */

export const Rooms = {
  /** All members of a restaurant's ecosystem */
  client: (clientId) => `client_${clientId}`,
  
  /** Only waiter staff of a restaurant */
  clientWaiters: (clientId) => `client_${clientId}_waiters`,
  
  /** POS desktop devices of a restaurant */
  clientPos: (clientId) => `client_${clientId}_pos`,
  
  /** Kitchen displays/screens of a restaurant */
  clientKitchen: (clientId) => `client_${clientId}_kitchen`,
  
  /** Specific table's room (for granular updates) */
  clientTable: (clientId, tableId) => `client_${clientId}_table_${tableId}`,
  
  /** Specific customer cart session */
  cart: (sessionCode) => `cart_${sessionCode}`,
  
  /** Personal notifications to one staff member */
  staff: (staffId) => `staff_${staffId}`,
};

export default Rooms;
