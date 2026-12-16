import './style.css';

type Priority = 'Low' | 'Medium' | 'High';
type Category = 'Work' | 'Personal' | 'Shopping';
type Recurrence = 'None' | 'Daily' | 'Weekly' | 'Monthly';
type StatusFilter = 'All' | 'Pending' | 'Completed';
type SortOption = 'created' | 'dueDate' | 'priority' | 'title';

interface ChecklistItem {
    id: string;
    text: string;
    completed: boolean;
}

interface Task {
    id: string;
    title: string;
    completed: boolean;
    checklist: ChecklistItem[];
    priority: Priority;
    category: Category;
    dueDate: string;
    notes: string;
    recurrence: Recurrence;
    archived: boolean;
    order: number;
    createdAt: number;
    recurrenceSourceId?: string;
    nextOccurrenceId?: string;
}

interface UserRecord {
    id: string;
    fullName: string;
    email: string;
    passwordSalt: string;
    passwordHash: string;
}

interface SessionUser {
    id: string;
    fullName: string;
    email: string;
}

const tasks: Task[] = [];
const selectedTaskIds = new Set<string>();
let currentUser: SessionUser | null = null;
let editingTaskId: string | null = null;
let pendingDeleteId: string | null = null;
let pendingBulkDelete = false;
let currentView: 'active' | 'archived' = 'active';
let currentNav = 'dashboard';
let displayMode: 'list' | 'calendar' = 'list';
let calendarDate = new Date();

const taskInput = document.querySelector<HTMLInputElement>('#taskInput');
const taskPriority = document.querySelector<HTMLSelectElement>('#taskPriority');
const taskCategory = document.querySelector<HTMLSelectElement>('#taskCategory');
const taskDueDate = document.querySelector<HTMLInputElement>('#taskDueDate');
const taskRecurrence = document.querySelector<HTMLSelectElement>('#taskRecurrence');
const taskNotes = document.querySelector<HTMLTextAreaElement>('#taskNotes');
const addTaskBtn = document.querySelector<HTMLButtonElement>('#addTaskBtn');
const taskList = document.querySelector<HTMLUListElement>('#taskList');
const searchInput = document.querySelector<HTMLInputElement>('#searchInput');
const statusFilter = document.querySelector<HTMLSelectElement>('#statusFilter');
const categoryFilter = document.querySelector<HTMLSelectElement>('#categoryFilter');
const priorityFilter = document.querySelector<HTMLSelectElement>('#priorityFilter');
const sortTasks = document.querySelector<HTMLSelectElement>('#sortTasks');
const totalTasksElement = document.querySelector<HTMLElement>('#totalTasks');
const completedTasksElement = document.querySelector<HTMLElement>('#completedTasks');
const pendingTasksElement = document.querySelector<HTMLElement>('#pendingTasks');
const overdueTasksElement = document.querySelector<HTMLElement>('#overdueTasks');
const progressPercent = document.querySelector<HTMLElement>('#progressPercent');
const progressBar = document.querySelector<HTMLElement>('#progressBar');
const visibleCount = document.querySelector<HTMLElement>('#visibleCount');
const deleteDialog = document.querySelector<HTMLDialogElement>('#deleteDialog');
const deleteMessage = document.querySelector<HTMLElement>('#deleteMessage');
const calendarView = document.querySelector<HTMLElement>('#calendarView');
const listViewBtn = document.querySelector<HTMLButtonElement>('#listViewBtn');
const calendarViewBtn = document.querySelector<HTMLButtonElement>('#calendarViewBtn');
const selectedCount = document.querySelector<HTMLElement>('#selectedCount');
const bulkActions = document.querySelector<HTMLElement>('#bulkActions');
const sidebar = document.querySelector<HTMLElement>('#sidebar');
const pageTitle = document.querySelector<HTMLElement>('.app-header h1');
const pageSubtitle = document.querySelector<HTMLElement>('.app-header p');
const authShell = document.querySelector<HTMLElement>('#authShell');
const appShell = document.querySelector<HTMLElement>('.app-shell');
const loginForm = document.querySelector<HTMLFormElement>('#loginForm');
const registerForm = document.querySelector<HTMLFormElement>('#registerForm');
const loginEmail = document.querySelector<HTMLInputElement>('#loginEmail');
const loginPassword = document.querySelector<HTMLInputElement>('#loginPassword');
const rememberMe = document.querySelector<HTMLInputElement>('#rememberMe');
const registerName = document.querySelector<HTMLInputElement>('#registerName');
const registerEmail = document.querySelector<HTMLInputElement>('#registerEmail');
const registerPassword = document.querySelector<HTMLInputElement>('#registerPassword');
const confirmPassword = document.querySelector<HTMLInputElement>('#confirmPassword');
const authError = document.querySelector<HTMLElement>('#authError');
const authTitle = document.querySelector<HTMLElement>('#authTitle');
const authSubtitle = document.querySelector<HTMLElement>('#authSubtitle');
const showLoginBtn = document.querySelector<HTMLButtonElement>('#showLoginBtn');
const showRegisterBtn = document.querySelector<HTMLButtonElement>('#showRegisterBtn');
const userDisplayName = document.querySelector<HTMLElement>('#userDisplayName');

