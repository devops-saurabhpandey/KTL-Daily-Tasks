FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev && npm cache clean --force
COPY server.js ./
COPY auth.js ./
COPY access-control.js ./
COPY customer-api.js ./
COPY outlets-api.js ./
COPY outlet-compatibility.js ./
COPY departments-api.js ./
COPY public ./public
EXPOSE 3000
CMD ["npm", "start"]
