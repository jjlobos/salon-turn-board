document.addEventListener('DOMContentLoaded', async () => {
    const SUPABASE_URL = 'https://qbziwjfyyoxxbhmhufyf.supabase.co';
    const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_HZ46dIMz1E9l12CcSiz5mg_ZBBfQmzl';

    // DEVELOPMENT ONLY: never deploy this configuration to production.
    document.title = 'VenQueue - Development';
    const devBanner = document.createElement('div');
    devBanner.textContent = 'DEVELOPMENT MODE — TEST DATA ONLY';
    devBanner.style.cssText = 'background:#fff2bf;color:#78350f;text-align:center;padding:8px;font-size:13px;font-weight:bold;border-radius:5px;margin-bottom:12px;';
    document.body.prepend(devBanner);

    const urlParams = new URLSearchParams(window.location.search);
    const SALON_ID = (urlParams.get('salon') || 'perkins-rowe').trim().toLowerCase();
    const isTvLocked = (urlParams.get('view') || '').trim().toLowerCase() === 'tv';
    const initialScreen = (urlParams.get('screen') || '').trim().toLowerCase();
    const freshLogin = urlParams.get('signedin') === '1';
    // Capture link type before Supabase processes and clears the URL fragment.
    const authMode = urlParams.get('auth') || '';
    const authFragment = new URLSearchParams(window.location.hash.slice(1));
    const authLinkError = ['error','error_code','error_description'].some(k=>urlParams.has(k)||authFragment.has(k));
    const initialRecovery = authFragment.get('type') === 'recovery';
    let initialRecoveryToken = initialRecovery ? authFragment.get('access_token') : null;
    let recoveryEventUserId = null;
    let recoveryUserId = null;
    let authFlowBusy = false;
    const RECOVERY_MARKER = 'vq_development_recovery';
    const AUTH_ORIGIN = 'https://tech-notifications-salon-turn-board.jjlobos13.workers.dev';

    const SALON_NAMES = {
        'perkins-rowe': 'Venetian Nail Spa — Perkins Rowe',
        'boss-salon-1': 'Venetian Nail Spa — Vintage Park'
    };
    const ROLE_NAMES = {
        super_admin: 'Super Admin', manager: 'Manager',
        receptionist: 'Front Desk', tech: 'Tech', tv: 'TV'
    };
    const salonName = () => SALON_NAMES[SALON_ID] || SALON_ID;
    const roleName = () => ROLE_NAMES[currentUserRole] || 'Guest';

    const supabaseClient =
        window.supabase && typeof window.supabase.createClient === 'function'
            ? window.supabase.createClient(
                SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY,
                isTvLocked ? { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } } : {}
            )
            : null;

    if (supabaseClient && !isTvLocked) {
        // Synchronous listener: never make an Auth API call inside this callback.
        supabaseClient.auth.onAuthStateChange((event,session)=>{
            if(event==='PASSWORD_RECOVERY' && session?.user?.id) recoveryEventUserId=session.user.id;
        });
    }

    const DEFAULT_TRANSLATIONS = {
        'GM': 'Gel Mani', 'BM': 'Basic Mani', 'VM': 'Venetian Mani', 'SeaM': 'Seacret Mani',
        'BP': 'Basic Pedi', 'VP': 'Venetian Pedi', 'VolP': 'Volcano Pedi', 'SeaP': 'Seacret Pedi',
        'S.O': 'Soak off', 'FS': 'Full Set', 'Acr Fill': 'Acrylic Fill', 'Gel X': 'Gel X', 'BG': 'Builder Gel',
        'BG/GelX Fill': 'Builder/GelX Fill', 'Dip': 'Dip Powder', 'HP': 'Hand Polish',
        'FP': 'Toe/Foot Polish', 'CD+File': 'Cut Down & File', 'Wax': 'Wax',
        'HPGel': 'Gel Hand Polish', 'FPGel': 'Gel Toe/Foot Polish', 'Wax over $30': 'Wax over $30',
        'Repair (toes)': 'Repair (toes)', 'Repair (hands)': 'Repair (hands)'
    };

    let SLOT_COUNT = 20;
    let serviceTranslations = { ...DEFAULT_TRANSLATIONS };
    let currentUserRole = isTvLocked ? 'tv' : null;
    let currentUserSalon = null;
    let currentUserId = null;
    let inboxRefreshing = false;
    let inboxSignature = null;
    let currentTechId = null;
    let currentTechName = '';
    let techRefreshInProgress = false;
    let techLastChecked = null;
    let isEditor = false;
    let boardState = [];
    let boardLoaded = false;
    let lastTokenTap = null;
    let activeBoardChannel = null;
    let boardDirty = false;
    let boardSaving = null;
    let logDirty = null;
    let logSaving = null;
    let lastBoardUpdatedAt = null;
    let loadedBoardDay = null;
    let dayRefreshRunning = false;
    let leavingBoard = false;
    let boardSaveError = '';
    let logSaveError = '';
    let undoStack = [];
    let redoStack = [];
    let selectedTechId = null;
    // Keep service focus after a move while clearing the actual movement selection.
    let notificationTargetId = null;
    // Front-desk drafts are private to this browser tab, never board_state.
    const notificationQueue = new Map();
    let sendInFlight = false;
    let retryBatch = null;
    let queueNotice = '';
    let queueNoticeIsError = false;
    let selectedLogDate = formatDateKey();
    let currentLogTab = 'totals';
    let isApplyingRemoteUpdate = false;
    let saveTimer = null;
    let logSaveTimer = null;
    let activeLogChannel = null;

    const dateEl = document.getElementById('current-date');
    if (dateEl) {
        dateEl.innerText = new Date().toLocaleDateString('en-US', {
            weekday: 'long', month: 'short', day: 'numeric', timeZone:'America/Chicago'
        });
    }

    function cloneState(s) { return JSON.parse(JSON.stringify(s)); }
    function formatDateKey(d = new Date()) {
        const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d).map(p=>[p.type,p.value]));
        return parts.year+'-'+parts.month+'-'+parts.day;
    }
    function formatTimestamp(d = new Date()) {
        return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true, timeZone:'America/Chicago' });
    }
    function formatLocation(section, slot) {
        if (section === 'bank' || slot === null || slot === undefined) return 'Not Working';
        return `${section === 'waiting' ? 'Waiting' : 'Working'} (Slot ${slot + 1})`;
    }
    function canManageSalon() {
        return !isTvLocked && (currentUserRole === 'super_admin' || currentUserRole === 'manager');
    }
    function canAccessLog() {
        return !isTvLocked && ['super_admin', 'manager', 'receptionist'].includes(currentUserRole);
    }
    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[ch]);
    }
    function showAuthError(message) {
        isEditor = false;
        showScreen('auth');
        const el = document.getElementById('auth-error');
        if (el) el.innerText = message;
        if(isTvLocked) document.querySelector('.vq-auth-links')?.classList.add('hidden');
    }
    function syncStatus(message) {
        let el = document.getElementById('board-sync-status');
        if (!el) {
            el = document.createElement('div');
            el.id = 'board-sync-status';
            el.setAttribute('role', 'alert');
            el.style.cssText = 'padding:8px 12px;background:#fff2dc;color:#9a3412;font-size:13px;font-weight:700;margin-bottom:8px;border-radius:6px;';
            document.getElementById('app-shell')?.prepend(el);
        }
        el.textContent = message;
        el.classList.toggle('hidden', !message);
    }
    function updateSaveStatus() {
        syncStatus([boardSaveError, logSaveError].filter(Boolean).join(' • '));
    }
    function getLogKey(dateKey) { return `turn_log_${SALON_ID}_${dateKey}`; }
    function getTurnLogForDate(dateKey) {
        if (!canAccessLog()) return [];
        try { return JSON.parse(localStorage.getItem(getLogKey(dateKey)) || '[]'); } catch (_) { return []; }
    }
    function saveTurnLogForDate(dateKey, data) {
        if (!canAccessLog()) return;
        try { localStorage.setItem(getLogKey(dateKey), JSON.stringify(data)); } catch (_) {}
    }

    function normalizeBoardState(rawList) {
        if (!Array.isArray(rawList)) return [];
        return rawList.map((item, idx) => {
            const validSection = item.section === 'waiting' || item.section === 'working' ? item.section : 'bank';
            const parsedSlot = typeof item.slot === 'number' && item.slot >= 0 && item.slot < SLOT_COUNT ? item.slot : null;
            return {
                ...item,
                id: item.id || item.name.toLowerCase().replace(/\s+/g, '-'),
                name: item.name,
                skill: item.skill === 'yellow' ? 'yellow' : 'red',
                section: validSection === 'bank' ? 'bank' : (parsedSlot !== null ? validSection : 'bank'),
                slot: validSection === 'bank' ? null : parsedSlot,
                aptMarks: Number.isInteger(item.aptMarks) && item.aptMarks >= 0 && item.aptMarks <= 2 ? item.aptMarks : 0,
                bankOrder: typeof item.bankOrder === 'number' ? item.bankOrder : idx
            };
        });
    }

    function showScreen(name) {
        const techBoard = name === 'board' && currentUserRole === 'tech' && !isTvLocked;
        document.body.classList.toggle('tv-view', isTvLocked || techBoard);
        document.body.classList.toggle('tech-board-view', techBoard);
        document.getElementById('auth-screen')?.classList.toggle('hidden', name !== 'auth');
        document.getElementById('auth-extra-screen')?.classList.toggle('hidden', name !== 'auth-extra');
        document.getElementById('home-screen')?.classList.toggle('hidden', name !== 'home');
        document.getElementById('app-shell')?.classList.toggle('hidden', name !== 'board');
        document.getElementById('tech-screen')?.classList.toggle('hidden', name !== 'tech');
        document.getElementById('request-screen')?.classList.toggle('hidden', name !== 'request');
        document.getElementById('accounts-screen')?.classList.toggle('hidden', name !== 'accounts');
    }

    async function loadSalonConfig() {
        // The current public TV link does not have access to private salon settings.
        const sub = document.getElementById('salon-title-display');
        if (sub) sub.innerText = salonName();
        if (isTvLocked) return;
        const { data, error } = await supabaseClient
            .from('salons')
            .select('display_name, slot_count, translations')
            .eq('salon_id', SALON_ID)
            .maybeSingle();
        if (error) throw new Error('Could not load salon settings. ' + error.message);
        if (!data && currentUserRole !== 'super_admin') {
            throw new Error('Your assigned salon has not been configured.');
        }
        if (data) {
            // Preserve the official location names, rather than the old placeholder name.
            if (sub && data.display_name && !SALON_NAMES[SALON_ID]) sub.innerText = data.display_name;
            if (typeof data.slot_count === 'number' && data.slot_count > 0) SLOT_COUNT = data.slot_count;
            if (data.translations && typeof data.translations === 'object') {
                serviceTranslations = { ...DEFAULT_TRANSLATIONS, ...data.translations };
            }
        }
    }

    function applyRolePermissions() {
        isEditor = !leavingBoard && boardLoaded && canAccessLog() && loadedBoardDay===formatDateKey();
        document.getElementById('settings-btn')?.classList.toggle('hidden', !canManageSalon() || !isEditor);
        document.getElementById('reset-btn')?.classList.toggle('hidden', !isEditor);
        document.getElementById('undo-btn')?.classList.toggle('hidden', !isEditor);
        document.getElementById('redo-btn')?.classList.toggle('hidden', !isEditor);
        document.getElementById('notify-btn')?.classList.toggle('hidden', !isEditor);
        document.getElementById('middle-split-panel')?.classList.toggle('hidden', !canAccessLog());
        document.getElementById('bank-section')?.classList.toggle('hidden', currentUserRole === 'tech');
        const rolePill = document.getElementById('role-pill');
        if (rolePill) rolePill.innerText = roleName();
        const nav = document.getElementById('home-nav-btn');
        if (nav) {
            nav.innerText = ['receptionist', 'tech'].includes(currentUserRole) ? 'Sign Out' : 'Home';
            nav.classList.toggle('hidden', isTvLocked);
        }
        if (currentUserRole === 'tech' && nav && !document.getElementById('my-status-nav')) {
            const back = document.createElement('button');
            back.id = 'my-status-nav';
            back.className = 'btn-history';
            back.type = 'button';
            back.textContent = 'My Status';
            back.onclick = () => { window.location.search = '?salon=' + encodeURIComponent(SALON_ID) + '&screen=tech'; };
            nav.after(back);
        }
        updateUndoRedoButtons();
        updateNotificationQueueUI();
    }

    function renderHomepage() {
        const badge = document.getElementById('home-role-badge');
        if (badge) badge.innerText = currentUserRole === 'super_admin'
            ? 'Role: Super Admin' : 'Role: ' + roleName() + ' • ' + salonName();

        const grid = document.getElementById('home-cards');
        if (!grid) return;
        grid.replaceChildren();
        grid.classList.toggle('salon-hub-super',currentUserRole === 'super_admin');
        grid.classList.toggle('salon-hub-manager',currentUserRole === 'manager');

        // One location only: show managers their three direct shortcuts.
        // Super Admin retains its existing expandable locations.
        if (currentUserRole === 'manager' && currentUserSalon) {
            const id = currentUserSalon;
            const options = [
                {title:'Open Turn Board',desc:'Open your live turn board and turn log.',
                    action:()=>{window.location.search='?salon='+encodeURIComponent(id)+'&screen=board';}},
                {title:'Manage Technicians',desc:'Edit technicians, review requests and manage account links.',
                    action:()=>{window.location.search='?salon='+encodeURIComponent(id)+'&screen=accounts';}},
                {title:'View TV Screen',desc:id==='perkins-rowe'?'Open the read-only salon display.':'TV display not configured yet.',
                    action:id==='perkins-rowe'?()=>{window.open('?salon='+encodeURIComponent(id)+'&view=tv','_blank','noopener');}:null}
            ];
            for (const option of options) {
                const card=document.createElement('article');card.className='home-card manager-hub-card';
                const title=document.createElement('h3');title.textContent=option.title;
                const desc=document.createElement('p');desc.textContent=option.desc;
                const button=document.createElement('button');button.type='button';button.className='btn-notify';
                button.textContent=option.action?'Open':'Not configured';
                if(option.action)button.addEventListener('click',option.action);
                else button.disabled=true;
                card.append(title,desc,button);grid.append(card);
            }
            return;
        }
        // Keep each salon's actions together. Nothing is exposed by the UI
        // beyond the existing server-side role and salon permissions.
        const permittedSalons = currentUserRole === 'super_admin' ? Object.keys(SALON_NAMES) : [];

        for (const id of permittedSalons) {
            const card = document.createElement('details');
            card.className = 'salon-hub-card';
            card.open = permittedSalons.length === 1 || id === SALON_ID;
            const summary = document.createElement('summary');
            summary.className = 'salon-hub-summary';
            const title = document.createElement('span');
            title.textContent = SALON_NAMES[id] || id;
            const arrow = document.createElement('span');
            arrow.className = 'salon-hub-chevron';
            arrow.setAttribute('aria-hidden','true');
            summary.append(title,arrow);
            const actions = document.createElement('div');
            actions.className = 'salon-hub-actions';

            function addAction(label, hint, action) {
                const button = document.createElement('button');
                button.className = 'salon-hub-action';
                button.type = 'button';
                const main = document.createElement('span');
                main.className = 'salon-hub-action-label';
                main.textContent = label;
                const sub = document.createElement('span');
                sub.className = 'salon-hub-action-hint';
                sub.textContent = hint;
                button.append(main,sub);
                if (action) button.addEventListener('click',action);
                else button.disabled = true;
                actions.append(button);
            }

            addAction('Open Turn Board',
                currentUserRole === 'super_admin' ? 'Super Admin access · Live turn board and log' : 'Manager access · Live turn board and log',
                () => { window.location.search = '?salon=' + encodeURIComponent(id) + '&screen=board'; });
            addAction('Manage Technicians','Edit technicians, review requests and manage account links',
                () => { window.location.search = '?salon=' + encodeURIComponent(id) + '&screen=accounts'; });

            // Only Perkins Rowe has an authorized public television policy.
            // Do not turn another salon's board into a public link here.
            addAction('View TV Screen', id === 'perkins-rowe' ? 'Read-only salon display · Opens in a new tab' : 'TV display not configured yet',
                id === 'perkins-rowe' ? () => { window.open('?salon=' + encodeURIComponent(id) + '&view=tv','_blank','noopener'); } : null);

            card.append(summary,actions);
            grid.append(card);
        }
    }

    async function initAuthAndRouting() {
        if (!supabaseClient) {
            showAuthError('Unable to connect to the salon service. Please refresh the page.');
            if (isTvLocked) document.getElementById('login-form')?.classList.add('hidden');
            return null;
        }
        if (isTvLocked) {
            if (SALON_ID !== 'perkins-rowe') {
                showAuthError('A public TV link has not been configured for this salon.');
                document.getElementById('login-form')?.classList.add('hidden');
                return null;
            }
            return 'board';
        }

        const { data: sessionData, error: sessionError } = await supabaseClient.auth.getSession();
        const recoverySession = sessionData?.session;
        if (authMode === 'recovery' || initialRecovery || recoveryEventUserId || readRecoveryMarker(recoverySession?.user?.id)) {
            await preparePasswordRecovery(recoverySession,sessionError);
            return null;
        }
        if (authMode === 'reset-done') {
            cleanAuthCallback();
            showScreen('auth');
            const notice=document.getElementById('auth-error');
            notice.textContent='Password updated. Sign in with your new password.';
            notice.style.color='#166534';
            return null;
        }
        if (authMode === 'confirm') {
            cleanAuthCallback();
            if(authLinkError || !recoverySession) {
                showAuthError(authLinkError ? 'Verification link expired or invalid. Request another email.' : 'If your email is verified, sign in to continue.');
                return null;
            }
            const clean=new URL(window.location.href);
            clean.searchParams.delete('auth');
            window.history.replaceState(null,'',clean.href);
        }
        if (sessionError) {
            showAuthError('Could not verify your login. Please sign in again.');
            return null;
        }
        const session = sessionData?.session;
        if (!session) {
            showScreen('auth');
            return null;
        }

        const { data: roleRow, error: roleError } = await supabaseClient
            .from('user_roles')
            .select('role, salon_id, tech_name, tech_id')
            .eq('user_id', session.user.id)
            .maybeSingle();

        if (roleError) {
            showAuthError('Could not load your account permissions. Please refresh or contact your administrator.');
            return null;
        }
        currentUserId = session.user.id;
        if (!roleRow) {
            // A signed-in applicant without an assigned role sees only the request screen.
            currentUserRole = null;
            return 'request';
        }
        if (!['super_admin', 'manager', 'receptionist', 'tech'].includes(roleRow.role)) {
            showAuthError('No authorized role found for this account. Contact your administrator.');
            return null;
        }
        currentUserRole = roleRow.role;
        currentUserSalon = roleRow.salon_id;
        currentTechId = roleRow.tech_id;
        currentTechName = roleRow.tech_name || '';
        if (currentUserRole === 'tech' && !currentTechId) {
            currentUserRole = null;
            showAuthError('No technician circle is linked to this account. Contact your administrator.');
            return null;
        }
        // Fresh technician logins always start at their personal dashboard,
        // even when the sign-in was opened using a saved board link.
        if (freshLogin && currentUserRole === 'tech' && currentUserSalon) {
            window.location.replace('?salon=' + encodeURIComponent(currentUserSalon) + '&screen=tech');
            return null;
        }
        if (freshLogin) {
            const cleanUrl = new URL(window.location.href);
            cleanUrl.searchParams.delete('signedin');
            window.history.replaceState(null, '', cleanUrl.href);
        }
        if (currentUserRole !== 'super_admin') {
            if (!currentUserSalon) {
                currentUserRole = null;
                showAuthError('No salon is assigned to this account. Contact your administrator.');
                return null;
            }
            if (currentUserSalon !== SALON_ID) {
                // Front Desk always opens VIEW board for its assigned salon.
                const screen = initialScreen === 'board' ? 'board' :
                    currentUserRole === 'manager' ? (initialScreen === 'accounts' ? 'accounts' : 'home') : currentUserRole === 'tech' ? 'tech' : 'board';
                window.location.replace('?salon=' + encodeURIComponent(currentUserSalon) + '&screen=' + screen);
                return null;
            }
        }

        applyRolePermissions();
        renderHomepage();
        if (currentUserRole === 'super_admin' || currentUserRole === 'manager') {
            return initialScreen === 'board' ? 'board' : initialScreen === 'accounts' ? 'accounts' : 'home';
        }
        if (currentUserRole === 'tech') return initialScreen === 'board' ? 'board' : 'tech';
        return 'board';
    }

    const helpText = document.querySelector('.auth-muted');
    if (helpText) helpText.innerText = 'Sign into your account.';

    document.getElementById('login-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!supabaseClient || isTvLocked) return;
        const errEl = document.getElementById('auth-error');
        if (errEl) { errEl.innerText = ''; errEl.style.color=''; }
        const email = document.getElementById('login-email').value.trim();
        const password = document.getElementById('login-password').value;
        const submit = e.currentTarget.querySelector('button[type="submit"]');
        if (submit) submit.disabled = true;
        try {
            const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
            if (error) throw error;
            // Reload with a fresh-login marker so routing can use the verified role.
            // Admin/manager/front-desk bookmarks keep their existing behavior.
            const nextUrl = new URL(window.location.href);
            nextUrl.searchParams.delete('auth');
            for(const key of ['error','error_code','error_description','code'])nextUrl.searchParams.delete(key);
            nextUrl.hash='';
            clearRecovery();
            nextUrl.searchParams.set('signedin', '1');
            window.location.replace(nextUrl.href);
        } catch (error) {
            if (errEl) errEl.innerText = error.message || 'Sign in failed. Please try again.';
            if (submit) submit.disabled = false;
        }
    });

    function readRecoveryMarker(userId) {
        if (!userId) return false;
        try {
            const marker=JSON.parse(sessionStorage.getItem(RECOVERY_MARKER)||'null');
            return marker?.id===userId && typeof marker.at==='number' &&
                Date.now()-marker.at>=0 && Date.now()-marker.at<30*60*1000;
        } catch (_) { return false; }
    }
    function markRecovery(userId) {
        try {sessionStorage.setItem(RECOVERY_MARKER,JSON.stringify({id:userId,at:Date.now()}));}catch(_){}
    }
    function clearRecovery() {
        recoveryUserId=null;recoveryEventUserId=null;initialRecoveryToken=null;
        try{sessionStorage.removeItem(RECOVERY_MARKER);}catch(_){}
    }
    function authMessage(text,bad=false,successTitle='') {
        const el=document.getElementById('vq-auth-message');
        const title=document.getElementById('vq-auth-message-title');
        const body=document.getElementById('vq-auth-message-body');
        const success=!!successTitle && !bad && !!text;
        title.textContent=success ? successTitle : '';
        title.classList.toggle('hidden',!success);
        body.textContent=text;
        el.classList.toggle('error',bad);
        el.classList.toggle('success',success);
        el.classList.toggle('hidden',!text);
    }
    function authFlowSetBusy(busy) {
        authFlowBusy=busy;
        const section=document.getElementById('auth-extra-screen');
        section.setAttribute('aria-busy',String(busy));
        for(const el of section.querySelectorAll('button,input')) el.disabled=busy;
    }
    function authFormMode(mode,email='') {
        if(isTvLocked||authFlowBusy)return;
        const titles={signup:'Create technician account',forgot:'Forgot your password?',resend:'Resend verification email',recovery:'Set a new password'};
        document.getElementById('vq-auth-title').textContent=titles[mode];
        for(const m of Object.keys(titles)) {
            document.getElementById('vq-auth-'+m).classList.toggle('hidden',m!==mode);
        }
        const field=document.getElementById('vq-'+mode+'-email');
        if(field&&email)field.value=email;
        for(const el of document.querySelectorAll('#auth-extra-screen input[type=password]'))el.value='';
        authMessage('');
        showScreen('auth-extra');
    }
    function loginEmail() {return document.getElementById('login-email').value.trim();}
    function passwordError(password,confirmation) {
        if(password.length<8)return 'Use at least 8 characters for your password.';
        if(password.length>128)return 'Use no more than 128 characters.';
        if(password!==confirmation)return 'Your passwords do not match.';
        return '';
    }
    function authErrorText(err) {
        if(err?.status===429||String(err?.code||'').includes('rate_limit'))return 'Too many requests. Please wait a few minutes and try again.';
        if(err?.code==='signup_disabled')return 'New accounts are not enabled yet. Please contact your manager.';
        if(err?.code==='weak_password')return 'Please choose a stronger password.';
        if(err?.code==='same_password')return 'Please choose a different password.';
        return 'Could not complete this request. Check your connection and try again.';
    }
    function cleanAuthCallback() {
        const u=new URL(window.location.href);
        u.hash='';
        for(const k of ['error','error_code','error_description','code','access_token','refresh_token'])u.searchParams.delete(k);
        window.history.replaceState(null,'',u.href);
    }

    // Supabase verifies the email link and establishes a recovery session.
    // A mere query parameter is not enough to display the password change form.
    async function preparePasswordRecovery(session, sessionError) {
        authFormMode('recovery');
        const form=document.getElementById('vq-recovery-form');
        const explanation=document.getElementById('vq-recovery-explanation');
        const newLink=document.getElementById('vq-recovery-new-link');
        form.classList.add('hidden');newLink.classList.remove('hidden');
        explanation.textContent='Open the latest password reset email to continue.';
        const id=session?.user?.id;
        const proven=!!id&&(recoveryEventUserId===id ||
            (initialRecovery&&initialRecoveryToken&&initialRecoveryToken===session.access_token) ||
            readRecoveryMarker(id));
        initialRecoveryToken=null;
        cleanAuthCallback();
        if(authLinkError||sessionError||!proven) {
            authMessage('This reset link is invalid or has expired. Request a new email.',true);
            return;
        }
        authFlowSetBusy(true);
        authMessage('Verifying your reset link…');
        try {
            const verified=await supabaseClient.auth.getUser(session.access_token);
            if(verified.error||verified.data?.user?.id!==id)throw new Error('Invalid recovery session.');
            recoveryUserId=id;markRecovery(id);currentUserId=id;
            explanation.textContent='Choose a new password for '+(verified.data.user.email||'your account')+'.';
            form.classList.remove('hidden');newLink.classList.add('hidden');
            authMessage('');
        } catch (_) {
            authMessage('We could not verify the reset link. Request a new email and try again.',true);
        } finally {authFlowSetBusy(false);}
    }
    async function returnToSignIn() {
        if(authFlowBusy)return;
        // A verified recovery session should not accidentally enter the board.
        if(recoveryUserId) {
            authFlowSetBusy(true);
            try {
                const {error}=await supabaseClient.auth.signOut({scope:'local'});
                if(error)throw error;
                clearRecovery();
                window.location.replace(window.location.pathname);
            } catch (_) {authMessage('Could not end this recovery session. Check your connection and try again.',true);}
            finally{authFlowSetBusy(false);}
            return;
        }
        for(const el of document.querySelectorAll('#auth-extra-screen input[type=password]'))el.value='';
        showScreen('auth');
    }

    document.getElementById('vq-open-signup')?.addEventListener('click',()=>authFormMode('signup',loginEmail()));
    document.getElementById('vq-open-forgot')?.addEventListener('click',()=>authFormMode('forgot',loginEmail()));
    document.getElementById('vq-open-resend')?.addEventListener('click',()=>authFormMode('resend',loginEmail()));
    document.getElementById('vq-auth-back')?.addEventListener('click',returnToSignIn);
    document.getElementById('vq-recovery-new-link')?.addEventListener('click',()=>authFormMode('forgot',loginEmail()));
    document.getElementById('vq-signup-resend')?.addEventListener('click',()=>authFormMode('resend',document.getElementById('vq-signup-email').value.trim()));

    document.getElementById('vq-auth-signup')?.addEventListener('submit',async e=>{
        e.preventDefault();
        if(!supabaseClient||authFlowBusy||isTvLocked)return;
        const email=document.getElementById('vq-signup-email').value.trim();
        const password=document.getElementById('vq-signup-password').value;
        const confirmation=document.getElementById('vq-signup-confirm').value;
        const invalid=passwordError(password,confirmation);
        if(invalid){authMessage(invalid,true);return;}
        authFlowSetBusy(true);authMessage('Creating your account…');
        try{
            const {data,error}=await supabaseClient.auth.signUp({email,password,
                options:{emailRedirectTo:AUTH_ORIGIN+'/?auth=confirm'}});
            if(error)throw error;
            if(data?.session) {
                // Do not continue through the self-signup path if email
                // confirmation was accidentally disabled in project settings.
                const signedOut=await supabaseClient.auth.signOut({scope:'local'});
                if(signedOut.error)throw signedOut.error;
                authMessage('Email verification must be enabled by your administrator before self-registration.',true);
                return;
            }
            document.getElementById('login-email').value=email;
            document.getElementById('vq-signup-password').value='';
            document.getElementById('vq-signup-confirm').value='';
            authMessage('If this email can be registered, a verification link will arrive shortly. Open it, then submit your salon request. Check spam if needed.',false,'Verification email requested!');
        }catch(error){authMessage(authErrorText(error),true);}
        finally{authFlowSetBusy(false);}
    });
    document.getElementById('vq-auth-forgot')?.addEventListener('submit',async e=>{
        e.preventDefault();
        if(!supabaseClient||authFlowBusy||isTvLocked)return;
        const email=document.getElementById('vq-forgot-email').value.trim();
        authFlowSetBusy(true);authMessage('Requesting a reset email…');
        try {
            const {error}=await supabaseClient.auth.resetPasswordForEmail(email,{redirectTo:AUTH_ORIGIN+'/?auth=recovery'});
            if(error)throw error;
            authMessage('If an account exists for this address, a password reset link will arrive shortly. Check spam if needed.',false,'Password reset requested!');
        }catch(error){authMessage(authErrorText(error),true);}
        finally{authFlowSetBusy(false);}
    });
    document.getElementById('vq-auth-resend')?.addEventListener('submit',async e=>{
        e.preventDefault();
        if(!supabaseClient||authFlowBusy||isTvLocked)return;
        const email=document.getElementById('vq-resend-email').value.trim();
        authFlowSetBusy(true);authMessage('Requesting a verification email…');
        try {
            const {error}=await supabaseClient.auth.resend({type:'signup',email,
                options:{emailRedirectTo:AUTH_ORIGIN+'/?auth=confirm'}});
            if(error)throw error;
            authMessage('If this account is awaiting verification, a new email will arrive shortly.',false,'Verification email requested!');
        }catch(error){authMessage(authErrorText(error),true);}
        finally{authFlowSetBusy(false);}
    });
    document.getElementById('vq-recovery-form')?.addEventListener('submit',async e=>{
        e.preventDefault();
        if(!supabaseClient||authFlowBusy||isTvLocked||!recoveryUserId)return;
        const password=document.getElementById('vq-recovery-password').value;
        const confirmation=document.getElementById('vq-recovery-confirm').value;
        const invalid=passwordError(password,confirmation);
        if(invalid){authMessage(invalid,true);return;}
        authFlowSetBusy(true);authMessage('Updating password…');
        let changed=false;
        try{
            // Confirm the recovery account hasn't been replaced in another tab.
            const {data,error}=await supabaseClient.auth.getUser();
            if(error||data?.user?.id!==recoveryUserId)throw new Error('Recovery session changed.');
            const result=await supabaseClient.auth.updateUser({password});
            if(result.error)throw result.error;
            changed=true;
            document.getElementById('vq-recovery-password').value='';
            document.getElementById('vq-recovery-confirm').value='';
            const out=await supabaseClient.auth.signOut({scope:'local'});
            if(out.error)throw out.error;
            clearRecovery();
            window.location.replace(window.location.pathname+'?auth=reset-done');
        }catch(error){
            if(changed){
                document.getElementById('vq-recovery-form').classList.add('hidden');
                authMessage('Password updated. Please return to sign in to end this session.',false);
            }else authMessage(authErrorText(error),true);
        }finally{authFlowSetBusy(false);}
    });

    async function flushPendingUpdates() {
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
        if (logSaveTimer) { clearTimeout(logSaveTimer); logSaveTimer = null; }
        if (boardSaving) await boardSaving;
        if (boardDirty) await saveBoardToSupabase();
        if (logSaving) await logSaving;
        if (logDirty) await saveTurnLogToSupabase(logDirty.dateKey, logDirty.data);
        return !boardDirty && !logDirty;
    }

    // Web Push is opt-in and attached to the authenticated account, not its name.
    let pushRegistration = null;
    let pushPublicKey = null;
    let pushSubscription = null;
    let pushEnabled = false;
    let pushBusy = false;

    async function pushApi(action, params = {}) {
        const {data,error} = await supabaseClient.auth.getSession();
        const session = data?.session;
        if (error || !session || session.user.id !== currentUserId) throw new Error('Please sign in again.');
        const controller = new AbortController();
        const timer = setTimeout(()=>controller.abort(),25000);
        let response, result;
        try {
            response = await fetch(SUPABASE_URL + '/functions/v1/venqueue-push', {
                method:'POST',
                headers:{'Content-Type':'application/json', apikey:SUPABASE_PUBLISHABLE_KEY, Authorization:'Bearer ' + session.access_token},
                body:JSON.stringify({...params,action}),
                cache:'no-store',
                signal:controller.signal
            });
            result = await response.json().catch(()=>({}));
        } finally { clearTimeout(timer); }
        if (!response.ok) {
            const err = new Error('Notification service unavailable (' + response.status + ').');
            err.code = result.error;
            throw err;
        }
        return result;
    }

    function pushKeyBytes(value) {
        if (!/^B[A-Za-z0-9_-]{86}$/.test(value)) throw new Error('Invalid notification public key.');
        const raw = atob(value.replace(/-/g,'+').replace(/_/g,'/') + '=');
        return Uint8Array.from(raw, ch=>ch.charCodeAt(0));
    }

    function pushUI(message, text, disabled = false) {
        const status = document.getElementById('tp-push-status');
        const button = document.getElementById('tp-push-button');
        if (status) status.textContent = message;
        if (button) { button.textContent = text; button.disabled = disabled; }
    }

    function pushSupported() {
        return window.isSecureContext && 'serviceWorker' in navigator &&
            'PushManager' in window && 'Notification' in window;
    }

    async function preparePush() {
        if (pushBusy || leavingBoard || currentUserRole !== 'tech') return;
        if (!pushSupported()) {
            pushUI('On iPhone, open VenQueue from its Home Screen icon. If you already did, check that iOS supports web push.','Notifications unavailable',true);
            return;
        }
        if (Notification.permission === 'denied') {
            pushUI('Notifications are blocked. You can allow them in your device or browser notification settings.','Notifications blocked',true);
            return;
        }
        pushBusy = true;
        pushUI('Checking notification settings…','Please wait…',true);
        try {
            let readyTimer;
            try {
                pushRegistration = await Promise.race([
                    navigator.serviceWorker.ready,
                    new Promise((_,reject)=>{readyTimer=setTimeout(()=>reject(new Error('Service worker not ready.')),10000);})
                ]);
            } finally { clearTimeout(readyTimer); }
            if (!pushRegistration?.active || !pushRegistration.pushManager) throw new Error('Service worker unavailable.');
            pushPublicKey = pushKeyBytes((await pushApi('public-key')).publicKey);
            pushSubscription = await pushRegistration.pushManager.getSubscription();
            pushEnabled = false;
            if (pushSubscription) {
                const result = await pushApi('status',{endpoint:pushSubscription.endpoint});
                pushEnabled = result.registered === true;
            }
            if (pushEnabled) pushUI('Phone notifications are enabled on this device.','Disable notifications');
            else pushUI('Receive a phone alert when the front desk calls you.','Enable notifications');
        } catch (error) {
            pushPublicKey = null;
            pushUI('Could not connect to the notification service. Tap to try again.','Retry setup');
        } finally { pushBusy = false; }
    }

    async function removeDevicePush() {
        if (!('serviceWorker' in navigator)) return;
        const reg = pushRegistration || await navigator.serviceWorker.getRegistration();
        if (!reg?.pushManager) return;
        const s = await reg.pushManager.getSubscription();
        if (s) {
            // Remove the server-side association before ending the authenticated session.
            // If the server is temporarily unavailable, browser unsubscribe still stops delivery.
            let removed = false, unsubscribed = false;
            try { await pushApi('unregister',{endpoint:s.endpoint}); removed = true; } catch (_) {}
            try {
                await s.unsubscribe();
                unsubscribed = !(await reg.pushManager.getSubscription());
            } catch (_) {}
            if (!removed && !unsubscribed) throw new Error('Unable to disconnect phone notifications. Check your connection and retry.');
        }
        try { for (const n of await reg.getNotifications()) n.close(); } catch (_) {}
        pushSubscription = null;
        pushEnabled = false;
    }

    async function handlePushButton() {
        if (pushBusy || leavingBoard || currentUserRole !== 'tech') return;
        if (!pushPublicKey || !pushRegistration) { await preparePush(); return; }
        pushBusy = true;
        pushUI('Updating this device…','Please wait…',true);
        try {
            if (pushEnabled) {
                await removeDevicePush();
                pushUI('Phone notifications are disabled. Your in-app inbox still works.','Enable notifications');
                return;
            }
            // Subscribe directly within the button gesture, not on page load.
            // An existing local subscription can be registered without another prompt.
            const s = pushSubscription || await pushRegistration.pushManager.subscribe({
                userVisibleOnly:true, applicationServerKey:pushPublicKey
            });
            pushSubscription = s;
            try {
                await pushApi('register',{subscription:s.toJSON()});
            } catch (error) {
                // A shared-device subscription already owned by another account is
                // never transferred. Unsubscribe it and require a fresh user gesture.
                if (error.code === 'device_already_registered') {
                    await s.unsubscribe();
                    pushSubscription = null;
                    pushUI('Old device registration removed. Tap Enable again for your account.','Enable notifications');
                    return;
                }
                throw error;
            }
            pushEnabled = true;
            pushUI('Phone notifications are enabled on this device.','Disable notifications');
        } catch (error) {
            if (Notification.permission === 'denied') {
                pushUI('Notifications are blocked. Allow them in your device or browser settings.','Notifications blocked',true);
            } else if (error.code === 'device_limit_reached') {
                pushUI('This account has reached its device limit. Disable alerts on an old device first.','Try again');
            } else {
                pushUI('Could not update notifications. Please try again.','Try again');
            }
        } finally { pushBusy = false; }
    }

    async function dispatchPhonePush(batch) {
        try {
            const result = await pushApi('dispatch',{salon_id:SALON_ID,batch_id:batch.id});
            if (!result.ok || result.failed > 0) return 'Phone delivery could not be fully confirmed.';
            if (!result.devices) return 'No phone notifications enabled for these technicians.';
            if (result.accepted > 0) return 'Phone alerts accepted: ' + result.accepted + '.';
            if (result.expired > 0) return 'An old phone registration expired.';
            return 'Phone alerts already processed or unavailable.';
        } catch (_) { return 'Phone delivery could not be confirmed. The in-app inbox was sent.'; }
    }

    // Protected request/approval UI. Self-signup is intentionally not exposed
    // until the development email sender and verification have been configured.
    let accountBusy = false;

    function accountElement(tag, text, className) {
        const el = document.createElement(tag);
        if (text !== undefined) el.textContent = text;
        if (className) el.className = className;
        return el;
    }

    function accountButton(label, action, secondary = false) {
        const button = accountElement('button',label,secondary?'vq-account-button secondary':'vq-account-button');
        button.type = 'button';
        button.addEventListener('click',action);
        return button;
    }

    function accountStatus(panel, text, bad = false) {
        const status = panel.querySelector('.vq-account-status');
        status.textContent = text;
        status.classList.toggle('error',bad);
        status.classList.toggle('hidden',!text);
    }

    function accountSetBusy(panel, busy) {
        accountBusy = busy;
        panel.setAttribute('aria-busy',String(busy));
        for (const el of panel.querySelectorAll('button,input,select')) {
            if (busy) {
                el.dataset.vqWasDisabled = String(el.disabled);
                el.disabled = true;
            } else if (el.dataset.vqWasDisabled !== undefined) {
                el.disabled = el.dataset.vqWasDisabled === 'true';
                delete el.dataset.vqWasDisabled;
            }
        }
    }

    async function accountRpc(action, params = {}) {
        const {data,error} = await supabaseClient.rpc('tech_account_request',{
            p_action:action,...params
        });
        if (error) throw new Error(error.message || 'Account service unavailable.');
        if (!data || typeof data !== 'object') throw new Error('Account service returned no result.');
        return data;
    }

    function accountPanel(id, title, subtitle, backAction) {
        const old = document.getElementById(id);
        if (old) return old;
        if (!document.getElementById('vq-account-styles')) {
            const style = document.createElement('style');
            style.id = 'vq-account-styles';
            style.textContent = `
                .vq-account-screen { width:100%; max-width:760px; margin:20px auto 40px; color:#0f172a; }
                .vq-account-heading { display:flex; flex-wrap:wrap; align-items:flex-start; justify-content:space-between; gap:12px; margin-bottom:18px; }
                .vq-account-heading h1 { font-size:26px; margin:0; line-height:1.2; }
                .vq-account-sub { color:#475569; font-size:13px; margin:5px 0 0; line-height:1.5; overflow-wrap:anywhere; }
                .vq-account-card { margin:12px 0; border:1px solid #dbe2ea; border-radius:16px; background:white; padding:18px; box-shadow:0 2px 8px #0f172a09; }
                .vq-account-card h2 { font-size:18px; margin:0 0 8px; overflow-wrap:anywhere; }
                .vq-account-card label { display:block; font-size:13px; font-weight:700; margin:12px 0 5px; }
                .vq-account-card input,.vq-account-card select { width:100%; min-height:44px; border:1px solid #94a3b8; background:white; border-radius:9px; padding:9px 10px; font-size:16px; color:#0f172a; box-sizing:border-box; }
                .vq-account-button { min-height:44px; padding:10px 15px; border:1px solid #2563eb; border-radius:10px; font-size:14px; font-weight:700; color:white; background:#2563eb; cursor:pointer; }
                .vq-account-button.secondary { border-color:#cbd5e1; color:#0f172a; background:white; }
                .vq-account-button.danger { border-color:#fecaca; color:#b91c1c; background:white; }
                .vq-account-button:disabled { opacity:.5; cursor:default; }
                .vq-account-button:focus-visible,.vq-account-card input:focus-visible,.vq-account-card select:focus-visible { outline:3px solid #bfdbfe; outline-offset:2px; }
                .vq-account-actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:14px; }
                .vq-account-status { padding:12px; margin:12px 0; background:#eff6ff; color:#1d4ed8; border-radius:10px; font-size:14px; overflow-wrap:anywhere; }
                .vq-account-status.error { background:#fff2dc; color:#92400e; }
                .vq-account-badge { display:inline-block; border-radius:12px; background:#fef3c7; color:#92400e; padding:4px 10px; font-size:12px; font-weight:700; margin:0 0 12px; }
                .vq-account-empty { color:#475569; text-align:center; padding:22px 10px; }
                @media(max-width:600px) { .vq-account-screen { margin:10px auto 25px; } .vq-account-heading h1 { font-size:23px; } .vq-account-card { padding:15px; } }
            `;
            document.head.append(style);
        }
        const panel = accountElement('section',undefined,'vq-account-screen hidden');
        panel.id = id;
        const heading = accountElement('header',undefined,'vq-account-heading');
        const titles = accountElement('div');
        titles.append(accountElement('h1',title),accountElement('p',subtitle,'vq-account-sub'));
        heading.append(titles,accountButton(id==='request-screen'?'Sign out':'Home',backAction,true));
        const status = accountElement('div','', 'vq-account-status hidden');
        status.setAttribute('role','status');
        const content = accountElement('div',undefined,'vq-account-content');
        panel.append(heading,status,content);
        document.body.append(panel);
        return panel;
    }

    function buildApplicantForm(panel, previous = {}) {
        const content = panel.querySelector('.vq-account-content');
        content.replaceChildren();
        const card = accountElement('form',undefined,'vq-account-card');
        card.append(accountElement('h2','Request technician access'),
            accountElement('p','Select your salon and enter the name your manager knows you by. Your account will only be linked after approval.','vq-account-sub'));
        const nameLabel = accountElement('label','Your name');
        nameLabel.htmlFor = 'vq-request-name';
        const input = accountElement('input');
        input.id='vq-request-name';input.type='text';input.required=true;input.maxLength=80;input.autocomplete='name';
        input.value=previous.name || '';
        const salonLabel = accountElement('label','Salon');
        salonLabel.htmlFor='vq-request-salon';
        const select = accountElement('select');select.id='vq-request-salon';select.required=true;
        const placeholder=accountElement('option','Choose your salon');placeholder.value='';select.append(placeholder);
        for (const [id,name] of Object.entries(SALON_NAMES)) {
            const option=accountElement('option',name);option.value=id;select.append(option);
        }
        select.value=previous.salon_id || '';
        const actions=accountElement('div',undefined,'vq-account-actions');
        const submit=accountElement('button',previous.status==='pending'?'Update request':'Send request','vq-account-button');
        submit.type='submit';
        actions.append(submit);
        if(previous.status==='pending') actions.append(accountButton('Cancel',()=>renderApplicantStatus(panel,previous),true));
        card.append(nameLabel,input,salonLabel,select,actions);
        card.addEventListener('submit',async(event)=>{
            event.preventDefault();
            if(accountBusy || leavingBoard) return;
            const name=input.value.trim(), salon=select.value;
            if(!name || name.length>80 || !Object.hasOwn(SALON_NAMES,salon)) {
                accountStatus(panel,'Enter your name and choose your salon.',true);return;
            }
            accountSetBusy(panel,true);accountStatus(panel,'Submitting your request…');
            try {
                const result=await accountRpc('submit',{p_salon_id:salon,p_name:name});
                if(result.status!=='pending') throw new Error('Request not confirmed. Please check again.');
                accountSetBusy(panel,false);
                accountStatus(panel,'Your request has been submitted.');
                renderApplicantStatus(panel,result);
            } catch(error) {accountStatus(panel,error.message,true);}
            finally {if(accountBusy) accountSetBusy(panel,false);}
        });
        content.append(card);
    }

    function renderApplicantStatus(panel, data) {
        if(data.status==='none') {buildApplicantForm(panel);return;}
        const content=panel.querySelector('.vq-account-content');
        content.replaceChildren();
        const card=accountElement('article',undefined,'vq-account-card');
        const name=data.name || 'Technician';
        if(data.status==='pending') {
            card.append(accountElement('span','Awaiting approval','vq-account-badge'),
                accountElement('h2',name),
                accountElement('p',SALON_NAMES[data.salon_id]||data.salon_id,'vq-account-sub'),
                accountElement('p','Your manager must match this account to your circle on the board. You cannot use the technician dashboard until approved.','vq-account-sub'));
            const actions=accountElement('div',undefined,'vq-account-actions');
            actions.append(accountButton('Check approval',()=>window.location.replace('?signedin=1')),
                accountButton('Edit request',()=>{accountStatus(panel,'');buildApplicantForm(panel,data);},true));
            card.append(actions);
        } else if(data.status==='rejected') {
            card.append(accountElement('h2','Request not approved'),
                accountElement('p','Contact your salon manager for help. No technician access has been granted.','vq-account-sub'));
        } else if(data.status==='approved') {
            card.append(accountElement('h2','Account previously approved'),
                accountElement('p','If your technician dashboard does not open, please contact your manager.','vq-account-sub'),
                accountButton('Check account',()=>window.location.replace('?signedin=1')));
        } else {
            card.append(accountElement('h2','Account unavailable'),accountElement('p','Contact your manager.','vq-account-sub'));
        }
        content.append(card);
    }

    async function startApplicantScreen() {
        const panel=accountPanel('request-screen','VenQueue','Technician account registration',signOut);
        showScreen('request');
        accountSetBusy(panel,true);accountStatus(panel,'Checking your account…');
        try {
            const data=await accountRpc('my_request');
            accountStatus(panel,'');
            accountSetBusy(panel,false);
            renderApplicantStatus(panel,data);
        } catch(error) {
            accountStatus(panel,error.message,true);
            const content=panel.querySelector('.vq-account-content');
            content.replaceChildren(accountButton('Try again',()=>void startApplicantScreen(),true));
        } finally {if(accountBusy) accountSetBusy(panel,false);}
    }

    function renderManagerRequests(panel,data) {
        const content=panel.querySelector('.vq-account-content');
        content.replaceChildren();
        content.append(accountElement('h2','Pending account requests'));
        if(!Array.isArray(data.requests)||!Array.isArray(data.available_circles)) throw new Error('Account list was incomplete.');
        if(!data.requests.length) {
            const empty=accountElement('div','No pending technician account requests.','vq-account-card vq-account-empty');
            content.append(empty);return;
        }
        for(const request of data.requests) {
            const card=accountElement('article',undefined,'vq-account-card');
            card.append(accountElement('span','Pending','vq-account-badge'),accountElement('h2',request.name),
                accountElement('p',request.email,'vq-account-sub'),
                accountElement('p','Requested '+new Date(request.requested_at).toLocaleString('en-US',{timeZone:'America/Chicago'}),'vq-account-sub'));
            const label=accountElement('label','Link to technician circle');
            const select=accountElement('select');
            select.id='vq-circle-'+request.id;label.htmlFor=select.id;
            const first=accountElement('option',data.available_circles.length?'Select an unlinked circle':'No unlinked circles available');
            first.value='';select.append(first);
            for(const circle of data.available_circles) {
                const option=accountElement('option',circle.name+' ('+circle.id+')');option.value=circle.id;select.append(option);
            }
            const approve=accountButton('Approve',async()=>{
                if(accountBusy||!select.value||!canManageSalon())return;
                const circle=data.available_circles.find(c=>c.id===select.value);
                if(!circle)return;
                if(!confirm('Approve '+request.name+' ('+request.email+') as '+circle.name+'?'))return;
                await reviewAccountRequest(panel,request,'approve',circle.id);
            });
            approve.disabled=true;
            select.addEventListener('change',()=>{approve.disabled=!select.value;});
            const reject=accountButton('Reject',async()=>{
                if(accountBusy||!canManageSalon())return;
                if(!confirm('Reject the account request for '+request.name+'? This will not grant any salon access.'))return;
                await reviewAccountRequest(panel,request,'reject',null);
            },true);
            reject.classList.add('danger');
            const actions=accountElement('div',undefined,'vq-account-actions');actions.append(approve,reject);
            card.append(label,select,actions);
            content.append(card);
        }
    }

    async function loadManagerRequests(panel, preserveNotice=false) {
        if(accountBusy||!canManageSalon()||leavingBoard)return;
        accountSetBusy(panel,true);
        if(!preserveNotice)accountStatus(panel,'Loading requests…');
        try {
            const [data,roster]=await Promise.all([accountRpc('list',{p_salon_id:SALON_ID}),rosterRpc('list')]);
            accountSetBusy(panel,false);
            renderManagerRequests(panel,data);
            renderRoster(panel,roster);
            if(!preserveNotice)accountStatus(panel,'');
        } catch(error) {
            panel.querySelector('.vq-account-content').replaceChildren();
            accountStatus(panel,error.message,true);
        } finally {if(accountBusy)accountSetBusy(panel,false);}
    }

    async function reviewAccountRequest(panel,request,action,circleId) {
        if(accountBusy||!canManageSalon()||leavingBoard)return;
        accountSetBusy(panel,true);accountStatus(panel,'Saving review…');
        try {
            const result=await accountRpc(action,{p_salon_id:SALON_ID,p_request_id:request.id,p_tech_id:circleId});
            if(result.status!==(action==='approve'?'approved':'rejected'))throw new Error('Review not confirmed. Refresh requests.');
            accountStatus(panel,action==='approve'
                ? 'Approved '+request.name+' and linked to '+result.tech_name+'.'
                : 'Rejected request for '+request.name+'.');
        } catch(error) {accountStatus(panel,error.message,true);}
        finally {accountSetBusy(panel,false);}
        // Always reload because another manager may have reviewed the request.
        await loadManagerRequests(panel,true);
    }

    async function rosterRpc(action,params={}) {
        const {data,error}=await supabaseClient.rpc('manage_technician',{p_action:action,p_salon_id:SALON_ID,...params});
        if(error)throw new Error(error.message||'Technician management unavailable.');
        if(!data||typeof data!=='object')throw new Error('Technician management returned no result.');
        return data;
    }
    async function saveRosterAction(panel,action,params,label) {
        if(accountBusy||leavingBoard||!canManageSalon())return;
        accountSetBusy(panel,true);accountStatus(panel,'Saving technician changes…');
        try {
            const data=await rosterRpc(action,params);
            if(data.status!==action)throw new Error('Change not confirmed. Refresh and check.');
            accountStatus(panel,label);
        }catch(error){accountStatus(panel,error.message,true);}
        finally{accountSetBusy(panel,false);}
        await loadManagerRequests(panel,true);
    }
    function rosterEditForm(panel,tech) {
        const card=accountElement('form',undefined,'vq-account-card');
        const nameLabel=accountElement('label',tech?'Technician name':'New technician name');
        const name=accountElement('input');name.type='text';name.required=true;name.maxLength=80;name.value=tech?.name||'';name.setAttribute('aria-label',nameLabel.textContent);
        const colorLabel=accountElement('label','Circle color');
        const skill=accountElement('select');skill.setAttribute('aria-label','Circle color');
        for(const [v,label] of [['red','Red circle'],['yellow','Navy circle']]){
            const option=accountElement('option',label);option.value=v;skill.append(option);
        }
        skill.value=tech?.skill==='yellow'?'yellow':'red';
        const button=accountElement('button',tech?'Save changes':'Add technician','vq-account-button');button.type='submit';
        const actions=accountElement('div',undefined,'vq-account-actions');actions.append(button);
        card.append(nameLabel,name,colorLabel,skill,actions);
        card.addEventListener('submit',async event=>{
            event.preventDefault();if(!name.value.trim())return;
            await saveRosterAction(panel,tech?'edit':'add',{p_tech_id:tech?.id||null,p_name:name.value.trim(),p_skill:skill.value},tech?'Technician updated. Account link and history are unchanged.':'Technician added to Not Working Today.');
        });
        return card;
    }
    function renderRoster(panel,data) {
        if(!Array.isArray(data.roster)||!Array.isArray(data.archived)||!Array.isArray(data.detached))throw new Error('Roster list was incomplete.');
        const content=panel.querySelector('.vq-account-content');
        const section=accountElement('section');
        section.append(accountElement('h2','Manage technicians'));
        const add=accountElement('details',undefined,'vq-account-card');
        add.append(accountElement('summary','Add technician'),rosterEditForm(panel,null));section.append(add);
        for(const tech of data.roster){
            const card=accountElement('details',undefined,'vq-account-card');
            const sum=accountElement('summary');
            const dot=accountElement('span');dot.style.cssText='display:inline-block;width:13px;height:13px;border-radius:50%;margin-right:8px;background:'+(tech.skill==='yellow'?'#172554':'#ef4444');
            const label=accountElement('span',tech.name+(tech.user_id?' — Linked':' — No account'));
            sum.append(dot,label);card.append(sum);
            card.append(accountElement('p',tech.user_id?'Linked account: '+(tech.email||'Email unavailable'):'No account linked. A new technician can register and submit a request.','vq-account-sub'));
            card.append(rosterEditForm(panel,tech));
            if(tech.user_id){
                const unlink=accountButton('Unlink account',async()=>{
                    if(!confirm('Unlink '+tech.name+' from '+(tech.email||'this account')+'? They will lose technician access and phone notifications. Their sign-in and service history are kept. You can relink later.'))return;
                    await saveRosterAction(panel,'unlink',{p_tech_id:tech.id,p_user_id:tech.user_id},'Account unlinked. Technician circle retained.');
                },true);unlink.classList.add('danger');card.append(unlink);
            }else if(data.detached.length){
                const list=accountElement('select');list.setAttribute('aria-label','Previously unlinked account');
                const blank=accountElement('option','Select a previously unlinked account');blank.value='';list.append(blank);
                for(const d of data.detached){
                    // Keep old identities attached to the same circle unless the user explicitly confirms a different match.
                    const opt=accountElement('option',d.former_name+' — '+d.email);opt.value=d.user_id;list.append(opt);
                }
                const link=accountButton('Link account',async()=>{
                    const account=data.detached.find(d=>d.user_id===list.value);if(!account)return;
                    if(!confirm('Link '+account.email+' to '+tech.name+'? This grants access to this salon as a technician.'))return;
                    await saveRosterAction(panel,'relink',{p_tech_id:tech.id,p_user_id:account.user_id},'Account linked. Ask the technician to sign in and re-enable phone notifications.');
                });link.disabled=true;list.addEventListener('change',()=>{link.disabled=!list.value;});
                const actions=accountElement('div',undefined,'vq-account-actions');actions.append(link);
                card.append(accountElement('label','Relink an existing account'),list,actions);
            }
            const danger=accountElement('div',undefined,'vq-account-actions');
            const deactivate=accountButton('Deactivate technician',async()=>{
                if(!confirm('Deactivate '+tech.name+'? Their circle will disappear from the turn board'+(tech.user_id?' and their account will be unlinked and phone notifications revoked':'')+'. Their account and history are not deleted. You can restore the circle later. Continue?'))return;
                await saveRosterAction(panel,'archive',{p_tech_id:tech.id,p_user_id:tech.user_id||null},'Technician deactivated. Historical records retained.');
            },true);deactivate.classList.add('danger');deactivate.disabled=tech.section!=='bank';
            danger.append(deactivate);
            if(deactivate.disabled)danger.append(accountElement('p','Move to Not Working Today before deactivating.','vq-account-sub'));
            card.append(danger);section.append(card);
        }
        const inactive=accountElement('details',undefined,'vq-account-card');
        inactive.append(accountElement('summary','Inactive technicians ('+data.archived.length+')'));
        if(!data.archived.length)inactive.append(accountElement('p','No inactive technicians.','vq-account-sub'));
        for(const tech of data.archived){
            const row=accountElement('div',undefined,'vq-account-actions');row.append(accountElement('span',tech.name),
                accountButton('Restore',async()=>{
                    if(!confirm('Restore '+tech.name+' to Not Working Today? Account access remains unlinked until you link it again.'))return;
                    await saveRosterAction(panel,'restore',{p_tech_id:tech.id},'Technician restored. Link their account separately if needed.');
                },true));
            inactive.append(row);
        }
        section.append(inactive);
        content.prepend(section);
    }

    async function startAccountManager() {
        if(!canManageSalon())return;
        const panel=accountPanel('accounts-screen','Manage Technicians',salonName(),()=>{
            if(!accountBusy) window.location.search='?salon='+encodeURIComponent(SALON_ID)+'&screen=home';
        });
        if(!panel.querySelector('#vq-account-refresh')) {
            const refresh=accountButton('Refresh technicians and requests',()=>void loadManagerRequests(panel),true);
            refresh.id='vq-account-refresh';
            panel.querySelector('.vq-account-heading').after(refresh);
        }
        showScreen('accounts');
        await loadManagerRequests(panel);
    }

    async function signOut() {
        if (!supabaseClient || isTvLocked || leavingBoard) return;
        if (sendInFlight || pushBusy || accountBusy) { alert('Please wait for the current action to finish.'); return; }
        if ((notificationQueue.size || retryBatch) && !confirm('Sign out with pending notifications? Unsent selections will be discarded.')) return;
        leavingBoard = true;
        const priorEditor = isEditor;
        let signedOut = false;
        isEditor = false;
        try {
            // Finish pending saves with the current account before ending its session.
            if (!await flushPendingUpdates()) {
                alert('Some changes have not saved. Please check your connection and try signing out again.');
                return;
            }
            if (currentUserRole === 'tech') await removeDevicePush();
            const { error } = await supabaseClient.auth.signOut({ scope: 'local' });
            if (error) throw error;
            signedOut = true;
            notificationQueue.clear();
            currentUserRole = null;
            showScreen('auth');
            window.location.replace(window.location.pathname);
            return;
        } catch (error) {
            alert('Sign out failed: ' + (error.message || 'Please try again.'));
        } finally {
            if (!signedOut) {
                leavingBoard = false;
                isEditor = priorEditor;
            }
        }
    }
    document.getElementById('sign-out-btn')?.addEventListener('click', signOut);

    document.getElementById('home-nav-btn')?.addEventListener('click', async () => {
        if (isTvLocked || !currentUserRole || leavingBoard) return;
        if (sendInFlight) { alert('Please wait for your notification to finish sending.'); return; }
        if (['receptionist', 'tech'].includes(currentUserRole)) {
            await signOut();
            return;
        }
        if (!await flushPendingUpdates()) {
            alert('Some changes have not saved. Please check your connection and try again.');
            return;
        }
        renderHomepage();
        showScreen('home');
    });

    // Manager Settings Modal
    function renderSettingsLists() {
        const transEl = document.getElementById('translation-list');
        if (transEl) {
            transEl.innerHTML = Object.entries(serviceTranslations).map(([code, label]) => `
                <span class="chip-row">${escapeHtml(code)} → ${escapeHtml(label)}</span>
            `).join('');
        }
    }

    document.getElementById('settings-btn')?.addEventListener('click', () => {
        if (!isEditor || sendInFlight || !canManageSalon()) return;
        renderSettingsLists();
        document.getElementById('settings-modal')?.classList.remove('hidden');
    });
    document.getElementById('close-settings-btn')?.addEventListener('click', () => {
        document.getElementById('settings-modal')?.classList.add('hidden');
    });

    document.getElementById('manage-techs-link')?.addEventListener('click',async()=>{
        if(!canManageSalon()||sendInFlight)return;
        if(notificationQueue.size||retryBatch){alert('Send or clear pending notification drafts before opening Manage Technicians.');return;}
        if(!await flushPendingUpdates()){alert('Board changes are not saved. Try again after the connection recovers.');return;}
        window.location.search='?salon='+encodeURIComponent(SALON_ID)+'&screen=accounts';
    });

    document.getElementById('save-svc-btn')?.addEventListener('click', async () => {
        if (!isEditor || !canManageSalon()) return;
        const code = document.getElementById('svc-code-input').value.trim();
        const label = document.getElementById('svc-label-input').value.trim();
        if (!code || !label) return;
        serviceTranslations[code] = label;
        renderSettingsLists();
        if (supabaseClient) {
            const { error } = await supabaseClient.from('salons').upsert({
                salon_id: SALON_ID,
                display_name: document.getElementById('salon-title-display')?.innerText || SALON_ID,
                slot_count: SLOT_COUNT,
                translations: serviceTranslations,
                updated_at: new Date().toISOString()
            }, { onConflict: 'salon_id' });
            if (error) alert('Salon settings could not be saved: ' + error.message);
        }
    });

    // Turn Log & Supabase Sync
    async function loadTurnLogFromSupabase(dateKey) {
        if (!supabaseClient || !canAccessLog()) return;
        const { data, error } = await supabaseClient
            .from('turn_logs').select('events')
            .eq('salon_id', SALON_ID).eq('log_date', dateKey).maybeSingle();
        if (error) {
            logSaveError = 'Turn Log could not load. Check connection before editing: ' + error.message;
            updateSaveStatus();
            throw new Error(logSaveError);
        }
        if (data && Array.isArray(data.events)) {
            saveTurnLogForDate(dateKey, data.events);
            if (selectedLogDate === dateKey) renderTurnLog();
        }
    }

    async function saveTurnLogToSupabase(dateKey, logData) {
        if (!supabaseClient || !canAccessLog()) return false;
        if (logSaving) {
            await logSaving;
            if (!logDirty) return true;
            return saveTurnLogToSupabase(logDirty.dateKey, logDirty.data);
        }
        const pending = logDirty || { dateKey, data: logData };
        logSaving = (async () => {
            try {
                const { error } = await supabaseClient.from('turn_logs').upsert({
                    salon_id: SALON_ID, log_date: pending.dateKey, events: pending.data,
                    updated_at: new Date().toISOString()
                }, { onConflict: 'salon_id,log_date' });
                if (error) throw error;
                if (logDirty === pending) logDirty = null;
                logSaveError = '';
                updateSaveStatus();
                return true;
            } catch (error) {
                logSaveError = 'Turn Log NOT saved. ' + (error.message || 'Check your connection.');
                updateSaveStatus();
                return false;
            }
        })();
        try { return await logSaving; } finally { logSaving = null; }
    }

    function scheduleSaveTurnLog(dateKey, logData) {
        logDirty = { dateKey, data: cloneState(logData) };
        if (logSaveTimer) clearTimeout(logSaveTimer);
        logSaveTimer = setTimeout(() => {
            logSaveTimer = null;
            if (logDirty) saveTurnLogToSupabase(logDirty.dateKey, logDirty.data);
        }, 180);
    }

    function subscribeToRealtimeTurnLog(dateKey) {
        if (!supabaseClient || !canAccessLog()) return;
        if (activeLogChannel) supabaseClient.removeChannel(activeLogChannel);
        activeLogChannel = supabaseClient
            .channel(`turn-log-${SALON_ID}-${dateKey}`)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'turn_logs', filter: `salon_id=eq.${SALON_ID}` }, (payload) => {
                const row = payload?.new;
                if (!row || row.log_date !== dateKey || !Array.isArray(row.events) || logDirty?.dateKey === dateKey || logSaving) return;
                saveTurnLogForDate(dateKey, row.events);
                if (selectedLogDate === dateKey) renderTurnLog();
            }).subscribe();
    }

    function recordLogEvent({ action, techName, techId, from, to }) {
        if (!isEditor || loadedBoardDay!==formatDateKey()) return;
        const today = formatDateKey();
        const log = getTurnLogForDate(today);
        log.push({ timestamp: formatTimestamp(), iso: new Date().toISOString(), action, techName: techName || '—', techId: techId || null, from: from || '—', to: to || '—' });
        saveTurnLogForDate(today, log);
        scheduleSaveTurnLog(today, log);
        if (selectedLogDate === today) renderTurnLog();
    }

    function renderTurnLog() {
        const area = document.getElementById('log-content-area');
        if (!area) return;
        if (!canAccessLog()) { area.textContent = ''; return; }
        const log = getTurnLogForDate(selectedLogDate);
        if (log.length === 0) {
            area.innerHTML = `<div class="log-empty">No events on ${escapeHtml(selectedLogDate)}</div>`;
            return;
        }
        if (currentLogTab === 'totals') {
            const map = new Map();
            log.forEach(ev => {
                if (!ev.techName || ev.techName === 'Board' || ev.techName === 'All') return;
                if (!map.has(ev.techName)) map.set(ev.techName, { name: ev.techName, turns: 0, firstIn: '—', lastOut: '—' });
                const row = map.get(ev.techName);
                if (ev.action === 'Checked In' && row.firstIn === '—') row.firstIn = ev.timestamp;
                if (ev.action === 'Started Turn') row.turns += 1;
                if (ev.action === 'Clocked Out') row.lastOut = ev.timestamp;
            });
            const rows = Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
            area.innerHTML = `<table class="log-table"><thead><tr><th>Tech</th><th>Turns</th><th>First In</th><th>Last Out</th></tr></thead><tbody>${
                rows.map(r => `<tr><td><strong>${escapeHtml(r.name)}</strong></td><td>${r.turns}</td><td>${escapeHtml(r.firstIn)}</td><td>${escapeHtml(r.lastOut)}</td></tr>`).join('')
            }</tbody></table>`;
        } else if (currentLogTab === 'timeline') {
            const reversed = [...log].reverse();
            area.innerHTML = `<table class="log-table"><thead><tr><th>Time</th><th>Action</th><th>Tech</th><th>Detail</th></tr></thead><tbody>${
                reversed.map(ev => `<tr><td><code>${escapeHtml(ev.timestamp)}</code></td><td>${escapeHtml(ev.action)}</td><td><strong>${escapeHtml(ev.techName)}</strong></td><td>${escapeHtml(ev.from)} -> ${escapeHtml(ev.to)}</td></tr>`).join('')
            }</tbody></table>`;
        } else {
            area.innerHTML = `<div style="padding:10px;font-size:12px;">Events: <strong>${log.length}</strong> • Turns: <strong>${log.filter(e => e.action === 'Started Turn').length}</strong> • Notifications: <strong>${log.filter(e => e.action === 'Notification Sent').length}</strong></div>`;
        }
    }

    function pushUndoSnapshot() {
        if (!isEditor || isApplyingRemoteUpdate) return;
        undoStack.push(cloneState(boardState));
        if (undoStack.length > 60) undoStack.shift();
        redoStack = [];
        updateUndoRedoButtons();
    }
    function updateUndoRedoButtons() {
        const u = document.getElementById('undo-btn');
        const r = document.getElementById('redo-btn');
        if (u) u.disabled = undoStack.length === 0 || !isEditor;
        if (r) r.disabled = redoStack.length === 0 || !isEditor;
    }

    async function loadBoardFromSupabase() {
        const { data, error } = await supabaseClient.from('turn_boards')
            .select('board_state, updated_at, board_day').eq('salon_id', SALON_ID).maybeSingle();
        if (error) throw new Error('Could not load the saved turn board. ' + error.message);
        if (data && Array.isArray(data.board_state)) {
            boardState = normalizeBoardState(data.board_state);
            lastBoardUpdatedAt = data.updated_at;
            loadedBoardDay = data.board_day;
        } else if (!data && currentUserRole === 'super_admin' && SALON_ID !== 'perkins-rowe') {
            // New locations start empty. Never copy the Perkins Rowe roster.
            boardState = [];
            loadedBoardDay = formatDateKey();
        } else {
            throw new Error('No saved turn board was found for this salon. Contact your administrator.');
        }
        boardLoaded = true;
    }

    async function saveBoardToSupabase() {
        if (!supabaseClient || !boardLoaded || !canAccessLog() || !boardDirty) return false;
        if (boardSaving) {
            await boardSaving;
            if (!boardDirty) return true;
            return saveBoardToSupabase();
        }
        // Send one snapshot at a time; an edit during a save remains pending.
        const snapshot = cloneState(boardState);
        const snapshotJson = JSON.stringify(snapshot);
        const expectedDay=loadedBoardDay;
        boardSaving = (async () => {
            try {
                const { data,error } = await supabaseClient.rpc('save_turn_board_v2',{
                    p_salon_id:SALON_ID,p_expected_day:expectedDay,p_board_state:snapshot
                });
                if (error) throw error;
                if(data?.board_day!==expectedDay||!data.updated_at)throw new Error('Board write not confirmed.');
                if (JSON.stringify(boardState) === snapshotJson) boardDirty = false;
                lastBoardUpdatedAt = data.updated_at;
                boardSaveError = '';
                updateSaveStatus();
                return true;
            } catch (error) {
                boardSaveError = 'Turn board NOT saved. ' + (error.message || 'Check your connection.');
                updateSaveStatus();
                return false;
            }
        })();
        try { return await boardSaving; } finally { boardSaving = null; }
    }

    function commitBoardChange() {
        if (!isEditor) return;
        boardDirty = true;
        renderAll();
        updateUndoRedoButtons();
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            saveTimer = null;
            saveBoardToSupabase();
        }, 120);
    }

    function packAllActiveColumns() {
        const active = boardState.filter(t => t.section === 'waiting' || t.section === 'working').sort((a, b) => a.slot - b.slot);
        active.forEach((tech, idx) => {
            if (idx < SLOT_COUNT) tech.slot = idx;
            else { tech.section = 'bank'; tech.slot = null; }
        });
    }

    function moveTechToBank(techId) {
        const tech = boardState.find(t => t.id === techId);
        if (!tech || tech.section === 'bank' || !isEditor) return;
        pushUndoSnapshot();
        const from = formatLocation(tech.section, tech.slot);
        tech.section = 'bank'; tech.slot = null;
        packAllActiveColumns();
        recordLogEvent({ action: 'Clocked Out', techName: tech.name, techId: tech.id, from, to: 'Not Working' });
    }

    function moveTechToColumn(techId, targetSection, targetColumn) {
        if (!isEditor) return;
        const moving = boardState.find(t => t.id === techId);
        if (!moving) return;
        const fromSection = moving.section;
        const from = formatLocation(fromSection, moving.slot);
        pushUndoSnapshot();

        const others = boardState.filter(t => t.id !== techId && (t.section === 'waiting' || t.section === 'working')).sort((a, b) => a.slot - b.slot);
        moving.section = targetSection;
        others.splice(Math.max(0, Math.min(targetColumn, others.length)), 0, moving);
        others.forEach((t, idx) => {
            if (idx < SLOT_COUNT) t.slot = idx;
            else { t.section = 'bank'; t.slot = null; }
        });

        let action = 'Moved';
        if (fromSection === 'bank' && moving.section !== 'bank') action = 'Checked In';
        else if (fromSection === 'waiting' && moving.section === 'working') action = 'Started Turn';
        else if (fromSection === 'working' && moving.section === 'waiting') action = 'Finished Turn';
        recordLogEvent({ action, techName: moving.name, techId: moving.id, from, to: formatLocation(moving.section, moving.slot) });
        // A real new turn creates a draft call even without services. It never sends automatically.
        if (action === 'Started Turn' && !retryBatch && activeTech(moving.id)) {
            getQueueEntry(moving.id).autoTurn = true;
        } else if (action === 'Finished Turn') {
            discardReturnedTech(moving.id);
        }
    }

    function buildTracks() {
        const tvLayout = isTvLocked || currentUserRole === 'tech';
        const visibleSlots = tvLayout
            ? boardState.reduce((count, tech) => {
                if (
                    (tech.section === 'waiting' ||
                     tech.section === 'working') &&
                    Number.isInteger(tech.slot) &&
                    tech.slot >= 0 &&
                    tech.slot < SLOT_COUNT
                ) {
                    return Math.max(count, tech.slot + 1);
                }
                return count;
            }, 1)
            : SLOT_COUNT;

        if (tvLayout) {
            document.body.style.setProperty(
                '--tv-columns', visibleSlots
            );
        }

        ['waiting-row', 'working-row-track'].forEach((id, sIdx) => {
            const section = sIdx === 0 ? 'waiting' : 'working';
            const el = document.getElementById(id);
            if (!el) return;
            el.innerHTML = '';
            for (let i = 0; i < visibleSlots; i++) {
                const slot = document.createElement('div');
                slot.className = 'slot';
                slot.dataset.section = section;
                slot.dataset.slot = String(i);
                slot.innerHTML = `<div class="slot-num">${i + 1}</div>`;
                slot.onclick = () => {
                    if (!isEditor || sendInFlight || !selectedTechId) return;
                    lastTokenTap = null;
                    const movedId = selectedTechId;
                    const previousSection = activeTech(movedId)?.section;
                    moveTechToColumn(movedId, section, i);
                    selectedTechId = null;
                    // Completion never targets a new call. Other moves retain
                    // service focus but only starting a turn auto-queues a call.
                    notificationTargetId = previousSection === 'working' && section === 'waiting'
                        ? null : activeTech(movedId) ? movedId : null;
                    commitBoardChange();
                };
                el.appendChild(slot);
            }
        });
    }

    function renderAppointmentBars(token, tech) {
        if (!tech.aptMarks) return;
        const bars = document.createElement('div');
        bars.className = 'apt-bars';
        bars.style.pointerEvents = 'none';
        bars.setAttribute('aria-label', tech.aptMarks + ' upcoming appointment(s)');
        for (let i = 0; i < tech.aptMarks; i++) {
            const bar = document.createElement('span');
            bar.className = 'apt-bar';
            bars.appendChild(bar);
        }
        token.appendChild(bars);
    }

    function updateTechSelection() {
        document.querySelectorAll('.tech-token, .tech-bank-item').forEach(el => {
            el.classList.toggle('selected', el.dataset.techId === selectedTechId);
        });
        updateNotificationQueueUI();
    }

    function cycleAppointmentMarks(techId) {
        if (!isEditor) return;
        const tech = boardState.find(t => t.id === techId);
        if (!tech) return;
        pushUndoSnapshot();
        tech.aptMarks = ((tech.aptMarks || 0) + 1) % 3;
        lastTokenTap = null;
        commitBoardChange();
    }

    function renderAll() {
        pruneNotificationQueue();
        buildTracks();
        boardState.forEach(tech => {
            if ((tech.section === 'waiting' || tech.section === 'working') && tech.slot !== null) {
                const row = document.getElementById(tech.section === 'waiting' ? 'waiting-row' : 'working-row-track');
                const slot = row?.children[tech.slot];
                if (slot) {
                    const tok = document.createElement('div');
                    tok.className = `tech-token ${tech.skill}${selectedTechId === tech.id ? ' selected' : ''}`;
                    tok.dataset.techId = tech.id;
                    tok.innerText = tech.name;
                    renderAppointmentBars(tok, tech);
                    tok.onclick = (e) => {
                        e.stopPropagation();
                        if (!isEditor || sendInFlight) return;
                        const now = performance.now();
                        if (lastTokenTap && lastTokenTap.id === tech.id && now - lastTokenTap.at <= 400) {
                            // Restore pre-double-tap selection and cycle exactly once.
                            selectedTechId = lastTokenTap.previousSelection;
                            notificationTargetId = lastTokenTap.previousNotificationTarget || null;
                            cycleAppointmentMarks(tech.id);
                            return;
                        }
                        lastTokenTap = { id: tech.id, at: now, previousSelection: selectedTechId, previousNotificationTarget: notificationTargetId };
                        selectedTechId = selectedTechId === tech.id ? null : tech.id;
                        notificationTargetId = null;
                        if (!retryBatch && !queueNoticeIsError) setQueueNotice('');
                        // Keep the same DOM node alive for a second tap.
                        updateTechSelection();
                    };
                    tok.oncontextmenu = (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!isEditor || sendInFlight) return;
                        cycleAppointmentMarks(tech.id);
                    };
                    slot.appendChild(tok);
                }
            }
        });

        const bankEl = document.getElementById('manager-bank');
        if (bankEl) {
            bankEl.innerHTML = '';
            if (currentUserRole === 'tech') return;
            boardState.filter(t => t.section === 'bank').forEach(tech => {
                const el = document.createElement('div');
                el.className = `tech-bank-item ${tech.skill}${selectedTechId === tech.id ? ' selected' : ''}`;
                el.dataset.techId = tech.id;
                el.innerText = tech.name;
                // Preserve marks visibly even if a marked tech is moved to the bank.
                el.style.position = 'relative';
                renderAppointmentBars(el, tech);
                el.oncontextmenu = (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (isEditor && !sendInFlight) cycleAppointmentMarks(tech.id);
                };
                el.onclick = () => {
                    if (!isEditor || sendInFlight) return;
                    lastTokenTap = null;
                    if (selectedTechId && selectedTechId !== tech.id) {
                        moveTechToBank(selectedTechId);
                        selectedTechId = null;
                        notificationTargetId = null;
                        commitBoardChange();
                        return;
                    }
                    const activeCount = boardState.filter(t => t.section !== 'bank').length;
                    if (activeCount < SLOT_COUNT) {
                        moveTechToColumn(tech.id, 'waiting', activeCount);
                        selectedTechId = null;
                        // A clock-in alone should not offer a turn call.
                        notificationTargetId = null;
                        commitBoardChange();
                    }
                };
                bankEl.appendChild(el);
            });
        }
        updateNotificationQueueUI();
    }

    document.getElementById('undo-btn')?.addEventListener('click', () => {
        if (!isEditor || sendInFlight || !undoStack.length) return;
        lastTokenTap = null;
        redoStack.push(cloneState(boardState));
        boardState = undoStack.pop();
        selectedTechId = null;
        notificationTargetId = null;
        commitBoardChange();
    });
    document.getElementById('redo-btn')?.addEventListener('click', () => {
        if (!isEditor || sendInFlight || !redoStack.length) return;
        lastTokenTap = null;
        undoStack.push(cloneState(boardState));
        boardState = redoStack.pop();
        selectedTechId = null;
        notificationTargetId = null;
        commitBoardChange();
    });
    // ----- Staff notification queue -----
    function activeTech(id) {
        const matches = boardState.filter(t => t.id === id);
        return matches.length === 1 && ['waiting','working'].includes(matches[0].section) ? matches[0] : null;
    }
    function serviceTarget() { return activeTech(selectedTechId || notificationTargetId); }
    function removeQueueEntry(id) {
        const group = notificationQueue.get(id)?.group;
        notificationQueue.delete(id);
        // A group needs at least two existing members.
        if (group && [...notificationQueue.values()].filter(e => e.group === group).length < 2) {
            for (const e of notificationQueue.values()) if (e.group === group) e.group = null;
        }
    }
    function discardReturnedTech(id) {
        if (!canAccessLog()) return;
        const hadPending = notificationQueue.has(id);
        removeQueueEntry(id);
        if (selectedTechId === id) selectedTechId = null;
        if (notificationTargetId === id) notificationTargetId = null;
        // An unresolved batch may already have been sent; do not retry after
        // completion. Keep the batch available for explicit clearing only.
        if (retryBatch?.items.some(item => item.tech_id === id)) {
            retryBatch.blocked = true;
            storeRetryBatch();
            setQueueNotice('A previous send was unconfirmed and a technician has finished their turn. Check the inbox, then Clear the saved batch.', true);
        } else if (hadPending) {
            setQueueNotice('Removed pending call for the completed turn.');
        }
    }
    function pruneNotificationQueue() {
        if (!canAccessLog() || retryBatch || sendInFlight) return;
        let removed = false;
        for (const [id,entry] of notificationQueue) {
            const tech = activeTech(id);
            if (!tech) { removeQueueEntry(id); removed = true; continue; }
            // Undoing or finishing a started turn removes its auto-only call.
            if (entry.autoTurn && tech.section !== 'working') {
                entry.autoTurn = false;
                if (!entry.codes.size && !entry.explicit) { removeQueueEntry(id); removed = true; }
            }
        }
        if (selectedTechId && !activeTech(selectedTechId)) selectedTechId = null;
        if (notificationTargetId && !activeTech(notificationTargetId)) notificationTargetId = null;
        if (removed) setQueueNotice('Removed pending calls for technicians no longer active.', true);
    }
    function setQueueNotice(text, isError = false) {
        queueNotice = text;
        queueNoticeIsError = isError;
        const status = document.getElementById('notification-queue-status');
        if (status) {
            status.textContent = text;
            status.classList.toggle('queue-error', isError);
            status.classList.toggle('hidden', !text);
        }
    }
    function getQueueEntry(id) {
        let entry = notificationQueue.get(id);
        if (!entry) {
            entry = { codes: new Set(), kind: 'turn', explicit: false, autoTurn: false, group: null };
            notificationQueue.set(id, entry);
        }
        return entry;
    }
    function toggleQueueService(code) {
        if (!isEditor || sendInFlight || retryBatch) return;
        const target = serviceTarget();
        if (!target) { setQueueNotice('Select a technician first, then tap a service.'); return; }
        const entry = getQueueEntry(target.id);
        if (entry.codes.has(code)) entry.codes.delete(code);
        else entry.codes.add(code);
        if (!entry.codes.size && !entry.explicit && !entry.autoTurn) removeQueueEntry(target.id);
        setQueueNotice('');
        updateNotificationQueueUI();
    }
    function setQueueKind(kind) {
        if (!isEditor || sendInFlight || retryBatch) return;
        const target = serviceTarget();
        if (!target) { setQueueNotice('Select a technician first.'); return; }
        const entry = getQueueEntry(target.id);
        if (entry.kind === kind && entry.explicit && !entry.codes.size && !entry.autoTurn) removeQueueEntry(target.id);
        else { entry.kind = kind; entry.explicit = true; }
        setQueueNotice('');
        updateNotificationQueueUI();
    }
    function updateNotificationQueueUI() {
        const notify = document.getElementById('notify-btn');
        if (!notify || !canAccessLog()) return;
        const count = retryBatch ? retryBatch.items.length : notificationQueue.size;
        const controls = !!document.getElementById('clear-queue-btn');
        if (!controls) return;
        const locked = !isEditor || sendInFlight || !!retryBatch;
        const selected = serviceTarget();
        const entry = selected && notificationQueue.get(selected.id);
        notify.disabled = !isEditor || sendInFlight || count === 0 || !!retryBatch?.blocked;
        notify.textContent = sendInFlight ? 'Sending…' : retryBatch ? 'Retry (' + count + ')' : count ? 'Notify (' + count + ')' : 'Notify';
        notify.classList.toggle('queue-ready', count > 0);
        const clear = document.getElementById('clear-queue-btn');
        const together = document.getElementById('together-queue-btn');
        clear.disabled = !isEditor || sendInFlight || !count;
        together.disabled = locked || notificationQueue.size < 2;
        clear.classList.toggle('hidden', !isEditor);
        together.classList.toggle('hidden', !isEditor);
        document.querySelectorAll('.btn-svc').forEach(b => {
            b.disabled = locked;
            b.classList.toggle('selected', !!entry?.codes.has(b.dataset.code));
        });
        document.querySelectorAll('[data-queue-kind]').forEach(b => {
            b.disabled = locked;
            b.classList.toggle('selected', !!entry && entry.kind === b.dataset.queueKind);
        });
        const banner = document.getElementById('selected-tech-banner');
        if (banner) banner.textContent = selected ? selected.name + (entry?.codes.size ? ' • ' + [...entry.codes].join(' + ') : '') : 'Select tech to apply services';
        for (const token of document.querySelectorAll('.tech-token')) {
            token.querySelector('.queue-token-label')?.remove();
            const pending = notificationQueue.get(token.dataset.techId);
            token.classList.toggle('service-focused', !selectedTechId && selected?.id === token.dataset.techId);
            token.classList.toggle('has-pending-call', !!pending);
            if (!pending) continue;
            const label = document.createElement('span');
            label.className = 'queue-token-label';
            const codes = [...pending.codes].join('+');
            const type = pending.kind === 'appointment' ? 'APT' : '';
            label.textContent = [type, codes || (type ? '' : 'TURN'), pending.group ? '↔' : ''].filter(Boolean).join(' ');
            label.title = label.textContent;
            token.appendChild(label);
        }
        setQueueNotice(queueNotice, queueNoticeIsError);
    }
    function setTogetherGroup(ids) {
        if (sendInFlight || retryBatch || !isEditor) return;
        ids = [...new Set(ids)].filter(id => notificationQueue.has(id) && activeTech(id));
        if (ids.length < 2) return;
        const old = notificationQueue.get(ids[0]).group;
        const oldMembers = old ? [...notificationQueue].filter(([,e]) => e.group === old).map(([id]) => id) : [];
        const ungroup = old && oldMembers.length === ids.length && ids.every(id => oldMembers.includes(id));
        const previousGroups = new Set(ids.map(id => notificationQueue.get(id).group).filter(Boolean));
        for (const entry of notificationQueue.values()) if (previousGroups.has(entry.group)) entry.group = null;
        if (!ungroup) {
            const group = crypto.randomUUID();
            for (const id of ids) notificationQueue.get(id).group = group;
        }
        setQueueNotice(ungroup ? 'Together group removed.' : 'Together: ' + ids.map(id => activeTech(id).name).join(', '));
        updateNotificationQueueUI();
    }
    function chooseTogetherGroup() {
        if (!isEditor || sendInFlight || retryBatch) return;
        pruneNotificationQueue();
        const ids = [...notificationQueue.keys()];
        if (ids.length < 2) return;
        if (ids.length === 2) { setTogetherGroup(ids); return; }
        const panel = document.getElementById('queue-group-modal');
        const list = document.getElementById('queue-group-list');
        list.replaceChildren();
        for (const id of ids) {
            const label = document.createElement('label');
            const input = document.createElement('input');
            input.type = 'checkbox'; input.value = id;
            label.append(input, document.createTextNode(activeTech(id).name));
            list.append(label);
        }
        panel.classList.remove('hidden');
    }
    function buildNotificationBatch() {
        const items = [];
        for (const [id, entry] of notificationQueue) {
            const tech = activeTech(id);
            if (!tech) throw new Error('A queued technician is no longer active.');
            // A removal is preparation for a new set, so show it first in the call.
            const codes = [...entry.codes];
            if (codes.includes('S.O')) {
                codes.splice(codes.indexOf('S.O'),1);
                codes.unshift('S.O');
            }
            const services = codes.map(c => serviceTranslations[c] || c).join(' + ');
            let message = entry.kind === 'appointment'
                ? 'Appointment request' + (services ? ': ' + services : '\nPlease see the front desk.')
                : services ? 'Service assigned: ' + services : 'Please see the front desk.';
            if (entry.group) {
                const companions = [...notificationQueue].filter(([other,e]) => other !== id && e.group === entry.group)
                    .map(([other]) => activeTech(other)?.name).filter(Boolean);
                if (companions.length) message += '\nTogether with ' + companions.join(' and ');
            }
            items.push({tech_id:id, service_codes:codes, message});
        }
        return { id:crypto.randomUUID(), items, boardDay:loadedBoardDay };
    }
    function retryStorageKey() { return 'venqueue_notification_retry_' + currentUserId + '_' + SALON_ID; }
    function storeRetryBatch() {
        try {
            if (retryBatch) sessionStorage.setItem(retryStorageKey(), JSON.stringify(retryBatch));
            else sessionStorage.removeItem(retryStorageKey());
        } catch (_) {}
    }
    function restoreRetryBatch() {
        try {
            const saved = JSON.parse(sessionStorage.getItem(retryStorageKey()) || 'null');
            if (saved?.id && Array.isArray(saved.items) && saved.items.length) {
                retryBatch = saved;
                if(saved.boardDay!==loadedBoardDay)retryBatch.blocked=true;
                setQueueNotice(retryBatch.blocked ? 'A previously unconfirmed batch includes a completed turn. Check the inbox, then Clear the saved batch.' :
                    'A previous send was not confirmed. Retry the same batch or clear it after checking the inbox.', true);
            }
        } catch (_) {}
    }
    async function sendNotificationQueue() {
        if (!isEditor || sendInFlight) return;
        if(loadedBoardDay!==formatDateKey()){void checkSalonDay();return;}
        pruneNotificationQueue();
        if (retryBatch?.blocked || (!retryBatch && !notificationQueue.size)) return;
        sendInFlight = true;
        setQueueNotice('');
        updateNotificationQueueUI();
        try {
            // Publish any just-completed board moves before the server validates recipients.
            if (!await flushPendingUpdates()) {
                setQueueNotice('Board changes are not saved. Try Notify again after the connection recovers.', true);
                return;
            }
            if (!retryBatch) {
                retryBatch = buildNotificationBatch();
                storeRetryBatch();
            }
            const batch = retryBatch;
            const {data,error} = await supabaseClient.rpc('send_tech_notifications_v2', {
                p_salon_id:SALON_ID, p_batch_id:batch.id, p_items:batch.items
            });
            if (error) {
                // Explicit server rejection rolls the entire transaction back.
                if (error.code === 'P0001') {
                    retryBatch = null; storeRetryBatch();
                    setQueueNotice(error.message || 'The server rejected the notification batch.', true);
                    return;
                }
                throw new Error(error.message || 'Send could not be confirmed.');
            }
            // Validate the entire response before acknowledging the batch.
            const expectedIds = new Set(batch.items.map(item=>item.tech_id));
            if (!Array.isArray(data?.sent_tech_ids) || !Array.isArray(data?.skipped_tech_ids) ||
                data.batch_id !== batch.id || data.sent !== data.sent_tech_ids.length) {
                throw new Error('Send confirmation was incomplete.');
            }
            const allIds = [...data.sent_tech_ids,...data.skipped_tech_ids];
            if (allIds.length !== expectedIds.size || new Set(allIds).size !== expectedIds.size ||
                !allIds.every(id=>expectedIds.has(id))) throw new Error('Send confirmation was incomplete.');
            const sentIds = new Set(data.sent_tech_ids);
            const skipped = data.skipped_tech_ids.map(id=>boardState.find(t=>t.id===id)?.name || id);
            const sentItems = batch.items.filter(item=>sentIds.has(item.tech_id));
            retryBatch = null; storeRetryBatch();
            notificationQueue.clear();
            notificationTargetId = null;
            for (const item of sentItems) {
                recordLogEvent({action:'Notification Sent', techId:item.tech_id, techName:boardState.find(t=>t.id===item.tech_id)?.name || item.tech_id,
                    from:item.service_codes.join(' + ') || 'Call', to:item.message});
            }
            const sentNames = sentItems.map(item=>boardState.find(t=>t.id===item.tech_id)?.name || item.tech_id);
            const inboxNotice = sentItems.length
                ? 'Sent ' + sentItems.length + (sentItems.length === 1 ? ' notification' : ' notifications') + (skipped.length ? ' to ' + sentNames.join(', ') : '') + '.'
                : 'No notifications sent.';
            const warning = skipped.length ? ' No linked account: ' + skipped.join(', ') + '. Please call manually.' : '';
            const notice = inboxNotice + warning;
            if (!sentItems.length) {
                setQueueNotice(notice,true);
                return;
            }
            setQueueNotice(notice + ' Sending phone alerts…',skipped.length>0);
            // The backend dispatches only the actual inbox rows that were inserted.
            const phoneNotice = await dispatchPhonePush(batch);
            setQueueNotice(notice + ' ' + phoneNotice,skipped.length>0);
        } catch (error) {
            setQueueNotice(retryBatch ? 'Send not confirmed. Retry the same batch to avoid duplicates. ' + (error.message || '') : (error.message || 'Could not prepare the notifications.'), true);
        } finally {
            sendInFlight = false;
            pruneNotificationQueue();
            updateNotificationQueueUI();
        }
    }
    function clearNotificationQueue() {
        if (!isEditor || sendInFlight) return;
        if (retryBatch && !confirm('This send was not confirmed and might already have been delivered. Clear the saved batch anyway?')) return;
        retryBatch = null; storeRetryBatch();
        notificationQueue.clear();
        notificationTargetId = null;
        setQueueNotice('');
        updateNotificationQueueUI();
    }
    function createNotificationQueueUI() {
        if (document.getElementById('clear-queue-btn')) return;
        const styles = document.createElement('style');
        styles.textContent = `
            #notify-btn:not(.queue-ready) { background:#fff; color:#1d4ed8; border-color:#2563eb; }
            #notify-btn:disabled:not(.queue-ready) { opacity:1; cursor:default; }
            #notify-btn.queue-ready { background:#2563eb; color:#fff; }
            #clear-queue-btn:disabled,#together-queue-btn:disabled,.queue-kind:disabled { opacity:.48; cursor:default; }
            .btn-svc:disabled { opacity:1; cursor:default; }
            .tech-token.service-focused:not(.selected) { outline:3px dashed #60a5fa; outline-offset:2px; }
            @media (any-pointer:coarse) {
                #app-shell .header-left button, #app-shell .queue-kind { min-height:44px; }
            }
            .has-pending-call { flex-direction:column; gap:2px; }
            .queue-token-label { font-size:clamp(8px,0.75vw,11px); line-height:1.05; max-width:94%; overflow:hidden; overflow-wrap:anywhere; max-height:2.2em; font-weight:800; text-align:center; }
            #notification-queue-status { margin:0 0 8px; padding:8px 12px; border-radius:6px; background:#eff6ff; color:#1d4ed8; font-size:13px; font-weight:700; overflow-wrap:anywhere; }
            #notification-queue-status.queue-error { background:#fff2dc; color:#9a3412; }
            #queue-kind-controls { display:flex; gap:6px; margin:4px 0 8px; }
            .queue-kind { border:1px solid #cbd5e1; background:#f8fafc; border-radius:7px; padding:6px 11px; font-weight:700; font-size:12px; cursor:pointer; }
            .queue-kind.selected { background:#dbeafe; border-color:#2563eb; color:#1d4ed8; }
            #queue-group-list { display:grid; grid-template-columns:1fr 1fr; gap:10px; padding:12px 0; }
            #queue-group-list label { display:flex; align-items:center; gap:8px; font-weight:600; }
            #queue-group-list input { width:20px;height:20px; }
        `;
        document.head.append(styles);
        const notify = document.getElementById('notify-btn');
        const clear = document.createElement('button');
        clear.id='clear-queue-btn';clear.type='button';clear.className='btn-history';clear.textContent='Clear';clear.onclick=clearNotificationQueue;
        const together = document.createElement('button');
        together.id='together-queue-btn';together.type='button';together.className='btn-history';together.textContent='Together';together.onclick=chooseTogetherGroup;
        notify.after(clear,together);
        notify.onclick=sendNotificationQueue;
        const status=document.createElement('div');status.id='notification-queue-status';status.className='hidden';status.setAttribute('role','status');
        document.getElementById('board-container')?.prepend(status);
        const kinds=document.createElement('div');kinds.id='queue-kind-controls';
        for (const [kind,text] of [['turn','Service'],['appointment','Request apt']]) {
            const b=document.createElement('button');b.type='button';b.className='queue-kind';b.dataset.queueKind=kind;b.textContent=text;b.onclick=()=>setQueueKind(kind);kinds.append(b);
        }
        const serviceGrid = document.getElementById('services-grid');
        serviceGrid?.before(kinds);
        if (serviceGrid && !serviceGrid.querySelector('[data-code="Repair (toes)"]')) {
            const repairs = document.createElement('div');
            repairs.className = 'service-row';
            for (const code of ['Repair (toes)','Repair (hands)']) {
                const button = document.createElement('button');
                button.type='button';button.className='btn-svc';button.dataset.code=code;
                button.textContent=code;button.onclick=()=>toggleQueueService(code);
                repairs.appendChild(button);
            }
            serviceGrid.appendChild(repairs);
        }
        const modal=document.createElement('div');modal.id='queue-group-modal';modal.className='modal-backdrop hidden';
        modal.innerHTML='<div class="modal-card" role="dialog" aria-modal="true" aria-label="Together"><div class="modal-header"><h3>Choose technicians working together</h3><button type="button" class="btn-history" id="queue-group-cancel">Cancel</button></div><div id="queue-group-list"></div><button type="button" id="queue-group-confirm" class="btn-notify">Apply Together</button></div>';
        document.body.append(modal);
        document.getElementById('queue-group-cancel').onclick=()=>modal.classList.add('hidden');
        document.getElementById('queue-group-confirm').onclick=()=>{
            const ids=[...document.querySelectorAll('#queue-group-list input:checked')].map(e=>e.value);
            if (ids.length<2) { alert('Choose at least two technicians.'); return; }
            modal.classList.add('hidden');setTogetherGroup(ids);
        };
        restoreRetryBatch();
    }
    document.getElementById('reset-btn')?.addEventListener('click', () => {
        if (!isEditor || sendInFlight || !confirm('Reset board to Not Working Today?')) return;
        lastTokenTap = null;
        pushUndoSnapshot();
        boardState = boardState.map(t => ({ ...t, section: 'bank', slot: null, aptMarks: 0 }));
        selectedTechId = null;
        notificationTargetId = null;
        recordLogEvent({ action: 'Reset Board', techName: 'All', from: 'Active', to: 'Not Working' });
        commitBoardChange();
    });

    document.querySelectorAll('.btn-svc').forEach(btn => {
        btn.onclick = () => toggleQueueService(btn.dataset.code);
    });

    const datePicker = document.getElementById('log-date-picker');
    if (datePicker) {
        datePicker.value = selectedLogDate;
        datePicker.max = formatDateKey();
        datePicker.onchange = async (e) => {
            selectedLogDate = e.target.value;
            const lbl = document.getElementById('log-date-display-label');
            if (lbl) lbl.innerText = selectedLogDate === formatDateKey() ? 'Today' : selectedLogDate;
            renderTurnLog();
            try {
                await loadTurnLogFromSupabase(selectedLogDate);
                subscribeToRealtimeTurnLog(selectedLogDate);
            } catch (error) {
                console.error(error);
            }
        };
    }

    [['tab-totals', 'totals'], ['tab-timeline', 'timeline'], ['tab-summary', 'summary']].forEach(([id, tab]) => {
        const el = document.getElementById(id);
        if (el) el.onclick = () => {
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            el.classList.add('active');
            currentLogTab = tab;
            renderTurnLog();
        };
    });

    async function checkSalonDay() {
        if(!canAccessLog()||leavingBoard||!boardLoaded||dayRefreshRunning||loadedBoardDay===formatDateKey())return;
        dayRefreshRunning=true;
        isEditor=false;
        applyRolePermissions();
        boardSaveError='New salon day. Waiting for midnight reset…';
        updateSaveStatus();
        try {
            if(sendInFlight)return;
            if(saveTimer){clearTimeout(saveTimer);saveTimer=null;}
            if(boardSaving)await boardSaving;
            if(logSaveTimer){clearTimeout(logSaveTimer);logSaveTimer=null;}
            if(logSaving)await logSaving;
            if(logDirty&&!await saveTurnLogToSupabase(logDirty.dateKey,logDirty.data)){
                boardSaveError='New day: prior Turn Log has not saved. Check your connection.';
                updateSaveStatus();return;
            }
            if(boardDirty){
                boardSaveError='New day: an old board edit was not saved. Refresh when ready; the unsaved position will not carry into today.';
                updateSaveStatus();return;
            }
            const {data,error}=await supabaseClient.from('turn_boards')
                .select('board_day').eq('salon_id',SALON_ID).maybeSingle();
            if(error||data?.board_day!==formatDateKey())return;
            if(retryBatch||notificationQueue.size) {
                retryBatch=null;notificationQueue.clear();storeRetryBatch();
            }
            window.location.reload();
        } catch (_) { /* retry the day check on the next interval */ }
        finally {dayRefreshRunning=false;}
    }
    function applyRemoteBoard(row) {
        if (!Array.isArray(row?.board_state))return;
        if(canAccessLog()&&row.board_day!==loadedBoardDay){void checkSalonDay();return;}
        if (boardDirty || boardSaving) return;
        if (lastBoardUpdatedAt && row.updated_at &&
            Date.parse(row.updated_at) < Date.parse(lastBoardUpdatedAt)) return;
        isApplyingRemoteUpdate = true;
        const priorBoard = boardState;
        boardState = normalizeBoardState(row.board_state);
        const rosterKey=list=>JSON.stringify(list.map(t=>[t.id,t.name,t.skill]).sort((a,b)=>a[0].localeCompare(b[0])));
        if(rosterKey(priorBoard)!==rosterKey(boardState)){
            undoStack=[];redoStack=[];selectedTechId=null;notificationTargetId=null;updateUndoRedoButtons();
        }
        if (canAccessLog()) {
            for (const previous of priorBoard) {
                if (previous.section === 'working' && boardState.some(t => t.id === previous.id && t.section === 'waiting')) {
                    discardReturnedTech(previous.id);
                }
            }
        }
        lastBoardUpdatedAt = row.updated_at || lastBoardUpdatedAt;
        loadedBoardDay = row.board_day || loadedBoardDay;
        renderAll();
        isApplyingRemoteUpdate = false;
    }

    // Personal, read-only technician dashboard. Uses the existing authenticated
    // board permissions and matches by exact technician ID, never by display name.
    function createTechDashboard() {
        const styles = document.createElement('style');
        styles.textContent = `
            #tech-screen { width:100%; max-width:560px; margin:12px auto 32px; color:#0f172a; }
            #tech-screen .tp-header { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:4px 0 20px; }
            #tech-screen .tp-brand { font-size:25px; font-weight:900; letter-spacing:-1px; }
            #tech-screen .tp-salon { color:#475569; font-size:13px; margin-top:4px; }
            #tech-screen .tp-greeting { font-size:24px; font-weight:800; margin:9px 0 18px; overflow-wrap:anywhere; }
            #tech-screen .tp-card { border:1px solid #dbe2ea; border-radius:18px; padding:20px; margin:12px 0; background:#fff; box-shadow:0 2px 7px #0f172a09; }
            #tech-screen .tp-label { font-size:13px; font-weight:700; color:#475569; }
            #tech-screen .tp-status { display:flex; gap:8px; align-items:center; margin:12px 0; }
            #tech-screen .tp-dot { width:12px; height:12px; flex:0 0 12px; border-radius:50%; background:#94a3b8; }
            #tech-screen [data-state="waiting"] .tp-dot { background:#ef4444; }
            #tech-screen [data-state="working"] .tp-dot { background:#2563eb; }
            #tech-screen .tp-value { font-size:30px; font-weight:900; letter-spacing:-.8px; overflow-wrap:anywhere; }
            #tech-screen .tp-detail { color:#475569; font-size:14px; margin:0; line-height:1.5; }
            #tech-screen .tp-alert { color:#92400e; background:#fffbeb; border:1px solid #fde68a; padding:12px; border-radius:12px; font-size:14px; margin:12px 0; }
            #tech-screen .tp-button { border:1px solid #cbd5e1; background:#fff; color:#0f172a; border-radius:12px; min-height:44px; font-size:14px; font-weight:700; padding:10px 14px; cursor:pointer; }
            #tech-screen .tp-button:focus-visible { outline:3px solid #93c5fd; outline-offset:2px; }
            #tech-screen .tp-board { display:block; width:100%; color:#fff; background:#2563eb; border-color:#2563eb; margin-top:16px; }
            #tech-screen .tp-caption { color:#64748b; font-size:12px; margin:12px 0; line-height:1.5; }
            #tech-screen .tp-push-settings { padding:12px 0 16px; margin:0 0 12px; border-bottom:1px solid #e2e8f0; }
            #tech-screen .tp-push-button { margin-top:10px; width:100%; background:#eff6ff; color:#1d4ed8; border-color:#bfdbfe; }
            #tech-screen .tp-push-button:disabled { opacity:.65; cursor:default; }
            #tech-screen .tp-inbox-expand { width:100%; margin-top:8px; }
            #tech-screen .tp-history-controls { display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin:12px 0; }
            #tech-screen .tp-history-controls select { flex:1; min-width:0; font-size:16px; min-height:44px; padding:8px; border:1px solid #cbd5e1; border-radius:10px; background:white; color:#0f172a; }
            #tech-screen #tp-history-toggle { width:100%; }
            #tech-screen .tp-history-list { max-height:440px; overflow-y:auto; }
            #tech-screen .tp-card h2 { font-size:17px; margin:0 0 8px; }
            #tech-screen .tp-message { padding:12px; margin:10px 0; background:#eff6ff; border:1px solid #bfdbfe; border-radius:12px; }
            #tech-screen .tp-message-text { white-space:pre-line; font-weight:700; font-size:15px; line-height:1.45; overflow-wrap:anywhere; }
            #tech-screen .tp-message-time { font-size:12px; color:#475569; margin-top:7px; }
            #tech-screen #tp-inbox-error { color:#92400e; font-size:13px; line-height:1.4; }
            @media (max-width:600px) { #tech-screen { margin-top:4px; } #tech-screen .tp-card { padding:17px; } }
        `;
        document.head.appendChild(styles);
        const panel = document.createElement('section');
        panel.id = 'tech-screen';
        panel.className = 'hidden';
        panel.innerHTML = `
            <div class="tp-header">
                <div><div class="tp-brand">VenQueue</div><div class="tp-salon" id="tp-salon"></div></div>
                <button class="tp-button" type="button" id="tp-signout">Sign out</button>
            </div>
            <h1 class="tp-greeting" id="tp-greeting"></h1>
            <div class="tp-alert hidden" id="tp-error" role="alert"></div>
            <div class="tp-card" id="tp-status-card" aria-live="polite" aria-atomic="true">
                <div class="tp-label">Your current status</div>
                <div class="tp-status"><span class="tp-dot" aria-hidden="true"></span><div class="tp-value" id="tp-status">Loading…</div></div>
                <p class="tp-detail" id="tp-slot"></p>
            </div>
            <div class="tp-card">
                <h2>Today’s notifications</h2>
                <div class="tp-push-settings">
                    <p class="tp-detail" id="tp-push-status" role="status">Checking notification settings…</p>
                    <button class="tp-button tp-push-button" type="button" id="tp-push-button" disabled>Please wait…</button>
                </div>
                <p class="tp-detail hidden" id="tp-inbox-error" role="alert"></p>
                <div id="tp-inbox" aria-live="polite"><p class="tp-detail">Loading notifications…</p></div>
                <button class="tp-button tp-inbox-expand hidden" id="tp-inbox-expand" type="button" aria-controls="tp-inbox" aria-expanded="false">Show all today</button>
            </div>
            <div class="tp-card">
                <h2>Service history</h2>
                <p class="tp-detail">Review your service notifications from the last 14 days, including today above.</p>
                <button class="tp-button" type="button" id="tp-history-toggle" aria-controls="tp-history-panel" aria-expanded="false">View service history</button>
                <div id="tp-history-panel" class="hidden">
                    <label class="tp-label" for="tp-history-date">Select a previous day</label>
                    <div class="tp-history-controls">
                        <select id="tp-history-date"></select>
                        <button class="tp-button" type="button" id="tp-history-refresh">Refresh</button>
                    </div>
                    <p class="tp-detail" role="status" id="tp-history-status"></p>
                    <div class="tp-history-list" id="tp-history-list"></div>
                </div>
            </div>
            <button class="tp-button tp-board" type="button" id="tp-viewboard">View turn board</button>
            <div class="tp-caption" id="tp-last-checked"></div>
        `;
        document.body.appendChild(panel);
        document.getElementById('tp-salon').textContent = salonName();
        document.getElementById('tp-greeting').textContent = currentTechName ? 'Hi, ' + currentTechName : 'My status';
        document.getElementById('tp-signout').onclick = signOut;
        document.getElementById('tp-push-button').onclick = handlePushButton;
        document.getElementById('tp-inbox-expand').onclick = toggleInboxExpanded;
        document.getElementById('tp-history-toggle').onclick = toggleTechHistory;
        document.getElementById('tp-history-date').onchange = loadTechHistory;
        document.getElementById('tp-history-refresh').onclick = ()=>{populateHistoryDates();void loadTechHistory();};
        document.getElementById('tp-viewboard').onclick = () => {
            window.location.search = '?salon=' + encodeURIComponent(SALON_ID) + '&screen=board';
        };
    }

    function techDashboardError(message) {
        const error = document.getElementById('tp-error');
        error.textContent = message;
        error.classList.toggle('hidden', !message);
    }

    function renderTechDashboard() {
        const matches = boardState.filter(t => t.id === currentTechId);
        const statusCard = document.getElementById('tp-status-card');
        const status = document.getElementById('tp-status');
        const slot = document.getElementById('tp-slot');
        if (matches.length !== 1) {
            statusCard.dataset.state = 'unavailable';
            status.textContent = 'Unavailable';
            slot.textContent = 'Your assigned circle could not be uniquely located.';
            techDashboardError('Please ask your manager to check your technician account.');
        } else {
            const tech = matches[0];
            document.getElementById('tp-greeting').textContent = 'Hi, ' + tech.name;
            statusCard.dataset.state = tech.section;
            status.textContent = tech.section === 'waiting' ? 'Waiting' :
                tech.section === 'working' ? 'Working' : 'Not working today';
            slot.textContent = tech.section === 'bank' ? 'No active board slot' : 'Board slot ' + (tech.slot + 1);
            techDashboardError('');
        }
        const checked = document.getElementById('tp-last-checked');
        checked.textContent = 'Last checked ' + techLastChecked.toLocaleTimeString('en-US', { hour:'numeric', minute:'2-digit', second:'2-digit' });
    }

    async function verifyTechLink() {
        if(currentUserRole!=='tech')return true;
        const {data,error}=await supabaseClient.from('user_roles').select('role,salon_id,tech_id').eq('user_id',currentUserId).maybeSingle();
        if(error)throw new Error('Could not verify technician permissions.');
        if(data?.role==='tech'&&data.salon_id===SALON_ID&&data.tech_id===currentTechId)return true;
        leavingBoard=true;
        showScreen('auth');
        window.location.replace(window.location.pathname+'?signedin=1');
        return false;
    }
    async function refreshTechDashboard() {
        if (techRefreshInProgress || leavingBoard || currentUserRole !== 'tech') return;
        techRefreshInProgress = true;
        try {
            if(!await verifyTechLink())return;
            const {data,error} = await supabaseClient.from('turn_boards')
                .select('board_state, updated_at, board_day').eq('salon_id', SALON_ID).maybeSingle();
            if (error || !Array.isArray(data?.board_state)) throw new Error(error?.message || 'Board unavailable');
            if (leavingBoard) return;
            boardState = normalizeBoardState(data.board_state);
            techLastChecked = new Date();
            renderTechDashboard();
        } catch (err) {
            if (leavingBoard) return;
            techDashboardError('Unable to refresh your status. ' + (techLastChecked ? 'The displayed status may be out of date.' : 'Trying again automatically.'));
            if (!techLastChecked) document.getElementById('tp-status').textContent = 'Unavailable';
        } finally {
            techRefreshInProgress = false;
        }
    }

    // Both configured salons are in Central Time. Keep a single salon day even
    // when a technician's phone is set to a different timezone.
    const INBOX_ZONE = 'America/Chicago';
    const inboxDateFormatter = new Intl.DateTimeFormat('en-CA', {
        timeZone:INBOX_ZONE, year:'numeric', month:'2-digit', day:'2-digit'
    });
    let inboxDayKey = '';
    let inboxExpanded = false;
    let inboxRefreshAgain = false;

    function inboxDateKey(date) {
        const parts = Object.fromEntries(inboxDateFormatter.formatToParts(date).map(p=>[p.type,p.value]));
        return parts.year + '-' + parts.month + '-' + parts.day;
    }

    function salonDayBounds(now = new Date()) {
        const key = inboxDateKey(now);
        const parts = key.split('-').map(Number);
        const nominal = Date.UTC(parts[0],parts[1]-1,parts[2]);
        const next = new Date(nominal + 86400000).toISOString().slice(0,10);
        // Binary search UTC for the start of each local calendar date.
        // Handles 23-hour and 25-hour days without a fixed-offset assumption.
        function startOf(day) {
            const anchor = Date.parse(day + 'T00:00:00Z');
            let low = anchor - 86400000, high = anchor + 86400000;
            while (high-low > 1000) {
                const mid = Math.floor((low+high)/2000)*1000;
                if (inboxDateKey(new Date(mid)) < day) low=mid;
                else high=mid;
            }
            return new Date(high).toISOString();
        }
        return {key,start:startOf(key),end:startOf(next)};
    }

    function toggleInboxExpanded() {
        inboxExpanded = !inboxExpanded;
        const button = document.getElementById('tp-inbox-expand');
        button.textContent = inboxExpanded ? 'Show latest 4' : 'Show all today';
        button.setAttribute('aria-expanded',String(inboxExpanded));
        if (inboxRefreshing) inboxRefreshAgain = true;
        else void refreshTechInbox();
    }

    async function refreshTechInbox() {
        if (inboxRefreshing || leavingBoard || currentUserRole !== 'tech' || !currentUserId) return;
        inboxRefreshing = true;
        const list = document.getElementById('tp-inbox');
        const status = document.getElementById('tp-inbox-error');
        const button = document.getElementById('tp-inbox-expand');
        try {
            const day = salonDayBounds();
            if (inboxDayKey !== day.key) {
                inboxDayKey = day.key;
                const historicalPanel=document.getElementById('tp-history-panel');
                if(historicalPanel&&!historicalPanel.classList.contains('hidden')){
                    populateHistoryDates();void loadTechHistory();
                }
                inboxExpanded = false;
                inboxSignature = null;
                list.replaceChildren();
                button.classList.add('hidden');
                button.setAttribute('aria-expanded','false');
            }
            const expanded = inboxExpanded;
            const rows = [];
            const pageSize = expanded ? 100 : 5;
            // Fetch five to know whether an Expand button is needed. Expanded
            // mode paginates the entire salon day rather than silently limiting to 30.
            for (let offset=0;;offset+=pageSize) {
                const {data,error} = await supabaseClient.from('tech_notifications')
                    .select('id,message,created_at')
                    .eq('recipient_user_id',currentUserId).eq('salon_id',SALON_ID).eq('tech_id',currentTechId)
                    .gte('created_at',day.start).lt('created_at',day.end)
                    .order('created_at',{ascending:false}).order('id',{ascending:false})
                    .range(offset,offset+pageSize-1);
                if (error || !Array.isArray(data)) throw new Error(error?.message || 'Inbox unavailable');
                if (leavingBoard) return;
                if (expanded !== inboxExpanded || day.key !== inboxDateKey(new Date())) {
                    inboxRefreshAgain = true; return;
                }
                rows.push(...data);
                if (!expanded || data.length < pageSize) break;
            }
            const data = expanded ? rows : rows.slice(0,4);
            const hasMore = rows.length > 4;
            status.classList.add('hidden');
            button.textContent = expanded ? 'Show latest 4' : 'Show all today';
            button.setAttribute('aria-expanded',String(expanded));
            button.classList.toggle('hidden',!hasMore);
            const signature = JSON.stringify([day.key,expanded,data]);
            if (signature === inboxSignature) return;
            inboxSignature = signature;
            list.replaceChildren();
            if (!data.length) {
                const empty = document.createElement('p');empty.className='tp-detail';empty.textContent='No notifications today.';list.append(empty);
            } else for (const item of data) {
                const card = document.createElement('article');card.className='tp-message';
                const message = document.createElement('div');message.className='tp-message-text';message.textContent=item.message;
                const time = document.createElement('div');time.className='tp-message-time';
                time.textContent=new Date(item.created_at).toLocaleString('en-US',{timeZone:INBOX_ZONE,hour:'numeric',minute:'2-digit'});
                card.append(message,time);list.append(card);
            }
        } catch (err) {
            status.textContent='Unable to refresh your notifications. Retrying automatically.';
            status.classList.remove('hidden');
            if (inboxSignature === null) list.textContent='';
        } finally {
            inboxRefreshing = false;
            if (inboxRefreshAgain) {
                inboxRefreshAgain = false;
                void refreshTechInbox();
            }
        }
    }
    let historyRequest = 0;
    function recentHistoryDates(now = new Date()) {
        const today = inboxDateKey(now);
        const nominal = Date.parse(today+'T00:00:00Z');
        return Array.from({length:13},(_,i)=>new Date(nominal-(i+1)*86400000).toISOString().slice(0,10));
    }
    function populateHistoryDates() {
        const select=document.getElementById('tp-history-date');
        const dates=recentHistoryDates();
        const previous=select.value;
        select.replaceChildren();
        for(const day of dates){
            const option=document.createElement('option');
            option.value=day;
            option.textContent=new Date(day+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:INBOX_ZONE,weekday:'short',month:'short',day:'numeric',year:'numeric'});
            select.append(option);
        }
        if(dates.includes(previous)) select.value=previous;
        else select.value=dates[0];
    }
    function toggleTechHistory() {
        const panel=document.getElementById('tp-history-panel');
        const button=document.getElementById('tp-history-toggle');
        const open=panel.classList.contains('hidden');
        panel.classList.toggle('hidden',!open);
        button.setAttribute('aria-expanded',String(open));
        button.textContent=open?'Hide service history':'View service history';
        if(open){populateHistoryDates();void loadTechHistory();}
        else historyRequest++;
    }
    async function loadTechHistory() {
        const select=document.getElementById('tp-history-date');
        const list=document.getElementById('tp-history-list');
        const status=document.getElementById('tp-history-status');
        const panel=document.getElementById('tp-history-panel');
        if(!select||!list||!status||!panel||panel.classList.contains('hidden')||leavingBoard||currentUserRole!=='tech'||!currentUserId||!currentTechId)return;
        const selected=select.value;
        if(!recentHistoryDates().includes(selected)){populateHistoryDates();return void loadTechHistory();}
        const generation=++historyRequest;
        const actualUser=currentUserId,actualTech=currentTechId;
        const stale=()=>generation!==historyRequest||leavingBoard||currentUserRole!=='tech'||currentUserId!==actualUser||currentTechId!==actualTech||panel.classList.contains('hidden');
        const day=salonDayBounds(new Date(selected+'T12:00:00Z'));
        list.replaceChildren();
        status.textContent='Loading history…';
        try {
            const rows=[];
            const pageSize=100;
            for(let offset=0;;offset+=pageSize){
                const {data,error}=await supabaseClient.from('tech_notifications')
                    .select('id,message,created_at')
                    .eq('recipient_user_id',actualUser).eq('salon_id',SALON_ID).eq('tech_id',actualTech)
                    .gte('created_at',day.start).lt('created_at',day.end)
                    .order('created_at',{ascending:false}).order('id',{ascending:false})
                    .range(offset,offset+pageSize-1);
                if(stale())return;
                if(error||!Array.isArray(data))throw new Error('History unavailable');
                rows.push(...data);
                if(data.length<pageSize)break;
            }
            if(stale())return;
            status.textContent=rows.length?rows.length+(rows.length===1?' notification':' notifications'):'No notifications on this day.';
            for(const item of rows){
                const card=document.createElement('article');card.className='tp-message';
                const message=document.createElement('div');message.className='tp-message-text';message.textContent=item.message;
                const time=document.createElement('div');time.className='tp-message-time';
                time.textContent=new Date(item.created_at).toLocaleString('en-US',{timeZone:INBOX_ZONE,hour:'numeric',minute:'2-digit'});
                card.append(message,time);list.append(card);
            }
        }catch(_){if(!stale())status.textContent='Could not load history. Tap Refresh to retry.';}
    }

    async function startTechSync() {
        createTechDashboard();
        showScreen('tech');
        void preparePush();
        await loadSalonConfig();
        if (leavingBoard) return;
        activeBoardChannel = supabaseClient.channel('tech-status-' + SALON_ID)
            .on('postgres_changes', { event:'*', schema:'public', table:'turn_boards', filter:'salon_id=eq.' + SALON_ID }, refreshTechDashboard)
            .subscribe();
        supabaseClient.channel('tech-inbox-' + currentUserId)
            .on('postgres_changes', {event:'INSERT',schema:'public',table:'tech_notifications',filter:'recipient_user_id=eq.'+currentUserId},refreshTechInbox)
            .subscribe();
        await Promise.all([refreshTechDashboard(),refreshTechInbox()]);
        setInterval(refreshTechDashboard, 10000);
        setInterval(refreshTechInbox, 5000);
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) { refreshTechDashboard(); refreshTechInbox(); void preparePush(); }
        });
    }

    async function startBoardSync() {
        if (currentUserRole === 'tech') {
            const styles = document.createElement('style');
            styles.textContent = `
                body.tech-board-view .active-rows-group { overflow-x:auto; padding-bottom:6px; }
                body.tech-board-view .slots-row { min-width:calc(var(--tv-columns) * 64px + 14px); }
                body.tech-board-view { --tv-token-size: max(48px, min(25vh, calc((100vw - 48px) / var(--tv-columns) - 8px))); }
                body.tech-board-view .tech-token { font-size:max(11px, calc(var(--tv-token-size) * 0.23)); overflow-wrap:anywhere; touch-action:auto; }
                body.tech-board-view .slot { height:clamp(88px, 20vh, 300px); }
                body.tech-board-view .apt-bar { height:4px; }
                body.tech-board-view .header-left { flex:1 1 auto; }
            `;
            document.head.appendChild(styles);
        }
        await loadSalonConfig();
        await loadBoardFromSupabase();
        if (canAccessLog()) {
            createNotificationQueueUI();
            await loadTurnLogFromSupabase(selectedLogDate);
            subscribeToRealtimeTurnLog(selectedLogDate);
        }
        activeBoardChannel = supabaseClient.channel(`turn-board-${SALON_ID}`)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'turn_boards', filter: `salon_id=eq.${SALON_ID}` }, (payload) => {
                applyRemoteBoard(payload?.new);
            }).subscribe();
        applyRolePermissions();
        renderAll();
        renderTurnLog();
        if(canAccessLog()){
            void checkSalonDay();
            setInterval(checkSalonDay,5000);
            document.addEventListener('visibilitychange',()=>{if(!document.hidden)void checkSalonDay();});
        }
        // TV fallback: keep it fresh even if the TV browser loses Realtime.
        if (isTvLocked || currentUserRole === 'tech') {
            setInterval(async () => {
                try {
                    if(!await verifyTechLink())return;
                    const { data, error } = await supabaseClient.from('turn_boards')
                        .select('board_state, updated_at, board_day').eq('salon_id', SALON_ID).maybeSingle();
                    if (error || !data) throw new Error(error?.message || 'Board not available');
                    if (data.updated_at !== lastBoardUpdatedAt) applyRemoteBoard(data);
                    syncStatus('');
                } catch (error) {
                    syncStatus('Connection interrupted. Display may be out of date.');
                }
            }, 10000);
        }
    }

    window.addEventListener('beforeunload', (event) => {
        if (!isTvLocked && !leavingBoard && (boardDirty || logDirty || boardSaving || logSaving || notificationQueue.size || sendInFlight || retryBatch)) {
            event.preventDefault();
            event.returnValue = '';
        }
    });
    document.body.classList.toggle('tv-view', isTvLocked);
    try {
        const screen = await initAuthAndRouting();
        if (screen === 'board') await startBoardSync();
        if (screen === 'tech') await startTechSync();
        if (screen === 'request') await startApplicantScreen();
        if (screen === 'accounts') await startAccountManager();
        if (screen) showScreen(screen);
    } catch (error) {
        console.error(error);
        showAuthError(error.message || 'Unable to load the turn board. Please refresh.');
        if (isTvLocked) document.getElementById('login-form')?.classList.add('hidden');
    }
});



