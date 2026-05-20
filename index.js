// ============================================================
// STATE & CONSTANTS
// ============================================================
const CELL = { FLOOR: 0, WALL: 1, BLOCK: 2, START: 3, EXIT: 4 };
const BASE_SPEED = 6;
const MAX_TIME_MS = 50000; // Tổng 50 giây

let state = { level: 1, totalLevels: 5 };
let grid = [], rows = 0, cols = 0;
let initialGrid = [];
let initialAP = 0;
let actionPoints = 0;
let startPos = null, exitPos = null;

let isDragging = false;
let running = false;
let animFrame = null;
let speedMultiplier = 1;

let heroPx = { x: 0, y: 0 };
let dfsPath = [];
let cellStates = [];

// UNDO & TIMER STATE
let undoStack = [];
let hasSavedStateThisDrag = false;
let elapsedMs = 0;
let lastTime = 0;
let timerActive = false;
let timerRaf = null;

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
let cellSize = 32;

// ============================================================
// CORE LOGIC & MAZE GENERATION
// ============================================================
function showScreen(id) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById(id).classList.add('active');
}

function showNotif(msg) {
    const n = document.getElementById('notification');
    n.textContent = msg; n.classList.add('show');
    setTimeout(() => n.classList.remove('show'), 2500);
}

function toggleSpeed() {
    const speeds = [1, 2, 4, 0.5];
    let idx = speeds.indexOf(speedMultiplier);
    speedMultiplier = speeds[(idx + 1) % speeds.length];
    const labels = { 0.5: '🐌 x0.5', 1: '⚡ x1', 2: '🚀 x2', 4: '☄️ x4' };
    document.getElementById('btnSpeed').textContent = `Tốc độ: ${labels[speedMultiplier]}`;
}

function goMenu() {
    if (animFrame) cancelAnimationFrame(animFrame);
    if (timerRaf) cancelAnimationFrame(timerRaf);
    running = false;
    timerActive = false;
    document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('active'));
    showScreen('menuScreen');
}

function startGame() { state.level = 1; showScreen('gameScreen'); generateLevel(); }

function nextLevel() {
    document.getElementById('levelEndModal').classList.remove('active');
    if (state.level >= state.totalLevels) {
        document.getElementById('gameEndModal').classList.add('active');
    } else {
        state.level++; generateLevel();
    }
}

function restartLevel() {
    if (running) return;
    grid = initialGrid.map(row => [...row]);
    actionPoints = initialAP;
    undoStack = [];
    elapsedMs = 0; // Reset timer when restarting level

    resetAnimationState();
    updateHUD();
    drawGrid();
    drawHero();
    resumeTimer();
}

function generateRandomMap() {
    if (running) return;
    generateLevel();
}

function resetAnimationState() {
    if (animFrame) cancelAnimationFrame(animFrame);
    running = false;
    dfsPath = [];
    cellStates = Array.from({ length: rows }, () => Array(cols).fill('unvisited'));
    heroPx = { x: startPos.c * cellSize + cellSize / 2, y: startPos.r * cellSize + cellSize / 2 };
    document.getElementById('btnUndo').disabled = (undoStack.length === 0);
}

