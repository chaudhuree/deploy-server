import { spawn } from 'child_process';
import path from 'path';
import fs from 'fs';
import net from 'net';
import { fileURLToPath } from 'url';
import { updateProject, getProject } from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const RUNNING_PROCESSES = {};
const BUILD_PROCESSES = {};

const LOGS_DIR = path.join(__dirname, 'data', 'build-logs');
if (!fs.existsSync(LOGS_DIR)) {
  fs.mkdirSync(LOGS_DIR, { recursive: true });
}

// Find a free port starting from a given port
export function findFreePort(startPort = 9001) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => {
      resolve(findFreePort(startPort + 1));
    });
    server.listen(startPort, () => {
      const { port } = server.address();
      server.close(() => {
        resolve(port);
      });
    });
  });
}

// Append logs to file
function appendLog(projectId, text) {
  try {
    const logFile = path.join(LOGS_DIR, `${projectId}.log`);
    const timestamp = new Date().toLocaleTimeString();
    fs.appendFileSync(logFile, `[${timestamp}] ${text}\n`);
  } catch (error) {
    console.error(`Failed to write logs for ${projectId}:`, error);
  }
}

// Clear logs file
export function clearLogs(projectId) {
  try {
    const logFile = path.join(LOGS_DIR, `${projectId}.log`);
    fs.writeFileSync(logFile, '');
  } catch (error) {
    console.error(`Failed to clear logs for ${projectId}:`, error);
  }
}

// Get logs contents
export function getLogs(projectId) {
  try {
    const logFile = path.join(LOGS_DIR, `${projectId}.log`);
    if (fs.existsSync(logFile)) {
      return fs.readFileSync(logFile, 'utf8');
    }
    return 'No logs available.';
  } catch (error) {
    return `Error reading logs: ${error.message}`;
  }
}

// Helper to write/update environment variables in .env files (for Laravel & Python)
export function syncEnvFile(projectPath, envVariables) {
  try {
    const envPath = path.join(projectPath, '.env');
    let envContent = '';
    
    if (fs.existsSync(envPath)) {
      envContent = fs.readFileSync(envPath, 'utf8');
    } else {
      const examplePath = path.join(projectPath, '.env.example');
      if (fs.existsSync(examplePath)) {
        envContent = fs.readFileSync(examplePath, 'utf8');
      }
    }
    
    const lines = envContent ? envContent.split(/\r?\n/) : [];
    const keysMap = {};
    
    lines.forEach((line, index) => {
      const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
      if (match) {
        keysMap[match[1]] = { value: match[2], lineIndex: index };
      }
    });
    
    // Add/Update key value pairs
    Object.entries(envVariables || {}).forEach(([key, val]) => {
      const formattedVal = val.includes(' ') && !val.startsWith('"') ? `"${val}"` : val;
      if (keysMap[key] !== undefined) {
        lines[keysMap[key].lineIndex] = `${key}=${formattedVal}`;
      } else {
        lines.push(`${key}=${formattedVal}`);
      }
    });
    
    fs.writeFileSync(envPath, lines.join('\n'));
    return true;
  } catch (err) {
    console.error(`Failed to sync .env file in ${projectPath}:`, err);
    return false;
  }
}

