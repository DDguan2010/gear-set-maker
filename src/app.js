const canvas = document.querySelector("#board");
const ctx = canvas.getContext("2d");
const toolButtons = [...document.querySelectorAll(".tool-button")];
const statusText = document.querySelector("#statusText");
const networkStats = document.querySelector("#networkStats");
const inspector = document.querySelector("#inspector");
const toast = document.querySelector("#toast");
const clearButton = document.querySelector("#clearButton");
const fitViewButton = document.querySelector("#fitViewButton");
const modal = document.querySelector("#modal");
const modalForm = document.querySelector("#modalForm");
const modalTitle = document.querySelector("#modalTitle");
const modalBody = document.querySelector("#modalBody");
const modalCloseButton = document.querySelector("#modalCloseButton");
const modalCancelButton = document.querySelector("#modalCancelButton");

const storageKey = "gear-set-maker-state-v1";
const toothPitch = 2.35;
const minGearRadius = 18;
const maxGearRadius = 148;

const state = {
  points: [],
  gears: [],
  links: [],
  selected: null,
  tool: "select",
  pending: null,
  driver: null,
  view: { x: 0, y: 0, scale: 1 },
  nextIds: { point: 1, gear: 1, link: 1 },
  mouse: { x: 0, y: 0, worldX: 0, worldY: 0 },
};

let dpr = 1;
let drag = null;
let toastTimer = null;
let lastFrame = performance.now();
let running = true;

const toolCopy = {
  select: "选择/编辑",
  point: "点击网格设置点",
  gear: "选择一个点设置齿轮",
  mesh: "选择第一个直连齿轮",
  chain: "选择第一个链条齿轮",
  ratio: "选择第一个齿轮",
};

function loadState() {
  const raw = localStorage.getItem(storageKey);
  if (!raw) return;
  try {
    const saved = JSON.parse(raw);
    state.points = Array.isArray(saved.points) ? saved.points : [];
    state.gears = Array.isArray(saved.gears) ? saved.gears : [];
    state.links = Array.isArray(saved.links) ? saved.links : [];
    state.driver = saved.driver || null;
    state.view = saved.view || state.view;
    state.nextIds = saved.nextIds || state.nextIds;
  } catch {
    localStorage.removeItem(storageKey);
  }
}

function saveState() {
  localStorage.setItem(
    storageKey,
    JSON.stringify({
      points: state.points,
      gears: state.gears,
      links: state.links,
      driver: state.driver,
      view: state.view,
      nextIds: state.nextIds,
    }),
  );
}

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  dpr = Math.max(1, window.devicePixelRatio || 1);
  canvas.width = Math.floor(rect.width * dpr);
  canvas.height = Math.floor(rect.height * dpr);
  canvas.style.width = `${rect.width}px`;
  canvas.style.height = `${rect.height}px`;
}

function pointById(id) {
  return state.points.find((point) => point.id === id);
}

function gearById(id) {
  return state.gears.find((gear) => gear.id === id);
}

function linkById(id) {
  return state.links.find((link) => link.id === id);
}

function gearsAtPoint(pointId) {
  return state.gears.filter((gear) => gear.pointId === pointId);
}

function linksForGear(gearId) {
  return state.links.filter((link) => link.a === gearId || link.b === gearId);
}

function gearRadius(teeth) {
  return Math.max(minGearRadius, Math.min(maxGearRadius, teeth * toothPitch));
}

function worldToScreen(x, y) {
  return {
    x: (x + state.view.x) * state.view.scale,
    y: (y + state.view.y) * state.view.scale,
  };
}

function screenToWorld(x, y) {
  return {
    x: x / state.view.scale - state.view.x,
    y: y / state.view.scale - state.view.y,
  };
}

function selectedIs(type, id) {
  return state.selected?.type === type && state.selected?.id === id;
}

function setTool(tool) {
  state.tool = tool;
  state.pending = null;
  toolButtons.forEach((button) => {
    button.classList.toggle("active", button.dataset.tool === tool);
  });
  setStatus(toolCopy[tool] || "选择/编辑");
}

function setStatus(text) {
  statusText.textContent = text;
}

function setSelected(selection) {
  state.selected = selection;
  renderInspector();
}

function clearSelection() {
  setSelected(null);
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add("hidden"), 2200);
}

function formatId(prefix, id) {
  return `${prefix}${id}`;
}

function updateStats() {
  networkStats.textContent = `${state.points.length} 点 · ${state.gears.length} 齿轮 · ${state.links.length} 关联`;
}

function addPoint(x, y) {
  const point = {
    id: state.nextIds.point++,
    x: Math.round(x),
    y: Math.round(y),
    name: `P${state.nextIds.point - 1}`,
  };
  state.points.push(point);
  setSelected({ type: "point", id: point.id });
  saveState();
  return point;
}

function addGear(pointId, teeth) {
  const gear = {
    id: state.nextIds.gear++,
    pointId,
    teeth: Math.max(3, Math.round(Number(teeth) || 24)),
    phase: 0,
  };
  state.gears.push(gear);
  setSelected({ type: "gear", id: gear.id });
  saveState();
  return gear;
}

