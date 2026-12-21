const app = document.getElementById('app');
let csrfToken = '';
let currentUser = null;
let currentView = 'dashboard';
let authMode = 'login';
let activeChallenge = null;
let otpPurpose = '';
let lastRegistration = null;
let customerQuery = '';
let platformCustomerTenant = '';
let platformCustomerQuery = '';
let platformCustomerIncludeArchived = false;
let voucherStatusFilter = '';
let auditSearchFilter = '';
let portalPollTimer = null;
const isSuperAdminPath = location.pathname === '/super-admin' || location.pathname === '/super-admin/';
let pathPortalSlug = (() => { const m = location.pathname.match(/^\/portal\/([^/]+)/); return m ? decodeURIComponent(m[1]) : ''; })();

const esc = (v='') => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const csvCell = v => { const s = String(v ?? ''); const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s; return '"' + safe.replace(/"/g, '""') + '"'; };
const money = n => 'UGX ' + Number(n || 0).toLocaleString('en-UG');
const fmtDate = v => v ? new Date(v).toLocaleString() : '—';
const initials = name => (name || 'R').split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase();
const logo = (extra='') => `<img class="ris-logo ${extra}" src="/assets/ris-logo.png" alt="RIS Reliable Internet Solutions">`;

async function refreshCsrf(){ const r=await fetch('/api/csrf',{credentials:'same-origin'}); const j=await r.json(); csrfToken=j.csrf_token; }
async function api(path, method='GET', body=null){
  const opts={method,credentials:'same-origin',headers:{'Accept':'application/json'}};
  if(body!==null){opts.headers['Content-Type']='application/json';opts.body=JSON.stringify(body)}
  if(!['GET','HEAD','OPTIONS'].includes(method)) opts.headers['X-CSRF-Token']=csrfToken;
  const response=await fetch(path,opts); let data={};
  try{data=await response.json()}catch(e){data={message:'Server returned an unreadable response.'}}
  if(!response.ok || data.success===false) throw new Error(data.message || `Request failed (${response.status})`);
  return data;
}
function notice(message,type='info'){return `<div class="notice ${type}" role="status">${esc(message)}</div>`}
const fmtBytes = b => { const n = Number(b || 0); if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB'; if (n >= 1048576) return (n / 1048576).toFixed(2) + ' MB'; if (n >= 1024) return (n / 1024).toFixed(1) + ' KB'; return n + ' B'; };
const fmtDuration = s => { const n = Math.max(0, Math.floor(Number(s || 0))); const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), sec = n % 60; return `${h}h ${m}m ${sec}s`; };
function ensureToastStack(){ let st = document.getElementById('risToastStack'); if (!st) { st = document.createElement('div'); st.id = 'risToastStack'; st.className = 'ris-toast-stack'; st.setAttribute('aria-live','polite'); document.body.appendChild(st); } return st; }
function showToast(message, type='info', duration=4500){
  const st = ensureToastStack();
  const el = document.createElement('div');
  el.className = `ris-toast ${type}`;
  el.innerHTML = `<span>${esc(message)}</span><button type="button" class="ris-toast-close" aria-label="Dismiss">×</button>`;
  el.querySelector('.ris-toast-close').addEventListener('click', () => el.remove());
  st.appendChild(el);
  if (duration > 0) setTimeout(() => { if (el.isConnected) el.remove(); }, duration);
}
function closeActiveModal(){ document.getElementById('risModalBackdrop')?.remove(); }
function openModalBase(title, bodyHtml, footHtml=''){
  closeActiveModal();
  const wrap = document.createElement('div');
  wrap.id = 'risModalBackdrop';
  wrap.className = 'ris-modal-backdrop';
  wrap.innerHTML = `<div class="ris-modal" role="dialog" aria-modal="true"><div class="ris-modal-head"><h3>${esc(title)}</h3><button type="button" class="ris-modal-close" data-modal-close aria-label="Close">×</button></div><div class="ris-modal-body">${bodyHtml}</div>${footHtml ? `<div class="ris-modal-foot">${footHtml}</div>` : ''}</div>`;
  wrap.addEventListener('click', ev => { if (ev.target === wrap || ev.target.closest('[data-modal-close]')) closeActiveModal(); });
  document.body.appendChild(wrap);
  return wrap;
}
function openInfoModal(title, html){
  return openModalBase(title, html, '<button type="button" class="btn btn-light" data-modal-close>Close</button>');
}
function openConfirmModal(title, message, confirmLabel='Confirm', danger=false){
  return new Promise(resolve => {
    let settled = false;
    const done = val => { if (settled) return; settled = true; closeActiveModal(); resolve(val); };
    const wrap = openModalBase(
      title,
      `<p style="margin:0;white-space:pre-line">${esc(message)}</p>`,
      `<button type="button" class="btn btn-light" data-confirm-no>Cancel</button><button type="button" class="btn ${danger?'btn-danger':'btn-primary'}" data-confirm-yes>${esc(confirmLabel)}</button>`
    );
    wrap.addEventListener('click', ev => { if (ev.target === wrap || ev.target.closest('[data-modal-close]') || ev.target.closest('[data-confirm-no]')) done(false); });
    wrap.querySelector('[data-confirm-yes]').addEventListener('click', () => done(true));
  });
}
function openFormModal(title, fields, submitLabel='Save'){
  return new Promise(resolve => {
    let settled = false;
    const done = val => { if (settled) return; settled = true; closeActiveModal(); resolve(val); };
    const fieldsHtml = fields.map(f => {
      const id = 'mf_' + esc(f.name);
      const req = f.required ? 'required' : '';
      const val = f.value ?? '';
      let input = '';
      if (f.type === 'select') {
        const opts = (f.options || []).map(o => {
          const ov = typeof o === 'object' ? o.value : o;
          const ol = typeof o === 'object' ? o.label : o;
          return `<option value="${esc(ov)}" ${String(ov)===String(val)?'selected':''}>${esc(ol)}</option>`;
        }).join('');
        input = `<select id="${id}" name="${esc(f.name)}" ${req}>${opts}</select>`;
      } else if (f.type === 'textarea') {
        input = `<textarea id="${id}" name="${esc(f.name)}" rows="${Number(f.rows||3)}" placeholder="${esc(f.placeholder||'')}" ${req}>${esc(val)}</textarea>`;
      } else {
        const attrs = [];
        if (f.min !== undefined) attrs.push(`min="${esc(f.min)}"`);
        if (f.max !== undefined) attrs.push(`max="${esc(f.max)}"`);
        if (f.step !== undefined) attrs.push(`step="${esc(f.step)}"`);
        if (f.minlength !== undefined) attrs.push(`minlength="${esc(f.minlength)}"`);
        if (f.placeholder) attrs.push(`placeholder="${esc(f.placeholder)}"`);
        input = `<input id="${id}" name="${esc(f.name)}" type="${esc(f.type||'text')}" value="${esc(val)}" ${attrs.join(' ')} ${req}>`;
      }
      return `<div class="field"><label for="${id}">${esc(f.label)}</label>${input}${f.hint ? `<small>${esc(f.hint)}</small>` : ''}</div>`;
    }).join('');
    const wrap = openModalBase(
      title,
      `<form id="risDynamicModalForm">${fieldsHtml}<div class="form-actions"><button type="button" class="btn btn-light" data-modal-cancel>Cancel</button><button type="submit" class="btn btn-primary">${esc(submitLabel)}</button></div></form>`
    );
    wrap.addEventListener('click', ev => { if (ev.target === wrap || ev.target.closest('[data-modal-close]') || ev.target.closest('[data-modal-cancel]')) done(null); });
    wrap.querySelector('#risDynamicModalForm').addEventListener('submit', ev => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      done(Object.fromEntries(fd.entries()));
    });
    wrap.querySelector('input,select,textarea')?.focus();
  });
}
function stopPortalPoll(){ if (portalPollTimer) { clearInterval(portalPollTimer); portalPollTimer = null; } }
function portalLoginMeta(){
  const q = new URLSearchParams(location.search);
  return {
    loginUrl: q.get('link-login-only') || q.get('link-login') || q.get('login_url') || '',
    dst: q.get('dst') || q.get('link-orig') || ''
  };
}
function renderHotspotSuccess(titleMsg, expiresAt, creds, meta={}){
  const loginMeta = meta.loginUrl ? meta : portalLoginMeta();
  const safeLoginUrl = loginMeta.loginUrl && /^https?:\/\//i.test(loginMeta.loginUrl) ? loginMeta.loginUrl : '';
  const credsHtml = creds ? `<div class="creds-box"><div class="creds-row"><span>Username</span><div><code>${esc(creds.username)}</code> <button type="button" class="btn btn-light btn-small" data-action="copy-text" data-text="${esc(creds.username)}">Copy</button></div></div><div class="creds-row"><span>Password</span><div><code>${esc(creds.password)}</code> <button type="button" class="btn btn-light btn-small" data-action="copy-text" data-text="${esc(creds.password)}">Copy</button></div></div>${creds.provision_status?`<small class="footer-note" style="margin:0">Provisioning: ${statusBadge(creds.provision_status)}</small>`:''}</div>${safeLoginUrl?`<form method="POST" action="${esc(safeLoginUrl)}" style="margin-top:10px"><input type="hidden" name="username" value="${esc(creds.username)}"><input type="hidden" name="password" value="${esc(creds.password)}">${loginMeta.dst?`<input type="hidden" name="dst" value="${esc(loginMeta.dst)}">`:''}<button type="submit" class="btn btn-primary btn-block">Connect to Wi-Fi Now →</button></form>`:''}` : '';
  return notice(titleMsg + (expiresAt ? ' Access expires: ' + fmtDate(expiresAt) : ''), 'success') + credsHtml;
}

function renderLanding(){
 app.innerHTML = `
 <div class="site-shell ris-public">
  <header class="site-header ris-header">
   <a class="site-brand" href="/" data-home aria-label="RIS home">${logo('site-logo')}<span class="brand-wordmark">Reliable Internet Solutions</span></a>
   <nav class="site-nav" aria-label="Main navigation"><a href="#platform">Platform</a><a href="#capabilities">Capabilities</a><a href="#workflow">How it works</a><a href="#security">Trust & security</a></nav>
   <div class="site-actions"><button class="btn btn-quiet" data-open-auth="customer">Customer portal</button><button class="btn btn-quiet" data-open-auth="login">Sign in</button><button class="btn btn-primary" data-open-auth="isp">Create workspace <span>↗</span></button></div>
   <button class="site-mobile-menu" data-action="public-menu" aria-label="Open navigation">☰</button>
  </header>
  <main>
   <section class="ris-hero">
    <div class="ris-hero-grid"></div><div class="ris-hero-inner">
     <div class="ris-hero-copy">
      <div class="eyebrow"><span class="pulse-dot"></span> THE OPERATING PLATFORM FOR INTERNET PROVIDERS</div>
      <h1>Your network.<br><em>One clear view.</em></h1>
      <p class="hero-lede">Run your ISP from one secure workspace. Bring subscribers, billing, payments, network equipment and teams into a single connected operation.</p>
      <div class="hero-actions"><button class="btn btn-primary btn-large" data-open-auth="isp">Create your ISP workspace <span>↗</span></button><button class="btn btn-outline btn-large" data-open-auth="login">Sign in to RIS <span>→</span></button></div>
      <div class="ris-hero-meta"><span><i></i> Multi-tenant by design</span><span><i></i> Built for growing ISPs</span><span><i></i> One workspace per provider</span></div>
     </div>
     <div class="ris-hero-art" aria-label="Illustrative RIS operations dashboard">
      <div class="ris-orbit orbit-a"></div><div class="ris-orbit orbit-b"></div>
      <div class="ris-dashboard-card">
       <div class="ris-dash-top"><div class="ris-dash-brand">${logo('dash-logo')}<span><b>Operations overview</b><small>YOUR ISP WORKSPACE</small></span></div><span class="dash-live"><i></i> SYSTEM ONLINE</span></div>
       <div class="ris-dash-content"><div class="ris-dash-greeting"><div><small>WORKSPACE OVERVIEW</small><h3>Your business, at a glance.</h3><p>Monitor the work that keeps your customers connected.</p></div><span class="dash-date">TODAY <b>06 NOV</b></span></div>
        <div class="ris-metric-grid"><div class="ris-metric"><span>Subscribers</span><b>1,284</b><small>Across your services</small><i class="metric-line line-one"></i></div><div class="ris-metric"><span>Collections</span><b>UGX 8.42M</b><small class="metric-up">↗ 12.8% this month</small><i class="metric-line line-two"></i></div><div class="ris-metric"><span>Network sites</span><b>18 <small>/ 20</small></b><small class="metric-warn">2 need attention</small><i class="metric-line line-three"></i></div></div>
        <div class="ris-dash-lower"><div class="ris-activity"><div class="dash-section-title"><b>Business activity</b><span>LAST 7 DAYS</span></div><div class="ris-bars"><i style="height:35%"></i><i style="height:56%"></i><i style="height:44%"></i><i style="height:72%"></i><i style="height:61%"></i><i style="height:86%"></i><i style="height:100%"></i></div><div class="ris-bar-labels"><span>MON</span><span>TUE</span><span>WED</span><span>THU</span><span>FRI</span><span>SAT</span><span>SUN</span></div></div><div class="ris-health"><div class="dash-section-title"><b>Service health</b><span>LIVE VIEW</span></div><div><i class="health-dot green-dot"></i><span>Router connectivity</span><b>Healthy</b></div><div><i class="health-dot cyan-dot"></i><span>Billing services</span><b>Running</b></div><div><i class="health-dot amber-dot"></i><span>Pending reviews</span><b>03</b></div></div></div>
       </div>
      </div>
      <div class="ris-float-card float-a"><span class="float-symbol">↗</span><div><b>One connected operation</b><small>Customers · Finance · Network</small></div></div>
      <div class="ris-float-card float-b"><span class="float-symbol float-check">✓</span><div><b>Separate ISP workspaces</b><small>Your data stays yours</small></div></div>
     </div>
    </div>
    <div class="ris-hero-bottom"><span>FAST. RELIABLE. CONNECTED.</span><span>SOFTWARE FOR THE PEOPLE KEEPING PEOPLE ONLINE</span></div>
   </section>
   <section class="ris-trust-row"><span>DESIGNED FOR THE CONNECTIVITY INDUSTRY</span><div><b>Wireless ISPs</b><i></i><b>Fibre providers</b><i></i><b>Hotspot operators</b><i></i><b>Multi-site networks</b></div></section>
   <section class="section ris-platform-section" id="platform"><div class="ris-section-intro"><div><div class="eyebrow light-eyebrow">A PLATFORM, NOT ANOTHER SPREADSHEET</div><h2>Everything your ISP runs on.<br><em>Connected in one place.</em></h2></div><p>RIS gives each provider its own workspace, tools and team permissions. Configure your services inside your account and manage the business from a consistent operating system.</p></div>
    <div class="ris-feature-layout"><article class="ris-feature-main"><span class="ris-feature-number">01 / CUSTOMER OPERATIONS</span><div class="ris-feature-icon">◎</div><h3>Understand every customer relationship.</h3><p>Keep subscriber profiles, service history, account status, support context and payment records together. Give your team the information they need without exposing another ISP’s data.</p><div class="feature-mini-table"><div><span>SUBSCRIBER</span><span>SERVICE</span><span>STATUS</span></div><div><b>Sarah N.</b><span>Home connection</span><em>Active</em></div><div><b>David K.</b><span>Business link</span><em>Active</em></div><div><b>Martin O.</b><span>Hotspot account</span><em class="pending">Review</em></div></div></article>
     <div class="ris-feature-stack"><article><span class="ris-feature-number">02 / FINANCE & BILLING</span><div class="ris-feature-icon icon-cyan">▤</div><h3>Know what is paid, due and outstanding.</h3><p>Follow invoices, payment references, subscription charges and reconciliation activity.</p></article><article><span class="ris-feature-number">03 / NETWORK OPERATIONS</span><div class="ris-feature-icon icon-blue">⌁</div><h3>Keep your infrastructure in view.</h3><p>Organise routers, sites, integrations, service status and operational events.</p></article></div>
     <div class="ris-feature-stack"><article><span class="ris-feature-number">04 / PEOPLE & PERMISSIONS</span><div class="ris-feature-icon icon-violet">♙</div><h3>Give every role the right access.</h3><p>Separate owners, finance, network administrators, support staff and agents with role-aware access.</p></article><article><span class="ris-feature-number">05 / REPORTING & CONTROL</span><div class="ris-feature-icon icon-green">▥</div><h3>Make decisions with context.</h3><p>Bring business activity, service performance and audit history into clearer reports.</p></article></div>
    </div>
   </section>
   <section class="ris-workspace-band" id="capabilities"><div class="ris-workspace-inner"><div><div class="eyebrow">YOUR BUSINESS. YOUR WORKSPACE.</div><h2>Set it up your way.<br><em>Run it your way.</em></h2><p>Every ISP configures its own service catalogue, internet packages, vouchers, routers, payment providers, branding and team members after signing in. RIS provides the platform. You control your operation.</p><button class="btn btn-primary btn-large" data-open-auth="isp">Create an ISP workspace <span>↗</span></button></div><div class="ris-config-panel"><div class="config-panel-head"><span>WORKSPACE CONFIGURATION</span><i>PRIVATE ISP AREA</i></div><div class="config-row" data-open-auth="isp" role="button" tabindex="0"><span class="config-icon">◈</span><div><b>Services & packages</b><small>Configure speeds, validity, pricing and access rules</small></div><span>→</span></div><div class="config-row" data-open-auth="isp" role="button" tabindex="0"><span class="config-icon">⌁</span><div><b>Routers & network</b><small>Connect and manage your infrastructure</small></div><span>→</span></div><div class="config-row" data-open-auth="isp" role="button" tabindex="0"><span class="config-icon">⇄</span><div><b>Payments & integrations</b><small>Set up providers and transaction workflows</small></div><span>→</span></div><div class="config-row" data-open-auth="isp" role="button" tabindex="0"><span class="config-icon">♙</span><div><b>Team & permissions</b><small>Invite staff and control access</small></div><span>→</span></div><div class="config-foot"><i></i> Only authorised users in this ISP workspace can access these settings.</div></div></div></section>
   <section class="section ris-workflow-section" id="workflow"><div class="section-heading"><div class="eyebrow light-eyebrow">A CLEARER WAY TO GET STARTED</div><h2>From registration<br><em>to daily operations.</em></h2><p>A straightforward path from creating your ISP account to running your business inside RIS.</p></div><div class="ris-steps"><article><span>01</span><div class="step-line"></div><h3>Create your workspace</h3><p>Register your ISP, verify your email and phone, and establish the owner account.</p></article><article><span>02</span><div class="step-line"></div><h3>Configure your operation</h3><p>Add your own services, packages, routers, payment settings and team members.</p></article><article><span>03</span><div class="step-line"></div><h3>Connect your systems</h3><p>Set up the integrations your network uses and validate the customer journey.</p></article><article><span>04</span><div class="step-line"></div><h3>Manage and grow</h3><p>Work from your dashboard, monitor activity and make informed decisions.</p></article></div></section>
   <section class="ris-security-section" id="security"><div class="ris-security-copy"><div class="eyebrow">BUILT AROUND ACCOUNTABILITY</div><h2>Your workspace is yours.<br><em>Your data stays separate.</em></h2><p>RIS is designed for multiple independent ISP businesses. Each workspace has its own users, records and configuration, with role-based access and controlled platform administration.</p><button class="btn btn-outline btn-large" data-open-auth="isp">Get started with RIS <span>↗</span></button></div><div class="ris-security-points"><div><span>01</span><b>Tenant separation</b><small>ISP workspaces are isolated from one another.</small></div><div><span>02</span><b>Role-aware access</b><small>Permissions are assigned according to each user’s role.</small></div><div><span>03</span><b>Verified onboarding</b><small>New ISP owners verify email and phone during registration.</small></div><div><span>04</span><b>Operational visibility</b><small>Account and business actions can be reviewed in context.</small></div></div></section>
   <section class="ris-final-cta"><div><div class="eyebrow light-eyebrow">READY WHEN YOUR ISP IS</div><h2>Bring your operation<br><em>into one workspace.</em></h2><p>Start with your ISP account. Configure the rest from inside your own dashboard.</p></div><div class="ris-final-actions"><button class="btn btn-primary btn-large" data-open-auth="isp">Create your workspace <span>↗</span></button><button class="btn btn-outline btn-large" data-open-auth="login">I already have an account</button></div></section>
  </main>
  <footer class="site-footer ris-footer"><div class="footer-main"><a class="site-brand" href="/" data-home>${logo('footer-logo')}</a><p>Fast. Reliable. Connected.<br>One operating platform for internet service providers.</p><div class="footer-links"><div><b>Platform</b><a href="#platform">Overview</a><a href="#capabilities">Capabilities</a><a href="#workflow">Getting started</a></div><div><b>Account</b><button data-open-auth="login">Sign in</button><button data-open-auth="isp">Create workspace</button><button data-open-auth="customer">Customer portal</button></div><div><b>Contact</b><a href="mailto:arindemaurice@gmail.com">Contact RIS</a><span>Uganda · East Africa</span></div></div></div><div class="footer-bottom"><span>© ${new Date().getFullYear()} Reliable Internet Solutions. All rights reserved.</span><span>FAST. RELIABLE. CONNECTED.</span><span>This software is produced and published by <a href="/super-admin">RIS Tech</a>.</span></div></footer>
 </div>`;
}

function authTabs(){return `<div class="auth-tabs"><button type="button" class="${authMode==='login'?'active':''}" data-auth="login">Sign in</button><button type="button" class="${authMode==='isp'?'active':''}" data-auth="isp">Register ISP</button><button type="button" class="${authMode==='customer'?'active':''}" data-auth="customer">Customer portal</button></div>`}
function renderAuth(message='',type='info'){
 const heading=isSuperAdminPath&&authMode==='login'?'RIS Tech · Super Admin':authMode==='reset'?'Reset your password':authMode==='login'?'Welcome back':authMode==='isp'?'Create your ISP workspace':'Your internet account';
 const sub=isSuperAdminPath&&authMode==='login'?'Restricted platform-owner access. Use the administrator username or registered email and the private bootstrap password.':authMode==='reset'?'Verify your account contact method to set a new password and revoke old sessions.':authMode==='login'?'Sign in to your RIS workspace and continue managing your services.':authMode==='isp'?'Register your internet business. Verify your email and phone number to create your workspace.':'Sign in to your provider’s customer portal or create a new account using your email and phone.';
 app.innerHTML=`<div class="auth-page"><div class="auth-top"><a href="/" data-home>${logo('auth-logo')}</a><div><span>Already exploring RIS?</span><button class="text-link" data-home>Back to website</button></div></div><div class="auth-layout"><section class="auth-aside"><div class="eyebrow light-eyebrow">RELIABLE INTERNET SOLUTIONS</div><h1>Everything connected.<br><em>Nothing out of place.</em></h1><p>Manage your ISP, help customers stay connected and keep the important parts of your business in one workspace.</p><div class="auth-benefits"><div><span>✓</span><div><b>Separate ISP workspaces</b><small>Your customers and business data stay scoped to your provider.</small></div></div><div><span>✓</span><div><b>Verified account access</b><small>Email and phone verification for new registrations.</small></div></div><div><span>✓</span><div><b>Customer self-service</b><small>Let subscribers manage their own internet accounts.</small></div></div></div><div class="auth-aside-bottom">FAST. RELIABLE. CONNECTED.</div></section><section class="auth-main"><div class="auth-card"><div class="auth-card-brand">${logo('auth-card-logo')}<span>SECURE ACCESS</span></div><h2>${heading}</h2><p class="auth-subtext">${sub}</p>${isSuperAdminPath&&authMode==='login'?'':authMode==='reset'?'':authTabs()}${message?notice(message,type):''}${authMode==='reset'?passwordResetForm():authMode==='login'?loginForm():authMode==='isp'?ispRegisterForm():customerAuthForm()}<div class="auth-security"><span>⌑</span> Encrypted session <i></i> Tenant-aware access</div></div></section></div></div>`;
}
function loginForm(){return `<form id="loginForm"><div class="field"><label>Email address or platform administrator username</label><input name="email" type="text" placeholder="name@example.com or Maurice Arinde" required autocomplete="username"></div><div class="field"><label>Password</label><input name="password" type="password" required minlength="10" autocomplete="current-password"></div><div class="field"><label>ISP workspace</label><input name="tenant_slug" placeholder="your-company (leave blank for RIS platform admin)"><small>Enter your ISP workspace name. RIS platform administrators can leave this blank.</small></div><div class="auth-link-row"><span></span><button type="button" class="text-link" data-action="forgot-password">Forgot password?</button></div><button class="btn btn-primary btn-block">Sign in securely <span>→</span></button></form>`}
function passwordResetForm(){
 if(activeChallenge && otpPurpose==='password_reset'){
  const emailOnly = Boolean(lastRegistration?.emailOnly);
  return `<form id="passwordResetVerifyForm"><div class="field-grid"><div class="field"><label>Email recovery code</label><input name="email_code" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" placeholder="000000" required autocomplete="one-time-code"></div>${emailOnly?'':`<div class="field"><label>SMS recovery code</label><input name="sms_code" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" placeholder="000000" required></div>`}</div><div class="field"><label>New password</label><input name="new_password" type="password" minlength="12" required autocomplete="new-password"><small>Use at least 12 characters. All old sessions will be signed out.</small></div><button class="btn btn-primary btn-block">Verify & reset password <span>→</span></button><button type="button" class="btn btn-light btn-block" style="margin-top:8px" data-action="cancel-otp">Back to sign in</button></form>`;
 }
 return `<form id="passwordResetStartForm"><div class="field"><label>Email address</label><input name="email" type="email" placeholder="name@example.com" required autocomplete="email"></div><div class="field"><label>ISP workspace (optional)</label><input name="tenant_slug" value="${esc(pathPortalSlug)}" placeholder="your-company"></div><button class="btn btn-primary btn-block">Send recovery code <span>→</span></button><button type="button" class="btn btn-light btn-block" style="margin-top:8px" data-action="cancel-otp">Back to sign in</button></form>`;
}
function ispRegisterForm(){
 if(activeChallenge && otpPurpose==='isp') return otpForm('ISP owner registration');
 return `<form id="ispRegisterForm"><div class="field"><label>ISP / business name</label><input name="isp_name" placeholder="Example Internet Ltd" required></div><div class="field"><label>Workspace URL name</label><input name="workspace" placeholder="example-internet" required><small>This is the unique name customers use to find your portal.</small></div><div class="field"><label>Account owner’s full name</label><input name="full_name" required></div><div class="field-grid"><div class="field"><label>Business email</label><input name="email" type="email" placeholder="name@isp.com" required></div><div class="field"><label>Phone number</label><input name="phone" placeholder="+2567XXXXXXXX" required></div></div><div class="field"><label>Create password</label><input name="password" type="password" minlength="12" required autocomplete="new-password"><small>Use at least 12 characters.</small></div><button class="btn btn-primary btn-block">Send email + SMS verification codes <span>→</span></button><p class="form-note">Both codes must be verified before the ISP workspace is created. Local development mode may display test codes instead of sending real messages.</p></form>`
}
function customerAuthForm(){
 if(activeChallenge && otpPurpose==='customer') return otpForm('Customer account registration');
 return `<div class="customer-mode-tabs"><button type="button" class="${lastRegistration?.kind!=='register'?'active':''}" data-customer-mode="login">Existing customer</button><button type="button" class="${lastRegistration?.kind==='register'?'active':''}" data-customer-mode="register">Create account</button></div><div id="customerModeBody">${lastRegistration?.kind==='register'?customerRegisterForm():customerLoginHint()}</div>`;
}
function customerLoginHint(){return `<form id="loginForm" class="customerLoginForm"><div class="field"><label>ISP workspace</label><input name="tenant_slug" value="${esc(pathPortalSlug)}" placeholder="your-internet-provider" required></div><div class="field"><label>Email address</label><input name="email" type="email" required autocomplete="username"></div><div class="field"><label>Password</label><input name="password" type="password" required autocomplete="current-password"></div><div class="auth-link-row"><span></span><button type="button" class="text-link" data-action="forgot-password">Forgot password?</button></div><button class="btn btn-primary btn-block">Sign in to customer portal <span>→</span></button></form>`}
function customerRegisterForm(){return `<form id="customerRegisterForm"><div class="field"><label>ISP workspace</label><input name="tenant_slug" value="${esc(pathPortalSlug)}" placeholder="your-internet-provider" required><small>Ask your internet provider for its workspace name.</small></div><div class="field"><label>Full name</label><input name="full_name" required></div><div class="field-grid"><div class="field"><label>Email address</label><input name="email" type="email" required autocomplete="email"></div><div class="field"><label>Phone number</label><input name="phone" placeholder="+2567XXXXXXXX" required autocomplete="tel"></div></div><div class="field"><label>Create password</label><input name="password" type="password" minlength="12" required autocomplete="new-password"></div><button class="btn btn-primary btn-block">Send verification codes <span>→</span></button><p class="form-note">A separate verification code is sent to your email and phone. Both are required to create your account.</p></form>`}
function otpForm(label){return `<div class="otp-intro"><span class="otp-icon">✳</span><div><b>Verify both contact methods</b><p>We generated two different six-digit codes. Enter the code sent to your email and the one sent by SMS.</p></div></div><form id="otpForm"><div class="field-grid"><div class="field"><label>Email verification code</label><input name="email_code" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" placeholder="000000" required autocomplete="one-time-code"></div><div class="field"><label>SMS verification code</label><input name="sms_code" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" placeholder="000000" required></div></div><button class="btn btn-primary btn-block">Verify and create account <span>→</span></button><button type="button" class="btn btn-light btn-block" style="margin-top:10px" data-action="cancel-otp">Cancel registration</button></form><p class="form-note">Codes expire after 10 minutes. Too many incorrect attempts will require a new registration.</p>`}

function renderWorkspace(){
 const isPlatform=currentUser.role==='platform_admin';
 const isCustomer=currentUser.role==='customer';
 const titleMap={dashboard:'Overview', 'portal-builder':'Captive portal designer',account:'My account',customers:'Customers',packages:'Internet packages',vouchers:'Voucher management',invoices:'Invoices',payments:'Payments',routers:'Routers & sites',usage:'Usage & sessions',agents:'Agents & resellers',expenses:'Expenses & P&L',tickets:'Support tickets',staff:'Team & roles',audit:'Audit log',settings:'Workspace settings',tenants:'ISP workspaces',portal:'Customer portal',billing:'RIS subscription billing'};
 const tenantNav=[['dashboard','▦','Overview'],['portal-builder','▣','Captive portal'],['customers','♙','Customers'],['packages','◈','Services & packages'],['vouchers','▤','Vouchers'],['invoices','▧','Invoices'],['payments','⇄','Payments'],['routers','⌁','Routers'],['usage','◔','Usage & sessions'],['agents','♧','Agents'],['expenses','▤','Expenses & P&L'],['tickets','✉','Support tickets'],['staff','♙','Team'],['audit','◫','Audit log'],['billing','▧','RIS plan'],['settings','⚙','Settings']];
 const roleAccess={dashboard:['owner','admin','finance','network_admin','support','agent'],customers:['owner','admin','finance','support','network_admin'],packages:['owner','admin','finance','network_admin','support','agent'],vouchers:['owner','admin','network_admin','support','agent'],invoices:['owner','admin','finance','support'],payments:['owner','admin','finance','support'],routers:['owner','admin','network_admin','support'],usage:['owner','admin','network_admin','support'],agents:['owner','admin','finance','agent'],expenses:['owner','admin','finance'],tickets:['owner','admin','support','network_admin'],staff:['owner','admin'],audit:['owner','admin'],billing:['owner','admin','finance'],settings:['owner','admin','network_admin'],'portal-builder':['owner','admin','network_admin']};
 const nav=isPlatform?[['dashboard','▦','Overview'],['tenants','◫','ISP workspaces'],['customers','♙','All customers'],['billing','▧','SaaS billing'],['audit','◫','Audit log'],['account','◉','My account']]:isCustomer?[['portal','⌂','My internet'],['account','◉','My account']]:tenantNav.filter(([id])=>(roleAccess[id]||[]).includes(currentUser.role)).concat([['account','◉','My account']]);
 const helpView=isPlatform?'audit':isCustomer?'portal':'tickets';
 const tenantLabel=isPlatform?'Platform control':isCustomer?'Customer account':'ISP workspace';
 app.innerHTML=`<div class="workspace"><aside class="sidebar" id="sidebar"><div class="side-brand">${logo('sidebar-logo')}</div><div class="side-tenant"><small>${tenantLabel}</small><b>${esc(currentUser.tenant?.brand_name||currentUser.tenant?.name||currentUser.tenant_slug||'RIS Platform')}</b><span class="tenant-state"><i></i>${esc(currentUser.tenant?.status||'platform')}</span></div><div class="nav-label">${isPlatform?'PLATFORM':'MAIN MENU'}</div><nav class="nav">${nav.map(([id,icon,label])=>`<button class="${currentView===id?'active':''}" data-view="${id}"><span class="nav-icon">${icon}</span><span>${label}</span>${currentView===id?'<i class="nav-current"></i>':''}</button>`).join('')}</nav><div class="sidebar-footer"><button type="button" class="sidebar-help" data-view="${helpView}"><span>?</span><div><b>Need help?</b><small>${isPlatform?'Open audit log':'Open support tickets'}</small></div></button><div class="user-chip"><div class="avatar">${esc(initials(currentUser.full_name))}</div><div class="user-meta"><b>${esc(currentUser.full_name)}</b><span>${esc(currentUser.role.replace('_',' '))}</span></div><button class="logout" title="Sign out" data-action="logout">↪</button></div><div class="sidebar-version">RIS WORKSPACE <span>v1.3.0</span></div></div></aside><main class="main"><header class="topbar"><div class="topbar-title"><button class="mobile-menu" data-action="toggle-menu" aria-label="Open menu">☰</button><div><h1>${titleMap[currentView]||'RIS Workspace'}</h1><p>${isPlatform?'Manage the RIS SaaS platform':isCustomer?'Your internet account and services':`Good to see you, ${esc(currentUser.full_name.split(' ')[0])}`}</p></div></div><div class="top-right"><span class="topbar-date">${new Date().toLocaleDateString(undefined,{weekday:'short',day:'numeric',month:'short',year:'numeric'})}</span><span class="status-pill"><i></i>${isPlatform?'PLATFORM ADMIN':isCustomer?'CUSTOMER':String(currentUser.tenant?.status||'TRIAL').toUpperCase()}</span><button class="top-avatar" data-view="account">${esc(initials(currentUser.full_name))}</button></div></header><section class="content" id="viewContent"><div class="loading-card"><span class="loader"></span> Loading your workspace…</div></section></main></div>`;
 loadView(currentView);
}
function setView(view){currentView=view;renderWorkspace()}
function pageHead(title,desc,action=''){return `<div class="page-head"><div><div class="eyebrow">RIS WORKSPACE</div><h2>${title}</h2><p>${desc}</p></div>${action}</div>`}
function statCard(label,value,icon,caption='') {return `<div class="stat"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon}</span></div><strong>${value}</strong><small>${caption}</small></div>`}
function table(headers, rows, empty='No records found yet.'){return `<div class="table-wrap"><table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.length?rows.join(''):`<tr><td class="empty" colspan="${headers.length}">${empty}</td></tr>`}</tbody></table></div>`}
function statusBadge(status){let cls=['paid','active','trial','unused'].includes(String(status).toLowerCase())?'success':['pending','unverified','unpaid'].includes(String(status).toLowerCase())?'warning':['suspended','failed','expired','revoked','archived'].includes(String(status).toLowerCase())?'danger':'';return `<span class="badge ${cls}">${esc(status||'unknown')}</span>`}

async function loadView(view){
 const target=document.getElementById('viewContent');if(!target)return;target.innerHTML='<div class="panel"><div class="panel-body">Loading…</div></div>';
 try{
  if(view==='dashboard') return await loadDashboard(target);
  if(view==='account') return await loadAccount(target);
  if(view==='customers') return currentUser.role==='platform_admin'?await loadPlatformCustomers(target):await loadCustomers(target);
  if(view==='packages') return await loadPackages(target);
  if(view==='vouchers') return await loadVouchers(target);
  if(view==='invoices') return await loadInvoices(target);
  if(view==='payments') return await loadPayments(target);
  if(view==='routers') return await loadRouters(target);
  if(view==='usage') return await loadUsage(target);
  if(view==='agents') return await loadAgents(target);
  if(view==='expenses') return await loadExpenses(target);
  if(view==='tickets') return await loadTickets(target);
  if(view==='staff') return await loadStaff(target);
  if(view==='audit') return await loadAudit(target);
  if(view==='settings') return await loadSettings(target);
  if(view==='portal-builder') return await loadPortalBuilder(target);
  if(view==='tenants') return await loadTenants(target);
  if(view==='billing') return await loadBilling(target);
  if(view==='portal') return await loadPortal(target);
 }catch(e){target.innerHTML=notice(e.message,'error')}
}
async function loadDashboard(el){
 const d=await api('/api/dashboard');const s=d.summary;
 if(d.scope==='platform'){
  el.innerHTML=pageHead('Platform overview','Monitor the ISP businesses running on RIS.')+`<div class="stats">${statCard('Total ISP workspaces',s.tenants,'▦')}${statCard('Active workspaces',s.active_tenants,'✓')}${statCard('Free trials',s.trials,'◷')}${statCard('Suspended',s.suspended,'!')}</div><div class="panel"><div class="panel-head"><h3>Platform operations</h3><button class="btn btn-light" data-view="tenants">Manage workspaces</button></div><div class="panel-body">Use ISP workspaces to review businesses. The SaaS billing ledger tracks each ISP plan, invoice, grace period and suspension state separately from the ISP's own customer payments.</div></div><button class="btn btn-primary" data-view="billing">Open SaaS billing</button>`;return;
 }
 el.innerHTML=pageHead('Business overview','A live summary of records in this ISP workspace.')+`<div class="stats">${statCard('Customers',s.customers,'♙',`${s.active_customers} active`)}${statCard('Active packages',s.active_packages,'◈')}${statCard('Collected revenue',money(s.revenue_minor),'↗',`${s.successful_payments} paid transactions`)}${statCard('Unused vouchers',s.unused_vouchers,'▤')}</div><div class="split"><div class="panel"><div class="panel-head"><h3>Recent payments</h3><button class="btn btn-light" data-view="payments">View all</button></div>${table(['Customer','Reference','Amount','Status','Date'],(d.recent_payments||[]).map(x=>`<tr><td><b>${esc(x.customer_name)}</b></td><td class="mono">${esc(x.reference)}</td><td>${money(x.amount_minor)}</td><td>${statusBadge(x.status)}</td><td>${fmtDate(x.created_at)}</td></tr>`),'Payments will appear here once customers purchase packages.')}</div><div class="panel"><div class="panel-head"><h3>Workspace snapshot</h3></div><div class="panel-body"><div class="stat-top">Pending payments <b>${s.pending_payments}</b></div><h2 style="font:800 23px Manrope;margin:9px 0">${money(s.pending_minor)}</h2><p class="footer-note">Development payment simulation is enabled only in local mode. It does not collect real money or configure your routers.</p><button class="btn btn-light btn-block" data-view="settings">Workspace settings</button></div></div></div>`;
}
async function loadCustomers(el){
 const [d,p]=await Promise.all([api('/api/customers?q='+encodeURIComponent(customerQuery)),api('/api/packages')]);
 const canCreate=['owner','admin','support'].includes(currentUser.role), canManage=['owner','admin'].includes(currentUser.role), canCreds=['owner','admin','support','network_admin'].includes(currentUser.role);
 const rows=d.items.map(x=>`<tr><td><b>${esc(x.name)}</b><small class="table-sub">${esc(x.id)}</small></td><td>${esc(x.email||'—')}</td><td>${esc(x.phone||'—')}</td><td>${esc(x.service_type)}</td><td>${statusBadge(x.status)}<small class="table-sub">RADIUS: ${esc(x.provision_status||'not created')}</small></td><td>${esc(x.package_name||'—')}</td><td>${fmtDate(x.latest_expiry)}</td><td>${Number(x.payment_count||0)}</td><td><div class="action-row">${canCreds&&x.status!=='archived'?`<button class="btn btn-light btn-small" data-action="customer-creds" data-id="${esc(x.id)}" data-name="${esc(x.name)}" data-package="${esc(x.package_id||'')}">Credentials</button>`:''}${canCreate&&x.status!=='archived'?`<button class="btn btn-light btn-small" data-action="customer-edit" data-id="${esc(x.id)}" data-name="${esc(x.name)}" data-email="${esc(x.email||'')}" data-phone="${esc(x.phone||'')}" data-address="${esc(x.address||'')}" data-service="${esc(x.service_type)}" data-package="${esc(x.package_id||'')}">Edit</button>`:''}${canManage&&x.status!=='archived'?`<button class="btn btn-light btn-small" data-action="customer-status" data-id="${esc(x.id)}" data-status="${x.status==='suspended'?'active':'suspended'}">${x.status==='suspended'?'Reactivate':'Suspend'}</button><button class="btn btn-danger btn-small" data-action="customer-archive" data-id="${esc(x.id)}">Archive</button>`:''}</div></td></tr>`);
 el.innerHTML=pageHead('Customer directory','Add, find, update, provision, suspend or archive subscribers. Archived records retain their invoice and payment history.')+`${canCreate?`<div class="panel"><div class="panel-head"><h3>Add a customer</h3></div><div class="panel-body"><form id="addCustomerForm" class="form-grid"><div class="field"><label>Full name</label><input name="name" required minlength="2"></div><div class="field"><label>Email</label><input name="email" type="email"></div><div class="field"><label>Phone</label><input name="phone" placeholder="+2567XXXXXXXX"></div><div class="field"><label>Address / location</label><input name="address"></div><div class="field"><label>Service type</label><select name="service_type"><option value="hotspot">Hotspot</option><option value="pppoe">PPPoE</option></select></div><div class="field"><label>Package (optional)</label><select name="package_id"><option value="">Assign later</option>${p.items.filter(x=>x.active).map(x=>`<option value="${esc(x.id)}">${esc(x.name)} · ${esc(x.service_type)}</option>`).join('')}</select></div><div class="form-actions"><button class="btn btn-primary">Add customer</button></div></form></div></div>`:''}<div class="panel"><div class="panel-head"><h3>Customers (${d.items.length})</h3><div class="inline-tools"><input id="customerSearchInput" value="${esc(customerQuery)}" placeholder="Search name, phone, email or ID"><button class="btn btn-light" data-action="search-customers">Search</button><button class="btn btn-light" data-action="show-archived">Archived</button></div></div>${table(['Customer','Email','Phone','Service','Status / provisioning','Package','Latest expiry','Payments','Actions'],rows)}</div>`;
}
async function loadPlatformCustomers(el){
 const params=new URLSearchParams();if(platformCustomerTenant)params.set('tenant_id',platformCustomerTenant);if(platformCustomerQuery)params.set('q',platformCustomerQuery);if(platformCustomerIncludeArchived)params.set('include_archived','true');
 const d=await api('/api/platform/customers?'+params.toString());
 const rows=d.items.map(x=>`<tr><td><b>${esc(x.name)}</b><small class="table-sub">${esc(x.id)}</small></td><td>${esc(x.tenant_name)}<small class="table-sub">${esc(x.tenant_slug)}</small></td><td>${esc(x.email||'—')}</td><td>${esc(x.phone||'—')}</td><td>${esc(x.service_type)}</td><td>${statusBadge(x.status)}<small class="table-sub">RADIUS: ${esc(x.provision_status||'not created')}</small></td><td>${esc(x.package_name||'—')}</td><td>${Number(x.payment_count||0)}</td><td>${x.status==='archived'?`<button class="btn btn-light btn-small" data-action="platform-customer-status" data-id="${esc(x.id)}" data-status="pending">Restore as pending</button>`:`<button class="btn btn-light btn-small" data-action="platform-customer-status" data-id="${esc(x.id)}" data-status="${x.status==='suspended'?'active':'suspended'}">${x.status==='suspended'?'Reactivate':'Suspend'}</button> <button class="btn btn-danger btn-small" data-action="platform-customer-status" data-id="${esc(x.id)}" data-status="archived">Archive</button>`}</td></tr>`);
 el.innerHTML=pageHead('Global customer operations','Search and manage hotspot and PPPoE customer records across every ISP tenant. Actions are recorded against the correct ISP workspace.')+`<div class="stats">${statCard('Visible customer records',d.items.length,'♙')}${statCard('ISP workspaces',d.tenants.length,'◫')}${statCard('Archived shown',platformCustomerIncludeArchived?'Yes':'No','▣')}</div><div class="panel"><div class="panel-head"><h3>Add customer to an ISP workspace</h3></div><div class="panel-body"><form id="platformAddCustomerForm" class="form-grid"><div class="field"><label>ISP workspace</label><select name="tenant_id" required><option value="">Choose an ISP</option>${d.tenants.map(t=>`<option value="${esc(t.id)}" ${platformCustomerTenant===t.id?'selected':''}>${esc(t.name)} · ${esc(t.slug)}</option>`).join('')}</select></div><div class="field"><label>Customer name</label><input name="name" required minlength="2"></div><div class="field"><label>Email</label><input name="email" type="email"></div><div class="field"><label>Phone</label><input name="phone"></div><div class="field"><label>Service</label><select name="service_type"><option value="hotspot">Hotspot</option><option value="pppoe">PPPoE</option></select></div><div class="field"><label>Address</label><input name="address"></div><div class="form-actions"><button class="btn btn-primary">Create customer record</button></div></form></div></div><div class="panel"><div class="panel-head"><h3>All ISP customers (${d.items.length})</h3><div class="inline-tools"><select id="platformCustomerTenant"><option value="">All ISP workspaces</option>${d.tenants.map(t=>`<option value="${esc(t.id)}" ${platformCustomerTenant===t.id?'selected':''}>${esc(t.name)}</option>`).join('')}</select><input id="platformCustomerSearch" value="${esc(platformCustomerQuery)}" placeholder="Search customer or ISP"><button class="btn btn-light" data-action="platform-customer-search">Search</button><button class="btn btn-light" data-action="platform-customer-archive-filter">${platformCustomerIncludeArchived?'Hide archived':'Show archived'}</button></div></div>${table(['Customer','ISP workspace','Email','Phone','Service','Status / provisioning','Package','Payments','Actions'],rows)}</div>`;
}
async function loadPackages(el){
 const [d,r]=await Promise.all([api('/api/packages'),api('/api/routers').catch(()=>({items:[]}))]);
 const routerMap=Object.fromEntries((r.items||[]).map(x=>[x.id,x.name]));
 const canManage=['owner','admin','finance'].includes(currentUser.role);
 const cards=d.items.map(x=>`<div class="package-card"><h3>${esc(x.name)}</h3><span class="badge ${x.active?'success':'danger'}">${x.active?'Available':'Inactive'}</span> <span class="badge">${esc(x.service_type)}</span><div class="price">${money(x.price_minor)} <small>/ ${esc(x.validity_hours)} hours</small></div><div class="package-meta"><span>▣ ${x.data_limit_mb?esc(x.data_limit_mb)+' MB':'Unlimited data'}</span><span>↓ ${x.speed_down_kbps?esc(x.speed_down_kbps)+' Kbps':'Default speed'}</span><span>↑ ${x.speed_up_kbps?esc(x.speed_up_kbps)+' Kbps':'Default speed'}</span><span>Devices: ${esc(x.device_limit)}</span>${x.router_id?`<span>Router: ${esc(routerMap[x.router_id]||x.router_id)}</span>`:''}${x.ip_pool?`<span>Pool: ${esc(x.ip_pool)}</span>`:''}</div>${canManage?`<div class="action-row" style="margin-top:8px"><button class="btn btn-light btn-small" data-action="edit-package" data-id="${esc(x.id)}" data-name="${esc(x.name)}" data-price="${esc(x.price_minor)}" data-hours="${esc(x.validity_hours)}" data-data="${esc(x.data_limit_mb||0)}" data-down="${esc(x.speed_down_kbps||0)}" data-up="${esc(x.speed_up_kbps||0)}" data-devices="${esc(x.device_limit||1)}" data-router="${esc(x.router_id||'')}" data-pool="${esc(x.ip_pool||'')}">Edit</button><button class="btn btn-light btn-small" data-action="toggle-package" data-id="${esc(x.id)}" data-active="${x.active?0:1}">${x.active?'Deactivate':'Activate'}</button>${['owner','admin'].includes(currentUser.role)?`<button class="btn btn-danger btn-small" data-action="delete-package" data-id="${esc(x.id)}">Delete</button>`:''}</div>`:''}</div>`);
 el.innerHTML=pageHead('Internet packages','Configure the hotspot and PPPoE products available to this ISP.')+`${canManage?`<div class="panel"><div class="panel-head"><h3>Create package</h3></div><div class="panel-body"><form id="addPackageForm" class="form-grid"><div class="field"><label>Package name</label><input name="name" placeholder="Home 10 Mbps" required></div><div class="field"><label>Service type</label><select name="service_type"><option>hotspot</option><option>pppoe</option></select></div><div class="field"><label>Price (UGX)</label><input name="price" type="number" min="0" required></div><div class="field"><label>Validity (hours)</label><input name="validity_hours" type="number" min="1" value="24" required></div><div class="field"><label>Data limit (MB, 0 = unlimited)</label><input name="data_limit_mb" type="number" min="0" value="0"></div><div class="field"><label>Download speed (Kbps)</label><input name="speed_down_kbps" type="number" min="0" value="0"></div><div class="field"><label>Upload speed (Kbps)</label><input name="speed_up_kbps" type="number" min="0" value="0"></div><div class="field"><label>Device limit</label><input name="device_limit" type="number" min="1" value="1"></div><div class="field"><label>Target router (optional)</label><select name="router_id"><option value="">Any online router</option>${(r.items||[]).map(x=>`<option value="${esc(x.id)}">${esc(x.name)} · ${esc(x.host)}</option>`).join('')}</select></div><div class="field"><label>IP pool (optional)</label><input name="ip_pool" placeholder="pppoe-pool"></div><div class="form-actions"><button class="btn btn-primary">Save package</button></div></form></div></div>`:''}<div class="package-grid">${cards.join('')||'<div class="panel"><div class="panel-body">No packages configured.</div></div>'}</div>`;
}
async function loadVouchers(el){
 const [d,p,ag]=await Promise.all([api('/api/vouchers'),api('/api/packages'),api('/api/agents').catch(()=>({items:[]}))]);
 const agents=ag.items||[];
 const agentMap=Object.fromEntries(agents.map(a=>[a.id,a.name]));
 const canGenerate=['owner','admin','agent'].includes(currentUser.role);
 const canManage=['owner','admin'].includes(currentUser.role);
 const filtered=voucherStatusFilter?d.items.filter(x=>String(x.status).toLowerCase()===voucherStatusFilter):d.items;
 el.innerHTML=pageHead('Voucher management','Generate, assign, print and track prepaid hotspot/PPPoE access codes.',`<div class="inline-tools">${canManage?`<button class="btn btn-light" data-action="assign-voucher-batch">Assign batch</button>`:''}<button class="btn btn-light" data-action="export-vouchers-csv">Export CSV</button><button class="btn btn-outline" data-action="print-vouchers">Print</button></div>`)+`${canGenerate?`<div class="panel"><div class="panel-head"><h3>Generate voucher batch</h3></div><div class="panel-body"><form id="voucherForm" class="form-grid"><div class="field"><label>Package</label><select name="package_id" required>${p.items.filter(x=>x.active).map(x=>`<option value="${esc(x.id)}">${esc(x.name)} · ${money(x.price_minor)}</option>`).join('')}</select></div><div class="field"><label>Number of vouchers</label><input name="count" type="number" min="1" max="1000" value="10" required></div>${canManage&&agents.length?`<div class="field"><label>Assign to agent (optional)</label><select name="assigned_agent"><option value="">Unassigned</option>${agents.map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></div>`:''}<div class="form-actions"><button class="btn btn-primary">Generate codes</button></div></form></div></div>`:''}<div class="panel"><div class="panel-head"><h3>Voucher inventory (${filtered.length})</h3><div class="inline-tools"><select id="voucherStatusFilter"><option value="">All statuses</option><option value="unused" ${voucherStatusFilter==='unused'?'selected':''}>Unused</option><option value="used" ${voucherStatusFilter==='used'?'selected':''}>Used</option><option value="expired" ${voucherStatusFilter==='expired'?'selected':''}>Expired</option><option value="revoked" ${voucherStatusFilter==='revoked'?'selected':''}>Revoked</option></select><button class="btn btn-light btn-small" data-action="filter-vouchers">Filter</button></div></div>${table(['Code','Package','Batch','Agent','Status','Created','Action'],filtered.map(x=>`<tr><td class="mono"><b>${esc(x.code)}</b></td><td>${esc(x.package_name)}</td><td class="mono">${esc(x.batch_id)}</td><td>${esc(agentMap[x.assigned_agent]||x.assigned_agent||'—')}</td><td>${statusBadge(x.status)}</td><td>${fmtDate(x.created_at)}</td><td>${canManage&&x.status==='unused'?`<button class="btn btn-danger btn-small" data-action="revoke-voucher" data-code="${esc(x.code)}">Revoke</button>`:'—'}</td></tr>`))}</div>`;
}
async function loadInvoices(el){
 const [d,c,p]=await Promise.all([api('/api/invoices'),api('/api/customers'),api('/api/packages')]);
 const canCreate=['owner','admin','finance'].includes(currentUser.role);
 el.innerHTML=pageHead('Invoices','Create, collect and review customer billing records.')+`${canCreate?`<div class="panel"><div class="panel-head"><h3>Create invoice</h3></div><div class="panel-body"><form id="invoiceForm" class="form-grid"><div class="field"><label>Customer</label><select name="customer_id" required>${c.items.map(x=>`<option value="${esc(x.id)}">${esc(x.name)} · ${esc(x.phone||'no phone')}</option>`).join('')}</select></div><div class="field"><label>Package (auto-fills amount)</label><select name="package_id" id="invoicePackageSelect"><option value="">Custom amount</option>${p.items.filter(x=>x.active).map(x=>`<option value="${esc(x.id)}" data-price="${esc(x.price_minor)}">${esc(x.name)} · ${money(x.price_minor)}</option>`).join('')}</select></div><div class="field"><label>Amount (UGX)</label><input name="amount" id="invoiceAmountInput" type="number" min="1" required></div><div class="field"><label>Due date (optional)</label><input name="due_at" type="date"></div><div class="form-actions"><button class="btn btn-primary">Create invoice</button></div></form></div></div>`:''}<div class="panel"><div class="panel-head"><h3>Invoice register</h3></div>${table(['Invoice','Customer','Amount','Due date','Status','Created','Actions'],d.items.map(x=>`<tr><td class="mono">${esc(x.id)}</td><td>${esc(x.customer_name)}</td><td>${money(x.amount_minor)}</td><td>${esc(x.due_at?String(x.due_at).slice(0,10):'—')}</td><td>${statusBadge(x.status)}</td><td>${fmtDate(x.created_at)}</td><td><div class="action-row">${canCreate&&x.status==='unpaid'?`<button class="btn btn-primary btn-small" data-action="pay-invoice-manual" data-id="${esc(x.id)}">Record paid</button><button class="btn btn-danger btn-small" data-action="cancel-invoice" data-id="${esc(x.id)}">Cancel</button>`:'—'}</div></td></tr>`))}</div>`;
 document.getElementById('invoicePackageSelect')?.addEventListener('change',ev=>{const price=ev.target.selectedOptions[0]?.dataset?.price;if(price){const ai=document.getElementById('invoiceAmountInput');if(ai)ai.value=price;}});
}
async function loadPayments(el){
 const canRecon=['owner','admin','finance'].includes(currentUser.role);
 const [d,rec]=await Promise.all([api('/api/payments'),canRecon?api('/api/payments/reconciliation').catch(()=>null):Promise.resolve(null)]);
 const t=rec?.totals||{};
 const whQueued=Number(rec?.webhook_jobs?.queued||0);
 const reconHtml=rec?`<div class="stats">${statCard('Paid',money(t.paid_minor),'↗')}${statCard('Pending',money(t.pending_minor),'◷',`${Number(rec.stale_pending_count||0)} stale (>2h)`)}${statCard('Refunded',money(t.refunded_minor),'↩')}${statCard('Queued webhooks',whQueued,'⇄',`${Number(rec.failed_attempts_count||0)} failed attempt(s)`)}</div>`:'';
 el.innerHTML=pageHead('Payment register','Review, verify, reconcile, refund and export payment transactions.',`<button class="btn btn-light" data-action="export-payments-csv">Export CSV</button>`)+reconHtml+notice('Development payments are simulated. A simulated payment is not a real mobile-money or card transaction.','warn')+`<div class="panel"><div class="panel-head"><h3>Transactions (${d.items.length})</h3></div>${table(['Reference','Customer','Amount','Provider','Status','Created','Actions'],d.items.map(x=>`<tr><td class="mono">${esc(x.reference)}</td><td>${esc(x.customer_name)}</td><td>${money(x.amount_minor)}</td><td>${esc(x.provider)}</td><td>${statusBadge(x.status)}</td><td>${fmtDate(x.created_at)}</td><td><div class="action-row">${x.status==='pending'?`<button class="btn btn-light btn-small" data-action="verify-payment" data-id="${esc(x.id)}">Verify</button>${x.provider==='demo'?`<button class="btn btn-primary btn-small" data-action="demo-confirm-payment" data-id="${esc(x.id)}">Confirm demo</button>`:''}`:canRecon&&x.status==='paid'?`<button class="btn btn-danger btn-small" data-action="refund-payment" data-id="${esc(x.id)}" data-ref="${esc(x.reference)}">Refund</button>`:'—'}</div></td></tr>`))}</div>`;
}
async function loadRouters(el){
 const d=await api('/api/routers');
 const canManage=['owner','admin','network_admin'].includes(currentUser.role);
 const rows=d.items.map(x=>`<tr><td><b>${esc(x.name)}</b></td><td class="mono">${esc(x.host)}</td><td>${esc(x.api_port)} <small class="table-sub">${x.use_ssl===0?'Plain API':'API-SSL'}</small></td><td>${esc(x.site||'—')}</td><td>${statusBadge(x.status)}</td><td>${fmtDate(x.last_seen)}</td><td><div class="action-row">${canManage?`<button class="btn btn-light btn-small" data-action="router-test" data-id="${esc(x.id)}">Test</button><button class="btn btn-light btn-small" data-action="router-sync" data-id="${esc(x.id)}">Sync users</button><button class="btn btn-light btn-small" data-action="router-import" data-id="${esc(x.id)}">Import users</button><button class="btn btn-light btn-small" data-action="router-edit" data-id="${esc(x.id)}" data-name="${esc(x.name)}" data-host="${esc(x.host)}" data-port="${esc(x.api_port)}" data-site="${esc(x.site||'')}" data-ssl="${x.use_ssl===0?0:1}" data-auto="${x.auto_provision===0?0:1}">Edit</button>`:''}<button class="btn btn-light btn-small" data-action="router-inspect" data-id="${esc(x.id)}">Live status</button>${canManage?`<button class="btn btn-light btn-small" data-action="router-radius" data-id="${esc(x.id)}">Configure RADIUS</button><button class="btn btn-danger btn-small" data-action="router-delete" data-id="${esc(x.id)}">Delete</button>`:''}</div></td></tr>`);
 el.innerHTML=pageHead('Routers & sites','Register devices, save encrypted API credentials, sync or import subscribers, and configure RADIUS.')+notice('Use RouterOS API-SSL on port 8729 with a valid certificate for public links. Plain API port 8728 should only be used inside a private VPN or LAN.','warn')+`${canManage?`<div class="panel"><div class="panel-head"><h3>Register router</h3></div><div class="panel-body"><form id="routerForm" class="form-grid"><div class="field"><label>Router name</label><input name="name" required></div><div class="field"><label>Management host / IP</label><input name="host" required placeholder="10.10.0.1"></div><div class="field"><label>Transport</label><select name="use_ssl" id="routerSslSelect"><option value="1">API-SSL (TLS port 8729)</option><option value="0">Plain API (VPN/LAN port 8728)</option></select></div><div class="field"><label>RouterOS API port</label><input name="api_port" id="routerPortInput" type="number" value="8729"></div><div class="field"><label>Site / location</label><input name="site"></div><div class="form-actions"><button class="btn btn-primary">Add router record</button></div></form></div></div>`:''}<div class="panel"><div class="panel-head"><h3>Router inventory (${d.items.length})</h3></div>${table(['Name','Host','API port','Site','Status','Last seen','Actions'],rows)}</div>${canManage?`<div class="panel"><div class="panel-head"><h3>Router credentials and RADIUS</h3></div><div class="panel-body"><form id="routerCredentialsForm" class="form-grid"><div class="field"><label>Router</label><select name="router_id" required>${d.items.map(x=>`<option value="${esc(x.id)}">${esc(x.name)} · ${esc(x.host)}</option>`).join('')}</select></div><div class="field"><label>RouterOS API username</label><input name="api_username" required></div><div class="field"><label>RouterOS API password</label><input name="api_password" type="password" required autocomplete="new-password"></div><div class="field"><label>RADIUS server IP (optional)</label><input name="radius_server" placeholder="10.10.0.10"></div><div class="field"><label>RADIUS shared secret (optional)</label><input name="radius_secret" type="password" autocomplete="new-password"></div><div class="form-actions"><button class="btn btn-primary">Save encrypted credentials</button></div></form><p class="footer-note">After saving, test the router. Configure RADIUS only after PostgreSQL and the FreeRADIUS server are ready. Router credentials are never returned to the browser.</p></div></div>`:''}`;
 document.getElementById('routerSslSelect')?.addEventListener('change',ev=>{const pi=document.getElementById('routerPortInput');if(pi)pi.value=ev.target.value==='0'?'8728':'8729';});
}
async function loadUsage(el){
 const d=await api('/api/usage');
 const s=d.summary||{};
 const canSync=['owner','admin','network_admin'].includes(currentUser.role);
 el.innerHTML=pageHead('Usage & active sessions','Monitor subscriber data usage across MikroTik RouterOS and FreeRADIUS accounting.',canSync?`<button class="btn btn-primary" data-action="sync-usage">Sync usage now</button>`:'')+`<div class="stats">${statCard('Download (in)',fmtBytes(s.bytes_in),'↓')}${statCard('Upload (out)',fmtBytes(s.bytes_out),'↑')}${statCard('Active sessions',Number(s.active_sessions||0),'◔')}${statCard('Recorded rows',d.items.length,'▤')}</div><div class="panel"><div class="panel-head"><h3>Session usage records (${d.items.length})</h3></div>${table(['Username','Customer','Service','Download','Upload','Uptime','IP / Caller ID','State','Updated'],d.items.map(x=>`<tr><td class="mono"><b>${esc(x.username)}</b></td><td>${esc(x.customer_name||'—')}</td><td>${esc(x.service_type)}</td><td>${fmtBytes(x.bytes_in)}</td><td>${fmtBytes(x.bytes_out)}</td><td>${fmtDuration(x.uptime_seconds)}</td><td class="mono">${esc(x.ip_address||'—')} ${x.caller_id?`<small class="table-sub">${esc(x.caller_id)}</small>`:''}</td><td>${statusBadge(x.active?'active':'expired')}</td><td>${fmtDate(x.updated_at)}</td></tr>`),'No usage sessions recorded yet. Click Sync usage now after connecting an online router or FreeRADIUS SQL.')}</div>`;
}
async function loadAgents(el){
 const d=await api('/api/agents');
 const canCreate=['owner','admin'].includes(currentUser.role);
 const canWallet=['owner','admin','finance'].includes(currentUser.role);
 el.innerHTML=pageHead('Agents & resellers','Manage voucher sales agents, commission rates and wallet balances.')+`${canCreate?`<div class="panel"><div class="panel-head"><h3>Add agent</h3></div><div class="panel-body"><form id="agentForm" class="grid2"><div class="field"><label>Agent name</label><input name="name" required></div><div class="field"><label>Phone</label><input name="phone" placeholder="+2567XXXXXXXX"></div><div class="field"><label>Commission (%)</label><input name="commission_rate" type="number" min="0" max="100" step="0.1" value="5"></div><div class="form-actions"><button class="btn btn-primary">Add agent</button></div></form></div></div>`:''}<div class="panel"><div class="panel-head"><h3>Agent directory (${d.items.length})</h3></div>${table(['Agent','Phone','Commission','Wallet balance','Status','Actions'],d.items.map(x=>`<tr><td><b>${esc(x.name)}</b></td><td>${esc(x.phone||'—')}</td><td>${esc(x.commission_rate)}%</td><td><b>${money(x.balance_minor||0)}</b></td><td>${statusBadge(x.status)}</td><td><div class="action-row"><button class="btn btn-light btn-small" data-action="agent-ledger" data-id="${esc(x.id)}" data-name="${esc(x.name)}">Ledger</button>${canWallet?`<button class="btn btn-light btn-small" data-action="agent-topup" data-id="${esc(x.id)}" data-kind="credit">Credit</button><button class="btn btn-light btn-small" data-action="agent-topup" data-id="${esc(x.id)}" data-kind="payout">Payout</button>`:''}</div></td></tr>`))}</div>`;
}
async function loadExpenses(el){
 const d=await api('/api/expenses');const s=d.summary||{};
 el.innerHTML=pageHead('Expenses & profit/loss','Track operational ISP expenses against collected revenue.')+`<div class="stats">${statCard('Collected revenue',money(s.collected_revenue_minor),'↗')}${statCard('Total expenses',money(s.total_expenses_minor),'▤')}${statCard('Net profit',money(s.net_profit_minor),'◈')}</div><div class="panel"><div class="panel-head"><h3>Record expense</h3></div><div class="panel-body"><form id="expenseForm" class="form-grid"><div class="field"><label>Title</label><input name="title" required placeholder="Upstream bandwidth"></div><div class="field"><label>Category</label><select name="category"><option>Bandwidth</option><option>Power</option><option>Hardware</option><option>Salaries</option><option>Operations</option></select></div><div class="field"><label>Amount (UGX)</label><input name="amount" type="number" min="1" required></div><div class="field"><label>Date</label><input name="incurred_on" type="date" value="${new Date().toISOString().slice(0,10)}" required></div><div class="field"><label>Notes</label><input name="notes"></div><div class="form-actions"><button class="btn btn-primary">Save expense</button></div></form></div></div><div class="panel"><div class="panel-head"><h3>Expense ledger (${d.items.length})</h3></div>${table(['Date','Title','Category','Amount','Notes','Action'],d.items.map(x=>`<tr><td>${esc(x.incurred_on)}</td><td><b>${esc(x.title)}</b></td><td>${esc(x.category)}</td><td>${money(x.amount_minor)}</td><td>${esc(x.notes||'—')}</td><td><button class="btn btn-danger btn-small" data-action="delete-expense" data-id="${esc(x.id)}">Delete</button></td></tr>`))}</div>`;
}
async function loadTickets(el){
 const [d,c]=await Promise.all([api('/api/tickets'),api('/api/customers')]);
 el.innerHTML=pageHead('Support tickets','Track customer issues, replies and resolutions.')+`<div class="panel"><div class="panel-head"><h3>Open ticket</h3></div><div class="panel-body"><form id="ticketForm" class="form-grid"><div class="field"><label>Customer (optional)</label><select name="customer_id"><option value="">General</option>${c.items.map(x=>`<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></div><div class="field"><label>Subject</label><input name="subject" required></div><div class="field"><label>Priority</label><select name="priority"><option value="normal">Normal</option><option value="high">High</option><option value="low">Low</option></select></div><div class="field"><label>Message</label><textarea name="message" rows="2" required></textarea></div><div class="form-actions"><button class="btn btn-primary">Create ticket</button></div></form></div></div><div class="panel"><div class="panel-head"><h3>Tickets (${d.items.length})</h3></div>${table(['Ticket','Customer','Subject','Priority','Status','Reply','Action'],d.items.map(x=>`<tr><td class="mono">${esc(x.id)}</td><td>${esc(x.customer_name||'General')}</td><td><b>${esc(x.subject)}</b><small class="table-sub">${esc(x.message)}</small></td><td>${esc(x.priority)}</td><td>${statusBadge(x.status)}</td><td>${esc(x.reply||'—')}</td><td><button class="btn btn-light btn-small" data-action="reply-ticket" data-id="${esc(x.id)}" data-status="${esc(x.status)}">Reply</button></td></tr>`))}</div>`;
}
async function loadStaff(el){
 const d=await api('/api/staff');
 el.innerHTML=pageHead('Team & role access','Manage ISP staff accounts, roles, passwords and permissions inside this workspace.')+`<div class="panel"><div class="panel-head"><h3>Add staff member</h3></div><div class="panel-body"><form id="staffForm" class="form-grid"><div class="field"><label>Full name</label><input name="full_name" required></div><div class="field"><label>Email</label><input name="email" type="email" required></div><div class="field"><label>Phone</label><input name="phone" placeholder="+2567XXXXXXXX"></div><div class="field"><label>Role</label><select name="role"><option value="support">Support</option><option value="network_admin">Network admin</option><option value="finance">Finance</option><option value="agent">Agent</option>${currentUser.role==='owner'?'<option value="admin">Admin</option>':''}</select></div><div class="field"><label>Password (min 12 chars)</label><input name="password" type="password" minlength="12" required autocomplete="new-password"></div><div class="form-actions"><button class="btn btn-primary">Add staff</button></div></form></div></div><div class="panel"><div class="panel-head"><h3>Workspace team (${d.items.length})</h3></div>${table(['Name','Email','Role','Status','Last login','Actions'],d.items.map(x=>`<tr><td><b>${esc(x.full_name)}</b></td><td>${esc(x.email)}</td><td>${esc(x.role)}</td><td>${statusBadge(x.status)}</td><td>${fmtDate(x.last_login_at)}</td><td><div class="action-row">${x.role!=='owner'?`<button class="btn btn-light btn-small" data-action="edit-staff-role" data-id="${esc(x.id)}" data-name="${esc(x.full_name)}" data-role="${esc(x.role)}">Role</button><button class="btn btn-light btn-small" data-action="reset-staff-password" data-id="${esc(x.id)}" data-name="${esc(x.full_name)}">Reset password</button><button class="btn btn-light btn-small" data-action="toggle-staff" data-id="${esc(x.id)}" data-status="${x.status==='suspended'?'active':'suspended'}">${x.status==='suspended'?'Reactivate':'Suspend'}</button>`:(currentUser.role==='owner'?`<button class="btn btn-light btn-small" data-action="reset-staff-password" data-id="${esc(x.id)}" data-name="${esc(x.full_name)}">Reset password</button>`:'Owner')}</div></td></tr>`))}</div>`;
}
async function loadAudit(el){
 const d=await api('/api/audit');
 const q=auditSearchFilter.trim().toLowerCase();
 const items=q?d.items.filter(x=>JSON.stringify(x).toLowerCase().includes(q)):d.items;
 el.innerHTML=pageHead('Audit log','Chronological record of security, billing, router and workspace actions.')+`<div class="panel"><div class="panel-head"><h3>Events (${items.length})</h3><div class="inline-tools"><input id="auditSearchInput" value="${esc(auditSearchFilter)}" placeholder="Filter action, entity, actor…"><button class="btn btn-light btn-small" data-action="filter-audit">Filter</button></div></div>${table(['Time','Action','Entity','Actor','Details'],items.map(x=>`<tr><td>${fmtDate(x.created_at)}</td><td><b>${esc(x.action)}</b></td><td class="mono">${esc(x.entity||'—')} ${esc(x.entity_id||'')}</td><td class="mono">${esc(x.actor_id||'system')}</td><td class="mono" style="max-width:340px;white-space:normal;overflow-wrap:anywhere">${esc(x.details_json||'{}')}</td></tr>`),'No audit entries match this filter.')}</div>`;
}
async function loadPortalBuilder(el){
 const d=await api('/api/tenant/captive-portal'); const c=d.config||{}; const canManage=['owner','admin'].includes(currentUser.role);
 el.innerHTML=pageHead('Captive portal designer','Build the branded Wi-Fi landing page customers see when they connect to this ISP.',`<button class="btn btn-outline" data-action="preview-portal" data-url="${esc(d.portal_url)}">Preview customer portal ↗</button>`)+`<div class="split"><div class="panel"><div class="panel-head"><h3>Portal identity and appearance</h3><span class="badge ${d.enabled?'success':'warning'}">${d.enabled?'Published':'Disabled'}</span></div><div class="panel-body">${canManage?`<form id="portalDesignerForm"><div class="field"><label>Customer-facing headline</label><input name="headline" maxlength="180" value="${esc(c.headline||'Welcome to '+(currentUser.tenant?.brand_name||currentUser.tenant?.name||'our network'))}" required></div><div class="field"><label>Welcome message</label><textarea name="welcome_message" rows="3" maxlength="500">${esc(c.welcome_message||'Choose an internet package or enter your voucher to get connected.')}</textarea></div><div class="grid2"><div class="field"><label>Primary colour</label><input name="primary_color" type="color" value="${esc(c.primary_color||'#087bd1')}"></div><div class="field"><label>Background colour</label><input name="background_color" type="color" value="${esc(c.background_color||'#071a2e')}"></div></div><div class="field"><label>Footer text</label><input name="footer_text" maxlength="180" value="${esc(c.footer_text||'Powered by RIS')}"></div><div class="field"><label><input type="checkbox" name="show_packages" ${c.show_packages!==false?'checked':''}> Show internet packages</label></div><div class="field"><label><input type="checkbox" name="show_voucher" ${c.show_voucher!==false?'checked':''}> Allow voucher redemption</label></div><div class="field"><label><input type="checkbox" name="show_registration" ${c.show_registration!==false?'checked':''}> Allow customer name entry</label></div><div class="field"><label><input type="checkbox" name="enabled" ${d.enabled?'checked':''}> Publish customer portal</label></div><button class="btn btn-primary">Save and publish portal</button></form>`:`<p>Your role can preview the portal but cannot change its branding or publishing status.</p>`}<p class="footer-note">Trial mode checkout is simulated. Live payment providers and network access must be configured and verified before real customers are onboarded.</p></div></div><div class="panel portal-preview-panel"><div class="panel-head"><h3>Live preview</h3><span class="badge">Preview</span></div><div class="portal-preview" style="--portal-primary:${esc(c.primary_color||'#087bd1')};--portal-bg:${esc(c.background_color||'#071a2e')}"><div class="portal-preview-card"><div class="portal-preview-brand">${logo('portal-preview-logo')}<b>${esc(currentUser.tenant?.brand_name||currentUser.tenant?.name||'Your ISP')}</b></div><h2>${esc(c.headline||'Welcome to your network')}</h2><p>${esc(c.welcome_message||'Choose an internet package or enter your voucher.')}</p><div class="portal-preview-package"><b>Daily Internet</b><strong>UGX 2,000</strong><small>24 hours · Example preview</small></div><span class="portal-preview-button">Continue</span><small>${esc(c.footer_text||'Powered by RIS')}</small></div></div><div class="panel-body"><b>Customer URL</b><p class="mono">${esc(location.origin+d.portal_url)}</p><button class="btn btn-light btn-block" data-action="copy-portal-url" data-url="${esc(location.origin+d.portal_url)}">Copy customer portal link</button></div></div></div>`;
}

async function loadSettings(el){const canManage=['owner','admin'].includes(currentUser.role);const [d,i,p]=await Promise.all([api('/api/tenant/settings'),api('/api/integrations/status'),api('/api/tenant/integrations')]);const t=d.tenant;const ps=p.providers||{};const ii=i.integrations||{};el.innerHTML=pageHead('Workspace settings','Manage branding and configure payment credentials securely for this ISP.')+`<div class="split"><div class="panel"><div class="panel-head"><h3>Branding and identity</h3></div><div class="panel-body">${canManage?`<form id="settingsForm"><div class="field"><label>ISP business name</label><input name="name" value="${esc(t.name)}"></div><div class="field"><label>Customer-facing brand name</label><input name="brand_name" value="${esc(t.brand_name||t.name)}"></div><div class="grid2"><div class="field"><label>Primary brand colour</label><input name="brand_primary" value="${esc(t.brand_primary||'#087bd1')}"></div><div class="field"><label>Custom domain</label><input name="custom_domain" value="${esc(t.custom_domain||'')}" placeholder="portal.example.com"></div></div><button class="btn btn-primary">Save workspace settings</button></form>`:`<p class="footer-note">Your role can inspect integration health. Business identity and branding changes are restricted to the ISP owner or administrator.</p>`}<p class="footer-note">When this custom domain resolves to your RIS deployment, the app automatically loads this ISP's public captive portal via <code>/api/public/portal-by-host</code>. Point DNS and TLS to your reverse proxy to activate it.</p></div></div><div class="panel"><div class="panel-head"><h3>Integration health</h3></div><div class="panel-body"><div class="stat-top">Gmail SMTP <b>${statusBadge(ii.gmail_smtp?'Configured':'Missing')}</b></div><hr style="border:0;border-top:1px solid var(--line);margin:11px 0"><div class="stat-top">Africa's Talking SMS <b>${statusBadge(ii.africas_talking_sms?'Configured':'Missing')}</b></div><hr style="border:0;border-top:1px solid var(--line);margin:11px 0"><div class="stat-top">Flutterwave <b>${statusBadge(ps.flutterwave?.configured?'Credentials saved':'Not configured')}</b></div><hr style="border:0;border-top:1px solid var(--line);margin:11px 0"><div class="stat-top">MTN MoMo <b>${statusBadge(ps.mtn_momo?.configured?'Credentials saved':'Not configured')}</b></div><hr style="border:0;border-top:1px solid var(--line);margin:11px 0"><div class="stat-top">Airtel Money <b>${statusBadge(ps.airtel_money?.configured?'Credentials saved':'Not configured')}</b></div><hr style="border:0;border-top:1px solid var(--line);margin:11px 0"><div class="stat-top">SMS Forwarder <b>${statusBadge(ii.sms_forwarder_enabled?'Enabled':'Not configured')}</b></div><hr style="border:0;border-top:1px solid var(--line);margin:11px 0"><div class="stat-top">MikroTik Router <b>${statusBadge(ii.mikrotik_live_enabled?'Online':ii.mikrotik_credentials_present?'Saved (unverified)':'Not configured')}</b></div><hr style="border:0;border-top:1px solid var(--line);margin:11px 0"><div class="stat-top">FreeRADIUS SQL <b>${statusBadge(ii.freeradius_live_enabled?'Ready':'Not configured')}</b></div><p class="footer-note">Credentials are encrypted at rest. Engine: <b>${esc(ii.database_engine||'sqlite')}</b> · Payment mode: <b>${esc(ii.payment_mode||'demo')}</b></p></div></div></div><div class="grid2"><div class="panel"><div class="panel-head"><h3>Flutterwave checkout</h3></div><div class="panel-body">${canManage?`<form id="flutterwaveSettingsForm"><div class="field"><label>Secret key</label><input name="secret_key" type="password" autocomplete="new-password" placeholder="Leave blank to keep existing"></div><div class="field"><label>Webhook secret hash</label><input name="webhook_secret" type="password" autocomplete="new-password" placeholder="Leave blank to keep existing"></div><div class="field"><label>Environment</label><select name="environment"><option value="test">Test / sandbox</option><option value="live">Live</option></select></div><button class="btn btn-primary">Save Flutterwave credentials</button></form>`:''}<button class="btn btn-light" data-action="test-provider" data-provider="flutterwave">Test credentials</button></div></div><div class="panel"><div class="panel-head"><h3>MTN MoMo Collections</h3></div><div class="panel-body">${canManage?`<form id="mtnSettingsForm"><div class="field"><label>API user UUID</label><input name="api_user" autocomplete="off"></div><div class="field"><label>API key</label><input name="api_key" type="password" autocomplete="new-password"></div><div class="field"><label>Collections subscription key</label><input name="subscription_key" type="password" autocomplete="new-password"></div><div class="grid2"><div class="field"><label>Environment</label><select name="environment"><option value="sandbox">Sandbox</option><option value="production">Production</option></select></div><div class="field"><label>Target environment</label><input name="target_environment" value="mtnuganda"></div></div><button class="btn btn-primary">Save MTN credentials</button></form>`:''}<button class="btn btn-light" data-action="test-provider" data-provider="mtn_momo">Test credentials</button></div></div></div><div class="panel"><div class="panel-head"><h3>Airtel Money Uganda</h3></div><div class="panel-body">${canManage?`<form id="airtelSettingsForm"><div class="field"><label>Client ID</label><input name="client_id" autocomplete="off"></div><div class="field"><label>Client secret</label><input name="client_secret" type="password" autocomplete="new-password"></div><div class="grid2"><div class="field"><label>Environment</label><select name="environment"><option value="sandbox">Sandbox</option><option value="production">Production</option></select></div><div class="field"><label>Country / Currency</label><input name="country_code" value="UG" readonly></div></div><button class="btn btn-primary">Save Airtel Money credentials</button></form>`:''}<button class="btn btn-light" data-action="test-provider" data-provider="airtel_money">Test credentials</button></div></div><div class="panel"><div class="panel-head"><h3>Android SMS Forwarder (MoMo/Airtel SMS)</h3></div><div class="panel-body">${canManage?`<form id="smsForwarderForm"><div class="field"><label>Bearer webhook token (min 16 chars)</label><input name="webhook_token" type="password" minlength="16" autocomplete="new-password" placeholder="Generate a strong token"></div><button class="btn btn-primary">Save SMS forwarder token</button></form>`:''}<p class="footer-note">Webhook URL: <code class="mono">${esc(location.origin)}/api/webhooks/sms/${esc(t.slug)}</code></p></div></div><div class="panel"><div class="panel-body"><b>Workspace status:</b> ${statusBadge(t.status)} &nbsp; <b>Plan:</b> ${esc(t.plan)} &nbsp; <b>Trial ends:</b> ${fmtDate(t.trial_ends_at)}</div></div>`;}
async function loadAccount(el){const mfaOn=Boolean(currentUser.mfa_enabled);el.innerHTML=pageHead('My account','Update your sign-in password and two-factor authentication.')+`<div class="split"><div class="panel"><div class="panel-head"><h3>Account details</h3></div><div class="panel-body"><p><b>${esc(currentUser.full_name)}</b><br><span class="footer-note">${esc(currentUser.email)} · ${esc(currentUser.role.replace('_',' '))}</span></p><form id="changePasswordForm" style="max-width:520px"><div class="field"><label>Current password</label><input name="current_password" type="password" required autocomplete="current-password"></div><div class="field"><label>New password</label><input name="new_password" type="password" minlength="12" required autocomplete="new-password"><small>Use at least 12 characters. Other active sessions will be signed out.</small></div><button class="btn btn-primary">Update password</button></form></div></div><div class="panel"><div class="panel-head"><h3>Two-factor authentication (TOTP)</h3>${statusBadge(mfaOn?'active':'pending')}</div><div class="panel-body"><p class="footer-note">${mfaOn?'Authenticator-app 2FA is enabled on your account. You will be asked for a 6-digit code whenever you sign in.':'Protect your account with Google Authenticator, Authy, or any RFC 6238 TOTP app.'}</p>${mfaOn?`<button type="button" class="btn btn-danger" data-action="mfa-disable">Disable 2FA</button>`:`<button type="button" class="btn btn-primary" data-action="mfa-setup">Set up 2FA</button>`}<div id="mfaSetupBox" style="margin-top:14px"></div></div></div></div>`;}
async function loadTenants(el){const d=await api('/api/platform/tenants');el.innerHTML=pageHead('ISP workspaces','Create, release and manage the independent businesses registered on RIS.')+`<div class="panel"><div class="panel-head"><h3>Release / create ISP workspace</h3></div><div class="panel-body"><form id="platformCreateTenantForm" class="form-grid"><div class="field"><label>ISP business name</label><input name="isp_name" required></div><div class="field"><label>Workspace slug</label><input name="workspace" placeholder="kampala-net" required></div><div class="field"><label>Owner full name</label><input name="owner_name" required></div><div class="field"><label>Owner email</label><input name="email" type="email" required></div><div class="field"><label>Owner phone</label><input name="phone" placeholder="+2567XXXXXXXX" required></div><div class="field"><label>Owner password (min 12 chars)</label><input name="password" type="password" minlength="12" required autocomplete="new-password"></div><div class="field"><label>Plan</label><select name="plan_code"><option value="starter">Starter</option><option value="growth">Growth</option><option value="scale">Scale</option><option value="enterprise">Enterprise</option></select></div><div class="field"><label>Status</label><select name="status"><option value="active">Active</option><option value="trial">Trial (14 days)</option></select></div><div class="form-actions"><button class="btn btn-primary">Release ISP workspace</button></div></form></div></div><div class="panel"><div class="panel-head"><h3>Registered ISPs (${d.items.length})</h3></div>${table(['Business','Workspace','Owner email','Plan','Customers','Status','Actions'],d.items.map(x=>`<tr><td><b>${esc(x.name)}</b></td><td class="mono">${esc(x.slug)}</td><td>${esc(x.email)}</td><td>${esc(x.plan)}</td><td>${esc(x.customers_count)}</td><td>${statusBadge(x.status)}</td><td><button class="btn btn-light btn-small" data-action="tenant-plan" data-id="${esc(x.id)}" data-plan="${esc(x.plan)}">Plan</button> <button class="btn btn-light btn-small" data-action="tenant-status" data-id="${esc(x.id)}" data-status="${x.status==='suspended'?'active':'suspended'}">${x.status==='suspended'?'Activate':'Suspend'}</button></td></tr>`))}</div>`;}
async function loadPortal(el){const [p,s,n,tkt,usg]=await Promise.all([api('/api/portal/packages'),api('/api/portal/summary'),api('/api/portal/network-credentials'),api('/api/tickets').catch(()=>({items:[]})),api('/api/usage').catch(()=>({summary:{bytes_in:0,bytes_out:0,active_sessions:0},items:[]}))]);const active=s.subscriptions.filter(x=>x.status==='active'&&new Date(x.expires_at)>new Date());const providers=p.payment_providers||{};const anyLive=providers.flutterwave?.configured||providers.mtn_momo?.configured||providers.airtel_money?.configured;const us=usg.summary||{};el.innerHTML=pageHead('Your internet account','Buy internet packages, redeem vouchers, check usage records, manage access credentials and request support.')+`<div class="stats">${statCard('Customer',esc(s.customer.name),'♙',esc(s.customer.phone))}${statCard('Active subscriptions',active.length,'◈')}${statCard('Data used',fmtBytes((us.bytes_in||0)+(us.bytes_out||0)),'◔',`${Number(us.active_sessions||0)} active session(s)`)}${statCard('Payment records',s.payments.length,'⇄')}</div><div class="panel"><div class="panel-head"><h3>Redeem a voucher</h3></div><div class="panel-body"><form id="customerVoucherForm" class="inline-tools"><input name="code" placeholder="Enter voucher code" required autocomplete="off" style="min-width:220px"><button class="btn btn-primary">Redeem voucher</button></form><div id="customerVoucherResult" style="margin-top:10px"></div></div></div><div class="panel"><div class="panel-head"><h3>Available packages</h3></div><div class="panel-body"><div class="package-grid">${p.items.map(x=>`<div class="package-card"><h3>${esc(x.name)}</h3><div class="price">${money(x.price_minor)} <small>/ ${esc(x.validity_hours)} hours</small></div><div class="package-meta"><span>${x.data_limit_mb?esc(x.data_limit_mb)+' MB data':'Unlimited data'}</span><span>Download: ${esc(x.speed_down_kbps||'default')} Kbps</span><span>Upload: ${esc(x.speed_up_kbps||'default')} Kbps</span></div>${providers.flutterwave?.configured?`<button class="btn btn-primary btn-block" data-action="purchase" data-provider="flutterwave" data-id="${esc(x.id)}">Pay with Flutterwave</button>`:''}${providers.mtn_momo?.configured?`<button class="btn btn-light btn-block" style="margin-top:7px" data-action="purchase" data-provider="mtn_momo" data-id="${esc(x.id)}">Pay with MTN MoMo</button>`:''}${providers.airtel_money?.configured?`<button class="btn btn-light btn-block" style="margin-top:7px" data-action="purchase" data-provider="airtel_money" data-id="${esc(x.id)}">Pay with Airtel Money</button>`:''}${!anyLive?`<button class="btn btn-primary btn-block" data-action="purchase" data-provider="demo" data-id="${esc(x.id)}">Test purchase (demo)</button>`:''}</div>`).join('')||'<p>No packages are currently available from your ISP.</p>'}</div></div></div><div class="panel"><div class="panel-head"><h3>Hotspot / PPPoE login</h3><button class="btn btn-light" data-action="refresh-network">Refresh credentials</button></div><div class="panel-body">${n.account?`<div class="creds-box"><div class="creds-row"><span>Username</span><div><code>${esc(n.account.username)}</code> <button type="button" class="btn btn-light btn-small" data-action="copy-text" data-text="${esc(n.account.username)}">Copy</button></div></div><div class="creds-row"><span>Password</span><div><code>${esc(n.account.password)}</code> <button type="button" class="btn btn-light btn-small" data-action="copy-text" data-text="${esc(n.account.password)}">Copy</button></div></div></div><p class="footer-note">Provisioning status: ${statusBadge(n.account.provision_status)}. Keep these credentials private.</p>`:`<p>${esc(n.message||'Network access credentials will appear after a confirmed purchase or voucher redemption.')}</p>`}</div></div><div class="panel"><div class="panel-head"><h3>Data usage</h3></div><div class="panel-body"><div class="grid2"><div><small class="footer-note">Downloaded</small><p><b>${fmtBytes(us.bytes_in)}</b></p></div><div><small class="footer-note">Uploaded</small><p><b>${fmtBytes(us.bytes_out)}</b></p></div></div>${table(['Service','Download','Upload','Uptime','State'],(usg.items||[]).slice(0,10).map(x=>`<tr><td>${esc(x.service_type)}</td><td>${fmtBytes(x.bytes_in)}</td><td>${fmtBytes(x.bytes_out)}</td><td>${fmtDuration(x.uptime_seconds)}</td><td>${statusBadge(x.active?'active':'expired')}</td></tr>`),'No usage sessions recorded yet.')}</div></div><div class="split"><div class="panel"><div class="panel-head"><h3>My subscriptions</h3></div>${table(['Package','Status','Start','Expires'],s.subscriptions.map(x=>`<tr><td><b>${esc(x.package_name)}</b></td><td>${statusBadge(new Date(x.expires_at)>new Date()?x.status:'expired')}</td><td>${fmtDate(x.starts_at)}</td><td>${fmtDate(x.expires_at)}</td></tr>`))}</div><div class="panel"><div class="panel-head"><h3>My payments</h3></div>${table(['Reference','Amount','Status','Action'],s.payments.map(x=>`<tr><td class="mono">${esc(x.reference)}</td><td>${money(x.amount_minor)}</td><td>${statusBadge(x.status)}</td><td>${x.status==='pending'?`<div class="action-row"><button class="btn btn-light btn-small" data-action="verify-payment" data-id="${esc(x.id)}">Verify</button>${x.provider==='demo'?`<button class="btn btn-primary btn-small" data-action="demo-confirm-payment" data-id="${esc(x.id)}">Confirm demo</button>`:''}</div>`:'—'}</td></tr>`))}</div></div><div class="panel"><div class="panel-head"><h3>Support tickets</h3></div><div class="panel-body"><form id="ticketForm" class="grid2" style="margin-bottom:14px"><div class="field"><label>Subject</label><input name="subject" required></div><div class="field"><label>Message</label><input name="message" required></div><div class="form-actions"><button class="btn btn-primary">Send ticket</button></div></form>${table(['Ticket','Subject','Status','Reply'],(tkt.items||[]).map(x=>`<tr><td class="mono">${esc(x.id)}</td><td>${esc(x.subject)}</td><td>${statusBadge(x.status)}</td><td>${esc(x.reply||'—')}</td></tr>`),'No support tickets yet.')}</div></div>`;}

async function loadBilling(el){
 if(currentUser.role==='platform_admin'){
  const d=await api('/api/platform/billing');const s=d.summary;
  el.innerHTML=pageHead('RIS SaaS billing','Manage recurring software subscriptions billed to ISP businesses.')+`<div class="stats">${statCard('Subscription invoices',s.invoice_count,'▧')}${statCard('Collected',money(s.collected),'↗')}${statCard('Outstanding',money(s.outstanding),'◷')}${statCard('Available plans',d.plans.length,'◈')}</div><div class="panel"><div class="panel-head"><h3>Platform billing ledger</h3></div>${table(['ISP','Workspace','Plan','Amount','Status','Due date','Created'],d.invoices.map(x=>`<tr><td><b>${esc(x.tenant_name)}</b></td><td>${esc(x.tenant_slug)}</td><td>${esc(x.plan_code)}</td><td>${money(x.amount)}</td><td>${statusBadge(x.status)}</td><td>${fmtDate(x.due_at)}</td><td>${fmtDate(x.created_at)}</td></tr>`))}</div>`;
  return;
 }
 const [d,u]=await Promise.all([api('/api/tenant/billing'),api('/api/tenant/usage')]);
 const sub=d.subscription;const usage=u.usage||{};const limits=u.limits||{};
 const customers=`${Number(usage.customers||0).toLocaleString()} / ${Number(limits.customers||0).toLocaleString()}`;
 const routers=`${Number(usage.routers||0).toLocaleString()} / ${Number(limits.routers||0).toLocaleString()}`;
 const featureText=Object.entries(u.features||{}).filter(([,enabled])=>enabled).map(([name])=>name.replaceAll('_',' ')).join(' · ')||'Core billing';
 el.innerHTML=pageHead('RIS subscription','Manage the software plan and subscription billing for this ISP. This is separate from money collected from your customers.')+`<div class="stats">${statCard('Current plan',esc(sub?.plan_name||'Starter'),'◈')}${statCard('Subscription status',esc(sub?.status||'trial'),'✓')}${statCard('Customer allowance',customers,'♙')}${statCard('Router allowance',routers,'⌁')}</div><div class="panel"><div class="panel-head"><h3>Plan usage and entitlements</h3></div><div class="panel-body"><div class="stat-top"><span>Next billing date</span><b>${fmtDate(sub?.next_invoice_at)}</b></div><p class="footer-note">Enabled features: ${esc(featureText)}. ${Number(usage.agents||0).toLocaleString()} registered agents.</p></div></div><div class="panel"><div class="panel-head"><h3>Available RIS plans</h3></div><div class="panel-body"><form id="chooseSaasPlanForm" class="form-grid"><div class="field"><label>Plan</label><select name="plan_code">${d.plans.map(x=>`<option value="${x.code}" ${sub?.plan_code===x.code?'selected':''}>${esc(x.name)} · ${money(x.monthly_price)} / month · ${Number(x.max_customers).toLocaleString()} customers · ${x.max_routers} routers</option>`).join('')}</select></div><div class="field"><label>Billing cycle</label><select name="billing_cycle"><option value="monthly">Monthly</option><option value="annual">Annual</option></select></div><div class="form-actions"><button class="btn btn-primary">Create plan invoice</button></div></form></div></div><div class="panel"><div class="panel-head"><h3>Subscription invoices</h3></div>${table(['Invoice','Plan','Amount','Status','Due date','Action'],d.invoices.map(x=>`<tr><td class="mono">${esc(x.id)}</td><td>${esc(x.plan_code||'')}</td><td>${money(x.amount)}</td><td>${statusBadge(x.status)}</td><td>${fmtDate(x.due_at)}</td><td>${x.status!=='paid'?`<button class="btn btn-light" data-action="pay-saas-invoice" data-id="${esc(x.id)}">${d.payment_mode==='demo'?'Confirm demo payment':'Pay invoice'}</button>`:'Paid'}</td></tr>`))}</div>`;
}

app.addEventListener('click',async e=>{
 const opener=e.target.closest('[data-open-auth]');if(opener){authMode=opener.dataset.openAuth;activeChallenge=null;otpPurpose='';lastRegistration=null;renderAuth();window.scrollTo({top:0,behavior:'instant'});return}
 const home=e.target.closest('[data-home]');if(home){e.preventDefault();currentUser=null;authMode='login';activeChallenge=null;otpPurpose='';lastRegistration=null;renderLanding();return}
 const auth=e.target.closest('[data-auth]');if(auth){authMode=auth.dataset.auth;activeChallenge=null;lastRegistration=null;renderAuth();return}
 const cm=e.target.closest('[data-customer-mode]');if(cm){lastRegistration={kind:cm.dataset.customerMode};renderAuth();return}
 const view=e.target.closest('[data-view]');if(view){setView(view.dataset.view);document.getElementById('sidebar')?.classList.remove('open');return}
 const action=e.target.closest('[data-action]');if(!action)return;
 try{
  if(action.dataset.action==='cancel-otp'){activeChallenge=null;otpPurpose='';lastRegistration=null;authMode='login';renderAuth();return}
  if(action.dataset.action==='forgot-password'){activeChallenge=null;otpPurpose='';lastRegistration=null;authMode='reset';renderAuth();return}
  if(action.dataset.action==='logout'){stopPortalPoll();await api('/api/auth/logout','POST',{});currentUser=null;activeChallenge=null;await refreshCsrf();authMode='login';renderLanding();return}
  if(action.dataset.action==='copy-text'){await navigator.clipboard.writeText(action.dataset.text||'');showToast('Copied to clipboard.','success',2000);return}
  if(action.dataset.action==='hotspot-buy'){
   stopPortalPoll();
   let name='Guest Customer';
   if(document.querySelector('.public-hotspot')?.dataset.registration!=='no'){
    const f=await openFormModal('Trial purchase',[{name:'name',label:'Your full name',placeholder:'e.g. Sarah Nakato',required:true}],'Continue');
    if(!f)return;
    name=f.name;
   }
   const d=await api('/api/public/portal/'+encodeURIComponent(pathPortalSlug)+'/purchase','POST',{package_id:action.dataset.id,name});
   const ok=await openConfirmModal('Confirm trial checkout',`TRIAL CHECKOUT ONLY\n${d.currency} ${Number(d.amount).toLocaleString('en-UG')}\nNo real money will be collected. Simulate successful payment?`,'Simulate payment');
   if(!ok)return;
   const result=await api('/api/public/portal/'+encodeURIComponent(pathPortalSlug)+'/purchase/'+d.payment_id+'/confirm','POST',{demo_token:d.demo_token});
   document.getElementById('hotspot-result').innerHTML=renderHotspotSuccess(result.message,result.expires_at,result.network_credentials||null);
   showToast('Trial access activated.','success');
   return;
  }
  if(action.dataset.action==='hotspot-live-buy'){
   stopPortalPoll();
   const f=await openFormModal('Pay with '+action.dataset.provider.replace('_',' '),[{name:'name',label:'Your full name',placeholder:'Sarah Nakato',required:true},{name:'phone',label:'Mobile Money phone',placeholder:'+2567XXXXXXXX',required:true}],'Proceed to pay');
   if(!f)return;
   const d=await api('/api/public/portal/'+encodeURIComponent(pathPortalSlug)+'/checkout','POST',{package_id:action.dataset.id,provider:action.dataset.provider,name:f.name,phone:f.phone});
   if(d.checkout_url){location.href=d.checkout_url;return}
   const box=document.getElementById('hotspot-result');
   if(box){
    const stTok=d.status_token||'';
    box.innerHTML=notice(`${d.message} Reference: ${d.reference}. Waiting for confirmation…`,'info')+`<div style="margin-top:8px"><button type="button" class="btn btn-primary btn-block" data-action="hotspot-verify-payment" data-id="${esc(d.payment_id)}" data-token="${esc(stTok)}">Verify Payment & Connect</button></div>`;
    let checks=0;
    portalPollTimer=setInterval(async()=>{
     checks++;
     if(checks>10||!document.getElementById('hotspot-result')){stopPortalPoll();return}
     try{
      const vr=await api('/api/public/portal/'+encodeURIComponent(pathPortalSlug)+'/payments/'+encodeURIComponent(d.payment_id)+'/verify','POST',{status_token:stTok});
      if(vr.status==='paid'||vr.network_credentials){stopPortalPoll();box.innerHTML=renderHotspotSuccess(vr.message||'Payment confirmed!',vr.expires_at,vr.network_credentials||null);showToast('Payment confirmed!','success');}
     }catch(err){}
    },6000);
   }
   return;
  }
  if(action.dataset.action==='hotspot-verify-payment'){
   const vr=await api('/api/public/portal/'+encodeURIComponent(pathPortalSlug)+'/payments/'+encodeURIComponent(action.dataset.id)+'/verify','POST',{status_token:action.dataset.token||''});
   const box=document.getElementById('hotspot-result');
   if(vr.status==='paid'||vr.network_credentials){stopPortalPoll();if(box)box.innerHTML=renderHotspotSuccess(vr.message||'Payment confirmed!',vr.expires_at,vr.network_credentials||null);showToast('Payment confirmed!','success');}
   else{showToast(vr.message||'Payment is still pending confirmation.','warn');}
   return;
  }
  if(action.dataset.action==='hotspot-open-login'){stopPortalPoll();authMode='customer';lastRegistration=null;renderAuth();return}
  if(action.dataset.action==='preview-portal'){window.open(action.dataset.url,'_blank','noopener');return}
  if(action.dataset.action==='copy-portal-url'){await navigator.clipboard.writeText(action.dataset.url);showToast('Portal link copied.','success');return}
  if(action.dataset.action==='toggle-menu'){document.getElementById('sidebar')?.classList.toggle('open');return}
  if(action.dataset.action==='public-menu'){document.querySelector('.site-header')?.classList.toggle('menu-open');return}
  if(action.dataset.action==='toggle-package'){await api('/api/packages/'+action.dataset.id,'PATCH',{active:Number(action.dataset.active)});showToast('Package updated.','success');await loadView('packages');return}
  if(action.dataset.action==='edit-package'){
   const routers=await api('/api/routers').catch(()=>({items:[]}));
   const routerOpts=[{value:'',label:'Any online router'}].concat((routers.items||[]).map(r=>({value:r.id,label:`${r.name} (${r.host})`})));
   const f=await openFormModal('Edit package',[
    {name:'name',label:'Package name',value:action.dataset.name||'',required:true},
    {name:'price_minor',label:'Price (UGX)',type:'number',min:0,value:action.dataset.price||'0',required:true},
    {name:'validity_hours',label:'Validity (hours)',type:'number',min:1,value:action.dataset.hours||'24',required:true},
    {name:'data_limit_mb',label:'Data limit (MB, 0 = unlimited)',type:'number',min:0,value:action.dataset.data||'0'},
    {name:'speed_down_kbps',label:'Download speed (Kbps)',type:'number',min:0,value:action.dataset.down||'0'},
    {name:'speed_up_kbps',label:'Upload speed (Kbps)',type:'number',min:0,value:action.dataset.up||'0'},
    {name:'device_limit',label:'Device limit',type:'number',min:1,value:action.dataset.devices||'1'},
    {name:'router_id',label:'Target router',type:'select',value:action.dataset.router||'',options:routerOpts},
    {name:'ip_pool',label:'IP pool (optional)',value:action.dataset.pool||''}
   ],'Update package');
   if(!f)return;
   await api('/api/packages/'+action.dataset.id,'PATCH',{name:f.name,price_minor:Number(f.price_minor),validity_hours:Number(f.validity_hours),data_limit_mb:Number(f.data_limit_mb||0),speed_down_kbps:Number(f.speed_down_kbps||0),speed_up_kbps:Number(f.speed_up_kbps||0),device_limit:Number(f.device_limit||1),router_id:f.router_id||null,ip_pool:f.ip_pool||''});
   showToast('Package updated.','success');await loadView('packages');return;
  }
  if(action.dataset.action==='delete-package'){if(!await openConfirmModal('Delete package','Delete this package? Existing historical records remain linked.','Delete',true))return;await api('/api/packages/'+action.dataset.id,'DELETE',{});showToast('Package deleted.','success');await loadView('packages');return}
  if(action.dataset.action==='filter-vouchers'){voucherStatusFilter=document.getElementById('voucherStatusFilter')?.value||'';await loadView('vouchers');return}
  if(action.dataset.action==='assign-voucher-batch'){
   const [v,ag]=await Promise.all([api('/api/vouchers'),api('/api/agents')]);
   const batches=[...new Set(v.items.filter(x=>x.status==='unused').map(x=>x.batch_id))];
   if(!batches.length||!ag.items.length){showToast('Need at least one unused voucher batch and one agent.','warn');return}
   const f=await openFormModal('Assign voucher batch',[
    {name:'batch_id',label:'Voucher batch',type:'select',options:batches.map(b=>({value:b,label:b})),required:true},
    {name:'agent_id',label:'Agent',type:'select',options:ag.items.map(a=>({value:a.id,label:`${a.name} (${a.commission_rate}%)`})),required:true}
   ],'Assign batch');
   if(!f)return;
   const r=await api('/api/vouchers/assign-batch','POST',f);
   showToast(`Assigned ${r.updated||r.assigned||0} vouchers.`,'success');await loadView('vouchers');return;
  }
  if(action.dataset.action==='revoke-voucher'){if(!await openConfirmModal('Revoke voucher',`Revoke unused voucher ${action.dataset.code}?`,'Revoke',true))return;await api('/api/vouchers/'+encodeURIComponent(action.dataset.code),'PATCH',{status:'revoked'});showToast('Voucher revoked.','success');await loadView('vouchers');return}
  if(action.dataset.action==='print-vouchers'){window.print();return}
  if(action.dataset.action==='export-vouchers-csv'){const d=await api('/api/vouchers');const csv=['code,package,batch,agent,status,created'].concat(d.items.map(v=>[csvCell(v.code),csvCell(v.package_name||''),csvCell(v.batch_id),csvCell(v.assigned_agent||''),csvCell(v.status),csvCell(v.created_at)].join(','))).join('\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='ris-vouchers.csv';a.click();showToast('Voucher CSV exported.','success');return}
  if(action.dataset.action==='export-payments-csv'){const d=await api('/api/payments');const csv=['reference,customer,amount,provider,status,created'].concat(d.items.map(p=>[csvCell(p.reference),csvCell(p.customer_name||''),csvCell(p.amount_minor),csvCell(p.provider),csvCell(p.status),csvCell(p.created_at)].join(','))).join('\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='ris-payments.csv';a.click();showToast('Payments CSV exported.','success');return}
  if(action.dataset.action==='refund-payment'){
   const f=await openFormModal('Refund payment · '+(action.dataset.ref||''),[{name:'reason',label:'Refund reason',type:'textarea',required:true,minlength:3,placeholder:'Reason for refund / reversal'}],'Confirm refund');
   if(!f)return;
   const r=await api('/api/payments/'+action.dataset.id+'/refund','POST',f);
   showToast(r.message||'Payment refunded.','success');await loadView('payments');return;
  }
  if(action.dataset.action==='mfa-setup'){
   const r=await api('/api/auth/mfa/setup','POST',{});
   const box=document.getElementById('mfaSetupBox');
   if(box){
    box.innerHTML=`<div class="creds-box"><div class="creds-row"><span>Secret key</span><div><code>${esc(r.secret)}</code> <button type="button" class="btn btn-light btn-small" data-action="copy-text" data-text="${esc(r.secret)}">Copy</button></div></div><small class="footer-note" style="margin:0;overflow-wrap:anywhere">URI: ${esc(r.otpauth_uri)}</small></div><form id="mfaEnableForm" class="inline-tools" style="margin-top:10px"><input name="code" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" placeholder="6-digit code" required style="min-width:160px"><button type="submit" class="btn btn-primary">Enable 2FA</button></form>`;
    document.getElementById('mfaEnableForm')?.addEventListener('submit',async ev=>{
     ev.preventDefault();
     const code=new FormData(ev.target).get('code');
     try{const en=await api('/api/auth/mfa/enable','POST',{code});currentUser.mfa_enabled=true;showToast(en.message||'2FA enabled.','success');await loadView('account');}
     catch(err){showToast(err.message,'error')}
    });
   }
   return;
  }
  if(action.dataset.action==='mfa-disable'){
   const f=await openFormModal('Disable two-factor authentication',[{name:'password',label:'Current password',type:'password',required:true},{name:'code',label:'Current 6-digit authenticator code',inputmode:'numeric',required:true}],'Disable 2FA');
   if(!f)return;
   const r=await api('/api/auth/mfa/disable','POST',f);
   currentUser.mfa_enabled=false;showToast(r.message||'2FA disabled.','success');await loadView('account');return;
  }
  if(action.dataset.action==='verify-payment'){const r=await api('/api/payments/'+action.dataset.id+'/verify','POST',{});showToast(r.message||('Payment status: '+r.status),r.status==='paid'?'success':'info');await loadView(currentView);return}
  if(action.dataset.action==='demo-confirm-payment'){if(!await openConfirmModal('Confirm demo payment','DEVELOPMENT SIMULATION ONLY: No real money is collected. Mark this payment paid?','Confirm demo'))return;const r=await api('/api/payments/'+action.dataset.id+'/demo-confirm','POST',{});showToast(r.message||'Demo payment confirmed.','success');await loadView(currentView);return}
  if(action.dataset.action==='pay-invoice-manual'){
   const f=await openFormModal('Record manual payment',[
    {name:'provider',label:'Payment method',type:'select',value:'cash',options:['cash','mtn_momo','airtel_money','bank'],required:true},
    {name:'reference',label:'Receipt / reference number (optional)',placeholder:'e.g. MOMO-12345'}
   ],'Record paid');
   if(!f)return;
   await api('/api/invoices/'+action.dataset.id+'/pay','POST',{provider:f.provider,reference:f.reference||''});
   showToast('Invoice marked paid.','success');await loadView('invoices');return;
  }
  if(action.dataset.action==='cancel-invoice'){if(!await openConfirmModal('Cancel invoice','Cancel this unpaid invoice?','Cancel invoice',true))return;await api('/api/invoices/'+action.dataset.id,'PATCH',{status:'cancelled'});showToast('Invoice cancelled.','success');await loadView('invoices');return}
  if(action.dataset.action==='router-edit'){
   const f=await openFormModal('Edit router',[
    {name:'name',label:'Router name',value:action.dataset.name||'',required:true},
    {name:'host',label:'Management host / IP',value:action.dataset.host||'',required:true},
    {name:'use_ssl',label:'Transport',type:'select',value:action.dataset.ssl||'1',options:[{value:'1',label:'API-SSL (TLS)'},{value:'0',label:'Plain API (VPN/LAN)'}]},
    {name:'api_port',label:'API port',type:'number',min:1,max:65535,value:action.dataset.port||'8729',required:true},
    {name:'site',label:'Site / location',value:action.dataset.site||''},
    {name:'auto_provision',label:'Auto-provision subscribers',type:'select',value:action.dataset.auto||'1',options:[{value:'1',label:'Enabled'},{value:'0',label:'Disabled'}]}
   ],'Update router');
   if(!f)return;
   await api('/api/routers/'+action.dataset.id,'PATCH',{name:f.name,host:f.host,api_port:Number(f.api_port),site:f.site,use_ssl:f.use_ssl==='1',auto_provision:f.auto_provision==='1'});
   showToast('Router updated.','success');await loadView('routers');return;
  }
  if(action.dataset.action==='router-sync'){const r=await api('/api/routers/'+action.dataset.id+'/sync-subscribers','POST',{});showToast(`Synced ${r.synced} active subscriber(s)`+(r.failed?` (${r.failed} failed).`:'.'),r.failed?'warn':'success');await loadView('routers');return}
  if(action.dataset.action==='router-import'){const r=await api('/api/routers/'+action.dataset.id+'/import-subscribers','POST',{});showToast(`Imported ${r.imported} subscriber(s), skipped ${r.skipped}.`,'success');await loadView('routers');return}
  if(action.dataset.action==='router-delete'){if(!await openConfirmModal('Delete router','Delete this router record and its saved credentials?','Delete',true))return;await api('/api/routers/'+action.dataset.id,'DELETE',{});showToast('Router deleted.','success');await loadView('routers');return}
  if(action.dataset.action==='router-disconnect'){await api('/api/routers/'+action.dataset.id+'/disconnect-session','POST',{username:action.dataset.username});showToast('Disconnect requested for '+action.dataset.username,'success');return}
  if(action.dataset.action==='sync-usage'){const r=await api('/api/usage/sync','POST',{});showToast(r.message||`Synced ${r.ingested} session(s) from ${r.source}.`,r.ingested?'success':'info');await loadView('usage');return}
  if(action.dataset.action==='agent-ledger'){
   const r=await api('/api/agents/'+action.dataset.id+'/transactions');
   const html=table(['Date','Kind','Amount','Balance after','Reference','Note'],(r.items||[]).map(t=>`<tr><td>${fmtDate(t.created_at)}</td><td>${esc(t.kind)}</td><td>${money(t.amount_minor)}</td><td>${money(t.balance_after_minor)}</td><td class="mono">${esc(t.reference||'—')}</td><td>${esc(t.note||'—')}</td></tr>`),'No wallet transactions recorded yet.');
   openInfoModal('Agent ledger · '+(action.dataset.name||''),html);return;
  }
  if(action.dataset.action==='agent-topup'){
   const f=await openFormModal(`Agent ${action.dataset.kind}`,[
    {name:'amount_minor',label:'Amount (UGX)',type:'number',min:1,required:true},
    {name:'note',label:'Note (optional)',placeholder:'Reason or reference'}
   ],action.dataset.kind==='payout'?'Record payout':'Credit wallet');
   if(!f)return;
   await api('/api/agents/'+action.dataset.id+'/topup','POST',{kind:action.dataset.kind,amount_minor:Number(f.amount_minor),note:f.note||''});
   showToast('Agent wallet updated.','success');await loadView('agents');return;
  }
  if(action.dataset.action==='delete-expense'){if(!await openConfirmModal('Delete expense','Delete this expense record?','Delete',true))return;await api('/api/expenses/'+action.dataset.id,'DELETE',{});showToast('Expense deleted.','success');await loadView('expenses');return}
  if(action.dataset.action==='reply-ticket'){
   const f=await openFormModal('Reply to ticket',[
    {name:'reply',label:'Reply',type:'textarea',required:true},
    {name:'status',label:'Status',type:'select',value:action.dataset.status||'resolved',options:['open','in_progress','resolved','closed'],required:true}
   ],'Send reply');
   if(!f)return;
   await api('/api/tickets/'+action.dataset.id,'PATCH',f);
   showToast('Ticket updated.','success');await loadView('tickets');return;
  }
  if(action.dataset.action==='edit-staff-role'){
   const roles=['support','network_admin','finance','agent'].concat(currentUser.role==='owner'?['admin']:[]);
   const f=await openFormModal('Update staff role · '+(action.dataset.name||''),[{name:'role',label:'Role',type:'select',value:action.dataset.role||'support',options:roles,required:true}],'Save role');
   if(!f)return;
   await api('/api/staff/'+action.dataset.id,'PATCH',{role:f.role});
   showToast('Staff role updated.','success');await loadView('staff');return;
  }
  if(action.dataset.action==='reset-staff-password'){
   const f=await openFormModal('Reset staff password · '+(action.dataset.name||''),[{name:'new_password',label:'New password (min 12 chars)',type:'password',minlength:12,required:true,hint:'Existing active sessions for this user will be revoked immediately.'}],'Reset password');
   if(!f)return;
   const r=await api('/api/staff/'+action.dataset.id+'/reset-password','POST',f);
   showToast(r.message||'Password reset.','success');return;
  }
  if(action.dataset.action==='toggle-staff'){await api('/api/staff/'+action.dataset.id,'PATCH',{status:action.dataset.status});showToast('Staff status updated.','success');await loadView('staff');return}
  if(action.dataset.action==='filter-audit'){auditSearchFilter=document.getElementById('auditSearchInput')?.value||'';await loadView('audit');return}
  if(action.dataset.action==='tenant-plan'){
   const f=await openFormModal('Change ISP plan',[{name:'plan_code',label:'Plan',type:'select',value:action.dataset.plan||'starter',options:['starter','growth','scale','enterprise'],required:true}],'Update plan');
   if(!f)return;
   await api('/api/platform/tenants/'+action.dataset.id+'/plan','PATCH',{plan_code:f.plan_code});
   showToast('Tenant plan updated.','success');await loadView('tenants');return;
  }
  if(action.dataset.action==='tenant-status'){await api('/api/platform/tenants/'+action.dataset.id+'/status','PATCH',{status:action.dataset.status});showToast('Tenant status updated.','success');await loadView('tenants');return}
  if(action.dataset.action==='customer-creds'){
   const cid=action.dataset.id, cname=action.dataset.name||'', cpkg=action.dataset.package||'';
   const [net,pkgs]=await Promise.all([api('/api/customers/'+cid+'/network-account'),api('/api/packages')]);
   const activePkgs=pkgs.items.filter(p=>p.active);
   const body=`${net.account?`<div class="creds-box"><div class="creds-row"><span>Username</span><div><code>${esc(net.account.username)}</code> <button type="button" class="btn btn-light btn-small" data-action="copy-text" data-text="${esc(net.account.username)}">Copy</button></div></div><div class="creds-row"><span>Password</span><div><code>${esc(net.account.password)}</code> <button type="button" class="btn btn-light btn-small" data-action="copy-text" data-text="${esc(net.account.password)}">Copy</button></div></div><small class="footer-note" style="margin:0">Provisioning: ${statusBadge(net.account.provision_status)} · Service: ${esc(net.account.service_type)}</small></div>`:`<p class="footer-note">No network credentials created yet for this customer.</p>`}${net.active_subscription?`<p class="footer-note">Active package: <b>${esc(net.active_subscription.package_name)}</b> (expires ${fmtDate(net.active_subscription.expires_at)})</p>`:''}<form id="provisionCustomerForm" data-id="${esc(cid)}" style="margin-top:12px"><div class="field"><label>Package to provision</label><select name="package_id" required>${activePkgs.map(p=>`<option value="${esc(p.id)}" ${p.id===cpkg?'selected':''}>${esc(p.name)} · ${esc(p.service_type)}</option>`).join('')}</select></div><div class="field"><label><input type="checkbox" name="rotate_password"> Rotate password on existing account</label></div><button type="submit" class="btn btn-primary btn-block">${net.account?'Re-provision / sync account':'Provision network account'}</button></form>`;
   openInfoModal('Network credentials · '+cname,body);
   document.getElementById('provisionCustomerForm')?.addEventListener('submit',async ev=>{
    ev.preventDefault();
    const fd=new FormData(ev.target);
    try{
     const res=await api('/api/customers/'+cid+'/provision','POST',{package_id:fd.get('package_id'),rotate_password:fd.has('rotate_password')});
     showToast(`Provisioned ${res.account.username} (${res.account.provision_status}).`,'success');
     closeActiveModal();
     await loadView('customers');
    }catch(err){showToast(err.message,'error')}
   });
   return;
  }
  if(action.dataset.action==='customer-edit'){
   const pkgs=await api('/api/packages');
   const f=await openFormModal('Edit customer',[
    {name:'name',label:'Full name',value:action.dataset.name||'',required:true},
    {name:'email',label:'Email',type:'email',value:action.dataset.email||''},
    {name:'phone',label:'Phone',value:action.dataset.phone||''},
    {name:'address',label:'Address / location',value:action.dataset.address||''},
    {name:'service_type',label:'Service type',type:'select',value:action.dataset.service||'hotspot',options:['hotspot','pppoe']},
    {name:'package_id',label:'Package',type:'select',value:action.dataset.package||'',options:[{value:'',label:'None'}].concat(pkgs.items.filter(p=>p.active).map(p=>({value:p.id,label:`${p.name} (${p.service_type})`})))},
   ],'Save customer');
   if(!f)return;
   await api('/api/customers/'+action.dataset.id,'PATCH',f);
   showToast('Customer updated.','success');await loadView('customers');return;
  }
  if(action.dataset.action==='customer-status'){await api('/api/customers/'+action.dataset.id,'PATCH',{status:action.dataset.status});showToast('Customer status updated.','success');await loadView('customers');return}
  if(action.dataset.action==='customer-archive'){if(!await openConfirmModal('Archive customer','Archive this customer? Their billing history will be retained.','Archive',true))return;await api('/api/customers/'+action.dataset.id,'DELETE',{});showToast('Customer archived.','success');await loadView('customers');return}
  if(action.dataset.action==='customer-restore'){await api('/api/customers/'+action.dataset.id+'/restore','POST',{});showToast('Customer restored as pending.','success');await loadView('customers');return}
  if(action.dataset.action==='search-customers'){customerQuery=document.getElementById('customerSearchInput')?.value||'';await loadView('customers');return}
  if(action.dataset.action==='show-archived'){const d=await api('/api/customers?include_archived=true&status=archived');const content=document.getElementById('viewContent');content.innerHTML=pageHead('Archived customers','Archived records are retained for financial and audit history.')+`<div class="panel"><div class="panel-head"><h3>Archived (${d.items.length})</h3><button class="btn btn-light" data-view="customers">Back to active customers</button></div>${table(['Customer','Email','Phone','Service','Status','Created','Action'],d.items.map(x=>`<tr><td>${esc(x.name)}</td><td>${esc(x.email||'—')}</td><td>${esc(x.phone||'—')}</td><td>${esc(x.service_type)}</td><td>${statusBadge(x.status)}</td><td>${fmtDate(x.created_at)}</td><td><button class="btn btn-light btn-small" data-action="customer-restore" data-id="${esc(x.id)}">Restore as pending</button></td></tr>`))}</div>`;return}
  if(action.dataset.action==='platform-customer-search'){platformCustomerTenant=document.getElementById('platformCustomerTenant')?.value||'';platformCustomerQuery=document.getElementById('platformCustomerSearch')?.value||'';await loadView('customers');return}
  if(action.dataset.action==='platform-customer-archive-filter'){platformCustomerIncludeArchived=!platformCustomerIncludeArchived;await loadView('customers');return}
  if(action.dataset.action==='platform-customer-status'){await api('/api/platform/customers/'+action.dataset.id,'PATCH',{status:action.dataset.status});showToast('Customer updated.','success');await loadView('customers');return}
  if(action.dataset.action==='purchase'){const d=await api('/api/portal/purchase','POST',{package_id:action.dataset.id});if(action.dataset.provider==='demo'){if(!await openConfirmModal('Confirm demo purchase','DEVELOPMENT SIMULATION ONLY: No real money is collected. Continue?','Simulate payment'))return;const result=await api('/api/payments/'+d.payment_id+'/demo-confirm','POST',{});showToast(result.message,'success');await loadView('portal');return}const checkout=await api('/api/payments/'+d.payment_id+'/checkout','POST',{provider:action.dataset.provider});if(checkout.checkout_url){location.href=checkout.checkout_url}else{showToast(checkout.message+' Click Verify once you approve the prompt.','info');await loadView('portal')}return}
  if(action.dataset.action==='router-test'){const r=await api('/api/routers/'+action.dataset.id+'/test','POST',{});showToast(r.message||`${r.identity} · RouterOS ${r.version}`,'success');await loadView('routers');return}
  if(action.dataset.action==='router-inspect'){const rid=action.dataset.id;const r=await api('/api/routers/'+rid+'/status');const target=document.getElementById('viewContent');const canDisc=['owner','admin','network_admin'].includes(currentUser.role);const rows=(r.sessions||[]).map(x=>`<tr><td>${esc(x.service)}</td><td><b>${esc(x.name)}</b></td><td class="mono">${esc(x.address)}</td><td>${esc(x.uptime)}</td><td class="mono">${esc(x.caller_id)}</td><td>${canDisc?`<button class="btn btn-danger btn-small" data-action="router-disconnect" data-id="${esc(rid)}" data-username="${esc(x.name)}">Disconnect</button>`:'—'}</td></tr>`);target.insertAdjacentHTML('afterbegin',`<div class="panel"><div class="panel-head"><h3>Live router status · ${esc(r.identity)}</h3><span class="badge success">ONLINE</span></div><div class="panel-body"><div class="stats"><div class="stat"><span>RouterOS</span><strong>${esc(r.version)}</strong></div><div class="stat"><span>Uptime</span><strong>${esc(r.uptime)}</strong></div><div class="stat"><span>CPU load</span><strong>${esc(r.cpu_load??'N/A')}%</strong></div><div class="stat"><span>Hotspot / PPPoE</span><strong>${esc(r.hotspot_sessions)} / ${esc(r.pppoe_sessions)}</strong></div></div><p class="footer-note">Read-only snapshot. Use Disconnect only to terminate an active session.</p>${table(['Service','Username','IP address','Uptime','Caller ID','Action'],rows,'No active Hotspot or PPPoE sessions.')}</div></div>`);return}
  if(action.dataset.action==='router-radius'){const r=await api('/api/routers/'+action.dataset.id+'/configure-radius','POST',{});showToast(r.message,'success');await loadView('routers');return}
  if(action.dataset.action==='test-provider'){const r=await api('/api/tenant/integrations/'+action.dataset.provider+'/test','POST',{});showToast(r.message,'success');return}
  if(action.dataset.action==='refresh-network'){await loadView('portal');return}
  if(action.dataset.action==='pay-saas-invoice'){const billing=await api('/api/tenant/billing');if(billing.payment_mode==='demo'){if(!await openConfirmModal('Confirm demo payment','DEVELOPMENT SIMULATION ONLY: this will not collect real money. Confirm the local RIS plan payment?','Confirm demo'))return;const paid=await api('/api/tenant/billing/invoices/'+action.dataset.id+'/demo-confirm','POST',{});showToast(paid.message,'success');await loadView('billing');return}const d=await api('/api/tenant/billing/invoices/'+action.dataset.id+'/checkout','POST',{});location.href=d.checkout_url;return}
 }catch(err){showToast(err.message,'error')}
});
app.addEventListener('submit',async e=>{
 e.preventDefault();const form=e.target;const fd=new FormData(form);const val=Object.fromEntries(fd.entries());const submit=form.querySelector('button[type="submit"],button:not([type])');if(submit){submit.disabled=true;submit.dataset.old=submit.textContent;submit.textContent='Please wait…'}
 try{
  if(form.id==='mfaEnableForm') return;
  if(form.id==='loginForm'){
   const d=await api('/api/auth/login','POST',val);
   if(d.mfa_required){
    const mf=await openFormModal('Two-factor verification',[{name:'totp_code',label:'6-digit authenticator code',placeholder:'000000',required:true,hint:'Enter the current code from your authenticator app.'}],'Verify & sign in');
    if(!mf)return;
    const d2=await api('/api/auth/login','POST',{...val,totp_code:mf.totp_code});
    currentUser=d2.user;await refreshCsrf();const me=await api('/api/me');currentUser=me.user;currentView=currentUser.role==='customer'?'portal':'dashboard';renderWorkspace();return;
   }
   currentUser=d.user;await refreshCsrf();const me=await api('/api/me');currentUser=me.user;currentView=currentUser.role==='customer'?'portal':'dashboard';renderWorkspace();return;
  }
  if(form.id==='ispRegisterForm'){
   const d=await api('/api/auth/register/isp/start','POST',val);activeChallenge=d.challenge_id;otpPurpose='isp';renderAuth(d.development_only_codes?`Local test codes: EMAIL ${d.development_only_codes.email} · SMS ${d.development_only_codes.sms}`:d.message,d.development_only_codes?'warn':'success');return;
  }
  if(form.id==='customerRegisterForm'){
   const d=await api('/api/auth/register/customer/start','POST',val);activeChallenge=d.challenge_id;otpPurpose='customer';lastRegistration={kind:'register'};renderAuth(d.development_only_codes?`Local test codes: EMAIL ${d.development_only_codes.email} · SMS ${d.development_only_codes.sms}`:d.message,d.development_only_codes?'warn':'success');return;
  }
  if(form.id==='otpForm'){
   const endpoint=otpPurpose==='isp'?'/api/auth/register/isp/verify':'/api/auth/register/customer/verify';const d=await api(endpoint,'POST',{challenge_id:activeChallenge,...val});activeChallenge=null;otpPurpose='';await refreshCsrf();const me=await api('/api/me');currentUser=me.user;currentView=currentUser.role==='customer'?'portal':'dashboard';renderWorkspace();return;
  }
  if(form.id==='risDynamicModalForm'||form.id==='provisionCustomerForm') return;
  if(form.id==='passwordResetStartForm'){
   const d=await api('/api/auth/password-reset/start','POST',val);
   if(d.challenge_id){activeChallenge=d.challenge_id;otpPurpose='password_reset';lastRegistration={emailOnly:Boolean(d.email_only)};const hint=d.development_only_codes?(d.development_only_codes.sms?`Local test codes: EMAIL ${d.development_only_codes.email} · SMS ${d.development_only_codes.sms}`:`Local test code: EMAIL ${d.development_only_codes.email}`):d.message;renderAuth(hint,d.development_only_codes?'warn':'success');}
   else{renderAuth(d.message||'If that account exists, recovery instructions have been sent.','info');}
   return;
  }
  if(form.id==='passwordResetVerifyForm'){
   const d=await api('/api/auth/password-reset/verify','POST',{challenge_id:activeChallenge,...val});
   activeChallenge=null;otpPurpose='';lastRegistration=null;authMode='login';
   renderAuth(d.message||'Password reset complete. Sign in with your new password.','success');return;
  }
  if(form.id==='customerVoucherForm'){
   const r=await api('/api/portal/redeem-voucher','POST',val);
   showToast(r.message||'Voucher redeemed.','success');
   const box=document.getElementById('customerVoucherResult');
   if(box)box.innerHTML=renderHotspotSuccess(r.message,r.expires_at,r.network_credentials||null);
   form.reset();return;
  }
  if(form.id==='publicVoucherForm'){const result=await api('/api/public/portal/'+encodeURIComponent(pathPortalSlug)+'/redeem-voucher','POST',val);document.getElementById('hotspot-result').innerHTML=renderHotspotSuccess(result.message+' Package: '+result.package+'.',result.expires_at,result.network_credentials||null);form.reset();return}
  if(form.id==='portalDesignerForm'){const config={headline:val.headline,welcome_message:val.welcome_message,primary_color:val.primary_color,background_color:val.background_color,footer_text:val.footer_text,show_packages:fd.has('show_packages'),show_voucher:fd.has('show_voucher'),show_registration:fd.has('show_registration')};const result=await api('/api/tenant/captive-portal','PUT',{config,enabled:fd.has('enabled')});showToast(result.message,'success');await loadView('portal-builder');return}
  if(form.id==='platformAddCustomerForm'){const created=await api('/api/platform/customers','POST',val);showToast(created.message,'success');platformCustomerTenant=val.tenant_id;await loadView('customers');return}
  if(form.id==='platformCreateTenantForm'){const created=await api('/api/platform/tenants','POST',val);showToast(created.message,'success');await loadView('tenants');return}
  if(form.id==='routerForm'){val.use_ssl=val.use_ssl!=='0';val.api_port=Number(val.api_port||8729);await api('/api/routers','POST',val);showToast('Router record added.','success');await loadView('routers');return}
  const endpointMap={changePasswordForm:['/api/auth/change-password','POST'],addCustomerForm:['/api/customers','POST'],addPackageForm:['/api/packages','POST'],voucherForm:['/api/vouchers/generate','POST'],invoiceForm:['/api/invoices','POST'],agentForm:['/api/agents','POST'],expenseForm:['/api/expenses','POST'],ticketForm:['/api/tickets','POST'],staffForm:['/api/staff','POST'],settingsForm:['/api/tenant/settings','PATCH'],chooseSaasPlanForm:['/api/tenant/billing/choose-plan','POST']};
  if(form.id==='flutterwaveSettingsForm'){const {secret_key,webhook_secret,environment}=val;await api('/api/tenant/integrations/flutterwave','PUT',{secrets:{secret_key,webhook_secret},config:{environment}});showToast('Flutterwave credentials saved.','success');await loadView('settings');return}
  if(form.id==='mtnSettingsForm'){const {api_user,api_key,subscription_key,environment,target_environment}=val;await api('/api/tenant/integrations/mtn_momo','PUT',{secrets:{api_user,api_key,subscription_key},config:{environment,target_environment}});showToast('MTN MoMo credentials saved.','success');await loadView('settings');return}
  if(form.id==='airtelSettingsForm'){const {client_id,client_secret,environment,country_code}=val;await api('/api/tenant/integrations/airtel_money','PUT',{secrets:{client_id,client_secret},config:{environment,country_code:country_code||'UG',currency:'UGX'}});showToast('Airtel Money credentials saved.','success');await loadView('settings');return}
  if(form.id==='smsForwarderForm'){await api('/api/tenant/integrations/sms_forwarder','PUT',{secrets:{webhook_token:val.webhook_token},config:{channel:'android_sms_forwarder'}});showToast('SMS forwarder token saved.','success');await loadView('settings');return}
  if(form.id==='routerCredentialsForm'){const {router_id,...credentials}=val;await api('/api/routers/'+router_id+'/credentials','PUT',credentials);showToast('Encrypted router credentials saved.','success');await loadView('routers');return}
  if(endpointMap[form.id]){const [url,method]=endpointMap[form.id];const result=await api(url,method,val);showToast(result.message||'Saved.','success');if(form.id==='chooseSaasPlanForm'){await loadView('billing');return}await loadView(currentView);return}
 }catch(err){if(currentUser){const content=document.getElementById('viewContent');if(content)content.insertAdjacentHTML('afterbegin',notice(err.message,'error'));}else{renderAuth(err.message,'error')}}
 finally{if(submit&&document.body.contains(submit)){submit.disabled=false;submit.textContent=submit.dataset.old||'Submit'}}
});

