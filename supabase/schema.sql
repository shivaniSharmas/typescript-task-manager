-- Run this once in the Supabase SQL Editor for the project.
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text not null,
  created_at timestamptz not null default now()
);

create table public.boards (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'My Board',
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.board_members (
  board_id uuid not null references public.boards(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('admin', 'employee', 'guest')),
  created_at timestamptz not null default now(),
  primary key (board_id, user_id)
);

create table public.board_columns (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.boards(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  position integer not null default 0,
  unique (board_id, name)
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.boards(id) on delete cascade,
  title text not null,
  completed boolean not null default false,
  column_name text not null default 'To Do',
  checklist jsonb not null default '[]'::jsonb,
  priority text not null default 'Medium' check (priority in ('Low', 'Medium', 'High')),
  category text not null default 'Personal' check (category in ('Work', 'Personal', 'Shopping')),
  due_date date,
  notes text not null default '',
  recurrence text not null default 'None' check (recurrence in ('None', 'Daily', 'Weekly', 'Monthly')),
  archived boolean not null default false,
  task_order integer not null default 0,
  created_at timestamptz not null default now(),
  recurrence_source_id uuid,
  next_occurrence_id uuid,
  assigned_to uuid references public.profiles(id) on delete set null
);

create table public.board_invites (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.boards(id) on delete cascade,
  email text not null,
  role text not null check (role in ('employee', 'guest')),
  invited_by uuid not null references auth.users(id) on delete cascade,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (board_id, email)
);

create or replace function public.is_board_member(target_board uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.board_members where board_id = target_board and user_id = auth.uid());
$$;

create or replace function public.has_board_role(target_board uuid, allowed_roles text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.board_members where board_id = target_board and user_id = auth.uid() and role = any(allowed_roles));
$$;

create or replace function public.create_default_board()
returns uuid language plpgsql security definer set search_path = public as $$
declare new_board uuid;
begin
  insert into public.boards (name, owner_id) values ('My Board', auth.uid()) returning id into new_board;
  insert into public.board_members (board_id, user_id, role) values (new_board, auth.uid(), 'admin');
  insert into public.board_columns (board_id, name, position) values
    (new_board, 'To Do', 0), (new_board, 'In Progress', 1), (new_board, 'Done', 2);
  return new_board;
end;
$$;

create or replace function public.invite_board_member(target_board uuid, invite_email text, invite_role text)
returns text language plpgsql security definer set search_path = public as $$
declare matching_user uuid;
begin
  if not public.has_board_role(target_board, array['admin']) then raise exception 'Only board admins can invite members'; end if;
  if invite_role not in ('employee', 'guest') then raise exception 'Role must be employee or guest'; end if;
  select id into matching_user from auth.users where lower(email) = lower(trim(invite_email)) limit 1;
  if matching_user is not null then
    insert into public.board_members (board_id, user_id, role) values (target_board, matching_user, invite_role)
    on conflict (board_id, user_id) do nothing;
    return 'added';
  end if;
  insert into public.board_invites (board_id, email, role, invited_by)
    values (target_board, lower(trim(invite_email)), invite_role, auth.uid())
    on conflict (board_id, email) do update set role = excluded.role, invited_by = excluded.invited_by, accepted_at = null;
  return 'invited';
end;
$$;

create or replace function public.change_board_member_role(target_board uuid, target_user uuid, new_role text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_board_role(target_board, array['admin']) then raise exception 'Only board admins can change roles'; end if;
  if new_role not in ('admin', 'employee', 'guest') then raise exception 'Invalid role'; end if;
  if target_user = auth.uid() and new_role <> 'admin' then raise exception 'You cannot remove your own admin access'; end if;
  update public.board_members set role = new_role where board_id = target_board and user_id = target_user;
  if not found then raise exception 'Board member not found'; end if;
end;
$$;

create or replace function public.remove_board_member(target_board uuid, target_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_board_role(target_board, array['admin']) then raise exception 'Only board admins can remove members'; end if;
  if target_user = auth.uid() then raise exception 'You cannot remove your own admin access'; end if;
  delete from public.board_members where board_id = target_board and user_id = target_user;
  if not found then raise exception 'Board member not found'; end if;
end;
$$;

create or replace function public.update_board_member_name(target_board uuid, target_user uuid, new_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_board_role(target_board, array['admin']) then raise exception 'Only board admins can edit member profiles'; end if;
  if not exists (select 1 from public.board_members where board_id = target_board and user_id = target_user) then
    raise exception 'Board member not found';
  end if;
  if new_name is null or char_length(trim(new_name)) not between 1 and 100 then
    raise exception 'Display name must be between 1 and 100 characters';
  end if;
  update public.profiles set full_name = trim(new_name) where id = target_user;
  if not found then raise exception 'Member profile not found'; end if;
end;
$$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare new_board uuid;
begin
  insert into public.profiles (id, full_name, email)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', ''), lower(new.email));
  insert into public.board_members (board_id, user_id, role)
  select board_id, new.id, role from public.board_invites
  where lower(email) = lower(new.email) and accepted_at is null
  on conflict (board_id, user_id) do nothing;
  update public.board_invites set accepted_at = now()
  where lower(email) = lower(new.email) and accepted_at is null;
  if not exists (select 1 from public.board_members where user_id = new.id) then
    insert into public.boards (name, owner_id) values ('My Board', new.id) returning id into new_board;
    insert into public.board_members (board_id, user_id, role) values (new_board, new.id, 'admin');
    insert into public.board_columns (board_id, name, position) values
      (new_board, 'To Do', 0), (new_board, 'In Progress', 1), (new_board, 'Done', 2);
  end if;
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.boards enable row level security;
alter table public.board_members enable row level security;
alter table public.board_columns enable row level security;
alter table public.tasks enable row level security;
alter table public.board_invites enable row level security;

-- RLS policies filter rows, but PostgREST also requires SQL privileges.
grant usage on schema public to authenticated;
grant select, update on public.profiles to authenticated;
grant select, update on public.boards to authenticated;
grant select, delete on public.board_members to authenticated;
grant select, insert, update, delete on public.board_columns to authenticated;
grant select, insert, update, delete on public.tasks to authenticated;
grant select on public.board_invites to authenticated;

create policy "members can view profiles on their boards" on public.profiles for select to authenticated using (
  id = auth.uid() or exists (
    select 1 from public.board_members mine join public.board_members theirs on mine.board_id = theirs.board_id
    where mine.user_id = auth.uid() and theirs.user_id = profiles.id
  )
);
create policy "users can update their profile" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy "members can view boards" on public.boards for select to authenticated using (public.is_board_member(id));
create policy "admins can update boards" on public.boards for update to authenticated using (public.has_board_role(id, array['admin'])) with check (public.has_board_role(id, array['admin']));
create policy "members can view board members" on public.board_members for select to authenticated using (public.is_board_member(board_id));
create policy "admins can remove board members" on public.board_members for delete to authenticated using (public.has_board_role(board_id, array['admin']) and user_id <> auth.uid());
create policy "members can view columns" on public.board_columns for select to authenticated using (public.is_board_member(board_id));
create policy "employees can manage columns" on public.board_columns for all to authenticated using (public.has_board_role(board_id, array['admin', 'employee'])) with check (public.has_board_role(board_id, array['admin', 'employee']));
create policy "members can view tasks" on public.tasks for select to authenticated using (public.is_board_member(board_id));
create policy "employees can edit tasks" on public.tasks for insert to authenticated with check (public.has_board_role(board_id, array['admin', 'employee']));
create policy "employees can update tasks" on public.tasks for update to authenticated using (public.has_board_role(board_id, array['admin', 'employee'])) with check (public.has_board_role(board_id, array['admin', 'employee']));
create policy "employees can delete tasks" on public.tasks for delete to authenticated using (public.has_board_role(board_id, array['admin', 'employee']));
create policy "admins can view invites" on public.board_invites for select to authenticated using (public.has_board_role(board_id, array['admin']));

grant execute on function public.create_default_board() to authenticated;
grant execute on function public.invite_board_member(uuid, text, text) to authenticated;
grant execute on function public.change_board_member_role(uuid, uuid, text) to authenticated;
grant execute on function public.remove_board_member(uuid, uuid) to authenticated;
grant execute on function public.update_board_member_name(uuid, uuid, text) to authenticated;