// Build project depending on language
export function buildProject(project, projectPath) {
  return new Promise((resolve, reject) => {
    updateProject(project.id, { status: 'building' });
    clearLogs(project.id);
    
    appendLog(project.id, `--- Starting Build for Project: ${project.name} ---`);
    appendLog(project.id, `Directory: ${projectPath}`);
    appendLog(project.id, `Language/Preset: ${project.framework || 'Automatic'}`);
    
    // Sync environment variables to .env file for PHP/Laravel and Python
    if (project.framework === 'laravel' || project.framework === 'python') {
      appendLog(project.id, 'Syncing environment variables to local .env file...');
      syncEnvFile(projectPath, project.envVariables);
    }
    
    // Auto-select build commands if not custom defined or default placeholder
    let buildCmd = project.buildCommand || '';
    if (!buildCmd || buildCmd === 'npm install') {
      if (project.framework === 'laravel') {
        buildCmd = 'composer install --no-interaction --no-dev';
      } else if (project.framework === 'python') {
        const isWin = process.platform === 'win32';
        const venvCmd = isWin ? 'python -m venv venv' : 'python3 -m venv venv';
        const pipCmd = isWin ? 'venv\\Scripts\\pip install -r requirements.txt' : 'venv/bin/pip install -r requirements.txt';
        
        if (fs.existsSync(path.join(projectPath, 'requirements.txt'))) {
          buildCmd = `${venvCmd} && ${pipCmd}`;
        } else {
          buildCmd = `${venvCmd}`;
        }
      } else {
        // Node / JavaScript frameworks
        if (fs.existsSync(path.join(projectPath, 'package.json'))) {
          buildCmd = 'npm install';
          try {
            const pkg = JSON.parse(fs.readFileSync(path.join(projectPath, 'package.json'), 'utf8'));
            // Automatically execute the build script if it exists in package.json (even for Node backend apps)
            if (pkg.scripts && pkg.scripts.build) {
              buildCmd = 'npm install && npm run build';
            }
          } catch (e) {
            // ignore
          }
        }
      }
    } else {
      // If there is a buildCommand but it's a Node project and doesn't run npm/yarn/pnpm install, run it first!
      if (fs.existsSync(path.join(projectPath, 'package.json')) && !buildCmd.includes('npm install') && !buildCmd.includes('npm i') && !buildCmd.includes('yarn') && !buildCmd.includes('pnpm')) {
        buildCmd = `npm install && ${buildCmd}`;
      }
    }
    
    if (!buildCmd) {
      appendLog(project.id, 'No build commands detected. Proceeding to startup.');
      updateProject(project.id, { status: 'stopped' });
      resolve();
      return;
    }
    
    appendLog(project.id, `Executing Build Command: ${buildCmd}`);
    
    const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
    const args = process.platform === 'win32' ? ['/c', buildCmd] : ['-c', buildCmd];
    
    // Inject node_modules/.bin of the project directory into PATH so local binaries (e.g. tsc, vite) are visible
    const envPathKey = process.platform === 'win32' ? 'Path' : 'PATH';
    const localBinPath = path.join(projectPath, 'node_modules', '.bin');
    const currentPath = process.env[envPathKey] || '';
    const updatedPath = `${localBinPath}${path.delimiter}${currentPath}`;

    const buildEnv = {
      ...process.env,
      [envPathKey]: updatedPath
    };

    const buildProcess = spawn(shell, args, {
      cwd: projectPath,
      env: buildEnv,
    });
    
    BUILD_PROCESSES[project.id] = buildProcess;
    
    buildProcess.stdout.on('data', (data) => {
      appendLog(project.id, data.toString().trim());
    });
    
    buildProcess.stderr.on('data', (data) => {
      appendLog(project.id, `[BUILD STDERR] ${data.toString().trim()}`);
    });
    
    buildProcess.on('close', (code) => {
      delete BUILD_PROCESSES[project.id];
      if (code === 0) {
        appendLog(project.id, 'Build completed successfully.');
        resolve();
      } else {
        appendLog(project.id, `Build failed with exit code ${code}`);
        updateProject(project.id, { status: 'error', errorMessage: `Build failed with code ${code}` });
        reject(new Error(`Build failed with code ${code}`));
      }
    });
    
    buildProcess.on('error', (err) => {
      delete BUILD_PROCESSES[project.id];
      appendLog(project.id, `Spawn Error: ${err.message}`);
      updateProject(project.id, { status: 'error', errorMessage: err.message });
      reject(err);
    });
  });
}

