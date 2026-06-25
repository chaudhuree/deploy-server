import express from 'express';
import httpProxy from 'http-proxy';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { getProjects, logRequest } from './db.js';
import { getRunningPort } from './runner.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEPLOYMENTS_DIR = path.join(__dirname, 'data', 'deployments');

export let GATEWAY_PORT = 80;

const proxy = httpProxy.createProxyServer({
  ws: true // Support WebSockets
});

// Proxy error handling
proxy.on('error', (err, req, res) => {
  console.error('Proxy error:', err);
  if (res.headersSent) return;
  
  res.writeHead(502, { 'Content-Type': 'text/html' });
  res.end(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>502 Bad Gateway - Vercel Local Clone</title>
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #000; color: #fff; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
        .card { background: #111; border: 1px solid #333; padding: 2.5rem; border-radius: 12px; max-width: 500px; width: 90%; box-shadow: 0 8px 30px rgba(0,0,0,0.5); text-align: center; }
        h1 { font-size: 1.8rem; margin-top: 0; color: #ff3366; font-weight: 600; }
        p { color: #888; font-size: 0.95rem; line-height: 1.5; margin-bottom: 2rem; }
        .details { background: #222; padding: 0.75rem; border-radius: 6px; font-family: monospace; font-size: 0.85rem; color: #aaa; word-break: break-all; margin-bottom: 2rem; text-align: left; border-left: 3px solid #ff3366; }
        .btn { display: inline-block; background: #fff; color: #000; text-decoration: none; padding: 0.75rem 1.5rem; border-radius: 6px; font-weight: 500; font-size: 0.9rem; transition: background 0.2s; }
        .btn:hover { background: #ccc; }
      </style>
    </head>
    <body>
      <div class="card">
        <h1>502 Bad Gateway</h1>
        <p>The application server is running, but the gateway proxy failed to connect. Ensure your server started correctly and is listening on port $PORT.</p>
        <div class="details">Error: ${err.message}</div>
        <a href="/" class="btn">Go to Dashboard</a>
      </div>
    </body>
    </html>
  `);
});

const app = express();

// Middleware to capture analytics data
app.use((req, res, next) => {
  const hostHeader = req.headers.host || '';
  const cleanHost = hostHeader.split(':')[0].toLowerCase();
  
  // 1. Identify destination project
  let project = null;
  const projects = getProjects();

  // Root Host: localhost or 127.0.0.1
  const isRootHost = cleanHost === 'localhost' || cleanHost === '127.0.0.1';
  
  if (isRootHost) {
    const pathname = req.path;
    if (pathname.startsWith('/api') || pathname.startsWith('/dashboard') || pathname.startsWith('/@vite') || pathname.startsWith('/src') || pathname.startsWith('/node_modules') || pathname.startsWith('/favicon.ico')) {
      return next();
    }
  }

  // Check subdomains (e.g. project-id.localhost)
  if (cleanHost.endsWith('.localhost')) {
    const subdomain = cleanHost.substring(0, cleanHost.length - '.localhost'.length);
    project = projects.find(p => p.id === subdomain);
  }

  // Check custom domains if no subdomain matched
  if (!project) {
    project = projects.find(p => p.customDomains && p.customDomains.some(d => d.toLowerCase() === cleanHost));
  }

  // 2. Route request based on target
  if (project) {
    const startTime = Date.now();
    let responseBytes = 0;
    
    // Override write/end to compute bandwidth metrics
    const originalWrite = res.write;
    const originalEnd = res.end;
    res.write = function (chunk, ...args) {
      if (chunk) responseBytes += chunk.length;
      return originalWrite.apply(res, [chunk, ...args]);
    };
    res.end = function (chunk, ...args) {
      if (chunk) responseBytes += chunk.length;
      
      res.on('finish', () => {
        const duration = Date.now() - startTime;
        logRequest(project.id, {
          path: req.url,
          method: req.method,
          status: res.statusCode,
          responseTime: duration,
          bytesSent: responseBytes,
          userAgent: req.headers['user-agent'] || '',
          referrer: req.headers['referer'] || ''
        });
      });
      
      return originalEnd.apply(res, [chunk, ...args]);
    };

    if (project.status !== 'running' && project.type !== 'static') {
      res.status(503).send(`
        <!DOCTYPE html>
        <html>
        <head>
          <title>Application Offline - Vercel Local Clone</title>
          <style>
            body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #000; color: #fff; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
            .card { background: #111; border: 1px solid #333; padding: 2.5rem; border-radius: 12px; max-width: 500px; width: 90%; box-shadow: 0 8px 30px rgba(0,0,0,0.5); text-align: center; }
            h1 { font-size: 1.8rem; margin-top: 0; color: #eab308; font-weight: 600; }
            p { color: #888; font-size: 0.95rem; line-height: 1.5; margin-bottom: 2rem; }
            .btn { display: inline-block; background: #fff; color: #000; text-decoration: none; padding: 0.75rem 1.5rem; border-radius: 6px; font-weight: 500; font-size: 0.9rem; transition: background 0.2s; }
            .btn:hover { background: #ccc; }
          </style>
        </head>
        <body>
          <div class="card">
            <h1>Application Offline</h1>
            <p>The project <strong>${project.name}</strong> is currently offline. You can start it from the local control dashboard.</p>
            <a href="/" class="btn">Go to Dashboard</a>
          </div>
        </body>
        </html>
      `);
      return;
    }

    // Resolve build output folder based on Version History
    let buildDir = path.join(DEPLOYMENTS_DIR, project.id);
    if (project.activeVersion) {
      buildDir = path.join(buildDir, 'versions', project.activeVersion.toString());
    }

    if (project.type === 'static') {
      // Check for common static folders: dist, build, public, out
      const subdirs = ['dist', 'build', 'public', 'out'];
      for (const subdir of subdirs) {
        const checkDir = path.join(buildDir, subdir);
        if (fs.existsSync(path.join(checkDir, 'index.html'))) {
          buildDir = checkDir;
          break;
        }
      }

      express.static(buildDir)(req, res, (err) => {
        if (err || !res.headersSent) {
          const indexHtml = path.join(buildDir, 'index.html');
          if (fs.existsSync(indexHtml)) {
            res.sendFile(indexHtml);
          } else {
            res.status(404).send(`
              <!DOCTYPE html>
              <html>
              <head><title>404 Not Found</title></head>
              <body style="font-family: sans-serif; text-align: center; padding: 3rem; background: #000; color: #fff;">
                <h1>404 Not Found</h1>
                <p>The requested file could not be found in the active version's public folders.</p>
                <hr style="border:0;border-top:1px solid #333;margin:2rem;"/>
                <a href="/" style="color: #fff;">Vercel Clone Dashboard</a>
              </body>
              </html>
            `);
          }
        }
      });
      return;
    } else {
      // Dynamic proxy to running child process port
      const targetPort = getRunningPort(project.id);
      if (!targetPort) {
        res.status(503).send('Deployment starting or port allocation error.');
        return;
      }
      
      proxy.web(req, res, { target: `http://localhost:${targetPort}` });
      return;
    }
  }

  // Not root domain, but also no matching project found
  if (!isRootHost) {
    res.status(404).send(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Deployment Not Found - Vercel Local Clone</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #000; color: #fff; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
          .card { background: #111; border: 1px solid #333; padding: 2.5rem; border-radius: 12px; max-width: 500px; width: 90%; box-shadow: 0 8px 30px rgba(0,0,0,0.5); text-align: center; }
          h1 { font-size: 1.8rem; margin-top: 0; color: #fff; font-weight: 600; }
          p { color: #888; font-size: 0.95rem; line-height: 1.5; margin-bottom: 2rem; }
          .host { font-family: monospace; background: #222; padding: 0.4rem 0.8rem; border-radius: 4px; color: #ff3366; }
          .btn { display: inline-block; background: #fff; color: #000; text-decoration: none; padding: 0.75rem 1.5rem; border-radius: 6px; font-weight: 500; font-size: 0.9rem; transition: background 0.2s; }
          .btn:hover { background: #ccc; }
        </style>
      </head>
      <body>
        <div class="card">
          <h1>Deployment Not Found</h1>
          <p>No project is configured to route host <strong class="host">${cleanHost}</strong>.</p>
          <a href="/" class="btn">Go to Dashboard</a>
        </div>
      </body>
      </html>
    `);
    return;
  }

  next();
});

// Proxy API requests to backend Express server on port 5000
app.all('/api*', (req, res) => {
  proxy.web(req, res, { target: 'http://localhost:5000' });
});

// Proxy dashboard frontend to Vite (port 5173) or serve static build folder
const IS_DEV = process.env.NODE_ENV !== 'production';

if (IS_DEV) {
  app.all('/*', (req, res) => {
    proxy.web(req, res, { target: 'http://localhost:5173' });
  });
} else {
  const distDir = path.join(__dirname, '..', 'dist');
  app.use(express.static(distDir));
  app.get('/*', (req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

// Start proxy gateway server with port 80 check & fallback
function startProxy(port) {
  const server = app.listen(port, () => {
    GATEWAY_PORT = port;
    console.log(`\n🚀 [Gateway Proxy] Routing traffic on http://localhost:${port}`);
  });

  server.on('error', (err) => {
    if (err.code === 'EACCES' || err.code === 'EADDRINUSE') {
      if (port === 80) {
        console.log(`⚠️ Port 80 is restricted or already in use. Falling back to port 8000...`);
        startProxy(8000);
      } else {
        console.error(`Fatal Gateway error: ${err.message}`);
      }
    }
  });

  // WebSocket upgrading support for hot-module reloading (Vite HMR)
  server.on('upgrade', (req, socket, head) => {
    const hostHeader = req.headers.host || '';
    const cleanHost = hostHeader.split(':')[0].toLowerCase();
    
    if (cleanHost === 'localhost' || cleanHost === '127.0.0.1') {
      proxy.ws(req, socket, head, { target: 'ws://localhost:5173' });
    } else {
      const projects = getProjects();
      let projectId = null;
      
      if (cleanHost.endsWith('.localhost')) {
        projectId = cleanHost.substring(0, cleanHost.length - '.localhost'.length);
      } else {
        const matched = projects.find(p => p.customDomains && p.customDomains.some(d => d.toLowerCase() === cleanHost));
        if (matched) projectId = matched.id;
      }
      
      if (projectId) {
        const activePort = getRunningPort(projectId);
        if (activePort) {
          proxy.ws(req, socket, head, { target: `ws://localhost:${activePort}` });
        } else {
          socket.destroy();
        }
      } else {
        socket.destroy();
      }
    }
  });
}

startProxy(80);
