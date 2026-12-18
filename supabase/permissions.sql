-- Apply this once if the schema already exists. RLS policies continue to
-- restrict which rows each authenticated user can access.
grant usage on schema public to authenticated;
grant select, update on public.profiles to authenticated;
grant select, update on public.boards to authenticated;
grant select, delete on public.board_members to authenticated;
grant select, insert, update, delete on public.board_columns to authenticated;
grant select, insert, update, delete on public.tasks to authenticated;
grant select on public.board_invites to authenticated;

-- PostgREST needs a direct foreign key to embed profiles in board member queries.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.board_members'::regclass
      and confrelid = 'public.profiles'::regclass
      and contype = 'f'
  ) then
    alter table public.board_members
      add constraint board_members_profile_id_fkey
      foreign key (user_id) references public.profiles(id) on delete cascade;
  end if;
end;
$$;
