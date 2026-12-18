import './style.css';
import type { User } from '@supabase/supabase-js';
import {
    backendConfigured, boardTasksMatch, createDefaultBoard, getBoardActivity, getBoardColumns, getBoardMembers, getBoardTasks, rememberBoardTasks,
    getPendingInvites, getProfileName, getUserBoards, inviteBoardMember, removeBoardMember,
    saveBoardColumns as persistBoardColumns, saveBoardTasks, supabase, updateMemberName, updateMemberRole,
    type BoardMember, type BoardRole, type BoardSummary, type PendingInvite, type TaskActivity,
} from './shared-backend';

type Priority = 'Low' | 'Medium' | 'High';
type Category = 'Work' | 'Personal' | 'Shopping';
type Recurrence = 'None' | 'Daily' | 'Weekly' | 'Monthly';
type StatusFilter = 'All' | 'Pending' | 'Completed';
type SortOption = 'created' | 'dueDate' | 'priority' | 'title';
type BoardColumn = string;
const DEFAULT_BOARD_COLUMNS: BoardColumn[] = ['To Do', 'In Progress', 'Done'];

interface ChecklistItem {
    id: string;
    text: string;
    completed: boolean;
}

interface Task {
    id: string;
    title: string;
    completed: boolean;
    column: BoardColumn;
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
    assignedTo?: string;
}

interface SessionUser {
    id: string;
    fullName: string;
    email: string;
    role: BoardRole;
}

const tasks: Task[] = [];
const selectedTaskIds = new Set<string>();
let currentUser: SessionUser | null = null;
let currentBoardId = '';
let userBoards: BoardSummary[] = [];
let boardMembers: BoardMember[] = [];
let boardActivity: TaskActivity[] = [];
let taskSaveTimer = 0;
let taskRevision = 0;
let taskDirty = false;
let taskSavesInFlight = 0;
let columnSavesInFlight = 0;
let lastTaskSaveAttempt = 0;
let boardSyncRunning = false;
let applyingRemoteTasks = false;
let lastActivityRefresh = 0;
let editingTaskId: string | null = null;
let pendingDeleteId: string | null = null;
let pendingBulkDelete = false;
let currentView: 'active' | 'archived' = 'active';
let currentNav = 'dashboard';
let displayMode: 'list' | 'board' | 'calendar' = 'list';
let boardColumns: BoardColumn[] = [...DEFAULT_BOARD_COLUMNS];
let calendarDate = new Date();

const taskInput = document.querySelector<HTMLInputElement>('#taskInput');
const taskPriority = document.querySelector<HTMLSelectElement>('#taskPriority');
const taskCategory = document.querySelector<HTMLSelectElement>('#taskCategory');
const taskDueDate = document.querySelector<HTMLInputElement>('#taskDueDate');
const taskRecurrence = document.querySelector<HTMLSelectElement>('#taskRecurrence');
const taskNotes = document.querySelector<HTMLTextAreaElement>('#taskNotes');
const taskAssignee = document.querySelector<HTMLSelectElement>('#taskAssignee');
const taskAssigneeField = document.querySelector<HTMLElement>('#taskAssigneeField');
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
const boardView = document.querySelector<HTMLElement>('#boardView');
const listViewBtn = document.querySelector<HTMLButtonElement>('#listViewBtn');
const boardViewBtn = document.querySelector<HTMLButtonElement>('#boardViewBtn');
const calendarViewBtn = document.querySelector<HTMLButtonElement>('#calendarViewBtn');
const selectedCount = document.querySelector<HTMLElement>('#selectedCount');
const bulkActions = document.querySelector<HTMLElement>('#bulkActions');
const sidebar = document.querySelector<HTMLElement>('#sidebar');
const pageTitle = document.querySelector<HTMLElement>('.app-header h1');
const pageSubtitle = document.querySelector<HTMLElement>('.app-header p');
const authShell = document.querySelector<HTMLElement>('#authShell');
const appShell = document.querySelector<HTMLElement>('.app-shell');
const startupShell = document.querySelector<HTMLElement>('#startupShell');
const loginForm = document.querySelector<HTMLFormElement>('#loginForm');
const registerForm = document.querySelector<HTMLFormElement>('#registerForm');
const loginEmail = document.querySelector<HTMLInputElement>('#loginEmail');
const loginPassword = document.querySelector<HTMLInputElement>('#loginPassword');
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
const boardSelector = document.querySelector<HTMLSelectElement>('#boardSelector');
const shareBoardBtn = document.querySelector<HTMLButtonElement>('#shareBoardBtn');
const teamNav = document.querySelector<HTMLButtonElement>('#teamNav');
const teamView = document.querySelector<HTMLElement>('#teamView');
const teamMembersGrid = document.querySelector<HTMLElement>('#teamMembersGrid');
const teamSummary = document.querySelector<HTMLElement>('#teamSummary');
const teamPendingList = document.querySelector<HTMLElement>('#teamPendingList');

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

function fillAssigneePicker(picker: HTMLSelectElement, selected = ''): void {
    picker.replaceChildren(createElement('option', '', 'Unassigned'));
    picker.options[0].value = '';
    boardMembers.filter((member) => member.role === 'employee').forEach((member) => {
        const option = createElement('option', '', member.name || member.email);
        option.value = member.userId;
        picker.appendChild(option);
    });
    if (selected && !Array.from(picker.options).some((option) => option.value === selected)) {
        const option = createElement('option', '', 'Former team member');
        option.value = selected;
        picker.appendChild(option);
    }
    picker.value = selected;
}

function assigneeName(task: Task): string | undefined {
    if (!task.assignedTo) return undefined;
    const member = boardMembers.find((candidate) => candidate.userId === task.assignedTo);
    return member?.name || member?.email || 'Former team member';
}

function updateBoardMemberCache(members: BoardMember[]): void {
    boardMembers = members;
    if (taskAssignee) fillAssigneePicker(taskAssignee, taskAssignee.value);
}

function saveTasks(): void {
    if (!currentBoardId || currentUser?.role === 'guest') return;
    const boardId = currentBoardId;
    const revision = ++taskRevision;
    taskDirty = true;
    const snapshot = structuredClone(tasks);
    window.clearTimeout(taskSaveTimer);
    taskSaveTimer = window.setTimeout(() => {
        taskSaveTimer = 0;
        taskSavesInFlight += 1;
        lastTaskSaveAttempt = Date.now();
        void saveBoardTasks(boardId, snapshot).then(() => {
            if (boardId === currentBoardId && revision === taskRevision) taskDirty = false;
        }).catch((error: unknown) => {
            console.error('Unable to save shared board tasks:', error);
            showToast('Could not sync tasks. Check your connection and permissions.', 'error');
        }).finally(() => {
            taskSavesInFlight -= 1;
        });
    }, 350);
}

