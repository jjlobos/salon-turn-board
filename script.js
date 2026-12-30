document.addEventListener('DOMContentLoaded', async () => {
    const SUPABASE_URL = 'https://qgriwceyrndaezgsoges.supabase.co';
    const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Yh5GDBLv8lycd3zbCkxAcA_qSb4x4vZ';

    const urlParams = new URLSearchParams(window.location.search);
    const SALON_ID = (urlParams.get('salon') || 'perkins-rowe').trim().toLowerCase();
    const isTvLocked = (urlParams.get('view') || '').trim().toLowerCase() === 'tv';
    const initialScreen = (urlParams.get('screen') || '').trim().toLowerCase();

    const supabaseClient =
        window.supabase && typeof window.supabase.createClient === 'function'
            ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
            : null;

    const DEFAULT_TRANSLATIONS = {
        'GM': 'Gel Mani', 'BM': 'Basic Mani', 'VM': 'Venetian Mani', 'SeaM': 'Seacret Mani',
        'BP': 'Basic Pedi', 'VP': 'Venetian Pedi', 'VolP': 'Volcano Pedi', 'SeaP': 'Seacret Pedi',
        'FS': 'Full Set', 'Acr Fill': 'Acrylic Fill', 'Gel X': 'Gel X', 'BG': 'Builder Gel',
        'BG/GelX Fill': 'Builder/GelX Fill', 'Dip': 'Dip Powder', 'HP': 'Hand Polish',
        'FP': 'Toe/Foot Polish', 'CD+File': 'Cut Down & File', 'Wax': 'Wax',
        'HPGel': 'Gel Hand Polish', 'FPGel': 'Gel Toe/Foot Polish', 'Wax over $30': 'Wax over $30'
    };

    const baseRoster = [
        { id: 'alyssa', name: 'Alyssa', skill: 'yellow' }, { id: 'hieu', name: 'Hieu', skill: 'yellow' },
        { id: 'kim', name: 'Kim', skill: 'yellow' }, { id: 'dana', name: 'Dana', skill: 'yellow' },
        { id: 'hai', name: 'Hai', skill: 'yellow' }, { id: 'yumi', name: 'Yumi', skill: 'red' },
        { id: 'linh', name: 'Linh', skill: 'red' }, { id: 'diana', name: 'Diana', skill: 'red' },
        { id: 'cindy', name: 'Cindy', skill: 'red' }, { id: 'theresa', name: 'Theresa', skill: 'red' },
        { id: 'ruby', name: 'Ruby', skill: 'red' }, { id: 'may', name: 'May', skill: 'red' },
        { id: 'anna', name: 'Anna', skill: 'red' }, { id: 'gina', name: 'Gina', skill: 'red' },
        { id: 'nancy', name: 'Nancy', skill: 'red' }, { id: 'henna', name: 'Henna', skill: 'red' },
        { id: 'tina', name: 'Tina', skill: 'red' }, { id: 'helen', name: 'Helen', skill: 'red' }
    ];

    let SLOT_COUNT = 20;
    let serviceTranslations = { ...DEFAULT_TRANSLATIONS };
    let currentUserRole = isTvLocked ? 'tv' : null;
    let currentUserTechName = null;
    let isEditor = !isTvLocked;
    let boardState = createDefaultBoardState(baseRoster);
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
    function getLogKey(dateKey) { return `turn_log_${SALON_ID}_${dateKey}`; }
    function getTurnLogForDate(dateKey) {
        try { return JSON.parse(localStorage.getItem(getLogKey(dateKey)) || '[]'); } catch (_) { return []; }
    }
    function saveTurnLogForDate(dateKey, data) {
        if (isTvLocked) return;
        try { localStorage.setItem(getLogKey(dateKey), JSON.stringify(data)); } catch (_) {}
    }

    function createDefaultBoardState(roster) {
        return roster.map((tech, idx) => ({
            id: tech.id, name: tech.name, skill: tech.skill,
            section: 'bank', slot: null, aptMarks: 0, bankOrder: idx
        }));
    }

    function normalizeBoardState(rawList) {
        if (!Array.isArray(rawList) || rawList.length === 0) return createDefaultBoardState(baseRoster);
        return rawList.map((item, idx) => {
            const validSection = item.section === 'waiting' || item.section === 'working' ? item.section : 'bank';
            const parsedSlot = typeof item.slot === 'number' && item.slot >= 0 && item.slot < SLOT_COUNT ? item.slot : null;
            return {
                id: item.id || item.name.toLowerCase().replace(/\s+/g, '-'),
                name: item.name,
                skill: item.skill === 'yellow' ? 'yellow' : 'red',
                section: validSection === 'bank' ? 'bank' : (parsedSlot !== null ? validSection : 'bank'),
                slot: validSection === 'bank' ? null : parsedSlot,
                aptMarks: typeof item.aptMarks === 'number' ? Math.abs(item.aptMarks) % 3 : 0,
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
        if (!supabaseClient) return;
        const { data } = await supabaseClient
            .from('salons')
            .select('display_name, slot_count, translations')
            .eq('salon_id', SALON_ID)
            .maybeSingle();

        if (data) {
            const sub = document.getElementById('salon-title-display');
            if (sub && data.display_name) sub.innerText = data.display_name;
            if (typeof data.slot_count === 'number' && data.slot_count > 0) SLOT_COUNT = data.slot_count;
            if (data.translations && typeof data.translations === 'object') {
                serviceTranslations = { ...DEFAULT_TRANSLATIONS, ...data.translations };
            }
        }
    }

    function applyRolePermissions() {
        const canManage = currentUserRole === 'super_admin' || currentUserRole === 'manager';
        const canEditBoard = isTvLocked || currentUserRole === 'super_admin' || currentUserRole === 'manager' || currentUserRole === 'receptionist';
        isEditor = !isTvLocked && canEditBoard;

        document.getElementById('settings-btn')?.classList.toggle('hidden', !canManage);
        document.getElementById('reset-btn')?.classList.toggle('hidden', !isEditor);
        document.getElementById('undo-btn')?.classList.toggle('hidden', !isEditor);
        document.getElementById('redo-btn')?.classList.toggle('hidden', !isEditor);
        document.getElementById('notify-btn')?.classList.toggle('hidden', !isEditor);

        const rolePill = document.getElementById('role-pill');
        if (rolePill) rolePill.innerText = currentUserRole || 'guest';
    }

    function renderHomepage() {
        const badge = document.getElementById('home-role-badge');
        if (badge) badge.innerText = `Role: ${currentUserRole} • Active Salon: ${SALON_ID}`;

        const grid = document.getElementById('home-cards');
        if (!grid) return;

        const cards = [];
        if (currentUserRole !== 'tech') {
               cards.push({
            title: 'Perkins Rowe Turn Board',
            desc: 'Open receptionist touchscreen board & live Turn Log.',
            action: () => {
                window.history.replaceState({}, '', '?salon=perkins-rowe&view=board');
                showScreen('board');
            }
        });
        if (currentUserRole === 'super_admin') {
        cards.push({
            title: 'Boss Salon (Multi-Salon ID)',
            desc: 'Switch to ?salon=boss-salon-1 with isolated roster & config.',
            action: () => {
                window.location.href = `${window.location.pathname}?salon=boss-salon-1&view=board`;
            }
        });
    }
        cards.push({
            title: 'TV Display Link (No Login)',
            desc: 'Shareable wall-TV link for the current salon.',
            action: () => { window.open(`?salon=${SALON_ID}&view=tv`, '_blank'); }
        });
        if (currentUserRole === 'tech') {
            cards.push({
                title: 'My Turn History',
                desc: `View your personal timestamps for ${currentUserTechName || 'your account'}.`,
                action: () => { showScreen('board'); renderTurnLog(); }
            });
        }

        grid.innerHTML = '';
        cards.forEach(c => {
            const card = document.createElement('div');
            card.className = 'home-card';
            card.innerHTML = `<h3>${c.title}</h3><p>${c.desc}</p>`;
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
        if (isTvLocked) {
            await loadSalonConfig();
            applyRolePermissions();
            showScreen('board');
            return;
        }

        if (!supabaseClient) {
            currentUserRole = 'super_admin';
            await loadSalonConfig();
            applyRolePermissions();
            showScreen(initialScreen === 'home' ? 'home' : 'board');
            return;
        }

        const { data: { session } } = await supabaseClient.auth.getSession();
        if (!session) {
            showScreen('auth');
            return;
        }

        const { data: roleRow } = await supabaseClient
            .from('user_roles')
            .select('role, salon_id, tech_name')
            .eq('user_id', session.user.id)
            .maybeSingle();

        currentUserRole = roleRow?.role || 'receptionist';
        currentUserTechName = roleRow?.tech_name || session.user.email;

        await loadSalonConfig();
        applyRolePermissions();
        renderHomepage();

        if (currentUserRole === 'super_admin' || currentUserRole === 'manager') {
            showScreen(initialScreen === 'board' ? 'board' : 'home');
        } else {
            showScreen('board');
        }
    }

    document.getElementById('login-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errEl = document.getElementById('auth-error');
        if (errEl) errEl.innerText = '';
        const email = document.getElementById('login-email').value.trim();
        const password = document.getElementById('login-password').value;

        const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
        if (error) {
            if (errEl) errEl.innerText = error.message;
            return;
        }
        await initAuthAndRouting();
        await startBoardSync();
    });

    document.getElementById('sign-out-btn')?.addEventListener('click', async () => {
        await supabaseClient?.auth.signOut();
        currentUserRole = null;
        showScreen('auth');
    });

    document.getElementById('home-nav-btn')?.addEventListener('click', () => {
        renderHomepage();
        showScreen('home');
    });

    // Manager Settings Modal
    function renderSettingsLists() {
        const rosterEl = document.getElementById('roster-list');
        if (rosterEl) {
            rosterEl.innerHTML = boardState.map(t => `
                <span class="chip-row">
                    ${t.name} (${t.skill === 'yellow' ? 'Navy' : 'Red'})
                    <button class="chip-remove" data-remove-tech="${t.id}" type="button">x</button>
                </span>
            `).join('');
            rosterEl.querySelectorAll('[data-remove-tech]').forEach(btn => {
                btn.onclick = () => {
                    const id = btn.dataset.removeTech;
                    boardState = boardState.filter(t => t.id !== id);
                    renderSettingsLists();
                    commitBoardChange();
                };
            });
        }

        const transEl = document.getElementById('translation-list');
        if (transEl) {
            transEl.innerHTML = Object.entries(serviceTranslations).map(([code, label]) => `
                <span class="chip-row">${code} → ${label}</span>
            `).join('');
        }
    }

    document.getElementById('settings-btn')?.addEventListener('click', () => {
        renderSettingsLists();
        document.getElementById('settings-modal')?.classList.remove('hidden');
    });
    document.getElementById('close-settings-btn')?.addEventListener('click', () => {
        document.getElementById('settings-modal')?.classList.add('hidden');
    });

    document.getElementById('add-tech-btn')?.addEventListener('click', () => {
        const nameInput = document.getElementById('new-tech-name');
        const colorSelect = document.getElementById('new-tech-color');
        const name = nameInput.value.trim();
        if (!name) return;
        const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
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
        const code = document.getElementById('svc-code-input').value.trim();
        const label = document.getElementById('svc-label-input').value.trim();
        if (!code || !label) return;
        serviceTranslations[code] = label;
        renderSettingsLists();
        if (supabaseClient) {
            await supabaseClient.from('salons').upsert({
                salon_id: SALON_ID,
                display_name: document.getElementById('salon-title-display')?.innerText || SALON_ID,
                slot_count: SLOT_COUNT,
                translations: serviceTranslations,
                updated_at: new Date().toISOString()
            }, { onConflict: 'salon_id' });
        }
    });

    // Turn Log & Supabase Sync
    async function loadTurnLogFromSupabase(dateKey) {
        if (!supabaseClient) return;
        const { data } = await supabaseClient
            .from('turn_logs').select('events')
            .eq('salon_id', SALON_ID).eq('log_date', dateKey).maybeSingle();
        if (data && Array.isArray(data.events)) {
            saveTurnLogForDate(dateKey, data.events);
            if (selectedLogDate === dateKey) renderTurnLog();
        }
    }

    async function saveTurnLogToSupabase(dateKey, logData) {
        if (!supabaseClient || isTvLocked) return;
        await supabaseClient.from('turn_logs').upsert({
            salon_id: SALON_ID, log_date: dateKey, events: logData, updated_at: new Date().toISOString()
        }, { onConflict: 'salon_id,log_date' });
    }

    function scheduleSaveTurnLog(dateKey, logData) {
        if (logSaveTimer) clearTimeout(logSaveTimer);
        logSaveTimer = setTimeout(() => saveTurnLogToSupabase(dateKey, logData), 180);
    }

    function subscribeToRealtimeTurnLog(dateKey) {
        if (!supabaseClient) return;
        if (activeLogChannel) supabaseClient.removeChannel(activeLogChannel);
        activeLogChannel = supabaseClient
            .channel(`turn-log-${SALON_ID}-${dateKey}`)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'turn_logs', filter: `salon_id=eq.${SALON_ID}` }, (payload) => {
                const row = payload?.new;
                if (!row || row.log_date !== dateKey || !Array.isArray(row.events)) return;
                saveTurnLogForDate(dateKey, row.events);
                if (selectedLogDate === dateKey) renderTurnLog();
            }).subscribe();
    }

    function recordLogEvent({ action, techName, from, to }) {
        if (isTvLocked) return;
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
        let log = getTurnLogForDate(selectedLogDate);
        if (currentUserRole === 'tech' && currentUserTechName) {
            log = log.filter(ev => ev.techName.toLowerCase() === currentUserTechName.toLowerCase());
        }
        if (log.length === 0) {
            area.innerHTML = `<div class="log-empty">No events on ${selectedLogDate}</div>`;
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
                rows.map(r => `<tr><td><strong>${r.name}</strong></td><td>${r.turns}</td><td>${r.firstIn}</td><td>${r.lastOut}</td></tr>`).join('')
            }</tbody></table>`;
        } else if (currentLogTab === 'timeline') {
            const reversed = [...log].reverse();
            area.innerHTML = `<table class="log-table"><thead><tr><th>Time</th><th>Action</th><th>Tech</th><th>Detail</th></tr></thead><tbody>${
                reversed.map(ev => `<tr><td><code>${ev.timestamp}</code></td><td>${ev.action}</td><td><strong>${ev.techName}</strong></td><td>${ev.from} -> ${ev.to}</td></tr>`).join('')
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
        if (!supabaseClient) return;
        const { data } = await supabaseClient.from('turn_boards').select('board_state').eq('salon_id', SALON_ID).maybeSingle();
        if (data && Array.isArray(data.board_state) && data.board_state.length > 0) {
            isApplyingRemoteUpdate = true;
            boardState = normalizeBoardState(data.board_state);
            renderAll();
            isApplyingRemoteUpdate = false;
        }
    }

    async function saveBoardToSupabase() {
        if (!supabaseClient || isApplyingRemoteUpdate || !isEditor) return;
        await supabaseClient.from('turn_boards').upsert({
            salon_id: SALON_ID, board_state: boardState, updated_at: new Date().toISOString()
        }, { onConflict: 'salon_id' });
    }

    function commitBoardChange() {
        renderAll();
        updateUndoRedoButtons();
        if (isEditor) {
            clearTimeout(saveTimer);
            saveTimer = setTimeout(saveBoardToSupabase, 120);
        }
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
        ['waiting-row', 'working-row-track'].forEach((id, sIdx) => {
            const section = sIdx === 0 ? 'waiting' : 'working';
            const el = document.getElementById(id);
            if (!el) return;
            el.innerHTML = '';
            for (let i = 0; i < SLOT_COUNT; i++) {
                const slot = document.createElement('div');
                slot.className = 'slot';
                slot.dataset.section = section;
                slot.dataset.slot = String(i);
                slot.innerHTML = `<div class="slot-num">${i + 1}</div>`;
                slot.onclick = () => {
                    if (!isEditor || !selectedTechId) return;
                    moveTechToColumn(selectedTechId, section, i);
                    selectedTechId = null;
                    commitBoardChange();
                };
                el.appendChild(slot);
            }
        });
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
                    tok.innerText = tech.name;
                    tok.onclick = (e) => {
                        e.stopPropagation();
                        if (!isEditor) return;
                        selectedTechId = selectedTechId === tech.id ? null : tech.id;
                        renderAll();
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
                el.innerText = tech.name;
                el.onclick = () => {
                    if (!isEditor) return;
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
        redoStack.push(cloneState(boardState));
        boardState = undoStack.pop();
        commitBoardChange();
    });
    document.getElementById('redo-btn')?.addEventListener('click', () => {
        if (!isEditor || !redoStack.length) return;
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
            await loadTurnLogFromSupabase(selectedLogDate);
            subscribeToRealtimeTurnLog(selectedLogDate);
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

    async function startBoardSync() {
        await loadBoardFromSupabase();
        await loadTurnLogFromSupabase(selectedLogDate);
        subscribeToRealtimeTurnLog(selectedLogDate);
        if (supabaseClient) {
            supabaseClient.channel(`turn-board-${SALON_ID}`)
                .on('postgres_changes', { event: '*', schema: 'public', table: 'turn_boards', filter: `salon_id=eq.${SALON_ID}` }, (payload) => {
                    const next = payload?.new?.board_state;
                    if (Array.isArray(next) && next.length) {
                        isApplyingRemoteUpdate = true;
                        boardState = normalizeBoardState(next);
                        renderAll();
                        isApplyingRemoteUpdate = false;
                    }
                }).subscribe();
        }
        renderAll();
        renderTurnLog();
    }

   document.body.classList.toggle('tv-view', isTvLocked);
(async () => {
    await initAuthAndRouting();
    await startBoardSync();
})();
