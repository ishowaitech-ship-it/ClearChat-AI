
// GloopNext frontend: local chat history + server-verified owner access.
const $ = id => document.getElementById(id);
const CONFIG = window.CLEARCHAT_CONFIG || {};
const API_BASE = (CONFIG.API_BASE_URL || "").replace(/\/$/, "");
const PLAN_LIMITS = {
  free: { image: 30, video: 10, browser: 10, code: 50, music: 20 },
  go: { image: 50, video: 20, browser: 50, code: 100, music: 30 },
  plus: { image: 70, video: 50, browser: 70, code: 150, music: 40 },
  pro: { image: 100, video: 100, browser: 150, code: 200, music: 100 },
  ultra: { image: Infinity, video: Infinity, browser: Infinity, code: Infinity, music: Infinity }
};

const PLAN_PRICES = {
  free: 0,
  go: 3,
  plus: 10,
  pro: 30,
  ultra: 50
};

const STORAGE_KEYS = {
  chats: "gloopnext_chats",
  activeChat: "gloopnext_active_chat",
  plan: "gloopnext_plan",
  usage: "gloopnext_usage",
  theme: "gloopnext_theme",
  language: "gloopnext_language",
  projects: "gloopnext_projects"
};

let chats = [];
let activeChatId = null;
let activeChatController = null;
let currentPlan = "free";
let usage = {};
let projects = [];
let currentUser = null;
let ownerSession = false;
let supabaseClient = null;
let isGenerating = false;
let pendingFiles = [];
let displayName = localStorage.getItem("gloopnext_display_name") || "";
let secretTalkJobs = [];
let selectedSecretTalkJobId = null;
let secretTalkPollTimer = null;
const SECRET_TALK_STORAGE_KEY = "gloopnext_secret_talk_jobs_v1";

function loadStorage() {
  try {
    chats = JSON.parse(localStorage.getItem(STORAGE_KEYS.chats) || "[]");
    projects = JSON.parse(localStorage.getItem(STORAGE_KEYS.projects) || "[]");
    usage = JSON.parse(localStorage.getItem(STORAGE_KEYS.usage) || "{}");
    currentPlan = localStorage.getItem(STORAGE_KEYS.plan) || "free";
    activeChatId = localStorage.getItem(STORAGE_KEYS.activeChat);

    if (!Array.isArray(chats)) chats = [];
    if (!Array.isArray(projects)) projects = [];
    if (!usage || typeof usage !== "object") usage = {};
  } catch {
    chats = [];
    projects = [];
    usage = {};
    currentPlan = "free";
  }
}

function saveChats() {
  localStorage.setItem(STORAGE_KEYS.chats, JSON.stringify(chats));
}

function saveProjects() {
  localStorage.setItem(STORAGE_KEYS.projects, JSON.stringify(projects));
}

function saveUsage() {
  localStorage.setItem(STORAGE_KEYS.usage, JSON.stringify(usage));
}

function savePlan() {
  localStorage.setItem(STORAGE_KEYS.plan, currentPlan);
}

function getActiveChat() {
  return chats.find(chat => chat.id === activeChatId);
}

function createChat(title = "New chat", temporary = false) {
  const chat = {
    id: crypto.randomUUID(),
    title,
    messages: [],
    temporary,
    pinned: false,
    createdAt: Date.now()
  };

  chats.unshift(chat);
  activeChatId = chat.id;

  if (!temporary) {
    saveChats();
    localStorage.setItem(STORAGE_KEYS.activeChat, activeChatId);
  }

  renderAll();
  return chat;
}

function selectChat(id) {
  if (!chats.some(chat => chat.id === id)) return;
  activeChatId = id;
  localStorage.setItem(STORAGE_KEYS.activeChat, id);
  renderAll();
  showChatView();
}

function deleteChat(id) {
  chats = chats.filter(chat => chat.id !== id);

  if (activeChatId === id) {
    activeChatId = chats[0]?.id || null;
  }

  saveChats();
  localStorage.setItem(STORAGE_KEYS.activeChat, activeChatId || "");
  renderAll();
}

let pendingRenameChatId = null;
let pendingDeleteChatId = null;
let openChatMenuId = null;

function closeChatMenus() {
  openChatMenuId = null;
  document.querySelectorAll(".chat-menu").forEach(menu => menu.classList.add("hidden"));
  document.querySelectorAll(".history-more[aria-expanded='true']").forEach(button => button.setAttribute("aria-expanded", "false"));
}

function toggleChatMenu(id, button) {
  const row = button.closest(".history-row");
  const menu = row?.querySelector(".chat-menu");
  if (!menu) return;
  const wasOpen = openChatMenuId === id && !menu.classList.contains("hidden");
  closeChatMenus();
  if (!wasOpen) {
    openChatMenuId = id;
    menu.classList.remove("hidden");
    button.setAttribute("aria-expanded", "true");
  }
}

function openRenameChat(id) {
  const chat = chats.find(item => item.id === id);
  if (!chat) return;
  closeChatMenus();
  pendingRenameChatId = id;
  const input = $("renameChatInput");
  if (input) input.value = chat.title;
  $("renameChatModal")?.classList.remove("hidden");
  setTimeout(() => { input?.focus(); input?.select(); }, 0);
}

function saveRenamedChat() {
  const chat = chats.find(item => item.id === pendingRenameChatId);
  const name = $("renameChatInput")?.value.trim();
  if (!chat || !name) { toast("Enter a chat name first."); return; }
  chat.title = name.slice(0, 80);
  saveChats();
  pendingRenameChatId = null;
  $("renameChatModal")?.classList.add("hidden");
  renderAll();
  toast("Chat renamed.");
}

function openDeleteChat(id) {
  const chat = chats.find(item => item.id === id);
  if (!chat) return;
  closeChatMenus();
  pendingDeleteChatId = id;
  const label = $("deleteChatName");
  if (label) label.textContent = chat.title;
  $("deleteChatModal")?.classList.remove("hidden");
}