window.addEventListener('popstate',()=>{if(currentUser){renderWorkspace();return}if(location.pathname.startsWith('/portal')){authMode='customer';renderAuth()}else{renderLanding()}});

async function renderPublicPortal(){
 try{
  await refreshCsrf(); const d=await api('/api/public/portal/'+encodeURIComponent(pathPortalSlug)); const t=d.tenant,c=d.config||{};
  document.title=(t.brand_name||t.name)+' | Internet access';
  const packages=d.packages||[];
  const liveProviders=d.live_payments||[];const allowVoucher=d.trial_mode||d.live_network_ready;
  app.innerHTML=`<main class="public-hotspot" data-registration="${c.show_registration!==false?'yes':'no'}" style="--portal-primary:${esc(c.primary_color||'#087bd1')};--portal-bg:${esc(c.background_color||'#071a2e')}"><section class="hotspot-card"><div class="hotspot-brand">${logo('hotspot-logo')}<span>${esc(t.brand_name||t.name)}</span></div><div class="hotspot-label">SECURE INTERNET ACCESS</div><h1>${esc(c.headline||'Welcome to '+(t.brand_name||t.name))}</h1><p class="hotspot-welcome">${esc(c.welcome_message||'Choose an internet package or enter your voucher to get connected.')}</p>${d.trial_mode?'<div class="trial-ribbon">TRIAL MODE · SIMULATED CHECKOUT · NO REAL MONEY</div>':''}${c.show_packages!==false?`<h2>Available packages</h2><div class="hotspot-packages">${packages.map(p=>`<article class="hotspot-package"><div><b>${esc(p.name)}</b><small>${esc(p.validity_hours)} hours · ${p.data_limit_mb?esc(p.data_limit_mb)+' MB':'Unlimited data'}</small></div><strong>${esc(p.currency)} ${Number(p.price_minor).toLocaleString('en-UG')}</strong>${liveProviders.length?liveProviders.map(pv=>`<button class="btn btn-primary btn-small" data-action="hotspot-live-buy" data-provider="${esc(pv)}" data-id="${esc(p.id)}">Pay (${esc(pv.replace('_',' '))})</button>`).join(' '):d.trial_mode?`<button class="btn btn-primary" data-action="hotspot-buy" data-id="${esc(p.id)}">Test purchase</button>`:`<span class="hotspot-live-note">Contact this ISP to purchase access</span>`}</article>`).join('')||'<p>No active hotspot packages are available yet.</p>'}</div>`:''}${c.show_voucher!==false?`<div class="hotspot-voucher"><h2>Have a voucher?</h2>${allowVoucher?`<form id="publicVoucherForm">${c.show_registration!==false?'<input name="name" placeholder="Your name (optional)" maxlength="120">':''}<input name="code" placeholder="Enter voucher code" required autocomplete="off"><button class="btn btn-outline">Redeem voucher</button></form>`:`<p class="hotspot-live-note">Voucher access will be available when this ISP enables live network authentication.</p>`}</div>`:''}<div id="hotspot-result" aria-live="polite"></div><p style="text-align:center;margin:16px 0 0"><button type="button" class="text-link" data-action="hotspot-open-login">Subscriber Account Sign In →</button></p><footer>${esc(c.footer_text||'Powered by RIS')}</footer></section></main>`;
 }catch(e){app.innerHTML=`<main class="public-hotspot"><section class="hotspot-card"><h1>Portal unavailable</h1><p>${esc(e.message)}</p><a class="btn btn-outline" href="/">Visit RIS</a></section></main>`}
}

