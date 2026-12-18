-- Run once in the SQL Editor for an existing FlowBoard project.
alter table public.tasks
  add column if not exists assigned_to uuid references public.profiles(id) on delete set null;
