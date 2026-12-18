-- Store task history, including tasks deleted from the board.
alter table public.tasks
  add column if not exists deleted_at timestamptz,
  add column if not exists activity jsonb not null default '[]'::jsonb;

create or replace function public.record_task_activity()
returns trigger language plpgsql set search_path = public as $$
declare
  actions text[] := array[]::text[];
begin
  if tg_op = 'INSERT' then
    actions := array['Created task'];
  else
    if old.deleted_at is null and new.deleted_at is not null then
      actions := array['Deleted task'];
    else
      if new.completed is distinct from old.completed then
        actions := array_append(actions, case when new.completed then 'Completed task' else 'Reopened task' end);
      end if;
      if new.column_name is distinct from old.column_name then actions := array_append(actions, 'Moved task'); end if;
      if new.assigned_to is distinct from old.assigned_to then
        actions := array_append(actions, case when new.assigned_to is null then 'Unassigned task' else 'Assigned task' end);
      end if;
      if new.archived is distinct from old.archived then
        actions := array_append(actions, case when new.archived then 'Archived task' else 'Restored task' end);
      end if;
      if row(new.title, new.priority, new.category, new.due_date, new.notes, new.recurrence, new.checklist)
        is distinct from row(old.title, old.priority, old.category, old.due_date, old.notes, old.recurrence, old.checklist) then
        actions := array_append(actions, 'Edited task');
      end if;
      if new.task_order is distinct from old.task_order then actions := array_append(actions, 'Reordered task'); end if;
    end if;
    new.activity := old.activity;
  end if;
  if cardinality(actions) > 0 then
    new.activity := new.activity || jsonb_build_array(jsonb_build_object(
      'id', gen_random_uuid(), 'actor_id', auth.uid(), 'at', clock_timestamp(),
      'title', new.title, 'actions', actions, 'assigned_to', new.assigned_to
    ));
  end if;
  return new;
end;
$$;

drop trigger if exists task_activity on public.tasks;
create trigger task_activity before insert or update on public.tasks
for each row execute function public.record_task_activity();
