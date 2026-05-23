#!/bin/bash
export DEEPSEEK_API_KEY="sk-22e80b3558934b389e774487161a875d"
cd /c/Users/WUccc/okx-grid-bot
echo "time,side,price,quantity,profit,fee" > trades.csv
rm -f state.json
timeout 7200 node ai-runner.js 2>&1