function createId(): string {
    return crypto.randomUUID();
}

function saveBoardColumns(): void {
    if (!currentBoardId || currentUser?.role === 'guest') return;
    const boardId = currentBoardId;
    taskRevision += 1;
    columnSavesInFlight += 1;
    const names = [...boardColumns];
    void persistBoardColumns(boardId, names).catch((error: unknown) => {
        console.error('Unable to save board columns:', error);
        showToast('Could not sync board columns.', 'error');
    }).finally(() => { columnSavesInFlight -= 1; });
}

async function loadBoardColumns(boardId: string): Promise<void> {
    boardColumns = [...DEFAULT_BOARD_COLUMNS];
    try {
        const saved = await getBoardColumns(boardId);
        if (saved.length) boardColumns = saved;
    } catch (error) {
        console.error('Unable to load shared board columns:', error);
        showToast('Could not load board columns.', 'error');
    }
}

function hasOpenTaskEditor(): boolean {
    return Boolean(editingTaskId || document.querySelector('dialog[open], .dragging')
        || document.activeElement?.matches('.task-list input:not([type="checkbox"]), .task-list textarea, .task-list select')
        || document.querySelector('.board-add-form input:not(:placeholder-shown), .checklist-form input:not(:placeholder-shown)'));
}

async function syncBoardFromServer(): Promise<void> {
    if (!currentUser || !currentBoardId || appShell?.hidden || document.hidden || boardSyncRunning) return;
    if (taskDirty) {
        if (!taskSaveTimer && !taskSavesInFlight && Date.now() - lastTaskSaveAttempt > 10000) saveTasks();
        return;
    }
    if (taskSavesInFlight || columnSavesInFlight || hasOpenTaskEditor()) return;
    const boardId = currentBoardId;
    const revision = taskRevision;
    boardSyncRunning = true;
    try {
        const [remoteTasks, remoteColumns] = await Promise.all([
            getBoardTasks(boardId, false), getBoardColumns(boardId),
        ]);
        if (boardId !== currentBoardId || revision !== taskRevision || taskDirty
            || taskSavesInFlight || columnSavesInFlight || hasOpenTaskEditor()) return;
        const columns = remoteColumns.length ? remoteColumns : [...DEFAULT_BOARD_COLUMNS];
        remoteTasks.forEach((task) => { if (!columns.includes(task.column)) columns.push(task.column); });
        if (boardTasksMatch(tasks, remoteTasks) && JSON.stringify(boardColumns) === JSON.stringify(columns)) return;
        rememberBoardTasks(boardId, remoteTasks);
        tasks.splice(0, tasks.length, ...remoteTasks);
        boardColumns = columns;
        selectedTaskIds.forEach((id) => { if (!tasks.some((task) => task.id === id)) selectedTaskIds.delete(id); });
        applyingRemoteTasks = true;
        try {
            renderTasks();
        } finally {
            applyingRemoteTasks = false;
        }
    } catch (error) {
        console.warn('Could not refresh shared tasks:', error);
    } finally {
        boardSyncRunning = false;
    }
}

