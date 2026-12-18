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

    function todayKey() {
        const d = new Date();
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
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

    // Daily Timestamped Turn Log (localStorage)
    const LOG_STORAGE_KEY = `turn_log_${SALON_ID}_${todayKey()}`;
    let turnLog = [];
    try {
        const savedLog = localStorage.getItem(LOG_STORAGE_KEY);
        if (savedLog) turnLog = JSON.parse(savedLog) || [];
    } catch (_) {
        turnLog = [];
    }

    function saveLog() {
        if (isTvLocked) return;
        try {
            localStorage.setItem(LOG_STORAGE_KEY, JSON.stringify(turnLog));
        } catch (_) {}
    }

    function recordLogEvent({ action, techName, from, to }) {
        if (isTvLocked) return;
        turnLog.push({
            timestamp: formatTimestamp(),
            iso: new Date().toISOString(),
            action,
            techName: techName || '—',
            from: from || '—',
            to: to || '—'
        });
        saveLog();
    }

    function archiveCurrentLog() {
        if (isTvLocked || turnLog.length === 0) return;
        const archiveKey = `turn_log_archive_${SALON_ID}`;
        try {
            const existing = JSON.parse(localStorage.getItem(archiveKey) || '[]');
            existing.push({
                date: todayKey(),
                archivedAt: new Date().toISOString(),
                events: turnLog
            });
            localStorage.setItem(archiveKey, JSON.stringify(existing.slice(-30)));
        } catch (_) {}
        turnLog = [];
        saveLog();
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

    let boardState = createDefaultBoardState();
    let undoStack = [];
    let redoStack = [];
    let selectedTechId = null;
    let isApplyingRemoteUpdate = false;
    let saveTimer = null;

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

    function hideNotWorkingSection(hide) {
        const bankSection = document.getElementById('bank-section');
        if (bankSection) {
            bankSection.style.display = hide ? 'none' : '';
        }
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
        const logBtn = document.getElementById('log-btn');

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
        if (logBtn) {
            logBtn.style.display = isTvLocked ? 'none' : 'inline-block';
        }
        if (!isEditor) {
            selectedTechId = null;
        }

        hideNotWorkingSection(isTvLocked);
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

        const logBtn = document.getElementById('log-btn');
        if (logBtn) {
            if (isTvLocked) logBtn.remove();
            else logBtn.onclick = () => openLogModal('summary');
        }

        const resetBtn = document.getElementById('reset-btn');
        if (resetBtn) {
            if (isTvLocked) {
                resetBtn.remove();
            } else {
                resetBtn.onclick = () => {
                    if (!isEditor) return;
                    if (confirm("Are you sure you want to reset the board? Today's timestamped turn log will be archived, and all technicians will move back to 'Not Working'.")) {
                        pushUndoSnapshot();
                        archiveCurrentLog();
                        boardState = boardState.map(t => ({
                            ...t,
                            section: 'bank',
                            slot: null,
                            aptMarks: 0
                        }));
                        selectedTechId = null;
                        recordLogEvent({ action: 'Reset Board', techName: 'All', from: 'Active', to: 'Not Working' });
                        commitBoardChange();
                    }
                };
            }
        }
    }

    // --- Turn Log Modal ---
    let currentLogTab = 'summary';

    function computeTechSummary() {
        const summary = new Map();
        turnLog.forEach(ev => {
            if (!ev.techName || ev.techName === 'Board' || ev.techName === 'All') return;
            if (!summary.has(ev.techName)) {
                summary.set(ev.techName, {
                    name: ev.techName,
                    turns: 0,
                    firstCheckIn: '—',
                    lastClockOut: '—'
                });
            }
            const row = summary.get(ev.techName);
            if (ev.action === 'Checked In' && row.firstCheckIn === '—') {
                row.firstCheckIn = ev.timestamp;
            }
            if (ev.action === 'Started Turn') {
                row.turns += 1;
            }
            if (ev.action === 'Clocked Out') {
                row.lastClockOut = ev.timestamp;
            }
        });
        return Array.from(summary.values()).sort((a, b) => a.name.localeCompare(b.name));
    }

    function renderLogModal() {
        const body = document.getElementById('log-modal-body');
        const title = document.getElementById('log-modal-title');
        const tabSummary = document.getElementById('log-tab-summary');
        const tabEvents = document.getElementById('log-tab-events');
        if (!body) return;

        if (title) title.innerText = `Daily Turn Log — ${todayKey()}`;
        if (tabSummary && tabEvents) {
            tabSummary.className = currentLogTab === 'summary' ? 'btn-mode' : 'btn-history';
            tabEvents.className = currentLogTab === 'events' ? 'btn-mode' : 'btn-history';
        }

        if (turnLog.length === 0) {
            body.innerHTML = `<div class="log-empty">No moves recorded yet today.</div>`;
            return;
        }

        if (currentLogTab === 'summary') {
            const rows = computeTechSummary();
            body.innerHTML = `
                <table class="log-table">
                    <thead>
                        <tr>
                            <th>Technician</th>
                            <th>Turns Started</th>
                            <th>First Check-In</th>
                            <th>Last Clock-Out</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rows.map(r => `
                            <tr>
                                <td><strong>${r.name}</strong></td>
                                <td>${r.turns}</td>
                                <td>${r.firstCheckIn}</td>
                                <td>${r.lastClockOut}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            `;
        } else {
            const reversed = [...turnLog].reverse();
            body.innerHTML = `
                <table class="log-table">
                    <thead>
                        <tr>
                            <th>Timestamp</th>
                            <th>Action</th>
                            <th>Tech</th>
                            <th>From</th>
                            <th>To</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${reversed.map(ev => `
                            <tr>
                                <td><code>${ev.timestamp}</code></td>
                                <td>${ev.action}</td>
                                <td><strong>${ev.techName}</strong></td>
                                <td>${ev.from}</td>
                                <td>${ev.to}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            `;
        }
    }

    function openLogModal(tab = 'summary') {
        const modal = document.getElementById('log-modal');
        if (!modal) return;
        currentLogTab = tab;
        renderLogModal();
        modal.hidden = false;
    }

    function hookUpLogModal() {
        const modal = document.getElementById('log-modal');
        const closeBtn = document.getElementById('log-close-btn');
        const tabSummary = document.getElementById('log-tab-summary');
        const tabEvents = document.getElementById('log-tab-events');
        const copyBtn = document.getElementById('log-copy-btn');
        const csvBtn = document.getElementById('log-csv-btn');

        if (closeBtn && modal) closeBtn.onclick = () => { modal.hidden = true; };
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) modal.hidden = true;
            };
        }
        if (tabSummary) tabSummary.onclick = () => { currentLogTab = 'summary'; renderLogModal(); };
        if (tabEvents) tabEvents.onclick = () => { currentLogTab = 'events'; renderLogModal(); };

        if (copyBtn) {
            copyBtn.onclick = async () => {
                const lines = turnLog.map(ev => `${ev.timestamp} | ${ev.action} | ${ev.techName} | ${ev.from} -> ${ev.to}`);
                const text = lines.join('\n') || 'No events recorded yet.';
                try {
                    await navigator.clipboard.writeText(text);
                    copyBtn.innerText = 'Copied!';
                    setTimeout(() => { copyBtn.innerText = 'Copy Summary'; }, 1400);
                } catch (_) {
                    alert(text);
                }
            };
        }

        if (csvBtn) {
            csvBtn.onclick = () => {
                const header = 'Timestamp,Action,Tech,From,To\n';
                const rows = turnLog.map(ev =>
                    `"${ev.timestamp}","${ev.action}","${ev.techName}","${ev.from}","${ev.to}"`
                ).join('\n');
                const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `salon-turn-log-${SALON_ID}-${todayKey()}.csv`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
            };
        }
    }

    // --- Pointer / Touch Drag-and-Drop (Works for Finger + Mouse) ---
    let activeDrag = null;
    let suppressNextClick = false;

    function clearDragHighlights() {
        document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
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

    function applyTvLayout() {
        const waitingRow = document.getElementById('waiting-row');
        const workingRow = document.getElementById('working-row-track');
        if (!waitingRow || !workingRow) return;

        const boardContainer =
            waitingRow.closest('main, .board-container, .container') || waitingRow.parentElement;

        const allSlots = [
            ...Array.from(waitingRow.children),
            ...Array.from(workingRow.children)
        ];

        if (!isTvLocked) {
            document.body.style.minHeight = '';
            document.body.style.display = '';
            document.body.style.flexDirection = '';
            document.body.style.justifyContent = '';
            if (boardContainer) {
                boardContainer.style.marginTop = '';
                boardContainer.style.marginBottom = '';
                boardContainer.style.width = '';
            }

            allSlots.forEach(slotEl => {
                slotEl.style.display = '';
                slotEl.style.height = '';
                slotEl.style.flexDirection = '';
                slotEl.style.alignItems = '';
                slotEl.style.justifyContent = '';

                const token = slotEl.querySelector('.tech-token');
                if (token) {
                    token.style.width = '';
                    token.style.height = '';
                    token.style.maxWidth = '';
                    token.style.maxHeight = '';
                    token.style.fontSize = '';
                    token.style.borderRadius = '';
                }
            });
            waitingRow.style.display = '';
            workingRow.style.display = '';
            waitingRow.style.gridTemplateColumns = '';
            workingRow.style.gridTemplateColumns = '';
            return;
        }

        // Center Waiting + Working vertically in the middle of the TV screen
        document.body.style.minHeight = '100vh';
        document.body.style.display = 'flex';
        document.body.style.flexDirection = 'column';
        document.body.style.justifyContent = 'center';

        if (boardContainer) {
            boardContainer.style.marginTop = 'auto';
            boardContainer.style.marginBottom = 'auto';
            boardContainer.style.width = '100%';
        }

        const activeTechs = boardState.filter(
            t => t.section === 'waiting' || t.section === 'working'
        );
        const highestOccupiedSlot = activeTechs.reduce(
            (maxIdx, t) => (typeof t.slot === 'number' && t.slot > maxIdx ? t.slot : maxIdx),
            -1
        );
        const visibleSlotCount = Math.min(
            SLOT_COUNT,
            Math.max(activeTechs.length, highestOccupiedSlot + 1, 6)
        );

        const gapPx = visibleSlotCount <= 10 ? 12 : 8;
        const rowWidth = waitingRow.clientWidth || window.innerWidth || 1280;
        const estimatedSlotWidth = (rowWidth - gapPx * (visibleSlotCount - 1)) / visibleSlotCount;

        const circlePx = Math.max(
            56,
            Math.min(Math.floor(estimatedSlotWidth * 0.86), Math.floor(window.innerHeight * 0.22))
        );
        const slotHeightPx = Math.max(150, circlePx + 42);
        const fontPx = Math.max(15, Math.min(30, Math.round(circlePx * 0.2)));

        [waitingRow, workingRow].forEach(rowEl => {
            rowEl.style.display = 'grid';
            rowEl.style.gridTemplateColumns = `repeat(${visibleSlotCount}, minmax(0, 1fr))`;
            rowEl.style.gap = `${gapPx}px`;
            rowEl.style.alignItems = 'center';

            Array.from(rowEl.children).forEach((slotEl, idx) => {
                if (idx < visibleSlotCount) {
                    slotEl.style.display = 'flex';
                    slotEl.style.flexDirection = 'column';
                    slotEl.style.alignItems = 'center';
                    slotEl.style.justifyContent = 'center';
                    slotEl.style.height = `${slotHeightPx}px`;
                    slotEl.style.width = '100%';
                    slotEl.style.minWidth = '0';

                    const token = slotEl.querySelector('.tech-token');
                    if (token) {
                        token.style.width = `${circlePx}px`;
                        token.style.height = `${circlePx}px`;
                        token.style.minWidth = `${circlePx}px`;
                        token.style.minHeight = `${circlePx}px`;
                        token.style.maxWidth = '100%';
                        token.style.maxHeight = '100%';
                        token.style.borderRadius = '50%';
                        token.style.fontSize = `${fontPx}px`;
                        token.style.display = 'flex';
                        token.style.alignItems = 'center';
                        token.style.justifyContent = 'center';
                    }
                } else {
                    slotEl.style.display = 'none';
                }
            });
        });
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
        if (!isTvLocked) {
            renderBank();
        }
        applyTvLayout();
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

                // If an active tech from Waiting/Working is selected, tapping inside Not Working clocks them out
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

            const hint = document.createElement('div');
            hint.className = 'bank-hint';
            hint.innerText = 'TAP or DRAG';
            el.appendChild(hint);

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

        const hint = document.createElement('div');
        hint.className = 'token-hint';
        hint.innerText = 'TAP: MOVE / 2x OR R-CLICK: APT';
        token.appendChild(hint);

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

        // Tapping anywhere in the "Not Working Today" box clocks out the selected tech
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
    hookUpLogModal();
    buildTracks();
    applyModeUI();
    renderAll();
    attachBankTap();

    await loadBoardFromSupabase();
    subscribeToRealtimeBoard();
});