function createElement<K extends keyof HTMLElementTagNameMap>(
    tagName: K,
    className?: string,
    text?: string,
): HTMLElementTagNameMap[K] {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

function saveTasks(): void {
    if (!currentUser) return;
    localStorage.setItem(`tasks:${currentUser.id}`, JSON.stringify(tasks));
}

function createId(): string {
    return crypto.randomUUID();
}

function createUniqueId(usedIds: Set<string>): string {
    let id = createId();
    while (usedIds.has(id)) id = createId();
    usedIds.add(id);
    return id;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPriority(value: unknown): value is Priority {
    return value === 'Low' || value === 'Medium' || value === 'High';
}

function isCategory(value: unknown): value is Category {
    return value === 'Work' || value === 'Personal' || value === 'Shopping';
}

function isRecurrence(value: unknown): value is Recurrence {
    return value === 'None' || value === 'Daily' || value === 'Weekly' || value === 'Monthly';
}

function readLegacyId(value: unknown): string | null {
    if (typeof value === 'string' && value.trim()) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return null;
}

function normalizeTask(value: unknown, index: number, usedIds: Set<string>): Task | null {
    if (!isRecord(value)
        || typeof value.title !== 'string'
        || typeof value.completed !== 'boolean'
        || (value.checklist !== undefined && !Array.isArray(value.checklist))
        || (value.priority !== undefined && !isPriority(value.priority))
        || (value.category !== undefined && !isCategory(value.category))
        || (value.dueDate !== undefined && typeof value.dueDate !== 'string')
        || (value.notes !== undefined && typeof value.notes !== 'string')
        || (value.recurrence !== undefined && !isRecurrence(value.recurrence))
        || (value.archived !== undefined && typeof value.archived !== 'boolean')
        || (value.order !== undefined && (typeof value.order !== 'number' || !Number.isFinite(value.order)))
        || (value.createdAt !== undefined && (typeof value.createdAt !== 'number' || !Number.isFinite(value.createdAt)))) {
        return null;
    }

    const rawId = readLegacyId(value.id);
    const id = rawId && !usedIds.has(rawId) ? rawId : createUniqueId(usedIds);
    usedIds.add(id);

    const checklist: ChecklistItem[] = [];
    const usedChecklistIds = new Set<string>();
    for (const rawItem of (value.checklist ?? []) as unknown[]) {
        if (!isRecord(rawItem)
            || typeof rawItem.text !== 'string'
            || typeof rawItem.completed !== 'boolean') {
            return null;
        }
        const rawItemId = readLegacyId(rawItem.id);
        const itemId = rawItemId && !usedChecklistIds.has(rawItemId)
            ? rawItemId
            : createUniqueId(usedChecklistIds);
        usedChecklistIds.add(itemId);
        checklist.push({
            id: itemId,
            text: rawItem.text,
            completed: rawItem.completed,
        });
    }

    return {
        id,
        title: value.title,
        completed: value.completed,
        checklist,
        priority: isPriority(value.priority) ? value.priority : 'Medium',
        category: isCategory(value.category) ? value.category : 'Personal',
        dueDate: typeof value.dueDate === 'string' ? value.dueDate : '',
        notes: typeof value.notes === 'string' ? value.notes : '',
        recurrence: isRecurrence(value.recurrence) ? value.recurrence : 'None',
        archived: typeof value.archived === 'boolean' ? value.archived : false,
        order: typeof value.order === 'number' ? value.order : index,
        createdAt: typeof value.createdAt === 'number' ? value.createdAt : Date.now(),
        recurrenceSourceId: readLegacyId(value.recurrenceSourceId) ?? undefined,
        nextOccurrenceId: readLegacyId(value.nextOccurrenceId) ?? undefined,
    };
}

function showToast(message: string, type: 'success' | 'error' = 'success'): void {
    let container = document.querySelector<HTMLElement>('.toast-container');
    if (!container) {
        container = createElement('div', 'toast-container');
        document.body.appendChild(container);
    }
    const toast = createElement('div', `toast ${type}`, message);
    container.appendChild(toast);
    window.setTimeout(() => toast.remove(), 3200);
}

const ACCOUNTS_STORAGE_KEY = 'task-manager-accounts';
const REMEMBERED_USER_KEY = 'task-manager-remembered-user';
const SESSION_USER_KEY = 'task-manager-session-user';

function showAuthError(message: string): void {
    if (!authError) return;
    authError.textContent = message;
    authError.hidden = false;
}

function clearAuthError(): void {
    if (!authError) return;
    authError.textContent = '';
    authError.hidden = true;
}

function setAuthView(view: 'login' | 'register'): void {
    const showRegister = view === 'register';
    if (loginForm) loginForm.hidden = showRegister;
    if (registerForm) registerForm.hidden = !showRegister;
    showLoginBtn?.classList.toggle('active', !showRegister);
    showRegisterBtn?.classList.toggle('active', showRegister);
    if (authTitle) authTitle.textContent = showRegister ? 'Create your account' : 'Welcome back';
    if (authSubtitle) authSubtitle.textContent = showRegister
        ? 'Sign up to start organizing your tasks.'
        : 'Sign in to manage your tasks.';
    clearAuthError();
}

function readAccounts(): UserRecord[] {
    const stored = localStorage.getItem(ACCOUNTS_STORAGE_KEY);
    if (!stored) return [];
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) throw new Error('Stored account data is invalid.');
    const users: UserRecord[] = [];
    for (const candidate of parsed as unknown[]) {
        if (!isRecord(candidate)
            || typeof candidate.id !== 'string'
            || !candidate.id
            || typeof candidate.fullName !== 'string'
            || !candidate.fullName.trim()
            || typeof candidate.email !== 'string'
            || typeof candidate.passwordSalt !== 'string'
            || !/^[0-9a-f]{32}$/i.test(candidate.passwordSalt)
            || typeof candidate.passwordHash !== 'string'
            || !/^[0-9a-f]{64}$/i.test(candidate.passwordHash)) {
            throw new Error('Stored account data is invalid.');
        }
        users.push({
            id: candidate.id,
            fullName: candidate.fullName,
            email: candidate.email,
            passwordSalt: candidate.passwordSalt,
            passwordHash: candidate.passwordHash,
        });
    }
    return users;
}

function toHex(bytes: Uint8Array): string {
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array {
    const bytes = new Uint8Array(hex.length / 2);
    for (let index = 0; index < bytes.length; index += 1) {
        bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
    }
    return bytes;
}

async function hashPassword(password: string, salt: string): Promise<string> {
    const saltBuffer = new ArrayBuffer(salt.length / 2);
    new Uint8Array(saltBuffer).set(fromHex(salt));
    const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(password),
        'PBKDF2',
        false,
        ['deriveBits'],
    );
    const hash = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt: saltBuffer, iterations: 120_000 },
        key,
        256,
    );
    return toHex(new Uint8Array(hash));
}

