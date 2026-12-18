-- Apply this once to existing projects to allow board admins to update a
-- member's display name without exposing direct profile table updates.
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

grant execute on function public.update_board_member_name(uuid, uuid, text) to authenticated;
