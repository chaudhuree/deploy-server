import express from 'express';
import cors from 'cors';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { exec, spawn } from 'child_process';
import AdmZip from 'adm-zip';

import {
  getProjects,
  saveProjects,
  getProject,
  updateProject,
  getAnalytics,
  getSettings,
  saveSettings
} from './db.js';

import {
  buildProject,
  startProject,
  stopProject,
  getLogs,
  clearLogs,
  syncEnvFile
} from './runner.js';

import { GATEWAY_PORT } from './proxy.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.join(__dirname, 'data');
const DEPLOYMENTS_DIR = path.join(DATA_DIR, 'deployments');
const TEMP_DIR = path.join(DATA_DIR, 'temp');

// Ensure directories exist
if (!fs.existsSync(DEPLOYMENTS_DIR)) fs.mkdirSync(DEPLOYMENTS_DIR, { recursive: true });
if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR, { recursive: true });

const app = express();
app.use(cors());
app.use(express.json());

// Set up file upload destination
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, TEMP_DIR);
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${file.originalname}`);
  }
});
const upload = multer({ storage });

// Store active internet tunnels
const ACTIVE_TUNNELS = {};

// Helper to delete folders recursively on Windows/Unix
function deleteFolderRecursive(directoryPath) {
  if (fs.existsSync(directoryPath)) {
    fs.readdirSync(directoryPath).forEach((file) => {
      const curPath = path.join(directoryPath, file);
      if (fs.lstatSync(curPath).isDirectory()) {
        deleteFolderRecursive(curPath);
      } else {
        fs.unlinkSync(curPath);
      }
    });
    fs.rmdirSync(directoryPath);
  }
}

// ==========================================
// 1. GitHub Connection & Authentication API
// ==========================================

app.get('/api/github/oauth-config', (req, res) => {
  const settings = getSettings();
  res.json({
    clientId: settings.githubClientId || '',
    hasSecret: !!settings.githubClientSecret
  });
});

app.post('/api/github/oauth-config', (req, res) => {
  const { clientId, clientSecret } = req.body;
  if (!clientId || !clientSecret) {
    return res.status(400).json({ error: 'Client ID and Client Secret are required' });
  }
  const settings = getSettings();
  settings.githubClientId = clientId.trim();
  settings.githubClientSecret = clientSecret.trim();
  saveSettings(settings);
  res.json({ success: true });
});

app.get('/api/github/login', (req, res) => {
  const settings = getSettings();
  if (!settings.githubClientId) {
    return res.status(400).send('GitHub Client ID is not configured. Please configure it in Settings first.');
  }
  // Construct redirect_uri dynamically based on current Host header (supports port 80 / 8000 / custom domains)
  const redirectUri = `${req.protocol}://${req.get('host')}/api/github/callback`;
  const githubAuthUrl = `https://github.com/login/oauth/authorize?client_id=${settings.githubClientId}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=repo,read:user`;
  res.redirect(githubAuthUrl);
});

app.get('/api/github/callback', async (req, res) => {
  const { code } = req.query;
  if (!code) {
    return res.status(400).send('OAuth authorization code is missing.');
  }

  const settings = getSettings();
  const redirectUri = `${req.protocol}://${req.get('host')}/api/github/callback`;

  try {
    const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({
        client_id: settings.githubClientId,
        client_secret: settings.githubClientSecret,
        code,
        redirect_uri: redirectUri
      })
    });

    const tokenData = await tokenResponse.json();
    if (tokenData.error) {
      throw new Error(tokenData.error_description || tokenData.error);
    }

    const token = tokenData.access_token;
    
    // Fetch user details
    const userResponse = await fetch('https://api.github.com/user', {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'Vercel-Local-Clone'
      }
    });

    const userData = await userResponse.json();
    if (!userResponse.ok) {
      throw new Error(userData.message || 'Failed to fetch user data from GitHub.');
    }

    settings.githubToken = token;
    settings.githubUser = {
      login: userData.login,
      name: userData.name || userData.login,
      avatarUrl: userData.avatar_url,
      htmlUrl: userData.html_url
    };
    saveSettings(settings);

    // Redirect user back to the front-end homepage
    res.redirect(`http://${req.get('host')}/?github_connected=true`);
  } catch (err) {
    console.error('GitHub OAuth error:', err);
    res.status(500).send(`GitHub Authentication Failed: ${err.message}`);
  }
});