function runLiveUpdates(): void {
    if (document.hidden || !currentUser || !currentBoardId) return;
    void syncBoardFromServer();
    if (currentNav === 'activity' && !hasOpenTaskEditor() && Date.now() - lastActivityRefresh > 12000) {
        void loadActivityPage(true);
    }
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

async function activateBoard(board: BoardSummary, user: { id: string; fullName: string; email: string }): Promise<void> {
    window.clearTimeout(taskSaveTimer);
    taskSaveTimer = 0;
    taskDirty = false;
    taskRevision += 1;
    tasks.length = 0;
    selectedTaskIds.clear();
    currentBoardId = board.id;
    boardMembers = [];
    currentUser = { ...user, role: board.role };
    localStorage.setItem(`selected-board:${user.id}`, board.id);
    if (boardSelector) {
        boardSelector.innerHTML = '';
        userBoards.forEach((candidate) => {
            const option = createElement('option', '', candidate.name);
            option.value = candidate.id;
            option.selected = candidate.id === board.id;
            boardSelector.appendChild(option);
        });
        boardSelector.hidden = userBoards.length < 2;
    }
    if (shareBoardBtn) shareBoardBtn.hidden = board.role !== 'admin';
    if (teamNav) teamNav.hidden = board.role !== 'admin';
    const activityNav = document.querySelector<HTMLElement>('#activityNav');
    if (activityNav) activityNav.hidden = board.role !== 'admin';
    if (board.role !== 'admin' && (currentNav === 'team' || currentNav === 'activity')) {
        currentNav = 'dashboard';
        document.querySelectorAll('.nav-item').forEach((item) => item.classList.remove('active'));
        document.querySelector('.nav-item[data-nav="dashboard"]')?.classList.add('active');
    }
    const addTaskPanel = document.querySelector<HTMLElement>('.add-task-panel');
    if (addTaskPanel) addTaskPanel.hidden = board.role === 'guest';
    if (userDisplayName) userDisplayName.textContent = `${user.fullName} · ${board.role}`;
    await loadBoardColumns(board.id);
    try {
        boardMembers = await getBoardMembers(board.id);
    } catch {
        showToast('Could not load board members for task assignment.', 'error');
    }
    if (taskAssignee) fillAssigneePicker(taskAssignee);
    if (taskAssigneeField) taskAssigneeField.hidden = board.role !== 'admin';
    const loadedTasks = await getBoardTasks(board.id);
    tasks.push(...loadedTasks);
    tasks.forEach((task) => { if (!boardColumns.includes(task.column)) boardColumns.push(task.column); });
    if (authShell) authShell.hidden = true;
    if (appShell) appShell.hidden = false;
    if (startupShell) startupShell.hidden = true;
    updateViewLayout();
    renderTasks();
}

async function activateUser(user: { id: string; email?: string }): Promise<void> {
    const userInfo = { id: user.id, fullName: await getProfileName(user as User), email: user.email ?? '' };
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
    boardViewBtn?.classList.remove('active');
    calendarViewBtn?.classList.remove('active');
    if (userDisplayName) userDisplayName.textContent = userInfo.fullName;
    try {
        userBoards = await getUserBoards(user.id);
        if (!userBoards.length) {
            await createDefaultBoard();
            userBoards = await getUserBoards(user.id);
        }
        if (!userBoards.length) throw new Error('This account has no board access.');
        const rememberedId = localStorage.getItem(`selected-board:${user.id}`);
        const board = userBoards.find((candidate) => candidate.id === rememberedId) ?? userBoards[0];
        await activateBoard(board, userInfo);
    } catch (error) {
        console.error('Unable to load shared boards:', error);
        const message = typeof error === 'object' && error !== null && 'message' in error
            && typeof error.message === 'string'
            ? error.message
            : error instanceof Error ? error.message : '';
        showAuthError(message
            ? `Could not load your board: ${message}`
            : 'Could not load your board. Check your Supabase setup and database schema.');
        if (authShell) authShell.hidden = false;
        if (appShell) appShell.hidden = true;
        if (startupShell) startupShell.hidden = true;
    }
}

async function initializeAuth(): Promise<void> {
    if (!backendConfigured) {
        setAuthView('login');
        showAuthError('Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in a local .env file, then run the Supabase schema before signing in.');
        if (authShell) authShell.hidden = false;
        if (appShell) appShell.hidden = true;
        if (startupShell) startupShell.hidden = true;
        return;
    }
    const { data, error } = await supabase.auth.getSession();
    if (error) {
        setAuthView('login');
        showAuthError(error.message);
        if (authShell) authShell.hidden = false;
        if (appShell) appShell.hidden = true;
        if (startupShell) startupShell.hidden = true;
        return;
    }
    if (data.session?.user) await activateUser(data.session.user);
    else {
        setAuthView('login');
        if (authShell) authShell.hidden = false;
        if (appShell) appShell.hidden = true;
        if (startupShell) startupShell.hidden = true;
    }
}

async function logout(): Promise<void> {
    window.clearTimeout(taskSaveTimer);
    if (currentBoardId && currentUser?.role !== 'guest') {
        try {
            await saveBoardTasks(currentBoardId, tasks);
        } catch (error) {
            console.error('Unable to save before logout:', error);
            showToast('Some recent changes may not have synced.', 'error');
        }
    }
    const { error } = await supabase.auth.signOut();
    if (error) showToast(error.message, 'error');
    currentUser = null;
    currentBoardId = '';
    taskSaveTimer = 0;
    taskDirty = false;
    taskRevision += 1;
    userBoards = [];
    tasks.length = 0;
    selectedTaskIds.clear();
    if (userDisplayName) userDisplayName.textContent = '';
    if (shareBoardBtn) shareBoardBtn.hidden = true;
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
        const matchesStatus = displayMode === 'board'
            ? true
            : currentNav === 'dashboard'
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
            ? `“${task.title}” will be removed from the board. Its activity history will remain.`
            : 'The selected tasks will be removed from the board. Their activity history will remain.';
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
    const assigneePicker = createElement('select');
    assigneePicker.setAttribute('aria-label', 'Assign task to employee');
    fillAssigneePicker(assigneePicker, task.assignedTo);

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
        if (currentUser?.role === 'admin') task.assignedTo = assigneePicker.value || undefined;
        editingTaskId = null;
        saveTasks();
        renderTasks();
        showToast('Task updated');
    });

    actions.append(cancelButton, saveButton);
    panel.append(titleInput, prioritySelect, categorySelect, dueDateInput, recurrenceSelect);
    if (currentUser?.role === 'admin') panel.appendChild(assigneePicker);
    panel.append(notesInput, actions);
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
        checkbox.disabled = currentUser?.role === 'guest';
        const text = createElement('span', item.completed ? 'completed' : undefined, item.text);
        const removeButton = createElement('button', 'delete-checklist-btn', '×');
        removeButton.type = 'button';
        removeButton.hidden = currentUser?.role === 'guest';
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
    button.hidden = currentUser?.role === 'guest';
    input.disabled = currentUser?.role === 'guest';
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
        column: 'To Do',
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
    li.draggable = currentUser?.role !== 'guest';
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
    selectCheckbox.disabled = currentUser?.role === 'guest';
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
    completeCheckbox.disabled = currentUser?.role === 'guest';
    completeCheckbox.setAttribute('aria-label', `Mark ${task.title} complete`);
    completeCheckbox.addEventListener('change', () => {
        task.completed = completeCheckbox.checked;
        task.column = task.completed ? 'Done' : 'To Do';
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
    if (assigneeName(task)) meta.appendChild(createElement('span', 'badge assignee-badge', `Assigned to ${assigneeName(task)}`));
    if (task.recurrence !== 'None') meta.appendChild(createElement('span', 'badge recurrence', `↻ ${task.recurrence}`));
    main.appendChild(meta);
    if (task.notes) main.appendChild(createElement('p', 'task-notes-text', task.notes));

    const actions = createElement('div', 'task-actions');
    if (currentView === 'active' && currentUser?.role !== 'guest') {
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
    } else if (currentView !== 'active' && currentUser?.role !== 'guest') {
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

    if (currentUser?.role === 'guest') actions.hidden = true;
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

function renderBoard(visibleTasks: Task[]): void {
    if (!boardView) return;
    boardView.innerHTML = '';
    boardColumns.forEach((column) => {
        const columnTasks = visibleTasks.filter((task) => task.column === column);
        const lane = createElement('section', 'board-column');
        lane.dataset.column = column;
        lane.addEventListener('dragover', (event) => event.preventDefault());
        lane.addEventListener('drop', (event) => {
            event.preventDefault();
            if (currentUser?.role === 'guest') return;
            const taskId = event.dataTransfer?.getData('text/plain');
            const task = tasks.find((candidate) => candidate.id === taskId);
            if (!task || task.archived === (currentView !== 'archived')) return;
            task.column = column;
            task.completed = column === 'Done';
            if (task.completed) addNextRecurrence(task);
            renderTasks();
            showToast(`Moved to ${column}`);
        });
        const heading = createElement('h3', 'board-column-heading');
        const headingName = createElement('span', 'board-column-name', column);
        const renameButton = createElement('button', 'board-column-rename', 'Rename');
        renameButton.type = 'button';
        renameButton.hidden = currentUser?.role === 'guest';
        renameButton.addEventListener('click', () => {
            const updatedName = window.prompt('Rename this column', column)?.trim();
            if (!updatedName || updatedName === column) return;
            if (updatedName.length > 40 || boardColumns.some((candidate) => candidate.toLowerCase() === updatedName.toLowerCase())) {
                showToast('Choose a unique column name up to 40 characters', 'error');
                return;
            }
            boardColumns = boardColumns.map((candidate) => candidate === column ? updatedName : candidate);
            tasks.filter((task) => task.column === column).forEach((task) => { task.column = updatedName; });
            saveBoardColumns();
            renderTasks();
        });
        const deleteButton = createElement('button', 'board-column-delete', '×');
        deleteButton.type = 'button';
        deleteButton.hidden = currentUser?.role === 'guest';
        deleteButton.setAttribute('aria-label', `Delete ${column} column`);
        deleteButton.title = `Delete ${column} column`;
        deleteButton.addEventListener('click', () => {
            if (boardColumns.length <= 1) {
                showToast('Keep at least one board column', 'error');
                return;
            }
            const destination = boardColumns.find((candidate) => candidate !== column)!;
            const cardCount = tasks.filter((task) => task.column === column).length;
            const message = cardCount
                ? `Delete “${column}”? Its ${cardCount} ${cardCount === 1 ? 'card will' : 'cards will'} be moved to “${destination}”.`
                : `Delete the “${column}” column?`;
            if (!window.confirm(message)) return;
            boardColumns = boardColumns.filter((candidate) => candidate !== column);
            tasks.filter((task) => task.column === column).forEach((task) => {
                task.column = destination;
                task.completed = destination === 'Done';
            });
            saveBoardColumns();
            renderTasks();
            showToast(`Deleted ${column} column`);
        });
        heading.append(headingName, renameButton, deleteButton, createElement('span', 'board-column-count', String(columnTasks.length)));
        lane.appendChild(heading);
        const cards = createElement('div', 'board-cards');
        if (columnTasks.length === 0) cards.appendChild(createElement('p', 'board-empty', 'Drop a card here'));
        columnTasks.forEach((task) => {
            const card = createElement('article', 'board-card');
            card.draggable = currentUser?.role !== 'guest';
            card.addEventListener('dragstart', (event) => {
                event.dataTransfer?.setData('text/plain', task.id);
                if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
                card.classList.add('dragging');
            });
            card.addEventListener('dragend', () => card.classList.remove('dragging'));
            card.addEventListener('click', () => openCardDetails(task));
            card.setAttribute('role', 'button');
            card.tabIndex = 0;
            card.setAttribute('aria-label', `Edit ${task.title}`);
            card.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openCardDetails(task);
                }
            });
            card.appendChild(createElement('h4', 'board-card-title', task.title));
            const meta = createElement('div', 'board-card-meta');
            meta.appendChild(createElement('span', `badge priority-${task.priority.toLowerCase()}`, `${task.priority} priority`));
            meta.appendChild(createElement('span', 'badge', task.category));
            if (task.dueDate) meta.appendChild(createElement('span', 'badge', formatDueDate(task.dueDate)));
            if (assigneeName(task)) meta.appendChild(createElement('span', 'badge assignee-badge', `Assigned to ${assigneeName(task)}`));
            card.appendChild(meta);
            if (task.notes) card.appendChild(createElement('p', 'board-card-notes', task.notes));
            if (task.checklist.length) card.appendChild(createElement('span', 'board-checklist-count', `☑ ${task.checklist.filter((item) => item.completed).length}/${task.checklist.length}`));
            cards.appendChild(card);
        });
        const addForm = createElement('form', 'board-add-form');
        const addInput = createElement('input');
        addInput.type = 'text';
        addInput.maxLength = 200;
        addInput.placeholder = 'Add a card…';
        addInput.setAttribute('aria-label', `New card in ${column}`);
        addInput.disabled = currentUser?.role === 'guest';
        const addButton = createElement('button', '', 'Add');
        addButton.type = 'submit';
        addButton.disabled = currentUser?.role === 'guest';
        addForm.addEventListener('submit', (event) => {
            event.preventDefault();
            const title = addInput.value.trim();
            if (!title) return;
            addTask(title, column);
        });
        addForm.append(addInput, addButton);
        cards.appendChild(addForm);
        lane.appendChild(cards);
        boardView.appendChild(lane);
    });
    const addColumn = createElement('button', 'board-add-column', '+ Add column');
    addColumn.type = 'button';
    addColumn.hidden = currentUser?.role === 'guest';
    addColumn.addEventListener('click', () => {
        const name = window.prompt('Name your new column')?.trim();
        if (!name) return;
        if (name.length > 40 || boardColumns.some((column) => column.toLowerCase() === name.toLowerCase())) {
            showToast('Choose a unique column name up to 40 characters', 'error');
            return;
        }
        boardColumns.push(name);
        saveBoardColumns();
        renderTasks();
    });
    boardView.appendChild(addColumn);
}

