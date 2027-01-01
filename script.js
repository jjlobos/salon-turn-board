
document.addEventListener('DOMContentLoaded', async () => {
    const SUPABASE_URL = 'https://qbziwjfyyoxxbhmhufyf.supabase.co';
    const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_HZ46dIMz1E9l12CcSiz5mg_ZBBfQmzl';

    // Development environment indicator
    document.title = 'VenQueue - Development';

    const devBanner = document.createElement('div');
    devBanner.textContent = 'DEVELOPMENT MODE — TEST DATA ONLY';
    devBanner.style.cssText = 'background:#fef3c7;color:#92400e;text-align:center;padding:8px;font-size:13px;font-weight:bold;border-radius:6px;margin-bottom:10px;';
    document.body.prepend(devBanner);


    const urlParams = new URLSearchParams(window.location.search);
    const SALON_ID = (urlParams.get('salon') || 'perkins-rowe').trim().toLowerCase();
    const isTvLocked = (urlParams.get('view') || '').trim().toLowerCase() === 'tv';
    const initialScreen = (urlParams.get('screen') || '').trim().toLowerCase();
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

    const DEFAULT_TRANSLATIONS = {
        'GM': 'Gel Mani', 'BM': 'Basic Mani', 'VM': 'Venetian Mani', 'SeaM': 'Seacret Mani',
        'BP': 'Basic Pedi', 'VP': 'Venetian Pedi', 'VolP': 'Volcano Pedi', 'SeaP': 'Seacret Pedi',
        'FS': 'Full Set', 'Acr Fill': 'Acrylic Fill', 'Gel X': 'Gel X', 'BG': 'Builder Gel',
        'BG/GelX Fill': 'Builder/GelX Fill', 'Dip': 'Dip Powder', 'HP': 'Hand Polish',
        'FP': 'Toe/Foot Polish', 'CD+File': 'Cut Down & File', 'Wax': 'Wax',
        'HPGel': 'Gel Hand Polish', 'FPGel': 'Gel Toe/Foot Polish', 'Wax over $30': 'Wax over $30'
    };

    let SLOT_COUNT = 20;
    let serviceTranslations = { ...DEFAULT_TRANSLATIONS };
    let currentUserRole = isTvLocked ? 'tv' : null;
    let currentUserSalon = null;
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
    let leavingBoard = false;
    let boardSaveError = '';
    let logSaveError = '';
    let undoStack = [];
    let redoStack = [];
    let selectedTechId = null;
    let selectedServices = new Set();
    let selectedLogDate = formatDateKey();
    let currentLogTab = 'totals';
    let isApplyingRemoteUpdate = false;
    let saveTimer = null;
    let logSaveTimer = null;
    let activeLogChannel = null;

    const dateEl = document.getElementById('current-date');
    if (dateEl) {
        dateEl.innerText = new Date().toLocaleDateString('en-US', {
            weekday: 'long', month: 'short', day: 'numeric'
        });
    }

    function cloneState(s) { return JSON.parse(JSON.stringify(s)); }
    function formatDateKey(d = new Date()) {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    function formatTimestamp(d = new Date()) {
        return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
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
        document.getElementById('auth-screen')?.classList.toggle('hidden', name !== 'auth');
        document.getElementById('home-screen')?.classList.toggle('hidden', name !== 'home');
        document.getElementById('app-shell')?.classList.toggle('hidden', name !== 'board');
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
        isEditor = !leavingBoard && boardLoaded && canAccessLog();
        document.getElementById('settings-btn')?.classList.toggle('hidden', !canManageSalon() || !isEditor);
        document.getElementById('reset-btn')?.classList.toggle('hidden', !isEditor);
        document.getElementById('undo-btn')?.classList.toggle('hidden', !isEditor);
        document.getElementById('redo-btn')?.classList.toggle('hidden', !isEditor);
        document.getElementById('notify-btn')?.classList.toggle('hidden', !isEditor);
        document.getElementById('middle-split-panel')?.classList.toggle('hidden', !canAccessLog());
        const rolePill = document.getElementById('role-pill');
        if (rolePill) rolePill.innerText = roleName();
        const nav = document.getElementById('home-nav-btn');
        if (nav) {
            nav.innerText = ['receptionist', 'tech'].includes(currentUserRole) ? 'Sign Out' : 'Home';
            nav.classList.toggle('hidden', isTvLocked);
        }
        updateUndoRedoButtons();
    }

    function renderHomepage() {
        const badge = document.getElementById('home-role-badge');
        if (badge) badge.innerText = `Role: ${roleName()} • ${salonName()}`;

        const grid = document.getElementById('home-cards');
        if (!grid) return;

        const cards = [];
        const permittedSalons = currentUserRole === 'super_admin'
            ? Object.keys(SALON_NAMES)
            : currentUserSalon ? [currentUserSalon] : [];
        for (const id of permittedSalons) {
            cards.push({
                title: SALON_NAMES[id] || id,
                desc: 'Open the turn board and live Turn Log.',
                action: () => { window.location.search = '?salon=' + encodeURIComponent(id) + '&screen=board'; }
            });
        }
        if (currentUserRole === 'super_admin' || currentUserSalon === 'perkins-rowe') {
            cards.push({
                title: 'Perkins Rowe — TV Display',
                desc: 'Read-only display for the salon TV.',
                action: () => { window.open('?salon=perkins-rowe&view=tv', '_blank', 'noopener'); }
            });
        }

        grid.innerHTML = '';
        cards.forEach(c => {
            const card = document.createElement('div');
            card.className = 'home-card';
            card.innerHTML = `<h3>${escapeHtml(c.title)}</h3><p>${escapeHtml(c.desc)}</p>`;
            const btn = document.createElement('button');
            btn.className = 'btn-notify';
            btn.type = 'button';
            btn.innerText = 'Open';
            btn.onclick = c.action;
            card.appendChild(btn);
            grid.appendChild(card);
        });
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
            .select('role, salon_id, tech_name')
            .eq('user_id', session.user.id)
            .maybeSingle();

        if (roleError || !roleRow || !['super_admin', 'manager', 'receptionist', 'tech'].includes(roleRow.role)) {
            showAuthError('No authorized role found for this account. Contact your administrator.');
            return null;
        }
        currentUserRole = roleRow.role;
        currentUserSalon = roleRow.salon_id;
        if (currentUserRole !== 'super_admin') {
            if (!currentUserSalon) {
                currentUserRole = null;
                showAuthError('No salon is assigned to this account. Contact your administrator.');
                return null;
            }
            if (currentUserSalon !== SALON_ID) {
                // Front Desk always opens VIEW board for its assigned salon.
                const screen = currentUserRole === 'manager' && initialScreen !== 'board' ? 'home' : 'board';
                window.location.replace('?salon=' + encodeURIComponent(currentUserSalon) + '&screen=' + screen);
                return null;
            }
        }

        applyRolePermissions();
        renderHomepage();
        if (currentUserRole === 'super_admin' || currentUserRole === 'manager') {
            return initialScreen === 'board' ? 'board' : 'home';
        }
        return 'board';
    }

    const helpText = document.querySelector('.auth-muted');
    if (helpText) helpText.innerText = 'Use your assigned Super Admin, Manager, Front Desk, or Tech account.';

    document.getElementById('login-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!supabaseClient || isTvLocked) return;
        const errEl = document.getElementById('auth-error');
        if (errEl) errEl.innerText = '';
        const email = document.getElementById('login-email').value.trim();
        const password = document.getElementById('login-password').value;
        const submit = e.currentTarget.querySelector('button[type="submit"]');
        if (submit) submit.disabled = true;
        try {
            const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
            if (error) throw error;
            // Reload so no data, selection, or subscriptions from another account linger.
            window.location.reload();
        } catch (error) {
            if (errEl) errEl.innerText = error.message || 'Sign in failed. Please try again.';
            if (submit) submit.disabled = false;
        }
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

    async function signOut() {
        if (!supabaseClient || isTvLocked || leavingBoard) return;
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
            const { error } = await supabaseClient.auth.signOut({ scope: 'local' });
            if (error) throw error;
            signedOut = true;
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
        const rosterEl = document.getElementById('roster-list');
        if (rosterEl) {
            rosterEl.innerHTML = boardState.map(t => `
                <span class="chip-row">
                    ${escapeHtml(t.name)} (${t.skill === 'yellow' ? 'Navy' : 'Red'})
                    <button class="chip-remove" data-remove-tech="${escapeHtml(t.id)}" type="button">x</button>
                </span>
            `).join('');
            rosterEl.querySelectorAll('[data-remove-tech]').forEach(btn => {
                btn.onclick = () => {
                    if (!isEditor || !canManageSalon()) return;
                    const id = btn.dataset.removeTech;
                    pushUndoSnapshot();
                    boardState = boardState.filter(t => t.id !== id);
                    renderSettingsLists();
                    commitBoardChange();
                };
            });
        }

        const transEl = document.getElementById('translation-list');
        if (transEl) {
            transEl.innerHTML = Object.entries(serviceTranslations).map(([code, label]) => `
                <span class="chip-row">${escapeHtml(code)} → ${escapeHtml(label)}</span>
            `).join('');
        }
    }

    document.getElementById('settings-btn')?.addEventListener('click', () => {
        if (!isEditor || !canManageSalon()) return;
        renderSettingsLists();
        document.getElementById('settings-modal')?.classList.remove('hidden');
    });
    document.getElementById('close-settings-btn')?.addEventListener('click', () => {
        document.getElementById('settings-modal')?.classList.add('hidden');
    });

    document.getElementById('add-tech-btn')?.addEventListener('click', () => {
        if (!isEditor || !canManageSalon()) return;
        const nameInput = document.getElementById('new-tech-name');
        const colorSelect = document.getElementById('new-tech-color');
        const name = nameInput.value.trim();
        if (!name) return;
        const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        if (!id) return;
        pushUndoSnapshot();
        const existing = boardState.find(t => t.id === id);
        if (existing) {
            existing.name = name;
            existing.skill = colorSelect.value;
        } else {
            boardState.push({
                id, name, skill: colorSelect.value,
                section: 'bank', slot: null, aptMarks: 0, bankOrder: boardState.length
            });
        }
        nameInput.value = '';
        renderSettingsLists();
        commitBoardChange();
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

    function recordLogEvent({ action, techName, from, to }) {
        if (!isEditor) return;
        const today = formatDateKey();
        const log = getTurnLogForDate(today);
        log.push({ timestamp: formatTimestamp(), iso: new Date().toISOString(), action, techName: techName || '—', from: from || '—', to: to || '—' });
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
            .select('board_state, updated_at').eq('salon_id', SALON_ID).maybeSingle();
        if (error) throw new Error('Could not load the saved turn board. ' + error.message);
        if (data && Array.isArray(data.board_state)) {
            boardState = normalizeBoardState(data.board_state);
            lastBoardUpdatedAt = data.updated_at;
        } else if (!data && currentUserRole === 'super_admin' && SALON_ID !== 'perkins-rowe') {
            // New locations start empty. Never copy the Perkins Rowe roster.
            boardState = [];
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
        const timestamp = new Date().toISOString();
        boardSaving = (async () => {
            try {
                const { error } = await supabaseClient.from('turn_boards').upsert({
                    salon_id: SALON_ID, board_state: snapshot, updated_at: timestamp
                }, { onConflict: 'salon_id' });
                if (error) throw error;
                if (JSON.stringify(boardState) === snapshotJson) boardDirty = false;
                lastBoardUpdatedAt = timestamp;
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
        recordLogEvent({ action: 'Clocked Out', techName: tech.name, from, to: 'Not Working' });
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
        recordLogEvent({ action, techName: moving.name, from, to: formatLocation(moving.section, moving.slot) });
    }

    function buildTracks() {
        
        const visibleSlots = isTvLocked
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

        if (isTvLocked) {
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
                    if (!isEditor || !selectedTechId) return;
                    lastTokenTap = null;
                    moveTechToColumn(selectedTechId, section, i);
                    selectedTechId = null;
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
                        if (!isEditor) return;
                        const now = performance.now();
                        if (lastTokenTap && lastTokenTap.id === tech.id && now - lastTokenTap.at <= 400) {
                            // Restore pre-double-tap selection and cycle exactly once.
                            selectedTechId = lastTokenTap.previousSelection;
                            cycleAppointmentMarks(tech.id);
                            return;
                        }
                        lastTokenTap = { id: tech.id, at: now, previousSelection: selectedTechId };
                        selectedTechId = selectedTechId === tech.id ? null : tech.id;
                        // Keep the same DOM node alive for a second tap.
                        updateTechSelection();
                    };
                    tok.oncontextmenu = (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!isEditor) return;
                        cycleAppointmentMarks(tech.id);
                    };
                    slot.appendChild(tok);
                }
            }
        });

        const bankEl = document.getElementById('manager-bank');
        if (bankEl) {
            bankEl.innerHTML = '';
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
                    if (isEditor) cycleAppointmentMarks(tech.id);
                };
                el.onclick = () => {
                    if (!isEditor) return;
                    lastTokenTap = null;
                    if (selectedTechId && selectedTechId !== tech.id) {
                        moveTechToBank(selectedTechId);
                        selectedTechId = null;
                        commitBoardChange();
                        return;
                    }
                    const activeCount = boardState.filter(t => t.section !== 'bank').length;
                    if (activeCount < SLOT_COUNT) {
                        moveTechToColumn(tech.id, 'waiting', activeCount);
                        selectedTechId = null;
                        commitBoardChange();
                    }
                };
                bankEl.appendChild(el);
            });
        }
    }

    document.getElementById('undo-btn')?.addEventListener('click', () => {
        if (!isEditor || !undoStack.length) return;
        lastTokenTap = null;
        redoStack.push(cloneState(boardState));
        boardState = undoStack.pop();
        commitBoardChange();
    });
    document.getElementById('redo-btn')?.addEventListener('click', () => {
        if (!isEditor || !redoStack.length) return;
        lastTokenTap = null;
        undoStack.push(cloneState(boardState));
        boardState = redoStack.pop();
        commitBoardChange();
    });
    document.getElementById('notify-btn')?.addEventListener('click', () => {
        if (!isEditor) return;
        const tech = selectedTechId ? boardState.find(t => t.id === selectedTechId) : null;
        const codes = Array.from(selectedServices);
        const msg = codes.length ? codes.map(c => serviceTranslations[c] || c).join(' & ') : 'Have service';
        recordLogEvent({ action: 'Notification Sent', techName: tech ? tech.name : 'All', from: codes.join(' + ') || 'Service', to: msg });
        alert(`${tech ? tech.name + ': ' : ''}${msg}`);
        selectedServices.clear();
        document.querySelectorAll('.btn-svc').forEach(b => b.classList.remove('selected'));
    });
    document.getElementById('reset-btn')?.addEventListener('click', () => {
        if (!isEditor || !confirm('Reset board to Not Working Today?')) return;
        lastTokenTap = null;
        pushUndoSnapshot();
        boardState = boardState.map(t => ({ ...t, section: 'bank', slot: null, aptMarks: 0 }));
        selectedTechId = null;
        recordLogEvent({ action: 'Reset Board', techName: 'All', from: 'Active', to: 'Not Working' });
        commitBoardChange();
    });

    document.querySelectorAll('.btn-svc').forEach(btn => {
        btn.onclick = () => {
            if (!isEditor) return;
            const code = btn.dataset.code;
            if (selectedServices.has(code)) selectedServices.delete(code);
            else selectedServices.add(code);
            btn.classList.toggle('selected', selectedServices.has(code));
        };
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

    function applyRemoteBoard(row) {
        if (!Array.isArray(row?.board_state) || boardDirty || boardSaving) return;
        if (lastBoardUpdatedAt && row.updated_at &&
            Date.parse(row.updated_at) < Date.parse(lastBoardUpdatedAt)) return;
        isApplyingRemoteUpdate = true;
        boardState = normalizeBoardState(row.board_state);
        lastBoardUpdatedAt = row.updated_at || lastBoardUpdatedAt;
        renderAll();
        isApplyingRemoteUpdate = false;
    }

    async function startBoardSync() {
        await loadSalonConfig();
        await loadBoardFromSupabase();
        if (canAccessLog()) {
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
        // TV fallback: keep it fresh even if the TV browser loses Realtime.
        if (isTvLocked) {
            setInterval(async () => {
                try {
                    const { data, error } = await supabaseClient.from('turn_boards')
                        .select('board_state, updated_at').eq('salon_id', SALON_ID).maybeSingle();
                    if (error || !data) throw new Error(error?.message || 'Board not available');
                    if (data.updated_at !== lastBoardUpdatedAt) applyRemoteBoard(data);
                    syncStatus('');
                } catch (error) {
                    syncStatus('TV connection interrupted. Display may be out of date.');
                }
            }, 10000);
        }
    }

    window.addEventListener('beforeunload', (event) => {
        if (!isTvLocked && (boardDirty || logDirty || boardSaving || logSaving)) {
            event.preventDefault();
            event.returnValue = '';
        }
    });
    document.body.classList.toggle('tv-view', isTvLocked);
    try {
        const screen = await initAuthAndRouting();
        if (screen === 'board') await startBoardSync();
        if (screen) showScreen(screen);
    } catch (error) {
        console.error(error);
        showAuthError(error.message || 'Unable to load the turn board. Please refresh.');
        if (isTvLocked) document.getElementById('login-form')?.classList.add('hidden');
    }
});