function generateLevel() {
    const sizes = [{ r: 11, c: 15 }, { r: 15, c: 19 }, { r: 19, c: 23 }, { r: 23, c: 27 }, { r: 27, c: 31 }];
    const cfg = sizes[Math.min(state.level - 1, 4)];
    rows = cfg.r; cols = cfg.c;

    const gameArea = document.querySelector('.game-area');
    const availW = gameArea.clientWidth - 20;
    const availH = gameArea.clientHeight - 20;
    cellSize = Math.floor(Math.min(availW / cols, availH / rows));
    cellSize = Math.max(16, Math.min(cellSize, 40));
    canvas.width = cols * cellSize; canvas.height = rows * cellSize;

    // 1. Tạo Mê Cung Hoàn Hảo 
    grid = Array.from({ length: rows }, () => Array(cols).fill(CELL.WALL));
    let stack = [{ r: 1, c: 1 }];
    grid[1][1] = CELL.FLOOR;
    const dirs = [[-2, 0], [2, 0], [0, -2], [0, 2]];

    while (stack.length > 0) {
        let curr = stack[stack.length - 1];
        let unvisited = [];
        for (let [dr, dc] of dirs) {
            let nr = curr.r + dr, nc = curr.c + dc;
            if (nr > 0 && nr < rows - 1 && nc > 0 && nc < cols - 1 && grid[nr][nc] === CELL.WALL) {
                unvisited.push({ r: nr, c: nc, wr: curr.r + dr / 2, wc: curr.c + dc / 2 });
            }
        }
        if (unvisited.length > 0) {
            let next = unvisited[Math.floor(Math.random() * unvisited.length)];
            grid[next.wr][next.wc] = CELL.FLOOR;
            grid[next.r][next.c] = CELL.FLOOR;
            stack.push({ r: next.r, c: next.c });
        } else {
            stack.pop();
        }
    }

    startPos = { r: 1, c: 1 };
    exitPos = { r: rows - 2, c: cols - 2 };
    grid[startPos.r][startPos.c] = CELL.START;
    grid[exitPos.r][exitPos.c] = CELL.EXIT;

    // 2. Rải block chắn trên đường đi ĐÚNG
    let truePath = findUniquePath();
    let pathCells = truePath.slice(1, -1);
    pathCells.sort(() => Math.random() - 0.5);

    let requiredBlocks = state.level * 2 + 1;
    let blocksOnTruePath = pathCells.slice(0, Math.min(requiredBlocks, pathCells.length));
    blocksOnTruePath.forEach(p => grid[p.r][p.c] = CELL.BLOCK);

    // 3. Rải Block giả CHỈ Ở TẬN CÙNG CÁC NGÕ CỤT
    let trueDeadEnds = [];
    for (let r = 1; r < rows - 1; r++) {
        for (let c = 1; c < cols - 1; c++) {
            if (grid[r][c] === CELL.FLOOR && !truePath.some(p => p.r === r && p.c === c)) {
                let wallsAround = 0;
                if (grid[r - 1][c] === CELL.WALL) wallsAround++;
                if (grid[r + 1][c] === CELL.WALL) wallsAround++;
                if (grid[r][c - 1] === CELL.WALL) wallsAround++;
                if (grid[r][c + 1] === CELL.WALL) wallsAround++;
                if (wallsAround >= 3) trueDeadEnds.push({ r, c });
            }
        }
    }
    trueDeadEnds.sort(() => Math.random() - 0.5);
    let fakeBlocks = state.level * 2;
    trueDeadEnds.slice(0, fakeBlocks).forEach(p => grid[p.r][p.c] = CELL.BLOCK);

    actionPoints = blocksOnTruePath.length;
    initialAP = actionPoints;
    initialGrid = grid.map(row => [...row]);

    undoStack = [];
    elapsedMs = 0;

    resetAnimationState();
    updateHUD(); drawGrid(); drawHero();
    resumeTimer();
}

function findUniquePath() {
    let queue = [{ r: startPos.r, c: startPos.c, path: [] }];
    let visited = Array.from({ length: rows }, () => Array(cols).fill(false));
    visited[startPos.r][startPos.c] = true;

    while (queue.length > 0) {
        let curr = queue.shift();
        let currPath = [...curr.path, { r: curr.r, c: curr.c }];

        if (curr.r === exitPos.r && curr.c === exitPos.c) return currPath;

        for (let [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
            let nr = curr.r + dr, nc = curr.c + dc;
            if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && !visited[nr][nc] && grid[nr][nc] !== CELL.WALL) {
                visited[nr][nc] = true;
                queue.push({ r: nr, c: nc, path: currPath });
            }
        }
    }
    return [];
}

