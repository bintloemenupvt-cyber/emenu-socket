/**
 * PM2 Ecosystem Config
 * 
 * Usage:
 *   npm install -g pm2
 *   pm2 start ecosystem.config.cjs
 *   pm2 save
 *   pm2 startup   (run the command it prints to auto-start on boot)
 * 
 * Other commands:
 *   pm2 list               # See running processes
 *   pm2 logs emenu-socket  # Tail logs
 *   pm2 restart emenu-socket
 *   pm2 stop emenu-socket
 *   pm2 delete emenu-socket
 *   pm2 monit              # Real-time monitoring UI
 */

module.exports = {
  apps: [
    {
      name: 'emenu-socket',
      script: './src/server.js',
      
      // Single instance by default
      // For multi-instance with Redis, change to 'max' and set REDIS_ENABLED=true
      instances: 1,
      exec_mode: 'fork',
      
      // Restart policy
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',
      
      // Environment
      env: {
        NODE_ENV: 'production',
      },
      env_development: {
        NODE_ENV: 'development',
      },
      
      // Logs
      error_file: './logs/pm2-error.log',
      out_file: './logs/pm2-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
      
      // Restart throttling
      min_uptime: '10s',
      max_restarts: 10,
      restart_delay: 4000,
      
      // Graceful shutdown
      kill_timeout: 10000,
      listen_timeout: 5000,
      wait_ready: false,
    },
  ],
};
