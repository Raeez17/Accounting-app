alter table public.category_rules
  add column if not exists active boolean not null default true;

comment on column public.category_rules.active is
  'Whether this rule may suggest a category; rules never assign categories automatically.';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'categories_bookkeeping_values_check'
      and conrelid = 'public.categories'::regclass
  ) then
    alter table public.categories
      add constraint categories_bookkeeping_values_check
      check (
        char_length(btrim(name)) between 1 and 60
        and kind in ('income', 'expense', 'other')
      ) not valid;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'category_rules_match_values_check'
      and conrelid = 'public.category_rules'::regclass
  ) then
    alter table public.category_rules
      add constraint category_rules_match_values_check
      check (
        char_length(pattern) between 3 and 60
        and pattern = lower(pattern)
        and pattern ~ '^[a-z0-9]+( [a-z0-9]+)*$'
        and direction in ('any', 'in', 'out')
      ) not valid;
  end if;
end
$$;