// ============================================================
// HUD & TIMER LOGIC
// ============================================================
function updateHUD() {
    document.getElementById('hudLevel').textContent = `Màn ${state.level} / ${state.totalLevels}`;
    document.getElementById('hudActions').textContent = `LƯỢT PHÁ: ${actionPoints}`;
    document.getElementById('btnUndo').disabled = (undoStack.length === 0 || running);
}

function resumeTimer() {
    if (timerRaf) cancelAnimationFrame(timerRaf);
    lastTime = Date.now();
    timerActive = true;
    timerRaf = requestAnimationFrame(updateTimerUI);
}

function stopTimer() {
    timerActive = false;
}

function updateTimerUI() {
    if (!timerActive) return;
    const now = Date.now();
    elapsedMs += (now - lastTime);
    lastTime = now;

    let remaining = Math.max(0, MAX_TIME_MS - elapsedMs);
    let pct = (remaining / MAX_TIME_MS) * 100;

    const fill = document.getElementById('timerFill');
    fill.style.width = pct + '%';

    if (elapsedMs <= 10000) fill.style.backgroundColor = '#10B981'; // Xanh lá (5 sao)
    else if (elapsedMs <= 20000) fill.style.backgroundColor = '#84CC16'; // Xanh nõn (4 sao)
    else if (elapsedMs <= 30000) fill.style.backgroundColor = '#EAB308'; // Vàng (3 sao)
    else if (elapsedMs <= 40000) fill.style.backgroundColor = '#F97316'; // Cam (2 sao)
    else fill.style.backgroundColor = '#EF4444'; // Đỏ (1 sao / 0 sao)

    if (remaining > 0) {
        timerRaf = requestAnimationFrame(updateTimerUI);
    } else {
        fill.style.width = '0%';
    }
}

function calculateStars() {
    if (elapsedMs <= 10000) return 5;
    if (elapsedMs <= 20000) return 4;
    if (elapsedMs <= 30000) return 3;
    if (elapsedMs <= 40000) return 2;
    if (elapsedMs <= 50000) return 1;
    return 0;
}

function showLevelEndModal(starsGot) {
    document.getElementById('levelEndStars').textContent = '⭐'.repeat(starsGot) + '⚫'.repeat(5 - starsGot);
    document.getElementById('levelEndTitle').textContent =
        starsGot === 5 ? '🏆 Tốc Độ Ánh Sáng!' :
            starsGot >= 3 ? '⭐ Xuất Sắc!' :
                starsGot >= 1 ? '✅ Hoàn Thành!' : '📜 Chậm Mà Chắc!';

    const timeUsed = (elapsedMs / 1000).toFixed(1);

    document.getElementById('levelEndScore').innerHTML = `
    <div class="score-row"><span>Thời gian giải</span><span>${timeUsed} giây</span></div>
    <div class="score-row"><span>Lượt phá còn dư</span><span>${actionPoints}</span></div>
    <div class="score-total"><span>Ngôi sao đạt được</span><span>${starsGot} ⭐</span></div>
  `;
    document.getElementById('levelEndModal').classList.add('active');
}

// ============================================================
// INTERACTION & UNDO
// ============================================================
function getCell(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const c = Math.floor((clientX - rect.left) / cellSize);
    const r = Math.floor((clientY - rect.top) / cellSize);
    if (r < 0 || r >= rows || c < 0 || c >= cols) return null;
    return { r, c };
}

let lastCellKey = null;
let lastWarning = 0;

function saveStateForUndo() {
    undoStack.push({
        grid: grid.map(row => [...row]),
        ap: actionPoints
    });
}

function undoAction() {
    if (running || undoStack.length === 0) return;
    const prevState = undoStack.pop();
    grid = prevState.grid;
    actionPoints = prevState.ap;
    updateHUD();
    drawGrid();
    drawHero();
}