function hashesMatch(left: string, right: string): boolean {
    if (left.length !== right.length) return false;
    let difference = 0;
    for (let index = 0; index < left.length; index += 1) {
        difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
    }
    return difference === 0;
}

function activateUser(user: UserRecord): void {
    tasks.length = 0;
    selectedTaskIds.clear();
    currentUser = { id: user.id, fullName: user.fullName, email: user.email };
    currentNav = 'dashboard';
    currentView = 'active';
    displayMode = 'list';
    if (searchInput) searchInput.value = '';
    if (statusFilter) statusFilter.value = 'Pending';
    if (categoryFilter) categoryFilter.value = 'All';
    if (priorityFilter) priorityFilter.value = 'All';
    if (sortTasks) sortTasks.value = 'created';
    document.querySelectorAll('.nav-item').forEach((item) => item.classList.remove('active'));
    document.querySelector('.nav-item[data-nav="dashboard"]')?.classList.add('active');
    listViewBtn?.classList.add('active');
    calendarViewBtn?.classList.remove('active');
    if (userDisplayName) userDisplayName.textContent = user.fullName;
    if (authShell) authShell.hidden = true;
    if (appShell) appShell.hidden = false;
    updateViewLayout();
    loadTasks();
}

function startSession(user: UserRecord, remember: boolean): void {
    if (remember) {
        localStorage.setItem(REMEMBERED_USER_KEY, user.id);
        sessionStorage.removeItem(SESSION_USER_KEY);
    } else {
        localStorage.removeItem(REMEMBERED_USER_KEY);
        sessionStorage.setItem(SESSION_USER_KEY, user.id);
    }
    activateUser(user);
}

function initializeAuth(): void {
    let accountLoadFailed = false;
    try {
        const users = readAccounts();
        const sessionId = localStorage.getItem(REMEMBERED_USER_KEY)
            ?? sessionStorage.getItem(SESSION_USER_KEY);
        const rememberedUser = users.find((user) => user.id === sessionId);
        if (rememberedUser) {
            activateUser(rememberedUser);
            return;
        }
        localStorage.removeItem(REMEMBERED_USER_KEY);
        sessionStorage.removeItem(SESSION_USER_KEY);
    } catch (error) {
        console.error('Unable to load account data:', error);
        accountLoadFailed = true;
    }
    setAuthView('login');
    if (authShell) authShell.hidden = false;
    if (appShell) appShell.hidden = true;
    if (accountLoadFailed) {
        showAuthError('Could not read local account data. It may be damaged; clear this app’s local storage to continue.');
    }
}

function logout(): void {
    saveTasks();
    currentUser = null;
    tasks.length = 0;
    selectedTaskIds.clear();
    localStorage.removeItem(REMEMBERED_USER_KEY);
    sessionStorage.removeItem(SESSION_USER_KEY);
    if (userDisplayName) userDisplayName.textContent = '';
    if (appShell) appShell.hidden = true;
    if (authShell) authShell.hidden = false;
    loginForm?.reset();
    registerForm?.reset();
    setAuthView('login');
}