function openCardDetails(task: Task): void {
    const dialog = createElement('dialog', 'card-detail-dialog');
    const form = createElement('form', 'card-detail-form');
    form.method = 'dialog';
    const heading = createElement('div', 'card-detail-heading');
    heading.appendChild(createElement('h2', '', 'Card details'));
    const closeButton = createElement('button', 'card-detail-close', '×');
    closeButton.type = 'button';
    closeButton.setAttribute('aria-label', 'Close card details');
    closeButton.addEventListener('click', () => dialog.close());
    heading.appendChild(closeButton);

    const titleInput = createElement('input');
    titleInput.type = 'text';
    titleInput.maxLength = 200;
    titleInput.required = true;
    titleInput.value = task.title;
    const prioritySelect = createElement('select');
    (['Low', 'Medium', 'High'] as Priority[]).forEach((priority) => {
        const option = createElement('option', '', priority);
        option.value = priority;
        option.selected = task.priority === priority;
        prioritySelect.appendChild(option);
    });
    const categorySelect = createElement('select');
    (['Work', 'Personal', 'Shopping'] as Category[]).forEach((category) => {
        const option = createElement('option', '', category);
        option.value = category;
        option.selected = task.category === category;
        categorySelect.appendChild(option);
    });
    const dueDateInput = createElement('input');
    dueDateInput.type = 'date';
    dueDateInput.value = task.dueDate;
    const recurrenceSelect = createElement('select');
    (['None', 'Daily', 'Weekly', 'Monthly'] as Recurrence[]).forEach((recurrence) => {
        const option = createElement('option', '', recurrence);
        option.value = recurrence;
        option.selected = task.recurrence === recurrence;
        recurrenceSelect.appendChild(option);
    });
    const notesInput = createElement('textarea');
    notesInput.rows = 4;
    notesInput.value = task.notes;
    notesInput.placeholder = 'Add notes…';
    const assigneePicker = createElement('select');
    fillAssigneePicker(assigneePicker, task.assignedTo);
    assigneePicker.disabled = currentUser?.role !== 'admin';

    const field = (label: string, control: HTMLElement): HTMLLabelElement => {
        const wrapper = createElement('label', 'card-detail-field');
        wrapper.append(createElement('span', '', label), control);
        return wrapper;
    };
    const detailsGrid = createElement('div', 'card-detail-grid');
    detailsGrid.append(field('Title', titleInput), field('Priority', prioritySelect), field('Category', categorySelect), field('Due date', dueDateInput), field('Repeats', recurrenceSelect));
    detailsGrid.append(field('Assign to', assigneePicker));
    const checklistSection = createElement('section', 'card-detail-checklist');
    const checklistHeading = createElement('h3', '', 'Checklist');
    const checklistRows = createElement('div', 'card-detail-checklist-rows');
    const draftChecklist = task.checklist.map((item) => ({ ...item }));
    const renderChecklistDraft = (): void => {
        checklistRows.innerHTML = '';
        if (!draftChecklist.length) checklistRows.appendChild(createElement('p', 'card-detail-empty', 'No checklist items yet.'));
        draftChecklist.forEach((item) => {
            const row = createElement('div', 'card-detail-checklist-row');
            const checkbox = createElement('input');
            checkbox.type = 'checkbox';
            checkbox.checked = item.completed;
            checkbox.setAttribute('aria-label', `Complete ${item.text}`);
            checkbox.addEventListener('change', () => { item.completed = checkbox.checked; });
            const text = createElement('span', item.completed ? 'completed' : undefined, item.text);
            const remove = createElement('button', 'card-detail-remove-item', 'Remove');
            remove.type = 'button';
            remove.addEventListener('click', () => {
                const index = draftChecklist.findIndex((candidate) => candidate.id === item.id);
                if (index >= 0) draftChecklist.splice(index, 1);
                renderChecklistDraft();
            });
            row.append(checkbox, text, remove);
            checklistRows.appendChild(row);
        });
    };
    renderChecklistDraft();
    const addItemForm = createElement('div', 'card-detail-add-item');
    const addItemInput = createElement('input');
    addItemInput.type = 'text';
    addItemInput.maxLength = 160;
    addItemInput.placeholder = 'Add checklist item…';
    const addItemButton = createElement('button', '', 'Add item');
    addItemButton.type = 'submit';
    const addChecklistItem = (): void => {
        const text = addItemInput.value.trim();
        if (!text) return;
        draftChecklist.push({ id: createId(), text, completed: false });
        addItemInput.value = '';
        renderChecklistDraft();
        addItemInput.focus();
    };
    addItemButton.addEventListener('click', addChecklistItem);
    addItemInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            addChecklistItem();
        }
    });
    addItemForm.append(addItemInput, addItemButton);
    checklistSection.append(checklistHeading, checklistRows, addItemForm);

    const footer = createElement('div', 'card-detail-actions');
    const cancel = createElement('button', 'card-detail-cancel', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', () => dialog.close());
    const save = createElement('button', 'card-detail-save', 'Save changes');
    save.type = 'submit';
    footer.append(cancel, save);
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (currentUser?.role === 'guest') return;
        const title = titleInput.value.trim();
        if (!title) {
            titleInput.focus();
            return;
        }
        task.title = title;
        task.priority = prioritySelect.value as Priority;
        task.category = categorySelect.value as Category;
        task.dueDate = dueDateInput.value;
        task.recurrence = recurrenceSelect.value as Recurrence;
        task.notes = notesInput.value.trim();
        if (currentUser?.role === 'admin') task.assignedTo = assigneePicker.value || undefined;
        task.checklist = draftChecklist;
        saveTasks();
        dialog.close();
        renderTasks();
        showToast('Card updated');
    });

    if (currentUser?.role === 'guest') {
        titleInput.disabled = true;
        prioritySelect.disabled = true;
        categorySelect.disabled = true;
        dueDateInput.disabled = true;
        recurrenceSelect.disabled = true;
        notesInput.disabled = true;
        checklistSection.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button').forEach((control) => { control.disabled = true; });
        form.querySelector('.card-detail-add-item')?.setAttribute('hidden', '');
        save.hidden = true;
        cancel.textContent = 'Close';
    }
    form.append(heading, detailsGrid, field('Notes', notesInput), checklistSection, footer);
    dialog.appendChild(form);
    document.body.appendChild(dialog);
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.showModal();
}