app.post('/api/github/connect', async (req, res) => {
  const { token } = req.body;
  if (!token) {
    return res.status(400).json({ error: 'GitHub access token is required' });
  }

  try {
    const userResponse = await fetch('https://api.github.com/user', {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'Vercel-Local-Clone'
      }
    });

    const userData = await userResponse.json();
    if (!userResponse.ok) {
      throw new Error(userData.message || 'Failed to authenticate token with GitHub.');
    }

    const settings = getSettings();
    settings.githubToken = token;
    settings.githubUser = {
      login: userData.login,
      name: userData.name || userData.login,
      avatarUrl: userData.avatar_url,
      htmlUrl: userData.html_url
    };

    saveSettings(settings);
    res.json({ success: true, user: settings.githubUser });
  } catch (err) {
    console.error('GitHub authentication error:', err);
    res.status(401).json({ error: err.message });
  }
});

app.get('/api/github/user', (req, res) => {
  const settings = getSettings();
  res.json({ user: settings.githubUser || null });
});

app.get('/api/gateway-port', (req, res) => {
  res.json({ port: GATEWAY_PORT });
});

app.post('/api/github/disconnect', (req, res) => {
  const settings = getSettings();
  settings.githubToken = '';
  settings.githubUser = null;
  saveSettings(settings);
  res.json({ success: true });
});

app.get('/api/github/repos', async (req, res) => {
  const settings = getSettings();
  if (!settings.githubToken) {
    return res.status(401).json({ error: 'GitHub is not connected. Add token first.' });
  }

  try {
    const reposResponse = await fetch('https://api.github.com/user/repos?per_page=100&sort=updated', {
      headers: {
        'Authorization': `Bearer ${settings.githubToken}`,
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'Vercel-Local-Clone'
      }
    });

    const repos = await reposResponse.json();
    if (!reposResponse.ok) {
      throw new Error(repos.message || 'Failed to fetch repositories.');
    }

    const formattedRepos = repos.map(repo => ({
      name: repo.name,
      fullName: repo.full_name,
      url: repo.clone_url,
      private: repo.private,
      description: repo.description,
      defaultBranch: repo.default_branch
    }));

    res.json({ repos: formattedRepos });
  } catch (err) {
    console.error('Error fetching user repos:', err);
    res.status(500).json({ error: err.message });
  }
});

