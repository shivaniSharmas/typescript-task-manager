import { createClient, type User } from '@supabase/supabase-js';

const projectUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const publicKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
    || import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined;

export const backendConfigured = Boolean(projectUrl && publicKey);
export const supabase = createClient(
    projectUrl || 'https://configuration-needed.supabase.co',
    publicKey || 'configuration-needed',
);

export type BoardRole = 'admin' | 'employee' | 'guest';
export interface BoardSummary { id: string; name: string; role: BoardRole; }
export interface BoardMember { userId: string; name: string; email: string; role: BoardRole; }
export interface PendingInvite { id: string; email: string; role: Exclude<BoardRole, 'admin'>; }
export interface TaskActivity {
    id: string; actorId: string | null; at: string; title: string; actions: string[]; assignedTo: string | null;
}
export interface SharedTask {
    id: string; title: string; completed: boolean; column: string; checklist: { id: string; text: string; completed: boolean }[];
    priority: 'Low' | 'Medium' | 'High'; category: 'Work' | 'Personal' | 'Shopping'; dueDate: string; notes: string;
    recurrence: 'None' | 'Daily' | 'Weekly' | 'Monthly'; archived: boolean; order: number; createdAt: number;
    recurrenceSourceId?: string; nextOccurrenceId?: string; assignedTo?: string;
}

function taskRow(boardId: string, task: SharedTask) {
    return {
        id: task.id, board_id: boardId, title: task.title, completed: task.completed, column_name: task.column,
        checklist: structuredClone(task.checklist), priority: task.priority, category: task.category, due_date: task.dueDate || null,
        notes: task.notes, recurrence: task.recurrence, archived: task.archived, task_order: task.order,
        created_at: new Date(task.createdAt).toISOString(), recurrence_source_id: task.recurrenceSourceId ?? null,
        next_occurrence_id: task.nextOccurrenceId ?? null, assigned_to: task.assignedTo ?? null,
    };
}

type TaskRow = ReturnType<typeof taskRow>;
const savedTaskRows = new Map<string, Map<string, TaskRow>>();
const pendingTaskSaves = new Map<string, Promise<void>>();

export function rememberBoardTasks(boardId: string, tasks: SharedTask[]): void {
    savedTaskRows.set(boardId, new Map(tasks.map((task) => [task.id, taskRow(boardId, task)])));
}

export function boardTasksMatch(first: SharedTask[], second: SharedTask[]): boolean {
    const signature = (tasks: SharedTask[]): string => JSON.stringify(
        tasks.map((task) => taskRow('', task)).sort((a, b) => a.id.localeCompare(b.id)),
    );
    return signature(first) === signature(second);
}

export async function getProfileName(user: User): Promise<string> {
    const { data } = await supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle();
    if (typeof data?.full_name === 'string' && data.full_name.trim()) return data.full_name.trim();
    return typeof user.user_metadata.full_name === 'string' && user.user_metadata.full_name.trim()
        ? user.user_metadata.full_name.trim()
        : user.email ?? 'User';
}

export async function getUserBoards(userId: string): Promise<BoardSummary[]> {
    const { data, error } = await supabase.from('board_members')
        .select('role, boards!inner(id, name, created_at)')
        .eq('user_id', userId).order('created_at', { referencedTable: 'boards', ascending: true });
    if (error) throw error;
    return (data ?? []).map((row) => {
        const board = row.boards as unknown as { id: string; name: string };
        return { id: board.id, name: board.name, role: row.role as BoardRole };
    });
}

export async function createDefaultBoard(): Promise<void> {
    const { error } = await supabase.rpc('create_default_board');
    if (error) throw error;
}

export async function getBoardColumns(boardId: string): Promise<string[]> {
    const { data, error } = await supabase.from('board_columns').select('name').eq('board_id', boardId).order('position');
    if (error) throw error;
    return (data ?? []).map((row) => row.name as string);
}

export async function saveBoardColumns(boardId: string, names: string[]): Promise<void> {
    const rows = names.map((name, position) => ({ board_id: boardId, name, position }));
    const { error: saveError } = await supabase.from('board_columns').upsert(rows, { onConflict: 'board_id,name' });
    if (saveError) throw saveError;
    const { data, error: listError } = await supabase.from('board_columns').select('id,name').eq('board_id', boardId);
    if (listError) throw listError;
    const removed = (data ?? []).filter((row) => !names.includes(row.name as string)).map((row) => row.id as string);
    if (removed.length) {
        const { error } = await supabase.from('board_columns').delete().in('id', removed);
        if (error) throw error;
    }
}

export async function getBoardTasks(boardId: string, remember = true): Promise<SharedTask[]> {
    const data: Record<string, unknown>[] = [];
    for (let offset = 0; ; offset += 1000) {
        const result = await supabase.from('tasks')
            .select('id,title,completed,column_name,checklist,priority,category,due_date,notes,recurrence,archived,task_order,created_at,recurrence_source_id,next_occurrence_id,assigned_to')
            .eq('board_id', boardId).is('deleted_at', null).order('task_order').order('id').range(offset, offset + 999);
        if (result.error) throw result.error;
        data.push(...(result.data ?? []));
        if (!result.data || result.data.length < 1000) break;
    }
    const tasks = (data ?? []).map((row) => ({
        id: row.id as string, title: row.title as string, completed: row.completed as boolean, column: row.column_name as string,
        checklist: row.checklist as SharedTask['checklist'], priority: row.priority as SharedTask['priority'],
        category: row.category as SharedTask['category'], dueDate: (row.due_date as string | null) ?? '',
        notes: row.notes as string, recurrence: row.recurrence as SharedTask['recurrence'], archived: row.archived as boolean,
        order: row.task_order as number, createdAt: new Date(row.created_at as string).getTime(),
        recurrenceSourceId: (row.recurrence_source_id as string | null) ?? undefined,
        nextOccurrenceId: (row.next_occurrence_id as string | null) ?? undefined,
        assignedTo: (row.assigned_to as string | null) ?? undefined,
    }));
    if (remember) rememberBoardTasks(boardId, tasks);
    return tasks;
}

