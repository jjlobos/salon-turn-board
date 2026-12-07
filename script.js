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
    let selectedTechId = null;
    let isApplyingRemoteUpdate = false;
    let saveTimer = null;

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
        if (!isTvLocked) {
            scheduleSaveBoard();
        }
    }

    function cycleAptBars(tech) {
        tech.aptMarks = (tech.aptMarks + 1) % 3;
        selectedTechId = null;
        commitBoardChange();
    }

    function hideNotWorkingSection(hide) {
        const bankEl = document.getElementById('manager-bank');
        if (!bankEl) return;

        const sectionWrapper =
            bankEl.closest('section, .bank-section, .not-working-section, .panel, .card') ||
            (bankEl.parentElement && bankEl.parentElement.tagName !== 'BODY'
                ? bankEl.parentElement
                : bankEl);

        sectionWrapper.style.display = hide ? 'none' : '';
        bankEl.style.display = hide ? 'none' : '';

        // Also hide an immediately preceding heading if the bank is a direct child of a main container
        const prev = sectionWrapper.previousElementSibling;
        if (prev && /NOT WORKING/i.test(prev.textContent || '')) {
            prev.style.display = hide ? 'none' : '';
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

        if (modeBtn) {
            modeBtn.innerText = isEditor ? 'Mode: Editor' : 'Mode: Viewer';
            modeBtn.classList.toggle('viewer-active', !isEditor);
            modeBtn.style.display = isTvLocked ? 'none' : 'inline-block';
        }
        if (resetBtn) {
            resetBtn.style.display = (!isTvLocked && isEditor) ? 'inline-block' : 'none';
        }
        if (!isEditor) {
            selectedTechId = null;
        }

        hideNotWorkingSection(isTvLocked);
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

        const resetBtn = document.getElementById('reset-btn');
        if (resetBtn) {
            if (isTvLocked) {
                resetBtn.remove();
            } else {
                resetBtn.onclick = () => {
                    if (!isEditor) return;
                    if (confirm("Are you sure you want to reset the board? This will move all technicians back to the 'Not Working' bank for a new day.")) {
                        boardState = boardState.map(t => ({
                            ...t,
                            section: 'bank',
                            slot: null,
                            aptMarks: 0
                        }));
                        selectedTechId = null;
                        commitBoardChange();
                    }
                };
            }
        }
    }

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
                    if (!isEditor) return;
                    if (selectedTechId) {
                        moveTechToColumn(selectedTechId, sectionName, i);
                        selectedTechId = null;
                        commitBoardChange();
                    }
                };

                slot.ondragover = (e) => {
                    if (!isEditor) return;
                    e.preventDefault();
                    slot.classList.add('drag-over');
                };
                slot.ondragleave = () => slot.classList.remove('drag-over');
                slot.ondrop = (e) => {
                    if (!isEditor) return;
                    e.preventDefault();
                    slot.classList.remove('drag-over');
                    try {
                        const data = JSON.parse(e.dataTransfer.getData('text/plain'));
                        if (data.techId) {
                            moveTechToColumn(data.techId, sectionName, i);
                            selectedTechId = null;
                            commitBoardChange();
                        }
                    } catch (_) {}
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

        // Keep width === height so it stays a true circle (never an oval) while filling the slot and growing taller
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

        if (isEditor && selectedTechId) {
            document.querySelectorAll('.slot').forEach(slotEl => slotEl.classList.add('target-ready'));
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
            el.draggable = isEditor;

            el.onclick = (e) => {
                e.stopPropagation();
                if (!isEditor) return;

                if (selectedTechId && selectedTechId !== tech.id) {
                    const active = boardState.find(t => t.id === selectedTechId);
                    if (active && active.section !== 'bank') {
                        active.section = 'bank';
                        active.slot = null;
                        packAllActiveColumns();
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
                        tech.section = 'waiting';
                        tech.slot = activeCount;
                        packAllActiveColumns();
                        selectedTechId = null;
                        commitBoardChange();
                    } else {
                        selectedTechId = tech.id;
                        renderAll();
                    }
                }
            };

            el.ondragstart = (e) => {
                if (!isEditor) return;
                e.dataTransfer.setData('text/plain', JSON.stringify({ techId: tech.id }));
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
        token.draggable = isEditor;

        token.onclick = (e) => {
            e.stopPropagation();
            if (!isEditor) return;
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
        hint.innerText = 'CLICK: MOVE / 2x OR R-CLICK: APT';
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

        token.ondragstart = (e) => {
            if (!isEditor) return;
            e.dataTransfer.setData('text/plain', JSON.stringify({ techId: tech.id }));
        };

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

    function moveTechToColumn(techId, targetSection, targetColumn) {
        const movingTech = boardState.find(t => t.id === techId);
        if (!movingTech) return;

        const wasActive = movingTech.section === 'waiting' || movingTech.section === 'working';
        const currentColumn = movingTech.slot;

        if (wasActive && currentColumn === targetColumn) {
            movingTech.section = targetSection;
            packAllActiveColumns();
            return;
        }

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

    function attachBankDrop() {
        if (isTvLocked) return;
        const bankZone = document.getElementById('manager-bank');
        if (!bankZone) return;
        bankZone.ondragover = (e) => {
            if (!isEditor) return;
            e.preventDefault();
        };
        bankZone.ondrop = (e) => {
            if (!isEditor) return;
            e.preventDefault();
            try {
                const data = JSON.parse(e.dataTransfer.getData('text/plain'));
                if (data.techId) {
                    const tech = boardState.find(t => t.id === data.techId);
                    if (tech && tech.section !== 'bank') {
                        tech.section = 'bank';
                        tech.slot = null;
                        packAllActiveColumns();
                    }
                    selectedTechId = null;
                    commitBoardChange();
                }
            } catch (_) {}
        };
    }

    hookUpHeaderButtons();
    buildTracks();
    applyModeUI();
    renderAll();
    attachBankDrop();

    await loadBoardFromSupabase();
    subscribeToRealtimeBoard();
});