function updateBulkActions(): void {
    if (selectedCount) selectedCount.textContent = `${selectedTaskIds.size} selected`;
    bulkActions?.classList.toggle('visible', selectedTaskIds.size > 0);
}

function updateViewLayout(): void {
    const isDashboard = currentNav === 'dashboard';
    const isTeam = currentNav === 'team' && currentUser?.role === 'admin';
    const isActivity = currentNav === 'activity' && currentUser?.role === 'admin';
    document.querySelectorAll<HTMLElement>('.dashboard-only').forEach((element) => {
        element.hidden = !isDashboard;
    });
    document.querySelectorAll<HTMLElement>('.controls, .view-toolbar, .task-list').forEach((element) => {
        element.hidden = isTeam || isActivity;
    });
    if (teamView) teamView.hidden = !isTeam;
    const activityView = document.querySelector<HTMLElement>('#activityView');
    if (activityView) activityView.hidden = !isActivity;
    const headerActions = document.querySelector<HTMLElement>('.header-actions');
    if (headerActions) headerActions.hidden = !isDashboard;

    const titles: Record<string, [string, string]> = {
        dashboard: ['FlowBoard', 'Manage your daily tasks efficiently.'],
        all: ['My Tasks', 'View and manage all active tasks.'],
        today: ['Today', 'Tasks due today.'],
        upcoming: ['Upcoming', 'Tasks scheduled for the future.'],
        completed: ['Completed', 'Tasks you have completed.'],
        categories: ['Categories', 'Browse tasks by category.'],
        archived: ['Archive', 'Tasks moved out of the active list.'],
        settings: ['Settings', 'Personalize your task manager.'],
        team: ['Team', 'Manage members and their access to this board.'],
        activity: ['Activity', 'See task changes made by your team.'],
    };
    const [title, subtitle] = titles[currentNav] ?? titles.dashboard;
    if (pageTitle) pageTitle.textContent = title;
    if (pageSubtitle) pageSubtitle.textContent = subtitle;
}

function activityMemberName(id: string | null): string {
    if (!id) return 'System';
    const member = boardMembers.find((candidate) => candidate.userId === id);
    return member?.name || member?.email || 'Former member';
}