function addLink(type, a, b) {
  if (a === b) {
    showToast("请选择两个不同的齿轮");
    return null;
  }

  const gearA = gearById(a);
  const gearB = gearById(b);
  if (!gearA || !gearB) return null;
  if (gearA.pointId === gearB.pointId) {
    showToast("同一点齿轮已经同轴同步");
    return null;
  }

  const duplicate = state.links.find(
    (link) =>
      (link.a === a && link.b === b) ||
      (link.a === b && link.b === a),
  );
  if (duplicate) {
    duplicate.type = type;
    if (type === "mesh") {
      moveSecondPointToContact(gearA, gearB);
    }
    setSelected({ type: "link", id: duplicate.id });
    saveState();
    return duplicate;
  }

  if (type === "mesh") {
    moveSecondPointToContact(gearA, gearB);
  }

  const link = {
    id: state.nextIds.link++,
    type,
    a,
    b,
  };
  state.links.push(link);
  setSelected({ type: "link", id: link.id });
  saveState();
  return link;
}

function moveSecondPointToContact(gearA, gearB) {
  const pointA = pointById(gearA.pointId);
  const pointB = pointById(gearB.pointId);
  if (!pointA || !pointB || pointA.id === pointB.id) return;

  const needed = gearRadius(gearA.teeth) + gearRadius(gearB.teeth);
  let dx = pointB.x - pointA.x;
  let dy = pointB.y - pointA.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 0.001) {
    dx = 1;
    dy = 0;
  } else {
    dx /= distance;
    dy /= distance;
  }

  pointB.x = Math.round(pointA.x + dx * needed);
  pointB.y = Math.round(pointA.y + dy * needed);
}

function deleteSelection() {
  if (!state.selected) return;

  if (state.selected.type === "point") {
    deletePoint(state.selected.id);
  } else if (state.selected.type === "gear") {
    deleteGear(state.selected.id);
  } else if (state.selected.type === "link") {
    state.links = state.links.filter((link) => link.id !== state.selected.id);
  }

  clearSelection();
  saveState();
}

function deletePoint(pointId) {
  const gearIds = gearsAtPoint(pointId).map((gear) => gear.id);
  state.points = state.points.filter((point) => point.id !== pointId);
  state.gears = state.gears.filter((gear) => gear.pointId !== pointId);
  state.links = state.links.filter(
    (link) => !gearIds.includes(link.a) && !gearIds.includes(link.b),
  );
  if (state.driver?.pointId === pointId) state.driver = null;
}

function deleteGear(gearId) {
  state.gears = state.gears.filter((gear) => gear.id !== gearId);
  state.links = state.links.filter((link) => link.a !== gearId && link.b !== gearId);
}

function relationFactor(fromGear, toGear, linkType) {
  const sign = linkType === "mesh" ? -1 : 1;
  return sign * (fromGear.teeth / toGear.teeth);
}

function buildRotationMap(rootPointId = state.driver?.pointId, rootRpm = state.driver?.rpm || 0) {
  const map = new Map();
  if (!rootPointId || !rootRpm) return map;

  const rootGears = gearsAtPoint(rootPointId);
  const queue = [];
  rootGears.forEach((gear) => {
    map.set(gear.id, rootRpm);
    queue.push(gear.id);
  });

  while (queue.length) {
    const gearId = queue.shift();
    const gear = gearById(gearId);
    if (!gear) continue;
    const rpm = map.get(gearId);

    gearsAtPoint(gear.pointId).forEach((sameShaftGear) => {
      if (!map.has(sameShaftGear.id)) {
        map.set(sameShaftGear.id, rpm);
        queue.push(sameShaftGear.id);
      }
    });

    linksForGear(gearId).forEach((link) => {
      const otherId = link.a === gearId ? link.b : link.a;
      if (map.has(otherId)) return;
      const otherGear = gearById(otherId);
      if (!otherGear) return;
      map.set(otherId, rpm * relationFactor(gear, otherGear, link.type));
      queue.push(otherId);
    });
  }

  return map;
}

function computeRatio(fromGearId, toGearId) {
  const fromGear = gearById(fromGearId);
  const toGear = gearById(toGearId);
  if (!fromGear || !toGear) return null;

  const factors = new Map([[fromGearId, 1]]);
  const queue = [fromGearId];

  while (queue.length) {
    const gearId = queue.shift();
    const gear = gearById(gearId);
    const factor = factors.get(gearId);
    if (!gear) continue;
    if (gearId === toGearId) return factor;

    gearsAtPoint(gear.pointId).forEach((sameShaftGear) => {
      if (!factors.has(sameShaftGear.id)) {
        factors.set(sameShaftGear.id, factor);
        queue.push(sameShaftGear.id);
      }
    });

    linksForGear(gearId).forEach((link) => {
      const otherId = link.a === gearId ? link.b : link.a;
      if (factors.has(otherId)) return;
      const otherGear = gearById(otherId);
      if (!otherGear) return;
      factors.set(otherId, factor * relationFactor(gear, otherGear, link.type));
      queue.push(otherId);
    });
  }

  return null;
}

