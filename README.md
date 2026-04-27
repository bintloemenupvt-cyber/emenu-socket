# eMenu WebSocket Server

Real-time event broker for the eMenu ecosystem. Connects:
- **Customer QR app** (`testvenue.bintlo.com`) — anonymous connections
- **Waiter React Native app** — authenticated via JWT
- **POS Desktop** — authenticated via JWT, subscribes for auto-print
- **CodeIgniter API (`PosApi.php`)** — server-to-server via `/emit` endpoint

---

## Quick Start

### 1. Install Node.js 18+ on your server

```bash
# Ubuntu
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

# Verify
node --version   # v20.x
npm --version
```

### 2. Clone and install

```bash
cd /opt
git clone <your-repo> emenu-socket
cd emenu-socket
npm install
```

### 3. Configure environment

```bash
cp .env.example .env
nano .env
```

**Critical settings:**

| Variable | What to set |
|----------|-------------|
| `JWT_SECRET` | **MUST match** your CodeIgniter `Authtoken` library's secret |
| `INTERNAL_API_SECRET` | Random 32+ char string. Also set in CodeIgniter `.env` as `SOCKET_SERVER_SECRET` |
| `CORS_ORIGINS` | Add your customer domain (`testvenue.bintlo.com`), waiter app, POS |
| `PORT` | Default 3001 |

Generate a good internal secret:
```bash
openssl rand -hex 32
```

### 4. Update your CodeIgniter `.env`

```env
SOCKET_SERVER_URL=http://localhost:3001/emit
SOCKET_SERVER_SECRET=<same value as INTERNAL_API_SECRET above>
```

This is what `PosApi.php::sendWebSocketEvent()` uses.

### 5. Test run

```bash
npm start
```

You should see:
```
═══════════════════════════════════════════════════════
  eMenu WebSocket Server
═══════════════════════════════════════════════════════
  Environment:  development
  Listening on: http://0.0.0.0:3001
  ...
═══════════════════════════════════════════════════════
```

### 6. Verify it's working

```bash
# Health check
curl http://localhost:3001/health

# Test broadcast (uses your internal secret)
curl -X POST http://localhost:3001/emit \
  -H "Content-Type: application/json" \
  -H "X-Internal-Secret: <your-secret>" \
  -d '{"event":"test","client_id":27,"data":"hello"}'
```

---

## Production Deployment

### Option A: PM2 (recommended for single server)

```bash
# Install PM2 globally
npm install -g pm2

# Start
npm run pm2:start

# Save process list for auto-start on reboot
pm2 save
pm2 startup    # run the command it prints

# Useful commands
pm2 logs emenu-socket      # Tail logs
pm2 monit                  # Real-time dashboard
pm2 restart emenu-socket   # Restart after code changes
```

### Option B: systemd service

Create `/etc/systemd/system/emenu-socket.service`:

```ini
[Unit]
Description=eMenu WebSocket Server
After=network.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/emenu-socket
ExecStart=/usr/bin/node /opt/emenu-socket/src/server.js
Restart=always
RestartSec=5
StandardOutput=append:/var/log/emenu-socket.log
StandardError=append:/var/log/emenu-socket-error.log
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

Then:
```bash
sudo systemctl daemon-reload
sudo systemctl enable emenu-socket
sudo systemctl start emenu-socket
sudo systemctl status emenu-socket
```

---

## Nginx Reverse Proxy (HTTPS)

For customer browsers to connect over HTTPS, proxy through nginx.
WebSockets need special `Upgrade` headers.

`/etc/nginx/sites-available/socket.bintlo.com`:

```nginx
server {
    listen 443 ssl http2;
    server_name socket.bintlo.com;

    ssl_certificate /etc/letsencrypt/live/socket.bintlo.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/socket.bintlo.com/privkey.pem;

    # WebSocket upgrade support
    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        
        # WebSocket timeouts
        proxy_read_timeout 86400;
        proxy_send_timeout 86400;
        
        # Disable buffering for real-time
        proxy_buffering off;
    }
}

server {
    listen 80;
    server_name socket.bintlo.com;
    return 301 https://$server_name$request_uri;
}
```

Then:
```bash
sudo ln -s /etc/nginx/sites-available/socket.bintlo.com /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx

# Get SSL cert
sudo certbot --nginx -d socket.bintlo.com
```

Update your app configs:
- Customer web: `VITE_SOCKET_URL=https://socket.bintlo.com`
- Waiter app: `EXPO_PUBLIC_SOCKET_URL=https://socket.bintlo.com`

---

## Architecture Overview

```
┌──────────────────────────────────────────────────────────────┐
│                   CodeIgniter API (PosApi.php)               │
│                                                              │
│   On cart/order changes → POST /emit → broadcaster.js        │
└─────────────────────┬────────────────────────────────────────┘
                      │ HTTP (X-Internal-Secret)
                      ▼
┌──────────────────────────────────────────────────────────────┐
│                Socket.io Server (this)                       │
│                                                              │
│   /emit → broadcaster.js → routes event to appropriate rooms │
└───────┬────────────────┬─────────────────┬───────────────────┘
        │                │                 │
  ┌─────▼──────┐  ┌──────▼──────┐  ┌──────▼──────┐
  │ Customer   │  │  Waiter RN  │  │ POS Desktop │
  │ (anon)     │  │  (JWT)      │  │ (JWT)       │
  │            │  │             │  │             │
  │ Room:      │  │ Room:       │  │ Room:       │
  │ cart_XYZ   │  │ client_27_  │  │ client_27_  │
  │            │  │ waiters     │  │ pos         │
  └────────────┘  └─────────────┘  └─────────────┘
```

