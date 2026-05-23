module.exports = {
  apps: [{
    name: "ai-trader",
    script: "ai-runner.js",
    cwd: "C:/Users/WUccc/okx-grid-bot",
    log_file: "C:/Users/WUccc/okx-grid-bot/logs/bot.log",
    error_file: "C:/Users/WUccc/okx-grid-bot/logs/error.log",
    out_file: "C:/Users/WUccc/okx-grid-bot/logs/out.log",
    merge_logs: true,
    max_restarts: 20,
    restart_delay: 10000,
    max_memory_restart: "300M",
    watch: false,
    env: {
      NODE_ENV: "production",
    },
  }]
}