(async function init(){
 if(pathPortalSlug){await renderPublicPortal();return}
 if(!isSuperAdminPath && !location.pathname.startsWith('/portal') && !['localhost','127.0.0.1','testserver'].includes(location.hostname)){
  try{
   const byHost=await fetch('/api/public/portal-by-host?host='+encodeURIComponent(location.hostname),{credentials:'same-origin'});
   if(byHost.ok){const bh=await byHost.json();if(bh.tenant?.slug){pathPortalSlug=bh.tenant.slug;await renderPublicPortal();return}}
  }catch(e){}
 }
 if(isSuperAdminPath){
  await refreshCsrf();
  try{const me=await api('/api/me');if(me.user.role==='platform_admin'){currentUser=me.user;currentView='dashboard';renderWorkspace();return}}catch(e){}
  authMode='login';renderAuth('This page is restricted to the RIS platform administrator.','error');return;
 }
 try{await refreshCsrf();const me=await api('/api/me');currentUser=me.user;currentView=currentUser.role==='customer'?'portal':'dashboard';renderWorkspace();const q=new URLSearchParams(location.search);if(currentUser.role==='customer'&&q.get('tx_ref')&&q.get('transaction_id')){try{const result=await api('/api/payments/verify-return','POST',{tx_ref:q.get('tx_ref'),transaction_id:q.get('transaction_id')});showToast(result.message,'success')}catch(err){showToast('Payment return received, but verification did not complete: '+err.message,'error')}history.replaceState({},'', '/portal');await loadView('portal')}}
 catch(e){if(location.pathname.startsWith('/portal')){authMode='customer';renderAuth()}else{renderLanding()}}
})();

window.addEventListener('load',()=>{
 setTimeout(()=>{
  const a=document.getElementById('app');
  if(a&&a.querySelector('.boot-screen')){
   a.innerHTML='<main style="min-height:100vh;display:grid;place-content:center;padding:32px;background:#07192d;color:#fff;font:16px system-ui;text-align:center"><h1>RIS could not load</h1><p>The page opened, but its interface script did not finish loading.</p><p>Restart the RIS server and refresh this page.</p></main>';
  }
 },5000);
 if('serviceWorker' in navigator && (location.protocol==='https:' || location.hostname==='localhost' || location.hostname==='127.0.0.1')){
  navigator.serviceWorker.register('/service-worker.js').catch(error=>console.warn('RIS offline support could not be registered:',error));
 }
});