function formatDueDate(date: string): string {
    if (!date) return 'No due date';
    const parsed = new Date(`${date}T00:00:00`);
    return Number.isNaN(parsed.getTime())
        ? 'No due date'
        : parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function getPriorityRank(priority: Priority): number {
    return priority === 'High' ? 0 : priority === 'Medium' ? 1 : 2;
}

function getVisibleTasks(): Task[] {
    const query = searchInput?.value.trim().toLowerCase() ?? '';
    const status = (statusFilter?.value ?? 'All') as StatusFilter;
    const category = categoryFilter?.value ?? 'All';
    const priority = priorityFilter?.value ?? 'All';
    const sort = (sortTasks?.value ?? 'created') as SortOption;
    const today = new Date();
    const todayString = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    const filtered = tasks.filter((task) => {
        if (task.archived !== (currentView === 'archived')) return false;
        const matchesSearch = task.title.toLowerCase().includes(query)
            || task.notes.toLowerCase().includes(query)
            || task.checklist.some((item) => item.text.toLowerCase().includes(query));
        const matchesStatus = currentNav === 'dashboard'
            ? !task.completed
            : currentNav === 'completed'
                ? task.completed
                : status === 'All'
                    || (status === 'Completed' && task.completed)
                    || (status === 'Pending' && !task.completed);
        const matchesCategory = category === 'All' || task.category === category;
        const matchesPriority = priority === 'All' || task.priority === priority;
        let matchesNav = true;
        if (currentNav === 'today') matchesNav = task.dueDate === todayString;
        if (currentNav === 'upcoming') matchesNav = Boolean(task.dueDate) && task.dueDate > todayString;
        return matchesSearch && matchesStatus && matchesCategory && matchesPriority && matchesNav;
    });

    if (sort !== 'created') {
        return filtered.sort((a, b) => {
            if (sort === 'dueDate') {
                if (!a.dueDate && b.dueDate) return 1;
                if (a.dueDate && !b.dueDate) return -1;
                return a.dueDate.localeCompare(b.dueDate);
            }
            if (sort === 'priority') return getPriorityRank(a.priority) - getPriorityRank(b.priority);
            return a.title.localeCompare(b.title);
        });
    }
    return filtered.sort((a, b) => a.order - b.order);
}

function updateStats(): void {
    const activeTasks = tasks.filter((task) => !task.archived);
    const completed = activeTasks.filter((task) => task.completed).length;
    const total = activeTasks.length;
    const today = new Date();
    const todayString = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const overdue = activeTasks.filter((task) =>
        !task.completed && Boolean(task.dueDate) && task.dueDate < todayString,
    ).length;
    const percentage = total === 0 ? 0 : Math.round((completed / total) * 100);
    if (totalTasksElement) totalTasksElement.textContent = total.toString();
    if (completedTasksElement) completedTasksElement.textContent = completed.toString();
    if (pendingTasksElement) pendingTasksElement.textContent = (total - completed).toString();
    if (overdueTasksElement) overdueTasksElement.textContent = overdue.toString();
    if (progressPercent) progressPercent.textContent = `${percentage}%`;
    if (progressBar) progressBar.style.width = `${percentage}%`;
}

function openDeleteDialog(task?: Task): void {
    pendingBulkDelete = false;
    pendingDeleteId = task?.id ?? null;
    if (deleteMessage) {
        deleteMessage.textContent = task
            ? `“${task.title}” will be permanently removed.`
            : 'The selected tasks will be permanently removed.';
    }
    deleteDialog?.showModal();
}

function createEditPanel(task: Task): HTMLDivElement {
    const panel = createElement('div', 'edit-panel');
    const titleInput = createElement('input');
    titleInput.value = task.title;

    const prioritySelect = createElement('select');
    (['Low', 'Medium', 'High'] as Priority[]).forEach((priority) => {
        const option = createElement('option', '', priority);
        option.value = priority;
        option.selected = priority === task.priority;
        prioritySelect.appendChild(option);
    });

    const categorySelect = createElement('select');
    (['Work', 'Personal', 'Shopping'] as Category[]).forEach((category) => {
        const option = createElement('option', '', category);
        option.value = category;
        option.selected = category === task.category;
        categorySelect.appendChild(option);
    });

    const dueDateInput = createElement('input');
    dueDateInput.type = 'date';
    dueDateInput.value = task.dueDate;

    const recurrenceSelect = createElement('select');
    (['None', 'Daily', 'Weekly', 'Monthly'] as Recurrence[]).forEach((recurrence) => {
        const option = createElement('option', '', recurrence);
        option.value = recurrence;
        option.selected = recurrence === task.recurrence;
        recurrenceSelect.appendChild(option);
    });

    const notesInput = createElement('textarea');
    notesInput.value = task.notes;
    notesInput.placeholder = 'Task notes';

    const actions = createElement('div', 'edit-actions');
    const cancelButton = createElement('button', 'cancel-btn', 'Cancel');
    cancelButton.type = 'button';
    const saveButton = createElement('button', 'save-btn', 'Save');
    saveButton.type = 'button';

    cancelButton.addEventListener('click', () => {
        editingTaskId = null;
        renderTasks();
    });
    saveButton.addEventListener('click', () => {
        const title = titleInput.value.trim();
        if (!title) {
            titleInput.focus();
            showToast('Task title cannot be empty', 'error');
            return;
        }
        task.title = title;
        task.priority = prioritySelect.value as Priority;
        task.category = categorySelect.value as Category;
        task.dueDate = dueDateInput.value;
        task.recurrence = recurrenceSelect.value as Recurrence;
        task.notes = notesInput.value.trim();
        editingTaskId = null;
        saveTasks();
        renderTasks();
        showToast('Task updated');
    });

    actions.append(cancelButton, saveButton);
    panel.append(titleInput, prioritySelect, categorySelect, dueDateInput, recurrenceSelect, notesInput, actions);
    return panel;
}

function createChecklist(task: Task): HTMLDivElement {
    const container = createElement('div', 'checklist-container');
    container.appendChild(createElement('h4', '', 'Checklist'));
    const completedCount = task.checklist.filter((item) => item.completed).length;
    container.appendChild(createElement('p', 'checklist-progress', `${completedCount}/${task.checklist.length} completed`));

    task.checklist.forEach((item) => {
        const row = createElement('div', 'checklist-item');
        const checkbox = createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = item.completed;
        const text = createElement('span', item.completed ? 'completed' : undefined, item.text);
        const removeButton = createElement('button', 'delete-checklist-btn', '×');
        removeButton.type = 'button';
        checkbox.addEventListener('change', () => {
            item.completed = checkbox.checked;
            renderTasks();
        });
        removeButton.addEventListener('click', () => {
            task.checklist = task.checklist.filter((candidate) => candidate.id !== item.id);
            renderTasks();
        });
        row.append(checkbox, text, removeButton);
        container.appendChild(row);
    });

    const form = createElement('div', 'checklist-form');
    const input = createElement('input');
    input.type = 'text';
    input.placeholder = 'Add checklist item...';
    const button = createElement('button', 'add-checklist-btn', 'Add');
    button.type = 'button';
    const addItem = (): void => {
        const text = input.value.trim();
        if (!text) return;
        task.checklist.push({ id: createId(), text, completed: false });
        renderTasks();
    };
    button.addEventListener('click', addItem);
    input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') addItem();
    });
    form.append(input, button);
    container.appendChild(form);
    return container;
}

