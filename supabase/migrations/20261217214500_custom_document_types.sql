create table if not exists public.custom_document_types (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices(id) on delete cascade,
  name text not null check (
    char_length(btrim(name)) between 1 and 80
    and btrim(regexp_replace(btrim(name), '[^[:alnum:]]+', '', 'g')) <> ''
  ),
  doc_type text not null check (left(doc_type, 7) = 'custom_' and char_length(doc_type) > 7),
  created_at timestamptz not null default now(),
  constraint custom_document_types_practice_doc_type_unique unique (practice_id, doc_type)
);

create unique index if not exists custom_document_types_practice_name_unique
  on public.custom_document_types (
    practice_id,
    lower(btrim(regexp_replace(btrim(name), '[^[:alnum:]]+', ' ', 'g')))
  );

alter table public.custom_document_types enable row level security;

grant select, insert, update, delete on public.custom_document_types to authenticated;

drop policy if exists "Practice members can view custom document types" on public.custom_document_types;
create policy "Practice members can view custom document types"
  on public.custom_document_types for select to authenticated
  using (
    exists (
      select 1
      from public.practice_members as pm
      where pm.practice_id = custom_document_types.practice_id
        and pm.user_id = auth.uid()
    )
  );

drop policy if exists "Practice managers can create custom document types" on public.custom_document_types;
create policy "Practice managers can create custom document types"
  on public.custom_document_types for insert to authenticated
  with check (
    exists (
      select 1
      from public.practice_members as pm
      where pm.practice_id = custom_document_types.practice_id
        and pm.user_id = auth.uid()
        and pm.role in ('owner', 'manager')
    )
  );

drop policy if exists "Practice managers can update custom document types" on public.custom_document_types;
create policy "Practice managers can update custom document types"
  on public.custom_document_types for update to authenticated
  using (
    exists (
      select 1
      from public.practice_members as pm
      where pm.practice_id = custom_document_types.practice_id
        and pm.user_id = auth.uid()
        and pm.role in ('owner', 'manager')
    )
  )
  with check (
    exists (
      select 1
      from public.practice_members as pm
      where pm.practice_id = custom_document_types.practice_id
        and pm.user_id = auth.uid()
        and pm.role in ('owner', 'manager')
    )
  );

drop policy if exists "Practice managers can delete custom document types" on public.custom_document_types;
create policy "Practice managers can delete custom document types"
  on public.custom_document_types for delete to authenticated
  using (
    exists (
      select 1
      from public.practice_members as member
      where member.practice_id = custom_document_types.practice_id
        and member.user_id = auth.uid()
        and member.role in ('owner', 'manager')
    )
  );
