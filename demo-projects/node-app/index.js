import http from 'http';

const port = parseInt(process.env.PORT || '3000');

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    status: "success",
    message: "Greetings from your Node.js app deployed on the Vercel Clone!",
    port: port,
    timestamp: new Date().toISOString(),
    environment: {
      TEST_ENV_VAR: process.env.TEST_ENV_VAR || "Not set. Register it in Settings."
    }
  }, null, 2));
});

server.listen(port, () => {
  console.log(`🚀 Demo Node.js application running on port ${port}`);
});