function moveTaskOrder(draggedId: string, targetId: string): void {
    const dragged = tasks.find((task) => task.id === draggedId);
    const target = tasks.find((task) => task.id === targetId);
    if (!dragged || !target) return;
    const from = dragged.order;
    const to = target.order;
    tasks.forEach((task) => {
        if (from < to && task.order > from && task.order <= to) task.order -= 1;
        if (from > to && task.order >= to && task.order < from) task.order += 1;
    });
    dragged.order = to;
    saveTasks();
    renderTasks();
    showToast('Task reordered');
}

function addNextRecurrence(task: Task): void {
    if (task.recurrence === 'None') return;
    if (task.nextOccurrenceId && tasks.some((candidate) => candidate.id === task.nextOccurrenceId)) return;
    task.nextOccurrenceId = undefined;
    const sourceDate = task.dueDate ? new Date(`${task.dueDate}T00:00:00`) : new Date();
    if (task.recurrence === 'Daily') sourceDate.setDate(sourceDate.getDate() + 1);
    if (task.recurrence === 'Weekly') sourceDate.setDate(sourceDate.getDate() + 7);
    if (task.recurrence === 'Monthly') sourceDate.setMonth(sourceDate.getMonth() + 1);
    const dueDate = `${sourceDate.getFullYear()}-${String(sourceDate.getMonth() + 1).padStart(2, '0')}-${String(sourceDate.getDate()).padStart(2, '0')}`;
    const occurrenceId = createId();
    tasks.push({
        ...task,
        id: occurrenceId,
        completed: false,
        checklist: task.checklist.map((item) => ({ ...item, id: createId(), completed: false })),
        dueDate,
        order: tasks.reduce((maximum, item) => Math.max(maximum, item.order), -1) + 1,
        createdAt: Date.now(),
        recurrenceSourceId: task.id,
        nextOccurrenceId: undefined,
    });
    task.nextOccurrenceId = occurrenceId;
}

function removeTask(taskId: string): void {
    const index = tasks.findIndex((task) => task.id === taskId);
    if (index === -1) return;
    const [removedTask] = tasks.splice(index, 1);
    if (removedTask.recurrenceSourceId) {
        const source = tasks.find((task) => task.id === removedTask.recurrenceSourceId);
        if (source?.nextOccurrenceId === removedTask.id) source.nextOccurrenceId = undefined;
    }
}

