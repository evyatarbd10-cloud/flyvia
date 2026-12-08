-- GOLD AI — סכמת מסד נתונים ל-Supabase
-- הריצו פעם אחת: Supabase → SQL Editor → הדביקו → Run.
-- הטבלאות הן append-only: טריגר חוסם כל UPDATE ו-DELETE, כך שתחזיות ועסקאות שנשמרו לא ניתנות לשינוי בדיעבד.

create table if not exists forecasts (
  id text primary key,
  created_at timestamptz not null default now(),
  client_id text,
  payload jsonb not null
);

create table if not exists forecast_outcomes (
  id text primary key,
  created_at timestamptz not null default now(),
  client_id text,
  payload jsonb not null
);

create table if not exists demo_events (
  id text primary key,
  created_at timestamptz not null default now(),
  client_id text,
  payload jsonb not null
);
create index if not exists demo_events_client_idx on demo_events (client_id, created_at);

-- מנוע המחקר: אסטרטגיות, מחזורי מחקר, מסקנות מכל עסקה, בדיקות Forward ואישורים
create table if not exists research_events (
  id text primary key,
  created_at timestamptz not null default now(),
  client_id text,
  payload jsonb not null
);

create or replace function gold_ai_block_changes() returns trigger language plpgsql as $$
begin
  raise exception 'GOLD AI: records are immutable (% on % is not allowed)', tg_op, tg_table_name;
end $$;

do $$
declare t text;
begin
  foreach t in array array['forecasts', 'forecast_outcomes', 'demo_events', 'research_events'] loop
    execute format('drop trigger if exists %I_immutable on %I', t, t);
    execute format('create trigger %I_immutable before update or delete on %I for each row execute function gold_ai_block_changes()', t, t);
    -- RLS פעיל בלי מדיניות: רק השרת (service role) ניגש לנתונים, לא הדפדפן
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- הרשאות לשרת: בפרויקטים חדשים טבלאות לא נחשפות אוטומטית ל-Data API.
-- רק קריאה והוספה — בלי update/delete.
grant usage on schema public to service_role;
grant select, insert on forecasts, forecast_outcomes, demo_events, research_events to service_role;