function renderActivityList(): void {
    const list = document.querySelector<HTMLElement>('#activityList');
    const summary = document.querySelector<HTMLElement>('#activitySummary');
    const filter = document.querySelector<HTMLSelectElement>('#activityMemberFilter');
    if (!list || !summary || !filter) return;
    list.replaceChildren();
    const entries = boardActivity.filter((entry) => !filter.value || (entry.actorId ?? 'system') === filter.value);
    summary.textContent = `${entries.length} ${entries.length === 1 ? 'activity' : 'activities'}`;
    if (!entries.length) {
        list.appendChild(createElement('p', 'team-empty-state', 'No task activity recorded yet. New changes will appear here.'));
        return;
    }
    entries.forEach((entry) => {
        const row = createElement('article', 'activity-row');
        const details = createElement('div', 'activity-details');
        const actions = entry.actions.map((action) => action === 'Assigned task' && entry.assignedTo
            ? `Assigned to ${activityMemberName(entry.assignedTo)}` : action).join(' · ');
        details.append(createElement('strong', '', entry.title), createElement('span', '', `${activityMemberName(entry.actorId)} · ${actions}`));
        const time = createElement('time', 'activity-time', new Date(entry.at).toLocaleString());
        time.dateTime = entry.at;
        row.append(details, time);
        list.appendChild(row);
    });
}

async function loadActivityPage(quiet = false): Promise<void> {
    if (currentUser?.role !== 'admin') return;
    const boardId = currentBoardId;
    const summary = document.querySelector<HTMLElement>('#activitySummary');
    const list = document.querySelector<HTMLElement>('#activityList');
    const filter = document.querySelector<HTMLSelectElement>('#activityMemberFilter');
    const refresh = document.querySelector<HTMLButtonElement>('#refreshActivityBtn');
    if (!summary || !list || !filter || !refresh) return;
    lastActivityRefresh = Date.now();
    if (!quiet) {
        summary.textContent = 'Loading activity…';
        refresh.disabled = true;
    }
    try {
        const [entries, members] = await Promise.all([getBoardActivity(boardId), getBoardMembers(boardId)]);
        if (boardId !== currentBoardId) return;
        updateBoardMemberCache(members);
        boardActivity = entries;
        if (!quiet || document.activeElement !== filter) {
            const selected = filter.value;
            filter.replaceChildren(createElement('option', '', 'All members'));
            filter.options[0].value = '';
            const actors = new Set(members.map((member) => member.userId));
            entries.forEach((entry) => actors.add(entry.actorId ?? 'system'));
            actors.forEach((id) => {
                const option = createElement('option', '', activityMemberName(id === 'system' ? null : id));
                option.value = id;
                filter.appendChild(option);
            });
            if (actors.has(selected)) filter.value = selected;
        }
        renderActivityList();
    } catch {
        if (!quiet) {
            summary.textContent = 'Could not load activity. Please refresh to try again.';
            list.replaceChildren();
        }
    } finally {
        refresh.disabled = false;
    }
}

async function renderTeamPage(): Promise<void> {
    if (!teamMembersGrid || !teamSummary || !teamPendingList || !currentUser || currentUser.role !== 'admin') return;
    const viewerId = currentUser.id;
    const boardId = currentBoardId;
    teamMembersGrid.replaceChildren();
    teamPendingList.replaceChildren();
    teamSummary.textContent = 'Loading team…';
    try {
        const [members, pending] = await Promise.all([getBoardMembers(boardId), getPendingInvites(boardId)]);
        if (boardId !== currentBoardId) return;
        updateBoardMemberCache(members);
        teamSummary.textContent = `${members.length} ${members.length === 1 ? 'member' : 'members'}`;
        if (!members.length) teamMembersGrid.appendChild(createElement('p', 'team-empty-state', 'No members on this board yet.'));
        members.forEach((member) => {
            const card = createElement('article', 'team-profile-card');
            const top = createElement('div', 'team-profile-top');
            const avatar = createElement('span', 'team-avatar', (member.name || member.email).slice(0, 1).toUpperCase());
            avatar.setAttribute('aria-hidden', 'true');
            const roleBadge = createElement('span', `team-role-badge role-${member.role}`, member.role);
            top.append(avatar, roleBadge);
            const name = createElement('h3', 'team-profile-name', member.name || 'Unnamed member');
            const email = createElement('p', 'team-profile-email', member.email);
            const controls = createElement('div', 'team-profile-controls');
            const roleLabel = createElement('label', 'team-role-label', 'Board role');
            const rolePicker = createElement('select', 'team-role-picker');
            rolePicker.setAttribute('aria-label', `Board role for ${member.email}`);
            (['admin', 'employee', 'guest'] as BoardRole[]).forEach((value) => {
                const option = createElement('option', '', value[0].toUpperCase() + value.slice(1));
                option.value = value;
                option.selected = value === member.role;
                rolePicker.appendChild(option);
            });
            rolePicker.disabled = member.userId === viewerId;
            rolePickerLabelAppend(roleLabel, rolePicker);
            rolePicker.addEventListener('change', async () => {
                rolePicker.disabled = true;
                try {
                    await updateMemberRole(boardId, member.userId, rolePicker.value as BoardRole);
                    showToast(`${member.name || member.email}’s role updated`);
                    await renderTeamPage();
                } catch (error) {
                    showToast(error instanceof Error ? error.message : 'Unable to update member role', 'error');
                    rolePicker.disabled = member.userId === currentUser?.id;
                    rolePicker.value = member.role;
                }
            });
            controls.appendChild(roleLabel);
            const actions = createElement('div', 'team-profile-actions');
            const editName = createElement('button', 'team-edit-name', 'Edit name');
            editName.type = 'button';
            editName.disabled = member.userId === viewerId;
            editName.addEventListener('click', async () => {
                const nextName = window.prompt('Update this member’s display name', member.name);
                if (nextName === null) return;
                const trimmedName = nextName.trim();
                if (!trimmedName || trimmedName.length > 100) {
                    showToast('Enter a display name between 1 and 100 characters.', 'error');
                    return;
                }
                editName.disabled = true;
                try {
                    await updateMemberName(boardId, member.userId, trimmedName);
                    showToast('Member profile updated');
                    await renderTeamPage();
                } catch (error) {
                    showToast(error instanceof Error ? error.message : 'Unable to update member profile', 'error');
                    editName.disabled = false;
                }
            });
            const remove = createElement('button', 'team-remove-member', 'Remove');
            remove.type = 'button';
            remove.disabled = member.userId === viewerId;
            remove.addEventListener('click', async () => {
                if (!window.confirm(`Remove ${member.email} from this board? Their account will remain active.`)) return;
                remove.disabled = true;
                try {
                    await removeBoardMember(boardId, member.userId);
                    showToast('Member removed from this board');
                    await renderTeamPage();
                } catch (error) {
                    showToast(error instanceof Error ? error.message : 'Unable to remove member', 'error');
                    remove.disabled = false;
                }
            });
            actions.append(editName, remove);
            card.append(top, name, email, controls, actions);
            teamMembersGrid.appendChild(card);
        });
        if (!pending.length) teamPendingList.appendChild(createElement('p', 'team-empty-state', 'No pending invitations.'));
        pending.forEach((invite) => {
            const row = createElement('div', 'team-pending-row');
            const details = createElement('div', 'team-pending-details');
            details.append(createElement('strong', '', invite.email), createElement('span', '', 'Waiting to join'));
            row.append(details, createElement('span', `team-role-badge role-${invite.role}`, invite.role));
            teamPendingList.appendChild(row);
        });
    } catch (error) {
        teamSummary.textContent = 'Unable to load team profiles';
        teamMembersGrid.replaceChildren(createElement('p', 'team-empty-state', error instanceof Error ? error.message : 'Please try again.'));
        teamPendingList.replaceChildren();
    }
}