function createTaskRow(task: Task): HTMLLIElement {
    const li = createElement('li');
    li.className = `task-item${selectedTaskIds.has(task.id) ? ' selected' : ''}`;
    li.draggable = true;
    li.dataset.taskId = task.id.toString();

    li.addEventListener('dragstart', (event) => {
        event.dataTransfer?.setData('text/plain', task.id.toString());
        li.classList.add('dragging');
    });
    li.addEventListener('dragend', () => li.classList.remove('dragging'));
    li.addEventListener('dragover', (event) => event.preventDefault());
    li.addEventListener('dragenter', (event) => event.preventDefault());
    li.addEventListener('drop', (event) => {
        event.preventDefault();
        const draggedId = event.dataTransfer?.getData('text/plain') ?? '';
        moveTaskOrder(draggedId, task.id);
    });

    if (editingTaskId === task.id) {
        li.appendChild(createEditPanel(task));
        return li;
    }

    const selectCheckbox = createElement('input');
    selectCheckbox.type = 'checkbox';
    selectCheckbox.className = 'task-select';
    selectCheckbox.checked = selectedTaskIds.has(task.id);
    selectCheckbox.setAttribute('aria-label', `Select ${task.title}`);
    selectCheckbox.addEventListener('change', () => {
        if (selectCheckbox.checked) selectedTaskIds.add(task.id);
        else selectedTaskIds.delete(task.id);
        updateBulkActions();
        renderTasks();
    });

    const completeCheckbox = createElement('input');
    completeCheckbox.type = 'checkbox';
    completeCheckbox.checked = task.completed;
    completeCheckbox.setAttribute('aria-label', `Mark ${task.title} complete`);
    completeCheckbox.addEventListener('change', () => {
        task.completed = completeCheckbox.checked;
        if (task.completed) addNextRecurrence(task);
        renderTasks();
        showToast(task.completed ? 'Task completed' : 'Task reopened');
    });

    const main = createElement('div', 'task-main');
    main.appendChild(createElement('span', `task-title${task.completed ? ' completed' : ''}`, task.title));
    const meta = createElement('div', 'task-meta');
    meta.appendChild(createElement('span', `badge priority-${task.priority.toLowerCase()}`, `${task.priority} priority`));
    meta.appendChild(createElement('span', 'badge', task.category));
    meta.appendChild(createElement('span', 'badge', formatDueDate(task.dueDate)));
    if (task.recurrence !== 'None') meta.appendChild(createElement('span', 'badge recurrence', `↻ ${task.recurrence}`));
    main.appendChild(meta);
    if (task.notes) main.appendChild(createElement('p', 'task-notes-text', task.notes));

    const actions = createElement('div', 'task-actions');
    if (currentView === 'active') {
        const editButton = createElement('button', 'edit-btn', 'Edit');
        editButton.type = 'button';
        editButton.addEventListener('click', () => {
            editingTaskId = task.id;
            renderTasks();
        });
        const archiveButton = createElement('button', 'archive-btn', 'Archive');
        archiveButton.type = 'button';
        archiveButton.addEventListener('click', () => {
            task.archived = true;
            renderTasks();
            showToast('Task archived');
        });
        actions.append(editButton, archiveButton);
    } else {
        const restoreButton = createElement('button', 'edit-btn', 'Restore');
        restoreButton.type = 'button';
        restoreButton.addEventListener('click', () => {
            task.archived = false;
            renderTasks();
            showToast('Task restored');
        });
        actions.append(restoreButton);
    }
    const deleteButton = createElement('button', 'delete-btn', 'Delete');
    deleteButton.type = 'button';
    deleteButton.addEventListener('click', () => openDeleteDialog(task));
    actions.append(deleteButton);

    li.append(selectCheckbox, completeCheckbox, main, actions, createChecklist(task));
    return li;
}

function renderCalendar(): void {
    if (!calendarView) return;
    calendarView.innerHTML = '';
    const year = calendarDate.getFullYear();
    const month = calendarDate.getMonth();
    const monthTitle = calendarDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

    const header = createElement('div', 'calendar-header');
    const previous = createElement('button', 'calendar-nav', '‹');
    previous.type = 'button';
    const title = createElement('h3', '', monthTitle);
    const next = createElement('button', 'calendar-nav', '›');
    next.type = 'button';
    previous.addEventListener('click', () => {
        calendarDate = new Date(year, month - 1, 1);
        renderCalendar();
    });
    next.addEventListener('click', () => {
        calendarDate = new Date(year, month + 1, 1);
        renderCalendar();
    });
    header.append(previous, title, next);
    calendarView.appendChild(header);

    const grid = createElement('div', 'calendar-grid');
    ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].forEach((day) => {
        grid.appendChild(createElement('div', 'calendar-weekday', day));
    });

    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    for (let index = 0; index < firstDay; index += 1) {
        grid.appendChild(createElement('div', 'calendar-day empty'));
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
        const dateString = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const dayCell = createElement('div', 'calendar-day');
        dayCell.appendChild(createElement('span', 'day-number', String(day)));
        tasks.filter((task) => !task.archived && task.dueDate === dateString).forEach((task) => {
            dayCell.appendChild(createElement('span', `calendar-task priority-${task.priority.toLowerCase()}`, task.title));
        });
        grid.appendChild(dayCell);
    }
    calendarView.appendChild(grid);
}

function updateBulkActions(): void {
    if (selectedCount) selectedCount.textContent = `${selectedTaskIds.size} selected`;
    bulkActions?.classList.toggle('visible', selectedTaskIds.size > 0);
}

function updateViewLayout(): void {
    const isDashboard = currentNav === 'dashboard';
    document.querySelectorAll<HTMLElement>('.dashboard-only').forEach((element) => {
        element.hidden = !isDashboard;
    });
    const headerActions = document.querySelector<HTMLElement>('.header-actions');
    if (headerActions) headerActions.hidden = !isDashboard;

    const titles: Record<string, [string, string]> = {
        dashboard: ['My Task Manager', 'Manage your daily tasks efficiently.'],
        all: ['My Tasks', 'View and manage all active tasks.'],
        today: ['Today', 'Tasks due today.'],
        upcoming: ['Upcoming', 'Tasks scheduled for the future.'],
        completed: ['Completed', 'Tasks you have completed.'],
        categories: ['Categories', 'Browse tasks by category.'],
        archived: ['Archive', 'Tasks moved out of the active list.'],
        settings: ['Settings', 'Personalize your task manager.'],
    };
    const [title, subtitle] = titles[currentNav] ?? titles.dashboard;
    if (pageTitle) pageTitle.textContent = title;
    if (pageSubtitle) pageSubtitle.textContent = subtitle;
}