function applyErase(r, c) {
    if (running) return;
    const now = Date.now();
    if (grid[r][c] === CELL.BLOCK) {
        if (actionPoints > 0) {
            if (!hasSavedStateThisDrag) {
                saveStateForUndo();
                hasSavedStateThisDrag = true;
            }
            grid[r][c] = CELL.FLOOR;
            actionPoints--;
            updateHUD(); drawGrid(); drawHero();
        } else if (now - lastWarning > 1000) {
            showNotif('Bạn đã hết Lượt Phá! Hãy chơi lại màn hoặc Hoàn Tác.');
            lastWarning = now;
        }
    } else if (grid[r][c] === CELL.WALL && now - lastWarning > 1000) {
        showNotif('Tường gốc (màu đen) không thể bị phá!');
        lastWarning = now;
    }
}

function handlePointerDown(clientX, clientY) {
    if (running) return;
    isDragging = true;
    hasSavedStateThisDrag = false;
    const c = getCell(clientX, clientY);
    if (c) { lastCellKey = `${c.r},${c.c}`; applyErase(c.r, c.c); }
}

function handlePointerMove(clientX, clientY) {
    if (!isDragging || running) return;
    const c = getCell(clientX, clientY);
    if (c) { const k = `${c.r},${c.c}`; if (k !== lastCellKey) { lastCellKey = k; applyErase(c.r, c.c); } }
}

canvas.addEventListener('mousedown', e => handlePointerDown(e.clientX, e.clientY));
canvas.addEventListener('mousemove', e => handlePointerMove(e.clientX, e.clientY));
window.addEventListener('mouseup', () => { isDragging = false; lastCellKey = null; });

canvas.addEventListener('touchstart', e => { e.preventDefault(); handlePointerDown(e.touches[0].clientX, e.touches[0].clientY); }, { passive: false });
canvas.addEventListener('touchmove', e => { e.preventDefault(); handlePointerMove(e.touches[0].clientX, e.touches[0].clientY); }, { passive: false });
window.addEventListener('touchend', () => { isDragging = false; lastCellKey = null; });

// ============================================================
// DFS ALGORITHM WITH BACKTRACKING
// ============================================================
function runDFS() {
    if (running) return;
    running = true;
    stopTimer(); // Dừng thời gian khi DFS bắt đầu chạy
    updateHUD(); // Vô hiệu hóa nút Undo

    dfsPath = [];
    let visitedDFS = Array.from({ length: rows }, () => Array(cols).fill(false));
    let foundExit = false;

    // Thuật toán đệ quy DFS
    function explore(r, c, pr, pc) {
        if (foundExit) return;
        if (r < 0 || r >= rows || c < 0 || c >= cols || visitedDFS[r][c] || grid[r][c] === CELL.WALL || grid[r][c] === CELL.BLOCK) {
            return;
        }

        visitedDFS[r][c] = true;
        dfsPath.push({ r, c, action: 'forward' });

        if (grid[r][c] === CELL.EXIT) {
            foundExit = true; return;
        }

        for (let [dr, dc] of [[-1, 0], [0, 1], [1, 0], [0, -1]]) {
            explore(r + dr, c + dc, r, c);
            if (foundExit) return;
        }

        // Quay lui khi đụng ngõ cụt
        if (pr !== null && pc !== null) {
            dfsPath.push({ r: pr, c: pc, action: 'backtrack', backFromR: r, backFromC: c });
        }
    }

    explore(startPos.r, startPos.c, null, null);

    if (!foundExit) {
        showNotif('Vẫn còn khối đá cản đường đi duy nhất!');
    }

    // Chạy Animation
    let pathIdx = 0;
    function animate() {
        if (pathIdx >= dfsPath.length) {
            running = false;
            updateHUD(); // Kích hoạt lại nút Undo nếu cần
            if (foundExit) {
                setTimeout(() => showLevelEndModal(calculateStars()), 500);
            } else {
                resumeTimer(); // Nếu giải sai, tiếp tục đếm thời gian
            }
            return;
        }

        const step = dfsPath[pathIdx];
        const targetX = step.c * cellSize + cellSize / 2;
        const targetY = step.r * cellSize + cellSize / 2;
        const actualSpeed = BASE_SPEED * speedMultiplier;

        const dx = targetX - heroPx.x;
        const dy = targetY - heroPx.y;
        const dist = Math.sqrt(dx * dx + dy * dy);

        if (dist <= actualSpeed) {
            heroPx.x = targetX; heroPx.y = targetY;

            if (step.action === 'forward') {
                cellStates[step.r][step.c] = 'active';
            } else if (step.action === 'backtrack') {
                cellStates[step.backFromR][step.backFromC] = 'deadend';
            }

            pathIdx++;
        } else {
            heroPx.x += (dx / dist) * actualSpeed;
            heroPx.y += (dy / dist) * actualSpeed;
        }

        drawGrid(); drawHero();
        animFrame = requestAnimationFrame(animate);
    }

    animFrame = requestAnimationFrame(animate);
}