// Start Project depending on language
export async function startProject(project, projectPath) {
  if (RUNNING_PROCESSES[project.id]) {
    await stopProject(project.id);
  }
  
  const port = await findFreePort();
  appendLog(project.id, `--- Starting ${project.framework || 'Node.js'} Application on Port ${port} ---`);
  
  let startCmd = project.startCommand || '';
  const isWin = process.platform === 'win32';
  
  if (!startCmd) {
    if (project.framework === 'laravel') {
      // Laravel server
      startCmd = `php artisan serve --port=$PORT`;
    } else if (project.framework === 'python') {
      // Python server presets
      const pyExe = isWin ? 'venv\\Scripts\\python' : 'venv/bin/python';
      if (fs.existsSync(path.join(projectPath, 'main.py'))) {
        startCmd = `${pyExe} main.py`;
      } else if (fs.existsSync(path.join(projectPath, 'app.py'))) {
        startCmd = `${pyExe} app.py`;
      } else if (fs.existsSync(path.join(projectPath, 'manage.py'))) {
        startCmd = `${pyExe} manage.py runserver $PORT`;
      }
    } else {
      // Node.js presets
      if (fs.existsSync(path.join(projectPath, 'package.json'))) {
        try {
          const pkg = JSON.parse(fs.readFileSync(path.join(projectPath, 'package.json'), 'utf8'));
          if (pkg.scripts && pkg.scripts.start) {
            startCmd = 'npm start';
          } else if (pkg.main) {
            if (pkg.main.endsWith('.ts')) {
              startCmd = `npx --yes ts-node ${pkg.main}`;
            } else {
              startCmd = `node ${pkg.main}`;
            }
          }
        } catch (err) {}
      }
      if (!startCmd) {
        if (fs.existsSync(path.join(projectPath, 'index.ts'))) startCmd = 'npx --yes ts-node index.ts';
        else if (fs.existsSync(path.join(projectPath, 'server.ts'))) startCmd = 'npx --yes ts-node server.ts';
        else if (fs.existsSync(path.join(projectPath, 'app.ts'))) startCmd = 'npx --yes ts-node app.ts';
        else if (fs.existsSync(path.join(projectPath, 'index.js'))) startCmd = 'node index.js';
        else if (fs.existsSync(path.join(projectPath, 'server.js'))) startCmd = 'node server.js';
        else if (fs.existsSync(path.join(projectPath, 'app.js'))) startCmd = 'node app.js';
      }
    }
  }
  
  if (!startCmd) {
    const errMsg = 'Could not automatically resolve start command. Please configure it in project Settings.';
    appendLog(project.id, `[ERROR] ${errMsg}`);
    updateProject(project.id, { status: 'error', errorMessage: errMsg });
    return false;
  }
  
  // Substitute $PORT in the start command dynamically
  let finalCmd = startCmd.replace(/\$PORT/g, port.toString());
  appendLog(project.id, `Running: ${finalCmd}`);
  
  const shell = isWin ? 'cmd.exe' : '/bin/sh';
  const args = isWin ? ['/c', finalCmd] : ['-c', finalCmd];
  
  // Inject node_modules/.bin of the project directory into PATH for runtime execution
  const envPathKey = process.platform === 'win32' ? 'Path' : 'PATH';
  const localBinPath = path.join(projectPath, 'node_modules', '.bin');
  const currentPath = process.env[envPathKey] || '';
  const updatedPath = `${localBinPath}${path.delimiter}${currentPath}`;

  // Build environment block
  const runEnv = {
    ...process.env,
    ...project.envVariables,
    [envPathKey]: updatedPath,
    PORT: port.toString(),
  };
  
  const child = spawn(shell, args, {
    cwd: projectPath,
    env: runEnv,
  });
  
  RUNNING_PROCESSES[project.id] = {
    process: child,
    port: port,
    versionPath: projectPath
  };
  
  updateProject(project.id, { status: 'running', port: port });
  
  child.stdout.on('data', (data) => {
    appendLog(project.id, data.toString().trim());
  });
  
  child.stderr.on('data', (data) => {
    appendLog(project.id, `[STDERR] ${data.toString().trim()}`);
  });
  
  child.on('close', (code) => {
    const active = RUNNING_PROCESSES[project.id];
    if (active && active.process.pid === child.pid) {
      delete RUNNING_PROCESSES[project.id];
      appendLog(project.id, `Process exited with code ${code}`);
      const freshProject = getProject(project.id);
      if (freshProject && freshProject.status === 'running') {
        updateProject(project.id, { 
          status: code === 0 ? 'stopped' : 'error', 
          errorMessage: code === 0 ? '' : `Application exited with code ${code}` 
        });
      }
    }
  });
  
  child.on('error', (err) => {
    appendLog(project.id, `Spawn error: ${err.message}`);
    updateProject(project.id, { status: 'error', errorMessage: err.message });
  });
  
  return true;
}

// Stop project runner
export function stopProject(projectId) {
  return new Promise((resolve) => {
    const running = RUNNING_PROCESSES[projectId];
    const building = BUILD_PROCESSES[projectId];
    
    if (building) {
      appendLog(projectId, 'Terminating active build process...');
      building.kill('SIGTERM');
      delete BUILD_PROCESSES[projectId];
    }
    
    if (running) {
      appendLog(projectId, 'Stopping application process...');
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', running.process.pid, '/f', '/t']);
      } else {
        running.process.kill('SIGTERM');
      }
      delete RUNNING_PROCESSES[projectId];
      appendLog(projectId, 'Application stopped successfully.');
      updateProject(projectId, { status: 'stopped', port: null });
      resolve(true);
    } else {
      updateProject(projectId, { status: 'stopped', port: null });
      resolve(false);
    }
  });
}

// Get active port
export function getRunningPort(projectId) {
  const active = RUNNING_PROCESSES[projectId];
  return active ? active.port : null;
}