---

## Room Hierarchy

| Room | Members | Purpose |
|------|---------|---------|
| `client_{id}` | All staff + POS | Restaurant-wide |
| `client_{id}_waiters` | Waiters only | Cart notifications, new orders |
| `client_{id}_pos` | POS desktop | Order events → trigger KOT print |
| `client_{id}_kitchen` | Kitchen display | KOT events |
| `client_{id}_table_{tid}` | Subscribed staff | Per-table updates |
| `cart_{sessionCode}` | Customer + waiter viewing | Customer cart sync |
| `staff_{id}` | One waiter | Personal notifications |

---

## Event Flow Examples

### Customer submits cart (the key flow)

```
1. Customer taps "Call Waiter" on web
2. Web app: POST /api/cart_submit
3. PosApi.php updates cart_sessions.status='submitted'
4. PosApi.php: POST /emit with {event: 'cart:submitted', client_id: 27, ...}
5. Socket server receives → broadcaster routes to client_27_waiters room
6. All waiter phones buzz with push notification
7. Waiter taps notification → opens PendingCartsScreen
```

### Waiter confirms order

```
1. Waiter taps "Confirm Order & Send to Kitchen"
2. App: POST /api/waiter_convert_cart_to_order
3. PosApi.php creates orders, order_items, kot_orders in transaction
4. PosApi.php: POST /emit with {event: 'order:created', client_id: 27, ...}
5. Socket server routes to:
   - client_27_pos → POS desktop prints KOT
   - client_27_waiters → other waiters see table status change
   - cart_XYZ → customer's phone shows "Order Confirmed!"
```

---

## Monitoring

### Built-in endpoints

```bash
# Health check
curl https://socket.bintlo.com/health

# Connection metrics (requires internal secret)
curl https://socket.bintlo.com/metrics \
  -H "X-Internal-Secret: your-secret"

# List all connections (for debugging)
curl https://socket.bintlo.com/connections?client_id=27 \
  -H "X-Internal-Secret: your-secret"
```

### Log files

- `./logs/socket.log` — all events (rotates at 10MB, keeps 5 files)
- `./logs/exceptions.log` — uncaught errors
- `./logs/pm2-*.log` — PM2 process logs

---

## Scaling (Multiple Instances)

For a busy restaurant chain, you can run multiple server instances behind a load balancer. You need Redis for pub/sub between instances:

1. Install Redis: `sudo apt install redis-server`
2. Set in `.env`:
   ```
   REDIS_ENABLED=true
   REDIS_URL=redis://localhost:6379
   ```
3. In `ecosystem.config.cjs`, change `instances: 'max'` and `exec_mode: 'cluster'`

---

## Troubleshooting

### "connect_error: Auth failed: invalid signature"
- `JWT_SECRET` in `.env` doesn't match your CodeIgniter secret. They must be identical.

### "CORS blocked origin"
- Add the requesting origin to `CORS_ORIGINS` in `.env`, restart.

### Customer events not reaching waiter
- Check: `curl /emit` with the PosApi payload — does broadcaster route it?
- Check: `curl /connections?client_id=27` — is the waiter actually connected?
- Check: `pm2 logs emenu-socket` for errors

### WebSocket disconnects every 30 seconds on mobile
- Nginx timeout too low — set `proxy_read_timeout 86400;`
- Or mobile is using polling transport — force websocket in client

### POS not receiving order:created events
- POS must connect with `connectionType: 'pos'` in auth
- Check `/connections` — is POS in `client_{id}_pos` room?

---

## Files Structure

```
emenu-socket/
├── package.json
├── .env.example
├── .env                       (your config, gitignored)
├── ecosystem.config.cjs       (PM2 config)
├── src/
│   ├── server.js              (main entry)
│   ├── config.js              (env loader)
│   ├── logger.js              (winston logger)
│   ├── auth.js                (JWT + internal secret)
│   ├── rooms.js               (room naming)
│   ├── events.js              (event name constants)
│   ├── handlers.js            (connection handler)
│   └── broadcaster.js         (event routing)
├── clients/                    (drop these in your apps)
│   ├── customerSocket.js      (for web QR)
│   ├── waiterSocket.js        (for React Native)
│   └── posSocket.js           (for POS desktop)
└── logs/
```

---

## Integration Checklist

- [ ] Copy files to server, `npm install`
- [ ] Configure `.env` with matching JWT_SECRET
- [ ] Test `/health` endpoint
- [ ] Start with PM2 or systemd
- [ ] Set up nginx + SSL for `socket.bintlo.com`
- [ ] Add `SOCKET_SERVER_URL` + `SOCKET_SERVER_SECRET` to CodeIgniter `.env`
- [ ] Drop `customerSocket.js` into customer web app services
- [ ] Drop `waiterSocket.js` into waiter RN app services
- [ ] Drop `posSocket.js` into POS desktop services
- [ ] Test end-to-end: cart submit → event appears on waiter app
