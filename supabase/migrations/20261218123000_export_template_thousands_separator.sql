alter table public.export_templates
  add column if not exists thousands_sep text not null default ',';