export async function getBoardActivity(boardId: string): Promise<TaskActivity[]> {
    const activity: TaskActivity[] = [];
    for (let offset = 0; ; offset += 1000) {
        const { data, error } = await supabase.from('tasks').select('activity')
            .eq('board_id', boardId).order('id').range(offset, offset + 999);
        if (error) throw error;
        for (const row of data ?? []) {
            const entries = row.activity as { id: string; actor_id: string | null; at: string; title: string; actions: string[]; assigned_to: string | null }[];
            for (const entry of entries ?? []) {
                activity.push({ id: entry.id, actorId: entry.actor_id, at: entry.at, title: entry.title, actions: entry.actions, assignedTo: entry.assigned_to });
            }
        }
        if (!data || data.length < 1000) break;
    }
    return activity.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export async function saveBoardTasks(boardId: string, tasks: SharedTask[]): Promise<void> {
    const rows = new Map(tasks.map((task) => [task.id, structuredClone(taskRow(boardId, task))]));
    const previousSave = pendingTaskSaves.get(boardId) ?? Promise.resolve();
    const save = previousSave.catch(() => undefined).then(async () => {
        const previous = savedTaskRows.get(boardId) ?? new Map<string, TaskRow>();
        const added = [...rows.values()].filter((row) => !previous.has(row.id));
        if (added.length) {
            const { error } = await supabase.from('tasks').upsert(added);
            if (error) throw error;
        }
        for (const [id, row] of rows) {
            const old = previous.get(id);
            if (!old) continue;
            const changes = Object.fromEntries(Object.entries(row).filter(([key, value]) =>
                key !== 'id' && key !== 'board_id' && JSON.stringify(value) !== JSON.stringify(old[key as keyof TaskRow]),
            ));
            if (!Object.keys(changes).length) continue;
            const { error } = await supabase.from('tasks').update(changes).eq('board_id', boardId).eq('id', id).is('deleted_at', null);
            if (error) throw error;
        }
        const removed = [...previous.keys()].filter((id) => !rows.has(id));
        if (removed.length) {
            const { error } = await supabase.from('tasks').update({
                deleted_at: new Date().toISOString(), notes: '', checklist: [], assigned_to: null,
            })
                .eq('board_id', boardId).in('id', removed).is('deleted_at', null);
            if (error) throw error;
        }
        savedTaskRows.set(boardId, rows);
    });
    pendingTaskSaves.set(boardId, save);
    try {
        await save;
    } finally {
        if (pendingTaskSaves.get(boardId) === save) pendingTaskSaves.delete(boardId);
    }
}

export async function getBoardMembers(boardId: string): Promise<BoardMember[]> {
    const { data, error } = await supabase.from('board_members')
        .select('user_id, role, profiles!inner(full_name,email)').eq('board_id', boardId);
    if (error) throw error;
    return (data ?? []).map((row) => {
        const profile = row.profiles as unknown as { full_name: string; email: string };
        return { userId: row.user_id as string, role: row.role as BoardRole, name: profile.full_name, email: profile.email };
    });
}

export async function getPendingInvites(boardId: string): Promise<PendingInvite[]> {
    const { data, error } = await supabase.from('board_invites').select('id,email,role')
        .eq('board_id', boardId).is('accepted_at', null);
    if (error) throw error;
    return (data ?? []).map((row) => ({ id: row.id as string, email: row.email as string, role: row.role as PendingInvite['role'] }));
}

export async function inviteBoardMember(boardId: string, email: string, role: Exclude<BoardRole, 'admin'>): Promise<'added' | 'invited'> {
    const { data, error } = await supabase.rpc('invite_board_member', { target_board: boardId, invite_email: email, invite_role: role });
    if (error) throw error;
    const result = data as 'added' | 'invited';
    if (result === 'invited') {
        const { data: emailResult, error: emailError } = await supabase.functions.invoke<{ sent: boolean; error?: string }>('send-board-invite', {
            body: { boardId, email: email.trim().toLowerCase(), role },
        });
        if (emailError) {
            let detail = emailError.message;
            const context = (emailError as { context?: unknown }).context;
            if (context instanceof Response) {
                const body = await context.clone().json().catch(() => null) as { error?: unknown } | null;
                if (typeof body?.error === 'string') detail = body.error;
            }
            throw new Error(`Invite saved, but its email could not be sent: ${detail}`);
        }
        if (!emailResult?.sent) {
            throw new Error(`Invite saved, but its email could not be sent: ${emailResult?.error ?? 'Invitation service returned no confirmation.'}`);
        }
    }
    return result;
}

export async function updateMemberRole(boardId: string, userId: string, role: BoardRole): Promise<void> {
    const { error } = await supabase.rpc('change_board_member_role', { target_board: boardId, target_user: userId, new_role: role });
    if (error) throw error;
}

export async function updateMemberName(boardId: string, userId: string, fullName: string): Promise<void> {
    const { error } = await supabase.rpc('update_board_member_name', {
        target_board: boardId,
        target_user: userId,
        new_name: fullName.trim(),
    });
    if (error) throw error;
}

export async function removeBoardMember(boardId: string, userId: string): Promise<void> {
    const { error } = await supabase.rpc('remove_board_member', { target_board: boardId, target_user: userId });
    if (error) throw error;
}
