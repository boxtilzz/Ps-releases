/* Homelab dashboard frontend — vanilla JS, no external assets.
   API (same origin): GET /api/health, GET /api/status, POST /api/jobs,
   GET /api/jobs/<id>. Auth: Bearer token from localStorage key hl_token.
   If the health check fails, demo data with identical shapes is rendered. */
(function () {
  'use strict';

  var STATUS_POLL_MS = 10000;
  var JOB_POLL_MS = 2000;
  var HIGH_RISK_MODULES = ['server', 'kernel'];
  var TERMINAL_JOB_STATES = [
    'succeeded', 'success', 'completed', 'complete', 'done',
    'failed', 'error', 'cancelled', 'canceled'
  ];

  var VIEW_INFO = {
    overview: { title: 'Overview', subtitle: 'Hosts, incidents, metrics and recent jobs.' },
    apps: { title: 'Apps', subtitle: 'Labctl applications and agent-plane deploys.' },
    agents: { title: 'Agents & Jobs', subtitle: 'Provider health, job queue and live job logs.' },
    homebrew: { title: 'Homebrew', subtitle: 'PS5 payload catalog — sideload via elfldr.' },
    firewall: { title: 'Firewall', subtitle: 'Rendered nftables ruleset and PS5 NBD allowances.' },
    kernels: { title: 'Kernels & ISOs', subtitle: 'Build artifacts, checksums and guarded rebuilds.' },
    freetiers: { title: 'Free tiers', subtitle: 'Configuration checklist — never asks for secret values.' },
    audit: { title: 'Audit & Workflows', subtitle: 'Change log and scheduled workflows.' }
  };

  var MODULE_INFO = {
    freetiers: { desc: 'Writes free-tier env templates and wiring status. Files only — no services are restarted.' },
    firewall: { desc: 'Renders and syntax-checks the nftables ruleset, then reports whether it is loaded.', risk: 'Rules are loaded only when the server has HL_FIREWALL_APPLY=1 set; otherwise this job only renders and checks them.' },
    convex: { desc: 'Brings up the self-hosted Convex engine (loopback) used for homelab state.' },
    monitoring: { desc: 'Installs the Uptime Kuma quadlet and the one-minute heartbeat timer.' },
    agent: { desc: 'Installs/updates the agent-plane sandbox API service.' },
    kernel: { desc: 'Builds a kernel artifact (target passed in params when known). This is a long-running job; watch its log in Agents & Jobs.', risk: 'Builds can take a long time and consume significant disk and CPU. Nothing is installed over a running system by this job alone.' },
    server: { desc: 'Rebuilds the RAID0 Dakota server install.', risk: 'DESTRUCTIVE: the two HDDs forming the RAID0 array are erased and reinstalled. There is no undo from this dashboard. Confirm backups are current before continuing.' }
  };

  /* ---------------- demo data (same shapes as /api/status) ---------------- */

  function demoSeries(base, amp, drift) {
    var out = [];
    var t0 = Date.UTC(2026, 11, 12, 0, 0, 0);
    for (var i = 0; i < 24; i++) {
      var v = base + Math.sin(i / 3.1) * amp + i * drift;
      out.push({ ts: t0 + i * 3600000, value: Math.round(v * 100) / 100 });
    }
    return out;
  }

  var DEMO_STATUS = {
    hosts: [
      {
        hostname: 'dakota-pc', role: 'server', lastSeen: '2026-12-12T10:14:00Z',
        services: [
          { name: 'firewall', status: 'up', lastChecked: '2026-12-12T10:10:00Z', detail: 'nftables ruleset loaded; SSH rate-limited' },
          { name: 'convex', status: 'up', lastChecked: '2026-12-12T10:10:00Z', detail: 'loopback engine answering heartbeats' },
          { name: 'monitoring', status: 'up', lastChecked: '2026-12-12T10:09:00Z', detail: 'Uptime Kuma + heartbeat timer active' },
          { name: 'agentplane', status: 'down', lastChecked: '2026-12-12T10:08:00Z', detail: 'local provider unhealthy: /dev/kvm absent' },
          { name: 'nbd-server', status: 'unknown', lastChecked: '2026-12-12T09:58:00Z', detail: 'no export check reported yet' }
        ]
      },
      {
        hostname: 'boobs2', role: 'vps', lastSeen: '2026-12-12T10:13:00Z',
        services: [
          { name: 'uptime-kuma', status: 'up', lastChecked: '2026-12-12T10:12:00Z', detail: 'public monitors answering' },
          { name: 'sandbox-api', status: 'up', lastChecked: '2026-12-12T10:12:00Z', detail: 'agent-plane on the lab proxy' },
          { name: 'cloudflare-tunnel', status: 'unknown', lastChecked: null, detail: 'tunnel status not reported by this host' }
        ]
      },
      {
        hostname: 'ps5', role: 'console', lastSeen: '2026-12-12T09:31:00Z',
        services: [
          { name: 'helper-bootloader', status: 'up', lastChecked: '2026-12-12T09:31:00Z', detail: 'pendrive helper loaded on last boot' },
          { name: 'netroot-client', status: 'unknown', lastChecked: null, detail: 'netroot boot not attempted yet' }
        ]
      }
    ],
    incidents: [
      { service: 'agentplane (dakota-pc)', state: 'open', message: 'Local sandbox provider failing health checks — nested virtualisation unavailable on this host.', openedAt: '2026-12-12T08:15:00Z' },
      { service: 'disk-root (boobs2)', state: 'open', message: 'Root filesystem above 85% on the VPS — rotate container logs before the next deploy.', openedAt: '2026-12-12T09:02:00Z' }
    ],
    metrics: {
      'disk-root': demoSeries(68, 6, 0.35),
      'load1': demoSeries(0.9, 0.45, 0.01)
    },
    jobs: [
      {
        id: 'job-demo-3', module: 'agent', state: 'running', startedAt: '2026-12-12T10:11:00Z',
        logTail: ['agent job: checking provider health…', 'local provider: /dev/kvm absent — microVMs unavailable', 'docker sbx cloud: reachable', 'waiting for provider to report healthy…'].join('\n')
      },
      {
        id: 'job-demo-1', module: 'monitoring', state: 'succeeded', startedAt: '2026-12-12T10:02:00Z',
        logTail: ['monitoring apply: rendering kuma quadlet', 'heartbeat timer: enabled (OnCalendar=minutely)', 'convex heartbeat endpoint: 200 OK'].join('\n')
      },
      {
        id: 'job-demo-2', module: 'kernel', state: 'failed', startedAt: '2026-12-12T07:40:00Z',
        logTail: ['kernel build target=ps5', 'config delta applied: CONFIG_MTS=y CONFIG_BLK_DEV_NBD=y', 'error: missing patch >= 9322b9d in tree — aborting'].join('\n')
      }
    ],
    freetiers: {
      cloudflare: true, cloudflareWorkers: true,
      upstashRedis: true, qstash: false, convex: true
    },
    apps: [
      { name: 'hello', url: '/apps/hello', status: 'up', image: 'lab-hello:latest', updatedAt: '2026-12-12T09:45:00Z' },
      { name: 'sandbox-api', url: '/apps/sandbox-api', status: 'up', image: 'agentplane/sandbox-api:1.0', updatedAt: '2026-12-11T22:10:00Z' },
      { name: 'uptime-kuma', url: '/apps/kuma', status: 'unknown', image: 'louislam/uptime-kuma:1', updatedAt: '2026-12-10T18:00:00Z' }
    ],
    agents: [
      { name: 'Local Podman + libkrun', healthy: false, detail: '/dev/kvm absent — microVMs blocked on this host' },
      { name: 'Docker sbx cloud', healthy: true, detail: 'quote and create endpoints reachable' }
    ],
    firewall: { loaded: true, nbdAllowed: ['192.168.1.50'], sshRateLimited: true },
    kernels: [
      { name: 'ps5-kernel-6.12-mts-nbd', target: 'ps5', sha256: 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9', builtAt: '2026-12-11T21:30:00Z', size: 184549376 },
      { name: 'dakota-pc-kernel', target: 'pc', sha256: 'f9e8d7c6b5a403928170635241af9b8c7d6e5f403928170635241af9b8c7d6e5', builtAt: '2026-12-11T20:05:00Z', size: 142606336 },
      { name: 'dakota-installer-iso', target: 'pc', sha256: '0c10b43d52aa77c10b43d52aa77c10b43d52aa77c10b43d52aa77c10b43d62399e6b', builtAt: '2026-12-10T16:40:00Z', size: 3221225472 }
    ],
    payloads: [
      { id: 'ps5-isomanager', name: 'PS5 USB ISO Manager', version: '0.2.12', downloadUrl: '/downloads/ps5-usb-iso-manager.elf', sha256: '8199138e52090402c4d6110a9e83f20751bd06a2c598e04f137ab25d6091e73b8' },
      { id: 'zftpd', name: 'zftpd', version: '1.7.1.1', downloadUrl: '/downloads/zftpd.elf', sha256: '9dd6607e41aa03bc5812f6d94e07a1c3b508d2f697a1e40cb253d81f6d94e07a1' },
      { id: 'apphost', name: 'AppHost', version: '1.0.0', downloadUrl: '/downloads/apphost.elf', sha256: 'c3662f64b8d2093e5f1740a9c2dbe6081357f24a6b90c1d3e5f708192a3b4c5d6' }
    ],
    audit: [
      { ts: '2026-12-12T10:02:00Z', actor: 'homelab.sh', action: 'monitoring apply', detail: 'Kuma quadlet rendered; heartbeat timer enabled' },
      { ts: '2026-12-12T09:45:00Z', actor: 'dashboard', action: 'app deploy requested', detail: 'hello via agent job' },
      { ts: '2026-12-12T08:15:00Z', actor: 'monitor', action: 'incident opened', detail: 'agentplane (dakota-pc) provider unhealthy' }
    ],
    workflows: [
      { name: 'heartbeat', schedule: 'every 1 min', enabled: true, lastRun: '2026-12-12T10:14:00Z', lastStatus: 'up' },
      { name: 'nightly-backup-rsync', schedule: 'daily 02:00', enabled: true, lastRun: '2026-12-12T02:00:00Z', lastStatus: 'succeeded' },
      { name: 'catalog-refresh', schedule: 'every 3 h', enabled: false, lastRun: null, lastStatus: 'unknown' }
    ]
  };

  /* ---------------- small helpers ---------------- */

  function $(id) { return document.getElementById(id); }

  function storageGet(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function storageSet(key, value) {
    try { window.localStorage.setItem(key, value); } catch (e) { /* private mode: keep in-memory only */ }
  }

  function esc(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function parseTimeMs(value) {
    if (value === null || value === undefined || value === '') return NaN;
    if (typeof value === 'number') return value < 1e12 ? value * 1000 : value;
    var s = String(value).trim();
    if (/^\d+(\.\d+)?$/.test(s)) {
      var n = Number(s);
      return n < 1e12 ? n * 1000 : n;
    }
    var t = Date.parse(s);
    return t;
  }

  function fmtDateTime(value) {
    var ms = parseTimeMs(value);
    if (isNaN(ms)) return '—';
    return new Date(ms).toLocaleString();
  }

  function fmtRelative(value) {
    var ms = parseTimeMs(value);
    if (isNaN(ms)) return '';
    var diffSec = Math.round((Date.now() - ms) / 1000);
    var ahead = diffSec < 0;
    var abs = Math.abs(diffSec);
    var text;
    if (abs < 45) text = 'just now';
    else if (abs < 3600) text = Math.round(abs / 60) + ' min ago';
    else if (abs < 86400) text = Math.round(abs / 3600) + ' h ago';
    else text = Math.round(abs / 86400) + ' d ago';
    if (ahead && text !== 'just now') text = 'in ' + text.replace(' ago', '');
    return text;
  }

  function fmtSize(bytes) {
    var n = Number(bytes);
    if (!isFinite(n) || bytes === null || bytes === '') return '—';
    var units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    var i = 0;
    while (n >= 1024 && i < units.length - 1) { n = n / 1024; i++; }
    return (i === 0 ? String(Math.round(n)) : n.toFixed(1)) + ' ' + units[i];
  }

  function fmtUptime(value) {
    if (value === null || value === undefined || value === '') return '—';
    if (typeof value === 'string') return value;
    var sec = Number(value);
    if (!isFinite(sec)) return String(value);
    var days = Math.floor(sec / 86400);
    var hours = Math.floor((sec % 86400) / 3600);
    var mins = Math.floor((sec % 3600) / 60);
    if (days > 0) return days + 'd ' + hours + 'h';
    if (hours > 0) return hours + 'h ' + mins + 'm';
    if (mins > 0) return mins + 'm';
    return Math.round(sec) + 's';
  }

  function shortHash(hash) {
    var s = hash === null || hash === undefined ? '' : String(hash);
    if (s.length <= 16) return s || '—';
    return s.slice(0, 12) + '…' + s.slice(-4);
  }

  function shortId(id) {
    var s = id === null || id === undefined ? '—' : String(id);
    if (s.length <= 18) return s;
    return s.slice(0, 10) + '…' + s.slice(-4);
  }

  function capitalize(text) {
    var s = String(text);
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  }

  /* ---------------- pills ---------------- */

  function pillClass(raw) {
    if (typeof raw === 'boolean') return raw ? 'up' : 'down';
    if (raw === null || raw === undefined || raw === '') return 'unknown';
    var s = String(raw).toLowerCase();
    if (s === 'running' || s === 'queued' || s === 'pending' ||
        s.indexOf('in progress') !== -1 || s.indexOf('in-progress') !== -1) return 'running';
    if (s.indexOf('fail') !== -1 || s.indexOf('error') !== -1 || s === 'down' ||
        s.indexOf('unhealthy') !== -1 || s.indexOf('offline') !== -1 || s === 'bad' ||
        s.indexOf('missing') !== -1 || s.indexOf('disabled') !== -1 || s.indexOf('denied') !== -1) return 'down';
    if (s.indexOf('warn') !== -1) return 'warn';
    if (['up', 'ok', 'healthy', 'online', 'active', 'enabled', 'configured', 'loaded',
         'succeeded', 'success', 'completed', 'complete', 'done', 'ready'].indexOf(s) !== -1) return 'up';
    if (s.indexOf('succeed') !== -1 || s.indexOf('success') !== -1 || s.indexOf('complete') !== -1 ||
        s.indexOf('healthy') !== -1 || s.indexOf('online') !== -1 || s.indexOf('configured') !== -1 ||
        s.indexOf('enabled') !== -1 || s.indexOf('loaded') !== -1) return 'up';
    return 'unknown';
  }

  function pillHtml(raw, labelOverride) {
    var cls = pillClass(raw);
    var text;
    if (labelOverride !== undefined && labelOverride !== null) text = String(labelOverride);
    else if (typeof raw === 'boolean') text = cls === 'up' ? 'Up' : 'Down';
    else if (raw === null || raw === undefined || raw === '') text = 'Unknown';
    else text = String(raw);
    return '<span class="pill ' + cls + '">' + esc(capitalize(text)) + '</span>';
  }

  /* ---------------- sparklines ---------------- */

  function metricValues(series) {
    var values = [];
    if (!Array.isArray(series)) return values;
    series.forEach(function (point) {
      var v;
      if (point && typeof point === 'object') v = Number(point.value !== undefined ? point.value : point.v);
      else v = Number(point);
      if (isFinite(v)) values.push(v);
    });
    return values;
  }

  function sparklineSvg(series, label) {
    var values = metricValues(series);
    if (values.length < 2) return '<p class="empty">Not enough samples to draw a sparkline.</p>';
    var min = Math.min.apply(null, values);
    var max = Math.max.apply(null, values);
    var range = max - min;
    if (range === 0) range = 1;
    var points = values.map(function (v, i) {
      var x = (i / (values.length - 1)) * 100;
      var y = 27 - ((v - min) / range) * 24;
      return x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
    return '<svg class="spark" viewBox="0 0 100 30" preserveAspectRatio="none" role="img" aria-label="' +
      esc(label) + ' sparkline, ' + values.length + ' samples">' +
      '<polyline fill="none" stroke="#ff6b35" stroke-width="1.6" points="' + points + '"/></svg>';
  }

  function friendlyMetricLabel(key) {
    if (key === 'disk-root') return 'Root disk usage (%)';
    if (key === 'load1') return 'Load average (1 min)';
    return String(key);
  }

  function fmtMetricValue(key, value) {
    if (!isFinite(value)) return '—';
    var rounded = Math.round(value * 100) / 100;
    if (String(key).indexOf('disk') !== -1) return String(Math.round(rounded)) + '%';
    return String(rounded);
  }

  /* ---------------- elements & state ---------------- */

  var els = {
    connStatus: $('connStatus'), profileInfo: $('profileInfo'),
    tokenBtn: $('tokenBtn'), refreshBtn: $('refreshBtn'),
    viewTitle: $('viewTitle'), viewSubtitle: $('viewSubtitle'),
    lastUpdated: $('lastUpdated'), demoBanner: $('demoBanner'),
    apiError: $('apiError'), apiErrorText: $('apiErrorText'),
    notice: $('notice'), noticeText: $('noticeText'), noticeClose: $('noticeClose'),
    statHosts: $('statHosts'), statHostsSub: $('statHostsSub'),
    statServices: $('statServices'), statServicesSub: $('statServicesSub'),
    statIncidents: $('statIncidents'), statIncidentsSub: $('statIncidentsSub'),
    statJobs: $('statJobs'), statJobsSub: $('statJobsSub'),
    hostsGrid: $('hostsGrid'), incidentsList: $('incidentsList'),
    metricsGrid: $('metricsGrid'), recentJobsBody: $('recentJobsBody'),
    appsBody: $('appsBody'), deployForm: $('deployForm'),
    deployName: $('deployName'), deployPort: $('deployPort'),
    deploySubdomain: $('deploySubdomain'), deployImage: $('deployImage'),
    deployResult: $('deployResult'), deployLogWrap: $('deployLogWrap'), deployLog: $('deployLog'),
    agentsBody: $('agentsBody'), runJobForm: $('runJobForm'),
    runModuleSelect: $('runModuleSelect'), runJobResult: $('runJobResult'),
    jobsBody: $('jobsBody'), jobLogMeta: $('jobLogMeta'), jobLog: $('jobLog'),
    jobLogError: $('jobLogError'), refreshLogBtn: $('refreshLogBtn'),
    payloadsGrid: $('payloadsGrid'),
    fwLoaded: $('fwLoaded'), fwSsh: $('fwSsh'), fwNbd: $('fwNbd'),
    applyFirewallBtn: $('applyFirewallBtn'), firewallResult: $('firewallResult'),
    kernelsBody: $('kernelsBody'), kernelsResult: $('kernelsResult'),
    buildServerBtn: $('buildServerBtn'), serverResult: $('serverResult'),
    freetiersGrid: $('freetiersGrid'),
    auditList: $('auditList'), workflowsBody: $('workflowsBody'),
    tokenModal: $('tokenModal'), tokenForm: $('tokenForm'),
    tokenInput: $('tokenInput'), tokenError: $('tokenError'), tokenCancel: $('tokenCancel'),
    runModal: $('runModal'), runTitle: $('runTitle'), runBody: $('runBody'),
    runTypeWrap: $('runTypeWrap'), runTypeLabel: $('runTypeLabel'),
    runTypeInput: $('runTypeInput'), runTypeHint: $('runTypeHint'),
    runError: $('runError'), runCancel: $('runCancel'),
    runContinue: $('runContinue'), runConfirmBtn: $('runConfirmBtn')
  };

  var token = storageGet('hl_token') || '';
  var demo = false;
  var authBlocked = false;
  var statusData = null;
  var lastData = null;
  var healthData = null;
  var selectedJobId = null;
  var jobPollTimer = null;
  var jobFetching = false;
  var fetchedJobs = {};
  var pendingRun = null;
  var lastFocus = null;
  var noticeTimer = null;

  /* ---------------- API client ---------------- */

  function api(path, options) {
    options = options || {};
    var headers = {};
    if (token) headers['Authorization'] = 'Bearer ' + token;
    if (options.body) headers['Content-Type'] = 'application/json';
    var init = { method: options.method || 'GET', headers: headers };
    if (options.body) init.body = options.body;
    return fetch(path, init).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
        if (res.status === 401) {
          openTokenModal('The API returned 401 Unauthorized.');
          var err401 = new Error('Unauthorized (401) — check the access token.');
          err401.status = 401;
          throw err401;
        }
        if (!res.ok) {
          var msg = (data && (data.error || data.message || data.detail)) ||
            ('Request failed with status ' + res.status);
          var err = new Error(String(msg));
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }

  /* ---------------- notices & errors (inline, never modal alerts) ---------------- */

  function showApiError(msg) {
    els.apiErrorText.textContent = msg;
    els.apiError.hidden = false;
  }
  function clearApiError() {
    els.apiError.hidden = true;
    els.apiErrorText.textContent = '';
  }

  function notice(msg, kind) {
    els.noticeText.textContent = msg;
    els.notice.className = 'notice ' + (kind === 'ok' || kind === 'bad' ? kind : '');
    els.notice.hidden = false;
    if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = null; }
    if (kind === 'ok') {
      noticeTimer = setTimeout(function () { els.notice.hidden = true; }, 9000);
    }
  }

  function setResult(el, msg, ok) {
    if (!el) return;
    el.textContent = msg;
    el.className = 'result-text ' + (ok ? 'ok-text' : 'bad-text');
  }
  function clearResult(el) {
    if (!el) return;
    el.textContent = '';
    el.className = 'result-text';
  }

  /* ---------------- demo / connection state ---------------- */

  function enterDemo() {
    demo = true;
    els.demoBanner.hidden = false;
    els.connStatus.textContent = 'Demo data';
    els.profileInfo.textContent = 'Control API unreachable — showing sample data. Polling continues.';
    clearApiError();
    renderAll(DEMO_STATUS);
  }

  function updateConnConnected() {
    els.connStatus.textContent = 'Connected';
    var profile = (healthData && healthData.profile) || '—';
    var uptime = fmtUptime(healthData && healthData.uptime);
    els.profileInfo.textContent = 'Profile: ' + profile + ' · Uptime: ' + uptime;
  }

  function refreshStatus(manual) {
    if (authBlocked && !manual) return Promise.resolve();
    clearApiError();
    return api('/api/health').then(function (health) {
      if (health && health.ok === false) throw new Error('Health check returned ok:false');
      healthData = health || {};
      demo = false;
      authBlocked = false;
      els.demoBanner.hidden = true;
      updateConnConnected();
      return api('/api/status').then(function (data) {
        statusData = data || {};
        renderAll(statusData);
      }).catch(function (err) {
        if (err && err.status === 401) { authBlocked = true; enterDemo(); return; }
        if (!statusData) renderAll({});
        els.connStatus.textContent = 'Connected — status error';
        showApiError('Status request failed: ' + (err && err.message ? err.message : 'unknown error') + '. Showing the last good data if available.');
      });
    }).catch(function (err) {
      if (err && err.status === 401) authBlocked = true;
      enterDemo();
    });
  }

  /* ---------------- rendering ---------------- */

  function asArray(v) { return Array.isArray(v) ? v : []; }

  function sortedJobs(data) {
    return asArray(data && data.jobs).slice().sort(function (a, b) {
      var ta = parseTimeMs(a && a.startedAt);
      var tb = parseTimeMs(b && b.startedAt);
      if (isNaN(ta)) ta = 0;
      if (isNaN(tb)) tb = 0;
      return tb - ta;
    });
  }

  function jobIdOf(job) {
    if (!job) return '';
    var id = job.id !== undefined ? job.id : job.jobId;
    return id === null || id === undefined ? '' : String(id);
  }

  function findJob(id) {
    var wanted = String(id);
    if (fetchedJobs[wanted]) return fetchedJobs[wanted];
    var lists = [];
    if (lastData && lastData.jobs) lists.push(lastData.jobs);
    lists.push(DEMO_STATUS.jobs);
    for (var i = 0; i < lists.length; i++) {
      for (var j = 0; j < lists[i].length; j++) {
        if (jobIdOf(lists[i][j]) === wanted) return lists[i][j];
      }
    }
    return null;
  }

  function isTerminalState(state) {
    if (state === null || state === undefined) return false;
    return TERMINAL_JOB_STATES.indexOf(String(state).toLowerCase()) !== -1;
  }

  function renderStats(data) {
    var hosts = asArray(data.hosts);
    var incidents = asArray(data.incidents).filter(function (inc) {
      var s = String((inc && inc.state) || '').toLowerCase();
      return s !== 'closed' && s !== 'resolved';
    });
    var serviceTotal = 0;
    var serviceUp = 0;
    hosts.forEach(function (h) {
      asArray(h && h.services).forEach(function (svc) {
        serviceTotal++;
        if (pillClass(svc && svc.status) === 'up') serviceUp++;
      });
    });
    var running = sortedJobs(data).filter(function (job) {
      return pillClass(job && job.state) === 'running';
    }).length;

    els.statHosts.textContent = String(hosts.length);
    els.statHostsSub.textContent = serviceTotal + ' services across ' + hosts.length + ' host' + (hosts.length === 1 ? '' : 's');
    els.statServices.textContent = serviceUp + ' / ' + serviceTotal;
    els.statServicesSub.textContent = serviceTotal ? 'reported up across all hosts' : 'no services reported';
    els.statIncidents.textContent = String(incidents.length);
    els.statIncidentsSub.textContent = incidents.length ? 'needs attention — see list below' : 'nothing open';
    els.statJobs.textContent = String(running);
    els.statJobsSub.textContent = sortedJobs(data).length + ' jobs reported in total';
  }

  function renderHosts(data) {
    var hosts = asArray(data.hosts);
    if (!hosts.length) {
      els.hostsGrid.innerHTML = '<p class="empty">No hosts reported by the control API.</p>';
      return;
    }
    els.hostsGrid.innerHTML = hosts.map(function (host) {
      var services = asArray(host.services).map(function (svc) {
        var detail = (svc && (svc.detail || svc.message)) ?
          '<span class="service-detail">' + esc(svc.detail || svc.message) + '</span>' : '';
        var checked = (svc && svc.lastChecked) ?
          '<span class="service-detail">checked ' + esc(fmtDateTime(svc.lastChecked)) + '</span>' : '';
        return '<li><span><span class="service-name">' + esc(svc.name || 'service') + '</span>' + detail + checked +
          '</span>' + pillHtml(svc.status) + '</li>';
      }).join('');
      var rel = fmtRelative(host.lastSeen);
      return '<article class="card" aria-label="Host ' + esc(host.hostname || 'unknown') + '">' +
        '<h3><span>' + esc(host.hostname || 'unknown-host') + '</span>' +
        (host.role ? '<span class="pill unknown">' + esc(capitalize(host.role)) + '</span>' : '') + '</h3>' +
        '<p class="card-sub">Last seen ' + esc(fmtDateTime(host.lastSeen)) +
        (rel ? ' (' + esc(rel) + ')' : '') + '</p>' +
        (services ? '<ul class="service-list">' + services + '</ul>'
                  : '<p class="empty">No services reported for this host.</p>') +
        '</article>';
    }).join('');
  }

  function renderIncidents(data) {
    var incidents = asArray(data.incidents);
    if (!incidents.length) {
      els.incidentsList.innerHTML = '<li><span class="dim">No open incidents reported.</span></li>';
      return;
    }
    els.incidentsList.innerHTML = incidents.map(function (inc) {
      return '<li><div class="row-top"><strong>' + esc(inc.service || 'service') + '</strong>' +
        pillHtml(inc.state || 'open', inc.state || 'Open') + '</div>' +
        (inc.message ? '<p>' + esc(inc.message) + '</p>' : '') +
        '<p class="dim small">Opened ' + esc(fmtDateTime(inc.openedAt)) +
        (fmtRelative(inc.openedAt) ? ' (' + esc(fmtRelative(inc.openedAt)) + ')' : '') + '</p></li>';
    }).join('');
  }

  function renderMetrics(data) {
    var metrics = (data.metrics && typeof data.metrics === 'object') ? data.metrics : {};
    var keys = Object.keys(metrics).filter(function (k) { return Array.isArray(metrics[k]); });
    if (!keys.length) {
      els.metricsGrid.innerHTML = '<p class="empty">No metric series reported by the control API.</p>';
      return;
    }
    els.metricsGrid.innerHTML = '<div class="grid cards-grid">' + keys.map(function (key) {
      var series = metrics[key];
      var values = metricValues(series);
      var last = values.length ? values[values.length - 1] : NaN;
      var lastPoint = series.length ? series[series.length - 1] : null;
      var lastTs = (lastPoint && typeof lastPoint === 'object') ? lastPoint.ts : null;
      var min = values.length ? Math.min.apply(null, values) : NaN;
      var max = values.length ? Math.max.apply(null, values) : NaN;
      var label = friendlyMetricLabel(key);
      return '<article class="card" aria-label="Metric ' + esc(label) + '">' +
        '<h3>' + esc(label) + '</h3>' +
        '<div class="metric-value">' + esc(fmtMetricValue(key, last)) + '</div>' +
        sparklineSvg(series, label) +
        '<p class="metric-caption">min ' + esc(fmtMetricValue(key, min)) + ' · max ' +
        esc(fmtMetricValue(key, max)) + ' · ' + values.length + ' samples' +
        (lastTs ? ' · last ' + esc(fmtDateTime(lastTs)) : '') + '</p></article>';
    }).join('') + '</div>';
  }

  function jobRowHtml(job) {
    var id = jobIdOf(job);
    var selected = selectedJobId !== null && String(selectedJobId) === id ? ' class="selected"' : '';
    return '<tr' + selected + '>' +
      '<td class="mono" title="' + esc(id) + '">' + esc(shortId(id)) + '</td>' +
      '<td>' + esc(job.module || '—') + '</td>' +
      '<td>' + pillHtml(job.state) + '</td>' +
      '<td>' + esc(fmtDateTime(job.startedAt)) +
      (fmtRelative(job.startedAt) ? '<span class="detail">' + esc(fmtRelative(job.startedAt)) + '</span>' : '') + '</td>' +
      '<td><button type="button" class="btn btn-ghost btn-sm" data-job-log="' + esc(id) +
      '" aria-label="View log for job ' + esc(id) + ' (' + esc(job.module || 'job') + ')">View log</button></td></tr>';
  }

  function renderJobTables(data) {
    var jobs = sortedJobs(data);
    if (!jobs.length) {
      var empty = '<tr><td colspan="5"><span class="dim">No jobs reported by the control API.</span></td></tr>';
      els.recentJobsBody.innerHTML = empty;
      els.jobsBody.innerHTML = empty;
      return;
    }
    els.recentJobsBody.innerHTML = jobs.slice(0, 5).map(jobRowHtml).join('');
    els.jobsBody.innerHTML = jobs.map(jobRowHtml).join('');
  }

  function urlScheme(u) {
    var m = /^([a-z][a-z0-9+.-]*):/.exec(u);
    return m ? m[1].toLowerCase() : '';
  }

  function isHttpUrl(u) {
    var scheme = urlScheme(String(u || '').trim());
    return scheme === 'http' || scheme === 'https';
  }

  function safeHref(url) {
    var u = String(url || '').trim();
    if (isHttpUrl(u) || u.charAt(0) === '/' || u.charAt(0) === '#') return u;
    if (urlScheme(u)) return '#';
    return u;
  }

  function renderApps(data) {
    var apps = asArray(data.apps);
    if (!apps.length) {
      els.appsBody.innerHTML = '<tr><td colspan="5"><span class="dim">No apps reported by the control API.</span></td></tr>';
      return;
    }
    els.appsBody.innerHTML = apps.map(function (app) {
      var urlHtml;
      if (app.url) {
        var href = safeHref(app.url);
        var external = isHttpUrl(href);
        urlHtml = '<a href="' + esc(href) + '"' +
          (external ? ' target="_blank" rel="noopener noreferrer"' : '') + '>' + esc(app.url) + '</a>';
      } else {
        urlHtml = '<span class="dim">Not reported</span>';
      }
      return '<tr><td><strong>' + esc(app.name || 'app') + '</strong></td>' +
        '<td>' + urlHtml + '</td>' +
        '<td>' + pillHtml(app.status) + '</td>' +
        '<td class="mono">' + esc(app.image || '—') + '</td>' +
        '<td>' + esc(fmtDateTime(app.updatedAt)) + '</td></tr>';
    }).join('');
  }

  function renderAgents(data) {
    var agents = data.agents;
    if (!Array.isArray(agents) || !agents.length) {
      els.agentsBody.innerHTML = '<tr><td colspan="3"><span class="dim">Not reported by the control API.</span></td></tr>';
      return;
    }
    els.agentsBody.innerHTML = agents.map(function (agent) {
      var health;
      if (typeof agent.healthy === 'boolean') health = pillHtml(agent.healthy, agent.healthy ? 'Healthy' : 'Unhealthy');
      else health = pillHtml(agent.status !== undefined ? agent.status : agent.health);
      return '<tr><td><strong>' + esc(agent.name || 'provider') + '</strong></td>' +
        '<td>' + health + '</td>' +
        '<td>' + esc(agent.detail || agent.message || '—') + '</td></tr>';
    }).join('');
  }

  function renderPayloads(data) {
    var payloads = asArray(data.payloads);
    if (!payloads.length) {
      els.payloadsGrid.innerHTML = '<p class="empty">No payloads reported by the control API.</p>';
      return;
    }
    els.payloadsGrid.innerHTML = payloads.map(function (p) {
      var download = p.downloadUrl ?
        '<a class="btn btn-primary btn-block" href="' + esc(safeHref(p.downloadUrl)) + '">Download ELF</a>' :
        '<span class="dim">No download URL reported</span>';
      return '<article class="card" aria-label="Payload ' + esc(p.name || 'payload') + '">' +
        '<h3><span>' + esc(p.name || 'payload') + '</span>' +
        (p.version ? pillHtml('up', 'v' + p.version) : '') + '</h3>' +
        (p.id ? '<p class="card-sub mono">id: ' + esc(p.id) + '</p>' : '') +
        '<p class="small"><span class="dim">SHA-256:</span> <span class="mono" title="' +
        esc(p.sha256 || '') + '">' + esc(shortHash(p.sha256)) + '</span></p>' +
        '<div style="margin-top:12px;">' + download + '</div></article>';
    }).join('');
  }

  function renderFirewall(data) {
    var fw = data.firewall;
    if (!fw || typeof fw !== 'object') {
      els.fwLoaded.innerHTML = pillHtml(null, 'Not reported');
      els.fwSsh.innerHTML = pillHtml(null, 'Not reported');
      els.fwNbd.innerHTML = '<span class="dim">Not reported by the control API.</span>';
      return;
    }
    els.fwLoaded.innerHTML = typeof fw.loaded === 'boolean'
      ? pillHtml(fw.loaded, fw.loaded ? 'Loaded' : 'Not loaded')
      : pillHtml(fw.loaded);
    els.fwSsh.innerHTML = typeof fw.sshRateLimited === 'boolean'
      ? pillHtml(fw.sshRateLimited, fw.sshRateLimited ? 'Rate-limited' : 'Not rate-limited')
      : pillHtml(fw.sshRateLimited);
    var ips = Array.isArray(fw.nbdAllowed) ? fw.nbdAllowed : [];
    els.fwNbd.innerHTML = ips.length ?
      '<div class="chip-row">' + ips.map(function (ip) {
        return '<span class="chip">' + esc(ip) + '</span>';
      }).join('') + '</div>' :
      '<span class="dim">No PS5 / NBD addresses reported.</span>';
  }

  function renderKernels(data) {
    var kernels = asArray(data.kernels);
    if (!kernels.length) {
      els.kernelsBody.innerHTML = '<tr><td colspan="6"><span class="dim">No artifacts reported by the control API.</span></td></tr>';
      return;
    }
    els.kernelsBody.innerHTML = kernels.map(function (k) {
      var target = k.target ? String(k.target) : '';
      var btnLabel = target === 'ps5' ? 'Build PS5 kernel' : (target === 'pc' ? 'Build PC kernel' : 'Build kernel');
      return '<tr><td><strong>' + esc(k.name || 'artifact') + '</strong></td>' +
        '<td>' + (target ? '<span class="pill unknown">' + esc(capitalize(target)) + '</span>' : '<span class="dim">—</span>') + '</td>' +
        '<td class="mono" title="' + esc(k.sha256 || '') + '">' + esc(shortHash(k.sha256)) + '</td>' +
        '<td>' + esc(fmtDateTime(k.builtAt)) + '</td>' +
        '<td>' + esc(fmtSize(k.size)) + '</td>' +
        '<td><button type="button" class="btn btn-sm" data-build-target="' + esc(target) +
        '" aria-label="' + esc(btnLabel) + ' for ' + esc(k.name || 'artifact') + '">' + esc(btnLabel) + '</button></td></tr>';
    }).join('');
  }

  function ftBool(value) {
    if (typeof value === 'boolean') return value;
    if (value && typeof value === 'object') {
      if (typeof value.configured === 'boolean') return value.configured;
      if (typeof value.ok === 'boolean') return value.ok;
      if (typeof value.enabled === 'boolean') return value.enabled;
    }
    return undefined;
  }

  function renderFreetiers(data) {
    var ft = data.freetiers;
    if (!ft || typeof ft !== 'object') {
      els.freetiersGrid.innerHTML = '<p class="empty">Not reported by the control API.</p>';
      return;
    }
    function ftValue(keys) {
      for (var i = 0; i < keys.length; i++) {
        var v = ftBool(ft[keys[i]]);
        if (v !== undefined) return v;
      }
      return undefined;
    }
    var defs = [
      { label: 'Cloudflare Tunnel', keys: ['cloudflareTunnel', 'cloudflare', 'tunnel'], desc: 'Publishes lab services without opening inbound ports on the host.' },
      { label: 'Cloudflare Workers', keys: ['cloudflareWorkers', 'workers', 'cloudflare'], desc: 'Edge functions for lightweight webhooks and routing.' },
      { label: 'Upstash Redis', keys: ['upstashRedis', 'redis', 'upstash'], desc: 'Managed Redis for queues, caches and rate-limit counters.' },
      { label: 'Upstash QStash', keys: ['qstash', 'upstashQstash'], desc: 'Serverless message queue for scheduled and chained jobs.' },
      { label: 'Convex', keys: ['convex'], desc: 'Self-hosted Convex engine holding homelab state and heartbeats.' }
    ];
    var known = {};
    defs.forEach(function (d) { d.keys.forEach(function (k) { known[k] = true; }); });
    var cards = defs.map(function (d) {
      var v = ftValue(d.keys);
      var pill = v === true ? pillHtml(true, 'Configured')
        : (v === false ? pillHtml(false, 'Missing') : pillHtml(null, 'Not reported'));
      return '<article class="card" aria-label="' + esc(d.label) + '">' +
        '<h3><span>' + esc(d.label) + '</span>' + pill + '</h3>' +
        '<p class="card-sub" style="margin-top:0;">' + esc(d.desc) + '</p></article>';
    });
    Object.keys(ft).forEach(function (key) {
      if (known[key]) return;
      var v = ftBool(ft[key]);
      if (v === undefined) return;
      cards.push('<article class="card" aria-label="' + esc(key) + '">' +
        '<h3><span>' + esc(capitalize(key)) + '</span>' +
        pillHtml(v, v ? 'Configured' : 'Missing') + '</h3>' +
        '<p class="card-sub" style="margin-top:0;">Reported by the control API.</p></article>');
    });
    els.freetiersGrid.innerHTML = cards.join('');
  }

  function renderAudit(data) {
    var entries = asArray(data.audit);
    if (!entries.length) {
      els.auditList.innerHTML = '<li><span class="dim">Not reported by the control API.</span></li>';
      return;
    }
    els.auditList.innerHTML = entries.map(function (entry) {
      return '<li><div class="row-top"><strong>' + esc(entry.action || 'event') + '</strong>' +
        '<span class="dim small">' + esc(fmtDateTime(entry.ts)) + '</span></div>' +
        (entry.detail ? '<p>' + esc(entry.detail) + '</p>' : '') +
        '<p class="dim small">Actor: ' + esc(entry.actor || '—') + '</p></li>';
    }).join('');
  }

  function renderWorkflows(data) {
    var workflows = asArray(data.workflows);
    if (!workflows.length) {
      els.workflowsBody.innerHTML = '<tr><td colspan="5"><span class="dim">Not reported by the control API.</span></td></tr>';
      return;
    }
    els.workflowsBody.innerHTML = workflows.map(function (w) {
      var enabled = typeof w.enabled === 'boolean'
        ? pillHtml(w.enabled, w.enabled ? 'Enabled' : 'Disabled')
        : pillHtml(w.enabled);
      return '<tr><td><strong>' + esc(w.name || 'workflow') + '</strong></td>' +
        '<td class="mono">' + esc(w.schedule || '—') + '</td>' +
        '<td>' + enabled + '</td>' +
        '<td>' + esc(fmtDateTime(w.lastRun)) + '</td>' +
        '<td>' + pillHtml(w.lastStatus) + '</td></tr>';
    }).join('');
  }

  function renderAll(data) {
    if (!data || typeof data !== 'object') data = {};
    lastData = data;
    renderStats(data);
    renderHosts(data);
    renderIncidents(data);
    renderMetrics(data);
    renderJobTables(data);
    renderApps(data);
    renderAgents(data);
    renderPayloads(data);
    renderFirewall(data);
    renderKernels(data);
    renderFreetiers(data);
    renderAudit(data);
    renderWorkflows(data);
    els.lastUpdated.textContent = 'Updated ' + new Date().toLocaleTimeString() + (demo ? ' (demo data)' : '');

    if (selectedJobId) {
      var job = null;
      asArray(data.jobs).forEach(function (j) { if (jobIdOf(j) === String(selectedJobId)) job = j; });
      if (job && isTerminalState(job.state)) stopJobPolling();
    }
  }

  /* ---------------- job log viewer & polling ---------------- */

  function extractTail(job) {
    if (!job) return '';
    var sources = [job.logTail, job.logTailLines, job.log, job.tail, job.output];
    for (var i = 0; i < sources.length; i++) {
      var v = sources[i];
      if (typeof v === 'string' && v) return v;
      if (Array.isArray(v) && v.length) return v.join('\n');
    }
    return '';
  }

  function setJobLog(job, tail) {
    var text = tail || '';
    els.jobLog.textContent = text || '(no log output yet)';
    els.jobLog.scrollTop = els.jobLog.scrollHeight;
    els.deployLog.textContent = text || '(no log output yet)';
    els.deployLog.scrollTop = els.deployLog.scrollHeight;
    if (job) {
      var id = jobIdOf(job);
      els.jobLogMeta.textContent = 'Job ' + id + ' · ' + (job.module || 'job') + ' · ' +
        (job.state || 'unknown') + ' · started ' + fmtDateTime(job.startedAt);
    }
  }

  function startJobPolling() {
    if (jobPollTimer) return;
    jobPollTimer = setInterval(function () {
      if (selectedJobId) fetchJob(selectedJobId);
    }, JOB_POLL_MS);
  }

  function stopJobPolling() {
    if (jobPollTimer) { clearInterval(jobPollTimer); jobPollTimer = null; }
  }

  function fetchJob(id) {
    var wanted = String(id);
    if (demo) {
      var demoJob = findJob(wanted);
      if (demoJob) {
        setJobLog(demoJob, extractTail(demoJob));
        if (isTerminalState(demoJob.state)) stopJobPolling();
      }
      return Promise.resolve();
    }
    if (jobFetching) return Promise.resolve();
    jobFetching = true;
    els.jobLogError.textContent = '';
    return api('/api/jobs/' + encodeURIComponent(wanted)).then(function (data) {
      var job = (data && data.job && typeof data.job === 'object') ? data.job : data;
      var known = findJob(wanted) || {};
      var merged = {};
      Object.keys(known).forEach(function (k) { merged[k] = known[k]; });
      if (job && typeof job === 'object') {
        Object.keys(job).forEach(function (k) { merged[k] = job[k]; });
      }
      if (!merged.id && !merged.jobId) merged.id = wanted;
      fetchedJobs[wanted] = merged;
      setJobLog(merged, extractTail(merged));
      if (lastData && Array.isArray(lastData.jobs)) {
        lastData.jobs = lastData.jobs.map(function (j) {
          return jobIdOf(j) === wanted ? merged : j;
        });
        renderJobTables(lastData);
      }
      var state = merged.state !== undefined ? merged.state : merged.status;
      if (isTerminalState(state)) stopJobPolling();
    }).catch(function (err) {
      if (err && err.status === 401) { stopJobPolling(); return; }
      els.jobLogError.textContent = 'Log request failed: ' + (err && err.message ? err.message : 'unknown error');
    }).then(function () {
      jobFetching = false;
    });
  }

  function selectJob(id, options) {
    options = options || {};
    selectedJobId = String(id);
    els.jobLogError.textContent = '';
    if (options.showDeployLog) els.deployLogWrap.hidden = false;
    var job = findJob(selectedJobId);
    if (job) setJobLog(job, extractTail(job));
    else {
      els.jobLogMeta.textContent = 'Job ' + selectedJobId + ' — loading log…';
      els.jobLog.textContent = 'Loading log…';
    }
    if (lastData) renderJobTables(lastData);
    stopJobPolling();
    fetchJob(selectedJobId);
    if (!job || !isTerminalState(job.state)) startJobPolling();
  }

  /* ---------------- job submission ---------------- */

  function submitJob(payload, resultEl) {
    if (demo) {
      var demoMsg = 'Demo mode — control API unreachable. Job not submitted.';
      setResult(resultEl, demoMsg, false);
      notice(demoMsg, 'bad');
      return Promise.resolve(null);
    }
    setResult(resultEl, 'Submitting ' + payload.module + ' job…', true);
    return api('/api/jobs', { method: 'POST', body: JSON.stringify(payload) }).then(function (data) {
      var jobId = data && (data.jobId || data.id || data.job_id);
      var idText = jobId ? String(jobId) : 'accepted (no id returned)';
      setResult(resultEl, 'Job ' + idText + ' submitted. Its live log is updating in Agents & Jobs.', true);
      notice('Job ' + idText + ' submitted (' + payload.module + ').', 'ok');
      if (jobId) {
        selectJob(String(jobId), { showDeployLog: resultEl === els.deployResult });
      }
      refreshStatus(false);
      return jobId || 'accepted';
    }).catch(function (err) {
      var msg = 'Job submission failed: ' + (err && err.message ? err.message : 'unknown error');
      setResult(resultEl, msg, false);
      notice(msg, 'bad');
      return null;
    });
  }

  /* ---------------- modals ---------------- */

  function showModal(backdrop) {
    lastFocus = document.activeElement;
    backdrop.hidden = false;
  }
  function hideModal(backdrop) {
    backdrop.hidden = true;
    if (lastFocus && typeof lastFocus.focus === 'function') {
      try { lastFocus.focus(); } catch (e) { /* element gone */ }
    }
    lastFocus = null;
  }

  function openTokenModal(reason) {
    if (!els.tokenModal.hidden) return;
    els.tokenError.textContent = reason || '';
    els.tokenInput.value = '';
    showModal(els.tokenModal);
    els.tokenInput.focus();
  }
  function closeTokenModal() { hideModal(els.tokenModal); }

  function openRunModal(cfg) {
    var moduleName = cfg.module;
    var highRisk = cfg.highRisk === true || HIGH_RISK_MODULES.indexOf(moduleName) !== -1;
    pendingRun = {
      module: moduleName,
      params: cfg.params || null,
      resultEl: cfg.resultEl || null,
      highRisk: highRisk
    };
    var info = MODULE_INFO[moduleName] || {};
    els.runTitle.textContent = (highRisk ? 'Confirm ' : 'Run ') + moduleName + ' job';
    var html = '<p class="modal-sub" style="margin-bottom:12px;">' + esc(info.desc || ('Runs the ' + moduleName + ' job.')) + '</p>';
    if (pendingRun.params) {
      html += '<p class="small"><span class="dim">Parameters that will be sent:</span></p>' +
        '<pre class="log" style="max-height:140px;">' + esc(JSON.stringify(pendingRun.params, null, 2)) + '</pre>';
    }
    if (info.risk) {
      html += '<div class="note-box' + (moduleName === 'server' ? ' danger' : '') + '" style="margin-top:12px;"><p>' +
        esc(info.risk) + '</p></div>';
    }
    els.runBody.innerHTML = html;
    els.runError.textContent = '';
    els.runTypeInput.value = '';
    els.runTypeWrap.hidden = true;
    els.runContinue.hidden = !highRisk;
    els.runConfirmBtn.hidden = highRisk;
    els.runConfirmBtn.disabled = !highRisk;
    els.runConfirmBtn.className = highRisk ? 'btn btn-danger' : 'btn btn-primary';
    els.runConfirmBtn.textContent = 'Run ' + moduleName + ' job';
    showModal(els.runModal);
    if (highRisk) els.runContinue.focus();
    else els.runConfirmBtn.focus();
  }

  function closeRunModal() {
    pendingRun = null;
    hideModal(els.runModal);
  }

  /* ---------------- views ---------------- */

  function showView(name) {
    if (!VIEW_INFO[name]) name = 'overview';
    var panels = document.querySelectorAll('[data-view-panel]');
    Array.prototype.forEach.call(panels, function (panel) {
      panel.hidden = panel.getAttribute('data-view-panel') !== name;
    });
    var buttons = document.querySelectorAll('.nav-btn');
    Array.prototype.forEach.call(buttons, function (btn) {
      if (btn.getAttribute('data-view') === name) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    els.viewTitle.textContent = VIEW_INFO[name].title;
    els.viewSubtitle.textContent = VIEW_INFO[name].subtitle;
    try { window.history.replaceState(null, '', '#' + name); } catch (e) { /* static-file context: hash routing unavailable */ }
  }

  /* ---------------- events ---------------- */

  function bindEvents() {
    Array.prototype.forEach.call(document.querySelectorAll('.nav-btn'), function (btn) {
      btn.addEventListener('click', function () { showView(btn.getAttribute('data-view')); });
    });

    els.refreshBtn.addEventListener('click', function () {
      authBlocked = false;
      refreshStatus(true);
    });

    els.tokenBtn.addEventListener('click', function () { openTokenModal(); });
    els.tokenCancel.addEventListener('click', closeTokenModal);
    els.tokenModal.addEventListener('click', function (e) {
      if (e.target === els.tokenModal) closeTokenModal();
    });
    els.tokenForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var value = els.tokenInput.value.trim();
      if (!value) {
        els.tokenError.textContent = 'Enter a token first — the field is empty.';
        els.tokenInput.focus();
        return;
      }
      token = value;
      storageSet('hl_token', value);
      closeTokenModal();
      authBlocked = false;
      notice('Access token saved on this device. Reconnecting…', 'ok');
      refreshStatus(true);
    });

    els.noticeClose.addEventListener('click', function () { els.notice.hidden = true; });

    document.addEventListener('click', function (e) {
      var logBtn = e.target && e.target.closest ? e.target.closest('[data-job-log]') : null;
      if (logBtn) {
        selectJob(logBtn.getAttribute('data-job-log'), {});
        showView('agents');
        return;
      }
      var buildBtn = e.target && e.target.closest ? e.target.closest('[data-build-target]') : null;
      if (buildBtn) {
        var target = buildBtn.getAttribute('data-build-target') || '';
        openRunModal({
          module: 'kernel',
          params: target ? { target: target } : null,
          resultEl: els.kernelsResult,
          highRisk: true
        });
      }
    });

    els.deployForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = els.deployName.value.trim();
      var portText = els.deployPort.value.trim();
      var subdomain = els.deploySubdomain.value.trim();
      var image = els.deployImage.value.trim();
      var port = Number(portText);
      if (!name || !portText || !subdomain || !image || !isFinite(port)) {
        setResult(els.deployResult, 'Fill in name, port, subdomain and image, then Deploy app again.', false);
        return;
      }
      var payload = {
        module: 'agent',
        params: { name: name, port: port, subdomain: subdomain, image: image }
      };
      submitJob(payload, els.deployResult);
    });

    els.runJobForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var moduleName = els.runModuleSelect.value;
      if (HIGH_RISK_MODULES.indexOf(moduleName) !== -1) {
        openRunModal({ module: moduleName, resultEl: els.runJobResult, highRisk: true });
        return;
      }
      submitJob({ module: moduleName }, els.runJobResult);
    });

    els.applyFirewallBtn.addEventListener('click', function () {
      submitJob({ module: 'firewall' }, els.firewallResult);
    });

    els.buildServerBtn.addEventListener('click', function () {
      openRunModal({ module: 'server', resultEl: els.serverResult, highRisk: true });
    });

    els.refreshLogBtn.addEventListener('click', function () {
      if (!selectedJobId) {
        els.jobLogError.textContent = 'Select a job first (View log), then refresh.';
        return;
      }
      fetchJob(selectedJobId);
    });

    els.runCancel.addEventListener('click', closeRunModal);
    els.runModal.addEventListener('click', function (e) {
      if (e.target === els.runModal) closeRunModal();
    });
    els.runContinue.addEventListener('click', function () {
      if (!pendingRun) return;
      var phrase = 'APPLY-' + pendingRun.module.toUpperCase();
      pendingRun.phrase = phrase;
      els.runTypeWrap.hidden = false;
      els.runContinue.hidden = true;
      els.runConfirmBtn.hidden = false;
      els.runConfirmBtn.disabled = els.runTypeInput.value !== phrase;
      els.runTypeLabel.textContent = 'Type ' + phrase + ' to confirm this ' + pendingRun.module + ' job';
      els.runTypeHint.textContent = 'Required phrase: ' + phrase + '. The run button stays disabled until the text matches exactly.';
      els.runTypeInput.focus();
    });
    els.runTypeInput.addEventListener('input', function () {
      if (!pendingRun) return;
      var phrase = pendingRun.phrase || ('APPLY-' + pendingRun.module.toUpperCase());
      els.runConfirmBtn.disabled = els.runTypeInput.value !== phrase;
    });
    els.runConfirmBtn.addEventListener('click', function () {
      if (!pendingRun) return;
      var current = pendingRun;
      if (current.highRisk) {
        var phrase = 'APPLY-' + current.module.toUpperCase();
        if (els.runTypeInput.value !== phrase) {
          els.runError.textContent = 'Type ' + phrase + ' exactly before running this job.';
          els.runTypeInput.focus();
          return;
        }
      }
      var payload = { module: current.module };
      if (current.params) payload.params = current.params;
      if (current.highRisk) payload.confirm = 'APPLY-' + current.module.toUpperCase();
      closeRunModal();
      submitJob(payload, current.resultEl);
    });

    document.addEventListener('keydown', function (e) {
      var open = null;
      if (!els.tokenModal.hidden) open = els.tokenModal;
      else if (!els.runModal.hidden) open = els.runModal;
      if (!open) return;
      if (e.key === 'Escape') {
        if (open === els.tokenModal) closeTokenModal();
        else closeRunModal();
        return;
      }
      if (e.key !== 'Tab') return;
      var focusables = Array.prototype.slice.call(
        open.querySelectorAll('button:not([disabled]), input, select, a[href]')
      ).filter(function (el) { return el.getClientRects().length > 0; });
      if (!focusables.length) return;
      var first = focusables[0];
      var last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    });
  }

  /* ---------------- init ---------------- */

  function init() {
    bindEvents();
    var hash = (window.location.hash || '').replace('#', '');
    showView(VIEW_INFO[hash] ? hash : 'overview');
    refreshStatus(true);
    setInterval(function () { refreshStatus(false); }, STATUS_POLL_MS);
  }

  init();
})();