// Branch fetching endpoint (checks token, falls back to ls-remote)
app.post('/api/git/branches', async (req, res) => {
  const { gitUrl, repoFullName } = req.body;
  const settings = getSettings();

  if (repoFullName && settings.githubToken) {
    try {
      const branchesResponse = await fetch(`https://api.github.com/repos/${repoFullName}/branches?per_page=100`, {
        headers: {
          'Authorization': `Bearer ${settings.githubToken}`,
          'Accept': 'application/vnd.github.v3+json',
          'User-Agent': 'Vercel-Local-Clone'
        }
      });
      const data = await branchesResponse.json();
      if (branchesResponse.ok) {
        return res.json({ branches: data.map(b => b.name) });
      }
    } catch (e) {
      console.warn('GitHub API branch fetch failed, falling back to git ls-remote:', e);
    }
  }

  // Fallback to git ls-remote
  if (!gitUrl) {
    return res.status(400).json({ error: 'Git URL is required' });
  }

  // Sanitize URL for execution
  const sanitizedUrl = gitUrl.replace(/[;&|`$]/g, '');
  exec(`git ls-remote --heads "${sanitizedUrl}"`, (err, stdout, stderr) => {
    if (err) {
      console.error('Error fetching branches:', stderr);
      return res.status(500).json({ error: 'Failed to access remote repository. Check URL or Token.' });
    }
    
    const branches = [];
    stdout.split('\n').forEach(line => {
      const match = line.match(/refs\/heads\/(.+)$/);
      if (match) {
        branches.push(match[1].trim());
      }
    });
    
    if (branches.length === 0) branches.push('main', 'master');
    res.json({ branches });
  });
});

// ==========================================
// 2. Project Management API
// ==========================================

// Create new project profile
app.post('/api/projects', (req, res) => {
  const { name, type, sourceType, gitUrl, gitBranch, buildCommand, startCommand, envVariables, framework } = req.body;
  
  if (!name) {
    return res.status(400).json({ error: 'Project name is required' });
  }
  
  const id = name.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-');
  const projects = getProjects();
  
  if (projects.find(p => p.id === id)) {
    return res.status(400).json({ error: 'A project with a similar name already exists.' });
  }
  
  const newProject = {
    id,
    name,
    type: type || 'static',
    sourceType: sourceType || 'upload',
    gitUrl: gitUrl || '',
    gitBranch: gitBranch || 'main',
    framework: framework || 'static', // 'static', 'nextjs', 'astro', 'remix', 'node', 'python', 'laravel'
    buildCommand: buildCommand || '',
    startCommand: startCommand || '',
    envVariables: envVariables || {},
    customDomains: [],
    status: 'stopped',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    port: null,
    tunnelUrl: null,
    activeVersion: 0,
    deployments: [] // Stores list of version history
  };
  
  projects.push(newProject);
  saveProjects(projects);
  res.status(201).json(newProject);
});

// Get all projects
app.get('/api/projects', (req, res) => {
  res.json(getProjects());
});

// Get project details
app.get('/api/projects/:id', (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    return res.status(404).json({ error: 'Project not found' });
  }
  res.json(project);
});

// Delete project
app.delete('/api/projects/:id', async (req, res) => {
  const { id } = req.params;
  const project = getProject(id);
  if (!project) return res.status(404).json({ error: 'Project not found' });
  
  await stopProject(id);
  
  if (ACTIVE_TUNNELS[id]) {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', ACTIVE_TUNNELS[id].process.pid, '/f', '/t']);
    } else {
      ACTIVE_TUNNELS[id].process.kill();
    }
    delete ACTIVE_TUNNELS[id];
  }
  
  const projectPath = path.join(DEPLOYMENTS_DIR, id);
  try {
    deleteFolderRecursive(projectPath);
  } catch (err) {
    console.error(`Error deleting files for ${id}:`, err);
  }
  
  const projects = getProjects().filter(p => p.id !== id);
  saveProjects(projects);
  res.json({ message: 'Project deleted successfully' });
});

// ==========================================
// 3. Deployment Engine (Versioning & Rollback)
// ==========================================

// ZIP upload deployment (Creates a new version directory)
app.post('/api/projects/:id/deploy-zip', upload.single('file'), async (req, res) => {
  const { id } = req.params;
  const project = getProject(id);
  
  if (!project) {
    return res.status(404).json({ error: 'Project not found' });
  }
  
  if (!req.file) {
    return res.status(400).json({ error: 'No ZIP file uploaded' });
  }
  
  const zipPath = req.file.path;
  
  // Calculate next version folder path
  const newVersion = (project.activeVersion || 0) + 1;
  const versionPath = path.join(DEPLOYMENTS_DIR, id, 'versions', newVersion.toString());
  
  try {
    updateProject(id, { status: 'building' });
    clearLogs(id);
    
    // Stop the running instance of the previous version
    await stopProject(id);
    
    // Extract ZIP
    const zip = new AdmZip(zipPath);
    if (fs.existsSync(versionPath)) {
      deleteFolderRecursive(versionPath);
    }
    fs.mkdirSync(versionPath, { recursive: true });
    zip.extractAllTo(versionPath, true);
    
    // Check nested directory (GitHub standard zip packaging)
    const contents = fs.readdirSync(versionPath);
    if (contents.length === 1 && fs.lstatSync(path.join(versionPath, contents[0])).isDirectory()) {
      const nestedDir = path.join(versionPath, contents[0]);
      fs.readdirSync(nestedDir).forEach(item => {
        fs.renameSync(path.join(nestedDir, item), path.join(versionPath, item));
      });
      fs.rmdirSync(nestedDir);
    }
    
    fs.unlinkSync(zipPath); // clean temp ZIP
    
    // Run build process in version folder
    await buildProject(project, versionPath);
    
    // Append deployment history
    const deployments = project.deployments || [];
    deployments.push({
      version: newVersion,
      status: 'success',
      createdAt: new Date().toISOString(),
      sourceType: project.sourceType,
      gitBranch: project.gitBranch || 'main',
      framework: project.framework
    });
    
    updateProject(id, {
      deployments,
      activeVersion: newVersion
    });
    
    if (project.type !== 'static') {
      const success = await startProject(project, versionPath);
      if (!success) {
        return res.status(500).json({ error: 'Build success, but application failed to start. Review logs.' });
      }
    } else {
      updateProject(id, { status: 'stopped' });
    }
    
    res.json({ message: 'Deployment successful', project: getProject(id) });
  } catch (err) {
    console.error('ZIP Deploy exception:', err);
    
    const deployments = project.deployments || [];
    deployments.push({
      version: newVersion,
      status: 'error',
      createdAt: new Date().toISOString(),
      sourceType: project.sourceType,
      gitBranch: project.gitBranch || 'main',
      errorMessage: err.message
    });
    
    updateProject(id, {
      deployments,
      status: 'error',
      errorMessage: err.message
    });
    
    if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
    res.status(500).json({ error: err.message });
  }
});

// Git clone/pull deployment (Creates a new version directory)
app.post('/api/projects/:id/deploy-git', async (req, res) => {
  const { id } = req.params;
  const project = getProject(id);
  
  if (!project) return res.status(404).json({ error: 'Project not found' });
  if (!project.gitUrl) return res.status(400).json({ error: 'Project has no Git URL' });
  
  const newVersion = (project.activeVersion || 0) + 1;
  const versionPath = path.join(DEPLOYMENTS_DIR, id, 'versions', newVersion.toString());
  
  try {
    updateProject(id, { status: 'building' });
    clearLogs(id);
    await stopProject(id);
    
    if (fs.existsSync(versionPath)) {
      deleteFolderRecursive(versionPath);
    }
    fs.mkdirSync(versionPath, { recursive: true });
    
    // Authenticate git URL if token is present
    let gitCloneUrl = project.gitUrl;
    const settings = getSettings();
    if (settings.githubToken && gitCloneUrl.includes('github.com')) {
      gitCloneUrl = gitCloneUrl.replace('https://github.com/', `https://${settings.githubToken}@github.com/`);
    }
    
    const sanitizedUrl = gitCloneUrl.replace(/[;&|`$]/g, '');
    const branch = project.gitBranch || 'main';
    const cloneCmd = `git clone -b "${branch}" "${sanitizedUrl}" "${versionPath}"`;
    
    exec(cloneCmd, async (err, stdout, stderr) => {
      if (err) {
        console.error('Git clone error:', stderr);
        
        const deployments = project.deployments || [];
        deployments.push({
          version: newVersion,
          status: 'error',
          createdAt: new Date().toISOString(),
          sourceType: 'git',
          gitBranch: branch,
          errorMessage: `Git clone failed: ${stderr}`
        });
        
        updateProject(id, {
          deployments,
          status: 'error',
          errorMessage: `Git clone failed: ${stderr}`
        });
        return res.status(500).json({ error: `Git clone failed: ${stderr}` });
      }
      
      try {
        await buildProject(project, versionPath);
        
        const deployments = project.deployments || [];
        deployments.push({
          version: newVersion,
          status: 'success',
          createdAt: new Date().toISOString(),
          sourceType: 'git',
          gitBranch: branch,
          framework: project.framework
        });
        
        updateProject(id, {
          deployments,
          activeVersion: newVersion
        });
        
        if (project.type !== 'static') {
          const success = await startProject(project, versionPath);
          if (!success) {
            return res.status(500).json({ error: 'Git pull succeeded, build ok, but app failed to start.' });
          }
        } else {
          updateProject(id, { status: 'stopped' });
        }
        
        res.json({ message: 'Git deployment successful', project: getProject(id) });
      } catch (buildErr) {
        const deployments = project.deployments || [];
        deployments.push({
          version: newVersion,
          status: 'error',
          createdAt: new Date().toISOString(),
          sourceType: 'git',
          gitBranch: branch,
          errorMessage: buildErr.message
        });
        updateProject(id, { deployments });
        res.status(500).json({ error: buildErr.message });
      }
    });
  } catch (err) {
    console.error('Git deploy exception:', err);
    updateProject(id, { status: 'error', errorMessage: err.message });
    res.status(500).json({ error: err.message });
  }
});

// Rollback to specific version
app.post('/api/projects/:id/rollback', async (req, res) => {
  const { id } = req.params;
  const { version } = req.body;
  const project = getProject(id);
  
  if (!project) return res.status(404).json({ error: 'Project not found' });
  if (!version) return res.status(400).json({ error: 'Target version is required' });
  
  const versionPath = path.join(DEPLOYMENTS_DIR, id, 'versions', version.toString());
  if (!fs.existsSync(versionPath)) {
    return res.status(404).json({ error: `Deploy version files for v${version} not found.` });
  }
  
  try {
    // 1. Stop current app running
    await stopProject(id);
    
    // 2. Set active version in DB
    updateProject(id, { activeVersion: parseInt(version) });
    
    // 3. Start project on rolled back version path if not static
    if (project.type !== 'static') {
      const success = await startProject(project, versionPath);
      if (!success) {
        return res.status(500).json({ error: `Rollback succeeded but version failed to start. Check logs.` });
      }
    } else {
      updateProject(id, { status: 'stopped' });
    }
    
    res.json({ message: `Successfully rolled back to version ${version}`, project: getProject(id) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Toggle start/stop
app.post('/api/projects/:id/toggle', async (req, res) => {
  const { id } = req.params;
  const project = getProject(id);
  if (!project) return res.status(404).json({ error: 'Project not found' });
  
  const activeVersion = project.activeVersion || 1;
  const versionPath = path.join(DEPLOYMENTS_DIR, id, 'versions', activeVersion.toString());
  
  if (!fs.existsSync(versionPath)) {
    return res.status(400).json({ error: 'No files deployed yet. Deploy code first.' });
  }
  
  if (project.status === 'running') {
    await stopProject(id);
    res.json({ message: 'Project stopped', project: getProject(id) });
  } else {
    if (project.type !== 'static') {
      const success = await startProject(project, versionPath);
      if (success) {
        res.json({ message: 'Project started', project: getProject(id) });
      } else {
        res.status(500).json({ error: 'Failed to start project. View logs.' });
      }
    } else {
      updateProject(id, { status: 'stopped' });
      res.json({ message: 'Static sites are served dynamically by proxy.', project: getProject(id) });
    }
  }
});

// Live Logs
app.get('/api/projects/:id/logs', (req, res) => {
  res.json({ logs: getLogs(req.params.id) });
});

// Analytics
app.get('/api/projects/:id/analytics', (req, res) => {
  const stats = getAnalytics(req.params.id, req.query.period);
  res.json(stats);
});

// Patch settings
app.patch('/api/projects/:id', (req, res) => {
  const updated = updateProject(req.params.id, req.body);
  res.json(updated);
});

// Domains management
app.post('/api/projects/:id/domains', (req, res) => {
  const { id } = req.params;
  const { domain } = req.body;
  if (!domain) return res.status(400).json({ error: 'Domain name is required' });
  
  const cleanDomain = domain.trim().toLowerCase();
  const project = getProject(id);
  if (!project) return res.status(404).json({ error: 'Project not found' });
  
  const conflict = getProjects().find(p => p.customDomains && p.customDomains.includes(cleanDomain));
  if (conflict && conflict.id !== id) {
    return res.status(400).json({ error: `Domain registered to project: ${conflict.name}` });
  }
  
  project.customDomains = project.customDomains || [];
  if (!project.customDomains.includes(cleanDomain)) {
    project.customDomains.push(cleanDomain);
    updateProject(id, { customDomains: project.customDomains });
  }
  res.json(getProject(id));
});

app.delete('/api/projects/:id/domains', (req, res) => {
  const { id } = req.params;
  const { domain } = req.body;
  const project = getProject(id);
  if (!project) return res.status(404).json({ error: 'Project not found' });
  
  project.customDomains = (project.customDomains || []).filter(d => d !== domain);
  updateProject(id, { customDomains: project.customDomains });
  res.json(getProject(id));
});

// ==========================================
// 4. Internet Share API (Tunnelmole Integration)
// ==========================================

app.post('/api/projects/:id/tunnel/start', async (req, res) => {
  const { id } = req.params;
  const project = getProject(id);
  if (!project) return res.status(404).json({ error: 'Project not found' });
  
  if (ACTIVE_TUNNELS[id]) {
    return res.json({ tunnelUrl: ACTIVE_TUNNELS[id].url });
  }
  
  try {
    // Expose proxy gateway (listening on port 8000/80)
    // Run npx tunnelmole 8000 to avoid phishing warning pages!
    console.log(`Starting Tunnelmole tunnel for ${id} on port ${GATEWAY_PORT}...`);
    const child = spawn('npx', ['--yes', 'tunnelmole', GATEWAY_PORT.toString()], { shell: true });
    
    ACTIVE_TUNNELS[id] = {
      process: child,
      url: null
    };
    
    let tunnelUrl = null;
    let tunnelHost = null;

    child.stdout.on('data', (data) => {
      const text = data.toString();
      // Match URL: https://xxx.tunnelmole.net
      const match = text.match(/(https:\/\/[a-z0-9\-]+\.tunnelmole\.net)/i);
      if (match && !tunnelUrl) {
        tunnelUrl = match[1];
        tunnelHost = new URL(tunnelUrl).hostname;
        
        console.log(`Tunnelmole active for ${id}: ${tunnelUrl}`);
        ACTIVE_TUNNELS[id].url = tunnelUrl;
        
        project.customDomains = project.customDomains || [];
        project.customDomains.push(tunnelHost);
        
        updateProject(id, {
          customDomains: project.customDomains,
          tunnelUrl: tunnelUrl
        });
      }
    });

    child.on('close', (code) => {
      delete ACTIVE_TUNNELS[id];
      const p = getProject(id);
      if (p && tunnelHost) {
        p.customDomains = (p.customDomains || []).filter(d => d !== tunnelHost);
        updateProject(id, {
          customDomains: p.customDomains,
          tunnelUrl: null
        });
      }
    });

    // Bounded timeout wait for Tunnelmole to output URL (usually 3-5 seconds)
    let retries = 0;
    while (!tunnelUrl && retries < 15) {
      await new Promise(r => setTimeout(r, 500));
      retries++;
    }

    if (!tunnelUrl) {
      throw new Error('Tunnelmole initialization timed out.');
    }
    
    res.json({ tunnelUrl });
  } catch (err) {
    console.error('Tunnelmole start failed:', err);
    res.status(500).json({ error: `Failed to open tunnel: ${err.message}` });
  }
});

app.post('/api/projects/:id/tunnel/stop', async (req, res) => {
  const { id } = req.params;
  const project = getProject(id);
  if (!project) return res.status(404).json({ error: 'Project not found' });
  
  const tunnel = ACTIVE_TUNNELS[id];
  if (tunnel) {
    console.log(`Stopping Tunnelmole tunnel for ${id}`);
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', tunnel.process.pid, '/f', '/t']);
    } else {
      tunnel.process.kill();
    }
    delete ACTIVE_TUNNELS[id];
    
    if (tunnel.url) {
      const tunnelHost = new URL(tunnel.url).hostname;
      project.customDomains = (project.customDomains || []).filter(d => d !== tunnelHost);
      updateProject(id, {
        customDomains: project.customDomains,
        tunnelUrl: null
      });
    }
  }
  
  res.json({ message: 'Tunnel forwarding stopped', project: getProject(id) });
});

// Start API Server on port 5000
const API_PORT = 5000;
app.listen(API_PORT, () => {
  console.log(`📡 [API Server] Running API dashboard on http://localhost:${API_PORT}`);
});
