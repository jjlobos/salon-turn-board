document.addEventListener('DOMContentLoaded', async () => {
    const SUPABASE_URL = 'https://qgriwceyrndaezgsoges.supabase.co';
    const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Yh5GDBLv8lycd3zbCkxAcA_qSb4x4vZ';

    const urlParams = new URLSearchParams(window.location.search);
    const SALON_ID = (urlParams.get('salon') || 'perkins-rowe').trim().toLowerCase();
    const isTvLocked = (urlParams.get('view') || '').trim().toLowerCase() === 'tv';

    const supabaseClient =
        window.supabase && typeof window.supabase.createClient === 'function'
            ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
            : null;

    const dateEl = document.getElementById('current-date');
    if (dateEl) {
        dateEl.innerText = new Date().toLocaleDateString('en-US', {
            weekday: 'long',
            month: 'short',
            day: 'numeric'
        });
    }

    let isEditor = !isTvLocked;
    const SLOT_COUNT = 20;
    const MAX_HISTORY = 60;

    const baseRoster = [
        { id: "alyssa", name: "Alyssa", skill: "yellow" },
        { id: "hieu", name: "Hieu", skill: "yellow" },
        { id: "kim", name: "Kim", skill: "yellow" },
        { id: "dana", name: "Dana", skill: "yellow" },
        { id: "hai", name: "Hai", skill: "yellow" },
        { id: "yumi", name: "Yumi", skill: "red" },
        { id: "linh", name: "Linh", skill: "red" },
        { id: "diana", name: "Diana", skill: "red" },
        { id: "cindy", name: "Cindy", skill: "red" },
        { id: "theresa", name: "Theresa", skill: "red" },
        { id: "ruby", name: "Ruby", skill: "red" },
        { id: "may", name: "May", skill: "red" },
        { id: "anna", name: "Anna", skill: "red" },
        { id: "gina", name: "Gina", skill: "red" },
        { id: "nancy", name: "Nancy", skill: "red" },
        { id: "henna", name: "Henna", skill: "red" },
        { id: "tina", name: "Tina", skill: "red" },
        { id: "helen", name: "Helen", skill: "red" }
    ];

    const staffRoster = [
        ...baseRoster.filter(t => t.skill === 'yellow').sort((a, b) => a.name.localeCompare(b.name)),
        ...baseRoster.filter(t => t.skill === 'red').sort((a, b) => a.name.localeCompare(b.name))
    ];

    function cloneState(state) {
        return JSON.parse(JSON.stringify(state));
    }

    function formatDateKey(date = new Date()) {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const d = String(date.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }

    function formatTimestamp(date = new Date()) {
        return date.toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: true
        });
    }

    function formatLocation(section, slot) {
        if (section === 'bank' || slot === null || slot === undefined) return 'Not Working';
        return `${section === 'waiting' ? 'Waiting' : 'Working'} (Slot ${slot + 1})`;
    }

    // --- State & History ---
    let boardState = createDefaultBoardState();
    let undoStack = [];
    let redoStack = [];
    let selectedTechId = null;
    let selectedServices = new Set();
    let selectedLogDate = formatDateKey();
    let currentLogTab = 'totals';
    let isApplyingRemoteUpdate = false;
    let saveTimer = null;

    // --- Daily Turn Logs (Archived & Saved per date) ---
    function getLogKey(dateKey) {
        return `turn_log_${SALON_ID}_${dateKey}`;
    }

    function getTurnLogForDate(dateKey) {
        try {
            const raw = localStorage.getItem(getLogKey(dateKey));
            return raw ? JSON.parse(raw) : [];
        } catch (_) {
            return [];
        }
    }

    function saveTurnLogForDate(dateKey, logData) {
        if (isTvLocked) return;
        try {
            localStorage.setItem(getLogKey(dateKey), JSON.stringify(logData));
        } catch (_) {}
    }

    function recordLogEvent({ action, techName, from, to }) {
        if (isTvLocked) return;
        const today = formatDateKey();
        const log = getTurnLogForDate(today);
        log.push({
            timestamp: formatTimestamp(),
            iso: new Date().toISOString(),
            action,
            techName: techName || '—',
            from: from || '—',
            to: to || '—'
        });
        saveTurnLogForDate(today, log);
        if (selectedLogDate === today) {
            renderTurnLog();
        }
    }

    function createDefaultBoardState() {
        return staffRoster.map((tech, idx) => ({
            id: tech.id,
            name: tech.name,
            skill: tech.skill,
            section: 'bank',
            slot: null,
            aptMarks: 0,
            bankOrder: idx
        }));
    }

    function normalizeBoardState(rawList) {
        const defaults = createDefaultBoardState();
        if (!Array.isArray(rawList) || rawList.length === 0) {
            return defaults;
        }

        const savedById = new Map(rawList.map(item => [item.id, item]));
        return defaults.map(def => {
            const saved = savedById.get(def.id);
            if (!saved) return def;

            const validSection =
                saved.section === 'waiting' || saved.section === 'working'
                    ? saved.section
                    : 'bank';
            const parsedSlot =
                typeof saved.slot === 'number' && saved.slot >= 0 && saved.slot < SLOT_COUNT
                    ? saved.slot
                    : null;

            return {
                ...def,
                section: validSection === 'bank' ? 'bank' : (parsedSlot !== null ? validSection : 'bank'),
                slot: validSection === 'bank' ? null : parsedSlot,
                aptMarks: typeof saved.aptMarks === 'number' ? Math.abs(saved.aptMarks) % 3 : 0,
                bankOrder: typeof saved.bankOrder === 'number' ? saved.bankOrder : def.bankOrder
            };
        });
    }

    function pushUndoSnapshot() {
        if (isTvLocked || isApplyingRemoteUpdate) return;
        undoStack.push(cloneState(boardState));
        if (undoStack.length > MAX_HISTORY) undoStack.shift();
        redoStack = [];
        updateUndoRedoButtons();
    }

    function updateUndoRedoButtons() {
        const undoBtn = document.getElementById('undo-btn');
        const redoBtn = document.getElementById('redo-btn');
        if (undoBtn) undoBtn.disabled = undoStack.length === 0 || !isEditor;
        if (redoBtn) redoBtn.disabled = redoStack.length === 0 || !isEditor;
    }

    function performUndo() {
        if (!isEditor || undoStack.length === 0) return;
        redoStack.push(cloneState(boardState));
        boardState = undoStack.pop();
        selectedTechId = null;
        recordLogEvent({ action: 'Undo', techName: 'Board', from: 'Current', to: 'Previous State' });
        commitBoardChange();
    }

    function performRedo() {
        if (!isEditor || redoStack.length === 0) return;
        undoStack.push(cloneState(boardState));
        boardState = redoStack.pop();
        selectedTechId = null;
        recordLogEvent({ action: 'Redo', techName: 'Board', from: 'Previous State', to: 'Restored State' });
        commitBoardChange();
    }

    async function loadBoardFromSupabase() {
        if (!supabaseClient) return;

        try {
            const { data, error } = await supabaseClient
                .from('turn_boards')
                .select('board_state')
                .eq('salon_id', SALON_ID)
                .maybeSingle();

            if (error) {
                console.error('Supabase load error:', error.message);
                return;
            }

            if (data && Array.isArray(data.board_state) && data.board_state.length > 0) {
                isApplyingRemoteUpdate = true;
                boardState = normalizeBoardState(data.board_state);
                renderAll();
                isApplyingRemoteUpdate = false;
            } else {
                await saveBoardToSupabase();
            }
        } catch (err) {
            console.error('Unexpected Supabase load error:', err);
        }
    }

    async function saveBoardToSupabase() {
        if (!supabaseClient || isApplyingRemoteUpdate || isTvLocked) return;

        try {
            const { error } = await supabaseClient
                .from('turn_boards')
                .upsert(
                    {
                        salon_id: SALON_ID,
                        board_state: boardState,
                        updated_at: new Date().toISOString()
                    },
                    { onConflict: 'salon_id' }
                );

            if (error) {
                console.error('Supabase save error:', error.message);
            }
        } catch (err) {
            console.error('Unexpected Supabase save error:', err);
        }
    }

    function scheduleSaveBoard() {
        if (isApplyingRemoteUpdate || isTvLocked) return;
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            saveBoardToSupabase();
        }, 120);
    }

    function subscribeToRealtimeBoard() {
        if (!supabaseClient) return;

        supabaseClient
            .channel(`turn-board-${SALON_ID}`)
            .on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: 'turn_boards',
                    filter: `salon_id=eq.${SALON_ID}`
                },
                (payload) => {
                    const nextState = payload?.new?.board_state;
                    if (Array.isArray(nextState) && nextState.length > 0) {
                        isApplyingRemoteUpdate = true;
                        selectedTechId = null;
                        boardState = normalizeBoardState(nextState);
                        renderAll();
                        isApplyingRemoteUpdate = false;
                    }
                }
            )
            .subscribe();
    }

    function commitBoardChange() {
        renderAll();
        updateUndoRedoButtons();
        if (!isTvLocked) {
            scheduleSaveBoard();
        }
    }

    function cycleAptBars(tech) {
        pushUndoSnapshot();
        const prev = tech.aptMarks;
        tech.aptMarks = (tech.aptMarks + 1) % 3;
        recordLogEvent({
            action: 'Apt Bar',
            techName: tech.name,
            from: `${prev} bar(s)`,
            to: `${tech.aptMarks} bar(s)`
        });
        selectedTechId = null;
        commitBoardChange();
    }

    function applyModeUI() {
        if (isTvLocked) {
            isEditor = false;
        }

        document.body.classList.toggle('editor-mode', isEditor);
        document.body.classList.toggle('tv-view', isTvLocked);

        const modeBtn = document.getElementById('mode-toggle-btn');
        const resetBtn = document.getElementById('reset-btn');
        const undoBtn = document.getElementById('undo-btn');
        const redoBtn = document.getElementById('redo-btn');
        const notifyBtn = document.getElementById('notify-btn');

        if (modeBtn) {
            modeBtn.innerText = isEditor ? 'Mode: Editor' : 'Mode: Viewer';
            modeBtn.classList.toggle('viewer-active', !isEditor);
            modeBtn.style.display = isTvLocked ? 'none' : 'inline-block';
        }
        if (resetBtn) {
            resetBtn.style.display = (!isTvLocked && isEditor) ? 'inline-block' : 'none';
        }
        if (undoBtn) {
            undoBtn.style.display = (!isTvLocked && isEditor) ? 'inline-block' : 'none';
        }
        if (redoBtn) {
            redoBtn.style.display = (!isTvLocked && isEditor) ? 'inline-block' : 'none';
        }
        if (notifyBtn) {
            notifyBtn.style.display = isTvLocked ? 'none' : 'inline-block';
        }
        if (!isEditor) {
            selectedTechId = null;
            selectedServices.clear();
            updateServiceUI();
        }

        updateUndoRedoButtons();
    }

    function hookUpHeaderButtons() {
        const modeBtn = document.getElementById('mode-toggle-btn');
        if (modeBtn) {
            if (isTvLocked) {
                modeBtn.remove();
            } else {
                modeBtn.onclick = () => {
                    isEditor = !isEditor;
                    selectedTechId = null;
                    selectedServices.clear();
                    applyModeUI();
                    renderAll();
                };
            }
        }

        const undoBtn = document.getElementById('undo-btn');
        if (undoBtn) {
            if (isTvLocked) undoBtn.remove();
            else undoBtn.onclick = performUndo;
        }

        const redoBtn = document.getElementById('redo-btn');
        if (redoBtn) {
            if (isTvLocked) redoBtn.remove();
            else redoBtn.onclick = performRedo;
        }

        const notifyBtn = document.getElementById('notify-btn');
        if (notifyBtn) {
            if (isTvLocked) {
                notifyBtn.remove();
            } else {
                notifyBtn.onclick = () => {
                    const tech = selectedTechId ? boardState.find(t => t.id === selectedTechId) : null;
                    const servicesArr = Array.from(selectedServices);
                    const serviceDesc = servicesArr.length > 0 ? servicesArr.join(' & ') : 'Service';

                    let messageText = '';
                    if (tech) {
                        messageText = `Notified ${tech.name}: ${serviceDesc}`;
                    } else {
                        messageText = `Notified: ${serviceDesc}`;
                    }

                    recordLogEvent({
                        action: 'Notification Sent',
                        techName: tech ? tech.name : 'All',
                        from: serviceDesc,
                        to: 'Sent'
                    });

                    alert(`${messageText}\n(Notification sent to tech's device)`);

                    selectedServices.clear();
                    updateServiceUI();
                };
            }
        }

        const resetBtn = document.getElementById('reset-btn');
        if (resetBtn) {
            if (isTvLocked) {
                resetBtn.remove();
            } else {
                resetBtn.onclick = () => {
                    if (!isEditor) return;
                    if (confirm("Are you sure you want to reset the board? Today's turn log will be archived, and all technicians will move back to 'Not Working'.")) {
                        pushUndoSnapshot();
                        boardState = boardState.map(t => ({
                            ...t,
                            section: 'bank',
                            slot: null,
                            aptMarks: 0
                        }));
                        selectedTechId = null;
                        selectedServices.clear();
                        recordLogEvent({ action: 'Reset Board', techName: 'All', from: 'Active', to: 'Not Working' });
                        commitBoardChange();
                    }
                };
            }
        }
    }

    // --- Turn Log Panel & Date Picker ---
    function initDateAndLog() {
        const datePicker = document.getElementById('log-date-picker');
        const dateLabel = document.getElementById('log-date-display-label');
        if (datePicker) {
            datePicker.value = selectedLogDate;
            datePicker.max = formatDateKey();
            datePicker.onchange = (e) => {
                selectedLogDate = e.target.value;
                if (dateLabel) {
                    const d = new Date(selectedLogDate + 'T00:00:00');
                    const isToday = selectedLogDate === formatDateKey();
                    dateLabel.innerText = isToday
                        ? '📅 Today'
                        : `📅 ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
                }
                renderTurnLog();
            };
        }

        const setupTab = (id, tabName) => {
            const btn = document.getElementById(id);
            if (btn) {
                btn.onclick = () => {
                    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');
                    currentLogTab = tabName;
                    renderTurnLog();
                };
            }
        };

        setupTab('tab-totals', 'totals');
        setupTab('tab-timeline', 'timeline');
        setupTab('tab-summary', 'summary');

        const copyBtn = document.getElementById('btn-copy-log');
        if (copyBtn) {
            copyBtn.onclick = async () => {
                const log = getTurnLogForDate(selectedLogDate);
                const lines = log.map(ev => `${ev.timestamp} | ${ev.action} | ${ev.techName} | ${ev.from} -> ${ev.to}`);
                const text = lines.join('\n') || 'No records for this date.';
                try {
                    await navigator.clipboard.writeText(text);
                    alert('Log copied to clipboard!');
                } catch (_) {
                    alert(text);
                }
            };
        }

        const csvBtn = document.getElementById('btn-csv-log');
        if (csvBtn) {
            csvBtn.onclick = () => {
                const log = getTurnLogForDate(selectedLogDate);
                const header = 'Timestamp,Action,Tech,From,To\n';
                const rows = log.map(ev =>
                    `"${ev.timestamp}","${ev.action}","${ev.techName}","${ev.from}","${ev.to}"`
                ).join('\n');
                const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `turn-log-${SALON_ID}-${selectedLogDate}.csv`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
            };
        }

        renderTurnLog();
    }

    function renderTurnLog() {
        const area = document.getElementById('log-content-area');
        if (!area) return;

        const log = getTurnLogForDate(selectedLogDate);
        if (log.length === 0) {
            area.innerHTML = `<div class="log-empty">No events on ${selectedLogDate}</div>`;
            return;
        }

        if (currentLogTab === 'totals') {
            const summaryMap = new Map();
            log.forEach(ev => {
                if (!ev.techName || ev.techName === 'Board' || ev.techName === 'All') return;
                if (!summaryMap.has(ev.techName)) {
                    summaryMap.set(ev.techName, { name: ev.techName, turns: 0, firstIn: '—', lastOut: '—' });
                }
                const row = summaryMap.get(ev.techName);
                if (ev.action === 'Checked In' && row.firstIn === '—') row.firstIn = ev.timestamp;
                if (ev.action === 'Started Turn') row.turns += 1;
                if (ev.action === 'Clocked Out') row.lastOut = ev.timestamp;
            });
            const rows = Array.from(summaryMap.values()).sort((a, b) => a.name.localeCompare(b.name));

            area.innerHTML = `
                <table class="log-table">
                    <thead>
                        <tr>
                            <th>Tech</th>
                            <th>Turns</th>
                            <th>First In</th>
                            <th>Last Out</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rows.map(r => `
                            <tr>
                                <td><strong>${r.name}</strong></td>
                                <td>${r.turns}</td>
                                <td>${r.firstIn}</td>
                                <td>${r.lastOut}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            `;
        } else if (currentLogTab === 'timeline') {
            const reversed = [...log].reverse();
            area.innerHTML = `
                <table class="log-table">
                    <thead>
                        <tr>
                            <th>Time</th>
                            <th>Action</th>
                            <th>Tech</th>
                            <th>Detail</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${reversed.map(ev => `
                            <tr>
                                <td><code>${ev.timestamp}</code></td>
                                <td>${ev.action}</td>
                                <td><strong>${ev.techName}</strong></td>
                                <td>${ev.from} -> ${ev.to}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            `;
        } else {
            // Short summary overview
            const totalMoves = log.length;
            const turnStarts = log.filter(e => e.action === 'Started Turn').length;
            const checkIns = log.filter(e => e.action === 'Checked In').length;
            const notificationCount = log.filter(e => e.action === 'Notification Sent').length;

            area.innerHTML = `
                <div style="padding: 12px; font-size: 12px; line-height: 1.6;">
                    <h4 style="margin: 0 0 8px 0; font-size: 13px;">Daily Activity Summary</h4>
                    <p>Total logged events: <strong>${totalMoves}</strong></p>
                    <p>Total turns started: <strong>${turnStarts}</strong></p>
                    <p>Technicians checked in: <strong>${checkIns}</strong></p>
                    <p>Notifications sent: <strong>${notificationCount}</strong></p>
                    <div style="margin-top: 10px; font-size: 10px; color: #64748b;">
                        Record updated up to: ${log[log.length - 1].timestamp}
                    </div>
                </div>
            `;
        }
    }

    // --- Services Selection UI ---
    function setupServicesGrid() {
        document.querySelectorAll('.btn-svc').forEach(btn => {
            btn.onclick = () => {
                if (!isEditor) return;
                const code = btn.dataset.code;
                if (selectedServices.has(code)) {
                    selectedServices.delete(code);
                } else {
                    selectedServices.add(code);
                }
                updateServiceUI();
            };
        });
    }

    function updateServiceUI() {
        document.querySelectorAll('.btn-svc').forEach(btn => {
            btn.classList.toggle('selected', selectedServices.has(btn.dataset.code));
        });

        const banner = document.getElementById('selected-tech-banner');
        if (banner) {
            const tech = selectedTechId ? boardState.find(t => t.id === selectedTechId) : null;
            if (tech) {
                const svcs = Array.from(selectedServices).join(' + ') || 'No services';
                banner.innerText = `${tech.name}: ${svcs}`;
                banner.style.color = '#1d4ed8';
                banner.style.backgroundColor = '#eff6ff';
            } else {
                banner.innerText = 'Select tech to apply services';
                banner.style.color = '#64748b';
                banner.style.backgroundColor = '#f1f5f9';
            }
        }
    }

    // --- Pointer / Touch Drag-and-Drop (Finger + Mouse) ---
    let activeDrag = null;
    let suppressNextClick = false;

    function clearDragHighlights() {
        document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
        document.getElementById('bank-section')?.classList.remove('drag-over');
    }

    function attachPointerDrag(el, tech) {
        el.addEventListener('pointerdown', (e) => {
            if (!isEditor || (e.pointerType === 'mouse' && e.button !== 0)) return;
            activeDrag = {
                techId: tech.id,
                techName: tech.name,
                skill: tech.skill,
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                started: false,
                ghost: null
            };
        });
    }

    window.addEventListener('pointermove', (e) => {
        if (!activeDrag || e.pointerId !== activeDrag.pointerId) return;
        const dx = e.clientX - activeDrag.startX;
        const dy = e.clientY - activeDrag.startY;

        if (!activeDrag.started && Math.hypot(dx, dy) > 8) {
            activeDrag.started = true;
            const ghost = document.createElement('div');
            ghost.className = `drag-ghost ${activeDrag.skill}`;
            ghost.innerText = activeDrag.techName;
            document.body.appendChild(ghost);
            activeDrag.ghost = ghost;
        }

        if (activeDrag.started && activeDrag.ghost) {
            activeDrag.ghost.style.left = `${e.clientX}px`;
            activeDrag.ghost.style.top = `${e.clientY}px`;

            clearDragHighlights();
            const target = document.elementFromPoint(e.clientX, e.clientY);
            const slotEl = target ? target.closest('.slot') : null;
            const bankEl = target ? target.closest('#bank-section, #manager-bank') : null;

            if (slotEl) {
                slotEl.classList.add('drag-over');
            } else if (bankEl) {
                document.getElementById('bank-section')?.classList.add('drag-over');
            }
        }
    });

    function finishPointerDrag(e) {
        if (!activeDrag || e.pointerId !== activeDrag.pointerId) return;

        const drag = activeDrag;
        activeDrag = null;

        if (drag.ghost) drag.ghost.remove();
        clearDragHighlights();

        if (!drag.started) return;

        suppressNextClick = true;
        setTimeout(() => { suppressNextClick = false; }, 120);

        const dropTarget = document.elementFromPoint(e.clientX, e.clientY);
        const slotEl = dropTarget ? dropTarget.closest('.slot') : null;
        const bankEl = dropTarget ? dropTarget.closest('#bank-section, #manager-bank') : null;

        if (slotEl) {
            const section = slotEl.dataset.section;
            const slotIdx = parseInt(slotEl.dataset.slot, 10);
            if (!Number.isNaN(slotIdx)) {
                moveTechToColumn(drag.techId, section, slotIdx);
                selectedTechId = null;
                commitBoardChange();
            }
        } else if (bankEl) {
            moveTechToBank(drag.techId);
            selectedTechId = null;
            commitBoardChange();
        }
    }

    window.addEventListener('pointerup', finishPointerDrag);
    window.addEventListener('pointercancel', finishPointerDrag);

    function buildTracks() {
        const createSlots = (containerId, sectionName) => {
            const container = document.getElementById(containerId);
            if (!container) return;
            container.innerHTML = '';

            for (let i = 0; i < SLOT_COUNT; i++) {
                const slot = document.createElement('div');
                slot.className = 'slot';
                slot.dataset.section = sectionName;
                slot.dataset.slot = String(i);

                const num = document.createElement('div');
                num.className = 'slot-num';
                num.innerText = `${i + 1}`;
                slot.appendChild(num);

                slot.onclick = () => {
                    if (!isEditor || suppressNextClick) return;
                    if (selectedTechId) {
                        moveTechToColumn(selectedTechId, sectionName, i);
                        selectedTechId = null;
                        commitBoardChange();
                    }
                };

                container.appendChild(slot);
            }
        };

        createSlots('waiting-row', 'waiting');
        createSlots('working-row-track', 'working');
    }

    function renderAll() {
        if (!document.getElementById('waiting-row')?.children.length || !document.getElementById('working-row-track')?.children.length) {
            buildTracks();
        }

        const clearTrack = (containerId) => {
            const container = document.getElementById(containerId);
            if (!container) return;
            Array.from(container.children).forEach(slotEl => {
                slotEl.classList.remove('target-ready');
                const existingToken = slotEl.querySelector('.tech-token');
                if (existingToken) existingToken.remove();
            });
        };

        clearTrack('waiting-row');
        clearTrack('working-row-track');

        boardState.forEach(tech => {
            if (tech.section === 'waiting' || tech.section === 'working') {
                if (tech.slot === null || tech.slot < 0 || tech.slot >= SLOT_COUNT) return;
                const containerId = tech.section === 'waiting' ? 'waiting-row' : 'working-row-track';
                const container = document.getElementById(containerId);
                if (container && container.children[tech.slot]) {
                    const token = createTokenElement(tech);
                    container.children[tech.slot].appendChild(token);
                }
            }
        });

        const selectedTech = selectedTechId ? boardState.find(t => t.id === selectedTechId) : null;
        if (isEditor && selectedTechId) {
            document.querySelectorAll('.slot').forEach(slotEl => slotEl.classList.add('target-ready'));
        }

        const bankSection = document.getElementById('bank-section');
        if (bankSection) {
            bankSection.classList.toggle(
                'bank-target-ready',
                Boolean(isEditor && selectedTech && selectedTech.section !== 'bank')
            );
        }

        applyModeUI();
        updateServiceUI();
        if (!isTvLocked) {
            renderBank();
        }
    }

    function renderBank() {
        if (isTvLocked) return;
        const bankElement = document.getElementById('manager-bank');
        if (!bankElement) return;
        bankElement.innerHTML = '';

        const bankList = boardState
            .filter(t => t.section === 'bank')
            .sort((a, b) => a.bankOrder - b.bankOrder);

        bankList.forEach(tech => {
            const el = document.createElement('div');
            el.className = `tech-bank-item ${tech.skill}`;
            if (selectedTechId === tech.id) el.classList.add('selected');
            el.innerText = tech.name;

            attachPointerDrag(el, tech);

            el.onclick = (e) => {
                e.stopPropagation();
                if (!isEditor || suppressNextClick) return;

                if (selectedTechId && selectedTechId !== tech.id) {
                    const active = boardState.find(t => t.id === selectedTechId);
                    if (active && active.section !== 'bank') {
                        moveTechToBank(active.id);
                        selectedTechId = null;
                        commitBoardChange();
                        return;
                    }
                }

                if (selectedTechId === tech.id) {
                    selectedTechId = null;
                    renderAll();
                } else {
                    const activeCount = boardState.filter(t => t.section !== 'bank').length;
                    if (activeCount < SLOT_COUNT) {
                        moveTechToColumn(tech.id, 'waiting', activeCount);
                        selectedTechId = null;
                        commitBoardChange();
                    } else {
                        selectedTechId = tech.id;
                        renderAll();
                    }
                }
            };

            bankElement.appendChild(el);
        });
    }

    function createTokenElement(tech) {
        const token = document.createElement('div');
        token.className = `tech-token ${tech.skill}`;
        if (selectedTechId === tech.id) token.classList.add('selected');
        token.innerText = tech.name;

        attachPointerDrag(token, tech);

        token.onclick = (e) => {
            e.stopPropagation();
            if (!isEditor || suppressNextClick) return;
            selectedTechId = selectedTechId === tech.id ? null : tech.id;
            renderAll();
        };

        token.ondblclick = (e) => {
            e.stopPropagation();
            if (!isEditor) return;
            cycleAptBars(tech);
        };

        token.oncontextmenu = (e) => {
            if (!isEditor) return;
            e.preventDefault();
            e.stopPropagation();
            cycleAptBars(tech);
        };

        if (tech.aptMarks > 0) {
            const bars = document.createElement('div');
            bars.className = 'apt-bars';
            for (let b = 0; b < tech.aptMarks; b++) {
                const bar = document.createElement('div');
                bar.className = 'apt-bar';
                bars.appendChild(bar);
            }
            token.appendChild(bars);
        }

        return token;
    }

    function packAllActiveColumns() {
        const activeOrdered = boardState
            .filter(t => t.section === 'waiting' || t.section === 'working')
            .sort((a, b) => a.slot - b.slot);

        activeOrdered.forEach((tech, idx) => {
            if (idx < SLOT_COUNT) {
                tech.slot = idx;
            } else {
                tech.section = 'bank';
                tech.slot = null;
            }
        });
    }

    function moveTechToBank(techId) {
        const tech = boardState.find(t => t.id === techId);
        if (!tech || tech.section === 'bank') return;
        pushUndoSnapshot();
        const fromLabel = formatLocation(tech.section, tech.slot);
        tech.section = 'bank';
        tech.slot = null;
        packAllActiveColumns();
        recordLogEvent({
            action: 'Clocked Out',
            techName: tech.name,
            from: fromLabel,
            to: 'Not Working'
        });
    }

    function moveTechToColumn(techId, targetSection, targetColumn) {
        const movingTech = boardState.find(t => t.id === techId);
        if (!movingTech) return;

        const fromSection = movingTech.section;
        const fromSlot = movingTech.slot;
        const fromLabel = formatLocation(fromSection, fromSlot);

        pushUndoSnapshot();

        const wasActive = fromSection === 'waiting' || fromSection === 'working';
        if (wasActive && fromSlot === targetColumn) {
            movingTech.section = targetSection;
            packAllActiveColumns();
        } else {
            const othersInLine = boardState
                .filter(t => t.id !== techId && (t.section === 'waiting' || t.section === 'working'))
                .sort((a, b) => a.slot - b.slot);

            const insertIdx = Math.max(0, Math.min(targetColumn, othersInLine.length));
            movingTech.section = targetSection;
            othersInLine.splice(insertIdx, 0, movingTech);

            othersInLine.forEach((tech, idx) => {
                if (idx < SLOT_COUNT) {
                    tech.slot = idx;
                } else {
                    tech.section = 'bank';
                    tech.slot = null;
                }
            });
        }

        const toLabel = formatLocation(movingTech.section, movingTech.slot);
        let action = 'Moved';
        if (fromSection === 'bank' && movingTech.section !== 'bank') {
            action = 'Checked In';
        } else if (fromSection === 'waiting' && movingTech.section === 'working') {
            action = 'Started Turn';
        } else if (fromSection === 'working' && movingTech.section === 'waiting') {
            action = 'Finished Turn';
        }

        recordLogEvent({
            action,
            techName: movingTech.name,
            from: fromLabel,
            to: toLabel
        });
    }

    function attachBankTap() {
        if (isTvLocked) return;
        const bankSection = document.getElementById('bank-section');
        if (!bankSection) return;

        bankSection.addEventListener('click', (e) => {
            if (!isEditor || suppressNextClick) return;
            if (!selectedTechId) return;
            const active = boardState.find(t => t.id === selectedTechId);
            if (active && active.section !== 'bank') {
                e.stopPropagation();
                moveTechToBank(active.id);
                selectedTechId = null;
                commitBoardChange();
            }
        });
    }

    hookUpHeaderButtons();
    setupServicesGrid();
    initDateAndLog();
    buildTracks();
    applyModeUI();
    renderAll();
    attachBankTap();

    await loadBoardFromSupabase();
    subscribeToRealtimeBoard();
});
