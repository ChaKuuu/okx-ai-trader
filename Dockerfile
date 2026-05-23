FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY *.js ./
COPY ecosystem.config.cjs ./
RUN mkdir -p /app/logs
CMD ["npx", "pm2-runtime", "ecosystem.config.cjs"]
