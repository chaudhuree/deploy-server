import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.join(__dirname, 'data');
const PROJECTS_FILE = path.join(DATA_DIR, 'projects.json');
const LOGS_FILE = path.join(DATA_DIR, 'logs.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

// Ensure directory exists
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Initialize files
if (!fs.existsSync(PROJECTS_FILE)) {
  fs.writeFileSync(PROJECTS_FILE, JSON.stringify([]));
}
if (!fs.existsSync(LOGS_FILE)) {
  fs.writeFileSync(LOGS_FILE, JSON.stringify([]));
}
if (!fs.existsSync(SETTINGS_FILE)) {
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ githubToken: '', githubUser: null }));
}

// Get global settings
export function getSettings() {
  try {
    const data = fs.readFileSync(SETTINGS_FILE, 'utf8');
    const settings = JSON.parse(data);
    return {
      githubToken: '',
      githubUser: null,
      githubClientId: '',
      githubClientSecret: '',
      ...settings
    };
  } catch (error) {
    return { githubToken: '', githubUser: null, githubClientId: '', githubClientSecret: '' };
  }
}

// Save global settings
export function saveSettings(settings) {
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2));
    return true;
  } catch (error) {
    console.error('Error saving settings:', error);
    return false;
  }
}

// Read projects
export function getProjects() {
  try {
    const data = fs.readFileSync(PROJECTS_FILE, 'utf8');
    return JSON.parse(data);
  } catch (error) {
    console.error('Error reading projects:', error);
    return [];
  }
}

// Save projects
export function saveProjects(projects) {
  try {
    fs.writeFileSync(PROJECTS_FILE, JSON.stringify(projects, null, 2));
    return true;
  } catch (error) {
    console.error('Error saving projects:', error);
    return false;
  }
}

// Get single project
export function getProject(id) {
  const projects = getProjects();
  return projects.find(p => p.id === id);
}

// Update single project
export function updateProject(id, updates) {
  const projects = getProjects();
  const index = projects.findIndex(p => p.id === id);
  if (index !== -1) {
    projects[index] = { ...projects[index], ...updates, updatedAt: new Date().toISOString() };
    saveProjects(projects);
    return projects[index];
  }
  return null;
}

// Log request for analytics
export function logRequest(projectId, logEntry) {
  try {
    const entry = {
      projectId,
      timestamp: new Date().toISOString(),
      path: logEntry.path || '/',
      method: logEntry.method || 'GET',
      status: logEntry.status || 200,
      responseTime: logEntry.responseTime || 0,
      bytesSent: logEntry.bytesSent || 0,
      userAgent: logEntry.userAgent || '',
      referrer: logEntry.referrer || '',
      ...logEntry
    };
    
    // Read and append
    const data = fs.readFileSync(LOGS_FILE, 'utf8');
    const logs = JSON.parse(data);
    logs.push(entry);
    
    // Limit logs size to prevent file bloat (keep last 5000 requests)
    if (logs.length > 5000) {
      logs.shift();
    }
    
    fs.writeFileSync(LOGS_FILE, JSON.stringify(logs));
  } catch (error) {
    console.error('Error writing log request:', error);
  }
}

// Get analytics for a project
export function getAnalytics(projectId, period = '24h') {
  try {
    const data = fs.readFileSync(LOGS_FILE, 'utf8');
    const allLogs = JSON.parse(data);
    
    // Filter by project
    let logs = allLogs.filter(l => l.projectId === projectId);
    
    // Filter by time period
    const now = new Date();
    let cutoff = new Date();
    if (period === '1h') cutoff.setHours(now.getHours() - 1);
    else if (period === '24h') cutoff.setHours(now.getHours() - 24);
    else if (period === '7d') cutoff.setDate(now.getDate() - 7);
    else cutoff.setHours(now.getHours() - 24); // default 24h
    
    logs = logs.filter(l => new Date(l.timestamp) >= cutoff);
    
    // Calculate key metrics
    const totalRequests = logs.length;
    if (totalRequests === 0) {
      return {
        totalRequests: 0,
        avgResponseTime: 0,
        totalBytes: 0,
        errorRate: 0,
        requestsOverTime: [],
        topPaths: [],
        topReferrers: [],
        topUserAgents: [],
        statusCodes: {}
      };
    }
    
    let sumResponseTime = 0;
    let totalBytes = 0;
    let errors = 0;
    const statusCodes = {};
    const paths = {};
    const referrers = {};
    const userAgents = {};
    const hourlyBuckets = {};
    
    logs.forEach(l => {
      sumResponseTime += l.responseTime;
      totalBytes += l.bytesSent;
      
      const status = parseInt(l.status);
      if (status >= 400) errors++;
      
      // Status Codes
      statusCodes[status] = (statusCodes[status] || 0) + 1;
      
      // Paths
      paths[l.path] = (paths[l.path] || 0) + 1;
      
      // Referrers
      const ref = l.referrer || 'Direct';
      referrers[ref] = (referrers[ref] || 0) + 1;
      
      // User agents summary
      let ua = 'Other';
      if (l.userAgent.includes('Chrome')) ua = 'Chrome';
      else if (l.userAgent.includes('Safari') && !l.userAgent.includes('Chrome')) ua = 'Safari';
      else if (l.userAgent.includes('Firefox')) ua = 'Firefox';
      else if (l.userAgent.includes('Edge')) ua = 'Edge';
      
      userAgents[ua] = (userAgents[ua] || 0) + 1;
      
      // Time aggregation (group by hour for 24h, or day for 7d)
      let timeKey;
      const d = new Date(l.timestamp);
      if (period === '7d') {
        timeKey = d.toLocaleDateString();
      } else {
        timeKey = `${d.getHours()}:00`;
      }
      hourlyBuckets[timeKey] = (hourlyBuckets[timeKey] || 0) + 1;
    });
    
    const avgResponseTime = Math.round(sumResponseTime / totalRequests);
    const errorRate = Math.round((errors / totalRequests) * 100);
    
    // Sort and format helpers
    const sortAndLimit = (obj, limit = 5) => {
      return Object.entries(obj)
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, limit);
    };
    
    // Generate empty buckets to ensure charts are continuous
    const requestsOverTime = [];
    if (period === '24h') {
      for (let i = 23; i >= 0; i--) {
        const d = new Date();
        d.setHours(now.getHours() - i);
        const timeKey = `${d.getHours()}:00`;
        requestsOverTime.push({
          label: timeKey,
          value: hourlyBuckets[timeKey] || 0
        });
      }
    } else if (period === '1h') {
      for (let i = 59; i >= 0; i -= 5) {
        const d = new Date();
        d.setMinutes(now.getMinutes() - i);
        const label = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
        // approximate matching
        let value = 0;
        logs.forEach(l => {
          const lDate = new Date(l.timestamp);
          const diffMin = (now - lDate) / 60000;
          if (diffMin >= i && diffMin < i + 5) value++;
        });
        requestsOverTime.push({ label, value });
      }
    } else {
      // 7 days
      for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(now.getDate() - i);
        const timeKey = d.toLocaleDateString();
        requestsOverTime.push({
          label: timeKey.split('/')[0] + '/' + timeKey.split('/')[1], // short label
          value: hourlyBuckets[timeKey] || 0
        });
      }
    }
    
    return {
      totalRequests,
      avgResponseTime,
      totalBytes,
      errorRate,
      requestsOverTime,
      topPaths: sortAndLimit(paths),
      topReferrers: sortAndLimit(referrers),
      topUserAgents: sortAndLimit(userAgents),
      statusCodes
    };
  } catch (error) {
    console.error('Error fetching analytics:', error);
    return null;
  }
}