function rolePickerLabelAppend(label: HTMLLabelElement, picker: HTMLSelectElement): void {
    label.appendChild(picker);
}

function renderTasks(): void {
    if (!taskList || !calendarView || !boardView) return;
    taskList.innerHTML = '';
    const visibleTasks = getVisibleTasks();
    if (displayMode === 'list') {
        taskList.hidden = false;
        boardView.hidden = true;
        calendarView.hidden = true;
        if (visibleTasks.length === 0) {
            taskList.appendChild(createElement('li', 'empty-state', 'No tasks match your view.'));
        } else {
            visibleTasks.forEach((task) => taskList.appendChild(createTaskRow(task)));
        }
    } else if (displayMode === 'calendar') {
        taskList.hidden = true;
        boardView.hidden = true;
        calendarView.hidden = false;
        renderCalendar();
    } else {
        taskList.hidden = true;
        calendarView.hidden = true;
        boardView.hidden = false;
        renderBoard(visibleTasks);
    }
    if (visibleCount) visibleCount.textContent = `${visibleTasks.length} ${visibleTasks.length === 1 ? 'task' : 'tasks'}`;
    updateStats();
    updateBulkActions();
    if (!applyingRemoteTasks) saveTasks();
}

function addTask(titleOverride?: string, column: BoardColumn = 'To Do'): void {
    if (currentUser?.role === 'guest') {
        showToast('Guests have view-only access', 'error');
        return;
    }
    const title = titleOverride ?? taskInput?.value.trim();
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
        priority: titleOverride ? 'Medium' : (taskPriority?.value as Priority) ?? 'Medium',
        category: titleOverride ? 'Personal' : (taskCategory?.value as Category) ?? 'Personal',
        dueDate: titleOverride ? '' : taskDueDate?.value ?? '',
        notes: titleOverride ? '' : taskNotes?.value.trim() ?? '',
        assignedTo: !titleOverride && currentUser?.role === 'admin' ? taskAssignee?.value || undefined : undefined,
        recurrence: titleOverride ? 'None' : (taskRecurrence?.value as Recurrence) ?? 'None',
        column,
        archived: false,
        order: tasks.reduce((maximum, task) => Math.max(maximum, task.order), -1) + 1,
        createdAt: Date.now(),
    });
    if (taskInput && !titleOverride) taskInput.value = '';
    if (!titleOverride && taskNotes) taskNotes.value = '';
    if (!titleOverride && taskDueDate) taskDueDate.value = '';
    if (!titleOverride && taskAssignee) taskAssignee.value = '';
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

async function openShareBoardDialog(): Promise<void> {
    if (!currentUser || currentUser.role !== 'admin') return;
    const dialog = createElement('dialog', 'share-board-dialog');
    const panel = createElement('section', 'share-board-panel');
    const heading = createElement('header', 'share-board-heading');
    heading.appendChild(createElement('h2', '', 'Share board'));
    const close = createElement('button', 'card-detail-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close share board');
    close.addEventListener('click', () => dialog.close());
    heading.appendChild(close);
    const inviteForm = createElement('form', 'share-board-invite');
    const email = createElement('input');
    email.type = 'email';
    email.required = true;
    email.placeholder = 'Email address';
    email.setAttribute('aria-label', 'Invitee email');
    const role = createElement('select');
    (['employee', 'guest'] as const).forEach((value) => {
        const option = createElement('option', '', value === 'employee' ? 'Employee' : 'Guest');
        option.value = value;
        role.appendChild(option);
    });
    const inviteButton = createElement('button', 'share-board-submit', 'Invite');
    inviteButton.type = 'submit';
    inviteForm.append(email, role, inviteButton);
    const helper = createElement('p', 'share-board-helper', 'We’ll email new users a secure invitation link. Existing accounts are added to this board right away.');
    const draftLink = createElement('a', 'share-board-draft', 'Open email draft');
    draftLink.hidden = true;
    const membersHeading = createElement('h3', 'share-board-section-title', 'Board members');
    const memberList = createElement('div', 'share-board-members');
    const inviteHeading = createElement('h3', 'share-board-section-title', 'Pending invites');
    const inviteList = createElement('div', 'share-board-pending');
    panel.append(heading, inviteForm, helper, draftLink, membersHeading, memberList, inviteHeading, inviteList);
    dialog.appendChild(panel);
    document.body.appendChild(dialog);
    dialog.addEventListener('close', () => dialog.remove(), { once: true });

    const refreshMembers = async (): Promise<void> => {
        memberList.innerHTML = '';
        inviteList.innerHTML = '';
        const [members, pending] = await Promise.all([getBoardMembers(currentBoardId), getPendingInvites(currentBoardId)]);
        updateBoardMemberCache(members);
        members.forEach((member: BoardMember) => {
            const row = createElement('div', 'share-board-member');
            const details = createElement('div', 'share-board-member-details');
            details.append(createElement('strong', '', member.name || member.email), createElement('span', '', member.email));
            const rolePicker = createElement('select');
            (['admin', 'employee', 'guest'] as BoardRole[]).forEach((value) => {
                const option = createElement('option', '', value[0].toUpperCase() + value.slice(1));
                option.value = value;
                option.selected = value === member.role;
                rolePicker.appendChild(option);
            });
            rolePicker.disabled = member.userId === currentUser?.id;
            rolePicker.setAttribute('aria-label', `Role for ${member.email}`);
            rolePicker.addEventListener('change', async () => {
                try {
                    await updateMemberRole(currentBoardId, member.userId, rolePicker.value as BoardRole);
                    await refreshMembers();
                    showToast('Member role updated');
                } catch (error) {
                    showToast(error instanceof Error ? error.message : 'Unable to update role', 'error');
                    await refreshMembers();
                }
            });
            const remove = createElement('button', 'share-board-remove', 'Remove');
            remove.type = 'button';
            remove.disabled = member.userId === currentUser?.id;
            remove.addEventListener('click', async () => {
                if (!window.confirm(`Remove ${member.email} from this board?`)) return;
                try {
                    await removeBoardMember(currentBoardId, member.userId);
                    await refreshMembers();
                    showToast('Member removed');
                } catch (error) {
                    showToast(error instanceof Error ? error.message : 'Unable to remove member', 'error');
                }
            });
            row.append(details, rolePicker, remove);
            memberList.appendChild(row);
        });
        if (!pending.length) inviteList.appendChild(createElement('p', 'share-board-empty', 'No pending invites.'));
        pending.forEach((invite: PendingInvite) => {
            const row = createElement('div', 'share-board-pending-row');
            row.append(createElement('span', '', invite.email), createElement('span', 'share-board-role', invite.role));
            inviteList.appendChild(row);
        });
    };
    inviteForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        inviteButton.disabled = true;
        draftLink.hidden = true;
        const inviteEmail = email.value.trim().toLowerCase();
        try {
            const result = await inviteBoardMember(currentBoardId, inviteEmail, role.value as 'employee' | 'guest');
            await refreshMembers();
            showToast(result === 'added' ? 'Member added to the board' : 'Invitation email sent');
            email.value = '';
        } catch (error) {
            await refreshMembers().catch(() => undefined);
            const message = error instanceof Error ? error.message : 'Unable to invite member';
            if (message.startsWith('Invite saved, but its email could not be sent:')) {
                const body = `You’ve been invited to FlowBoard. Open ${window.location.origin}/ and create an account using ${inviteEmail} to access the board.`;
                draftLink.href = `mailto:${encodeURIComponent(inviteEmail)}?subject=${encodeURIComponent('FlowBoard invitation')}&body=${encodeURIComponent(body)}`;
                draftLink.hidden = false;
            }
            showToast(message, 'error');
        } finally {
            inviteButton.disabled = false;
        }
    });
    try {
        await refreshMembers();
        dialog.showModal();
    } catch (error) {
        dialog.remove();
        const message = typeof error === 'object' && error !== null && 'message' in error
            && typeof error.message === 'string'
            ? error.message
            : error instanceof Error ? error.message : '';
        showToast(message || 'Unable to load board members', 'error');
    }
}