function confirmDeleteChat() {
  if (!pendingDeleteChatId) return;
  const id = pendingDeleteChatId;
  pendingDeleteChatId = null;
  $("deleteChatModal")?.classList.add("hidden");
  deleteChat(id);
  toast("Chat deleted.");
}

function togglePin(id) {
  const chat = chats.find(item => item.id === id);
  if (!chat) return;

  chat.pinned = !chat.pinned;
  saveChats();
  renderAll();
}

function addMessage(content, role = "assistant") {
  const chat = getActiveChat();
  if (!chat) return;

  chat.messages.push({
    role,
    content,
    timestamp: Date.now()
  });

  if (role === "user" && chat.messages.length === 1) {
    chat.title = content.slice(0, 35);
  }

  if (!chat.temporary) saveChats();
  renderMessages();
  renderChatHistory();
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function formatMessage(text) {
  let result = escapeHTML(text);

  result = result.replace(/```([\s\S]*?)```/g, (_, code) =>
    `<pre><code>${code}</code></pre>`
  );

  result = result.replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");
  result = result.replace(/\*(.*?)\*/g, "<em>$1</em>");
  result = result.replace(/`([^`]+)`/g, "<code>$1</code>");
  result = result.replace(/\n/g, "<br>");

  return result;
}


function renderMessages() {
  const container = $("messages");
  if (!container) return;

  const chat = getActiveChat();

  if (!chat) {
    container.innerHTML = "";
    return;
  }

  container.innerHTML = chat.messages.map(message => `
    <div class="message ${message.role}">
      <div class="message-content">${formatMessage(message.content)}</div>
    </div>
  `).join("");

  container.scrollTop = container.scrollHeight;
}



function renderChatHistory() {
  const container = $("chatHistory");
  if (!container) return;

  const ordered = chats.filter(chat => !chat.temporary).sort((a, b) =>
    Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
    b.createdAt - a.createdAt
  );

  container.innerHTML = ordered.map(chat => `
    <div class="history-row ${chat.id === activeChatId ? "selected" : ""}">
      <button class="history-open"
        data-action="select-chat"
        data-id="${escapeHTML(chat.id)}">
        ${escapeHTML(chat.title)}
      </button>

      <button class="history-pin"
        data-action="pin-chat"
        data-id="${escapeHTML(chat.id)}">
        ${chat.pinned ? "★" : "☆"}
      </button>

      <button class="history-more" type="button" aria-label="Chat options" aria-haspopup="menu" aria-expanded="false"
        data-action="chat-menu" data-id="${escapeHTML(chat.id)}">•••</button>
      <div class="chat-menu hidden" role="menu" aria-label="Chat options">
        <button class="chat-menu-item" type="button" role="menuitem" data-action="rename-chat" data-id="${escapeHTML(chat.id)}">✎　Rename</button>
        <button class="chat-menu-item" type="button" role="menuitem" data-action="pin-chat" data-id="${escapeHTML(chat.id)}">${chat.pinned ? "☆　Unpin" : "★　Pin"}</button>
        <div class="chat-menu-label">Manage chat</div>
        <button class="chat-menu-item danger" type="button" role="menuitem" data-action="delete-chat" data-id="${escapeHTML(chat.id)}">⌫　Delete</button>
      </div>
    </div>
  `).join("");
}


function renderPlan() {
  const planName = $("planName");
  if (planName) planName.textContent = currentPlan.toUpperCase();

  const limits = PLAN_LIMITS[currentPlan] || PLAN_LIMITS.free;

  for (const [type, limit] of Object.entries(limits)) {
    const count = Number(usage[type] || 0);
    const value = ownerSession ? "∞" : limit === Infinity ? "Unlimited" : `${count} / ${limit}`;

    const element = $(`${type}Usage`);
    if (element) element.textContent = value;

    const bar = $(`${type}Progress`);
    if (bar) {
      const percent = limit === Infinity ? 0 : Math.min(100, count / limit * 100);
      bar.style.width = `${percent}%`;
    }
  }
}


function renderProjects() {
  const container = $("projectList");
  if (!container) return;

  container.innerHTML = projects.map(project => `
    <div class="project-row">
      <button class="project-item">
        ${escapeHTML(project.name)}
      </button>
      <button class="project-more"
        data-action="delete-project"
        data-id="${escapeHTML(project.id)}">
        ×
      </button>
    </div>
  `).join("");
}


function renderAll() {
  renderChatHistory();
  renderMessages();
  renderPlan();
  renderProjects();
  renderProfile();
}

function renderProfile() {
  const label = $("accountLabel");
  const avatar = document.querySelector(".profile .avatar");
  if (label) label.textContent = displayName || (currentUser?.email ? currentUser.email.split("@")[0] : "Guest workspace");
  if (avatar) avatar.textContent = (displayName || "G").trim().charAt(0).toUpperCase();
  const profile = document.querySelector(".profile small");
  if (profile && ownerSession) profile.textContent = "Owner · Unlimited usage";
  const input = $("displayNameInput");
  if (input && document.activeElement !== input) input.value = displayName;
}

async function api(endpoint, body = {}, signal) {
  if (!API_BASE) {
    throw new Error("The API address is not configured.");
  }

  const response = await fetch(`${API_BASE}/api/${endpoint}`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body),
    signal
  });

  let data;

  try {
    data = await response.json();
  } catch {
    throw new Error(`The server returned an invalid response (${response.status}).`);
  }

  if (!response.ok || data.ok === false) {
    throw new Error(data.error || `Request failed (${response.status}).`);
  }

  return data;
}


function setGenerating(value) {
  isGenerating = value;

  const button = $("send");

  if (button) {
    button.disabled = value;
    button.textContent = value ? "…" : "➤";
  }

  const stopButton = $("stopButton");
  if (stopButton) stopButton.hidden = !value;
}


const LOCAL_MEMORY_KEY = "gloopnext_local_memories_v1";
const MEMORY_ENABLED_KEY = "gloopnext_memory_enabled";

function memoryIsEnabled() {
  return localStorage.getItem(MEMORY_ENABLED_KEY) !== "false";
}

function getLocalMemories() {
  try {
    const value = JSON.parse(localStorage.getItem(LOCAL_MEMORY_KEY) || "[]");
    return Array.isArray(value) ? value.filter(item => typeof item === "string").slice(0, 30) : [];
  } catch { return []; }
}

function saveLocalMemories(items) {
  const cleaned = [...new Set([ ...getLocalMemories(), ...(Array.isArray(items) ? items : []) ]
    .filter(item => typeof item === "string")
    .map(item => item.trim().slice(0, 300))
    .filter(Boolean))].slice(-30);
  localStorage.setItem(LOCAL_MEMORY_KEY, JSON.stringify(cleaned));
}

function clearLocalMemories() {
  localStorage.removeItem(LOCAL_MEMORY_KEY);
  toast("This device's saved memories were cleared.");
}

async function getAuthAccessToken() {
  if (!supabaseClient) return "";
  try {
    const { data } = await supabaseClient.auth.getSession();
    currentUser = data.session?.user || null;
    return data.session?.access_token || "";
  } catch { return ""; }
}

async function streamLocalChat(prompt, attachments = []) {
  if (!API_BASE) {
    throw new Error("Cloud backend is not configured. Check config.js.");
  }

  const chat = getActiveChat();

  if (!chat) {
    throw new Error("No active chat found.");
  }

  addMessage("Thinking...", "assistant");

  const assistantMessage = chat.messages[chat.messages.length - 1];

  const container = $("messages");
  const bubble = container?.lastElementChild;
  const content = bubble?.querySelector(".message-content");
  let displayed = "";
  const accessToken = await getAuthAccessToken();
  const history = chat.messages.slice(0, -1);
  if (history.length && history[history.length - 1].role === "user") history.pop();
try {
    const response = await fetch(`${API_BASE}/api/chat`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { "Authorization": `Bearer ${accessToken}` } : {})
      },
      body: JSON.stringify({
        message: prompt,
        language: $("voiceLang")?.value || "en-US",
        attachments,
        history: history.slice(-16).map(item => ({ role: item.role, content: item.content })).filter(item => ["user", "assistant"].includes(item.role) && typeof item.content === "string"),
        memoryEnabled: memoryIsEnabled(),
        localMemories: currentUser ? [] : getLocalMemories()
      }),
      signal: activeChatController?.signal
    });

    const data = await response.json();

    if (!response.ok || data.ok === false) {
      throw new Error(data.error || "The AI request failed.");
    }
    
const reply = data.reply || data.message || data.text || "";


    if (!reply.trim()) {
      throw new Error("The AI returned an empty response.");
    }

    if (!accessToken && memoryIsEnabled() && Array.isArray(data.memoryUpdates)) {
      saveLocalMemories(data.memoryUpdates);
    }

    assistantMessage.content = "";

    if (content) {
      content.textContent = "";
      content.classList.add("typing-cursor");
    }

   

    for (let i = 0; i < reply.length; i += 3) {
      if (activeChatController?.signal.aborted) {
        throw new DOMException("Stopped", "AbortError");
      }

      displayed += reply.slice(i, i + 3);

      if (content) {
        content.textContent = displayed;
      }

      assistantMessage.content = displayed;

      container.scrollTop = container.scrollHeight;

      await new Promise(resolve => setTimeout(resolve, 12));
    }

    assistantMessage.content = reply;

  } catch (error) {
    if (error.name === "AbortError") {
      assistantMessage.content = displayed + "\n\nResponse stopped.";
    } else {
      assistantMessage.content =
        "GloopNext couldn't complete that request: " + error.message;
    }
  }

  saveChats();
  renderMessages();
  renderChatHistory();
}




async function sendMessage() {
  const input = $("chatInput");
  if (!input || isGenerating) return;
  const prompt = input.value.trim();
  const files = [...pendingFiles];
  if (!prompt && files.length === 0) return;

  const allowedText = /\.(txt|md|csv|json|js|ts|jsx|tsx|html|css|py|java|cpp|c|h|xml|yaml|yml|log)$/i;
  const invalid = files.find(file => !file.type.startsWith("image/") && !allowedText.test(file.name));
  if (invalid) {
    toast(`Unsupported file: ${invalid.name}. Attach an image or a text/code file.`);
    return;
  }
  if (files.some(file => file.type.startsWith("image/") && file.size > 5 * 1024 * 1024)) {
    toast("Each image must be 5 MB or smaller.");
    return;
  }
  if (files.some(file => !file.type.startsWith("image/") && file.size > 20000)) {
    toast("Keep each text attachment under 20 KB for now.");
    return;
  }

  if (!getActiveChat()) createChat();
  input.value = "";
  $("welcome")?.classList.add("hidden");
  const fileNames = files.map(file => file.name);
  addMessage([prompt, ...fileNames.map(name => "📎 " + name)].filter(Boolean).join("\n"), "user");

  // Clear the composer immediately so sent files do not remain queued.
  pendingFiles = [];
  clearAttachmentPreview();
  activeChatController = new AbortController();
  setGenerating(true);

  try {
    const attachments = await Promise.all(files.map(async file => {
      if (file.type.startsWith("image/")) {
        return { name: file.name, type: file.type, dataUrl: await readFileAsDataURL(file) };
      }
      return { name: file.name, type: file.type || "text/plain", text: await file.text() };
    }));
    await streamLocalChat(prompt, attachments);
  } catch (error) {
    addMessage("Something went wrong: " + error.message, "assistant");
  } finally {
    activeChatController = null;
    setGenerating(false);
    // Reset the native picker too, allowing the same file to be selected again.
    if ($("filePicker")) $("filePicker").value = "";
    pendingFiles = [];
    clearAttachmentPreview();
  }
}

function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function clearAttachmentPreview() {
  const preview = $("attachmentPreview");
  if (preview) {
    preview.innerHTML = "";
    preview.classList.add("hidden");
  }
}

function renderAttachmentPreview() {
  const preview = $("attachmentPreview");
  if (!preview) return;
  preview.classList.toggle("hidden", pendingFiles.length === 0);
  preview.innerHTML = pendingFiles.map((file, index) => `
    <div class="attachment-chip">
      <span>${escapeHTML(file.name)}</span>
      <button type="button" data-remove-file="${index}" aria-label="Remove file">×</button>
    </div>
  `).join("");
}

function stopGeneration() {
  if (activeChatController) {
    activeChatController.abort();
    activeChatController = null;
  }

  setGenerating(false);
}

function newChat() {
  createChat();
  showChatView();
}

function temporaryChat() {
  createChat("Temporary chat", true);
  showChatView();
}

function addProject() {
  const name = prompt("Enter project name:");
  if (!name || !name.trim()) return;

  projects.push({
    id: crypto.randomUUID(),
    name: name.trim(),
    createdAt: Date.now()
  });

  saveProjects();
  renderProjects();
}

function deleteProject(id) {
  projects = projects.filter(project => project.id !== id);
  saveProjects();
  renderProjects();
}

function changeTheme(theme) {
  const allowed = ["dark", "black", "light", "white", "midnight"];
  if (!allowed.includes(theme)) theme = "dark";
  document.documentElement.dataset.theme = theme;
  document.body.dataset.theme = theme;
  localStorage.setItem(STORAGE_KEYS.theme, theme);
  if ($("themeSelect")) $("themeSelect").value = theme;
}

function changeLanguage(language) {
  localStorage.setItem(STORAGE_KEYS.language, language);
}

function loadSecretTalkJobs() {
  try {
    const saved = JSON.parse(localStorage.getItem(SECRET_TALK_STORAGE_KEY) || "[]");
    secretTalkJobs = Array.isArray(saved) ? saved.slice(0, 30) : [];
  } catch {
    secretTalkJobs = [];
  }
}

function saveSecretTalkJobs() {
  localStorage.setItem(SECRET_TALK_STORAGE_KEY, JSON.stringify(secretTalkJobs.slice(0, 30)));
}

function secretTalkStatusLabel(status) {
  return ({ queued: "Queued", running: "Agents working", completed: "Completed", failed: "Needs attention", cancelled: "Cancelled" })[status] || "Saved";
}

function renderSecretTalkJobs() {
  const host = $("secretTalkJobs");
  if (!host) return;
  if (!secretTalkJobs.length) {
    host.innerHTML = '<p class="secret-talk-empty">No tasks yet. Start one to see your agents collaborate.</p>';
    return;
  }
  host.innerHTML = secretTalkJobs.map(job => `
    <button type="button" class="secret-talk-job ${job.id === selectedSecretTalkJobId ? "selected" : ""}" data-secret-job="${escapeHTML(job.id)}">
      <span class="secret-talk-job-mark">${job.status === "completed" ? "✓" : job.status === "failed" ? "!" : job.status === "cancelled" ? "Ⅱ" : "◌"}</span>
      <span class="secret-talk-job-copy"><b>${escapeHTML(job.prompt || "Secret Talk task")}</b><small>${escapeHTML(secretTalkStatusLabel(job.status))} · ${Math.max(0, Math.min(100, Number(job.progress || 0)))}%</small></span>
      <span class="secret-talk-job-arrow">›</span>
    </button>`).join("");
}

function renderSecretTalkDetail() {
  const host = $("secretTalkDetail");
  if (!host) return;
  const job = secretTalkJobs.find(item => item.id === selectedSecretTalkJobId);
  if (!job) { host.classList.add("hidden"); host.innerHTML = ""; return; }
  host.classList.remove("hidden");
  const progress = Math.max(0, Math.min(100, Number(job.progress || 0)));
  const final = job.final ? `<div class="secret-talk-final"><h3>Final answer</h3><div class="secret-talk-final-text">${formatMessage(job.final)}</div></div>` : "";
  const error = job.error ? `<p class="secret-talk-error">${escapeHTML(job.error)}</p>` : "";
  const active = ["queued", "running"].includes(job.status);
  const roundTranscript = Array.isArray(job.roundDetails) ? job.roundDetails.map(round => `
    <section class="secret-talk-round">
      <h3>${round.round === 1 ? "First round" : round.round === 2 ? "Second round" : `Round ${Number(round.round)}`}</h3>
      ${(Array.isArray(round.agents) ? round.agents : []).map(agent => `
        <article class="secret-talk-agent-note">
          <b>${escapeHTML(agent.name || "Agent")}</b>
          <div>${formatMessage(agent.contribution || "No contribution was returned.")}</div>
        </article>`).join("")}
    </section>`).join("") : "";
  host.innerHTML = `
    <div class="secret-talk-detail-head"><div><small>SECRET TALK TASK</small><h2>${escapeHTML(job.prompt || "Secret Talk task")}</h2></div><span class="secret-talk-status ${escapeHTML(job.status)}">${escapeHTML(secretTalkStatusLabel(job.status))}</span></div>
    <div class="secret-talk-progress"><div style="width:${progress}%"></div></div>
    <div class="secret-talk-progress-label"><span>${escapeHTML(job.currentAgent || (active ? "Agents are working…" : "Task finished"))}</span><b>${progress}%</b></div>
    <div class="secret-talk-agent-row">${Array.from({length:Number(job.agentCount || 3)}, (_,i)=>`<span class="${i < Number(job.completedAgents || 0) ? "done" : ""}">Agent ${i+1}</span>`).join("")}</div>
    ${active ? '<div class="secret-talk-live-panel"><b>◌ Agents are working</b><p>Preparing contributions and checking the task. The time shown is an estimate; actual model response times can vary.</p><div id="secretTalkEta">Estimated time remaining: calculating…</div></div>' : ''}
    ${roundTranscript ? `<div class="secret-talk-discussion"><h3>Agent contributions</h3><p class="secret-talk-private-note">These are the agents’ written contributions and summaries, not private internal reasoning.</p>${roundTranscript}</div>` : ""}
    ${final}${error}
    <div class="secret-talk-detail-actions">${job.final ? '<button id="copySecretTalk" class="secondary" type="button">Copy final answer</button>' : ''}</div>
    <p class="secret-talk-private-note">The discussion panel shows agent contributions after the task finishes. This version runs each task in one server request, so live agent messages and cancellation are not available while it is running.</p>`;
  $("copySecretTalk")?.addEventListener("click", () => { GenUICopySecretTalk(job.final); });
}

function GenUICopySecretTalk(value) {
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(value).then(() => toast("Final answer copied.")).catch(() => toast("Could not copy automatically."));
  else toast("Clipboard access is unavailable in this browser.");
}

async function secretTalkRequest(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method || "GET",
    headers: { "Content-Type": "application/json", ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}) },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  let data;
  try { data = await response.json(); } catch { throw new Error(`Server returned an invalid response (${response.status}).`); }
  if (!response.ok || data.ok === false) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}


async function startSecretTalk() {
  const prompt = $("secretTalkPrompt")?.value.trim() || "";
  if (!prompt) { toast("Describe what the agents should work on first."); return; }
  if (!API_BASE) { toast("The GloopNext API is not configured."); return; }

  const button = $("startSecretTalk");
  const agentCount = Number($("secretTalkAgentCount")?.value || 2);
  const rounds = Number($("secretTalkRounds")?.value || 1);
  const estimatedSeconds = Math.max(15, Math.round((rounds + 1) * 12));
  const startedAt = Date.now();
  let etaTimer = null;
  const workingJob = {
    id: `working-${Date.now()}`, prompt, status: "running", progress: 5,
    agentCount, completedAgents: 0, rounds, currentAgent: "Preparing the agent team…",
    createdAt: startedAt, temporary: true
  };

  secretTalkJobs.unshift(workingJob);
  selectedSecretTalkJobId = workingJob.id;
  renderSecretTalkJobs();
  renderSecretTalkDetail();
  const eta = $("secretTalkEta");
  const updateEta = () => {
    const remaining = Math.max(0, estimatedSeconds - Math.floor((Date.now() - startedAt) / 1000));
    if (eta) eta.textContent = remaining > 0
      ? `Estimated time remaining: about ${Math.floor(remaining / 60)}m ${remaining % 60}s`
      : "Taking longer than estimated — the agents may still be working…";
  };
  updateEta();
  etaTimer = setInterval(updateEta, 1000);
  if (button) { button.disabled = true; button.textContent = "Agents thinking…"; }

  try {
    const result = await secretTalkRequest("/api/secret-talk/jobs", {
      method: "POST",
      body: { prompt, agentCount, rounds }
    });
    const job = result.job;
    if (!job) throw new Error("The server did not return a task.");
    secretTalkJobs = secretTalkJobs.filter(item => item.id !== workingJob.id);
    secretTalkJobs.unshift(job);
    secretTalkJobs = secretTalkJobs.slice(0, 30);
    selectedSecretTalkJobId = job.id;
    saveSecretTalkJobs();
    $("secretTalkPrompt").value = "";
    renderSecretTalkJobs();
    renderSecretTalkDetail();
    toast("Secret Talk completed!");
  } catch (error) {
    secretTalkJobs = secretTalkJobs.filter(item => item.id !== workingJob.id);
    selectedSecretTalkJobId = secretTalkJobs[0]?.id || null;
    renderSecretTalkJobs();
    renderSecretTalkDetail();
    toast("Secret Talk error: " + error.message);
  } finally {
    if (etaTimer) clearInterval(etaTimer);
    if (button) { button.disabled = false; button.textContent = "◈ Start Secret Talk"; }
  }
}

async function refreshSecretTalkJobs() {
  renderSecretTalkJobs();
  renderSecretTalkDetail();
}

function showSecretTalkView() {
  document.querySelectorAll(".view").forEach(view => view.classList.add("hidden"));
  $("secretTalkView")?.classList.remove("hidden");
  if ($("crumb")) $("crumb").textContent = "Secret Talk";
  closeMobileSidebar();
  renderSecretTalkJobs();
  renderSecretTalkDetail();
  refreshSecretTalkJobs();
}

function showPlans() {
  document.querySelectorAll(".view").forEach(view => view.classList.add("hidden"));
  $("plansView")?.classList.remove("hidden");
  const crumb = $("crumb");
  if (crumb) crumb.textContent = "Upgrade";
  closeMobileSidebar();
  window.scrollTo({ top: 0, behavior: "instant" });
}

function showChatView() {
  document.querySelectorAll(".view").forEach(view => view.classList.add("hidden"));
  $("chatView")?.classList.remove("hidden");
  const crumb = $("crumb");
  if (crumb) crumb.textContent = "AI Chat";
  closeMobileSidebar();
}

function upgradePlan(plan) {
  showPlans();
  if (plan) {
    const card = document.querySelector(`[data-plan-card="${CSS.escape(plan)}"]`);
    card?.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  toast("Choose a plan to review. Checkout is not connected yet.");
}

function renderPlanCards() {
  const host = $("plans");
  if (!host) return;
  const labels = { free: "Free", go: "GO", plus: "PLUS", pro: "PRO", ultra: "ULTRA" };
  host.innerHTML = Object.entries(PLAN_LIMITS).map(([key, limits]) => `
    <article class="plan-card ${key === "pro" ? "featured" : ""}" data-plan-card="${key}">
      <h3>${labels[key]}${key === "pro" ? ' <span class="best-deal-tag">BEST DEAL</span>' : ""}</h3>
      <div class="price">RM ${PLAN_PRICES[key]}<small> / month</small></div>
      <p>${limits.image === Infinity ? "Unlimited usage" : `${limits.image} images · ${limits.video} videos · ${limits.browser} browser prompts · ${limits.code} code generations · ${limits.music} songs`}</p>
      <button type="button" data-select-plan="${key}">${key === currentPlan ? "Current plan" : key === "free" ? "Free plan" : "Select plan"}</button>
    </article>`).join("");
}

function toast(message) {
  const node = $("toast");
  if (!node) { console.info(message); return; }
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove("show"), 2600);
}

function closeMobileSidebar() {
  $("sidebar")?.classList.remove("open");
  $("sidebarOverlay")?.classList.remove("active");
  $("mobile")?.setAttribute("aria-expanded", "false");
}

function toggleSidebar() {
  const sidebar = $("sidebar");
  if (!sidebar) return;
  if (window.matchMedia("(max-width: 760px)").matches) {
    const willOpen = !sidebar.classList.contains("open");
    sidebar.classList.toggle("open", willOpen);
    $("sidebarOverlay")?.classList.toggle("active", willOpen);
    $("mobile")?.setAttribute("aria-expanded", String(willOpen));
  } else {
    document.body.classList.toggle("sidebar-collapsed");
    localStorage.setItem("gloopnext_sidebar_collapsed", document.body.classList.contains("sidebar-collapsed") ? "1" : "0");
  }
}

let recognition = null;
function startVoiceInput() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    toast("Voice input is not supported in this browser. Try Chrome or Edge.");
    return;
  }
  if (recognition) { try { recognition.stop(); } catch {} }
  recognition = new SpeechRecognition();
  recognition.lang = $("voiceLang")?.value || "en-US";
  recognition.interimResults = true;
  recognition.continuous = true;
  const bar = $("voiceBar");
  const status = $("voiceStatus");
  const input = $("chatInput");
  const baseText = input?.value ? input.value.trim() + " " : "";
  let finalText = "";
  if (bar) bar.classList.remove("hidden");
  if (status) status.textContent = "Listening… speak now.";
  recognition.onresult = event => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const part = event.results[i][0].transcript;
      if (event.results[i].isFinal) finalText += part + " ";
      else interim += part;
    }
    if (input) input.value = baseText + finalText + interim;
    if (status) status.textContent = interim ? interim : "Listening…";
  };
  recognition.onerror = event => {
    if (status) status.textContent = event.error === "not-allowed" ? "Microphone permission was denied." : `Voice error: ${event.error}`;
  };
  recognition.onend = () => { if (status && !status.textContent.startsWith("Voice error")) status.textContent = "Voice input stopped."; };
  try { recognition.start(); } catch (error) { toast("Could not start microphone: " + error.message); }
}
function stopVoiceInput() { if (recognition) { try { recognition.stop(); } catch {} } }
function closeVoiceInput() { stopVoiceInput(); $("voiceBar")?.classList.add("hidden"); }

async function verifyOwner() {
  const code = $("ownerCode")?.value || "";
  const message = $("ownerMessage");
  if (!code.trim()) { if (message) message.textContent = "Enter your owner code first."; return; }
  const button = $("verifyOwner");
  if (button) button.disabled = true;
  if (message) message.textContent = "Checking with the secure server…";
  try {
    const result = await api("owner/verify", { code });
    ownerSession = true;
    if (message) message.textContent = result.message || "Owner code verified.";
    renderAll();
    $("ownerCode").value = "";
    hideOwnerAccess();
    toast("Owner access verified. Unlimited usage is now active for this session.");
  } catch (error) {
    if (message) message.textContent = error.message;
    const locked = /lock|too many|24.hour|attempt/i.test(error.message);
    if (locked) {
      if (button) button.disabled = true;
      if ($("ownerCode")) $("ownerCode").disabled = true;
    }
  } finally {
    if (button) button.disabled = false;
  }
}


function openSettings() {
  $("settingsModal")?.classList.remove("hidden");
}

function closeSettings() {
  $("settingsModal")?.classList.add("hidden");
}



function showOwnerAccess() {
  $("ownerModal")?.classList.remove("hidden");
}

function hideOwnerAccess() {
  $("ownerModal")?.classList.add("hidden");
}


function initializeSupabaseClient() {
  if (!CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_PUBLISHABLE_KEY) {
    return;
  }

  if (!window.supabase?.createClient) return;

  supabaseClient = window.supabase.createClient(
    CONFIG.SUPABASE_URL,
    CONFIG.SUPABASE_PUBLISHABLE_KEY
  );
}

async function checkUser() {
  if (!supabaseClient) return;

  try {
    const { data, error } = await supabaseClient.auth.getSession();

    if (error) throw error;

    currentUser = data.session?.user || null;
  } catch (error) {
    console.error("User check failed:", error);
  }
}
  
async function signInWithEmail(email) {
  if (!supabaseClient) {
    alert("Email sign-in is not configured yet.");
    return;
  }

  const { error } = await supabaseClient.auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo: window.location.origin
    }
  });

  if (error) {
    alert(error.message);
  } else {
    alert("Check your email for the sign-in link.");
  }
}

async function signOut() {
  if (supabaseClient) await supabaseClient.auth.signOut();
  currentUser = null;
  location.reload();
}

function initializeEventListeners() {
    // Welcome screen navigation
  function showAuthScreen(screenId) {
    ["authWelcome", "authLocal", "authEmail", "authVerified"].forEach(id => {
      $(id)?.classList.toggle("hidden", id !== screenId);
    });
  }

  $("localChoice")?.addEventListener("click", () => {
    showAuthScreen("authLocal");
  });

  $("emailChoice")?.addEventListener("click", () => {
    showAuthScreen("authEmail");
  });

  document.querySelectorAll("[data-auth-back]").forEach(button => {
    button.addEventListener("click", () => showAuthScreen("authWelcome"));
  });

  $("startLocal")?.addEventListener("click", () => {
    localStorage.setItem("gloopnext_access_mode", "local");
    $("authGate")?.classList.add("hidden");
  });

  $("emailForm")?.addEventListener("submit", async event => {
    event.preventDefault();
    const email = $("email")?.value.trim();
    if (email) await signInWithEmail(email);
  });

  $("continueVerified")?.addEventListener("click", () => {
    localStorage.setItem("gloopnext_access_mode", "email");
    $("authGate")?.classList.add("hidden");
  });
  
  // Chat controls
  $("secretTalkOpen")?.addEventListener("click", showSecretTalkView);
  $("startSecretTalk")?.addEventListener("click", startSecretTalk);
  $("secretTalkJobs")?.addEventListener("click", event => {
    const button = event.target.closest("[data-secret-job]");
    if (!button) return;
    selectedSecretTalkJobId = button.dataset.secretJob;
    renderSecretTalkJobs();
    renderSecretTalkDetail();
    refreshSecretTalkJobs();
  });
  $("send")?.addEventListener("click", sendMessage);
  $("stopButton")?.addEventListener("click", stopGeneration);
  $("chatInput")?.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  });

  $("newChat")?.addEventListener("click", newChat);

  $("newTemporaryChat")?.addEventListener("click", temporaryChat);

  $("newProject")?.addEventListener("click", addProject);

  $("settingsOpen")?.addEventListener("click", openSettings);

  $("ownerOpen")?.addEventListener("click", showOwnerAccess);

  $("signOutButton")?.addEventListener("click", signOut);

  // Chat history actions
  $("chatHistory")?.addEventListener("click", event => {
    const button = event.target.closest("[data-action]");
    if (!button) return;

    const id = button.dataset.id;
    const action = button.dataset.action;

    if (action === "select-chat") selectChat(id);

    if (action === "pin-chat") togglePin(id);

    if (action === "chat-menu") toggleChatMenu(id, button);
    if (action === "rename-chat") openRenameChat(id);
    if (action === "delete-chat") openDeleteChat(id);
  });

  $("chatHistory")?.addEventListener("click", event => {
    if (!event.target.closest(".history-row")) closeChatMenus();
  });
  document.addEventListener("click", event => {
    if (!event.target.closest("#chatHistory .history-row")) closeChatMenus();
  });
  $("saveRenameChat")?.addEventListener("click", saveRenamedChat);
  $("renameChatInput")?.addEventListener("keydown", event => {
    if (event.key === "Enter") saveRenamedChat();
    if (event.key === "Escape") $("renameChatModal")?.classList.add("hidden");
  });
  $("confirmDeleteChat")?.addEventListener("click", confirmDeleteChat);
  document.querySelectorAll("[data-close='renameChatModal'], [data-close='deleteChatModal']").forEach(button => {
    button.addEventListener("click", () => button.closest(".backdrop")?.classList.add("hidden"));
  });

  // Project actions
  $("projectList")?.addEventListener("click", event => {
    const button = event.target.closest('[data-action="delete-project"]');

    if (button) deleteProject(button.dataset.id);
  });

  // Attach images and text/code files. Also accept pasted screenshots from the clipboard.
  const filePicker = $("filePicker");
  if (filePicker) filePicker.accept = "image/*,.txt,.md,.csv,.json,.js,.ts,.jsx,.tsx,.html,.css,.py,.java,.cpp,.c,.h,.xml,.yaml,.yml,.log";
  $("attachButton")?.addEventListener("click", () => $("filePicker")?.click());
  $("filePicker")?.addEventListener("change", event => {
    pendingFiles = [...pendingFiles, ...Array.from(event.target.files || [])];
    renderAttachmentPreview();
    event.target.value = "";
  });
  $("attachmentPreview")?.addEventListener("click", event => {
    const remove = event.target.closest("[data-remove-file]");
    if (!remove) return;
    pendingFiles.splice(Number(remove.dataset.removeFile), 1);
    renderAttachmentPreview();
  });
  $("chatInput")?.addEventListener("paste", event => {
    const pastedImages = Array.from(event.clipboardData?.items || [])
      .filter(item => item.kind === "file" && item.type.startsWith("image/"))
      .map(item => item.getAsFile())
      .filter(Boolean);
    if (!pastedImages.length) return;
    event.preventDefault();
    const namedImages = pastedImages.map((file, index) => {
      const extension = (file.type.split("/")[1] || "png").replace("jpeg", "jpg");
      return new File([file], `pasted-image-${Date.now()}-${index + 1}.${extension}`, { type: file.type });
    });
    pendingFiles = [...pendingFiles, ...namedImages];
    renderAttachmentPreview();
    toast("Image pasted. Send your message to upload it.");
  });

  $("saveDisplayName")?.addEventListener("click", () => {
    const value = $("displayNameInput")?.value.trim() || "";
    if (!value) { alert("Please enter a display name."); return; }
    displayName = value;
    localStorage.setItem("gloopnext_display_name", displayName);
    renderProfile();
    toast("Name saved on this device.");
  });

  $("memoryEnabled")?.addEventListener("change", event => {
    localStorage.setItem(MEMORY_ENABLED_KEY, event.target.checked ? "true" : "false");
    toast(event.target.checked ? "Memory enabled." : "Memory paused.");
  });
  $("clearLocalMemory")?.addEventListener("click", clearLocalMemories);
  if ($("memoryEnabled")) $("memoryEnabled").checked = memoryIsEnabled();

  $("saveSettings")?.addEventListener("click", () => {
    const theme = $("themeSelect")?.value || "dark";
    const language = $("uiLanguage")?.value || "English";
    changeTheme(theme);
    changeLanguage(language);
    $("settingsModal")?.classList.add("hidden");
    toast("Preferences saved on this device.");
  });

  // Responsive sidebar controls
  $("mobile")?.addEventListener("click", toggleSidebar);
  $("sidebarCollapse")?.addEventListener("click", toggleSidebar);
  $("sidebarClose")?.addEventListener("click", closeMobileSidebar);
  $("sidebarOverlay")?.addEventListener("click", closeMobileSidebar);
  $("plansBack")?.addEventListener("click", showChatView);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") closeMobileSidebar();
  });
  document.addEventListener("click", event => {
    if (window.matchMedia("(max-width: 760px)").matches && $("sidebar")?.classList.contains("open")) {
      if (!event.target.closest("#sidebar") && !event.target.closest("#mobile")) closeMobileSidebar();
    }
  });

  // Modal closing
  document.querySelectorAll("[data-close]").forEach(button => {
    button.addEventListener("click", () => {
      $(button.dataset.close)?.classList.add("hidden");
    });
  });

  // Theme, language, and homepage shortcuts
  $("themeQuick")?.addEventListener("click", () => {
    const current = document.body.dataset.theme || "dark";
    changeTheme(current === "light" || current === "white" ? "dark" : "light");
  });
  $("themeSelect")?.addEventListener("change", event => changeTheme(event.target.value));
  document.querySelectorAll("[data-prompt]").forEach(button => {
    button.addEventListener("click", () => {
      const input = $("chatInput");
      if (!input) return;
      input.value = button.dataset.prompt || "";
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      $("welcome")?.classList.add("hidden");
      closeMobileSidebar();
    });
  });
  document.querySelectorAll('[data-tool="plans"]').forEach(button => button.addEventListener("click", () => showPlans()));
  $("plans")?.addEventListener("click", event => {
    const button = event.target.closest("[data-select-plan]");
    if (!button) return;
    upgradePlan(button.dataset.selectPlan);
  });
  $("verifyOwner")?.addEventListener("click", verifyOwner);
  $("ownerCode")?.addEventListener("keydown", event => { if (event.key === "Enter") verifyOwner(); });
  $("mic")?.addEventListener("click", startVoiceInput);
  $("voiceStop")?.addEventListener("click", stopVoiceInput);
  $("voiceClose")?.addEventListener("click", closeVoiceInput);
  $("voiceSend")?.addEventListener("click", () => { closeVoiceInput(); sendMessage(); });

  $("uiLanguage")?.addEventListener("change", event => {
    changeLanguage(event.target.value);
  });

  // Plan buttons
  document.querySelectorAll("[data-upgrade-plan]").forEach(button => {
    button.addEventListener("click", () => {
      upgradePlan(button.dataset.upgradePlan);
    });
  });

}

function ensureMemoryAndChatDialogs() {
  if (!$("renameChatModal")) {
    const markup = `
      <div id="renameChatModal" class="backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="renameChatTitle">
        <div class="modal chat-action-modal"><button class="close" type="button" data-close="renameChatModal" aria-label="Close">×</button>
          <small>CHAT OPTIONS</small><h2 id="renameChatTitle">Rename chat</h2>
          <label for="renameChatInput">Chat name</label><input id="renameChatInput" type="text" maxlength="80" placeholder="Enter a chat name">
          <button id="saveRenameChat" class="wide" type="button">Save name</button>
        </div>
      </div>
      <div id="deleteChatModal" class="backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="deleteChatTitle">
        <div class="modal chat-action-modal"><button class="close" type="button" data-close="deleteChatModal" aria-label="Close">×</button>
          <small>CHAT OPTIONS</small><h2 id="deleteChatTitle">Delete this chat?</h2>
          <p>This will remove <strong id="deleteChatName"></strong> from this browser's chat history. This cannot be undone.</p>
          <div class="chat-dialog-actions"><button id="confirmDeleteChat" class="danger" type="button">Delete chat</button><button class="secondary" type="button" data-close="deleteChatModal">Cancel</button></div>
        </div>
      </div>`;
    document.body.insertAdjacentHTML("beforeend", markup);
  }
  if ($("settingsModal") && !$("memoryEnabled")) {
    const saveButton = $("saveSettings");
    const section = document.createElement("div");
    section.className = "memory-settings";
    section.innerHTML = '<label class="memory-toggle"><input id="memoryEnabled" type="checkbox" checked> Enable GloopNext memory</label><p>Guests keep memories in this browser. Signed-in users can sync memories through their account.</p><button id="clearLocalMemory" type="button">Clear device memories</button>';
    if (saveButton) saveButton.before(section); else $("settingsModal").querySelector(".modal")?.append(section);
  }
}

function initializeApp() {
  ensureMemoryAndChatDialogs();
  loadStorage();
  loadSecretTalkJobs();
  if (!secretTalkPollTimer) secretTalkPollTimer = setInterval(refreshSecretTalkJobs, 7000);
  initializeSupabaseClient();

  if (!activeChatId || !chats.some(chat => chat.id === activeChatId)) {
    if (chats.length) {
      activeChatId = chats[0].id;
    } else {
      createChat();
    }
  }

  const savedTheme = localStorage.getItem(STORAGE_KEYS.theme) || "dark";
  changeTheme(savedTheme);
  if ($("themeSelect")) $("themeSelect").value = savedTheme;
  if ($("displayNameInput")) $("displayNameInput").value = displayName;

  const savedLanguage = localStorage.getItem(STORAGE_KEYS.language);
  if (savedLanguage && $("uiLanguage")) {
  $("uiLanguage").value = savedLanguage;
}

  if (localStorage.getItem("gloopnext_sidebar_collapsed") === "1" && !window.matchMedia("(max-width: 760px)").matches) document.body.classList.add("sidebar-collapsed");
  if (savedLanguage && $("uiLanguage")) $("uiLanguage").value = savedLanguage;
  initializeEventListeners();
  renderPlanCards();
  renderAll();
  renderSecretTalkJobs();
  if (secretTalkJobs.length) { selectedSecretTalkJobId = secretTalkJobs[0].id; refreshSecretTalkJobs(); }
  checkUser().then(renderProfile);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initializeApp);
} else {
  initializeApp();
}
