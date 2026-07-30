module.exports = {
  apps: [
    {
      name: "id-card-smart-crop",
      script: "dist/server.cjs",
      env: {
        NODE_ENV: "production",
        PORT: 3000
      },
      // Auto-restart on crash
      autorestart: true,
      max_restarts: 10,
      restart_delay: 5000,
      // Logging
      error_file: "./logs/pm2-error.log",
      out_file: "./logs/pm2-out.log",
      log_date_format: "YYYY-MM-DD HH:mm:ss",
      // Graceful shutdown — give FastAPI subprocess time to stop
      kill_timeout: 10000
    }
  ]
};