showLoginBtn?.addEventListener('click', () => setAuthView('login'));
showRegisterBtn?.addEventListener('click', () => setAuthView('register'));
document.querySelector('#loginToRegisterBtn')?.addEventListener('click', () => setAuthView('register'));
document.querySelector('#registerToLoginBtn')?.addEventListener('click', () => setAuthView('login'));
document.querySelector('#forgotPasswordBtn')?.addEventListener('click', () => {
    const email = loginEmail?.value.trim();
    if (!email) {
        showAuthError('Enter your email first to receive a password reset link.');
        return;
    }
    void supabase.auth.resetPasswordForEmail(email).then(({ error }) => {
        if (error) showAuthError(error.message);
        else showAuthError('If that email is registered, a password reset link will arrive shortly.');
    });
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

    const { data, error } = await supabase.auth.signUp({
        email, password, options: { data: { full_name: fullName } },
    });
    if (error) {
        showAuthError(error.message);
        return;
    }
    registerForm?.reset();
    if (data.session && data.user) {
        await activateUser(data.user);
        showToast(`Welcome, ${fullName}`);
    } else {
        setAuthView('login');
        showAuthError('Check your email to confirm the account, then sign in using the invited email address.');
    }
});

loginForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearAuthError();
    const email = loginEmail?.value.trim().toLowerCase() ?? '';
    const password = loginPassword?.value ?? '';

    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
        showAuthError(error.message);
        return;
    }
    if (!data.user) {
        showAuthError('Sign-in did not return an account. Please try again.');
        return;
    }
    loginForm?.reset();
    await activateUser(data.user);
});

document.querySelector('#logoutBtn')?.addEventListener('click', logout);
shareBoardBtn?.addEventListener('click', () => { void openShareBoardDialog(); });
document.querySelector('#teamInviteBtn')?.addEventListener('click', () => { void openShareBoardDialog(); });
boardSelector?.addEventListener('change', async () => {
    const selected = userBoards.find((board) => board.id === boardSelector.value);
    if (!selected || !currentUser) return;
    try {
        if (currentUser.role !== 'guest') await saveBoardTasks(currentBoardId, tasks);
        await activateBoard(selected, { id: currentUser.id, fullName: currentUser.fullName, email: currentUser.email });
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Unable to switch boards', 'error');
    }
});

addTaskBtn?.addEventListener('click', () => addTask());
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
    boardViewBtn?.classList.remove('active');
    calendarViewBtn?.classList.remove('active');
    renderTasks();
});
boardViewBtn?.addEventListener('click', () => {
    displayMode = 'board';
    boardViewBtn.classList.add('active');
    listViewBtn?.classList.remove('active');
    calendarViewBtn?.classList.remove('active');
    renderTasks();
});
calendarViewBtn?.addEventListener('click', () => {
    displayMode = 'calendar';
    calendarViewBtn.classList.add('active');
    boardViewBtn?.classList.remove('active');
    listViewBtn?.classList.remove('active');
    renderTasks();
});

document.querySelectorAll<HTMLButtonElement>('.nav-item').forEach((button) => {
    button.addEventListener('click', () => {
        currentView = button.dataset.view as 'active' | 'archived';
        currentNav = button.dataset.nav ?? 'all';
        if ((currentNav === 'team' || currentNav === 'activity') && currentUser?.role !== 'admin') currentNav = 'dashboard';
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
        if (currentNav === 'team') void renderTeamPage();
        if (currentNav === 'activity') void loadActivityPage();
        sidebar?.classList.remove('open');
    });
});

document.querySelector('#refreshActivityBtn')?.addEventListener('click', () => { void loadActivityPage(); });
document.querySelector('#activityMemberFilter')?.addEventListener('change', renderActivityList);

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
            task.column = 'Done';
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
    if (deleteMessage) deleteMessage.textContent = 'The selected tasks will be removed from the board. Their activity history will remain.';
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
window.setInterval(runLiveUpdates, 4000);
document.addEventListener('visibilitychange', runLiveUpdates);
window.addEventListener('online', runLiveUpdates);
