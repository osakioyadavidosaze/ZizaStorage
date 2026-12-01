alter table public.files
  add column if not exists is_starred boolean not null default false,
  add column if not exists deleted_at timestamptz;

create index if not exists files_user_deleted_at_idx
  on public.files (user_id, deleted_at);

create index if not exists files_user_starred_idx
  on public.files (user_id, is_starred)
  where is_starred = true;
