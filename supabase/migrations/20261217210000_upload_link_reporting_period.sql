alter table public.upload_links
  add column if not exists period_id uuid references public.periods(id) on delete set null;

create index if not exists upload_links_period_id_idx
  on public.upload_links (period_id);