function gcd(a, b) {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function formatRatio(factor) {
  if (factor === null) return "无连接";
  const sign = factor < 0 ? "-" : "";
  const absFactor = Math.abs(factor);
  const scale = 100000;
  const numerator = Math.round(absFactor * scale);
  const divisor = gcd(numerator, scale);
  const left = numerator / divisor;
  const right = scale / divisor;
  const direction = factor < 0 ? "反向" : "同向";
  return `${sign}${left}:${right} · ${direction}`;
}

function renderInspector() {
  if (!state.selected) {
    inspector.classList.add("hidden");
    inspector.innerHTML = "";
    return;
  }

  const { type, id } = state.selected;
  if (type === "point") {
    renderPointInspector(pointById(id));
  } else if (type === "gear") {
    renderGearInspector(gearById(id));
  } else if (type === "link") {
    renderLinkInspector(linkById(id));
  }
}

function renderPointInspector(point) {
  if (!point) {
    clearSelection();
    return;
  }
  const pointGears = gearsAtPoint(point.id);
  const isDriver = state.driver?.pointId === point.id;
  inspector.classList.remove("hidden");
  inspector.innerHTML = `
    <div class="inspector-inner">
      <header>
        <div>
          <h2>${point.name || formatId("P", point.id)}</h2>
          <div class="subtle">${pointGears.length} 个齿轮</div>
        </div>
        <button class="icon-button" data-action="close" type="button">×</button>
      </header>
      <div class="field-grid">
        <div class="field">
          <label>名称</label>
          <input data-field="point-name" value="${escapeAttribute(point.name || "")}">
        </div>
        <div class="field">
          <label>驱动</label>
          <select data-field="driver-dir">
            <option value="1" ${!isDriver || state.driver.rpm >= 0 ? "selected" : ""}>顺时针</option>
            <option value="-1" ${isDriver && state.driver.rpm < 0 ? "selected" : ""}>逆时针</option>
          </select>
        </div>
        <div class="field">
          <label>X</label>
          <input data-field="point-x" type="number" value="${Math.round(point.x)}">
        </div>
        <div class="field">
          <label>Y</label>
          <input data-field="point-y" type="number" value="${Math.round(point.y)}">
        </div>
        <div class="field full">
          <label>速度 RPM</label>
          <input data-field="driver-rpm" type="number" min="0" step="1" value="${isDriver ? Math.abs(state.driver.rpm) : 30}">
        </div>
      </div>
      <div class="button-row">
        <button class="primary-button" data-action="apply-driver" type="button">设置旋转</button>
        <button class="ghost-button" data-action="clear-driver" type="button">停止</button>
        <button class="ghost-button danger" data-action="delete" type="button">删除</button>
      </div>
    </div>
  `;
}

function renderGearInspector(gear) {
  if (!gear) {
    clearSelection();
    return;
  }
  const point = pointById(gear.pointId);
  const ratioToDriver = state.driver
    ? computeRatio(gearsAtPoint(state.driver.pointId)[0]?.id, gear.id)
    : null;
  inspector.classList.remove("hidden");
  inspector.innerHTML = `
    <div class="inspector-inner">
      <header>
        <div>
          <h2>${formatId("G", gear.id)}</h2>
          <div class="subtle">${point?.name || formatId("P", gear.pointId)} · ${linksForGear(gear.id).length} 个关联</div>
        </div>
        <button class="icon-button" data-action="close" type="button">×</button>
      </header>
      <div class="field-grid">
        <div class="field">
          <label>齿数</label>
          <input data-field="gear-teeth" type="number" min="3" step="1" value="${gear.teeth}">
        </div>
        <div class="field">
          <label>半径</label>
          <input data-derived="gear-radius" readonly value="${Math.round(gearRadius(gear.teeth))}">
        </div>
        <div class="field full">
          <label>驱动比</label>
          <input data-derived="gear-driver-ratio" readonly value="${ratioToDriver === null ? "未连接" : formatRatio(ratioToDriver)}">
        </div>
      </div>
      <div class="button-row">
        <button class="primary-button" data-action="focus-point" type="button">定位点</button>
        <button class="ghost-button danger" data-action="delete" type="button">删除</button>
      </div>
    </div>
  `;
}

function renderLinkInspector(link) {
  if (!link) {
    clearSelection();
    return;
  }
  inspector.classList.remove("hidden");
  inspector.innerHTML = `
    <div class="inspector-inner">
      <header>
        <div>
          <h2>${link.type === "mesh" ? "直接关联" : "链条关联"} ${formatId("L", link.id)}</h2>
          <div class="subtle">${formatId("G", link.a)} ↔ ${formatId("G", link.b)}</div>
        </div>
        <button class="icon-button" data-action="close" type="button">×</button>
      </header>
      <div class="field-grid">
        <div class="field full">
          <label>类型</label>
          <select data-field="link-type">
            <option value="mesh" ${link.type === "mesh" ? "selected" : ""}>直接关联</option>
            <option value="chain" ${link.type === "chain" ? "selected" : ""}>链条关联</option>
          </select>
        </div>
      </div>
      <div class="button-row">
        <button class="primary-button" data-action="touch-link" type="button">调整接触</button>
        <button class="ghost-button danger" data-action="delete" type="button">删除</button>
      </div>
    </div>
  `;
}

function escapeAttribute(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function applyInspectorChange(target) {
  if (!state.selected) return;
  const field = target.dataset.field;
  if (!field || field === "driver-dir" || field === "driver-rpm") return;

  let changed = false;

  if (state.selected.type === "point") {
    const point = pointById(state.selected.id);
    if (!point) return;
    if (field === "point-name") {
      point.name = target.value;
      changed = true;
    }
    if (field === "point-x" || field === "point-y") {
      if (target.value.trim() === "") return;
      const value = Number(target.value);
      if (Number.isFinite(value)) {
        point[field === "point-x" ? "x" : "y"] = value;
        changed = true;
      }
    }
  }

  if (state.selected.type === "gear") {
    const gear = gearById(state.selected.id);
    if (!gear) return;
    if (field === "gear-teeth") {
      if (target.value.trim() === "") return;
      const value = Number(target.value);
      if (!Number.isFinite(value)) return;
      gear.teeth = Math.max(3, Math.round(value));
      adjustMeshLinksForGear(gear.id);
      updateGearInspectorDerivedValues(gear);
      changed = true;
    }
  }

  if (state.selected.type === "link") {
    const link = linkById(state.selected.id);
    if (!link) return;
    if (field === "link-type") {
      link.type = target.value;
      if (link.type === "mesh") {
        const gearA = gearById(link.a);
        const gearB = gearById(link.b);
        if (gearA && gearB) moveSecondPointToContact(gearA, gearB);
      }
      changed = true;
    }
  }

  if (changed) saveState();
}

function updateGearInspectorDerivedValues(gear) {
  const radiusInput = inspector.querySelector('[data-derived="gear-radius"]');
  if (radiusInput) radiusInput.value = Math.round(gearRadius(gear.teeth));

  const ratioInput = inspector.querySelector('[data-derived="gear-driver-ratio"]');
  if (ratioInput) {
    const driverGearId = state.driver ? gearsAtPoint(state.driver.pointId)[0]?.id : null;
    const ratioToDriver = driverGearId ? computeRatio(driverGearId, gear.id) : null;
    ratioInput.value = ratioToDriver === null ? "未连接" : formatRatio(ratioToDriver);
  }
}

function adjustMeshLinksForGear(gearId) {
  linksForGear(gearId)
    .filter((link) => link.type === "mesh")
    .forEach((link) => {
      const gearA = gearById(link.a);
      const gearB = gearById(link.b);
      if (gearA && gearB) moveSecondPointToContact(gearA, gearB);
    });
}

function handleInspectorAction(action) {
  if (!state.selected) return;

  if (action === "close") {
    clearSelection();
    return;
  }

  if (action === "delete") {
    deleteSelection();
    return;
  }

  if (state.selected.type === "point") {
    const point = pointById(state.selected.id);
    if (!point) return;

    if (action === "apply-driver") {
      const rpmInput = inspector.querySelector('[data-field="driver-rpm"]');
      const dirInput = inspector.querySelector('[data-field="driver-dir"]');
      const rpm = Math.max(0, Number(rpmInput?.value) || 0);
      const dir = Number(dirInput?.value) || 1;
      state.driver = rpm ? { pointId: point.id, rpm: rpm * dir } : null;
      saveState();
      renderInspector();
      showToast(rpm ? "旋转已设置" : "旋转已停止");
    }

    if (action === "clear-driver") {
      if (state.driver?.pointId === point.id) state.driver = null;
      saveState();
      renderInspector();
    }
  }

  if (state.selected.type === "gear" && action === "focus-point") {
    const gear = gearById(state.selected.id);
    if (gear) setSelected({ type: "point", id: gear.pointId });
  }

  if (state.selected.type === "link" && action === "touch-link") {
    const link = linkById(state.selected.id);
    const gearA = gearById(link?.a);
    const gearB = gearById(link?.b);
    if (link && gearA && gearB) {
      link.type = "mesh";
      moveSecondPointToContact(gearA, gearB);
      saveState();
      renderInspector();
    }
  }
}

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  const screenX = event.clientX - rect.left;
  const screenY = event.clientY - rect.top;
  const world = screenToWorld(screenX, screenY);
  return { screenX, screenY, x: world.x, y: world.y };
}

async function handleCanvasClick(event) {
  if (event.button !== 0) return;

  const pos = canvasPoint(event);
  state.mouse = { x: pos.x, y: pos.y, worldX: pos.x, worldY: pos.y };

  if (drag?.moved) return;

  if (state.tool === "point") {
    addPoint(pos.x, pos.y);
    showToast("点已设置");
    return;
  }

  if (state.tool === "gear") {
    const point = hitPoint(pos.x, pos.y);
    if (!point) {
      showToast("请选择一个点");
      return;
    }
    const teeth = await askNumber("设置齿轮", "齿数", 24, 3);
    if (teeth !== null) {
      addGear(point.id, teeth);
      showToast("齿轮已设置");
    }
    return;
  }

  if (state.tool === "mesh" || state.tool === "chain") {
    await handleLinkToolClick(pos, state.tool);
    return;
  }

  if (state.tool === "ratio") {
    await handleRatioToolClick(pos);
    return;
  }

  selectFromCanvas(pos);
}

async function handleLinkToolClick(pos, type) {
  const point = hitPoint(pos.x, pos.y);
  if (!point) {
    showToast("请选择一个点");
    return;
  }

  const gear = await chooseGear(point, type === "mesh" ? "选择直连齿轮" : "选择链条齿轮");
  if (!gear) return;

  if (!state.pending) {
    state.pending = { type, gearId: gear.id };
    setStatus(type === "mesh" ? "选择第二个直连齿轮" : "选择第二个链条齿轮");
    setSelected({ type: "gear", id: gear.id });
    return;
  }

  addLink(type, state.pending.gearId, gear.id);
  state.pending = null;
  setStatus(toolCopy[type]);
}

async function handleRatioToolClick(pos) {
  const point = hitPoint(pos.x, pos.y);
  if (!point) {
    showToast("请选择一个点");
    return;
  }

  const gear = await chooseGear(point, "选择齿轮");
  if (!gear) return;

  if (!state.pending) {
    state.pending = { type: "ratio", gearId: gear.id };
    setStatus("选择第二个齿轮");
    setSelected({ type: "gear", id: gear.id });
    return;
  }

  const from = gearById(state.pending.gearId);
  const to = gear;
  const factor = computeRatio(from.id, to.id);
  await showRatio(from, to, factor);
  state.pending = null;
  setStatus(toolCopy.ratio);
}

function selectFromCanvas(pos) {
  const gear = hitGear(pos.x, pos.y);
  if (gear) {
    setSelected({ type: "gear", id: gear.id });
    return;
  }

  const point = hitPoint(pos.x, pos.y);
  if (point) {
    setSelected({ type: "point", id: point.id });
    return;
  }

  const link = hitLink(pos.x, pos.y);
  if (link) {
    setSelected({ type: "link", id: link.id });
    return;
  }

  clearSelection();
}

function hitPoint(x, y) {
  const threshold = 11 / state.view.scale;
  for (let i = state.points.length - 1; i >= 0; i--) {
    const point = state.points[i];
    if (Math.hypot(point.x - x, point.y - y) <= threshold) return point;
  }
  return null;
}

function hitGear(x, y) {
  const candidates = [...state.gears].sort((a, b) => gearRadius(a.teeth) - gearRadius(b.teeth));
  for (let i = candidates.length - 1; i >= 0; i--) {
    const gear = candidates[i];
    const point = pointById(gear.pointId);
    if (!point) continue;
    const radius = gearRadius(gear.teeth);
    const distance = Math.hypot(point.x - x, point.y - y);
    if (distance <= radius + 5 / state.view.scale && distance >= Math.max(0, radius - 18 / state.view.scale)) {
      return gear;
    }
  }
  return null;
}

function hitLink(x, y) {
  const threshold = 8 / state.view.scale;
  for (let i = state.links.length - 1; i >= 0; i--) {
    const link = state.links[i];
    const gearA = gearById(link.a);
    const gearB = gearById(link.b);
    const pointA = pointById(gearA?.pointId);
    const pointB = pointById(gearB?.pointId);
    if (!pointA || !pointB) continue;
    if (distanceToSegment(x, y, pointA.x, pointA.y, pointB.x, pointB.y) < threshold) return link;
  }
  return null;
}

function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  if (!dx && !dy) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function beginDrag(event) {
  if (event.button === 2) {
    event.preventDefault();
  }

  const pos = canvasPoint(event);
  if (event.button === 1 || event.button === 2 || event.altKey || event.spaceKey) {
    drag = { type: "pan", startX: pos.screenX, startY: pos.screenY, viewX: state.view.x, viewY: state.view.y, moved: false };
    return;
  }

  if (state.tool !== "select") return;
  const point = hitPoint(pos.x, pos.y);
  if (point) {
    drag = {
      type: "point",
      pointId: point.id,
      offsetX: point.x - pos.x,
      offsetY: point.y - pos.y,
      moved: false,
    };
    setSelected({ type: "point", id: point.id });
  }
}

function moveDrag(event) {
  const pos = canvasPoint(event);
  state.mouse = { x: pos.x, y: pos.y, worldX: pos.x, worldY: pos.y };
  if (!drag) return;

  if (drag.type === "point") {
    const point = pointById(drag.pointId);
    if (!point) return;
    point.x = Math.round(pos.x + drag.offsetX);
    point.y = Math.round(pos.y + drag.offsetY);
    drag.moved = true;
    renderInspector();
    return;
  }

  if (drag.type === "pan") {
    state.view.x = drag.viewX + (pos.screenX - drag.startX) / state.view.scale;
    state.view.y = drag.viewY + (pos.screenY - drag.startY) / state.view.scale;
    drag.moved = true;
  }
}

function endDrag() {
  if (drag?.moved) saveState();
  setTimeout(() => {
    drag = null;
  }, 0);
}

function handleWheel(event) {
  event.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const screenX = event.clientX - rect.left;
  const screenY = event.clientY - rect.top;
  const before = screenToWorld(screenX, screenY);
  const zoom = event.deltaY < 0 ? 1.08 : 0.925;
  state.view.scale = Math.max(0.35, Math.min(2.8, state.view.scale * zoom));
  const after = screenToWorld(screenX, screenY);
  state.view.x += after.x - before.x;
  state.view.y += after.y - before.y;
  saveState();
}

function fitView() {
  if (!state.points.length) {
    state.view = { x: 0, y: 0, scale: 1 };
    saveState();
    return;
  }

  const rect = canvas.getBoundingClientRect();
  const bounds = state.points.reduce(
    (acc, point) => ({
      minX: Math.min(acc.minX, point.x),
      minY: Math.min(acc.minY, point.y),
      maxX: Math.max(acc.maxX, point.x),
      maxY: Math.max(acc.maxY, point.y),
    }),
    { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
  );
  const padding = 180;
  const width = Math.max(1, bounds.maxX - bounds.minX + padding);
  const height = Math.max(1, bounds.maxY - bounds.minY + padding);
  state.view.scale = Math.max(0.35, Math.min(1.8, Math.min(rect.width / width, rect.height / height)));
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  state.view.x = rect.width / state.view.scale / 2 - centerX;
  state.view.y = rect.height / state.view.scale / 2 - centerY;
  saveState();
}

function clearAll() {
  if (!confirm("清空当前画布？")) return;
  state.points = [];
  state.gears = [];
  state.links = [];
  state.selected = null;
  state.pending = null;
  state.driver = null;
  state.nextIds = { point: 1, gear: 1, link: 1 };
  saveState();
  renderInspector();
}

function draw(now) {
  const elapsed = Math.min(64, now - lastFrame);
  lastFrame = now;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
  drawGrid();

  ctx.save();
  ctx.scale(state.view.scale, state.view.scale);
  ctx.translate(state.view.x, state.view.y);
  drawLinks();
  drawGears(elapsed);
  drawPoints();
  drawPendingGuide();
  ctx.restore();

  updateStats();
  if (running) requestAnimationFrame(draw);
}

function drawGrid() {
  const width = canvas.width / dpr;
  const height = canvas.height / dpr;
  ctx.fillStyle = "#050505";
  ctx.fillRect(0, 0, width, height);

  const grid = 32 * state.view.scale;
  const major = grid * 5;
  const offsetX = (state.view.x * state.view.scale) % grid;
  const offsetY = (state.view.y * state.view.scale) % grid;

  ctx.lineWidth = 1;
  ctx.strokeStyle = "#111";
  ctx.beginPath();
  for (let x = offsetX; x < width; x += grid) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = offsetY; y < height; y += grid) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();

  ctx.strokeStyle = "#1c1c1c";
  ctx.beginPath();
  for (let x = (state.view.x * state.view.scale) % major; x < width; x += major) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = (state.view.y * state.view.scale) % major; y < height; y += major) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
}