// ============================================================
// RENDERING & NEW LIGHTER COLORS
// ============================================================
const COLORS = {
    floor: '#F8FAFC',       // Nền sáng cho mê cung dễ nhìn
    wall: '#1E293B',        // Tường gốc màu Đen/Xám Đậm
    wallTop: '#334155',
    block: '#EF4444',       // Khối đá nổi bật màu Đỏ
    blockTop: '#F87171',
    start: '#10B981',
    exit: '#3B82F6',
    grid: '#CBD5E1',        // Lưới màu xám nhạt
    pathActive: 'rgba(56, 189, 248, 0.4)',
    pathDeadend: 'rgba(244, 63, 94, 0.4)',
};

function drawGrid() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const x = c * cellSize, y = r * cellSize, cell = grid[r][c];

            ctx.fillStyle = COLORS.floor;
            ctx.fillRect(x, y, cellSize, cellSize);

            if (cellStates[r][c] === 'active') {
                ctx.fillStyle = COLORS.pathActive; ctx.fillRect(x, y, cellSize, cellSize);
            } else if (cellStates[r][c] === 'deadend') {
                ctx.fillStyle = COLORS.pathDeadend; ctx.fillRect(x, y, cellSize, cellSize);
            }

            ctx.strokeStyle = COLORS.grid; ctx.lineWidth = 0.5; ctx.strokeRect(x, y, cellSize, cellSize);

            if (cell === CELL.WALL || cell === CELL.BLOCK) {
                const isBlock = cell === CELL.BLOCK;
                ctx.fillStyle = isBlock ? COLORS.block : COLORS.wall;
                ctx.fillRect(x, y, cellSize, cellSize);

                ctx.fillStyle = isBlock ? COLORS.blockTop : COLORS.wallTop;
                ctx.fillRect(x, y, cellSize, 4);

                ctx.fillStyle = 'rgba(0,0,0,0.2)';
                ctx.fillRect(x, y + cellSize - 3, cellSize, 3);
                ctx.fillRect(x + cellSize - 3, y, 3, cellSize);

                if (isBlock) {
                    ctx.fillStyle = 'rgba(255,255,255,0.15)';
                    ctx.fillRect(x + 4, y + 8, cellSize - 8, 2);
                    ctx.fillRect(x + 4, y + 14, cellSize - 12, 2);
                }
            }

            const cx = x + cellSize / 2, cy = y + cellSize / 2, fs = Math.floor(cellSize * 0.55);
            ctx.font = `${fs}px Arial, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            if (cell === CELL.START) {
                ctx.fillStyle = COLORS.start; ctx.fillRect(x + 1, y + 1, cellSize - 2, cellSize - 2); ctx.fillText('🚪', cx, cy);
            } else if (cell === CELL.EXIT) {
                ctx.fillStyle = COLORS.exit; ctx.fillRect(x + 1, y + 1, cellSize - 2, cellSize - 2); ctx.fillText('🏁', cx, cy);
            }
        }
    }
}

function drawHero() {
    if (heroPx.x === 0) return;
    const fs = Math.floor(cellSize * 0.65);
    ctx.font = `${fs}px Arial, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.shadowColor = '#38BDF8'; ctx.shadowBlur = 12;
    ctx.fillText('🧙', heroPx.x, heroPx.y);
    ctx.shadowBlur = 0;
}