function renderTasks(): void {
    if (!taskList || !calendarView) return;
    taskList.innerHTML = '';
    const visibleTasks = getVisibleTasks();
    if (displayMode === 'list') {
        taskList.hidden = false;
        calendarView.hidden = true;
        if (visibleTasks.length === 0) {
            taskList.appendChild(createElement('li', 'empty-state', 'No tasks match your view.'));
        } else {
            visibleTasks.forEach((task) => taskList.appendChild(createTaskRow(task)));
        }
    } else {
        taskList.hidden = true;
        calendarView.hidden = false;
        renderCalendar();
    }
    if (visibleCount) visibleCount.textContent = `${visibleTasks.length} ${visibleTasks.length === 1 ? 'task' : 'tasks'}`;
    updateStats();
    updateBulkActions();
    saveTasks();
}

function loadTasks(): void {
    if (!currentUser) return;
    const savedTasks = localStorage.getItem(`tasks:${currentUser.id}`);
    if (savedTasks) {
        try {
            const parsedTasks: unknown = JSON.parse(savedTasks);
            if (!Array.isArray(parsedTasks)) {
                throw new Error('Saved tasks must be an array.');
            }
            const usedIds = new Set<string>();
            let invalidCount = 0;
            parsedTasks.forEach((value: unknown, index: number) => {
                const task = normalizeTask(value, index, usedIds);
                if (task) tasks.push(task);
                else invalidCount += 1;
            });
            if (invalidCount > 0) {
                console.error(`Skipped ${invalidCount} invalid saved task record(s).`);
                showToast(`Skipped ${invalidCount} invalid saved task${invalidCount === 1 ? '' : 's'}`, 'error');
            }
        } catch (error) {
            console.error('Unable to load saved tasks:', error);
            showToast('Unable to load saved tasks', 'error');
        }
    }
    renderTasks();
}

function addTask(): void {
    const title = taskInput?.value.trim();
    if (!title) {
        taskInput?.focus();
        showToast('Please enter a task title', 'error');
        return;
    }
    tasks.push({
        id: createId(),
        title,
        completed: false,
        checklist: [],
        priority: (taskPriority?.value as Priority) ?? 'Medium',
        category: (taskCategory?.value as Category) ?? 'Personal',
        dueDate: taskDueDate?.value ?? '',
        notes: taskNotes?.value.trim() ?? '',
        recurrence: (taskRecurrence?.value as Recurrence) ?? 'None',
        archived: false,
        order: tasks.reduce((maximum, task) => Math.max(maximum, task.order), -1) + 1,
        createdAt: Date.now(),
    });
    if (taskInput) taskInput.value = '';
    if (taskNotes) taskNotes.value = '';
    if (taskDueDate) taskDueDate.value = '';
    renderTasks();
    showToast('Task added');
}

function downloadFile(filename: string, content: string, type: string): void {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
}

showLoginBtn?.addEventListener('click', () => setAuthView('login'));
showRegisterBtn?.addEventListener('click', () => setAuthView('register'));
document.querySelector('#loginToRegisterBtn')?.addEventListener('click', () => setAuthView('register'));
document.querySelector('#registerToLoginBtn')?.addEventListener('click', () => setAuthView('login'));
document.querySelector('#forgotPasswordBtn')?.addEventListener('click', () => {
    showAuthError('Password reset is not available in this local demo. Passwords are hashed and cannot be recovered.');
});

registerForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearAuthError();
    const fullName = registerName?.value.trim() ?? '';
    const email = registerEmail?.value.trim().toLowerCase() ?? '';
    const password = registerPassword?.value ?? '';
    const confirmation = confirmPassword?.value ?? '';

    if (!fullName || !email || !password) {
        showAuthError('Complete all fields to create your account.');
        return;
    }
    if (password.length < 8) {
        showAuthError('Use a password with at least 8 characters.');
        return;
    }
    if (password !== confirmation) {
        showAuthError('The passwords do not match.');
        return;
    }

    try {
        const users = readAccounts();
        if (users.some((user) => user.email === email)) {
            showAuthError('An account with this email already exists. Please log in.');
            return;
        }
        const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
        const user: UserRecord = {
            id: createId(),
            fullName,
            email,
            passwordSalt: salt,
            passwordHash: await hashPassword(password, salt),
        };
        localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify([...users, user]));

        const legacyTasks = localStorage.getItem('tasks');
        const userTasksKey = `tasks:${user.id}`;
        if (users.length === 0 && legacyTasks !== null && localStorage.getItem(userTasksKey) === null) {
            localStorage.setItem(userTasksKey, legacyTasks);
        }

        startSession(user, false);
        registerForm.reset();
        showToast(`Welcome, ${user.fullName}`);
    } catch (error) {
        console.error('Unable to create account:', error);
        showAuthError('Unable to create the account in this browser. Check storage availability and try again.');
    }
});

loginForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearAuthError();
    const email = loginEmail?.value.trim().toLowerCase() ?? '';
    const password = loginPassword?.value ?? '';

    try {
        const user = readAccounts().find((candidate) => candidate.email === email);
        if (!user || !password) {
            showAuthError('Email or password is incorrect.');
            return;
        }
        const submittedHash = await hashPassword(password, user.passwordSalt);
        if (!hashesMatch(submittedHash, user.passwordHash)) {
            showAuthError('Email or password is incorrect.');
            return;
        }
        startSession(user, rememberMe?.checked ?? false);
        loginForm.reset();
        showToast(`Welcome back, ${user.fullName}`);
    } catch (error) {
        console.error('Unable to log in:', error);
        showAuthError('Unable to log in using local account data. Check browser storage and try again.');
    }
});

document.querySelector('#logoutBtn')?.addEventListener('click', logout);

addTaskBtn?.addEventListener('click', addTask);
taskInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') addTask();
});
searchInput?.addEventListener('input', renderTasks);
statusFilter?.addEventListener('change', renderTasks);
categoryFilter?.addEventListener('change', renderTasks);
priorityFilter?.addEventListener('change', renderTasks);
sortTasks?.addEventListener('change', renderTasks);

listViewBtn?.addEventListener('click', () => {
    displayMode = 'list';
    listViewBtn.classList.add('active');
    calendarViewBtn?.classList.remove('active');
    renderTasks();
});
calendarViewBtn?.addEventListener('click', () => {
    displayMode = 'calendar';
    calendarViewBtn.classList.add('active');
    listViewBtn?.classList.remove('active');
    renderTasks();
});

document.querySelectorAll<HTMLButtonElement>('.nav-item').forEach((button) => {
    button.addEventListener('click', () => {
        currentView = button.dataset.view as 'active' | 'archived';
        currentNav = button.dataset.nav ?? 'all';
        if (currentNav === 'settings') {
            document.body.classList.toggle('dark-theme');
            localStorage.setItem('theme', document.body.classList.contains('dark-theme') ? 'dark' : 'light');
            showToast(document.body.classList.contains('dark-theme') ? 'Dark mode enabled' : 'Light mode enabled');
        }
        document.querySelectorAll('.nav-item').forEach((item) => item.classList.remove('active'));
        button.classList.add('active');
        selectedTaskIds.clear();
        updateViewLayout();
        renderTasks();
        sidebar?.classList.remove('open');
    });
});

document.querySelector('#menuButton')?.addEventListener('click', () => sidebar?.classList.toggle('open'));

document.querySelector('#themeToggle')?.addEventListener('click', () => {
    const dark = document.body.classList.toggle('dark-theme');
    localStorage.setItem('theme', dark ? 'dark' : 'light');
    showToast(dark ? 'Dark mode enabled' : 'Light mode enabled');
});

document.querySelector('#exportJsonBtn')?.addEventListener('click', () => {
    downloadFile('tasks.json', JSON.stringify(tasks, null, 2), 'application/json');
    showToast('Tasks exported as JSON');
});
document.querySelector('#exportCsvBtn')?.addEventListener('click', () => {
    const escapeCsv = (value: string): string => `"${value.replaceAll('"', '""')}"`;
    const rows = [
        'Title,Completed,Priority,Category,Due Date,Notes,Recurrence,Archived',
        ...tasks.map((task) => [
            task.title, task.completed ? 'true' : 'false', task.priority, task.category,
            task.dueDate, task.notes, task.recurrence, task.archived ? 'true' : 'false',
        ].map((value) => escapeCsv(value)).join(',')),
    ];
    downloadFile('tasks.csv', rows.join('\n'), 'text/csv');
    showToast('Tasks exported as CSV');
});

document.querySelector('#bulkCompleteBtn')?.addEventListener('click', () => {
    tasks.filter((task) => selectedTaskIds.has(task.id)).forEach((task) => {
        if (!task.completed) {
            task.completed = true;
            addNextRecurrence(task);
        }
    });
    selectedTaskIds.clear();
    renderTasks();
    showToast('Selected tasks completed');
});
document.querySelector('#bulkArchiveBtn')?.addEventListener('click', () => {
    tasks.filter((task) => selectedTaskIds.has(task.id)).forEach((task) => {
        task.archived = true;
    });
    selectedTaskIds.clear();
    renderTasks();
    showToast('Selected tasks archived');
});
document.querySelector('#bulkDeleteBtn')?.addEventListener('click', () => {
    pendingBulkDelete = true;
    pendingDeleteId = null;
    if (deleteMessage) deleteMessage.textContent = 'The selected tasks will be permanently removed.';
    deleteDialog?.showModal();
});

deleteDialog?.addEventListener('close', () => {
    if (deleteDialog.returnValue !== 'confirm') {
        pendingDeleteId = null;
        pendingBulkDelete = false;
        return;
    }
    if (pendingBulkDelete) {
        [...selectedTaskIds].forEach(removeTask);
        selectedTaskIds.clear();
        showToast('Selected tasks deleted');
    } else if (pendingDeleteId !== null) {
        removeTask(pendingDeleteId);
        showToast('Task deleted');
    }
    pendingDeleteId = null;
    pendingBulkDelete = false;
    renderTasks();
});

if (localStorage.getItem('theme') === 'dark') {
    document.body.classList.add('dark-theme');
}
updateViewLayout();
initializeAuth();
