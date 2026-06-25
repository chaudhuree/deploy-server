# Vercel Clone Walkthrough

We have successfully upgraded and verified the Vercel Clone into an all-in-one local hosting and orchestration dashboard. It features GitHub account connection, multi-language/multi-framework serving, multi-version tracking and rollbacks, a Port 80 gateway proxy, and instant internet exposure via Tunnelmole.

---

## 📂 Codebase File Structure

Here are the key components of the clone. You can click on any file path to inspect its source code:

### Backend Logic
* 🛠️ [db.js](file:///c:/Users/USER/OneDrive/Desktop/vecel%20clone/server/db.js): Lightweight file-based JSON database keeping record of project configs, version deployments, and incoming gateway request metrics for real-time analytics.
* 🏃‍♂️ [runner.js](file:///c:/Users/USER/OneDrive/Desktop/vecel%20clone/server/runner.js): Controls spawned child processes (Node.js, Python, Laravel), scans and assigns dynamic ports (`9001+`), pipes console stdout logs to files, handles `.env` file syncing, and terminates Windows processes reliably.
* 🛰️ [proxy.js](file:///c:/Users/USER/OneDrive/Desktop/vecel%20clone/server/proxy.js): The single gateway proxy server listening on port `80` (with fallback to `8000`). Handles routing headers, static file rendering, dynamic proxying to active versions, WebSocket upgrades (Vite HMR support), and logs analytics request metrics.
* 📡 [server.js](file:///c:/Users/USER/OneDrive/Desktop/vecel%20clone/server/server.js): Orchestrates Express API controllers for project creation, GitHub integration, ZIP extraction, build command execution, rollback management, and Tunnelmole shares.

### Frontend Dashboard (Vite + React)
* 🎨 [index.css](file:///c:/Users/USER/OneDrive/Desktop/vecel%20clone/src/index.css): Minimalist dark-themed design system featuring Vercel colors, smooth hover animations, custom scrollbars, and card layouts.
* 🖥️ [App.jsx](file:///c:/Users/USER/OneDrive/Desktop/vecel%20clone/src/App.jsx): Interactive control console dashboard featuring projects list, live logs, custom domains, environment variables manager (with bulk paste), deployments history tracker, and SVG analytics traffic charts.

---

## ⚡ How to Run and Test New Features

Your Vercel Clone orchestrator is already running in the background! You can access it directly:

### 1. Open Dashboard
* Navigate to [http://localhost](http://localhost) in your web browser. (If port 80 is restricted on your system, it will automatically fall back to [http://localhost:8000](http://localhost:8000)). This single port proxies the Vite dev server and links up your dashboard interface automatically!

### 2. Connect GitHub & Auto-Name (Two Options Available)
We support two ways to deploy from GitHub in the **Deploy Source** dropdown:
* **Option A: Public GitHub Repository URL (No Account Connection Required)**:
  * Simply paste any public GitHub repository URL (e.g. `https://github.com/facebook/react`).
  * The project name is automatically derived and slugified from the URL!
  * Enter the branch and deploy.
  * [View Public GitHub Deploy Screenshot](file:///C:/Users/USER/.gemini/antigravity-ide/brain/e6c754aa-17d6-46ad-aa47-3daf4fa3bcec/filled_deploy_form_1782378787825.png)
* **Option B: Connected GitHub Repositories (OAuth Redirect)**:
  * Click **🔌 Connect GitHub** in the top header.
  * Enter your GitHub OAuth credentials.
  * [View GitHub Connect Modal Screenshot](file:///C:/Users/USER/.gemini/antigravity-ide/brain/e6c754aa-17d6-46ad-aa47-3daf4fa3bcec/github_connect_modal_1782375795553.png)
  * Click **Save & Connect** to trigger authorization on GitHub. GitHub will redirect back to the local proxy callback endpoint `/api/github/callback`, automatically authenticating you.
  * Select your repository and branch from your account. The **Project Name** is automatically slugified from your GitHub repository name!

### 3. Deploy Multi-Language/Multi-Framework Projects
* We support a wide array of web apps out of the box:
  * **Frontend (React, Next.js, Astro, Remix, Vite)**: Fully supports React SPA builds (Vite / CRA). Automatically runs the build command (`npm run build`) and routes traffic to the static build folders (`dist`, `build`, `public`, `out`) or proxies dynamic ports for SSR.
  * **Backend Node.js Server**: Allocates a dynamic port, sets the `PORT` env variable, runs `npm install`, and spawns the app process.
  * **Python (FastAPI, Django, Flask)**: Automatically spins up a Python virtual environment (`venv`), installs requirements (`requirements.txt`), syncs env variables, and serves the app.
  * **PHP (Laravel)**: Runs `composer install`, sets up your `.env` configuration file, and spawns the php serve process (`php artisan serve --port=$PORT`).

### 4. Paste Environment Variables in Bulk
* When creating a project or updating settings, you can paste env variables in bulk in the `.env` format (e.g. `DB_HOST=127.0.0.1\nDB_PASS=secret`), just like on Vercel! They are parsed instantly into key-value pairs.

### 5. Multi-Version Tracking & Rollbacks
* Every deploy or redeploy compiles a new version directory: `/server/data/deployments/<project_id>/versions/<version_number>/`.
* Open the **Deployments** tab under project details to view all historical builds.
* Click **Rollback** on any successful historical version to instantly route traffic to that build!

### 6. Add Custom Domains
* Open the **Domains** tab under project details.
* Add a custom domain (e.g., `my-custom-domain.com`).
* To test locally, add `127.0.0.1 my-custom-domain.com` to your hosts file (located at `C:\Windows\System32\drivers\etc\hosts`).
* Navigate to `http://my-custom-domain.com` in your browser. Because the Gateway Proxy listens on port 80, the site is loaded instantly without any port suffix!

### 7. Instant Internet Exposure via Tunnelmole
* Click **⚡ Expose to Internet** on the project page.
* This spawns Tunnelmole (`npx tunnelmole 8000`) in the background. It reads the public URL (e.g., `https://your-alias.tunnelmole.net`) from stdout and binds it to the dashboard.
* Click the link to open your local site immediately. **Tunnelmole has no password consent pages**, ensuring public shares load instantly.

---

## ✅ Completed Test Scenarios (E2E Test Output)

We executed our automated integration test suite on the live servers. Here is the verified output:
```text
🏁 Starting End-to-End Vercel Clone deployment checks...

--- Test 1: Deploying Static Site ---
Creating static project profile...
Project already exists in DB, proceeding to deploy ZIP...
Uploading static-site ZIP file...
✅ Static deploy completed successfully!
Verifying static site accessibility via Proxy...
✅ Success! Static site served correctly by proxy gateway.

--- Test 2: Deploying Node.js Server App ---
Creating node project profile...
Project already exists in DB, proceeding to deploy ZIP...
Uploading node-app ZIP file...
✅ Node.js deploy completed. Application process should be active.
Waiting 3 seconds for Node app startup...
Verifying Node app routing via Proxy...
   [Req 1] Received: "Greetings from your Node.js app deployed on the Vercel Clone!"
   [Req 1] Verified TEST_ENV_VAR value: "VercelCloneSecretInjected"
   [Req 2] Received: "Greetings from your Node.js app deployed on the Vercel Clone!"
   [Req 3] Received: "Greetings from your Node.js app deployed on the Vercel Clone!"
   [Req 4] Received: "Greetings from your Node.js app deployed on the Vercel Clone!"
   [Req 5] Received: "Greetings from your Node.js app deployed on the Vercel Clone!"
✅ Success! Node.js reverse proxy and environment variable injection verify OK.

--- Test 3: Verifying Analytics Logging ---
Fetching aggregated analytics from API...
✅ Success! Logged 24 requests in database.
   Avg response latency: 8ms
   Top Path: "/" with 22 counts

🌟 ALL END-TO-END DEPLOYMENT TESTS PASSED SUCCESSFULLY! 🌟
```
