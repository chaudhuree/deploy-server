import React, { useState, useEffect, useRef } from 'react';

const API_URL = '/api';

export default function App() {
  const [projects, setProjects] = useState([]);
  const [selectedProjectId, setSelectedProjectId] = useState(null);
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [logs, setLogs] = useState('');
  const [analytics, setAnalytics] = useState(null);
  const [analyticsPeriod, setAnalyticsPeriod] = useState('24h');
  const [logInterval, setLogInterval] = useState(null);

  // GitHub Integration State
  const [githubUser, setGithubUser] = useState(null);
  const [githubToken, setGithubToken] = useState('');
  const [connectingGithub, setConnectingGithub] = useState(false);
  const [githubRepos, setGithubRepos] = useState([]);
  const [searchRepoQuery, setSearchRepoQuery] = useState('');
  const [selectedRepo, setSelectedRepo] = useState(null);

  // GitHub OAuth configuration state
  const [oauthConfig, setOauthConfig] = useState({ clientId: '', hasSecret: false });
  const [showGithubOAuthModal, setShowGithubOAuthModal] = useState(false);
  const [oauthClientIdInput, setOauthClientIdInput] = useState('');
  const [oauthClientSecretInput, setOauthClientSecretInput] = useState('');

  const [gatewayPort, setGatewayPort] = useState(80);

  // Version history viewer state
  const [selectedVersionLogs, setSelectedVersionLogs] = useState(null);

  // New Project Form State
  const [newProject, setNewProject] = useState({
    name: '',
    type: 'static',
    framework: 'static', // 'static', 'nextjs', 'astro', 'remix', 'node', 'python', 'laravel'
    sourceType: 'upload', // 'upload' or 'git'
    gitUrl: '',
    gitBranch: 'main',
    repoFullName: '',
    buildCommand: '',
    startCommand: '',
    envVariables: {}
  });

  const [branches, setBranches] = useState([]);
  const [fetchingBranches, setFetchingBranches] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [deploying, setDeploying] = useState(false);
  const [deployError, setDeployError] = useState('');

  // Custom Domain Form State
  const [newDomain, setNewDomain] = useState('');

  // Env variables bulk upload text
  const [envBulkText, setEnvBulkText] = useState('');

  // Key/value env variable state
  const [envKey, setEnvKey] = useState('');
  const [envValue, setEnvValue] = useState('');

  const logsEndRef = useRef(null);

  // Preset commands mapping
  const PRESET_COMMANDS = {
    static: { type: 'static', build: 'npm run build', start: '', desc: 'Static HTML site, React/Vite build' },
    react: { type: 'static', build: 'npm run build', start: '', desc: 'React Application (Vite / Create React App)' },
    nextjs: { type: 'node', build: 'npm run build', start: 'npm run start', desc: 'Next.js SSR/Static web framework' },
    astro: { type: 'static', build: 'npm run build', start: '', desc: 'Astro static/SSR framework' },
    remix: { type: 'node', build: 'npm run build', start: 'npm run start', desc: 'Remix Node.js web framework' },
    node: { type: 'node', build: 'npm install', start: 'node index.js', desc: 'Express, Fastify or custom Node.js server' },
    python: { type: 'node', build: '', start: 'venv/Scripts/python main.py', desc: 'Django, Flask, FastAPI web server' },
    laravel: { type: 'node', build: 'composer install --no-dev', start: 'php artisan serve --port=$PORT', desc: 'Laravel PHP application' }
  };

  useEffect(() => {
    fetchProjects();
    fetchGithubUser();
    fetchOauthConfig();
    fetchGatewayPort();

    // Check if redirect back from GitHub OAuth callback
    const params = new URLSearchParams(window.location.search);
    if (params.get('github_connected') === 'true') {
      const url = new URL(window.location.href);
      url.searchParams.delete('github_connected');
      window.history.replaceState({}, document.title, url.pathname + url.search);
      // Give a tiny timeout so backend db write is committed
      setTimeout(() => {
        fetchGithubUser();
      }, 500);
    }
  }, []);

  useEffect(() => {
    if (selectedProjectId) {
      fetchProjectDetails(selectedProjectId);
      if (activeTab === 'logs') startLogsPolling(selectedProjectId);
      else stopLogsPolling();

      if (activeTab === 'analytics') fetchProjectAnalytics(selectedProjectId, analyticsPeriod);
    } else {
      stopLogsPolling();
    }
    return () => stopLogsPolling();
  }, [selectedProjectId, activeTab, analyticsPeriod]);

  // Fetch framework presets when newProject.framework changes
  useEffect(() => {
    const preset = PRESET_COMMANDS[newProject.framework];
    if (preset) {
      setNewProject(prev => ({
        ...prev,
        type: preset.type,
        buildCommand: preset.build,
        startCommand: preset.start
      }));
    }
  }, [newProject.framework]);

  const fetchOauthConfig = async () => {
    try {
      const res = await fetch(`${API_URL}/github/oauth-config`);
      const data = await res.json();
      if (res.ok) {
        setOauthConfig(data);
        if (data.clientId) {
          setOauthClientIdInput(data.clientId);
        }
      }
    } catch (err) {
      console.error('Error fetching OAuth config:', err);
    }
  };

  const handleSaveOauthConfig = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_URL}/github/oauth-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: oauthClientIdInput,
          clientSecret: oauthClientSecretInput
        })
      });
      const data = await res.json();
      if (res.ok) {
        alert('GitHub OAuth App configuration saved successfully!');
        fetchOauthConfig();
        // Redirect to login flow
        window.location.href = `${API_URL}/github/login`;
      } else {
        alert(data.error || 'Failed to save configuration.');
      }
    } catch (err) {
      console.error(err);
      alert('An error occurred.');
    }
  };

  const handleConnectGithubClick = () => {
    if (oauthConfig.clientId && oauthConfig.hasSecret) {
      window.location.href = `${API_URL}/github/login`;
    } else {
      setShowGithubOAuthModal(true);
    }
  };

  const handleGitUrlChange = (e) => {
    const url = e.target.value;
    setNewProject(prev => {
      const updates = { ...prev, gitUrl: url };
      try {
        const match = url.match(/github\.com\/([^/]+)\/([^/.]+)/);
        if (match && match[2]) {
          const derivedName = match[2].toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-');
          updates.name = derivedName;
        }
      } catch (err) {}
      return updates;
    });
  };

  const fetchProjects = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/projects`);
      const data = await res.json();
      setProjects(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('Failed to fetch projects', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchGatewayPort = async () => {
    try {
      const res = await fetch(`${API_URL}/gateway-port`);
      const data = await res.json();
      if (res.ok && data.port) {
        setGatewayPort(data.port);
      }
    } catch (err) {
      console.error('Failed to fetch gateway port:', err);
    }
  };

  const fetchGithubUser = async () => {
    try {
      const res = await fetch(`${API_URL}/github/user`);
      const data = await res.json();
      if (res.ok && data.user) {
        setGithubUser(data.user);
        fetchGithubRepos();
      }
    } catch (err) {
      console.error('Error fetching github user:', err);
    }
  };

  const fetchGithubRepos = async () => {
    try {
      const res = await fetch(`${API_URL}/github/repos`);
      const data = await res.json();
      if (res.ok && data.repos) {
        setGithubRepos(data.repos);
      }
    } catch (err) {
      console.error('Error fetching repos:', err);
    }
  };

  const handleConnectGithub = async (e) => {
    e.preventDefault();
    if (!githubToken) return;
    setConnectingGithub(true);
    try {
      const res = await fetch(`${API_URL}/github/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: githubToken })
      });
      const data = await res.json();
      if (res.ok && data.user) {
        setGithubUser(data.user);
        setGithubToken('');
        setShowGithubOAuthModal(false);
        fetchGithubRepos();
      } else {
        alert(data.error || 'Failed to connect to GitHub.');
      }
    } catch (err) {
      console.error(err);
    } finally {
      setConnectingGithub(false);
    }
  };

  const handleDisconnectGithub = async () => {
    try {
      const res = await fetch(`${API_URL}/github/disconnect`, { method: 'POST' });
      if (res.ok) {
        setGithubUser(null);
        setGithubRepos([]);
        setSelectedRepo(null);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchProjectDetails = async (id) => {
    try {
      const res = await fetch(`${API_URL}/projects/${id}`);
      const data = await res.json();
      if (res.ok) {
        setProjects(prev => prev.map(p => p.id === id ? data : p));
      }
    } catch (err) {
      console.error('Error fetching project details:', err);
    }
  };

  const fetchProjectLogs = async (id) => {
    try {
      const res = await fetch(`${API_URL}/projects/${id}/logs`);
      const data = await res.json();
      if (res.ok) {
        setLogs(data.logs);
        if (logsEndRef.current) {
          logsEndRef.current.scrollTop = logsEndRef.current.scrollHeight;
        }
      }
    } catch (err) {
      console.error('Error fetching logs:', err);
    }
  };

  const fetchProjectAnalytics = async (id, period) => {
    try {
      const res = await fetch(`${API_URL}/projects/${id}/analytics?period=${period}`);
      const data = await res.json();
      if (res.ok) {
        setAnalytics(data);
      }
    } catch (err) {
      console.error('Error fetching analytics:', err);
    }
  };

  const startLogsPolling = (id) => {
    stopLogsPolling();
    fetchProjectLogs(id);
    const interval = setInterval(() => fetchProjectLogs(id), 2000);
    setLogInterval(interval);
  };

  const stopLogsPolling = () => {
    if (logInterval) {
      clearInterval(logInterval);
      setLogInterval(null);
    }
  };

  const currentProject = projects.find(p => p.id === selectedProjectId);

  const handleRepoSelect = async (repo) => {
    setSelectedRepo(repo);
    // Slugify repo name as auto project name
    const slugName = repo.name.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-');
    setNewProject(prev => ({
      ...prev,
      name: slugName,
      gitUrl: repo.url,
      repoFullName: repo.fullName,
      gitBranch: repo.defaultBranch
    }));

    // Fetch branches
    setFetchingBranches(true);
    setBranches([]);
    try {
      const res = await fetch(`${API_URL}/git/branches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoFullName: repo.fullName })
      });
      const data = await res.json();
      if (res.ok && data.branches) {
        setBranches(data.branches);
        setNewProject(prev => ({ ...prev, gitBranch: data.branches[0] || repo.defaultBranch }));
      }
    } catch (err) {
      console.error(err);
    } finally {
      setFetchingBranches(false);
    }
  };

  const parseBulkEnv = (text) => {
    const envs = {};
    text.split(/\r?\n/).forEach(line => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return; // ignore comments/empty
      const match = trimmed.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
      if (match) {
        envs[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, '');
      }
    });
    return envs;
  };

  const handleBulkEnvParse = () => {
    if (!envBulkText) return;
    const parsed = parseBulkEnv(envBulkText);
    setNewProject(prev => ({
      ...prev,
      envVariables: { ...prev.envVariables, ...parsed }
    }));
    setEnvBulkText('');
    alert(`Successfully imported ${Object.keys(parsed).length} variables!`);
  };

  const handleAddEnvToWizard = () => {
    if (!envKey || !envValue) return;
    setNewProject(prev => ({
      ...prev,
      envVariables: { ...prev.envVariables, [envKey]: envValue }
    }));
    setEnvKey('');
    setEnvValue('');
  };

  const handleRemoveEnvFromWizard = (key) => {
    const nextEnvs = { ...newProject.envVariables };
    delete nextEnvs[key];
    setNewProject(prev => ({ ...prev, envVariables: nextEnvs }));
  };

  const handleEnvFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target.result;
      const parsed = parseBulkEnv(text);
      setNewProject(prev => ({
        ...prev,
        envVariables: { ...prev.envVariables, ...parsed }
      }));
      alert(`Imported ${Object.keys(parsed).length} variables from .env file!`);
    };
    reader.readAsText(file);
  };

  const handleCreateProject = async (e) => {
    e.preventDefault();
    setDeployError('');
    setDeploying(true);

    try {
      const payload = {
        ...newProject,
        sourceType: newProject.sourceType === 'git-url' ? 'git' : newProject.sourceType
      };

      const res = await fetch(`${API_URL}/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const created = await res.json();
      if (!res.ok) throw new Error(created.error || 'Failed to create project');

      if (newProject.sourceType === 'upload') {
        if (!selectedFile) throw new Error('Please select a ZIP file to upload.');
        const fd = new FormData();
        fd.append('file', selectedFile);

        const uploadRes = await fetch(`${API_URL}/projects/${created.id}/deploy-zip`, {
          method: 'POST',
          body: fd
        });
        const uploadData = await uploadRes.json();
        if (!uploadRes.ok) throw new Error(uploadData.error || 'ZIP upload failed');
      } else {
        const gitRes = await fetch(`${API_URL}/projects/${created.id}/deploy-git`, {
          method: 'POST'
        });
        const gitData = await gitRes.json();
        if (!gitRes.ok) throw new Error(gitData.error || 'Git clone failed');
      }

      await fetchProjects();
      setSelectedProjectId(created.id);
      setActiveTab('overview');
      setShowCreateModal(false);

      // Reset wizard
      setNewProject({
        name: '',
        type: 'static',
        framework: 'static',
        sourceType: 'upload',
        gitUrl: '',
        gitBranch: 'main',
        repoFullName: '',
        buildCommand: '',
        startCommand: '',
        envVariables: {}
      });
      setSelectedFile(null);
      setSelectedRepo(null);
    } catch (err) {
      setDeployError(err.message);
    } finally {
      setDeploying(false);
    }
  };

  const handleDeleteProject = async (id) => {
    if (!window.confirm('Delete project permanently?')) return;
    try {
      const res = await fetch(`${API_URL}/projects/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setSelectedProjectId(null);
        fetchProjects();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleToggleState = async (id) => {
    try {
      const res = await fetch(`${API_URL}/projects/${id}/toggle`, { method: 'POST' });
      if (res.ok) fetchProjectDetails(id);
    } catch (err) {
      console.error(err);
    }
  };

  const handleRollback = async (version) => {
    if (!window.confirm(`Rollback to version v${version}? Current app port will restart.`)) return;
    try {
      const res = await fetch(`${API_URL}/projects/${selectedProjectId}/rollback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version })
      });
      const data = await res.json();
      if (res.ok) {
        alert(data.message);
        fetchProjectDetails(selectedProjectId);
        setActiveTab('overview');
      } else {
        alert(data.error);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleAddDomain = async (e) => {
    e.preventDefault();
    if (!newDomain) return;
    try {
      const res = await fetch(`${API_URL}/projects/${selectedProjectId}/domains`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: newDomain })
      });
      const data = await res.json();
      if (res.ok) {
        setProjects(prev => prev.map(p => p.id === selectedProjectId ? data : p));
        setNewDomain('');
      } else {
        alert(data.error);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleRemoveDomain = async (domain) => {
    try {
      const res = await fetch(`${API_URL}/projects/${selectedProjectId}/domains`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain })
      });
      const data = await res.json();
      if (res.ok) {
        setProjects(prev => prev.map(p => p.id === selectedProjectId ? data : p));
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleStartTunnel = async (id) => {
    try {
      const res = await fetch(`${API_URL}/projects/${id}/tunnel/start`, { method: 'POST' });
      if (res.ok) fetchProjectDetails(id);
    } catch (err) {
      console.error(err);
    }
  };

  const handleStopTunnel = async (id) => {
    try {
      const res = await fetch(`${API_URL}/projects/${id}/tunnel/stop`, { method: 'POST' });
      if (res.ok) fetchProjectDetails(id);
    } catch (err) {
      console.error(err);
    }
  };

  const handleAddEnv = () => {
    if (!envKey || !envValue) return;
    const updated = { ...currentProject.envVariables, [envKey]: envValue };
    handleUpdateSettings({ envVariables: updated });
    setEnvKey('');
    setEnvValue('');
  };

  const handleRemoveEnv = (key) => {
    const updated = { ...currentProject.envVariables };
    delete updated[key];
    handleUpdateSettings({ envVariables: updated });
  };

  const handleUpdateSettings = async (updates) => {
    try {
      const res = await fetch(`${API_URL}/projects/${selectedProjectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates)
      });
      const data = await res.json();
      if (res.ok) {
        setProjects(prev => prev.map(p => p.id === selectedProjectId ? data : p));
      }
    } catch (err) {
      console.error(err);
    }
  };

  const renderSparkline = (dataPoints) => {
    if (!dataPoints || dataPoints.length === 0) return null;
    const width = 500;
    const height = 150;
    const values = dataPoints.map(d => d.value);
    const maxVal = Math.max(...values, 10);
    const valRange = maxVal;

    const points = dataPoints.map((dp, i) => {
      const x = (i / (dataPoints.length - 1)) * (width - 40) + 20;
      const y = height - (dp.value / valRange) * (height - 40) - 20;
      return `${x},${y}`;
    }).join(' ');

    const areaPoints = `${20},${height - 20} ` + points + ` ${width - 20},${height - 20}`;

    return (
      <svg className="svg-chart" viewBox={`0 0 ${width} ${height}`}>
        <defs>
          <linearGradient id="chartGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0070f3" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#0070f3" stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <line x1="20" y1="20" x2={width - 20} y2="20" stroke="#222" strokeDasharray="3,3" />
        <line x1="20" y1="65" x2={width - 20} y2="65" stroke="#222" strokeDasharray="3,3" />
        <line x1="20" y1="110" x2={width - 20} y2="110" stroke="#222" strokeDasharray="3,3" />
        <line x1="20" y1={height - 20} x2={width - 20} y2={height - 20} stroke="#444" />
        <polygon points={areaPoints} fill="url(#chartGradient)" />
        <polyline fill="none" stroke="#0070f3" strokeWidth="3" points={points} />
        {dataPoints.map((dp, i) => {
          const x = (i / (dataPoints.length - 1)) * (width - 40) + 20;
          const y = height - (dp.value / valRange) * (height - 40) - 20;
          return (
            <circle key={i} cx={x} cy={y} r="4" fill="#000" stroke="#0070f3" strokeWidth="2">
              <title>{`${dp.label}: ${dp.value} requests`}</title>
            </circle>
          );
        })}
        <text x="20" y={height - 5} fill="#666" fontSize="10">{dataPoints[0]?.label}</text>
        <text x={width - 20} y={height - 5} textAnchor="end" fill="#666" fontSize="10">{dataPoints[dataPoints.length - 1]?.label}</text>
      </svg>
    );
  };

  const filteredRepos = githubRepos.filter(repo =>
    repo.name.toLowerCase().includes(searchRepoQuery.toLowerCase())
  );

  return (
    <div className="app-container">
      {/* Navbar */}
      <header className="glass">
        <div className="logo" onClick={() => setSelectedProjectId(null)} style={{ cursor: 'pointer' }}>
          <svg width="24" height="24" viewBox="0 0 115 100">
            <path d="M57.5 0L115 100H0z" />
          </svg>
          <span>Vercel Clone</span>
          <span style={{ fontSize: '0.65rem', background: '#333', padding: '0.15rem 0.4rem', borderRadius: '4px', color: '#aaa', fontWeight: 500 }}>CONTROL</span>
        </div>
        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
          {/* GitHub Connection Status in Header */}
          {githubUser ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: '#111', padding: '0.35rem 0.75rem', borderRadius: '20px', border: '1px solid #222' }}>
              <img src={githubUser.avatarUrl} alt="" style={{ width: 16, height: 16, borderRadius: '50%' }} />
              <span style={{ fontSize: '0.75rem', color: '#aaa' }}>{githubUser.login}</span>
              <button onClick={handleDisconnectGithub} style={{ background: 'none', border: 'none', color: '#ef4444', fontSize: '0.75rem', cursor: 'pointer', marginLeft: '0.25rem' }}>Disconnect</button>
            </div>
          ) : (
            <button onClick={handleConnectGithubClick} className="btn btn-small" style={{ fontSize: '0.75rem', borderColor: '#333' }}>
              🔌 Connect GitHub
            </button>
          )}
          <button className="btn btn-primary btn-small" onClick={() => setShowCreateModal(true)}>
            + New Project
          </button>
        </div>
      </header>

      {/* Main Container */}
      <main className="main-content">
        {!selectedProjectId ? (
          /* Projects grid listing */
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem' }}>
              <div>
                <h1 style={{ fontSize: '2rem', fontWeight: 800, letterSpacing: '-0.03em' }}>Projects</h1>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.95rem' }}>Local hosting environment proxy console.</p>
              </div>
            </div>

            {loading ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: '4rem' }}>
                <div className="spinner spinner-large"></div>
              </div>
            ) : projects.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '5rem 2rem', border: '1px solid var(--border-color)', borderRadius: '12px', background: 'var(--bg-card)' }}>
                <h2 style={{ fontSize: '1.25rem', marginBottom: '0.5rem' }}>No projects configured</h2>
                <p style={{ color: 'var(--text-secondary)', marginBottom: '1.5rem', fontSize: '0.9rem' }}>Deploy a Node.js project or static folder to get started.</p>
                <button className="btn btn-primary" onClick={() => setShowCreateModal(true)}>
                  Create first project
                </button>
              </div>
            ) : (
              <div className="dashboard-grid">
                {projects.map((project) => (
                  <div
                    key={project.id}
                    className="project-card"
                    onClick={() => {
                      setSelectedProjectId(project.id);
                      setActiveTab('overview');
                    }}
                  >
                    <div className="card-header">
                      <div>
                        <div className="project-title">{project.name}</div>
                        <div className="project-source" style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                          <span style={{ background: '#222', padding: '0.1rem 0.35rem', borderRadius: '4px', fontSize: '0.65rem', textTransform: 'uppercase', color: '#0070f3' }}>
                            {project.framework}
                          </span>
                          {project.sourceType === 'git' ? (
                            <span style={{ fontSize: '0.7rem' }}>
                              🌿 {project.gitBranch}
                            </span>
                          ) : (
                            <span style={{ fontSize: '0.7rem' }}>📦 Folder Deploy</span>
                          )}
                        </div>
                      </div>
                      <span className={`status-badge ${project.status}`}>
                        <span className={`status-dot ${project.status}`} />
                        {project.status}
                      </span>
                    </div>

                    <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' }}>
                        Version: v{project.activeVersion || 0}
                      </span>
                      <span style={{ fontSize: '0.75rem', color: '#0070f3', fontWeight: 500 }}>
                        View Details →
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          /* Project Detail View */
          <div>
            <div className="project-details-header">
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '0.5rem' }}>
                <span style={{ cursor: 'pointer' }} onClick={() => setSelectedProjectId(null)}>Projects</span>
                <span>/</span>
                <span style={{ color: '#fff' }}>{currentProject?.name}</span>
              </div>

              <div className="project-details-title-row">
                <div>
                  <h1 style={{ fontSize: '1.8rem', fontWeight: 800, letterSpacing: '-0.02em', display: 'flex', alignItems: 'center', gap: '1rem' }}>
                    {currentProject?.name}
                    <span className={`status-badge ${currentProject?.status}`} style={{ fontSize: '0.65rem' }}>
                      <span className={`status-dot ${currentProject?.status}`} />
                      {currentProject?.status}
                    </span>
                  </h1>
                </div>

                <div style={{ display: 'flex', gap: '0.75rem' }}>
                  {currentProject?.type !== 'static' && (
                    <button
                      className={`btn ${currentProject?.status === 'running' ? 'btn-danger' : 'btn-success'}`}
                      onClick={() => handleToggleState(currentProject.id)}
                    >
                      {currentProject?.status === 'running' ? 'Stop App' : 'Start App'}
                    </button>
                  )}
                  <button className="btn btn-danger" onClick={() => handleDeleteProject(currentProject.id)}>
                    Delete Project
                  </button>
                </div>
              </div>
            </div>

            {/* Tabs */}
            <div className="tab-bar">
              <button className={`tab-btn ${activeTab === 'overview' ? 'active' : ''}`} onClick={() => setActiveTab('overview')}>Overview</button>
              <button className={`tab-btn ${activeTab === 'deployments' ? 'active' : ''}`} onClick={() => setActiveTab('deployments')}>Deployments (v{currentProject?.activeVersion})</button>
              <button className={`tab-btn ${activeTab === 'logs' ? 'active' : ''}`} onClick={() => setActiveTab('logs')}>Live Logs</button>
              <button className={`tab-btn ${activeTab === 'domains' ? 'active' : ''}`} onClick={() => setActiveTab('domains')}>Domains</button>
              <button className={`tab-btn ${activeTab === 'analytics' ? 'active' : ''}`} onClick={() => setActiveTab('analytics')}>Analytics</button>
              <button className={`tab-btn ${activeTab === 'settings' ? 'active' : ''}`} onClick={() => setActiveTab('settings')}>Settings</button>
            </div>

            {/* Tab content */}
            <div style={{ animation: 'fadeIn 0.2s ease-out' }}>
              {activeTab === 'overview' && (
                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '2rem' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>

                    {/* Deployment information */}
                    <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.5rem' }}>
                      <h3 style={{ fontSize: '1.1rem', marginBottom: '1rem' }}>Deployment Info</h3>

                      <div className="flex-table-row">
                        <span style={{ color: 'var(--text-secondary)' }}>Status</span>
                        <span style={{ textTransform: 'capitalize', fontWeight: 600 }}>{currentProject?.status}</span>
                      </div>

                      <div className="flex-table-row">
                        <span style={{ color: 'var(--text-secondary)' }}>Framework Preset</span>
                        <span style={{ textTransform: 'uppercase', color: '#0070f3', fontWeight: 600 }}>{currentProject?.framework}</span>
                      </div>

                      <div className="flex-table-row">
                        <span style={{ color: 'var(--text-secondary)' }}>Active Host URL</span>
                        <a
                          href={gatewayPort === 80 ? `http://${currentProject?.id}.localhost` : `http://${currentProject?.id}.localhost:${gatewayPort}`}
                          target="_blank"
                          rel="noreferrer"
                          style={{ color: '#0070f3', textDecoration: 'none', fontWeight: 500 }}
                        >
                          {gatewayPort === 80 ? `http://${currentProject?.id}.localhost` : `http://${currentProject?.id}.localhost:${gatewayPort}`}
                        </a>
                      </div>

                      {currentProject?.type !== 'static' && (
                        <div className="flex-table-row">
                          <span style={{ color: 'var(--text-secondary)' }}>Active Proxy Port</span>
                          <span style={{ fontFamily: 'var(--font-mono)' }}>{currentProject?.port || 'Not listening'}</span>
                        </div>
                      )}

                      <div className="flex-table-row">
                        <span style={{ color: 'var(--text-secondary)' }}>Active Version</span>
                        <span style={{ fontFamily: 'var(--font-mono)' }}>v{currentProject?.activeVersion || 0}</span>
                      </div>

                      <div className="flex-table-row">
                        <span style={{ color: 'var(--text-secondary)' }}>Created</span>
                        <span>{new Date(currentProject?.createdAt).toLocaleString()}</span>
                      </div>
                    </div>

                    {/* Expose to Internet via Tunnelmole */}
                    <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.5rem' }}>
                      <h3 style={{ fontSize: '1.1rem', marginBottom: '0.5rem' }}>⚡ Fast Sharing & Exposing</h3>
                      <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '1.5rem' }}>
                        Expose your local development deployment to the public internet using **Tunnelmole**. Has zero phishing warnings and loads instantly.
                      </p>

                      {currentProject?.tunnelUrl ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                          <div style={{ background: 'rgba(0,112,243,0.05)', border: '1px solid rgba(0,112,243,0.2)', padding: '1rem', borderRadius: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div>
                              <div style={{ fontSize: '0.75rem', color: '#0070f3', fontWeight: 600, textTransform: 'uppercase', marginBottom: '0.25rem' }}>Live Internet Link (Active)</div>
                              <a href={currentProject.tunnelUrl} target="_blank" rel="noreferrer" style={{ color: '#fff', fontSize: '1rem', fontWeight: 600, wordBreak: 'break-all' }}>
                                {currentProject.tunnelUrl}
                              </a>
                            </div>
                            <button className="btn btn-danger btn-small" onClick={() => handleStopTunnel(currentProject.id)}>
                              Stop Share
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          className="btn btn-success"
                          onClick={() => handleStartTunnel(currentProject.id)}
                          disabled={currentProject.status !== 'running' && currentProject.type !== 'static'}
                        >
                          ⚡ Expose to Internet (Tunnelmole)
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Sidebar stats */}
                  <div>
                    <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.5rem', marginBottom: '1.5rem' }}>
                      <h3 style={{ fontSize: '1rem', marginBottom: '1rem' }}>Git Connection</h3>
                      {currentProject?.sourceType === 'git' ? (
                        <div style={{ fontSize: '0.9rem' }}>
                          <div style={{ fontWeight: 600, marginBottom: '0.25rem' }}>Repository:</div>
                          <div style={{ color: 'var(--text-secondary)', wordBreak: 'break-all', marginBottom: '1rem', fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>
                            {currentProject.gitUrl}
                          </div>

                          <div style={{ fontWeight: 600, marginBottom: '0.25rem' }}>Active Branch:</div>
                          <div style={{ color: 'var(--text-secondary)' }}>
                            🌿 {currentProject.gitBranch}
                          </div>

                          <button
                            className="btn btn-small"
                            style={{ marginTop: '1.5rem', width: '100%' }}
                            onClick={() => {
                              fetch(`${API_URL}/projects/${currentProject.id}/deploy-git`, { method: 'POST' });
                              alert('Re-deploying branch. View progress in Deployments!');
                            }}
                          >
                            Pull & Re-Deploy
                          </button>
                        </div>
                      ) : (
                        <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                          This project was deployed via a direct folder/ZIP upload.
                        </div>
                      )}
                    </div>

                    <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.5rem' }}>
                      <h3 style={{ fontSize: '1rem', marginBottom: '0.5rem' }}>Connected Domains</h3>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '1rem' }}>
                        {currentProject?.customDomains && currentProject.customDomains.filter(d => !d.includes('tunnelmole.net')).length > 0 ? (
                          currentProject.customDomains.filter(d => !d.includes('tunnelmole.net')).map(d => (
                            <a
                              key={d}
                              href={`http://${d}`}
                              target="_blank"
                              rel="noreferrer"
                              style={{ color: '#0070f3', fontSize: '0.85rem', textDecoration: 'none' }}
                            >
                              🔗 {d}
                            </a>
                          ))
                        ) : (
                          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>No custom domains registered.</div>
                        )}
                        <button className="btn btn-small" style={{ marginTop: '1rem' }} onClick={() => setActiveTab('domains')}>
                          Manage Domains
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'deployments' && (
                <div>
                  <h2 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '0.5rem' }}>Version Deployments</h2>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '1.5rem' }}>
                    View historical builds, rollback to previous versions instantly, or inspect build logs.
                  </p>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    {currentProject?.deployments && currentProject.deployments.length > 0 ? (
                      currentProject.deployments.slice().reverse().map((deploy) => {
                        const isActive = deploy.version === currentProject.activeVersion;
                        return (
                          <div
                            key={deploy.version}
                            style={{
                              background: 'var(--bg-card)',
                              border: `1px solid ${isActive ? '#0070f3' : 'var(--border-color)'}`,
                              borderRadius: '8px',
                              padding: '1.25rem',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center'
                            }}
                          >
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                <span style={{ fontWeight: 700, fontSize: '1.1rem' }}>Version {deploy.version}</span>
                                {isActive && <span style={{ background: '#0070f3', fontSize: '0.65rem', padding: '0.15rem 0.4rem', borderRadius: '4px', fontWeight: 600 }}>ACTIVE</span>}
                                <span style={{ fontSize: '0.75rem', color: deploy.status === 'success' ? 'var(--green)' : 'var(--red)' }}>
                                  ● {deploy.status}
                                </span>
                              </div>

                              <div style={{ display: 'flex', gap: '1.5rem', marginTop: '0.5rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                <span>Source: {deploy.sourceType === 'git' ? `🌿 Git (${deploy.gitBranch})` : '📦 ZIP File'}</span>
                                <span>Built: {new Date(deploy.createdAt).toLocaleString()}</span>
                              </div>
                            </div>

                            <div style={{ display: 'flex', gap: '0.5rem' }}>
                              {!isActive && deploy.status === 'success' && (
                                <button className="btn btn-small btn-success" onClick={() => handleRollback(deploy.version)}>
                                  Rollback to v{deploy.version}
                                </button>
                              )}
                              <button
                                className="btn btn-small"
                                onClick={() => {
                                  setSelectedVersionLogs(`v${deploy.version} Build Output:\n\n${deploy.errorMessage || 'Successful compilation.'}`);
                                }}
                              >
                                View Build Logs
                              </button>
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <div style={{ padding: '2rem', border: '1px dashed var(--border-color)', borderRadius: '8px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                        No version deployments recorded yet.
                      </div>
                    )}
                  </div>

                  {selectedVersionLogs && (
                    <div className="modal-overlay">
                      <div className="modal-content" style={{ maxWidth: '700px' }}>
                        <div className="modal-header">
                          <h2 className="modal-title">Version Logs</h2>
                          <button className="modal-close" onClick={() => setSelectedVersionLogs(null)}>×</button>
                        </div>
                        <pre style={{ background: '#000', padding: '1rem', borderRadius: '6px', fontFamily: 'var(--font-mono)', fontSize: '0.8rem', height: '350px', overflowY: 'auto', whiteSpace: 'pre-wrap', border: '1px solid #333' }}>
                          {selectedVersionLogs}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'logs' && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                    <div>
                      <h2 style={{ fontSize: '1.25rem', fontWeight: 700 }}>Active Application Logs</h2>
                      <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Live stdout and stderr stream of the active deployment.</p>
                    </div>
                    <button className="btn btn-small" onClick={() => fetchProjectLogs(currentProject.id)}>
                      🔄 Refresh
                    </button>
                  </div>

                  <div className="console-logs-container" ref={logsEndRef}>
                    {logs || 'No logs recorded. Start the application to see stdout console.'}
                  </div>
                </div>
              )}

              {activeTab === 'domains' && (
                <div style={{ maxWidth: '600px' }}>
                  <h2 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '0.5rem' }}>Custom Domains</h2>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '1.5rem' }}>
                    Route custom domain names to your local server. Point your domain's DNS `A` record to your local server's public IP address, or configure it locally in your hosts file.
                  </p>

                  <form onSubmit={handleAddDomain} style={{ display: 'flex', gap: '0.75rem', marginBottom: '2rem' }}>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. my-app.com"
                      value={newDomain}
                      onChange={(e) => setNewDomain(e.target.value)}
                    />
                    <button type="submit" className="btn btn-primary">Add Domain</button>
                  </form>

                  <h3 style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '1rem' }}>Connected Domains</h3>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    {currentProject?.customDomains && currentProject.customDomains.filter(d => !d.includes('tunnelmole.net')).length > 0 ? (
                      currentProject.customDomains.filter(d => !d.includes('tunnelmole.net')).map(d => (
                        <div key={d} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.75rem', border: '1px solid var(--border-color)', borderRadius: '6px', background: 'var(--bg-card)' }}>
                          <div>
                            <div style={{ fontWeight: 500 }}>{d}</div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.15rem' }}>
                              Proxy routes requests to this domain.
                            </div>
                          </div>
                          <button
                            type="button"
                            className="btn btn-danger btn-small"
                            onClick={() => handleRemoveDomain(d)}
                          >
                            Remove
                          </button>
                        </div>
                      ))
                    ) : (
                      <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', padding: '1rem 0' }}>
                        No custom domains connected yet.
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'analytics' && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                    <div>
                      <h2 style={{ fontSize: '1.25rem', fontWeight: 700 }}>Real-time Web Analytics</h2>
                      <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Statistics compiled by the reverse-proxy gateway.</p>
                    </div>
                    <div style={{ display: 'flex', gap: '0.5rem', background: '#111', padding: '0.2rem', borderRadius: '6px', border: '1px solid #222' }}>
                      {['1h', '24h', '7d'].map((period) => (
                        <button
                          key={period}
                          className="btn btn-small"
                          style={{
                            border: 'none',
                            background: analyticsPeriod === period ? '#222' : 'transparent',
                            color: analyticsPeriod === period ? '#fff' : '#666',
                            padding: '0.25rem 0.5rem'
                          }}
                          onClick={() => setAnalyticsPeriod(period)}
                        >
                          {period.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>

                  {analytics ? (
                    <>
                      <div className="analytics-summary-cards">
                        <div className="stat-card">
                          <div className="stat-label">Total Requests</div>
                          <div className="stat-value">{analytics.totalRequests}</div>
                        </div>
                        <div className="stat-card">
                          <div className="stat-label">Avg Latency</div>
                          <div className="stat-value">{analytics.avgResponseTime}ms</div>
                        </div>
                        <div className="stat-card">
                          <div className="stat-label">Bandwidth</div>
                          <div className="stat-value">{(analytics.totalBytes / 1024).toFixed(1)} KB</div>
                        </div>
                        <div className="stat-card">
                          <div className="stat-label">Error Rate</div>
                          <div className="stat-value" style={{ color: analytics.errorRate > 5 ? 'var(--red)' : 'var(--green)' }}>
                            {analytics.errorRate}%
                          </div>
                        </div>
                      </div>

                      <div className="chart-container">
                        <div className="chart-title-row">
                          <div style={{ fontWeight: 600 }}>Traffic Frequency</div>
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Requests count per slice</span>
                        </div>
                        {renderSparkline(analytics.requestsOverTime)}
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2rem' }}>
                        <div>
                          <h3 style={{ fontSize: '1rem', fontWeight: 600, borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>Top Request Paths</h3>
                          {analytics.topPaths.length > 0 ? (
                            <table className="data-table">
                              <thead>
                                <tr>
                                  <th>Path</th>
                                  <th style={{ textAlign: 'right' }}>Requests</th>
                                </tr>
                              </thead>
                              <tbody>
                                {analytics.topPaths.map((p, idx) => (
                                  <tr key={idx}>
                                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>{p.name}</td>
                                    <td style={{ textAlign: 'right' }}>{p.count}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          ) : (
                            <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', padding: '1rem 0' }}>No paths recorded.</div>
                          )}
                        </div>

                        <div>
                          <h3 style={{ fontSize: '1rem', fontWeight: 600, borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>Referrers & Clients</h3>
                          {analytics.topReferrers.length > 0 ? (
                            <table className="data-table">
                              <thead>
                                <tr>
                                  <th>Referrer</th>
                                  <th style={{ textAlign: 'right' }}>Requests</th>
                                </tr>
                              </thead>
                              <tbody>
                                {analytics.topReferrers.map((r, idx) => (
                                  <tr key={idx}>
                                    <td>{r.name}</td>
                                    <td style={{ textAlign: 'right' }}>{r.count}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          ) : (
                            <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', padding: '1rem 0' }}>No referrers recorded.</div>
                          )}
                        </div>
                      </div>
                    </>
                  ) : (
                    <div style={{ display: 'flex', justifyContent: 'center', padding: '4rem' }}>
                      <div className="spinner"></div>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'settings' && (
                <div style={{ maxWidth: '600px', display: 'flex', flexDirection: 'column', gap: '2rem' }}>

                  {/* Build Command Settings */}
                  <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.5rem' }}>
                    <h3 style={{ fontSize: '1.1rem', marginBottom: '1rem' }}>Build & Execution Settings</h3>

                    <div className="form-group">
                      <label className="form-label">Build Command</label>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="e.g. npm run build"
                        value={currentProject?.buildCommand || ''}
                        onChange={(e) => handleUpdateSettings({ buildCommand: e.target.value })}
                      />
                    </div>

                    {currentProject?.type !== 'static' && (
                      <div className="form-group">
                        <label className="form-label">Start Command</label>
                        <input
                          type="text"
                          className="form-input"
                          placeholder="e.g. node index.js"
                          value={currentProject?.startCommand || ''}
                          onChange={(e) => handleUpdateSettings({ startCommand: e.target.value })}
                        />
                      </div>
                    )}
                  </div>

                  {/* Environment Variables settings tab */}
                  <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.5rem' }}>
                    <h3 style={{ fontSize: '1.1rem', marginBottom: '0.5rem' }}>Environment Variables</h3>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '1.5rem' }}>
                      Inject environmental variables into your app. For Laravel and Python, these variables are auto-written to the `.env` file inside the deployment folder.
                    </p>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1.5rem' }}>
                      {currentProject?.envVariables && Object.keys(currentProject.envVariables).length > 0 ? (
                        Object.entries(currentProject.envVariables).map(([k, v]) => (
                          <div key={k} className="env-variable-row">
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.85rem', fontWeight: 600 }}>{k}</span>
                            <span style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', wordBreak: 'break-all' }}>{v}</span>
                            <button type="button" className="btn btn-danger btn-small" onClick={() => handleRemoveEnv(k)}>Delete</button>
                          </div>
                        ))
                      ) : (
                        <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem' }}>No environment variables configured.</div>
                      )}
                    </div>

                    <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="KEY"
                        style={{ fontFamily: 'var(--font-mono)' }}
                        value={envKey}
                        onChange={(e) => setEnvKey(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''))}
                      />
                      <input
                        type="text"
                        className="form-input"
                        placeholder="VALUE"
                        value={envValue}
                        onChange={(e) => setEnvValue(e.target.value)}
                      />
                      <button type="button" className="btn btn-primary" onClick={handleAddEnv}>Add</button>
                    </div>

                    <hr style={{ border: '0', borderTop: '1px solid var(--border-color)', margin: '1.5rem 0' }} />

                    {/* Bulk .env importer in settings */}
                    <div className="form-group">
                      <label className="form-label">Bulk Import `.env` text</label>
                      <textarea
                        className="form-input"
                        rows="3"
                        style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}
                        placeholder="PORT=8080&#10;DATABASE_URL=mysql://localhost..."
                        value={envBulkText}
                        onChange={(e) => setEnvBulkText(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn-small"
                        style={{ marginTop: '0.5rem' }}
                        onClick={() => {
                          if (!envBulkText) return;
                          const parsed = parseBulkEnv(envBulkText);
                          const merged = { ...currentProject.envVariables, ...parsed };
                          handleUpdateSettings({ envVariables: merged });
                          setEnvBulkText('');
                          alert(`Imported ${Object.keys(parsed).length} variables!`);
                        }}
                      >
                        Parse & Append
                      </button>
                    </div>
                  </div>

                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Creation Modal */}
      {showCreateModal && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '750px', width: '95%', height: '85vh', display: 'flex', flexDirection: 'column' }}>
            <div className="modal-header" style={{ marginBottom: '1rem' }}>
              <h2 className="modal-title">Configure & Deploy Project</h2>
              <button className="modal-close" onClick={() => { if (!deploying) setShowCreateModal(false); }}>×</button>
            </div>

            <form onSubmit={handleCreateProject} style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              {deployError && (
                <div style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', color: 'var(--red)', padding: '0.75rem', borderRadius: '6px', fontSize: '0.85rem', marginBottom: '1rem' }}>
                  {deployError}
                </div>
              )}

              <div style={{ flex: 1, overflowY: 'auto', paddingRight: '0.5rem', marginBottom: '1.5rem' }}>
                <div className="form-row">
                  <div className="form-group">
                    <label className="form-label">Framework Preset</label>
                    <select
                      className="form-select"
                      value={newProject.framework}
                      onChange={(e) => setNewProject(prev => ({ ...prev, framework: e.target.value }))}
                      disabled={deploying}
                    >
                      <option value="static">Static HTML / JS (dist)</option>
                      <option value="react">React App (Vite / CRA)</option>
                      <option value="nextjs">Next.js (SSR / Standalone)</option>
                      <option value="astro">Astro Framework</option>
                      <option value="remix">Remix Framework</option>
                      <option value="node">Node.js Server (Express/Fastify)</option>
                      <option value="python">Python Server (Django/FastAPI)</option>
                      <option value="laravel">Laravel PHP Project</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label className="form-label">Deploy Source</label>
                    <select
                      className="form-select"
                      value={newProject.sourceType}
                      onChange={(e) => setNewProject(prev => ({ ...prev, sourceType: e.target.value }))}
                      disabled={deploying}
                    >
                      <option value="upload">Drag & Drop ZIP File</option>
                      <option value="git">Connected GitHub Repositories</option>
                      <option value="git-url">Public GitHub Repository URL</option>
                    </select>
                  </div>
                </div>

                {newProject.sourceType === 'upload' && (
                  <div>
                    <div className="form-group">
                      <label className="form-label">Project Name</label>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="my-cool-project"
                        required
                        value={newProject.name}
                        onChange={(e) => setNewProject(prev => ({ ...prev, name: e.target.value }))}
                        disabled={deploying}
                      />
                    </div>

                    <label className="form-label">Upload ZIP Archive</label>
                    <div className="dropzone" onClick={() => document.getElementById('wizard-zip-file').click()}>
                      <input
                        id="wizard-zip-file"
                        type="file"
                        accept=".zip"
                        style={{ display: 'none' }}
                        onChange={(e) => setSelectedFile(e.target.files[0])}
                        disabled={deploying}
                      />
                      <div className="dropzone-icon">📦</div>
                      {selectedFile ? (
                        <div>
                          <div style={{ fontWeight: 600 }}>{selectedFile.name}</div>
                          <div style={{ color: 'var(--text-secondary)', fontSize: '0.75rem', marginTop: '0.25rem' }}>
                            {(selectedFile.size / 1024).toFixed(1)} KB
                          </div>
                        </div>
                      ) : (
                        <div>Select ZIP archive containing your project sources</div>
                      )}
                    </div>
                  </div>
                )}

                {newProject.sourceType === 'git' && (
                  <div>
                    {/* GitHub Repo List Integration */}
                    {!githubUser ? (
                      <div style={{ textAlign: 'center', padding: '2rem', border: '1px dashed var(--border-color)', borderRadius: '8px', background: '#0a0a0a', marginBottom: '1rem' }}>
                        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '1rem' }}>
                          Connect your GitHub account to import and build repositories dynamically.
                        </p>
                        <button
                          type="button"
                          className="btn btn-primary btn-small"
                          onClick={handleConnectGithubClick}
                        >
                          🔌 Connect GitHub
                        </button>
                      </div>
                    ) : (
                      <div style={{ marginBottom: '1.25rem' }}>
                        <label className="form-label">Select Repository</label>
                        <input
                          type="text"
                          className="form-input"
                          placeholder="Search repositories..."
                          style={{ marginBottom: '0.75rem' }}
                          value={searchRepoQuery}
                          onChange={(e) => setSearchRepoQuery(e.target.value)}
                          disabled={deploying}
                        />

                        <div style={{ maxHeight: '180px', overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: '6px', background: '#000' }}>
                          {filteredRepos.length > 0 ? (
                            filteredRepos.map(repo => {
                              const isSelected = selectedRepo?.fullName === repo.fullName;
                              return (
                                <div
                                  key={repo.fullName}
                                  onClick={() => handleRepoSelect(repo)}
                                  style={{
                                    padding: '0.65rem 1rem',
                                    borderBottom: '1px solid var(--border-color)',
                                    cursor: 'pointer',
                                    background: isSelected ? 'rgba(0,112,243,0.1)' : 'transparent',
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center'
                                  }}
                                >
                                  <div>
                                    <div style={{ fontWeight: 600, fontSize: '0.9rem', color: isSelected ? '#0070f3' : '#fff' }}>{repo.name}</div>
                                    <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{repo.fullName}</div>
                                  </div>
                                  {repo.private && <span style={{ fontSize: '0.65rem', background: '#333', padding: '0.1rem 0.3rem', borderRadius: '3px' }}>Private</span>}
                                </div>
                              );
                            })
                          ) : (
                            <div style={{ padding: '1rem', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>No repositories found.</div>
                          )}
                        </div>

                        {selectedRepo && (
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginTop: '1rem', animation: 'fadeIn 0.2s' }}>
                            <div className="form-group">
                              <label className="form-label">Project Name (Autogenerated)</label>
                              <input
                                type="text"
                                className="form-input"
                                required
                                value={newProject.name}
                                onChange={(e) => setNewProject(prev => ({ ...prev, name: e.target.value }))}
                                disabled={deploying}
                              />
                            </div>

                            <div className="form-group">
                              <label className="form-label">
                                Target Branch {fetchingBranches && <span className="spinner" style={{ marginLeft: '0.5rem' }}></span>}
                              </label>
                              <select
                                className="form-select"
                                value={newProject.gitBranch}
                                onChange={(e) => setNewProject(prev => ({ ...prev, gitBranch: e.target.value }))}
                                disabled={deploying || fetchingBranches || branches.length === 0}
                              >
                                {branches.length > 0 ? (
                                  branches.map(b => <option key={b} value={b}>{b}</option>)
                                ) : (
                                  <option value={newProject.gitBranch}>{newProject.gitBranch}</option>
                                )}
                              </select>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {newProject.sourceType === 'git-url' && (
                  <div style={{ animation: 'fadeIn 0.2s' }}>
                    <div className="form-group" style={{ marginBottom: '1rem' }}>
                      <label className="form-label">Public GitHub Repository URL</label>
                      <input
                        type="url"
                        className="form-input"
                        placeholder="https://github.com/username/repository"
                        required
                        value={newProject.gitUrl}
                        onChange={handleGitUrlChange}
                        disabled={deploying}
                      />
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem', display: 'block' }}>
                        Paste any public GitHub repository URL (e.g. https://github.com/facebook/react). The project name will be automatically derived from the URL.
                      </span>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginTop: '1rem' }}>
                      <div className="form-group">
                        <label className="form-label">Project Name</label>
                        <input
                          type="text"
                          className="form-input"
                          placeholder="project-name"
                          required
                          value={newProject.name}
                          onChange={(e) => setNewProject(prev => ({ ...prev, name: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-') }))}
                          disabled={deploying}
                        />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Git Branch</label>
                        <input
                          type="text"
                          className="form-input"
                          placeholder="main"
                          required
                          value={newProject.gitBranch}
                          onChange={(e) => setNewProject(prev => ({ ...prev, gitBranch: e.target.value }))}
                          disabled={deploying}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Env variables selector in creation wizard */}
                <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem', background: 'rgba(255,255,255,0.01)', marginBottom: '1.25rem', marginTop: '1.5rem' }}>
                  <h4 style={{ fontWeight: 600, fontSize: '0.95rem', marginBottom: '0.25rem' }}>Environment Variables</h4>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.75rem', marginBottom: '1rem' }}>
                    Provide environment variables for this deployment (or upload a `.env` file).
                  </p>

                  <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
                    {Object.keys(newProject.envVariables).length > 0 ? (
                      Object.entries(newProject.envVariables).map(([k, v]) => (
                        <span key={k} style={{ background: '#222', padding: '0.2rem 0.5rem', borderRadius: '4px', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem', border: '1px solid #333' }}>
                          <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{k}</span>
                          <span style={{ color: '#888' }}>(value)</span>
                          <button type="button" onClick={() => handleRemoveEnvFromWizard(k)} style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', fontWeight: 700 }}>×</button>
                        </span>
                      ))
                    ) : (
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>No env variables added.</span>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '1rem' }}>
                    <input
                      type="text"
                      className="form-input form-input-small"
                      placeholder="KEY (e.g. PORT)"
                      value={envKey}
                      onChange={(e) => setEnvKey(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''))}
                    />
                    <input
                      type="text"
                      className="form-input form-input-small"
                      placeholder="VALUE"
                      value={envValue}
                      onChange={(e) => setEnvValue(e.target.value)}
                    />
                    <button type="button" className="btn btn-small" onClick={handleAddEnvToWizard}>Add</button>

                    <button type="button" className="btn btn-small" onClick={() => document.getElementById('wizard-env-file').click()} style={{ borderColor: '#222' }}>
                      upload
                    </button>
                    <input
                      id="wizard-env-file"
                      type="file"
                      style={{ display: 'none' }}
                      onChange={handleEnvFileUpload}
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <textarea
                      className="form-input"
                      rows="2"
                      style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}
                      placeholder="Bulk paste keys: KEY=VALUE (New line per variable)"
                      value={envBulkText}
                      onChange={(e) => setEnvBulkText(e.target.value)}
                    />
                    <button type="button" className="btn btn-small" style={{ marginTop: '0.4rem' }} onClick={handleBulkEnvParse}>
                      Parse & Add
                    </button>
                  </div>
                </div>

                {/* Build and start overrides */}
                <div style={{ background: 'rgba(255,255,255,0.01)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem' }}>
                  <h4 style={{ fontWeight: 600, fontSize: '0.95rem', marginBottom: '0.5rem' }}>Commands Overrides (Optional)</h4>
                  <div className="form-row">
                    <div className="form-group">
                      <label className="form-label">Build Command</label>
                      <input
                        type="text"
                        className="form-input"
                        placeholder={PRESET_COMMANDS[newProject.framework]?.build || 'e.g. npm run build'}
                        value={newProject.buildCommand}
                        onChange={(e) => setNewProject(prev => ({ ...prev, buildCommand: e.target.value }))}
                        disabled={deploying}
                      />
                    </div>

                    {newProject.type !== 'static' && (
                      <div className="form-group">
                        <label className="form-label">Start Command</label>
                        <input
                          type="text"
                          className="form-input"
                          placeholder={PRESET_COMMANDS[newProject.framework]?.start || 'e.g. node index.js'}
                          value={newProject.startCommand}
                          onChange={(prev) => setNewProject(prev => ({ ...prev, startCommand: prev.target.value }))}
                          disabled={deploying}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Wizard Footer */}
              <div style={{ display: 'flex', gap: '1rem', justifyContent: 'flex-end', borderTop: '1px solid var(--border-color)', paddingTop: '1.25rem' }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setShowCreateModal(false)}
                  disabled={deploying}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={deploying || !newProject.name}
                >
                  {deploying ? (
                    <>
                      <span className="spinner" style={{ marginRight: '0.5rem' }}></span>
                      Deploying...
                    </>
                  ) : (
                    'Deploy Project'
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* GitHub OAuth App Configuration Modal */}
      {showGithubOAuthModal && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '550px', width: '90%' }}>
            <div className="modal-header">
              <h2 className="modal-title">Connect GitHub Account</h2>
              <button className="modal-close" onClick={() => setShowGithubOAuthModal(false)}>×</button>
            </div>
            <div style={{ marginTop: '1rem' }}>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', lineHeight: '1.45', marginBottom: '1.25rem' }}>
                Configure an <strong>OAuth Application</strong> in your GitHub Settings to sign in securely:
              </p>

              <ol style={{ paddingLeft: '1.25rem', fontSize: '0.8rem', color: '#ccc', lineHeight: '1.5', margin: '0 0 1.25rem 0' }}>
                <li>Go to <a href="https://github.com/settings/developers" target="_blank" rel="noopener noreferrer" style={{ color: '#0070f3' }}>GitHub Developer Settings</a>.</li>
                <li>Click <strong>New OAuth App</strong>.</li>
                <li>Set Homepage URL to <code style={{ background: '#222', padding: '0.1rem 0.3rem', borderRadius: '3px' }}>{window.location.origin}</code></li>
                <li>Set Authorization callback URL to <code style={{ background: '#222', padding: '0.1rem 0.3rem', borderRadius: '3px' }}>{window.location.origin}/api/github/callback</code></li>
                <li>Generate a Client Secret, then copy the Client ID and Secret below.</li>
              </ol>

              <form onSubmit={handleSaveOauthConfig}>
                <div className="form-group" style={{ marginBottom: '1rem' }}>
                  <label className="form-label">GitHub Client ID</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Enter OAuth Client ID"
                    value={oauthClientIdInput}
                    onChange={(e) => setOauthClientIdInput(e.target.value)}
                    required
                  />
                </div>
                <div className="form-group" style={{ marginBottom: '1.25rem' }}>
                  <label className="form-label">GitHub Client Secret</label>
                  <input
                    type="password"
                    className="form-input"
                    placeholder="Enter OAuth Client Secret"
                    value={oauthClientSecretInput}
                    onChange={(e) => setOauthClientSecretInput(e.target.value)}
                    required
                  />
                </div>
                <div style={{ display: 'flex', gap: '1rem', justifyContent: 'flex-end', borderTop: '1px solid var(--border-color)', paddingTop: '1.25rem' }}>
                  <button type="button" className="btn" onClick={() => setShowGithubOAuthModal(false)}>Cancel</button>
                  <button type="submit" className="btn btn-primary">Save & Connect</button>
                </div>
              </form>

              <div style={{ borderTop: '1px dashed var(--border-color)', marginTop: '1.5rem', paddingTop: '1.25rem' }}>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', marginBottom: '0.75rem' }}>
                  Alternatively, you can connect using a Personal Access Token (PAT):
                </p>
                <form onSubmit={handleConnectGithub} style={{ display: 'flex', gap: '0.5rem' }}>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="ghp_..."
                    style={{ flex: 1 }}
                    value={githubToken}
                    onChange={(e) => setGithubToken(e.target.value)}
                  />
                  <button type="submit" className="btn btn-small" disabled={connectingGithub}>
                    {connectingGithub ? 'Connecting...' : 'Connect PAT'}
                  </button>
                </form>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
