document.addEventListener('DOMContentLoaded', () => {
    const dateEl = document.getElementById('current-date');
    if (dateEl) {
        dateEl.innerText = new Date().toLocaleDateString('en-US', {
            weekday: 'long',
            month: 'short',
            day: 'numeric'
        });
    }

    let isEditor = true;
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

    let boardState = staffRoster.map((tech, idx) => ({
        id: tech.id,
        name: tech.name,
        skill: tech.skill,
        section: 'bank',
        slot: null,
        aptMarks: 0,
        bankOrder: idx
    }));

    let selectedTechId = null;

    function cycleAptBars(tech) {
        tech.aptMarks = (tech.aptMarks + 1) % 3;
        selectedTechId = null;
        renderAll();
    }

    function applyModeUI() {
        document.body.classList.toggle('editor-mode', isEditor);
        const modeBtn = document.getElementById('mode-toggle-btn');
        const resetBtn = document.getElementById('reset-btn');

        if (modeBtn) {
            modeBtn.innerText = isEditor ? 'Mode: Editor' : 'Mode: Viewer';
            modeBtn.classList.toggle('viewer-active', !isEditor);
        }
        if (resetBtn) {
            resetBtn.style.display = isEditor ? 'inline-block' : 'none';
        }
        if (!isEditor) {
            selectedTechId = null;
        }
    }

    function hookUpHeaderButtons() {
        const modeBtn = document.getElementById('mode-toggle-btn');
        if (modeBtn) {
            modeBtn.onclick = () => {
                isEditor = !isEditor;
                selectedTechId = null;
                applyModeUI();
                renderAll();
            };
        }

        const resetBtn = document.getElementById('reset-btn');
        if (resetBtn) {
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
                    renderAll();
                }
            };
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
                        renderAll();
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
                            renderAll();
                        }
                    } catch (_) {}
                };

                container.appendChild(slot);
            }
        };

        createSlots('waiting-row', 'waiting');
        createSlots('working-row-track', 'working');
    }

    function renderAll() {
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

        renderBank();
    }

    function renderBank() {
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
                        renderAll();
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
                    } else {
                        selectedTechId = tech.id;
                    }
                    renderAll();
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
                    renderAll();
                }
            } catch (_) {}
        };
    }

    hookUpHeaderButtons();
    buildTracks();
    applyModeUI();
    renderAll();
    attachBankDrop();
});