function drawLinks() {
  state.links.forEach((link) => {
    const gearA = gearById(link.a);
    const gearB = gearById(link.b);
    const pointA = pointById(gearA?.pointId);
    const pointB = pointById(gearB?.pointId);
    if (!gearA || !gearB || !pointA || !pointB) return;

    if (link.type === "chain") {
      drawChainLink(link, gearA, gearB, pointA, pointB);
    } else {
      drawMeshLink(link, gearA, gearB, pointA, pointB);
    }
  });
}

function drawMeshLink(link, gearA, gearB, pointA, pointB) {
  const selected = selectedIs("link", link.id);
  ctx.save();
  ctx.strokeStyle = selected ? "#fff" : "#868686";
  ctx.lineWidth = selected ? 3 : 1.5;
  ctx.setLineDash([7, 7]);
  ctx.beginPath();
  ctx.moveTo(pointA.x, pointA.y);
  ctx.lineTo(pointB.x, pointB.y);
  ctx.stroke();
  ctx.setLineDash([]);

  const radiusA = gearRadius(gearA.teeth);
  const radiusB = gearRadius(gearB.teeth);
  const angle = Math.atan2(pointB.y - pointA.y, pointB.x - pointA.x);
  const contactX = pointA.x + Math.cos(angle) * radiusA;
  const contactY = pointA.y + Math.sin(angle) * radiusA;
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(contactX, contactY, selected ? 4.5 : 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawChainLink(link, gearA, gearB, pointA, pointB) {
  const selected = selectedIs("link", link.id);
  const r1 = gearRadius(gearA.teeth) + 7;
  const r2 = gearRadius(gearB.teeth) + 7;
  const dx = pointB.x - pointA.x;
  const dy = pointB.y - pointA.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 1) return;

  const baseAngle = Math.atan2(dy, dx);
  const ratio = Math.max(-0.96, Math.min(0.96, (r1 - r2) / distance));
  const alpha = Math.acos(ratio);
  const angles = [baseAngle + alpha, baseAngle - alpha];

  ctx.save();
  ctx.strokeStyle = selected ? "#fff" : "#b8b8b8";
  ctx.lineWidth = selected ? 4 : 2.4;
  ctx.setLineDash([10, 8]);
  angles.forEach((angle) => {
    const p1 = { x: pointA.x + Math.cos(angle) * r1, y: pointA.y + Math.sin(angle) * r1 };
    const p2 = { x: pointB.x + Math.cos(angle) * r2, y: pointB.y + Math.sin(angle) * r2 };
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
  });
  ctx.setLineDash([]);
  ctx.lineWidth = selected ? 1.8 : 1;
  ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.arc(pointA.x, pointA.y, r1, 0, Math.PI * 2);
  ctx.arc(pointB.x, pointB.y, r2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawGears(elapsed) {
  const rotationMap = buildRotationMap();
  const gearFrames = state.gears.map((gear) => {
    const rpm = rotationMap.get(gear.id) || 0;
    gear.phase += (rpm * Math.PI * 2 * elapsed) / 60000;
    return { gear, rpm };
  });

  gearFrames.forEach(({ gear }) => drawGearFill(gear));
  gearFrames.forEach(({ gear }) => drawGear(gear));
  gearFrames.forEach(({ gear, rpm }) => drawGearLabel(gear, rpm));
}

function drawGearMetrics(gear) {
  const radius = gearRadius(gear.teeth);
  const teeth = Math.max(6, Math.min(gear.teeth, 96));
  const rootRadius = Math.max(8, radius - Math.min(8, radius * 0.16));
  return { radius, teeth, rootRadius };
}

function traceGearPath(radius, rootRadius, teeth) {
  ctx.beginPath();
  for (let i = 0; i < teeth * 2; i++) {
    const angle = (i / (teeth * 2)) * Math.PI * 2;
    const r = i % 2 === 0 ? radius : rootRadius;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawGearFill(gear) {
  const point = pointById(gear.pointId);
  if (!point) return;

  const selected = selectedIs("gear", gear.id);
  const { radius, teeth, rootRadius } = drawGearMetrics(gear);

  ctx.save();
  ctx.translate(point.x, point.y);
  ctx.rotate(gear.phase);
  ctx.fillStyle = selected ? "rgba(255, 255, 255, 0.08)" : "rgba(255, 255, 255, 0.025)";
  traceGearPath(radius, rootRadius, teeth);
  ctx.fill();
  ctx.restore();
}

function drawGear(gear) {
  const point = pointById(gear.pointId);
  if (!point) return;

  const selected = selectedIs("gear", gear.id);
  const { radius, teeth, rootRadius } = drawGearMetrics(gear);

  ctx.save();
  ctx.translate(point.x, point.y);
  ctx.rotate(gear.phase);

  ctx.strokeStyle = selected ? "#fff" : "#dcdcdc";
  ctx.lineWidth = selected ? 2.8 : 1.6;
  traceGearPath(radius, rootRadius, teeth);
  ctx.stroke();

  ctx.globalAlpha = selected ? 0.78 : 0.45;
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.arc(0, 0, rootRadius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.strokeStyle = selected ? "#fff" : "#777";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(6, radius * 0.36), 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const angle = (Math.PI / 2) * i;
    ctx.moveTo(Math.cos(angle) * 8, Math.sin(angle) * 8);
    ctx.lineTo(Math.cos(angle) * (radius - 12), Math.sin(angle) * (radius - 12));
  }
  ctx.stroke();

  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(0, 0, selected ? 4.4 : 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawGearLabel(gear, rpm) {
  const point = pointById(gear.pointId);
  if (!point) return;

  const selected = selectedIs("gear", gear.id);
  const { radius } = drawGearMetrics(gear);
  const siblingIndex = Math.max(0, gearsAtPoint(gear.pointId).findIndex((item) => item.id === gear.id));
  const labelAngle = -Math.PI / 4 + (siblingIndex % 8) * (Math.PI / 10);
  const labelDistance = radius + 12 + Math.floor(siblingIndex / 8) * 22;
  const labelX = point.x + Math.cos(labelAngle) * labelDistance;
  const labelY = point.y + Math.sin(labelAngle) * labelDistance;
  drawLabel(
    `${formatId("G", gear.id)} · ${gear.teeth}齿${rpm ? ` · ${Math.round(rpm)}rpm` : ""}`,
    labelX,
    labelY,
    selected,
  );
}

function drawPoints() {
  state.points.forEach((point) => {
    const selected = selectedIs("point", point.id);
    const isDriver = state.driver?.pointId === point.id;

    ctx.save();
    ctx.fillStyle = selected || isDriver ? "#fff" : "#111";
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = selected ? 2.4 : 1.6;
    ctx.beginPath();
    ctx.arc(point.x, point.y, selected ? 7 : 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (isDriver) {
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(point.x, point.y, 15, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();

    drawLabel(point.name || formatId("P", point.id), point.x + 10, point.y + 12, selected);
  });
}

function drawLabel(text, x, y, strong = false) {
  ctx.save();
  ctx.font = `${12 / state.view.scale}px Inter, Microsoft YaHei, sans-serif`;
  ctx.textBaseline = "middle";
  const paddingX = 6 / state.view.scale;
  const paddingY = 4 / state.view.scale;
  const metrics = ctx.measureText(text);
  const width = metrics.width + paddingX * 2;
  const height = 20 / state.view.scale;
  ctx.fillStyle = strong ? "rgba(255,255,255,0.94)" : "rgba(5,5,5,0.78)";
  ctx.strokeStyle = "rgba(255,255,255,0.18)";
  ctx.lineWidth = 1 / state.view.scale;
  roundRect(ctx, x, y - height / 2, width, height, 6 / state.view.scale);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = strong ? "#050505" : "#e8e8e8";
  ctx.fillText(text, x + paddingX, y + paddingY - 1 / state.view.scale);
  ctx.restore();
}

function roundRect(context, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + width, y, x + width, y + height, r);
  context.arcTo(x + width, y + height, x, y + height, r);
  context.arcTo(x, y + height, x, y, r);
  context.arcTo(x, y, x + width, y, r);
  context.closePath();
}

function drawPendingGuide() {
  if (!state.pending || (state.pending.type !== "mesh" && state.pending.type !== "chain")) return;
  const gear = gearById(state.pending.gearId);
  const point = pointById(gear?.pointId);
  if (!gear || !point) return;
  ctx.save();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1.2 / state.view.scale;
  ctx.setLineDash([8 / state.view.scale, 8 / state.view.scale]);
  ctx.beginPath();
  ctx.moveTo(point.x, point.y);
  ctx.lineTo(state.mouse.worldX, state.mouse.worldY);
  ctx.stroke();
  ctx.restore();
}

function askNumber(title, label, value, min = 0) {
  return openModal({
    title,
    body: `
      <div class="field">
        <label>${label}</label>
        <input id="modalNumberInput" type="number" min="${min}" step="1" value="${value}" autofocus>
      </div>
    `,
    onOk: () => {
      const input = modalBody.querySelector("#modalNumberInput");
      const number = Number(input.value);
      return Number.isFinite(number) && number >= min ? number : null;
    },
  });
}

function chooseGear(point, title) {
  const pointGears = gearsAtPoint(point.id);
  if (!pointGears.length) {
    showToast("这个点还没有齿轮");
    return Promise.resolve(null);
  }

  const choices = pointGears
    .map(
      (gear, index) => `
        <label class="choice-item">
          <input type="radio" name="gearChoice" value="${gear.id}" ${index === 0 ? "checked" : ""}>
          <span>${formatId("G", gear.id)} · ${gear.teeth}齿 · ${Math.round(gearRadius(gear.teeth))}半径</span>
        </label>
      `,
    )
    .join("");

  return openModal({
    title,
    body: `<div class="choice-list">${choices}</div>`,
    onOk: () => {
      const checked = modalBody.querySelector('input[name="gearChoice"]:checked');
      return checked ? gearById(Number(checked.value)) : null;
    },
  });
}

function showRatio(from, to, factor) {
  const decimal = factor === null ? "未连接" : factor.toFixed(5);
  const text = factor === null ? "两个齿轮不在同一传动网络" : formatRatio(factor);
  return openModal({
    title: "传动比",
    body: `
      <div class="ratio-result">
        <div class="subtle">${formatId("G", from.id)} → ${formatId("G", to.id)}</div>
        <div class="ratio-value">${text}</div>
        <div class="subtle">输出 / 输入 = ${decimal}</div>
      </div>
    `,
    onOk: () => true,
  });
}

function openModal({ title, body, onOk }) {
  return new Promise((resolve) => {
    modal.returnValue = "";
    modalTitle.textContent = title;
    modalBody.innerHTML = body;

    const finish = (value) => {
      modal.removeEventListener("close", handleClose);
      resolve(value);
    };

    const handleClose = () => {
      if (modal.returnValue !== "ok") {
        finish(null);
        return;
      }
      finish(onOk ? onOk() : true);
    };

    modal.addEventListener("close", handleClose);
    modal.showModal();
    requestAnimationFrame(() => {
      const focusable = modalBody.querySelector("input, select, button");
      focusable?.focus();
      if (focusable?.select) focusable.select();
    });
  });
}

modalCloseButton.addEventListener("click", () => {
  if (modal.open) modal.close("cancel");
});

modalCancelButton.addEventListener("click", () => {
  if (modal.open) modal.close("cancel");
});

toolButtons.forEach((button) => {
  button.addEventListener("click", () => setTool(button.dataset.tool));
});

canvas.addEventListener("click", handleCanvasClick);
canvas.addEventListener("mousedown", beginDrag);
canvas.addEventListener("mousemove", moveDrag);
canvas.addEventListener("mouseup", endDrag);
canvas.addEventListener("mouseleave", endDrag);
canvas.addEventListener("wheel", handleWheel, { passive: false });
canvas.addEventListener("contextmenu", (event) => event.preventDefault());

inspector.addEventListener("input", (event) => {
  if (event.target.matches("[data-field]")) applyInspectorChange(event.target);
});

inspector.addEventListener("change", (event) => {
  if (event.target.matches("[data-field]")) applyInspectorChange(event.target);
});

inspector.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (button) handleInspectorAction(button.dataset.action);
});

clearButton.addEventListener("click", clearAll);
fitViewButton.addEventListener("click", fitView);

window.addEventListener("resize", resizeCanvas);
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    setTool("select");
    state.pending = null;
  }
  if (event.key === "Delete" || event.key === "Backspace") {
    if (!["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName || "")) {
      deleteSelection();
    }
  }
});

loadState();
resizeCanvas();
setTool("select");
renderInspector();
requestAnimationFrame(draw);
